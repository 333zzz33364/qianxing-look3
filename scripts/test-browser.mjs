// 浏览器套件入口：自己找 Chrome/Edge，串行跑 web/test 下的全部用例。
//
// 以前要手敲 `QXQY_BROWSER=... node --test --test-concurrency=1 test/*.test.mjs`（还得先 cd web）。
// 串行那一点漏掉就会偶发超时：整目录并发时每个用例各起一个 GPU/音频进程，抢不到 CPU 的
// 用例会撞自己的 timeout（look3-canvas-browser 的 undo lock、play-target 都这样红过）。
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

const webDir = join(root, 'web')
const files = readdirSync(join(webDir, 'test'))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => `test/${name}`)
console.log(`浏览器：${browser}`)
console.log(`用例：${files.length} 个（串行；未配置 QXQY_ELECTRON / QXQY_UPSTREAM_EDITOR_DOM 的会自带原因跳过）`)

const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], {
  cwd: webDir,
  stdio: 'inherit',
  windowsHide: true,
  env: { ...process.env, QXQY_BROWSER: browser },
})
if (result.error) throw result.error
process.exit(result.status ?? 1)
