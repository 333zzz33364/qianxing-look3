// 只读打开存档：容器校验、控件树、类型推断、文本框、脚本表。
// 全部用 studio/test/gil-fixture.js 现合成的存档，不读仓库外的样本。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildGil, buildFullGil, gilDataRow, LEVEL_NAME, TEMPLATE_NAME, ENTITY_NAME } from './gil-fixture.js'
import { parseGil, summarize, readGil, levelName, parseControlGroups, parseScripts, describeGil, readGilFile, formatGilReport, formatControlTree, parseScene, summarizeScene, parseGraphs } from '../gil/index.js'
import { gilToSeed } from '../gil/authoring.js'
import { gilToArchive } from '../gil/archive.js'
import { encodeContainer, replaceSection, rewriteIdentity, sectionDigests } from '../gil/write.js'
import { patchControls, wrapperBytesByGuid } from '../gil/rewrite.js'
import { buildGilExport, collectGilEdits } from '../gil/export.js'
import { encodeBytesField, encodeField, encodeStringField } from '../gil/wire.js'
import { layoutTree } from '../ui/inspector.js'
import { createDefaultProject } from '../ui/authoring.js'
import { createStudio } from '../index.js'

test('container: header, trailer and kind are validated before anything is decoded', () => {
  const bytes = buildGil()
  const gil = parseGil(bytes, 'synthetic.gil')
  assert.equal(gil.kindName, 'gil')
  assert.equal(gil.bytes, bytes.length)
  assert.equal(summarize(gil).levelName, LEVEL_NAME)

  const brokenMagic = Buffer.from(bytes)
  brokenMagic.writeUInt32BE(0x1234, 8)
  assert.throws(() => parseGil(brokenMagic), /头部不自洽/)

  const brokenLength = Buffer.from(bytes)
  brokenLength.writeUInt32BE(bytes.length, 16)
  assert.throws(() => parseGil(brokenLength), /头部不自洽/)

  const brokenTrailer = Buffer.from(bytes)
  brokenTrailer[brokenTrailer.length - 1] = 0x00
  assert.throws(() => parseGil(brokenTrailer), /尾标记/)

  const gia = Buffer.from(bytes)
  gia.writeUInt32BE(3, 12)
  assert.equal(parseGil(gia).kindName, 'gia')
})

test('ui: sections decode into a tree with parents, children, sizes and platform rects', () => {
  const gil = parseGil(buildGil())
  const ui = parseControlGroups(gil)
  assert.equal(ui.count, 6)
  assert.equal(ui.roots.length, 1)
  const root = ui.roots[0]
  assert.equal(root.name, '根')
  assert.deepEqual(root.children, [101, 102, 103, 104, 105])
  assert.equal(root.nodes.length, 5)
  assert.deepEqual(root.nodes.map((entry) => entry.name), ['图标', '说明', '摇杆位', '陌生控件', '形状'])
  assert.deepEqual(ui.orphanParents, [])

  // 自定义形状：Details.84 = { 颜色 0xAARRGGBB, 内置图元 id }。
  const shape = root.nodes[4]
  assert.equal(shape.type.name, '自定义形状（网格 + 描边/顶点色）')
  assert.deepEqual(shape.shape, { assetId: 100002, color: 0xa0969ca5 })
  assert.equal(root.nodes[1].shape, null, '非形状控件不带 shape')

  // 根容器只给锚点、全屏拉伸：没有固定尺寸。
  assert.equal(root.size, null)
  // 子控件按触屏平台的 rect 取尺寸（键盘平台那份没有 size）。
  const icon = root.nodes[0]
  assert.equal(icon.type.name, '图片')
  assert.equal(icon.type.conf, 'dict')
  assert.deepEqual(icon.size, { x: 120, y: 64 })
  assert.deepEqual(icon.platforms.map((platform) => platform.platform), [0, 1])
  assert.equal(icon.imageId, 110033, '图片素材编号在 Data.503.31.2')
  assert.equal(icon.platforms[1].platformName, '触屏')
  assert.deepEqual(icon.platforms[1].rect.pivot, { x: 0.5, y: 0.5 })
  // 旋转在 RectTransform.508.3，单位度；键盘平台没转。
  assert.equal(icon.platforms[1].rect.rotation.z, -30)
  assert.equal(icon.platforms[0].rect.rotation.z, 0)
  assert.equal(icon.transformKind, 'custom')
})

