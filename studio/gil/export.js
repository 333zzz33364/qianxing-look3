// 「把 Look2 里的改动写回 .gil」：拿原档和当前工程逐控件对比，只产出支持的那几类字段改动。
//
// 边界（实测出来的，不是拍脑袋）：别的段按 guid 引用控件，所以
//   * 不增删控件（guid 集合必须一致）；
//   * 只写名字 / 文本框文案 / 字号 / 四平台尺寸；
//   * 锚点、偏移、缩放、旋转、枢轴这些几何改动暂不支持——宁可直接报「不支持」，也不要把布局写歪。

import { PLATFORMS } from '../constants.js'
import { parseControlGroups } from './ui.js'
import { patchControls } from './rewrite.js'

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

function geometryMismatch(entry, node) {
  const found = []
  for (const platform of entry.platforms ?? []) {
    const rect = platform.rect
    if (!rect) continue
    const transform = node.transformByPlatform?.[PLATFORMS[platform.platform]]
    if (!transform) { found.push(`${platform.platformName}.缺失平台变换`); continue }
    if (rect.anchorMin && !sameVector(rect.anchorMin, transform.anchorMin)) found.push(`${platform.platformName}.锚点Min`)
    if (rect.anchorMax && !sameVector(rect.anchorMax, transform.anchorMax)) found.push(`${platform.platformName}.锚点Max`)
    // 原档没写 offset 时按 0 处理：预览给的默认值就是 0，非 0 只能是用户动过。
    if (!sameVector(rect.offset ?? { x: 0, y: 0 }, transform.offset ?? { x: 0, y: 0 })) found.push(`${platform.platformName}.偏移`)
    if (rect.pivot && !sameVector(rect.pivot, transform.pivot)) found.push(`${platform.platformName}.枢轴`)
    if (rect.scale && !sameVector(rect.scale, transform.scale, ['x', 'y', 'z'])) found.push(`${platform.platformName}.缩放`)
    if (transform.rotation && ['x', 'y', 'z'].some((axis) => Math.abs(Number(transform.rotation[axis] ?? 0)) > EPSILON)) {
      found.push(`${platform.platformName}.旋转`)
    }
  }
  return found
}

// 对比原档与当前工程：返回该写回的字段改动 + 拒绝理由。
export function collectGilEdits(gil, projectRoot) {
  const base = parseControlGroups(gil)
  const current = indexProject(projectRoot)
  const baseGuids = base.entries.map((entry) => String(entry.guid)).filter((guid) => guid !== 'null')
  const added = [...current.keys()].filter((guid) => !baseGuids.includes(guid))
  const missing = baseGuids.filter((guid) => !current.has(guid))
  const edits = {}
  const unsupported = []
  for (const entry of base.entries) {
    const guid = String(entry.guid)
    const node = current.get(guid)
    if (!node) continue
    const edit = {}
    if ((node.name ?? '') !== (entry.name ?? '')) edit.name = String(node.name ?? '')
    if (entry.textbox && node.text !== undefined) {
      if (String(node.text ?? '') !== String(entry.textbox.text ?? '')) edit.text = String(node.text ?? '')
      if (entry.textbox.fontSize != null && node.fontSize != null && Number(node.fontSize) !== Number(entry.textbox.fontSize)) {
        edit.fontSize = Number(node.fontSize)
      }
    }
    const sizes = {}
    for (const platform of entry.platforms ?? []) {
      const rect = platform.rect
      if (!rect?.size) continue
      const transform = node.transformByPlatform?.[PLATFORMS[platform.platform]]
      if (!transform?.size) continue
      if (!near(transform.size.x, rect.size.x) || !near(transform.size.y, rect.size.y)) {
        sizes[platform.platform] = { x: Number(transform.size.x), y: Number(transform.size.y) }
      }
    }
    if (Object.keys(sizes).length) edit.sizes = sizes
    if (Object.keys(edit).length) edits[guid] = edit
    const mismatch = geometryMismatch(entry, node)
    if (mismatch.length) unsupported.push({ guid, name: entry.name, fields: mismatch })
  }
  return {
    edits,
    unsupported,
    added,
    missing,
    changed: Object.keys(edits).length,
    stats: { controls: base.count, unsupported: unsupported.length, added: added.length, missing: missing.length },
  }
}

// 有改动就产出新存档字节；没有改动返回 null（调用方可以据此说「没有可写回的改动」）。
export function buildGilExport(gil, projectRoot) {
  const result = collectGilEdits(gil, projectRoot)
  if (result.unsupported.length || result.added.length || result.missing.length) {
    return { ...result, buffer: null, blocked: true }
  }
  if (!result.changed) return { ...result, buffer: null, blocked: false }
  return { ...result, buffer: patchControls(gil, result.edits), blocked: false }
}
