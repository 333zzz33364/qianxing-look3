// 写回 CLI 的入口约定：只写新文件、产物自洽才落盘、输出路径与输入相同必须报错。
// 合成存档由 studio/test/gil-fixture.js 现搭，不读仓库外的样本。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { buildGil } from '../../studio/test/gil-fixture.js'
import { levelName, parseControlGroups, parseGil } from '../../studio/gil/index.js'
import { parseWriteArgs, verifyWritten, writeGilFile } from '../gil-write.mjs'

test('gil-write: identity rewrite reproduces the input byte for byte', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gil-write-'))
  const input = join(dir, 'in.gil')
  const out = join(dir, 'out.gil')
  try {
    await writeFile(input, buildGil())
    const result = writeGilFile({ input, out })
    assert.deepEqual(await readFile(out), buildGil())
    assert.equal(result.bytes, (await readFile(input)).length)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('gil-write: renaming the level writes a self-consistent archive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gil-write-'))
  const input = join(dir, 'in.gil')
  const out = join(dir, 'renamed.gil')
  try {
    await writeFile(input, buildGil())
    const result = writeGilFile({ input, out, levelName: '改写后的关卡' })
    const reopened = parseGil(await readFile(out))
    assert.equal(levelName(reopened), '改写后的关卡')
    assert.equal(reopened.headerValid, true)
    assert.equal(result.levelName, '改写后的关卡')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('gil-write: refuses to overwrite its input and to guess a bad output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gil-write-'))
  const input = join(dir, 'in.gil')
  try {
    await writeFile(input, buildGil())
    assert.throws(() => writeGilFile({ input, out: input }), /只写新文件/)
    await writeFile(join(dir, 'a.gil'), 'existing')
    assert.throws(() => writeGilFile({ input, out: join(dir, 'a.gil'), levelName: 'x' }), /已存在/)
    // --force 允许覆盖输出文件（它只保护「不要覆盖输入」这一条）。
    const forced = writeGilFile({ input, out: join(dir, 'a.gil'), levelName: '覆盖测试', force: true })
    assert.equal(forced.levelName, '覆盖测试')
    assert.ok(verifyWritten(buildGil(), { expectLevelName: '合成关卡' }))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('gil-write: arguments are parsed strictly', () => {
  assert.deepEqual(parseWriteArgs(['a.gil', '--level-name', '名称', '--out', 'b.gil']), { input: 'a.gil', out: 'b.gil', levelName: '名称', edits: {}, force: false })
  assert.equal(parseWriteArgs(['--force', 'a.gil', '--out', 'b.gil']).force, true)
  assert.throws(() => parseWriteArgs(['a.gil', 'b.gil']), /多余参数/)
  const parsed = parseWriteArgs(['a.gil', '--set-name', '102=新名字=带等号', '--set-size', '101=200x100', '--set-font-size', '102=30', '--out', 'b.gil'])
  assert.deepEqual(parsed.edits, { 102: { name: '新名字=带等号', fontSize: 30 }, 101: { size: { x: 200, y: 100 } } })
  assert.throws(() => parseWriteArgs(['a.gil', '--set-size', '101=大号', '--out', 'b.gil']), /宽x高/)
  assert.throws(() => parseWriteArgs(['a.gil', '--set-name', 'abc=x', '--out', 'b.gil']), /guid 必须是整数/)
})

test('gil-write: control edits round-trip and are verified before writing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gil-write-'))
  const input = join(dir, 'in.gil')
  const out = join(dir, 'edited.gil')
  try {
    await writeFile(input, buildGil())
    const result = writeGilFile({ input, out, edits: { 102: { text: '写回文案', fontSize: 28 }, 104: { name: '写回名字' } } })
    assert.equal(result.edited, 2)
    const entries = parseControlGroups(parseGil(await readFile(out))).entries
    assert.equal(entries.find((entry) => entry.guid === 104).name, '写回名字')
    assert.equal(entries.find((entry) => entry.guid === 102).textbox.text, '写回文案')
    assert.equal(entries.find((entry) => entry.guid === 102).textbox.fontSize, 28)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
