// 最大对齐矩形合并压缩器（对齐千星图片压缩算法 / compress.py + blockcodec.py）。
//
// 纯 JS 零依赖，Node 与浏览器通用：
//   1. 用二维积分图在 O(1) 内计算任意矩形三通道均值与标准差；
//   2. 行主序贪心寻找面积最大的合法轴对齐矩形（单块宽/高 ≤ 255）；
//   3. 可直接转为严格校验的 FitData v1（接入 Look3 舞台、SVG/CSS、GIA、存档），
//      也可按扫描序编码为 b64/hex 字符串导出为单构造器 Lua 数据表。

import { validateFitData } from './primitives.js'

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_INDEX = new Int16Array(128).fill(-1)
for (let i = 0; i < B64_CHARS.length; i += 1) B64_INDEX[B64_CHARS.charCodeAt(i)] = i

export const MAX_BLOCK_DIM = 255
export const MAX_FIT_ELEMENTS = 1000
export const DEFAULT_RECT_COMPRESS_OPTIONS = Object.freeze({
  tolerance: 3,
  transparent: true,
  alphaThreshold: 16,
  background: Object.freeze({ r: 255, g: 255, b: 255 }),
})

function clampInt(value, min, max, fallback) {
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function clampFloat(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

/** Normalize rect-merge compression options. */
export function normalizeRectCompressOptions(raw = {}) {
  const bg = raw?.background ?? DEFAULT_RECT_COMPRESS_OPTIONS.background
  return {
    tolerance: clampFloat(raw?.tolerance, 0, 128, DEFAULT_RECT_COMPRESS_OPTIONS.tolerance),
    transparent: raw?.transparent !== false,
    alphaThreshold: clampInt(raw?.alphaThreshold, 1, 255, DEFAULT_RECT_COMPRESS_OPTIONS.alphaThreshold),
    background: {
      r: clampInt(bg?.r, 0, 255, 255),
      g: clampInt(bg?.g, 0, 255, 255),
      b: clampInt(bg?.b, 0, 255, 255),
    },
  }
}

/** Compress an RGBA image buffer into axis-aligned solid-color rectangles. */
export function compressRectangles(rgba, width, height, rawOptions = {}) {
  const w = Math.trunc(Number(width))
  const h = Math.trunc(Number(height))
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    throw new Error('图像宽高必须是正整数')
  }
  if (!rgba || rgba.length < w * h * 4) {
    throw new Error(`RGBA 像素数据长度不足：期望至少 ${w * h * 4}，实际 ${rgba?.length ?? 0}`)
  }
  const options = normalizeRectCompressOptions(rawOptions)
  const { tolerance, transparent, alphaThreshold, background } = options
  const totalPixels = w * h
  const rgb = new Uint8Array(totalPixels * 3)
  const occupied = new Uint8Array(totalPixels)

  // 1. 预处理像素：不透明模式下按背景色预乘合成；透明模式下标记透明像素为已占用（跳过）。
  let coveredPixels = 0
  let skippedTransparent = 0
  for (let i = 0; i < totalPixels; i += 1) {
    const p = i * 4
    const r = rgba[p]
    const g = rgba[p + 1]
    const b = rgba[p + 2]
    const a = rgba[p + 3]
    if (transparent && a < alphaThreshold) {
      occupied[i] = 1
      skippedTransparent += 1
      continue
    }
    coveredPixels += 1
    const o = i * 3
    if (a >= 255) {
      rgb[o] = r
      rgb[o + 1] = g
      rgb[o + 2] = b
    } else {
      const alpha = a / 255
      const inv = 1 - alpha
      rgb[o] = Math.round(r * alpha + background.r * inv)
      rgb[o + 1] = Math.round(g * alpha + background.g * inv)
      rgb[o + 2] = Math.round(b * alpha + background.b * inv)
    }
  }

  // 2. 构建二维积分图（宽 stride = w + 1）。
  const stride = w + 1
  const tableLen = stride * (h + 1)
  const sumR = new Float64Array(tableLen)
  const sumG = new Float64Array(tableLen)
  const sumB = new Float64Array(tableLen)
  const sumSqR = new Float64Array(tableLen)
  const sumSqG = new Float64Array(tableLen)
  const sumSqB = new Float64Array(tableLen)

  for (let y = 0; y < h; y += 1) {
    const rowOff = (y + 1) * stride
    const prevOff = y * stride
    let sr = 0
    let sg = 0
    let sb = 0
    let qr = 0
    let qg = 0
    let qb = 0
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 3
      const r = rgb[o]
      const g = rgb[o + 1]
      const b = rgb[o + 2]
      sr += r
      sg += g
      sb += b
      qr += r * r
      qg += g * g
      qb += b * b
      const idx = rowOff + x + 1
      const up = prevOff + x + 1
      sumR[idx] = sumR[up] + sr
      sumG[idx] = sumG[up] + sg
      sumB[idx] = sumB[up] + sb
      sumSqR[idx] = sumSqR[up] + qr
      sumSqG[idx] = sumSqG[up] + qg
      sumSqB[idx] = sumSqB[up] + qb
    }
  }

  const tolSq3 = tolerance * tolerance * 3

  function rectFits(x, y, rw, rh) {
    const x2 = x + rw
    const y2 = y + rh
    const a = y * stride + x
    const b = y * stride + x2
    const c = y2 * stride + x
    const d = y2 * stride + x2
    const area = rw * rh
    const sr = sumR[d] - sumR[b] - sumR[c] + sumR[a]
    const sg = sumG[d] - sumG[b] - sumG[c] + sumG[a]
    const sb = sumB[d] - sumB[b] - sumB[c] + sumB[a]
    const qr = sumSqR[d] - sumSqR[b] - sumSqR[c] + sumSqR[a]
    const qg = sumSqG[d] - sumSqG[b] - sumSqG[c] + sumSqG[a]
    const qb = sumSqB[d] - sumSqB[b] - sumSqB[c] + sumSqB[a]
    const varR = Math.max(0, qr / area - (sr / area) ** 2)
    const varG = Math.max(0, qg / area - (sg / area) ** 2)
    const varB = Math.max(0, qb / area - (sb / area) ** 2)
    if (tolerance === 0) return varR === 0 && varG === 0 && varB === 0
    return (varR + varG + varB) <= tolSq3 + 1e-9
  }

  function rectMeanRgb(x, y, rw, rh) {
    const x2 = x + rw
    const y2 = y + rh
    const a = y * stride + x
    const b = y * stride + x2
    const c = y2 * stride + x
    const d = y2 * stride + x2
    const area = rw * rh
    return {
      r: Math.max(0, Math.min(255, Math.round((sumR[d] - sumR[b] - sumR[c] + sumR[a]) / area))),
      g: Math.max(0, Math.min(255, Math.round((sumG[d] - sumG[b] - sumG[c] + sumG[a]) / area))),
      b: Math.max(0, Math.min(255, Math.round((sumB[d] - sumB[b] - sumB[c] + sumB[a]) / area))),
    }
  }

  // 3. 行主序贪心寻找最大面积合法矩形。
  const blocks = []
  let absErrorSum = 0

  for (let y = 0; y < h; y += 1) {
    const rowBase = y * w
    for (let x = 0; x < w; x += 1) {
      if (occupied[rowBase + x]) continue
      const maxH = Math.min(MAX_BLOCK_DIM, h - y)
      let curMaxW = 0
      const limitW = Math.min(MAX_BLOCK_DIM, w - x)
      while (curMaxW < limitW && !occupied[rowBase + x + curMaxW]) curMaxW += 1

      let bestW = 1
      let bestH = 1
      let bestArea = 1

      for (let rh = 1; rh <= maxH; rh += 1) {
        if (rh > 1) {
          const checkRow = (y + rh - 1) * w + x
          let avail = 0
          while (avail < curMaxW && !occupied[checkRow + avail]) avail += 1
          curMaxW = avail
          if (curMaxW === 0) break
        }
        if (curMaxW * maxH <= bestArea) break

        // 找到当前高度 rh 下满足容差的最大宽度（从 curMaxW 向下收缩；tolerance===0 时二分）
        let rw = curMaxW
        if (!rectFits(x, y, rw, rh)) {
          let lo = 1
          let hi = curMaxW - 1
          rw = 0
          while (lo <= hi) {
            const mid = (lo + hi) >> 1
            if (rectFits(x, y, mid, rh)) {
              rw = mid
              lo = mid + 1
            } else {
              hi = mid - 1
            }
          }
        }
        if (rw === 0) break
        const area = rw * rh
        if (area > bestArea) {
          bestArea = area
          bestW = rw
          bestH = rh
        }
      }

      const color = rectMeanRgb(x, y, bestW, bestH)
      for (let dy = 0; dy < bestH; dy += 1) {
        const rb = (y + dy) * w + x
        for (let dx = 0; dx < bestW; dx += 1) {
          const idx = rb + dx
          occupied[idx] = 1
          const o = idx * 3
          absErrorSum += Math.abs(rgb[o] - color.r) + Math.abs(rgb[o + 1] - color.g) + Math.abs(rgb[o + 2] - color.b)
        }
      }
      blocks.push({ x, y, w: bestW, h: bestH, r: color.r, g: color.g, b: color.b, a: 1 })
    }
  }

  const mae = coveredPixels > 0 ? absErrorSum / (coveredPixels * 3) : 0
  return {
    width: w,
    height: h,
    tolerance,
    transparent,
    skippedTransparent,
    pixelCount: totalPixels,
    coveredPixels,
    blocks,
    blockCount: blocks.length,
    mae: Number(mae.toFixed(4)),
    compressionRatio: blocks.length > 0 ? Number((coveredPixels / blocks.length).toFixed(2)) : 0,
  }
}

