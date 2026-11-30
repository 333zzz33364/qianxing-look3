// 精简 .gil 的入口约定：只删指定顶层段、只写新文件、控件数与关卡名必须不变。
// 合成存档来自 studio/test/gil-fixture.js（段 4/5/10/27 都有），不读仓库外样本。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { buildFullGil } from '../../studio/test/gil-fixture.js'
import { levelName, parseControlGroups, parseGil } from '../../studio/gil/index.js'
import { parseStripArgs, stripGil } from '../gil-strip.mjs'

const tags = (buffer) => [...new Set(parseGil(buffer).top.map((field) => field.tag))].sort((a, b) => a - b)

test('gil-strip drops only the requested sections and keeps controls and level name', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gil-strip-'))
  const input = join(dir, 'in.gil')
  const out = join(dir, 'stripped.gil')
  try {
    await writeFile(input, buildFullGil())
    const result = stripGil({ input, out, drop: [5, 27] })
    const before = parseGil(buildFullGil())
    const after = parseGil(await readFile(out))
    assert.deepEqual(result.removed, [5, 27])
    assert.equal(tags(await readFile(out)).includes(5), false)
    assert.equal(tags(await readFile(out)).includes(27), false)
    // 界面控件组、模板、节点图、脚本都还在。
    for (const tag of [4, 9, 10, 50]) assert.ok(tags(await readFile(out)).includes(tag), `段 ${tag} 不该被删`)
    assert.equal(parseControlGroups(after).count, parseControlGroups(before).count)
    assert.equal(levelName(after), levelName(before))
    assert.equal(after.headerValid, true)
    assert.equal(after.trailerValid, true)
    assert.ok(result.bytes < result.previousBytes)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('gil-strip refuses to overwrite its input, to run without --drop, or to drop nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gil-strip-'))
  const input = join(dir, 'in.gil')
  try {
    await writeFile(input, buildFullGil())
    assert.throws(() => stripGil({ input, out: input, drop: [5] }), /只写新文件/)
    assert.throws(() => stripGil({ input, out: join(dir, 'a.gil') }), /缺少 --drop/)
    assert.throws(() => stripGil({ input, out: join(dir, 'a.gil'), drop: [77] }), /没有这些段/)
    await writeFile(join(dir, 'a.gil'), 'existing')
    assert.throws(() => stripGil({ input, out: join(dir, 'a.gil'), drop: [5] }), /已存在/)
    assert.equal(parseStripArgs(['a.gil', '--drop', '5, 27', '--out', 'b.gil']).drop.join(','), '5,27')
    assert.deepEqual(parseStripArgs(['a.gil', '--drop', '5,x,27', '--out', 'b.gil']).drop, [5, 27])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
