// 段 10 节点图：图清单 + 每张图的节点（类型 id、坐标、引脚数）。
//
// 结构（三份真实存档实测，2026-11-30）：
//   段 10 = repeated Unit
//     Unit.1 → { .2 图名, .3 repeated Node, .6/.7 附加, .100/.101 版本位 }
//     Node = { 1 图内序号, 2{ 1,2,3 引用位, 5 节点类型 id }, 3 参数位, 4 repeated 引脚, 5 横坐标, 6 纵坐标 }
//
// 节点类型 id 与「官方节点类型表」同一套编号（200000 = 节点图结束(布尔型)、200025 = 获取角色归属的玩家实体…），
// 表不在本仓库里，所以这里只读编号；需要中文名就把表按 { id: { cn } } 传进来。
//
// 只读：不解参数与引脚语义，不做写回。

import { parseFields, takeBytes, takeVarint, decodeText } from './wire.js'
import { sectionOf } from './container.js'

// 段 10 顶层除图单元外的记录：2 图间引用、4 图资产（数量随存档规模变化），只计数不解释。
export function parseGraphs(gil, { typeTable = null } = {}) {
  const section = sectionOf(gil, 10)
  if (!section) return { count: 0, nodeCount: 0, graphs: [], records: {}, sectionBytes: 0 }
  const top = parseFields(section.value)
  const units = top.filter((field) => field.tag === 1 && field.wire === 2)
  const records = {}
  for (const field of top) records[field.tag] = (records[field.tag] ?? 0) + 1

  const graphs = units.map((unit, index) => {
    const outer = parseFields(unit.value)
    const inner = parseFields(takeBytes(outer, 1)?.value ?? Buffer.alloc(0))
    const name = decodeText(takeBytes(inner, 2)?.value ?? Buffer.alloc(0)) || ''
    const nodes = inner
      .filter((field) => field.tag === 3 && field.wire === 2)
      .map((node) => readNode(node.value, typeTable))
    return { index, name, nodeCount: nodes.length, nodes }
  })

  return {
    count: graphs.length,
    nodeCount: graphs.reduce((total, graph) => total + graph.nodeCount, 0),
    graphs,
    records,
    sectionBytes: section.value.length,
  }
}

function readNode(bytes, typeTable) {
  const fields = parseFields(bytes)
  const typeFields = parseFields(takeBytes(fields, 2)?.value ?? Buffer.alloc(0))
  const typeId = takeVarint(typeFields, 5)?.value ?? null
  const pins = fields.filter((field) => field.tag === 4 && field.wire === 2).length
  const floatAt = (tag) => {
    const field = fields.find((item) => item.tag === tag && item.wire === 5 && item.value.length === 4)
    return field ? Number(field.value.readFloatLE(0).toFixed(2)) : null
  }
  return {
    index: takeVarint(fields, 1)?.value ?? null,
    typeId,
    typeName: typeId != null && typeTable ? typeTable[typeId]?.cn ?? typeTable[String(typeId)]?.cn ?? '' : '',
    x: floatAt(5),
    y: floatAt(6),
    pins,
  }
}

// 图清单：名字 + 节点数 + 坐标范围，够判断「这张图大概画了多大」。
export function summarizeGraphs(result) {
  if (!result.count) return { graphs: 0, nodes: 0, top: [] }
  return {
    graphs: result.count,
    nodes: result.nodeCount,
    top: result.graphs
      .slice()
      .sort((a, b) => b.nodeCount - a.nodeCount)
      .slice(0, 10)
      .map((graph) => ({ name: graph.name, nodes: graph.nodeCount })),
  }
}
