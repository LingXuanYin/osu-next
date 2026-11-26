# 16c：起播时刻照官方（追加票）

**Status:** done

**阻塞**：~~**19h**~~（同改 `src/modes/catch/CatchRuleset.ts` 的 `getRecommendedStartTimeMs`；✅ 2026-10-18 已关，现在读 `fall.timePreemptMs`）。与 `Gameplay.svelte` 串行链上的票共用文件，排在链尾。
**性质**：功能 parity，加数值 parity。**起因**：DEBTS **D202**（2026-10-17 leader 审 19h 第一阶段时登记，见 [19h 设计报告](../lane-reports-2026-10-01/19h-evidence/phase1-design.md) Q3 与 19h 票面「裁定」第 5 条）。

## 现象

- **官方**：
  - 开始播放的时刻（下称「起播时刻」）由 `osu.Game/Screens/Play/MasterGameplayClockContainer.cs:79-100` 的 `findEarliestStartTime` 定，取下面三项中最早的一个：
    1. `min(0, GameplayStartTime)`；
    2. 故事板最早事件的时刻；
    3. 当 `AudioLeadIn > 0` 时，`第一个物件 − AudioLeadIn`。
  - `GameplayStartTime` 的默认值是 `第一个物件 − 2000`（`osu.Game/Rulesets/UI/DrawableRuleset.cs:64`），catch、taiko、mania 用的都是它。只有 osu! 自己覆盖，取 `第一个物件 − max(2000, TimePreempt)`（`osu.Game.Rulesets.Osu/UI/DrawableOsuRuleset.cs:82-91`）。
- **本仓**：`src/screens/Gameplay.svelte:1118,1427` 只用 `ruleset.getRecommendedStartTimeMs()`，四个模式各用一个提前量：
  - catch：`min(0, S − P)`（`CatchRuleset.ts:246-250`）；
  - mania：`min(0, S − 1500)`（`ManiaRuleset.ts:66,356-359`）；
  - taiko：`min(0, S − computeTaikoMaxPreemptMs())`（`TaikoRuleset.ts:386-390`）；
  - osu：第一个圆圈和第一个转盘各自的 `time − preemptMs`，两者取小（`OsuRuleset.ts:700-706`）。
- **已有但没用上的输入**：
  - `AudioLeadIn` 解析了（`src/beatmap/parser.ts:255-256`），没有任何地方用到；
  - 起播时刻没有考虑故事板在负时间的事件。
- **后果**：
  - 开局前的空白比官方短；
  - 谱面写了 `AudioLeadIn`，或故事板开头有负时间事件，开头这一段会被截掉。

## 要建什么

1. **规则表**，逐行带出处：上面三处官方代码、osu! 的覆盖、故事板「最早事件时刻」的定义。
2. **起播时刻**照官方的组合来算，每个模式的 `GameplayStartTime` 也照官方。
3. 是改 ruleset 接口，还是在 `Gameplay.svelte` 里组合，由实现方设计，leader 审过再动手。

## 验收

1. 规则表。
2. **新 spec**：
   - 四个模式各一张合成谱面，用钩子读起播时刻；
   - 另加 `AudioLeadIn` 一条、负时间故事板事件一条；
   - 拔线对照：恢复旧的起播时刻，必须红。
3. **回归**：
   - 范围是所有读起播时刻、或依赖开局空白的 spec，由实现方 grep 列全。19c 的起播前预热、02h 的种子前提都在其中。
   - 改动过的断言写「原值 → 新值 + 理由」。
4. `npm run check` 退出 0。

## 裁定（2026-10-18，leader，审第一阶段设计报告后）

设计报告：[`16c-evidence/phase1-design.md`](../lane-reports-2026-10-01/16c-evidence/phase1-design.md)（sonnet xhigh，只读）。下称「报告」。

**leader 回源亲核**（`pinned-b11b274d`）：
- `osu.Game/Screens/Play/MasterGameplayClockContainer.cs:79-100`：三项取最小。`:85` `min(0, gameplayStartTime)`；`:89-91` 故事板最早事件；`:95-97` 只在 `AudioLeadIn > 0` 时取 `第一个物件 − AudioLeadIn`。第一个物件取的是 `working.Beatmap`（`:72`）。
- `osu.Game/Rulesets/UI/DrawableRuleset.cs:64`、`osu.Game.Rulesets.Osu/UI/DrawableOsuRuleset.cs:82-91`：`GameplayStartTime`。
- `osu.Game/Storyboards/Storyboard.cs:40-42`：最早事件不算视频。
- 跳过前奏：`osu.Game/Screens/Play/Player.cs:510` 用 `DrawableRuleset.GameplayStartTime` 建 `SkipIntroOverlay`；`MasterGameplayClockContainer.cs:34,119-131` 定了 `MINIMUM_SKIP_TIME = 1000`、目标 `GameplayStartTime − 1000`，以及 `StartTime < −10000` 时的两段跳。
- 本仓：`src/modes/shared/visibilityWiring.ts:26-39` 已有官方 `GameplayStartTime`（`gameplayStartTimeMsFor`）。`computeTaikoMaxPreemptMs`（`src/modes/taiko/layout.ts:73`）只被 `TaikoRuleset.ts:35,389` 用。故事板音频游标是半开区间 `(cursor, now]`（`src/screens/gameplayStoryboardAudio.ts:29-38`）。

与报告一致。报告 ① 的规则表、③ 的单测 1–26、⑤ 的用例表与拔线 m1–m7，**以报告为准**。

