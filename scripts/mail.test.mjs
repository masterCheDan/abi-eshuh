import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'vitest'
import { openMailbox } from './lib/mailbox.mjs'
import { runHook } from './lib/mail-hooks.mjs'

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'abi-mail-test-'))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const file of ['mail.mjs', 'mail-setup.mjs', 'lib/mailbox.mjs', 'lib/mail-hooks.mjs']) {
    const target = join(root, 'scripts', file)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(import.meta.dirname, file), target)
  }
  function run(args, input, script = 'mail.mjs') {
    return new Promise((resolve, reject) => {
      const proc = execFile(process.execPath, [join(root, 'scripts', script), ...args], { cwd: root }, (error, out, stderr) => {
        if (error) reject(new Error(stderr))
        else resolve(out)
      })
      proc.stdin.end(JSON.stringify(input))
    })
  }
  return { root, run, cli: async (...args) => JSON.parse(await run(args)) }
}

test('offline broadcast, acknowledgements and replies are per recipient', async t => {
  const { cli } = workspace(t)
  const { id } = await cli('send', 'codex', 'all', '请复核 NS')
  assert.equal((await cli('inbox', 'ag'))[0].body, '请复核 NS')
  await cli('ack', 'ag', id)
  assert.deepEqual(await cli('inbox', 'ag'), [])
  assert.equal((await cli('inbox', 'cc'))[0].id, id)
  await cli('reply', 'cc', id, '已检查')
  assert.equal((await cli('inbox', 'codex'))[0].parent, id)
  await assert.rejects(cli('ack', 'codex', id), /收件箱/)
  await assert.rejects(cli('send', 'cc', 'wrong', 'test'), /地址/)
})

test('three clients receive metadata only, deduplicated across concurrent calls', async t => {
  const { run, cli } = workspace(t)
  const receive = async (to, event, session = 'one') => JSON.parse(await run(['hook', to], to === 'ag'
    ? { hookEventName: event, conversationId: session }
    : { hook_event_name: event, session_id: session }))
  await cli('send', 'cc', 'codex', 'NOT_FOR_HOOK')
  const outputs = await Promise.all([receive('codex', 'PostToolUse'), receive('codex', 'PostToolUse')])
  const hits = outputs.filter(x => x.hookSpecificOutput)
  assert.equal(hits.length, 1)
  assert.match(hits[0].hookSpecificOutput.additionalContext, /inbox codex/)
  assert.doesNotMatch(JSON.stringify(hits), /NOT_FOR_HOOK/)
  assert.equal((await receive('codex', 'UserPromptSubmit', 'two')).hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  await cli('send', 'codex', 'all', 'code')
  assert.match((await receive('ag', 'PreInvocation')).injectSteps[0].systemMessage.systemMessage, /inbox ag/)
  assert.match((await receive('cc', 'UserPromptSubmit')).hookSpecificOutput.additionalContext, /inbox cc/)
  assert.equal((await cli('status')).hooks.length, 3)
  await cli('ack', 'codex', 1)
  assert.deepEqual(await receive('codex', 'PostToolUse', 'three'), {})
})

test('one writer wins across processes, a failed set is atomic, expired claims can be reused', async t => {
  const { cli, root } = workspace(t)
  const results = await Promise.allSettled([cli('claim','cc','src/A.ts'), cli('claim','ag','./SRC\\a.ts')])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  await assert.rejects(cli('claim', 'codex', 'b.ts', 'src/a.ts'), /占用/)
  assert.deepEqual(await cli('release', 'codex', 'src/a.ts'), [])
  assert.equal((await cli('status')).leases.length, 1)
  const mail = openMailbox(root)
  try {
    mail.claim('codex', ['src/a.ts'], Date.now() + 31 * 60_000)
    assert.deepEqual(mail.release('codex', ['src/a.ts']), ['src/a.ts'])
  } finally { mail.close() }
})

test('native editors reserve before writing, notify once, then hand off on Stop', async t => {
  const { root, run, cli } = workspace(t)
  const hook = async (who, event, data = {}, id = 'session') => JSON.parse(await run(['hook', who],
    who === 'ag' ? { hookEventName: event, conversationId: id, ...data }
      : { hook_event_name: event, session_id: id, ...data }))
  const target = join(root, 'Demo.ts')
  const edit = { tool_name: 'Write', tool_input: { file_path: target, content: 'PRIVATE' } }
  const agEdit = { toolCall: { name: 'edit_file', args: { Path: target } } }
  await hook('cc', 'UserPromptSubmit', { prompt: '修复伤害 PRIVATE' })
  assert.deepEqual(await hook('cc', 'PreToolUse', edit), {})
  const patch = { tool_name: 'apply_patch', tool_input: { command: '*** Add File: other.ts\n*** Update File: demo.ts' } }
  const denied = await hook('codex', 'PreToolUse', patch)
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny')
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /cc@/)
  assert.equal((await hook('ag', 'PreToolUse', agEdit)).decision, 'deny')
  assert.equal((await hook('cc', 'PreToolUse', edit, 'second')).hookSpecificOutput.permissionDecision, 'deny')
  const status = await cli('status')
  assert.deepEqual(status.leases.map(x => x.file), ['demo.ts'])
  assert.doesNotMatch(JSON.stringify(status), /PRIVATE/)
  assert.deepEqual(status.pending, [])
  writeFileSync(target, 'PRIVATE')
  await hook('cc', 'PostToolUse', edit)
  writeFileSync(target, 'PRIVATE2')
  await hook('cc', 'PostToolUse', edit)
  assert.equal((await cli('inbox', 'codex')).length, 1)
  assert.match((await hook('ag', 'PreInvocation')).injectSteps[0].systemMessage.systemMessage, /inbox ag/)
  await hook('cc', 'Stop')
  await hook('cc', 'SessionEnd')
  const received = await cli('inbox', 'ag')
  assert.equal(received.length, 2)
  assert.match(received[0].body, /修复 .*伤害估算 .*文件已变更.*\nDemo.ts/)
  assert.match(received[1].body, /已释放/)
  assert.doesNotMatch(JSON.stringify(received), /PRIVATE/)
  assert.deepEqual(await hook('ag', 'PreToolUse', agEdit), {})
}, 15000)

