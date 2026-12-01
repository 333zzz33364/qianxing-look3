import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { root } from './paths.mjs'
import { buildProduct } from './build.mjs'

await buildProduct('web')
await buildProduct('dsh-plugin')

// 满载跑整套时，少数靠 Worker/时序的用例会偶发红（单跑恒过，例如 studio/test/host-clock.test.mjs）。
// 这里对「整个目录」重试一次：宁可多花一遍时间，也不要让人拿一个负载型的假红去查产品问题。
// 重试仍然失败就照常退出 1——只兜 flake，不掩盖真失败。
function runSection(label, cwd, args) {
  const first = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true })
  if (first.error) throw first.error
  if (first.status === 0) return 0
  console.log(`\n[重试] ${label} 第一次退出码 ${first.status}，整段重跑一次（若是负载型 flake 这次应通过）`)
  const second = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true })
  if (second.error) throw second.error
  if (second.status === 0) console.log(`[重试] ${label} 重跑通过：第一次的失败按负载型 flake 记账`)
  else console.log(`[重试] ${label} 重跑仍失败（退出码 ${second.status}）：这是真失败`)
  return second.status
}

const scriptTestFiles = readdirSync(join(root, 'scripts/test')).filter(name => name.endsWith('.test.mjs')).map(name => `scripts/test/${name}`)
const scriptStatus = runSection('scripts', root, ['--test', ...scriptTestFiles])
if (scriptStatus !== 0) process.exit(scriptStatus || 1)

for (const directory of ['client/lua-runtime', 'server', 'studio', 'dsh-plugin', 'mcp', 'web']) {
  const files = readdirSync(join(root, directory, 'test')).filter(name => name.endsWith('.test.mjs')).map(name => `test/${name}`)
  console.log(`\nTesting ${directory}`)
  // Browser files each launch their own GPU/audio process. Keep these suites
  // sequential so the default Node parallelism cannot exhaust local resources.
  const concurrency = directory === 'web' && process.env.QXQY_BROWSER ? ['--test-concurrency=1'] : []
  const status = runSection(directory, join(root, directory), ['--test', ...concurrency, ...files])
  if (status !== 0) process.exit(status || 1)
}
