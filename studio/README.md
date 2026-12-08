# simulator/studio

服务端控件模板 / 客户端控件模板 Authoring JSON、双根结构 GIA、锚点布局、五预览/四平台同步、交互试玩编排，以及试玩时间线自动测。Lua VM 的实现仍只在 `client/lua-runtime`。服务端变量/信号在 `../server/`。

`host-png.js` 是无 UI 宿主的编辑器/试玩 PNG 渲染器（截图与测试用）；`host/` 提供工作区边界、持久试玩 Worker 和通用 Controller，`play/pixi-renderer.js` 是 Web/DSH 共用的增量场景渲染器，`play/browser-session.js` 是两边共用的浏览器试玩循环。它们由 MCP、DSH 与本地 Web 适配层共同使用。

```sh
cd simulator
pnpm install --frozen-lockfile
pnpm --filter qxqy-studio test
pnpm --filter qxqy-studio generate:client-template
```

独立 CLI 仍可用于一次性无头任务：

```sh
node studio/cli.mjs --in job.json --out out.json
```

DSH 正式交付位于 `../dsh-plugin/`，编辑路径进程内，试玩使用持久 `worker_threads.Worker`。旧动态原型（`dsh-host-kernel.js`、`frontend/dsh/`）已删除，业务逻辑以本目录模块为唯一来源。

## JSON 画布布局与 GIA 平台槽

当前只保存四平台 `transformByPlatform`。五种画布仅提供视口尺寸，预览、检视器、试玩和 GIA 使用同一份平台参数。完整存档保存为 version 4，资产保存为 `layoutSchemaVersion: 2`（与编辑 revision 分开）。读取入口支持 version 1–4；未标注布局版本或布局版本 1 的资产自动迁移，新版资产仍严格校验四平台完整性，未知未来版本拒绝。GIA 导入直接生成新版模型。

图片资源的 `fitData` 仍是严格校验的图元数据；拟合完成后可另存 `fitStats` 质量摘要（后端 `qxqy-worker` 或 `rect-merge`、图元数量、分辨率、透明背景、剩余误差/MAE 与容差）。该摘要只服务编辑器质量反馈，不进入 FitData、GIA 或运行时导出；通过 SVG/CSS 导入替换结果时会清除旧摘要。`look2/rect-compress.js` 提供纯 JS 最大对齐矩形合并压缩（与千星图片压缩算法 `compress.py`/`blockcodec.py` 同口径），在资源面板中与几何图元拟合并列可选，并支持一键导出扫描序 `b64` 单构造器 Lua 数据表。

迁移为模拟器兼容策略：已有平台参数优先；缺失的键鼠/触屏参数取对应 16:9 画布，缺少标准画布时按预设顺序取同设备其他画布的锚点与尺寸；缺失手柄平台继承对应键鼠/触屏参数。没有任何来源才使用控件默认值。画布冲突、非标准来源及默认值使用均返回提示，导入界面显示实际提示，启动读取的提示放在快照 `migrationWarnings`。迁移复制输入并移除旧画布表，不改写原文件；后续预览/编辑/导出只读平台参数。五套互相独立的旧布局无法无损编码为四平台，因此冲突保留原输入供核对，不承诺所有旧视口外观同时不变。

2026-09-24 排查 `diary2.save.json` → `测试的· 整合包.gia`：服务端树 37 个节点的 `transformByPlatform` 均为空，实际布局在 `transformByCanvas`。导入时 `createNode` 为缺失平台槽填入控件默认值，预览读取画布布局而 GIA 读取平台布局，造成 STAGE 的 1280×720 导出为 150×150，子控件尺寸和偏移也被默认值替代。以原 JSON 重导出，修复前全部 37 个节点的平台变换与问题 GIA 一致。

