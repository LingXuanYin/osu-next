# 17d：osu 叠在一起的圆圈，按下照官方先交给开始得早的那个（追加票）

**Status:** done

**阻塞于**：—（改 `src/modes/osu/OsuRuleset.ts`；现在没有别的票在改它）。**性质**：数值 parity（按下落到哪个物件）。**起因**：20f 第一阶段的普查（20f 票面「要做」4），leader 回源核实（2026-10-28，DEBTS **D300**）。

## 现象

- 本仓 `src/modes/osu/OsuRuleset.ts:1035-1046`：一次按下，在光标下、还没判的圆圈里，取时间上离这次按下最近的那个。
- 差别出在两个圆圈叠在一起、前一个还没判的时候。比如 A 在 1000、B 在 1100，在 1060 或 1090 按下，离 B 更近：
  - 本仓判 B，再把 A 强制 miss（`:1085-1090`）；
  - 官方判 A，用的是这次按下相对 A 的偏移；B 留给下一次按下。

## 官方（leader 已核，`pinned-b11b274d`）

- **输入的先后**：开始得早的物件先收到输入（`osu.Game/Rulesets/UI/HitObjectContainer.cs:184-186`）。
- **圆圈收下按下的条件**：`DrawableHitCircle.HitReceptor.OnPressed`（`osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs:268-299`）。
  - 没判完（`CanBeHit = () => !AllJudged`，`:69`），且光标在它上面，就 `Hit()`（`= UpdateResult(true)`，`:70`），返回 true。
  - 不管这一下有没有判出结果（超出判定窗、或被 note lock 挡住），按下都被这个圆圈收下，不再传给后面的物件。
- **note lock**：`StartTimeOrderedHitPolicy`（`osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:76`），本仓的阻挡规则与它一致（20f 报告第 4 节）。

## 要做

1. **规则表**，逐行带出处：一次按下在光标下的多个物件之间怎么传。
   - 要覆盖圆圈、滑条头、滑条的 tick/repeat/tail、转盘：哪些收按下，哪些不收。
   - 写清 `CheckHittable`（note lock）在这条路径上的位置。
2. **改目标选择**：照官方的先后。光标下、还没判完的物件里，开始得早的先收；收下了就停。
3. **单测**：
   - 叠圈 A（1000）、B（1100），A 没判时在 1060、1090 各按一次：判 A，B 不变；
   - A 判完之后再按：判 B；
   - 不叠的两个圆圈：行为不变，现有 osu 单测全过、数值不变；
   - 倒回到按下之前再前进：判定与计数和从零播放逐项相同。
4. **拔线**（在 `mut-copy` 的副本里改）：改回「取时间上最近的」，第 3 条的叠圈用例要红。
5. **端到端**：
   - 从真实入口玩一局有叠圈的自造谱（纯 ASCII），在前一个没判时按下，读判定落在哪个圆圈。拔线必须红。
   - 回归：osu 的游玩、回放 spec，由实现方 grep 出来写进报告。

## 验收

1–5 条全过；检查链退出码 0。

## 不做

- mania 的按下分配（20f）。
- note lock 本身的规则：已与官方一致，只在规则表里写明它在哪一步。

## 派发（2026-10-28，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/17d`（分支 `lane/17d`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/17d-evidence/brief.md)。
- 档位 haiku max：先用最便宜的档，审查不过再升档。
- 与 20f 修复轮、21b-1 b1 段同时进行：三者的文件没有重叠，20f 改 `ManiaRuleset.ts`，21b-1 改 `GameplayMenu.svelte`、`Gameplay.svelte`。

## 第一阶段审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/17d-evidence/seg1-report.md)原样落盘，证据在 [seg1/](../lane-reports-2026-10-01/17d-evidence/seg1/)：改前改后逐文件的单测原文、拔线的 diff 与运行原文、端到端清单的 grep 脚本与结果。全量单测日志只留首尾。代码由 leader 按路径提交在 `lane/17d`（`0135867`）。

