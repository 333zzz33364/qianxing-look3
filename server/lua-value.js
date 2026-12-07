const INT64_MIN = -(1n << 63n)
const INT64_MAX = (1n << 63n) - 1n

function requireInt64(value) {
  if (value < INT64_MIN || value > INT64_MAX) throw new RangeError('integer is outside the signed 64-bit range')
  return value
}

export function luaValueToJson(value) {
  return JSON.parse(JSON.stringify(value ?? null, (_, item) => {
    if (typeof item !== 'bigint') return item
    const number = Number(requireInt64(item))
    return Number.isSafeInteger(number) ? number : { $int64: item.toString() }
  }))
}

export function luaValueFromJson(value) {
  if (typeof value === 'bigint') return requireInt64(value)
  if (Array.isArray(value)) return value.map(luaValueFromJson)
  if (!value || typeof value !== 'object') return value
  const entries = Object.entries(value)
  if (entries.length === 1 && entries[0][0] === '$int64') {
    const text = entries[0][1]
    if (typeof text !== 'string' || !/^(?:0|-?[1-9][0-9]{0,18})$/.test(text)) {
      throw new TypeError('$int64 must be a signed decimal integer string')
    }
    const integer = requireInt64(BigInt(text))
    const number = Number(integer)
    return Number.isSafeInteger(number) ? number : integer
  }
  return Object.fromEntries(entries.map(([key, item]) => [key, luaValueFromJson(item)]))
}
