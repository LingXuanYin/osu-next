# 328 taiko、mania 被动判定改用游标扫描

段：c-scan328。票：`.scratch/rebuild/issues/328-taiko-mania-passive-scan-cursor.md`（Status 未改，未新开票文件）。
分支：`impl/c-scan328`。328 自己的代码提交：`b38c367e0`（实现、夹具、等价性单测）、`3586bc3ec`（NR 短长条用例）、`cb3775e59`（装载时升序检查，后来已删）、`de434be2f`（taiko 单测补一条不依赖循环体的断言，见第 3、4 节）、`465c10b10`（删整表扫退路，前提写进注释；mania 上界只用 `windows.miss`；两个文件各补一条装第二张谱的归零单测）。并入集成分支：`3c6cdb37f`（并入 `3646bc61f`）、`83883129a`（并入 `3403a5b02`）。`3403a5b02` 含 `055a250c5`，多出的两个提交只加了票 331、332 的文件，代码没有变化。leader 指定的是 `055a250c5`，并入时集成分支已前进到 `3403a5b02`，我并的是这个 tip。
门禁在 `83883129a` 上跑（r4）；`npm run check` 也在 `83883129a` 上跑（退出 0）。未推送。
`3c6cdb37f` 之后，本分支的代码改动是 `de434be2f`（taiko 单测一条断言）和 `465c10b10`（生产代码与单测）。第 4 至 6 节的红灯、哈希与基准都在 `83883129a` 上重测过。之后的报告与证据提交只动 `.scratch`。`3c6cdb37f` 与 `cb3775e59` 上的结果列为历史，留在证据目录里。

## 结论

- taiko、mania 的 `passivePass` 改为「前缀游标 + 上界 + 鼓卷 tick 游标」。seek、装载、释放时游标归零。整表扫退路已删（`465c10b10`）：生产路径的输入由解析器保证（物件表稳定排序，转盘与长条的结束不早于开始），前提写在 `passivePass` 的注释里，写法照 `OsuRuleset.ts`。
- 判定不变（对解析器能产生的输入）。等价性单测的参考实现是同一循环体逐个扫全表，比较完整状态，全部通过。`dump.mts` 的 78 个场景里，72 个与基线逐行相同；另 6 个是畸形谱（转盘结束早于开始，解析器不产生），删退路后它们的判定事件与基线不同（第 5 节）。
- 被动扫描的工作量与谱长无关：每次推进扫描约 5 个物件，各 180 秒窗口持平。单次推进耗时（同一台机器，每个配置单独进程，三次计时取中位数，改后为 `83883129a`）：taiko 5 分钟 13.3 → 0.27 µs，15 分钟 247.9 → 0.55 µs；mania 5 分钟 4.5 → 0.27 µs，15 分钟 17.6 → 0.16 µs。改后的数字在两次测量之间有波动；同一窗口下删退路前后的成对对照差别在 20% 之内（第 6 节）。
- 残留不在本票：taiko 按键路径（`applyInput`）有整表循环，每次按键耗时随谱长增长（11.8 → 39.4 µs），列为范围外发现 3。
- 范围外三条，见第 8 节。第 1 条（mania NR 单调性断言崩溃）leader 已单开 331（`262bf7381`），本票未改。

## 1. 票面核对

- 循环位置与票面一致。基线（`<pruned>`）中 taiko `passivePass` 在 `src/modes/taiko/TaikoRuleset.ts:489–534`，mania 在 `src/modes/mania/ManiaRuleset.ts:583–617`。
- 上界取最大窗口 `miss`，taiko 不取 `ok`。强击二击的过期时刻 `firstHitTimeMs + 30` 可以早于物件开始时刻，因为 `firstHitTimeMs` 落在 `[开始 − miss, 开始 + miss]` 内。代码注释里写明了这一点。
- 点击的判定条件是 `t − 开始 > meh`：`canBeHitMania` 用 `windows.meh`（`src/modes/mania/hitWindows.ts:101–102`）。长条尾的判定窗口乘 1.5（`src/modes/mania/ManiaRuleset.ts:79`）。
- 官方对照（`pinned-b11b274d`，摘录见 `c-scan328/official-excerpts.txt`）：`osu.Game/Rulesets/Scoring/HitWindows.cs:109` 的 `CanBeHit` 为 `timeOffset <= WindowFor(LowestSuccessfulHitResult())`；mania NR 的尾判定为 `ManiaModNoRelease.cs:64–69`。