**leader 复核**
- 直接：在工作树里重跑 `OsuRuleset.stackedPress.test.mts`，4/4（`seg1/leader-unit-stackedPress.txt`）。拔线 m1 的运行原文：红 3，绿 1，绿的是不叠的那一条，本来就不该红。
- 直接（回源，`pinned-b11b274d`）：
  - `HitObjectContainer.cs:184-186`（开始得早的先收输入）；
  - `DrawableHitCircle.cs:69-70`（`CanBeHit`、`Hit`）、`:268-299`（`HitReceptor.OnPressed`：光标在圆上就收下，不论判没判出结果）。
- 间接（读 diff）：改动只换了选哪个圆圈。循环升序走 `this.circles`，取第一个还没判、光标在圆内的，然后停下。note lock、强制 miss、24e 的 `headHitPresses` 都没动，挂在新选中的目标上。
- 存活门：本仓不做存活过滤。实现方推断这与官方等价，依据是 preempt 最短 450 ms，大于 miss 窗 400 ms：还没进存活期的圆圈判不出结果，被选中也不会判。leader 核过推理，接受。

**裁定**
1. **目标选择与单测：接受。**
2. **命中位置照官方的 `ClosestPressPosition`：并进本票**（实现方的「范围外的观察」第 1 条），登记 **D301 → 17d**，做法见下面的「范围追加」。这是同一条按下路径：按下送到哪些圆圈、哪个圆圈收下。
3. **倒回之后计数表里留下计数为 0 的键**（观察第 2 条）：这是 26 号以来就有的行为，不是本票引入的。结算页的明细行从固定的 `DISPLAY_ORDER` 出，计数取 `get(...) ?? 0`，满数为 0 的行不出（`src/screens/resultsBreakdown.ts:164-185`，leader 读过）。所以计数为 0 的键与没有这个键显示一样；判定次数的 x / y 是求和，也不受影响。不登记。
4. **旧回放在叠圈处会重放出不同的判定**（观察第 3 条）：回放存的是输入帧，按新的、照官方的规则重放就该如此。不登记。
5. **第二阶段的回归清单**：实现方的 29 个是宽口径 grep，其中选歌、结算、a11y 一类大多不进游玩。第二阶段的 brief 里写明：先逐个确认它们会不会进游玩并按下，再定跑哪些；另加实现方列出的筛选外的游玩、回放 spec。

**修复轮（不开浏览器）**：做「范围追加」，并照第一阶段报告第 4 节的设计写好新的端到端 spec，不跑。[brief](../lane-reports-2026-10-01/17d-evidence/fix1-brief.md)。

## 范围追加（2026-10-28，leader，DEBTS D301）

- **官方**（leader 回源核过）：
  - 圆圈还没判完时，每一次送到它这里的左右键按下，都会更新离圆心最近的按下位置 `ClosestPressPosition`，不论光标在不在圆上（`DrawableHitCircle.cs:270-271`、`:277-286`）。按下送到哪里，照本票的先后：开始得早的先收到，有一个圆圈收下就不再往后送。
  - 判定时，主动（`:160-166`）与被动 miss（`:139-145`）都把这个位置记进 `CursorPositionAtHit`（`:169-175`）。没有按下送到过的记 null。
  - 热力图收所有带位置的事件（`osu.Game.Rulesets.Osu/Statistics/AccuracyHeatmap.cs:221-226`）。
- **本仓**：`judgeCircle` 记的是判出结果的那一下的位置；被动 miss 记 null。
- **验收**（单测）：
  - 先在圆外按一下（按下送到了它但没收下），再在圆内按下判中：记的是离圆心更近的那一下；
  - 太早按在圆内（判不出结果、被收下），再按在圆内靠边处判中：记更近的那一次；
  - 没有按下送到过的被动 miss，位置为 null；有按下送到过的被动 miss，位置是那次按下；
  - `extractHeatmapSourcePoints` 收进了被动 miss 的点；
  - 倒回到按下之前再前进，位置与从零播放逐项相同。
- **拔线**：
  - 改回只记判出结果那一下的位置，前两条要红；（2026-10-28 订正：第一条拦不住这根，拦它的是第二条；第一条拦的是「取最早送到的那一下」。见「修复轮审查」裁定 2。）
  - 被动 miss 不记位置，第三条要红。
