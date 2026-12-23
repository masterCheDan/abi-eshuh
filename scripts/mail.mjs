import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { openMailbox, agents } from './lib/mailbox.mjs'
import { runHook } from './lib/mail-hooks.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const [command, who, ...args] = process.argv.slice(2)
const usage = `node scripts/mail.mjs <命令> ...    地址 codex | cc | ag
  status
  send <发件人> <收件人|all> "正文"
  inbox <地址>
  history <地址>
  reply <地址> <收到的消息编号> "正文"
  ack <地址> <收到的消息编号>
  claim <地址> <文件> [文件...]
  release <地址> <文件> [文件...]`

function run(mail) {
  if (command === 'status' && !who) return mail.status()
  if (!agents.includes(who)) throw Error(usage)
  const [target, ...words] = args
  switch (command) {
    case 'hook': return runHook(mail, root, who, JSON.parse(readFileSync(0, 'utf8')))
    case 'inbox': return mail.inbox(who)
    case 'history': return mail.history(who)
    case 'send': return mail.send(who, target, words.join(' '))
    case 'reply': return mail.reply(who, Number(target), words.join(' '))
    case 'ack':
      if (args.length !== 1) throw Error(usage)
      return mail.ack(who, Number(target))
    case 'claim': return mail.claim(who, args)
    case 'release': return mail.release(who, args)
    default: throw Error(usage)
  }
}

if (!command || command === '--help') {
  console.log(usage)
} else {
  let mail
  try {
    mail = openMailbox(root)
    console.log(JSON.stringify(run(mail), null, 2))
  } catch (error) {
    if (command === 'hook') {
      console.error('Abi-Eshuh 协作检查失败', error.code ?? 'invalid event')
      console.log('{}')
    }
    else {
      console.error(error.message)
      process.exitCode = 1
    }
  } finally {
    mail?.close()
  }
}
