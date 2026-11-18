# 模块 E 复查（设置抽屉、皮肤与导入）：集成分支 `2c308a56`

复查人：审计员 E（2026-11-19）。原始发现见 `.scratch/rebuild/audit-2026-11-16/findings.md` 的 E 节；修复票 118、123，后续 124、206、230、239 也改过这一块。

**结论先说**：
- 17 条原发现里，16 条已修，1 条部分修好（E-02）。没有未修的，也没有只靠裁定保留的。
- 新发现 5 条：中 3 条，低 2 条。最要紧的是 N1：设置抽屉里按 Tab 到「语言」下拉框就卡住，往下再也到不了；按 Shift+Tab 则卡在侧栏「通用」上。
- E-02 的残余落在票 230 的裁定范围内：首次光栅与 GPU 任务，leader 裁定不做。但实测比裁定时设想的大：裁定写的是约 40–60 ms，实测是一帧 83–133 ms。第一次关闭抽屉同样有一帧 100–133 ms。要不要重新裁定，请 leader 定。

## 方法

- 远端 RTX 4090 D、60 Hz，标签 `recheck-E-1`、`recheck-E-2`（`--repeat-each=3`）、`recheck-E-3`。
  - 临时分支 `tmp/recheck-E-1` 只在 `2c308a56` 上加了审计 spec，提交依次是 `0132122f`、`9bf50f47`、`9003bc50`。
  - 复查完分支已删，spec 副本在 `<repo>/.tmp/recheck-2026-11-19/E/method/`。
- 远端 6 个槽位是与其他审计员并行跑的，帧间隔受负载影响。所以流畅度结论都取同一页内成对的读数：第一次打开对第二次打开、首跳对再跳，或取 ×3 的一致性。
- 复现步骤沿用原审计：1280×720，主菜单。原来的路径是直接在 Initial 态点工具栏；118 之后 Initial 态工具栏是收起的，所以改成先点 logo 进 TopLevel，再点工具栏「设置」。
- 采样方式：页内 rAF 逐帧读 `getBoundingClientRect`、计算样式和 `scrollTop`，同时用 PerformanceObserver 抓 longtask 与 long-animation-frame。
- 截图：元件级，DPR 2，三个视口（1280×720、1920×1080、1024×768）。en、ja 两种语言另截了一组，DPR 1。所有 PNG 都逐张看过。
- 证据目录（都在本机，未入库）：
  - `<repo>/.tmp/recheck-2026-11-19/E/r1/`：第一轮，`R-*.json` 加 `shots/`
  - `<repo>/.tmp/recheck-2026-11-19/E/r2/`：第二轮，`R2-*.json` 加 `shots/`
  - `<repo>/.tmp/recheck-2026-11-19/E/r3/R3-tab.json`：Tab 遍历

## 1. 复核表