/** Convert rect-merge compression result to validated Look3 FitData v1. */
export function blocksToFitData(result, { maxElements = MAX_FIT_ELEMENTS } = {}) {
  const limit = clampInt(maxElements, 1, MAX_FIT_ELEMENTS, MAX_FIT_ELEMENTS)
  const { width, height, blocks } = result
  const truncated = blocks.length > limit
  // 超出 FitData 上限时优先保留面积更大的矩形，保证主体轮廓完整
  const chosen = truncated
    ? [...blocks].sort((a, b) => (b.w * b.h) - (a.w * a.h)).slice(0, limit)
    : blocks
  const elements = chosen.map((block) => ({
    type: 'rectangle',
    imageId: 100001,
    x: Number((block.x + block.w / 2 - width / 2).toFixed(4)),
    y: Number((height / 2 - (block.y + block.h / 2)).toFixed(4)),
    width: block.w,
    height: block.h,
    rotation: 0,
    color: { r: block.r, g: block.g, b: block.b, a: block.a ?? 1 },
  }))
  const fitData = validateFitData({ version: 1, width, height, elements })
  return { fitData, truncated, totalBlocks: blocks.length, keptBlocks: elements.length }
}

/** Quick estimation helper returning control count and MAE summary. */
export function estimateRectCompress(rgba, width, height, options = {}) {
  const result = compressRectangles(rgba, width, height, options)
  return {
    width: result.width,
    height: result.height,
    tolerance: result.tolerance,
    blockCount: result.blockCount,
    coveredPixels: result.coveredPixels,
    mae: result.mae,
    compressionRatio: result.compressionRatio,
    fitsInFitData: result.blockCount <= MAX_FIT_ELEMENTS,
  }
}

