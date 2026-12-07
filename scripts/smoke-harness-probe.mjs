// Test-only plugin copied into the disposable Harness profile by smoke-harness.
// HTTP is queried only after startup settles, so preset audits cannot deadlock boot.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot'
import * as simulator from 'dsh-plugin-beyond-simulator'

export const inject = ['webServer', 'tools', 'agentPresets', 'skills', 'sessions', 'agents', 'systemPrompt']
export function apply(ctx, config) {
  ctx.webServer.register({ kind: 'exact', path: '/qxqy-smoke', async handler(request, response) {
    response.setHeader('content-type', 'application/json')
    const sessionId = 'harness-smoke'
    let owned
    let agent
    const presetId = 'look3-wonderland-lua-builder'
    const agentOptions = { provider: 'deepseek', model: 'deepseek-chat' }
    const setup = async agentCtx => { await ctx.agentPresets.mount(agentCtx, presetId) }
    let callId = 0
    const checks = []
    const call = async (name, args = {}) => {
      const id = `smoke-${++callId}`
      const signal = AbortSignal.timeout(10_000)
      const result = typeof ctx.tools.setExecutor === 'function'
        ? (await ctx.tools.execute({ calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }], agent, signal })).results[0].result
        : await ctx.tools.execute({ callId: id, name, arguments: args, agent, signal })
      assert.equal(result.isError, false, JSON.stringify(result))
      return result
    }
    try {
      const require = createRequire(import.meta.url)
      const manifest = JSON.parse(await readFile(require.resolve('dsh-plugin-beyond-simulator/package.json'), 'utf8'))
      for (const version of ['0.1.0-rc.6', '0.1.7-rc.2', '0.2.0-rc.1', '0.2.0-rc.2', '0.2.1-rc.1', '0.2.1-rc.2']) {
        assert.equal(evaluatePluginCompatibility(manifest, {}, version), undefined, version)
      }
      assert.ok(evaluatePluginCompatibility(manifest, {}, '0.3.0-rc.1'), 'Do not silently admit a future minor API')
      const preset = await ctx.agentPresets.resolve('look3-wonderland-lua-builder')
      assert.equal(preset.broken, undefined, JSON.stringify(preset))
      const lease = await ctx.agentPresets.acquireScope(preset.id)
      try {
        // Newer hosts expose a system-prompt service and no longer register cwd.
        // Render the mounted preset without a model request to catch variables
        // an older/newer host would leave unresolved.
        if (ctx.systemPrompt?.assemble) {
          const { renderPrompt } = await import('@deepseek-ai/dsh-system-prompt')
          const assembly = await ctx.systemPrompt.assemble({ scope: lease.key })
          const prompt = renderPrompt({
            ...assembly,
            variables: { ...assembly.variables, provider: 'compat-provider', model: 'compat-model' },
          })
          assert.match(prompt, /千星奇域 2D\+Lua game studio director powered by the compat-model model/)
          assert.doesNotMatch(prompt, /\{\{(?:cwd|model)\}\}/)
        }
        const skill = await ctx.skills.get('qxqy-game-studio', { scope: lease.key, cwd: config.workspace })
        assert.ok(skill, 'The embedded preset must discover its bundled game-studio Skill')
        assert.match(skill.content, /PREFLIGHT/)
        assert.equal(skill.resourceBase.kind, 'directory')
        assert.match(await readFile(join(skill.resourceBase.path, 'references/workflow.md'), 'utf8'), /PREFLIGHT/)
        for (const name of ['list_agents', 'send_message', 'subagent', 'qxqy_studio_get']) {
          assert.equal(ctx.tools.schemas(lease.key).filter(tool => tool.name === name).length, 1, `${name} is available exactly once in the preset`)
        }
      } finally { await lease[Symbol.asyncDispose]() }
      // 工具按会话定位工作区与控制器，没有 agent/session 时 look3_* 会直接报
      // 「sessionId is required」。先建一个真实会话，后面的工具调用才有归属。
      owned = await ctx.agents.create({ sessionId, meta: { cwd: config.workspace, agentPreset: presetId }, agentOptions, setup })
      agent = owned.agent
      assert.equal(agent.id, sessionId)
      assert.ok(await ctx.skills.get('qxqy-simulator'))
      checks.push('compatibility-preset-skill')
      assert.equal(ctx.tools.schemas().filter(tool => tool.name.startsWith('look3_')).length, 16)
      const before = (await call('qxqy_studio_get')).value
      assert.equal(before.workspace.path, config.workspace)
      await call('qxqy_studio_patch', { op: { op: 'set', id: 'n2', key: 'text', value: 'Harness 0.2', expectedRevision: before.version } })
      assert.ok((await call('qxqy_studio_ui_screenshot')).content.some(block => block.type === 'image'))
      assert.equal((await call('qxqy_studio_play', { action: 'start' })).value.running, true)
      assert.ok((await call('qxqy_studio_play_screenshot')).content.some(block => block.type === 'image'))
      await call('qxqy_studio_play', { action: 'stop' })
      checks.push('tools-worker-png')
      const url = `http://127.0.0.1:${ctx.webServer.port}`
      // Newer Hosts protect plugin routes too: forward the caller's session
      // cookie instead of assuming loopback requests are signed in.
      const localFetch = (path, options = {}) => fetch(url + path, { ...options, redirect: 'error',
        headers: { ...(request.headers.cookie ? { cookie: request.headers.cookie } : {}), ...options.headers },
        signal: AbortSignal.timeout(10_000),
      })
      const api = async (action, body) => {
        const result = await localFetch(`/qxqy-simulator/api/${action}`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, ...body }),
        })
        const envelope = await result.json()
        assert.equal(result.status, 200, JSON.stringify(envelope))
        assert.equal(envelope.ok, true, JSON.stringify(envelope))
        return envelope.value
      }
      const gia = await api('export', { format: 'combined' })
      assert.ok(gia.data.length > 0)
      const restored = await api('import', { format: 'gia', data: gia.data, filename: 'harness-roundtrip.gia' })
      assert.ok(restored.snapshot.tree.length > 0)
      // This starts the installed bundle's actual Worker after a GIA import.
      assert.equal((await call('qxqy_studio_play', { action: 'start' })).value.running, true)
      assert.ok((await call('qxqy_studio_play_screenshot')).content.some(block => block.type === 'image'))
      await call('qxqy_studio_play', { action: 'stop' })
      checks.push('http-gia-roundtrip-installed-worker')
      const beforeFontSettings = await api('get', {})
      const settingsResponse = await localFetch('/qxqy-font/settings')
      assert.equal(settingsResponse.status, 200)
      const settings = await settingsResponse.json()
      const savedFontResponse = await localFetch('/qxqy-font/settings', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(settings.environmentPath ? { scope: 'game' } : { mode: 'system', path: '', scope: 'game' }),
      })
      assert.equal(savedFontResponse.status, 200)
      const savedFont = await savedFontResponse.json()
      assert.equal(savedFont.scope, 'game')
      assert.equal(savedFont.restartRequired, true)
      assert.ok(process.env.QXQY_FONT_CONFIG_PATH, 'Smoke font configuration must be isolated')
      assert.equal(JSON.parse(await readFile(process.env.QXQY_FONT_CONFIG_PATH, 'utf8')).scope, 'game')
      assert.equal((await api('get', {})).version, beforeFontSettings.version, 'font settings must not edit the project')
      checks.push('font-settings-persistence-without-project-edit')
      for (const path of ['/qxqy-simulator/play', '/qxqy-simulator/play-renderer.js']) {
        assert.equal((await localFetch(path)).status, 200, path)
      }
      const snapshot = await api('get', {})
      assert.equal(snapshot.workspace.path, config.workspace)
      const runtime = ctx.registry.get(simulator)
      assert.ok(runtime, 'The installed simulator must be loaded by Harness')
      const owners = [...runtime.fibers]
      assert.equal(owners.length, 1, 'Lifecycle regression uses exactly one plugin instance')
      for (let cycle = 0; cycle < 2; cycle++) {
        // A live Worker and all routes must be disposed before this activation
        // is replaced. Previously the very first restart hit duplicate prefix.
        await call('qxqy_studio_play', { action: 'start' })
        await owners[0].restart()
        assert.equal(ctx.tools.schemas().filter(tool => tool.name.startsWith('look3_')).length, 16)
        const beforeRestartEdit = (await call('qxqy_studio_get')).value
        await call('qxqy_studio_patch', { op: { op: 'renameSave', name: `restart-${cycle}`, expectedRevision: beforeRestartEdit.version } })
        const reloaded = await api('get', {})
        assert.equal(reloaded.save.name, `restart-${cycle}`, 'HTTP and tools must share the new registry')
        for (const path of ['/qxqy-simulator/play', '/qxqy-simulator/play-renderer.js']) {
          assert.equal((await localFetch(path)).status, 200, path)
        }
      }
      checks.push('http-assets-plugin-restart')
      response.end(JSON.stringify({ ok: true, pluginVersion: manifest.version,
        probeSha256: createHash('sha256').update(await readFile(new URL(import.meta.url))).digest('hex'), checks }))
    } catch (error) {
      response.statusCode = 500
      response.end(JSON.stringify({ ok: false, error: error.stack || String(error) }))
    } finally { await owned?.dispose() }
  } })
}
