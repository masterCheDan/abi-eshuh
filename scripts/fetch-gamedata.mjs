/**
 * fetch-gamedata.mjs
 *
 * 从 SchaleDB CDN 拉取最新原始数据至 data/ 目录：
 *   - data/students.json
 *   - data/raids.json
 *   - data/equipment.json
 *   - data/enemies.json
 *
 * 拉取完成后请运行 `pnpm data:build` 重新生成精简数据包。
 */
import fs from 'node:fs'
import path from 'node:path'

const BASE = 'https://schaledb.com/data/zh'
const FILES = [
  ['students.min.json', 'data/students.json'],
  ['raids.min.json', 'data/raids.json'],
  ['equipment.min.json', 'data/equipment.json'],
  ['enemies.min.json', 'data/enemies.json'],
]

async function main() {
  fs.mkdirSync('data', { recursive: true })
  for (const [remote, dest] of FILES) {
    const url = `${BASE}/${remote}`
    console.log(`Fetching ${url} -> ${dest} ...`)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
    const text = await res.text()
    JSON.parse(text)
    fs.writeFileSync(path.resolve(dest), text, 'utf8')
  }
  console.log('Raw SchaleDB data updated. Run `node scripts/gameDataBuilder.ts` next.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
