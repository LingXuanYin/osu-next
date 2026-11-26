# 21b：失败层，以及它上面的「保存成绩」与观看失败的回放（追加票）

**Status:** done

**阻塞于**：无（21、29 已完成）。**性质**：功能 parity。**起因**：27 号票第一段审查（2026-10-23，DEBTS **D264**）。

> **2026-10-27 前提订正**：本仓没有失败层，失败之后直接进结算页（D280）。本票先补失败层与失败后的流程，再做保存成绩，分两段。见文末「前提订正」。

## 现象

本仓失败的一局不写进本地成绩库（`src/App.svelte:536-541`），这与官方的缺省一致。但官方失败层上另有一颗「保存成绩」钮，本仓没有。

结果：真实用户永远拿不到失败的回放。27 号票的失败指示器（故事 270）因此没有真实入口，只能在测试里用 IDB 种子打开。

## 官方（`pinned-b11b274d`，开工时逐行核）

- `osu.Game/Screens/Play/FailOverlay.cs`：
  - 底部一条 `#333` 的横栏，高度是 `TwoLayerButton.SIZE_EXTENDED.Y`；
  - 横栏正中放一颗 `SaveFailedScoreButton`，宽 300；
  - 保存回调 `SaveReplay` 由 `Player` 提供（`Player.cs:323`、`:918-919`）。
- `osu.Game/Screens/Play/SaveFailedScoreButton.cs`：下载样式的按钮。
  - 三态：未保存（提示 save score）→ 点击后进入导入中（禁用，提示 importing score）→ 导入完成（提示 watch replay）。完成后再点是观看这局回放（`PresentScore(…, ScorePresentType.Gameplay)`）。
  - 没有保存回调时禁用，提示 replay unavailable。
  - 热键：`GlobalAction.SaveReplay`，默认 F1（`GlobalActionContainer.cs:184`），按键重复时忽略。
- `GlobalAction.ExportReplay`（F2）导出 `.osr` 文件，**不在本票**：25 号票裁定本仓回放不与 `.osr` 互通。

## 要做

1. **规则表**：上面几处逐行核实，并补上两点：
   - 官方本地排行榜怎么显示保存下来的失败成绩（等级 F？排序？）；
   - 失败层其余按钮与这条横栏的相对位置。
2. **按钮**：失败层加这颗按钮，三态照官方；文案本仓自写。
3. **入库**：点击后把这一局写进本地成绩库，含回放、失败标记与等级。
   - 之后在选歌页的本地成绩里能看到它，也能观看。
   - 已保存的再点直接观看，不重复写入。
4. **热键**：照官方默认键位，接进 `keybinds.ts`，并在改键面板里可改。

## 验收

1. 规则表逐条带出处。
2. 🔴 **端到端从真实入口**：导入谱面 → 游玩到失败 → 失败层点「保存」。
   - 读按钮依次变为导入中、观看；点「观看」进入这局的回放。
   - 回到选歌页，本地成绩里有这一局（显示照规则表），点它也能观看。
   - 拔线：不入库、不切换状态，两根都必须红。
   - 热键 F1 与按钮效果相同；按键重复不重复保存。
3. 27 号票的失败指示器落地后，在这条链上加一条断言：观看时到达失败时刻，指示器出现。27 未落地时，写明跳过原因。
4. 回归：
   - `tests/gameplay-pause-fail.spec.ts`、`tests/local-scores.spec.ts`；
   - 改键面板相关 spec（开工时按 testid 列全）；
   - `npm run check` 退出 0。
5. 视觉循环 ≥ 3 轮：失败层横栏与按钮三态，亲眼看 PNG。

## 排期

动失败层组件与 `App.svelte` 的入库判断，归 `Gameplay.svelte` / `App.svelte` 串行组（README 默认顺序第 6 组），排在 27 之后。

## 前提订正（2026-10-27，leader）

- **本仓没有失败层**（DEBTS **D280**）：失败演出结束后，`src/screens/gameplayPlayState.ts` 转到 `finished`，`finishRun` 进结算页，显示等级 F（spec 故事 234）。上面「现象」与要做 2 说的「失败层加这颗按钮」，前提不成立。
- **官方**：
  - `osu.Game/Screens/Play/Player.cs:1020-1025`：演出结束，停住时钟，弹出失败层。失败的一局不进结算页。
  - 失败层是 `GameplayMenuOverlay`（`FailOverlay.cs:19`），标题是 `FailedHeader`。
  - 有重试与退出两个按钮（`Player.cs:321-325`），底部横栏放保存钮（`FailOverlay.cs:29-53`）。
- **裁定**（功能 parity，leader 按项目定位裁定）：本票先补失败层与失败后的流程，再做保存成绩。
  - 演出结束之后弹出失败层，不进结算页。
  - 故事 234 的 F 仍用在观看保存下来的失败成绩上；官方具体怎么显示，由要做 1 的规则表核。
  - 本地的暂停菜单 `src/screens/PauseMenu.svelte` 对应官方 `PauseOverlay`，它与失败层在官方共用 `GameplayMenuOverlay`。失败层能复用暂停菜单的就复用，不另起一套。
- **分段**：
  - **21b-1**：失败层与失败后的流程。
    - 规则表补失败层的版式、按钮、键位与重试计数（`FailOverlay.Retries`）。
    - 端到端：游玩到失败之后，失败层出现，不进结算页；重试、退出各走一次。
    - 回归：所有走「失败 → 结算页」的 spec，由实现方 grep 出清单，改成走失败层，或者改成观看已保存的失败成绩。
  - **21b-2**：原要做 2–4（保存钮三态、入库、热键），与原验收 2、3。
  - 两段各做视觉循环，每段至少 3 轮。

## 第一阶段审查（2026-10-27，leader）