## 2. 实现要点

taiko（`src/modes/taiko/TaikoRuleset.ts`）
- `passiveScanFrom`：`objects` 里 `isFullyResolved` 的前缀长度，只往后走。
- 上界 `reach = t + windows.miss`，`obj.time > reach` 即 break。
- 鼓卷 tick：`tickScanFrom`（按物件下标）记已判定前缀，`firstUnjudgedTick` 只往后走。tick 循环在 `tick.time >= t` 时 break，因为到期要求 `t − tick.time > hitWindowMs ≥ 0`。这个 break 依赖两条前提：tick 按时间升序，且 `hitWindowMs > 0`。两条都由转换保证：`src/modes/taiko/convert.ts:269、272` 逐个 `t += tickSpacing` 生成，只在 `tickSpacing > 0` 时生成，`hitWindowMs = tickSpacing / 2`。非测试代码里生成 tick 的只有这一处（`TaikoRuleset.ts:337` 只是拷贝）。
- 前提写在 `passivePass` 的注释里：`objects` 按 `time` 升序（`parser.ts:1025` 的 `stableSortByTime`；转换保持 `hitObjects` 顺序）；非命中物件（转盘、鼓卷）的 `endTime ≥ time`（转盘由解析器钳制，`parser.ts:746` 的 `Math.max(0, …)` 与 `:757`；鼓卷时长由 `computeDrumRollTiming` 给出，输入非负）。
- 循环体抽成 `passiveObject(obj, t, tickFrom)`，判定逻辑逐字不变。

mania（`src/modes/mania/ManiaRuleset.ts`）
- `passiveScanFrom`：`passiveSettled` 的前缀（点击已判，或长条头和尾都已判）。
- 上界 `reach = t + windows.miss`（`465c10b10` 前是 `max(windows.miss, tailWindows.miss)`，取 max 不必要，理由见下），比较量为 `tap ? time : headTime`。
- 注释写明的前提：比较量升序（HO、IN 的转换在 `holdConversionMods.ts` 里重新按时间排序；RD、MR 只改列）；长条尾不早于头（解析器钳制，`parser.ts:764`、`:767`、`:779`；offset 只取 0 或 24，`parser.ts:57`、`:957`）；IN 生成的长条时长非负。每一种动作都要求比较量不晚于 `t`：点击和长条头的判定要 `t − 比较量 > meh`（`canBeHitMania` 只看晚端）；NR 尾判定要 `trackTimeMs >= tailTime`；强制尾判定要 `t − tailTime > 1.5 × tailWindows.meh`。所以上界 `t + windows.miss` 够用，多扫的物件不会被判定。
- 循环体抽成 `passiveObject(o, t)`，原来的 `continue` 改为 `return`，同义。

归零：`loadBeatmap`、`seekTo`（在它内部的 advance 之前）、`dispose`。`objects` 的替换只在 `loadBeatmap` 与 `dispose`，撤销判定只在 `seekTo`（`popAbove` 的调用：taiko 在 `TaikoRuleset.ts:1084`，mania 在 `ManiaRuleset.ts:1190`，行号为 `cb3775e59`）。`loadBeatmap` 的归零有 `465c10b10` 加的单测（第 3 节）。

升序检查：`cb3775e59` 起装载时检查物件表是否升序，`465c10b10` 删除。删之前做过本地抽查：48 次 taiko 装载（8 个种子 × 6 组 mods）和 128 次 mania 装载（4 个种子 × 4 列数 × 8 组 mods），全部升序（`c-scan328/diag-cover.txt`）。抽查只说明实际输出如此；正确性现在靠解析器的稳定排序（`parser.ts:1025`）。

