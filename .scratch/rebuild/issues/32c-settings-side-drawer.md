# 32c：设置改成左侧抽屉，并加搜索（追加票）

**Blocked by:** 开工时查 `src/App.svelte` 的归属。2026-10-12 未关票里票面点名它的只有 16b（「`App.svelte` 路由由你改」），所以至少和 16b 串行。`src/settings/SettingsScreen.svelte` 目前没有未关票持有；05c 和 41 只往 `src/settings/schema.ts` 加条目，与本票不冲突，但同时开工时要对齐分区结构。

**Status:** done

**起因**：两笔没有承接方的欠账合成一张票。

- **DEBTS D56**：设置页结构和官方不同。D56 原文还把官方方向写反了，见下一节。
- **spec 故事 315**（设置搜索）：全部票面里没有任何一张承接，DEBTS **D83**。

## 官方结构（2026-10-12 leader 重读源码）

**D56 原文写的「从右侧滑入」是错的**：它引用的 `SettingsOverlay.cs:116` 是**打开子面板**（改键面板这类）时主内容往左让位的位移，不是主面板本身的进场。主面板的事实如下：

- 挂在**左侧**：`OsuGame.cs:1227` `loadComponentSingleFile(Settings = new SettingsOverlay(), leftFloatingOverlayContent.Add, true)`。
- 尺寸：`SettingsPanel.cs:81-82` 只有 Y 轴铺满，X 轴自适应；内容列 `Width = PANEL_WIDTH` = 400（`:44`、`:93`），左边是侧栏 `sidebar_width = SettingsSidebar.EXPANDED_WIDTH` = 170（`:39`；`Settings/SettingsSidebar.cs:23`），合计 `WIDTH` = 570（`:49`）。内容内边距 `CONTENT_PADDING { Left = 12, Right = 22 }`（`:35`）。
- 进出场：初始 `X = -WIDTH + ExpandedPosition`（`:92`，藏在屏幕左外）。`PopIn` 时内容 `MoveToX(ExpandedPosition, 600, OutQuint)`，侧栏 `MoveToX(0, 600, OutQuint)`，整体 `FadeTo(1, 300, OutQuint)`（`:175-192`，`TRANSITION_LENGTH = 600` 在 `:37`）；`PopOut` 反向，同样 600ms OutQuint（`:196-209`）。
- 整个屏幕跟着动：设置打开时游戏内容右推 `SettingsPanel.WIDTH × 0.05` = 28.5px，通知面板打开时左推 `NotificationOverlay.WIDTH × 0.05` = 16px，用 `DampContinuously(…, 100, …)` 平滑（`OsuGame.cs:1735-1751`；比例常量 `SIDE_OVERLAY_OFFSET_RATIO = 0.05f` 在 `:108`，`NotificationOverlay.WIDTH = 320` 在 `NotificationOverlay.cs:38`）。
- 三者互斥：设置、通知、首次运行向导，同一时刻只开一个（`OsuGame.cs:1260`）。
- 压暗主内容：基类 `OsuFocusedOverlayContainer`（`SettingsPanel.cs:30`），其 `DimMainContent => true`（`OsuFocusedOverlayContainer.cs:32`）。
- 搜索：搜索框在固定表头里（`SettingsPanel.cs:142`），打开时自动取得焦点（`:190-191`）；输入绑定到 `SectionsContainer.SearchTerm`（`:241`），由 `SearchContainer<SettingsSection>` **就地过滤**：不匹配的条目隐藏，匹配的留在原分区里（`:306-331`）。

## 我方现状

- `src/App.svelte:563-566` 挂 `.settings-overlay`，样式在 `:594-601`：`position: fixed; inset: 0; background: var(--surface-0)`，是一整张不透明的全屏页，盖住当前屏幕。
- `src/settings/SettingsScreen.svelte:363-364`：`max-width: 60rem; margin: 0 auto`，居中流式列。注释（`:351-362`）自陈 `60rem` 的动因是躲 `NotificationTray` 的右上角，不是 parity；该注释也照抄了「经 `SettingsOverlay.cs:116` 从右侧滑出」这个错误，本票要一起改正。
- 没有搜索框。

## 要建什么

1. **左侧抽屉**：宽度比例照官方（侧栏 170 : 内容 400），600ms OutQuint 滑入滑出，主内容压暗，屏幕内容右推 5% 抽屉宽度。打开期间底下的屏幕继续运行（主菜单的音乐和动效不停）。像素值和配色按本项目设计系统自绘。
2. **互斥**：和通知面板（`src/shell/NotificationTray.svelte`）互斥。如果 41（首次运行向导）已经落地，把它也纳入互斥。
3. **搜索**（故事 315）：搜索框在抽屉顶部，打开即聚焦；按官方的就地过滤做，匹配条目留在原分区，不匹配的隐藏，空分区整块隐藏。
   - 匹配用什么：标签文字，加每一项登记的关键词（对应官方 `FilterTerms`）。关键词写在哪里由实现方定，写明理由。
   - 没有匹配时给出空状态提示。
