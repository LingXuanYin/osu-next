# 20c：mania 长条持续滑行音（PlaySlidingSamples）（追加票）

**Status:** done

**阻塞于**：无（**28 已关**，`SamplePlayer.setLoopState` 的基建现成）。
**性质**：功能补漏（音频）。**起因**：45 号对账（2026-10-14）查出 spec 故事 139 部分交付。

## 现象

- **循环音事件只有 osu! 的滑条与转盘在发**：`src/modes/osu/OsuRuleset.ts:181` 与 `:1432` 是 `loopId` 的两个发出点。`src/modes/mania/ManiaRuleset.ts` 不发。
- **消费方已在**：28 号票的 `SamplePlayer.setLoopState`（`src/audio/SamplePlayer.ts`）已经能放循环音，只是没有 mania 侧的事件来源。
- 故事 139 要求：长条播放持续的滑行音（同构于滑条的 `sliderslide`），且**受谱面自身的 `PlaySlidingSamples` 控制**。
- ⚠️ 与本条相关的一条**已核实事实**（`spec.md` 故事 138 的更正段）：mania 长条**没有** osu!/catch 滑条式的头/折返/尾独立音色组——`edgeSounds`/`edgeSets` 是 `.osu` 滑条行专属字段，官方 `HoldNote.NodeSamples` 只有「头」与「尾」两个节点，且**默认只在头部播放一次采样、尾部静音**。需要多节点音色的只有跨模式转谱（本项目不做，Q4）。本票的滑行音是**独立于 NodeSamples 的持续层**，不是第三个节点。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：`osu.Game.Rulesets.Mania/Objects/Drawables/DrawableHoldNote.cs`。覆盖：
   - 滑行音的采样从哪来（`sliderslide`？哪个 resource bank / 自定义样本？）；
   - 循环的开始与结束时刻（按住开始？判定线到达时？松手时停？）；
   - `PlaySlidingSamples` 谱面字段在哪读、关掉时是什么行为；
   - 与 NodeSamples 的头部采样怎么共存（不会双重播放）。
   - 顺带核实官方 `.osu` 里 `PlaySlidingSamples` 字段的解析位置（本仓 beatmap parser 是否已解析——开工时 `grep -rn "PlaySlidingSamples" src/`）。
2. **实现**：`ManiaRuleset.ts` 发 loop 事件（与 osu! 的 `loopId` 同一套形状），状态跟随长条的按住/松开。
3. **谱面字段**：`PlaySlidingSamples` 关掉时**不发** loop 事件。

## 验收条件

1. 规则表逐条带出处，含 `PlaySlidingSamples` 的解析出处。
2. 单测：`ManiaRuleset` 在长条按住期间发出 loop 开始事件、松开时发出 loop 结束事件；`PlaySlidingSamples = false` 的夹具下不发。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩 mania）：按住一个长条，读循环音的播放器处于 loop 状态（读真实播放器状态，不是只读事件）；松手后停止。拔线必须红。
4. `PlaySlidingSamples` 夹具一条：关掉时不播。
5. 回归：`tests/gameplay-hitsound-loops.spec.ts`、`tests/gameplay-hitsounds.spec.ts`、`tests/gameplay-four-modes.spec.ts`；`npm run check` 退出 0。
6. 视觉循环：不适用（无视觉改动），票面写明。

## 红线 / 约束

- port 块：**42430**。
- **素材边界**：滑行音不得抄官方 `osu-resources` 的样本；本仓默认打击音是手写合成的 16-bit PCM WAV（`CLAUDE.md`）。社区谱面自带的样本走既有导入路径。
- `ManiaRuleset.ts` 与 22k 的 HO/IN 变换、20 号票的判定面可能重叠，开工前确认。

## 开工前核对（2026-10-29，leader）

票面「受谱面自身的 `PlaySlidingSamples` 控制」与官方不符：官方没有这个谱面字段，`PlaySlidingSamples` 是每个长条的属性（`osu.Game.Rulesets.Mania/Objects/HoldNote.cs:92`），转谱时只在源物件是滑条行时为真（`Beatmaps/Patterns/Legacy/PassThroughPatternGenerator.cs:33-47`）。普通 mania 长条（类型 128）不放滑行音（`Objects/Drawables/DrawableHoldNote.cs:376-382`）。

