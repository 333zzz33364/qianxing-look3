// 大工程舞台的精简结构：控件上万时（.gil 预览那种），每个控件不再铺 4–5 个 div。
// 需要 QXQY_BROWSER 指向 Chrome/Edge；没有就按环境门控跳过。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudio } from '../../studio/index.js'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'

const BOXES = 1200 // 超过 editor-ui/look2.js 里的 STAGE_BULK_BOXES（800）才会走精简结构

test('a big stage drops decorative wrappers per control but keeps every box selectable', {
  skip: !process.env.QXQY_BROWSER, timeout: 150_000,
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'look3-stage-bulk-'))
  const path = 'bulk.save.json'
  const archive = createStudio().archiveData()
  const container = archive.assets.server.root.children[0]
  const template = structuredClone(container.children.find(node => node.kind === 'container') ?? container.children[0])
  container.children = Array.from({ length: BOXES }, (_, index) => {
    const node = structuredClone(template)
    node.id = `bulk-${index}`
    // 用容器：.gil 预览里 60% 以上是这类降级容器，正是精简结构要省的对象。
    node.kind = 'container'
    node.name = `块${index}`
    delete node.text
    delete node.textbox
    delete node.imageId
    if (index === 600) {
      node.kind = 'textbox'
      node.text = '树定位目标'
    }
    for (const transform of Object.values(node.transformByPlatform)) {
      transform.offset = { x: (index % 40) * 34 - 680, y: Math.floor(index / 40) * 28 - 406 }
      transform.size = { x: 36, y: 36 }
    }
    return node
  })
  writeFileSync(join(directory, path), JSON.stringify(archive))

  const app = await createWebServer({ workspace: directory, initialPath: path, port: 0 })
  let browser
  t.after(async () => {
    try { await browser?.close() } finally {
      try { await app.close() } finally {
        rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      }
    }
  })

  browser = await startTestBrowser(directory, ['--disable-gpu', '--disable-features=Vulkan,UseSkiaRenderer,WebGPU'])
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
  await browser.navigate(`${app.url}/editor`)
  await browser.wait(`document.querySelectorAll('.look2-box').length >= ${BOXES}`, 60_000)

  const stats = await browser.evaluate(`(() => {
    const stage = document.querySelector('.look2-stage')
    return {
      boxes: document.querySelectorAll('.look2-box').length,
      lean: document.querySelectorAll('.look2-box.lean').length,
      backdrops: document.querySelectorAll('.look2-box-backdrop').length,
      outlines: document.querySelectorAll('.look2-box-outline').length,
      nodes: stage.querySelectorAll('*').length,
      hasGizmo: !!document.querySelector('.look2-gizmo, .look2-stage'),
    }
  })()`)
  t.diagnostic(`boxes=${stats.boxes} lean=${stats.lean} backdrops=${stats.backdrops} outlines=${stats.outlines} nodes=${stats.nodes}`)
  // 每个控件仍在（能点、能算几何），只是不再有背景板/描边两层装饰。
  // 载入时默认选中一个控件，那一个仍走完整结构，所以上限是 1。
  assert.equal(stats.boxes >= BOXES, true)
  assert.ok(stats.backdrops <= 1, `大工程不应再铺背景板（实际 ${stats.backdrops}）`)
  assert.ok(stats.outlines <= 1, `大工程不应再铺描边层（实际 ${stats.outlines}）`)
  assert.ok(stats.lean > BOXES * 0.9, `精简结构覆盖 ${stats.lean}/${stats.boxes}`)
  // 每控件平均节点数压到 1.x：1200 个控件不该再是五六千个节点。
  assert.ok(stats.nodes < BOXES * 1.6, `舞台节点 ${stats.nodes} 应远小于 ${BOXES} × 1.6`)

  // 选中之后要回到完整结构（内容与背景板回来），否则属性面板与视觉反馈会丢。
  await browser.evaluate(`(() => {
    const box = document.querySelectorAll('.look2-box')[5]
    box.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    return true
  })()`)
  await browser.wait(`!!document.querySelector('.look2-box.sel')`, 10_000)
  const selected = await browser.evaluate(`(() => {
    const sel = document.querySelector('.look2-box.sel')
    return { lean: sel.classList.contains('lean'), backdrop: !!sel.querySelector('.look2-box-backdrop') || !!sel.querySelector('.look2-box-placeholder, .look2-box-content') }
  })()`)
  assert.equal(selected.lean, false, '选中的控件应是完整结构')
  assert.equal(selected.backdrop, true, '选中的控件应带回背景板或内容层')

  // 视口裁剪：放大到 3 倍左右，屏幕里只剩中间一小块，视口外的子树整棵不画。
  for (let step = 0; step < 8; step += 1) await browser.evaluate(`document.querySelector('button[title="放大"]').click()`)
  await browser.wait(`document.querySelectorAll('.look2-box').length < ${BOXES} * 0.5`, 20_000)
  const zoomed = await browser.evaluate(`({
    boxes: document.querySelectorAll('.look2-box').length,
    selectedStillThere: !!document.querySelector('.look2-box.sel'),
    total: document.querySelectorAll('.look2-box').length,
  })`)
  t.diagnostic(`zoomed in: boxes=${zoomed.boxes}`)
  assert.ok(zoomed.boxes < BOXES * 0.5, `放大后应裁掉视口外的控件（还剩 ${zoomed.boxes}）`)
  assert.equal(zoomed.selectedStillThere, true, '选中的控件不能被裁掉')

  // 回到适应画布：所有控件必须回来，裁剪不是永久删除。
  await browser.evaluate(`document.querySelector('button[title="适应画布"]').click()`)
  await browser.wait(`document.querySelectorAll('.look2-box').length >= ${BOXES}`, 20_000)

  // 控件树虚拟滚动：行数上万时只渲染视窗附近的行，滚动高度仍按总行数撑住。
  const tree = await browser.evaluate(`(() => {
    const list = document.querySelector('.look2-tree-list')
    return { rows: document.querySelectorAll('.look2-tree-row').length, scrollHeight: list.scrollHeight, clientHeight: list.clientHeight }
  })()`)
  t.diagnostic(`tree rows=${tree.rows} scrollHeight=${tree.scrollHeight} clientHeight=${tree.clientHeight}`)
  assert.ok(tree.rows < 200, `控件树应虚拟滚动（实际渲染 ${tree.rows} 行）`)
  assert.ok(tree.scrollHeight > BOXES * 20, `滚动高度要按总行数撑住（实际 ${tree.scrollHeight}）`)
  await browser.evaluate(`(() => {
    const list = document.querySelector('.look2-tree-list')
    list.scrollTop = list.scrollHeight
    list.dispatchEvent(new Event('scroll', { bubbles: true }))
    return true
  })()`)
  await browser.wait(`(document.querySelector('.look2-tree-list')?.textContent || '').includes('块1199')`, 10_000)

  // 虚拟滚动之后，舞台点选必须把对应的树行滚进视窗，否则「点了控件、树里找不到」。
  await browser.evaluate(`document.querySelector('button[title="适应画布"]').click()`)
  await browser.wait(`document.querySelectorAll('.look2-box').length >= ${BOXES}`, 20_000)
  await browser.evaluate(`(() => {
    document.querySelector('.look2-stage .look2-box.textbox').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    return true
  })()`)
  await browser.wait(`(() => {
    const row = document.querySelector('.look2-tree-row.sel')
    const list = document.querySelector('.look2-tree-list')
    if (!list || row?.querySelector('.tree-name')?.textContent !== '块600') return false
    const r = row.getBoundingClientRect(), l = list.getBoundingClientRect()
    return r.top >= l.top - 1 && r.bottom <= l.bottom + 1
  })()`, 10_000)
  const syncedRow = await browser.evaluate(`(document.querySelector('.look2-tree-row.sel')?.textContent || '').trim()`)
  t.diagnostic(`selected tree row: ${syncedRow}`)
  assert.ok(syncedRow.length > 0, '选中的控件行应出现在树的可视区内')
  // 桌面和窄屏主题的行高不同；占位高度都要随实际行距变化。
  for (const width of [1600, 800]) {
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
    await browser.wait(`(() => {
      const list = document.querySelector('.look2-tree-list')
      const rows = list?.querySelectorAll('.look2-tree-row')
      if (rows?.length < 2 || !list?.clientHeight) return false
      const pitch = rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top
      const selected = list.querySelector('.look2-tree-row.sel')
      if (selected?.querySelector('.tree-name')?.textContent !== '块600') return false
      const r = selected.getBoundingClientRect(), l = list.getBoundingClientRect()
      return pitch > 0 && Math.abs(list.scrollHeight / pitch - ${BOXES}) < 5 && r.top >= l.top - 1 && r.bottom <= l.bottom + 1
    })()`)
  }
})

