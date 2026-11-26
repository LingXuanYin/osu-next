# 20f：mania 的按下照官方 `OrderedHitPolicy` 分配（追加票）

**Status:** done

**阻塞于**：~~**20e**~~（✅ 2026-10-27 关票；20g 也已关，`ManiaRuleset.ts` 交给本票）（同改 `src/modes/mania/ManiaRuleset.ts`；20e 又阻塞于 27、46e）。**性质**：功能 parity（输入落到哪个物件）。**起因**：leader 审 27-2 第二阶段 b 时读代码查出（2026-10-27，DEBTS **D281**；27 票面「27-2 第二阶段 b 审查」裁定 2）。

## 现象

- `ManiaRuleset.applyInput` 只把按下交给列游标指向的物件（`columnCursor`）。游标要等长条尾判完才前移（`maybeAdvanceCursor`）。
- 下一个物件开始之后：
  - 游标上的物件头还没判：按下被丢掉（`handlePress` 的 note lock 检查直接返回）；
  - 游标上是头已判、尾没判的长条：按下被拿去续按它（`handlePress` 开头那条分支，不查 note lock）。
  - 两种情况，按下都到不了下一个物件。下一个物件只能等被动 Miss。
- 类头注释「note lock 退化成每列独立」说 `HandleHit`「天然是 no-op」，前提是同列物件不重叠。物件本身不重叠，判定窗照样重叠：音符的判定窗前后各一百多毫秒，长条尾还乘 1.5 的宽容。

## 官方（leader 已核，`pinned-b11b274d`）

- **接线**：`osu.Game.Rulesets.Mania/UI/Column.cs:173` 给每个物件挂 `CheckHittable = hitPolicy.IsHittable`；`:179` 判定之后调 `hitPolicy.HandleHit(judgedObject)`。
- **`UI/OrderedHitPolicy.cs`**：
  - `IsHittable`：下一个存活物件已经开始（`time >= nextObject.HitObject.StartTime`），这个物件就不可击。
  - `HandleHit`：遍历存活物件及其嵌套物件，结束时间早于被击物件开始时间的、还没判的，逐个 `MissForcefully()`。
- **按下先查可不可击**：`Objects/Drawables/DrawableNote.cs:111-116`、`DrawableHoldNote.cs:304-317` 的 `OnPressed` 先查 `CheckHittable`，不可击就返回 false。

## 要做

1. **规则表**，开工时逐行核，带出处：
   - 一次按下在同列物件之间怎么传：哪个先收到，返回 false 之后交给谁。要读 osu-framework 的按键绑定传递，以及 `HitObjectContainer` 里存活物件的排序。
   - `HandleHit` 强制 miss 的范围：长条的头、尾、身体与长条本身各怎么判（`DrawableHoldNote.MissForcefully`）。时刻取什么。
   - 续按长条（头已判、尾没判）要过哪些检查：`DrawableHoldNote.cs:304-325`。
2. **照规则表改 `ManiaRuleset` 的按下分配**：
   - 下一个物件开始之后，按下可以落到它；
   - 命中之后，更早的未判物件强制 miss；
   - 续按长条也要过可击检查。
   - 新发的判定与 27 号票的被动判定、20e 的身体与长条本身走同一套：判定栈、倒回可撤销、帧内按规范时刻排序。
3. **类头注释**「note lock 退化成每列独立」那一条改成现在的做法。
4. **同类一并查，只查不改**：osu 的缺省命中顺序是 `StartTimeOrderedHitPolicy`（`osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:76`）。读本地 osu 的对应实现，看有没有同样「下一个开始之后按下去不了别处」或「命中后不强制 miss」的简化。结果写进报告，有出入 leader 另开票。

## 验收

- **单测**（直接）：
  - (a) 长条头还没判、下一个音符已经开始时按下：落到音符，长条照规则表强制 miss；
  - (b) 长条头已被动 Miss、尾没判、下一个音符已经开始时按下：落到音符，不续按长条；
  - (c) 下一个物件还没开始时，现有行为不变：现有 mania 单测全过，数值不变；
  - 倒回到 (a)(b) 的按下之前再前进，判定与计数和从零播放到同一时刻逐项相同。
