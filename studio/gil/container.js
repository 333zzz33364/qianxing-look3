// GIL/GIA 容器（只读）：20 字节头 + protobuf payload + 4 字节尾。
//
//   头 = 大端 u32 × 5：[文件总长-4, 版本 1, 魔数 0x326, 类型, payload 长度]
//   尾 = 00 00 06 79
//   类型：1 gip 项目 / 2 gil 关卡 / 3 gia 资产 / 4 gir 运行时 / 5 gic 自定义资产包
//
// payload 的顶层字段号就是「段号」：2 关卡名、9 界面控件组、10 节点图、42 模式位、50 脚本表。
// 这里只读，不写回：写回要处理段内引用与实机校验，超出「只读打开」的范围。

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { parseFields, takeVarint, takeBytes, decodeText } from './wire.js'

export const HEADER_SIZE = 20
export const TRAILER = Buffer.from([0x00, 0x00, 0x06, 0x79])
export const MAGIC = 0x326

export const KIND_NAMES = { 1: 'gip', 2: 'gil', 3: 'gia', 4: 'gir', 5: 'gic' }

// 只有读出来的段才是「见过」的段；段号没有官方名字的一律保留编号。
export const SECTION_NAMES = {
  2: '关卡名',
  9: '界面控件组',
  10: '节点图',
  42: '模式位',
  50: '客户端脚本',
}

export function readContainer(buf) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  if (bytes.length < HEADER_SIZE + TRAILER.length) throw new Error(`文件太短：${bytes.length} 字节`)
  const declared = bytes.readUInt32BE(0)
  const version = bytes.readUInt32BE(4)
  const magic = bytes.readUInt32BE(8)
  const kind = bytes.readUInt32BE(12)
  const payloadLength = bytes.readUInt32BE(16)
  const payload = bytes.subarray(HEADER_SIZE, bytes.length - TRAILER.length)
  const trailer = bytes.subarray(bytes.length - TRAILER.length)
  return {
    bytes: bytes.length,
    version,
    magic,
    kind,
    kindName: KIND_NAMES[kind] ?? `unknown(${kind})`,
    payload,
    trailer,
    headerValid: declared === bytes.length - 4 && magic === MAGIC && payloadLength === payload.length,
    trailerValid: trailer.equals(TRAILER),
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

// 解析整份存档。头或尾不自洽直接报错——半截文件比空结果更危险。
export function parseGil(buf, name = '') {
  const container = readContainer(buf)
  if (!container.headerValid) throw new Error(`${name || '存档'}：头部不自洽（总长 / 魔数 0x326 / payload 长度）`)
  if (!container.trailerValid) throw new Error(`${name || '存档'}：尾标记不是 00000679`)
  const top = parseFields(container.payload)
  return { ...container, name, top }
}

export function readGil(file) {
  const path = resolve(file)
  return parseGil(readFileSync(path), path)
}

export function sectionOf(gil, tag) {
  return takeBytes(gil.top, tag) ?? null
}

export function sectionTags(gil) {
  return [...new Set(gil.top.map((field) => field.tag))].sort((a, b) => a - b)
}

export function levelName(gil) {
  const field = takeBytes(gil.top, 2)
  return field ? decodeText(field.value) : ''
}

// 只看规模不解析语义：给「打开存档」的那一屏用。
export function summarize(gil) {
  const ui = sectionOf(gil, 9)
  const graphs = sectionOf(gil, 10)
  const scripts = sectionOf(gil, 50)
  return {
    file: gil.name,
    bytes: gil.bytes,
    kind: gil.kindName,
    levelName: levelName(gil),
    mode42: takeVarint(gil.top, 42)?.value ?? null,
    sections: {
      uiGroups: ui ? parseFields(ui.value).filter((field) => field.tag === 502).length : 0,
      graphUnits: graphs ? parseFields(graphs.value).filter((field) => field.tag === 1).length : 0,
      scriptRows: scripts ? parseFields(scripts.value).filter((field) => field.tag === 1).length : 0,
    },
    topTags: sectionTags(gil).map((tag) => ({ tag, name: SECTION_NAMES[tag] ?? '' })),
  }
}
