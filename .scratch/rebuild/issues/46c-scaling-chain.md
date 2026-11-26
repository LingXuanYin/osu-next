# 46c：非选歌屏进入官方缩放链（追加票，46 的子票）

**Status:** done

**阻塞**：32c（设置屏改成左侧抽屉）、16c S4b（`Gameplay.svelte` / `PauseMenu.svelte` 串行链）。**性质**：功能与观感 parity（版式等比）。**起因**：46 号票的代码级审计（P2 响应式、P3 字阶双轨），DEBTS **D233**。

## 问题与证据

官方这几屏都在 `ScalingContainer` 里按屏幕等比缩放；本仓只有选歌页推导过这条链（`src/screens/songSelectLayout.ts` 的 `u = min(W/1024, (H − 40·s1)/768)`）。其余屏是固定布局：

- 结算：`Results.svelte:296` `--results-content-width: 640px`；
- 设置：`SettingsScreen.svelte:363` `max-width: 60rem`；
- 暂停：`PauseMenu.svelte:43` `min-width: 220px` + rem 间距；
- 过渡屏：`PlayerLoader.svelte` 31 处字面间距。

大屏（1920×1080、2560×1440）下这几屏与选歌页不是同一比例；窄窗口（1024×600）审计逐屏推过，无溢出、无遮挡、无不可达操作。

2026-10-21 46a 关票：`--font-size-heading`、`--font-size-sm`、`--font-size-xs` 三个名字已定义成字阶刻度的别名（→ heading1、caption1、caption2，见 `src/app.css`）；本票改消费点时可以直接写刻度名，再删掉别名。

## 要做的

1. **设计**（只读，先交 leader 审）：把 `songSelectLayout.ts` 的 `u` 提成全局（`--u`）的方案——在哪一层算、何时重算（resize）、选歌页现有的 `u` 如何与它共存（先 grep 既有实现，写明复用或为什么新建）。逐屏给出「固定值 → `calc(var(--u) * N)`」的对照表，每处带官方 `file:line`。
2. **实现**：四屏按表改；`data-theme` 的 `results` / `settings` 两条色相（`src/design/overlayColourProvider.ts:161-166`、`src/app.css:437-455`）顺带挂上（审计 P3）。
3. **字阶与间距**：改动过的文件里，字面值换到刻度上；刻度不够用就增档，两份令牌文件同步。

## 验收

1. 四屏在 1024×600、1280×720、1920×1080、2560×1440 各截一张，与 1280×720 的版式等比（量关键元素的相对位置，不只看图）；无横向滚动条、无元素互相压住。
2. 视觉循环三轮，预测先落盘。
3. 相关 spec（结算、设置、暂停、过渡屏）逐文件记通过数；`npm run check` 退出 0。
4. 跑 Impeccable 检测器（交付规则第 3 条）。

## 2026-10-27 补（leader）

21b-1 把暂停菜单改成了暂停层与失败层共用的 `src/screens/GameplayMenu.svelte`（`PauseMenu.svelte` 只剩配置），见 21b 票面「21b-1 第一阶段审查」。上面「现象」里 `PauseMenu.svelte:43` 那一处，21b-1 并入之后在 `GameplayMenu.svelte` 里；本票的「暂停」覆盖两层。46c 已经排在 46e 之后，21b-1 也改这两个文件，开工前先确认 21b-1 已并入。

## 范围追加（2026-10-28，leader）：D317

- 21b-1 已关票，这一项阻塞解除。暂停层与失败层现在共用 `src/screens/GameplayMenu.svelte`，本票的「暂停」照它做。
- 菜单根节点补对话框的读屏语义：`role="dialog"`、`aria-modal="true"`，`aria-labelledby` 指向标题。原是 D234 的一部分，官方没有对应，属于网页的无障碍要求。
- 验收：读无障碍树（Playwright `page.accessibility` 或 `getByRole("dialog", { name })`），暂停层与失败层各一条；拔线：去掉 `role`，要红。

## 第一阶段派发（2026-10-29，leader）