- **拔线**（在 `mut-copy` 的副本里改，工作树源码不为变异而改）：
  - 按下不再落到下一个物件 → (a)(b) 红；
  - 去掉命中后的强制 miss → (a) 红。
- **端到端**：mania 的游玩、seek、回放 spec。完整清单由实现方 grep 出来写进报告。
- 检查链退出码 0。

## 不做

- osu 的命中顺序：只查不改，见要做 4。
- 20e 的身体与长条本身的判定。

## 派发（2026-10-27，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/20f`（分支 `lane/20f`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/20f-evidence/brief.md)。档位 haiku max：先用最便宜的档，审查不过再升档。

## 第一阶段审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/20f-evidence/seg1-report.md)原样落盘。证据在 [seg1/](../lane-reports-2026-10-01/20f-evidence/seg1/)：单测与拔线的运行原文、探针、端到端清单的 grep 原文。全量单测日志约 600 KB，只留首尾。实现方存下的官方源码副本没有入库，出处一律是 `pinned-b11b274d` 的文件:行，可以 `git show` 复现。<agent-pool> 于 2026-10-27T21:33:31Z 崩溃，实现方当时还在读官方源码；接上后它从停下的地方做完。代码由 leader 按路径提交在 `lane/20f`（提交号见 README）。

**leader 复核**
- 直接：在工作树里重跑 `src/modes/mania/ManiaRuleset.noteLock.test.mts`，7/7。
- 直接（回源，`pinned-b11b274d`）：
  - `OrderedHitPolicy.cs:34-38`（`IsHittable`）、`:44-72`（`HandleHit` 与 `enumerateHitObjectsUpTo`）；
  - `Column.cs:173`（`CheckHittable`），`:176-179`（`result.IsHit` 才调 `HandleHit`）；
  - `HitObjectContainer.cs:184-186`（早的物件先收输入）；
  - `DrawableHoldNote.cs:296-302`（`MissForcefully` 之后 `ReportHoldState(false)`）、`:304-336`（`OnPressed` 与 `beginHoldAt`）；
  - `HoldNote.cs:94`（长条本身的 `MaximumJudgementOffset` 取尾的）；`TailNote.cs:19`、`:23`；`HitWindows.cs:109`（`CanBeHit`）。
  
  规则表 R1–R7 与这些行逐条相符。
- 间接（读 diff）：
  - `handlePress` 从游标起逐个问。判定窗还没开就停；不可击、已判、判不了的交给后面的。命中之后 `forceMissBefore`。
  - 强制 miss 的范围与顺序照 `enumerateHitObjectsUpTo`：长条本身 IgnoreMiss，再是还没判的头、尾、身体。
  - 新判定都走 `applyAndTrack` 与判定栈，尾的强制判定带撤销；倒回的两条单测证明了这一点，m4 拔掉撤销就红。

**裁定**
1. **规则表、按下分配、强制 miss：接受。** 单测 (a)(b)(c)、续按可击、强制 miss、倒回两条，以及拔线 m1–m4（运行原文逐份在 `seg1/`）也接受。
2. **续按长条的三处，修复轮照官方补上**（实现方的待裁定 1、2）。
   - 实现方保留「续按就收下按下」，依据是验收 (c)「下一个物件还没开始时现有行为不变」。但 (c) 是防回归的检查：现有单测全过、数值不变。它不是要保留与官方的出入。本票的题目就是按下落到哪个物件，这三处属于本票。
     - 尾的宽容（`DrawableHoldNote.cs:322-323`）：按下时刻已过尾的起点，且超出尾的 Meh 窗（`CanBeHit`，用原始偏移、不除宽容系数），就不续按，按下交给后面的物件。
     - 续按之后，按下照样交给后面的物件（`:327`：`Head.UpdateResult()` 对已判的头返回 false）。比如长条快结束时重新按下，同列下一个音符的判定窗已开，这一下也会判那个音符。
     - 头的下界（`:330-336`）：头已判时，按下时刻不会早于头的判定时刻，所以这个下界自动满足，不用写代码。类头注释里写明这一点，换掉现在「头未命中后仍可重新按住」那一条。
   - 现有单测里如果有断言编码了「续按就收下」，照官方改，逐条写进报告：哪一条、改前改后、依据哪一行。