## 3. 等价性测试

- 新增 `src/modes/taiko/TaikoRuleset.passiveScan.test.mts` 和 `src/modes/mania/ManiaRuleset.passiveScan.test.mts`。夹具 `src/modes/passiveScanFixture.mts`（合成谱与玩家输入模型，确定性随机，含鼓卷、转盘、长条、同时多列与重叠）。
- 参考实现：同一个 ruleset 实例上，把 `passivePass` 换成对全部物件逐个调用 `passiveObject`，不跳前缀、不设上界，tick 从 0 扫。循环体是同一份，检验的是迭代范围本身。
- 每个检查点比较完整状态。计分（`getScoreState()`）含 hitEvents、`health`、`hasFailed`、`failTimeMs`，再加每个物件的判定与各个 `*AtMs`；mania 另比较列上的物件与判定栈。
- 覆盖：
  - taiko 主用例：3 个种子 × 4 组 mods（无、SW、RX、RD）× 5 种推进（60 fps、7 ms、1 ms、大跨度前跳 1500 ms、回跳后再前进）。
  - taiko 归零用例（`465c10b10`）：同一实例先装种子 5 的谱推进一段（两个游标都已前进），再 `loadBeatmap` 种子 6 的谱；装载后断言物件游标与鼓卷 tick 游标都为 0；之后的判定与整表扫参考相同。
  - mania 主用例：2 个种子 × 4 列与 7 列 × 7 组 mods（无、NR、HO、IN、RD、MR、HO+NR）× 5 种推进。
  - mania 短长条 NR：3 个种子 × 4/7 列 × NR、HO+NR × 5 种推进。长条短于 meh 窗（OD 8 时 127.5 ms）。
  - mania 归零用例（`465c10b10`）：同一实例先装种子 3 的 4 列 NR 谱推进一段，再装种子 4 的谱；装载后游标为 0；之后的判定与整表扫参考相同。
- 删去的用例（`465c10b10`）：两个文件各一条装载判据单测，taiko 一条转盘回退用例、mania 一条长条尾早于头的回退用例。它们只测回退路径，路径删了，它们也删了。
- 每个主用例都断言游标确实前进过，否则用例测不到游标；归零用例同样先断言第一张谱的游标前进过。
- 另有一条不依赖循环体的断言（`watchExpiredTicks`，taiko 主用例用）：每次 `advance(t)` 之后，过了判定窗的鼓卷 tick 都已判定。参考实现与游标共用循环体，只比对两边会漏掉 tick 循环写早的缺陷，这条是为它加的（见第 4 节「taiko tick 循环的 break 写早」）。
- 存量断言的截断：主用例中 mania 有 4/140 次运行以第 8 节第 1 条的存量断言结束（都是 NR + 大跨度前跳），比较只到抛出为止，两边在同一步抛出同样的消息。这是 `cb3775e59` 时的计数，`83883129a` 上没有重新计数。taiko 主用例 0/60，NR 短长条 0/60。

## 4. 红灯

人为缺陷在临时分支上提交（基于 `83883129a`），跑对应单测文件，用后删除分支。没有 stash，也没有在工作树里改了再还原。最新结果在 `c-scan328/red-summary-6ba870b59.txt`；缺陷替换在 `c-scan328/mutate-final.mjs`（新缺陷）与 `c-scan328/mutate.mjs`、`mutate-tick.mjs`、`mutate-break.mjs`（旧缺陷）；运行顺序与路径见 `c-scan328/run-mutants.sh.txt`。