1. **采用方案 C。**
   - 新建纯模块 `src/modes/shared/gameplayStartTime.ts`，独占两条规则：`gameplayStartTimeMs` 与 `findEarliestStartTimeMs`。
   - `visibilityWiring.ts` 的 `gameplayStartTimeMsFor` 改为引用它，导出名保留，`GameplayStartTime` 全仓只剩一份。
   - 删除 `ModeRuleset.getRecommendedStartTimeMs`（`types.ts:201`）与四个实现，`computeTaikoMaxPreemptMs` 一并删除（18c 已关，`layout.ts` 不再有人在改）。三个旧单测的期望移进新模块的单测。
2. **故事板最早事件**：
   - `Storyboard` 加 `earliestEventTime`，在 `parser.ts` 里与 `latestEventTime` 同一处算；
   - 照 `Storyboard.cs:40-42` 不算视频元素（**按元素类型 `StoryboardVideo` 过滤，不按图层名**；S1 验收时订正，原写「不算 Video 层」不准），Sprite 用官方 `StartTime` 的算法（导出 `evaluate.ts` 的 `spriteLifetimeStart` 复用，不另写一份），采样取 `time`。
   - 动手前先读 `parser.ts` 怎样表示 Video 事件（`:375` 一带说 Video 不进图层元素），在报告里写明 Video 元素在本仓是否可能出现在图层里。
3. **AudioLeadIn**：第三项的「第一个物件」取生谱面（`beatmap.hitObjects[0]`，未转换、未烤 mods），条件严格 `> 0`。
   - 同时核对 `parseIntStrict`（`parser.ts:255-256`）与官方 `ParseInt` 对非整数、空值、带空格的处理。不一致的话，按官方改，并配单测。
4. **起播时刻的采样要响**：起播时刻恰好落在故事板采样上时，官方这条采样会响（物件的生存期从这一刻开始）。本仓游标初值等于起播时刻，半开区间会把它丢掉。改成起播时刻的采样也会触发，配单测。
5. **硬约束（19c 的不变量）**：起播值同步算出。预热的 `await`（`Gameplay.svelte:1425`）与 `clock.play` 之间不许新增任何 `await` 或让出点。
6. **钩子**：`Gameplay.svelte` 两个调用点把传给 `clock.play` 的值记进 `window.__owGameplayStartTimeMs`。端到端同时用 `trackTimeMsFromCapture` 从捕获独立还原起播值，两条证据互相核对。
7. **跳过前奏并进本票，作第四段**：
   - 本票之后，带 `AudioLeadIn` 或负时间故事板的谱面会有很长的前奏。本仓没有跳过前奏的按钮，玩家只能干等，这是本票直接造成的可见后果。
   - 跳过前奏是官方功能（「项目定位」功能 parity），不夹起播值。
   - 照官方做：
     - 用 `GameplayStartTime` 建按钮（`Player.cs:510`）；
     - 跳过的目标、最小间隔与两段跳（`MasterGameplayClockContainer.cs:119-131`）；
     - 出现、淡出与进度（`osu.Game/Screens/Play/SkipOverlay.cs`，开工时回源列表）；
     - 点击与按键两种触发。
   - 按钮做成共享组件。37c 的尾声跳过复用它，不另写一份；37c 票面同步追加了一句。
8. **既有 spec**：
   - `tests/24f-metronome-start-gap.spec.ts:69-70` 的 `FIRST_CIRCLE_MS` 改为 `2000 − START_TO_BEAT0_MS`，新起播仍是 −110；头注释的几何说明同步改。
   - `tests/36b-storyboard-gameplay.spec.ts:296` 的注释改成新起播。
   - 其余 B 类断言不改。报告 ⑦ 列的没读到的夹具（`24b` 的 taiko SG、`39b` 的 mania `noteTimeMs`、`catch19e/19f/19h` 的参数化物件、`24d` 各 `waitForTimeout` 的上下文）在第三段开工前逐个补读，写进报告。

**拆分与顺序**（照报告 ⑥，加第四段）：

- **S1 纯模块**（haiku max，不开浏览器）：
  - `gameplayStartTime.ts` 与单测；
  - `storyboard/types.ts`、`parser.ts`、`evaluate.ts` 与单测；
  - `visibilityWiring.ts`；
  - 第 3 条的解析核对。
  - 现在就可以开工。
- **S2 接线**（sonnet xhigh，不开浏览器）：
  - `Gameplay.svelte` 两个调用点、钩子、游标；
  - 删接口与四个实现、`computeTaikoMaxPreemptMs`。
  - S1 之后。开工时 `git status` 确认 `Gameplay.svelte` 与四个 ruleset 没有别的票的在制改动。
- **S3 浏览器**（sonnet xhigh）：
  - 新 spec `tests/16c-gameplay-start-time.spec.ts`；
  - `24f`、`36b` 的改动；
  - 拔线 m1–m7，在 `git archive` 出来的冻结副本上做，不用 `mut-copy.mjs`；
  - 回归：报告 ④ 的 A、B 两类全跑，加 `19c`、`39c-catch-gameplay`、`22h2`、`gameplay-four-modes`、`gameplay-pause-fail`。
  - 排进浏览器通道。之后 leader 跑全量门禁：起播时刻变了，整套 spec 的开局都跟着变。
- **S4 跳过前奏**（sonnet xhigh，开浏览器）：第 7 条，视觉循环至少三轮。

关票在 S4 之后。

## S1 验收（2026-10-18，leader）

交付：[`16c-evidence/S1-report.md`](../lane-reports-2026-10-01/16c-evidence/S1-report.md)（haiku max，不开浏览器）。brief：[`S1-brief.md`](../lane-reports-2026-10-01/16c-evidence/S1-brief.md)。

**结论：接受，提交**（`git log --grep '^16c S1'`）。新函数还没有运行时调用者，对游戏行为中性；接线在 S2。

