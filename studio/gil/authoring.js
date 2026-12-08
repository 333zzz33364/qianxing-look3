// .gil 段 9 控件组 → look3 的 Authoring 工程种子（只读预览用）。
//
// 目的是「在 Look2 里看一眼别人的界面」，不是往返转换：几何按四平台换算（键盘/触屏/主机手柄/移动端手柄），
// 类型按语义表映射到 look3 的 12 种控件，映射不了的统一落到容器节点并保留原名与组件编号。
// 不产生脚本挂载、不写回 .gil。

import { createNode } from '../ui/authoring.js'
import { PLATFORMS, LAYOUT_SCHEMA_VERSION } from '../constants.js'

// .gil 的平台下标 → look3 的平台键（顺序一致：键盘、触屏、主机手柄、移动端手柄）
const PLATFORM_KEYS = PLATFORMS

const KIND_BY_TYPE = {
  文本框: 'textbox',
  图片: 'image',
  交互按钮: 'button',
  自定义按钮: 'button',
  交互页关闭按钮: 'button',
  订阅奇匠按钮: 'button',
  界面动效: 'animation',
  全屏界面动效: 'fullscreen',
}

const kindFor = (entry) => {
  const type = entry.type?.name ?? ''
  if (type === '客户端控件容器') return 'container'
  return KIND_BY_TYPE[type] ?? 'container'
}

// .gil 的 RectTransform → look3 的 RectTransform。缺字段时按「锚点撑满 / 居中定尺寸」兜底。
function transformOf(rect, size) {
  if (!rect) {
    return size
      ? { scale: { x: 1, y: 1, z: 1 }, rotation: { x: 0, y: 0, z: 0 }, anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, offset: { x: 0, y: 0 }, size: { x: size.x, y: size.y }, pivot: { x: 0.5, y: 0.5 } }
      : { scale: { x: 1, y: 1, z: 1 }, rotation: { x: 0, y: 0, z: 0 }, anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 1 }, offset: { x: 0, y: 0 }, size: { x: 0, y: 0 }, pivot: { x: 0.5, y: 0.5 } }
  }
  return {
    scale: rect.scale ?? { x: 1, y: 1, z: 1 },
    // 段 9 只存绕 Z 的角度（度），X/Y 倾转没有；不读它的话舞台上层级朝向会全歪。
    rotation: { x: 0, y: 0, z: Number(rect.rotation?.z ?? 0) || 0 },
    anchorMin: rect.anchorMin ?? { x: 0, y: 0 },
    anchorMax: rect.anchorMax ?? { x: 1, y: 1 },
    offset: rect.offset ?? { x: 0, y: 0 },
    size: rect.size ?? { x: 0, y: 0 },
    pivot: rect.pivot ?? { x: 0.5, y: 0.5 },
  }
}

function transformByPlatform(entry, isRoot) {
  const byPlatform = {}
  const rects = new Map((entry.platforms ?? []).map((platform) => [platform.platform, platform.rect]))
  const hasAnyRect = rects.size > 0
  for (const [index, key] of PLATFORM_KEYS.entries()) {
    byPlatform[key] = transformOf(rects.get(index) ?? null, hasAnyRect ? null : entry.size)
  }
  // 空控件（没有任何平台的变换）按根容器处理：锚点撑满，避免在舞台中间冒出一个 0 尺寸方块。
  if (!hasAnyRect && !isRoot) return byPlatform
  return byPlatform
}

function buildNode(entry, isRoot) {
  const kind = kindFor(entry, isRoot)
  const extras = {
    guid: Number.isSafeInteger(Number(entry.guid)) ? Number(entry.guid) : 0,
    name: entry.name || entry.type?.name || '控件',
    transformByPlatform: transformByPlatform(entry, isRoot),
    isRootContainer: isRoot,
  }
  if (kind === 'image') {
    if (entry.imageId != null) extras.imageId = entry.imageId
    if (entry.imageColor != null) extras.imageColor = entry.imageColor
  }
  if ((kind === 'animation' || kind === 'fullscreen') && entry.animationId != null) {
    extras.animationId = String(entry.animationId)
  }
  if (kind === 'textbox') {
    // .gil 的文本框不一定带文案；没有就显示控件名，否则预览里是一片空白框。
    const text = entry.textbox?.text ?? ''
    extras.text = text || entry.name || entry.type?.name || ''
    if (entry.textbox?.fontSize) extras.fontSize = entry.textbox.fontSize
  }
  const node = createNode(kind, extras)
  if (entry.type?.name) node.meta = { ...(node.meta ?? {}), gilType: entry.type.name }
  if (kind === 'image' && typeof entry.directImageId === 'boolean') node.meta.gilDirectImageId = entry.directImageId
  if (kind === 'image' && Object.hasOwn(entry, 'imageId')) node.meta.gilImportedImageId = entry.imageId
  // 记录打开时的颜色，导出时可区分用户改白与旧预览的默认白色。
  if (kind === 'image' && Object.hasOwn(entry, 'imageColor')) node.meta.gilImportedImageColor = node.imageColor
  if (kind === 'image' && entry.imageBinding) node.meta.gilImageBinding = entry.imageBinding
  // 自定义形状：{ assetId 图元/图库 id, color 0xAARRGGBB, slice? }。舞台据此直接画图元或图库贴图。
  if (entry.shape) {
    node.meta = {
      ...(node.meta ?? {}),
      gilShape: {
        assetId: entry.shape.assetId ?? null,
        color: entry.shape.color ?? null,
        ...(entry.shape.slice ? { slice: true } : {}),
      },
    }
  }
  if (entry.type?.conf === 'builtin' && entry.type.builtinId != null) node.meta = { ...(node.meta ?? {}), gilBuiltinId: entry.type.builtinId }
  if (entry.components?.length) node.meta = { ...(node.meta ?? {}), gilComponents: entry.components.map((component) => component.component) }
  node.children = entry.nodes.map((child) => buildNode(child, false))
  return node
}

export function gilToSeed(ui, { name = '从 .gil 打开的界面', sourceFile = '' } = {}) {
  if (!ui?.tree?.length) throw new Error('.gil 里没有界面控件组，无法生成预览')
  // look3 的工程根固定是「客户端控件容器 → 容器节点」两层，界面控件挂在里面那层。
  const server = createNode('server-container', { name: name || '客户端控件容器' })
  const container = createNode('container', { name: '界面', isRootContainer: true })
  container.children = ui.tree.map((entry) => buildNode(entry, false))
  server.children = [container]
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    version: 1,
    meta: {
      name: name || server.name,
      assetType: 'server-control-template',
      sourceFormat: 'gil',
      sourceFile,
    },
    root: server,
  }
}
