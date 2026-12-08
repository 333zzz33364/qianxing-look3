// Look2 编辑器无状态辅助函数与常量：关键帧拖拽规划、事件日志、工作区存档分组、颜色换算、草稿 IndexedDB 与文件下载。

import { playTargetGuide } from './play-log.js'

export const PLAY_TARGET_GUIDE = playTargetGuide()
export const playHelpTitle = `${PLAY_TARGET_GUIDE.full.label}：${PLAY_TARGET_GUIDE.full.detail}\n${PLAY_TARGET_GUIDE.template.label}：${PLAY_TARGET_GUIDE.template.detail}\n${PLAY_TARGET_GUIDE.difference}`

export const LOOK2_USAGE_STEPS = [
  '左侧控件树：「+ 添加控件」新建控件，单击行选择控件，也可在画布上双击选中。',
  '中间画布：拖动控件摆放，用底部工具条移动／旋转／缩放；右上角可切换画布尺寸与缩放比例。',
  '右侧属性面板：「基础」改位置、大小、状态，「运行时」查看运行字段，「脚本」挂载 Lua 脚本。',
  '底部时间轴：双击空白添加关键帧，拖动菱形调整时间；右键属性轨道可添加关键帧或事件。',
  '右上角「试玩」：选择试玩目标（完整界面／当前模板）后点「▶ 试玩」预览，Esc 退出全屏。',
  '调试面板：查看运行日志、设置运行变量、发送服务端信号，并可「导出试玩日志」。',
  '保存与导出：顶部「保存」把当前工程写入工作区；「导入 / 导出」下拉可选 JSON、GIA、完整存档等格式。',
]

export const DEFAULT_WORKSPACE = { name: '默认工作区', path: '' }
export const TREE_VIRTUAL_MIN = 400

// Plan a group drag before touching the archive. Clamp the shared offset rather
// than every key separately, preserving spacing at the animation boundaries.
export function planKeyframeDrag(animation, selectedKeys, requestedDelta, duration, frameRate, snapEnabled) {
  const selected = new Map()
  for (const item of selectedKeys || []) {
    if (!selected.has(item.trackId)) selected.set(item.trackId, new Set())
    selected.get(item.trackId).add(item.keyId)
  }
  const moving = (animation?.keyframeTracks || []).flatMap(track =>
    (track.keyframes || []).filter(key => selected.get(track.id)?.has(key.id))
      .map(key => ({ trackId: track.id, keyId: key.id, time: Number(key.time) })))
  if (!moving.length || !Number.isFinite(requestedDelta) || !Number.isFinite(duration) || duration <= 0) return { moves: [], shift: 0 }
  const minTime = Math.min(...moving.map(item => item.time))
  const maxTime = Math.max(...moving.map(item => item.time))
  let shift = Math.max(-minTime, Math.min(duration - maxTime, requestedDelta))
  if (snapEnabled && Number.isFinite(frameRate) && frameRate > 0) shift = Math.round(shift * frameRate) / frameRate
  shift = Math.max(-minTime, Math.min(duration - maxTime, shift))
  if (Math.abs(shift) < .00001) return { moves: [], shift: 0 }
  const moves = moving.map(item => ({ ...item, nextTime: Number((item.time + shift).toFixed(4)) }))
  const byTrack = new Map()
  for (const move of moves) {
    if (!byTrack.has(move.trackId)) byTrack.set(move.trackId, new Map())
    byTrack.get(move.trackId).set(move.keyId, move.nextTime)
  }
  for (const track of animation.keyframeTracks || []) {
    if (!byTrack.has(track.id)) continue
    const times = (track.keyframes || []).map(key => byTrack.get(track.id).get(key.id) ?? Number(key.time)).sort((a, b) => a - b)
    if (times.some((time, i) => !Number.isFinite(time) || time < 0 || time > duration + .00001
      || i > 0 && time - times[i - 1] < .0001)) {
      return { moves: [], shift: 0, error: '关键帧移动会产生同轨重叠或越界，操作已取消' }
    }
  }
  return { moves, shift }
}

