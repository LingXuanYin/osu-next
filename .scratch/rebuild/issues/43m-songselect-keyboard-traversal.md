# 43m：选歌页键盘遍历与轮播的滚动输入（spec 故事 214）（追加票）

**Status:** done

**阻塞**：~~**43o**~~（✅ 2026-10-17 已关，[报告](../lane-reports-2026-10-01/43o-report.md)；同一文件 `src/screens/SongSelect.svelte`，必须串行；集合 / 分组遍历建立在 43o 的列表结构上）。方向键在哪个焦点下生效，取决于 43l 的焦点模型（43l 排在 43o 之前）。
**性质**：功能 parity（键盘与鼠标输入）。**起因**：DEBTS **D106**（2026-10-14 leader 审 43g 时查出）。

## 现象

- spec 故事 214（`spec.md`「1.4 选歌页浏览与操作」；草稿 `drafts/06-import-library-songselect.md` 第 26 条）「完全用键盘上下移动在难度与谱面集之间导航、回车确认开始」**从来没有票承接**。本仓选歌页没有任何键盘遍历：`SongSelect.svelte` 里没有 ArrowUp / ArrowDown / PageUp / PageDown / Home / End 的处理，只能用鼠标点行或 logo。
- 43g 的规则表里，官方 `Carousel.cs:673,687,708` 三处「翻页 / 首尾遍历之后 `ScrollToSelection`」在本仓没有对应，原因就是本仓没有键盘遍历。
- 滚轮只在列表盒内生效。官方轮播的滚动容器在整个屏幕接收位置输入，右键按住可绝对滚动，左侧区域挡掉无修饰键的滚轮。

## 官方（`pinned-b11b274d`；实现方开工时逐行亲验）

- `osu.Game/Graphics/Carousel/Carousel.cs`：
  - `:463-475` Enter / 小键盘 Enter 激活键盘选中项。这里是硬编码特判，因为 `GlobalActionContainer` 按精确修饰键匹配，Ctrl+Enter 会被忽略。
  - `:477-545` `GlobalAction`：`Select`、`SelectPrevious` / `SelectNext`（键盘遍历）、`ActivatePreviousSet` / `ActivateNextSet`、`ExpandPreviousGroup` / `ExpandNextGroup`、`ToggleCurrentGroup`。遍历经 `Scheduler.AddOnce` 每帧合并一次，注释写明是为了防按住时选中跳回首尾。
  - `:547-574` 调度；`:602-719` 各遍历的实现。`:626-627` 键盘遍历到别的项时是否同时激活由 `ShouldActivateOnKeyboardSelection` 决定。`:673,687,708` 翻页 / 首尾遍历之后 `ScrollToSelection`。
- `osu.Game/Graphics/Carousel/Carousel.ScrollContainer.cs`：
  - `:136-149` PageUp / PageDown；
  - `:152-168` `PlatformAction.MoveBackwardLine` / `MoveForwardLine` → 列表首 / 尾；
  - `:171-210` `GlobalAction.AbsoluteScrollSongList` 与右键绝对滚动；
  - `:51` `ReceivePositionalInputAt => true`，在整个屏幕接收位置输入。
- `osu.Game/Screens/Select/LeftSideInteractionContainer.cs:27-30`：左侧挡掉无修饰键的滚轮，带修饰键的滚轮放行（多半是调音量）。
- 默认键位：`osu.Game/Input/Bindings/GlobalActionContainer.cs`，开工时亲读。不要从动作名猜键位。
- `osu.Game/Screens/Select/BeatmapCarousel.cs` 对上述遍历的覆写（集合 / 分组的判定、`ShouldActivateOnKeyboardSelection`），开工时亲读。

## 要建什么

1. **官方规则表**：键 → 动作 → 是否激活 → 是否居中（动画或立即）；逐条带 `file:line`。
2. **本仓等价物**：
   - 集合遍历、分组遍历按 43o 落地的集合面板与分组折叠来分，照官方语义；不另造一套「集合」划分。
   - 遍历改变选中之后，居中统一走 43g 的 `requestScrollToSelection`（动画 / 立即照官方），不另写滚动。
   - 滚轮与右键绝对滚动的区域规则照官方。spec 故事 374 / 529 也规定了选歌页的滚轮行为（滚轮调音量），要和它们一起核对；两边冲突时以官方为准，并在票面写明。
3. **点已选中的行**：照官方开局。官方 `Activate` 同时让选中失效、触发重新居中（`Carousel.cs:147-158` → `:970`），本仓 43g 在 `selectRow` 里已经接了重新居中，但没有测试能发现它被删掉：43g 的 leader 变异 LM2 删掉那一行，8 条全绿。改这个入口时，开局和重新居中都要有判别测试。
4. **改键表里选歌页类的其余动作都要接上**（2026-10-14 由 43h 查出）：32 号票的改键表（`src/settings/keybinds.ts:333-342`）已登记 ←/→（`activatePreviousSet` / `activateNextSet`）、Shift+←/→（`expandPreviousGroup` / `expandNextGroup`）、Shift+Enter（`toggleCurrentGroup`）、F1（`toggleModSelection`）、F3（`toggleBeatmapOptions`）。玩家能在设置里改这些键，按下却没有反应；43h 只接了 F2 / Shift+F2。官方出处 `GlobalActionContainer.cs:204-215`，F1 / F3 是页脚按钮的热键（`SongSelect.cs:353,379`）。全部按改键表解析，修饰键匹配沿用 43h 的 `matchRandomAction`（官方 `GlobalActionContainer.cs:22` 的 Modifiers 模式）。
5. **与 43l 的焦点模型一致**：官方搜索框常驻焦点，但不吃上下键，所以方向键在搜索框有焦点时照样遍历。输入法组合中不处理；页脚面板、Mods 浮层、对话框打开时不处理。

## 验收条件