4. **侧栏**：分区导航，点击滚到对应分区。官方侧栏在打开子面板时会收起（`SettingsOverlay.cs:112`），我方如果有子面板（改键），一并照做。
5. 去掉 `60rem` 的「躲通知」逻辑：抽屉贴左以后，它和右上角的通知托盘在几何上不再冲突。截图验证这一点，不靠推断。
6. **浮层打开时挡住下层屏幕的键盘输入**（DEBTS D109，2026-10-14 由 43h 查出，读代码得出、未实测）：现在 `.settings-overlay` 盖在当前屏幕上，选歌页仍挂载，它挂在 window 上的热键（F2 / Shift+F2、Delete、mod 字母键等）照样触发。官方焦点浮层 `osu.Game/Graphics/Containers/OsuFocusedOverlayContainer.cs:26` `BlockNonPositionalInput => true`。全局动作容器是 Prioritised（`GlobalActionContainer.cs:17`），按键在分发层面到底怎么被挡，开工时亲验。点唱机浮层、通知面板同理，一并处理并测。

## 裁定（2026-10-13，leader）

**照官方结构做抽屉，「要建什么」1–5 条全做。** 不拆 32d。

- 所有者 2026-10-13 对「要不要改成官方式左抽屉」的答复：「不确定，这不是我该决策的吧？」
- 这道关卡是我们自己加的：43 号票把它记为开放问题 Q1，写的是「需 leader/实现方定」（`issues/43-wide-layout-parity.md:97-100`）；「改成抽屉式要所有者拍板」是之后登记 D56（`64ea8c2`）和建本票时加上的，没有所有者原话。
- 裁定依据：`CLAUDE.md`「项目定位」的观感 parity 是「照结构不照像素：版式、比例、间距、动效时序、层次、缓动曲线照官方」。官方是贴左的固定宽抽屉（上文「官方结构」逐条带出处），我方是整屏居中列，属于结构偏离；`60rem` 也没有官方出处（D56）。照官方结构改，是这条规则直接给出的答案，不是新的产品取舍。
- 信息架构：分区与条目沿用 `src/settings/schema.ts` 现有的，本票只改容器、导航和搜索，不重排分区。分区顺序与官方不同之处若有，登记到 DEBTS，不在本票改。

## 验收

- 端到端从真实入口出发（工具栏的设置按钮、快捷键），断言：抽屉在左、打开时底下屏幕可见且被压暗、关闭后焦点归位；打开通知托盘会关掉抽屉，反之亦然；搜索一个只在某个非首分区出现的关键词，只剩那一项可见；拔掉过滤调用（让搜索恒不过滤）时必须红。
- 动效的时序和缓动拿官方数值断言（600ms、OutQuint），不是只看「有动画」。
- 视觉验证循环至少三轮，每轮亲眼看 PNG：打开中途一帧、打开后、搜索后、和通知托盘同屏切换各截一张。
- 不回归：跑现有的设置相关 spec（`tests/32*.spec.ts`、`tests/settings*.spec.ts` 等，开工时 `ls tests | grep -i setting` 列全）。

## 范围追加（2026-10-19，leader 分拣 46 号票的代码级审计时，DEBTS D236）

抽屉打开时背景不可聚焦。现象与出处见 D236，审计原文见 [audit-report.md](../lane-reports-2026-10-01/46-impeccable/audit-report.md) 的焦点管理一条（P2）。

- 现状：`App.svelte:745-747` 打开设置浮层时背景没有 `inert`，Shift+Tab 能把焦点送回被盖住的页面；`SettingsScreen.svelte` 全文没有 `focus`、`Escape`、`inert`。
- 官方：`SettingsPanel` 是 `OsuFocusedOverlayContainer`（`SettingsPanel.cs:30`），`BlockNonPositionalInput => true`（`OsuFocusedOverlayContainer.cs:26`），打开时底下收不到键盘输入。本仓的等价物是被盖住的部分 `inert`、焦点留在抽屉里；关闭后焦点归位本来就在本票验收里。
- 抽屉是贴左的、底下的屏幕可见并被压暗（见「验收」第一条），所以 `inert` 只加在被盖住的屏幕上，不加在抽屉与工具栏的设置按钮上（再点一次设置按钮要能关抽屉）。
- 端到端：抽屉打开后连按 Tab / Shift+Tab 各 30 次，焦点始终在抽屉内；关闭后焦点回到打开它的按钮。拔掉 `inert` 必须红。关票时核销 D236。

## 范围追加（2026-10-19，leader 合成 46 号票 critique 时，DEBTS D254）：改键行的动作名与设置控件

