// GIL/GIA 的 protobuf-like wire 读写：只做 varint 与「tag + wire + 载荷」的解析/重编码，
// 不对存档做完整语义建模。字段号在这里没有名字，名字由上层（container / ui / scripts）给。

export function readVarint(buf, offset) {
  let value = 0
  let shift = 0
  let i = offset
  while (i < buf.length) {
    const byte = buf[i]
    i += 1
    value += (byte & 0x7f) * 2 ** shift
    if ((byte & 0x80) === 0) return { value, next: i }
    shift += 7
    if (shift > 49) throw new Error(`varint 过长（offset=${offset}）`)
  }
  throw new Error(`varint 越界（offset=${offset}）`)
}

export function encodeVarint(value) {
  let n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`不是合法的非负整数：${value}`)
  const out = []
  while (n >= 0x80) {
    out.push((n % 0x80) | 0x80)
    n = Math.floor(n / 0x80)
  }
  out.push(n)
  return Buffer.from(out)
}

export function parseFields(buf) {
  const fields = []
  let i = 0
  while (i < buf.length) {
    const start = i
    const key = readVarint(buf, i)
    i = key.next
    const tag = Math.floor(key.value / 8)
    const wire = key.value % 8
    let value
    if (wire === 0) {
      const v = readVarint(buf, i)
      value = v.value
      i = v.next
    } else if (wire === 2) {
      const len = readVarint(buf, i)
      i = len.next
      const end = i + len.value
      if (end > buf.length) throw new Error(`字段 ${tag} 长度越界`)
      value = buf.subarray(i, end)
      i = end
    } else if (wire === 1) {
      if (i + 8 > buf.length) throw new Error(`字段 ${tag} 固定 64 位越界`)
      value = buf.subarray(i, i + 8)
      i += 8
    } else if (wire === 5) {
      if (i + 4 > buf.length) throw new Error(`字段 ${tag} 固定 32 位越界`)
      value = buf.subarray(i, i + 4)
      i += 4
    } else {
      throw new Error(`不支持的 wire 类型 ${wire}（offset=${start}）`)
    }
    fields.push({ tag, wire, value, raw: buf.subarray(start, i) })
  }
  return fields
}

export function encodeField(tag, wire, value) {
  const key = encodeVarint(tag * 8 + wire)
  if (wire === 0) return Buffer.concat([key, encodeVarint(value)])
  if (wire === 2) {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8')
    return Buffer.concat([key, encodeVarint(body.length), body])
  }
  if (wire === 5) {
    const body = Buffer.alloc(4)
    body.writeFloatLE(Number(value), 0)
    return Buffer.concat([key, body])
  }
  throw new Error(`暂不支持写 wire=${wire}`)
}

export function encodeBytesField(tag, bytes) {
  return encodeField(tag, 2, bytes)
}

export function encodeStringField(tag, text) {
  return encodeField(tag, 2, Buffer.from(String(text), 'utf8'))
}

// packed varint 数组（同一字段重复出现时按出现顺序展开）。
export function readPackedVarints(bytes) {
  const out = []
  let i = 0
  while (i < bytes.length) {
    const v = readVarint(bytes, i)
    out.push(v.value)
    i = v.next
  }
  return out
}

export function takeVarint(fields, tag) {
  return fields.find((field) => field.tag === tag && field.wire === 0) ?? null
}

export function takeBytes(fields, tag) {
  return fields.find((field) => field.tag === tag && field.wire === 2) ?? null
}

export function decodeText(bytes) {
  return Buffer.from(bytes ?? []).toString('utf8')
}