本仓读码（待第一段核实）：`src/beatmap/parser.ts:780` 只把类型 128 解析成 `maniaHold`；`src/modes/mania/ManiaRuleset.ts:331-350` 的 `toColumnObject` 把其余的行都变成单点，所以 mania 谱面里的滑条行、转盘行现在是单点，与官方的长条不一致。这一条连同滑行音一起由本票处理，范围在第一段的设计审过之后定。

## 第一段派发（2026-10-29，leader）

只读：官方规则表（滑条行、转盘行在 mania 原生谱面里变成什么，滑行音的生命周期）、本仓普查、难度影响、设计、票面要改的句子。[brief](../lane-reports-2026-10-01/20c-evidence/seg1-brief.md)，haiku max，工作树 `.claude/worktrees/20c`，起点 `lane/20c` = `<pruned>`。

## 第一段审查（2026-10-29，leader）

实现方笔记入库在 [20c-evidence/seg1/](../lane-reports-2026-10-01/20c-evidence/seg1/)（`notes-01-rules.txt` 规则表、`notes-02-census.txt` 普查、`notes-03-design.txt` 设计；官方原文的带行号副本没入库，留在 `lane/20c` 工作树的 `.tmp/20c/evidence/seg1/ref-*.txt`）。接受，下面的裁定改了设计的三处。

leader 回源核过（`pinned-b11b274d`）：
- 滑条行：`ManiaBeatmapConverter.cs:183-187` 在 mania 原生谱面上走 `PassThroughPatternGenerator`，`PassThroughPatternGenerator.cs:33-47` 生成 `PlaySlidingSamples = true` 的长条，`NodeSamples` 是滑条自己的节点采样。
- 长条头尾的采样：`HoldNote.cs:102-115`，头取 `NodeSamples[0]`，尾取 `NodeSamples[Count - 1]`；类型 128 用 `CreateDefaultNodeSamples`（`:140`），尾是空的。
- 滑条时长：`ConvertSlider.cs:41-46, 66-73`，`SpanCount × Distance / Velocity`，速度用 difficulty 点的 SV（20d 照官方夹到 [0.1, 10]）。
- 转盘行：`ManiaBeatmapConverter.cs:204-210` 不分原生与否，一律走 `SpinnerPatternGenerator`。`SpinnerPatternGenerator.cs:40-60`：时长 ≥ 100 ms 是长条，否则单点；列由 `LegacyRandom` 选（种子 `ManiaBeatmapConverter.cs:64`），8 键带 finish 且短于 1 s 的固定第 0 列。
- 本仓：`ManiaRuleset.ts:216-217` 与 `difficulty/mania/objectModel.ts:58-74` 都只认 `maniaHold`，其余变成单点（实现方读码，leader 读过这两处）。
- ppy 自己的数值夹具（MIT 合成，没有元数据，可以入库）：`osu.Game.Rulesets.Mania.Tests/Resources/Testing/Beatmaps/mania-slider.osu` 与 `-expected-conversion.json`（一个 3 段的滑条行 → 列 2 的长条，500 → 2500，`PlaySlidingSamples = true`，4 组节点采样）；`mania-specific-spinner.osu` 与 `-expected-conversion.json`（四个转盘行，逐个带 RNG 状态与列）。
- 官方难度 oracle（`tools/ref/diffcalc-oracle/`）会自动读 `src/difficulty/mania/fixtures/` 下的每个 `.osu`，产出官方星级与 `GetPlayableBeatmap` 的物件摘要。

### 裁定

1. **范围**：本票做滑条行和滑行音；转盘行另开 [20i](20i-mania-spinner-lines.md)（DEBTS **D323**），排在本票之后，因为两张票改的是同一个转谱函数。
   - 滑条行变成长条，游玩与难度都照官方。
   - 长条头尾照 `NodeSamples` 播放：滑条来的长条尾部有声，类型 128 的照旧尾部无声。
   - 滑行音照规则表的生命周期。
   - 转盘行这一票照旧当单点。
