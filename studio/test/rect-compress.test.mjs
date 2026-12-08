import test from 'node:test'
import assert from 'node:assert/strict'

import {
  blocksToFitData,
  compressRectangles,
  decodeBlocksB64,
  decodeBlocksHex,
  encodeBlocksB64,
  encodeBlocksHex,
  estimateRectCompress,
  exportRectCompressLua,
  replayScanOrderPositions,
} from '../look2/rect-compress.js'
import { validateFitData } from '../look2/primitives.js'

function makeRgba(width, height, painter) {
  const buf = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = painter(x, y)
      const i = (y * width + x) * 4
      buf[i] = r
      buf[i + 1] = g
      buf[i + 2] = b
      buf[i + 3] = a
    }
  }
  return buf
}

test('solid color image compresses to 1 lossless block and valid FitData v1', () => {
  const rgba = makeRgba(40, 30, () => [12, 180, 240, 255])
  const res = compressRectangles(rgba, 40, 30, { tolerance: 0, transparent: false })
  assert.equal(res.blockCount, 1)
  assert.equal(res.mae, 0)
  assert.deepEqual(res.blocks[0], { x: 0, y: 0, w: 40, h: 30, r: 12, g: 180, b: 240, a: 1 })

  const { fitData, truncated } = blocksToFitData(res)
  assert.equal(truncated, false)
  assert.doesNotThrow(() => validateFitData(fitData))
  assert.equal(fitData.elements.length, 1)
  assert.equal(fitData.elements[0].x, 0)
  assert.equal(fitData.elements[0].y, 0)
  assert.equal(fitData.elements[0].width, 40)
  assert.equal(fitData.elements[0].height, 30)
})

test('2x2 quadrants merge into exactly 4 lossless blocks and match scan-order replay', () => {
  const rgba = makeRgba(20, 16, (x, y) => {
    if (y < 8 && x < 10) return [255, 0, 0, 255]
    if (y < 8 && x >= 10) return [0, 255, 0, 255]
    if (y >= 8 && x < 10) return [0, 0, 255, 255]
    return [255, 255, 0, 255]
  })
  const res = compressRectangles(rgba, 20, 16, { tolerance: 0, transparent: false })
  assert.equal(res.blockCount, 4)
  assert.equal(res.mae, 0)

  const replayed = replayScanOrderPositions(res.blocks, res.width)
  for (let i = 0; i < res.blocks.length; i += 1) {
    assert.equal(replayed[i].x, res.blocks[i].x)
    assert.equal(replayed[i].y, res.blocks[i].y)
  }
})

test('transparent pixels are skipped when transparent=true and composited over white when false', () => {
  const rgba = makeRgba(10, 10, (x, y) => (x >= 2 && x < 8 && y >= 2 && y < 8 ? [200, 50, 50, 255] : [0, 0, 0, 0]))
  const transRes = compressRectangles(rgba, 10, 10, { tolerance: 0, transparent: true })
  assert.equal(transRes.blockCount, 1)
  assert.equal(transRes.coveredPixels, 36)
  assert.equal(transRes.skippedTransparent, 64)
  assert.deepEqual(transRes.blocks[0], { x: 2, y: 2, w: 6, h: 6, r: 200, g: 50, b: 50, a: 1 })

  const opaqueRes = compressRectangles(rgba, 10, 10, { tolerance: 0, transparent: false })
  assert.equal(opaqueRes.coveredPixels, 100)
  assert.ok(opaqueRes.blockCount >= 4)
})

test('higher tolerance reduces block count on smooth gradient and estimation reports summary', () => {
  const rgba = makeRgba(32, 32, (x, y) => [x * 7, y * 7, 128, 255])
  const tight = estimateRectCompress(rgba, 32, 32, { tolerance: 0, transparent: false })
  const loose = estimateRectCompress(rgba, 32, 32, { tolerance: 25, transparent: false })
  assert.ok(loose.blockCount < tight.blockCount, `expected ${loose.blockCount} < ${tight.blockCount}`)
  assert.ok(loose.mae > tight.mae)
  assert.equal(loose.fitsInFitData, true)
})

test('b64 and hex codecs round-trip identically and Lua export matches compress.py schema', () => {
  const blocks = [
    { x: 0, y: 0, w: 12, h: 34, r: 255, g: 128, b: 0 },
    { x: 12, y: 0, w: 255, h: 1, r: 0, g: 1, b: 254 },
  ]
  const b64 = encodeBlocksB64(blocks)
  assert.equal(b64.length, blocks.length * 7)
  assert.deepEqual(decodeBlocksB64(b64), blocks.map(({ w, h, r, g, b }) => ({ w, h, r, g, b })))

  const hex = encodeBlocksHex(blocks)
  assert.equal(hex.length, blocks.length * 10)
  assert.deepEqual(decodeBlocksHex(hex), blocks.map(({ w, h, r, g, b }) => ({ w, h, r, g, b })))

  const lua = exportRectCompressLua({ width: 267, height: 34, tolerance: 3, mae: 1.25, blocks }, { encoding: 'b64' })
  assert.match(lua, /IMG\.W\s*=\s*267/)
  assert.match(lua, /IMG\.H\s*=\s*34/)
  assert.match(lua, /IMG\.ENC\s*=\s*"b64"/)
  assert.match(lua, /IMG\.NBLK\s*=\s*2/)
  assert.match(lua, new RegExp(`IMG\\.DATA\\s*=\\s*"${b64.replace(/[+]/g, '\\+')}"`))
})

test('blocksToFitData truncates safely to 1000 elements when block count exceeds FitData limit', () => {
  // 40x40 checkerboard = 1600 distinct 1x1 blocks
  const rgba = makeRgba(40, 40, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255]))
  const res = compressRectangles(rgba, 40, 40, { tolerance: 0, transparent: false })
  assert.equal(res.blockCount, 1600)
  const { fitData, truncated, totalBlocks, keptBlocks } = blocksToFitData(res)
  assert.equal(truncated, true)
  assert.equal(totalBlocks, 1600)
  assert.equal(keptBlocks, 1000)
  assert.doesNotThrow(() => validateFitData(fitData))
})