- **现象**（基线 `d6c9769`，46 号票 A 段截图 `04-settings-top`，leader 亲眼看过）：
  - 改键列表直接显示内部 id：`leftButton`、`rightButton`、`smoke`（`src/settings/KeybindsPanel.svelte:251` 的 `<span class="action-name">{actionId}</span>`），读屏也读出这几个 id。
  - 音量滑块、复选框、下拉框都是浏览器原生控件（浅蓝色），与紫色品牌色冲突。
- **官方**（leader 已核，`pinned-b11b274d`）：
  - 改键行的标题是动作描述：`osu.Game/Overlays/Settings/Sections/Input/KeyBindingRow.cs:184` 的 `Caption = Action.GetLocalisableDescription()`。
  - 设置控件：`SettingsSlider`（`RoundedSliderBar`）、`SettingsCheckbox`（`OsuCheckbox`）、`SettingsEnumDropdown`（`OsuEnumDropdown`），都在 `osu.Game/Overlays/Settings/`。
- **做法**：抽屉照官方重做时一并改：
  - 改键行显示动作的中文描述，读屏读到的也是描述；
  - 滑块、复选框、下拉框换成官方语言的自绘控件，保留原生控件的键盘与读屏语义。
- **验收**：
  - 改键页每一行的可见文字与可读名称都是描述，不出现内部 id（端到端读 DOM）；
  - 控件在视觉循环里与抽屉的其余部分是同一套语言；
  - 拔线：退回显示 id，红。

## 范围追加（2026-10-28，leader，DEBTS D299）

- `tests/32b-settings-reach-game.spec.ts` 的「滚轮锁音量」用例：第二局导入了 `sl2.osz`，开局开的却是第一局的 `sl`。原因是导入不改当前选中，与官方一致；那个用例在开局前没有先选中 `sl2`。断言与开哪张谱无关，所以这条用例测的性质不受影响。
- 本票改设置入口时本来就要动这份 spec 的 `openSettings`，顺手一并改：二选一，按标题选中 `sl2` 再开局，或者去掉第二次导入、直接开已选中的那张。
- 证据见 `.scratch/rebuild/audits/2026-10-28-import-selection.md`。关票时核销 D299。

## 派发（2026-10-28，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/32c`（分支 `lane/32c`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/32c-evidence/seg1-brief.md)。档位 haiku max。
- 第一阶段做结构、逻辑与单测，端到端 spec 只写不跑。控件换成官方语言（D254 后一半）与版式在第二阶段做，用 impeccable，开浏览器做视觉循环。
- **App.svelte 的归属**：开工时查过，开着的分支里只有 `lane/46g` 改它（结算页挂载点，+4 行），与设置抽屉不在一处。本票只改设置抽屉那几处。
- **D109 要动屏幕文件**：选歌页在 window 上挂了好几个捕获阶段的 keydown 监听，它们先于抽屉里的任何元素收到按键，在抽屉根节点上 `stopPropagation` 挡不住。所以做法是建一个共用的浮层判断，各屏幕的监听开头加一行调它。`SongSelect.svelte` 在 `lane/22m` 上改着（22 行，不在键盘监听那几处），本票只加这一行，合并时由 leader 处理。28b-2 排在本票之后。
- 与 21b-1 b1 段、18g 第一阶段同时进行，文件不重叠。设计令牌两份文件 `lane/21b-1` 也在加，合并时由 leader 处理。

## 蓝屏后接手（2026-10-28，leader）

- 机器 2026-10-28T01:36:39Z、02:02:42Z 两次蓝屏重启（System 日志 Kernel-Power 41），第一阶段的实现方停了，接不回来。
- 它停之前已做完：brief 第 1–13、15 条，即规则表的出处片段、五个模块与单测、App 与各屏幕的接线、新 spec、32b 的改动、检查链（01:27Z 退出 0，单测 4185/4185）、逐文件跑、拔线 m1–m4 全红。还没做完的是核现有 spec 在抽屉开着时按键、点击会不会受影响（含改键捕获与抽屉 Escape、Tab 的交互）、第 14 条回归清单、报告。
- leader 核过工作树里 22 个未提交的文件没有整段 NUL、没有截断，并把它们挂在检查点 `refs/ckpt/32c-seg1`（`3c0b8c2`，父提交 `<pruned>`；不并入任何分支，只防再次断电丢失）。
- 派了新的实现方（haiku max）收尾并写报告，同一份 [brief](../lane-reports-2026-10-01/32c-evidence/seg1-brief.md)。

## 第一阶段中途裁定（2026-10-28，leader）

接手的实现方核现有 spec 时报了几件要裁定的事（`.tmp/32c/evidence/seg1/progress.txt`）。