2. **转谱放在一个纯函数里，不放进解析器**（改设计）：新建 `src/modes/mania/` 下的转谱模块，名字自定。输入是解析后的物件和列数，输出列物件：种类、列、起止时刻、`playSlidingSamples`、头尾采样。`ManiaRuleset.ts:216-217` 与 `difficulty/mania/objectModel.ts` 都改成调它。
   - 理由：官方是解码器保留滑条、转谱器决定变成什么（`LegacyBeatmapDecoder` → `ManiaBeatmapConverter`）。解析器的 `kind` 还有别的读者：`osz.ts:158`、`parser.ts:1031`、`stacking.ts:48`、`Gameplay.svelte:1054`、`songSelectDetails.ts:73`。在解析器里改 `kind`，这些读者都会跟着变，没人核过。游玩和难度各写一份又会分叉，20i 还要在这个函数里加 RNG。
   - 滑条时长用解析器现有的 `sliderDurationMs`（`parser.ts:843`），导出它，不再写一份。这一处与 20d 改的 `:634-635` 不在一段里，后并入的那一道由 leader 合并。
3. **数值验收用 ppy 的夹具**（改设计：实现方原写「手写夹具，不搬官方文件」）：
   - `mania-slider.osu` 照原样入库，放进 `src/difficulty/mania/fixtures/`；
   - 单测逐字段比 `-expected-conversion.json`：起止时刻、列、`PlaySlidingSamples`、采样名、节点采样名；
   - 跑一次 oracle，取官方星级、最大连击与可玩谱面的物件摘要，和本仓比。
4. **读者普查**：上面那几个读 `kind` 的地方，逐个查 mania 谱面上要不要改成读转谱后的物件，照官方读的是哪一个（例如选歌页的物件统计，官方读转谱后的谱面）。
   - 要改的文件不在本票的可改清单里，就先报 leader，不自己改。
   - `Gameplay.svelte` 归 21e。
5. **滑行音**：照 `notes-03` §3.4 与 §9.4 的要求：
   - 每次推进都让循环音状态和 `isHolding` 一致，不受 osu 那个 sweep 条件限制；
   - 长条判完之后再发一次停止；
   - 跳转之后，对还按着的长条补发一次开始；
   - 音量下限照 osu 循环音现有的做法，两边一致。
6. **票面更正**（实现方 notes-03 §1 的表，leader 核过）：
   - 「受谱面自身的 `PlaySlidingSamples` 控制」改为：受每个长条自己的 `PlaySlidingSamples` 控制。只有 mania 谱面里写成滑条的行转成长条时它才为真（`PassThroughPatternGenerator.cs:38, 46`）。
   - 「关掉时不发 loop 事件」改为：为假时循环音不进入播放。
   - osu 的循环音发出点现在是 `OsuRuleset.ts:1342`（滑条）、`:1549`（转盘），不是 `:181`、`:1432`。
   - `spec.md` 故事 138 更正段的「尾部默认静音」只对类型 128 成立，滑条来的长条尾部照 `NodeSamples` 播放。spec 不改，以本票为准。
   - 不在范围：跨模式转谱（所有者 Q4，不立欠账号）；NR 保留 `PlaySlidingSamples`（`ManiaModNoRelease.cs:87`），由 22k 承接（D130），22k 票面补一句。
7. **冲突面**：
   - `ManiaRuleset.ts`、`difficulty/mania/` 没有道在改；
   - `ManiaPlayfieldRenderer.ts` 归 39h：长条按列物件画，本票不改它，要改就先报 leader；
   - `OsuRuleset.ts`（17d）、`SamplePlayer.ts` 本票只读。

### 分段

- **20c-2（haiku max，不开浏览器）**：转谱模块、两处改用、头尾采样、滑行音、ppy 夹具与单测、oracle 比对、读者普查、spec 只写。[brief](../lane-reports-2026-10-01/20c-evidence/seg2-brief.md)，起点 `lane/20c` = `<pruned>`。
- **20c-3（浏览器）**：端到端、拔线、回归，审过 20c-2 之后写 brief，排进浏览器通道。

## 20c-2 审查（2026-10-29，leader）

