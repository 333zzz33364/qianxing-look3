import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRuntime } from '../src/index.js'

test('mounted Lua uses signed 64-bit integers for literals, arithmetic, bitwise operations and table keys', (t) => {
  const runtime = createRuntime()
  t.after(() => runtime.destroy())
  runtime.registerScriptFile('wide/value', 'return { id = 9007199254740993 }')
  const root = runtime.addRoot({ name: 'Root', kind: 'container', active: true })
  runtime.mountScript({ path: 'integers', control: root, source: `
function OnStart()
  local wide = require('wide/value').id
  assert(math.maxinteger == 9223372036854775807)
  assert(math.mininteger == -9223372036854775807 - 1)
  assert(math.maxinteger + 1 == math.mininteger)
  assert(math.mininteger - 1 == math.maxinteger)
  assert(2147483647 + 1 == 2147483648 and math.type(2147483648) == 'integer')
  assert(1 << 40 == 1099511627776 and 1 << 64 == 0 and (-1 >> 1) == math.maxinteger)
  assert(0xFFFFFFFF == 4294967295)
  assert(wide + 1 == 9007199254740994 and wide ~= 9007199254740992.0)
  assert(wide * 3 == 27021597764222979 and -wide // 2 == -4503599627370497 and -wide % 2 == 1)
  assert(typeof(wide) == 'number' and math.type(wide) == 'integer' and math.type(wide / 1) == 'float')
  local keys = { [wide] = 'wide', [wide-1] = 'previous' }
  assert(keys[wide] == 'wide' and keys[wide-1] == 'previous')
  assert(string.format('%d', wide) == '9007199254740993')
  assert(string.format('%x', math.mininteger) == '8000000000000000')
  local color = Color.FromRGBA(255, 0, 0, 255)
  assert(math.type(color) == 'integer' and color == 0xFFFF0000 and color >> 24 == 255)
  local r, g, b, a = Color.ToRGBA((1 << 60) | color)
  assert(r == 255 and g == 0 and b == 0 and a == 255)
  print(wide, math.mininteger, math.maxinteger)
end
` })
  assert.deepEqual(runtime.mountErrors, [])
  assert.equal(runtime.logs.at(-1)?.text, '9007199254740993\t-9223372036854775808\t9223372036854775807')
})

test('host parameters and cross-script Invoke preserve wide integers, table keys and floats', (t) => {
  const runtime = createRuntime()
  t.after(() => runtime.destroy())
  const receiver = runtime.addRoot({ name: 'Receiver', kind: 'container', active: true })
  const script = runtime.mountScript({ path: 'receiver', control: receiver,
    source: 'function Echo(...) return ... end' })
  assert.throws(() => script.invoke('Echo', [1n << 63n]), /outside the signed 64-bit range/)
  assert.equal(script.invoke('Echo', [9007199254740993n]), 9007199254740993n)

  const root = runtime.addRoot({ name: 'Sender', kind: 'container', active: true })
  runtime.mountScript({ path: 'sender', control: root, params: { wide: 9007199254740993n, safe: 2147483648 }, source: `
function OnStart()
  local wide = script:GetParam('wide')
  assert(wide == 9007199254740993 and math.type(wide) == 'integer')
  assert(math.type(script:GetParam('safe')) == 'integer')
  local target = game.FindClientUIRoot('Receiver'):GetScriptByPath('receiver')
  local low, high, value, float = target:Invoke('Echo', math.mininteger, math.maxinteger, wide, 2147483648.0)
  assert(low == math.mininteger and high == math.maxinteger and value == wide)
  assert(float == 2147483648 and math.type(float) == 'float')
  local tbl = target:Invoke('Echo', { 1, [4000000000] = low, [wide] = high, [tostring(wide)] = 3.0 })
  assert(tbl[1] == 1 and tbl[4000000000] == low and tbl[wide] == high)
  assert(tbl[tostring(wide)] == 3 and math.type(tbl[tostring(wide)]) == 'float')
  assert(not pcall(function() script.object:SetAnchoredPosition(wide, 0) end))
  assert(not pcall(function() script.object.sizeDeltaX = wide end))
  assert(not pcall(function() game.Tween(script.object, {sizeDeltaX = wide}, 1) end))
end
` })
  assert.deepEqual(runtime.mountErrors, [])
})

test('seeded small-range draws retain the existing sequence and wide draws stay exact', (t) => {
  const runtime = createRuntime()
  t.after(() => runtime.destroy())
  const root = runtime.addRoot({ name: 'Root', kind: 'container', active: true })
  runtime.mountScript({ path: 'random', control: root, source: `
function OnStart()
  math.randomseed(42)
  local values = {}
  for i = 1, 5 do values[i] = math.random(1, 100) end
  assert(table.concat(values, ',') == '52,92,70,76,69')
  assert(math.random(math.maxinteger, math.maxinteger) == math.maxinteger)
  assert(math.random(math.mininteger, math.mininteger) == math.mininteger)
  assert(not pcall(math.random, 5, 1))
end
` })
  assert.deepEqual(runtime.mountErrors, [])
})
