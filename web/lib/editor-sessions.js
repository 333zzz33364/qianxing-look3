import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { SimulatorController } from 'qxqy-studio/host/controller'
import { DEFAULT_SAVE_NAME } from 'qxqy-studio'
import { resolveWorkspaceFile, resolveWorkspaceOutput } from 'qxqy-studio/host/workspace'
import { archivePathKey, remapArchivePath } from '../../studio/host/archive-management.js'
import { readRenderSettings, writeRenderSettings } from '../../studio/host/render-settings.js'
import { describeGil, parseScripts, parseGil, readGil } from 'qxqy-studio/gil'
import { gilToArchive } from 'qxqy-studio/gil/archive'
import { buildGilExport } from 'qxqy-studio/gil/export'

const ACTIONS = new Set(['get', 'patch', 'look2', 'transaction', 'history', 'template', 'image-url', 'import', 'export', 'export-list', 'export-preview', 'archives', 'archive-manage', 'load-archive', 'delete-archive', 'reveal-archive', 'save', 'play', 'script-sync', 'script-sync-apply', 'image-refresh', 'render-settings', 'gil-preview', 'gil-export'])
const stamp = path => createHash('sha256').update(readFileSync(path)).digest('hex')

// One trusted operator, with independent editor tabs and their play windows.
// These identifiers are not tenant authorization; network access is authenticated.
export class EditorSessions {
  constructor(workspace, { initialPath = '', maxSessions = 8, imageAssets } = {}) {
    this.workspace = workspace
    this.initialPath = initialPath
    this.maxSessions = maxSessions
    this.sessions = new Map()
    this.imageAssets = imageAssets
  }

  getSession(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid editor sessionId')
    if (!this.sessions.has(id)) {
      if (this.sessions.size >= this.maxSessions) throw new Error('Editor session limit reached; save your work and restart the server')
      const controller = new SimulatorController(this.workspace, { imageAssets: this.imageAssets })
      const row = { controller, path: '', fileStamp: '' }
      if (this.initialPath) this.load(row, this.initialPath)
      this.sessions.set(id, row)
    }
    return this.sessions.get(id)
  }

  snapshot(row) {
    return { ...row.controller.get(), storage: { ...row.controller.storageStatus(), path: row.path } }
  }

  load(row, path) {
    const absolute = resolveWorkspaceFile(this.workspace, path)
    const result = row.controller.loadArchive(path)
    row.path = String(path).replaceAll('\\', '/')
    row.fileStamp = stamp(absolute)
    row.relocatedPaths?.clear()
    return { ...result, snapshot: this.snapshot(row) }
  }