实现方的报告写在返回文本里，读者普查与可玩谱面对照入库在 [20c-evidence/seg2/](../lane-reports-2026-10-01/20c-evidence/seg2/)（`notes-02-readers.txt`、`playable-compare.txt`）。代码由 leader 按路径提交在 `lane/20c`（`5201ab7`）。接受，另开修复轮 1（不开浏览器）。

**做到了**
- 新的转谱函数 `src/modes/mania/columnObjects.ts`，游玩（`ManiaRuleset.ts`）与难度（`difficulty/mania/objectModel.ts`）都调它。
  - 滑条行 → 长条：止 = 起 + `sliderDurationMs`，`playSlidingSamples` 为真，头 = 首组节点采样，尾 = 末组。
  - 类型 128 不变。
  - 列物件只加字段，不删不改名。
- 滑行音：每次推进与每次输入之后，按 `isHolding` 发开始或停止；松手与尾判完各发一次停止；跳转之后，下一次推进补发。声像居中，音量下限走 `SamplePlayer` 现有的 5%（官方出处见报告）。
- ppy 的 `mania-slider.osu` 原样入库（实现方 cmp 与 sha256 核过）；期望 JSON 放在 `src/modes/mania/fixtures/`。
- oracle 重新生成：校准通过，`oracle.test.mts` 从 213 条变成 233 条（新增 20 条都是 `mania-slider.osu`）。官方可玩谱面是列 2 的长条，起 500、止 2499.999999999999，本仓逐项相等。

**leader 复核**
- 直接：逐文件重跑，`columnObjects` 6/6、`loopSounds` 9/9、`objectModel` 1/1、`oracle` 233/233、`ManiaRuleset.sound` 12/12、`ManiaRuleset` 13/13；读了 `columnObjects.ts` 全文与 `emitSlidingLoops`。
- 实现方的数：检查链退出 0（4242 全过）；拔线 u1–u16 加 u10b，每条用例至少一根红。

**偏离与裁定**
- A：`sliderDurationMs` 的参数收窄成 `Pick<RawHitObject, …>`，函数体不变。接受。
- B：oracle 的 `jobCount` 两行跟着变了。那是作业总数，加夹具就该变，brief 里「已有的行一个字节不变」写得太死。接受。
- C：worktree 里 `OW_REF_ROOT` 的默认值（仓库根的 `../ppy-osu-ref`）指不到参照树，要显式设成 `$OW_REF_ROOT`。以后派 oracle 的 brief 写上这一句，不登记。
- D：ppy 夹具首末节点采样相同，拔线 u10 分不出来，实现方补了一条头尾采样不同的用例。接受。

**读者普查的裁定**（实现方 §5 表，leader 读过 `scoreMaxCombo.ts`、`runSamples.ts`、`parser.ts` 的 `getLastObjectTime`、`osz.ts` 的 `estimateLengthMs`，并回源核过 `IBeatmap.cs:179, 189-204`）
1. **满连击**（`scores/scoreMaxCombo.ts:35`）：本票引入的回归，滑条行在游玩里计 2，这里计 1。进修复轮 1。
2. **预加载**（`audio/runSamples.ts:90-92`）：mania 只预加载物件自己的采样，滑条行的尾采样与 `sliderslide` / `sliderwhistle` 都没有。本票的功能要靠它，进修复轮 1。
3. **`getLastObjectTime`**（`parser.ts:1028`）：滑条取的是起点，官方是 `Max(GetEndTime)`（`IBeatmap.cs:179`）。它只有 mania 的 `barLines.ts:31`、`scrollAlgorithm.ts:47, 84` 在读，进修复轮 1。与 20d 改的时间点那段不在一处。
4. **选歌页的长条数**（`screens/songSelectDetails.ts:97`）：官方数转谱后的长条（`ManiaBeatmap.cs:39`），进修复轮 1。
5. **谱面长度**（`beatmap/osz.ts:153-160`）：取的是数组最后一个物件，滑条取起点；官方是首个物件起点到所有物件结束的最大值（`IBeatmap.cs:198-204`），osu 的滑条也错。和本票无关，登记 **D324** → 34d（按长度筛选、排序读的就是它）。
6. 三份算术一样的滑条时长（`parser.ts`、`stacking.ts:20`、`Gameplay.svelte:1043`）：不是缺陷，不登记。
7. 难度路径没实现 CS > 10 的双舞台：这个问题本票之前就有，另查。修复轮 1 只核对官方难度对双舞台怎么算、现在有没有偏差，写进报告，由 leader 决定要不要登记。