1. 规则表逐条带出处。另附输入表，覆盖非目标情形：面板打开、对话框、输入法组合中、修饰键组合、空库、全部被筛掉、按住自动重复。
2. 新 spec，覆盖每个键的选中变化与居中、Enter 开局、再点已选中的行开局、滚轮 / 右键的区域规则。每条都有拔线对照，必须红。
3. 回归：43g、43f、43d 的 spec，以及 43c 的 20 份清单。`npm run check` 退出 0。

## 范围追加（2026-10-16，leader 关 43l 时）

F1（Mods）和 F3（Options）接线时（D106），打开与关闭后的焦点照 43l 的规则走。规则见 43l 票面「裁定（审第一阶段报告后）」第 2、5、6 条。

- 热键打开属于「其他」打开方式，关闭后焦点回选歌页搜索框（第 2 条）。接线时调 `toggleFooterPanel(panel)`，`origin` 用默认的 `'other'`，不另写一条打开路径。
- F1 打开 Mods 浮层时要满足 D180（第 6 条）：设置「默认展开搜索框」为真且搜索框显示时，焦点进 `mod-panel-search`，程序放入的焦点不画环。
- 搜索框有焦点时按 F1、F3 也要生效。F 键不是文本框处理的键，屏幕级热键的守卫用 `focusedControlHandlesKey`（第 5 条，`src/screens/textBoxKeys.ts`），不要另写一套判断。
- 端到端：
  - F1 打开后 `mod-panel-search` 是焦点，打字能筛选 mod；
  - F1、F3 打开再关闭后，焦点回 `search-input`；
  - 变异去掉热键接线，必须红。
- 43l 的 TC18 没有覆盖 F1，因为当时 F1 还没接线。

## 裁定（2026-10-18，leader，审第一阶段报告后）

第一阶段报告：[`43m-evidence/phase1-design.md`](../lane-reports-2026-10-01/43m-evidence/phase1-design.md)（规则表、输入表、方案、验收计划，下称「报告」）。

**leader 回源亲核**（`pinned-b11b274d`、`pinned-framework-2026.629.0`）：
- 键位：`GlobalActionContainer.cs:89-94,204-219`。
- 轮播：
  - `Carousel.cs` 的 `:115-158`、`:463-545`、`:591-784`、`:847-851`、`:961-973`、`:1052-1082`、`:436-457`；
  - `BeatmapCarousel.cs` 的 `:98`、`:306-307`、`:353-395`、`:567-584`、`:598-682`。
- 滚动：
  - `Carousel.ScrollContainer.cs:136-150,193-232`；
  - `OsuScrollContainer.cs:60-82`；
  - `LeftSideInteractionContainer.cs:27-32`。
- 选歌页与面板：
  - `SongSelect.cs:69,276-277,422-468,572-586`；
  - `Panel.cs:29,152-158,225-237,320-336`。
- 框架：
  - `Scheduler.cs:341-365`：`AddOnce` 带数据的版本，队列里只留一份，数据换成最新的；
  - `FrameworkActionContainer.cs:20`：Alt+Enter 绑的是全屏切换。

结果与报告一致，只有页大小的口径要修正（第 2 条）。

**所有者确认**（2026-10-18，看过下面全部裁定后答复）：「都按你的推荐来。」第 1 条（故事 374）与第 14 条（故事 214）偏离 spec 原文，以此为准。

1. **滚轮与音量（Q1）：以官方为准。**
   - 选歌页的纯滚轮滚列表，左列吞掉纯滚轮，只有 Alt+滚轮调音量（`OsuScrollContainer.cs:60-66`、`LeftSideInteractionContainer.cs:27-30`）。
   - spec 故事 374 的「在选歌页直接滚轮调音量」，在选歌页这一屏不照做。依据有两条：故事 529 写明「各屏幕独立决定是否支持」；纯滚轮调音量会让列表在整屏都滚不动。
   - 38f 票面「要建什么」第 3 条、验收 2 的第一条，今天同步改成选歌页 Alt+滚轮。
2. **页大小（Q2）：照官方，只数可见项。**
   - 官方 `Scroll.Panels.Count` 是窗口内**可见**面板的个数：`updateDisplayedRange` 先剔掉不可见项（`Carousel.cs:1082`）。报告 §4.3 写的 `last − first + 1` 会把折叠分组里零高度的项也算进去，以本条为准。
   - 窗口是 `[scrollTop − BleedTop − 100, scrollTop + 高 + BleedBottom + 100]`（`Carousel.cs:961-962,1060-1069`、`BeatmapCarousel.cs:98`、`SongSelect.cs:276-277`）。
   - 在全部项上照官方规则排位置：可见项的位置取自 43g 的几何出处 `songSelectLayout.ts`，不另算行高；不可见项高度为零、不加间距，位置是当时的累计值（`Carousel.cs:436-457`）。
   - 二分之后两端各退一项。
   - 官方还把淡出中的面板算在内（`:1148-1164`），这部分无法确定地复刻，作为偏离记在这里。
3. **按住 Enter（Q3）**：照官方，不过滤自动重复。`start()` 的 `starting` 守卫防止连开两局。
4. **Space（Q4）：不接。**
   - 官方 Space 也绑在 `Select` 上，但常驻焦点的搜索框把它当文字吃掉，轮播收不到。所以不接就是官方的可观察行为，不算偏离。
   - 改键时同理：只有一个键、按下会产生文字的槽位，一律丢弃。
5. **`textBoxKeys.ts` 的 widget 分支（Q5）：批准修改**，让 F1–F12（含 Shift+F2）穿过下拉框和复选框。条件：
   - 列出 `focusedControlHandlesKey` 的全部调用点，逐个写清影响；
   - 单测加功能键的行，原有的行不变；
   - 回归带上 `43h-songselect-random` 与 `43l-songselect-search-hold-focus`。
