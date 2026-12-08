// 合成一份最小 .gil：只用本仓库的 wire 编码器拼，不依赖任何外部样本。
//
// 结构完全按 types/ui_control_group.proto 的字段号来，够覆盖读路径：
//   根容器「根」→ 图片子控件「图标」（触屏平台固定尺寸、转 -30°）、文本框「说明」、
//   一条内置 HUD（组件 3 → 摇杆）、一条没见过组件的控件（类型应为空）、一条自定义形状（组件 73 + Details.84）。

import { encodeVarint, encodeBytesField, encodeStringField, encodeField } from '../gil/wire.js'

const vec2 = (x, y) => Buffer.concat([encodeField(501, 5, x), encodeField(502, 5, y)])
const vec3 = (x, y, z) => Buffer.concat([encodeField(1, 5, x), encodeField(2, 5, y), encodeField(3, 5, z)])

const rect = ({ size = null, anchorMin = [0, 0], anchorMax = [1, 1], rotation = null } = {}) => {
  const parts = [
    encodeBytesField(501, vec3(1, 1, 1)),
    encodeBytesField(502, vec2(anchorMin[0], anchorMin[1])),
    encodeBytesField(503, vec2(anchorMax[0], anchorMax[1])),
  ]
  if (size) parts.push(encodeBytesField(505, vec2(size[0], size[1])), encodeBytesField(506, vec2(0.5, 0.5)))
  // 旋转在 508 = { 3: float32 度 }，和真实存档同构（见 studio/gil/ui.js 的 readRotation）。
  if (rotation !== null) parts.push(encodeBytesField(508, encodeField(3, 5, rotation)))
  return Buffer.concat(parts)
}

const platform = (index, transform) => Buffer.concat([
  ...(index === 0 ? [] : [encodeField(501, 0, index)]),
  encodeBytesField(502, transform),
])