- 关票时核销 D301。

## 修复轮审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/17d-evidence/fix1-report.md)原样落盘，证据在 [fix1/](../lane-reports-2026-10-01/17d-evidence/fix1/)：五根拔线的 diff 与运行原文、逐文件的单测原文、端到端回归的候选清单。全量单测日志只留首尾。代码与新 spec 由 leader 按路径提交在 `lane/17d`（`83020d6`）。

**leader 复核**
- 直接：在工作树里逐文件重跑单测（`fix1/leader/`）：`OsuRuleset.stackedPress` 11/11、`OsuRuleset.seek` 13/13、`OsuRuleset.test` 33/33、`resultsHeatmap` 10/10。
- 直接（读运行原文）：五根拔线各红哪几条，与报告的表一致：
  - m2（只记判出结果那一下，被动记 null）：红 5，第一条是绿的；
  - m3（被动记 null）：红 3；
  - m4（倒回时清空按下记录）：红 1；
  - m5（取最早送到的那一下）：红 2，含第一条；
  - m6（倒回不过滤）：红 1，红的是第一阶段那条倒回用例。
- 回源（`pinned-b11b274d` / `pinned-framework-2026.629.0`）：
  - `DrawableHitCircle.cs:268-299`：每一下先更新 `ClosestPressPosition`（严格小于才替换），光标在圆上就 `Hit()` 并返回 true，不论判没判出结果；
  - `:139-145`、`:160-166`：被动与主动判定都写 `CursorPositionAtHit`；`:169-175`：`computeHitPosition`；
  - `DrawableOsuHitObject.cs:142`：`MissForcefully() => ApplyMinResult()`，不写位置；
  - `DrawableOsuHitObject.cs:124`：存活期从 `StartTime − TimePreempt` 起；framework `CompositeDrawable.cs:1423-1435`：按键的输入队列只收存活的子节点。
- 间接（读 diff）：
  - 目标循环每送到一个还没判、已进存活期的圆圈就记一下，遇到光标在圆内的那个，记完就停；
  - `judgeCircle` 把两个坐标分开：`cursorAtHit` 进 `JudgementResult.position`，`press` 只给滑条头的后处理，滑条的行为不变；
  - 判定音的声像读的是物件坐标（`OsuRuleset.ts:1239`），不受影响。

**裁定**
1. **实现与单测：接受。**
2. **第一条拦不住 m2（实现方需确认的第 1 条）：实现方说得对，我订正了「范围追加」的拔线那句。** 圆内的那一下一定比圆外的近，所以「记最近的」和「记判出结果的那一下」在第一条里结果相同。拦 m2 的是第二条；第一条拦的是「取最早送到的」（m5）。两根都红过。
3. **倒回的过滤由第一阶段那条倒回用例拦住（第 2 条）：接受，不改。**
   - 新的倒回用例在倒回之后喂的是同样的按下，没有过滤只会多出重复的记录，最近的那一下不变，所以 m6 下它是绿的。
   - 回放跳转之后重新送进来的也是同样的帧，产品里同样如此。
   - 第一阶段那条用例深比较判定事件，连带比较了圆圈的按下记录，m6 下红了 1 条。过滤由它覆盖。
4. **存活门：接受。** 出处上面已核。同一张谱的 preempt 相同，所以目标选择的结果不变：还没进存活期的圆圈本来就判不出结果，排在它后面的圆圈也都还没进存活期。

**第二阶段**（浏览器通道排在 20f 第二阶段之后）：[brief](../lane-reports-2026-10-01/17d-evidence/seg2-brief.md)，端口 42317。
  - 跑新 spec，再用 `--repeat-each 5` 跑 5 次；
  - 端到端拔线；
  - 回归：先逐个核第一阶段点名的 12 个，再跑会进游玩或结算页的那些。
  - 关票时核销 D300、D301。

## 第二阶段派发（2026-10-29，leader）

