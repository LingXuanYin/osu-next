# c-sstrans：251 选歌页进出场与挂起 / 恢复时序（复查 A-04、B-04、B-05、B-N1、B-N2）

分支 `impl/c-sstrans`（并入集成分支 `<pruned>` 之后是 `fa20d2ef`，再并入 `dd6ea9d3` 之后是 `46786451`，并入 `<pruned>` 之后是 `fbda0eb9`，最后并入 `f50a5ac5` 之后是 `fa346384`）。先红用的临时分支 `impl/c-sstrans-red`（`<pruned>` = 集成分支 `<pruned>` 的产品代码 + 终版 251 用例）。
证据在同名子目录 `c-sstrans/`：`red/`（第一次先红 `c-sstrans-red-1` 的逐帧读数、工具栏那一条的 `red-2`）、`red3/`（终版用例的先红）、`green2/`（改后第一轮远端读数）、`green3/`、`green4/`、`green7/`、`green8/`、`green9/`（终版改后）、`shots/`（截图三轮选出的帧与截图脚本）、`impeccable.txt`、`check-tail.txt`。

## 结论

五条都照官方做了，每条先红改前红、改后绿（远端）。

| 条目 | 官方 | 改法 | 改前（远端） | 改后（远端） |
| --- | --- | --- | --- | --- |
| A-04 回主菜单 | `SongSelect.cs:701-703` `OnExiting` → `FadeOut(300, OutQuint)`；退出的屏走完变换才过期、在恢复的屏之上（osu-framework `ScreenStack.cs:153,318`） | `App.svelte` 回主菜单时若选歌页是当前屏，留着它（`selectExiting`），给 `exiting`；选歌页照挂起走 300 ms 淡出，走完调 `onExited` 才卸载。退场期间根节点 `z-index: 1`（`.is-leaving-stack`）画在主菜单之上 | Esc：按键后第 2 帧（18 ms）已卸载；工具栏：58 ms 已卸载 | 淡出曲线与 1 − OutQuint(t/300) 最大偏差 0.003；退场期间不接指针；淡出期间标题楔形那一点绘制最上层是选歌页 |
| B-04 按 Enter | `SoloSongSelect.cs:127` 按下当帧推过渡屏，`SongSelect.cs:690-699` 当帧 `FadeOut(300, OutQuint)` | `start()` 一进来设 `departing`，挂起那段（淡出、不接指针、非选中面板让开）立即开始；读完谱面 `App` 切屏，`suspended` 接着同一段淡出（已在淡出就不重起）；读失败像恢复一样淡回。全局监听、点唱机、共享 logo 的交接时刻不变（仍跟 `suspended`） | 淡出在按下后第 2–3 帧、45–82 ms 才起 | 第 0 帧（按下后第一帧）就在淡出 |
| B-05 排行榜 → 详情 | `BeatmapMetadataWedge.cs:49` `StartHidden`，`:261-266` `PopIn` = `FadeIn(300, OutQuint)` + `MoveToX(0, 300, OutQuint)`（从 −100 起） | 详情的 `in:` 换成 `tabContentIn`：淡入 + `translate` 从 −100 单位 OutQuint 回 0；`tabContentOut` 认退场动画改为「带 translate 且终点不透明度 0」，与进场区分 | 只有淡入，x 一直在原位 | 横移、淡入关键帧与闭式偏差都 < 1e-6 |
| B-N1 面板让开 | `BeatmapCarousel.cs:753-770`：`VisuallyFocusSelected` 时 `DampContinuously(…, 300, 100, Elapsed)`，非选中面板 X 加上它；`SongSelect.cs:693` 挂起置真、`:717` 到达置假 | `SongSelect.svelte` 新增 `focusOffsetUnits`（rAF 逐帧 `dampContinuously`，静止时 0、无写入），`panelTransform` 给非选中面板加 `focusOffsetUnits × u`。挂起（含 B-04 的 `departing`）时目标 300，露面那一帧目标 0；淡出走完（`dormant`）停住不再推进（官方被 suspend 的屏不 Update），退出栈不设（`OnExiting` 不设） | 面板 x 不动 | 相邻帧剩余距离之比与 2^(−Δt/100) 偏差：让开 0.0001、滑回 0（green-2 / green-7） |
| B-N2 过渡屏返回 | `PlayerLoader.cs:429-438` `OnExiting` 延后 300 ms 过期；栈同一帧 `OnResuming`（`SongSelect.cs:671-689`），两者交叉 | `PlayerLoader` 加 `onBack`，在退场**开始**那一刻调；`App.handleLoaderBack` 记下当时的游玩屏（`retiringLoader`）并立即 `handleBackToSelect`，过渡屏凭它留在原处播完退场、`onExited('back')` 才撤。过渡屏的背景替身随返回退场 300 ms OutQuint 淡掉（官方没有替身，背景是选歌页那一张），否则它盖着同时淡入的选歌页 | 选歌页按键后第 7–8 帧、880–928 ms 才看得见（等过渡屏撤掉再两帧醒来） | 第 3 帧起淡入，起淡入的帧早于过渡屏撤掉的帧；替身 92 ms 时已 0.001 |

