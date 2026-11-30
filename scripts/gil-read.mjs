// 只读打开一个千星存档（.gil / .gia / .gir / .gip / .gic），打印规模、界面控件树与脚本清单。
//
// 用法：
//   node scripts/gil-read.mjs <存档>              # 规模 + 控件树
//   node scripts/gil-read.mjs <存档> --scripts    # 另列客户端脚本
//   node scripts/gil-read.mjs <存档> --json out.json
//   node scripts/gil-read.mjs <存档> --tree-limit 50 --script-limit 5

import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { readGilFile, formatGilReport } from '../studio/gil/index.js'

const args = process.argv.slice(2)
const flags = new Set(args.filter((arg) => arg.startsWith('--')))
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback
}
const file = args.find((arg) => !arg.startsWith('--') && arg !== value('json', null) && arg !== value('tree-limit', null) && arg !== value('script-limit', null))
if (!file) {
  console.error('用法：node scripts/gil-read.mjs <存档.gil> [--scripts] [--json out.json] [--tree-limit N] [--script-limit N]')
  process.exit(1)
}

const result = readGilFile(resolve(file), {
  includeScripts: flags.has('--scripts') || flags.has('--json'),
  includeSource: flags.has('--source'),
})
process.stdout.write(`${formatGilReport(result, { treeLimit: Number(value('tree-limit', 200)), scriptLimit: Number(value('script-limit', 20)) })}\n`)

const jsonOut = value('json', null)
if (jsonOut) {
  writeFileSync(resolve(jsonOut), JSON.stringify(result, null, 1) + '\n', 'utf8')
  process.stdout.write(`→ ${resolve(jsonOut)}\n`)
}