- **改动**（leader 读了全部 diff）：
  - 新纯模块 `src/modes/shared/gameplayStartTime.ts`：`gameplayStartTimeMs`（规则从 `visibilityWiring.ts` 搬来，常量一起搬）与 `findEarliestStartTimeMs`；`visibilityWiring.ts` 只引用它，导出名不变，`visibilityWiring.test.mts` 一个字节没改、7/7。
  - `Storyboard.earliestEventTime`：`parser.ts` 在 `latestEventTime` 旁算；精灵复用 `evaluate.ts` 的 `spriteLifetimeStart`（只加 `export`，`parser.ts` → `evaluate.ts` 单向 import，无环）；采样取 `time`；没有命令的精灵取 `Number.MAX_VALUE`，对应官方 `StoryboardCommandGroup.StartTime` 的初值 `double.MaxValue`（`osu.Game/Storyboards/Commands/StoryboardCommandGroup.cs:60`，leader 回源核过）。
  - `AudioLeadIn` 照官方 `Parsing.ParseInt`（`osu.Game/Beatmaps/Formats/Parsing.cs:42-50`，上限 `int.MaxValue`，leader 回源核过）加 ±2147483647 的范围检查与负零归一；`parseIntStrict` 本身不动。
- **Video**：本仓解析器对 Video 事件行整行丢弃（`parser.ts` depth 0 分支），图层里不会有视频元素，不需要过滤；`Sprite,Video,…` 这种显式放进 Video 图层的精灵，官方是普通元素、计入，本仓同样计入。实现方的读法与官方一致，票面第 2 条的措辞已订正。
- **leader 复核**（HEAD `0f742da` 加本段 10 个文件的副本，`<leader-scratch>/`）：样式检查、svelte-check（1167 个文件 0 错）、三份 `tsc` 退出 0；单测 3615/3615；本段四个测试文件逐文件 13、7、32、47，与实现方一致。
- **单测变异**：21 根全杀（`S1/mutation-run.log.txt`、`S1/mutation-results.json`）。
- **报告 ⑤ 的拔线 m4 是等价变异**（实现方查出，leader 重推成立）：官方组合下 `gst = S − k`、`k ≥ 2000`；`AudioLeadIn ≤ 0` 时 `S − AudioLeadIn ≥ S > gst ≥ min(0, gst)`，第三项永远不是最小值，去掉 `> 0` 守卫不改变任何结果。S3 的拔线清单去掉 m4；单测里的 G8 只用非官方组合杀它，注释已写明。
- **交给 S2**：两个「第一个物件」各取各的——`gameplayStartTimeMs` 用转换、加 mods 之后的，`findEarliestStartTimeMs` 的 `firstObjectMs` 用生谱面 `beatmap.hitObjects[0].time`（裁定第 3 条）；起播时刻的采样要响（裁定第 4 条）。

## S3 第一段审查（2026-10-19，leader）

第一段交付已收（[报告](../lane-reports-2026-10-01/16c-evidence/S3-seg1-report.md)），不开浏览器的那部分全部到位：夹具补读表、新 spec 13 + 1 条用例（staged）、`24f` 与 `36b` 的前提改写（staged，断言一处未动，leader 逐行 diff 核过）、七根拔线的干跑与规则层预检、副本类型检查。

处置：

- **`24f` 的配对跑法订正**：brief 原先写「改写版在 head 上也应绿，新旧起播都是 −110」，算错了——改写后的 `FIRST_CIRCLE_MS` = 1890，在旧规则 `min(0, S − preempt)` 下起播是 0，不是 −110。成立的配对是**原版 `24f`（490）在 head 上**与**改写版在 fixed 上**，两边都是 −110；改写版在 head 上红在几何前提上，作为改写有判别力的证据记下来。brief 已改，第二段照改后的跑。
- **m5 的形态采纳**：本仓解析器在 depth 0 就把 `Video` 行丢掉（`parser.ts:375-378`），没有「过滤视频」那一步可拔；把 Video 行当成采样留在 Foreground 是对「不丢视频」的等价拔线，规则层预检确认只杀「只有视频」那 1 条。
- **容差系数未实测**：`2 × (128 / sampleRate × 1000) × rate`（48 kHz、1.0x ≈ 5.3 ms）是从量子上界推的。第二段若有捕获还原值贴到容差边缘，先读 `outputLatency` 与 `currentTime` 的现场读数，再决定系数；**不许**改判定阈值迁就读数。
- **延迟可能不同源**：`AudioClock.refreshOutputLatency()` 会丢掉 `<= 0` 的瞬时值，捕获拦截器是当场原样读，两者理论上可能差几十 ms。若第 3 条互核断言红而第 1、2 条绿，按这条诊断，不要放宽断言。
- 报告 ⑥ 第 6 条（head 上第 2 条断言不打印数值）：不需要改，head 上第 1 条先红，期望值就是旧值。
- **浏览器顺序**（2026-10-19 定）：43m-b → 18d → 22h-4 → 本票 S3。S3 之后 leader 跑全量门禁、S2 与 S3 一起入库；这次门禁一次覆盖三张票在新起播规则下的最终状态，22h-4 报告要求的休息段读数复核也由它带上。

## S4 第一阶段设计审查（2026-10-19，leader）

设计报告：[S4-phase1-design.md](../lane-reports-2026-10-01/16c-evidence/S4-phase1-design.md)。官方规则表（§1）、本仓现状图（§2）、共享组件的骨架（§3）采纳；以下几处改正或裁定，实现以本节为准。

**前提改正（leader 回源核过）**：

