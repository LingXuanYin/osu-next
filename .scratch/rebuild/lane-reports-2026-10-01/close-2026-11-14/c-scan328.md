# 328 taiko、mania 被动判定改用游标扫描

段：c-scan328。票：`.scratch/rebuild/issues/328-taiko-mania-passive-scan-cursor.md`（Status 未改，未新开票文件）。
分支：`impl/c-scan328`。代码提交：`b38c367e0`（实现、夹具、等价性单测）、`3586bc3ec`（NR 短长条用例）、`cb3775e59`（装载时升序检查）、`de434be2f`（taiko 单测补一条不依赖循环体的断言，见第 3、4 节）。交付前集成分支已前进到 `3646bc61f`（票 325、329 的提交），已并入，合并提交为 `3c6cdb37f`。门禁在 `3c6cdb37f` 上跑（r3）；check 在 `de434be2f` 上跑，这是当前 HEAD 的代码提交。未推送。
`cb3775e59` 与 `3c6cdb37f` 之间，`src/modes/taiko`、`src/modes/mania`、夹具与单测没有改动（已核对），所以第 4 至 6 节的红灯、哈希与基准直接适用于 `3c6cdb37f`。`3c6cdb37f` 之后的代码改动只有 `de434be2f`：taiko 单测文件新增 32 行（一个辅助函数和两处调用），生产代码没有改。门禁的 spec 与生产代码都没有变，所以 r3 的结果仍然适用于当前 HEAD。`tools/check-tracker.mjs` 读的是 `.scratch/rebuild/issues`，报告提交不碰那里，已在 `3c6cdb37f` 上单独重跑一次（退出 0）。之后的报告与证据提交只动 `.scratch`。

## 结论

- taiko、mania 的 `passivePass` 改为「前缀游标 + 上界 + 鼓卷 tick 游标」。seek、装载、释放时游标归零。装载时检查物件表是否升序，以及是否有结束早于开始的转盘、鼓卷或长条；不满足则退回整表扫。
- 判定不变。等价性单测的参考实现是同一循环体逐个扫全表，比较完整状态（计分与 hitEvents、HP、每个物件的判定与各个时刻，mania 另含判定栈），全部通过。78 个场景的状态哈希与基线逐行相同。
- 被动扫描的工作量与谱长无关：每次推进扫描约 5 个物件，各 180 秒窗口持平。单次推进耗时（每个配置单独进程，三次计时取中位数；改后的数字偏高，量级可信，见第 6 节）：taiko 5 分钟 13.3 → 0.28 µs，15 分钟 247.9 → 0.49 µs；mania 5 分钟 4.5 → 0.15 µs，15 分钟 17.6 → 0.15 µs。
- 残留不在本票：taiko 按键路径（`applyInput`）有整表循环，每次按键耗时随谱长增长（11.8 → 39.4 µs），列为范围外发现 3。
- 范围外三条，见第 8 节。

## 1. 票面核对

- 循环位置与票面一致。基线（`<pruned>`）中 taiko `passivePass` 在 `src/modes/taiko/TaikoRuleset.ts:489–534`，mania 在 `src/modes/mania/ManiaRuleset.ts:583–617`。
- 上界取最大窗口 `miss`，taiko 不取 `ok`。强击二击的过期时刻 `firstHitTimeMs + 30` 可以早于物件开始时刻，因为 `firstHitTimeMs` 落在 `[开始 − miss, 开始 + miss]` 内。代码注释里写明了这一点。
- 点击的判定条件是 `t − 开始 > meh`：`canBeHitMania` 用 `windows.meh`（`src/modes/mania/hitWindows.ts:101–102`）。长条尾的判定窗口乘 1.5（`src/modes/mania/ManiaRuleset.ts:79`）。
- 官方对照（`pinned-b11b274d`，摘录见 `c-scan328/official-excerpts.txt`）：`osu.Game/Rulesets/Scoring/HitWindows.cs:109` 的 `CanBeHit` 为 `timeOffset <= WindowFor(LowestSuccessfulHitResult())`；mania NR 的尾判定为 `ManiaModNoRelease.cs:64–69`。

## 2. 实现要点

