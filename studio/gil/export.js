// 逐控件对比原档与当前工程，产出「可以写回的字段」。
//
// 边界（实测出来的，不是拍脑袋）：别的段按 guid 引用控件，所以
//   * 不增删控件（guid 集合必须一致）；
//   * 能写：名字、图片颜色和静态图库直接编号、文本框文案、字号、四平台 RectTransform（含绕 Z 的旋转）；
//   * 不能写：X/Y 倾转、跨来源换图、动态图片引用及动画等未建模字段。

import { PLATFORMS } from '../constants.js'
import { isKnownImageId } from '../assets/catalog.js'
import { levelName, parseGil } from './container.js'
import { parseControlGroups } from './ui.js'
import { patchControls } from './rewrite.js'
import { replaceSection } from './write.js'

// 预览时工程名会被加上这个后缀；导出时要剥掉，否则会把「（只读预览）」写进存档。
export const PREVIEW_SUFFIX = '（只读预览）'

const EPSILON = 0.001
const near = (a, b) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) <= EPSILON
const sameVector = (a, b, keys = ['x', 'y']) => keys.every((key) => near(a?.[key], b?.[key]))

function indexProject(root) {
  const byGuid = new Map()
  // look3 的工程根固定两层（服务端容器 → 界面容器），这两层是脚手架，编辑器会给它们分配 guid，
  // 它们不属于 .gil 里的控件，不能算成「用户新增的控件」。
  const skipDepth = root?.kind === 'server-container' ? 2 : 0
  const walk = (node, depth) => {
    if (!node) return
    if (depth >= skipDepth && node.kind !== 'server-container' && node.guid != null && Number(node.guid) > 0) {
      byGuid.set(String(node.guid), node)
    }
    for (const child of node.children ?? []) walk(child, depth + 1)
  }
  walk(root, 0)
  return byGuid
}

function geometryEdits(entry, node) {
  const rects = {}
  const unsupported = []
  for (const platform of entry.platforms ?? []) {
    const rect = platform.rect
    if (!rect) continue
    const transform = node.transformByPlatform?.[PLATFORMS[platform.platform]]
    if (!transform) { unsupported.push(`${platform.platformName}.缺失平台变换`); continue }
    const edit = {}
    if (rect.anchorMin && !sameVector(rect.anchorMin, transform.anchorMin)) edit.anchorMin = { x: Number(transform.anchorMin?.x ?? 0), y: Number(transform.anchorMin?.y ?? 0) }
    if (rect.anchorMax && !sameVector(rect.anchorMax, transform.anchorMax)) edit.anchorMax = { x: Number(transform.anchorMax?.x ?? 0), y: Number(transform.anchorMax?.y ?? 0) }
    // 原档没写 offset 时按 0 处理：预览给的默认值就是 0，非 0 只能是用户动过。
    if (!sameVector(rect.offset ?? { x: 0, y: 0 }, transform.offset ?? { x: 0, y: 0 })) edit.offset = { x: Number(transform.offset?.x ?? 0), y: Number(transform.offset?.y ?? 0) }
    if (rect.pivot && !sameVector(rect.pivot, transform.pivot)) edit.pivot = { x: Number(transform.pivot?.x ?? 0.5), y: Number(transform.pivot?.y ?? 0.5) }
    if (rect.size && !sameVector(rect.size, transform.size)) edit.size = { x: Number(transform.size?.x ?? 0), y: Number(transform.size?.y ?? 0) }
    if (rect.scale && !sameVector(rect.scale, transform.scale, ['x', 'y', 'z'])) edit.scale = { x: Number(transform.scale?.x ?? 1), y: Number(transform.scale?.y ?? 1), z: Number(transform.scale?.z ?? 1) }
    // 旋转 Z：字段是 RectTransform.508.3（度）。和源档不同就写回；源档自带的角度不算改动。
    const sourceZ = Number(rect.rotation?.z ?? 0)
    const targetZ = Number(transform.rotation?.z ?? 0)
    if (Math.abs(targetZ - sourceZ) > EPSILON) edit.rotation = { z: targetZ }
    // X/Y 倾转段 9 里没有对应字段，只能拒绝。
    for (const axis of ['x', 'y']) {
      if (Math.abs(Number(transform.rotation?.[axis] ?? 0)) > EPSILON) unsupported.push(`${platform.platformName}.旋转 ${axis.toUpperCase()}`)
    }
    if (Object.keys(edit).length) rects[platform.platform] = edit
  }
  return { rects, unsupported }
}