| 缺陷 | 位置 | 结果（`83883129a`） |
|---|---|---|
| taiko 上界去掉最大窗口（`reach = t`） | `TaikoRuleset.ts` passivePass | 红：taiko 主用例与归零用例（2 项） |
| taiko seek 不归零两个游标 | `TaikoRuleset.ts` seekTo | 红：taiko 主用例（1 项） |
| taiko seek 只漏掉 tick 游标的归零 | `TaikoRuleset.ts` seekTo | 红：taiko 主用例（1 项） |
| taiko `firstUnjudgedTick` 游标多跳一格 | `TaikoRuleset.ts` firstUnjudgedTick | 红：taiko 主用例与归零用例（2 项） |
| taiko tick 循环的 break 写早（`tick.time >= t − 500`） | `TaikoRuleset.ts` passiveObject | 红：taiko 主用例（1 项），断言来自 `watchExpiredTicks` |
| taiko `loadBeatmap` 不归零物件游标 | `TaikoRuleset.ts` loadBeatmap | 红：taiko 归零用例（1 项）。新增 |
| taiko `loadBeatmap` 不清空鼓卷 tick 游标 | `TaikoRuleset.ts` loadBeatmap | 红：taiko 归零用例（1 项）。新增 |
| mania seek 不归零游标 | `ManiaRuleset.ts` seekTo | 红：mania 主用例与 NR 短长条用例（2 项） |
| mania 上界收到 `t − meh`（晚端窗口） | `ManiaRuleset.ts` passivePass | 红：NR 短长条用例（1 项） |
| mania 上界收到 `t`（不加 `windows.miss`） | `ManiaRuleset.ts` passivePass | 绿（3/3）。新增，预期绿，见下 |
| mania `loadBeatmap` 不归零游标 | `ManiaRuleset.ts` loadBeatmap | 红：mania 归零用例（1 项）。新增 |

- 「mania 上界收到 `t − meh`」的说明：第一版用例的长条最短 120 ms，长于 meh 窗，NR 下「头到尾之前就做尾判定」的路径从未触发，所以这个缺陷测不出来。补上 `shortHolds` 选项（默认关，默认生成的谱与哈希不变）和对应用例后，缺陷被抓到。
- 「mania 上界收到 `t`」的说明：上界取 `t` 时全绿。`(t, t + windows.miss]` 里的物件只会被 `passiveObject` 看一眼而不动（第 2 节写明的前提），所以两者的判定相同，测试分不出，这是预期的。它说明上界可以取到 `t`：取 `t − meh` 红，说明上界不能比 `t` 小；`+ windows.miss` 只是多扫的安全余量，不改判定。
- 「taiko tick 循环的 break 写早」的说明：参考实现和游标共用 tick 循环，循环写早时两边一起错，只比对两边看不出来。`watchExpiredTicks`（每次 `advance` 之后，过了判定窗的 tick 都要已判定，这条规则不看循环体）抓到它。`cb3775e59` 时主用例在第一个谱（60 fps，种子 1）推进到 1533 ms 时就红（`c-scan328/red-tick-break-early.txt`）；`83883129a` 上复跑，主用例 1 项红。同一测试文件在 `de434be2f` 上 3/3 绿（`c-scan328/green-tick-oracle.txt`）。

基线树（`<pruned>` 的快照）上的 4 项测试也都红，但原因是 harness 调用了 `passiveObject`，基线没有这个钩子，不是行为红。行为红灯以上表为准。

## 5. 与改前一致

- `dump.mts` 的 78 个场景（taiko、mania 的各种推进与 mods），完整状态的 sha1 在 `83883129a` 上：72 个与基线（`dump-before.txt`）逐行相同，6 个不同（`c-scan328/dump-compare-6ba870b59.txt`）。
- 不同的 6 个都是 `plan=malformed`：harness 里手工改的畸形谱（第一个转盘的结束时刻改成开始前 300 ms），解析器不会产生。删退路后，这类输入的判定事件与基线不同：第 0 个检查点起 hitEvents 不同，物件状态相同。详见 `c-scan328/malformed-compare-6ba870b59.txt`。`cb3775e59`（带退路）上这 78 行与基线逐行相同（`dump-compare.txt`），所以这 6 行的差别是删退路造成的。
- THROW 行 1 个（mania 种子 1、5 列、大跨度前跳、NR）：基线与 `83883129a` 都在第 147 步抛出同一条存量断言，逐行一致。
- 运行中的一次异常：同一脚本的第一次运行在第 43 个场景处以段错误退出（退出码 139，没有 JS 异常输出，只输出了 42 行）。重跑输出全部 78 行，退出码 0。原因未查明，以重跑的输出为准；第一次的部分输出没有入证据。

