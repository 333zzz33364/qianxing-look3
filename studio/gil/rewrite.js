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
import { isDirectStaticImage } from './ui.js'
import { isKnownImageId } from '../assets/catalog.js'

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
const vector3 = (v) => Buffer.concat([encodeField(1, 5, Number(v.x)), encodeField(2, 5, Number(v.y)), encodeField(3, 5, Number(v.z ?? 1))])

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

// 变换 13.12 多平台 = { 501 Platform{ 501 平台, 502 RectTransform{ 501 缩放, 502 锚点Min, 503 锚点Max, 504 偏移, 505 尺寸, 506 枢轴, 508 { 3 旋转度 } } } }
// 只改「本来就写了」的字段：只有锚点的平台（撑满/拉伸）不去凭空补 size，那会改变布局语义。
const RECT_FIELD_ORDER = [501, 502, 503, 504, 505, 506, 508]

function rectFieldFor(tag, rect, existingBytes = null) {
  if (tag === 501 && rect.scale) return encodeBytesField(501, vector3(rect.scale))
  if (tag === 502 && rect.anchorMin) return encodeBytesField(502, vector2(rect.anchorMin.x, rect.anchorMin.y))
  if (tag === 503 && rect.anchorMax) return encodeBytesField(503, vector2(rect.anchorMax.x, rect.anchorMax.y))
  if (tag === 504 && rect.offset) return encodeBytesField(504, vector2(rect.offset.x, rect.offset.y))
  if (tag === 505 && rect.size) return encodeBytesField(505, vector2(rect.size.x, rect.size.y))
  if (tag === 506 && rect.pivot) return encodeBytesField(506, vector2(rect.pivot.x, rect.pivot.y))
  // 508 = { 3: float32 度 }：只换 Z，消息里别的字段（若有）原样留着；目标没有这段就新建。
  if (tag === 508 && rect.rotation && rect.rotation.z != null) {
    const angle = encodeField(3, 5, Number(rect.rotation.z) || 0)
    if (!existingBytes) return encodeBytesField(508, angle)
    const inner = parseFields(existingBytes)
    if (inner.some((field) => field.tag === 3)) {
      return encodeBytesField(508, rebuild(existingBytes, (field) => (field.tag === 3 ? angle : undefined)))
    }
    return encodeBytesField(508, Buffer.concat([existingBytes, angle]))
  }
  return undefined
}

function patchRectFields(bytes, rect, { append = false } = {}) {
  const existing = new Set(parseFields(bytes).filter((field) => field.wire === 2).map((field) => field.tag))
  const body = rebuild(bytes, (field) => (field.wire === 2 ? rectFieldFor(field.tag, rect, field.value) : undefined))
  if (!append) return body
  // 明确按平台指定字段时（导出路径），原档没写的字段按 tag 顺序补在末尾；
  // protobuf 不要求字段有序，但打乱既有顺序会让 diff 难看，所以只追加缺失的。
  const appended = RECT_FIELD_ORDER.filter((tag) => !existing.has(tag)).map((tag) => rectFieldFor(tag, rect)).filter(Boolean)
  return appended.length ? Buffer.concat([body, ...appended]) : body
}

function patchTransform(bytes, edit) {
  return rebuild(bytes, (field) => {
    if (field.tag !== 12 || field.wire !== 2) return undefined
    const platforms = rebuild(field.value, (platform) => {
      if (platform.tag !== 501 || platform.wire !== 2) return undefined
      const index = takeVarint(parseFields(platform.value), 501)?.value ?? 0
      const perPlatform = edit.rects?.[index] ?? null
      const explicitSize = edit.sizes?.[index] ?? null
      let rect = perPlatform ? { ...perPlatform } : null
      if (explicitSize) rect = { ...(rect || {}), size: explicitSize }
      // 全局 --set-size 只改「本来就写了尺寸」的平台，不凭空补字段。
      if (!rect && edit.size) rect = { size: edit.size }
      if (!rect) return undefined
      const next = rebuild(platform.value, (part) => (part.tag === 502 && part.wire === 2
        ? encodeBytesField(502, patchRectFields(part.value, rect, { append: Boolean(perPlatform || explicitSize) }))
        : undefined))
      return encodeBytesField(501, next)
    })
    return encodeBytesField(12, platforms)
  })
}

function patchDetails(bytes, edit) {
  const wantsTextBox = edit.text != null || edit.fontSize != null
  const wantsTransform = Boolean(edit.size || edit.sizes || edit.rects)
  return rebuild(bytes, (field) => {
    if (wantsTextBox && field.tag === 19 && field.wire === 2) return encodeBytesField(19, patchTextBox(field.value, edit))
    if (wantsTransform && field.tag === 13 && field.wire === 2) return encodeBytesField(13, patchTransform(field.value, edit))
    return undefined
  })
}

function patchDataRow(bytes, edit) {
  const wantsDetails = edit.text != null || edit.fontSize != null || edit.size || edit.sizes || edit.rects
  return rebuild(bytes, (field) => {
    if (edit.name != null && field.tag === 12 && field.wire === 2) return encodeBytesField(12, patchName(field.value, edit.name))
    if (wantsDetails && field.tag === 503 && field.wire === 2) return encodeBytesField(503, patchDetails(field.value, edit))
    return undefined
  })
}

// 替换路径上的一个字段，缺失时追加；旁边的未知字段保留原始字节。
function setImageField(bytes, tag, wire, update) {
  const fields = parseFields(bytes)
  const matches = fields.filter(field => field.tag === tag)
  if (matches.length > 1 || (matches.length && matches[0].wire !== wire)) {
    throw new Error(`图片组件的字段 ${tag} 重复或类型异常`)
  }
  const previous = matches[0]
  const replacement = encodeField(tag, wire, update(previous?.value))
  if (!previous) return Buffer.concat([bytes, replacement])
  return Buffer.concat(fields.map(field => field === previous ? replacement : field.raw))
}

function patchImage(wrapper, imageId, color) {
  if (imageId != null && (!Number.isInteger(imageId) || !isKnownImageId(imageId))) throw new Error(`目标编号 ${imageId} 不在静态图库中`)
  if (color != null && (!Number.isInteger(color) || color < 0 || color > 0xffffffff)) throw new Error('图片颜色必须是 32 位无符号 ARGB')
  const fields = parseFields(wrapper)
  const rows = fields.filter(field => field.tag === 505 && field.wire === 2 && takeVarint(parseFields(field.value), 501)?.value === 21)
  if (rows.length !== 1) throw new Error('图片写回需要唯一的图片组件（21）')
  const row = rows[0]
  const patched = setImageField(row.value, 503, 2, (details = Buffer.alloc(0)) =>
    setImageField(details, 31, 2, (image = Buffer.alloc(0)) => {
      let next = image
      if (imageId != null) {
        if (!isDirectStaticImage(parseFields(image))) throw new Error('原图没有可确认的静态图库直接编号')
        next = setImageField(next, 2, 0, () => imageId)
      }
      if (color != null) next = setImageField(next, 4, 0, () => color)
      return next
    }))
  return Buffer.concat(fields.map(field => field === row ? encodeBytesField(505, patched) : field.raw))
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
    let wrapper = field.value
    const { imageId, imageColor, ...otherEdits } = edit
    if (Object.keys(otherEdits).length) {
      wrapper = rebuild(wrapper, (inner) => (inner.tag === 505 && inner.wire === 2
        ? encodeBytesField(505, patchDataRow(inner.value, otherEdits))
        : undefined))
    }
    if (imageId != null || imageColor != null) wrapper = patchImage(wrapper, imageId, imageColor)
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
