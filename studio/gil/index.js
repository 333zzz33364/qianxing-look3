// 只读打开千星存档：容器 → 规模 → 界面控件树 → 客户端脚本清单。
//
// 这里刻意不写回：段 9 的控件树要跟段 50 的脚本、段 4/5 的实体挂载对齐才算「能装回编辑器」，
// 写错一份存档比读不了更糟。写回另开一条线，先把「读得准」做扎实。

import { readGil, parseGil, summarize, levelName, sectionTags, SECTION_NAMES } from './container.js'
import { parseControlGroups, formatControlTree } from './ui.js'
import { parseScripts } from './scripts.js'

export { readContainer, parseGil, readGil, summarize } from './container.js'
export { parseControlGroups, formatControlTree, controlType, COMPONENT_NAMES, BUILTIN_NAMES, PLATFORM_NAMES } from './ui.js'
export { parseScripts } from './scripts.js'

export function describeGil(gil, { includeScripts = false, includeSource = false } = {}) {
  const summary = summarize(gil)
  const ui = parseControlGroups(gil)
  const scripts = includeScripts ? parseScripts(gil, { includeSource }) : null
  return {
    summary,
    ui: {
      count: ui.count,
      sectionBytes: ui.sectionBytes,
      roots: ui.roots.length,
      withTransform: ui.entries.filter((entry) => entry.platforms).length,
      withSize: ui.entries.filter((entry) => entry.size).length,
      orphans: ui.orphanParents.length,
      unnamed: ui.entries.filter((entry) => !entry.name).length,
    },
    uiEntries: ui.entries,
    tree: ui.tree,
    scripts: scripts?.rows ?? null,
    sections: summary.topTags.map((tag) => ({ ...tag, known: Boolean(SECTION_NAMES[tag.tag]) })),
    levelName: levelName(gil),
    tags: sectionTags(gil),
  }
}

export function readGilFile(file, options = {}) {
  const gil = readGil(file)
  return { ...describeGil(gil, options), label: file }
}

// 打开后第一屏的文本：规模 + 控件树（可选脚本清单）。
export function formatGilReport(result, { treeLimit = 200, scriptLimit = 20 } = {}) {
  const { summary } = result
  const lines = []
  lines.push(`存档 ${summary.file ? summary.file.split(/[\\/]/).pop() : '(内存)'} · ${summary.kind} · ${(summary.bytes / 1024).toFixed(1)} KB`)
  lines.push(`关卡名：${summary.levelName || '(无)'}${summary.mode42 !== null ? ` · 模式位 ${summary.mode42}` : ''}`)
  lines.push(`段：${summary.topTags.map((section) => `${section.tag}${section.name ? `(${section.name})` : ''}`).join(' ')}`)
  lines.push(`界面控件 ${result.ui.count} 个（根 ${result.ui.roots}、有尺寸 ${result.ui.withSize}、无名 ${result.ui.unnamed}、孤儿父级 ${result.ui.orphans}）`)
  lines.push(`节点图单元 ${summary.sections.graphUnits} · 脚本 ${summary.sections.scriptRows}`)
  if (result.tree.length) {
    lines.push('', '控件树：')
    lines.push(formatControlTree({ tree: result.tree, count: result.ui.count }, { limit: treeLimit }))
  }
  if (result.scripts?.length) {
    lines.push('', '脚本：')
    for (const row of result.scripts.slice(0, scriptLimit)) {
      lines.push(`  #${row.id} ${row.name || '(无名)'} ${row.path ? `<${row.path}>` : ''} ${row.bytes} 字节 / ${row.lines} 行`)
    }
    if (result.scripts.length > scriptLimit) lines.push(`  …（还有 ${result.scripts.length - scriptLimit} 个）`)
  }
  return lines.join('\n')
}