1. **改键中按 Escape、Tab**：官方是录成绑定，抽屉不关（出处见 DEBTS D302）。实现方原先推断「全局 Back 先截走」，没读到 framework 把有焦点的 drawable 排在队列最前（`osu.Framework/Input/InputManager.cs:616-625`），规则表改正。我方现在是 Escape 取消录入，这是偏离。第一阶段不改，登记 D302 → 本票第二阶段。
2. **`05b-main-menu-overlay-gating.spec.ts:57-59`、`16b-loader-flow.spec.ts:240-245`**：这两份断言「按 Esc 设置还开着」，是旧整页设置的行为。官方焦点浮层收到 Back 就收起（`OsuFocusedOverlayContainer.cs:102-117`），浮层在屏幕之上，屏幕收不到这一下：第一下 Esc 关抽屉、底下的屏幕不动，第二下 Esc 才轮到屏幕。第二阶段把断言改成这样，列进回归清单。
3. **抽屉开着时进入游玩，抽屉关掉**（实现方加的 `drawerMustCloseFor`）：接受。官方切到不允许浮层的模式时关掉所有浮层（`OsuGame.cs:1301`），游玩时就是这种模式。
4. **快捷键打开设置**：键位表里登记了 `toggleSettings`（Ctrl+O），但没有处理器，验收要的「从快捷键入口进」因此做不了。第一阶段补上，照官方：工具栏设置按钮的热键（`ToolbarSettingsButton.cs:14`），按下即点一下按钮（`ToolbarButton.cs:195-204`，不认重复键）。抽屉开着时照样生效（用来关抽屉），游玩中不开。为这一项允许改 `App.svelte` 的全局动作分发或 `Toolbar.svelte`。
5. 其余没有处理器的全局动作登记 D303 → 38f。
6. **搜索框没有官方的 HoldFocus**（`SettingsPanel.cs:190-191`）：先写进报告的偏离，审报告时定。
7. **`src/scores/ConfirmDialog.svelte:39` 的注释过时**（设置浮层的 z-index 写成 40，现在是 47）：不在本票的文件清单里，leader 合并时改。

## 第一阶段审查（2026-10-28，leader）

**接受。** 代码提交在 `lane/32c` = `6ee950b`。[报告](../lane-reports-2026-10-01/32c-evidence/seg1-report.md)原样落盘，证据在 [`seg1/`](../lane-reports-2026-10-01/32c-evidence/seg1/)。

leader 核了什么：

- **检查链**：证据里的末轮 `final-1` 到 `final-6`（03:21–03:23Z）全部退出 0，单测 4189/4189。源码最后一次改动是 03:19:48Z 的 `App.svelte`，早于这一轮，所以读数覆盖终态。leader 没有重跑：浏览器通道上 21b-1 b2 正在跑计时敏感的用例，不抢 CPU。合并进集成分支时照常跑集成态检查链。
- **屏幕热键的门**：读了 diff。`SongSelect.svelte` 的 7 个 keydown 监听、`MainMenu.svelte`、`PlayerLoader.svelte` 各只加一行 `if (!screenHotkeysEnabled()) return`，外加 import 与注释。别的地方没动，与 22m 合并时冲突面小。
- **Ctrl+O**：读了 `App.svelte` 的 `handleGlobalKeydown`。
  - 游玩中整段先行 return；
  - 命中 `toggleSettings` 时 `preventDefault`，挡住浏览器自己的「打开文件」；
  - 重复键不切换，照官方 `ToolbarButton.cs:195-204`。

裁定：

1. **报告里「`toggleToolbar` 不忽略重复键」不算偏离。** 官方 `Toolbar.cs:300-314` 的 `OnPressed` 处理 ToggleToolbar 时不看 `e.Repeat`，与我方一致。
2. **搜索的偏离**：
   - 本地化串匹配（`SearchContainer.cs:165-166`）：我方只有一种语言，没有对应物，不算缺口。
   - `CLASSIC_DEFAULT_SEARCH_TERM`（`SettingsItem.cs:129-130`）：我方没有「经典默认值」这个概念，同上。
3. **改键在官方是子面板，我方是常驻分区。** 官方：
   - 输入分区里有「配置」按钮（`BindingSettings.cs:18-26`），点开 `KeyBindingPanel` 子面板（`SettingsOverlay.cs:39`）；
   - 子面板开着时，侧栏收起、主内容左移（`:107-132`）。

   这是信息架构的偏离。本票的裁定是「不重排分区，偏离登记到 DEBTS」，所以登记 D304 → 32d（设置页条目与位置）。「打开子面板时侧栏收起」等 32d 做出子面板时一并照做。
