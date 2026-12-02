// .gil 写回的服务端动作：/editor/api/gil-export 把编辑器里的改动写回源 .gil（另存新文件）。
// 走真实 HTTP：预览 → 打开 → 改名字 → 导出 → 回读产物；再验证「没有改动」与「被拒绝」两条边界。

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { buildFullGil } from '../../studio/test/gil-fixture.js'
import { parseGil, parseControlGroups } from '../../studio/gil/index.js'

function nodeByGuid(node, guid) {
  if (String(node?.guid) === String(guid)) return node
  for (const child of node?.children ?? []) {
    const found = nodeByGuid(child, guid)
    if (found) return found
  }
  return null
}

test('gil-export writes editor changes back into a new .gil and refuses unsupported edits', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'look3-gil-export-'))
  writeFileSync(join(directory, 'demo.gil'), buildFullGil())
  const app = await createWebServer({ workspace: directory, port: 0 })
  t.after(async () => {
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  const call = async (action, body = {}, { expectOk = true } = {}) => {
    const response = await fetch(`${app.url}/editor/api/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'export-test', ...body }),
    })
    const payload = await response.json()
    if (expectOk) assert.equal(payload.ok, true, `${action}: ${JSON.stringify(payload)}`)
    return payload
  }

  const converted = (await call('gil-preview', { path: 'demo.gil' })).value
  const loaded = (await call('load-archive', { path: converted.path })).value
  const target = nodeByGuid(loaded.snapshot.root, 104)
  assert.ok(target, '合成存档里要有 guid=104 的控件')

  // 没改动时不产出文件。
  const untouched = (await call('gil-export')).value
  assert.equal(untouched.changed, 0)
  assert.equal(untouched.path, '')
  assert.equal(existsSync(join(directory, '导出')), false)

  // 改一个名字 → 写回。
  await call('patch', { op: { op: 'set', id: target.id, key: 'name', value: '编辑器改的名字', expectedRevision: loaded.snapshot.version } })
  const exported = (await call('gil-export')).value
  assert.equal(exported.ok, true)
  assert.equal(exported.changed, 1)
  assert.equal(exported.path, '导出/demo-写回.gil')
  const written = parseGil(readFileSync(join(directory, '导出', 'demo-写回.gil')), 'demo-写回.gil')
  assert.equal(written.headerValid, true)
  const entries = parseControlGroups(written).entries
  assert.equal(entries.find((entry) => entry.guid === 104).name, '编辑器改的名字')
  assert.equal(entries.length, 6, '控件数量必须保持不变')

  // 再导一次：文件名要避开已有文件。
  await call('patch', { op: { op: 'set', id: target.id, key: 'name', value: '再改一次', expectedRevision: loaded.snapshot.version + 1 } })
  const second = (await call('gil-export')).value
  assert.equal(second.path, '导出/demo-写回.2.gil')

  const icon = nodeByGuid(loaded.snapshot.root, 101)
  await call('patch', { op: { op: 'set', id: icon.id, key: 'imageId', value: 100003, expectedRevision: loaded.snapshot.version + 2 } })
  const swapped = (await call('gil-export')).value
  const readback = parseControlGroups(parseGil(readFileSync(join(directory, swapped.path)))).entries
  assert.equal(readback.find(entry => entry.guid === 101).imageId, 100003)
  assert.equal(readback.find(entry => entry.guid === 104).name, '再改一次')

  await call('patch', { op: { op: 'set', id: icon.id, key: 'imageSource', value: 'Prefab', expectedRevision: loaded.snapshot.version + 3 } })
  const refused = (await call('gil-export')).value
  assert.equal(refused.blocked, true)
  assert.equal(refused.path, '')
  assert.ok(refused.reason.some(line => line.includes(icon.name) && line.includes('101') && line.includes('Prefab')))
  assert.equal(existsSync(join(directory, '导出/demo-写回.4.gil')), false)

  // 新增控件属于「不支持」——直接拒绝，不写文件。
  await call('patch', { op: { op: 'add', parentId: target.id, kind: 'container', name: '新加的容器', expectedRevision: loaded.snapshot.version + 4 } })
  const blocked = (await call('gil-export')).value
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blocked, true)
  assert.ok(blocked.added.length >= 1)
  assert.ok(blocked.reason.some((line) => line.includes('新增')))
})
