# 20i：mania 谱面里的转盘行照官方转成长条或单点（追加票）

**Status:** done

**阻塞于**：**20c**（同改 mania 的转谱函数）。**性质**：功能 parity + 数值 parity（列分布、判定、星级）。**起因**：20c 第一段审查（2026-10-29，leader；DEBTS **D323**）。

## 现象

- mania 谱面里的转盘行（类型 8），本仓当成中间列的单点：`ManiaRuleset.ts:216` 用 `columnFromX(x, 列数)` 取列，转盘的 x 是 256；`toColumnObject`（`:331-350`）与 `difficulty/mania/objectModel.ts:58-74` 只认 `maniaHold`，转盘行没有时长。20c 之后，这两处改成调同一个转谱函数，转盘行在那里照旧是单点。

## 官方（leader 已核，`pinned-b11b274d`）

- `osu.Game.Rulesets.Mania/Beatmaps/ManiaBeatmapConverter.cs:204-210`：转盘行不分原生与否，一律走 `SpinnerPatternGenerator`（注释：老的 mania 谱面会这样写）。
- `Beatmaps/Patterns/Legacy/SpinnerPatternGenerator.cs:23-60`：
  - 时长 ≥ 100 ms 是长条，否则单点；
  - 8 键、带 finish、短于 1 s：固定第 0 列；
  - 其余：`GetRandomColumn` 取随机列（8 键下界 1，其余 0），再 `FindAvailableColumn` 避开上一个图案占的列（上一个图案占满所有列时不避）。原生谱面上「上一个图案」恒为空：只有圆圈与滑条的生成器更新它（`ManiaBeatmapConverter.cs:228-229`），原生谱面不走它们（2026-10-29 补）。
- 随机数：`ManiaBeatmapConverter.cs:64` 的种子，由 HP、CS、OD、AR 算出；整张谱面共用一个 `LegacyRandom`，按物件顺序消耗。
  - 原生谱面里的其他物件走 `PassThroughPatternGenerator`，消不消耗随机数要核。
  - `LegacyPatternGenerator.cs:116-191` 的 `FindAvailableColumn`、`GetRandomColumn` 也要读。
- ppy 的数值夹具（MIT 合成，可以入库）：`osu.Game.Rulesets.Mania.Tests/Resources/Testing/Beatmaps/mania-specific-spinner.osu` 与 `-expected-conversion.json`。四个转盘行，每个都带这个物件转完之后的 RNG 状态（`RandomW/X/Y/Z`）、起止时刻与列（2026-10-29 订正：原写「转换前」，见「第一阶段审查」）。它在 `ManiaBeatmapConversionTest.cs:25` 里跑。
- 本仓已有 `LegacyRandom`：`src/modes/catch/legacyRandom.ts`（catch 用），先核与官方 `osu.Game/Utils/LegacyRandom.cs` 逐行一致再复用。

## 要做

1. 规则表：上面几处读全，带 file:line。重点：上一个图案指什么（前一个物件转出来的那一组）；原生谱面里谁消耗随机数。
2. 在 20c 的转谱函数里加转盘行：时长门槛、列、随机数。种子与消耗顺序照官方，复用 `LegacyRandom`。
3. 单测：逐个比 `mania-specific-spinner-expected-conversion.json` 的每一项，包括每个物件转换前的 RNG 四个状态。
4. 难度：把 `mania-specific-spinner.osu` 放进 `src/difficulty/mania/fixtures/`，跑 oracle（`tools/ref/diffcalc-oracle/`），取官方星级与可玩谱面的摘要，与本仓比。
5. 端到端从真实入口进 mania：转盘行出现在官方算出的列上，是长条还是单点也照官方。拔线：列恒为中间列 → 红。

## 验收

- 单测逐字段等于 ppy 的期望 JSON。
- oracle 的星级、最大连击与本仓一致（容差照 `oracle.test.mts`）。
- 端到端读屏上物件的列与种类，拔线红。
- 回归：mania 难度 golden、`gameplay-four-modes`、mania 的 spec；检查链退出码 0。
- 视觉：截一张转盘转出来的长条，确认画在那一列上，预测先落盘。

## 派发（2026-10-29，leader）

- 第一阶段派出，不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/20i-evidence/seg1-brief.md)。
- 工作树 `.claude/worktrees/20i`，分支 `lane/20i`：起于 `lane/20c`（`6929e53`），再并进集成分支 `2de1bc4d`，得到 `af09ab43`。
  - 20c 的代码已审接受，转谱函数在里面；20c-3 的浏览器验收只改 `tests/20c-*` 与它的 helper，与本票不重叠。
  - 合并顺序：20c 先并进集成分支，20i 后并。