4. **搜索框的 HoldFocus**（`SettingsPanel.cs:190-191`）：并进第二阶段。官方搜索框打开时取得焦点并一直持有：焦点没落到别的可聚焦元素上时回到搜索框，所以点了别处再打字，仍然进搜索框。第二阶段先回源读 `FocusedTextBox` 的 `HoldFocus` / `RequestsFocus`，再照做，并核它与改键捕获、Tab 循环的交互。
5. **`43l-songselect-search-hold-focus.spec.ts:417-421`**：断言仍绿，但通过的理由变了，现在输入进了抽屉的搜索框。第二阶段把断言改成照官方的性质：设置开着时打的字进设置的搜索框，不进选歌页的搜索框。
6. **第二阶段要做的**（brief 到时写）：
   - **端到端**：新 spec 与回归清单（报告第 7 节的 33 个文件），其中：
     - `05b-main-menu-overlay-gating.spec.ts:57-58`、`16b-loader-flow.spec.ts:241-249` 改成官方行为：第一下 Esc 关抽屉、底下的屏幕不动，第二下 Esc 才轮到屏幕；
     - 43l 照第 5 条改。
   - **D254 后半**：控件换成官方语言。
   - **D302**：改键捕获照官方。
   - **第 4 条**：HoldFocus。
   - **视觉循环 ≥ 3 轮**（impeccable）：打开中途一帧、打开后、搜索后、和通知托盘同屏切换。截图核对抽屉与右上角的托盘在几何上不冲突。
   - **`src/scores/ConfirmDialog.svelte:39`**：过时的 z-index 注释一并改。
7. 「抽屉开着时进入游玩」：实现方推断现有入口都到不了。第二阶段端到端核一次：找得到入口就断言抽屉关了；找不到就照实写「防御性不变量，无入口可测」。

## 第二阶段派发（2026-10-29，leader）

- 浏览器通道在 18g 关票后放行。
- leader 先把集成分支 `6258fad0` 并进 `lane/32c`，没有冲突，得到 `4861a248`；检查链退出 0，单测 4296 全过。之后集成分支只并进了 18g（只改 taiko 的文件与 18d、18g 的 spec），与本票不重叠，没有再并。
- [brief](../lane-reports-2026-10-01/32c-evidence/seg2-brief.md) 加了「分段」：2a 新 spec、拔线、改键捕获、搜索框持焦、三份旧 spec；2b 控件换成官方语言与视觉循环；2c 回归与检查链。每段交完停下。会话可能中途中断长的会话，分段让每个实现方的上下文短一些。
- 2a 派出，haiku max。

## 第二阶段 2a 审查（2026-10-29，leader）

实现方的报告写在返回文本里；证据在 `lane/32c` 工作树的 `.tmp/32c/evidence/seg2/`。代码由 leader 按路径提交在 `lane/32c`（`626f319b`，11 个文件）。

**leader 复核**
- 读 diff：`SettingsScreen.svelte` 的交还焦点挂在 window 冒泡阶段，判断复用选歌页 `songSelectSearchFocus.ts` 的 `shouldForwardKey`，只把作用域换成抽屉根节点；改键录入期间靠 `defaultPrevented` 不交还。
- 实现方读数（JSON）：新 spec 23 条 22 过，红的是 H3；B、C `--repeat-each 3` 6 条全过；三份改了断言的旧 spec 3 过；拔线 e1–e12 里，单拔 e4、e11b 不红，两道一起拔（e11）才红，其余单根都红。
- e4、e11b：两道门（`screenHotkeysEnabled`、`blockingOverlay`）各自都能挡住，单拔一道是等价变异，接受。H 原来红不起来是断言读得太早（选中 75–400 ms 后才变），实现方改成先同步读 `defaultPrevented` 再等 1000 ms，接受。
- 实现方往 `$OW_REF_ROOT/osu` 误写过一个文件（`git show` 的重定向），随即删掉，参照树 `git status` 干净。

**裁定**
1. 第 3、4、7、8、9 条接受。第 8 条有真实入口：过渡屏上打开抽屉，过渡屏停在等待，关了才进游玩，照官方 `PlayerLoader.cs:142-145`。
2. **H3：关抽屉后焦点回到工具栏的设置按钮，选歌页的方向键、打字都不响应。** 照官方修，选实现方的 (a) 案：
   - 官方焦点浮层收起时清空焦点（`FocusedOverlayContainer.cs:23-26`），键回到屏幕；工具栏按钮在官方不可聚焦。本仓为了无障碍让工具栏可 Tab 到，关闭后焦点还给打开它的按钮（D236，本票验收），这两条都保留。
   - 改法：屏幕热键的作用域把工具栏（`data-testid="toolbar"` 的子树）算进来。按钮自己处理的键仍由已有的判断放行给按钮（`focusedControlHandlesKey`、`isNativeActivationTarget`：Enter、空格激活按钮）。方向键、打字回到屏幕。
   - 选歌页：`SongSelect.svelte` 的 `inSongSelectScope`（`:2415`）。主菜单的同类判断在 `MainMenu.svelte:270-277`，注释里写着「工具栏按钮……需要拦截」，关抽屉后主菜单热键同样不响应，一并照这条改：工具栏子树算进作用域，但 Enter、空格在按钮上时交给按钮。
   - 两处都写成同一个函数，放在 `src/shell/` 下，单测覆盖：工具栏按钮上的方向键算屏幕的，Enter、空格不算；工具栏外的其它浮层控件不算。
   - 端到端：H3 转绿；主菜单补一条：关抽屉后按主菜单的热键有反应。拔线：作用域去掉工具栏，两条都红。