## 6. 性能

同一台机器，Node 24.14.0，每个配置单独进程。计时只算 `advance`，不算 `applyInput`。改后的末态哈希（digest）与基线逐个相同（四个配置，`c-scan328/bench-solo-final-6ba870b59.jsonl` 与 `bench-solo-base.jsonl`）。

| 谱 | 物件 | 推进次数 | 改前 µs/次（基线运行） | 改后 µs/次（`83883129a`，中位数） | 改前 首/末 180 s（ms） | 改后 首/末 180 s（ms） |
|---|---|---|---|---|---|---|
| taiko 5 分钟 | 1539 | 18001 | 13.29 | 0.27 | 159.0 / 128.2 | 2.9 / 3.0 |
| taiko 15 分钟 | 4619 | 54001 | 247.88 | 0.55 | 2833 / 2799.2 | 4.9 / 17.0 |
| mania 5 分钟 | 1527 | 18001 | 4.48 | 0.27 | 53.2 / 42.9 | 3.4 / 2.3 |
| mania 15 分钟 | 4536 | 54001 | 17.55 | 0.16 | 240.6 / 161.2 | 1.8 / 1.4 |

- 改前列来自基线那次运行（`bench-solo-base.jsonl`），与改后不在同一次运行里，所以倍数只读量级：约 17× 到 450×。改后列是 `83883129a` 的测量（`bench-solo-final-6ba870b59.jsonl`）。测量时门禁 r4 已在后台运行，没有隔离。
- 同窗口成对对照（`bench-pair-0fb67a1d3-vs-6ba870b59.jsonl`，两棵树连续跑、同一配置）：taiko 5 分钟 0.26 对 0.27，mania 5 分钟 0.17 对 0.20，taiko 15 分钟 0.72 对 0.61，mania 15 分钟 0.17 对 0.18（µs/次）。差别在 ±20% 以内，同一窗口里分不出来。删退路只少了 `passivePass` 入口的一个布尔判断，mania 上界少了一次 `max` 调用，两者对推进耗时都没有可测的影响。
- 分次数据（taiko 15 分钟，三个独立进程，每个进程里连续跑三次，`c-scan328/bench-taiko15-final-runs-p1.txt` 到 `-p3.txt`）：每个进程的第一次运行最快（0.34 µs/次），第二次 0.49–0.73，第三次 2.01–2.20 µs/次。三次跑的是同一个推进循环（54001 次推进）。第二、三次变慢的原因未验证。前一轮的数据也是这个形状（第二、三次分别为 0.77–0.83 和 1.28–2.17 µs/次），我猜是同一进程里前面的运行留下的堆或 JIT 状态，没有验证。主表的中位数因此偏高，只读量级。
- 残留的按键成本见第 8 节第 3 条。

## 7. 测试与门禁