taiko（`src/modes/taiko/TaikoRuleset.ts`）
- `passiveScanFrom`：`objects` 里 `isFullyResolved` 的前缀长度，只往后走。
- 上界 `reach = t + windows.miss`，`obj.time > reach` 即 break。
- 鼓卷 tick：`tickScanFrom`（按物件下标）记已判定前缀，`firstUnjudgedTick` 只往后走。tick 循环在 `tick.time >= t` 时 break，因为到期要求 `t − tick.time > hitWindowMs ≥ 0`。这个 break 依赖两条前提：tick 按时间升序，且 `hitWindowMs > 0`。两条都由转换保证：`src/modes/taiko/convert.ts:269、272` 逐个 `t += tickSpacing` 生成，只在 `tickSpacing > 0` 时生成，`hitWindowMs = tickSpacing / 2`。非测试代码里生成 tick 的只有这一处（`TaikoRuleset.ts:337` 只是拷贝）。装载时的升序检查只看物件表，不看 tick。整表扫回退也走同一个 break，所以这两条前提对两条路径都要成立。
- `passiveScanNeedsFullScan(objects)`（装载时算出为 `passiveFullScan`）：表不按开始时刻升序，或有非命中物件的结束早于开始，则整表扫。
- 循环体抽成 `passiveObject(obj, t, tickFrom)`，判定逻辑逐字不变。

mania（`src/modes/mania/ManiaRuleset.ts`）
- `passiveScanFrom`：`passiveSettled` 的前缀（点击已判，或长条头和尾都已判）。
- 上界 `reach = t + max(windows.miss, tailWindows.miss)`，比较量为 `tap ? time : headTime`。
- `passiveScanNeedsFullScan`：比较量不升序，或长条尾早于头，则整表扫。
- 循环体抽成 `passiveObject(o, t)`，原来的 `continue` 改为 `return`，同义。

归零：`loadBeatmap`、`seekTo`（在它内部的 advance 之前）、`dispose`。`objects` 的替换只在 `loadBeatmap` 与 `dispose`，撤销判定只在 `seekTo`（`popAbove` 的调用：taiko 在 `TaikoRuleset.ts:1084`，mania 在 `ManiaRuleset.ts:1190`，行号为 `cb3775e59`）。

升序检查：本地抽查 48 次 taiko 装载（8 个种子 × 6 组 mods）和 128 次 mania 装载（4 个种子 × 4 列数 × 8 组 mods），全部升序（`c-scan328/diag-cover.txt`）。转换目前输出升序，但这一点不靠转换保证，所以装载时检查。检查只会把表交给整表扫（参考实现），不会改变结果。

## 3. 等价性测试

- 新增 `src/modes/taiko/TaikoRuleset.passiveScan.test.mts` 和 `src/modes/mania/ManiaRuleset.passiveScan.test.mts`。夹具 `src/modes/passiveScanFixture.mts`（合成谱与玩家输入模型，确定性随机，含鼓卷、转盘、长条、同时多列与重叠）。
- 参考实现：同一个 ruleset 实例上，把 `passivePass` 换成对全部物件逐个调用 `passiveObject`，不跳前缀、不设上界，tick 从 0 扫。循环体是同一份，检验的是迭代范围本身。
- 每个检查点比较完整状态。计分（`getScoreState()`）含 hitEvents、`health`、`hasFailed`、`failTimeMs`，再加每个物件的判定与各个 `*AtMs`；mania 另比较列上的物件与判定栈。
- 覆盖：
  - taiko 主用例：3 个种子 × 4 组 mods（无、SW、RX、RD）× 5 种推进（60 fps、7 ms、1 ms、大跨度前跳 1500 ms、回跳后再前进）。
  - taiko 畸形转盘：手工改写解析结果（结束早于开始），断言走回退且结果相同。
  - mania 主用例：2 个种子 × 4 列与 7 列 × 7 组 mods（无、NR、HO、IN、RD、MR、HO+NR）× 5 种推进。
  - mania 短长条 NR：3 个种子 × 4/7 列 × NR、HO+NR × 5 种推进。长条短于 meh 窗（OD 8 时 127.5 ms）。
  - mania 长条尾早于头：手工改写，断言走回退。
  - 装载判据的单测：升序与否、转盘或长条结束的早晚（两个文件各一条）。