3. 2b 加上第 2 条，再做第 5、6 条。

## 第二阶段 2b 审查（2026-10-29，leader）

实现方的报告写在返回文本里；证据在 `lane/32c` 工作树的 `.tmp/32c/evidence/seg2b/`。代码由 leader 按路径提交在 `lane/32c`。

**leader 复核**
- 实现方读数（JSON）：新 spec 25/25（控件改造前后各一次）；H3、M1、M2 `--repeat-each 3` 9/9；`46a-a11y` 23/23；拔线 e1（作用域去掉工具栏）红 H3、M1，e2（工具栏按钮上的 Enter、空格也归屏幕）红 M2。单测 sliderTrack 4/4、screenKeyScope 5/5、令牌两份 7/7。
- 亲眼看了 R3 的三张：1280 的音量与开关、1280 的改键录入、1920 的读数与诊断。滑块是官方 RoundedSliderBar 的结构（填充段 + 胶囊形 nub），开关的 nub 在右、开为实心关为描边（`OsuCheckbox.cs:50`、`Nub.cs`），改键录入时「取消」「清除」在行下方靠右（`KeyBindingRow.cs:216-231`）。抽屉与右上角托盘不重叠。
- 视觉循环：R1 改了产品（改键行挤坏、皮肤导入标签断行），R2、R3 只看不改，R2 修的是截图脚本的取帧时刻。三轮都截了、看了，后两轮没有新问题，算收敛，接受。
- 官方回源：`OsuGame.cs:1197-1202`（OSD 直接挂在 OsuGame 上）、`:1259-1260`（互斥的只有 Settings、Notifications、FirstRunOverlay）；`osu.Game/Overlays/NotificationOverlay.cs:194-197`（通知面板隐藏时新通知照常弹成 toast）；`osu.Game/Screens/Menu/ButtonSystem.cs:295-316`（初始态下除 Escape、F 键、媒体键、带修饰键与长按外，任意键都展开主菜单）。

**裁定**
1. **`32b-settings-reach-game.spec.ts:314`、`:604` 的红是本票第一阶段引入的**（集成分支 `6258fad0` 上绿，`lane/32c` 2a 的提交上红），根因在本票的互斥做法，2c 先修：
   - 官方互斥藏的是通知**面板**（历史列表）；面板藏着时新通知照常弹成 toast（`NotificationOverlay.cs:194-197`）。本仓没有历史面板，托盘就是官方的 toast 层（`src/shell/notifications.ts:240-251`，draft 12 §2.5）。所以「开抽屉时收起托盘」等于抽屉开着时所有提示都看不见，官方没有这回事。
   - 改法：打开抽屉不再收起托盘。抽屉开着时点工具栏的通知按钮，照官方「通知打开 → 设置关闭」：抽屉关上，托盘处于展开；抽屉关着时这个按钮照旧切换展开、收起。机制由实现方定，报告里写明。
   - F 用例照新规则改写；拔线两根：恢复「开抽屉收起托盘」、去掉「点通知按钮关抽屉」，各自要红。32b 那两条要转绿。
   - 设置变更提示（OSD）照官方是独立通道，不进托盘，已经裁定归 38f 第二阶段（38f 票面「第一阶段审查」第 6 条）。在那之前它照旧走托盘，修完上面这条就看得见。
2. **`SongSelect.svelte`、`MainMenu.svelte` 超出 2b 追加清单的改动接受**：H3 的 Enter、空格例外要看按键，只改作用域判断传不进按键值；新加的 `keyInSongSelectScope`、`isKeyInMenuScope` 只用在按键路径，鼠标路径照旧。
3. **H3 带来的两个可见变化接受，都照官方**：焦点在工具栏按钮上时按 Escape，展开态的主菜单收起；初始态时打字展开主菜单。官方工具栏按钮不持有键盘焦点，这些键本来就到 `ButtonSystem`（`ButtonSystem.cs:295-316`）。
4. **Firefox 下滑块退回原生外观**：2c 补上 `-moz-range-track`、`-moz-range-progress`、`-moz-range-thumb` 的同一套样式。本机只装了 Chromium，这一条只能读代码，报告里照实标。
5. `src/settings/osd.ts` 头注释里的官方路径写错了（`osu.Game/Overlays/OSD/OnScreenDisplay.cs` 在钉住的版本里不存在，应为 `osu.Game/Overlays/OnScreenDisplay.cs`）。这个文件归 38f，`lane/38f` 已经重写过它，写进 38f 票面，第二阶段一并改。
6. 2c 先做第 1、4 条，再做第 10–12 条（回归、整份重跑、检查链）。32b 整份进回归。