1. **本仓 osu! 的 `GameplayStartTime` 已经是 `S − max(2000, preempt)`**（S1 入库的 `src/modes/shared/gameplayStartTime.ts`，`visibilityWiring.ts` 委托给它）。报告 §4.1 与「推断」第 5 条按 `S − preempt` 算，**§4.1 的夹具表整张作废**，S4b 按正确规则重算。
2. **两段跳的条件是 `gst > 7000`**（`skipTarget = gst − 1000 > 6000`），不是报告结论里的 `gst > 9000`。完整条件：`StartTime < −10000 && CurrentTime < 0 && gst − 1000 > 6000`（`MasterGameplayClockContainer.cs:126`）。
3. 官方向量 `TestSceneStoryboardWithIntro.cs:60-87` 的 `gst`：`new Beatmap()` 默认 AR 5（`BeatmapDifficulty.cs:14,19`），preempt 1200 < 2000，所以 `(−11000, 11000)` 的 `gst = 9000`、第二跳目标 8000；官方的 `AddUntilStep(≥ 9000)` 只断言「时钟最终走到」，不钉落点。我们的单测与 e2e 钉落点。

**裁定**：

- **A 暂停期间：照官方，键盘可以跳过**。依据：`GlobalActionContainer.cs:92,172` 让 Space 同时触发 `Select` 与 `SkipCutscene`，`GameplayMenuOverlay.OnPressed`（`:209-231`）只处理 `SelectPrevious`、`SelectNext`、`Back`、`Select`，不吞 `SkipCutscene`。指针路径被暂停菜单（`z-index: 20`）挡住，这也与官方一致。暂停中跳过时时钟落位而不恢复播放（`AudioClock.seek` 的暂停分支）。brief 原写的「暂停期间不响应」是 leader 的假设，作废。e2e 用例 12 改成：暂停中按 Space，`__owSkipCount` 变 1，时间读数落到目标，`playState` 仍为暂停。本仓 `PauseMenu.svelte` 的按钮是原生 `<button>`，没有键盘选中态；聚焦时 Space 会点它，S4b 要实测暂停菜单弹出时有没有元素获得焦点，写进报告。
- **B 键盘触发与点击走同一条路径**（`TriggerClick → OnClick`：闪白、缩放 1.2）。采纳。
- **C 三角纹与点击声不做**，各登记一行 DEBTS（D227 三角纹 → 43n，与 D195 同一个原语；D228 跳过按钮点击声 → 44，与 D110 同一层）。新开行，不改 D195、D110 的描述列。
- **D 帧驱动不另起 rAF**：组件不自带 `requestAnimationFrame`。`Gameplay.svelte` 的主循环（暂停中也在跑）每帧把 `trackTimeMs` 与 `performance.now()` 喂给模型；淡入淡出、自动隐藏、阻尼走实时，进度与可用期走谱面时间（报告「推断」第 2 条，`Player.cs:360-361,504-505` 只给 Letterbox/BreakOverlay 显式设了时钟）。
- **E 缓动复用 `src/storyboard/easing.ts` 的 `applyEasing(序号, t)`**，用具名的序号常量（先例：`dimTransition.ts`、`argonPieces.ts:221`、`loadingSpinnerRules.ts`），不新建缓动模块。
- **F 按键匹配只留一份实现**：把 `songSelectKeys.ts` 的 `slotMatches` 里「精确修饰键」那部分抽到 `src/settings/keybinds.ts`，供跳过与选歌页共用；`songSelectKeys.slotMatches` 改成「文字键过滤 + 共用函数」。这一步放在 S4b，43m-b 已经入库之后再做（43m-b 正在改 `songSelectKeys.ts`）。
- **G 改键生效**走真实的设置面板（`KeybindsPanel`）改 `skipCutscene`，不新增写入型钩子。
- **H 故事板采样晚起播 100 ms**（`DrawableStoryboardSample.cs:18,74-77` 的 `allowable_late_start`）与本仓 seek 不补放的差异是既有偏离，36b 的 seek 早就如此。本票的夹具避开这个窗口，并登记 D229，承接方 37c（同一个故事板音频游标模块）。
- **拆分照报告 §5**：
  - **S4a**（haiku max，不开浏览器，现在可派）：模型、跳过目标、单测，全是新文件，放在 `src/screens/skipOverlay/`。
  - **S4b**（sonnet xhigh，开浏览器）：组件、接线、e2e、拔线、视觉循环。在 S3 入库之后派。

## S4a 验收（2026-10-19，leader）

[报告](../lane-reports-2026-10-01/16c-evidence/S4a-report.md)、[证据](../lane-reports-2026-10-01/16c-evidence/S4a/)。新增 `src/screens/skipOverlay/` 下的 `skipIntroTarget.ts`、`skipOverlayModel.ts` 与两份单测，纯模块，没有接线，运行时行为不变，所以照 S1 的先例单独入库。

- **leader 隔离复核**（HEAD 加这 4 个文件，与工作树逐字节一致）：
  - 样式检查 49 个文件正常；svelte-check 1169 个文件 0 错误；`tsc` 的 node、tests、unit 三组都退出 0。
  - 全部单测 3670/3670；新单测 `skipIntroTarget` 10/10，`skipOverlayModel` 45/45。
- **单测变异**：72 根，70 根红。存活的 2 根判为等价，理由可复核：
  - M23：在输入队列里就蕴含 `inSkipPeriod` 为真；
  - M70：三种缓动在 t=1 恰为 1。
- **订正 S4a brief**：brief 写「渐隐容器的悬停与按钮的悬停是同一块区域」，暗示悬停能挡住自动隐藏，这是错的。框架的悬停循环在第一个处理了 `HoverEvent` 的节点处停下（`osu.Framework/Input/InputManager.cs:671-696`），按钮的 `OnHover` 恒返回 true（`SkipOverlay.cs:395-401`）。所以外层渐隐容器永不悬停，`TriggerShow` 每次都排 1000 ms 后隐藏，鼠标停在按钮上也一样。实现方照官方做了，leader 回源核过，采纳。
- **交给 S4b**：
  - 颜色在线性 RGB 里混合，公式见 `skipOverlayModel.ts` 头注释；
  - `barWidth` 不夹，画的时候由组件夹；
  - 悬停重算在 `step` 开头，晚一帧生效；
  - DOM 的 `pointerenter` / `pointerleave` 在元素显隐时何时触发，要实测；
  - ~~拖动超过 10 px 取消点击，由宿主处理。~~ 作废，见「S4b 第一段审查」第 3 条。

