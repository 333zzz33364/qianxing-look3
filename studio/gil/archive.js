// .gil → look3 存档 JSON（只读预览落地物）。
//
// 单独一层是为了避开循环导入：studio/index.js 已经引用 gil/index.js，
// 这里反向引用 createStudio，只让 CLI / 测试这类入口用到它。

import { createStudio } from '../index.js'
import { gilToSeed } from './authoring.js'

export function gilToArchive(ui, { scripts = [], ...options } = {}) {
  const studio = createStudio(gilToSeed(ui, options))
  // .gil 的脚本只并进存档列表，不挂载：段 9/段 5 里都没找到引用脚本 id 的字段（深三层实测 0 处），
  // 所以 controlId 留空，由使用者自己在编辑器里挂。
  for (const row of scripts) {
    const path = row.path || row.name
    if (!path) continue
    studio.patch({ op: 'addScript', path: String(path), source: String(row.source ?? '') })
  }
  return studio.archiveData()
}
