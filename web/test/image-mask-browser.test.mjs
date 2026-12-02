import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { startTestBrowser } from './browser-helper.mjs'
import { listenOnWebPort } from '../lib/listen-on-web-port.js'
import { editorMaskProject, maskScenes, maskSamples, maskAlphas, contourSamples, contourAlphas, contourScene, disjointReverseMaskScene } from '../../studio/test/fixtures/image-mask.mjs'
import { imageTiltFixture } from '../../studio/test/fixtures/image-tilt.mjs'
import { renderScenePng, flattenScenePaint } from '../../studio/host-png.js'
import { createStudio } from '../../studio/index.js'
import { createWebServer } from '../server.js'
import { ImageAssetStore } from '../../studio/host/image-assets.js'
import { imageAssetKey } from '../../studio/assets/catalog.js'

// Native Canvas instances must come from the same module as Host PNG.
const { createCanvas, loadImage } = createRequire(new URL('../../studio/package.json', import.meta.url))('@napi-rs/canvas')

test('GPU and PNG agree on hierarchy projection, masks and viewport updates', { skip: !process.env.QXQY_BROWSER, timeout: 90_000 }, async t => {
  const bundle = await build({ stdin: { resolveDir: fileURLToPath(new URL('../../', import.meta.url)), sourcefile: 'mask-test.js', contents: `
import { PixiPlayRenderer } from './studio/play/pixi-renderer.js';
import { refreshBrowserImage } from './studio/assets/browser.js';
import { Rectangle } from 'pixi.js';
const renderer = new PixiPlayRenderer(document.querySelector('canvas'));
window.renderer = renderer;
window.refreshMask = id => refreshBrowserImage(id);
window.sample = async (scene, flat = false, samples = ${JSON.stringify(maskSamples)}) => {
  if (flat) await renderer.render(scene, 240, 160); else await renderer.applyScene(scene, 240, 160);
  const out = renderer.app.renderer.extract.pixels({target: renderer.app.stage, frame: new Rectangle(0,0,240,160)});
  return samples.map(([x,y]) => Array.from(out.pixels.slice((y*out.width+x)*4,(y*out.width+x)*4+4)));
};
renderer.ready.then(() => window.ready = true);
` }, bundle: true, platform: 'browser', format: 'esm', write: false, logLevel: 'silent',
    // The virtual entry resolves './studio/...' from the repo root, but bare
    // 'pixi.js' is a studio dependency that pnpm keeps out of the root store,
    // so esbuild needs studio's node_modules on its lookup path explicitly.
    nodePaths: [fileURLToPath(new URL('../../studio/node_modules', import.meta.url))] })
  const assetImage = createCanvas(10, 10), assetCtx = assetImage.getContext('2d')
  assetCtx.fillStyle = '#fff'; assetCtx.fillRect(0, 0, 10, 10); assetCtx.clearRect(2, 2, 6, 6)
  let assetPng = assetImage.toBuffer('image/png')
  const meta = { width: 10, height: 10, border: { left: 2, right: 2, top: 2, bottom: 2 } }
  const app = createServer((req, res) => {
    if (req.url.startsWith('/qxqy-assets/')) {
      const metadata = new URL(req.url, 'http://localhost').pathname.endsWith('.json')
      res.setHeader('content-type', metadata ? 'application/json' : 'image/png')
      res.end(metadata ? JSON.stringify(meta) : assetPng)
      return
    }
    res.setHeader('content-type', req.url === '/bundle.js' ? 'text/javascript' : 'text/html')
    res.end(req.url === '/bundle.js' ? bundle.outputFiles[0].text : '<!doctype html><canvas></canvas><script type="module" src="/bundle.js"></script>')
  })
  const port = await listenOnWebPort(app, '127.0.0.1', 0)
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-mask-'))
  let browser
  t.after(async () => { await browser?.close(); await new Promise(resolve => app.close(resolve)); rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
  browser = await startTestBrowser(directory)
  await browser.navigate(`http://127.0.0.1:${port}`)
  await browser.wait('window.ready')
  const check = async (scene, alpha, flat = false, samples = maskSamples, assets = {}) => {
    const gpu = await browser.evaluate(`window.sample(${JSON.stringify(flat ? flattenScenePaint(scene) : scene)},${flat},${JSON.stringify(samples)})`)
    const ctx = createCanvas(240, 160).getContext('2d')
    ctx.drawImage(await loadImage(renderScenePng(scene, 240, 160, { background: 'transparent', ...assets }).data), 0, 0)
    samples.forEach(([x, y], i) => {
      const png = [...ctx.getImageData(x, y, 1, 1).data]
      const expected = [png[0] * png[3] / 255, png[1] * png[3] / 255, png[2] * png[3] / 255, png[3]]
      assert.ok(Math.abs(png[3] - alpha[i]) <= 1, `PNG alpha at ${x},${y}: ${png[3]}, expected ${alpha[i]}`)
      gpu[i].forEach((channel, c) => assert.ok(Math.abs(channel - expected[c]) <= 2, `flat=${flat} pixel=${x},${y} GPU=${gpu[i]} PNG=${expected}`))
    })
  }
  for (const [name, scene] of Object.entries(maskScenes())) {
    await check(scene, maskAlphas[name])
    await check(scene, maskAlphas[name], true)
  }
  for (const [primitive, alpha] of Object.entries(contourAlphas)) for (const reverseMaskArea of [false, true]) {
    const scene = contourScene(primitive, { reverseMaskArea })
    const expected = alpha.map((a, i) => reverseMaskArea && i !== 0 ? 255 - a : a)
    await check(scene, expected, false, contourSamples)
    await check(scene, expected, true, contourSamples)
  }
  await check(contourScene('ring', { reverseMaskArea: true, sourceWidth: 0 }), contourSamples.map(() => 0), false, contourSamples)
  const inverseSoft = contourScene('rect', { reverseMaskArea: true, enableSoftEdge: true, softEdgeWidthX: 20 })
  for (const flat of [false, true]) await check(inverseSoft, [0, 121, 0, 0, 6], flat)
  for (const angle of [0, 45, 90]) {
    const disjoint = disjointReverseMaskScene(angle)
    for (const flat of [false, true]) await check(disjoint, [0, 0], flat, [[164, 80], [76, 80]])
  }
  const rotated = maskScenes().single
  const s = Math.SQRT1_2
  Object.assign(rotated.nodes[1], { reverseMaskArea: true, matrix: { a: s, b: s, c: -s, d: s, tx: 0, ty: 0 } })
  rotated.nodes[2].sourceHeight = 140
  // (80,50) is inside the screen bounds but outside the rotated rectangle;
  // (148,51) is 9.7 units inside the right feather in mask-local coordinates.
  for (const flat of [false, true]) await check(rotated, [0, 131, 0], flat, [[80, 50], [148, 51], [120, 80]])
  const percentage = contourScene('rect', { enableSoftEdge: true, softEdgeMode: 'Percentage', horizontalSoftRange: 100, verticalSoftRange: 100 })
  // The two edge samples are 10.5 units into the mask; range 60 gives a 20-unit feather on a 100-unit side.
  const percentageSamples = [[60, 80], [80, 80], [120, 40], [120, 80]]
  await check(percentage, [0, 255, 255, 255], false, percentageSamples)
  const percentageMask = percentage.nodes.find(n => n.id === 'mask')
  for (const [extra, alpha] of [
    [{ horizontalSoftRange: 60 }, [0, 134, 255, 255]],
    [{ verticalSoftRange: 60 }, [0, 134, 134, 255]],
    [{ reverseMaskArea: true }, [0, 121, 121, 0]],
    [{ reverseMaskArea: false }, [0, 134, 134, 255]],
  ]) {
    Object.assign(percentageMask, extra)
    const delta = { format: 'tree-v1', reset: false, changed: [percentageMask] }
    const gpu = await browser.evaluate(`window.sample(${JSON.stringify(delta)},false,${JSON.stringify(percentageSamples)})`)
    gpu.forEach((pixel, i) => assert.ok(Math.abs(pixel[3] - alpha[i]) <= 2, `${JSON.stringify(extra)}: pixel ${percentageSamples[i]} alpha ${pixel[3]}, expected ${alpha[i]}`))
  }
  // A 270° sector intersects the reversed feather, rather than revealing
  // pixels cut by either the fill shape or the mask rectangle.
  const radial = contourScene('rect', { sourceWidth: 80, reverseMaskArea: true, enableSoftEdge: true, softEdgeWidthX: 20 })
  const artwork = radial.nodes.at(-1)
  Object.assign(artwork, { sourceWidth: 100, sourceHeight: 60, fillType: 'Radial360', fillRadialType: 'Top', fillAmount: .75 })
  const fillSamples = [[90, 65], [150, 65], [90, 95], [150, 95], [128, 94], [75, 95], [164, 95]]
  await check(radial, [0, 134, 121, 134, 0, 0, 0], false, fillSamples)
  const turned = { format: 'tree-v1', reset: false, changed: [{ ...artwork, fillRadialType: 'Right' }] }
  const filled = await browser.evaluate(`window.sample(${JSON.stringify(turned)},false,${JSON.stringify(fillSamples)})`)
  for (const [i, alpha] of [121, 0, 121, 134, 0, 0, 0].entries()) {
    assert.ok(Math.abs(filled[i][3] - alpha) <= 2, `changing only the origin updates the GPU clip at ${fillSamples[i]}`)
  }
  await check(radial, [0, 134, 121, 134, 0, 0, 0], true, fillSamples)
  const contour = contourScene('circle')
  await check(contour, contourAlphas.circle, false, contourSamples)
  const baseMask = contour.nodes.find(n => n.id === 'mask')
  const changedMask = { ...baseMask, primitive: 'ring', imageId: 100006, reverseMaskArea: true }
  const changed = await browser.evaluate(`window.sample(${JSON.stringify({ format: 'tree-v1', reset: false, changed: [changedMask] })},false,${JSON.stringify(contourSamples)})`)
  changed.forEach((pixel, i) => assert.ok(Math.abs(pixel[3] - (i === 0 ? 0 : 255 - contourAlphas.ring[i])) <= 2, 'incremental shape + reverse'))
  const nested = contourScene('circle')
  const inner = { ...baseMask, id: 'inner', parent: 'mask', primitive: 'ring', imageId: 100006, reverseMaskArea: true }
  nested.nodes.find(n => n.id === 'red').parent = 'inner'
  nested.nodes.splice(2, 0, inner)
  await check(nested, contourAlphas.circle.map((alpha, i) => alpha && !contourAlphas.ring[i] ? 255 : 0), false, contourSamples)
  const grid = maskScenes().grid
  await check(grid, maskAlphas.grid)
  const item = grid.nodes.find(n => n.id === 'mask')
  for (const [extra, alpha] of [
    [{ softEdgeWidthX: 40 }, [0, 0, 194, 255, 0]],
    [{ sourceWidth: 0 }, [0, 0, 0, 0, 0]],
    [{}, maskAlphas.grid],
    [{ enableMask: false }, maskAlphas.grid],
    [{ clipToParent: false }, maskAlphas.single],
  ]) {
    const updated = { ...item, ...extra }
    const pixels = await browser.evaluate(`window.sample(${JSON.stringify({ format: 'tree-v1', reset: false, changed: [updated] })})`)
    pixels.forEach((p, i) => {
      assert.ok(Math.abs(p[3] - alpha[i]) <= 2, `incremental ${JSON.stringify(extra)}: ${pixels}`)
      assert.equal(p[1], 0, 'no abandoned white clip graphic')
      assert.equal(p[2], 0, 'no abandoned white clip graphic')
    })
  }
  const tilted = imageTiltFixture(t)
  const tiltSamples = [[58, 80], [81, 80], [120, 80], [159, 80], [182, 80]]
  const [clear, cyan, red, yellow] = [[0, 0, 0, 0], [55, 203, 231, 255], [255, 0, 0, 255], [255, 255, 0, 255]]
  const original = [clear, red, cyan, yellow, clear]
  let tiltScene = tilted.scene()
  const sampleTilt = scene => browser.evaluate(`window.sample(${JSON.stringify(scene)},false,${JSON.stringify(tiltSamples)})`)
  assert.deepEqual(await sampleTilt(tiltScene), original)
  for (const [change, expected] of [
    [() => tilted.lua('Pose', 45, 45), Array(5).fill(clear)],
    [() => tilted.lua('Pose', 45, -45), original],
    [() => tilted.lua('SetDepth', 2), [red, cyan, cyan, cyan, yellow]],
    [() => { tilted.lua('SetDepth', 1); tilted.lua('Pose', 90, -90) }, original],
    [() => tilted.lua('Pose', 90, 90), [clear, yellow, cyan, red, clear]],
    [() => tilted.lua('Pose', 0, 0), original],
  ]) {
    change()
    tiltScene = tilted.scene(tiltScene.revision)
    assert.equal(tiltScene.reset, false)
    assert.deepEqual(await sampleTilt(tiltScene), expected)
  }

  // Separate projected planes: viewport x=110..130, image mask x=85..125
  // with an 8-unit on-screen feather. The face behind them remains face-on.
  const projected = maskScenes().grid
  const [, viewport, mask, face] = projected.nodes
  mask.group = true
  const plane = (a, tx = 0) => ({ a, b: 0, c: 0, d: 1, tx, ty: 0 })
  viewport.projectedMatrix = plane(.5)
  mask.projectedMatrix = plane(.4, -15)
  face.projectedMatrix = plane(1)
  const projectedSamples = [[89, 80], [112, 80], [121, 80], [128, 80], [135, 80]]
  for (const flat of [true, false]) await check(projected, [0, 255, 112, 0, 0], flat, projectedSamples)
  await browser.evaluate(`window.tiltMaskTexture = renderer.nodes.get('mask').__imageMask.texture;void 0`)
  const deltaAlphas = async changed => {
    const delta = { format: 'tree-v1', reset: false, changed }
    const pixels = await browser.evaluate(`window.sample(${JSON.stringify(delta)},false,${JSON.stringify(projectedSamples)})`)
    return pixels.map(p => p[3])
  }
  // Projection-only movement must not rebuild the soft edge raster.
  mask.projectedMatrix = plane(.4, -7)
  const movedAlphas = await deltaAlphas([mask])
  for (const [i, alpha] of [0, 255, 255, 143, 0].entries()) {
    assert.ok(Math.abs(movedAlphas[i] - alpha) <= 2, `moved mask alpha at ${projectedSamples[i]}`)
  }
  assert.equal(await browser.evaluate(`renderer.nodes.get('mask').__imageMask.texture === tiltMaskTexture`), true)
  // The edge-on mask clips even when reversed. Disabling it, however, must
  // restore the face inside its independent viewport without flattening it.
  mask.projectedMatrix = plane(0)
  assert.deepEqual(await deltaAlphas([mask]), [0, 0, 0, 0, 0])
  mask.reverseMaskArea = true
  assert.deepEqual(await deltaAlphas([mask]), [0, 0, 0, 0, 0])
  for (const flat of [true, false]) await check(projected, [0, 0, 0, 0, 0], flat, projectedSamples)
  mask.enableMask = false
  assert.deepEqual(await deltaAlphas([mask]), [0, 255, 255, 255, 0])
  viewport.projectedMatrix = plane(0)
  assert.deepEqual(await deltaAlphas([viewport]), [0, 0, 0, 0, 0])
  viewport.projectedMatrix = plane(.5)
  assert.deepEqual(await deltaAlphas([viewport]), [0, 255, 255, 255, 0])

  const textureScene = contourScene('sprite', { imageId: 101001, imageType: 'Basic' })
  const textureMask = textureScene.nodes.find(n => n.id === 'mask')
  const textureSamples = [[60, 80], [82, 80], [120, 80], [169, 80]]
  const assets = { images: new Map([[imageAssetKey(101001), await loadImage(assetPng)]]), imageMetadata: new Map([[imageAssetKey(101001), meta]]) }
  await browser.evaluate(`window.sample(${JSON.stringify(textureScene)})`)
  await browser.wait(`!!renderer.imageTextures.get('StaticReference:101001')?.texture`)
  await check(textureScene, [0, 255, 0, 255], false, textureSamples, assets)
  const spriteFill = { ...radial, nodes: [radial.nodes[0], { ...artwork, parent: 'root', primitive: 'sprite',
    imageId: 101001, imageType: 'Stretch', fillRadialType: 'Bottom', fillAmount: .25 }] }
  await check(spriteFill, [255, 0, 0], false, [[70, 96], [90, 96], [169, 96]], assets)
  textureMask.imageType = 'Stretch'
  await check(textureScene, [0, 0, 0, 255], false, textureSamples, assets)
  textureMask.reverseMaskArea = true
  await check(textureScene, [0, 255, 255, 0], false, textureSamples, assets)
  await check(textureScene, [0, 255, 255, 0], true, textureSamples, assets)
  await browser.wait(`!!renderer.imageTextures.get('StaticReference:101001')?.texture`)
  await browser.evaluate(`window.oldMaskTexture=[...renderer.nodes.values()].find(root=>root.__imageMask).__imageMask.texture;window.oldImageTexture=renderer.imageTextures.get('StaticReference:101001').texture;void 0`)
  assetCtx.fillStyle = '#fff'; assetCtx.fillRect(0, 0, 10, 10)
  assetPng = assetImage.toBuffer('image/png')
  await browser.evaluate(`refreshMask(101001)`)
  await browser.wait(`oldImageTexture.destroyed && !!renderer.imageTextures.get('StaticReference:101001')?.texture`)
  // No scene update: completion must repaint the bounded reversed alpha on
  // the existing GPU resource.
  const refreshed = await browser.evaluate(`window.sample({format:'tree-v1',reset:false,changed:[]},false,${JSON.stringify(textureSamples)})`)
  assert.deepEqual(refreshed.map(p => p[3]), [0, 0, 0, 0])
  assert.equal(await browser.evaluate(`oldMaskTexture.destroyed`), false)
  await browser.evaluate(`renderer.destroy()`)
  assert.equal(await browser.evaluate(`oldMaskTexture.destroyed`), true)
})

// 这条用例把旧的 SimulatorView DOM 契约换成活跃 Look2 编辑器的契约：属性页里
// 的遮罩设置、舞台按嵌套羽化显示、字段提交立即生效、非图片节点没有遮罩设置、
// 关闭遮罩后子控件仍可选中编辑。旧用例断言的 .qxsim-stage/[data-mask-id]/
// [data-control-id] 只存在于已不再挂载的 SimulatorView（导出别名已指向 Look2View）。
test('Look2 editor edits mask fields and shows nested feathering without a reload', {
  skip: !process.env.QXQY_BROWSER, timeout: 120_000,
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-look2-mask-'))
  // 作者预览的遮罩规则存在本机 render.json（不进工程存档）。本机可能被用户改成
  // 透明轮廓，会让「实心区域」采样随素材 alpha 变化；这里固定成几何矩形。
  const configPath = join(directory, 'render.json')
  writeFileSync(configPath, JSON.stringify({ maskContour: 'geometry' }))
  const previousConfig = process.env.QXQY_RENDER_CONFIG_PATH
  process.env.QXQY_RENDER_CONFIG_PATH = configPath
  const project = editorMaskProject({ nested: true })
  const inner = project.root.children[0].children.find(n => n.id === 'mask').children[0]
  for (const image of [inner, ...inner.children]) for (const transform of Object.values(image.transformByPlatform)) transform.size.y = 100
  const studio = createStudio(project)
  const assetImage = createCanvas(10, 10), assetContext = assetImage.getContext('2d')
  assetContext.fillStyle = '#fff'; assetContext.fillRect(0, 0, 10, 10); assetContext.clearRect(2, 2, 6, 6)
  const metadata = { m_Rect: { width: 10, height: 10 }, m_Border: { X: 2, Y: 2, Z: 2, W: 2 },
    m_RD: { textureRectOffset: { X: 0, Y: 0 }, textureRect: { width: 10, height: 10 }, settingsRaw: { packingRotation: 'None' } } }
  const images = new ImageAssetStore({ cacheDir: join(directory, 'cache'), fetch: async url =>
    String(url).endsWith('.png') ? new Response(assetImage.toBuffer('image/png')) : Response.json(metadata) })
  writeFileSync(join(directory, 'mask.save.json'), JSON.stringify(studio.archiveData()))
  const app = await createWebServer({ workspace: directory, port: 0, initialPath: 'mask.save.json', imageAssets: images })
  let browser
  t.after(async () => {
    await browser?.close()
    await app.close()
    if (previousConfig === undefined) delete process.env.QXQY_RENDER_CONFIG_PATH
    else process.env.QXQY_RENDER_CONFIG_PATH = previousConfig
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(directory)
  const { evaluate, wait, send, sessionId } = browser
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)
  const click = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, sessionId)
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, sessionId)
  }
  const selectNode = async name => {
    const point = await evaluate(`(() => {
      const el = [...document.querySelectorAll('.look2-tree-row .tree-name')].find(node => node.textContent.trim() === ${JSON.stringify(name)})
      if (!el) return null
      const rect = el.getBoundingClientRect()
      return { x: rect.x + 8, y: rect.y + rect.height / 2 }
    })()`)
    assert.ok(point, `控件树里应有 ${name}`)
    await click(point.x, point.y)
    await wait(`[...document.querySelectorAll('.look2-tree-row.sel .tree-name')].some(el => el.textContent.trim() === ${JSON.stringify(name)})`)
  }
  const hasSection = label => evaluate(`[...document.querySelectorAll('.look2-inspector summary')].some(el => el.textContent.includes(${JSON.stringify(label)}))`)
  // 舞台按 CSS 缩放出画布，像素采样会把羽化宽度（像素单位）压得比截图分辨率还小；
  // 这里直接解码 Look2 烘进 CSS mask-image 的那张 alpha 图，读每一层的覆盖率。
  // 层在 DOM 里的先后会随重排变化，所以按「所有遮罩层」一起看，不认下标。
  const maskLayers = async () => {
    const list = await evaluate(`[...document.querySelectorAll('.look2-stage-subtree')].filter(el => el.style.maskImage.startsWith('url(')).map(el => el.style.maskImage.slice(5, -2))`)
    const layers = []
    for (const data of list) {
      assert.ok(data.startsWith('data:image/png'), '舞台应把遮罩烘成 PNG data URL')
      const image = await loadImage(Buffer.from(data.split(',')[1], 'base64'))
      const context = createCanvas(image.width, image.height).getContext('2d')
      context.drawImage(image, 0, 0)
      const alpha = (fx, fy) => context.getImageData(Math.round((image.width - 1) * fx), Math.round((image.height - 1) * fy), 1, 1).data[3]
      const pixels = context.getImageData(0, 0, image.width, image.height).data
      let digest = 0
      for (let index = 3; index < pixels.length; index += 4) digest += pixels[index]
      layers.push({ width: image.width, height: image.height, alpha, digest })
    }
    return layers
  }
  const setNumber = async (label, value) => {
    const ok = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.qxsim-field')].find(el => el.textContent.includes(${JSON.stringify(label)}))
      const input = row?.querySelector('input')
      if (!input) return false
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(String(value))})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.blur()
      return true
    })()`)
    assert.equal(ok, true, `属性页应有 ${label}`)
  }
  const toggle = async label => {
    const ok = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.qxsim-switch-row')].find(el => el.textContent.trim() === ${JSON.stringify(label)})
      const input = row?.querySelector('input')
      if (!input) return false
      input.click()
      return true
    })()`)
    assert.equal(ok, true, `属性页应有「${label}」开关`)
  }

  // 遮罩图层是异步栅格出来的（图片解码 + 覆盖率），所以按数值轮询并记录观测序列。
  const pollMaskLayers = async (expected, label) => {
    const started = Date.now()
    const seen = []
    while (Date.now() - started < 15_000) {
      const value = await evaluate(`[...document.querySelectorAll('.look2-stage-subtree')].filter(el => el.style.maskImage.startsWith('url(')).length`)
      seen.push(value)
      if (value === expected) return value
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail(`${label} 超时：期望 ${expected}，观测 ${JSON.stringify(seen.slice(-10))}`)
  }

  await browser.navigate(app.url + '/editor')
  await wait(`document.querySelectorAll('.look2-tree-row').length >= 6`)

  // 遮罩层的栅格是异步的，改完字段后按「覆盖率指纹变化」轮询，别只看层数。
  const pollLayerChange = async (before, label) => {
    const started = Date.now()
    while (Date.now() - started < 15_000) {
      const next = await maskLayers()
      if (next.length === before.length && next.some((layer, index) => layer.digest !== before[index])) return next
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail(`${label} 超时：覆盖率没有重新栅格`)
  }

  // 图片节点才有图片/遮罩设置；默认值来自工程。
  await selectNode('mask')
  assert.equal(await hasSection('遮罩设置'), true)
  assert.equal(await hasSection('图片设置'), true)
  assert.equal(await evaluate(`[...document.querySelectorAll('.qxsim-switch-row')].filter(el => el.textContent.trim() === '开启遮罩').length`), 1)
  await pollMaskLayers(2, '嵌套的两层遮罩都应在舞台上生效')

  // 嵌套羽化：每一层遮罩中心满量，靠近边缘被羽化削掉。
  let layers = await maskLayers()
  assert.equal(layers.length, 2)
  for (const layer of layers) {
    assert.equal(layer.alpha(.5, .5), 255, '遮罩中心应完全不透明')
    const edge = layer.alpha(.08, .5)
    assert.ok(edge > 10 && edge < 235, `羽化边缘应是半透明：${edge}`)
  }

  // 改羽化宽度：提交后舞台立即重新栅格，不需要刷新。
  const beforeFeather = layers.map(layer => layer.digest)
  await setNumber('羽化宽度 X', 40)
  layers = await pollLayerChange(beforeFeather, '改羽化宽度')
  assert.equal(layers[0].alpha(.5, .5), 255, '中心仍满量')

  // 遮罩区域反转：被反转的那一层中心变成补集（全透明）。
  const beforeReverse = layers.map(layer => layer.digest)
  await toggle('遮罩区域反转')
  await wait(`[...document.querySelectorAll('.qxsim-switch-row')].some(el => el.textContent.trim() === '遮罩区域反转' && el.querySelector('input').checked)`)
  layers = await pollLayerChange(beforeReverse, '遮罩区域反转')
  assert.ok(layers.some(layer => layer.alpha(.5, .5) === 0), '反转后应有一层中心变成补集')

  // 非图片节点没有遮罩/图片设置，仍有自己的容器设置，选中不会丢。
  await selectNode('容器节点')
  assert.equal(await hasSection('遮罩设置'), false)
  assert.equal(await hasSection('图片设置'), false)
  assert.equal(await hasSection('容器节点设置'), true)

  // 关掉开启遮罩：该层退出舞台遮罩，子控件仍可选中编辑。
  await selectNode('mask')
  await toggle('开启遮罩')
  await wait(`[...document.querySelectorAll('.look2-stage-subtree')].filter(el => el.style.maskImage.startsWith('url(')).length === 1`)
  await selectNode('red')
  assert.equal(await hasSection('图片设置'), true)
  assert.equal(await hasSection('遮罩设置'), true, '子控件自己也是图片节点')
})