## 核对 brief

- 引用的 `file:line` 按当前代码核过：`App.svelte:1750`（现 1757 附近）`selectInStack = false`、`SongSelect.svelte:4804,4815` 的两个 `await`、`:5303` 的 `in:fade`、`songSelectLayout.ts:30-31` 的「恒为 0，不实现」注释、`App.svelte:1433-1439` 的 `handleLoaderExited`、`PlayerLoader.svelte:139-142,324`，说法都成立。官方出处逐条读过（`pinned-b11b274d`）。
- B-04 的另一半「按 Enter 后 IDB 读取的 65–87 ms 长帧」没有动：brief 要的是退场与加载并行、加载语义不变；读档仍在 `start()` 里，仍在过渡屏挂上之前（挪进过渡屏会改「读失败留在选歌页报错」的语义，且 247 在做过渡屏期间的长帧）。改后淡出从第一帧起，长帧落在淡出途中。
- A-04 的「淡出被主菜单盖住」是截图第 1 轮发现的：只留着选歌页不够，主菜单在 DOM 里排在后面、舞台背景不透明，120 ms 那一帧整屏只有主菜单背景（`shots/r1-a04-covered-by-menu-120ms.jpg`）。官方退出的屏在恢复的屏之上（`ScreenStack.cs:153` 按推入顺序 `AddInternal`，`:318` 走完才 `Expire()`），所以给退场中的根节点 `z-index`；用例补了「两屏同在时标题楔形那一点上画在上面的是选歌页」的判据：同一个同步任务里临时放开 `pointer-events`、取 `elementsFromPoint`（按绘制顺序）、立即撤掉，只比选歌页与主菜单两棵子树。最初用 CDP `DOM.getNodeForLocation` + `ignorePointerEventsNone` 取单个最上层节点，命中的总是全局叠层（菜单光标层 z-index 最大、OSD），远端 green-3 因此 6 条全红，换成上面的读法。本机核过这条判据能红：去掉 `z-index` 后两条 A-04 红在它上面（命中 `div.mm-row in menu-buttons-parallax`），恢复后绿。

## 先红与用例

`tests/251-songselect-transitions.spec.ts`（新，6 条，1280×720，真实过渡屏时钟）。读法：页内 rAF 逐帧采样，帧时刻取 rAF 参数；「动作之后」按事件到达时已采的条数划。

用例在远端迭代过两次，都是读法问题，不是放宽判据：
1. 起点：Esc 被选歌页先注册的窗口捕获监听 `stopImmediatePropagation`（`handleFooterHotkey`），工具栏点击的 pointerdown 远端也没收到。改为动作之前就地记起点（只会更早，「200 ms 内还在」更严）；「不接指针」改为只看带退场淡出的帧。
2. B-N1：读数比产品的推进晚一帧（两个 rAF 回调同帧谁先跑不定）。原来按 t0 扫描拟合，长帧下误差 0.49；改为逐帧性质：相邻两帧剩余距离之比 = 2^(−Δt/100)，Δt 取本帧或上一帧间隔。green-2 数据重算：让开 0.0001、滑回 0。
3. B-N2：原判据数「过渡屏还在、选歌页已过半」的帧，远端 92 → 275 ms 一个长帧时一帧也采不到。改为按帧先后：选歌页起淡入的那一帧早于过渡屏撤掉的那一帧；起淡入之后替身不透明度 ≤ 0.5。
4. B-N1 滑回（green-3）：远端露面前后有 183 ms 级的长帧，按 5% 截止只剩 1 对可比帧。截止降到目标的 2%、滑回要求 ≥ 1 对（让开仍 ≥ 2 对）；误差上限 0.05 不变。
5. A-04 绘制上层（green-3）：见上节，CDP 单点命中的是全局叠层，改为只比两屏。

- 先红（终版用例，`<pruned>`，远端 `c-sstrans-red-3`）：6 failed，各红在自己的判据上（`red3/chunk.txt`）。
- 改后：见下「回归」。

## 回归（远端）

