// 场景层：段 5 实体摆放 + 段 4 元件模板 + 段 27 装饰物。
//
// 结构（2026-11-22 由两份真实存档反推，字段全部实测）：
//   段 5 = repeated Entity
//     .1 实例 GUID · .2{ .1 模板 id } · .5 元信息（.1==1 → .11.1 实例名）
//     .6 组项：.1 组项类型 → 1 变换{11{1 pos / 2 rot / 3 scale}}、3 挂节点图{13}、4 运动器、11 骨骼挂点{21}
//     .7 组项（.1==7 → .11 自定义属性表）
//   段 4 = repeated Template：.1 id · .2 类型 · .6[.1==1].11.1 模板名
//   段 27 = 装饰物：.1 定义 / .2 挂载，名字在 .4[.1==1].11 内层 .1
//
// 只读：这里不解实体模板的字段语义，也不写回。

import { parseFields, takeBytes, takeVarint, decodeText } from './wire.js'
import { sectionOf } from './container.js'

export const GROUP_KINDS = { 1: '变换', 3: '挂载节点图', 4: '运动器', 11: '骨骼挂点', 7: '自定义属性' }

const vec3 = (bytes, fallback = { x: 0, y: 0, z: 0 }) => {
  if (!bytes || !bytes.length) return { ...fallback }
  const out = { ...fallback }
  for (const field of parseFields(bytes)) {
    if (field.wire !== 5 || field.value.length !== 4) continue
    const value = Number(field.value.readFloatLE(0).toFixed(4))
    if (field.tag === 1) out.x = value
    else if (field.tag === 2) out.y = value
    else if (field.tag === 3) out.z = value
  }
  return out
}

const text = (bytes) => (bytes && bytes.length ? decodeText(bytes) : '')

// 组项里「类型 == kind」的那条记录的内容字段
const groupContent = (groups, kind, contentTag) => {
  const group = groups.find((fields) => takeVarint(fields, 1)?.value === kind)
  return group?.find((field) => field.tag === contentTag && field.wire === 2) ?? null
}

// 名字取法：.5/.6/.7 里 .1==1 的那条的 .11.1
const nameFromMeta = (fields, listTag) => {
  for (const item of fields.filter((field) => field.tag === listTag && field.wire === 2)) {
    const meta = parseFields(item.value)
    if (takeVarint(meta, 1)?.value !== 1) continue
    const wrapper = takeBytes(meta, 11)?.value ?? null
    if (!wrapper) continue
    const name = text(takeBytes(parseFields(wrapper), 1)?.value ?? null)
    if (name) return name
  }
  return ''
}

function readTemplates(gil) {
  const section = sectionOf(gil, 4)
  const templates = []
  if (!section) return templates
  for (const record of parseFields(section.value).filter((field) => field.tag === 1 && field.wire === 2)) {
    const fields = parseFields(record.value)
    const id = takeVarint(fields, 1)?.value ?? null
    if (!id) continue
    templates.push({ id, typeId: takeVarint(fields, 2)?.value ?? null, name: nameFromMeta(fields, 6) })
  }
  return templates
}

function readEntities(gil, templateById) {
  const section = sectionOf(gil, 5)
  if (!section) return []
  const entities = []
  for (const record of parseFields(section.value).filter((field) => field.tag === 1 && field.wire === 2)) {
    const fields = parseFields(record.value)
    const id = takeVarint(fields, 1)?.value ?? null
    if (!id) continue
    const typeRef = parseFields(takeBytes(fields, 2)?.value ?? Buffer.alloc(0))
    const templateId = takeVarint(typeRef, 1)?.value ?? null
    const groups = fields.filter((field) => field.tag === 6 && field.wire === 2).map((field) => parseFields(field.value))
    const propGroups = fields.filter((field) => field.tag === 7 && field.wire === 2).map((field) => parseFields(field.value))

    const transformBytes = groupContent(groups, 1, 11)?.value ?? null
    const transform = transformBytes ? parseFields(transformBytes) : []
    const scaleBytes = takeBytes(transform, 3)?.value ?? null
    const graphs = []
    const graphBytes = groupContent(groups, 3, 13)?.value ?? null
    if (graphBytes) {
      for (const item of parseFields(graphBytes).filter((field) => field.tag === 1 && field.wire === 2)) {
        const inner = takeBytes(parseFields(item.value), 1)?.value ?? null
        if (!inner) continue
        const graphId = takeVarint(parseFields(inner), 2)?.value ?? null
        if (graphId) graphs.push(graphId)
      }
    }
    const sockets = []
    const socketBytes = groupContent(groups, 11, 21)?.value ?? null
    if (socketBytes) {
      for (const item of parseFields(socketBytes).filter((field) => field.tag === 1 && field.wire === 2)) {
        const info = parseFields(item.value)
        const name = text(takeBytes(info, 502)?.value ?? null)
        const en = text(takeBytes(info, 505)?.value ?? null)
        if (name || en) sockets.push(name || en)
      }
    }
    const props = []
    const propGroup = propGroups.find((group) => takeVarint(group, 1)?.value === 1)
    const propBytes = propGroup ? takeBytes(propGroup, 11)?.value ?? null : null
    if (propBytes) {
      for (const item of parseFields(propBytes).filter((field) => field.tag === 1 && field.wire === 2)) {
        const info = parseFields(item.value)
        const name = text(takeBytes(info, 2)?.value ?? null)
        if (!name) continue
        const typeId = takeVarint(info, 3)?.value ?? null
        props.push({ name, typeId, value: readPropertyValue(info, typeId) })
      }
    }

    const template = templateId ? templateById.get(templateId) ?? null : null
    entities.push({
      id,
      name: nameFromMeta(fields, 5),
      templateId,
      templateName: template?.name ?? '',
      typeId: takeVarint(typeRef, 2)?.value ?? null,
      pos: vec3(takeBytes(transform, 1)?.value ?? null),
      rot: vec3(takeBytes(transform, 2)?.value ?? null),
      scale: vec3(scaleBytes, { x: 1, y: 1, z: 1 }),
      graphs,
      sockets,
      motioner: Boolean(groupContent(groups, 4, 14)),
      props,
      groupKinds: groups.map((group) => takeVarint(group, 1)?.value).filter((value) => value != null),
    })
  }
  return entities
}