- `npm run check`（`83883129a`，并入集成分支 `3403a5b02` 之后）：退出 0。整条链（`check-style-blocks`、`check-tracker`、`svelte-check --fail-on-warnings`、两次 `check-floating-promises`、`tsc` 三个项目、单测、`test:tools`）全部通过。svelte-check 0 错误、0 警告。单测 9697 个，9696 通过，1 个跳过（`src/difficulty/osu/calculator.test.mts` 里要联网下载真实谱面的用例，默认跳过，存量）。`test:tools` 9/9（`c-scan328/check-summary-6ba870b59.txt`）。
- 单测数量：`3c6cdb37f` 上是 9691。本分支的测试改动净 −2（删 4 条，增 2 条），其余的差额来自并入的集成分支（它在这段间隔里改了 4 个测试文件，没有逐个核对用例数）。
- 之前的 check：`3c6cdb37f` 上是 9691 个，同样全过（`c-scan328/check-summary-cb8f228cf.txt`）；更早的 `cb3775e59` 上是 9665 个，同样全过（`c-scan328/check-summary-0fb67a1d3.txt`）；`de434be2f` 的记录在 `c-scan328/check-summary.txt`。
- 聚焦单测：文件名匹配 taiko、mania、replay、resimul、hold、judgement、passive 的 177 个文件，1691 个用例全部通过（提交 `cb3775e59`，`c-scan328/focused-summary.txt`；`3c6cdb37f` 的全量单测已包含这些文件）。
- 并入集成分支：集成分支在 `3646bc61f` 之后前进到 `055a250c5`（改了 60 个文件，`src/` 下 6 个，没有 taiko、mania、判定或谱面文件），之后又加了 331、332 两张票的提交（只动 `.scratch`）。本分支在 `83883129a` 上并入了 `3403a5b02`。
- 远端 GPU 门禁：
  - r4：标签 `c-scan328-spec-r4`，提交 `83883129a`（并入集成分支之后），清单 29 个文件（`c-scan328/manifest-328.txt`）。三块的退出码都是 0，共 147 个用例：块 1 50 个、块 2 41 个、块 3 56 个；unexpected 0、flaky 0、skipped 0；退出码 0（`c-scan328/gate-summary-r4-6ba870b59.txt`）。
  - 历史：r3 在 `3c6cdb37f` 上，147 个用例，unexpected 0、flaky 0、skipped 0（`c-scan328/gate-summary.txt`）；r2 在 `cb3775e59` 上，147 个全过（`c-scan328/gate-summary-r2-0fb67a1d3.txt`）。
- 未改 `.svelte` 或 CSS，没有截图与 impeccable 检查。全仓 e2e 由 leader 跑。

## 8. 范围外发现

行号的版本：标 `cb3775e59` 的是删退路之前的行号；标 `<pruned>` 的是基线；标 `HEAD` 的是 `83883129a`（本轮核过）。

1. mania NR 单调性断言崩溃（存量，基线树可复现）。leader 已单开 331（`262bf7381`，`.scratch/rebuild/issues/331-mania-nr-judgement-stack-throw.md`）。本票不修，行为未改。
   - 抛出：`src/modes/judgementStack.ts:88`（两棵树相同）；入栈：`src/modes/mania/ManiaRuleset.ts:1098`（基线），HEAD `:1126`。调用路径（`c-scan328/nr-throw-stack.txt`，行号为基线）：`applyInput`（基线 `:620`，HEAD `:647`）→ `applyInputNow`（基线 `:628`，HEAD `:653`，它在 `:656` 调 `sweepPassiveBefore`）→ `sweepPassiveBefore`（基线 `:580`，HEAD `:580`，它在 `:589` 调 `batch.flush`）→ `PassiveJudgementBatch.flush`（`src/scoring/healthProcessor.ts:85`，两棵树相同）→ `applyAndTrackNow`。
   - 复现：mania 种子 1、5 列、大跨度前跳（每 7 步前跳 1234 ms）、NR，第 147 步抛 `judgedAtMs=27761`，早于栈顶的 `27779`。
   - 入栈时刻：`judgeTailAndBody` 用 `deliveryKeyMs(hold.tailTime + rawOffset)`（基线 `ManiaRuleset.ts:797`，HEAD `:826`）。NR 分支传 `rawOffset = 0`（基线 `:608`，HEAD `:637`），即名义尾时刻。我猜撞单调性的就是这条路径，没有验证栈顶那条是哪个判定入的。
   - 官方依据：`ManiaModNoRelease.cs:64–69` 的尾判定在逐帧的 `CheckForResult` 里按当前偏移判 `IsHolding && timeOffset >= 0`，没有时间戳单调性的约束。在官方 `osu.Game`、`osu.Game.Rulesets.Mania`、`osu.Game.Rulesets.Taiko` 下 `git grep -i monotonic` 无命中。
   - 本票未改动这一行为。