6. **键盘光标的可见状态（Q6）：本票只做状态和稳态。**
   - 状态：面板上 `data-keyboard-selected="true"`，这是唯一的探针。
   - 稳态高亮照官方那一层的结构：横向渐变（Highlight1，0.1 → 0.4）、加色混合、铺满面板，透明度取淡入之后的 0.5（`Panel.cs:152-158,229-231`）。颜色用本仓的 Highlight1（`src/design/overlayColourProvider.ts:60`），不另外取色。
   - 淡入淡出的时序（`:225-237`）归 43n，已登记 D204，43n 票面已追加。非键盘选中项多右移 25（`:332-333`）本来就在 43n 的 `:320-336` 那一条里。
   - 这是界面改动，视觉循环至少 3 轮，预测先落盘。
7. **全局选中的防抖（Q7）：并入本票，作为第三段交付 43m-c。**
   - 官方：轮播的选中立即变；全局谱面（标题、详情、排行榜、音乐）要等 150 ms，有键按住时等 300 ms，单帧过长时按帧率截断（`SongSelect.cs:69,433-451,572-586`）。注释写明，这是为键盘快速切换准备的。
   - 本仓：选中一变，点唱机立即同步（`SongSelect.svelte:983`）；详情固定等 150 ms（`:899-913`）。键盘遍历接上以后，按住方向键会每一步都换一首曲子。
   - 所以它是本票键盘路径的一部分，不推给别的票。43m-a 第二段先量基线，写进报告，作为 43m-c 的对照：按住 ← 走 30 步，记点唱机起播次数、详情读取次数、主线程长任务。
   - 报告提到的风险（与 `syncSelectedFromJukebox` 互相触发）由 43m-c 的设计解决。设计先交 leader 审，再实现。
8. **平铺模式（Q8）**：↑/↓ 只移光标、不改选中，照 pinned 源码（`BeatmapCarousel.cs:306-307`）。报告和 spec 里注明这是快照 `b11b274d` 的行为。
9. **右键绝对滚动的排除（Q9）**：用 `[data-has-context-menu]` 判定，43r、43v 票面已各补一句。页脚区域在官方是否接收滚轮和右键，由 43m-b 开工时回源核实（`ScreenFooter` 在哪一层、是否处理滚轮、是否挡位置输入）；核实之前只从 `.ss-body` 内转发。
10. **点已选中的行要迁移（Q10）：由 43m-a 实现方在第二段做，不另派 agent。**
    - 先预检：在副本里只改开局分支，跑报告 §5.3 的候选清单，列出真正变红的。
    - 再逐处迁移，每处写「原值 → 新值 + 理由」。依据是那条用例点这一行的意图：是要选中它、重新居中，还是开局。
    - 不另派的理由：每处都要读懂用例的意图，另起一个 agent 得从零重读这些上下文。
11. **`absoluteScrollSongList`（Q11）**：并入 43m-b。
12. **Alt+Enter、Meta+Enter（Q12）：都不处理。**
    - Alt+Enter 与官方一致：框架把它绑成全屏切换（`FrameworkActionContainer.cs:20`），轮播收到之前就被吃掉了。
    - Meta+Enter 是偏离：官方的 Super+Enter 会走 `Carousel.cs:463-475` 的写死特判而激活。本仓沿用 43h 的约定，Meta 按住时选歌页热键一律不触发（`SongSelect.svelte:2390`）。
13. **Ctrl+Enter（Q13）**：与 Enter 走同一条路径，并保证能走到 `startSelected()`。自动演示由 22g 在那里分叉（D126）；22g 的阻塞栏今天补上了 43m。
14. **spec 故事 214「回车确认开始」：以官方为准。** 光标在集合面板、分组标题上，或在平铺模式下未选中的难度上时，Enter 的作用是选中或展开，要第二次 Enter 才开局。
15. **43g 的「点已选中的行只重新居中」由本票取代**：点已选中的难度行改为开局，点已选中的集合面板仍只重新居中。43g 票面已加指针。
16. **其余偏离照报告接受**，记在这里，不进 DEBTS：
    - Options 开着时，指针手势（滚轮、右键）不转发：本仓的 Options 是整屏遮罩加 `inert` 的面板，与官方的弹层不同（报告 §2）。
    - `starting` 期间遍历键与激活键不处理：这是 DOM 才有的异步间隙。
    - 列表上的 Ctrl+滚轮、Shift+滚轮不拦：前者是浏览器缩放，后者是横向滚动（报告 §4.6）。
    - 转发的滚轮一步到位，而原生滚轮是浏览器的平滑滚动（报告 §4.6）。

**拆分与顺序**：同一个实现方，串行。每段交付后 leader 审过，再放行下一段。
- **43m-a 键盘与激活**（报告 §7）：
  - 第一段：纯函数、单测、单测变异、`tsc`，不开浏览器（38b 占着浏览器通道）。
  - 第二段：接线、预检与迁移（第 10 条）、spec 的 TR01–TR17 与 TR21、回归、视觉循环，以及第 7 条的基线测量。
- **43m-c 全局选中防抖**（第 7 条）：先交设计，再实现。
- **43m-b 滚轮与右键绝对滚动**（报告 §7，另加第 9、11 条）。
- a 之后先做 c：c 补的正是 a 打开的那条「按住键」的路径；b 是另一条输入通道。

## 43m-a 第一段审查（2026-10-18，leader）

