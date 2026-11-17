# c-judge3：188 被动判定扫描的线性开销；189 taiko 鼓卷大音符 bonus 入账时机

分支 `impl/c-judge3`，基于集成分支 b75c742a。证据在 `c-judge3/188/`、`c-judge3/189/`。本段只改 `src/modes/osu/OsuRuleset.ts`、`src/modes/osu/cursorTrack.ts` 与单测；不碰 `.svelte` / CSS（无 impeccable、截图项）。taiko 没改代码。

## 188：被动判定扫描只碰窗口内的物件；按键区间查询二分

### 核对

- 票面 1：`passivePass`（`advance` 与 `sweepPassiveBefore` 共用）确实每次整表扫圆圈 / 滑条 / 转盘；扫除模式下对每条滑条还调 `sliderPassiveDueAt`（`nested.some`）。属实。
- 票面 2：`CursorTrack.earliestReleaseAt` 从头扫到第一个覆盖 sinceMs 的区间；`isDownAtIn` 结果为 false 时从后往前走完整张表。属实。
- 复用 181 的游标时有一处不能照搬：181 的游标跳「判完」的前缀，对 `samplePassiveBefore` 够用，但 `passivePass` 里滑条还有两件事要靠每帧求值——结束之后 `tracking` 落回 false（渲染跟随圈读它）、`kind:'loop'` 事件向 `SamplePlayer.setLoopState` 断言「不响」。滑条的尾可以在结束前 36 ms 判完，所以「判完」不等于「不需要再求值」。因此滑条另设「已退役」判据（见下）。

### 改动

`OsuRuleset.passivePass`：
- 圆圈：越过判完的前缀（共用 181 的 `passiveScanCircleFrom`），开始时刻不早于本次时刻就停（meh 窗不为负，`canBeHit` 恒真）。
- 滑条：新游标 `passiveLoopSliderFrom` + `passiveRetiredSliders`。退役 = 全部判完、`trackTimeMs > endTime`、`tracking` 已是 false，且满足这些之后经 `advanceSlider`（会发循环音状态）求值过一次。退役的跳过；出现时刻（开始 − preempt）**晚于**本次时刻的停（恰等于时 `isTrackingAt` 的下界是闭的，要求值，见下「对拍抓到的」）。扫除模式沿用 `sliderPassiveDueAt`，但只对窗口内的滑条调。
- 转盘：扫除模式用判完前缀游标并按开始时刻停；advance 模式照旧逐个调（判完之后旋转阻尼与循环音每帧推进，数量也少），所以 advance 每帧仍是 O(转盘数)，不是 O(1)。
- `seekTo` / `loadBeatmap` / `dispose` 把游标与退役表归零；`seekTo` 另对全部滑条发一次 `active:false` 的循环音（原来重推的第一次 advance 整表扫，会对窗口外的滑条也发这一条，现在窗口外的不扫了）。

观察得到的唯一行为差别：窗口外的滑条（还没出现的、已退役的）不再每帧重复发「不响」。`setLoopState` 幂等，响过的滑条一定收到过「不响」（单测 3 覆盖）。

`CursorTrack`：新增 `lastStartingAtOrBefore` 二分；`isDownAtIn`、`earliestReleaseAt` 用它。区间升序、互不重叠（`openInterval` 只在没有开着的区间时才开新的；`trim` / `truncateAfter` 保序，后者按投递键过滤时更晚的区间一并被丢），所以覆盖某时刻的只可能是最后一个开始不晚于它的区间。

### 先红（改前，证据 `188/red-cursor.txt`、`188/red-all.txt`）

- `cursorTrack.intervalQuery.test.mts`（数组换成数读取次数的 Proxy）：isDownAt（false）读 20000 个区间；earliestReleaseAt(1000020) 读 10001 个。改后 ≤ 40。
- `OsuRuleset.passiveScanCost.test.mts` 第 1 条：4000 物件谱面扫除每个指针事件读 4965 个物件。改后 ≤ 60，且与 400 物件谱面同量级。
- 同文件第 2 条（游标不改判定）、第 3 条（循环音）是安全网，改前也绿或因缺钩子而不适用，不算先红；第 4 条（出现时刻恰等于本次时刻）是对拍抓到问题之后补的，用把 `>` 改回 `>=` 的缺陷版验证过：缺陷版红、改后绿。

### 对拍（判定结果逐字节不变的依据）