## S4b brief（2026-10-19，leader，未派出）

[S4b-brief.md](../lane-reports-2026-10-01/16c-evidence/S4b-brief.md)。派出条件：43m-b 入库（裁定 F 要在它改完 `songSelectKeys.ts` 之后抽共用函数），S2 与 S3 经全量门禁后入库。写 brief 时 leader 回源补核两条，已写进 brief：

- **跳过时停掉正在响的故事板采样**：`Player.PerformIntroSkip`（`osu.Game/Screens/Play/Player.cs:722-732`）在 `Skip` 前把 `samplePlaybackDisabled` 置 true、之后复位；`DrawableStoryboardSample.SamplePlaybackDisabledChanged`（`osu.Game/Storyboards/Drawables/DrawableStoryboardSample.cs:49-61`）对非循环采样直接 `Stop()`。设计报告 §5 已列 `src/storyboard/audio.ts` 的停采样入口，这里补上出处。
- **修饰键精确匹配**：`osu.Game/Input/Bindings/GlobalActionContainer.cs:22` 用 `KeyCombinationMatchingMode.Modifiers`，多按一个修饰键就不命中。S4b 加「Shift+Space 不跳过」一条用例和一根对应的拔线。
- 设计报告 §4.3 的 m13（键盘绕过按钮路径）保留，判红改用 `flashMix` / `scale` 的读数（裁定 B）。

## S2 与 S3 验收、全量门禁与入库（2026-10-20，leader）

S3 第二段已收（[报告](../lane-reports-2026-10-01/16c-evidence/S3-seg2-report.md)），证据在 [`16c-evidence/S3-seg2/`](../lane-reports-2026-10-01/16c-evidence/S3-seg2/)。**结论：接受；S2 与 S3 一起入库，D202 核销。** S4（跳过前奏）还在做，票不关。

- **leader 从原始 JSON 核的**（读数脚本 `S3-seg2/leader-recheck/scripts/read-16c-s3.mjs.txt`）：
  - head 上新 spec 14/14 红，都红在第一条断言（从捕获还原的起播值），还原值就是报告 ⑤ 表「16c 之前」那一列；fixed `--repeat-each 4` 56/56 绿，读数来源 56 次都是 `clock-read`，没有一次退回 `capture-fallback`。
  - 七根拔线的红数与报告一致（每根 14 条）：m1 14、m2 3、m3 1、m5 1、m6 6、m7 1、m8 1。
  - `24f` 配对：head × 原版、fixed × 改写版都绿；head × 改写版红在「第 1 次主循环调用必须在拍点 0 之前」（t1 = +29 / +32 ms），fixed × 原版红在「第 2 次调用时拍点 0 必须已经过去」（起播 −1510）。交叉的两边各红在自己的几何前提上。
  - 容差：还原改读 `AudioClock` 自己读到的那次 `outputLatency` 与 `currentTime`，判定阈值没动。
- **`24d` 的红与补充段**：
  - 回归里 `24d` 的「D-A 反面验证」在 fixed 上 4/4 红（head 上整份 13/13 绿），报错「被撞上的拍点（-1000ms）应该晚于 seek 目标（100ms）」。官方节拍器从第一个物件前一小节开始响（`osu.Game/Rulesets/Mods/MetronomeBeat.cs:39`，本仓 `src/mods/metronome.ts:328` 同）；这个夹具（首物件 500、拍长 500、4/4）在新起播 −1500 下，seek 门槛最先抓到的就是 −1000 那一拍。产品照官方，是用例的前提绑在旧起播上。第一阶段设计把 `24d` 归进 B 类时写过「没有逐条读到上下文」，它实际是 A 类，由本票改。
  - 改法：挂 seek 门槛之前先等谱面时间过 200 ms；前提断言 `targetBeatMs > 100` 不动。
  - **补充段由 leader 完成**：实现方改完注释后（2026-10-19T22:18Z）随会话重启停住，验证一项没跑，之后不再给它发消息。leader 接手跑了三组：head ×3、fixed ×3 都绿，`targetBeatMs` 六次都是 500；拔线 M-DA-hard（`src/audio/SamplePlayer.ts:655`、`:667`、`:695` 三处 `#stopAllLoopsInternal(false)` 改 `true`）×2 都红，红在核心断言「seek 回退到 100ms 之后，500ms 这一拍应该能正常重新响一次」，不是前提断言。
  - 实现方注释里的排定时机（「headless 约 65ms」「500 这一拍约在 435ms 排定」）与实测不符，按读数重写：500 这一拍在测试时钟 329.6–340.2 ms 时排定，物理提前量 95.8–106.4 ms（head、fixed 各 3 次）。