- 每个主用例都断言游标确实前进过，否则用例测不到游标。
- 另有一条不依赖循环体的断言（`watchExpiredTicks`，taiko 的主用例和回退用例都用）：每次 `advance(t)` 之后，过了判定窗的鼓卷 tick 都已判定。参考实现与游标共用循环体，只比对两边会漏掉 tick 循环写早的缺陷，这条是为它加的（见第 4 节第 7 条）。
- 存量断言的截断：主用例中 mania 有 4/140 次运行以第 8 节第 1 条的存量断言结束（都是 NR + 大跨度前跳），比较只到抛出为止，两边在同一步抛出同样的消息。taiko 主用例 0/60，NR 短长条 0/60。

## 4. 红灯

人为缺陷在临时分支上提交，跑对应单测文件，用后删除分支。没有 stash，也没有在工作树里改了再还原。结果在 `c-scan328/red-summary.txt`，脚本是 `c-scan328/mutate.mjs` 与 `c-scan328/mutate-tick.mjs`。第 7 条的结果与脚本见下。

| 缺陷 | 位置 | 结果 |
|---|---|---|
| taiko 上界去掉最大窗口（`reach = t`） | `TaikoRuleset.ts` passivePass | 红：taiko 主用例（1 项） |
| taiko seek 不归零两个游标 | `TaikoRuleset.ts` seekTo | 红：taiko 主用例（1 项） |
| taiko seek 只漏掉 tick 游标的归零 | `TaikoRuleset.ts` seekTo | 红：taiko 主用例（1 项） |
| taiko `firstUnjudgedTick` 游标多跳一格 | `TaikoRuleset.ts` firstUnjudgedTick | 红：taiko 主用例（1 项） |
| mania seek 不归零游标 | `ManiaRuleset.ts` seekTo | 红：mania 主用例与 NR 短长条用例（2 项） |
| mania 上界收到 `t − meh`（晚端窗口） | `ManiaRuleset.ts` passivePass | 红：NR 短长条用例（1 项）。第一版测试 4/4 绿，没抓到，补 NR 短长条用例后红 |
| taiko tick 循环的 break 写早（`tick.time >= t − 500`） | `TaikoRuleset.ts` passiveObject | 红：主用例与回退用例各 1 项，都是 `watchExpiredTicks` 的断言。第一版测试 3/3 绿，没抓到，补断言后红 |

第六条的说明：第一版用例的长条最短 120 ms，长于 meh 窗，NR 下「头到尾之前就做尾判定」的路径从未触发，所以这个缺陷测不出来。补上 `shortHolds` 选项（默认关，默认生成的谱与哈希不变）和对应用例后，缺陷被抓到。

第七条的说明：参考实现和游标共用 tick 循环，循环写早时两边一起错，只比对两边看不出来。补 `watchExpiredTicks`（每次 `advance` 之后，过了判定窗的 tick 都要已判定，这条规则不看循环体）后，主用例在第一个谱（60 fps，种子 1）推进到 1533 ms 时就红，回退用例在 5050 ms 红。缺陷脚本 `c-scan328/mutate-break.mjs`（在 `de434be2f` 上做临时分支，用后删除），结果 `c-scan328/red-tick-break-early.txt`；同一测试文件在 `de434be2f` 上 3/3 绿（`c-scan328/green-tick-oracle.txt`）。

基线树（`<pruned>` 的快照）上的 4 项测试也都红，但原因是 harness 调用了 `passiveObject`，基线没有这个钩子，不是行为红。行为红灯以上表为准。

## 5. 与改前一致

- `dump.mts` 的 78 个场景（taiko、mania 的各种推进与 mods），完整状态的 sha1 在基线与 `cb3775e59` 上逐行相同（`c-scan328/dump-compare.txt`）。taiko、mania 的代码与 `3c6cdb37f` 相同。
- 其中 1 个场景（mania 种子 1、5 列、大跨度前跳、NR）两边都在第 147 步抛出同一条存量断言，也逐行一致。

## 6. 性能

同一台机器，Node 24.14.0，每个配置单独进程（`c-scan328/bench-solo-*.jsonl`；改后那棵树是 `cb3775e59`，它的 taiko、mania 代码与 `3c6cdb37f` 相同）。计时只算 `advance`，不算 `applyInput`。末态哈希基线与改后相同。