// 对比原档与当前工程：返回该写回的字段改动 + 拒绝理由。
export function collectGilEdits(gil, projectRoot, { projectName } = {}) {
  const base = parseControlGroups(gil)
  const current = indexProject(projectRoot)
  const baseGuids = base.entries.map((entry) => String(entry.guid)).filter((guid) => guid !== 'null')
  const baseGuidSet = new Set(baseGuids)
  const added = [...current.keys()].filter((guid) => !baseGuidSet.has(guid))
  const missing = baseGuids.filter((guid) => !current.has(guid))
  const edits = {}
  const unsupported = []
  // 关卡名：预览时被加上「（只读预览）」，同名不算改动，用户改过才写回。
  // 工程名可能有两处（存档名 save.name 与工程 meta.name），按调用方给的顺序取第一个「确实改过」的。
  const originalLevel = levelName(gil)
  const requested = [projectName].flat().filter((name) => typeof name === 'string' && name.trim())
  const levelChanged = requested.length
    ? requested.find((name) => name !== originalLevel && name !== `${originalLevel}${PREVIEW_SUFFIX}`) || ''
    : ''
  for (const entry of base.entries) {
    const guid = String(entry.guid)
    const node = current.get(guid)
    if (!node) continue
    const edit = {}
    // 预览会给「没有名字」的控件显示类型名（没有类型就显示「控件」），给空文本框填上控件名占位。
    // 导出时要把这两种占位认出来，否则一导出就把占位文字写进存档。
    const nameFallback = entry.type?.name || '控件'
    const textFallback = entry.name || entry.type?.name || ''
    if ((node.name ?? '') !== (entry.name ?? '')) {
      const looksLikePlaceholder = !entry.name && node.name === nameFallback
      if (!looksLikePlaceholder) edit.name = String(node.name ?? '')
    }
    if (entry.textbox && node.text !== undefined) {
      const differs = String(node.text ?? '') !== String(entry.textbox.text ?? '')
      const looksLikePlaceholder = !entry.textbox.text && node.text === textFallback
      if (differs && !looksLikePlaceholder) edit.text = String(node.text ?? '')
      if (entry.textbox.fontSize != null && node.fontSize != null && Number(node.fontSize) !== Number(entry.textbox.fontSize)) {
        edit.fontSize = Number(node.fontSize)
      }
    }
    if (entry.type?.name === '图片' && node.kind === 'image' && node.imageColor != null) {
      // 缺少导入基线的旧预览会把彩色图片显示为白色，直接比较原档会误写这些控件。
      const imported = node.meta?.gilImportedImageColor ?? 0xffffffff
      const edited = node.meta?.gilImageColorEdited === true || node.imageColor !== imported
      if (edited && node.imageColor !== (entry.imageColor ?? 0xffffffff)) {
        edit.imageColor = node.imageColor
      }
    }
    const { rects, unsupported: unsupportedFields } = geometryEdits(entry, node)
    if (entry.type?.name === '图片' && node.kind === 'image') {
      const source = node.imageSource ?? 'StaticReference'
      const id = node.imageId
      const edited = node.meta?.gilImageIdEdited === true || id !== (node.meta?.gilImportedImageId ?? 100001)
      if (source !== 'StaticReference') {
        unsupportedFields.push(`图片来源 ${source}（仅支持静态图库内换图）`)
      } else if (id != null && edited && id !== entry.imageId) {
        if (!entry.directImageId) {
          unsupportedFields.push('原图没有可确认的静态图库直接编号')
        } else if (!Number.isSafeInteger(id) || !isKnownImageId(id)) {
          unsupportedFields.push(`目标编号 ${id} 不在静态图库中`)
        } else {
          edit.imageId = id
        }
      }
    }
    if (Object.keys(rects).length) edit.rects = rects
    if (Object.keys(edit).length) edits[guid] = edit
    if (unsupportedFields.length) unsupported.push({ guid, name: entry.name, fields: unsupportedFields })
  }
  return {
    edits,
    unsupported,
    added,
    missing,
    levelName: levelChanged || '',
    changed: Object.keys(edits).length + (levelChanged ? 1 : 0),
    stats: { controls: base.count, unsupported: unsupported.length, added: added.length, missing: missing.length },
  }
}

// 有改动就产出新存档字节；没有改动返回 null（调用方可以据此说「没有可写回的改动」）。
export function buildGilExport(gil, projectRoot, options = {}) {
  const result = collectGilEdits(gil, projectRoot, options)
  if (result.unsupported.length || result.added.length || result.missing.length) {
    return { ...result, buffer: null, blocked: true }
  }
  if (!result.changed) return { ...result, buffer: null, blocked: false }
  let buffer = patchControls(gil, result.edits)
  if (result.levelName) buffer = replaceSection(parseGil(buffer), 2, Buffer.from(result.levelName, 'utf8'))
  return { ...result, buffer, blocked: false }
}