test('ui: textbox text is unwrapped from Wrapper.String, builtin HUD and unknown components stay honest', () => {
  const tree = parseControlGroups(parseGil(buildGil())).tree
  const [icon, label, builtin, stranger] = tree[0].nodes
  assert.equal(icon.textbox, null)
  assert.deepEqual(label.textbox, { fontSize: 24, text: '第一行\n第二行' })
  assert.equal(label.type.name, '文本框')
  assert.equal(builtin.type.name, '摇杆')
  assert.equal(builtin.type.conf, 'builtin')
  assert.equal(builtin.type.builtinId, 5)
  // 组件 99 不在类型表里：名字留空、不猜。
  assert.equal(stranger.type.name, '')
  assert.equal(stranger.type.conf, '')
  assert.deepEqual(stranger.components.map((component) => component.component), [2, 99])
})

test('scripts: section 50 rows expose id, name, path, size and hash on demand', () => {
  const gil = parseGil(buildGil())
  const meta = parseScripts(gil)
  assert.equal(meta.count, 1)
  assert.equal(meta.rows[0].id, 7)
  assert.equal(meta.rows[0].name, 'main.lua')
  assert.equal(meta.rows[0].lines, 3)
  assert.equal(meta.rows[0].source, undefined)
  const withSource = parseScripts(gil, { includeSource: true })
  assert.equal(withSource.rows[0].source, 'print("合成")\nreturn 1\n')
})

test('describe: one call gives the opening screen, and the text report lists the tree', () => {
  const result = describeGil(parseGil(buildGil()), { includeScripts: true })
  assert.equal(result.summary.levelName, LEVEL_NAME)
  assert.equal(result.ui.count, 6)
  assert.equal(result.ui.roots, 1)
  assert.equal(result.ui.withTransform, 2)
  assert.equal(result.ui.withSize, 1)
  assert.equal(result.ui.unnamed, 0)
  assert.deepEqual(result.sections.map((section) => section.tag), [2, 9, 42, 50])
  assert.equal(result.sections.find((section) => section.tag === 9).name, '界面控件组')
  const text = formatGilReport(result)
  assert.match(text, /合成关卡/)
  assert.match(text, /界面控件 6 个/)
  assert.match(text, /图标 \[图片\] 120×64/)
  assert.match(text, /说明 \[文本框\] 「第一行 第二行」/)
  assert.match(text, /摇杆位 \[摇杆\] 内置/)
  assert.match(text, /陌生控件/)
  assert.match(text, /#7 main\.lua <main\.lua> 25 字节 \/ 3 行/)
})

test('tree formatter honours the line limit', () => {
  const result = describeGil(parseGil(buildGil()))
  const text = formatControlTree({ tree: result.tree, count: result.ui.count }, { limit: 2 })
  assert.equal(text.split('\n').length, 3)
  assert.match(text.split('\n')[2], /还有 4 条未展开/)
})

test('file entry point reads a real file from disk and reports the same numbers', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'gil-read-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'synthetic.gil')
  await writeFile(file, buildGil())
  const result = readGilFile(file, { includeScripts: true })
  assert.equal(result.ui.count, 6)
  assert.equal(result.label, file)
  assert.equal(readGil(file).kindName, 'gil')
})

test('scene: templates, entities and decorations decode from sections 4/5/27', () => {
  const gil = parseGil(buildFullGil())
  const scene = parseScene(gil)
  assert.equal(scene.templates.length, 1)
  assert.equal(scene.templates[0].name, TEMPLATE_NAME)
  assert.equal(scene.entities.length, 1)
  const entity = scene.entities[0]
  assert.equal(entity.name, ENTITY_NAME)
  assert.equal(entity.templateId, 500)
  assert.equal(entity.templateName, TEMPLATE_NAME)
  assert.deepEqual(entity.pos, { x: 10, y: 0, z: 20 })
  assert.deepEqual(entity.rot, { x: 0, y: 90, z: 0 })
  assert.deepEqual(entity.scale, { x: 1, y: 1, z: 1 })
  assert.deepEqual(entity.graphs, [700])
  assert.equal(entity.motioner, false)
  const summary = summarizeScene(scene)
  assert.equal(summary.entities, 1)
  assert.equal(summary.named, 1)
  assert.equal(summary.withGraphs, 1)
  assert.equal(summary.graphRefs, 1)
  assert.equal(summary.decorations.defs, 1)
  assert.deepEqual(summary.decorations.topNames, [{ name: '树', count: 1 }])
})