function assertBlockDim(block, index) {
  if (!Number.isInteger(block.w) || !Number.isInteger(block.h) || block.w < 1 || block.w > MAX_BLOCK_DIM || block.h < 1 || block.h > MAX_BLOCK_DIM) {
    throw new Error(`第 ${index} 块尺寸超出 1–255 范围：w=${block.w}, h=${block.h}`)
  }
}

function b64Of(value, chars) {
  let out = ''
  for (let k = chars - 1; k >= 0; k -= 1) {
    out += B64_CHARS[(value >>> (6 * k)) & 63]
  }
  return out
}

function fromB64(str, offset, chars) {
  let value = 0
  for (let i = 0; i < chars; i += 1) {
    const code = str.charCodeAt(offset + i)
    const digit = code < 128 ? B64_INDEX[code] : -1
    if (digit < 0) throw new Error(`无效的 base64 字符：${str[offset + i]}`)
    value = (value * 64) + digit
  }
  return value
}

/** Encode blocks as 7-char-per-block b64 stream (compatible with blockcodec.py). */
export function encodeBlocksB64(blocks) {
  let out = ''
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i]
    assertBlockDim(b, i)
    const v1 = ((b.w & 255) << 16) | ((b.h & 255) << 8) | (b.r & 255)
    const v2 = ((b.g & 255) << 8) | (b.b & 255)
    out += b64Of(v1, 4) + b64Of(v2, 3)
  }
  return out
}

