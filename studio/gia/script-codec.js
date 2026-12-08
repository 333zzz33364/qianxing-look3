// 脚本映射 GIA（官方 script.gia：fileType=3 外壳 + 每条映射一个 which=69 单元，无 accessories）。
// 证据：knowledge/ui/02_UI核心数据结构.md §8、knowledge/ui/template/script.gia 真实样本。

import { assertExportGuid, isValidGuid, nextFreeGuid } from './guid.js'
import { decodeRootObject, encodeGiaEnvelope } from './schema.js'

export const SCRIPT_MAPPING_WHICH = 69
export const SCRIPT_ASSET_CLASS = 30
export const SCRIPT_MOUNT_WARNING = '脚本挂载关系不进入 GIA：官方 script.gia 只含映射（ID/名称/路径/源码），导入后需重新挂载。'

function scriptDisplayName(script) {
  const base = String(script.path || '').replace(/\\/g, '/').split('/').pop() || ''
  return base.replace(/\.lua$/iu, '') || `脚本${script.id || ''}`
}

export function scriptGraphUnits(scripts, used = new Set()) {
  const list = (scripts || []).filter((script) => script.path || script.source).map((script) => ({ ...script }))
  const pending = []
  for (const script of list) assertExportGuid(script.guid, script.path || script.id)
  for (const script of list) {
    const guid = Number(script.guid)
    if (isValidGuid(guid) && !used.has(guid)) {
      used.add(guid)
      script.guid = guid
    } else {
      pending.push(script)
    }
  }
  for (const script of pending) {
    const guid = nextFreeGuid(used)
    used.add(guid)
    script.guid = guid
  }
  const warnings = []
  if ((scripts || []).some((script) => script.controlId)) {
    warnings.push(SCRIPT_MOUNT_WARNING)
  }
  const units = list.map((script) => {
    const name = scriptDisplayName(script)
    // 官方 script.gia 的 file_path 是「名称.lua」形态（knowledge/ui/02 §8、template/script.gia）；
    // 真机 require 时编辑器再自行去掉 .lua。导出必须补全扩展名并统一正斜杠，
    // 否则真机把「data」这类无扩展名值当非法文件路径，导入失败。
    const rawPath = String(script.path || '').replace(/\\/g, '/')
    const filePath = /\.lua$/iu.test(rawPath) ? rawPath : `${rawPath || name}.lua`
    const mapping = {
      id: script.guid,
      name,
      filePath,
    }
    if (String(script.source || '')) mapping.source = String(script.source)
    return {
      id: { class: SCRIPT_ASSET_CLASS, id: script.guid },
      name,
      which: SCRIPT_MAPPING_WHICH,
      script: { mapping },
    }
  })
  return { units, warnings, scripts: list }
}

export function exportScriptGia(scripts) {
  const extra = scriptGraphUnits(scripts)
  if (!extra.units.length) throw new Error('没有可导出的 Lua 脚本，请先在“Lua 脚本”页创建')
  const rootObject = {
    graph: extra.units,
    filePath: `114514-${Math.floor(Date.now() / 1000)}-1073741832-\\script.gia`,
    gameVersion: '7.0.51',
  }
  const out = encodeGiaEnvelope(rootObject)
  const compatibility = validateScriptGiaCompatibility(out)
  if (!compatibility.valid) {
    throw new Error(`GIA compatibility validation failed:\n${compatibility.errors.join('\n')}`)
  }
  return { buffer: out, warnings: [...new Set(extra.warnings)] }
}

export function isScriptGia(input) {
  try {
    const root = decodeRootObject(input)
    const units = root.graph || []
    return units.length > 0 && units.every((unit) => Number(unit.which) === SCRIPT_MAPPING_WHICH)
  } catch {
    return false
  }
}

export function extractScriptMappings(root) {
  const units = [...(root.graph || []), ...(root.accessories || [])]
    .filter((unit) => Number(unit.which) === SCRIPT_MAPPING_WHICH)
  const warnings = []
  const scripts = units.map((unit, index) => {
    const mapping = unit.script?.mapping || {}
    const guid = Number(unit.id?.id) || 0
    if (guid <= 0) warnings.push(`第 ${index + 1} 条脚本映射缺少 GraphUnit.id.id，已按 0 处理（导出时会重新分配）。`)
    const mappingId = Number(mapping.id) || 0
    if (mappingId && mappingId !== guid) {
      warnings.push(`第 ${index + 1} 条脚本映射 id(${mappingId}) 与单元 id(${guid}) 不一致，以单元 id 为准。`)
    }
    return {
      guid,
      path: String(mapping.filePath || ''),
      source: String(mapping.source || ''),
    }
  })
  for (const [index, script] of scripts.entries()) {
    if (script.path && !/\.lua$/iu.test(script.path)) {
      warnings.push(`第 ${index + 1} 条脚本映射 file_path 缺少 .lua 后缀（${script.path}），真机可能拒绝导入；模拟器内按归一化路径照常 require。`)
    }
  }
  return { scripts, warnings }
}

export function importScriptGia(input) {
  const root = decodeRootObject(input)
  const extracted = extractScriptMappings(root)
  if (!extracted.scripts.length) throw new Error('GIA 内没有脚本映射单元（which=69）')
  return { scripts: extracted.scripts, warnings: extracted.warnings, metadata: { assetType: 'lua-script' } }
}

export function validateScriptGiaCompatibility(input) {
  const errors = []
  let root
  try {
    root = decodeRootObject(input)
  } catch (err) {
    return { valid: false, errors: [err?.message || String(err)], scriptCount: 0 }
  }
  const units = root.graph || []
  if (!units.length) errors.push('Root.graph 为空')
  if ((root.accessories || []).length) errors.push('script.gia 不应包含 accessories')
  units.forEach((unit, index) => {
    const label = `单元 ${index + 1}`
    if (Number(unit.which) !== SCRIPT_MAPPING_WHICH) errors.push(`${label}: which 应为 69，实际 ${unit.which}`)
    if (Number(unit.id?.class) !== SCRIPT_ASSET_CLASS) errors.push(`${label}: id.class 应为 30，实际 ${unit.id?.class}`)
    if (Number(unit.id?.type ?? 0) !== 0) errors.push(`${label}: id.type 应缺省`)
    const mapping = unit.script?.mapping
    if (!mapping) {
      errors.push(`${label}: 缺少 field35 ScriptMappingWrapper`)
      return
    }
    if (!isValidGuid(unit.id?.id)) errors.push(`${label}: GraphUnit.id.id 非法（允许 0x40000000–0x403FFFFF）`)
    if (Number(mapping.id) !== Number(unit.id?.id)) errors.push(`${label}: mapping.id 应等于 GraphUnit.id.id`)
    if (String(mapping.name || '') !== String(unit.name || '')) errors.push(`${label}: mapping.name 应等于 GraphUnit.name`)
    if (!String(mapping.filePath || '').trim()) errors.push(`${label}: file_path 为空`)
    else if (!/\.lua$/iu.test(String(mapping.filePath))) errors.push(`${label}: file_path 应以 .lua 结尾（官方 script.gia 样本均为 名称.lua，真机 require 时才去扩展名）`)
  })
  return { valid: errors.length === 0, errors, scriptCount: units.length }
}