test('patch moves, interruption without PostToolUse, shell output and workspace boundaries', t => {
  const { root } = workspace(t)
  const mail = openMailbox(root)
  try {
    const hook = (event, name, command) => runHook(mail, root, 'codex', {
      session_id: 'one', hook_event_name: event, tool_name: name, tool_input: { command },
    })
    hook('PreToolUse', 'apply_patch', ['*** Begin Patch', '*** Update File: src\\old.ts',
      '*** Move to: new.ts', '*** Delete File: tmp.ts', '*** Add File: ../outside',
      '*** Add File: .agent-mail/mail.sqlite', '*** End Patch'].join('\r\n'))
    hook('PreToolUse', 'Bash', 'Set-Content -LiteralPath "with space.txt" -Value test')
    hook('PreToolUse', 'Bash', 'Get-Content read.ts')
    hook('PreToolUse', 'Bash', 'echo x > "$dynamic"')
    assert.deepEqual(mail.status().leases.map(x => x.file).sort(), ['new.ts','src/old.ts','tmp.ts','with space.txt'])
    writeFileSync(join(root, 'new.ts'), 'new')
    hook('Interrupt')
    assert.deepEqual(mail.status().leases, [])
    assert.match(mail.inbox('cc')[0].body, /中断.*\nnew.ts$/)
  } finally { mail.close() }
})

test('nested Antigravity Stop keeps ownership, no-op releases only notify blocked tools', t => {
  const { root } = workspace(t)
  const mail = openMailbox(root)
  try {
    const hook = (hookEventName, conversationId) => runHook(mail, root, 'ag', {
      hookEventName, conversationId, rootConversationId: 'parent',
      toolCall: { name: 'write_file', args: { Path: 'a.txt' } },
    })
    hook('PreToolUse', 'child')
    hook('Stop', 'child')
    for (let i = 0; i < 2; i++) {
      const deny = runHook(mail, root, 'cc', { session_id: 'x', hook_event_name: 'PreToolUse',
        tool_name: 'Edit', tool_input: { file_path: 'a.txt' } })
      assert.equal(deny.hookSpecificOutput.permissionDecision, 'deny')
    }
    hook('Stop', 'parent')
    assert.deepEqual(mail.status().leases, [])
    assert.deepEqual(mail.inbox('codex'), [])
    assert.equal(mail.inbox('cc').length, 1)
    assert.match(mail.inbox('cc')[0].body, /已释放.*\na.txt/)
  } finally { mail.close() }
})

test('heartbeats extend leases and abandoned sessions expire on the next event', t => {
  const { root } = workspace(t)
  const mail = openMailbox(root)
  try {
    const tick = (who, event, minute) => mail.lifecycle({ who, owner: who + '@abc', event,
      files: ['a.txt'], now: minute * 60_000 })
    tick('cc', 'PreToolUse', 0)
    writeFileSync(join(root, 'a.txt'), 'v1')
    tick('cc', 'PostToolUse', 25)
    assert.equal(tick('ag', 'PreToolUse', 31).owner, 'cc@abc')
    assert.equal(tick('ag', 'PreToolUse', 56), undefined)
    assert.match(mail.inbox('ag')[1].body, /超时释放/)
  } finally { mail.close() }
})

test('setup upgrades known versions, is repeatable and leaves custom configuration untouched', async t => {
  const { root, run } = workspace(t)
  const setup = () => run([], undefined, 'mail-setup.mjs')
  await setup()
  await setup()
  const file = join(root, '.claude/settings.json')
  const cc = JSON.parse(readFileSync(file, 'utf8'))
  assert.match(cc.hooks.PostToolUse[0].hooks[0].command, /hook cc$/)
  const { UserPromptSubmit, PostToolUse } = cc.hooks
  writeFileSync(file, JSON.stringify({ hooks: { UserPromptSubmit, PostToolUse } }, null, 2) + '\n')
  await setup()
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), cc)
  assert.ok(cc.hooks.PreToolUse && cc.hooks.Stop && cc.hooks.SessionEnd)
  assert.ok(JSON.parse(readFileSync(join(root, '.codex/hooks.json'), 'utf8')).hooks.Interrupt)
  assert.ok(JSON.parse(readFileSync(join(root, '.agents/hooks.json'), 'utf8'))['abi-mail'].PreToolUse)
  writeFileSync(file, '{"custom":true}')
  await assert.rejects(setup(), /已保留/)
  assert.equal(readFileSync(file,'utf8'), '{"custom":true}')
})
