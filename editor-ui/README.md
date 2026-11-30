# 共用编辑器

内部 workspace 包，由 Web 和 Harness 构建进浏览器资源，不单独发布。

`createEditor(React, { api, playUrl, saveToWorkspace })` 返回 `SimulatorView`、`ensureStyle()` 与 `removeStyle()`。宿主传入 React；`api(sessionId, action, body)` 返回 API envelope 内的 value，并将失败转成异常；`playUrl(sessionId)` 返回同源试玩页地址。Web 与 DSH 都设置 `saveToWorkspace: true`：顶栏「保存存档」只在存档、Lua 或服务端逻辑草稿有实际改动时出现（按内容哈希，只切换资产、选中控件或翻页不算改动）。

所有编辑操作沿用 Controller snapshot、revision 与 patch 契约。此层不读取文件系统、不注册 Harness 服务，也不处理部署认证。

UI 编辑画布支持点击选中可见控件、按住拖动调整位置。透明光标区域和全屏容器不遮挡可见控件的选取；拖动后须点击“保存存档”才能写入工作区文件。
