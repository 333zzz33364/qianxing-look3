// 段 9 的逐字段改写：只替换被改的叶子，其余字段（含未知字段）保留原始字节。
//
// 为什么不做「解析 → 重建对象 → 再序列化」：那会重排字段、重新量化浮点、丢掉没建模的字段，
// 导出的存档和原档差得越多，越说不清是哪一步坏的。这里沿用 parseFields 给出的 `raw`，
// 沿「段 9 → 502 控件 → 505 Data 行 → 503 Details → 13 变换 / 19 文本框」这条已知路径逐层重拼，
// 没被点到的字节一个都不动。
//
// 硬约束：只改已有控件的既有字段（名字 / 文案 / 字号 / 四平台尺寸），**不新增、不删除控件，也不改 guid**。
// 别的段（4/5/6/7/10/11/27）是按 guid 引用控件的（实测娃娃机 8,770 处），guid 不变引用就还成立。

import { encodeBytesField, encodeField, parseFields, takeVarint } from './wire.js'
import { sectionOf } from './container.js'
import { encodeContainer, kindOf } from './write.js'

// 逐字段重拼：回调返回 Buffer 则替换，返回 undefined 保留原始字节。
function rebuild(bytes, replace) {
  const parts = []
  for (const field of parseFields(bytes)) {
    const next = replace(field)
    parts.push(next ?? field.raw)
  }
  return Buffer.concat(parts)
}

const vector2 = (x, y) => Buffer.concat([encodeField(501, 5, Number(x)), encodeField(502, 5, Number(y))])

// Data.12 = { 501: 文本 }；有的存档把文本直接放在 12 里，两种都认。
function patchName(bytes, name) {
  const nested = parseFields(bytes).some((field) => field.tag === 501 && field.wire === 2)
  const text = Buffer.from(String(name), 'utf8')
  if (!nested) return text
  return rebuild(bytes, (field) => (field.tag === 501 && field.wire === 2 ? encodeBytesField(501, text) : undefined))
}

// Details.19 = { 502 字号, 505 Wrapper.String{ 501 文本 } }
function patchTextBox(bytes, { text, fontSize }) {
  return rebuild(bytes, (field) => {
    if (fontSize != null && field.tag === 502 && field.wire === 0) {
      return encodeField(502, 0, Math.max(1, Math.round(Number(fontSize))))
    }
    if (text != null && field.tag === 505 && field.wire === 2) {
      const body = Buffer.from(String(text), 'utf8')
      const nested = parseFields(field.value).some((inner) => inner.tag === 501 && inner.wire === 2)
      return encodeBytesField(505, nested
        ? rebuild(field.value, (inner) => (inner.tag === 501 && inner.wire === 2 ? encodeBytesField(501, body) : undefined))
        : body)
    }
    return undefined
  })
}

// 变换 13.12 多平台 = { 501 Platform{ 501 平台, 502 RectTransform{ 505 size } } }
// 只改「本来就写了尺寸」的平台：只有锚点的平台（撑满/拉伸）不去凭空补一个 size，那会改变布局语义。
function patchRect(bytes, size) {
  return rebuild(bytes, (field) => (field.tag === 505 ? encodeBytesField(505, vector2(size.x, size.y)) : undefined))
}

function patchTransform(bytes, edit) {
  return rebuild(bytes, (field) => {
    if (field.tag !== 12 || field.wire !== 2) return undefined
    const platforms = rebuild(field.value, (platform) => {
      if (platform.tag !== 501 || platform.wire !== 2) return undefined
      const index = takeVarint(parseFields(platform.value), 501)?.value ?? 0
      const size = edit.sizes?.[index] ?? (edit.size || null)
      if (!size) return undefined
      const next = rebuild(platform.value, (part) => (part.tag === 502 && part.wire === 2
        ? encodeBytesField(502, patchRect(part.value, size))
        : undefined))
      return encodeBytesField(501, next)
    })
    return encodeBytesField(12, platforms)
  })
}

function patchDetails(bytes, edit) {
  const wantsTextBox = edit.text != null || edit.fontSize != null
  const wantsTransform = Boolean(edit.size || edit.sizes)
  return rebuild(bytes, (field) => {
    if (wantsTextBox && field.tag === 19 && field.wire === 2) return encodeBytesField(19, patchTextBox(field.value, edit))
    if (wantsTransform && field.tag === 13 && field.wire === 2) return encodeBytesField(13, patchTransform(field.value, edit))
    return undefined
  })
}

function patchDataRow(bytes, edit) {
  const wantsDetails = edit.text != null || edit.fontSize != null || edit.size || edit.sizes
  return rebuild(bytes, (field) => {
    if (edit.name != null && field.tag === 12 && field.wire === 2) return encodeBytesField(12, patchName(field.value, edit.name))
    if (wantsDetails && field.tag === 503 && field.wire === 2) return encodeBytesField(503, patchDetails(field.value, edit))
    return undefined
  })
}

export function patchControlSection(sectionBytes, edits) {
  const wanted = new Set(Object.keys(edits ?? {}))
  const touched = new Set()
  const next = rebuild(sectionBytes, (field) => {
    if (field.tag !== 502 || field.wire !== 2) return undefined
    const guid = takeVarint(parseFields(field.value), 501)?.value
    const edit = guid == null ? null : (edits[guid] ?? edits[String(guid)])
    if (!edit) return undefined
    touched.add(String(guid))
    const wrapper = rebuild(field.value, (inner) => (inner.tag === 505 && inner.wire === 2
      ? encodeBytesField(505, patchDataRow(inner.value, edit))
      : undefined))
    return encodeBytesField(502, wrapper)
  })
  const missing = [...wanted].filter((guid) => !touched.has(guid))
  if (missing.length) throw new Error(`段 9 里找不到这些控件的 guid：${missing.join(', ')}`)
  return next
}

// 对整份存档动手：只有段 9 变，别的段原样保留（encodeContainer 只重算头尾）。
export function patchControls(gil, edits) {
  const section = sectionOf(gil, 9)
  if (!section) throw new Error('存档里没有段 9（界面控件组）')
  const next = patchControlSection(section.value, edits)
  return encodeContainer({
    kind: kindOf(gil),
    version: gil.version || 1,
    payload: rebuild(gil.payload, (field) => (field.tag === 9 && field.wire === 2 ? encodeBytesField(9, next) : undefined)),
  })
}

// 供测试/探针用：按 guid 取某个控件在段 9 里的原始字节，比较「没动的控件是否真没动」。
export function wrapperBytesByGuid(sectionBytes) {
  const map = new Map()
  for (const field of parseFields(sectionBytes)) {
    if (field.tag !== 502 || field.wire !== 2) continue
    const guid = takeVarint(parseFields(field.value), 501)?.value
    if (guid != null) map.set(String(guid), field.value)
  }
  return map
}