### 修复轮 1（不开浏览器，接着 20c-2 的 agent）

上面 1–4 条，外加两处小改：
- 滑行音只扫 `playSlidingSamples` 的长条（构造时列好），派生的采样每条长条算一次；
- 两处过期注释：`replay/autoplay/mania.ts:2`、`scoreMaxCombo.ts:18-19`。

每条配单测与拔线。检查链退出 0。

## 修复轮 1 审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据在 `lane/20c` 工作树的 `.tmp/20c/evidence/fix1/`，拔线的 diff 与红的用例入库在 [20c-evidence/fix1/](../lane-reports-2026-10-01/20c-evidence/fix1/)。代码由 leader 按路径提交在 `lane/20c`（`682fb58`）。

**leader 复核**
- 直接：逐文件重跑，`scoreMaxCombo` 16/16、`parser` 49/49、`songSelectDetails` 11/11、`runSamples` 15/15、`loopSounds` 11/11、`columnObjects` 6/6、`oracle` 233/233。读了六个产品文件的 diff。
- 实现方的数：检查链退出 0（4252 全过）；拔线 8 根全红。第一次跑最终链时 svelte-check 段错误退出（139），单跑与整链重跑都过，没复现，原因没查。
- `getLastObjectTime` 的读者只有 mania 的 `barLines.ts`、`scrollAlgorithm.ts`（`grep`），改成取滑条结束只影响这两处。

**裁定**
1. 第 1–6 条：接受。
2. `runSamples.ts` 复写了转谱的采样规则：同一条规则只留一份。`columnObjects.ts` 导出单个物件的采样函数，`toColumnObjects` 与 `runSamples` 都调它。进修复轮 2。
3. `ManiaRuleset` 的只读 getter `slidingHolds`：接受。
4. `scores/`、`screens/` 引入 `modes/mania/columnObjects.ts`：接受。官方的满连击、选歌页统计读的也是转谱后的谱面。
5. 选歌页的「音符」还在数解析器的 `circle`，官方数转谱后的 `Note`（`ManiaBeatmap.cs:38-39`）：改成数转谱后的单点。进修复轮 2。
6. **难度没做 CS > 10 的双舞台**（实现方第 7 项）：奇数 CS（11、13……）的原生谱面，难度用 11 列、游玩用 10 列，探针里一半物件的列号不同。20c 让游玩与难度共用了一个转谱函数，两边传进去的列数却不同，在本票修。`columns.ts` 出一个「原谱 CS → 总列数」的函数，游玩、难度、满连击、选歌页都用它；加一份手写的 CS 11 夹具跑 oracle。进修复轮 2。
7. **`Gameplay.svelte` 里那份私有的滑条时长与末物件结束时刻**（审 20c-2 时的读者普查第 6 条说「不是缺陷，不登记」）：它的注释写着「不能复用 `getLastObjectTime`，那个函数对滑条取开始时间」，修复轮 1 之后这句不成立，留着它就是两份。改成调 `parser.ts` 的 `getLastObjectTime`，这个文件只改那两处（21e 也在改它）。先用探针在所有夹具上比旧新两边，要全部相同。官方 `Max(GetEndTime)` 没有从 0 起算，`getLastObjectTime` 一并改成一致。进修复轮 2。

### 修复轮 2（不开浏览器，接着修复轮 1 的 agent）

[brief](../lane-reports-2026-10-01/20c-evidence/fix2-brief.md)。20c-3（浏览器）的回归清单要加上读 `Gameplay.svelte` 那两处的 spec：Wind Up/Down（23b）与游戏内菜单的歌曲进度（21b-1）。

## 修复轮 2 审查（2026-10-29，leader）

实现方的报告写在返回文本里（两次：主体与收尾），证据入库在 [20c-evidence/fix2/](../lane-reports-2026-10-01/20c-evidence/fix2/)（末物件探针改前改后、CS 11 的官方值、改前改后的 golden、拔线 f2a–f2d 与 f3a 的 diff 与红的用例、检查链末尾）。代码由 leader 按路径提交在 `lane/20c`（`6929e53`）。

