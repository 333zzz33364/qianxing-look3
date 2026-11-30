// 段 50（客户端脚本表）→ 脚本行。每行：1 id、2 名字、3 路径、5 源码。
//
// 脚本挂在哪条控件上由界面的控件资产决定，段 50 只是「整关有哪些脚本」；
// 这里只读内容，不做挂载推断。

import { createHash } from 'node:crypto'
import { parseFields, takeBytes, takeVarint, decodeText } from './wire.js'
import { sectionOf } from './container.js'

export function parseScripts(gil, { includeSource = false } = {}) {
  const section = sectionOf(gil, 50)
  if (!section) return { count: 0, rows: [], sectionBytes: 0 }
  const rows = parseFields(section.value)
    .filter((field) => field.tag === 1 && field.wire === 2)
    .map((field) => {
      const fields = parseFields(field.value)
      const source = takeBytes(fields, 5)?.value ?? Buffer.alloc(0)
      const text = source.length ? decodeText(source) : ''
      return {
        id: takeVarint(fields, 1)?.value ?? null,
        name: decodeText(takeBytes(fields, 2)?.value ?? Buffer.alloc(0)),
        path: decodeText(takeBytes(fields, 3)?.value ?? Buffer.alloc(0)),
        bytes: source.length,
        lines: text ? text.split('\n').length : 0,
        sha256: source.length ? createHash('sha256').update(source).digest('hex') : null,
        ...(includeSource ? { source: text } : {}),
      }
    })
  return { count: rows.length, rows, sectionBytes: section.value.length }
}