// Timeline events fire only as playback crosses them. Stable ordering makes
// simultaneous events deterministic; seeking never calls this collector.
export function collectCrossedAnimationEvents(events, from, to, includeStart = false) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return []
  return (events || []).map((event, index) => ({ event, index, time: Number(event.time) }))
    .filter(({ time }) => Number.isFinite(time) && (time > from || includeStart && time === from) && time <= to)
    .sort((left, right) => left.time - right.time || left.index - right.index)
    .map(({ event }) => event)
}

export function appendAnimationEventLog(rows, crossed, at, limit = 50) {
  if (!crossed.length) return rows
  return [...rows, ...crossed.map(event => ({ ...event, at }))].slice(-limit)
}

// Workspace saves live at the root; nested acceptance/repair folders are listed
// separately so the open-archive dropdown is not mixed with test output.
export function groupWorkspaceArchives(archives = []) {
  const root = []
  const other = []
  for (const entry of archives) (String(entry?.path || '').includes('/') ? other : root).push(entry)
  return { root, other }
}

export const archivePath = value => String(value || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
// .gil 是原档（只读预览），.json 才是编辑器存档：列表里两者混排，靠这个后缀区分。
export const isGilPath = value => /\.gil$/i.test(String(value || ''))

export function replaceArchivePrefix(value, previousPath, nextPath) {
  const path = archivePath(value), previous = archivePath(previousPath), next = archivePath(nextPath)
  if (!path || !previous || (path !== previous && !path.startsWith(`${previous}/`))) return value
  return `${next}${path.slice(previous.length)}`
}

export function archivesForWorkspace(archives, workspacePath, includeNested) {
  const folder = archivePath(workspacePath)
  return archives.filter(entry => {
    const path = archivePath(entry?.path)
    const prefix = folder ? `${folder}/` : ''
    if (!path.startsWith(prefix)) return false
    const relative = path.slice(prefix.length)
    return !!relative && (includeNested || !relative.includes('/'))
  })
}

export function colorParts(value) {
  if (value && typeof value === 'object') return { r: Number(value.r ?? 255), g: Number(value.g ?? 255), b: Number(value.b ?? 255), a: Number(value.a ?? 1) }
  let hex = typeof value === 'string' ? value.replace(/^#/, '') : (Number(value ?? 0xffffffff) >>> 0).toString(16).padStart(8, '0')
  if (hex.length === 6) hex = `ff${hex}`
  if (hex.length !== 8) hex = 'ffffffff'
  return { r: parseInt(hex.slice(2, 4), 16), g: parseInt(hex.slice(4, 6), 16), b: parseInt(hex.slice(6, 8), 16), a: parseInt(hex.slice(0, 2), 16) / 255 }
}

export function colorHex(value) {
  const c = colorParts(value)
  return `#${[c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`
}

export function colorObject(hex, alpha = 1) {
  const raw = hex.replace(/^#/, '')
  return { r: parseInt(raw.slice(0, 2), 16), g: parseInt(raw.slice(2, 4), 16), b: parseInt(raw.slice(4, 6), 16), a: alpha }
}

export function rgbaCss(value) {
  const color = colorParts(value)
  const alpha = Math.max(0, Math.min(1, Number(color.a ?? 1)))
  return `rgba(${Math.round(color.r)},${Math.round(color.g)},${Math.round(color.b)},${alpha})`
}

export function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('此浏览器不支持 IndexedDB')); return }
    const request = indexedDB.open('look2-drafts', 1)
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('drafts')) request.result.createObjectStore('drafts') }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('无法打开 IndexedDB 草稿库'))
  })
}

export async function draftDbRequest(method, key, value) {
  const db = await openDraftDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('drafts', method === 'put' || method === 'delete' ? 'readwrite' : 'readonly')
    const store = tx.objectStore('drafts')
    const request = method === 'put' ? store.put(value, key) : method === 'delete' ? store.delete(key) : store.get(key)
    let result
    request.onsuccess = () => { result = request.result }
    request.onerror = () => reject(request.error || new Error('IndexedDB 草稿操作失败'))
    tx.oncomplete = () => { db.close(); resolve(result) }
    tx.onerror = () => { db.close(); reject(tx.error || new Error('IndexedDB 草稿事务失败')) }
  })
}

export function download(result) {
  const binary = atob(result.data)
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType || 'application/octet-stream' }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = result.filename || 'look2-export'
  document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadText(filename, text, mimeType = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type: `${mimeType};charset=utf-8` }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename
  document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