## 第二阶段 2c 审查（2026-10-29，leader）

实现方交了 2c：互斥照官方改了（`App.svelte` 的 `openSettings` 不再收起托盘；新加 `handleToolbarNotifications`，抽屉开着时点通知按钮会关抽屉、展开托盘，焦点留在按钮上；`Toolbar.svelte` 的通知按钮交给调用方处理）。Firefox 的滑块样式补上了，只读代码，没在 Firefox 实跑。F 用例改写后 32c 25/25、32b 16/16，`:314`、`:604` 转绿。拔线两根都红（`mut-f1`：开抽屉时收起托盘；`mut-f2`：点通知按钮不关抽屉）。检查链退出 0，单测 4322 条。回归 33 个 spec，27 个全过。leader 读了 diff 和回归汇总：源码最后一次改在 02:00Z，回归 02:12Z 起跑；`SettingsScreen.svelte` 03:51Z 那次只改了注释，检查链跟着重跑过。

1. **本票带出的两条红，改用例，照官方**：
   - `tests/05b-main-menu-overlay-gating.spec.ts:115`（焦点在关闭按钮上）：照同一文件 `:57-58` 那条的改法改。按 ArrowRight 之后，断言焦点仍在关闭按钮、主菜单仍是 topLevel，这是 `overlayOpen` 门的拔线点。然后第一下 Esc 关抽屉、主菜单不动，第二下 Esc 才轮到主菜单。官方焦点浮层收到 Back 就收起（`OsuFocusedOverlayContainer.cs:102-117`），第一阶段审查第 2 条已定。
   - `tests/43l-songselect-search-hold-focus.spec.ts:415`（TC12）：焦点在工具栏按钮上打字，改成字进选歌页的搜索框。官方工具栏按钮不持有焦点，选歌页的搜索框 `HoldFocus`（`osu.Game/Screens/Select/FilterControl.cs:132`），打的字本来就进它；2b 审查第 3 条已定。用例名跟着改。设置开着那一段不动。
   - 两份整份跑。拔线：05b 那条照它头注释的写法拔掉 `overlayOpen` 门；43l 那条让屏幕热键的作用域不含工具栏。各自要红。
2. **既有的四条红**：
   - `43i:417` 是 D263（02k）；
   - `shell-toolbar-jukebox:964` 与 D315 同一写法（02k）；
   - `42-confirm-dialog:425` 与 `43j-songselect-mods-panel:486` 在集成分支源码上也红，没有登记过，登记 **D338** → 02k。
3. **工具栏的通知热键**：Ctrl+N（`toggleNotifications`，D303 → 38f）还没有处理器。官方热键就是点这个按钮（`osu.Game/Overlays/Toolbar/ToolbarNotificationButton.cs:27` 的 `Hotkey`）。38f 接的时候走 `handleToolbarNotifications` 同一条路，写进 38f 票面。
4. Firefox 那套 thumb 没有照 WebKit 加 `margin-top`，是推断。登进报告的偏离，不另开票：本仓门禁只跑 Chromium。

## 2c 修复轮 1 审查（2026-10-29，leader）

两份 spec 照裁定改完：05b 整份 33/33，43l 整份 26/26，`tsc -p tsconfig.tests.json` 退出 0。43l 那根拔线红：屏幕热键作用域去掉工具栏，`:416` 读到空串。05b 那根（拔掉 `MainMenu.svelte:301` 的 `overlayOpen` 门）没红。实现方加了一根探针，把 `:292`、`:296`、`:301` 三处一起拔，结果红在 `:148`：一下 Esc 既关了抽屉，又把主菜单收回 initial。读代码看：焦点在关闭按钮上时，浮层门（`:292`，`overlayGate.ts`）和主菜单作用域（`:296`）各自就挡住了，所以 `:301` 这一层对这条用例是等价变异。

实现方还查出一处偏离：`src/shell/overlayGate.ts:6-8` 的头注释说点唱机浮层「已登记」，实际 `src/` 里只有 `App.svelte:245` 登记了设置抽屉，点唱机从来没登记过。主菜单和选歌页靠各自的 `overlayOpen` 属性挡住了点唱机（`App.svelte:309`），别的屏幕没有挡。

### 裁定

1. **点唱机浮层照头注释登记进浮层门**（`App.svelte` 加一行，与 `:245` 同样的写法）。官方的点唱机 `NowPlayingOverlay` 是焦点浮层，开着时挡住所有非位置输入（`osu.Game/Graphics/Containers/OsuFocusedOverlayContainer.cs:26` 的 `BlockNonPositionalInput => true`），背后的任何屏幕都收不到键。现在只有主菜单、选歌页经属性挡住。改在浮层门这一处，各屏幕自己的那一层先不动。
2. **05b 补一条用例**（实现方的 B 案）：点唱机浮层开着，焦点在 `toolbar-jukebox-toggle` 上，主菜单在 initial，按一个会让主菜单展开的字母键，断言主菜单仍是 initial。拔线：
   - 拔掉第 1 条的登记，同时拔掉 `:301`，要红；
   - 只拔其中一处的结果照实记下（预计是等价变异）。