2. taiko `isComplete()` 每次 O(N)，在 FL 模式下每帧调用。
   - 实现：`src/modes/taiko/TaikoRuleset.ts:689`（HEAD，`cb3775e59` 为 `:707–709`），即 `this.objects.every(isFullyResolved)`。
   - 每帧调用点：`src/modes/taiko/TaikoPlayfieldRenderer.ts:1338`，在 `updateFlashlight` 里。没有 FL 层时该函数直接返回，所以只在 FL 模式下每帧付这个代价。
   - 官方依据：`osu.Game/Rulesets/Scoring/JudgementProcessor.cs:206–210`，`hasCompleted` 由计数 `JudgedHits == MaxHits` 更新，是 O(1)。
   - mania 的 `isComplete()` 是 O(1)，不属于此条（`cb3775e59` 时在 `ManiaRuleset.ts:1272`）。
   - 本票未改动。
3. taiko 按键路径的整表循环（不属于被动扫描，本票不改）。
   - `TaikoRuleset.ts` 的 `applyInput` 里（HEAD 行号，与 `cb3775e59` 相比整体前移 20 行）：`:584`（释放）、`:611`（大音符第二击）、`:621`（摇铃）、`:630`（鼓卷 tick）、`:644`（同一时刻的重复处理检查）、`:648`（普通咚、咔的目标查找）各遍历整表；`:779` 每次鼓击构造 `this.objects.map(...)` 再交给 `getMostValidObjectIndex`（`:780`）。循环位置的完整列表（`cb3775e59` 行号）见 `c-scan328/applyinput-loops.txt`。
   - 测量（`c-scan328/diag-scale.txt`，同一进程，只测按键）：5 分钟 11.75 µs/次，15 分钟 39.39 µs/次，随物件数增长。
   - 官方依据：按键交给存活的 drawable 处理（`osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableHit.cs:130` 的 `OnPressed`），判定的容器是 `ScrollingHitObjectContainer`（`osu.Game.Rulesets.Taiko/UI/TaikoPlayfield.cs:39`）。
   - 修法是按按键时刻做局部查找。这需要另开票，由 leader 定。

## 9. ManiaRuleset.ts:1178 是否热

不热。基线行 1178 是 `recomputeHoldingState`（基线 1167）里的 `for (const o of this.objects)` 循环。它唯一的非注释调用点是 `seekTo`（基线 1151）。非测试代码里 `seekTo` 经 `performSeek`（`src/screens/gameplaySeek.ts:127`）从 `Gameplay.svelte` 的 `requestSeek()` 调用，入口是进度条与键盘 seek（`Gameplay.svelte:1791`、`:2288`；没有逐个核对这两处是否都是用户操作）。推进路径（advance、advanceNow、applyInput）不调用它。证据：`c-scan328/not-hot-recompute-holding.txt`。

## 10. 受影响面

- 代码：`TaikoRuleset`（passivePass、passiveObject、firstUnjudgedTick、loadBeatmap、seekTo、dispose）；`ManiaRuleset`（passivePass、passiveObject、loadBeatmap、seekTo、dispose）。`passiveScanNeedsFullScan`、整表扫回退分支与对应字段已删（`465c10b10`）。`isComplete`、`applyInput` 与其它方法未改。
- 单测：`src/modes/taiko/TaikoRuleset.passiveScan.test.mts`（含 `watchExpiredTicks`，`de434be2f` 加入；归零用例 `465c10b10` 加入）、`src/modes/mania/ManiaRuleset.passiveScan.test.mts`（归零用例 `465c10b10` 加入），夹具 `src/modes/passiveScanFixture.mts`。
- 聚焦单测 177 个文件，`npm run check` 全仓（见第 7 节）。
- 门禁 29 个 spec（清单见 `c-scan328/manifest-328.txt`）：gameplay-four-modes；taiko 18b、18d、18g、39j；mania 20b（两个）、20c、20d、20f、20h、20i、20j、218、22d、22k、302、48h；24c（三个）、24e（两个）、25d、27-2、27-3（两个）、27-3d、48l。全仓 e2e 由 leader 跑。