3. **长条本身的判定上限，修复轮照官方改**（实现方的待裁定 3）。
   - `applyHoldJudgement` 的 `maxJudgementOffsetMs` 写的是 0，旁边的注释「`HoldNote.cs:128`：HitWindows.Empty，上限 0」读错了：`HoldNote.cs:94` 覆写成取尾的上限，即 `TailNote.cs:23` 的 miss 窗 × 1.5。
   - 这不只是一个字段。处理时刻进被动批次的排序（`passiveBatch.add`），也交给 `onJudgementCommitted`。AC 判失败用的就是这个时刻（`src/mods/accuracyChallenge.ts`）。
   - 票面「不做」写的是不重做 20e 的判定。20e 已关，`ManiaRuleset.ts` 归本票，改动只有一行，所以并进来。
4. **判定落定之后结束按住，修复轮照官方改**（实现方的待裁定 4）。官方在长条本身的判定落定时 `ReportHoldState(false)`：被动到期走 `:292`，强制 miss 走 `:301`。本仓这两条路径都不改 `isHolding`。倒回到判定之前要能复原。
5. **osu 的普查**（实现方的待裁定 5）：
   - 本仓 `src/modes/osu/OsuRuleset.ts:1035-1046` 在光标下、还没判的圆圈里，取时间上离这次按下最近的那个。
   - 官方是开始得早的先收（`HitObjectContainer.cs:184-186`）。圆圈只要没判完、光标在它上面，就收下这次按下（`DrawableHitCircle.cs:268-299`）。
   - 差别出在叠圈上：前一个还没判、按下离后一个更近时，本仓判后一个、再把前一个强制 miss，官方判前一个。
   - 另开 **17d**，登记 **D300 → 17d**。
6. **第二阶段的端到端**：
   - 另加一份新 spec，从真实入口玩一局 4K：长条的头没按到，下一个音符已经开始之后按下，按下落到音符，长条被强制 miss；读判定用钩子。拔线：副本里改回「只瞄准游标」，这条要红。
   - spec 在修复轮里写好，不跑。

**修复轮（不开浏览器）**：照裁定 2、3、4 改，配单测与单测层拔线；照裁定 6 写好新 spec。[brief](../lane-reports-2026-10-01/20f-evidence/fix1-brief.md)。

## 修复轮审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/20f-evidence/fix1-report.md)原样落盘，证据在 [fix1/](../lane-reports-2026-10-01/20f-evidence/fix1/)：拔线 m5–m8 的运行原文与 diff、改前的基线、15 个 mania 单测文件逐个跑的原文。全量单测日志只留首尾。代码与新 spec 由 leader 按路径提交在 `lane/20f`（`b81045b`）。

**leader 复核**
- 直接：在工作树里重跑 `ManiaRuleset.noteLock.test.mts`，14/14（`fix1/leader-unit-noteLock.txt`）。
- 直接（读运行原文）：
  - 拔线：m5 红 2，m6 红 1，m7 红 1，m8 红 4。
  - 改前的代码加上本轮新加的测试：红 6。
  - 15 个 mania 单测文件逐个跑，合计 125/125。
- 间接（读 diff）：
  - 续按：先过尾的宽容检查（`timeMs > tailTime && !canBeHitMania(...)`）。`canBeHitMania` 是 `offset <= meh`，与官方 `HitWindows.cs:109` 相同。续按之后 `continue`，按下照样交给后面的物件。
  - `settleHolding` 把「结束按住」记进 `holdInputLog`，键用判定的投递键。`seekTo` 本来就按这个键截断日志（`deliveredAtMs <= targetMs`），所以倒回能复原，重复前进也不会越积越多。
  - `buildDescriptors` 里长条本身的上限同步改成取尾的。模拟里偏移为 0，行为不变。

