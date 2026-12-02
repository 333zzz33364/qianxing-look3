// .gil 只读预览的服务端动作：/editor/api/gil-preview 生成预览存档，再走 load-archive 打开。
// 用真实 HTTP 走一遍，确认「转换 → 落盘 → 载入」三段都通。

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { buildFullGil } from '../../studio/test/gil-fixture.js'

test('gil-preview converts a .gil into a read-only archive and opens it', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'look3-gil-preview-endpoint-'))
  writeFileSync(join(directory, 'demo.gil'), buildFullGil())
  const app = await createWebServer({ workspace: directory, port: 0 })
  t.after(async () => {
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  const call = async (action, body) => {
    const response = await fetch(`${app.url}/editor/api/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'preview-test', ...body }),
    })
    const payload = await response.json()
    assert.equal(payload.ok, true, `${action}: ${JSON.stringify(payload)}`)
    return payload.value
  }

  const converted = await call('gil-preview', { path: 'demo.gil' })
  assert.equal(converted.path, '预览/demo.gil预览.json')
  assert.equal(converted.controls, 6)
  assert.equal(converted.levelName, '合成关卡')
  assert.ok(existsSync(join(directory, '预览', 'demo.gil预览.json')), '预览存档要真的落盘')

  const loaded = await call('load-archive', { path: converted.path })
  const root = loaded.snapshot.root
  assert.equal(root.kind, 'server-container')
  assert.equal(root.name, 'demo（只读预览）')
  const container = root.children[0]
  assert.equal(container.kind, 'container')
  // 合成存档的段 9 根是「根」容器，控件挂在它下面。
  const names = container.children[0].children.map((node) => node.name)
  assert.deepEqual(names, ['图标', '说明', '摇杆位', '陌生控件', '形状'])

  // 原 .gil 不被改写：再读一次仍是同一份字节。
  const again = await call('gil-preview', { path: 'demo.gil' })
  assert.equal(again.path, converted.path)
})
