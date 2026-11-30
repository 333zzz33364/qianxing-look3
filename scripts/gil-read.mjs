// 只读打开一个千星存档（.gil / .gia / .gir / .gip / .gic），打印规模、界面控件树、场景与节点图。
//
// 用法：
//   node scripts/gil-read.mjs <存档>                       # 规模 + 控件树
//   node scripts/gil-read.mjs <存档> --scripts --scene --graphs
//   node scripts/gil-read.mjs <存档> --json out.json
//   node scripts/gil-read.mjs <存档> --tree-limit 50 --graph-limit 10 --entity-limit 5
//   node scripts/gil-read.mjs <存档> --graphs --type-table 存档解析/工具/节点类型表.json
//
// --type-table 只用来给节点类型补中文名；不给就只显示类型 id。

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { readGilFile, formatGilReport, readGil, parseScripts } from '../studio/gil/index.js'
import { gilToArchive } from '../studio/gil/archive.js'

const args = process.argv.slice(2)
const flags = new Set(args.filter((arg) => arg.startsWith('--')))
const valueOf = (name) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : null
}
const valueFlags = new Set(['--json', '--authoring', '--tree-limit', '--graph-limit', '--entity-limit', '--script-limit', '--type-table'])
const consumed = new Set()
for (let index = 0; index < args.length; index += 1) {
  if (valueFlags.has(args[index]) && index + 1 < args.length) consumed.add(index + 1)
}
const file = args.find((arg, index) => !arg.startsWith('--') && !consumed.has(index))
if (!file) {
  console.error('用法：node scripts/gil-read.mjs <存档.gil> [--scripts] [--scene] [--graphs] [--json out.json] [--authoring 预览存档.json] [--type-table 节点类型表.json]')
  process.exit(1)
}

let typeTable = null
// 没显式给表时，按工作区里的常见位置找一份；找不到就只显示类型编号。
const guessTable = () => ["存档解析/工具/节点类型表.json","tools/节点类型表.json"].map((relative) => resolve(relative)).find((file) => existsSync(file)) ?? null
const typeTablePath = valueOf('type-table') ?? guessTable()
if (typeTablePath) {
  const raw = JSON.parse(readFileSync(resolve(typeTablePath), 'utf8'))
  // 官方表是 { table: { <id>: { cn } } }，也接受直接给 { <id>: { cn } }。
  typeTable = raw.table ?? raw
}

const result = readGilFile(resolve(file), {
  includeScripts: flags.has('--scripts') || flags.has('--json'),
  includeSource: flags.has('--source'),
  includeScene: flags.has('--scene') || flags.has('--json'),
  includeGraphs: flags.has('--graphs') || flags.has('--json'),
  typeTable,
})
const report = formatGilReport(result, {
  treeLimit: Number(valueOf('tree-limit') ?? 200),
  scriptLimit: Number(valueOf('script-limit') ?? 20),
  graphLimit: Number(valueOf('graph-limit') ?? 20),
  entityLimit: Number(valueOf('entity-limit') ?? 10),
})
process.stdout.write(`${report}\n`)
if (!flags.has('--scene')) {
  process.stdout.write('\n（场景与节点图要加上 --scene / --graphs）\n')
}

const jsonOut = valueOf('json')
if (jsonOut) {
  writeFileSync(resolve(jsonOut), JSON.stringify(result, null, 1) + '\n', 'utf8')
  process.stdout.write(`→ ${resolve(jsonOut)}\n`)
}

// 只读预览：把界面控件组转成 look3 存档 JSON，编辑器里「打开存档」就能在 Look2 舞台上看（不写回 .gil）。
const authoringOut = valueOf('authoring')
if (authoringOut) {
  const scriptRows = parseScripts(readGil(resolve(file)), { includeSource: true }).rows
  const archive = gilToArchive(result, {
    name: `${summaryName(file)}（只读预览）`,
    sourceFile: resolve(file),
    scripts: scriptRows,
  })
  writeFileSync(resolve(authoringOut), JSON.stringify(archive, null, 2) + '\n', 'utf8')
  process.stdout.write(`→ ${resolve(authoringOut)}（可在编辑器里作为存档打开，只读预览）\n`)
}

function summaryName(path) {
  return String(path).split(/[\\/]/).pop().replace(/\.(gil|gia|gir|gip|gic)$/i, '')
}
