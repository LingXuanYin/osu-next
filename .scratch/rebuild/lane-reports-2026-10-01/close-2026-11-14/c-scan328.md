# 328 taiko、mania 被动判定改用游标扫描

段：c-scan328。票：`.scratch/rebuild/issues/328-taiko-mania-passive-scan-cursor.md`（Status 未改，未新开票文件）。
分支：`impl/c-scan328`，基于集成分支 `rebuild/lanes-2026-10-01` 的 `<pruned>`（交付前核对：集成分支仍是 `<pruned>`，已是本分支祖先，无需再并）。
提交：`b38c367e0`（实现、夹具、等价性单测）、`3586bc3ec`（补 NR 短长条用例，见第 4 节）。未推送。证据目录：`c-scan328/`（同名子目录）。

## 结论

- taiko 与 mania 的 `passivePass` 不再每次整表扫：前缀游标跳过已完全判定的物件，只扫开始时刻不晚于「当前时刻 + 最大窗口」的物件；鼓卷 tick 从第一个未判定的 tick 起扫。seek、装载、释放时游标归零。
- 判定与计分不变。等价性单测（参考实现是同一循环体逐个扫全表）全部通过；78 个场景的完整状态哈希，改前改后逐行相同。
- 性能（Node 直跑 ruleset，同机顺序对照）：15 分钟图每次推进 taiko 253 µs → 2.18 µs，mania 88 µs → 0.59 µs。mania 改后与谱面长度无关。
- 范围外两条：mania NR 单调性断言崩溃（基线可复现，存量）；taiko `isComplete()` 在 FL 模式下每帧 O(N)。见第 8 节。

## 1. 票面核对

- 两处循环位置与票面一致：基线 `src/modes/taiko/TaikoRuleset.ts:489–534`，`src/modes/mania/ManiaRuleset.ts:583–617`。
- 上界取最大窗口 `miss`，不取 `ok`（taiko）。强击二击的过期时刻 `firstHitTimeMs + 30` 可以早于物件开始时刻，因为 `firstHitTimeMs` 落在 `[开始 − miss, 开始 + miss]` 内；代码注释里写明了这一点。
- 官方对照（`pinned-b11b274d`，摘录见 `c-scan328/official-excerpts.txt`）：`osu.Game/Rulesets/Scoring/HitWindows.cs:109` 的 `CanBeHit` 是 `timeOffset <= WindowFor(LowestSuccessfulHitResult())`；`ManiaModNoRelease.cs:64–69` 的尾判定是 `IsHolding && timeOffset >= 0` 时给 Perfect，与 mania NR 分支一致。

## 2. 实现要点

taiko（`src/modes/taiko/TaikoRuleset.ts`）
- `passiveScanFrom`：`objects` 里 `isFullyResolved` 的前缀长度，只往后走。
- 上界 `reach = t + windows.miss`，`obj.time > reach` 即 break。
- 鼓卷 tick：`tickScanFrom`（按物件下标）记已判定前缀，`firstUnjudgedTick` 只往后走；tick 循环在 `tick.time >= t` 时 break（到期要求 `t − tick.time > hitWindowMs ≥ 0`，所以之后的 tick 都不到期）。
- `passiveFullScan`：任一非 hit 物件 `endTime < time` 时退回整表扫（这种谱里结束可能先于开始到期，前缀与上界的论证不成立）。装载时算好。
- 循环体抽成 `passiveObject(obj, t, tickFrom)`，判定逻辑逐字不变。

mania（`src/modes/mania/ManiaRuleset.ts`）
- `passiveScanFrom`：`passiveSettled` 的前缀（tap 已判，或 hold 的头和尾都已判）。
- 上界 `reach = t + max(windows.miss, tailWindows.miss)`，比较量为 `tap ? time : headTime`。
- `passiveFullScan`：任一 hold 的 `tailTime < headTime` 时整表扫。
- 循环体抽成 `passiveObject(o, t)`，原来的 `continue` 改为 `return`，同义。

归零：`loadBeatmap`、`seekTo`（在它内部的 advance 之前）、`dispose`。

## 3. 等价性测试

- 新增：`src/modes/taiko/TaikoRuleset.passiveScan.test.mts`、`src/modes/mania/ManiaRuleset.passiveScan.test.mts`。夹具：`src/modes/passiveScanFixture.mts`（合成谱与玩家输入模型，确定性随机；含鼓卷、转盘、长条、同时多列、重叠）。
- 参考实现：同一个 ruleset 实例上，把 `passivePass` 换成对全部物件逐个调用 `passiveObject`（不跳前缀、不设上界，tick 从 0 扫）。循环体是同一份，检验的是迭代范围本身。
- 每个检查点比较完整状态：计分（含 hitEvents）、每个物件的判定与各个 `*AtMs`；mania 另比较列上的物件与判定栈。
- 覆盖：
  - taiko 主用例：3 个种子 × 4 组 mods（无、SW、RX、RD）× 5 种推进（60 fps、7 ms 步长、1 ms 步长、大跨度前跳 1500 ms、回跳后再前进）。
  - taiko 畸形转盘：手工改写解析结果（转盘结束早于开始），断言走回退且结果相同。
  - mania 主用例：2 个种子 × 4 列与 7 列 × 7 组 mods（无、NR、HO、IN、RD、MR、HO+NR）× 5 种推进。
  - mania 短长条 NR：3 个种子 × 4/7 列 × NR、HO+NR × 5 种推进；长条短于 meh 窗（OD 8 时 127.5 ms）。
  - mania 长条尾早于头：手工改写，断言走回退。