- 阻塞全部解除（32c、16c S4b、46e、21b-1、46g 都已关）。第一阶段只读、只写笔记，haiku max，借 leader 的工作树：官方 `ScalingContainer` 的模式与四屏所在的层、本仓既有的单位（`--ss-u`、过渡屏的 `footerMetrics.u`、`--skip-u`、成绩卡的 `--u`）复用还是新建、四屏「固定值 → `calc(var(--u) * N)` → 官方常量」对照表、`data-theme` 两条色相与 D317 的现状、分段与在制分支的文件重叠。[brief](../lane-reports-2026-10-01/46-impeccable/46c/seg1-brief.md)。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记、四屏现状清单（`inv-*.txt`）与官方源码副本入库在 [46c/seg1/](../lane-reports-2026-10-01/46-impeccable/46c/seg1/)；完整对照表在 `notes-03-design.txt` §4，拔线清单在 §6。

**leader 回源核过的**
- 两层缩放：`ScalingContainer` 每一层都套一个保持 1024×768 的 `DrawSizePreservingFillContainer`（`osu.Game/Graphics/Containers/ScalingContainer.cs:76-90`），`ScalingMode` 只管用户自己调的缩放框，默认关着也照样有这一层。外层：`OsuGame.cs:942` `CreateScalingContainer() => new ScalingContainer(ScalingMode.Everything)`，`OsuGameBase.cs:409` 用它包住整个游戏内容 ⇒ `s1 = min(W/1024, H/768)`。屏幕层：`OsuGame.cs:1108` `ScreenContainer = new ScalingContainer(ScalingMode.ExcludeOverlays)`，扣掉工具栏后再保持一次 ⇒ `u = min(W/1024, (H − 40·s1)/768)`，与 `songSelectLayout.ts` 推的一致。
- 结算、暂停与失败、过渡屏、跳过按钮都在 `ScreenStack` 里（屏幕层，单位 u）；设置面板挂在 `leftFloatingOverlayContent`（`OsuGame.cs:1147` 建、`:1227` 挂），在屏幕层之外，单位是 s1，宽 570 = 侧栏 170 + `PANEL_WIDTH` 400（`Overlays/SettingsPanel.cs:44`、`:49`）。
- **工具栏也在外层里**：`Toolbar` 挂进 `topMostOverlayContent`（`OsuGame.cs:1184-1193`），它是游戏内容的子节点，被外层 `ScalingContainer` 包着 ⇒ 高 40·s1 px（1920×1080 下 56.25 px）。43 号票「全局结构前提」说官方工具栏「根本不在被缩放的容器里」、`src/shell/Toolbar.svelte:447` 的注释说它「未缩放」，都不对：它不在屏幕层里，但在外层里。
- 结算卡宽：本仓 `Results.svelte:472` 已是 360（46e），官方 `Screens/Ranking/ScorePanel.cs:41` `EXPANDED_WIDTH = 360`。过渡屏的列宽：官方 `SettingsToolboxGroup.CONTAINER_WIDTH = 270`（`Overlays/SettingsToolboxGroup.cs:26`）加两侧 `padding = 25`（`Screens/Play/PlayerLoader.cs:208`、`:231`、`:244`）= 320；本仓注释写的 400 没有出处。
- `data-theme`：DOM 上只有主菜单与选歌页设了它；`app.css` 里 results、settings 两块没有元素用到，结算与设置都落到 `:root` 的色相。
- `GameplayMenu.svelte:45` 的根节点没有 `role`，`:47` 的标题没有 `id`（D317 现状）。
- 在制分支（按各自与集成分支的分叉点算，只看分支自己的改动）：`app.css` ← 05f、18b、46h；`main.ts` ← 10b；`App.svelte` ← 18b、46h；`SettingsScreen.svelte` ← 32d；`Results.svelte` ← 46h。`GameplayMenu.svelte`、`PlayerLoader.svelte`、`Toolbar.svelte`、`SkipOverlay.svelte`、`songSelectLayout.ts` 没有在制分支动。实现方报的「App.svelte 与 05f、38f、39j、17b 冲突」是把集成分支后来的改动也算进去了，不成立。

