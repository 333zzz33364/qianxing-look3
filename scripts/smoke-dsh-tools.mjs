// Run through the actual host registry, not just the plugin's controller.
// Copied beside an installed package so each matrix entry uses its own DSH API.
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import * as plugin from 'look3-dsh-plugin'

export async function smokeDshTools(workspace) {
  const ctx = new Context()
  ctx.provide('systemPrompt', { tools() {} })
  const routes = new Map()
  ctx.provide('webServer', {
    register(route) {
      const key = `${route.kind} ${route.path}`
      if (routes.has(key)) throw new Error(`duplicate route: ${key}`)
      routes.set(key, route)
      return () => { routes.delete(key) }
    },
  })
  ctx.provide('attachments', {
    async saveImage({ data, mediaType, name }) {
      assert.equal(data.subarray(1, 4).toString(), 'PNG')
      return { attachmentId: 'smoke-image', mediaType, name, bytes: data.length, width: 1600, height: 900 }
    },
  })
  const tools = new ToolRuntime(ctx)
  const batchApi = typeof tools.setExecutor === 'function'
  if (batchApi) {
    const { NativeToolExecutor } = await import('@deepseek-ai/dsh-tool-executor-native')
    tools.setExecutor(new NativeToolExecutor(ctx))
  }
  const owner = ctx.plugin(plugin)
  await owner
  const registeredRouteCount = routes.size
  assert.ok(registeredRouteCount > 0, 'The plugin must register its HTTP routes')
  const agent = { id: 'package-smoke', session: { header: { cwd: workspace } } }
  let callId = 0
  const execute = async (name, args, caller, timeoutMs = 15_000) => {
    const id = `smoke-${++callId}`
    const signal = AbortSignal.timeout(timeoutMs)
    return batchApi
      ? (await tools.execute({ calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }], agent: caller, signal })).results[0].result
      : tools.execute({ callId: id, name, arguments: args, agent: caller, signal })
  }
  const call = async (name, args = {}, caller = agent) => {
    const result = await execute(name, args, caller)
    assert.equal(result.isError, false, JSON.stringify(result))
    return result
  }
  try {
    // 16 = 原来那 14 个 + look3_gil_inspect + look3_gil_export。这个数字是「真的装进宿主后注册了几个」，
    // 写小了会让四组包冒烟全部红在这一步；源码套件只看得到单元断言，抓不到它。
    assert.equal(tools.schemas().filter(tool => tool.name.startsWith('look3_')).length, 16)
    const before = (await call('look3_studio_get')).value
    assert.equal(before.workspace.path, workspace)
    await call('look3_studio_patch', { op: { op: 'renameSave', name: 'Tool pipeline', expectedRevision: before.version } })
    assert.equal((await call('look3_studio_get')).value.save.name, 'Tool pipeline')
    assert.equal((await call('look3_studio_get', {}, { ...agent, id: 'other-session' })).value.save.name, '未命名存档')
    await call('look3_studio_patch', { op: { op: 'set', id: 'n2', key: 'text', value: 'Tool pipeline', expectedRevision: (await call('look3_studio_get')).value.version } })
    // Preserve the legacy string-json input form too.
    await call('look3_studio_patch', { op: JSON.stringify({ op: 'renameSave', name: 'String input' }) })
    await call('look3_script_sync', { action: 'status' })
    assert.ok((await call('look3_studio_load')).value.archives.length > 0)
    assert.ok((await call('look3_studio_ui_screenshot')).content.some(block => block.type === 'image'))
    assert.equal((await call('look3_studio_play', { action: 'start' })).value.running, true)
    await call('look3_studio_play', { action: 'step', args: { dt: 1 / 30 } })
    assert.ok((await call('look3_studio_play_screenshot')).content.some(block => block.type === 'image'))
    await call('look3_studio_play', { action: 'stop' })
    const stale = await execute('look3_studio_patch', { op: { op: 'set', id: 'n2', key: 'text', value: 'stale', expectedRevision: before.version } }, agent, 5_000)
    assert.equal(stale.isError, true)
    assert.match(JSON.stringify(stale), /revision conflict/)
    for (let cycle = 0; cycle < 2; cycle++) {
      await owner.restart()
      assert.equal(routes.size, registeredRouteCount)
      assert.equal(tools.schemas().filter(tool => tool.name.startsWith('look3_')).length, 16)
      assert.equal((await call('look3_studio_get')).value.save.name, '未命名存档')
    }
  } finally {
    await owner.dispose()
  }
  assert.equal(routes.size, 0)
  assert.equal(tools.schemas().filter(tool => tool.name.startsWith('look3_')).length, 0)
  console.log('PASS installed DSH tool pipeline: registration, session isolation, JSON args, revisions, Worker, image content and restart cleanup')
}