  async call(action, body, signal) {
    if (!ACTIONS.has(action)) throw new Error('Unknown editor action')
    const row = this.getSession(body.sessionId)
    const controller = row.controller
    return controller.exclusive(async () => {
      if (action === 'get') return this.snapshot(row)
      if (action === 'render-settings') return body.maskContour ? writeRenderSettings({ maskContour: body.maskContour }) : readRenderSettings()
      if (action === 'gil-preview') {
        // 只读预览：把 .gil 的界面控件组翻成 look3 存档 JSON 落盘，再让前端走正常的 load-archive 打开。
        const source = resolveWorkspaceFile(this.workspace, body.path)
        // 16 MB 的存档解一次要 0.3 s，读两遍（旧写法 readGilFile + 再 readGil 取脚本）纯属浪费。
        const gil = readGil(source)
        const parsed = describeGil(gil)
        const name = basename(String(body.path)).replace(/\.(gil|gia|gir|gip|gic)$/i, '')
        const relative = `预览/${name}.gil预览.json`
        const target = resolveWorkspaceOutput(this.workspace, relative)
        const scripts = parseScripts(gil, { includeSource: true }).rows
        const archive = gilToArchive(parsed, { name: `${name}（只读预览）`, sourceFile: String(body.path), scripts })
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, JSON.stringify(archive, null, 2) + '\n', 'utf8')
        return { path: relative.replaceAll('\\', '/'), controls: parsed.ui.count, levelName: parsed.summary.levelName, source: String(body.path) }
      }
      if (action === 'gil-export') {
        // 把编辑器里的改动写回源 .gil：只认名字/文案/字号/尺寸，另存新文件，绝不覆盖原档。
        const state = row.controller.studio.get()
        const sourceFile = String(state.meta?.sourceFile || '')
        if (!/\.gil$/i.test(sourceFile)) throw new Error('当前工程不是从 .gil 预览打开的，没有可写回的源文件')
        const original = resolveWorkspaceFile(this.workspace, sourceFile)
        // 关卡名只在「用户真的给工程改过名」时写回：预览会把文件名加「（只读预览）」塞进 meta.name，
        // 那不是用户意图；存档名还是默认值时也不算改过。
        const saveName = String(state.save?.name || '')
        const projectName = saveName && saveName !== DEFAULT_SAVE_NAME ? saveName : ''
        const result = buildGilExport(readGil(original), state.root, { projectName })
        if (result.blocked) {
          const reason = []
          if (result.unsupported.length) reason.push(`${result.unsupported.length} 个控件改了旋转等暂不支持的字段`)
          if (result.added.length) reason.push(`新增了 ${result.added.length} 个控件`)
          if (result.missing.length) reason.push(`删除了 ${result.missing.length} 个控件`)
          return {
            ok: false, blocked: true, changed: result.changed, path: '', reason,
            unsupported: result.unsupported.slice(0, 12), added: result.added.slice(0, 12), missing: result.missing.slice(0, 12), stats: result.stats,
          }
        }
        if (!result.buffer) return { ok: true, blocked: false, changed: 0, path: '' }
        const base = basename(sourceFile).replace(/\.gil$/i, '')
        const folder = '导出'
        let relative = `${folder}/${base}-写回.gil`
        for (let index = 2; existsSync(resolveWorkspaceOutput(this.workspace, relative)); index += 1) {
          relative = `${folder}/${base}-写回.${index}.gil`
        }
        const target = resolveWorkspaceOutput(this.workspace, relative)
        mkdirSync(dirname(target), { recursive: true })
        // 写盘前用自家解析器再读一遍：头尾自洽才算写对，否则不落盘。
        const reopened = parseGil(result.buffer, relative)
        if (!reopened.headerValid || !reopened.trailerValid) throw new Error('写回结果头尾不自洽，已放弃写入')
        writeFileSync(target, result.buffer)
        return {
          ok: true, blocked: false, path: relative.replaceAll('\\', '/'), changed: result.changed,
          bytes: result.buffer.length, source: sourceFile, stats: result.stats,
        }
      }
      if (action === 'image-refresh') {
        await controller.imageAssets.refresh(body.imageId, { imageSource: body.imageSource })
        return { imageId: body.imageId, imageSource: body.imageSource || 'StaticReference', refreshed: true }
      }
      if (action === 'script-sync') return controller.scriptSyncAction(body.action, body.args || {})
      if (action === 'script-sync-apply') return controller.scriptSync.apply(body)
      if (action === 'archives') return controller.listArchives()
      if (action === 'archive-manage') {
        const result = controller.manageArchive(body)
        for (const sibling of this.sessions.values()) {
          const previous = sibling.path
          sibling.path = remapArchivePath(previous, result)
          sibling.controller.remapStorage(result)
          if (previous !== sibling.path) {
            sibling.relocatedPaths ||= new Set()
            sibling.relocatedPaths.add(archivePathKey(previous))
          }
          sibling.relocatedPaths?.delete(archivePathKey(sibling.path))
        }
        return { ...result, snapshot: this.snapshot(row) }
      }
      if (action === 'patch') {
        if (!Number.isInteger(body.op?.expectedRevision)) throw new Error('expectedRevision is required')
        return { ...controller.patch(body.op), storage: { ...controller.storageStatus(), path: row.path } }
      }
      if (action === 'look2') return { ...controller.studio.setLook2(body.state, body.expectedRevision), storage: { ...controller.storageStatus(), path: row.path } }
      if (action === 'transaction') { controller.studio.transaction(body); return this.snapshot(row) }
      if (action === 'history') { controller.studio.history(body); return this.snapshot(row) }
      if (action === 'template') { controller.studio.template(body); return this.snapshot(row) }
      if (action === 'image-url') {
        if (!this.imageSource) throw new Error('在线图片服务未配置')
        return this.imageSource.importUrl(body.url)
      }
      if (action === 'export') return controller.exportData(body.format, body.assetType, body)
      if (action === 'export-list') return controller.exportAction('list')
      if (action === 'export-preview') return controller.exportAction('preview', body)
      if (action === 'reveal-archive') return controller.revealArchive(body.path)
      if (action === 'delete-archive') {
        const result = controller.deleteArchive(body.path)
        const deleted = String(body.path || '').replaceAll('\\', '/')
        if (row.path === deleted) { row.path = ''; row.fileStamp = '' }
        return result
      }
      if (action === 'play') return controller.play(body.action, body.args || {}, signal)
      if (action === 'load-archive' || action === 'import') {
        await controller.play('stop')
        if (action === 'load-archive') return this.load(row, body.path)
        const result = controller.importData(body.format, body.data, body.filename, { mode: body.mode })
        row.path = ''
        row.fileStamp = ''
        row.relocatedPaths?.clear()
        return { ...result, snapshot: this.snapshot(row) }
      }
      if (action === 'save') {
        // Omitting path saves back to the session's current archive; an explicit
        // path is a save-as and must not land on a file this session never bound.
        const requested = typeof body.path === 'string' && body.path.trim() ? body.path : row.path
        if (row.relocatedPaths?.has(archivePathKey(requested))) throw new Error('存档已改名，请刷新存档路径后保存')
        const absolute = requested ? resolveWorkspaceOutput(this.workspace, requested) : ''
        const original = row.path ? resolveWorkspaceOutput(this.workspace, row.path) : ''
        if (row.fileStamp && absolute && archivePathKey(absolute) === archivePathKey(original) && !existsSync(absolute)) {
          throw new Error('存档文件已移动或删除，请重新加载或另存为新路径')
        }
        const result = controller.saveArchiveChecked(requested, body.expectedRevision)
        row.path = result.path
        row.fileStamp = stamp(resolveWorkspaceOutput(this.workspace, result.path))
        return result
      }
    })
  }

  async dispose() {
    await Promise.all([...this.sessions.values()].map(row => row.controller.exclusive(() => row.controller.dispose())))
    this.sessions.clear()
  }
}