第一段交付：[`43m-a/stage1-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-a/stage1-report.md)。代码留在工作树，随 43m-a 验收一起提交。

**leader 复核**：
- 读了 `songSelectTraversal.ts` 全文，以及 `songSelectCarousel.ts`、`textBoxKeys.ts` 的 diff。
  - 七种遍历逐条对得上官方行号。
  - `scrollTargetOf` 改走 `scrollFocusIndex`，对 diff、group 两种焦点行为不变。
- 页大小的窗口推导与官方一致：窗口中心是 `scrollTop − BleedTop`，半宽是 vhh 加预载距离。前提是 `layout.tops` 不含首部留白，第二段的 TR07 要在真实 DOM 上独立验证这一点。
- `npm run check` 退出 0（3157 条，leader 关 38b 时跑）。

**对实现方提问的裁定**：
1. **Ctrl+Enter 在没有键盘选中项时什么都不做**，照官方。
   - 官方 `Carousel.cs:463-475` 的写死特判此时返回 false。Ctrl+Enter 又不命中按精确修饰键匹配的 `Select`，所以 `SongSelect.OnPressed(Select)` 收不到。
   - 只有走到开局，`SoloSongSelect.cs:103-104` 才读 Ctrl 去开自动演示。
   - 第二段改掉；普通 Enter 仍落到 `startAmbient`。
   - 本条细化裁定第 13 条：「与 Enter 走同一条路径」在这个边界上以本条为准。
2. **Shift+字母的槽位也丢弃**：确认。官方里 Shift+字母同样被常驻焦点的搜索框当文字吃掉。带 Ctrl、Alt 的组合不产生文字，不丢。
3. **`matchRandomAction` 改为共用 `slotMatches`**：接受。副作用是随机动作改绑到单个字母键时也会被丢弃，这与官方一致。
4. **F2 在设置页或点唱机浮层开着时不再触发**：接受，这是向官方靠拢。
   - 两个浮层都是 `OsuFocusedOverlayContainer`，`BlockNonPositionalInput => true`（`osu.Game/Graphics/Containers/OsuFocusedOverlayContainer.cs:26`）。
   - 可见时，框架把排在它后面的处理器从非位置输入队列里清掉，只留实现了 `IHandleGlobalKeyboardInput` 的（框架 `OverlayContainer.cs:32-42`）。
   - 两个浮层都加在屏幕栈与页脚之后（`OsuGame.cs:1130,1227,1240`）。页脚与选歌页的类都不实现 `IHandleGlobalKeyboardInput`。
   - 第二段用 43h 的 spec 回归确认。有断言要改的，写「原值 → 新值 + 理由」。
5. **`starting` 期间全部 16 个动作都不处理**（含 F1、F3）：接受。开局途中不该再开页脚面板。
6. **偏离照报告接受，记在这里，不进 DEBTS**：
   - `matchFixedKey` 只看 `event.code`，NumLock 关闭时小键盘上的 PageUp、Home 等不识别；
   - 页大小用调用时刻的 `scrollTop`，官方用上一帧的滚动位置；
   - F1、F3 的重复键本仓吞掉（拦浏览器的帮助、查找），官方返回 false。

## 43m-a 验收（2026-10-18，leader）

实现方交付：第一段 [`43m-a/stage1-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-a/stage1-report.md)，第二段 [`43m-a/stage2-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-a/stage2-report.md)；原始出处在同目录的 `tr-table.txt`、`mutations.txt`、`regression-per-file.txt`、`preflight-table.txt`、`visual-*.txt`、`measure/`、`runs/`。

**结论：接受，提交。** 43m-a 段完成；43m 票继续 43m-c → 43m-b。

- **范围**：
  - 产品：`songSelectTraversal.ts`、`songSelectKeys.ts`（新）与各自单测；`songSelectCarousel.ts`、`textBoxKeys.ts`、`songSelectRandom.ts` 的改动；`SongSelect.svelte` 的单一键盘入口、每帧合并、`activate` 的开局分支、键盘光标探针与稳态高亮层。
  - 测试：新 spec `tests/43m-songselect-keyboard-traversal.spec.ts`（34 条）与 helper；15 个既有 spec 与 `tests/helpers/songSelect43o.ts` 的迁移（交付报告写「16 个 spec」，`git diff --stat -- tests/` 实数是 15 个 spec 加这个 helper）。
- **leader 复核**：
  - 读了 `SongSelect.svelte` 的全部改动与 `songSelectRandom.ts`、`selectIsBound`。第一段审查的 6 条裁定都落实了：Ctrl+Enter 在没有键盘选中项时不动作（`selectIsBound`）、`matchRandomAction` 改用共享的 `slotMatches`、开局途中全部动作不处理。
  - `<main>` 新挂的 `data-theme="song-select"`：全仓 `--ov-*` 的消费者只有 `MainMenu.svelte` 与 `SongSelect.svelte`，`app.css` 只声明不使用；选歌页里唯一的消费者就是新的高亮层，所以别处观感不变。色相 176 是 `src/design/overlayColourProvider.ts` 有意避开官方锚点取的值（官方选歌页是 Blue 200，SPEC §0 的设计规则），挂上主题是对的。
  - 高亮层的取值与官方 `Panel.cs:152-158,229-231` 一致：Highlight1 横向 0.1 → 0.4，加色混合，透明度 0.5。
  - 既有 spec 的迁移只有一个根因：点已选中的难度面板现在开局（官方 `BeatmapCarousel.cs:380-385`）。`clickUnlessSelected` 不放宽断言：被断言的选中状态与迁移前相同。43e 量对比度之前先把键盘光标挪开，契约没动；高亮层开着时的对比度由 TR21b 用真实像素量（难度名 6.79、谱师名 5.80，1280×720）。
- **实现方的验证**：
  - 新 spec 两次干净重跑 34/34；HEAD 构建上 30 条红，另 4 条（夹具自检与三条「什么都不该发生」）靠拔线证明有判别力。
  - 拔线全部按预期变红；TR14d 有两道独立的挡法，单拔一道仍绿，两道同拔才红（M29）。
  - `npm run check` 退出 0（3343 条单测）。
- **视觉循环**：三轮（1280×720、1920×1080、1024×768），预测先于截图落盘。三轮都没有再改产品代码：唯一的改动（色相）发生在第一轮截图之前。照实接受。
- **登记**：
  - **D217 → 新票 32e**：设置页同一会话里改第二个键时 `DataCloneError`，覆盖没有落盘。实现方在 HEAD 构建上用探针复现，与本票无关；机制 leader 读代码确认（`$state` 深代理的覆盖表被原样带进结构化克隆）。
  - **D218 → 43n**：对比度仪器 `tests/helpers/textContrast.mjs` 只读 computed style，看不见伪元素上的加色层（校准时与截图差 24–43 级）。43n 要改这层的淡入淡出，验收对比度时用 TR21b 的像素法，或先补仪器。
- **留给全量门禁（16b S3）**：多集合导入时选中项是随机的，凡是「点一行来选中它」的 spec 都可能点到已选中的那一行，从而开局。实现方 grep 过 `tests/` 全部点击难度行的写法，L 清单之外没发现；全量门禁里若出现这一类红，照 `clickUnlessSelected` 迁移。
- **43m-c 的对照基线**：按住 ← 走 30 步，点唱机 `play()` 14–15 次、按住期间归档读取 32 次、详情读取 1 次、长任务 0（`43m-a/measure/43m-c-baseline-summary.txt`；长任务的仪器先校准过）。43m-c 第一阶段已派出（sonnet xhigh，只读设计）。

## 43m-c 设计裁定（2026-10-18，leader，审第一阶段设计后）

设计报告：[`43m-c/phase1-design.md`](../lane-reports-2026-10-01/43m-evidence/43m-c/phase1-design.md)（sonnet xhigh，只读）。**与报告冲突时以本节为准。**

**leader 回源核过的**（官方 `pinned-b11b274d`，framework `pinned-framework-2026.629.0`）：

- 防抖本体 `SongSelect.cs:427-467`：
  - 入队时计时清零、换目标；
  - 每帧累加 `ElapsedFrameTime`；任何键按住时间隔 ×2（`:441`）；
  - `FramesPerSecond > 0` 时，单帧按 `1000/fps` 截断（`:444-445`）；累计 `>=` 间隔即到点；
  - 已等于目标就直接返回，`finally` 里清队列。
- 帧率 `FramedClock.cs:57,73-84`：每 250 ms 算一次 `ceil(帧数×1000/时长)`，窗口里没有帧记 0。
- 官方各入口：
  - `SelectAndRun` 先取消待决，再强设全局（`:554-559`）。
  - `queueBeatmapSelection`：轮播立即变，全局排队（`:577-586`）。
  - `ensureGlobalBeatmapValid`：首行 flush（`:593`）；全局为空时随机选一个并立即落定（`:610-615`）。
  - 离开屏幕不取消待决（`:753-766`），回到屏幕才 flush（`:678`）。
  - 单结果自动选中走排队（`BeatmapCarousel.cs:559,564`）。
  - logo 与 Select 键先 flush 再开局（`:787-791,1043-1044`）；Shift+Delete 直接删全局谱面所在的集合，不 flush（`:1067-1071`）。
- 本仓：
  - `heldKeys` 刻意不记修饰键（`SongSelect.svelte:2436-2438,2462`）。
  - `CODE_TO_PHYSICAL` 没有 End、PageUp、PageDown（`src/settings/inputEvents.ts:17-49`）。43m-a 的翻页走固定键匹配，不受影响。
  - `handleFooterHotkey` 的捕获监听注册在 `handleSongSelectKeydown` 之前（`:1822,1828`）。
  - 建队列的 `$effect` 与 `syncSelectedFromJukebox` 都读轮播的 `selected`（`:716,740`）。
  - `replaceQueueEntry` 同步 emit（`jukebox.ts:711-716`）。报告 §0 第 7 条说的同步瞬时回跳（`selectRow` → emit → 被拉回旧行 → `ensurePlaying` 再 emit → 改回来），leader 读代码得到同一条链，没有跑过。

**裁定**：

1. **Q1 哪些东西跟全局：接受报告 §2 的表。**
   - 非轮播的下游全部改读全局：楔形、详情、难度条、排行榜与满连击、星级楔形订阅、Mods 面板、Options 面板与「全局变了就关」、Shift+Delete、回放与清空成绩、点唱机队列槽位。
   - 与本票裁定第 7 条一致。
2. **Q2 待决期间点唱机自己换曲：照官方，待决的赢。**
   - 写法：反方向的处理函数在「不在驱动中，且点唱机当前曲目 ≠ 全局」时，先 `flushPending()`（对应 `ensureGlobalBeatmapValid` 的首行，`SongSelect.cs:593`）；flush 之后再比较一次，仍不同才收养。
   - 不采用报告推荐的「后写者胜」。理由：
     - 报告说官方的结果「是副作用不是设计意图」，这是推断。
     - 注入帧源下两种写法同样确定，不存在「点击快慢会抖」的差别。
     - 照官方，「凡是读或改全局的入口先 flush」就成了一条规则，与第 4 条强制重选的入口同一写法。
   - E12 补一条：待决期间点浮层「下一首」，选中与点唱机都停在待决项。拔线：改成后写者胜必须红。
3. **Q3 离开选歌页时还有待决：照官方，丢弃。**
   - 卸载时取消帧请求，不 flush。
   - 报告推荐 flush，理由是 `05b-marquee-next-track` 的隐含前提；但报告同一节也写了那条不会红：多集合导入时，自动选中已经让点唱机有了曲目。
   - E9 改为：窗口内回主菜单，点唱机仍是旧曲目；注入帧源的待决帧请求为 0；没有页面错误。拔线：加上 flush 必须红；去掉取消必须红。
   - 既有 spec 若因此变红，在离开前加 `globalSettled`，写「原值 → 新值 + 理由」，不改断言。
4. **Q4 两类立即落定：接受。** 这是登记在这里的偏离，不进 DEBTS。
   - (a) 全局为空时的第一次选中立即落定：对应官方全局为空时 `ensureGlobalBeatmapValid` 随机选一个并立即落定（`:610-615`）。
   - (b) 删除、隐藏、导入替换引起的强制重选立即落定，入口先 flush：归档删掉之后，本仓全局行指向的东西就读不出详情了（「Missing local archive」）；官方的 `WorkingBeatmap` 留在内存里，不受影响。
5. **Q5 改名：接受。**
   - `selected` 改名 `carouselSelected`，另加 `globalSelected`（`$state.raw`）。
   - 靠 `svelte-check` 的报错逐点归类。
6. **Q6 删掉详情自己的 150 ms：接受。** 官方只有一层防抖。
7. **Q7 注入与探针：接受。**
   - `globalThis.__ow43mcFrameSource`，以及 `<main>` 上的 `data-global-pending`、`data-global-diff-key`、`data-global-commits`。
   - 追加：`globalSettled(page, expectedDiffKey?)` 不得在动作还没被处理时就返回。给了期望值时，等 `data-global-diff-key` 等于它并且 `data-global-pending="false"`。点行的 helper 要传期望值。
8. **Q8：已完成。** 43m-a 已提交（`d4ce503`）。
9. **计时用报告 §3.2 的做法 ②：接受。**
   - 做法：入队时取当前时刻作种子，之后逐帧累加，保留官方的单帧截断。
   - **这是登记在这里的偏离**：官方的首帧把入队前的那一段也算了进去，最多早一帧到点；做法 ② 从不提前，最多晚一帧。可见差别不到一帧，换来的是边界能确定地测。
10. **「有键按住」：接受 §3.3 的专用 `keysDown`。**
    - 键取 `event.code || event.key`，修饰键也算。
    - 捕获监听在 `onMount` 里最先注册。
    - `blur`、`visibilitychange` 变成隐藏时清空；修饰键按事件上的标志自愈。
    - `heldKeys` 不动。
11. **防回环：接受 §3.4 的三件套。** 建队列的 `$effect` 改读全局；E7、E8、E10 照报告。
12. **开局：接受 §3.5。** `start(row)` 读调用方传进来的行，末尾先取消待决，再强设全局。
13. **Shift+Delete（以及本仓扩展的 Delete）照官方读全局，不 flush（`:1067-1071`）。**
    - 窗口内按下时，确认框针对的是全局那份。确认框写出归档文件名（`SongSelect.svelte:3613-3614`），是安全网。
    - 补 E13：窗口内按 Shift+Delete，确认框里的文件名是旧那份。拔线：先 flush 必须红。

**验收调整**：

- **E1 的阈值**：报告的预测表不当闸门。
  - 实现方先在「HEAD + 43m-c-1」上照 43m-a 的测法量一次，仪器先校准。
  - 然后在报告里写出阈值与推导，再跑终版。
- **43m-a 变异的复跑**：
  - 必须复跑：判红靠读全局那一侧的变异（断言读楔形文字、详情、点唱机）。实现方从 `43m-a/mutations.txt` 与 `tr-table.txt` 列出清单并写理由，这些必须仍红。
  - 不复跑：只读 `.ss-row.active`、`data-keyboard-selected` 的变异，它们不受防抖影响；但要在报告里列出。
  - 43o 证据里涉及选中的变异，同样处理。
- **既有 spec 的迁移**：接受 R1、R2，断言一个字不动。先在副本上预检：不改 spec 跑 L 清单，列出红的，再迁移。

**拆分与顺序**：

- **43m-c-1**：纯模块 `src/screens/songSelectGlobalSelection.ts` 与它的单测，只建这两个新文件，不开浏览器。
  - 档位 haiku max：规格已经写全，属于确定性的写代码。
  - 现在派出，与浏览器通道并行。
- **43m-c-2**：接线、spec 迁移、新 spec、基线复测、回归。
  - 档位 sonnet xhigh。
  - 浏览器通道排在 16b S2 之后、16b S3 之前：S3 的全量门禁会一并覆盖它，S3 改写的 38c、43s 也不会和它的迁移撞车。
  - brief 在 43m-c-1 验收之后写。

## 43m-c-1 验收（2026-10-18，leader）

实现方交付：[`43m-c/c1-delivery-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-c/c1-delivery-report.md)（haiku max）。

