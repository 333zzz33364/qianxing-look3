// 只读打开千星存档：容器 → 规模 → 界面控件树 → 客户端脚本清单。
//
// 这里刻意不写回：段 9 的控件树要跟段 50 的脚本、段 4/5 的实体挂载对齐才算「能装回编辑器」，
// 写错一份存档比读不了更糟。写回另开一条线，先把「读得准」做扎实。

import { readGil, parseGil, summarize, levelName, sectionTags, SECTION_NAMES } from './container.js'
import { parseControlGroups, formatControlTree } from './ui.js'
import { parseScripts } from './scripts.js'
import { parseScene, summarizeScene } from './scene.js'
import { parseGraphs, summarizeGraphs } from './graph.js'

export { readContainer, parseGil, readGil, summarize, levelName } from './container.js'
export { encodeContainer, replaceSection, rewriteIdentity, sectionDigests } from './write.js'
export { patchControls, patchControlSection, wrapperBytesByGuid } from './rewrite.js'
export { parseControlGroups, formatControlTree, controlType, COMPONENT_NAMES, BUILTIN_NAMES, PLATFORM_NAMES } from './ui.js'
export { parseScripts } from './scripts.js'
export { parseScene, summarizeScene, GROUP_KINDS } from './scene.js'
export { parseGraphs, summarizeGraphs } from './graph.js'

export function describeGil(gil, { includeScripts = false, includeSource = false, includeScene = false, includeGraphs = false, typeTable = null } = {}) {
  const summary = summarize(gil)
  const ui = parseControlGroups(gil)
  const scripts = includeScripts ? parseScripts(gil, { includeSource }) : null
  const scene = includeScene ? parseScene(gil) : null
  const graphs = includeGraphs ? parseGraphs(gil, { typeTable }) : null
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
    uiEntries: ui.entries.map(({ nodes, ...rest }) => rest),
    tree: ui.tree,
    scripts: scripts?.rows ?? null,
    scene: scene ? summarizeScene(scene) : null,
    sceneEntities: scene?.entities ?? null,
    templates: scene?.templates ?? null,
    graphs: graphs ? summarizeGraphs(graphs) : null,
    graphDetails: graphs?.graphs ?? null,
    sections: summary.topTags.map((tag) => ({ ...tag, known: Boolean(SECTION_NAMES[tag.tag]) })),
    levelName: levelName(gil),
    tags: sectionTags(gil),
  }
}

export function readGilFile(file, options = {}) {
  const gil = readGil(file)
  return { ...describeGil(gil, options), label: file }
}

// 打开后第一屏的文本：规模 + 控件树（可选脚本清单 / 场景 / 节点图）。
export function formatGilReport(result, { treeLimit = 200, scriptLimit = 20, graphLimit = 20, entityLimit = 10 } = {}) {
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
  if (result.scene) {
    const scene = result.scene
    lines.push('', `场景：实体 ${scene.entities} · 模板 ${scene.templates}（被引用 ${scene.referencedTemplates}）· 有名字 ${scene.named} · 模板名对上 ${scene.withTemplateName}`)
    lines.push(`  挂节点图 ${scene.withGraphs}（引用 ${scene.graphRefs} 张）· 骨骼挂点 ${scene.sockets} · 运动器 ${scene.motioners}`)
    if (scene.bounds) lines.push(`  坐标范围 x ${scene.bounds.x[0].toFixed(1)}..${scene.bounds.x[1].toFixed(1)} · z ${scene.bounds.z[0].toFixed(1)}..${scene.bounds.z[1].toFixed(1)}`)
    if (scene.decorations.defs || scene.decorations.mounts) {
      lines.push(`  装饰物：定义 ${scene.decorations.defs} · 挂载 ${scene.decorations.mounts}`)
    }
    const named = (result.sceneEntities ?? []).filter((entity) => entity.name).slice(0, entityLimit)
    if (named.length) {
      lines.push('  实体（前几个）：')
      for (const entity of named) {
        const parts = [entity.name]
        if (entity.templateName) parts.push(`<${entity.templateName}>`)
        parts.push(`@(${entity.pos.x.toFixed(1)}, ${entity.pos.z.toFixed(1)})`)
        if (entity.graphs.length) parts.push(`${entity.graphs.length} 图`)
        lines.push(`    ${parts.join(' ')}`)
      }
    }
    if (scene.topTemplates.length) {
      lines.push(`  用得最多的模板：${scene.topTemplates.map((item) => `${item.name || item.id}×${item.count}`).join(' | ')}`)
    }
  }
  if (result.graphs) {
    lines.push('', `节点图：${result.graphs.graphs} 张 · 节点 ${result.graphs.nodes}`)
    for (const graph of (result.graphDetails ?? []).slice(0, graphLimit)) {
      lines.push(`  #${graph.index} ${graph.name || '(无名)'} · ${graph.nodeCount} 节点`)
    }
    if (result.graphs.graphs > graphLimit) lines.push(`  …（还有 ${result.graphs.graphs - graphLimit} 张）`)
    const biggest = (result.graphDetails ?? []).slice().sort((a, b) => b.nodeCount - a.nodeCount)[0]
    if (biggest?.nodes?.length) {
      const sample = biggest.nodes.slice(0, 3).map((node) => {
        const label = node.typeName || `类型 ${node.typeId ?? '?'}`
        return `${label}(${node.x ?? '?'}, ${node.y ?? '?'})`
      })
      lines.push(`  ${biggest.name || '(无名)'} 的前几个节点：${sample.join(' | ')}`)
    }
    if (result.graphs.top.length) {
      lines.push(`  节点最多的：${result.graphs.top.map((item) => `${item.name || '(无名)'}×${item.nodes}`).join(' | ')}`)
    }
  }
  return lines.join('\n')
}