- oracle 的缓存（`.tmp/diffcalc-oracle/`，3.1 GB）由 leader 从 20c 的工作树挪到 20i 的，没有复制。D 盘只剩约 7 GB。
- 第二阶段开浏览器，排进浏览器通道。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，要点记在这里；证据在 `lane/20i` 工作树的 `.tmp/20i/evidence/seg1/`。中途中断，换了一个新的实现方从 `progress.txt` 接着做。代码由 leader 按路径提交在 `lane/20i`（`3079b563`）。没开浏览器，新 spec 没跑。

**leader 复核**
- 直接：逐文件重跑单测。`spinnerLines` 17/17、`columnObjects` 6/6；`songSelectDetails` 12 过 1 红，红的就是下面裁定 1 那条。
- 读 diff：oracle 两个 JSON 删掉的只有 `jobCount` 那一行，其余是新夹具多出来的行。
- 回源（`pinned-b11b274d`）：
  - 种子是 `ManiaBeatmapConverter.cs:64`。
  - 期望 JSON 里的随机数状态是这个物件转完之后记的：`ManiaBeatmapConversionTest.cs` 的 `OnConversionGenerated` 在生成之后取快照。实现方指出票面「转换前」写错了，对，已订正。
- 读码，`ManiaRuleset.ts:239`：游玩时传进 `toColumnObjects` 的是烤过 mod 的谱面，种子没走 `rawDifficulty`。同一个文件的 `:230` 取列数时走了 `rawDifficulty`。

**裁定**
1. **`songSelectDetails.test.mts` 那条红的断言照新规则改。** 它是 20c 修复轮 2 照当时的单点写的（「20i 之前转盘行是单点」），本来就等本票来改。`songSelectDetails.ts:98-99` 那句过期的注释一并改。
2. **游玩时的种子用转谱前的难度（C1）。**
   - 官方先转谱、后施加改难度的 mod（`WorkingBeatmap.cs:287-313`）。
   - `ManiaRuleset.ts:239` 传 `seedDifficulty: options?.rawDifficulty ?? beatmap.difficulty`，与 `:230` 取列数的写法一致。
   - 在这张夹具上 4 键的列看不出差别，所以要补一条能分出来的单测：找一张谱面与一组 mod，烤过 mod 的种子与原谱种子选出的列不同；断言 `ManiaRuleset` 开这组 mod 时给出原谱种子的列。拔线：去掉 `seedDifficulty`，这条要红。
3. **「上一个图案」在原生谱面上恒为空**：只有圆圈与滑条的生成器会更新它（`ManiaBeatmapConverter.cs:228-229`），原生谱面不走这两个。避开它的分支只能用单测走到，接受。票面「官方」那一节照这个订正。
4. `src/modes/catch/legacyRandom.ts` 的头注释只说 catch 在用，补一句 mania 的转盘也用它。只改注释。
5. **第二阶段多核一件**：`runSamples.ts` 也调 `columnSamples`，转盘转成的长条在音频预加载里的采样，要在端到端里读一次。
6. 难度 golden 输出里的 `columns` 字段实际是物件数，是 `golden.tmp.mts` 的标签写错了，产品代码没问题，不改。

**修复轮 1**（不开浏览器，现在派）：裁定 1、2、4，[brief](../lane-reports-2026-10-01/20i-evidence/fix1-brief.md)。

## 修复轮 1 审查（2026-10-29，leader）

实现方的报告写在返回文本里；证据在 `lane/20i` 工作树的 `.tmp/20i/evidence/fix1/`。代码由 leader 按路径提交在 `lane/20i`（`e4202dc4`）。没开浏览器。

**leader 复核**
- 直接：逐文件重跑单测，`spinnerLines` 18/18、`songSelectDetails` 13/13、`ManiaRuleset` 13/13。
- 读 diff：
  - `ManiaRuleset.ts` 只改了 `:239` 一行，传的是 `rawDifficulty`。
  - `songSelectDetails.ts` 只改了那句注释。
  - `legacyRandom.ts` 只改了头注释。
- 实现方读数：
  - 新单测用 7 键、12 个转盘、HR。原谱种子 578，烤过 mod 后是 618，两者选出的列在第 10 个转盘上不同（4 对 3）。
  - 拔线（去掉 `seedDifficulty`）红在这个转盘上。
  - 3 个转盘时，2420 组难度与 mod 里没有一组会让列变，所以要用 12 个转盘。

**裁定**
1. 接受。
2. 实现方报的票外观察：mania 的难度计算里看不到烤 HR、EZ 的代码，而 `rateMods.ts` 的注释说四个计算器都在内部施加。不登记欠账，依据如下：
   - oracle 逐个 mod 行比本仓与官方的星级，mania 的 HR、EZ 行都在里面，现有夹具与新夹具全部一致；
   - 官方 mania 的列数在转谱时就定了（`ManiaBeatmapConverter.cs:64-80`），EZ 减半 CS 改不了列数；
   - 所以星级上没有差别。