**结论：接受，提交。** 下一段 43m-c-2（接线、spec 迁移、新 spec、基线复测）。

- **范围**：只新建了 `src/screens/songSelectGlobalSelection.ts` 与它的单测，没有 import。导出名与签名照 brief：`SELECTION_DEBOUNCE_MS`、`createSelectionDebounce`、`createFpsMeter`、`createKeysDown`、`decideJukeboxEcho`、`rowIdentityKey`、`createGlobalSelectionLoop`（含 `commitNow`），另导出 `FrameSource`、`KeyLike` 等类型。
- **leader 复核**：
  - 读了防抖与驱动的全部实现。
  - 执行顺序是「先取出、清空，再判已等于、再提交」，提交中重入的 `flush` 是空操作；驱动用 `runId` 让过期的帧回调跳过，提交中重入的取消、入队都能接上。
  - 种子只往后挪（`max(种子, time)`）；帧率计只喂同一轮里相邻两帧的间隔。
  - 自己重跑 `node --test src/screens/songSelectGlobalSelection.test.mts`：35/35，退出码 0。
- **实现方的验证**：
  - 41 根拔线 40 根红。M06（去掉 `fps > 0`）是等价变异：`1000/0` 为 `Infinity`，`min(Infinity, dt) = dt`。
  - `npm run check` 退出 0，3446 条单测。