| 谱 | 物件 | 推进次数 | 改前 µs/次 | 改后 µs/次 | 倍数 | 改前 首/末 180 s（ms） | 改后 首/末 180 s（ms） |
|---|---|---|---|---|---|---|---|
| taiko 5 分钟 | 1539 | 18001 | 13.29 | 0.28 | 47× | 159.0 / 128.2 | 3.2 / 2.8 |
| taiko 15 分钟 | 4619 | 54001 | 247.88 | 0.49 | 506× | 2833 / 2799.2 | 5.2 / 14.6 |
| mania 5 分钟 | 1527 | 18001 | 4.48 | 0.15 | 30× | 53.2 / 42.9 | 1.6 / 1.5 |
| mania 15 分钟 | 4536 | 54001 | 17.55 | 0.15 | 117× | 240.6 / 161.2 | 1.7 / 1.5 |

- 同一进程里连续跑的 bench（`bench-shared-*.jsonl`，`bench-shared-after` 是装载检查加入之前的 `3586bc3e`）数值更高，两棵树都是。比例相近，主表不用它。
- 主表每个配置是同一进程三次计时的中位数。taiko 15 分钟的改后数字（0.49 µs/次，末 180 秒 14.6 ms）因此偏高。三次分开看（`c-scan328/bench-taiko15-runs-p1.txt` 到 `-p3.txt`，三个独立进程，打印每次运行的脚本是 `bench-solo-runs.mts.txt`）：每个进程的第一次运行最快，单次 0.37–0.40 µs/次，首窗 5.4–5.9 ms，末窗 3.3–3.5 ms，与分窗诊断（`diag-window.txt`，同段 0.30–0.33 µs/次）一致。同一进程里第二、三次整段都慢，单次 0.77–0.83 和 1.28–2.17 µs/次，末窗 12.7–23.1 ms。慢在整段里，不只在末窗；三次跑的是同一个推进循环（步长固定，推进 54001 次）。我猜是同一进程里前面的运行留下的堆或 JIT 状态，没有验证。改前的数字也是同样测法，同样可能偏高，所以 47× 到 506× 只读量级，不读精确倍数。
- 残留的按键成本见第 8 节第 3 条。

## 7. 测试与门禁

- `npm run check`（`de434be2f`，最后一个代码提交）：退出 0。svelte-check 0 错误、0 警告。单测 9691 个，9690 通过，1 个跳过：`src/difficulty/osu/calculator.test.mts` 里要联网下载真实谱面的用例，默认跳过，存量。`test:tools` 9/9（`c-scan328/check-summary.txt`）。`de434be2f` 之后的提交（证据与报告）只动 `.scratch`。在 `d43b7ed37` 上，check 脚本里的工具步骤（`check-style-blocks`、`check-tracker`、两次 `check-floating-promises`、三个 `tsc` 项目、`test:tools`）重跑，全部退出 0；svelte-check 与单测没有在 `d43b7ed37` 上重跑，源码与 `de434be2f` 相同。
- 同一套检查在 `3c6cdb37f`（并入集成分支之后）上也是退出 0、9691 个用例、9690 通过（`c-scan328/check-summary-cb8f228cf.txt`）；更早的 `cb3775e59` 上是 9665 个，同样全过（`c-scan328/check-summary-0fb67a1d3.txt`）。
- 集成分支之后又前进到 `055a250c5`：相对 `3646bc61f` 改了 60 个文件，`src/` 下 6 个（`src/modes/osu/OsuPlayfieldRenderer*` 与 `src/modes/shared/visibilityHook.ts`），没有 taiko、mania、判定或谱面文件。本分支只并过一次（`3646bc61f`），没有再并它，所以本分支不含 `055a250c5`。
- 聚焦单测：文件名匹配 taiko、mania、replay、resimul、hold、judgement、passive 的 177 个文件，1691 个用例全部通过（提交 `cb3775e59`，`c-scan328/focused-summary.txt`；`3c6cdb37f` 的全量单测已包含这些文件）。
- 远端 GPU 门禁：标签 `c-scan328-spec-r3`，提交 `3c6cdb37f`（并入集成分支之后），清单 29 个文件（`c-scan328/manifest-328.txt`），147 个用例，unexpected 0、flaky 0、skipped 0，退出码 0（`c-scan328/gate-summary.txt`）。同一清单在 `cb3775e59` 上的 r2 也是 147 个全过（`c-scan328/gate-summary-r2-0fb67a1d3.txt`）。
- 未改 `.svelte` 或 CSS，没有截图与 impeccable 检查。全仓 e2e 由 leader 跑。

## 8. 范围外发现

