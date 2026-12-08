// 段 9（界面控件组）→ 控件树。
//
// 结构（types/ui_control_group.proto）：
//   段 9 = { 502 ContentWrapper × N }
//   ContentWrapper = { 501 guid, 502 Info[], 503 children(packed), 504 parent, 505 Data[] }
//   Data = { 501 组件编号, 502 组件 id, 11..19 之一（12 名字 / 13 内置编号 / …），503 Details{ 13 变换 | 19 文本框 } }
//   变换 = { 11 内置 | 12 多平台{ 501 Platform[]{ 501 平台, 502 RectTransform } } }
//   RectTransform = { 501 scale(Vector3) 502 anchorMin 503 anchorMax 504 offset 505 size 506 pivot }
//   Vector3 用 tag 1/2/3，Vector2 用 501/502——两层编号不同，别混。
//
// 组件编号是「这条控件挂了哪些功能模块」，不互斥；类型靠「命中的 match 最长的那条规则」命名，
// 带组件 3 的是引擎内置 HUD（值查 BUILTIN）。

import { parseFields, readPackedVarints, takeBytes, takeVarint, decodeText } from './wire.js'
import { sectionOf } from './container.js'
import { isKnownImageId } from '../assets/catalog.js'

export const PLATFORM_NAMES = ['键盘', '触屏', '手柄-主机', '手柄-移动端']

export const COMPONENT_NAMES = {
  1: '变换（四平台 RectTransform）',
  2: '名字',
  3: '内置控件编号',
  4: '基础项（语义未确认）',
  7: '交互按钮',
  8: '弹窗',
  9: '文本框',
  10: '进度条',
  11: '计时器',
  12: '计分板',
  13: '面板',
  14: '面板附加',
  15: '面板附加',
  16: '面板附加',
  18: '道具展示',
  20: '关闭按钮标记',
  21: '图片',
  22: '界面动效',
  23: '悬浮交互页',
  24: '悬浮交互页附加',
  25: '悬浮交互页附加',
  26: '悬浮交互页附加',
  27: '未确认（只出现在无名字的根条目上）',
  28: '图文输入框',
  33: '自定义按钮',
  34: '自定义开关',
  35: '自定义按钮附加',
  36: '自定义开关附加',
  37: '按钮类公共',
  39: '全屏界面动效',
  42: '关闭按钮附加',
  47: '进度条附加',
  51: '特殊数字',
  53: '状态显示区',
  54: '状态显示区附加',
  55: '状态显示区附加',
  56: '状态显示区附加',
  57: '消息队列',
  58: '消息队列附加',
  59: '消息队列附加',
  60: '消息队列附加',
  61: '订阅奇匠按钮',
  62: '客户端控件容器',
  63: '自定义容器',
  67: '自定义容器附加',
  68: '网格变体',
  73: '形状附加',
  74: '形状附加',
}

export const BUILTIN_NAMES = {
  1: '小地图',
  2: '技能区',
  3: '队伍信息',
  4: '角色生命值条',
  5: '摇杆',
  6: '造物生命值条',
  7: '退出按钮',
  8: '语音',
  9: '选项卡',
  10: '聊天按钮',
  11: '网络状态',
  12: '挣扎按钮',
  18: '语音聊天按钮',
  19: '语音聊天提示队列',
}