- **与 brief 的差别，照实接受**：
  - 提交抛异常时先停循环再重抛。
  - `queue()` 的次序是先启动、后取种子。rAF 回调是异步的，两种次序对外看不出差别。
  - #16 补了一帧 1155，让「按上一帧算」的变异能和正确实现区分开。
- **交给 43m-c-2**：rAF 的 `time` 与 `now()` 必须是同一个时间基（浏览器里都是 `performance.now()`），由接线保证。

## 43m-c-2 验收（2026-10-18，leader）

实现方交付：[`43m-c-2/delivery-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-c-2/delivery-report.md)（sonnet xhigh）。读数、拔线定义与逐条结果、预检与回归日志在同一目录。

**结论：接受，提交**（`git log --grep '^43m-c-2'`）。43m-c 段完成；43m 票继续 43m-b。

- **产品**：只改 `src/screens/SongSelect.svelte`。
  - `selected` 拆成 `carouselSelected`（轮播，立即变）与 `globalSelected`（全局，`$state.raw`），由 43m-c-1 的 `createGlobalSelectionLoop` 驱动。
  - 读取点逐个归到两侧，见交付报告第 1 项的表。leader 读了全部 diff，与「43m-c 设计裁定」逐条对得上：
    - 防抖入口：点击、Enter、←→ 的 activate、随机 Next / Previous；
    - 立即落定：随机回落 ③、恢复 `initialSelection`、`start()`、强制重选；
    - 强制重选的三个入口先 `flushPending()`：隐藏、删除、导入替换；
    - Shift+Delete 读全局，不 flush；卸载只 `dispose()`，不 flush；
    - 点唱机：驱动守卫、回声比较读全局（`decideJukeboxEcho`）、收养不驱动点唱机，建队列读全局；
    - 详情自带的那层 150 ms 删掉；
    - `keysDown` 的捕获监听在 `onMount` 里最先注册，blur 与切到隐藏时清空。
- **新 spec** `tests/43m-c-global-selection.spec.ts`：22 条，覆盖 E1–E13，另加 E11d。注入帧源，边界钉到帧。
  - 拔线 24 根（m01–m24），都在 `.tmp` 副本里做，全红。
  - 第一轮有 2 根活下来（m15、m20），实现方加读数、补 E11d 之后转红。
  - E11b 的期望值是实现方第一次写错（同集合第一个可选难度按存储顺序取，是 Ash-H），属于新 spec 自己的值。
- **基线复测**（按住 ← 走 30 步，D3D11 硬件渲染，各两次，仪器先校准）：

  | 读数 | HEAD | 接线后 |
  | --- | --- | --- |
  | 点唱机 `play()` | 16 | 1 |
  | 全局选中变化 | 32 | 2 |
  | `new Audio` | 17 | 2 |
  | 归档原始读取 | 36 | 6 |
  | 长任务 | 0 | 0 |

  E1 的阈值先推导、后跑终版，推导写在报告第 3 项。
- **既有 spec 迁移**：R1 在读楔形之前加 `globalSettled`，47 处；R2 让 `clickUnlessSelected` 返回前等落定。断言一字未改，只有一处例外：
  - `43s-songselect-return-jukebox:230`，①b 的循环范围从 `after` 收窄到 `after.slice(elementsBefore)`。
  - **leader 复核，接受**。被收窄掉的是导入时自动选中建的元素。它若是乙的，导入时本来就合法地播过，所以「乙的元素从头到尾 0 次 `play()`」对它不成立，HEAD 上只是因为没读到时长、身份是 `?` 才没被逮住。
  - 「回来之后被 `play()` 过的只能是甲」（`expectReturnSoundsOnlyA`，`:131-135`）仍覆盖全部元素。所以「导入时那个乙元素回来后又被播了」这种缺陷照样会红，检测面没有缩。
  - 另外 4 个 spec 在动作之后加了落定：`43c-layout-seams`、`43d-songselect-details`、`shell-toolbar-jukebox`、`05b-marquee-next-track`。原因与位置见报告第 2 项。
- **43m-a、43o 变异复跑**：判红读全局一侧的 15 根在迁移后的 spec 上都仍红。不复跑的那些，报告第 5 项逐根列出了理由。
- **leader 复核**：
  - 副本 = HEAD（`630f870`）+ 本段的 `SongSelect.svelte`，`diff -rq` 只差这一个文件，spec 用工作树里本段的版本。
  - 跑了 13 个文件，163/163 通过，0 flaky，23.0 分钟（D3D11 硬件渲染）。除了本段改过和新增的 9 个，另加 4 个走删除、随机、导入替换路径的：`35b-selection-after-replacement`、`35c-selection-fallbacks`、`library-management`、`43h-songselect-random`。
  - 读数在 `43m-c-2/leader-recheck/`。
- **登记**：`handleWatch` 跨 `await` 多次读 `globalSelected`（`SongSelect.svelte:1665-1708`）。
  - 回放还在读取时，若用户点了别的难度、全局落定，后半段会拿新难度的归档配旧回放。
  - HEAD 上读的是 `selected`，同样存在，不是本段引入的。
  - 登记 D223 → 43m-b：同一文件的下一张，入口先取 `const row = globalSelected`，一行修复，补一条端到端。
- **流程记录**：实现方没有 git 写操作；变异都在 `.tmp/43mc2-*-mut` 副本里做，工作树源码没动。

## 43m-b 第一段审查（2026-10-18，leader）

实现方交付：[`43m-b/stage1-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-b/stage1-report.md)（sonnet xhigh，不开浏览器）。brief：[`43m-b/brief.md`](../lane-reports-2026-10-01/43m-evidence/43m-b/brief.md)。