最初采用“缺失平台槽从标准画布补齐”的运行时局部修复；该方案已由四平台唯一来源及入口迁移替代（`superseded_by=四平台唯一来源及入口迁移`）。原始日记旧格式现在可以直接导入，STAGE 在迁移及 GIA 往返后均为 1280×720。同步关闭仅写当前平台；同步开启将修改投影到另外三个平台，使用各平台自身父矩形。切换宽高比不写入参数，同平台共享锚点布局。

自动迁移回归：`test/platform-layout.test.mjs` 覆盖 version 1–3、旧单资产和包装项目输入、冲突及缺失提示、输入不变、再次读取幂等、GIA 尺寸保留、新版严格验证。Windows / Node 22.23.2 下聚焦测试 10/10、全仓测试通过；这属于模拟器观察，未增加真机证据。[研究稿](layout-authority-plan.md) 保留历史方案，当前策略以本节和源码为准。

证据：2026-09-24，Windows / Node 22.23.2，`evidence_source=observed`，运行端 `simulator`，`device_status=pending`（新版 GIA 尚未真机导入）。自包含回归 `test/platform-layout.test.mjs` 覆盖四平台独立值、五视口 × 同步开关 × 独立/整合 GIA 往返、独立手柄父矩形、失败导入及编辑不部分提交、读取不改变数据和零分量保留；相关布局测试 52/52，`pnpm install --frozen-lockfile`、根 `pnpm test` 通过。位置/尺寸含固定几何断言；GIA 编解码往返只证明模拟器支持字段的一致性，不代表真机像素一致。

新增回归还暴露了 `gia/codec.js` 的零值问题：protobuf 已存在向量中省略的标量分量表示 0，旧实现把 pivot.x=0 读为 0.5、scale 的 0 分量读为 1。现区分整个向量缺失与向量分量缺失，左上锚点的 240×60 控件不再在 GIA 往返后横移 120。整向量缺失的原有默认策略保持不变。

## 2026-09-25 GIA 图元与初始状态

按官方 7.1.0 对照样本补齐 Z 旋转、初始可见性及客户端初始激活的 GIA 读写；文本垂直对齐的上/下有样本，居中值 1 是待实机验证的推断，导出时仍提示。导出前保存 Lua/服务端逻辑草稿；单独导出服务器 UI 时提示脚本源码未包含在包内。官方字段与样本哈希见完整知识工作区 `knowledge/ui/05_验证与不确定性.md` §8–9。

`gia-observed-fields.test.mjs` 以独立观测字节构造输入；`gia-loss-warnings.test.mjs` 覆盖千图元往返与独立 UI GIA 的脚本遗漏提示。用户旧整合包虽含脚本和挂载，实机初始化原因仍需设备日志，模拟器启动通过不代表真机通过。

## 试玩场景与文字对齐

Runtime 控件内部保留 Lua `EnumItem` 身份；[`play/session.js`](play/session.js) 在 `paintList` / scene 输出边界把文字水平、垂直对齐统一为枚举 `Name` 字符串。Authoring 中已有的字符串保持原值。PNG 和 Pixi 消费同一场景表示，对齐变化也参与 scene fingerprint，因而只有对齐变化时仍产生增量更新。

### 2026-09-08 Lua 赋值后的居中失效