**裁定**
1. **(d) 照官方写成「续按之后，音符命中，长条随即被强制 miss」：接受**（实现方需确认的第 1 条）。brief 写的「长条重新按住，音符也被这一下判了」漏了一步：音符命中之后，`HandleHit` 把结束更早、还没判的长条强制判掉（`OrderedHitPolicy.cs:44-72`），然后 `ReportHoldState(false)`（`DrawableHoldNote.cs:301`）。按官方，这一下的结果是：音符命中，长条尾 Miss，身体 ComboBreak。
2. **m7 改用晚松手那一帧读：接受**（第 2 条）。被动到期的处理时刻是 `endTimeMs + passiveThresholdMs`，不读上限，改前改后三条判定都在 1504.75，顺序也相同。上限只在主动与强制路径上起作用：晚松手时长条本身从 1300 变成 1310，等于尾的时刻。我在第一阶段审查裁定 3 里说「处理时刻进被动批次的排序」，那一半说错了；交给 `onJudgementCommitted` 的那一半仍成立，但 IgnoreMiss 不改准确率，AC 判失败的时刻不受影响（实现方的推断，读的是 `accuracyChallenge.ts` 的头注释）。
3. **`buildDescriptors` 一并改：接受**（第 3 条）。

**第二阶段**（浏览器通道排在 22m、46g 之后）：
- 跑新 spec `tests/20f-mania-note-lock.spec.ts`。
- 端到端拔线：副本里 `handlePress` 改回只瞄准游标，要红。
- 新 spec 有个时间上的风险：按键要在头被动到期（12151）之前送到，余量约 50–80 ms。前提断言会把晚到报成「按下之前已有判定」，不会静默通过。真撞上了，就在夹具里把长条往后挪、贴近音符，头的被动到期随之推后（OD 0 已是最宽的判定窗）；不放宽断言。

## 第二阶段审查与关票（2026-10-29，leader）

[报告](../lane-reports-2026-10-01/20f-evidence/seg2-report.md)原样落盘，证据在 [seg2/](../lane-reports-2026-10-01/20f-evidence/seg2/)（失败现场没入库）。spec 的改动由 leader 按路径提交在 `lane/20f`（`0fc2a97`），并进集成分支。

**leader 复核**
- 直接，读 JSON：
  - 新 spec 在独显上跑：单跑 1/1，`--repeat-each 5` 5/5，最终版 1/1。
  - 端到端拔线（副本里 `handlePress` 只瞄准游标）红在「音符没有被这一下判中」。
  - 回归 25 份：252 通过、2 失败，失败的 2 条都在 `43i-songselect-mod-star-rating`。
- spec 只改了等待：照 22d 的写法在 `playfield-stage` 可见之后加 `waitForGameplayPlaying`，夹具与断言没动。接受。
- `43i` 的两条红，leader 从 JSON 里逐次核了失败行：
  - `:407`（用例 `:362`「快速切图 + 慢且乱序的计算器」的慢调用断言）；
  - `:441`（用例 `:417`「行滚出可见范围」，卡在 `:244` 导入夹具的轮询上）。
  - 集成分支的对照副本（只把 `ManiaRuleset.ts` 换回集成分支 `<pruned>` 的那份）跑了 5 次：第 1 次全绿；第 2 次只红 `:407`；第 3、5 次只红 `:441`；第 4 次两条都红。两条在集成分支上都会红。
  - 星级计算的路径不经过 `ManiaRuleset.ts`（读 import 关系）。
  - 判为本来就有。`:417` 早已登记在 D263，`:362` 并进 D263。
- 合并后的集成态：检查链见下面「关票」。

**关票**
- 验收：
  - 单测 (a)(b)(c) 与倒回：第一阶段、修复轮已审；
  - 拔线：单测层两根，端到端一根；
  - 端到端：新 spec 与 mania 的 24 份回归；
  - 检查链退出码 0：实现方在 `lane/20f` 上跑过；leader 在合并后的集成态（合并提交 `2dec2fd`）上重跑，svelte-check 1192 个文件 0 错误，单测 4203/4203。
- 合并后集成态的 `src/` 与 `lane/20f` 相同（并入之后集成分支只多了文档提交），所以端到端读数沿用实现方在 `lane/20f` 上的那几次，没有重跑。
- 核销 D281。