**做到了**
- 采样规则一份：`columnObjects.ts` 的 `columnSamples`，`toColumnObjects` 与 `runSamples` 都调它。
- 列数一份：`columns.ts` 的 `effectiveTotalColumnsFromCircleSize`（CS > 10 照官方拆成两个舞台）。游玩、难度、满连击、选歌页的音符、长条与 KC、选歌列表的 `[nK]`、按键计数器都用它；`ManiaRuleset` 的 `split` 仍按拆分前的 CS 算，只给渲染切舞台用。
- 手写的 CS 11 夹具 `mania-dual-stage-cs11.osu`（15 个物件，含一段同列连打，否则星级对列数不敏感）：本仓星级改前 0.7567，改后 0.8590992520292919，与官方逐位相同；oracle 产物只多出新夹具的行与 `jobCount`。
- 末物件结束时刻一份：`Gameplay.svelte` 的私有副本删掉，改调 `getLastObjectTime`。探针在 62 个夹具（1085 个物件）上旧新两边全部相同；`getLastObjectTime` 取真最大值，负时刻单测一条。
- 选歌页的「音符」数转谱后的单点。`oraclePlayable.test.mts` 两处按原谱 CS 写死的前提照新的列数改。

**leader 复核**
- 直接：逐文件重跑，`oraclePlayable` 49/49、`oracle` 253/253、`columns` 14/14、`objectModel` 2/2、`parser` 51/51、`songSelectDetails` 13/13、`runSamples` 15/15、`columnObjects` 6/6；读了 `Gameplay.svelte` 的 diff（两处加按键计数器那一行，外加三行 import）。
- 实现方的数：检查链退出 0（4283 全过）；拔线 5 根全红。
- 回源：`ManiaRuleset.cs:448, 453-463`：KC 原值与调整值都是 `ManiaBeatmapConverter.GetColumnCount`（调整值带上会改列数的 mod），`ManiaBeatmapConverter.cs:33, 66-73`。

**裁定**
1. 全部接受，包括三处超出 brief 字面的改动：`split` 留着按拆分前的 CS 算；`Gameplay.svelte` 多三行 import；`oraclePlayable.test.mts` 的前提。
2. 实现方说「官方 KC 的调整值是 mod 调整后的 CS，EZ 下是 5.5」：不对。官方 `GetAdjustedDisplayDifficulty` 在最后把 `CircleSize` 改写成 `GetColumnCount(…, mods)`（`ManiaRuleset.cs:448`），调整值也是列数，只随改列数的 mod 变。本仓没有这类 mod，两个值都取列数，与官方一致，不改。
3. 20c-3（浏览器）：[brief](../lane-reports-2026-10-01/20c-evidence/seg3-brief.md)，排进浏览器通道，在 02k 之后。新加 E4（CS 11 的按键计数器 10 个）、四根端到端拔线、视觉循环（滑条行现在画成长条，加 CS 11 的双舞台一张）、回归（加上读末物件结束时刻与列数的 spec）。

## 20c-3 开工前并入集成分支（2026-10-31，leader）

`lane/20c` 并入集成分支 `<pruned>`，合并提交 `c2a62dd9`。冲突四处：
1. `Gameplay.svelte`：12c 给私有的末物件结束时刻副本开了 OptimiseCatmull，本票修复轮 2 删掉了那份副本、改调 `parser.ts` 的 `getLastObjectTime`。保留删除，把开关挪进 `getLastObjectTime`：按谱面模式开，osu 开，catch、taiko 关（照 [12c 调用方普查](12c-catmull-optimise.md)）。`sliderDurationMs` 加 `optimiseCatmull` 选项，缺省关，解析层不变。
   - 合并前两边各错一半：集成分支对所有模式都开，本票对所有模式都关。
   - 由 osu 谱面转出来的 catch 谱面，模式仍是 osu，照样开，与集成分支原来一样；catch 自己的谱面不开，与官方 `JuiceStream` 一致。