- 每个主用例都断言游标确实前进过，否则用例测不到游标。

## 4. 红灯

人为缺陷，各自在临时分支上提交、跑单测、删除分支；没有 stash，也没有在工作树里改了再还原。

| 缺陷 | 位置 | 结果 |
|---|---|---|
| taiko 上界去掉最大窗口（`reach = t`） | `TaikoRuleset.ts` passivePass | 红：taiko 主用例（1 项） |
| taiko seek 不归零游标 | `TaikoRuleset.ts` seekTo | 红：taiko 主用例（1 项） |
| mania seek 不归零游标 | `ManiaRuleset.ts` seekTo | 红：mania 主用例（1 项） |
| mania 上界收到 `t − meh`（晚端窗口） | `ManiaRuleset.ts` passivePass | 第一版测试 4/4 绿，没抓到；补「NR 短长条」用例后红（1 项） |

第四条说明：第一版用例的长条最短 120 ms，长于 meh 窗，NR 下「头到尾之前就做尾判定」的路径从未触发，所以这个缺陷测不出来。补上 `shortHolds` 选项（默认关，默认生成的谱与哈希不变）和对应用例后，缺陷被抓到。

基线树（改前的 git 快照）上的 4 项测试也都红，但原因是 harness 调用了 `passiveObject`，基线没有这个钩子，不是行为红。行为红灯以上表为准。

## 5. 与改前的一致性

- `dump.mts` 的 78 个场景（taiko、mania 的各种推进与 mods），完整状态 sha1 改前（基线树）与最终提交逐行相同（`c-scan328/dump-compare.txt`）。
- 其中 1 个场景两边都抛出同一条存量断言（见第 8 节第 1 条），也逐行一致。

## 6. 性能

同一台机器，Node 24.14.0，先基线后改后顺序跑（`bench.mts`，每次推进的中位数与 180 秒累计耗时）。末态哈希四组都相同。

| 谱 | 物件 | 推进次数 | 改前 µs/次 | 改后 µs/次 | 倍数 | 改前 180 秒（首/末，ms） | 改后 180 秒（首/末，ms） |
|---|---|---|---|---|---|---|---|
| taiko 5 分钟 | 1539 | 18001 | 13.20 | 0.26 | 51× | 156.3 / 129.9 | 2.9 / 3.0 |
| taiko 15 分钟 | 4619 | 54001 | 253.22 | 2.18 | 116× | 3043.5 / 2664.4 | 17.7 / 23.8 |
| mania 5 分钟 | 1527 | 18001 | 22.67 | 0.69 | 33× | 272.5 / 214.8 | 7.3 / 7.5 |
| mania 15 分钟 | 4536 | 54001 | 88.09 | 0.59 | 149× | 1074.8 / 897.1 | 6.0 / 6.1 |

- 改后 taiko 15 分钟仍比 5 分钟高（2.18 对 0.26 µs）。没深挖；我猜是长转盘或鼓卷压住了游标，窗口内的物件数随谱面密度增长。没查。
- 这是 Node 直跑 ruleset 的计时，不是 Chromium 读数，不涉及工作机浏览器的快慢档。

## 7. 测试与门禁

- `npm run check`（提交 `3586bc3ec`）：退出 0。
  - 单测 9663 个：9662 通过，1 个跳过。跳过的是 `src/difficulty/osu/calculator.test.mts` 里要联网下载真实谱面的用例，默认跳过，存量。
  - `test:tools` 9/9 通过。
  - svelte-check：0 错误，0 警告。tsc 三份配置通过。
- 聚焦单测：文件名匹配 taiko、mania、replay、resimul、hold、judgement、passive 的 177 个文件，1689 个用例全部通过（`focused-summary.txt`、`focused-files.txt`）。
- 远端 GPU 门禁：见第 9 节。
- 未改 `.svelte` 或 CSS，未做截图与 impeccable 检查。

## 8. 范围外发现