**结论：第一段接受，浏览器段排在 18c 之后。**

- **产品**：
  - 新纯模块 `src/screens/songSelectScrollInput.ts`：滚轮路由、右键开始条件、左列矩形谓词、绝对滚动目标、指数逼近、会话状态机。单测 35 条，期望值手算；单测变异 61 根，60 根红，1 根是等价变异（`max(viewport − bar, 0)` 的下限不可达），附了证明。
  - `SongSelect.svelte` 只接线。leader 读了全部 diff：
    - `<main>` 上挂 `passive: false` 的 `wheel`；
    - 右键四个窗口捕获监听，卸载时 `teardown`；
    - `absoluteScrollSongList` 走改键表；
    - 居中与绝对滚动共用 `animateListScrollTo(target, decay)`，衰减率 0.01 与 0.02；
    - 左列判定三处共用 `pointerInLeftSide`。
- **页脚是否收滚轮与右键（裁定第 9 条）**：实现方回源的结论是不收。页脚（`ScreenFooter.cs:25`）与筛选栏（`FilterControl.cs:35`）都是 `OverlayContainer`，区域内的滚轮和按下先到它们（`OverlayContainer.cs:18,25,46-49`）。这两处都不转发、不开始绝对滚动。页脚按钮凸出的那一截没有定，没实现，第二段截图时看一眼。
- **D223**：`handleWatch` 入口取一次 `const row = globalSelected`，函数体只读 `row`。E14a（同集合）、E14b（跨集合）在回放的 IDB 读取处扣住，期间点别的难度并推帧落定；用 HUD 的物件总数认出加载的是哪份难度。
- **测试改动暂存在 `.tmp/43m-b-tmp/staged-tests/`**（brief 第 5 条追加）：16b 浏览器段与全量门禁都从工作树 `tests/` 取 spec，TR18–TR20 与 E14 依赖本段接线，混进去必红。工作树 `tests/` 下本段一个字节都没改，`git diff` 核过。
  - 类型检查在副本里做，`tsc -p tsconfig.tests.json` 与 `tsconfig.unit.json` 都退出 0；工作树 `npm run check` 退出 0，3616 条单测。