行号的版本：标 `cb3775e59` 的与 HEAD 相同（之后 taiko、mania 的生产代码没有改动，只有 taiko 测试文件加了一条断言）；标 `<pruned>` 的是基线，括号里给 HEAD 的行号。

1. mania NR 单调性断言崩溃（存量，基线树可复现，行号为 `<pruned>`，HEAD 行号见括号）。
   - 抛出：`src/modes/judgementStack.ts:88`（两棵树相同）；入栈：`src/modes/mania/ManiaRuleset.ts:1098`（HEAD `:1147`）。调用路径（`c-scan328/nr-throw-stack.txt`，行号为基线）：`applyInput`（`:620`，HEAD `:669`）→ `applyInputNow`（`:628` 调 `sweepPassiveBefore`，HEAD `:677`）→ `sweepPassiveBefore`（`:580` 调 `batch.flush`，HEAD `:606`）→ `PassiveJudgementBatch.flush`（`src/scoring/healthProcessor.ts:85`，两棵树相同）→ `applyAndTrackNow`。
   - 复现：mania 种子 1、5 列、大跨度前跳（每 7 步前跳 1234 ms）、NR，第 147 步抛 `judgedAtMs=27761`，早于栈顶的 `27779`。
   - 入栈时刻：`judgeTailAndBody` 用 `deliveryKeyMs(tailTime + rawOffset)`（`ManiaRuleset.ts:797`，HEAD `:847`）。NR 分支传 `rawOffset = 0`（`ManiaRuleset.ts:608`，HEAD `:658`），即名义尾时刻。我猜撞单调性的就是这条路径，没有验证栈顶那条是哪个判定入的。
   - 官方依据：`ManiaModNoRelease.cs:64–69` 的尾判定在逐帧的 `CheckForResult` 里按当前偏移判 `IsHolding && timeOffset >= 0`，没有时间戳单调性的约束。在官方 `osu.Game`、`osu.Game.Rulesets.Mania`、`osu.Game.Rulesets.Taiko` 下 `git grep -i monotonic` 无命中。
   - 本票未改动这一行为。
2. taiko `isComplete()` 每次 O(N)，在 FL 模式下每帧调用。
   - 实现：`src/modes/taiko/TaikoRuleset.ts:707–709`（`cb3775e59`），即 `this.objects.every(isFullyResolved)`。
   - 每帧调用点：`src/modes/taiko/TaikoPlayfieldRenderer.ts:1338`，在 `updateFlashlight` 里。没有 FL 层时该函数直接返回，所以只在 FL 模式下每帧付这个代价。
   - 官方依据：`osu.Game/Rulesets/Scoring/JudgementProcessor.cs:206–210`，`hasCompleted` 由计数 `JudgedHits == MaxHits` 更新，是 O(1)。
   - mania 的 `isComplete()`（`ManiaRuleset.ts:1272`，`judgedCount >= totalCount`）是 O(1)，不属于此条。
   - 本票未改动。
3. taiko 按键路径的整表循环（不属于被动扫描，本票不改）。
   - `TaikoRuleset.ts`（`cb3775e59`）`applyInput` 里：`:604`（释放）、`:631`（大音符第二击）、`:641`（摇铃）、`:650`（鼓卷 tick）、`:664`（同一时刻的重复处理检查）、`:668`（普通咚、咔的目标查找）各遍历整表；`:799` 每次鼓击构造 `this.objects.map(...)` 再交给 `getMostValidObjectIndex`（列表见 `c-scan328/applyinput-loops.txt`）。
   - 测量（`c-scan328/diag-scale.txt`，同一进程，只测按键）：5 分钟 11.75 µs/次，15 分钟 39.39 µs/次，随物件数增长。
   - 官方依据：按键交给存活的 drawable 处理（`osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableHit.cs:130` 的 `OnPressed`），判定的容器是 `ScrollingHitObjectContainer`（`osu.Game.Rulesets.Taiko/UI/TaikoPlayfield.cs:39`）。
   - 修法是按按键时刻做局部查找。这需要另开票，由 leader 定。

## 9. ManiaRuleset.ts:1178 是否热

