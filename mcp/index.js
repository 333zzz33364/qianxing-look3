#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { SimulatorController } from './lib/controller.js'
import { agentPlayArgs } from 'qxqy-studio/play/audio-policy'
import { DEFAULT_SAVE_NAME } from 'qxqy-studio'
import { inspectGia } from 'qxqy-studio/gia/inspect'
import { readGilFile, formatGilReport } from 'qxqy-studio/gil'
import { gilExportBaseName, uniqueGilExportPath, writeGilExport } from 'qxqy-studio/gil/export-file'
import { listWorkspaceArchives, resolveWorkspaceFile, resolveWorkspaceOutput, resolveWorkspaceRoot } from './lib/workspace.js'
import { createPreviewClient } from './lib/preview.js'
import manifest from './package.json' with { type: 'json' }
import { listArchiveWorkspaces } from '../studio/host/archive-management.js'
import { TOOLS as tools } from './tools.mjs'

const SERVER_NAME = 'look3-mcp'
const SERVER_VERSION = manifest.version
const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]

function negotiateProtocolVersion(requested) {
  return SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
    ? requested
    : SUPPORTED_PROTOCOL_VERSIONS[0]
}

function workspaceFromArgs() {
  const index = process.argv.indexOf('--workspace')
  return index >= 0 && process.argv[index + 1]
    ? process.argv[index + 1]
    : process.env.LOOK2_WORKSPACE || process.cwd()
}

const workspaceRoot = resolveWorkspaceRoot(workspaceFromArgs())
const webUrlIndex = process.argv.indexOf('--web-url')
const preview = createPreviewClient({
  workspace: workspaceRoot,
  webUrl: webUrlIndex >= 0 ? process.argv[webUrlIndex + 1] : process.env.QXQY_WEB_URL,
  password: process.env.QXQY_WEB_PASSWORD || '',
})
const projects = new Map()
let nextHandle = 1
const requests = new Map()



function jsonText(value) {
  const text = JSON.stringify(value, null, 2)
  return text === undefined ? 'null' : text
}

function toolError(error) {
  return {
    isError: true,
    content: [{ type: 'text', text: jsonText({ error: error?.message || String(error) }) }],
  }
}

function controllerFor(handle) {
  const id = String(handle || '').trim()
  const controller = projects.get(id)
  if (!controller) throw new Error(`unknown project handle: ${id || '(empty)'}`)
  return controller
}

function projectSummary(handle, controller, openedPath = '') {
  const snapshot = controller.get()
  return {
    handle,
    workspace: workspaceRoot,
    path: openedPath ? openedPath.replaceAll('\\', '/') : '',
    name: snapshot.save?.name || '',
    revision: snapshot.version,
    activeAssetType: snapshot.asset?.type || '',
  }
}

// 把「当前工程相对源 .gil 的改动」写成新档。与 Web 的 gil-export 动作同一条链路，
// 差别只在产物路径怎么给（Web 固定落 导出/，这里允许显式 out）。
function exportGil(controller, args) {
  const state = controller.get()
  const source = String(args.source || state.meta?.sourceFile || '').trim()
  if (!/\.gil$/i.test(source)) {
    throw new Error('当前工程不是从 .gil 预览打开的（meta.sourceFile 不是 .gil）；先用 look3_studio_load 打开 xxx.gil预览.json，或用 source 指定源 .gil')
  }
  // 关卡名只认「用户真的改过」：预览会把文件名加「（只读预览）」塞进工程名，默认名也不算改动。
  const saveName = String(state.save?.name || '')
  const projectName = saveName && saveName !== DEFAULT_SAVE_NAME ? saveName : ''
  const sourcePath = resolveWorkspaceFile(workspaceRoot, source)
  const outPath = args.out
    ? resolveWorkspaceOutput(workspaceRoot, String(args.out))
    : uniqueGilExportPath(join(workspaceRoot, '导出'), gilExportBaseName(source))
  const result = writeGilExport({ sourcePath, outPath, root: state.root, projectName, force: Boolean(args.force) })
  return {
    ...result,
    source,
    path: result.path ? relative(workspaceRoot, result.path).replaceAll('\\', '/') : '',
  }
}