test('graphs: section 10 lists graphs with node type ids, coordinates and pin counts', () => {
  const gil = parseGil(buildFullGil())
  const graphs = parseGraphs(gil)
  assert.equal(graphs.count, 1)
  assert.equal(graphs.nodeCount, 2)
  const graph = graphs.graphs[0]
  assert.equal(graph.name, '测试图')
  assert.equal(graph.nodes[0].typeId, 200001)
  assert.equal(graph.nodes[0].typeName, '')
  assert.equal(graph.nodes[0].x, 100.5)
  assert.equal(graph.nodes[0].y, 200.25)
  assert.equal(graph.nodes[0].pins, 1)
  assert.equal(graph.nodes[1].x, 300)
  const named = parseGraphs(gil, { typeTable: { 200001: { cn: '节点图结束(布尔型)' } } })
  assert.equal(named.graphs[0].nodes[0].typeName, '节点图结束(布尔型)')
})

test('describe: scene and graphs join the opening screen when asked', () => {
  const result = describeGil(parseGil(buildFullGil()), { includeScene: true, includeGraphs: true })
  assert.equal(result.scene.entities, 1)
  assert.equal(result.scene.templates, 1)
  assert.equal(result.graphs.graphs, 1)
  assert.equal(result.graphs.nodes, 2)
  const text = formatGilReport(result)
  assert.match(text, /场景：实体 1 · 模板 1/)
  assert.match(text, new RegExp(`实体（前几个）：`))
  assert.match(text, new RegExp(`箱子 <${TEMPLATE_NAME}> @\\(10\\.0, 20\\.0\\) 1 图`))
  assert.match(text, /节点图：1 张 · 节点 2/)
  assert.match(text, /测试图 的前几个节点：类型 200001/)
  assert.match(text, /#0 测试图 · 2 节点/)
})

test('authoring: the control tree converts into a look3 project seed with per-platform transforms', () => {
  const result = describeGil(parseGil(buildFullGil()))
  const seed = gilToSeed(result, { name: '只读预览', sourceFile: 'demo.gil' })
  assert.equal(seed.meta.name, '只读预览')
  assert.equal(seed.meta.assetType, 'server-control-template')
  assert.equal(seed.root.kind, 'server-container')
  const container = seed.root.children[0]
  assert.equal(container.kind, 'container')
  const depth = container.children[0].children
  const icon = depth.find((node) => node.name === '图标')
  assert.equal(icon.kind, 'image')
  assert.equal(icon.imageId, 110033)
  assert.equal(icon.meta.gilDirectImageId, true)
  assert.deepEqual(icon.transformByPlatform.TOUCHSCREEN.size, { x: 120, y: 64 })
  assert.deepEqual(icon.transformByPlatform.KEYBOARD.anchorMax, { x: 1, y: 1 })
  assert.equal(icon.guid, 101)
  assert.equal(icon.meta.gilType, '图片')
  const label = depth.find((node) => node.name === '说明')
  assert.equal(label.kind, 'textbox')
  assert.equal(label.text, '第一行\n第二行')
  assert.equal(label.fontSize, 24)
  const builtin = depth.find((node) => node.name === '摇杆位')
  assert.equal(builtin.kind, 'container')
  assert.equal(builtin.meta.gilBuiltinId, 5)
})

test('authoring: image tint survives GIL decoding, archive conversion and stage layout', () => {
  for (const [icon, expectedColor] of [
    [{ imageId: 100002, imageColor: 0xffe8a737 }, 0xffe8a737],
    [{ imageId: 110033, imageColor: 0x80e8a737 }, 0x80e8a737],
    [{ imageId: 100001, imageColor: 0 }, 0],
    [{ imageColor: 0xff123456 }, 0xff123456],
    [{ imageId: 110033 }, 0xffffffff],
  ]) {
    const result = describeGil(parseGil(buildGil({ icon })))
    const entry = result.uiEntries.find((item) => item.guid === 101)
    assert.equal(entry.imageColor, icon.imageColor ?? null)
    const { root } = gilToArchive(result).assets.server
    const { boxes } = layoutTree(root, 'pc-16-9', 'KEYBOARD')
    assert.equal(Object.values(boxes).find((box) => box.name === '图标').imageColor, expectedColor)
  }
})

test('authoring: the seed becomes an archive the editor can open read-only', () => {
  const result = describeGil(parseGil(buildFullGil()))
  const scripts = parseScripts(parseGil(buildFullGil()), { includeSource: true }).rows
  const archive = gilToArchive(result, { name: '只读预览', scripts })
  assert.ok(archive.format.startsWith('qxqy-simulator-save'))
  const root = archive.assets.server.root
  assert.equal(root.kind, 'server-container')
  assert.equal(root.children.length, 1)
  assert.equal(root.children[0].kind, 'container')
  assert.equal(root.children[0].children.length, 1)
  assert.equal(root.children[0].children[0].kind, 'container')
  assert.equal(root.children[0].children[0].children.map((node) => node.kind).join(','), 'image,textbox,container,container,container')
  // 形状控件带 meta.gilShape，舞台据此画图元而不是占位框。
  assert.deepEqual(root.children[0].children[0].children[4].meta.gilShape, { assetId: 100002, color: 0xa0969ca5 })
  assert.equal(archive.assets.scripts.length, 1)
  assert.equal(archive.assets.scripts[0].path, 'main.lua')
  assert.match(archive.assets.scripts[0].source, /print\(\"合成\"\)/)
  assert.equal(archive.assets.scripts[0].controlId, '', '还没找到绑定字段，脚本不挂载')
})

test('authoring: stage boxes carry the .gil type so unmapped kinds still show a labelled placeholder', () => {
  const seed = gilToSeed(describeGil(parseGil(buildFullGil())), { name: '只读预览' })
  const { boxes } = layoutTree(seed.root, 'pc-16-9', 'KEYBOARD')
  const builtin = Object.values(boxes).find((box) => box.name === '摇杆位')
  assert.equal(builtin.kind, 'container')
  assert.equal(builtin.gilType, '摇杆')
  assert.equal(builtin.gilBuiltinId, 5)
  // 普通工程里的容器没有这个字段，舞台不会凭空多出占位文字。
  const plain = layoutTree(createDefaultProject().root, 'pc-16-9', 'KEYBOARD')
  assert.ok(Object.values(plain.boxes).every((box) => box.gilType === undefined))
})

test('write: identity rewrite keeps every byte and only recomputes the container header', () => {
  const original = buildFullGil()
  const gil = parseGil(original)
  const rewritten = rewriteIdentity(gil)
  assert.deepEqual(rewritten, original, '恒等重写必须逐字节相同')
  const reopened = parseGil(rewritten)
  assert.equal(reopened.headerValid, true)
  assert.equal(reopened.trailerValid, true)
  assert.equal(reopened.bytes, original.length)
})

test('write: replacing the level name keeps the other sections untouched', () => {
  const gil = parseGil(buildFullGil())
  const next = replaceSection(gil, 2, Buffer.from('改过的关卡名', 'utf8'))
  const reopened = parseGil(next)
  assert.equal(levelName(reopened), '改过的关卡名')
  assert.equal(reopened.headerValid, true)
  assert.equal(reopened.trailerValid, true)
  // 段 2 之外的每个顶层段（含段 9 控件树）都必须保持原字节。
  const before = sectionDigests(gil, { skipTags: [2] })
  const after = sectionDigests(reopened, { skipTags: [2] })
  assert.deepEqual([...after], [...before])
})

test('write: refuses to invent or blindly replace sections it cannot see exactly once', () => {
  const gil = parseGil(buildFullGil())
  assert.throws(() => replaceSection(gil, 2, Buffer.from('x'), { expectCount: 2 }), /出现 1 次/)
  assert.throws(() => replaceSection(gil, 77, Buffer.from('x')), /没有段 77/)
  assert.throws(() => encodeContainer({ kind: 9, payload: Buffer.alloc(1) }), /./)
})

test('rewrite: renaming one control leaves every other control and section byte-identical', () => {
  const gil = parseGil(buildFullGil())
  const before = wrapperBytesByGuid(parseGil(buildFullGil()).top.find((field) => field.tag === 9).value)
  const next = parseGil(patchControls(gil, { 104: { name: '改过的控件' } }))
  const after = wrapperBytesByGuid(next.top.find((field) => field.tag === 9).value)

  const renamed = after.get('104')
  assert.ok(renamed && !renamed.equals(before.get('104')), '目标控件的字节必须变化')
  for (const guid of ['100', '101', '102', '103']) {
    assert.ok(after.get(guid).equals(before.get(guid)), `控件 ${guid} 不该被动过`)
  }
  const entries = parseControlGroups(next).entries
  assert.equal(entries.find((entry) => entry.guid === 104).name, '改过的控件')
  // 段 9 之外的段（关卡名、节点图、场景、脚本）全部保持原字节。
  assert.deepEqual([...sectionDigests(next, { skipTags: [9] })], [...sectionDigests(gil, { skipTags: [9] })])
})

test('rewrite: text, font size and platform size are edited in place', () => {
  const gil = parseGil(buildFullGil())
  const next = parseGil(patchControls(gil, { 102: { text: '新文案', fontSize: 30 }, 101: { size: { x: 200, y: 100 } } }))
  const entries = parseControlGroups(next).entries
  const text = entries.find((entry) => entry.guid === 102)
  assert.equal(text.textbox.text, '新文案')
  assert.equal(text.textbox.fontSize, 30)
  const image = entries.find((entry) => entry.guid === 101)
  assert.deepEqual(image.size, { x: 200, y: 100 })
  // 键盘平台原本只有锚点（没有尺寸），不能被凭空补一个 size。
  const keyboard = image.platforms.find((platform) => platform.platform === 0)
  assert.equal(keyboard.rect.size, null)
  assert.equal(parseGil(rewriteIdentity(gil)).headerValid, true)
})

test('rewrite: an unknown guid is rejected instead of silently doing nothing', () => {
  const gil = parseGil(buildFullGil())
  assert.throws(() => patchControls(gil, { 999: { name: 'x' } }), /找不到这些控件的 guid：999/)
})

// 测试辅助：按 guid 在工程快照里找节点。
function nodeByGuid(root, guid) {
  if (String(root?.guid) === String(guid)) return root
  for (const child of root?.children ?? []) {
    const found = nodeByGuid(child, guid)
    if (found) return found
  }
  return null
}

function previewStudio() {
  const gil = parseGil(buildFullGil())
  return { gil, studio: createStudio(gilToSeed(describeGil(gil), { name: '只读预览' })) }
}

test('export: an untouched preview writes nothing back', () => {
  const { gil, studio } = previewStudio()
  const result = buildGilExport(gil, studio.get().root)
  assert.equal(result.changed, 0)
  assert.equal(result.buffer, null)
  assert.equal(result.blocked, false)
})

test('export: static image replacement preserves tint and all unrelated GIL bytes', () => {
  const icon = { imageId: 100002, imageColor: 0x80e8a737 }
  const gil = parseGil(buildGil({ icon }))
  const studio = createStudio(gilToSeed(describeGil(gil)))
  const id = nodeByGuid(studio.get().root, 101).id
  for (const imageId of [100003, 100001, 110033]) {
    studio.patch({ op: 'set', id, key: 'imageId', value: imageId, expectedRevision: studio.get().version })
    const result = buildGilExport(gil, studio.get().root)
    assert.deepEqual(result.edits, { 101: { imageId } })
    assert.deepEqual(result.buffer, buildGil({ icon: { ...icon, imageId } }))
  }
  studio.patch({ op: 'set', id, key: 'imageColor', value: 0, expectedRevision: studio.get().version })
  const both = buildGilExport(gil, studio.get().root)
  assert.deepEqual(both.buffer, buildGil({ icon: { imageId: 110033, imageColor: 0 } }))
})

test('export: changing image source refuses the whole export, including when the image ID is unchanged', () => {
  const gil = parseGil(buildGil())
  const { root } = gilToArchive(describeGil(gil)).assets.server
  const icon = nodeByGuid(root, 101)
  icon.imageSource = 'Prefab'
  icon.name = '换来源'
  const result = buildGilExport(gil, root)
  assert.equal(result.blocked, true)
  assert.equal(result.buffer, null)
  assert.equal(result.unsupported[0].guid, '101')
  assert.match(result.unsupported[0].fields.join(' '), /Prefab/)
})

test('export: dynamic, missing and unrecognised image references are preserved or reported', () => {
  for (const icon of [
    {},
    { imageId: 20001001 },
    { imageId: 100002, imageFields: [encodeField(1, 0, 1), encodeStringField(7, '图标')] },
    { imageId: 100002, imageFields: [encodeBytesField(6, encodeField(1, 0, 1))] },
  ]) {
    const gil = parseGil(buildGil({ icon }))
    const { root } = gilToSeed(describeGil(gil))
    assert.equal(nodeByGuid(root, 101).meta.gilDirectImageId, false)
    assert.equal(buildGilExport(gil, root).changed, 0)
    nodeByGuid(root, 101).imageId = 100003
    const result = buildGilExport(gil, root)
    assert.equal(result.blocked, true)
    assert.equal(result.buffer, null)
    assert.match(result.unsupported[0].fields.join(' '), /直接编号/)
    assert.throws(() => patchControls(gil, { 101: { imageId: 100003 } }), /直接编号/)
  }
  const gil = parseGil(buildGil())
  const { root } = gilToSeed(describeGil(gil))
  nodeByGuid(root, 101).imageId = 20001001
  assert.match(buildGilExport(gil, root).unsupported[0].fields.join(' '), /目标编号 20001001/)
})

test('export: legacy rectangle fallback stays untouched until explicitly assigned', () => {
  const gil = parseGil(buildGil({ icon: { imageId: 100002 } }))
  const archive = gilToArchive(describeGil(gil))
  const icon = nodeByGuid(archive.assets.server.root, 101)
  delete icon.meta.gilImportedImageId
  icon.imageId = 100001
  const studio = createStudio()
  studio.importData('json', Buffer.from(JSON.stringify(archive)).toString('base64'), '旧预览.json')
  const state = studio.get()
  assert.equal(buildGilExport(gil, state.root).changed, 0)
  studio.patch({ op: 'set', id: nodeByGuid(state.root, 101).id, key: 'imageId', value: 100001, expectedRevision: state.version })
  assert.deepEqual(buildGilExport(gil, studio.get().root).buffer, buildGil({ icon: { imageId: 100001 } }))
})

test('export: an image tint edit changes only the color field, including absent fields and transparent zero', () => {
  for (const [icon, color] of [
    [{ imageId: 100002, imageColor: 0xffe8a737 }, 0xffffffff],
    [{ imageId: 110033 }, 0],
    [{ imageColor: 0 }, 0x80e8a737],
    [{}, 0xff102030],
  ]) {
    const gil = parseGil(buildGil({ icon }))
    const studio = createStudio(gilToSeed(describeGil(gil)))
    const original = studio.get()
    assert.equal(buildGilExport(gil, original.root).changed, 0)
    const id = nodeByGuid(original.root, 101).id
    studio.patch({ op: 'set', id, key: 'imageColor', value: '#' + color.toString(16).padStart(8, '0'), expectedRevision: original.version })
    const result = buildGilExport(gil, studio.get().root)
    assert.deepEqual(result.edits, { 101: { imageColor: color } })
    assert.deepEqual(result.buffer, buildGil({ icon: { ...icon, imageColor: color } }))
  }
})

test('export: legacy preview white is ignored while explicit color and movement export together', () => {
  const gil = parseGil(buildGil({ icon: { imageId: 100002, imageColor: 0xffe8a737 } }))
  const root = gilToArchive(describeGil(gil)).assets.server.root
  const icon = nodeByGuid(root, 101)
  delete icon.meta.gilImportedImageColor
  icon.imageColor = 0xffffffff
  assert.equal(buildGilExport(gil, root).changed, 0)
  icon.transformByPlatform.TOUCHSCREEN.offset.x = 5
  const readIcon = buffer => parseControlGroups(parseGil(buffer)).entries.find(row => row.guid === 101)
  assert.equal(readIcon(buildGilExport(gil, root).buffer).imageColor, 0xffe8a737)
  icon.imageColor = 0x8000ff00
  const entry = readIcon(buildGilExport(gil, root).buffer)
  assert.equal(entry.imageColor, 0x8000ff00)
  assert.equal(entry.platforms.find(p => p.platform === 1).rect.offset.x, 5)
})

test('export: explicitly setting white in a legacy GIL preview survives saving and reopening the project', () => {
  const gil = parseGil(buildGil({ icon: { imageId: 100002, imageColor: 0xffe8a737 } }))
  for (const initial of [0xffffffff, 0xffe8a737]) {
    const archive = gilToArchive(describeGil(gil))
    const icon = nodeByGuid(archive.assets.server.root, 101)
    delete icon.meta.gilImportedImageColor
    icon.imageColor = initial
    const studio = createStudio()
    const open = (target, data) => target.importData('json', Buffer.from(JSON.stringify(data)).toString('base64'), '旧预览.json')
    open(studio, archive)
    const current = studio.get()
    assert.equal(buildGilExport(gil, current.root).changed, 0)
    studio.patch({ op: 'set', id: nodeByGuid(current.root, 101).id, key: 'imageColor', value: '#FFFFFFFF', expectedRevision: current.version })
    studio.history({ action: 'undo', expectedRevision: studio.get().version })
    assert.equal(buildGilExport(gil, studio.get().root).changed, 0)
    studio.history({ action: 'redo', expectedRevision: studio.get().version })
    const reopened = createStudio()
    open(reopened, studio.archiveData())
    const exported = buildGilExport(gil, reopened.get().root)
    assert.deepEqual(exported.buffer, buildGil({ icon: { imageId: 100002, imageColor: 0xffffffff } }))
  }
})

test('export: a renamed control is written back and nothing else changes', () => {
  const { gil, studio } = previewStudio()
  const node = nodeByGuid(studio.get().root, 104)
  studio.patch({ op: 'set', id: node.id, key: 'name', value: '编辑器里改的名字', expectedRevision: studio.get().version })
  const result = buildGilExport(gil, studio.get().root)
  assert.equal(result.blocked, false)
  assert.deepEqual(result.edits, { 104: { name: '编辑器里改的名字' } })
  const next = parseGil(result.buffer)
  const entries = parseControlGroups(next).entries
  assert.equal(entries.find((entry) => entry.guid === 104).name, '编辑器里改的名字')
  assert.deepEqual([...sectionDigests(next, { skipTags: [9] })], [...sectionDigests(gil, { skipTags: [9] })])
})

test('export: a moved control has its offset written back', () => {
  const { gil, studio } = previewStudio()
  const root = studio.get().root
  const moved = nodeByGuid(root, 101)
  moved.transformByPlatform.KEYBOARD.offset = { x: 40, y: -12 }
  const result = buildGilExport(gil, root)
  assert.equal(result.blocked, false)
  assert.deepEqual(result.edits['101'].rects[0].offset, { x: 40, y: -12 })
  const next = parseGil(result.buffer)
  const entry = parseControlGroups(next).entries.find((row) => row.guid === 101)
  assert.deepEqual(entry.platforms.find((platform) => platform.platform === 0).rect.offset, { x: 40, y: -12 })
})

test('export: preview placeholders (fallback name / empty text) are never written back', () => {
  // 段 9 里没有名字的控件，预览会显示「控件」或类型名；空文本框会显示控件名占位。
  // 这些是预览的兜底文字，不是用户的改动，导出时必须认出来。
  const wrapper = Buffer.concat([
    encodeField(501, 0, 200),
    encodeBytesField(505, Buffer.concat([encodeField(501, 0, 2)])),
    encodeBytesField(505, Buffer.concat([encodeField(501, 0, 9), encodeField(502, 0, 20), encodeBytesField(505, encodeStringField(501, ''))])),
  ])
  const payload = Buffer.concat([encodeStringField(2, '占位测试'), encodeBytesField(9, encodeBytesField(502, wrapper))])
  const gil = parseGil(encodeContainer({ kind: 2, payload }))
  const studio = createStudio(gilToSeed(describeGil(gil), { name: '预览' }))
  const result = collectGilEdits(gil, studio.get().root)
  assert.equal(result.changed, 0, JSON.stringify(result.edits))
  assert.deepEqual([result.unsupported.length, result.added.length, result.missing.length], [0, 0, 0])
})

test('export: the level name is written only when the user changed it', () => {
  const { gil, studio } = previewStudio()
  const untouched = buildGilExport(gil, studio.get().root, { projectName: `${LEVEL_NAME}（只读预览）` })
  assert.equal(untouched.changed, 0, '预览名带后缀，不算改动')
  const renamed = buildGilExport(gil, studio.get().root, { projectName: '改过的关卡名' })
  assert.equal(renamed.changed, 1)
  assert.equal(levelName(parseGil(renamed.buffer)), '改过的关卡名')
})

test('export: rotation Z is written back, including creating a platform that had no angle', () => {
  const { gil, studio } = previewStudio()
  const root = studio.get().root
  // 源档自带的角度不算改动：预览会把 -30° 读进来，这里必须仍然 changed 0。
  const untouched = buildGilExport(gil, root)
  assert.equal(untouched.blocked, false, '源档自带的角度不该被当成改动')
  assert.equal(untouched.changed, 0)
  const rotated = nodeByGuid(root, 101)
  assert.equal(rotated.transformByPlatform.TOUCHSCREEN.rotation.z, -30, '预览应按源档角度摆正')
  // 两条分支都走：触屏改已有角度，键盘源档没有 508，要新建这段消息。
  rotated.transformByPlatform.TOUCHSCREEN.rotation.z = 30
  rotated.transformByPlatform.KEYBOARD.rotation.z = 45
  const written = buildGilExport(gil, root)
  assert.equal(written.blocked, false)
  assert.equal(written.changed, 1)
  const reopened = parseControlGroups(parseGil(written.buffer))
  const entry = reopened.entries.find((row) => String(row.guid) === '101')
  const rerts = new Map(entry.platforms.map((platform) => [platform.platform, platform.rect]))
  assert.equal(rerts.get(1).rotation.z, 30)
  assert.equal(rerts.get(0).rotation.z, 45)
  // 别的控件一个字节都不该动。
  const before = parseControlGroups(gil).entries.find((row) => String(row.guid) === '102')
  const after = reopened.entries.find((row) => String(row.guid) === '102')
  assert.deepEqual(after.platforms, before.platforms)

  // X / Y 倾转段 9 里没有字段，仍然拒绝。
  rotated.transformByPlatform.TOUCHSCREEN.rotation.x = 10
  const refused = buildGilExport(gil, root)
  assert.equal(refused.blocked, true)
  assert.deepEqual(refused.unsupported[0].fields, ['触屏.旋转 X'])
})

test('export: control count changes are refused, not silently dropped', () => {
  // 删掉一个控件：guid 集合对不上，拒绝。
  const { gil, studio } = previewStudio()
  const root = studio.get().root
  const owner = nodeByGuid(root, 100)
  owner.children = owner.children.filter((node) => Number(node.guid) !== 103)
  const removed = buildGilExport(gil, root)
  assert.equal(removed.blocked, true)
  assert.deepEqual(removed.missing, ['103'])
})

test('preview: parses UI animationId (comp 22 & 39), shape slice, and dynamic image bindings without false export diffs', () => {
  const gil = parseGil(buildGil({
    icon: {
      imageColor: 0xffffffff,
      imageFields: [
        encodeField(1, 0, 1),
        encodeBytesField(3, Buffer.concat([encodeField(501, 0, 100), encodeStringField(502, '报幕索引')])),
      ],
    },
    shape: { color: 0xff336699, assetId: 106057, slice: true },
    extras: [
      { guid: 106, name: '界面动效A', rows: [gilDataRow(22, 1062, { animationId: 10001081 })] },
      { guid: 107, name: '全屏动效B', rows: [gilDataRow(39, 1072, { animationId: 10002030 })] },
      {
        guid: 108,
        name: '引用图片',
        rows: [gilDataRow(21, 1082, {
          imageColor: 0xffffffff,
          imageFields: [encodeBytesField(6, Buffer.concat([encodeField(2, 0, 1), encodeField(3, 0, 8), encodeField(4, 0, 1073940815)]))],
        })],
      },
    ],
  }))
  const ui = parseControlGroups(gil)
  assert.equal(ui.entries.find((e) => e.guid === 106).animationId, 10001081)
  assert.equal(ui.entries.find((e) => e.guid === 107).animationId, 10002030)
  assert.deepEqual(ui.entries.find((e) => e.guid === 105).shape, { assetId: 106057, color: 0xff336699, slice: true })
  assert.deepEqual(ui.entries.find((e) => e.guid === 101).imageBinding, { mode: 'variable', name: '报幕索引' })
  assert.deepEqual(ui.entries.find((e) => e.guid === 108).imageBinding, { mode: 'ref', guid: 1073940815 })

  const seed = gilToSeed(ui)
  const studio = createStudio(seed)
  const snap = studio.get()
  const animNode = nodeByGuid(snap.root, 106)
  const fullNode = nodeByGuid(snap.root, 107)
  const shapeNode = nodeByGuid(snap.root, 105)
  const varImgNode = nodeByGuid(snap.root, 101)
  const refImgNode = nodeByGuid(snap.root, 108)
  assert.equal(animNode.animationId, '10001081')
  assert.equal(fullNode.animationId, '10002030')
  assert.deepEqual(shapeNode.meta.gilShape, { assetId: 106057, color: 0xff336699, slice: true })
  assert.deepEqual(varImgNode.meta.gilImageBinding, { mode: 'variable', name: '报幕索引' })
  assert.deepEqual(refImgNode.meta.gilImageBinding, { mode: 'ref', guid: 1073940815 })

  // inspector 透传给舞台与 host-png。
  const boxes = snap.boxes
  assert.equal(boxes.find((b) => b.id === animNode.id).animationId, '10001081')
  assert.equal(boxes.find((b) => b.id === fullNode.id).animationId, '10002030')
  assert.deepEqual(boxes.find((b) => b.id === shapeNode.id).gilShape, { assetId: 106057, color: 0xff336699, slice: true })
  assert.deepEqual(boxes.find((b) => b.id === varImgNode.id).gilImageBinding, { mode: 'variable', name: '报幕索引' })
  assert.deepEqual(boxes.find((b) => b.id === refImgNode.id).gilImageBinding, { mode: 'ref', guid: 1073940815 })

  // 零改动写回不误判。
  const untouched = buildGilExport(gil, snap.root)
  assert.equal(untouched.blocked, false)
  assert.equal(untouched.changed, 0)
})