1. mania NR 单调性断言崩溃（存量，基线树可复现）。
   - 抛出：`src/modes/judgementStack.ts:88`；入栈：`src/modes/mania/ManiaRuleset.ts:1098`（基线行号）。
   - 路径（`c-scan328/nr-throw-stack.txt`）：`applyInput` → `sweepPassiveBefore`（`ManiaRuleset.ts:580`）→ `PassiveJudgementBatch.flush`（`src/scoring/healthProcessor.ts:85`）→ `applyAndTrackNow`。
   - 复现：mania 种子 1、5 列、大跨度前跳（每 7 步前跳 1234 ms）、NR，在第 147 步抛 `judgedAtMs=27761` 早于栈顶 `27779`。dump 中唯一的一条 THROW。
   - 入栈时刻：`judgeTailAndBody` 用 `deliveryKeyMs(tailTime + rawOffset)` 作为 `judgedAtMs`（基线 `ManiaRuleset.ts:797`，先校验 `checkMonotonic`）。NR 分支在 `ManiaRuleset.ts:608`（基线）传 rawOffset = 0，也就是名义尾时刻。我猜撞单调性的就是这条路径，即名义尾时刻晚于、或早于栈顶的判定；没有逐条验证栈顶那条是谁入的。
   - 官方依据：`ManiaModNoRelease.cs:64–69` 的尾判定在逐帧的 `CheckForResult` 里，用当前偏移判 `IsHolding && timeOffset >= 0`，没有时间戳单调性的约束；在官方 `osu.Game`、`osu.Game.Rulesets.Mania`、`osu.Game.Rulesets.Taiko` 下 `git grep -i monotonic` 无命中。
   - 本票未改动这一行为，基线与改后同样抛出。
2. taiko `isComplete()` 每次 O(N)。
   - 实现：`src/modes/taiko/TaikoRuleset.ts:647–649`（`this.objects.every(isFullyResolved)`）。
   - 每帧调用点：`src/modes/taiko/TaikoPlayfieldRenderer.ts:1338`，在 `updateFlashlight` 里；没有 FL 层时该函数直接返回，所以影响只在 FL 模式。
   - 官方依据：`osu.Game/Rulesets/Scoring/JudgementProcessor.cs:206–210` 用计数器 `JudgedHits == MaxHits` 在 `Update()` 里更新 `hasCompleted`，是 O(1)。
   - mania 的 `isComplete()`（`ManiaRuleset.ts:1222`，`judgedCount >= totalCount`）是 O(1)，不属于此条。
   - 本票未改动。

## 9. 远端 GPU 门禁

- 清单：29 行，见 `c-scan328/manifest-328.txt`。覆盖 gameplay-four-modes、taiko 18b/18d/18g、mania 20b（两个）、20c、20d、20f、20h、20i、20j、218、22d、22k、24c（三个）、24e（两个）、25d、27-2、27-3（两个）、27-3d、302、39j、48h、48l，共 29 个文件。
- 标签 `c-scan328-spec-r1`，提交 `3586bc3ec`，结果在工作机 `gate/` 下同名日志。
- 结果：3 块全部通过，共 147 个用例，unexpected 0、flaky 0、skipped 0，退出码 0（`c-scan328/gate-summary.txt`）。块 1 为 50 个（12.7 分钟），块 2 为 41 个（8.7 分钟），块 3 为 56 个（18.2 分钟）。

## 10. `ManiaRuleset.ts:1178` 是否热

不热。基线行 1178 是 `recomputeHoldingState`（基线 1167）里的 `for (const o of this.objects)` 循环。它唯一的非注释调用点是 `seekTo`（基线 1151）。非测试代码里 `seekTo` 经 `performSeek`（`src/screens/gameplaySeek.ts:127`）从 `Gameplay.svelte` 的 `requestSeek()` 调用，入口是进度条与键盘 seek（`Gameplay.svelte:1791`、`:2288`；没有逐个核对这两处是不是用户操作）。推进路径（advance、advanceNow、applyInput）不调用它。证据：`c-scan328/not-hot-recompute-holding.txt`。

## 11. 受影响面

- 代码：`TaikoRuleset`（passivePass、passiveObject、firstUnjudgedTick、loadBeatmap、seekTo、dispose）；`ManiaRuleset`（passivePass、passiveObject、loadBeatmap、seekTo、dispose）。`isComplete` 与其它方法未改。
- 测试：新增两个单测文件与夹具；聚焦单测与 `npm run check` 全仓（见第 7 节）；远端门禁 29 行（见第 9 节）。全仓 e2e 由 leader 跑。

## 证据目录 `c-scan328/`

| 文件 | 内容 |
|---|---|
| `bench-before.jsonl`、`bench-after.jsonl` | 基准原始输出（第 6 节） |
| `dump-before.txt`、`dump-final.txt`、`dump-compare.txt` | 78 个场景的哈希，基线与最终的对照（第 5 节） |
| `red-summary.txt`、`mutate.mjs` | 红灯各缺陷的结果，与生成缺陷的脚本（第 4 节） |
| `new-tests-summary.txt` | 新增用例在实现提交上的通过项 |
| `check-summary.txt` | `npm run check` 的退出码与汇总（第 7 节） |
| `focused-summary.txt`、`focused-files.txt` | 聚焦单测的汇总与文件列表 |
| `manifest-328.txt`、`gate-summary.txt` | 远端门禁的清单与结果 |
| `nr-throw-stack.txt` | 第 8 节第 1 条的调用栈 |
| `not-hot-recompute-holding.txt` | 第 10 节的热点核对 |
| `official-excerpts.txt` | 官方源码摘录（第 1 节与第 8 节） |
