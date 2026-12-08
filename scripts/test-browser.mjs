// 浏览器套件入口：自己找 Chrome/Edge，逐文件起独立 node 进程跑 web/test 下的用例。
//
// 以前有两种跑法，都踩过坑：
//  · 手敲 `QXQY_BROWSER=... node --test --test-concurrency=1 test/*.test.mjs`，漏掉串行就会互相抢 GPU/音频；
//  · 一次性把 49 个文件交给 test runner。只要其中**一个用例超时**没把 Chrome 收干净，
//    后面就整段挂住（实测两次：日志 20 分钟无新增，只能 kill）。
// 现在改成「一个文件一个 node 进程 + 单文件超时」：某个文件挂了就杀掉、记一笔、继续下一个。
import { existsSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { root } from './paths.mjs'

const candidates = [
  process.env.QXQY_BROWSER,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean)

const browser = candidates.find((path) => existsSync(path))
if (!browser) {
  console.error('没找到可用的 Chrome/Edge。请把 QXQY_BROWSER 指到浏览器可执行文件再跑。')
  process.exit(1)
}

const perFileTimeoutMs = Number(process.env.QXQY_BROWSER_FILE_TIMEOUT_MS) || 240_000
const webDir = join(root, 'web')
const filters = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
const files = readdirSync(join(webDir, 'test'))
  .filter((name) => name.endsWith('.test.mjs'))
  .filter((name) => !filters.length || filters.some((key) => name.includes(key)))
  .sort()
  .map((name) => `test/${name}`)
if (!files.length) {
  console.error(`未匹配到任何浏览器用例：${filters.join(', ')}`)
  process.exit(1)
}

console.log(`浏览器：${browser}`)
console.log(`用例：${files.length} 个文件（逐文件独立进程，单文件超时 ${Math.round(perFileTimeoutMs / 1000)} s）`)

const failed = []
const hung = []
const started = Date.now()
for (const [index, file] of files.entries()) {
  process.stdout.write(`[${String(index + 1).padStart(2)}/${files.length}] ${file} … `)
  const at = Date.now()
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', file], {
    cwd: webDir,
    stdio: 'pipe',
    encoding: 'utf8',
    windowsHide: true,
    timeout: perFileTimeoutMs,
    env: { ...process.env, QXQY_BROWSER: browser },
  })
  const seconds = ((Date.now() - at) / 1000).toFixed(1)
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.error?.code === 'ETIMEDOUT' || result.signal) {
    hung.push(file)
    console.log(`超时（${seconds} s，已杀进程）`)
    continue
  }
  // 单个文件里的 pass/fail 汇总行；没有汇总行说明进程异常退出。
  const pass = Number(output.match(/^ℹ pass (\d+)$/m)?.[1] ?? 0)
  const fail = Number(output.match(/^ℹ fail (\d+)$/m)?.[1] ?? 0)
  const skipped = Number(output.match(/^ℹ skipped (\d+)$/m)?.[1] ?? 0)
  if (result.status === 0 && fail === 0) {
    console.log(`${pass} 通过${skipped ? ` / ${skipped} 跳过` : ''}（${seconds} s）`)
    continue
  }
  failed.push(file)
  console.log(`失败 ${pass} 通过 / ${fail} 失败（${seconds} s）`)
  const failures = output.split('\n').filter((line) => line.startsWith('✖'))
  for (const line of failures.slice(0, 6)) console.log(`    ${line}`)
}

const total = ((Date.now() - started) / 1000).toFixed(0)
console.log(`\n汇总：${files.length} 个文件，失败 ${failed.length}，超时 ${hung.length}，用时 ${total} s`)
for (const file of [...failed, ...hung]) console.log(`  ✖ ${file}`)
process.exit(failed.length || hung.length ? 1 : 0)
