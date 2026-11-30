> 【未读】以下是固定 Look 上游提交的原始支持说明，作为来源依据保留；千星look3自身的实现、兼容扩展与验收以[当前功能清单](../../docs/上游/功能清单.json)为准。

# 客户端控件支持状态与基础滚动

检查日期：2026-10-02。范围是当前源码中的编辑、Lua 运行时和 Web/DSH/PNG 试玩；下表的“可用”不代表千星真机已验证。11 类控件均可创建、配置公共变换、保存 JSON，并按已知子集交换 GIA。编辑器可创建、Lua 字段可读写和试玩实际有效是三个不同层次。

## 支持矩阵

| 控件 | 当前可用 | 主要缺口 |
|---|---|---|
| 容器节点 | 层级、锚点、位置/缩放/XYZ 旋转投影、显隐/激活、脚本挂载、子控件查询、动态实例与 sibling 排序；`showCursor` 参与光标回调门控 | 导航隔离、按键/点击穿透屏蔽字段可保存/读写，但没有完整对应行为；手柄导航不完整 |
| 文本框 | 文本、字号/颜色/背景/描边、横纵对齐、整行容纳裁切、Lua 更新；字号自适应、最小字号及统一换行，编辑预览/PNG/Pixi 共用排版 | 富文本未实现；字体度量、整行容纳和自适应细节为下方模拟器策略 |
| 图片 | 100001–100006 六类代理图元、白名单图片素材、颜色/透明度、独立宽高拉伸、XYZ 旋转投影与背面镜像；[Lua 试玩支持横向／纵向／径向进度填充](../README.md#图片填充渲染边界)；图元／素材透明轮廓遮罩、向内羽化与区域反转 | 未知素材显示缺失框；编辑画布不执行 Lua。遮罩与径向填充为模拟器显示策略，真机保真范围另列 |
| 预设按钮 | 点击、悬停、按下、选中、不可用状态；直接子控件四态；射线/交互开关；光标事件与按键监听 | 官方皮肤/音效未播放；完整手柄导航与焦点外观未实现 |
| 光标检测区域 | 射线命中、进入/离开、按下/抬起/点击、拖拽生命周期、坐标/位移；祖先 `showCursor` 门控 | 单活动指针策略，未完整模拟多点触控；与真机的复杂穿透规则不完全一致 |
| 文本视窗 | 文本显示、字号自适应、统一分行、纵向滚轮/拖动/触摸、滚动条轨道点击和滑块拖动、边界限制、内容变更后重算、PNG/Pixi 输出 | 无惯性/回弹、无手柄滚动；交互/滚动条开关 GIA 映射未核实 |
| 网格视窗 | `RefreshItems` 模板项实例化与复用；横纵向排列、AutoWrap/Fixed；滚轮/拖拽/触摸/滚动条；裁切与命中；`scrollProgress`（含 Tween）、`ScrollToItemAt`、数量/尺寸/间隔/边距/内容长度查询 | 完整实例化，未做虚拟列表；单次最多 2000 项；惯性/回弹/手柄滚动未实现；部分 GIA 配置未映射；布局、索引等采取下述模拟器策略 |
| 模板引用控件 | 公共变换、引用索引保存与读回 | 不会根据引用索引自动实例化/展开目标模板；显式 `game.InstantiateClientUIControl` 是另一条已支持能力 |
| 按键提示 | 公共变换、键鼠/手柄按键字段 | 试玩未绘制按键图标，也不随输入设备自动切换提示 |
| 界面动效 | 公共变换、动效/音效/层级字段；`PlayAnimation` / `StopAnimation` 可调用；属性面板可从官方 UIVfx 素材库选择素材并内联预览 | 两个方法仍为空操作，试玩不播放动效视觉和音效；素材库与预览只在编辑器侧 |
| 全屏动效 | 公共变换和全屏布局、动效/音效字段；属性面板可从官方 UIVfx 素材库选择全屏素材并内联预览 | 试玩不播放全屏动效资源 |

公共能力也有保真边界：[旋转与缩放](#xy-旋转投影2026-10-12)使用三维层级合成后的平面投影，不等于完整的真机三维渲染；手柄配置存取不代表导航事件/最近邻寻路已实现。字段可写但效果未实现的情况，应以上表和对应渲染实现为准。

## 界面动效素材库（2026-10-29）

界面动效和全屏动效的属性面板不再只填数字，改为从官方素材目录选素材，并就地预览。来源是上游 ugc-tool 使用的同一份 OSS 目录，已实测可访问。

- **目录**：`https://oss.xiaomol444.xyz/ugc-tool-data/Public/UIVfx/data.json` 提供素材列表（当前 161 个界面、37 个全屏，4 个分类、30 个标签），`i18n/zh-cn.json` 提供中文名。两者分开请求，翻译失败时名称回退为 `#编号`，不影响目录本身。
- **校验**：沿用上游规则——id 唯一且为正、`scope` 只能是 `ui`/`screen`、宽高为正、`isLoop` 为布尔、`nameI18nKey` 为字符串；任一素材不合格则整体报错，不导入半份目录。
- **路径**：只接受相对路径与 `http(s)` 绝对地址，`..`、`//` 协议相对和带冒号的写法一律拒绝，避免目录被用作任意地址跳板。
- **预览**：官方动效视频把 C（emission）与 T（transmission）两路并排打包，预览在底色上用 `multiply` 叠 T、再用 `plus-lighter` 叠 C，帧同步用 `requestVideoFrameCallback`，不支持时退回 `rAF`。只加载当前选中素材，不预取全部视频。
- **层序**：每对平面固定按 `T,C` 排列，同一全局层内跟随场景绘制顺序；只有场景同步会重排平面。蒙版素材异步加载／刷新时在原位重绘，不重启解码器，也不把受影响的后层动效移到最前（`7363de16`）。
- **边界**：素材库与预览只作用于编辑器；试玩仍然不播放动效视觉与音效，`PlayAnimation`/`StopAnimation` 保持空操作。目录依赖外部网络，失败时面板给出重试入口，不影响其它控件编辑。这部分为 `observed / simulator`，不构成真机渲染证据。

## 字号自适应（2026-10-14）

修复前 `adaptiveFontSize` / `minimumFontSize` 可编辑、保存及由 Lua 读写，客户端 GIA 的 `TextConfig(75).adaptive(502)` 编解码也正确，但 scene/paint 未投影这两个字段，PNG/Pixi 始终按配置字号绘制。两行文字、40px 字号、最小 10px、160×40 文本框可复现裁切；此前“自适应未实现”的状态由本节替代。

- `play/text-layout.js` 在本地尺寸中测量并缓存分行；编辑布局、试玩 PNG/扁平 paint/Pixi 共用最终字号和显式行列表。开关、最小字号、文本、尺寸变化均重算并进入增量更新；缩放/XYZ 投影在排版之后应用。Lua `fontSize` 和保存配置保持请求值，不被实际显示字号覆盖。编辑预览将同一结果按画布缩放显示。
- **模拟器策略**：字符边界换行，左右各 2 UI 单位留白，行高为字号的 1.2 倍；文本框按下节另计块占位，自适应在 `[min(最小字号, 配置字号), 配置字号]` 中选能容纳全部行的最大正整数字号；到下限仍溢出时，文本框仅绘制能完整容纳的前缀行、文本视窗继续滚动。固定字号不缩小，原有 8px 显示下限移除。文本视窗先尝试适配，无空间时为滚动条保留宽度。字体使用宿主配置或本机回退字体，富文本、官方精确换行/小数字号拟合及抗锯齿未还原。
- API 依据为完整知识工作区本地 `Lua客户端UI脚本API.md` 的 `adaptiveFontSize:boolean` 与 `minimumFontSize:integer`（documented / official_document，本轮未在线核验）；上述拟合算法是模拟器策略，`device_status=pending`，不能由字段名或 PNG 推断真机精确算法。
- GIA 必须按消息类型区分：本项目客户端 `TextConfig(75)` 的自适应为 `502`、描边关闭为 `506`；图片编辑器素材组使用的旧 `TextBox(19)` 才是 `506` 自适应。旧消息的 `503=1` 仍含义未知，不映射为 visible，也不替换新版 `TextConfig.field503=12`。旧素材组 GIA 的完整语义导入不在本次渲染修复范围。
- 自包含回归：`test/text-autosize.test.mjs` 以两行 ×1.2 行高加文本框块占位给出最大字号 13 的独立期望（文本视窗仍为16），覆盖实际 Lua 更新、开关/下限、尺寸、滚动、宽度、中文、换行、投影隔离、PNG 和真实 Pixi 对象；`test/gia-observed-fields.test.mjs` 固定新版原生观察字节，防止套用旧字段号。浏览器字号增量验证合并到 `web/test/local-font.test.mjs`，共用真实字体加载、编辑文字 span 和 WebGL 渲染链路，避免维护第二套临时服务器与打包器。测试属于 observed / simulator，不增加真机渲染证据。
- 本地验证：Windows / Node 22.23.2，`pnpm install --frozen-lockfile`、`pnpm test`（353 pass、9 环境相关 skip、0 fail）及 `pnpm build`（Web/MCP/DSH）通过；随后补充“仅修改自适应/最小字号的非当前资产也须进入 GIA 资产包”回归，字号定向测试 6/6 通过。Edge headless / SwiftShader 浏览器用例单独启用后 1/1 通过。运行中的旧宿主需重启并刷新页面。

### #19 选取字号占位模型（2026-10-18）

用户要求选取 [PR #19](https://github.com/1475505/miliastra-beyond-simulator/pull/19) 中的字号像素占位与自适应部分。来源为作者 `a85dbd1` 的测量报告：字号16/高26放不下一行、16/28可放一行、16/46放不下两行、16/47可放两行、20/56放不下两行、20/57可放两行。报告称 PC UI 缩放1.2，具体客户端版本及原始工程/截图未在本轮取得；`evidence_source=provided_unverified`、运行端 `device`、`device_status=pending`。本文将其作为用户采纳的模拟器拟合模型，不宣布为官方跨字体契约。

- 文本框排版需求：`requiredHeight = 行数 × 字号 × 1.2 + 字号 × 0.25 + 4`。空文本不占高度；`contentHeight` 仍仅是行块高度，`blockInset` 是容纳判定余量，不猜测它如何分配为上下 padding。
- 文本视窗不加该余量，维持自身滚动和可见行策略。未采用 PR 的全局10px字号下限、文本框/视窗共用隐藏门槛、滚动边缘整行跳隐；也不将其两套渲染端裁行逻辑复制进来。
- 宽度用 #20 加载的实际字体 `measureText` 测量，自动换行也参与每个候选字号的高度检查。自适应以二分搜索挑能完整容纳的最大整数字号，低于配置最小字号仍放不下时停在最小字号。Lua/JSON 中请求字号不变。
- 例如160×40、两行、配置40、最小10：字号13需要38.45 UI像素，字号14需要41.1，故选择13。宽度/字号的单位为缩放前画布本地像素；实际屏幕像素随后受画布缩放和父级变换影响，字形着色像素范围还取决于字体，不能把 fontSize 当作每个字的固定宽高。
- 精简验证沿用现有 `text-autosize`、`local-font` 和浏览器字体用例，只加一组独立边界表，避免维护 PR 中重复常量/公式断言及另一套浏览器排版链路。
- 选取版独立整合验证（基于 `8c81030`）：冻结锁文件安装、根 `pnpm test` 通过（360 pass、10 环境相关 skip、0 fail）；Edge headless 的字体/字号与键位浏览器验证3/3，Web/DSH/MCP构建通过。此为 `observed / simulator`，不增加原始真机证据。

### 文本框整行可见性（#22 C，2026-10-20）

[#22 C](https://github.com/1475505/miliastra-beyond-simulator/issues/22) 再次报告“模拟器有字、真机无字”。维护者要求摘取相关 PR 的适用测试修复；对应的缺字/裁行报告实际位于 [#19 原始提交 `a85dbd1`](https://github.com/1475505/miliastra-beyond-simulator/blob/a85dbd1747a4eed159056c04c049ab30b5cbf269/studio/test/textbox-min-height.test.mjs)，#15 的8项测试主要针对字号收缩和下限。此前只将占位用于自适应选字号，固定字号或达到最小字号后仍按矩形裁切字形，因此同一高度可能显示真机报告中不绘制的文字。

- **采纳规则**：完成字体测量、换行与自适应后，文本框保留从首行开始能完整容纳的最长前缀。等字号时为 `min(实际行数, max(0, floor((框高 - (0.25×最终字号 + 4)) / (1.2×最终字号))))`；边界容许浮点误差。一行也放不下时文字和描边都不绘制，底色仍绘制。先裁行再对齐保留的行块，不把后三行反向显示出来。
- **共享结果**：`play/text-layout.js` 输出 `visibleLineCount`、`visibleContentHeight`；原有 `lines/contentHeight/requiredHeight/fits` 保留全文排版信息。DOM 编辑预览、编辑/试玩 PNG、扁平 paint、Pixi 共用结果。字号、文本、框大小变化重算，Lua `text/fontSize`、控件显隐、JSON/GIA 均不被裁行结果覆盖。外部缩放/旋转在本地容纳判定之后应用。
- **范围**：只摘取文本框完整行的容纳行为。没有引入全局10px字号下限或“字号<16就隐藏”；文本视窗保留完整内容、连续滚动与边缘裁切。上一节“只用于字号拟合”的范围由本节扩展，文本视窗策略不变。
- **证据边界**：作者报告的 PC/UI缩放1.2 条件、字号10/16/20/24/40/60边界表仍为 `provided_unverified / device`、`device_status=pending`，具体客户端版本、字体和原始卡片待补。本轮最小模拟器观察：字号16/框高26，旧版 `fits=false` 仍有字形，修复后只有底色；高28恢复一行、高47显示两行。不能据此关闭 #22 原工程的所有缺字原因。
- **长期回归**：合并进已有 `test/text-autosize.test.mjs`，保留独立边界、PNG底色/描边及保留行块对齐、编辑预览文本、Lua大小/字号增量；`web/test/local-font.test.mjs` 保留自适应切换时GPU旧字形清除和恢复。完整测量扫描、重复对齐组合和浏览器逐高度行带扫描已验收后删除，不长期维护第二套测试夹具。
- **验证**：Windows / Node 22.23.2 / Pixi 8.20.0；仅含本修复的独立工作树冻结锁文件安装、全仓 `pnpm test` 为388通过、13环境相关跳过、0失败，Web/DSH构建通过。保留的Edge headless + SwiftShader字体/裁行浏览器用例2/2通过。结果为 `observed / simulator`；旧宿主需重启并刷新页面，不新增真机通过结论。

## X/Y 旋转投影（2026-10-12）

右侧「变换」可编辑旋转 X/Y/Z，MCP/Controller `set` 支持 `rotationX`、`rotationY`、`rotationZ`，沿用四平台同步开关。JSON 保留三轴；GIA `RectTransform.field508` 的 float field 1/2/3 对应 X/Y/Z，导入导出均保留，零分量继续省略、零向量保留空 message。Lua 方法、字段与 Tween 更新共同进入同一变换链。

单轴依据是 ROTXY-20261011-v2 的 PC 真机截图和 126 条采样（完整知识工作区 `knowledge/fact.md` / `probes/image-rotation-xy-20261011/device-20261011.md`）：矩形图片 X 沿高度压缩/翻面，Y 沿宽度压缩/翻面；90° 侧立无面、120/180° 背面可见，子角标继承，GIA/方法/字段一致。实际客户端版本未提供；不将生成包的 7.1.0 当客户端版本。

父子组合依据是 2026-11-21 的 IMGGEOM PC 回传（完整知识工作区 `probes/image-transform-type/device-20261121.md`，客户端版本未知，截图原件待补）。相对 100×42 的基准矩形，父子 Y `+45°/+45°` 侧立，`+45°/−45°` 恢复为原宽；反向组父 `localScaleZ=2` 后约为 1.5 倍宽。局部布局尺寸仍是 100×42。

- **组合策略**：`ui/layout.js` 先解算未变换的锚点和尺寸，在各自轴心应用局部 XYZ 缩放与 Z-X-Y 欧拉旋转（`Ry * Rx * Rz`），保留深度合成父子后再正交投影。参考 `ugc-tool` `7bdf307` 的主动画画布；通用混合轴顺序仍是模拟器策略。保留背面镜像，不做透视、深度排序或深度平面裁切；层序不变。Z 正角按屏幕顺时针（`0.8` 节实机对齐），因此投影矩阵的 b/c 与上游逆时针参考互为镜像。
- DOM 编辑器、编辑 PNG、试玩 PNG/扁平 paint、Pixi WebGL 使用同一投影策略。填充、切片仍在控件本地绘制；遮罩和视窗按自身投影裁切。选择和命中使用各自的投影矩形：侧立的面本身不命中，未裁切的布局父级不拦下转回正面的子控件。这些是模拟器规则，不是 IMGGEOM 对真机命中或裁切的验证。
- 场景线格式：普通二维分支的 `matrix` 仍相对父级中心；X/Y 倾转分支额外发送 `projectedMatrix`（在最近二维祖先或画布坐标中的面），渲染时只变换各自的面和遮罩，父子树仍管理裁切与层序。祖先的深度变化即使没改变自身投影，也会更新投影改变的后代。
- 回归：`test/rotation-xy.test.mjs` 覆盖 R0–R3 宽度、侧立／翻面、父字段／方法／Tween 的增量、轴心与选择；`web/test/image-mask-browser.test.mjs` 检查 WebGL 像素、遮罩、视窗与扁平回退；`test/gia-observed-fields.test.mjs` 验证独立 wire 字节。测试不读取外部探针文件。

构建 `pnpm build` 后，重启旧 Web/MCP/DSH 宿主并刷新页面才能加载新实现。上述实现与回归属于 `observed / simulator`；只将真机已覆盖的单轴图片行为标为 `device_status=passed`。

功能完成时的本地检查：Windows / Node 22.23.2，`pnpm install --frozen-lockfile`、全仓 `pnpm test`（332 pass、9 环境相关 skip、0 fail）与 Web/MCP/DSH 构建通过；新增浏览器用例另用 Edge headless / SwiftShader 执行 1/1 通过。2026-10-12 发版清理前再次用 Edge 验收三轴显示、索引批量校准及两条 Lua 同步路径，4/4 通过，再删除一次性浏览器脚本。外部原始 ROTXY2 GIA 用独立复核脚本导入→导出→运行，126 次三轴采样与真机转录一致，原包与源码哈希不变；该外部复核不作为仓库测试依赖。

<a id="基础矩形遮罩"></a>
## 图片遮罩与羽化

MASK v1 的 PC 真机回传确认：`enableMask` 裁切图片的后代，不裁切兄弟；`imageColor` alpha=0 不取消遮罩。像素羽化从对应两边向内衰减，羽化宽度 0 仍是硬边。真机两组软边并非逐像素相同：不透明遮罩组有较亮条带，具体合成过程未确认，详见完整工作区 `knowledge/fact.md` 的 MASK v1 条目。

按用户采用的 [Miliastra-image-editor-webui `103025f`](https://github.com/1475505/Miliastra-image-editor-webui/tree/103025f) `frontend/src/maskShapes.ts` / `maskPreview.ts` 对齐预览规则（[#25](https://github.com/1475505/miliastra-beyond-simulator/issues/25)）：

- **取形**：100001–100006 使用矩形、椭圆、三角、四角星、五角星、圆环代理。圆环内半轴为外半轴的80%，图片本体与遮罩采用同一几何；宽高分别缩放。白名单静态／Prefab 图片取素材原始 alpha，保留孔洞、半透明和留白，按 Basic／Stretch 先缩放或切片。图片着色与着色 alpha 不改变遮罩；进度填充仍只裁图片本体。
- **羽化**：矩形沿四边线性向内；其它轮廓沿启用的 X/Y 轴双向扫描到透明像素，孔洞同样算边缘，覆盖率取原 alpha 与各轴渐变的最小值。Pixel 使用 `softEdgeWidthX/Y`；Percentage 使用 `轴尺寸 × (1-clamp(range,0,100)/100)/2`，其中 range 对应 `horizontalSoftRange/verticalSoftRange`。100为硬边、0为从两边渐变到中心；非当前模式的字段仍保留，不回写保存值。
- **反转与合成**：先计算取形和羽化，再以 `1-alpha` 反转。反转只在遮罩自身矩形内取补集（`3b60f6a`），框外仍裁掉；硬边矩形反转在缩略图上整块为空，等于不显示后代。按遮罩身份先合成整组（包括图片自身），应用一次覆盖率；兄弟独立、嵌套逐层相乘。零尺寸正向为空覆盖。
- **资源与边界**：轮廓栅格最长边1536（另加透明边界），局部羽化纹理有界；缺失／加载中的素材取空覆盖。异步加载及显式刷新会重绘静态场景，迟到结果不覆盖新来源／ID；Host 的 `assetWarnings` 与图片预览继续报告加载失败。点击命中仍按原布局矩形。

证据：2026-11-12 Windows / Node22 / Canvas0.1.100 / Pixi8.20 / Edge；参考源码为 `documented / simulator`，自动回归为 `observed / simulator / device_status=not_required`。除上方 MASK v1 已测的矩形条件外，非矩形轮廓、Percentage、反转、嵌套及精确软边合成仍 `device_status=pending`；对齐外部预览不等于千星真机通过。

- PNG 与 Pixi 的树形及扁平回退使用相同分组边界，重叠子图不会叠加同一个遮罩的覆盖率；独立兄弟遮罩即使几何相同也分别合成。
- PNG 正向与反向都分配与遮罩相交的包围盒图层，按组读回合成，逆矩阵与轮廓采样器在像素循环外计算，避免每个小蒙版分配整屏图层。1600×900、100 个 10×10 图元的一次本机截图从约 29.5 秒降至约 0.08 秒（非跨设备性能承诺）。
- Pixi 外层保留视窗裁切，内层执行图片遮罩；两者独立更新和释放。矩形硬边使用 Graphics，轮廓／羽化／反向使用自有 alpha Sprite；反向由整组合成执行，纹理保持正向覆盖率。相同栅格尺寸更新复用纹理，删除时释放；不销毁共享素材纹理。
- 实现：`play/image-mask.js` 保存描述、采样与分组；`play/image-mask-raster.js` 绘制轮廓和扫描羽化；`assets/primitives.js` 共用代理几何。Lua 图片／反转／范围字段进入 `session.js` 的场景增量，扁平回退保留遮罩素材身份。动效平面也使用同一覆盖率。
- 回归入口：`test/image-mask.test.mjs` 使用独立几何和手算像素期望，覆盖六种形状、孔洞、半透明、切片、反转外部区域、范围公式、重叠/嵌套/兄弟/零尺寸/旋转/高 DI、Lua 增量与资源回收；`web/test/image-mask-browser.test.mjs` 核对真实 WebGL、PNG、编辑DOM、扁平回退、异步素材刷新及纹理复用。动效组合见 `web/test/ui-vfx.test.mjs`。浏览器用例通过 `QXQY_BROWSER` 启用。

上述渲染一致性与性能检查为 `observed / simulator`，`device_status=not_required`；不升级为真机精确羽化曲线或合成顺序已还原。

验证环境：Windows / Node 22.23.2 / Pixi 8.20.0 / `@napi-rs/canvas` 0.1.100。锁定依赖安装和 Web/MCP/DSH 构建成功；全仓测试 938 通过、40 环境相关跳过、0 失败。

### 编辑画布遮罩与羽化（2026-10-20）

此前编辑页只能配置遮罩参数，DOM画布及编辑器PNG仍平铺所有控件。现 `ui/inspector.js` 为编辑盒附加祖先遮罩链与层级可见性，复用试玩的 `imageMaskSpec/groupMaskedPaint`；透明图片的遮罩、子孙裁切、嵌套、零尺寸和投影随布局一起更新。

- `editor-ui/mask-preview.js` 将同一遮罩下的DOM内容分组合成，再应用一次alpha遮罩；复用 `paintMaskCanvas` 的轮廓与羽化，局部栅格单边上限2048。反转已烘进纹理，硬边矩形反转不渲染；遮罩图像经完整仿射矩阵映射到画布，控件沿用DOM文字/图片预览；修改图片、类型、范围、反转、羽化或变换，以及素材加载／刷新完成后直接更新。
- 编辑器PNG复用试玩的裁剪包围盒分组合成。DOM选框/控制点与PNG选框最后单独绘制，不参与羽化，不因选中控件而把其图像提升层序。隐藏祖先或左树关闭画布可见性时，其后代不显示；遮罩范围外仍可通过控件树选取，编辑点击继续按布局矩形判断。
- 支持边界沿用上节：轮廓取形、与羽化、反转同属试玩策略；编辑预览仍不执行Lua，不证明真机像素一致。
- 自包含关键回归扩充原有 `test/image-mask.test.mjs`、`web/test/image-mask-browser.test.mjs`，共用 `fixtures/image-mask.mjs`。PNG保留独立像素、祖先链、零宽/旋转和选框回归；浏览器用一个嵌套夹具核验实际分组合成、实时检视器提交、编辑选框及树可见性。重复的浏览器硬边/关闭/零宽/旋转逐项验收及整份存档切换已验证后清理。来源为 `observed / simulator`，`device_status=not_required`（编辑预览接通）；沿用的真机保真边界不升级。
- 提交验证：Windows / Node 22.23.2 / Edge headless + SwiftShader。仅含本变更的独立工作树冻结锁文件安装、全仓 `pnpm test` 为389通过、14环境相关跳过、0失败，Web/DSH构建通过；精简后的遮罩浏览器用例2/2通过。重启旧宿主并刷新页面后生效。

## 基础滚动（2026-10-02）

### 使用

- **文本视窗**：在检视器填写超过视窗高度的文本，开启“允许滚动交互”，进入试玩后直接滚轮或拖动。隐藏滚动条仍可滚动。文本变短、字号或尺寸变化会重新测量并限制偏移。
- **网格视窗**：配置“列表项模板索引”、尺寸/间距/排列，在运行脚本中调用 `RefreshItems(itemCount, callback)`。编辑器“预览数量”不自动生成运行条目。只有 `RefreshItems` 管理的模板项随列表移动和裁切；静态子控件保持原位。
- **试玩滚轮**：鼠标停在纵向视窗或其列表按钮上，向上拨显示后面的行／项，向下拨显示前面的行／项。选在列表中段对照，可避开首尾限位。
- **工具/回放**：沿用 `pointer`，新增 `type: "wheel"`，传 `x/y/deltaX/deltaY`。例如 `{"type":"wheel","x":600,"y":450,"deltaY":48}`。这里是转换后的画布增量：正 `deltaY` 往后滚动。浏览器只在输入时反转 DOM `deltaY`，已有录制按原值回放；横向列表优先使用 `deltaX`，没有横向量时使用 `deltaY`。`type: "cancel"` 结束当前指针事务，不产生点击。
- 滚轮上下方向依据用户对旧版「模拟器和真机相反」的反馈调整（`provided_unverified / device / pending`）；真机的系统滚动设置、每格距离未核实。
- 编辑视图保持静态布局；滚动在试玩生效。运行偏移保存在各玩家的运行时控件上，停止/重开复位，不写回 Authoring JSON。

### 明确采用的模拟器策略

这些细节由本次“先基本可用”的需求授权，不宣称为官方行为：

1. 单活动鼠标/触点，无惯性、弹性或手柄滚动；`interactable=false` 禁止原生滚动；网格还检查 `raycastTarget`。滚动命中遵循当前显示树，遮挡在上的可交互控件不会把滚轮传给无亲缘关系的下层视窗。嵌套视窗取命中链中最近的可滚动祖先，不做到边缘后继续传递。
2. 滚动条为简单 8px 轨道、最短 18px 滑块；点击轨道把滑块中心定位到指针，拖动按轨道有效行程换算。浏览器像素/行/页滚轮单位转为画布单位，行按 16 CSS px、页按一视口。内容拖动按控件本地变换换算。
3. 文本在宿主端用本机字体测量、按字符换行，行高 `fontSize × 1.2`；溢出时从顶部开始滚动，内容不溢出时遵循垂直对齐。PNG/Pixi 使用同一份分行和偏移；Pixi 只绘制可见行附近的文字，避免长文本生成超大纹理。字体栅格仍可能不同。
4. 网格项索引 **0 起始**，非本列表项返回 `-1`；`scrollProgress` 限制在 `[0,1]`，0 为顶部/左侧，1 为底部/右侧。`ScrollToItemAt` 的 Top/Center/Bottom 在横向对应左/中/右。
5. 纵向按行填充，横向按列填充；AutoWrap 根据交叉轴空间计算项数；Fixed 使用 `layoutConstraintFixedCount`，最小 1。`padding1X/Y` 暂解释为左/上，`padding2X/Y` 为右/下；cell 最小 1，间距/边距最小 0。这一边距映射尚无真机证据。
6. `RefreshItems` 同步为全部项调用 `(control,index)` 回调，同模板项按索引复用，减少数量时销毁尾项，更换模板后重建；新项激活，模板脚本沿用已有实例化生命周期。没有可见区虚拟化，最多 2000 项；递归刷新同一网格、无效数量/模板明确报错。同步回调完成后释放自身引用。
7. 滚动过程中不额外触发列表项 Click；拖动由内建滚动消费，不同时派发列表项 Drag。滑块盖在列表项之上，输入和显示使用同一视窗裁切。

### API 依据与证据

- API 来源：完整知识工作区 `knowledge/guide/Lua客户端UI脚本API.md`，SHA256 `4A43F93F2B322BE8336FF33D9CB07B3BC3A8D4C8A931A45D18F90E4E64941BAB`，本地快照，未本轮在线核验。`ClientUITextWindowControl` 的 `interactable/showScrollBar`、网格字段及七个方法、`ScrollDirection/ScrollLayoutConstraint/ScrollAlignType` 为 documented / official_document；范围、索引起点、间距向量方向等未明之处见上方策略。
- 支持清单来自源码核对：Runtime `scene.js/runtime.js`、`studio/play/compile.js/session.js/pixi-renderer.js`、`studio/host-png.js`、`studio/ui/inspector.js`、`studio/gia/codec.js`；属于 observed / simulator，`device_status=not_required`（本次只验模拟器可用性）。官方还原程度未作验证。
- 修复前最小复现：160×80 文本视窗、字号 20、40 行文字、交互与滚动条均开启，按下→拖动 35→松开，命中/拖拽状态成立但 paint 与 PNG 完全不变；网格七方法直接抛 `not implemented`。当前相同输入改变内容偏移与画面。
- 自动回归：`studio/test/scroll.test.mjs` 使用手写几何期望（10 行 ×24 行高 −80=160 溢出、拖动 35=偏移 35；两列网格 5×30−80=70），覆盖边界、遮挡/缩放、显隐/禁用、取消、文本重排、Lua 回调/复用/定位/Tween/释放、PNG 与树形/扁平 Pixi 裁切、滚轮录制回放。`browser-session.test.mjs` 检查滚轮单位换算、多指过滤和取消；`gia-loss-warnings.test.mjs` 检查新增字段 JSON 往返和 GIA 损失提示。
- 浏览器证据：`web/test/scroll-browser.test.mjs`，Windows / Node 22.23.2 / Edge headless / SwiftShader / Pixi 8.20.0；真实浏览器鼠标滚轮、鼠标拖拽、滚动条点击、模拟触摸输入均到达 Worker 并移动两类视窗；GPU 截图检查网格内部固定色像素和视窗外裁切。单独设置 `QXQY_BROWSER` 后 2/2 通过；全仓默认测试会跳过需浏览器环境变量的用例。
- 最终检查：`pnpm install --frozen-lockfile`、`pnpm build` 成功（Web/MCP/DSH 三端）；根 `pnpm test` 279 项通过、5 项按环境跳过、0 失败；滚动浏览器用例随后单独启用 Edge 运行 2/2 通过。`git diff --check` 无差异格式错误。
- GIA：此次开放的视窗交互/滚动条、列表模板、方向/排列字段只保证 JSON/Lua。未核实 wire 映射不猜写；导出有对应改动时返回明确提示。已有已知尺寸/间距与文本字段继续沿用原编解码。

### 实现入口

| 路径 | 职责 |
|---|---|
| `client/lua-runtime/src/grid.js`、`scene.js`、`runtime.js` | 网格 API、条目生命周期、布局/进度与 Lua 参数桥接 |
| `studio/play/scroll.js`、`scroll-geometry.js` | 文本测量、滚动条和裁切几何 |
| `studio/play/session.js` | 输入仲裁、运行偏移、scene/paint、命中 |
| `studio/play/browser-session.js` | 滚轮/指针/取消与 CSS→画布坐标 |
| `studio/play/pixi-renderer.js`、`studio/host-png.js` | 内容偏移、滚动条和视窗裁切 |
| `studio/host/worker.js`、`studio/autotest/` | 输入透传、录制与确定性回放 |

源码更新后运行 `pnpm build`，并重启加载旧代码的 Web/MCP/Harness 宿主；已有浏览器页需刷新、重新开始试玩。只构建不会替运行中的进程重新加载模块。