不热。基线行 1178 是 `recomputeHoldingState`（基线 1167）里的 `for (const o of this.objects)` 循环。它唯一的非注释调用点是 `seekTo`（基线 1151）。非测试代码里 `seekTo` 经 `performSeek`（`src/screens/gameplaySeek.ts:127`）从 `Gameplay.svelte` 的 `requestSeek()` 调用，入口是进度条与键盘 seek（`Gameplay.svelte:1791`、`:2288`；没有逐个核对这两处是否都是用户操作）。推进路径（advance、advanceNow、applyInput）不调用它。证据：`c-scan328/not-hot-recompute-holding.txt`。

## 10. 受影响面

- 代码：`TaikoRuleset`（passivePass、passiveObject、firstUnjudgedTick、passiveScanNeedsFullScan、loadBeatmap、seekTo、dispose）；`ManiaRuleset`（passivePass、passiveObject、passiveScanNeedsFullScan、loadBeatmap、seekTo、dispose）。`isComplete`、`applyInput` 与其它方法未改。
- 单测：新增 `src/modes/taiko/TaikoRuleset.passiveScan.test.mts`（含 `watchExpiredTicks`，`de434be2f` 加入）、`src/modes/mania/ManiaRuleset.passiveScan.test.mts`，夹具 `src/modes/passiveScanFixture.mts`。
- 聚焦单测 177 个文件，`npm run check` 全仓（见第 7 节）。
- 门禁 29 个 spec（清单见 `c-scan328/manifest-328.txt`）：gameplay-four-modes；taiko 18b、18d、18g、39j；mania 20b（两个）、20c、20d、20f、20h、20i、20j、218、22d、22k、302、48h；24c（三个）、24e（两个）、25d、27-2、27-3（两个）、27-3d、48l。全仓 e2e 由 leader 跑。

## 证据目录 `c-scan328/`

| 文件 | 内容 |
|---|---|
| `bench-solo-base.jsonl`、`bench-solo-final.jsonl` | 主表的基准输出（第 6 节） |
| `bench-shared-before.jsonl`、`bench-shared-after.jsonl` | 同进程连续跑的基准（第 6 节） |
| `diag-scale.txt`、`diag-window.txt`、`diag-cover.txt` | 按键成本与被动扫描调用数、分窗、物件种类与升序抽查、THROW 计数 |
| `dump-before.txt`、`dump-final.txt`、`dump-compare.txt` | 78 个场景的哈希对照（第 5 节） |
| `red-summary.txt`、`mutate.mjs`、`mutate-tick.mjs` | 红灯结果与生成缺陷的脚本（第 4 节） |
| `new-tests-summary.txt` | 新增单测的通过项 |
| `check-summary.txt`（`de434be2f`）、`check-summary-cb8f228cf.txt`、`check-summary-0fb67a1d3.txt`、`focused-summary.txt`、`focused-files.txt` | `npm run check` 与聚焦单测的汇总（第 7 节） |
| `red-tick-break-early.txt`、`green-tick-oracle.txt`、`mutate-break.mjs` | 第 4 节第 7 条：tick 循环写早的红灯与绿灯结果，缺陷脚本 |
| `bench-taiko15-runs-p1.txt`、`bench-taiko15-runs-p2.txt`、`bench-taiko15-runs-p3.txt`、`bench-solo-runs.mts.txt` | 第 6 节：taiko 15 分钟三个独立进程的逐次计时，以及打印每次运行的脚本 |
| `dump.mts.txt`、`bench.mts.txt`、`bench-solo.mts.txt`、`diag-scale.mts.txt`、`diag-window.mts.txt`、`diag-cover.mts.txt`、`diag-nr.mts.txt`、`diag-crash.mts.txt` | 第 5、6、8 节引用的 harness 副本。后缀改成 `.txt` 以免被检查，运行前改回 `.mts`，用 `OW_SRC`（worktree 的 `src` 绝对路径）和 `OW_FIXTURE`（`passiveScanFixture.mts` 的绝对路径）两个环境变量指定，参数见每个文件头 |
| `gate-summary.txt`（`3c6cdb37f`）、`gate-summary-r2-0fb67a1d3.txt`、`manifest-328.txt` | 远端门禁的结果与清单（第 7、10 节） |
| `nr-throw-stack.txt` | 第 8 节第 1 条的调用栈 |
| `not-hot-recompute-holding.txt` | 第 9 节的热点核对 |
| `applyinput-loops.txt` | 第 8 节第 3 条的循环位置 |
| `official-excerpts.txt` | 官方源码摘录（第 1、8 节） |