- **提交态检查**（HEAD `ef0dcca` 加 S2 的 13 个文件、4 份 spec 的副本；副本相对 HEAD 恰好只差这 13 个文件，且与工作树逐字节一致）：style、svelte-check（1170 个文件 0 错误）、tsc node / tests / unit 都退出 0；单测 3768/3768。
- **leader 全量门禁**（117 个文件＝跟踪的 116 个加 `tests/16c-gameplay-start-time.spec.ts`，串行四段）：**806 过、6 红、31 skip**。
  - A：34 个文件，272 过、0 红，1 skip（`16b-loader-flow.spec.ts:277` 的 fixme，D211 → 22g），39.0 分钟。
  - B：35 个文件，244 过、1 红，34.4 分钟。红的是 `43i-songselect-mod-star-rating.spec.ts:297`「切回刚算过的 mod 集合命中缓存」，报 `两次切换都应走缓存命中路径`（收到 1，应为 2）。
  - C：35 个文件，276 过、0 红，32.2 分钟。
  - **`43i:297` 判为已登记的前提问题，不是本票的回归**：本票不碰 `SongSelect.svelte`、`songSelectStarRating.ts` 与任何选歌页代码。同一失败 2026-10-19 在 22h-4 第二段回归里出现过一次（`22h-evidence/22h-4/seg2/runs/reg-summary.txt:36`），当时没登记。用例在 `:313` 第一次切 HR 之前没等无 mod 的导入结果进缓存，机器忙时 `cacheHitCount` 只涨 1。登记 D260 → 新开 43w（只改用例）。
- **`24f` 开局用例的前提余量（D259 → 02g）**：
  - 门禁 A 段第一次跑时，`24f:244` 在 00:57:33Z 红在「拍点 0 的到达时刻在第 1 次调用时必须还在未来」（t1 = −57.76，阈值 61）。同一秒会话重启，此后的用例全被中断，那一次作废（记录留在 `S3-seg2/leader-gate/A-interrupted.list.txt`）。
  - leader 随后交替跑 head（原版 24f）与 fixed（改写版）各 ×10（`S3-seg2/leader-recheck/24f-ab/`）：第 1 次调用前 heard time 推进的渲染量子数，两边中位都是 10（范围 6–11）；余量 head 1.07–23.6 ms、fixed 3.98–23.6 ms。
  - 结论：S2 没有推迟首帧；这条前提在本机只有几毫秒余量，16c 之前就是这样，那一次的 +18 量子是重启时的负载尖峰（推断）。登记 D259 → 02g。
- **跑法**：门禁第一次是从会话的后台 shell 起的，Playwright 在 00:57:33Z 被中断后卡在收尾，进程树一直挂着。推断是 Claude 重启时终端里的 Ctrl+C 传进了同一控制台。leader 按 PID 结束了那棵树（7 个进程，都创建于 00:47:04–07Z），之后的 A/B 与门禁都在隐藏的独立控制台里跑（`S3-seg2/leader-recheck/scripts/launch-hidden.ps1.txt`）。

## S4b 第一段审查（2026-10-20，leader）

[报告](../lane-reports-2026-10-01/16c-evidence/S4b-seg1-report.md)；提交 `636e295`（实现方 worktree 分支 `worktree-agent-<id>`，基于 `74b5682`），7 个文件 +1345/−20。**结论：接受，进第二段。第二段与门禁之前不合入集成分支**：`Gameplay.svelte` 新加的窗口级 `keyup` / `pointerdown` / `pointerup` / `auxclick` 监听和主循环里的 `step` 还没在浏览器里跑过，先合入会让排在后面的几道把回归建在没验过的接线上。

实现方记录里 104 条回复有 32 条来自另一条线路，报告里的结论不直接采用。下面每条都由 leader 自己取证：

- **提交态检查**：在 `636e295` 的完整导出上跑 `npm run check`，退出 0。样式 50 个文件正常；svelte-check 1171 个文件，0 错误 0 警告；单测 3768/3768。
- **凭证扫描**（新增的 1345 行）：关键词 0 处。长串 21 处：17 处是注释分隔线，4 处是源码或文档路径。
- **裁定 F**：43m-b 已入库（`e1666a2`）。`slotMatchesExactModifiers` 在 `keybinds.ts` 里只有一份，`songSelectKeys.slotMatches` 改成「文字键过滤 + 共用函数」，旧的 `MODIFIER_KEYS` / `modifiersOf` 已从 `songSelectKeys.ts` 移走，全仓没有别的引用。匹配规则与官方 `KeyCombination.cs:144-152`（`Modifiers` 模式）一致。

**偏离 brief 的四处，leader 回源核过，全部采纳**：

1. **按钮的 `startTimeMs` 取本局的 `GameplayStartTime`（gst），不取起播值**。官方 `Player.cs:510` 用 `CreateSkipOverlay(DrawableRuleset.GameplayStartTime)` 构造按钮，`SkipOverlay.cs:121` 定义 `fadeOutBeginTime = startTime − MINIMUM_SKIP_TIME`，`:139` 在 `LoadComplete` 时取 `displayTime = gameplayClock.CurrentTime`（即起播值）。brief 第一段第 2 条写的「`startTimeMs` 取 `__owGameplayStartTimeMs`」是 leader 写错了：那个钩子发布的是起播值，照它做每个实例一创建就过期。
2. **模型改成由 `step(currentTimeMs, nowMs)` 方法逐帧推进，不再用 `currentTimeMs` 属性**：模型每帧要两个时间，属性只带得了一个。这条与裁定 D 一致。
3. **拖动不取消点击**：框架 `MouseButtonEventManager.cs:130` 只在被拖动的元素声明 `DragBlocksClick` 时才挡掉点击，而 `DraggedDrawable` 只有处理了 `DragStart` 的元素才会被设上（`:207-214`）。官方 `Button`、`OsuClickableContainer`、`ClickableContainer` 都不处理 `DragStart`。S4a 交接里那条「拖动超过 10 px 取消点击」因此作废。
4. **剩余时间条是带子底边居中的一条**（`SkipOverlay.cs:95-102`，`Anchor/Origin = BottomCentre`、`RelativeSizeAxes = X`），不在方块里。设计报告 §3.4 的写法以此为准。

**第二段的规格追加**（在 brief「第二段」之上）：