交付：[报告](../lane-reports-2026-10-01/21b-evidence/seg1-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。只读，没有改文件。

**结论：接受。规则表、现状、回归面与两段的设计作为 21b-1、21b-2 的依据；六个问题裁定如下。**

**leader 抽核**（参照树 `pinned-b11b274d`，直接读源码，5 条全对）：
- 失败层的返回键点最后一个按钮，也就是退出；暂停层点第一个，也就是继续（`GameplayMenuOverlay.cs:53-61`、`PauseOverlay.cs:17-23`）。
- 失败演出中按退出，演出直接跳到结束、弹出失败层，不退出（`Player.cs:644-653`）。
- 排行榜行点击打开结算页，回放按钮才是观看（`BeatmapLeaderboardWedge.cs:313-318`）。
- 结算页的评级字母是白字，后面叠一层等级色的光晕：`RankText.cs:44-52` 只设 `GlowColour`，`GlowingDrawable.cs:30-36` 的 `DrawOriginal = true`。
- AC 判失败：报告读的是集成分支，那里 AC 只派发 `fail`、不置 `hasFailed`。27-2 已改成经 HP 闩锁失败（实况与回放同一条，`Gameplay.svelte` 的 `checkAccuracyChallengeAfterJudgement`）。并入之后报告的发现 2 不再成立。

**对五个发现的处置**：
1. 失败后直接进结算页：就是本票（D280）。
2. AC 判失败被当作通过入库：27-2 并入后不再成立，见上。21b-1 的端到端用 AC 夹具走一遍失败层。
3. 回放失败指示器与失败音效没接入：
   - 指示器由 27-2 接入：`src/replay/ReplayFailIndicator.svelte`，带「前往结算」，testid `replay-fail-goto-results`。
   - 实况的失败音效是 D148，归 28b 第二段。21b-1 不接失败音效。
4. 排行榜行点击：见裁定 Q3。
5. 成绩快照时机：27-2 的闩锁让失败之后的判定不再改分数与计数，演出结束时取的快照等于失败那一刻的。录制什么时候停，由 21b-2 的规则表照官方定：`SetRecordTarget(null)` 在保存时调用（`Player.cs:912`）。

**裁定**：
- **Q1 键盘走改键槽：A。**
  - 两层菜单的上下选、确认、返回读 `keybinds.ts` 的 `selectPrevious`、`selectNext`、`select`、`back`。
  - 游玩中写死的 Escape（`Gameplay.svelte` 的 `onGlobalKeydown`）改读 `back` 槽。缺省仍是 Escape，现有按 Escape 的 spec 不受影响。
  - 依据：官方这些键都可以改（`GlobalActionContainer.cs:89-97`）；两层菜单共用同一份键盘处理，不另起一套。
- **Q2 两层共用一个组件：A**。暂停层与失败层一起补键盘与 200 ms 的进出淡入淡出。
  - 循环音 `Gameplay/pause-loop` 两层都缺。要原创合成，不在本票，登记 D283，由 44 号票（界面音效）承接。
- **Q3 保存下来的失败成绩怎么打开**：
  - 排行榜行点击仍是观看，与本地其余成绩一致。
  - 从排行榜打开结算或详情页是 30 号票的事（故事 281，「从排行榜点进详情页」），本票不改排行榜的交互。
  - 结算页上的 F 仍然到得了：观看保存下来的失败成绩，到失败时刻出现 27-2 的指示器，点「前往结算」进结算页。
  - `tests/46a-a11y.spec.ts` 里「失败 → 结算页 → F」那条：21b-1 改成断言失败层；结算页 F 的断言挪到 21b-2，走上面这条路。
  - F 字母本身的颜色另见 D282。
- **Q4 AC 并入失败层：A**，27-2 并入后自然成立，见上。
- **Q5 只存 rank = F：A**。官方失败局的等级恒为 F（`ScoreProcessor.cs:510`），通过的局到不了 F，所以 rank 能分出是否失败，不另加字段。
- **Q6 快速重开与快速退出：B**，不在本票。已有 D216，由 16d 承接。

**审查中查出的新欠账**：
- **D282 → 46e**：结算页评级字母的颜色。官方是白字加等级色的加法光晕，所有等级都这样。本地把字母本身染成等级色，只有银色等级有光晕。46a 当时把官方的光晕色当成了字母色。
- **D283 → 44**：游戏内菜单（暂停层、失败层）缺官方的循环音。

**排期**：21b-1 等 27-2、46e 都并入之后开工，与 28b 第二段同改 `Gameplay.svelte`，串行。实现方与档位在派发时定。

**2026-10-27 补**：实况失败音效从 28b 第二段挪进 21b-1，理由见 28b 票面「28b-2 范围调整」。[21b-1 brief](../lane-reports-2026-10-01/21b-evidence/21b-1-brief.md) 要做 5。

## 21b-1 第一阶段审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/21b-evidence/21b-1-seg1-report.md)原样落盘，证据在 [21b-1-seg1/](../lane-reports-2026-10-01/21b-evidence/21b-1-seg1/)，代码提交在 `lane/21b-1`（`c94e145`）。派发时 46e 还没并入，所以这一阶段先派、不改 `App.svelte`（上面「排期」那句写的是等 46e 并入后开工）。实际也不用改：失败的一局不再走 `finishRun`，退出走现有的 `handleBackToSelect`。

**leader 复核**
- 直接：在工作树里逐文件重跑单测，gameplayPlayState 25/25、replay 3/3、localPlayingState 9/9、gameplayMenu 13/13、SamplePlayer 113/113（TAP 在 `21b-1-seg1/leader/`）。
- 间接（读 diff）：
  - 状态转移与报告第 2 节的表一致。演出中按返回键的效果（跳到演出终点、停钟、弹失败层）对得上官方那条链：`FinishTransforms(true)` 让频率补间立刻完成，`OnComplete` 走到 `onFailComplete`。
  - 重试次数在重开的守卫之后才加一；失败音效在重试、退出、卸载三处停。
  - 失败音效预热失败时记一条警告，这一局失败时不发声，与打击音预热的约定一致。

**裁定**
- **a. 预热不并进 `warmRunSamples`：接受。** 单独的 `warmFailSound` 与打击音并排，起播前一起 await，时机与并进去相同。缺单测，第二阶段补：`src/audio/SamplePlayer.test.mts` 只为这一条放开（解码一次；第二次走缓存；解不出时 reject 并带原因）。
- **b、c、d：接受，都照官方。** 暂停层第二个按钮叫「重试」；暂停层上按返回键是继续（`PauseOverlay.cs:17-23`）；暂停层的重开也算一次重试（`RestartCount`）。
- **e. 报告说官方保留上次的选中，不对。** 官方 `GameplayMenuOverlay.cs:152` 是 `State.ValueChanged += _ => InternalButtons.Deselect()`，每次露出、收起都清空选中。本仓每次露出清空，与官方一致，不是差异。`Gameplay.svelte` 里「记作小差异」那句注释，第二阶段改正。
- **f. 鼠标侧键：第二阶段接上。** `back` 槽缺省就有 `mouseback`（`keybinds.ts:293`），官方的返回键也绑着鼠标侧键。`Gameplay.svelte` 已有侧键的入口 `onGlobalPointerdown`（跳过键在用），返回键走同一个入口：游玩中暂停，演出中跳到失败层，菜单上按返回按钮。端到端加一条：按侧键暂停，在失败层上按侧键退出。
- **g. 样式照 brief，第二阶段用 impeccable 定。另加一条硬要求**：菜单按钮现在是 `tabindex="-1"`，用 Tab 走不到，原来的暂停菜单可以。第二阶段改回能用 Tab 聚焦，焦点环照 46a 的约定；Space、Enter 不能让同一个按钮触发两次；方向键的选中与 Tab 的焦点不能各指一个按钮。
- **h. 失败演出的画面：登记 D285，新开 [21e](21e-fail-animation-visuals.md)，不进 21b-1。** 本仓的失败演出只有音频与时钟，官方的画面部分一样都没有（`FailAnimationContainer.cs:132-152`、`:182-229`）。那些改动落在各模式的渲染器与舞台上，与本段的菜单和流程是两件事。

**第二阶段**（46e 并入、leader 把集成分支并进 `lane/21b-1`、放行浏览器通道之后）：照 brief，另加上面 a、e、f、g 四条。46e 改过 `src/designTokenUsage.test.mts`，并进来之后新组件的样式要过它。

**第二阶段另加（2026-10-27，16f 并入）**：16f 要改的就是共用菜单这一组按钮与按键，并进本段（16f 票面「并进 21b-1 第二阶段」）：
- **暂停层的端到端**：暂停中按返回键恢复；上下键改变选中项，Enter 触发继续、重试、退出各一条；暂停打开时的焦点符合裁定 g。每条一根拔线。
- **按钮外观**照 16f 票面「范围追加」（D239）：按角色着色，结构照官方 `DialogButton`；文字对比度用渲染像素量，≥ 4.5:1；视觉循环加三张：暂停菜单静止、悬停「退出」、键盘选中「重试」。
- **回归**加 `gameplay-pause-fail`、`16c-skip-intro`、`gameplay-four-modes`，逐文件记通过数。

## 21b-1 第二阶段 a 段审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2a-report.md)原样落盘，证据在 [21b-1-seg2a/](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2a/)。这一段没开浏览器。代码由 leader 按路径提交在 `lane/21b-1`（`0ed3f6e`），检查链还红一条，见裁定 1。

**leader 复核**
- 直接：逐文件重跑单测：`gameplayMenu` 18/18、`SamplePlayer` 116/116、`designTokenUsage` 5/5；`designTokensSync` 1/2，红的是令牌集合那条。三根单测层拔线的运行原文逐份读过：a1 红 1、a3 红 2、a4 红 1。
- 直接：三个角色色配白字的对比度，leader 用 WCAG 相对亮度公式复算，与报告一致：继续 `#88b300` 2.47:1，重试 `#eeaa00` 2.02:1，退出 `#aa1b27` 7.25:1。
- 回源：官方按钮的字是白色粗体 28、阴影是 0.1 不透明的黑（`DialogButton.cs:161-169`）；按钮上有一层 Triangles 纹理（`:147-153`）。菜单没有卡片：全屏黑底，不透明度 0.75（`GameplayMenuOverlay.cs:40`），标题 48 号、`colours.Yellow`（`:110-116`），信息文字 18 号（`:132`）。

**裁定**
1. **`design/_tokens.css` 同步新令牌：做。** 两份令牌文件要逐字同步，这是 `designTokensSync` 的约定，46a 的验收也写了。修复轮第一步。
2. **按钮文字的对比度，判据订正为 3:1。** 16f 与本票写的「≥ 4.5:1」是 leader 照 46a 搬来的，没按字号分：按钮字是 28 号粗体，属于 WCAG 1.4.3 的大字（≥ 14pt 粗体，约 18.7 px），AA 的判据是 3:1。
   - 官方的继续、重试两色配白字连 3:1 也不到。
   - 照「观感照结构不照像素」：结构照官方，保留白色粗体字；继续、重试的色块取同色相、调暗到白字 ≥ 3:1，用渲染像素量，留出余量。退出不动。
   - 令牌注释写官方 hex 和偏离的理由。
3. **`onclick` 里只认 `detail > 0`：去掉。** 读屏软件激活按钮时发的点击，`detail` 是 0，这样过滤会让读屏用户按不动菜单。键盘不会两次触发，靠的是窗口级监听吞掉 Enter、Space 的默认行为；按下的默认行为被吞掉，原生点击就不会发生。
   - 单测或端到端证明三件事：Enter、Space 各只触发一次；`dispatchEvent('click')` 触发一次；鼠标点击触发一次。
4. **菜单的外观照官方：并进 b 段的视觉循环**（同一个组件，16f 的「按钮外观」）。去掉卡片；全屏遮罩、标题、信息文字的字号与颜色照上面「回源」；颜色进令牌，用 impeccable 定。
5. **按钮上的 Triangles 纹理：登记 D297 → 43n。** 43n 要做共用的三角纹组件（D195、D227），做好之后再接到这里的按钮与 46g 的 `DrawableRank` 上。
6. **impeccable 写的 `.in_use` 标记：不是工区外写入。** 它在 `~/.claude/plugins/cache/impeccable/` 下，那是 Claude 自己的配置目录，属于工区。
7. 侧键的语义（只改了 back 的第一个槽，侧键仍是返回键）：与官方 `KeyBindingRow` 按槽覆盖一致，接受。

**接下来**
- **修复轮（不开浏览器）**：裁定 1、2、3，[brief](../lane-reports-2026-10-01/21b-evidence/21b-1-fix2-brief.md)。
- **b 段（开浏览器）**：跑新 spec、改过的 spec、「需核对」的 spec、回归；端到端拔线 15 根（报告第 4 节）；视觉循环加裁定 4。排在 18h 第二阶段之后。

## 21b-1 修复轮审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/21b-evidence/21b-1-fix2-report.md)原样落盘，证据在 [21b-1-fix2/](../lane-reports-2026-10-01/21b-evidence/21b-1-fix2/)。代码由 leader 按路径提交在 `lane/21b-1`（`2abce5f`）。没开浏览器。

**leader 复核**
- 直接：逐文件重跑 `designTokensSync` 2/2、`designTokenUsage` 5/5、`gameplayMenu` 18/18；`tsc -p tsconfig.tests.json` 退出 0。a 段红的那条已经绿了。
- 直接：用 WCAG 相对亮度公式复算两个新色配白字：继续 `#759900` 3.33:1，重试 `#b98400` 3.30:1。都与脚本输出一致，色相与官方相同，只降了 HSL 明度。退出 `#aa1b27` 不动，7.25:1。
- 读 diff：两份令牌文件这一段逐字相同；`onclick` 不再过滤 `detail`。

**裁定**
1. **淡出期间的激活，实现方查出，b1 段修。** 去掉 `detail > 0` 之后，菜单收起的 200 ms 淡出里状态已经不是暂停，窗口级监听不吞按键；焦点还在按钮上时按 Enter，原生点击会直接调按钮的动作，不经状态检查。
   - 改法：根节点从淡出开始就设 `inert`，连带点不到、聚焦不到、读屏也跳过；点击也走带状态检查的那条激活路径。
   - 端到端加一条：淡出期间再按 Enter、再点一次，都不触发。拔线一根。
2. `GameplayMenu.svelte` 头注释「待 16f 验收定」那句过时，b1 段改。
3. **接受的两点差异**：改键之后 Enter 不再是确认键，焦点在按钮上时按 Enter 仍会走原生点击；带 Meta 的按键同理。这是浏览器按钮的原生语义，也让读屏可用，不改。
4. 重试色正好落在 3.3:1 目标线上，对 3:1 的余量是 0.30。b2 段按渲染像素实测；不够余量再降一档。

**b 段拆成两段**，都开浏览器，各派新的实现方：
- **b1**：裁定 1、2 的代码；新 spec、a 段改过的两份 spec、「需核对」的 spec；端到端拔线 16 根。[brief](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2b1-brief.md)。
- **b2**：菜单外观照官方（「a 段审查」裁定 4，用 impeccable）、视觉循环 ≥ 3 轮、按渲染像素量对比度，以及其余回归（a 段报告第 4 节）。b1 审完再写 brief。

## 21b-1 b1 段审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2b1-report.md)原样落盘，证据在 [21b-1-seg2b1/](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2b1/)。日志改了 `.txt` 后缀，全量单测日志只留首尾。代码与 spec 由 leader 按路径提交在 `lane/21b-1`（`e178e6c`）。

**leader 复核**
- 读 diff：键盘、鼠标与读屏的点击都走 `activateMenuButtonById`，开头查当前露出的菜单里有没有这个按钮，没有就返回。e17（去掉这道检查）在淡出用例上红，运行原文读过。
- 回源（`pinned-b11b274d`）：
  - 暂停冷却：`osu.Game/Screens/Play/Player.cs`。
    - 1000 ms（`:1037`）；只在 Playing 时生效，用的是游玩时钟（`:1046-1047`）。
    - `lastPauseActionTime` 只在 `Pause()` 里记（`:1085`），是 `Player` 实例的字段（`:1041`）。
    - 重开由 `PlayerLoader` 新建一个 `Player`（`PlayerLoader.cs:554` `CurrentPlayer = createPlayer()`），所以冷却不会跨重开。
  - Svelte 5.56.6 的过渡运行时：`node_modules/svelte/src/internal/client/dom/elements/transitions.js`。`out()` 在淡出开始前设 `element.inert = true`，`in()` 复原。所以显式的 `inert={closing}` 是多余的，这与 e16 是绿的相符。
  - 24d 的两条红：集成分支 `<pruned>` 的 `onGlobalKeydown` 按 `e.key` 认 Escape（`Gameplay.svelte:815-816`）。21b-1 改成按 back 槽的物理键匹配，`physicalKeyFromKeyboardEvent` 只读 `e.code`（`src/settings/inputEvents.ts:71-72`）。`tests/helpers/metronomeStartCapture.ts:148`、`:163` 合成的 Escape 只带 `key`。
- 订正实现方的一处结论：24d 那两条在集成分支上不红，是本票引入的。实现方当作「基线」的是 `lane/21b-1` 已提交的代码，本票的改动已经在里面。

**裁定**
1. **代码：接受。** 显式的 `closing` 状态和 `inert={closing}` 在 b2 里去掉，注释写明 inert 由 Svelte 的过渡运行时设，淡出用例的探针读的就是它。
2. **spec 的五处改动、slider-spinner-pooling 的夹具：接受。**
   - 去掉 NF：NF 不在 mod 面板里，归 22e。
   - 等改键写进 IndexedDB 再刷新。
   - 过 osu! 的恢复门（官方 `OsuResumeOverlay`）。
   - `pauseAgainAfterResume` 只在暂停层不在时才按 Escape，不会把已经出来的暂停层又按掉。冷却本身照官方。
   - 淡出的探针一次 `evaluate` 读完。
   - slider-spinner-pooling 的 HP 5 改 0：这条用例测的是对象池和进结算页，失败层出来之后 HP 5 会先判失败。
3. **(a) 冷却跨重开：照官方修，在 b2 做。** `requestRestart` 里把 `lastPauseTrackTimeMs` 复位。L369、L394 要转绿。拔线一根：不复位，L369 要红。
4. **(b) 24d 两条红：在 b2 修 helper。**
   - 两处合成的 Escape 补 `code: 'Escape'`，然后整份 24d 重跑。
   - 产品按物理键匹配是对的：真键盘的事件总带 `code`，官方的按键绑定也是物理键。
   - 另有两处不带 `code` 的合成 Escape，打在过渡屏上：`tests/16b-loader-audio.spec.ts:204`、`tests/28e-interrupt-curve.spec.ts:94`。过渡屏的按键处理本票没改。这两份进 b2 的回归，红了就照样补 `code`。
5. **(c) e3 是绿的：在 b2 补断言。**
   - 演出中按返回键之后，音频当场落到终态。
   - 原来 2.5 s 的计时到点时，不再触发第二次：失败音效起播仍是 1 次，失败层上的选中不被清掉。
   - e3 要红。
6. **(e) e12 是绿的：在 b2 补用例。**
   - 暂停层里按下键选中，恢复，再暂停：没有选中。失败层同理。
   - 官方每次露出、收起都清空选中（`GameplayMenuOverlay.cs:152`）。
   - e12 要红。
7. **(f) e14 是绿的：接受，不改。** 确认键只触发一次，现在有两道防线：吞掉确认键的默认行为，和激活路径上的状态检查。去掉其中一道，另一道照样挡住，这个性质没有缺口。

**留给 b2 的回归清单**：a 段报告第 4 节里 b1 没跑的那些，加上本段新出现的三份。逐个跑，一个 spec 一份 JSON。
- 结算页相关：`22h4-silver-rank`、`24b-challenge-mods`、`24bc-muted-hitsound-orphan-up`、`24c-replay-fidelity`、`24e-replay-fidelity`、`38g-jukebox-lock-during-play`、`39b-imported-skin-gameplay`、`39c-catch-gameplay`、`gameplay-osu-tracer`、`mods-score-multiplier-e2e`、`43s-songselect-return-jukebox`。
- 回放与结算：`27-2-replay-fail`、`46e-results-structure`、`46f-icon-fonts`。
- 暂停菜单相关：`16b-loader-flow`、`16c-skip-intro`、`18e-taiko-drum-flash`、`19b-catch-dash-afterimage`、`19d-catch-plate-stack`、`19e-hit-lighting`、`22h4-flashlight`、`32b-settings-reach-game`、`36c-gameplay-framebuffer`、`38c-jukebox-next-plays`、`39c-skin-manage`、`39d-default-skin-unaffected`、`39d-mania-legacy-texture-sizes`、`39d-osu-legacy-texture-sizes`、`39d-taiko-legacy-texture-sizes`、`gameplay-hitsound-loops`、`gameplay-real-input`。
- 键位：`32e-keybind-override-persist`、`43m-songselect-keyboard-traversal`。
- 点名的：`gameplay-pause-fail`、`gameplay-four-modes`（`16c-skip-intro` 已在上面）。
- 本段新加：`24d-clock-interpolation`（helper 修过之后整份跑）、`16b-loader-audio`、`28e-interrupt-curve`。
- 归 21b-2 的 `local-scores`、`43p-songselect-leaderboard-look`：照跑。红了只记读数与原因，不改：失败的一局不再进结算页，是本票有意的改动，保存失败的成绩归 21b-2。

**b2 段**：上面裁定 1、3–6 的代码与用例，加上原定的菜单外观、按渲染像素量对比度、视觉循环、回归。[brief](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2b2-brief.md)。

## 21b-1 b2 段：蓝屏后接手（2026-10-28，leader）

- 机器 2026-10-28T01:36:39Z、02:02:42Z 两次蓝屏重启（System 日志 Kernel-Power 41），b2 的实现方停了，接不回来。
- 它停之前改完了第 0–3 条的代码与断言（冷却复位、探针加 `playbackRate`、`lowpassHz`、去掉 `closing` 与 inert 绑定、helper 补 `code`、e3 断言、e12 两条用例、菜单样式与两个令牌、`renderedContrast.ts` 与 46a 改 import、对比度用例、外观用例扩写），都没在浏览器里验过。
- 第一次整份跑 `21b-1-fail-overlay` 到 15/18 被第二次蓝屏打断，作废。已看到的一条失败：e3 那条在失败动作之后读 `playbackRate` 得到 `null`，要先查是探针读错还是产品没落到终态。
- `tokens-unit-1.txt` 是第一次蓝屏那一刻写的，里面有 299 字节 NUL，作废重跑。
- leader 把未提交的 8 个文件挂在检查点 `refs/ckpt/21b-1-b2`（`62398ed`，父提交 `df85c3d`；不并入任何分支）。派了新的实现方（haiku max）接着做，同一份 [brief](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2b2-brief.md)，浏览器通道仍归 b2。

## 21b-1 b2 段：中途裁定（2026-10-28，leader）

接手的实现方报了两件要裁定的事（`.tmp/21b-1/evidence/seg2b2/progress.txt`），另有一处算错。

1. **对比度的取样框**：按钮字的盒子贴着字，白色笔画的像素比色块的任何一种颜色都多，所以「底色取出现最多的颜色」取成了白色，比值 1:1。这是量法的前提不成立，不是产品的问题。裁定：
   - 字色照旧，取字的盒子里最亮的像素；
   - 底色改从色块里取：按钮盒子横向收到中间 50%，全在 `::after` 色块之内；
   - `measureBrightTextOnBlock` 加一个可选的取样区参数，不传时行为不变，46a 读数不变；
   - 断言量到的底色与按钮令牌每个通道相差 ≤ 1，证明量的是色块。
2. **「退出」的降档与 a 段裁定 2 是否矛盾**：不矛盾。实现方心算的比值是错的。leader 用 node 照 WCAG 公式算，白字压在令牌色上：继续 #759900 = 3.327，重试 #b98400 = 3.300，退出 #aa1b27 = 7.253。判据看渲染读数；继续、重试低于 3.1 才降明度；退出预期远高于 3.1，真读到低于 3.1 就停下来报。
3. **e3 的探针**：失败演出中按返回键，同一批效果里时钟暂停，会停掉音源并置空，事后读不到音源的播放速率。接受实现方的改法：探针去掉 `playbackRate`，加 `clockPlaying`；断言低通到 300、时钟停了。可听速率斜坡的终态观测不到，报告里写明。另加拔线 e3b：只去掉 `finishFailAnimation` 里的 clearTimeout。用来核「状态机在 failed 状态对第二次 failAnimationComplete 是 NO_OP，所以那根 clearTimeout 是等价变异」这个推断。
4. **`tests/16c-skip-intro.spec.ts:394`（6b，后退侧键「不跳过、事件不被拦」）在回归里变红**：本票裁定 f（后退侧键暂停）改了这份 spec 的前提，不是产品错。官方后退侧键就是 Back（`GlobalActionContainer.cs:97`，`ExtraMouseButton1`），前进侧键才是跳过（`:173`），所以跳过前奏的阶段按后退侧键会暂停。照官方改这条用例：跳过计数仍为 0、时钟没被挪到跳过目标；按键事件改为被 preventDefault（与同文件前进侧键那条同理，挡浏览器的历史导航）；加断言暂停层出现。拔线：撤掉后退侧键 → 暂停的接线，这条要红。

## 21b-1 b2 段审查与关票（2026-10-28，leader）

实现方（haiku max 子 agent）把代码、拔线、视觉循环与回归都做完了，最终报告没交回，leader 停掉它，按工作树、它的进度记录与证据复核。

- 代码由 leader 按路径提交在 `lane/21b-1`（`7257c60`），与重启前挂的检查点 `refs/ckpt/21b-1-b2-fix` 是同一棵树，三个检查点已删。
- 证据在 [21b-1-seg2b2/](../lane-reports-2026-10-01/21b-evidence/21b-1-seg2b2/)：
  - 实现方的进度记录 `progress.txt` 是这一段的报告正文；
  - 日志改了 `.txt` 后缀，超过 300 KB 的只留首尾；
  - 视觉循环四轮的 PNG 在 `visual/`，leader 的 A/B 在 `leader-ab/`。

**leader 复核**

读 diff（11 个文件）：
- `Gameplay.svelte`：
  - `requestQuit` 先 `cancelAnimationFrame`、断开 resize 观察，再交给 `onQuit`。
  - `requestRestart` 把 `lastPauseTrackTimeMs` 复位成初值 `-Infinity`（`:430`）。出处 `Player.cs:1041`、`:1085`、`PlayerLoader.cs:554`，回源核过。
  - `__owLiveFailProbe` 加了 `clockPlaying`、`lowpassHz` 两个只读字段。
- `GameplayMenu.svelte`：
  - 去掉了 `closing` 状态与 `inert` 绑定。
  - 外观逐条对过 `GameplayMenuOverlay.cs:93-138`：遮罩黑 0.75、没有卡片、一列满宽、间距 50、标题 48 px `#ffcc22`、按钮高 70、按钮组带黑 0.6 半径 50 的阴影、信息文字 18 px 白字且数字加粗。
  - 标题与信息文字的字重是 400：官方 `GetFont` 缺省 Medium（`OsuFont.cs:90`），但 Torus 没有 Medium，落到 Regular（`:136-139`）。本仓 Poppins 的 500 同样落到 400（`app.css` 字体注释），两边一致。
  - 焦点环改成内嵌（`outline-offset: -2px`）。视觉第 1 轮查出，中间按钮的下沿焦点环被下一个按钮盖住。
- 两个令牌 `--gameplay-menu-scrim`、`--gameplay-menu-title`，两份令牌文件逐字同步。
- spec 与 helper：
  - `21b-1-fail-overlay`：e3 的断言、e12 的两条用例、扩写的外观用例、对比度用例（取样照「中途裁定」1）。
  - `renderedContrast.ts` 从 46a 原样搬来。46a 里 `measureRankLetter` 已经没有调用处，46a 只改了 import。
  - 16c 6b 照「中途裁定」4 改。
  - 19b 两处改成先松开 Shift 再按 Escape。官方 `GlobalActionContainer` 用 `Modifiers` 匹配（`GlobalActionContainer.cs:22`；framework `KeyCombination.cs:144-152`，回源核过），按住 Shift 时裸 Escape 不算返回键。
  - 36c 离开游玩后轮询到资源计数归零再读。
  - `metronomeStartCapture.ts` 两处合成的 Escape 补上 `code`。

39c R1 (b) 的根因，有直接证据：
- 21b-1 第一阶段的 `GameplayMenu` 用 `transition:fade|global`。退出时 `onQuit` 同步清空纹理桥，`Gameplay` 却要等 200 ms 淡出完才卸载。这段时间帧循环照跑，对已清空的纹理桥同步取值就抛错。
- 探针 `probe-p1-r1b-timeline.txt`：9825 ms 退出时清空，9851 ms 那一帧抛「hitcircleoverlay not preloaded」。
- 对照：
  - `2d621c7` 绿、`df85c3d` 红；
  - 去掉淡出（m7b）绿；
  - 去掉开局的失败音效预热（m7a）仍红；
  - 修复后的树去掉那两行（m7c）红。
- 修复后 R1 (b) 绿，`39c-skin-manage` 整份 5/5。

其余离开游玩的路径（leader 读码）：
- 进结算（`finishRun` → `handleFinish`）：这时菜单不在，`screen` 同步切走，`Gameplay` 在下一帧之前就卸载了。
- 加载失败、加载期按 Esc、工具栏「首页」：都发生在帧循环起跑之前（`playState === 'loading'` 时不画游玩层）。
- 工具栏在游玩中是隐藏的（`App.svelte:251`、`:910`）。
- 还剩一条只有读屏点得到：看回放失败之后暂停，暂停层（z 20）盖住「前往结算」（z 15），Enter、Space 的默认行为也被吞掉，但读屏发出的点击仍能触发 `finishRun`，菜单淡出期间会多画一帧。登记 **D316 → 21e**，它是下一张改 `Gameplay.svelte` 的票。

检查链：最后一次改源码在 06:55:50Z，`npm run check` 07:54Z 跑在最终树上，退出 0，单测 4177 条全过（`check-fix.txt`）。

拔线（最终源码的副本，`mut-*.json`、`m6b-final.json`）：
- e18 两条、e3、e12 两条、v1、v2、m6b，都红在预测处。
- e3b（只去掉 clearTimeout）是绿的，属于等价变异：状态机在 failed 状态对第二次 `failAnimationComplete` 不响应（`gameplayPlayState.ts:177-178`）。

视觉循环：四轮，每轮 8 张（1280×720、1920×1080 各四张）。leader 抽看了第 4 轮的「键盘选中重试」（1920）与「失败层静止」（1280），结构与官方一致：
- 遮罩，没有卡片，整行灰底，色块斜切成「/」；
- 选中的色块放宽，两侧有渐变光，焦点环四边完整；
- 标题黄字，信息文字白字、数字加粗。

回归（逐文件 JSON，`reg/summary.txt`）：
- 39 个，在修复之前跑完，红 4 个：
  - 16c：6b 的前提变了，已改 spec；
  - 19b：按住 Shift 按 Escape，已改 spec；
  - 36c：离开后读数的时机，已改 spec；
  - 39c：R1 (b)，即上面的根因。
- 改完 spec 后在工作树构建上重跑：16c 18/18、19b 8/8、36c 17/17。
- 修复（06:57Z 的构建）之后，重跑了走退出路径的 11 个：
  - `39c-skin-manage` 5/5、`21b-1-fail-overlay` 18/18、`gameplay-pause-fail` 5/5、`39c-catch-gameplay` 15/15、`27-2-replay-fail` 8/8；
  - `36c` 17/17、`46a-a11y` 23/23、`32b` 16/16、`38c` 3/3；
  - `16b-loader-audio` 6/7（:121，D314）、`shell-toolbar-jukebox` 29/30（:1204，D315）。这两条在集成分支上本来就时红时绿（leader A/B，`leader-ab/`）。
- `21b-1-fail-overlay` 的 ×3 54/54，跑在修复之前的构建上（06:03Z）。

构建来源：
- 实现方中途发现，用本道的槽位跑 `--from` 会盖掉工作树的构建，04:48Z 起的几次 `--no-build` 测的其实是副本。
- 之后每批拔线跑完都重建一次工作树（`wt-restore-e3`、`restore-final`、`fix-r1b`），上面引用的读数都在工作树构建上。
- 工具已在集成分支 `86f9f69` 修好：构建记下来源，来源对不上就拒绝 `--no-build`。

只有间接证据的：`38g-jukebox-lock-during-play`、`43s-songselect-return-jukebox` 也走退出路径（`leaveGameplay` 点暂停层的「退出」），在修复之前是绿的，修复之后没重跑。修复只让退出之后不再画帧。并入之后，leader 在下一个浏览器空档于集成分支上补跑这两份。

**裁定**
1. 代码与 spec：接受。
2. 对比度（「中途裁定」1、2）：渲染读数继续 3.33:1、重试 3.30:1、退出 7.25:1，静止与选中两态相同，都 ≥ 3:1，不降明度。
3. **D316 → 21e**：「先停帧循环再交出」现在只在 `requestQuit` 里。21e 把它收成离开游玩的唯一出口：`finishRun` 调 `onFinish` 之前同样先停。同时改正两处注释里「这一刻必然不在游玩里」的说法：`currentSkin.ts` 的 `setSkinApplyDeferred`，以及 `App.svelte:558-560`。
4. **D234 核销时订正**：
   - 「官方是焦点容器」不成立。`GameplayMenuOverlay` 继承 `OverlayContainer`（`GameplayMenuOverlay.cs:35`）；framework 的 `OverlayContainer` 不请求焦点，`BlockNonPositionalInput` 缺省为 false（`OverlayContainer.cs:13-30`）。本仓打开菜单时不移焦点、没有初始选中，与官方一致。
   - D234 里说的 `role="dialog"` 是网页的读屏语义，官方没有对应。拆出 **D317 → 46c**，它是下一张改 `GameplayMenu.svelte` 的票。

**关票**：21b-1 关票，16f 随之关票，核销 D234、D239、D280。`lane/21b-1` 并进集成分支（`45fd7f1`）。集成态检查链退出 0：样式块 56 个文件、svelte-check 1191 个文件 0 错误 0 警告、三个 tsc 通过、单测 4177 条全过。21b 还剩 21b-2：保存失败的成绩、观看、热键（D264），未开工。

## 集成态补跑（2026-10-28，leader）

上面「只有间接证据的」两份，22m 并进集成分支之后（`dbc3a6a`）在 leader 工作树上跑过，独显：`38g-jukebox-lock-during-play` 4/4、`43s-songselect-return-jukebox` 10/10，`21b-1-fail-overlay` 18/18 一起跑过。读数在 [`22m-evidence/seg2/leader-int/`](../lane-reports-2026-10-01/22m-evidence/seg2/leader-int/)。

## 范围追加（2026-10-31，leader，DEBTS D413）

`tests/46e-results-structure.spec.ts:322`「视觉取证 F：失败的一局，结算页评级字母为 F」还在走「失败 → 结算页」，现在会停在失败层，等满 90 s。它只在设了 `OW_46E_SHOTS` 时跑，21b-1 的回归 grep 没扫到。21b-2 做「观看保存下来的失败成绩」时，这条用例改走那条路截结算页的 F；1280×720 与 1920×1080 两张截图照旧。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：官方失败层底部有「保存成绩」钮，保存后失败的一局成为本地成绩、可观看（`osu.Game/Screens/Play/FailOverlay.cs:29-56`、`SaveFailedScoreButton.cs`）；本仓失败层（21b-1，已并入）没有这颗钮，真实用户拿不到失败的回放，故事 270（观看失败的回放）与故事 234、516（失败评级 F）没有真实入口，Q31（F 评级）、Q12（回放带 mods 重放）。核过 `FailOverlay.cs`、`SaveFailedScoreButton.cs`、`Player.cs:321-326,888-925,1008-1025`、`LeaderboardManager.cs:60-198`、`GlobalActionContainer.cs:183-185,211-212`、`ReplayPlayer.cs`、`ReplayFailIndicator.cs`，票面一致（官方回放的失败指示器自带「Go to results」，「保存 → 观看保存的失败成绩 → 前往结算」就是官方路径）；票面「官方本地榜怎么显示保存下来的失败成绩」查到了，见 Desired behavior。

## Agent Brief

**Category:** enhancement
**Summary:** 失败层底部加官方的「保存成绩」横栏与按钮（四态）、F1 热键，保存后失败的一局入本地成绩库（等级 F、带回放），可从选歌页本地成绩观看。

**Current behavior:**
- 21b-1 已并入集成分支且有调用方：失败演出结束后弹出失败层（`FailMenu`，重试、退出、重试计数、信息文字），不进结算页。失败层底部没有保存横栏（`FailMenu` 的头注释写明留给本票）。
- 失败的一局不入库：落库判断要求 `!state.hasFailed`（与官方缺省一致），没有「保存失败成绩」的入口。
- `scoreStore` 的 `SaveScoreInput` 已含 `rank`（`ScoreRank`）、`mods`、`replay`，足以承载等级 F 的一局；选歌页本地成绩点击观看（`handleWatch(record)`）已有；选歌页本地成绩列表按记录的 `rank` 显示等级。
- 27-2 的失败指示器（`ReplayFailIndicator`，`data-testid="replay-fail-goto-results"`）已并入，但目前只有测试里往 IndexedDB 种数据才能到达。
- 键表里 `saveReplay`（F1，游玩中类别，1 槽）、`exportReplay`（F2）已登记，全仓没有消费者，F1 没有任何效果。
- 没有 21b 的 lane 分支（21b-1 已完全并入集成分支并删除）。

**Desired behavior:**
- **横栏**（官方 `FailOverlay.cs:29-56`）：失败层底部全宽一条，高 50（`TwoLayerButton.SIZE_EXTENDED.Y`），`#333` 底，正中放一颗宽 300 的保存按钮（间距 5、内边距 10）；失败层的标题、信息文字与重试、退出按钮不动。
- **按钮四态**（`SaveFailedScoreButton.cs:44-107`），文案本仓自写：
  - 未保存且有保存回调：可点，提示「保存成绩」；
  - 点击后导入中：禁用，提示「导入中」；
  - 导入完成：可点，提示「观看回放」，点击进入这一局的回放；
  - 没有保存回调（没有可保存的录制）：禁用，提示「回放不可用」。
  - 进入失败层时先查这一局是否已入库：已入库直接是第三态。
- **入库**：点击后把这一局写进本地成绩库，含回放、等级 F、mods、分数、准确率、连击；保存时停止回放录制（官方 `Player.cs:912` 的 `SetRecordTarget(null)`）；已保存的再点直接观看，不重复写入。通过的一局的入库行为不变；失败的一局只有点保存（或 F1）后才入库。
- **热键**：`saveReplay`（F1）照官方默认键位，改键面板里可改（Q15 槽位规则），按键重复一律忽略（`SaveFailedScoreButton.cs:117-125`、`ReplayDownloadButton.cs:114-123`）。同一个动作在两处生效，两处都归本票：
  - 失败层开着时：与点保存按钮相同（未保存是保存，已保存是观看，导入中无效）。
  - 结算页上：与点底栏「回放」钮相同。官方 `ReplayDownloadButton` 的热键就是触发按钮点击，本地有回放的成绩点击就是观看这一局的回放（`:65-71`）；按钮不可用时无效。
  - 游玩中与暂停层上按 F1 没有效果。
- **本地成绩里的失败成绩**：官方本地榜按谱面与模式查本地成绩库，不按等级或通过与否过滤（`LeaderboardManager.cs:76-82`、`:167-198`），所以保存下来的失败成绩与其它本地成绩一起按当前排序键排，等级列显示 F（`LeaderboardScore.cs:243`）。本仓：选歌页本地成绩里出现这一局，等级显示 F，点它进入这一局的回放（本地成绩现有的点击行为，本票不动）。
- **观看保存下来的失败成绩**：按当局 mods 重放（Q12）；到失败时刻出现失败指示器（故事 270）；点「前往结算」进结算页，评级字母为 F。
- **结算页上的 F 怎么到达**：官方失败后弹失败层、不进结算页（失败的一局 `HasPassed` 为假，`prepareAndImportScoreAsync` 不产生可显示的成绩，`progressToResults` 因此不推结算页，`Player.cs:918-920`、`:884-887`），官方到 F 的结算页的路径是：保存 → 观看保存下来的失败成绩 → 回放到失败时刻出现失败指示器，指示器自带「Go to results」钮（`ReplayPlayer.cs:132-141`、`PerformFail` `:240-244`，`ReplayFailIndicator.cs`）→ 前往结算。本仓走同一条路径，评级字母为 F，与官方没有差别。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `FailMenu`：底部加保存横栏；新增保存回调与「已保存」状态的输入。
- 保存按钮的状态：未保存 / 导入中 / 已保存 / 回放不可用 四态。
- `saveScore(store, SaveScoreInput)`：以 `rank = F` 写入失败的一局；落库判断只对保存路径放开失败局，通过的一局的原路径不变。
- 回放录制器：保存时停止写入（官方 `SetRecordTarget(null)`）。
- `saveReplay` 键位动作：游玩屏在失败层开着时消费它（保存或观看）；结算页消费它，触发底栏「回放」钮（`data-testid="results-replay"`）的点击，按钮不可用时无效；改键面板已有登记，不动键表默认值。
- `handleWatch(record)`：现有观看入口；保存后失败层上的「观看回放」与选歌页本地成绩的观看结果一致（按当局 mods 重放、到失败时刻出现失败指示器）。

**Acceptance criteria:**
- [ ] 导入谱面，游玩到失败：失败层底部出现保存横栏与按钮；点击后按钮依次变为导入中、观看；点「观看」进入这一局的回放。
- [ ] 点保存之前本地成绩库里没有这一局；点保存之后恰有一条，等级 F，带回放与 mods。
- [ ] 已保存后再点按钮、或再按 F1：直接观看，库里仍是一条。
- [ ] F1 在失败层上与按钮同效；按住不重复触发；游玩中、暂停层上按 F1 无效果；在改键面板里改键后新键生效。
- [ ] 结算页上按 F1：与点底栏「回放」钮同效，进入这一局的回放（刚打完一局进入的结算页、看回放之后进入的结算页，各一条）；按住不重复触发；按钮不可用（没有可重看的回放）时按 F1 无效果；在改键面板里改键后新键生效。
- [ ] 回到选歌页，本地成绩里有这一局，等级显示 F，按当前排序键与其它本地成绩一起排；点它进入这局回放。
- [ ] 观看这局回放：按当局 mods 重放；到失败时刻出现失败指示器；点「前往结算」进结算页，评级字母为 F。
- [ ] 没有保存回调时，按钮禁用并提示回放不可用（单测可测）。
- [ ] 通过的一局仍自动入库，行为不变；失败的一局不点保存不入库。
- [ ] 既有「视觉取证 F」用例（46e 结算页结构，1280×720 与 1920×1080 两张截图）改走「观看保存下来的失败成绩 → 前往结算」；46a 无障碍用例里「结算页 F」的断言同走这条路。
- [ ] 界面改动按 spec「视觉验证不是自动化门禁」走至少三轮截图读图：失败层横栏与按钮四态。
- [ ] `npm run check` 退出 0。

**Out of scope:**
- `ExportReplay`（F2）与 `.osr` 导出、互通（Q13、spec Out of Scope）；键表里 `exportReplay` 的登记本票不动。
- 从排行榜行打开结算页或详情页（30 号票，故事 281）；本票不动排行榜行的点击行为。
- 失败演出的画面（21e）；失败层的按钮外观与键盘（21b-1 已做）。
- 失败的一局默认入库（官方缺省不入库，保持）。
- 结算页评级字母的颜色与光晕（46e）；总分滚动揭晓（Q31）。

承接 DEBTS：D264、D413

- 2026-11-10 leader 关票：并入集成分支 `de4e2659`。失败层保存失败成绩：底栏全宽 50 高、四态（未保存 / 导入中 / 观看回放 / 回放不可用）、F1 saveReplay（可改键、忽略重复）；失败的一局只在显式保存时入库；观看保存的失败成绩到失败指示器、前往结算为 F。换局时等旧 Gameplay 卸载（onTeardown）再挂新的，修掉新旧并存清纹理桥。已保存色取 #5e7d00（官方 #88b300 白图标对比 2.47:1 不足 3:1，色值本仓自选）。21b-2 13/13、46a/46e F 各 1/1，check 6834/6834，视觉三轮无改动，impeccable []。范围外：结算页 Miss 标签 4.17:1（46h）；每局 17 条 derived_inert 警告来源未明；零帧失败局保存后回放不失败（官方 ReplayPlayer.cs:66 同）。