## 证据目录 `c-scan328/`

| 文件 | 内容 |
|---|---|
| `bench-solo-base.jsonl` | 基线的主表基准输出（第 6 节） |
| `bench-solo-final-6ba870b59.jsonl` | `83883129a` 的主表（中位数，第 6 节） |
| `bench-pair-0fb67a1d3-vs-6ba870b59.jsonl` | 两棵树同窗口成对对照（第 6 节） |
| `bench-solo-final.jsonl` | `cb3775e59` 的主表（第 6 节的上一版） |
| `bench-shared-before.jsonl`、`bench-shared-after.jsonl` | 同进程连续跑的基准（第 6 节） |
| `bench-taiko15-final-runs-p1.txt` 至 `-p3.txt` | `83883129a` 的 taiko 15 分钟三个独立进程的逐次计时 |
| `bench-taiko15-runs-p1.txt` 至 `-p3.txt`、`bench-solo-runs.mts.txt` | `cb3775e59` 的同类计时，以及打印每次运行的脚本 |
| `diag-scale.txt`、`diag-window.txt`、`diag-cover.txt` | 按键成本与被动扫描调用数、分窗、物件种类与升序抽查（删检查前）、THROW 计数 |
| `dump-before.txt`、`dump-final.txt`、`dump-compare.txt` | `cb3775e59` 上的 78 个场景哈希对照（第 5 节，历史） |
| `dump-final-6ba870b59.txt`、`dump-compare-6ba870b59.txt` | `83883129a` 上的 78 个场景哈希与基线对照（第 5 节） |
| `malformed-compare-6ba870b59.txt`、`mal-snap.mts.txt`、`mal-cmp.mjs` | 畸形谱的逐检查点比较（第 5 节）：快照脚本与比较脚本 |
| `red-summary-6ba870b59.txt`、`mutate-final.mjs`、`run-mutants.sh.txt` | 第 4 节最新红灯结果、新缺陷的替换、运行脚本（路径为占位） |
| `red-summary.txt`、`mutate.mjs`、`mutate-tick.mjs`、`mutate-break.mjs` | 第 4 节的历史红灯与缺陷脚本 |
| `red-tick-break-early.txt`、`green-tick-oracle.txt` | 第 4 节「taiko tick 循环的 break 写早」的红灯与绿灯结果 |
| `new-tests-summary.txt` | 新增单测的通过项（历史） |
| `check-summary-6ba870b59.txt`、`check-summary.txt`（`de434be2f`）、`check-summary-cb8f228cf.txt`、`check-summary-0fb67a1d3.txt`、`focused-summary.txt`、`focused-files.txt` | `npm run check` 与聚焦单测的汇总（第 7 节） |
| `gate-summary-r4-6ba870b59.txt`、`gate-summary.txt`（r3，`3c6cdb37f`）、`gate-summary-r2-0fb67a1d3.txt`、`manifest-328.txt` | 远端门禁的结果与清单（第 7、10 节） |
| `dump.mts.txt`、`bench.mts.txt`、`bench-solo.mts.txt`、`bench-solo-runs.mts.txt`、`diag-scale.mts.txt`、`diag-window.mts.txt`、`diag-cover.mts.txt`、`diag-nr.mts.txt`、`diag-crash.mts.txt` | 第 5、6、8 节引用的 harness 副本。后缀改成 `.txt` 以免被检查，运行前改回 `.mts`，用 `OW_SRC`（worktree 的 `src` 绝对路径）和 `OW_FIXTURE`（`passiveScanFixture.mts` 的绝对路径）两个环境变量指定，参数见每个文件头 |
| `nr-throw-stack.txt`、`not-hot-recompute-holding.txt`、`applyinput-loops.txt`、`official-excerpts.txt` | 第 8 节第 1、3 条的调用栈与循环位置、第 9 节的热点核对、官方源码摘录 |