2. `ManiaRuleset.ts`：import 取并集（本票的滑行音，25e 段 0 的输入通知）。
3. oracle `difficulty.json`：两边条目逐行并起来没有重复，`jobCount` 取 562。条目是官方算出来的值，不随本仓代码变。

逐文件单测：beatmap、modes、mania、oracle 共 1231 条全过；catch 计算与转谱、mods、osu 计算也全过。全量检查链在派 20c-3 之前跑。锁住第 1 条的单测写进 20c-3 brief 第 6 条，由实现方补。

## 20c-3 派发（2026-10-31，leader）

02k 段 A 并入之后，集成分支 `<pruned>` 再并进 `lane/20c`（`5aa78e80`，无冲突）。合并态检查链退出 0，单测 5578/5578。浏览器通道交给 20c-3，haiku max，端口块 42630，[brief](../lane-reports-2026-10-01/20c-evidence/seg3-brief.md) 第 1–6 条。

## 20c-3 审查与关票（2026-10-31，leader）

实现方（haiku max）的报告写在返回文本里，证据入库在 [20c-evidence/seg3/](../lane-reports-2026-10-01/20c-evidence/seg3/)。代码由 leader 按路径提交：`lane/20c` = `83ad7a7b`（3 个文件：spec、helper、`parser.test.mts`）。

**交付**（报告数）
1. spec：最终那份 E1–E4 `--repeat-each 5` 20/20。中途一轮 E1 有 1 次红：页面错误是 `AudioContext encountered an error from the audio device`，断言本身已过；E1 共跑 11 次，只这 1 次。判为环境问题（远程桌面的音频设备），没有复现。
2. E4 新加：CS 11 原生谱进游玩，按键计数器 10 行、判定核心 10 列、物件落在 0–9 列。
3. 拔线 5 根各在自己的副本里红：e1 滑条行改回单点（E1、E3 红）、e2 类型 128 恒播滑行音（E2 红）、e2b 判定核心把所有长条都当滑行（E2 红，实现方加的）、e3 不发循环事件（E1 红）、e4 计数器列数改回 `totalColumnsFromCircleSize`（E4 红，11 行）。
4. 回归 14 份 spec 118 条全过（GPU，每次都读到独显的 LUID）。
5. 视觉循环 3 轮，9 张 PNG：两种长条的长度在 720p 与 1080p 上与预测差 0–2 px；CS 11 两个舞台各 5 列，十个列中心与预测差 0.3–1.7 px，音符都在对的舞台。
6. 第 6 条单测：brief 的前提写错了。12c 夹具里那根鼓泡滑条的声明长度（120）短于路径（171.3 px），开不开路径精简都截到声明长度，两边分不出来。leader 定方案 B：保留夹具，测试里把声明长度改成 1000。开时 685.4 ms、关时 4000 ms；把 `getLastObjectTime` 的开关写死成关的变异下，这条红（实得 9000，期望 5685.38）。
7. 检查链退出 0，单测 5579/5579（报告数）。

**leader 复核**
- 读了三个文件的 diff，复跑 `parser.test.mts` 52/52。
- 亲眼看了 `r3-both-1920x1080.png`、`r3-cs11-1920x1080.png`：滑条来的长条按住时头停在判定线，类型 128 的长条完整；双舞台两组各 5 列，中间有间隔。
- 视觉循环里实现方看到类型 128 长条的身体与尾画进了轨道顶上方的留白。leader 回源核对：官方物件在 `Masking = true` 的容器里，竖直方向裁到舞台（`Stage.cs:97-105`）。不是本票引入的，登记 **D412** → 39k B2。

**关票**
- `lane/20c` 并进集成分支，合并提交 `cb5b3f5b`。集成分支在 `5aa78e80` 之后只多了文档，合并态的 `src/`、`tests/`、`tools/`、`package.json` 与 `lane/20c` 逐字节相同（`git diff` 为空），所以实现方在 `lane/20c` 上跑的检查链与浏览器结果就是合并态的。
- 核销 D137（spec 故事 139：mania 长条的持续滑行音）。
- 视觉循环这次适用（滑条行在屏上从单点变成长条），验收第 6 条「不适用」作废，以上面第 5 条为准。
- 20i 第二阶段（浏览器队列 22）的阻塞解除。
