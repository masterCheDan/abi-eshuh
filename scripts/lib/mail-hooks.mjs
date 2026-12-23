import { createHash } from 'node:crypto'
import { isAbsolute, relative, resolve } from 'node:path'

const edits = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit_file', 'write_file',
  'write_to_file', 'replace_file_content', 'multi_replace_file_content'])

function classify(prompt) {
  if (typeof prompt !== 'string' || !prompt) return
  const categories = [
    [/评审|审查|review/i, '评审'], [/测试|test/i, '测试'], [/修复|报错|bug|fix/i, '修复'],
    [/界面|样式|布局|\bui\b/i, '界面'], [/伤害|damage/i, '伤害估算'], [/排轴|\b(ns|ss)\b/i, '排轴'],
    [/协作|通信|hook/i, '协作'], [/文档|docs/i, '文档'],
  ]
  return categories.filter(([pattern]) => pattern.test(prompt)).map(([, name]) => name).join(' / ') || '项目工作'
}

// Only match literal output paths. Never evaluate shell code or treat file reads as writes.
function shellOutputs(command) {
  const paths = []
  const literal = /(?:^|\|)\s*(?:Set-Content|Add-Content|Out-File)\s+(?:(?:-LiteralPath|-Path|-FilePath)\s+)?(?:"([^"$]+)"|'([^']+)'|([\w./\\:-]+))(?=\s|$)/i
  const match = command.match(literal)
  if (match) {
    const path = match[1] ?? match[2] ?? match[3]
    if (!path.startsWith('-')) paths.push(path)
  }
  const redirect = command.match(/\s>>?\s*(?:"([^"$]+)"|'([^']+)'|([\w./\\:-]+))\s*$/)
  if (redirect) paths.push(redirect[1] ?? redirect[2] ?? redirect[3])
  return paths
}

function editPaths(root, input) {
  const tool = input.tool_name ?? input.toolCall?.name
  const args = input.tool_input ?? input.toolCall?.args ?? {}
  const command = String(args.command ?? args.CommandLine ?? args.patch ?? '')
  let paths = []
  if (tool === 'apply_patch') {
    paths = [...command.matchAll(/^\*\*\* (?:Add File|Delete File|Update File|Move to): (.+)$/gm)].map(m => m[1].trim())
  } else if (edits.has(tool)) {
    paths = [args.file_path ?? args.notebook_path ?? args.Path ?? args.TargetFile ?? args.path]
  } else if (['Bash', 'PowerShell', 'run_command'].includes(tool)) {
    paths = shellOutputs(command)
  }
  const base = resolve(root, input.cwd || '.', args.Cwd || '.')
  const result = new Set()
  for (const path of paths) {
    if (typeof path !== 'string' || !path || /[\r\n\0*?]/.test(path)) continue
    const file = relative(root, resolve(base, path.replaceAll('\\', '/'))).replaceAll('\\', '/')
    if (!file || isAbsolute(file) || file.includes(':') || /^(?:\.\.|\.git|\.agent-mail|node_modules|dist)(?:\/|$)/i.test(file)) continue
    result.add(file)
  }
  return [...result]
}

export function runHook(mail, root, who, input) {
  const ag = who === 'ag'
  const event = ag ? input.hookEventName : input.hook_event_name
  if (!['PreInvocation','UserPromptSubmit','PreToolUse','PostToolUse','Stop','SessionEnd','Interrupt'].includes(event)) return {}
  const id = ag ? input.rootConversationId || input.conversationId : input.session_id
  if (!id || (ag && event === 'Stop' && id !== input.conversationId)) return {}
  const owner = who + '@' + createHash('sha256').update(id).digest('hex').slice(0, 12)
  const task = event === 'UserPromptSubmit' ? classify(input.prompt) : ag ? classify(input.lastUserInput) : undefined
  const files = event === 'PreToolUse' ? editPaths(root, input) : []
  const conflict = mail.lifecycle({ who, owner, task, event, files })
  if (conflict) {
    const reason = `协作冲突，${conflict.file} 正由 ${conflict.owner} 编辑。本次未获占用，请先做其他工作，释放后重新读取文件再修改。`
    return ag ? { decision: 'deny', reason }
      : { hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: reason } }
  }
  if (ag ? event !== 'PreInvocation' : !['UserPromptSubmit','PostToolUse'].includes(event)) return {}
  const reminder = mail.notice(who, owner)
  if (!reminder) return {}
  return ag
    ? { injectSteps: [{ systemMessage: { systemMessage: reminder } }] }
    : { hookSpecificOutput: { hookEventName: event, additionalContext: reminder } }
}