浏览器通道放行。leader 先把集成分支 `ac09855` 并进 `lane/17d`（`a1baf20`）：集成分支这段时间没碰 `OsuRuleset.ts`，没有冲突。haiku max，[brief](../lane-reports-2026-10-01/17d-evidence/seg2-brief.md)。对照用的集成分支提交是 `ac09855`。`shell-toolbar-jukebox` 的 `:964` 与 `:1204` 都属于 D315，只有这两条红时不用对照。

## 第二阶段审查与关票（2026-10-29，leader）

实现方的报告写在返回文本里，要点记在这里。证据入库在 [seg2/](../lane-reports-2026-10-01/17d-evidence/seg2/)：
- 检查链日志只留首尾（`check-chain-head-tail.log.txt`）；
- `.log` 被 `.gitignore` 忽略，改名为 `.log.txt` 入库；
- `shell-toolbar-jukebox` 的失败现场只留 `error-context.md`。

spec 的改动由 leader 按路径提交在 `lane/17d`（`d32df1f`），`src/` 没动。

**leader 复核**
- 直接，读 JSON：
  - `new-spec-repeat5-r2.json`：通过 5、失败 0、跳过 0、flaky 0。
  - `mut-e1.json`：失败 1，消息是「A 应判 Ok…实际 result=1」。1 就是 `HitResult.Miss`：旧逻辑把第一下给了 B，A 被强制 miss。
- 直接，读 annotations（`new-spec-repeat5-r2.json`，5 次逐次）：
  - 第一下用了 2–7 次派发，最终超出 9.6–18.3 ms，即落在 1079.6–1088.3，A 的 ok 窗内，离 B 比离 A 近；
  - 第二下用了 1–3 次派发，最终超出 14.0–16.9 ms，在 B 的 great 窗内；
  - 没有一次用尽 8 次重试。
- 读 diff：
  - 拔线副本（`mut-e1.diff`）只改了 `applyInput()` 的目标循环：从「取第一个光标在圆内的」改成「取 |c.time − timeMs| 最小的」，与第一阶段之前的写法等价。
  - spec 的改动只有派发方式、常量、第二下不移光标与头注释。
- 回归：4 批 32 个 spec 的汇总逐行读过（`seg2/reg-b1..b4/summary.txt`），每个都是 `luid=set`。31 个 rc=0；`shell-toolbar-jukebox` 28 过 2 红（`:964`、`:1204`，D315）。
- 检查链：各步退出 0，单测 4257 全过（`check-chain-steps.txt`）。
- 合并：集成分支自 `ac09855` 以来只改了 `.scratch/`。并入后（`ef8644b`）`git diff lane/17d HEAD -- . ':!.scratch'` 为空，第二阶段跑的就是合并后的代码。

**裁定**
1. **spec 的三处改动：接受。**
   - 派发改成一整下（`press`）：
     - 原写法只按下不松开。helper 派发超阈值会倒回重试，重试时 Z 还按着，Playwright 把它标成 repeat。
     - 游戏忽略重复键（`src/engine/InputCapture.ts:378`），这一下就没进去。
     - 是写法的问题，产品不变。
   - 阈值 20 ms 由判定窗推出：
     - 第一下落在 [1070, 1090]：离 A 70–90，在 ok 窗 (49.5, 99.5] 内；离 B 10–30，比离 A 近。整段都在「取最近」与「取最早」的分界 1050 之后，两种逻辑在整段上都分得开。
     - 第二下落在 [1125, 1145]：离 B 25–45，在 great 窗 49.5 内。
   - 第二下倒回 15 ms（到 1110）：第一下最晚 1090，倒回点在它之后，第一下不会被撤掉。光标不移，叠合中心在 B 圆内，由前置断言把守。
2. **拔线下 (b) 没读到：接受，不另做软断言。** (a) 红已经证明 spec 拦得住旧逻辑。(b) 是结算页计数的独立读数，在产品代码上 5 次都过。
3. **派发成功率**：5 次里最多用到第 7 次派发，没测过失败率。全量门禁若出现「用尽重试」，先调 `maxRetries`，不放宽阈值，阈值是判定窗定的。
4. 43d、library-management 进游玩但不按圆圈，实现方照「进游玩就跑」的口径跑了：接受。

**关票**：D300、D301 核销。
