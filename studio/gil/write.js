// GIL 容器写回（最小闭环）：只做「顶层段整体替换 + 头尾长度重算」，不碰段内语义。
//
// 为什么先做这一层：段 9 控件树、段 4/5 实体、段 50 脚本之间是互相引用的，任何逐字段改动都要
// 保证引用还对得上；而顶层段替换可以做到「没改的字节一个都不动」，只要重算 20 字节头与 4 字节尾
// 就能产出结构自洽的存档。逐字段改写（控件几何/名字/文本）留到下一步，用同一套头和尾的算法。
//
// 写成新文件，永不覆盖输入：调用方（CLI）负责选输出路径。

import { encodeBytesField, encodeVarint, parseFields } from './wire.js'
import { HEADER_SIZE, KIND_NAMES, MAGIC, TRAILER } from './container.js'

const KIND_BY_NAME = Object.fromEntries(Object.entries(KIND_NAMES).map(([kind, name]) => [name, Number(kind)]))

// 20 字节头：总长-4 / 版本 1 / 魔数 0x326 / 类型 / payload 长度；尾固定 00 00 06 79。
export function encodeContainer({ kind, payload, version = 1 }) {
  if (!Number.isInteger(kind) || !KIND_NAMES[kind]) throw new Error(`未知的容器类型：${kind}`)
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const header = Buffer.alloc(HEADER_SIZE)
  header.writeUInt32BE(body.length + HEADER_SIZE + TRAILER.length - 4, 0)
  header.writeUInt32BE(version >>> 0, 4)
  header.writeUInt32BE(MAGIC, 8)
  header.writeUInt32BE(kind >>> 0, 12)
  header.writeUInt32BE(body.length, 16)
  return Buffer.concat([header, body, TRAILER])
}

export function kindOf(gil) {
  if (Number.isInteger(gil?.kind) && KIND_NAMES[gil.kind]) return gil.kind
  const named = KIND_BY_NAME[String(gil?.kindName || '')]
  if (named) return named
  throw new Error(`无法确定容器类型：${gil?.kindName ?? gil?.kind ?? '(空)'}`)
}

// 用新 payload 替换某个顶层段，其余段按原始字节原样拼回。
//   replaceSection(gil, 2, Buffer.from('新关卡名'))  → 新的整份文件
// keep 参数给测试用：inject=false 时只重编码，不替换任何段（恒等检查）。
export function replaceSection(gil, tag, payload, { expectCount = 1 } = {}) {
  const fields = Array.isArray(gil?.top) ? gil.top : parseFields(gil?.payload ?? Buffer.alloc(0))
  const matched = fields.filter((field) => field.tag === tag && field.wire === 2)
  if (!matched.length) throw new Error(`存档里没有段 ${tag}，不能凭空新增`)
  if (expectCount != null && matched.length !== expectCount) {
    throw new Error(`段 ${tag} 出现 ${matched.length} 次（期望 ${expectCount}），拒绝盲目替换`)
  }
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8')
  const parts = []
  let replaced = 0
  for (const field of fields) {
    if (field.tag === tag && field.wire === 2) {
      parts.push(encodeBytesField(tag, body))
      replaced += 1
    } else {
      parts.push(field.raw)
    }
  }
  if (!replaced) throw new Error(`段 ${tag} 没有被替换`)
  return encodeContainer({ kind: kindOf(gil), version: gil.version || 1, payload: Buffer.concat(parts) })
}

// 恒等重写：所有段原样拼回，只重算头尾。任何字节差异都说明编码器有问题。
export function rewriteIdentity(gil) {
  const fields = Array.isArray(gil?.top) ? gil.top : parseFields(gil?.payload ?? Buffer.alloc(0))
  return encodeContainer({ kind: kindOf(gil), version: gil.version || 1, payload: Buffer.concat(fields.map((field) => field.raw)) })
}

// 段 payload 之外的「未改动段」指纹，用来证明替换只落在目标段上。
export function sectionDigests(gil, { skipTags = [] } = {}) {
  const fields = Array.isArray(gil?.top) ? gil.top : parseFields(gil?.payload ?? Buffer.alloc(0))
  const digests = new Map()
  for (const field of fields) {
    if (skipTags.includes(field.tag)) continue
    const key = `${field.tag}:${field.wire}`
    const previous = digests.get(key) || []
    previous.push(createDigest(field.raw))
    digests.set(key, previous)
  }
  return digests
}

function createDigest(bytes) {
  // 只用于测试比对；不引入 crypto 依赖，简单 FNV-1a 足够发现字节差异。
  let hash = 0x811c9dc5
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${bytes.length}:${hash.toString(16)}`
}

export { encodeVarint }