// 规则来源：存档解析/控件对照/1.gil（编辑器里建的「控件字典」关卡，2026-11-22）。
const TYPE_RULES = [
  { match: [9], name: '文本框' },
  { match: [21], name: '图片' },
  { match: [22], name: '界面动效' },
  { match: [39], name: '全屏界面动效' },
  { match: [51], name: '特殊数字' },
  { match: [7], name: '交互按钮' },
  { match: [18], name: '道具展示' },
  { match: [33, 35, 37], name: '自定义按钮' },
  { match: [34, 36, 37], name: '自定义开关' },
  { match: [20, 33, 35, 37, 42], name: '交互页关闭按钮' },
  { match: [8], name: '弹窗' },
  { match: [23, 24, 25, 26], name: '悬浮交互页' },
  { match: [12], name: '计分板' },
  { match: [11], name: '计时器' },
  { match: [28], name: '图文输入框' },
  { match: [53, 54, 55, 56], name: '状态显示区' },
  { match: [57, 58, 59, 60], name: '消息队列' },
  { match: [62], name: '客户端控件容器' },
  { match: [61], name: '订阅奇匠按钮' },
  { match: [13, 14, 15, 16], name: '面板' },
  { match: [10, 47], name: '进度条' },
  { match: [63, 67, 73, 74], name: '自定义形状（网格 + 描边/顶点色）', conf: 'infer' },
  { match: [63, 67, 68], name: '自定义容器 / 网格变体', conf: 'infer' },
  { match: [63, 67], name: '自定义容器', conf: 'infer' },
].sort((a, b) => b.match.length - a.match.length)

// 控件类型：内置 HUD 优先；否则取命中的最长规则；都不中就是空（表示这份存档里没见过）。
export function controlType(components) {
  const has = new Set(components.map((component) => component.component))
  const builtinId = components.find((component) => component.component === 3 && component.builtinId != null)?.builtinId
  if (builtinId != null) return { name: BUILTIN_NAMES[builtinId] ?? `内置控件 #${builtinId}`, conf: 'builtin', builtinId }
  for (const rule of TYPE_RULES) {
    if (rule.match.every((id) => has.has(id))) return { name: rule.name, conf: rule.conf ?? 'dict' }
  }
  return { name: '', conf: '', builtinId: null }
}

function readVector(bytes, tags) {
  if (!bytes) return null
  const fields = parseFields(bytes)
  const pick = (tag) => {
    const field = fields.find((item) => item.tag === tag && item.wire === 5)
    return field ? Number(field.value.readFloatLE(0).toFixed(3)) : null
  }
  const values = tags.map(pick)
  if (values.some((value) => value === null)) return null
  return tags.length === 2 ? { x: values[0], y: values[1] } : { x: values[0], y: values[1], z: values[2] }
}

// 旋转藏在 RectTransform.508 = { 3: float32 } 里，单位是**度**（不是弧度）。
// 实测 21 份存档 18,144 条：取值全是 ±350 内的度数，45 / -45 / 90 / -90 / 180 / 75 / 105，
// 以及旋转出来的 atan 值 -26.565 / 153.435（=180-26.565）。没有这一项就是 0°。
function readRotation(bytes) {
  if (!bytes) return 0
  let fields
  try { fields = parseFields(bytes) } catch { return 0 }
  const field = fields.find((item) => item.tag === 3)
  if (!field) return 0
  if (typeof field.value === 'number') return field.value
  return Buffer.isBuffer(field.value) && field.value.length >= 4 ? field.value.readFloatLE(0) : 0
}

function readRect(bytes) {
  const fields = parseFields(bytes)
  const bytes5 = (tag) => takeBytes(fields, tag)?.value ?? null
  return {
    scale: readVector(bytes5(501), [1, 2, 3]),
    anchorMin: readVector(bytes5(502), [501, 502]),
    anchorMax: readVector(bytes5(503), [501, 502]),
    offset: readVector(bytes5(504), [501, 502]),
    size: readVector(bytes5(505), [501, 502]),
    pivot: readVector(bytes5(506), [501, 502]),
    // 只有绕 Z 的一个角；X/Y 倾转不在段 9 里（实测各平台三个轴里只存了这一个数）。
    rotation: { z: readRotation(bytes5(508)) },
  }
}