- `c-sstrans-green-2`（`dd628b22`，用例迭代前）：120、129、139、16b-loader-flow、177、204、245、05e、43s 与 251 共 77 条：72 passed、1 skipped（204:179 `test.fixme`），4 failed 全是 251 的读法问题（上一节 1–3），存量全绿。
- `c-sstrans-green-3`（`fa20d2ef`，251 ×3）：10 passed、8 failed，全是用例读法（A-04 绘制上层 ×6、B-N1 滑回可比帧不足 ×2，上一节 4–5），产品读数都在判据内（`green3/`）。
- 并入集成分支 `dd6ea9d3`（250 星级下 Worker）之后，`46786451`：
  - `c-sstrans-green-7`（251 ×3）：18 passed（`green7/`，末一轮读数：A-04 淡出偏差 0.0025 / 0.0026，两屏同在时上层是选歌页（66 / 150 ms）；B-04 第 0 帧；B-05 < 1e-6；B-N1 让开 0.0001（4 对）、滑回 0（11 对）；B-N2 第 2 帧起淡入、过渡屏第 3 帧撤掉）。
  - `c-sstrans-green-8`（177、204、245、129、16b-loader-flow、250）：23 passed、1 skipped（204:179 `test.fixme`）（`green8/`）。
- 并入集成分支 `<pruned>`（252 选歌页面板复查，改了 `SongSelect.svelte` 与轮播几何）之后，`fbda0eb9`：`c-sstrans-green-9`（251、252、177、245、204、129 各 ×2）42 passed、2 skipped（204:179 `test.fixme` ×2）（`green9/`）；`npm run check` 退出 0，单测 9884 / 9884。

177 的「过渡屏 Esc 回来」用例按 B-N2 调整了操作顺序：选歌页现在按 Esc 后两帧就露面，不等过渡屏退场，所以露面探针在按键前装好、按键录进 trace（判据「露面那一帧样式重算 ≤ 200 个元素」不变）。

## 视觉三轮（本机 `--gpu`，CDP 录屏逐帧）

脚本 `shots/shot251.mjs.txt`（过渡屏时钟可冻结，按 Esc 前解冻）。
1. 第 1 轮（`dd628b22` 之前）：B-N1 让开、B-N2 交叉、B-05 滑入都对；A-04 淡出被主菜单盖住 → 修（z-index）。
2. 第 2 轮：A-04 淡出画在主菜单之上（`a04-exit` 333–379 ms 半透明的选歌页叠在主菜单按钮上）。本机按 Esc 后约 250 ms 才看到淡出起步：那一帧是冷页面挂主菜单的长帧（淡出动画已建、帧没出），远端同条用例按动画自己的时刻配对，曲线偏差 0.003。
3. 第 3 轮（并入集成分支后 `fa20d2ef`）：四段都与前两轮一致（`shots/r3-*`）。

## impeccable

改过的 `src/App.svelte`、`src/screens/SongSelect.svelte`、`src/screens/loader/PlayerLoader.svelte`：`detect --json` 三份都是 `[]`（`impeccable.txt`）；并入 `dd6ea9d3` 后 `SongSelect.svelte` 有 250 的改动，重跑仍是 `[]`。

## check

`fa20d2ef` 上 `npm run check` 退出 0，单测 9864 / 9864；并入集成分支 `dd6ea9d3` 之后（`46786451`）再跑退出 0，单测 9875 / 9875；并入 `46cfb785` 后 9881 / 9881，并入 `<pruned>` 后（`fbda0eb9`）9884 / 9884，并入 `f50a5ac5`（257 改了 `App.svelte` 的浮层门，不碰本段的状态）后（`fa346384`）9886 / 9886（`check-tail.txt`）；本机 251 + 177 共 9 passed，`App.svelte` impeccable 重跑 `[]`。

## 范围外

- 主菜单第一次挂载的长帧（本机冷页面约 250 ms）让 A-04 的淡出起步晚看到；与复查 A-N1（新浏览器第一次展开）同类，归 142 / 254 的冷档账。
- 过渡屏按 Esc 返回、选歌页露面前后远端有 183–300 ms 的长帧（`green2/N1-resume.json`、`N2-back.json`），改前同样存在（`red3/`），疑为 Gameplay / 过渡屏拆除；本段没有动它，官方返回是同帧交叉、不出长帧（`PlayerLoader.cs:429-438`）。

## 本机

`node tools/local/e2e.mjs c-sstrans 42602 --gpu tests/251-songselect-transitions.spec.ts`：6 passed（`fb6d1515`、`b7d8633a`、`fbda0eb9` 各一次）。
