#!/usr/bin/env node
// 只读打开的写回入口（最小闭环）：重算容器头尾 + 顶层段整体替换。
//
//   node scripts/gil-write.mjs <存档> --out <新文件>                  # 恒等重写（证明头尾算法对）
//   node scripts/gil-write.mjs <存档> --level-name "新名字" --out <新文件>
//
// 规则：
//   * 只写新文件，绝不覆盖输入（输入与输出路径相同直接报错）；
//   * 段内语义（控件树、实体、脚本、节点图）不动——那需要引用一致性校验，还没做；
//   * 产物结构自洽（20 字节头 + 尾标记 + payload 长度）当场回读验证，失败就不写盘。

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { levelName as levelNameOf, parseGil, replaceSection, rewriteIdentity } from '../studio/gil/index.js'

export function parseWriteArgs(argv = process.argv.slice(2)) {
  const args = { input: '', out: '', levelName: null, force: false }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--out') args.out = argv[++i] || ''
    else if (token === '--level-name') args.levelName = argv[++i] ?? null
    else if (token === '--force') args.force = true
    else if (!args.input) args.input = token
    else throw new Error(`多余参数：${token}`)
  }
  return args
}

// 产物必须能被自家解析器读回来，且头尾自洽，才算「结构上写对了」。
export function verifyWritten(buffer, { expectLevelName } = {}) {
  const reopened = parseGil(buffer, '(重写结果)')
  if (!reopened.headerValid) throw new Error('重写结果头部不自洽')
  if (!reopened.trailerValid) throw new Error('重写结果尾标记不对')
  const name = levelNameOf(reopened)
  if (expectLevelName != null && name !== expectLevelName) {
    throw new Error(`重写结果关卡名不对：${name} ≠ ${expectLevelName}`)
  }
  return { ...reopened, levelName: name }
}

export function writeGilFile({ input, out, levelName = null, force = false }) {
  if (!input) throw new Error('缺少输入存档路径')
  if (!out) throw new Error('缺少 --out 输出路径（不会覆盖输入）')
  const source = resolve(input)
  const target = resolve(out)
  if (!existsSync(source)) throw new Error(`输入存档不存在：${input}`)
  if (source === target) throw new Error('输出路径与输入相同：本工具只写新文件')
  if (existsSync(target) && !force) throw new Error(`输出文件已存在：${out}（确认覆盖请加 --force）`)
  const gil = parseGil(readFileSync(source), source)
  const next = levelName == null
    ? rewriteIdentity(gil)
    : replaceSection(gil, 2, Buffer.from(String(levelName), 'utf8'))
  const reopened = verifyWritten(next, { expectLevelName: levelName == null ? undefined : String(levelName) })
  writeFileSync(target, next)
  return {
    input: source,
    out: target,
    bytes: next.length,
    previousBytes: gil.bytes,
    levelName: reopened.levelName,
    sections: reopened.top.length,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = writeGilFile(parseWriteArgs())
    console.log(`已写出 ${result.out}`)
    console.log(`  ${result.previousBytes} → ${result.bytes} 字节 · 关卡名「${result.levelName}」· 顶层段 ${result.sections} 个`)
    console.log('  注意：控件树/实体/脚本/节点图没有改写；请在千星编辑器里导入确认后再依赖这份文件。')
  } catch (error) {
    console.error(`失败：${error.message}`)
    process.exitCode = 1
  }
}