- **拔线补丁**：42 根线、44 处改动，`--dry-run --syntax` 全部恰好 1 处匹配，改后都能编译。3 根线单拔仍绿是双保险设计，各有成对线必须红：W13a 与 W13、R08 与 R08b、R12b 与 R12。
- **第二段追加一项**：键开始的守卫抄了 `gateSongSelectKey` 的一部分，因为 `songSelectKeys.ts` 不在第一段的所有权里。第二段把 `songSelectKeys.ts` 授权给实现方：守卫并回一处，不留两份。

## 43m-b 验收（2026-10-19，leader）

实现方交付：第一段 [`43m-b/stage1-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-b/stage1-report.md)，第二段 [`43m-b/seg2-report.md`](../lane-reports-2026-10-01/43m-evidence/43m-b/seg2-report.md)（sonnet xhigh）。

**结论：接受，提交。43m 票四段（43m-a、43m-c-1、43m-c-2、43m-b）全部完成，整票关闭；D106、D223 核销。**

- **第二段的两项追加都落实了**：
  - 键开始的守卫并回 `songSelectKeys.ts` 一处：`absoluteScrollSongList` 进动作表（排在官方默认表最后，缺省不绑键，`GlobalActionContainer.cs:219`），路由 `absoluteScroll`，自动重复「吃掉不执行」（按住的键，`Carousel.ScrollContainer.cs:171-191` 按下开始、松开结束）；`SongSelect.svelte` 里并行的那份守卫删掉，开始逻辑只剩 `startAbsoluteScrollFromKey`。两处官方行号 leader 回源核过。单测 `songSelectKeys` 45/45、`songSelectScrollInput` 35/35。
  - TR17 的规避解开：一条用例连续改两个键。fixed 上绿；在把 `KeybindsPanel.svelte` 三处 `$state.raw` 换回 `$state` 的副本上红，报 `DataCloneError`（32e 修掉的那一类）。
- **D223**：`handleWatch` 入口取一次 `const row = globalSelected`，三次 `await` 之后都只读 `row`。E14a（同集合）、E14b（跨集合）在回放的 IDB 读取处扣住、期间点别的难度并推帧落定，用 HUD 的物件总数认出加载的难度；三根拔线都红。
- **D106 的各部分都有落点**：键盘遍历、翻页 / 首尾、居中、点已选中的难度开局、选歌页类动作的改键接线与 F1/F3 的焦点规则在 43m-a（TR16a）；「点已选中的行重新居中」原先没有测试覆盖，现在由 TR11a、TR11c 守住；全屏滚轮路由、左列挡无修饰键的滚轮、右键与改键的绝对滚动在本段。
- **读数**：新用例在 head 上 12 条红 9 条，3 条绿是设计内（TR18b、TR19b 是「不该触发」类；TR17 的红只能靠 `$state` 副本证明）。拔线 47 根：红 43；单拔仍绿 4 根都是设计内——W13a、R08、R12b 各有成对线必须红（W13、R08b、R12 都红，双保险），L1 见下。
- **L1 判为等价变异（Chromium 下不可观察）**：右键按住期间，另一个键的按下与松开在 Chromium 里只产生 `pointermove`，不产生 `pointerdown`/`pointerup`；TR19d 的事件序列 annotation 读到空数组。所以「任何键的 `pointerup` 都结束会话」与「只有 `button === 2` 结束」在鼠标上没有可观察差别，代码保持照官方（`OnMouseUp` 判右键）。
- **视觉循环**：三轮加一轮大位移，预测先落盘（`43m-b/seg2/visual-predictions.md`）。绝对滚动稳态读数与公式差 < 0.2 px；动画每帧剩余比与 e^(−0.02t) 一致到取整误差。leader 亲看 `seg2/r1-3-at-three-quarters.png`（右键按在 3/4 处，列表到末段、尾部留白，面板间距不变）与 `seg2/r1b-2-frame.png`（大位移中间帧，无撕裂、无残影、无面板消失）。实现方两次作废的截图都写明了原因并重跑。
- **leader 隔离复核**（HEAD `<pruned>` 加本段 5 个产品文件，测试取工作树）：两个 43m spec 68/68，0 重试、0 flaky，10.4 分钟（`43m-b/seg2/leader-recheck-43m-specs.*`）；样式检查、svelte-check、三份 `tsc`、全部单测 全部退出 0：样式检查 49 个文件、svelte-check 1170 个文件 0 错、单测 3709/3709（`43m-b/seg2/leader-tc-*.log.txt`）。
- **实现方的回归**：fixed 上 23 个 spec 266/266；`npm run check` 退出 0（3764 条单测）；Impeccable 静态检测对 `SongSelect.svelte` 两次零发现（静态模式的覆盖面见交付规则第 3 条的注）。
- **留给以后、没有直接端到端的两处**：`absoluteScrollTarget` 分母恰为 0 时返回 `null` 的守卫只有单测；页面加载后没动过鼠标（`lastPointer` 为空）时按键不开始，只在读码层面确认。两处都是防御性分支，不登记。