**第二阶段**（浏览器）：20c-3 并入之后排进浏览器通道。到时候先把集成分支并进 `lane/20i`，再写 brief。

## 第二阶段 brief（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/20i-evidence/seg2-brief.md) 已写好：跑 F1–F3，加 F4（裁定 5，转盘长条的采样进预加载，只用现有钩子读），拔线 e1–e4，视觉循环 ≥ 3 轮，mania 与选歌页的回归。派发时先把集成分支（含 20c-3）并进 `lane/20i`，起点写在派发消息里。

## 第二阶段开工前并入集成分支（2026-10-31，leader）

20c 关票（集成分支 `cb5b3f5b`）之后，阻塞解除。工作树 `.claude/worktrees/20i` 从 `lane/20i`（`e4202dc4`）重建，并入集成分支 `<pruned>`，合并提交 `515db91a`。
- 冲突一处：oracle `difficulty.json` 的 `jobCount`。两边条目逐行并起来 582 条，按 `[fixture, sourceRuleset, targetRuleset, mods]` 没有重复键，`jobCount` 取 582。条目是官方算出来的值，不随本仓代码变。
- 20c 与本票都改了转谱，`ManiaRuleset.ts` 与 `columnObjects.ts` 自动合并。合并后 leader 跑了 mania、beatmap、oracle、mania 难度的单测：1162/1162。
- 全量检查链在派第二阶段之前跑。

## 第二阶段派发（2026-11-02，leader）

- 工作树从分支重建，集成分支 `17b9fcbc` 并进 `lane/20i`，得到 `5760bb04`，无冲突。派发前检查链在 `5760bb04` 上跑过：退出 0，单测 5648/5648。
- 03:20Z 派出，haiku max，按 [brief](../lane-reports-2026-10-01/20i-evidence/seg2-brief.md)。回归对照用的集成分支提交是 `17b9fcbc`；端口 42650，拔线副本 42651 起。
- 内存：派时可用内存 5.0 GB（`os.freemem()`）。每批浏览器运行开跑前读一次，不低于 4 GB 才开；某一批被系统因内存不足停掉，按那一批的进程号收掉再重跑一次，同一批被停两次就停下交回。

## 第二阶段与修复轮 F4 审查、并入与关票（2026-11-02，leader）

证据入库在 [20i-evidence/seg2/](../lane-reports-2026-10-01/20i-evidence/seg2/)（实现方的 `.log` 改名为 `.log.txt`，避开 `.gitignore`；检查链只留摘要）。代码由 leader 按路径提交：`lane/20i` = `54a83332`。

**第二阶段**（haiku max，04:14Z 交回）
- F1–F3 整份 3/3，`--repeat-each 5` 15/15。拔线 e1–e3 都红：e1 红 F1、F2（F3 也红，单点没有 `playSlidingSamples`），e2 红 F1（F2 也红），e3 只红 F3。
- 视觉三轮，9 张 PNG：长条画在第 0 列，按住出 PERFECT，不按出 MISS，尾部长度与 1500 ms 的滚动时间一致。
- 回归 12 份全过，检查链退出 0，单测 5648/5648。
- leader 复核：直接读了各 JSON 的计数；亲眼看了 5 张 PNG。实现方预测里写的「滚速设置没接到渲染器」是 20b B 段的范围，票面已有。实现方说 9 张图里没见到次一级的小节线：官方小节线一小节一条（约 1905 ms），屏上跨度 1500 ms，一屏最多一条，推断是几何原因，不追。

**F4（裁定 5）改在单测验**
- 产品里没有能读预加载集合的钩子，实现方照 brief 停下。预热集合只由纯函数 `enumerateRunSamples` 决定，它对 mania 的每个物件调 `columnSamples`，转盘行也走它，所以改在 `src/audio/runSamples.test.mts` 的漂移守卫上验，不加产品钩子：真实 Ruleset 跑 autoplay，实际发出的每个采样都要在枚举集合里。
- 加了两条：内联谱面（1000 ms 转盘转长条、50 ms 转盘转单点）与 ppy `mania-specific-spinner.osu`。副本里让 mania 分支跳过转盘行，这两条红在 `assertSubset`，原有 15 条照旧绿；leader 重跑过：工作树 17/17，副本 15 过 2 红。
- 实现方：haiku max 子 agent。

**并入**：`lane/20i` 并进集成分支，合并提交 `756341bf`。合并态检查链退出 0，单测 5650/5650（多出的 2 条是 F4），svelte-check 0 错误。

**关票**：核销 D323。承接方是 20i 的欠账行只有这一条。