// 自定义属性值在 oneof 里，字段号 = 类型编号 + 10（与界面控件的「编号 + 10」同一套约定）。
function readPropertyValue(info, typeId) {
  const payload = takeBytes(info, 4)?.value ?? null
  if (!payload) return null
  const detail = parseFields(payload)
  const value = detail.find((field) => field.tag === typeId + 10)
  if (!value) return null
  if (value.wire === 0) return value.value
  if (!value.value.length) return typeId === 4 ? false : null
  try {
    const inner = parseFields(value.value)
    const first = inner.find((field) => field.tag === 1)
    if (first?.wire === 0) return first.value
    if (first?.wire === 5 && first.value.length === 4) return Number(first.value.readFloatLE(0).toFixed(3))
    if (first?.wire === 2) {
      const decoded = text(first.value)
      return decoded && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(decoded) ? decoded : `<类型 ${typeId}>`
    }
    return `<类型 ${typeId}，${inner.length} 字段>`
  } catch {
    return `<类型 ${typeId}>`
  }
}

function readDecorations(gil) {
  const section = sectionOf(gil, 27)
  if (!section) return { defs: 0, mounts: 0, topNames: [] }
  const nameOf = (bytes) => {
    if (!bytes || !bytes.length) return ''
    try {
      const fields = parseFields(bytes)
      const wrapper = fields.find((field) => field.tag === 1 && field.wire === 2)
      return text(wrapper ? wrapper.value : bytes)
    } catch {
      return ''
    }
  }
  const names = new Map()
  const result = { defs: 0, mounts: 0, topNames: [] }
  for (const part of [1, 2]) {
    const records = parseFields(section.value).filter((field) => field.tag === part && field.wire === 2)
    if (part === 1) result.defs = records.length
    else result.mounts = records.length
    for (const record of records) {
      const fields = parseFields(record.value)
      const meta = fields
        .filter((field) => field.tag === 4 && field.wire === 2)
        .map((field) => parseFields(field.value))
        .find((inner) => takeVarint(inner, 1)?.value === 1)
      const name = meta ? nameOf(takeBytes(meta, 11)?.value ?? null) : ''
      if (name) names.set(name, (names.get(name) ?? 0) + 1)
    }
  }
  result.topNames = [...names.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([name, count]) => ({ name, count }))
  return result
}

export function parseScene(gil) {
  const templates = readTemplates(gil)
  const templateById = new Map(templates.map((template) => [template.id, template]))
  const entities = readEntities(gil, templateById)
  return { templates, templateById, entities, decorations: readDecorations(gil) }
}

// 场景概览：实体数、模板命中率、挂图与坐标范围。
export function summarizeScene(scene) {
  const entities = scene.entities
  const referenced = new Set(entities.map((entity) => entity.templateId))
  const graphIds = new Set(entities.flatMap((entity) => entity.graphs))
  const xs = entities.map((entity) => entity.pos.x)
  const zs = entities.map((entity) => entity.pos.z)
  const byTemplate = new Map()
  for (const entity of entities) byTemplate.set(entity.templateId, (byTemplate.get(entity.templateId) ?? 0) + 1)
  return {
    entities: entities.length,
    templates: scene.templates.length,
    referencedTemplates: [...referenced].filter((id) => id != null).length,
    named: entities.filter((entity) => entity.name).length,
    withTemplateName: entities.filter((entity) => entity.templateName).length,
    withGraphs: entities.filter((entity) => entity.graphs.length).length,
    graphRefs: graphIds.size,
    sockets: entities.reduce((total, entity) => total + entity.sockets.length, 0),
    motioners: entities.filter((entity) => entity.motioner).length,
    bounds: entities.length ? { x: [Math.min(...xs), Math.max(...xs)], z: [Math.min(...zs), Math.max(...zs)] } : null,
    topTemplates: [...byTemplate.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id, count]) => ({ id, name: scene.templateById.get(id)?.name ?? '', count })),
    decorations: scene.decorations,
  }
}