**裁定**（Q 号对应实现方报告的编号）
1. **两个全局单位**：`--s1`（外层）与 `--u`（屏幕层）写在 `:root` 上，由 `main.ts` 装一个随 `resize` 重算的写入方；公式是 `src/design/screenUnits.ts` 里的纯函数，`songSelectMetrics` 改调它，同一个公式只留一份（Q3）。选歌页继续写自己的 `--ss-u`（同一个函数算出的同一个值，它的消费者不动）；过渡屏改用全局 `--u`。
2. **设置抽屉用 s1**（Q1）：照官方，宽 570·s1、侧栏 170·s1、内容 400·s1。
3. **工具栏改成 40·s1**（Q2），推翻 43b 的「全局取舍」：那条取舍的前提是「我方 UI 不建 1024×768 缩放空间」，本票正是要建它；spec 346 只是不给玩家缩放与位置微调的设置项，官方默认设置下这条缩放链照样在。工具栏随 s1 之后，选歌页的列表顶与官方对齐（43g 的「按底边对齐」换算可以变成直接对齐）。改在段 B2，选歌页与工具栏的 spec 是回归面；`Toolbar.svelte:447` 的注释同时改正。
4. **结算卡宽 `calc(var(--u) * 360)`**（Q4），出处 `ScorePanel.cs:41`；官方没有屏幕级宽度封顶，不另加。
5. **过渡屏的列宽照官方 320 单位**（Q5）：段 B1 先回源认清本仓的左列对应官方哪一列，写进票面再改；`PlayerLoader.svelte:800-801` 的注释改正。
6. **跳过按钮并进本票**（Q6）：官方 `SkipOverlay` 在 Player 里、屏幕层（`Screens/Play/SkipOverlay.cs:77-78`）；`SkipOverlay.svelte:203` 写的「官方按屏幕像素 1:1（参照 1366×768）」在参照树里找不到出处。`--skip-u` 改成 `var(--u)`，段 B1 做。
7. **D317 用 `aria-labelledby`**（Q7），照票面：标题加 `id`，根节点 `role="dialog"`、`aria-modal="true"`。
8. **验收视口加一个宽度受限的 900×1000**（Q8）：1024×600 是高度受限的宽屏（W/H 1.707），原来的四个视口都在同一档，宽度受限的那条分支没人测。
9. `data-theme`：结算页的根节点挂 `results`，设置抽屉挂 `settings`（段 B2），`app.css` 那两块从死代码变成生效。
10. 票面「问题与证据」里的固定值大多已过期（46e、32c、21b-1 之后），以入库的 `inv-*.txt` 与 `notes-03-design.txt` §4 为准。
11. 字号别名：消费点改成刻度名，删掉别名（段 A，不开浏览器，值不变）。

**分段**
- **段 A**（不开浏览器，现在派，haiku max）：`screenUnits.ts` 与单测（以 `officialChain` 为 oracle 扫视口），`songSelectMetrics` 改调它；字号别名。[brief](../lane-reports-2026-10-01/46-impeccable/46c/segA-brief.md)，工作树 `lane/46c`。
- **段 B1**（开浏览器，等 10b 并入，`main.ts`）：全局写入方；暂停与失败层（G 组）与 D317；过渡屏（P 组、列宽 320）；跳过按钮；`designTokenUsage.test.mts` 的 `--u` 白名单；五个视口的相对位置断言与对话框的无障碍树断言，各带拔线；视觉循环 ≥ 3 轮，Impeccable 检测器。
- **段 B2**（开浏览器，等 46h、32d 并入）：结算页（R 组、卡宽 360·u、`data-theme`）；设置抽屉（S 组用 s1、`data-theme`）；工具栏 40·s1 与选歌页回归；同样的断言、拔线、视觉循环。

## 段 A 审查（2026-10-29，leader）

- 代码由 leader 按路径提交在 `lane/46c`（`35793622`）：新增 `src/design/screenUnits.ts`（`screenUnits`、`screenUnitCssVars`；三个官方常量挪到这里，`songSelectLayout.ts` 重新导出、导出名不变），`songSelectMetrics` 的 `s1`、`u` 改调它；两份令牌文件（`src/app.css`、`design/_tokens.css`）删掉三个别名与注释。
- leader 读了 diff，逐文件重跑单测：`screenUnits` 4/4、`songSelectLayout` 17/17、`designTokenUsage` 5/5、`designTokensSync` 2/2。实现方的数：以 `officialChain` 为 oracle 扫 7212 个视口，容差 1e-9；点名视口 s1 / u：1024×600 0.78125 / 0.74056，1280×720 0.9375 / 0.88867，1920×1080 1.40625 / 1.33301，2560×1440 1.875 / 1.77734，900×1000 0.87891 / 0.87891（宽度受限）；拔线 M1（去掉工具栏项）、M2a/M2b（min 改 max）、M3（s1 只取高）都红在数值断言上；检查链退出 0，单测 4558 全过。证据在工作树的 `.tmp/46c/evidence/segA/`，关票时入库。
- 审查时补的一条：别名在 `design/_tokens.css` 里也有一份（第一阶段审查只写了 `app.css`），`designTokensSync.test.mts` 要求两份一致，两边一起删。字号别名这一项（D233 的后半）做完。

