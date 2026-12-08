// Look2 舞台独立展示子组件：图片/九宫格/蒙版、动效预览层、局部导出画布、富文本画布与 .gil 矢量图元代理。

import { applyStageImageMask, stageMaskKey } from './stage-image-mask.js'
import { normalizeImageMeta, rasterizeSlices, supportsImageStretch } from '../studio/assets/image-stretch.js'
import { paintRichTextCanvas } from '../studio/play/rich-text-paint.js'
import { BrowserUIVfxPlayer } from '../studio/play/ui-vfx-player.js'
import { centerMaskMatrix } from '../studio/play/image-mask.js'
import { imageAssetKey, imageSourceName } from '../studio/assets/catalog.js'
import { loadBrowserImageAsset, loadBrowserImageMetadata, subscribeImageRefresh } from '../studio/assets/browser.js'
import { rgbaCss } from './look2-helpers.js'

export function createStageWidgets(React) {
  const h = React.createElement

  function StageImage({ src, tint, imageType = 'Basic', borderUrl = '', sharedImage = null, fitContain = false, maskBox = {}, contourMask = false, contentOpacity = 1, label = '', children }) {
    const canvasRef = React.useRef(null)
    const [failed, setFailed] = React.useState(false)
    const [border, setBorder] = React.useState(null)
    const [mask, setMask] = React.useState(null)
    const [revision, setRevision] = React.useState(0)
    const sharedKey = sharedImage ? imageAssetKey(sharedImage.id, sharedImage.source) : ''
    React.useEffect(() => sharedKey ? subscribeImageRefresh(key => { if (key === sharedKey) setRevision(value => value + 1) }) : undefined, [sharedKey])
    const maskKey = `${src}|${sharedKey}|${revision}|${imageType}|${borderUrl}|${fitContain}|${stageMaskKey(maskBox)}|${JSON.stringify(border)}`
    React.useEffect(() => {
      if (sharedImage) {
        let alive = true
        setBorder(null)
        loadBrowserImageMetadata(sharedImage.id, sharedImage.source).then(value => { if (alive) setBorder(value) }, () => { if (alive) setBorder(null) })
        return () => { alive = false }
      }
      if (!borderUrl) { setBorder(null); return undefined }
      let alive = true
      const url = new URL(borderUrl, location.origin)
      if (url.origin !== location.origin || !/^\/look2-assets\/border\/\d+\.json$/.test(url.pathname) || url.search || url.hash) { setBorder(null); return undefined }
      fetch(url.pathname, { credentials: 'same-origin', cache: 'force-cache', redirect: 'error' })
        .then(response => { if (!response.ok) throw new Error('border unavailable'); return response.json() })
        .then(value => { if (alive && value && typeof value === 'object' && value.m_Border && typeof value.m_Border === 'object') setBorder(value) })
        .catch(() => { if (alive) setBorder(null) })
      return () => { alive = false }
    }, [borderUrl, sharedKey, revision])
    React.useEffect(() => {
      const canvas = canvasRef.current
      const context = canvas?.getContext('2d')
      if (!canvas || !context || !src) return undefined
      setFailed(false)
      let alive = true
      let image = new Image()
      let observer = null
      let resizeFrame = 0
      image.decoding = 'async'
      const draw = () => {
        if (!alive || !image.complete || !(image.naturalWidth || image.width)) return
        // Layout dimensions exclude ancestor rotation/skew/scale. Using the
        // transformed bounding rectangle distorts nine-slice borders and masks.
        const rect = { width: canvas.clientWidth, height: canvas.clientHeight }
        const pixelRatio = Math.min(2, Math.max(1, Number(window.devicePixelRatio || 1)))
        const scale = Math.min(pixelRatio, 1024 / Math.max(1, rect.width, rect.height))
        const basicShared = sharedImage && String(imageType).toLowerCase() !== 'stretch'
        const width = basicShared ? image.width : Math.max(1, Math.round(rect.width * scale))
        const height = basicShared ? image.height : Math.max(1, Math.round(rect.height * scale))
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
        context.clearRect(0, 0, width, height)
        const sourceWidth = Math.max(1, image.naturalWidth || image.width || 1)
        const sourceHeight = Math.max(1, image.naturalHeight || image.height || 1)
        const drawSource = () => {
          if (fitContain) {
            const ratio = Math.min(width / sourceWidth, height / sourceHeight)
            const drawWidth = sourceWidth * ratio
            const drawHeight = sourceHeight * ratio
            context.drawImage(image, 0, 0, sourceWidth, sourceHeight, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
          } else if (String(imageType).toLowerCase() === 'stretch') {
            let meta = null
            try { meta = border?.border ? border : normalizeImageMeta(border) } catch { /* invalid border metadata uses Basic preview */ }
            if (supportsImageStretch(meta)) {
              const createCanvas = (w, h) => { const out = document.createElement('canvas'); out.width = w; out.height = h; return out }
              const sliced = rasterizeSlices(image, meta, rect.width, rect.height, createCanvas)
              context.drawImage(sliced, 0, 0, width, height)
            } else context.drawImage(image, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height)
          } else context.drawImage(image, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height)
        }
        context.globalCompositeOperation = 'source-over'
        drawSource()
        if (maskBox.enableMask || [tint?.r, tint?.g, tint?.b].some(value => value != null && value !== 255)) {
          const pixels = context.getImageData(0, 0, width, height)
          const coverage = applyStageImageMask(pixels, maskBox, tint, { contour: contourMask })
          context.putImageData(pixels, 0, 0)
          if (coverage) {
            const maskCanvas = document.createElement('canvas')
            maskCanvas.width = width; maskCanvas.height = height
            const maskContext = maskCanvas.getContext('2d')
            const maskPixels = maskContext.createImageData(width, height)
            maskPixels.data.set(coverage)
            maskContext.putImageData(maskPixels, 0, 0)
            const url = maskCanvas.toDataURL('image/png')
            setMask(previous => previous?.key === maskKey && previous.url === url ? previous : { key: maskKey, url })
          }
        }
      }
      const queueDraw = () => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(draw) }
      const loaded = () => { if (alive) { queueDraw(); if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(queueDraw); observer.observe(canvas) } } }
      const onError = () => { if (alive) { canvas.width = 1; canvas.height = 1; context.clearRect(0, 0, 1, 1); setFailed(true) } }
      if (sharedImage) loadBrowserImageAsset(sharedImage.id, sharedImage.source).then(asset => { if (alive) { image = asset.image; loaded() } }, onError)
      else { image.onload = loaded; image.onerror = onError; image.src = src }
      return () => { alive = false; observer?.disconnect(); cancelAnimationFrame(resizeFrame); if (!sharedImage) { image.onload = null; image.onerror = null } }
    }, [maskKey, tint?.r, tint?.g, tint?.b])
    const masked = maskBox.enableMask === true
    const maskImage = masked ? mask?.key === maskKey && !failed ? `url("${mask.url}")` : 'linear-gradient(transparent,transparent)' : undefined
    const childrenStyle = masked ? { overflow: 'hidden', maskImage, WebkitMaskImage: maskImage,
      maskMode: 'alpha', maskSize: '100% 100%', WebkitMaskSize: '100% 100%',
      maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat' } : { overflow: 'visible' }
    const missingId = maskBox?.imageId ?? sharedImage?.id ?? '无编号'
    return h(React.Fragment, null,
      h('div', { className: 'look2-box-content', style: { opacity: contentOpacity } },
        h('canvas', { ref: canvasRef, className: 'look2-stage-image', 'data-image-id': sharedImage?.id, 'data-image-source': sharedImage ? imageSourceName(sharedImage.source) : undefined, style: { opacity: Math.max(0, Math.min(1, Number(tint?.a ?? 1))), objectFit: 'fill' }, 'aria-hidden': true }),
        failed || !src ? h('span', { className: 'look2-image-placeholder' }, failed ? `缺失素材 · ${missingId}` : label) : null),
      h('div', { className: 'look2-stage-subtree', style: childrenStyle }, children))
  }

  function UIVfxEffects({ boxes, canvasWidth, canvasHeight }) {
    const ref = React.useRef(null)
    const latest = React.useRef(null)
    latest.current = { boxes, canvasWidth, canvasHeight }
    React.useEffect(() => {
      const host = ref.current
      const player = new BrowserUIVfxPlayer(host)
      host.parentElement.style.isolation = 'isolate'
      const started = performance.now(), states = new Map()
      const tick = () => {
        const { boxes, canvasWidth, canvasHeight } = latest.current
        const time = (performance.now() - started) / 1000, effects = [], keep = new Set()
        for (const box of boxes || []) {
          if (!['animation', 'fullscreen'].includes(box.kind) || box.animationId == null || String(box.animationId).trim() === '' || Number(box.animationId) === 0) continue
          if (box.visible === false || box.visibleInHierarchy === false) continue
          keep.add(box.id)
          let state = states.get(box.id)
          if (!state || state.animationId !== box.animationId) {
            state = { animationId: box.animationId, startedAt: time, generation: (state?.generation || 0) + 1, stopped: false }
            states.set(box.id, state)
          }
          effects.push({ ...state, id: box.id, kind: box.kind, layer: box.layer,
            matrix: centerMaskMatrix(box.matrix, (box.width || 0) / 2, (box.height || 0) / 2), masks: box.masks || [] })
        }
        for (const id of states.keys()) if (!keep.has(id)) states.delete(id)
        player.sync({ effects, time, canvasWidth, canvasHeight, running: true })
      }
      const timer = setInterval(tick, 50)
      tick()
      return () => { clearInterval(timer); player.destroy() }
    }, [])
    return h('div', { ref, style: { display: 'contents' } })
  }

  function ExportPreview({ snapshot }) {
    const canvas = snapshot.canvas
    const boxes = (snapshot.boxes || []).filter(box => box.kind !== 'server-container' && box.visible && box.visibleInHierarchy !== false)
    const textKind = kind => kind === 'textbox' || kind === 'textwindow'
    return h('div', { className: 'qxsim-export-canvas' },
      h('div', { className: 'qxsim-stage', 'data-export-preview-id': snapshot.selectedId,
        style: { position: 'relative', width: '100%', maxWidth: `${canvas.width}px`, aspectRatio: `${canvas.width} / ${canvas.height}`, background: '#1b2631', overflow: 'hidden' } },
      boxes.map(box => h('div', { key: box.id, 'data-control-id': box.id, title: `${box.name} · ${box.kind}`,
        style: { position: 'absolute', left: `${100 * box.left / canvas.width}%`, bottom: `${100 * box.bottom / canvas.height}%`, width: `${100 * box.width / canvas.width}%`, height: `${100 * box.height / canvas.height}%`,
          transform: `rotate(${-Number(box.rotationZ || 0)}deg)`, transformOrigin: 'bottom left', overflow: 'hidden',
          background: box.kind === 'image' ? rgbaCss(box.imageColor ?? 0xffffffff) : textKind(box.kind) ? rgbaCss(box.bgColor ?? 0) : 'transparent',
          border: box.kind === 'image' || textKind(box.kind) ? 'none' : '1px solid #ffffff44',
          color: rgbaCss(box.fontColor ?? 0xffffffff), fontSize: '10px', lineHeight: 1.2 } },
      textKind(box.kind) ? String(box.text || '') : null))))
  }

  function StageRichText({ box, layout, scale, fontFamily }) {
    const ref = React.useRef(null)
    const resolution = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1) * Math.max(0.1, scale || 1)
    React.useLayoutEffect(() => {
      if (ref.current) paintRichTextCanvas(ref.current, { ...box, textLayout: layout }, box.width, box.height, fontFamily, resolution)
    }, [box, layout, resolution, fontFamily])
    return h('canvas', { ref, className: 'look2-rich-text', role: 'img', 'aria-label': layout.lines.join('\n'),
      style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } })
  }

  // 内置图元 id → 舞台矢量代理。口径与 play 渲染器的 100001–100006 代理一致。
  function gilShapeStarPoints(kind) {
    const round = (value) => Math.round(value * 1000) / 1000
    const points = []
    const spikes = kind === 100004 ? 4 : 5
    for (let index = 0; index < spikes * 2; index += 1) {
      const angle = (Math.PI / spikes) * index - Math.PI / 2
      const radius = index % 2 === 0 ? 50 : (kind === 100004 ? 16 : 19.1)
      points.push(`${round(50 + radius * Math.cos(angle))},${round(50 + radius * Math.sin(angle))}`)
    }
    return points.join(' ')
  }

  function gilShapeElement(shape) {
    const argb = Number(shape?.color ?? 0xffffffff) >>> 0
    const alpha = Math.round((((argb >>> 24) & 0xff) / 255) * 1000) / 1000
    const fill = `rgba(${(argb >>> 16) & 0xff},${(argb >>> 8) & 0xff},${argb & 0xff},${alpha})`
    const kind = Number(shape?.assetId)
    const props = { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': true,
      style: { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' } }
    if (kind === 100001) return h('svg', props, h('rect', { x: 0, y: 0, width: 100, height: 100, fill }))
    if (kind === 100002) return h('svg', props, h('ellipse', { cx: 50, cy: 50, rx: 50, ry: 50, fill }))
    if (kind === 100003) return h('svg', props, h('polygon', { points: '50,0 100,100 0,100', fill }))
    if (kind === 100004 || kind === 100005) return h('svg', props, h('polygon', { points: gilShapeStarPoints(kind), fill }))
    if (kind === 100006) {
      // 圆环：外径 48、内径 38.4（0.8），用 evenodd 的路径挖空中间。
      return h('svg', props, h('path', {
        d: 'M50 2a48 48 0 1 0 0 96a48 48 0 1 0 0-96Zm0 9.6a38.4 38.4 0 1 1 0 76.8a38.4 38.4 0 1 1 0-76.8Z',
        fill, fillRule: 'evenodd' }))
    }
    return null
  }

  return { StageImage, UIVfxEffects, ExportPreview, StageRichText, gilShapeElement }
}