| 编号 | 标题 | 状态 | 证据 | 说明 |
|---|---|---|---|---|
| E-01 | 关后 300 ms 内重开：从收起处重播、键盘失效、没有音效 | 已修 | `r1/R-reopen.json` | Esc 后 150 ms 再点「设置」：点击那一刻 x=−477.3，之后只往右走，没有再跳回 −534.4。焦点落在 `settings-search`；键入 `xyz` 能进搜索框；第一下 Esc 清词，第二下 Esc 关闭。音效依次是 pop-out、pop-in、pop-out，成对出现。 |
| E-02 | 打开设置的头 100 ms 有一次 70–170 ms 的长任务，抽屉起步一顿 | 部分 | `r1/R-drawer.json`、`r2/R2-idle1500-{0,1,2}.json`、`r2/R2-idle0-{0,1,2}.json` | 好转的部分：点击任务里已经没有 longtask（原来 70–170 ms），第一帧位移从约 108 ms 提前到 31–53 ms，第二次起的打开 max 16.8 ms，没有一帧超过 25 ms。没修完的部分：每个新页面第一次打开，滑入途中仍有一帧 83–133 ms，出现在点击后 66–150 ms，5/5 次都有；对应的 LoAF 82–131 ms，没有脚本，耗在渲染阶段。第一次关闭也有一帧 100–133 ms。票 230 关票语：「剩余是首次光栅与 GPU 任务（约 40–60 ms）……leader 裁定不做（官方首次绘制同样要付）」。实测超出这个 40–60 ms 的前提。 |
| E-03 | 打开到一半按 Esc 先跳到全开 | 已修 | `r1/R-reopen.json`（escMid120 / escMid250） | 点击后 120 ms 按 Esc：按下时 x=−93.5，之后每帧都 ≤ −121.2，单调收回。250 ms 按 Esc：−16.4 之后每帧都 ≤ −17.7。透明度同样只降不升。 |
| E-04 | 搜索框有字时 Esc 直接关掉设置 | 已修 | `r1/R-edges.json`（e04） | 键入「音量」后按 Esc：抽屉仍开着，搜索词变空。再按一次 Esc 才关闭。 |
| E-05 | 点抽屉外的暗区不关 | 已修 | `r1/R-edges.json`（e05） | 点 (1000, 400) 抽屉就关了。这一下没有漏到下面的主菜单：主菜单 stage 保持 topLevel。 |
| E-06 | 通知卡片没有进场、退场、补位动画 | 已修 | `r1/R-import.json`、`r1/shots/import-card-*.png` | 进场：x 从 1259 滑到 1025，约等于卡宽（OutQuint）；透明度 0→0.92，约 183 ms 内线性上升。补位：原有卡片约 180 ms 内从 59 下移到 144。× 关闭（甩出）：卡片约 0.36 px/ms 向左、在重力下坠落，约 700 ms 内淡出；下面的卡连续上移，没有一帧跳变。左键点卡片：约 100 ms 淡出。到期转入托盘：右移 375（=400·s1），淡出约 600 ms。 |
| E-07 | 删皮肤确认框瞬间出现、瞬间消失 | 已修 | `r1/R-controls.json`（dialog）、`r1/shots/skin-delete-dialog.png` | 打开：内容宽 328 → 490（过冲）→ 469，透明度约 500 ms 内 0→1；圆环 13 → 94。关闭：约 500 ms 收缩并淡出，第 520 ms 撤掉。 |
| E-08 | 搜索框跟着内容滚走；在下面打字跳回顶部 | 已修 | `r1/R-nav.json`、`r1/shots/1920x1080-full-bottom.png` | 跳到各分区后，搜索条顶边与内容列顶边相距 0（吸顶）。在 scrollTop 4229 处键入「a」后是 4149：搜索过滤改了内容高度，但没有跳回 0。 |
| E-09 | 侧栏不标当前分区，悬停没有反馈 | 已修 | `r1/R-nav.json`（e09）、`r1/shots/1920x1080-full-bottom.png` | 当前分区 `aria-current=location`，文字白色，竖条不透明度 1。悬停项背景层 0.1。非当前分区盖 0.8 的暗层，当前分区 0。 |
| E-10 | 控件混用两套样式，左右对不齐 | 已修 | `r1/shots/1280x720-view-*.png`、`ctl-*.png`、`r1/R-geo-*.json` | 开关、滑条、偏移、下拉都换成了 Form 卡片：标题和数值在左，滑条占右半。三个视口里每个条目的左右边缘各只有一个值，例如 1280 下是 171–514。开关的样式与官方 `SwitchButton.cs` 一致：关是描边胶囊、宽 0.75，开是实心，两者都没有滑块圆点。 |
| E-11 | 键名显示成机器名 | 已修 | `r1/R-controls.json`、`r1/shots/subpanel-full.png`、`subpanel-global.png` | 规则集：Z / M1 / X / M2。全局：Up、Down、Space、Enter、NumpadEnter、Esc、M4、Alt-Home、Ctrl-T、Ctrl-Shift-R/E/T、F10，空槽显示 (none) 的译文。 |
| E-12 | 「关闭」是浏览器原生灰按钮，没有副标题 | 已修 | `r1/R-geo-*.json`、`r1/shots/header-close-hover-1280.png` | 标题 37.5 px（=40·s1），副标题 16.875 px（=18·s1）。「关闭」是站内样式按钮，悬停有反馈。保留这个按钮是 123 报告写明的偏离（官方页头没有它），不在票面上。 |
| E-13 | 点侧栏跳分区用浏览器原生平滑滚动，跳到后贴边 | 已修 | `r1/R-nav.json`、`r2/R2-nav-*.json` | 改成了指数衰减：起动 32–50 ms，走完 90% 用 248–303 ms（官方理论值 230 ms）。没有长帧的几段，曲线误差 0.003–0.008。分区顶落在搜索条下方 10% 可视高度处：111.4 = 47.75 + 0.1×635。音频、皮肤两次首跳误差偏大，原因是渲染长帧，记为新发现 N2。 |
| E-14 | 关掉再开，滚动位置和搜索词清空 | 已修 | `r1/R-edges.json`（e14） | 滚动位置 3950 → 3950 保留，搜索词「zz」保留。 |
| E-15 | Tab 够不到两个外链 | 已修 | `r1/R-controls.json`（tabs）、`r3/R3-tab.json` | 从搜索框按 Tab 依次经过：运行设置向导 → 了解更多 → 反馈问题 → 语言。到了语言之后就卡住，见 N1。 |
| E-16 | 导入通知文案生硬 | 已修 | `r1/R-import.json`、`r1/shots/import-card-ongoing.png`、`import-card-error.png` | 进行中：「正在导入谱面：准备中…」。完成：「导入完成：05b-agent - Recheck E Held Map (05b-agent)，点击查看」。点完成卡会跳到选歌页。 |
| E-17 | 皮肤导入是原生文件框 | 已修 | `r1/shots/skin-builtin.png`、`skin-imported.png`、`r1/R-controls.json` | 现在是站内「选择文件」按钮加一行状态。导入前状态行写「还没有导入皮肤」，导入后写「已导入「39c-manage Fixture Skin [a-really-long-…]」」。 |

