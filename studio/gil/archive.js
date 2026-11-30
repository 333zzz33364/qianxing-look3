// .gil → look3 存档 JSON（只读预览落地物）。
//
// 单独一层是为了避开循环导入：studio/index.js 已经引用 gil/index.js，
// 这里反向引用 createStudio，只让 CLI / 测试这类入口用到它。

import { createStudio } from '../index.js'
import { gilToSeed } from './authoring.js'

export function gilToArchive(ui, { scripts = [], ...options } = {}) {
  const seed = gilToSeed(ui, options)
  // .gil 的脚本只并进存档列表，不挂载：段 9/段 5 里都没找到引用脚本 id 的字段（深三层实测 0 处），
  // 所以 controlId 留空，由使用者自己在编辑器里挂。
  //
  // 一次塞进 seed，而不是逐条 studio.patch({ op: 'addScript' })：每条 patch 都要走撤销快照与
  // 全量 get()，16 MB / 6,592 控件的存档上 5 条脚本要 9 秒以上（实测 1.5～2.1 s/条），
  // 整段转换从 10.7 s 落到 0.4 s 级。seedScriptList 走同一个 normalizeScriptEntry + adoptScript，
  // 分配出的 guid/id 与 patch 路径一致。
  const rows = scripts
    .map((row) => ({ path: String(row.path || row.name || ''), source: String(row.source ?? '') }))
    .filter((row) => row.path || row.source)
  if (rows.length) seed.assets = { ...(seed.assets || {}), scripts: rows }
  const studio = createStudio(seed)
  // get() 会把缺省的控件 GUID 补齐（服务端容器 1073741847 等）。以前逐条 patch 的返回值就是它，
  // 所以这里保留一次调用，让产物与旧路径逐字节一致，只剩工程 revision 计数不同。
  studio.get()
  return studio.archiveData()
}
