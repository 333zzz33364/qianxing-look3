// 合成一份最小 .gil：只用本仓库的 wire 编码器拼，不依赖任何外部样本。
//
// 结构完全按 types/ui_control_group.proto 的字段号来，够覆盖读路径：
//   根容器「根」→ 图片子控件「图标」（触屏平台固定尺寸）、文本框「说明」、
//   一条内置 HUD（组件 3 → 摇杆）、一条没见过组件的控件（类型应为空）。

import { encodeVarint, encodeBytesField, encodeStringField, encodeField } from '../gil/wire.js'

const vec2 = (x, y) => Buffer.concat([encodeField(501, 5, x), encodeField(502, 5, y)])
const vec3 = (x, y, z) => Buffer.concat([encodeField(1, 5, x), encodeField(2, 5, y), encodeField(3, 5, z)])

const rect = ({ size = null, anchorMin = [0, 0], anchorMax = [1, 1] } = {}) => {
  const parts = [
    encodeBytesField(501, vec3(1, 1, 1)),
    encodeBytesField(502, vec2(anchorMin[0], anchorMin[1])),
    encodeBytesField(503, vec2(anchorMax[0], anchorMax[1])),
  ]
  if (size) parts.push(encodeBytesField(505, vec2(size[0], size[1])), encodeBytesField(506, vec2(0.5, 0.5)))
  return Buffer.concat(parts)
}

const platform = (index, transform) => Buffer.concat([
  ...(index === 0 ? [] : [encodeField(501, 0, index)]),
  encodeBytesField(502, transform),
])

// 一条 Data 行：501 组件编号、502 行 id、可选 oneof、可选 Details（13 变换 / 19 文本框）。
const dataRow = (component, id, { name, builtinId, platforms, textbox } = {}) => {
  const parts = [encodeField(501, 0, component), encodeField(502, 0, id)]
  if (name !== undefined) parts.push(encodeBytesField(12, encodeStringField(501, name)))
  if (builtinId !== undefined) parts.push(encodeBytesField(13, encodeField(501, 0, builtinId)))
  const details = []
  if (platforms) {
    const list = Buffer.concat(platforms.map((item) => encodeBytesField(501, platform(item.index, item.transform))))
    details.push(encodeBytesField(13, encodeBytesField(12, list)))
  }
  if (textbox) {
    const fields = [encodeField(502, 0, textbox.fontSize ?? 18)]
    if (textbox.text !== undefined) fields.push(encodeBytesField(505, encodeStringField(501, textbox.text)))
    details.push(encodeBytesField(19, Buffer.concat(fields)))
  }
  if (details.length) parts.push(encodeBytesField(503, Buffer.concat(details)))
  return Buffer.concat(parts)
}

const wrapper = ({ guid, parent, children = [], rows = [] }) => {
  const parts = [encodeField(501, 0, guid)]
  if (children.length) parts.push(encodeBytesField(503, Buffer.concat(children.map((value) => encodeVarint(value)))))
  if (parent !== undefined) parts.push(encodeField(504, 0, parent))
  for (const row of rows) parts.push(encodeBytesField(505, row))
  return Buffer.concat(parts)
}

function container(payload, kind = 2) {
  const head = Buffer.alloc(20)
  head.writeUInt32BE(1, 4)
  head.writeUInt32BE(0x326, 8)
  head.writeUInt32BE(kind, 12)
  head.writeUInt32BE(payload.length, 16)
  const out = Buffer.concat([head, payload, Buffer.from([0x00, 0x00, 0x06, 0x79])])
  out.writeUInt32BE(out.length - 4, 0)
  return out
}

export const LEVEL_NAME = '合成关卡'

export function buildGil() {
  const wrappers = [
    wrapper({
      guid: 100,
      rows: [
        dataRow(2, 1, { name: '根' }),
        dataRow(1, 2, { platforms: [{ index: 0, transform: rect() }, { index: 1, transform: rect({ anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5] }) }] }),
      ],
      children: [101, 102, 103, 104],
    }),
    wrapper({
      guid: 101,
      parent: 100,
      rows: [
        dataRow(2, 3, { name: '图标' }),
        dataRow(21, 4),
        dataRow(1, 5, { platforms: [{ index: 0, transform: rect() }, { index: 1, transform: rect({ size: [120, 64] }) }] }),
      ],
    }),
    wrapper({
      guid: 102,
      parent: 100,
      rows: [dataRow(2, 6, { name: '说明' }), dataRow(9, 7, { textbox: { fontSize: 24, text: '第一行\n第二行' } })],
    }),
    wrapper({ guid: 103, parent: 100, rows: [dataRow(2, 8, { name: '摇杆位' }), dataRow(3, 9, { builtinId: 5 })] }),
    wrapper({ guid: 104, parent: 100, rows: [dataRow(2, 10, { name: '陌生控件' }), dataRow(99, 11)] }),
  ]
  const ui = Buffer.concat(wrappers.map((item) => encodeBytesField(502, item)))
  const scripts = encodeBytesField(
    1,
    Buffer.concat([encodeField(1, 0, 7), encodeStringField(2, 'main.lua'), encodeStringField(3, 'main.lua'), encodeStringField(5, 'print("合成")\nreturn 1\n')]),
  )
  const payload = Buffer.concat([
    encodeStringField(2, LEVEL_NAME),
    encodeBytesField(9, ui),
    encodeField(42, 0, 1),
    encodeBytesField(50, scripts),
  ])
  return container(payload)
}
