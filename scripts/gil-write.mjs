#!/usr/bin/env node
// .gil 写回入口：重算容器头尾 + 顶层段替换 + 已有控件的既有字段改写。
//
//   node scripts/gil-write.mjs <存档> --out <新文件>                          # 恒等重写（证明头尾算法对）
//   node scripts/gil-write.mjs <存档> --level-name "新名字" --out <新文件>
//   node scripts/gil-write.mjs <存档> --set-name 1073743976=新控件名 --out <新文件>
//   node scripts/gil-write.mjs <存档> --set-text 102=文案 --set-font-size 102=30 --out <新文件>
//   node scripts/gil-write.mjs <存档> --set-size 101=200x100 --out <新文件>
//
// 规则：
//   * 只写新文件，绝不覆盖输入（输入与输出路径相同直接报错）；
//   * 只改已有控件（名字/文案/字号/尺寸），不增删控件、不改 guid——别的段按 guid 引用控件；
//   * 产物结构自洽（20 字节头 + 尾标记 + payload 长度）当场回读验证，改动值也要回读对得上，失败不写盘。

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  levelName as levelNameOf,
  parseControlGroups,
  parseGil,
  patchControls,
  replaceSection,
  rewriteIdentity,
} from '../studio/gil/index.js'

const EDIT_FLAGS = { '--set-name': 'name', '--set-text': 'text', '--set-font-size': 'fontSize', '--set-size': 'size' }

// guid=值；值里可以有 '='，只在第一个等号处切。
function parseGuidValue(token, flag) {
  const text = String(token ?? '')
  const at = text.indexOf('=')
  if (at <= 0) throw new Error(`${flag} 需要 guid=值 的写法，收到：${token}`)
  const guid = text.slice(0, at).trim()
  const value = text.slice(at + 1)
  if (!/^\d+$/.test(guid)) throw new Error(`${flag} 的 guid 必须是整数：${guid}`)
  return [guid, value]
}

function parseSize(value) {
  const matched = /^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)$/i.exec(String(value).trim())
  if (!matched) throw new Error(`--set-size 需要 宽x高（如 200x100），收到：${value}`)
  return { x: Number(matched[1]), y: Number(matched[2]) }
}

export function parseWriteArgs(argv = process.argv.slice(2)) {
  const args = { input: '', out: '', levelName: null, edits: {}, force: false }
  const edit = (guid) => (args.edits[guid] ||= {})
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--out') args.out = argv[++i] || ''
    else if (token === '--level-name') args.levelName = argv[++i] ?? null
    else if (token === '--force') args.force = true
    else if (EDIT_FLAGS[token]) {
      const [guid, value] = parseGuidValue(argv[++i], token)
      const kind = EDIT_FLAGS[token]
      edit(guid)[kind] = kind === 'size' ? parseSize(value)
        : kind === 'fontSize' ? Number(value) : value
    } else if (!args.input) args.input = token
    else throw new Error(`多余参数：${token}`)
  }
  return args
}

// 产物必须能被自家解析器读回来、头尾自洽，改过的值也要对得上，才算「结构上写对了」。
export function verifyWritten(buffer, { expectLevelName, edits } = {}) {
  const reopened = parseGil(buffer, '(重写结果)')
  if (!reopened.headerValid) throw new Error('重写结果头部不自洽')
  if (!reopened.trailerValid) throw new Error('重写结果尾标记不对')
  const name = levelNameOf(reopened)
  if (expectLevelName != null && name !== expectLevelName) {
    throw new Error(`重写结果关卡名不对：${name} ≠ ${expectLevelName}`)
  }
  if (edits && Object.keys(edits).length) {
    const entries = parseControlGroups(reopened).entries
    for (const [guid, edit] of Object.entries(edits)) {
      const entry = entries.find((row) => String(row.guid) === String(guid))
      if (!entry) throw new Error(`重写结果里找不到控件 ${guid}`)
      if (edit.name != null && entry.name !== edit.name) throw new Error(`控件 ${guid} 名字没写对：${entry.name}`)
      if (edit.text != null && entry.textbox?.text !== edit.text) throw new Error(`控件 ${guid} 文案没写对`)
      if (edit.fontSize != null && entry.textbox?.fontSize !== edit.fontSize) throw new Error(`控件 ${guid} 字号没写对`)
      if (edit.size && (entry.size?.x !== edit.size.x || entry.size?.y !== edit.size.y)) throw new Error(`控件 ${guid} 尺寸没写对`)
    }
  }
  return { ...reopened, levelName: name }
}

export function writeGilFile({ input, out, levelName = null, edits = {}, force = false }) {
  if (!input) throw new Error('缺少输入存档路径')
  if (!out) throw new Error('缺少 --out 输出路径（不会覆盖输入）')
  const source = resolve(input)
  const target = resolve(out)
  if (!existsSync(source)) throw new Error(`输入存档不存在：${input}`)
  if (source === target) throw new Error('输出路径与输入相同：本工具只写新文件')
  if (existsSync(target) && !force) throw new Error(`输出文件已存在：${out}（确认覆盖请加 --force）`)
  let buffer = readFileSync(source)
  let gil = parseGil(buffer, source)
  if (Object.keys(edits).length) {
    buffer = patchControls(gil, edits)
    gil = parseGil(buffer, source)
  }
  if (levelName != null) buffer = replaceSection(gil, 2, Buffer.from(String(levelName), 'utf8'))
  const reopened = verifyWritten(buffer, { expectLevelName: levelName == null ? undefined : String(levelName), edits })
  writeFileSync(target, buffer)
  return {
    input: source,
    out: target,
    bytes: buffer.length,
    previousBytes: parseGil(readFileSync(source), source).bytes,
    levelName: reopened.levelName,
    edited: Object.keys(edits).length,
    sections: reopened.top.length,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = writeGilFile(parseWriteArgs())
    console.log(`已写出 ${result.out}`)
    console.log(`  ${result.previousBytes} → ${result.bytes} 字节 · 关卡名「${result.levelName}」· 顶层段 ${result.sections} 个 · 改动控件 ${result.edited} 个`)
    console.log('  只改了已有控件的既有字段（名字/文案/字号/尺寸）；控件增删、guid 与实体/脚本/节点图引用都没动。')
    console.log('  请在千星编辑器里导入确认后再依赖这份文件。')
  } catch (error) {
    console.error(`失败：${error.message}`)
    process.exitCode = 1
  }
}
