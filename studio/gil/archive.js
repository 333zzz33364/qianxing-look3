// .gil → look3 存档 JSON（只读预览落地物）。
//
// 单独一层是为了避开循环导入：studio/index.js 已经引用 gil/index.js，
// 这里反向引用 createStudio，只让 CLI / 测试这类入口用到它。

import { createStudio } from '../index.js'
import { gilToSeed } from './authoring.js'

export function gilToArchive(ui, options = {}) {
  const studio = createStudio(gilToSeed(ui, options))
  return studio.archiveData()
}
