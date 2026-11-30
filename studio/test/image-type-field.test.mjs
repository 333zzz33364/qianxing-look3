import test from 'node:test'
import assert from 'node:assert/strict'
import { createImageTypeField } from '../../editor-ui/image-preview.js'

// Minimal hook runtime: renders the component as a plain function, keeps state
// across renders, and runs each effect once (the field only needs mount-time
// effects). Control elements are plain objects, so no DOM is involved.
function createHooks() {
  const states = []
  let index = 0
  return {
    begin() { index = 0 },
    useState(initial) {
      const slot = index++
      if (!(slot in states)) states[slot] = typeof initial === 'function' ? initial() : initial
      return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value }]
    },
    useRef(initial) {
      const slot = index++
      if (!(slot in states)) states[slot] = { current: initial ?? null }
      return states[slot]
    },
    useEffect(effect) {
      const slot = index++
      if (slot in states) return
      states[slot] = true
      effect()
    },
    useMemo(factory) { index++; return factory() },
  }
}

const hooks = createHooks()
const React = {
  // React keeps children on props; mirror that so assertions read the same shape.
  createElement: (type, props, ...children) => {
    const list = children.flat(Infinity).filter(value => value !== null && value !== undefined && value !== false)
    return {
      type,
      props: { ...props, ...(list.length ? { children: list.length === 1 ? list[0] : list } : {}) },
      children: list,
    }
  },
  ...hooks,
}
const ImageTypeField = createImageTypeField(React)

function find(tree, predicate, found = []) {
  if (!tree || typeof tree !== 'object') return found
  if (predicate(tree)) found.push(tree)
  for (const child of tree.children || []) find(child, predicate, found)
  return found
}

const meta = {
  m_Rect: { width: 8, height: 8 },
  m_Border: {},
  m_RD: { textureRectOffset: { X: 0, Y: 0 }, textureRect: { width: 8, height: 8 }, settingsRaw: { packingRotation: 'None' } },
}

async function renderField(props) {
  hooks.begin()
  const first = ImageTypeField(props)
  // One macrotask lets the metadata promise settle before the second render.
  await new Promise(resolve => setTimeout(resolve, 10))
  hooks.begin()
  const second = ImageTypeField(props)
  return second || first
}

test('ImageTypeField offers explicit Basic and Stretch only for allowlisted static images', async t => {
  const previous = globalThis.fetch
  const urls = []
  globalThis.fetch = async url => { urls.push(String(url)); return Response.json(meta) }
  t.after(() => { globalThis.fetch = previous })

  const committed = []
  const tree = await renderField({ imageId: 101019, imageSource: 'StaticReference', value: null, commit: (key, value) => committed.push([key, value]) })
  const select = find(tree, node => node.type === 'select')[0]
  assert.equal(select.props.disabled, false, 'allowlisted static images can choose a type')
  assert.equal(select.props['aria-label'], '图片类型')
  const options = find(select, node => node.type === 'option')
  assert.deepEqual(options.map(option => option.props.value), ['', 'Basic', 'Stretch'])
  assert.equal(options[0].props.children, '自动（基础）', 'borderless metadata resolves to Basic')
  assert.equal(select.props.value ?? '', '', 'explicit null shows the automatic entry')
  // The dropdown writes null for "automatic" and the chosen enum name otherwise.
  select.props.onChange({ target: { value: '' } })
  select.props.onChange({ target: { value: 'Stretch' } })
  assert.deepEqual(committed, [['imageType', null], ['imageType', 'Stretch']])
  assert.ok(urls.some(url => url.includes('101019')), 'metadata is requested for the selected asset')
})

test('ImageTypeField stays disabled for sources without an explicit type policy', async () => {
  const tree = await renderField({ imageId: 20003674, imageSource: 'Prefab', value: 'Basic', commit: () => {} })
  const select = find(tree, node => node.type === 'select')[0]
  assert.equal(select.props.disabled, true, 'prefab icons keep the automatic type only')
  const options = find(select, node => node.type === 'option')
  assert.deepEqual(options.map(option => option.props.value), [''])
  assert.equal(select.props.value, '', 'a stored value is not shown when the field is not editable')
})
