// host PNG（编辑器截图 / agent 截图）对 .gil 自定义形状的代理绘制。
// 判据不看像素细节，只看「带 gilShape 与剥掉 gilShape 渲染出来的字节不同」——
// 这能确认整条链（box.gilShape → imagePrimitive → drawPrimitive）真的接上了。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { renderEditorPng } from '../host-png.js'

const box = (id, extra) => ({
  id,
  kind: 'container',
  name: `形状-${id}`,
  left: 60,
  bottom: 60,
  width: 180,
  height: 180,
  visible: true,
  alpha: 1,
  matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
  gilType: '自定义形状（网格 + 描边/顶点色）',
  ...extra,
})

const snapshot = {
  canvas: { width: 360, height: 300 },
  assetType: 'client-control-template',
  boxes: [
    box('circle', { left: 20, bottom: 20, gilShape: { assetId: 100002, color: 0xff3355ff } }),
    box('triangle', { left: 190, bottom: 20, gilShape: { assetId: 100003, color: 0xff22cc44 } }),
    box('ring', { left: 20, bottom: 180, width: 120, height: 100, gilShape: { assetId: 100006, color: 0xffcc44cc } }),
    // 已知图库编号（非 100001–100006 几何图元）：走 sprite 贴图渲染。
    box('catalog', { left: 190, bottom: 180, width: 120, height: 100, gilShape: { assetId: 106057, color: 0xffffffff, slice: true } }),
    // 图库外未知编号：没有代理画法，应该还是占位框。
    box('unknown', { left: 190, bottom: 180, width: 120, height: 100, gilShape: { assetId: 9999999, color: 0xffffffff } }),
  ],
}

const hash = (buffer) => createHash('sha256').update(buffer).digest('hex')

test('host png draws .gil shapes for builtin primitives and known catalog sprites, leaving unknown ids as placeholders', async () => {
  const withShapes = (await renderEditorPng(snapshot, {})).data
  const stripped = { ...snapshot, boxes: snapshot.boxes.map((item) => { const next = { ...item }; delete next.gilShape; return next }) }
  const withoutShapes = (await renderEditorPng(stripped, {})).data
  assert.notEqual(hash(withShapes), hash(withoutShapes), '形状应该改变画面')

  // 已知图库编号 106057：应按贴图渲染，与占位框不同。
  const catalogOnly = { ...snapshot, boxes: [snapshot.boxes[3]] }
  const catalogWith = (await renderEditorPng(catalogOnly, {})).data
  const catalogWithout = (await renderEditorPng({ ...catalogOnly, boxes: [{ ...snapshot.boxes[3], gilShape: undefined }] }, {})).data
  assert.notEqual(hash(catalogWith), hash(catalogWithout), '已知图库编号 106057 应走贴图渲染而不是占位框')

  // 图库外未知编号：剥掉 gilShape 后画面应完全一致（仍然走占位框）。
  const unknownOnly = { ...snapshot, boxes: [snapshot.boxes[4]] }
  const unknownWith = (await renderEditorPng(unknownOnly, {})).data
  const unknownWithout = (await renderEditorPng({ ...unknownOnly, boxes: [{ ...snapshot.boxes[4], gilShape: undefined }] }, {})).data
  assert.equal(hash(unknownWith), hash(unknownWithout), '图库外未知 id 不应被画成图元')
})