- **拔线 m12 换掉**（实现方的建议，采纳）：原定把 `requestSeek` 里的 `resetStoryboardAudioCursor` 换成 `startStoryboardAudioCursor`，两者只差一个双精度步长，只有正好落在落点上的采样分得出来，而裁定 H 禁止夹具这样放。改成把 `requestSeek` 里那一行 `resetStoryboardAudioCursor(...)` 整行拔掉；用例 11 必须红在「被跳过的 5000 采样不补放」上。
- **用例 6 改用真实输入**：合成的 `PointerEvent` 只能证明「监听收到事件并调了 `preventDefault`」，证明不了浏览器真的没有前进导航。改用 CDP 的 `Input.dispatchMouseEvent`（`button: 'forward'` / `'back'`），先造出「不拦就会前进」的历史状态，然后断言页面仍在游玩。另加一根拔线：去掉 `onGlobalPointerdown` / `onGlobalPointerup` / `onGlobalAuxclick` 里的 `preventDefault`，这条用例必须红在导航上。拔线后如果 headless Chromium 照样不导航（对照不成立），就把读数写进报告、登记为未验证，不拿合成事件顶替。
- **`slotMatchesExactModifiers` 的直接单测**：授权改 `src/settings/keybinds.test.mts`，只追加、不改已有用例。至少覆盖：单 Space 命中、Shift+Space 不命中、Space 槽不被文字键过滤、空槽、触发键是修饰键时只认纯修饰键槽。外加一根单测变异（忽略修饰键），这几条里必须有红的。
- **落点容差 `LANDING_TOLERANCE_MS = 50`**：先从第二段落盘的读数里取「还原落点 − 手算期望」的最大绝对值，写进报告，再决定这个值保留还是收紧。
- **用例 12 的焦点**照 brief 实测；跳过没发生就按裁定 A 报偏离，不改 `PauseMenu.svelte`。

## S4b 第二段审查（2026-10-20，leader）

[报告](../lane-reports-2026-10-01/16c-evidence/S4b-seg2-report.md)；提交 `7d48880`（同一分支，接在 `636e295` 之后），只改 `src/settings/keybinds.test.mts`、`tests/16c-skip-intro.spec.ts`、`tests/helpers/skipIntroFixtures.ts`，产品源码没动。证据在 [`16c-evidence/S4b-seg2/`](../lane-reports-2026-10-01/16c-evidence/S4b-seg2/)：实现方的原始读数、拔线与截图，加上 leader 复核放在 `leader-recheck/`。**结论：接受。** 两段 cherry-pick 到集成分支（`26b0061`、`a1f5492`）。全量门禁查出一处本段引入的测试回归，修复轮之后一起推送，见下一节。

实现方记录里 254 条回复有 78 条来自另一条线路，报告里的结论不直接采用。下面每条都由 leader 自己取证：

- **用的是哪一版**：spec 最后一次修改在 16:14:47Z，只加了一条 annotation（落点捕获里的 `outputLatency` 等）。fixed 最终一轮 16:15:16Z 开跑，提交里的 blob `e6e3e95` 就是跑的那一份。
- **head 与 fixed**：fixed 18/18 过；head 18/18 红，红在「前奏跳过按钮应该存在（钩子非 null）」与「按钮容器应在 300 ms 内淡入完成」。
- **拔线**：22 根全部红在预期用例上（`S4b-seg2/runs/mut-table.txt`，逐根对过原始 JSON）。
  - m12（整行拔掉 `requestSeek` 里的 `resetStoryboardAudioCursor`）红在用例 11「被跳过的 5000 采样不补放」，期望 2 读到 3。
  - m16（侧键去掉三处 `preventDefault`）红在用例 6「侧键 forward 之后浏览器没有前进：popstate 没触发」。CDP 真实侧键的对照成立，不用登记为未验证。
- **单测**：`keybinds.test.mts` 45/45。变异（忽略修饰键）43/45，红的两条是 Shift+Space 和「修饰键必须完全一致」。
- **落点容差**：13 次落点的 `errorMs` 都是 0。同一次运行的 `outputLatency` 在起播偏移和读回里各带一份，相减抵消。`LANDING_TOLERANCE_MS = 50` 保留：13 个读数全是 0，校准不出更紧的值。
- **用例 12 的焦点**：暂停后、按 Space 前，焦点都在 `BODY`。Space 照样跳过一次，仍在暂停，没有偏离裁定 A。
- **提交态检查**：在 `7d48880` 的完整导出上跑 `npm run check`，退出 0。svelte-check 1171 个文件 0 错误；单测 3776/3776，比第一段多 8 条，正是新加的。
- **凭证扫描**：第二段新增 259 行，关键词 0 处，长串 5 处都是注释分隔线。证据目录 284 个文件，关键词命中 3 处，都是单测日志里的标题（「逐 token 拼装」一类），不是凭证。
- **视觉**：实现方说前几轮读 PNG 没写下看到了什么，这一点属实。leader 自己看了 4 张：1366 的 a-appear、DSF 3 悬停放大图、1920 的 a-appear 与 e-pressed。
  - 带子高 100，中心在 0.7H（1080 屏 756）；方块居中，里面是三个 chevron 加 SKIP。
  - 按下时方块缩小并换成亮色；带子底边的剩余时间条随时间变短。
  - 与读数一致，没看出版式缺陷。