## 段 B1 brief（2026-10-30，leader）

- [brief](../lane-reports-2026-10-01/46-impeccable/46c/segB1-brief.md)：`main.ts` 的全局 `--s1`、`--u` 写入方（公式只在 `screenUnits.ts`）、暂停与失败层 G1–G7 与 D317、过渡屏先回源认清左列对应官方哪一列（对不上就停下报 leader）、跳过按钮改用 `--u`；端到端五个视口（含 900×1000）、拔线六根、视觉循环三轮与 Impeccable 检测器。不碰 `app.css`、`Gameplay.svelte`、结算页、设置抽屉、工具栏（段 B2）。端口 42720，haiku max，浏览器队列 33。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：观感 parity 的「比例」（spec「Solution」）：官方所有屏幕都在全局缩放链里（`ScalingContainer`、`DrawSizePreservingFillContainer`），本站只有选歌页随窗口缩放。这不是 Q37 排除的「玩家可调的画面缩放设置」，是版面等比；spec 故事 346 说的是玩家不需要缩放设置项，因为布局自适应；本票做的正是这个自适应。已核官方 `ScalingContainer.cs`、`OsuGame.cs`（`CreateScalingContainer`、`ScreenContainer`）、`ScorePanel.cs`（`EXPANDED_WIDTH = 360`）。

## Agent Brief

**Category:** enhancement
**Summary:** 让非选歌屏（过渡屏、暂停层与失败层、跳过按钮、结算页、设置抽屉、工具栏）进入与选歌页同一套官方缩放单位 `--s1`、`--u`，并给游戏内菜单补对话框的读屏语义。

**Current behavior:**
- 官方：`ScalingContainer` 的每一层都套一个保持 1024×768 比例的 fill 容器。外层（`OsuGame.CreateScalingContainer` 是 `ScalingContainer(ScalingMode.Everything)`）的单位 `s1 = min(W/1024, H/768)`；屏幕层（`ScreenContainer` 是 `ScalingContainer(ScalingMode.ExcludeOverlays)`）扣掉的是 `toolbarOffset`（`OsuGame.cs:183` = 工具栏当前的 `Position.Y` + `DrawHeight`，`:1722` 作为 `ScreenOffsetContainer` 的上内边距），它跟着工具栏的实际位置走：工具栏显示时是 40·s1，单位 `u = min(W/1024, (H − 40·s1)/768)`；工具栏隐藏时（`Toolbar.cs:297` PopOut 把它移出 `-DrawSize.Y`）偏移为 0，屏幕层的单位就等于 `s1`。结算页在屏幕层，且结算屏不隐藏工具栏（`OsuScreen.HideOverlaysOnEnter` 默认 false，进入时 `Toolbar.Show()`），单位是 `u`；游玩屏 `Player.HideOverlaysOnEnter => true`（`Player.cs:71`）会关掉工具栏，所以游玩期间屏幕层的暂停层、失败层、跳过按钮，单位等于 `s1`，不是 `u`。设置面板在屏幕层外，单位 s1，宽 570（侧栏 170 + 内容 400）；工具栏在外层，高 40·s1。过渡屏（`PlayerLoader`）没有覆写 `InitialOverlayActivationMode`，取 `OsuScreen` 的默认值 `All`（`OsuScreen.cs:55`；`UserTriggered` 是游玩屏 `Player.cs:86` 的设置，不是过渡屏的），所以浮层激活模式不会让工具栏关掉。过渡屏上工具栏显不显只看 `HideOverlaysOnEnter`（`PlayerLoader.cs:59` 返回 `hideOverlays`，`OsuGame.cs:1812-1815` 在进入屏幕时按它二选一）：从选歌页第一次进过渡屏时 `hideOverlays` 为假，进入时 `Toolbar.Show()`，工具栏显示，过渡屏所在的屏幕层单位是 `u`；只有重开回到过渡屏时，`prepareForRestart`（`PlayerLoader.cs:570-573`）已把 `hideOverlays` 设成真，进入时 `CloseAllOverlays()` 把工具栏收起（`OsuGame.cs:332-340`），单位是 `s1`。本站过渡屏现在保留工具栏（加载页上工具栏照常可用），与官方第一次进入的状态一致；经过渡屏重开的路径归 16d（落地前本站的重开不经过渡屏）。
- 本站：只有选歌页推导过这条链（选歌页私有的 `songSelectMetrics`）。其余屏是固定值：结算卡宽固定 360 px（数值与官方一致但不随窗口缩放）；工具栏高固定 2.5rem；设置抽屉侧栏 170 px、内容 400 px 固定；过渡屏左列固定 400 px（官方对应的是 `SettingsToolboxGroup.CONTAINER_WIDTH` 270 加两侧 padding 25，共 320，本站的 400 没有出处）；跳过按钮的 `--skip-u` 固定为 1px；游戏内菜单（暂停层与失败层共用）的根节点没有 `role` 与 `aria-labelledby`；`data-theme` 的 `results`、`settings` 两条规则没有元素使用；
- `lane/46c` = 35793622，未并入集成分支。该提交里：纯函数 `screenUnits` / `screenUnitCssVars`（以官方链为 oracle 扫 7212 个视口的单测）；`songSelectMetrics` 改调它；两份令牌文件删掉三个别名。集成分支上没有任何 `screenUnits` 的调用方，全局 `--s1`、`--u` 的写入方也尚不存在；本票沿用这条分支上已有的这些东西，不重写。
- 依赖：结算页的缩放依赖 46h（同改结算页，`lane/46h` = 81c01d43，未并入集成分支），设置抽屉的缩放依赖 32d（同改设置页，`lane/32d` = c3524ae7，未并入集成分支）；这两屏的缩放改动在对应票并入之后做。

