// 浏览器侧确认：从 .gil 打开控件树，选图、导出，再打开导出的 .gil 回读。
// 需要 QXQY_BROWSER 指向 Chrome/Edge；没有就按环境门控跳过。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'
import { createImageSource } from '../../studio/host/image-source.js'
import { buildGil } from '../../studio/test/gil-fixture.js'
import { encodeBytesField, encodeField } from '../../studio/gil/wire.js'

async function seedAssetCache(cacheDirectory) {
  const catalog = { imageData: { 100002: { name: '圆形' }, 100003: { name: '三角形' } }, category: {} }
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AEWP3/8FgwKzl2iN/gAAAABJRU5ErkJggg==', 'base64')
  const source = createImageSource(cacheDirectory, {
    fetcher: async url => {
      const isCatalog = String(url).endsWith('/data.json')
      return new Response(isCatalog ? JSON.stringify(catalog) : pixel, {
        headers: { 'content-type': isCatalog ? 'application/json' : 'image/png' },
      })
    },
  })
  await Promise.all(['catalog.json', 'canvas-background.png', 'sprite/100002.png', 'sprite/100003.png']
    .map(path => source.asset(path)))
}

test('the .gil editor swaps a static image and reopens the exported archive', {
  skip: !process.env.QXQY_BROWSER, timeout: 120_000,
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'look3-gil-preview-browser-'))
  const original = buildGil({ icon: { imageId: 100002 } })
  writeFileSync(join(directory, 'demo.gil'), original)
  writeFileSync(join(directory, 'dynamic.gil'), buildGil({
    icon: { imageId: 100002, imageFields: [encodeBytesField(6, encodeField(1, 0, 1))] },
  }))
  const cacheDirectory = join(directory, 'asset-cache')
  const app = await createWebServer({ workspace: directory, assetCacheDirectory: cacheDirectory, port: 0 })
  let browser
  t.after(async () => {
    await browser?.close().catch(() => {})
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  await seedAssetCache(cacheDirectory)

  browser = await startTestBrowser(directory, ['--disable-gpu', '--disable-features=Vulkan,UseSkiaRenderer,WebGPU'])
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, browser.sessionId)

  const query = selector => `document.querySelector(${JSON.stringify(selector)})`
  const byText = (selector, label) => `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el => el.textContent.trim() === ${JSON.stringify(label)})`
  const click = async expression => {
    await browser.wait(`!!${expression} && !${expression}.disabled`)
    await browser.evaluate(`${expression}.click()`)
  }
  const pathInput = query('input[aria-label=".gil 存档路径"]')
  const workspaceButton = query('button[aria-label="工作区存档"]')
  const openButton = byText('.look2-workspace button', '打开 .gil 预览')
  const exportButton = byText('.look2-workspace button', '导出 .gil')
  const status = query('.look2-archive-status[role="status"]')
  const selectIcon = () => click(byText('.look2-tree-row button.tree-name', '图标'))
  const selectAsset = query('button[aria-label="选择素材"]')
  const dialogSelector = '[role="dialog"][aria-label="静态图库"]'
  const dialog = query(dialogSelector)
  const currentImage = imageId => query(`button[aria-label="选择素材"] img[alt="当前素材 ${imageId}"]`)

  const openGil = async path => {
    await browser.evaluate(`(() => {
      const input = ${pathInput}
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(path)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await click(openButton)
    await browser.wait(`${status}?.textContent.includes(${JSON.stringify(`已从 ${path} 生成只读预览`)}) && !${pathInput}`)
  }

  await browser.navigate(`${app.url}/editor`)
  await click(workspaceButton)
  await browser.wait(`!!${openButton}`)
  assert.equal(await browser.evaluate(`${openButton}.disabled`), true, '空路径时按钮禁用')
  await openGil('demo.gil')
  const tree = await browser.evaluate(`document.querySelector('.look2-tree-list').textContent`)
  assert.match(tree, /图标/)
  assert.match(tree, /说明/)

  await selectIcon()
  await browser.wait(`${currentImage(100002)}?.naturalWidth > 0`)
  await click(selectAsset)
  await browser.wait(`!!${dialog}`)
  const catalogButton = id => `Array.from(${dialog}.querySelectorAll('button')).find(el => el.textContent.trim().endsWith('· ${id}'))`
  await browser.wait(`${catalogButton(100002)}?.getAttribute('aria-pressed') === 'true'`)
  assert.doesNotMatch(await browser.evaluate(`${dialog}.textContent`), /导入本地图片|添加为图元原图/)
  await click(catalogButton(100003))
  await browser.wait(`!${dialog} && ${currentImage(100003)}?.naturalWidth > 0`)

  await click(workspaceButton)
  await click(exportButton)
  const exportedPath = '导出/demo-写回.gil'
  await browser.wait(`${status}?.textContent.includes(${JSON.stringify(`已写出 ${exportedPath}`)})`)
  assert.deepEqual(readFileSync(join(directory, 'demo.gil')), original, '导出须保留源文件字节')

  await openGil(exportedPath)
  await selectIcon()
  await browser.wait(`${currentImage(100003)}?.naturalWidth > 0`)

  await click(workspaceButton)
  await openGil('dynamic.gil')
  await selectIcon()
  await browser.wait(`document.body.textContent.includes('原图没有可直接替换的静态图库编号')`)
  assert.equal(await browser.evaluate(`!!${selectAsset}`), false)
})