/** Decode 7-char-per-block b64 stream back into { w, h, r, g, b } list. */
export function decodeBlocksB64(data) {
  if (typeof data !== 'string' || data.length % 7 !== 0) throw new Error('b64 块数据长度必须是 7 的倍数')
  const blocks = []
  for (let offset = 0; offset < data.length; offset += 7) {
    const v1 = fromB64(data, offset, 4)
    const v2 = fromB64(data, offset + 4, 3)
    blocks.push({
      w: (v1 >>> 16) & 255,
      h: (v1 >>> 8) & 255,
      r: v1 & 255,
      g: (v2 >>> 8) & 255,
      b: v2 & 255,
    })
  }
  return blocks
}

/** Encode blocks as 10-char-per-block hex stream (compatible with blockcodec.py). */
export function encodeBlocksHex(blocks) {
  const hex2 = (n) => (n & 255).toString(16).padStart(2, '0')
  let out = ''
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i]
    assertBlockDim(b, i)
    out += hex2(b.w) + hex2(b.h) + hex2(b.r) + hex2(b.g) + hex2(b.b)
  }
  return out
}

/** Decode 10-char-per-block hex stream back into { w, h, r, g, b } list. */
export function decodeBlocksHex(data) {
  if (typeof data !== 'string' || data.length % 10 !== 0 || !/^[0-9a-fA-F]*$/.test(data)) {
    throw new Error('hex 块数据格式无效')
  }
  const blocks = []
  for (let offset = 0; offset < data.length; offset += 10) {
    blocks.push({
      w: parseInt(data.slice(offset, offset + 2), 16),
      h: parseInt(data.slice(offset + 2, offset + 4), 16),
      r: parseInt(data.slice(offset + 4, offset + 6), 16),
      g: parseInt(data.slice(offset + 6, offset + 8), 16),
      b: parseInt(data.slice(offset + 8, offset + 10), 16),
    })
  }
  return blocks
}

/** Replay scan-order positions for dense (non-transparent) compressed blocks. */
export function replayScanOrderPositions(blocks, width) {
  const occ = new Int32Array(width).fill(-1)
  let ci = 0
  let cj = 0
  const positions = []
  for (const b of blocks) {
    while (true) {
      while (ci < width && occ[ci] >= cj) ci += 1
      if (ci < width) break
      cj += 1
      ci = 0
    }
    positions.push({ x: ci, y: cj })
    const last = cj + b.h - 1
    const end = Math.min(width, ci + b.w)
    for (let xx = ci; xx < end; xx += 1) {
      if (occ[xx] < last) occ[xx] = last
    }
    ci += b.w
  }
  return positions
}

/** Export a single-constructor Lua data table compatible with compress.py / render.lua. */
export function exportRectCompressLua(result, { encoding = 'b64', varName = 'IMG' } = {}) {
  const safeVar = /^[A-Za-z_][A-Za-z0-9_]*$/.test(varName) ? varName : 'IMG'
  const enc = encoding === 'hex' ? 'hex' : 'b64'
  const encoded = enc === 'hex' ? encodeBlocksHex(result.blocks) : encodeBlocksB64(result.blocks)
  const lines = [
    `-- 由千星 look3 矩形合并压缩器生成（兼容 compress.py / blockcodec.py）`,
    `local ${safeVar} = {}`,
    `${safeVar}.W    = ${result.width}`,
    `${safeVar}.H    = ${result.height}`,
    `${safeVar}.STD  = ${result.tolerance}`,
    `${safeVar}.ENC  = "${enc}"`,
    `${safeVar}.NBLK = ${result.blocks.length}`,
    `${safeVar}.MAE  = ${Number(result.mae || 0).toFixed(4)}`,
    `${safeVar}.DATA = "${encoded}"`,
    `return ${safeVar}`,
    '',
  ]
  return lines.join('\n')
}
