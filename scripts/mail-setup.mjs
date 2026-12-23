import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Upgrade only an exact, unmodified copy of our previous configuration.
const root = dirname(import.meta.dirname)
const script = join(root, 'scripts', 'mail.mjs').replaceAll('\\', '/')
if (!/^[\p{L}\p{N} ._:/()-]+$/u.test(script)) throw Error('项目路径含特殊 shell 字符，请手动配置命令')
const handler = who => ({ type: 'command', command: `node "${script}" hook ${who}`, timeout: 5 })
const hooks = who => ({
  hooks: {
    UserPromptSubmit: [{ hooks: [handler(who)] }],
    PostToolUse: [{ matcher: '.*', hooks: [handler(who)] }],
  },
})
const previous = {
  '.codex/hooks.json': hooks('codex'),
  '.claude/settings.json': hooks('cc'),
  '.agents/hooks.json': { 'abi-mail': { PreInvocation: [handler('ag')] } },
}

const editMatcher = '^(apply_patch|Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell)$'
function sessionHooks(who) {
  return { hooks: {
    ...hooks(who).hooks,
    PreToolUse: [{ matcher: editMatcher, hooks: [handler(who)] }],
    Stop: [{ hooks: [handler(who)] }],
    SessionEnd: [{ hooks: [{ ...handler(who), timeout: 3 }] }],
    ...(who === 'codex' ? { Interrupt: [{ hooks: [{ ...handler(who), timeout: 3 }] }] } : {}),
  } }
}
const agTools = [{ matcher: 'write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content|run_command', hooks: [handler('ag')] }]
const configs = {
  '.codex/hooks.json': sessionHooks('codex'),
  '.claude/settings.json': sessionHooks('cc'),
  '.agents/hooks.json': { 'abi-mail': {
    PreInvocation: [handler('ag')], PreToolUse: agTools, PostToolUse: agTools, Stop: [handler('ag')],
  } },
}

for (const [file, settings] of Object.entries(configs)) {
  const target = join(root, file)
  const content = JSON.stringify(settings, null, 2) + '\n'
  if (existsSync(target)) {
    const existing = readFileSync(target, 'utf8').replaceAll('\r\n', '\n')
    if (existing === content) {
      console.log('已配置', file)
    } else if (existing === JSON.stringify(previous[file], null, 2) + '\n') {
      writeFileSync(target, content)
      console.log('已升级', file)
    } else {
      console.error('已保留现有文件，请手动合并', file, content)
      process.exitCode = 1
    }
    continue
  }
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content, { flag: 'wx' })
  console.log('已创建', file)
}