`188/equiv.tmp.mts.txt`：同一份现场形态输入（1 ms 一个指针事件、随机点中 / 点偏 / 不点、滑条跟随 / 中途丢、转盘旋转、按键左右轮换），分别喂改前（HEAD 的 `src` 副本）与改后的 `OsuRuleset`，24 张随机谱面（OD 4 / 8 / 10，AR 5 / 9 / 10，圆圈 + 滑条 + 转盘）× 帧步长 16.67 / 7 / 33.3 ms × 有无中途 seek，共 144 组，比较：终局读数（分数、连击、判定分布、HP）、每条滑条的跟踪切换记录、各循环音「响起 / 停下」的变化序列、judgement 事件序列。结果 `188/equiv-after.txt`：**144/144 逐位相同**。

对拍抓到的一处：第一版把「出现时刻 ≥ 本次时刻」当停止条件，漏了恰等于的那一刻（`isTrackingAt` 的下界是 `timeMs < 开始 − preempt` 才为假）。表现是帧步长 7 ms 时 3 张谱面的某条滑条跟踪切换晚 1 ms（12271 → 12272）。已改成严格大于并补单测。

### 性能（本机 node，现场形态：1000 Hz 指针 + 60 Hz advance，量 applyInput + advance 的 ruleset 耗时；`188/livebench.tmp.mts.txt`）

181 的 5 分钟形态（滑条 / 圆圈相间，395 物件），以及同一生成器拉长到 30 分钟（2381 物件，远超票面的 ≥ 2000）。改前 = HEAD 的 `src` 副本，改后 = 本分支；谱面、输入、分数相同（`score 1000000 hc` 逐位相同），两边都带声音监听（生产里 Gameplay 总挂着）。每帧 = 约 17 个指针事件 + 1 次 advance。

| 谱面 | 物件数 | 改前每帧均值 | 改后每帧均值 | 改前 前 / 后三分之一 | 改后 前 / 后三分之一 |
| --- | --- | --- | --- | --- | --- |
| 5 min（两轮） | 395 | 0.216 / 0.355 ms | **0.017 / 0.014 ms** | 0.135 → 0.347 / 0.238 → 0.485 | 0.020 → 0.013 / 0.015 → 0.012 |
| 30 min | 2381 | 5.787 ms（p99 32.7，最长 971） | **0.021 ms**（p99 0.081，最长 28） | 1.38 → 10.98 | 0.016 → 0.032 |

- 改前每帧耗时随物件数 / 局内时间线性增长（30 分钟谱后三分之一 11 ms，已经超过一帧预算的一半）；改后 5 分钟谱下降 13–25 倍，2381 物件谱降 280 倍，不再随物件数增长。声音监听收到的循环音事件从 1.7 亿降到 14.5 万（窗口外的滑条不再每帧重复断言）。
- 改后后三分之一比前三分之一仍高约 2 倍（0.016 → 0.032 ms），是 `CursorTrack.samples` 随局长增长（探针不 trim，30 分钟 180 万个采样）带来的内存 / GC 压力，不是扫描；绝对值已经是改前的 1/300，不再追。改后偶发的 9–28 ms 单帧（p99 仍是 0.03–0.08 ms）没有定位到来源，探针自己或 GC 的可能最大；改前同样有，且更大（最长 971 ms）。
- 本机负载不低（同时有别的会话在跑），读数用于比量级，不当成绝对值。

### 回归

- 单测：`src/modes` + `src/scoring` + `src/replay` 3021 全绿（改后第一次跑；之后又加了一条出现时刻用例）；`npm run check` 9781/9781，退出 0（并入 9e001d76 后再跑一次见末尾）（尾 20 行 `188/check-tail20.txt`）。
- 步长对拍与 12 组计分夹具：判定不变由上面 144 组对拍 + 现有 176/180/181 单测（`OsuRuleset.subframeSampling` / `passiveTiming` / `passiveOrder` 等）保证，这些用例全部原样通过。
- 远端 GPU：`c-judge3-reg-1`（提交 fd457742，清单 30 个 spec，同 c-judge2 的 `remote-list.txt`）：3 块 rc=0，61 + 41 + 46 = 148 passed，0 failed（`c-judge3/remote/`）。

## 189：鼓卷 tick 的大音符 bonus 入账时机 —— 以 wontfix 结（不改代码）

### 官方规则（pinned-b11b274d）

- `DrawableDrumRollTick.StrongNestedHit.CheckForResult`（`osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableDrumRollTick.cs:105-116`）：父 tick 没判定就不判；判了，`ApplyResult` 取 `ParentHitObject.IsHit ? MaxResult : MinResult`（LargeBonus / IgnoreMiss）。没有自己的判定窗。
- 它是 tick 的内部子项（`DrawableTaikoStrongableHitObject.cs` 的 `strongHitContainer`），在 `DrawableHitObject.UpdateAfterChildren`（`osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs:662-667`）里每次更新检查一次；子项先于父项更新。
- tick 的判定来源两条：按键（`DrawableDrumRollTick.OnPressed` → `UpdateResult(true)`，`:99-103`）发生在输入处理阶段，早于本次更新里的子树遍历，所以子项**同一次更新**就看到父 tick 已判，bonus 同一刻入账；被动 miss（`:54-59`，在父项自己的 `UpdateAfterChildren` 里）发生在子项本次检查之后，子项**下一次更新**才入账。
- 子判定的健康增量恒 0（`TaikoStrongJudgement.cs`，本仓 `healthProcessor.ts:taikoRawHealthIncreaseFor` 的 `strong` 同）；LargeBonus 是奖励分，不进连击也不进准确率；IgnoreMiss 不计分。