async function callTool(name, args = {}, signal) {
  if (name === 'look3_preview_status') return preview.status(signal)
  if (name === 'look3_preview_open') return preview.open(args.path, signal)
  if (name === 'look3_project_open') {
    const handle = `project-${nextHandle++}`
    const controller = new SimulatorController(workspaceRoot, { clockMode: 'manual' })
    try {
      const path = String(args.path || '').trim()
      if (path) controller.loadArchive(path)
      projects.set(handle, controller)
      return projectSummary(handle, controller, path)
    } catch (error) {
      await controller.dispose()
      throw error
    }
  }

  if (name === 'look3_gia_inspect') {
    return inspectGia(readFileSync(resolveWorkspaceFile(workspaceRoot, args.path)))
  }
  if (name === 'look3_gil_inspect') {
    let typeTable = null
    const tablePath = args.typeTable
      ? resolveWorkspaceFile(workspaceRoot, args.typeTable)
      : ["存档解析/工具/节点类型表.json","tools/节点类型表.json"].map((relative) => join(workspaceRoot, relative)).find((file) => existsSync(file)) ?? null
    if (tablePath) typeTable = JSON.parse(readFileSync(tablePath, 'utf8'))
    const result = readGilFile(resolveWorkspaceFile(workspaceRoot, args.path), {
      includeScripts: Boolean(args.scripts),
      includeScene: Boolean(args.scene),
      includeGraphs: Boolean(args.graphs),
      typeTable: typeTable?.table ?? typeTable,
    })
    // 控件树与实体/节点明细动辄上万条，不进返回体；要结构化数据直接调 readGilFile，文本视图看 report。
    const { tree, uiEntries, sceneEntities, templates, graphDetails, ...payload } = result
    return {
      ...payload,
      treeLines: tree.length,
      report: formatGilReport(result, { treeLimit: Number(args.treeLimit) > 0 ? Number(args.treeLimit) : 200 }),
    }
  }
  if (name === 'look3_studio_load' && !args.handle && !args.path && !args.operation) {
    return { ...listWorkspaceArchives(workspaceRoot), workspaces: listArchiveWorkspaces(workspaceRoot) }
  }

  const controller = controllerFor(args.handle)
  return controller.exclusive(async () => {
    if (name === 'look3_project_save') return {
      ...controller.saveArchiveChecked(args.path || controller.archivePath || 'look3-simulator.save.json', controller.get().version),
      preview: { status: 'not-requested', message: 'Saved to disk. Call look3_preview_open with the returned path to switch or confirm the Web preview.' },
    }
    if (name === 'look3_studio_get') return controller.get()
    if (name === 'look3_script_sync') return controller.scriptSyncAction(args.action, args.args || {})
    if (name === 'look3_studio_patch') return controller.patch(args.op)
    if (name === 'look3_studio_transaction') return controller.studio.transaction(args)
    if (name === 'look3_studio_history') return controller.studio.history(args)
    if (name === 'look3_studio_template') return controller.studio.template(args)
    if (name === 'look3_animation_set') return controller.studio.setLook2(args.state, args.expectedRevision)
    if (name === 'look3_animation_export') return controller.studio.exportData(args.format, args.format === 'gia' ? 'client-control-template' : args.rootId)
    if (name === 'look3_studio_export') return controller.exportAction(args.action, args.args || {})
    if (name === 'look3_gil_export') return exportGil(controller, args)
    if (name === 'look3_studio_play') return controller.play(args.action, agentPlayArgs(args.action, args.args || {}), signal)
    if (name === 'look3_studio_ui_screenshot') return controller.uiScreenshot(signal)
    if (name === 'look3_studio_play_screenshot') return controller.playScreenshot(signal, { maskContour: args.maskContour })
    if (name === 'look3_studio_load') {
      if (args.operation) {
        const result = controller.manageArchive(args)
        for (const sibling of projects.values()) sibling.remapStorage(result)
        return result
      }
      return args.path ? controller.loadArchive(args.path) : controller.listArchives()
    }
    throw new Error(`unknown tool: ${name}`)
  })
}

function contentFor(value) {
  if (value && Buffer.isBuffer(value.data)) {
    const { data, ...metadata } = value
    return {
      content: [
        { type: 'text', text: jsonText(metadata) },
        { type: 'image', data: data.toString('base64'), mimeType: 'image/png' },
      ],
      structuredContent: metadata,
    }
  }
  const result = { content: [{ type: 'text', text: jsonText(value) }] }
  if (value && typeof value === 'object' && !Array.isArray(value)) result.structuredContent = value
  return result
}

async function handleRequest(request) {
  const method = request?.method
  const params = request?.params || {}
  if (method === 'initialize') {
    return {
      protocolVersion: negotiateProtocolVersion(params.protocolVersion),
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions: 'The Web preview is a separate process. look3_project_open and look3_studio_load only change this MCP process and do not update the browser. Save handle edits with look3_project_save, then call look3_preview_open with its returned path to switch or confirm the Web preview. Existing saved files, including externally generated saves, can be previewed directly without rewriting them. look3_preview_status checks the Web version, workspace and active file. Start Web with the same --workspace and configure --web-url / QXQY_WEB_URL if it is not at http://127.0.0.1:4173. Saving succeeds independently of Web connectivity.',
    }
  }
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools }
  if (method === 'tools/call') {
    const name = String(params.name || '')
    if (!tools.some((tool) => tool.name === name)) throw new Error(`unknown tool: ${name || '(empty)'}`)
    return contentFor(await callTool(name, params.arguments || {}, params.signal))
  }
  throw Object.assign(new Error(`method not found: ${method || '(empty)'}`), { code: -32601 })
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function sendError(id, error, code = -32603) {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message: error?.message || String(error) } })
}

async function dispatch(request) {
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    sendError(request?.id, new Error('invalid JSON-RPC request'), -32600)
    return
  }
  if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') {
    if (request.method === 'notifications/cancelled') {
      const cancelled = requests.get(request.params?.requestId)
      cancelled?.abort()
    }
    return
  }
  if (request.id === undefined || request.id === null) return
  const abort = new AbortController()
  requests.set(request.id, abort)
  try {
    const result = await handleRequest({ ...request, params: { ...(request.params || {}), signal: abort.signal } })
    send({ jsonrpc: '2.0', id: request.id, result })
  } catch (error) {
    if (error?.code === -32601) sendError(request.id, error, -32601)
    else if (request.method === 'tools/call') send({ jsonrpc: '2.0', id: request.id, result: toolError(error) })
    else sendError(request.id, error)
  } finally {
    requests.delete(request.id)
  }
}

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  input += chunk
  let newline
  while ((newline = input.indexOf('\n')) >= 0) {
    const line = input.slice(0, newline).trim()
    input = input.slice(newline + 1)
    if (!line) continue
    try {
      void dispatch(JSON.parse(line))
    } catch {
      sendError(null, new Error('invalid JSON'), -32700)
    }
  }
})

async function dispose() {
  await Promise.all([...projects.values()].map((controller) => controller.dispose()))
  projects.clear()
}

process.once('SIGINT', () => { void dispose().finally(() => process.exit(0)) })
process.once('SIGTERM', () => { void dispose().finally(() => process.exit(0)) })
process.stdin.on('end', () => { void dispose() })
