// MCP 工具清单自身的一致性：名字唯一、前缀统一、每条都带 schema 与说明。
// 清单在 mcp/tools.mjs，是名称与 inputSchema 的唯一来源；dispatch 仍留在 index.js。

import test from 'node:test'
import assert from 'node:assert/strict'

import { TOOLS, TOOL_NAMES } from '../tools.mjs'

test('manifest: every tool name is unique, prefixed and backed by an object schema', () => {
  assert.equal(new Set(TOOL_NAMES).size, TOOL_NAMES.length, '工具名不能重复')
  for (const tool of TOOLS) {
    assert.match(tool.name, /^look3_[a-z0-9_]+$/, `${tool.name} 前缀或字符不合规`)
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.trim().length > 10, `${tool.name} 缺少说明`)
    assert.equal(tool.inputSchema?.type, 'object', `${tool.name} 的 inputSchema 必须是对象`)
    assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} 应显式关闭额外字段`)
  }
})

test('manifest: names keep declaration order and the exported list matches the array', () => {
  assert.deepEqual(TOOL_NAMES, TOOLS.map((tool) => tool.name))
  // 工具清单是 MCP 对外接口，顺序变化会让客户端的工具位次漂移，这里钉住首尾。
  assert.equal(TOOL_NAMES[0], 'look3_script_sync')
  assert.equal(TOOL_NAMES.at(-1), 'look3_preview_open')
})