**Desired behavior:**
1. **全局单位**：`--s1` 与 `--u` 写在根上，窗口 resize 时重算；同一视口下选歌页自己的 `--ss-u` 与 `--u` 数值相同，选歌页既有表现不变。参考值：1024×600 为 0.78125 / 0.74056，1280×720 为 0.9375 / 0.88867，1920×1080 为 1.40625 / 1.33301，2560×1440 为 1.875 / 1.77734，900×1000 为 0.87891 / 0.87891（宽度受限分支）。
2. **各屏照官方所在的层换算**：
   - 结算页：成绩卡宽 360·u（`ScorePanel.EXPANDED_WIDTH`），官方没有屏幕级宽度封顶，不另加；结算页根节点挂 `data-theme="results"`。
   - 设置抽屉：宽 570·s1（侧栏 170·s1 + 内容 400·s1）；根节点挂 `data-theme="settings"`。
   - 工具栏：高 40·s1。官方工具栏在外层缩放里，推翻既有「未缩放」的取舍与注释。
   - 过渡屏：列宽照官方 320 单位；实现前先核对本站左列对应官方哪一列。列宽与间距的单位随该屏上工具栏的实际显隐（官方依据见 Current behavior 第一条）：
     - 从选歌页进入的一支：工具栏显示（官方此时也显示），用 `var(--u)`。
     - 经过渡屏重开的一支：归 16d（重开经过渡屏时照官方 `prepareForRestart` 隐藏浮层），本票不做这一支。
   - 暂停层、失败层（共用游戏内菜单）：尺寸与间距换到 `--s1`。它们只在游玩期间出现，那时工具栏是隐藏的，屏幕层单位等于 `s1`；用 `--u` 会在 `u ≠ s1` 的视口里偏小（1280×720 下 u = 0.88867、s1 = 0.9375，约小 5%）。
   - 跳过按钮：`--skip-u` 改成全局 `--s1`（官方 `SkipOverlay` 在游玩屏的屏幕层里，同样工具栏隐藏，单位是 `s1`）。
   - 上方「第一阶段审查」裁定 6 与「段 B1」把暂停层、失败层、跳过按钮写成用 `--u`，那是漏了工具栏隐藏这一条；以本 brief 为准。
   - 改动过的文件里，字面的 `font-size` 换到字阶刻度上，刻度不够用就增档，两份令牌文件同步。
