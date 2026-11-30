#!/usr/bin/env node
// 删掉 .gil 里不需要的顶层段（用于做「只看界面」的小存档，或减小验证文件体积）。
//
//   node scripts/gil-strip.mjs <存档> --drop 5,27 --out <新文件>
//
// 已验证可删：段 5（场景实体）、段 27（装饰物）——删掉后编辑器仍能打开，界面与 11 项改动都在。
// **不要**删段 4 / 6 / 10 / 15 / 16 / 31 / 50：编辑器的关卡校验会核对「芯片模板 / 局内存档模板 /
// 结构体」引用（例如配置 ID 1077936134），这些定义就在上述段里，删了会报「结构体不存在」。
//
// 规则同其他写回工具：只写新文件、输入=输出直接拒绝、写完回读校验。

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeContainer, levelName, parseControlGroups, parseGil } from '../studio/gil/index.js'

export function parseStripArgs(argv = process.argv.slice(2)) {
  const args = { input: '', out: '', drop: [], force: false }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--out') args.out = argv[++i] || ''
    else if (token === '--drop') {
      args.drop = String(argv[++i] || '').split(',').map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value > 0)
    } else if (token === '--force') args.force = true
    else if (!args.input) args.input = token
    else throw new Error(`多余参数：${token}`)
  }
  return args
}

export function stripGil({ input, out, drop = [], force = false }) {
  if (!input) throw new Error('缺少输入存档路径')
  if (!out) throw new Error('缺少 --out 输出路径（不会覆盖输入）')
  if (!drop.length) throw new Error('缺少 --drop（要删的段号，例如 5,27）')
  const source = resolve(input)
  const target = resolve(out)
  if (!existsSync(source)) throw new Error(`输入存档不存在：${input}`)
  if (source === target) throw new Error('输出路径与输入相同：本工具只写新文件')
  if (existsSync(target) && !force) throw new Error(`输出文件已存在：${out}（确认覆盖请加 --force）`)

  const gil = parseGil(readFileSync(source), source)
  const kept = gil.top.filter((field) => !drop.includes(field.tag))
  const removed = gil.top.filter((field) => drop.includes(field.tag)).map((field) => field.tag)
  if (!removed.length) throw new Error(`存档里没有这些段：${drop.join(',')}`)
  const buffer = encodeContainer({ kind: gil.kind, version: gil.version, payload: Buffer.concat(kept.map((field) => field.raw)) })

  // 回读校验：头尾自洽、控件数与关卡名不变。
  const reopened = parseGil(buffer, out)
  if (!reopened.headerValid || !reopened.trailerValid) throw new Error('精简结果头尾不自洽，已放弃写入')
  const before = parseControlGroups(gil).count
  const after = parseControlGroups(reopened).count
  if (before !== after) throw new Error(`控件数变了（${before} → ${after}），拒绝写入`)
  if (levelName(reopened) !== levelName(gil)) throw new Error('关卡名变了，拒绝写入')

  writeFileSync(target, buffer)
  return {
    out: target,
    previousBytes: gil.bytes,
    bytes: buffer.length,
    removed: [...new Set(removed)],
    controls: after,
    levelName: levelName(reopened),
    sections: new Set(reopened.top.map((field) => field.tag)).size,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = stripGil(parseStripArgs())
    console.log(`已写出 ${result.out}`)
    console.log(`  ${result.previousBytes} → ${result.bytes} 字节 · 删掉段 ${result.removed.join(',')} · 控件 ${result.controls} 个 · 关卡名「${result.levelName}」`)
    console.log('  段 4/6/10/15/16/31/50 不要删：编辑器的模板与结构体校验要用它们。')
  } catch (error) {
    console.error(`失败：${error.message}`)
    process.exitCode = 1
  }
}