function readTextBox(bytes) {
  const fields = parseFields(bytes)
  const fontSize = takeVarint(fields, 502)?.value ?? null
  const wrapped = takeBytes(fields, 505)?.value ?? null
  let text = null
  if (wrapped) {
    let raw = wrapped
    // 505 是 Wrapper.String（外面再包一层 501），直接解码会把 wrapper 头当正文。
    try {
      const inner = takeBytes(parseFields(raw), 501)?.value ?? null
      if (inner) raw = inner
    } catch {}
    text = decodeText(raw).replace(/\r\n/g, '\n')
  }
  return { fontSize, text }
}

// 真实存档中，直接图库编号和控件引用、变量名使用不同的字段组合。
export function isDirectStaticImage(fields) {
  const ids = fields.filter(field => field.tag === 2)
  if (ids.length !== 1 || ids[0].wire !== 0 || !isKnownImageId(ids[0].value)) return false
  return fields.every(field => {
    if (field.tag === 1) return field.wire === 0 && field.value === 0
    if ([6, 7, 10].includes(field.tag)) return field.wire === 2 && field.value.length === 0
    return true
  })
}

// 非直接静态图片（Details.31）的绑定模式：变量名绑定 / 运行时 GUID 引用 / 空图。
function readImageBinding(imageFields) {
  const refOf = (tag) => {
    const raw = takeBytes(imageFields, tag)?.value ?? null
    if (!raw || !raw.length) return null
    try { return takeVarint(parseFields(raw), 4)?.value ?? null } catch { return null }
  }
  const refGuid = refOf(6) ?? refOf(10)
  const tag3 = takeBytes(imageFields, 3)?.value ?? null
  if (tag3 && tag3.length) {
    try {
      const nameBytes = takeBytes(parseFields(tag3), 502)?.value ?? null
      const name = nameBytes ? decodeText(nameBytes).trim() : ''
      if (name) return { mode: 'variable', name, ...(refGuid != null ? { guid: refGuid } : {}) }
    } catch {}
  }
  const tag7 = takeBytes(imageFields, 7)?.value ?? null
  if (tag7 && tag7.length) {
    const name = decodeText(tag7).trim()
    if (name) return { mode: 'variable', name, ...(refGuid != null ? { guid: refGuid } : {}) }
  }
  if (refGuid != null) return { mode: 'ref', guid: refGuid }
  return { mode: 'empty' }
}