3. **`05b:115` 的标题和 `:122` 的注释照证据改写**：这条用例由三层守着（浮层门、主菜单作用域、`overlayOpen`），单拔 `:301` 是等价变异（`mut-m05.json`），三层一起拔才红（`mut-m05x.json`）。写清只靠 `overlayOpen` 那一层的情形由第 2 条那条新用例测。
4. **回归**：凡用到点唱机浮层的 spec 都整份跑一遍。依据是第 1 条改变了「点唱机开着时屏幕热键」这一处行为：
   - `05b-main-menu-overlay-gating`、`05b-marquee-next-track`、`05b-menu-bootstrap-pick`；
   - `38c-jukebox-next-plays`、`43h-songselect-random`、`43l-songselect-search-hold-focus`、`43m-c-global-selection`；
   - `46f-icon-fonts`、`shell-toolbar-jukebox`、`32c-settings-drawer`。
   变红的先在本道 2c 之前的源码上对照（同 2c 的做法），是第 1 条引入的就停下报给 leader。`shell-toolbar-jukebox:964`、`:1204` 是既有的（D315 同族），只有它们红时写明，不用对照。
5. `.tmp/32c-m1-mut`～`m4-mut` 是第一阶段的拔线副本（`seg1-report.md:71-74`），归本道，收尾时照规矩点名删掉。

## 2c 修复轮 2 审查与关票（2026-10-29，leader）

修复轮 2 交付：
- **登记**：点唱机浮层登记进浮层门（`App.svelte:246-249`）。
- **05b 新用例**：点唱机开着、焦点在工具栏「点唱机」按钮上时，按字母键不展开主菜单；同一条里有对照，点唱机关着时同一个键会展开。
- **改写**：`05b:115` 的标题与注释按拔线证据改写。
- **拔线**：
  - 单拔登记、单拔 `:301`、两处一起拔，结果都绿：字母键还经过 `handleActivateLogo()` 的 `:158`，被它挡住；
  - 三处一起拔才红（`mut-D.json`）；
  - 注释照这个结果写，不照裁定原先预期的写法。
- **回归 11 个 spec**：
  - 43m-c E1 红，改动前源码与集成分支 `d4ce8484` 上同一断言也红，是既有红；
  - `shell-toolbar-jukebox:964`、`:1204` 红，是 D315 同族；
  - 其余全过。
- **检查链**：退出 0。

实现方提出再加一条展开态的方向键用例。方向键走 `:323`，不经 `:158`，单拔登记加 `:301` 应该会红。不加：这一层由三处共同守着，三处一起拔已有用例证明会红。再加一条只能多证明「两处一起拔也会红」，不改变已判的产品行为。

**43m-c E1 在集成分支上就红，没登记过**：`tests/43m-c-global-selection.spec.ts:665`，失败断言 `:839`（期望 ≤1，实得 2）。登记 **D340** → 02k。

### 并入

- `lane/32c` 提交 `d28f772a`，并进集成分支，合并提交 `10fdce77`。
  - 32c 改的文件与集成分支在 `6258fad0` 之后改的文件没有交集；后者是 18g 的 taiko 渲染器与两份 spec。
- 集成态检查链：退出 0；svelte-check 1207 个文件 0 错；单测 4394 条全过。
- 集成态端到端（leader 跑，槽位 `leader-32c`，`--gpu`，适配器缓存 LUID `0,82970`）：32c 25/25、32b 16/16、18g 9/9、18d 5/5，没有跳过、没有 flaky。证据在 [`32c-evidence/merge/`](../lane-reports-2026-10-01/32c-evidence/merge/)。18g、18d 是集成分支在 `6258fad0` 之后改过的那一侧，跑它们是为了确认合并没有带坏 taiko 渲染器。
- 证据入库在 [`32c-evidence/`](../lane-reports-2026-10-01/32c-evidence/)：`seg1` 补齐；`seg2`、`seg2b`、`seg2c` 新入库；`.log`、`.mts` 等后缀加了 `.txt`。

### 核销

D56、D83、D109、D236、D254、D273、D299、D302 八行都在本票做完：
- 抽屉（D56）、搜索（D83）、浮层门（D109）；
- 背景 inert 与焦点留在抽屉里（D236）；
- 改键行的动作名与控件换皮（D254）；
- 定宽数字与 FPS 字号（D273）；
- 32b 第二局先选中（D299）；
- 改键录入 Esc、Tab（D302）。
