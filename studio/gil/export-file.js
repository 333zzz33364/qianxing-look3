// 把「当前工程」相对源 .gil 的改动写成新存档文件。
//
// 与 export.js 的分工：那边只算「该写哪些字段」，这边负责落盘前的护栏——
// 不覆盖源档、目标已存在要显式 force、写完用自家解析器复核头尾。
// Web 的 gil-export 动作与 MCP/DSH 的 look3_gil_export 都走这里，避免三处各写一遍护栏。

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseGil, readGil } from './container.js'
import { buildGilExport } from './export.js'

// 同名自带「-写回」「-写回.2」递增，绝不覆盖已有文件。
export function uniqueGilExportPath(folder, base) {
  let candidate = join(folder, `${base}-写回.gil`)
  for (let index = 2; existsSync(candidate); index += 1) {
    candidate = join(folder, `${base}-写回.${index}.gil`)
  }
  return candidate
}

export function gilExportBaseName(sourcePath) {
  return basename(String(sourcePath)).replace(/\.(gil|gia|gir|gip|gic)$/i, '')
}

// blocked 时要告诉用户「为什么不能写」，说法只在这里维护一份。
export function describeGilExportBlock(result) {
  const reason = []
  for (const item of (result.unsupported ?? []).slice(0, 12)) {
    reason.push(`${item.name || '控件'}（GUID ${item.guid}）：${item.fields.join('、')}`)
  }
  if (result.unsupported?.length > 12) reason.push(`另有 ${result.unsupported.length - 12} 个控件含暂不支持的改动`)
  if (result.added?.length) reason.push(`新增了 ${result.added.length} 个控件`)
  if (result.missing?.length) reason.push(`删除了 ${result.missing.length} 个控件`)
  return reason
}

export function writeGilExport({ sourcePath, outPath, root, projectName = '', force = false }) {
  const source = resolve(sourcePath)
  const target = resolve(outPath)
  if (source === target) throw new Error('写回目标不能与源档同一路径；请指定新文件')
  if (existsSync(target) && !force) throw new Error(`目标已存在：${outPath}；要覆盖请显式开 force`)
  const result = buildGilExport(readGil(source), root, { projectName })
  const summary = {
    changed: result.changed,
    stats: result.stats,
    levelName: result.levelName,
    unsupported: result.unsupported.slice(0, 12),
    added: result.added.slice(0, 12),
    missing: result.missing.slice(0, 12),
  }
  if (result.blocked || !result.buffer) {
    return { ok: false, blocked: Boolean(result.blocked), path: '', reason: describeGilExportBlock(result), ...summary }
  }
  // 写盘前用自家解析器复核：头尾不自洽一律不落盘。
  const reopened = parseGil(result.buffer, target)
  if (!reopened.headerValid || !reopened.trailerValid) throw new Error('写回结果头尾不自洽，已放弃写入')
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, result.buffer)
  return { ok: true, blocked: false, path: target, bytes: result.buffer.length, ...summary }
}