function readData(bytes) {
  const fields = parseFields(bytes)
  const row = {
    component: takeVarint(fields, 501)?.value ?? null,
    id: takeVarint(fields, 502)?.value ?? null,
    valueTag: null,
    name: null,
    builtinId: null,
    platforms: null,
    transformKind: 'none',
    textbox: null,
    imageId: null,
    directImageId: false,
    imageColor: null,
    imageBinding: null,
    animationId: null,
    shape: null,
  }
  const value = fields.find((field) => field.wire === 2 && field.tag !== 503) ?? null
  if (value) {
    row.valueTag = value.tag
    if (value.tag === 12) {
      const text = takeBytes(parseFields(value.value), 501)?.value ?? null
      if (text) row.name = decodeText(text)
    } else if (value.tag === 13) {
      row.builtinId = takeVarint(parseFields(value.value), 501)?.value ?? null
    }
  }
  const details = takeBytes(fields, 503)?.value ?? null
  if (details) {
    const detailFields = parseFields(details)
    const transform = takeBytes(detailFields, 13)?.value ?? null
    if (transform) {
      const transformFields = parseFields(transform)
      const multi = takeBytes(transformFields, 12)?.value ?? null
      const builtinTransform = takeBytes(transformFields, 11)?.value ?? null
      row.transformKind = builtinTransform ? 'builtin' : multi ? 'custom' : 'unknown'
      if (multi) {
        row.platforms = parseFields(multi)
          .filter((field) => field.tag === 501 && field.wire === 2)
          .map((field) => {
            const platformFields = parseFields(field.value)
            // 平台 0（键盘）是 proto 默认值，存档里不写这个字段，读出来是 undefined。
            const platform = takeVarint(platformFields, 501)?.value ?? 0
            const rect = takeBytes(platformFields, 502)?.value ?? null
            return { platform, platformName: PLATFORM_NAMES[platform] ?? String(platform), rect: rect ? readRect(rect) : null }
          })
      }
    }
    // 图片组件 Details.31：字段 2 是素材编号，字段 4 是 0xAARRGGBB。
    const imageBytes = takeBytes(detailFields, 31)?.value ?? null
    if (imageBytes) {
      const imageFields = parseFields(imageBytes)
      row.imageId = takeVarint(imageFields, 2)?.value ?? null
      row.directImageId = row.component === 21 && isDirectStaticImage(imageFields)
      row.imageColor = takeVarint(imageFields, 4)?.value ?? null
      if (row.component === 21 && !row.directImageId) row.imageBinding = readImageBinding(imageFields)
    }
    // 界面动效（组件 22）：Details.32.502；全屏界面动效（组件 39）：Details.49.501。
    if (row.component === 22) {
      const vfxBytes = takeBytes(detailFields, 32)?.value ?? null
      if (vfxBytes && vfxBytes.length) row.animationId = takeVarint(parseFields(vfxBytes), 502)?.value ?? null
    } else if (row.component === 39) {
      const vfxBytes = takeBytes(detailFields, 49)?.value ?? null
      if (vfxBytes && vfxBytes.length) row.animationId = takeVarint(parseFields(vfxBytes), 501)?.value ?? null
    }
    // 自定义形状（组件 63/67/73/74）：503 → 84 → { 502 颜色 0xAARRGGBB, 503 图元/图库 id, 504 九宫格拉伸 }。
    const shapeBytes = takeBytes(detailFields, 84)?.value ?? null
    if (shapeBytes) {
      const shapeFields = parseFields(shapeBytes)
      const color = takeVarint(shapeFields, 502)?.value ?? null
      const assetId = takeVarint(shapeFields, 503)?.value ?? null
      const slice = takeVarint(shapeFields, 504)?.value === 1
      if (color != null || assetId != null) row.shape = { assetId, color, ...(slice ? { slice: true } : {}) }
    }
    const textboxBytes = takeBytes(detailFields, 19)?.value ?? null
    if (textboxBytes) row.textbox = readTextBox(textboxBytes)
  }
  return row
}

function readWrapper(bytes, index) {
  const fields = parseFields(bytes)
  const childrenField = takeBytes(fields, 503)?.value ?? null
  const children = []
  if (childrenField) {
    try {
      children.push(...readPackedVarints(childrenField))
    } catch {
      children.length = 0
    }
  }
  const related = []
  for (const info of fields.filter((field) => field.tag === 502 && field.wire === 2)) {
    const relation = takeBytes(parseFields(info.value), 14)?.value ?? null
    if (!relation) continue
    const list = takeBytes(parseFields(relation), 501)?.value ?? null
    if (!list) continue
    try {
      related.push(...readPackedVarints(list))
    } catch {}
  }
  const dataRows = []
  for (const data of fields.filter((field) => field.tag === 505 && field.wire === 2)) {
    try {
      dataRows.push(readData(data.value))
    } catch (error) {
      dataRows.push({ error: error.message, component: null, id: null })
    }
  }
  const name = dataRows.find((row) => row.name)?.name ?? ''
  const transformRow = dataRows.find((row) => row.platforms)
  const rects = (transformRow?.platforms ?? []).filter((platform) => platform.rect)
  const firstRect = rects[0]?.rect ?? null
  // size 取「第一个真的给了宽高的平台」：键盘平台常常只有锚点，把它的 null 当尺寸会误判成全屏拉伸。
  const sizedRect = rects.find((platform) => platform.rect.size)?.rect ?? null
  const size = sizedRect?.size && typeof sizedRect.size.x === 'number' && typeof sizedRect.size.y === 'number' ? sizedRect.size : null
  const anchorsRect = sizedRect ?? firstRect
  const components = dataRows
    .filter((row) => row.component !== null && row.component !== undefined)
    .map((row) => ({ component: row.component, id: row.id, valueTag: row.valueTag, builtinId: row.builtinId ?? null }))
  const type = controlType(components)
  return {
    index,
    guid: takeVarint(fields, 501)?.value ?? null,
    parent: takeVarint(fields, 504)?.value ?? null,
    children,
    related,
    name,
    type,
    size,
    anchors: anchorsRect ? { anchorMin: anchorsRect.anchorMin, anchorMax: anchorsRect.anchorMax, offset: anchorsRect.offset } : null,
    platforms: transformRow?.platforms ?? null,
    transformKind: transformRow?.transformKind ?? 'none',
    textbox: dataRows.find((row) => row.textbox)?.textbox ?? null,
    imageId: dataRows.find((row) => row.imageId != null)?.imageId ?? null,
    directImageId: dataRows.some(row => row.directImageId),
    imageColor: dataRows.find((row) => row.imageColor != null)?.imageColor ?? null,
    imageBinding: dataRows.find((row) => row.imageBinding)?.imageBinding ?? null,
    animationId: dataRows.find((row) => row.animationId != null)?.animationId ?? null,
    shape: dataRows.find((row) => row.shape)?.shape ?? null,
    components,
  }
}