## 2. 新发现

### E-N1（中 · input · 已证实）设置抽屉里 Tab 到「语言」下拉框就卡住，往下的控件全够不到；Shift+Tab 卡在侧栏「通用」

- **位置**：
  - `src/settings/SettingsScreen.svelte:796-816`（`onDrawerKeydown`）：先调 `preventDefault()`，再对 `items[next]` 调 `.focus()`。
  - `src/settings/drawerFocus.ts:30-32`（`focusableWithin`）：只排除 `[hidden]` 子树，不排除 `inert` 子树。
  - `src/settings/RevertToDefaultButton.svelte:205`：值在缺省时，「恢复默认」按钮所在的槽位是 `inert={!target.shown}`。
- **官方**：osu-framework 没有通用的 Tab 焦点导航，官方没有对应物，同 E-15。判据用的是本仓自己的焦点循环的设计意图（`drawerFocus.ts:1-6`，32c）：Tab / Shift+Tab 要在抽屉里循环。
- **实测**（远端，`2c308a56`）：
  - 焦点在搜索框时连按 Tab 20 次：前 3 次依次到设置向导、了解更多、反馈问题，第 4 次到语言下拉，之后 17 次都停在 `settings-language-select`。
  - 从搜索框连按 Shift+Tab 20 次：依次到关闭、侧栏图形……侧栏通用，之后 11 次都停在 `settings-nav-general`，没有绕回最后一项。
  - 原因（读码推断）：循环列表里排在「语言」后面的，是这一项处于 inert 槽位里的恢复默认按钮。`focus()` 对它静默无效，而 Tab 的默认行为已经被 `preventDefault` 吞掉，焦点原地不动。Shift+Tab 绕回列表末尾时，末尾同样是一个 inert 的恢复默认按钮，所以也卡住。
  - E-15 的修复（加 `a[href]`）让焦点能走到语言下拉，于是这个陷阱暴露出来。原审计只按了 2 次 Tab，123 的 L 用例只断言「列表里包含两个外链」，都没测到。
