// 浏览器侧确认：「.gil 只读预览」入口真的在 Look2 工作区行里，点一下能把控件树打开。
// 需要 QXQY_BROWSER 指向 Chrome/Edge；没有就按环境门控跳过。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'
import { buildFullGil } from '../../studio/test/gil-fixture.js'

test('the .gil read-only preview entry converts and opens the archive from the editor', {
  skip: !process.env.QXQY_BROWSER, timeout: 120_000,
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'look3-gil-preview-browser-'))
  writeFileSync(join(directory, 'demo.gil'), buildFullGil())
  const app = await createWebServer({ workspace: directory, port: 0 })
  let browser
  t.after(async () => {
    await browser?.close().catch(() => {})
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  browser = await startTestBrowser(directory, ['--disable-gpu', '--disable-features=Vulkan,UseSkiaRenderer,WebGPU'])
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
  await browser.navigate(`${app.url}/editor`)
  await browser.wait(`!!document.querySelector('button[title="工作区存档"]')`)
  await browser.evaluate(`document.querySelector('button[title="工作区存档"]').click()`)

  const input = `document.querySelector('[aria-label=".gil 存档路径"]')`
  await browser.wait(`!!${input}`)
  const button = `document.querySelector('button[title*="只读存档"]')`
  assert.equal(await browser.evaluate(`${button}?.disabled`), true, '空路径时按钮禁用')

  await browser.evaluate(`(() => {
    const el = ${input}
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, 'demo.gil')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await browser.wait(`!${button}?.disabled`)
  await browser.evaluate(`${button}.click()`)

  await browser.wait(`(document.querySelector('.look2-tree-list')?.textContent || '').includes('图标')`)
  const tree = await browser.evaluate(`document.querySelector('.look2-tree-list').textContent`)
  assert.match(tree, /图标/)
  assert.match(tree, /说明/)

  // 预览打开后「导出 .gil」才可用：它写回的是当前工程的源文件，普通存档不该有入口。
  // load 会收起工作区面板，所以先重新打开一次。
  await browser.evaluate(`document.querySelector('button[title="工作区存档"]').click()`)
  const exportButton = `document.querySelector('button[title*="写回"]')`
  await browser.wait(`!!${exportButton}`)
  assert.equal(await browser.evaluate(`${exportButton}.disabled`), false, '从 .gil 预览打开时按钮应可用')
})