// 一条 Data 行：501 组件编号、502 行 id、可选 oneof、可选 Details（13 变换 / 19 文本框 / 31 图片 / 32 界面动效 / 49 全屏动效 / 84 形状）。
const dataRow = (component, id, { name, builtinId, platforms, textbox, imageId, imageColor, imageFields = [], animationId, shape } = {}) => {
  const parts = [encodeField(501, 0, component), encodeField(502, 0, id)]
  if (name !== undefined) parts.push(encodeBytesField(12, encodeStringField(501, name)))
  if (builtinId !== undefined) parts.push(encodeBytesField(13, encodeField(501, 0, builtinId)))
  const details = []
  if (platforms) {
    const list = Buffer.concat(platforms.map((item) => encodeBytesField(501, platform(item.index, item.transform))))
    details.push(encodeBytesField(13, encodeBytesField(12, list)))
  }
  if (imageId !== undefined || imageColor !== undefined || imageFields.length) {
    const fields = []
    if (imageId !== undefined) fields.push(encodeField(2, 0, imageId))
    if (imageColor !== undefined) fields.push(encodeField(4, 0, imageColor))
    details.push(encodeBytesField(31, Buffer.concat([...fields, ...imageFields])))
  }
  if (animationId !== undefined && component === 22) {
    details.push(encodeBytesField(32, animationId === null ? Buffer.alloc(0) : encodeField(502, 0, animationId)))
  }
  if (animationId !== undefined && component === 39) {
    details.push(encodeBytesField(49, animationId === null ? Buffer.alloc(0) : encodeField(501, 0, animationId)))
  }
  // 自定义形状：Details.84 = { 502 颜色 0xAARRGGBB, 503 图元/图库 id, 504 九宫格拉伸 }。
  if (shape) {
    const parts84 = []
    if (shape.color !== undefined) parts84.push(encodeField(502, 0, shape.color >>> 0))
    if (shape.assetId !== undefined) parts84.push(encodeField(503, 0, shape.assetId))
    if (shape.slice) parts84.push(encodeField(504, 0, 1))
    details.push(encodeBytesField(84, Buffer.concat(parts84)))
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
export const TEMPLATE_NAME = '方块模板'
export const ENTITY_NAME = '箱子'
const GRAPH_NAME = '测试图'
const GRAPH_ID = 700
const NODE_TYPE = 200000

// 段 4：一个元件模板（.1 id、.2 类型、.6[.1==1].11.1 模板名）
const section4 = () => encodeBytesField(1, Buffer.concat([
  encodeField(1, 0, 500),
  encodeField(2, 0, 1),
  encodeBytesField(6, Buffer.concat([encodeField(1, 0, 1), encodeBytesField(11, encodeStringField(1, TEMPLATE_NAME))])),
]))

const vec3Field = (tag, x, y, z) => encodeBytesField(tag, Buffer.concat([encodeField(1, 5, x), encodeField(2, 5, y), encodeField(3, 5, z)]))

// 段 5：一个实体（变换 + 名字 + 挂一张节点图）
const section5 = () => encodeBytesField(1, Buffer.concat([
  encodeField(1, 0, 900),
  encodeBytesField(2, Buffer.concat([encodeField(1, 0, 500), encodeField(2, 0, 1)])),
  encodeBytesField(5, Buffer.concat([encodeField(1, 0, 1), encodeBytesField(11, encodeStringField(1, ENTITY_NAME))])),
  encodeBytesField(6, Buffer.concat([
    encodeField(1, 0, 1),
    encodeBytesField(11, Buffer.concat([vec3Field(1, 10, 0, 20), vec3Field(2, 0, 90, 0), vec3Field(3, 1, 1, 1)])),
  ])),
  encodeBytesField(6, Buffer.concat([
    encodeField(1, 0, 3),
    encodeBytesField(13, encodeBytesField(1, Buffer.concat([encodeBytesField(1, encodeField(2, 0, GRAPH_ID))]))),
  ])),
]))

// 段 27：一个装饰物定义（名字在 .4[.1==1].11 里，11 内层再包一层 .1）
const section27 = () => encodeBytesField(1, Buffer.concat([
  encodeField(1, 0, 1),
  encodeField(2, 0, 20001260),
  encodeField(3, 0, 1),
  encodeBytesField(4, Buffer.concat([encodeField(1, 0, 1), encodeBytesField(11, encodeStringField(1, '树'))])),
]))

// 段 10：一张图两个节点（节点 2.5 是类型 id，5/6 是坐标）
const node = ({ index, x, y }) => Buffer.concat([
  encodeField(1, 0, index),
  encodeBytesField(2, Buffer.concat([encodeField(1, 0, 10001), encodeField(2, 0, 20001), encodeField(3, 0, 22000), encodeField(5, 0, NODE_TYPE + index)])),
  encodeBytesField(4, encodeBytesField(1, encodeField(1, 0, 3))),
  encodeField(5, 5, x),
  encodeField(6, 5, y),
])

const section10 = () => encodeBytesField(1, encodeBytesField(1, Buffer.concat([
  encodeStringField(2, GRAPH_NAME),
  encodeBytesField(3, node({ index: 1, x: 100.5, y: 200.25 })),
  encodeBytesField(3, node({ index: 2, x: 300, y: 400 })),
])))

export function buildGil({ icon = { imageId: 110033 }, shape = { color: 0xa0969ca5, assetId: 100002 }, extras = [] } = {}) {
  const extraGuids = extras.map((item) => item.guid)
  const wrappers = [
    wrapper({
      guid: 100,
      rows: [
        dataRow(2, 1, { name: '根' }),
        dataRow(1, 2, { platforms: [{ index: 0, transform: rect() }, { index: 1, transform: rect({ anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5] }) }] }),
      ],
      children: [101, 102, 103, 104, 105, ...extraGuids],
    }),
    wrapper({
      guid: 101,
      parent: 100,
      rows: [
        dataRow(2, 3, { name: '图标' }),
        dataRow(21, 4, icon),
        // 触屏平台转了 -30°：读路径与「预览按角度摆正」都以这一条为锚。
        dataRow(1, 5, { platforms: [{ index: 0, transform: rect() }, { index: 1, transform: rect({ size: [120, 64], rotation: -30 }) }] }),
      ],
    }),
    wrapper({
      guid: 102,
      parent: 100,
      rows: [dataRow(2, 6, { name: '说明' }), dataRow(9, 7, { textbox: { fontSize: 24, text: '第一行\n第二行' } })],
    }),
    wrapper({ guid: 103, parent: 100, rows: [dataRow(2, 8, { name: '摇杆位' }), dataRow(3, 9, { builtinId: 5 })] }),
    wrapper({ guid: 104, parent: 100, rows: [dataRow(2, 10, { name: '陌生控件' }), dataRow(99, 11)] }),
    // 自定义形状：组件 63/67/73/74 四件套（真实存档里形状控件都带全）+ 73 的 Details.84
    // （默认颜色 0xA0969CA5、内置图元 100002 圆）。类型推断要求命中最长的 match，只给 73 会认不出来。
    wrapper({ guid: 105, parent: 100, rows: [
      dataRow(2, 12, { name: '形状' }),
      dataRow(63, 13), dataRow(67, 14), dataRow(74, 15),
      dataRow(73, 16, { shape }),
    ] }),
    ...extras.map((item) => wrapper({
      guid: item.guid,
      parent: 100,
      rows: [
        dataRow(2, item.guid * 10 + 1, { name: item.name }),
        ...(item.rows ?? []),
      ],
    })),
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

export { dataRow as gilDataRow }

// 场景 + 节点图版：在界面那份之上再加段 4 / 5 / 10 / 27。
export function buildFullGil() {
  const base = buildGil()
  const payload = Buffer.from(base.subarray(20, base.length - 4))
  const extra = Buffer.concat([
    encodeBytesField(4, section4()),
    encodeBytesField(5, section5()),
    encodeBytesField(10, section10()),
    encodeBytesField(27, section27()),
  ])
  return container(Buffer.concat([payload, extra]))
}