- **复现**：1280×720。打开设置，焦点在搜索框，连按 Tab 6 次以上；或连按 Shift+Tab 10 次以上。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/E/r3/R3-tab.json`、`<repo>/.tmp/recheck-2026-11-19/E/r1/R-controls.json`（tabs）、`<repo>/.tmp/recheck-2026-11-19/E/r3/shots/r3-after-20-tabs.png`

### E-N2（中 · animation-smoothness · 已证实）每次会话第一次从侧栏跳到「音频」「皮肤」，滚动途中卡一帧 67–100 ms

- **位置**：设置侧栏跳转，`src/settings/SettingsScreen.svelte` 的 `scrollToSection`，走的是 rAF 指数衰减。曲线本身正确，长帧出在渲染阶段：抽屉收起时是 `content-visibility: hidden`（206），预热只布局、光栅了第一屏（230），远处分区第一次被滚进视野时才光栅。
- **官方**：`osu-framework osu.Framework/Graphics/Containers/ScrollContainer.cs:555` 按每帧指数衰减平滑追目标；`osu.Game/Overlays/SettingsPanel.cs:181-185`：分区只加载一次，之后滚动不再付加载的代价。
- **实测**：
  - 远端 3/3 次，外加第一轮 1 次。点「音频」（3950 px）：+81~83 ms 处一帧 67–100 ms，后面还有 33–50 ms 的帧。接着点「皮肤」：+185 ms 处一帧 83–100 ms。对应 LoAF 82–96 ms，没有脚本。
  - 同一页里接下来跳「游玩」「输入」，max 16.8 ms，没有一帧超过 25 ms。
  - 123 关票报告记的侧栏跳转帧间隔是 max 16.8 ms（改前、改后都是），所以这是 123 之后（206 / 230 一线）引入的回退。
  - 它把首跳的曲线误差拉到 0.076–0.134；没有长帧的几段误差是 0.003–0.008。
- **复现**：1280×720，新开页面，进主菜单 TopLevel 后打开设置，点侧栏「音频」，再点「皮肤」。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/E/r2/R2-nav-{0,1,2}.json`（`clicks[].samples` 与 `loafs`）、`<repo>/.tmp/recheck-2026-11-19/E/r1/R-nav.json`

### E-N3（中 · ui-detail / animation-timing · 已证实）改键冲突提示是屏幕中央的模态框，盖在抽屉边缘和冲突行上；没有绑定预览，「应用新绑定」不是危险色，出现与消失都是瞬间完成

- **位置**：`src/settings/KeybindsPanel.svelte:429-452`（`{#if conflictDialog}`，没有过渡）、`:628-650`（`.conflict-dialog-backdrop`、`.conflict-dialog` 的样式）。
- **官方**：
  - `osu.Game/Overlays/Settings/Sections/Input/KeyBindingRow.ConflictResolution.cs:17-30`：`KeyBindingRow` 实现 `IHasPopover`，`ShowPopover()` 弹出的弹层锚在出冲突的那一行上。
  - `KeyBindingConflictPopover.cs:49-103`：宽 250；内容依次是说明文字、两条 `ConflictingKeyBindingPreview`（已有绑定与新绑定、选中与不选中时各是什么组合）、两个各占 0.48 宽的按钮，其中「应用新绑定」用 `DangerousButtonColour`；悬停按钮时预览跟着变（`:118-121`）。
  - `osu.Game/Graphics/UserInterfaceV2/OsuPopover.cs:57-71`：PopIn 是 `ScaleTo(1, 500, OutElasticHalf)` 加 `FadeIn(250, OutQuint)`；PopOut 是 `ScaleTo(0.7, 500, OutQuint)` 加 `FadeOut(250, OutQuint)`。
- **实测**：
  - 远端，按出一个冲突：弹框第一帧就是透明度 1、`transform: none`，没有任何中间帧。
  - 弹框在 1280×720 下居中，横跨抽屉右缘（约 x 512–768），盖住了冲突行的 M1 槽。内容只有一句「Z 已经绑定给「左键」的第 1 槽。」和两个同色按钮。