// 段 9 → 扁平条目 + 树。树按 children 列表排序；父级不在本段的条目当成根（存档被裁剪时会这样）。
export function parseControlGroups(gil) {
  const section = sectionOf(gil, 9)
  if (!section) return { count: 0, entries: [], roots: [], tree: [], sectionBytes: 0 }
  const wrappers = parseFields(section.value).filter((field) => field.tag === 502 && field.wire === 2)
  const entries = []
  for (let index = 0; index < wrappers.length; index += 1) {
    try {
      entries.push(readWrapper(wrappers[index].value, index))
    } catch (error) {
      entries.push({ index, guid: null, parent: null, children: [], related: [], name: '', type: { name: '', conf: '' }, components: [], error: error.message })
    }
  }
  const byGuid = new Map()
  for (const entry of entries) if (entry.guid !== null) byGuid.set(entry.guid, entry)
  const tree = []
  for (const entry of entries) {
    entry.nodes = entry.children.map((guid) => byGuid.get(guid)).filter(Boolean)
    // 只留向下的子引用；父引用会把整棵树串成环，JSON 序列化会直接爆。
    if (entry.parent === null || !byGuid.has(entry.parent)) tree.push(entry)
  }
  return {
    count: entries.length,
    entries,
    roots: tree,
    tree,
    byGuid,
    sectionBytes: section.value.length,
    orphanParents: entries.filter((entry) => entry.parent !== null && !byGuid.has(entry.parent)).map((entry) => entry.guid),
  }
}

const textBoxLabel = (entry) => {
  const text = entry.textbox?.text ?? ''
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat
}

// 打印用：按层级缩进，带类型、尺寸与文本首段。
export function formatControlTree(result, { limit = 400 } = {}) {
  const lines = []
  const walk = (entry, depth) => {
    if (lines.length >= limit) return
    const parts = [entry.name || '(无名)']
    if (entry.type?.name) parts.push(`[${entry.type.name}]`)
    if (entry.size) parts.push(`${entry.size.x}×${entry.size.y}`)
    if (entry.type?.conf === 'builtin') parts.push('内置')
    const text = textBoxLabel(entry)
    if (text) parts.push(`「${text}」`)
    lines.push(`${'  '.repeat(depth)}${parts.join(' ')}`)
    for (const child of entry.nodes) walk(child, depth + 1)
  }
  for (const root of result.tree) walk(root, 0)
  if (result.count > lines.length) lines.push(`…（还有 ${result.count - lines.length} 条未展开）`)
  return lines.join('\n')
}