// 对照组：低于阈值的小工程仍然按原来的完整结构渲染（每个控件 4–5 个 div），
// 这条同时给上面那条「节点数下降」提供同页可比的口径，不用翻旧构建。
test('a small stage keeps the full decoration per control', {
  skip: !process.env.QXQY_BROWSER, timeout: 120_000,
}, async t => {
  const small = 700 // < STAGE_BULK_BOXES（800）
  const directory = mkdtempSync(join(tmpdir(), 'look3-stage-full-'))
  const path = 'small.save.json'
  const archive = createStudio().archiveData()
  const container = archive.assets.server.root.children[0]
  const template = structuredClone(container.children.find(node => node.kind === 'container') ?? container.children[0])
  container.children = Array.from({ length: small }, (_, index) => {
    const node = structuredClone(template)
    node.id = `small-${index}`
    node.kind = 'container'
    node.name = `块${index}`
    delete node.text
    delete node.textbox
    for (const transform of Object.values(node.transformByPlatform)) {
      transform.offset = { x: (index % 40) * 34 - 680, y: Math.floor(index / 40) * 28 - 406 }
      transform.size = { x: 36, y: 36 }
    }
    return node
  })
  writeFileSync(join(directory, path), JSON.stringify(archive))

  const app = await createWebServer({ workspace: directory, initialPath: path, port: 0 })
  let browser
  t.after(async () => {
    try { await browser?.close() } finally {
      try { await app.close() } finally {
        rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      }
    }
  })

  browser = await startTestBrowser(directory, ['--disable-gpu', '--disable-features=Vulkan,UseSkiaRenderer,WebGPU'])
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
  await browser.navigate(`${app.url}/editor`)
  await browser.wait(`document.querySelectorAll('.look2-box').length >= ${small}`, 60_000)

  const stats = await browser.evaluate(`(() => {
    const stage = document.querySelector('.look2-stage')
    return {
      boxes: document.querySelectorAll('.look2-box').length,
      lean: document.querySelectorAll('.look2-box.lean').length,
      nodes: stage.querySelectorAll('*').length,
    }
  })()`)
  t.diagnostic(`small: boxes=${stats.boxes} lean=${stats.lean} nodes=${stats.nodes}（每控件 ${(stats.nodes / stats.boxes).toFixed(2)} 个节点）`)
  assert.equal(stats.lean, 0, '小工程不应启用精简结构')
  assert.ok(stats.nodes > small * 3, `小工程应保留完整结构（实际每控件 ${(stats.nodes / stats.boxes).toFixed(2)} 个节点）`)
})