- **复现**：1280×720。设置 → 输入 → 配置 → 游玩动作 osu!，点「右键」第一槽，按 Z。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/E/r1/shots/subpanel-conflict.png`、`<repo>/.tmp/recheck-2026-11-19/E/r1/R-controls.json`（conflict.frames）

### E-N4（低 · ui-detail · 已证实）设置页底部没有官方的页脚（规则集图标、游戏名、版本号）

- **位置**：`src/settings/SettingsScreen.svelte` 在「图形」分区之后直接结束，没有 footer。
- **官方**：`osu.Game/Overlays/SettingsOverlay.cs:62-67`（`CreateFooter` → `SettingsFooter`）；`osu.Game/Overlays/Settings/SettingsFooter.cs:24-60`：内边距上 20、下 30；先是一排 20 号的规则集图标（灰色），下面是游戏名（18 号粗体）和 `BuildDisplay` 版本号。`SettingsPanel.cs:235` 在分区加载完后让页脚淡入，500 ms OutQuint。
- **实测**：三个视口滚到底，最后一行都是「FPS 表」开关，下面是空白。仓库里搜不到 `SettingsFooter` 的对应物，也没有写明的偏离。
- **复现**：任意视口打开设置，滚到底。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/E/r1/shots/1920x1080-full-bottom.png`、`<repo>/.tmp/recheck-2026-11-19/E/r1/shots/1280x720-full-bottom.png`

### E-N5（低 · animation-smoothness · 已证实）每次会话第一次打开改键子面板，点击任务里有 52–64 ms 的长任务，入场有 4–7 帧超过 25 ms

- **位置**：设置 → 输入 → 配置（`SettingsScreen.svelte` 的子面板开启，加上 `KeybindsPanel.svelte` 首次渲染）。
- **官方**：`osu.Game/Overlays/SettingsOverlay.cs:107-118`：子面板与 overlay 一起预先加载好，打开只是 300 / 500 ms 的变换。
- **实测**：
  - 远端 ×3：第一次打开的 LoAF 是 64 / 68 / 55 ms，脚本 `DIV#app.onclick`，其中强制布局 31–32 ms；longtask 52–55 ms。第一次打开的入场帧 p95 33–50 ms、max 33–50 ms，4–7 帧超过 25 ms。
  - 同页第二次打开：没有长任务，max 33.4 ms。
  - 原审计（2026-11-16）同一个操作是 0 条长任务，所以这是之后引入的。
- **复现**：1280×720，新开页面，打开设置 → 输入 → 配置。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/E/r2/R2-nav-{0,1,2}.json`（`subpanel`）、`<repo>/.tmp/recheck-2026-11-19/E/r1/R-controls.json`（subOpen）

## 3. 覆盖面与没查的部分

**查了**
- 抽屉进出场：冷开 ×5、暖开 ×5、中途打断、连点、Ctrl+O 在收起途中重开、工具栏收起时开抽屉（顶边贴 0，跟随正确）、外部点击不穿透、滚轮。
- 侧栏跳转曲线 ×4 轮。
- 搜索条吸顶。
- 选中态与悬停态。
- 控件静止、悬停、拖动、展开几种状态：下拉展开态的裁切这次补上了。
- 改键子面板的入场、键名、冲突框。
- 皮肤分区：导入、改名、删除框的动效。
- 偏移向导：入口、首屏，以及 Esc 退出只关向导不关设置。
- 导入：拖放遮罩，进度卡、完成卡、失败卡，甩出，左键关，到期转入托盘。
- 版式：三个视口逐分区截图；en、ja 两种语言下的侧栏、通用、游玩、音频、子面板。
- Tab / Shift+Tab 全程遍历。

**没查**
- 「空闲 6 s 再第一次打开」这一变体，×3 都超时。主菜单 TopLevel 空闲后回到 Initial、工具栏收起，用例找不到「设置」按钮。没量，也没据此报问题。
- 本机 165 Hz 屏的流畅度：本机浏览器锁被别的槽位占着，所有帧数据都来自远端 60 Hz，且是多槽位并行时测的。
- 偏移向导测量进行中、出结果之后的版式与动效。
- 文件夹导入；皮肤随机、循环快捷键；成绩右键菜单。
- ko 语言；Firefox / Safari；prefers-reduced-motion。
- impeccable `detect`：本次只读，没跑。
- 已有票 89、84 不重报。

**范围外的观察**
- 通知卡片不能拖拽甩出，也不能拖进托盘：官方 `Notification.cs:313-341` 的 `DragContainer` 支持，读码时 `NotificationTray.svelte` 里没有拖拽处理。属于通知模块（A），这里没有实测。