- 症状与追因：Lua 写 `Enum.TextHorizontalAlignment.Middle` / `Enum.TextVerticalAlignment.Middle` 后，Runtime 存的是枚举对象；若原样交给仅比较 `'Middle'` 等字符串的 PNG / Pixi 渲染器，就回退到左/顶部，造成文字未居中。修复只在上述场景边界取 `Name`，保留 Runtime 的枚举读回与身份语义。
- 独立依据：本地 [API 加工稿](../../knowledge/guide/Lua客户端UI脚本API.md) 的 `TextHorizontalAlignment` / `TextVerticalAlignment` 分别定义 `Middle` 为水平/垂直居中，文本控件对应字段为读写枚举；这是字段语义依据。回归夹具使用固定 240×160 画布和居中的 160×80 文本框，文字中心预期由矩形几何写定为 `(120, 80)`，没有从待测渲染器生成 golden。PNG 字形栅格与字体度量允许小范围容差。
- 回归证据：[`test/text-alignment.test.mjs`](test/text-alignment.test.mjs) 实际执行 Lua 的 Middle→Right/Bottom 赋值，检查 Runtime 读回、scene / paint 名称、仅对齐变化的增量补丁、PNG 白色字形像素范围和真实 Pixi Text 的 anchor / 位置。2026-09-08 在 Windows x64 / Node.js 22.23.2、`@napi-rs/canvas` 0.1.100 和 Pixi 8.20.0 本地运行 `node --test studio/test/text-alignment.test.mjs`（模拟器仓库根）3/3 通过；`evidence_source=observed`，运行端 `simulator`，`device_status=not_required`（本条只关闭模拟器表示转换缺陷）。
- 未覆盖范围：Pixi 回归使用其真实容器/文字对象与生产适配器，未启动浏览器 WebGL；不证明浏览器 GPU 字形栅格或千星真机像素一致。本次没有新增真机观察。

## 试玩由页面逐帧驱动

页面可见且处于试玩视图时，[`play/browser-session.js`](play/browser-session.js) 每次到期的显示刷新（`requestAnimationFrame`）发一个 `frame`；Worker 以两次刷新的实测间隔为 dt 推进一次 Lua，再返回场景增量，与 Unity `Update`、真机 `OnUpdate(dt)` 一致：每个 Lua 帧正好显示一次，卡顿只增大下一帧 dt，不补发多步。

- dt 上限 1/3 秒，取 Unity `maximumDeltaTime` 默认值；这是模拟器策略，真机上限未知。
- 同一时刻只保留一个在途帧请求；目标 30/60 FPS 按截止时间落到最近一次刷新，最多提前 4 ms，高刷新率屏不会因取整掉帧。
- 旧 generation 的结果不能覆盖新会话。
- 旧做法是“Worker 定时器 + 浏览器定时轮询”：Windows 上 Node 的 33 ms 定时器约 47 ms 才触发一次，与浏览器 33 ms 轮询互相采样，flappy 上约 27% 的画面更新推进了 0 帧或 2 帧。

驱动权是 [`host/worker.js`](host/worker.js) 里的单一租约：页面带自己的 `driverId` 调用 `start`、`device` 或 `attach` 即可接管，不带 `driverId` 的工具 `start`/`device`/`step`/`runCase` 也会接管。失去驱动权的页面此后任何请求只得到 `{ preempted: true }`，既不能推进、输入，也不能停止新所有者的试玩，界面提示「AI或其他进程开启了试玩，本试玩自动退出」，只能重新开始再次接管。`get`、截图、`key`、`pointer`、`click` 不改变驱动权。

页面隐藏或离开试玩视图时发送 `release`，Lua 改由 Worker 定时器继续推进；页面超过 1 秒没有发帧（崩溃或冻结）同样交回 Worker，与 PC 客户端后台照常运行一致。隐藏期间每分钟发一次 `release` 心跳，避免 Web 编辑器把无请求超过 15 分钟的 Worker 当作闲置清理，也让被抢占的隐藏页面得知已被接管。回到前台后首帧 dt 为一个目标帧间隔，Worker 已推进的时间不重复计入。没有页面驱动时，`get` 会先把 Worker 时钟追到当前时间。

回放边界：用例仍按固定 dt 重放；由页面驱动保存的用例，输入事件按录制时间落到固定步长网格，重放的逐帧 Lua 状态不保证与录制时一致。

回归：`test/browser-session.test.mjs`（帧节奏、在途合并、隐藏交接、抢占退出）、`test/play-driver.test.mjs`（Worker 租约、接管、后台时钟）；模拟器合成场景，不构成真机帧率契约。

## 图片填充渲染边界