### 与本仓对照

`TaikoRuleset.resolveTick` 在 tick 判定的同一次调用里一起判大音符子项（`TaikoRuleset.ts:886-900`）：
- 按键命中：与官方一致（同一刻，同一次更新）。
- 被动 miss：晚一次更新入账的 IgnoreMiss，本仓在同一次调用里一起判，两条都进同一个 `PassiveJudgementBatch`（`passiveThresholdMs` 都是 tick 的 hitWindow）、同刻按加入顺序 tick 先子项后。差别只是「一次更新」，而本仓对所有被动判定都按规范时刻（End + 被动阈值）入账、不模拟更新的量化（176、181 的口径），tick 自己的 miss 也比官方实际入账早 0–1 个更新，所以这不是子项独有的偏差。

### 能不能改变分数 / 连击 / HP

- 分数：LargeBonus 只在按键命中路径出现，与官方同一刻；被动路径是 IgnoreMiss，不计分。
- 连击：两者都不进连击。HP：增量恒 0。taiko 的 HP 是累积型（`AccumulatingHealthProcessor`），失败只在「最后一个判定被应用」那一刻检查（`judgedHits === maxHits && health < requiredHealth`），与顺序无关。
- 唯一能观察到的是 `failTimeMs`：失败时刻取「最后一个被应用的判定」的规范时刻。若谱面最后一个判定恰好是末尾大鼓卷 tick 的大音符子项，官方比本仓晚一个更新（≥ 1 ms，60 Hz 屏 4.2 ms）。这个量级比 176 起本仓所有被动判定的规范时刻口径已经容忍的误差小，不值得为它引入「更新」这个量。

### 证据（`189/`）

`taikoStrongFuzz.tmp.mts.txt` + `variant.diff.txt`：变体把子项判定推迟到下一次 `advance` 开头（比官方最坏情形还晚——官方被动 miss 晚一次更新、按键命中同刻——且在 4 / 16.7 / 33.3 ms 三种帧步长下推迟一整帧），其余不动。400 张随机 taiko 谱面（含大 / 小鼓卷、大音符、摇铃，HP 3 / 7 / 10，OD 3 / 7 / 10，四档演奏水平，是否 NF）× 3 种帧步长，共 2400 次对拍（其中 660 次演奏失败，鼓卷 tick 共 44247 个）：

- 总分、连击、最高连击、准确率、各判定计数、HP、是否失败：**0 处不同**；
- `failTimeMs` 不同的 60 次（2.5%），都是失败点落在末尾大鼓卷 tick 子项上，位移 4.5–57 ms（是整帧推迟的结果，官方实际是 ≥ 1 个更新）。

结论：顺序与时刻差改变不了任何分数 / 连击 / HP 状态，只可能让 `failTimeMs` 在极少数谱面上差一个更新；按票面 Brief 以 wontfix 结。

## 受影响面

- 所有 osu! 被动判定：现场游玩、看回放、autoplay / Cinema、`resimulateReplay`、seek 后重推。判定与入账顺序不变；可观察的差别只有窗口外滑条不再每帧重复发「循环音不响」（幂等）。
- 远端 e2e：176 / 180 / 181 用过的 30 个 spec（清单 `c-judge3/remote-list.txt`）。

## 范围外发现

1. 189 的「更新量化」口径：本仓对所有被动判定都按规范时刻入账、不模拟官方一次更新的粒度（176 / 181 的既有取舍），所以 taiko 鼓卷 tick 自己的被动 miss 也比官方早 0–1 个更新，这不是新问题，只影响 `failTimeMs` 的毫秒级读数，没有开票的价值。
2. `advance` 里转盘仍每帧逐个调 `advanceSpinner`（`OsuRuleset.ts` 的 `passivePass` 转盘循环，非扫除分支）：判完之后要推阻尼与循环音，数量少（一局十来个），30 分钟谱下读数里已看不出；若以后转盘多的谱面要压，可给判完且阻尼收敛的转盘退役。
并入 9e001d76 后 npm run check：9781/9781，退出 0（同一份尾 20 行）。