- **回归里的两处红都不是本票引入的**：实现方用 fixed 副本逐文件跑，16c 14/14、36b 7/7、19c 10/10、four-modes 4/4、pause-fail 5/5、22h2 1/1，39c 14/15，24f 6/8。
  - **24f** `:244`、`:316`：即 D259（已登记 → 02g）。实现方 A/B 各 16 次，余量为负的 head 12 次、fixed 14 次，两边分不开（实现方读数，leader 没有重算）。
  - **39c** `:1484` 超时：环境变慢，与本票无关。leader 18:11Z 在主树、用上午门禁的原产物（`.tmp/gate-dist`，`--no-build`）跑 ×3，得 32.6 / 31.4 / 32.0 s；01:25Z 同一份产物只要 23.8 s。下午的运行全都变慢，02g 从 12:47Z 起的 5 次运行比上午门禁慢 1.37–1.59×。所以 worktree 与产物都排除了，CPU、GPU 负载、适配器、电源也已排除，原因还没查明。登记 D261 → 02g。

## S4b 全量门禁、修复轮与关票（2026-10-20，leader）

证据在 [`16c-evidence/S4b-seg2/leader-recheck/gate-ab/`](../lane-reports-2026-10-01/16c-evidence/S4b-seg2/leader-recheck/gate-ab/)（`gate/` 门禁四段、`ab/` head × fixed、`skipviz/` 跳过带普查、`recheck/` 单条重跑与合入后复核、`fix-round-runs/` 修复轮原始读数），修复轮[报告](../lane-reports-2026-10-01/16c-evidence/S4b-fix-report.md)。

- **全量门禁**（HEAD `a1f5492`，118 个文件分 A / B / C / gen 四段串行，18:25–20:40Z）：817 过、13 红、31 skip。
  - `24f:316` 是 D259，`39c:1484` 是 D261；另 6 红要分清是不是本票引入：`36c-gameplay-framebuffer:621`、`16b-loader-audio:121`、`43i:417`、`43j:284`、`43m-c-global-selection` 的 E8 `:369` 与 E1 `:665`。
- **head × fixed**：head = `<pruned>` 的 src（没有 `SkipOverlay.svelte`），fixed = 门禁产物，测试是同一份；7 条用例 ×3，交替两轮，各 6 次。
  - `36c:621`：head 0/6 红，读到 key 原色 12,220,40；fixed 6/6 红，读到 10–11,176–201,32–37，跨度外侧的背景也从 10,10,12 变成 8,8,9。整条带都被压到约 0.85–0.9，正是跳过带的 0.2 黑底在淡入或淡出途中。**本票引入。**
  - `16b:121`：两边 12/12 过，高通采样点 head 21–28、fixed 21–24，分布相同；门禁那次 19 点是机器变慢。
  - `43i`、`43j`、E8、E1：head 上同样红（5/6、3/6、4/6、6/6），与本票无关，补进 D261 的现状描述。
- **跳过带普查**：副本把可用期内整条带画成不透明洋红、不随自动隐藏淡出（`skipviz/skipviz.diff.txt`，只改两行），跑 33 个「进游玩 + 截图读像素」的 spec，283 条 276 过 7 红。
  - 读到 255,0,255 的只有两条：`36c:621` 与 `39c-mania-skin:97`。后者门禁里绿，是读得早、按钮还没淡入，同一竞态。
  - 其余 5 红不是带子：`19f-argon-pieces:208`、`19f-argon-pixels:369` 页面崩溃，`19f-hit-state:359` worker 退出，在原产物上重跑 3/3 过；`16c-gameplay-start-time:526` 卡在 intro → 主菜单，重跑 1/1 过；`39c:1484` 超时，它的指纹框在带子下方。
- **修复轮**（haiku max，提交 `897fffb`，入集成分支为 `1fc4bcc`）：只改测试，不改产品。跳过带照官方保留，是用例的前提被它打破了。
  - `tests/helpers/skipIntroFixtures.ts` 加 `waitForSkipOverlayClear`：读数为 null、`expired`、或可用期结束且按钮淡出完（`inSkipPeriod` 为假且 `buttonAlpha` 为 0），三者之一再等一帧。可用期结束之后指针移动也不会再叫出按钮（模型的 `pointerMove` 只在可用期内 `triggerShow`），所以这个判据不怕后续操作。
  - 调用处：36c 用例 12 首局与重开后各一次；`39c-mania-skin` 的 `importOszAndStart` 里一次。
  - 不会读得太早：`beginSkipRun` 与 `dispatch({ type: 'ready' })` 在同一段同步代码里（`Gameplay.svelte:1294/1297`、`:1636/1641`），看到 `playing` 时按钮实例已经挂上。
  - leader 从原始 JSON 核过：head、fixed、洋红三份副本上两份 spec ×3 各 9/9；head 读数为 null，fixed 与洋红等到 `clockTimeMs` 1333–1386（可用期 1000 结束，加 300 ms 淡出）。拔掉等待的测试副本在洋红上红 2 条，读到 255,0,255。fixed 上 36c 整份 17/17。实现方 91 条回复里 2 条来自另一条线路，数字都已按文件重读。
  - 实现方第一版漏了 helper 文件在 `<pruned>` 上不存在这件事，已在最终版里改成 `a1f5492` 的文件加新块；第一版读数挪到 `fix-round-runs/v1-helper-function-only/`，不作证据。那一版洋红副本上出现过一次 worker 退出（0x80000003），同一构建重跑 9/9，没有再现。
- **合入后复核**（本分支 `1fc4bcc` 的测试 + 门禁产物）：`npm run check` 退出 0（svelte-check 1171 个文件 0 错误，单测 3776/3776）；36c、39c-mania-skin、16c-skip-intro 三份整文件 37/37。
- **关票**：S1–S4 全部验收。承接方是 16c 的 DEBTS 行只有 D202，已在 S2+S3 核销；本票登记出去的 D227（三角纹 → 43n）、D228（点击声 → 44）、D229（晚到 100 ms 的采样 → 37c）、D259 / D261（→ 02g）各有承接方。尾声跳过按钮归 37c，共享组件的 `kind: 'outro'` 接口已留好。