Lua 调用图片的 `SetFillHorizontal`、`SetFillVertical`、`SetFillRadial90`、`SetFillRadial180`、`SetFillRadial360` 后，试玩画面和试玩 PNG 截图会显示对应填充。不需要在检视器打开开关。直接修改 `fillType`、方向/起点字段也会更新画面，`fillAmount` 可以用 Tween 变化。`0` 不画图片，`1` 显示整图；`SetFillUnused()` 取消进度裁切。

径向效果按 [Miliastra-image-editor-webui `2b8ced9` 的 `maskPreview.ts`](https://github.com/1475505/Miliastra-image-editor-webui/blob/2b8ced9595773ebbfc2dbc1d2f723ee5379abce8/frontend/src/maskPreview.ts#L78-L117) 对齐：90° 从所选角、180° 从所选边的中点、360° 从图片中心朝所选边开始，均顺时针。`play/image-fill.js` 在图片局部坐标求裁切区域，试玩 Pixi 和 PNG 共用。填充随图片变换，只裁图片本身，不改变子控件、点击范围或遮罩轮廓。编辑画布不执行 Lua，检视器、存档和 GIA 编解码规则不变。

2026-09-08 已补齐 PNG / Pixi 试玩的水平与垂直填充；[`play/session.js`](play/session.js) 的 compact paint / scene 投影 `fillType`、方向枚举 `Name` 与 `fillAmount`，并纳入 scene fingerprint / Pixi visual key。PNG 保存/恢复每项绘制状态，Pixi 只遮罩图片自身图元，不裁切其子控件；裁切随图元一起旋转/缩放。

修复前最小观察：白色圆形代理图片 `100002` 执行 `SetFillVertical(Enum.ImageFillVerticalType.Top, 0.25)`，Runtime 读回为 `Vertical / Top / 0.25` 且无 mount error，但 scene / paint 未携带 `fillAmount`，PNG 与调用 `SetFillUnused()` 后逐字节相同。

回归：`test/image-fill.test.mjs` 在 Lua VM 中调用填充、变更起点、驱动 Tween，检查增量与 PNG 像素；`web/test/image-mask-browser.test.mjs` 在 Edge 验证 WebGL 裁切、拉伸素材和反向遮罩组合。结果为 `observed / simulator`，对应真机径向像素效果仍待验证（`device_status=pending`）。超出 0–1 的有限进度按可见范围截断、缺失/非有限进度按完整代理显示，是模拟器策略。

## 浏览器图形缓存

2026-09-08，Windows / Pixi 8.20.0 的 Web 试玩回传：拓扑五子棋回廊第二条教学落下两颗棋子后，棋子向棋盘中心拉出黑色三角形。直接观察当前浏览器存在该图形；同一运行会话的完整 scene 在 PNG 中正常，浏览器收到完整 scene 重建后异常消失，棋盘和教学进度未改变。结论为 `evidence_source=observed`、运行端 `simulator`、`device_status=not_required`；不据此推断千星客户端图片能力。

检查 [`play/pixi-renderer.js`](play/pixi-renderer.js) 发现明确的缓存顺序错误：`updateNode` 先登记新 visual key，`replaceVisual → clearVisual` 随后又将它清空，尺寸/颜色变更后的后续位置更新因此反复销毁并重建同一 Graphics。现将 key 提交移至替换完成后。独立回归 [`test/pixi-cache.test.mjs`](test/pixi-cache.test.mjs) 以“外观不变的移动应保留同一几何对象，外观改变应正确更新”为依据，修复前两例均失败，修复后均通过。另增浏览器 `attach`，刷新页面时只读取完整场景接回已有 Worker，不调用 start、切换玩家或解除暂停；见 [`test/browser-session.test.mjs`](test/browser-session.test.mjs)。

Studio 全套96/96、Web全套2/2通过；原页面刷新接入后仍保留两颗棋子及“第2/2条、第3/5颗”。项目 `workspace/topo5/records/web-stone-spike/` 留存原场景、实际输入和原生对照，`tools/repro-web-stone-spike.mjs --user` 可产生去掉长时间空闲后的472帧实际输入增量序列。**黑三角的底层GPU触发条件未在这段独立序列中重现**，不能将已修正的缓存缺陷说成经独立复现证明的唯一原因，也不能把对象级回归当作GPU像素证明。完整重建已直接验证能恢复原画面；后续若复发，继续从GPU批次/生命周期收集证据，不重复检查已确认正常的Lua规则与场景几何。

### 2026-09-09 复发后的圆形绘制修复

上一条 visual key 修正未关闭黑三角问题（`superseded_by=本节`）。用户在回廊第一条教学的第3/5颗再次回传两颗棋子拉向棋盘中心；同一 Worker 的 flat paint 和 PNG 仍正常。独立重放首页→平面教学→回廊两子的338帧增量时也观察到一次相同尖角，但重复重放并不稳定。检查顶点、索引内容和绑定未形成可重复的唯一底层原因，不能把已确认的 key 错误或资源泄漏单独称为该尖角的唯一原因。

修复直接绕开可变半径的圆形 Graphics 网格：无填充裁切的圆形图片使用按分辨率分档共享的白色圆形纹理和四顶点 Sprite；尺寸、颜色、透明度及位置变化只更新 Sprite。该版本按较小宽高取圆直径；2026-09-24 已修正为分别按宽高缩放，详见下节。纹理由渲染器统一持有、销毁，单个圆形删除不影响其他实例；水平/垂直填充继续使用已有 Graphics 和局部遮罩。同时补齐 `clearVisual` 的 `context: true`，同步释放自有形状及遮罩几何，避免尺寸/颜色动画的旧 context 留到定时 GC。释放断言修复前失败、修复后通过。

回归证据：[`test/pixi-circle.test.mjs`](test/pixi-circle.test.mjs) 验证圆内不透明/圆外透明、0→1→20→60→50尺寸变化、非正方形尺寸、色彩/透明度、共享纹理、删除及跨分辨率分档；[`test/pixi-cache.test.mjs`](test/pixi-cache.test.mjs) 验证自有形状/遮罩释放。Windows / Node 22.23.2 / Pixi 8.20.0 下 Studio 100/100、Web 2/2、DSH 28/28通过。真实浏览器运行400帧缩放与删除重用，在21个检查点对圆形外部像素断言；相同现场输入按1、2、3、5、10帧间隔生成五种增量序列，实际浏览器输出均有两颗棋子、尖角区域黑色像素为0。证据保存在本地 `workspace/topo5/records/web-stone-spike-20260909/` 的 `pixel-check.json`、`stress-fixed.json`、`stride-*.png`，生成/检查工具位于该项目 `tools/`。这些是轮廓与症状区域的像素检查，不要求浏览器与原生PNG抗锯齿逐像素相同。

现场接入：Web/DSH渲染包已重建；原Web页加载新版后保留“第1/2条、第3/5颗”和58个棋子图元（两颗分层棋子），画面恢复圆形，Worker继续运行且Lua error为0。`evidence_source=observed`，运行端 `simulator`，`device_status=not_required`。本条关闭此次浏览器圆形显示故障；底层Graphics不稳定复现条件仍未独立定因，后续若其他Graphics形状出现同类异常，应继续收集其GPU证据。本轮不改变Lua/GIA，也没有新增千星真机结论。

### 2026-09-24 非正方形图元尺寸一致性

旧实现的图片代理 `100002` 圆形和 `100006` 圆环在 Pixi 试玩与 PNG 中使用 `min(宽, 高)` 生成正圆，而编辑画布通过百分比圆角在 340×60 控件上显示椭圆。可追溯到 2026-09-05 提交 `6e32354`，9 月 22 日的 Sprite 路径沿用了较短边直径，与本次四平台布局迁移无关。现统一按控件宽、高分别绘制椭圆及椭圆环：无填充圆形保留共享圆形纹理 Sprite 并分别设置两轴尺寸，有填充圆形和圆环走 Pixi ellipse，PNG 使用 Canvas ellipse。父级变换、颜色、透明度与填充遮罩路径保留。编辑画布的矩形、三角形、四角星、五角星与 Pixi/PNG 都按宽高分别生成外框或顶点，未发现相同的较短边截断。这里是模拟器代理图元的内部一致性修复，不宣称官方素材的拉伸规则已由真机核实。

回归：`test/pixi-circle.test.mjs` 断言 340×60 的 Sprite 双轴尺寸、填充圆形及圆环的 Pixi ellipse 半轴；`test/primitive-stretch.test.mjs` 对 PNG 的椭圆/椭圆环像素、旋转后的椭圆/矩形以及另外四种代理图元进行独立坐标检查。`evidence_source=observed`，运行端 `simulator`，`device_status=not_required`；真机素材行为仍待原生观察。

## 2026-09-25 GIA 输入开关

官方 7.1.0 的 9 个对照模板确认容器常驻光标、隔离导航、按键/点击穿透屏蔽、初始激活、手柄聚焦及光标射线检测开关。模拟器按字段读写，保留 footer/cursor 的未知原始非布尔值。回归覆盖官方样本往返、合成字节与 Web API 的整合包导出→导入→Lua 点击；实机点击仍待验证。

## GIA 中非 UI 单元的保留

同一份 GIA 的 Root 可以同时携带 UI 控件单元（which 15/21/69/70）与其他工具的资产，例如节点图、图元素材组（which=61）和未识别的 which。导入时只有 UI 单元进入 Authoring JSON；其余单元的原始 wire 字节与未知根字段由 `gia/opaque.js` 记入 `meta.giaOpaque`，导出时按原序追加回原 bag，因此「导入 → 另存」不再丢节点图。

- 保留单元不参与编辑、预览和 UI 校验。它们的 GUID 会预先占用，新控件不会复用同一编号。
- `validateGiaCompatibility` / `validateServerGiaCompatibility` 只校验本次生成的 UI 单元；保留单元在校验通过后追加，不会被「无法识别的非控件单元」拒绝。
- 只读结构报告用 `gia/inspect.js`（CLI `scripts/inspect-gia.mjs`，DSH/MCP 工具 `qxqy_gia_inspect`）。它直接解析 wire 格式，不依赖 Authoring schema。
- 保留的节点图在编辑器内不可见、不可编辑，原始字节保持一致。整份关卡存档 `.gil` 的预览和写回范围见下两节。

## 只读打开整份关卡存档 .gil

`gil/` 直接解 wire 格式，不依赖 Authoring schema；读与写回分成不同模块（写回见下节）：

| 文件 | 作用 |
| --- | --- |
| `gil/wire.js` | varint 与「tag + wire + 载荷」解析/重编码（GIL/GIA 共用的 protobuf-like 线格式） |
| `gil/container.js` | 20 字节头（总长-4 / 版本 / 魔数 0x326 / 类型 / payload 长度）+ payload + 4 字节尾；头或尾不自洽直接报错。类型 1 gip / 2 gil / 3 gia / 4 gir / 5 gic |
| `gil/ui.js` | 段 9 控件组 → 扁平条目 + 树（父级/子级/名字/四平台 RectTransform（含 `508.3` 的 Z 旋转，单位度）/文本框/组件编号）；类型按「命中的 match 最长」推断，带组件 3 的是内置 HUD |
| `gil/scripts.js` | 段 50 脚本表 → id / 名字 / 路径 / 字节数 / 行数 / sha256，按需带源码 |
| `gil/scene.js` | 段 5 实体摆放（模板引用 / 位置旋转缩放 / 挂载节点图 / 骨骼挂点 / 运动器 / 自定义属性）+ 段 4 模板名 + 段 27 装饰物计数 |
| `gil/graph.js` | 段 10 节点图：图名、节点数、每节点的类型 id（`2.5`，与官方节点类型表同编号）、坐标、引脚数 |

入口：`describeGil(parseGil(buf), { includeScene, includeGraphs, typeTable })`、`readGilFile(path)`、`formatGilReport(result)`；CLI `node scripts/gil-read.mjs <存档.gil> [--scripts] [--scene] [--graphs] [--type-table 节点类型表.json] [--json out.json]`。

已用真实存档核对（2026-11-30，括号里是 `存档解析/README.md` 记录的数字）：

| 存档 | 体量 | 控件组 | 实体 / 模板 | 装饰物 定义/挂载 | 节点图 / 节点 | 耗时 |
| --- | --- | --- | --- | --- | --- | --- |
| `存档解析/控件对照/1.gil` | 41 KB | 51（根 11） | — | — | — | 0.1 s |
| `存档解析/驴马杀/驴马杀v41.60.gil` | 12.2 MB | 458（根 54） | 1,067（1,067）/ 67 | 1,989 / 1,790 | 46（46）/ 4,790 | 0.17 s |
| `存档解析/娃娃机/娃娃11.21-2.gil` | 16.0 MB | 6,592（6,592） | 7,027（7,027）/ 263（263） | 5,655 / 23,335（23,335） | 170（170）/ 5,222（5,222） | 0.57 s |

回归用 `studio/test/gil-fixture.js` 现合成的存档（10 项），不读仓库外样本。节点类型的中文名不内置：官方表不在本仓库，`--type-table` 或 `typeTable` 传进来才显示，否则只给编号。

口径：`size` 取「第一个给了宽高的平台」，键盘平台常常只有锚点，不能把它的空尺寸当全屏拉伸；平台 0（键盘）是 proto 默认值、存档里不写该字段；文本框的 505 是 `Wrapper.String`，外面还包一层 501，直接解码会把 wrapper 头当正文；段 10 的图单元多包一层（`Unit.1 → {2 图名, 3 节点}`），把单元直接当消息读会一个节点都读不到。

### 在 Look2 里只读预览

`gil/authoring.js` 把段 9 的控件树翻成 look3 的工程种子，`gil/archive.js` 再用 `createStudio(seed)` 生成存档 JSON——编辑器「打开存档」就能在 Look2 舞台上看别人的界面，**不写回 .gil**：

```
node scripts/gil-read.mjs 存档解析/控件对照/1.gil --authoring 预览.json
```

映射与口径：

- 工程根固定两层（`server-container` → `container`），界面控件挂在里面那层；`.gil` 的「客户端控件容器」映射成 `container`，不再嵌套 `server-container`。
- 类型映射：文本框→`textbox`（带字号与文案，文案为空时用控件名占位）、图片→`image`、交互按钮/自定义按钮/交互关闭按钮/订阅奇匠按钮→`button`、界面动效→`animation`、全屏界面动效→`fullscreen`，其余（面板/弹窗/计分板/计时器/进度条/消息队列/状态区/道具展示/自定义形状…）统一 `container`。
- 几何按四平台换算（`.gil` 平台 0/1/2/3 ↔ `KEYBOARD`/`TOUCHSCREEN`/`CONTROLLER_CONSOLE`/`CONTROLLER_MOBILE`）；没有变换的控件按根容器处理（锚点撑满），免得出一个 0 尺寸方块。
- **旋转 Z 直接读**：`RectTransform.508.3` 是 float32 的**度**（不是弧度）。从 21 份真实存档里挖出来的口径——18,144 条取值全是 ±350 内的度数（45 / -45 / 90 / -90 / 180 / 75 / 105，以及旋转出来的 atan 值 -26.565 / 153.435）；没有这一项就是 0°。只有绕 Z 一个角，X/Y 倾转不在段 9 里。读到之后写进 `transformByPlatform[平台].rotation.z`，舞台就会按真实朝向摆。
- 图像类控件（组件 63/67/73/74）的**自定义形状**参数在 `Details.84`：`{502 颜色 RGBA（32 位整型）, 503 内置图元 id}`，没有别的参数。实测 5,208 个形状控件里 100003 三角 2,440 / 100001 矩形 2,016 / 100002 圆 735 / 100006 圆环 6 / 100004 四角星 3，其余是非内置图元 id（106057、100151 等，只能占位）。
- 原名、组件编号与内置 HUD 编号写进 `node.meta`（`gilType` / `gilComponents` / `gilBuiltinId`），方便回查；`.gil` 里的控件 GUID 一并带过去。
- 图片控件的素材编号取自 `Data.503.31.2`，ARGB 颜色取自 `Data.503.31.4`。娃娃机样本的 2,148 个图片控件中有 2,124 个直接引用静态图库编号，另有 24 个使用变量或嵌套引用。在前者的「基础」属性中点「选择素材」可从图库换图。舞台缺少对应素材时显示占位框，保留原编号。
- 预览中的脚本保留源码，`scriptMappingIds` 为空。编辑后另存整份关卡见下面的「写回 .gil」；需要单独导入的资产包时使用 GIA 导出。
- 段 50 的脚本可以并进预览存档（`studio.patch({op:addScript})`，源码原样），但**挂不到控件上**：脚本行只有 `1 id / 2 名字 / 3 路径 / 5 源码`，控件 Data 里也没有引用脚本 id 的字段（段 9 深三层、段 5 深三层实测 0 处；全段扫描只有段 11 的 `5.1.1` 引用了一个脚本 id，那是关卡级引用）。所以 `controlId` 留空，由使用者在编辑器里自己挂。

## 写回 .gil（只出新档，不覆盖源档）

| 模块 | 作用 |
| --- | --- |
| `gil/write.js` | 容器层：20 字节头重算、顶层段整段替换、恒等重写与段指纹（证明头尾算法对） |
| `gil/rewrite.js` | 段 9 逐字段改写：只替换被点名的叶子，其余用 `parseFields` 的 `raw` 原样拼回（不重排字段、不重量化 float、不丢未知字段） |
| `gil/export.js` | 对比源档与当前工程，收集下列字段的改动，检查控件增删和不支持的改动 |
| `gil/export-file.js` | 为 Web/MCP/DSH 统一选择输出路径、检查覆盖条件、落盘前复核容器头尾与生成拒绝原因 |

| 可写回的改动 | 验证记录 |
| --- | --- |
| 关卡名、控件名、文本框文案与字号 | 千星编辑器已导入批量验证样本。 |
| 四平台布局的锚点、偏移、枢轴、尺寸和缩放 | 官方编辑器导入样本覆盖位置、尺寸、锚点和缩放；批量清单未单列枢轴。 |
| 四平台绕 Z 轴旋转，单位为度 | 已本地回读修改已有角度和新增角度两种情况，待千星编辑器导入确认。 |
| 图片 ARGB 颜色（含透明度）、静态图库内换图 | 娃娃机原档改色、换图均已本地回读并逐字节比对；图库点选、导出和重开已通过浏览器验证。待千星编辑器导入确认。 |

换图要求原图直接引用 Look3 已知的静态图库编号，目标编号也在该图库内。原图缺少可确认的直接编号、使用变量或控件引用、切换到 `Prefab` 或指定未知目标编号时，换图会阻止整次导出。X/Y 轴倾转和增删控件也会阻止导出，并返回原因。

在 Look2 工作区点击「导出 .gil」；在 MCP 或 DSH 中，先用 `qxqy_studio_load` 打开 `预览/<名字>.gil预览.json`，编辑后调用 `qxqy_gil_export`。默认输出为工作区的 `导出/<名字>-写回.gil`，遇到同名自动递增。工具还可通过 `out` 指定其他目标，覆盖已有目标须显式指定 `force`，源档始终保留。

命令行脚本 `node scripts/gil-write.mjs <源档> --out <新文件>` 按参数直接改写。可用的编辑参数为 `--level-name`、`--set-name`、`--set-text`、`--set-font-size` 和 `--set-size`。