3. **游戏内菜单的读屏语义**：根节点 `role="dialog"`、`aria-modal="true"`，`aria-labelledby` 指向标题（标题补 `id`）。官方没有对应，这是网页无障碍的要求（46a）。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `--s1`、`--u`（根上的 CSS 变量；数值由 `lane/46c` 的 `screenUnits` / `screenUnitCssVars` 给出）：`--u` 的含义是「工具栏显示时的屏幕层单位」；工具栏隐藏的屏（游玩期间的暂停层、失败层、跳过按钮，以及经 16d 重开回到的过渡屏）直接用 `--s1`，不另造第三个单位。
- `songSelectMetrics`：导出名与返回值不变。
- 两份令牌文件逐字同步（`designTokensSync` 通过）；`designTokenUsage` 通过，其中对 `--u` 的使用不报错。
- 游戏内菜单组件：根节点语义。
- 实现方式：用 /tdd；断言落在 spec「Testing Decisions」所说的契约上（纯函数输出、计算样式、无障碍树），不戳内部状态；打开页面的用例收集 console error 与 pageerror 并断言为空。

**Acceptance criteria:**
- [ ] `screenUnits` 的单测对上面五个视口的 `s1`、`u` 给出参考值（容差 1e-5），并覆盖宽度受限（900×1000）与高度受限两条分支；`lane/46c` 上的既有单测保持通过。
- [ ] 根上有 `--s1`、`--u`，resize 视口后值随之更新（端到端读 computed style）。
- [ ] 在 1024×600、1280×720、1920×1080、2560×1440、900×1000 五个视口，结算页、设置抽屉、暂停与失败层、过渡屏、跳过按钮、工具栏的关键元素相对位置与 1280×720 的版式等比（量几何，不只看图）；无横向滚动条，无元素互相压住。
- [ ] 结算卡宽等于 360·u，设置抽屉宽等于 570·s1，工具栏高等于 40·s1。
- [ ] 从选歌页进入过渡屏：工具栏显示，左列宽等于 320·u，间距按 u（1280×720 下读 computed style，像素值等于「官方单位数 × 0.88867」，而不是「× 0.9375」）；拔线：把过渡屏的单位换成 `--s1`，这条要红。
- [ ] 暂停层、失败层、跳过按钮的尺寸与间距按 s1 缩放：在 1280×720（s1 0.9375、u 0.88867）与 1920×1080（s1 1.40625、u 1.33301）读 computed style，对应元素的像素值等于「官方单位数 × s1」，而不是「× u」；拔线：把其中一处换成 `--u`，这条要红。
- [ ] 暂停层与失败层各一条：无障碍树里能取到名为其标题的 dialog（`getByRole('dialog', { name })`）。
- [ ] 结算页与设置抽屉的根节点上，`data-theme` 的 `results`、`settings` 规则生效（计算出的色相与默认不同）。
- [ ] 两份令牌文件里不再有三个字号别名，`designTokenUsage`、`designTokensSync` 单测通过；选歌页与工具栏相关既有用例仍通过。
- [ ] `npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图，视口覆盖上面五个。

**Out of scope:**
- 玩家可调的界面缩放与位置设置（Q37 不做，spec 故事 346）。
- 游玩画布的坐标变换契约（spec「必须在切票前回答的缺口」第 1 条，针对渲染层与输入层，不是 DOM 屏幕层）。
- 选歌页自身的缩放行为（已有，不动）；结算页的统计项重做（46h）；设置页的分区与条目（32d）。
- 游戏内菜单除读屏语义外的无障碍项。
- 重开改成经过过渡屏，以及重开回到过渡屏时浮层与工具栏的隐藏：归 16d，本票不做这一支。

注：界面的活用 impeccable（所有者规则）

承接 DEBTS：D233、D317

- 2026-11-11 leader 关票：并入集成分支 `18d9bca0`。impl/46c f07d2cd7（原实现方两次 API 499，收尾方在原工作树接手；与 32f 在 LoaderSettingsGroups.svelte 冲突已退回并解）；leader 在合并树上 npm run check 8300/8300。实现方：46c spec 5/5（--gpu，新 tip 重建）；视觉五轮（设置抽屉横向滚动、结算底栏字号、过渡屏窄视口 0.35 倍、滑条被挤只剩 nub 均已修），合并 32f 后右栏恢复钮未补截图；impeccable 1 条 gradient-text 保留（结算 PERFECT 竖直渐变，官方 ComboStatistic.cs:65）。先红：screenUnits 写入方、抽屉令牌、designTokenUsage 单测接缝取得；main.ts 调用与各屏 CSS 消费点只由端到端覆盖。范围外列入待开 needs-triage：设置抽屉内部字号 / 控件未按 s1、游玩 HUD 不随 s1、过渡屏大视口背景只铺左上、32f 右栏恢复钮固定 14 px 不随 --loader-u。
