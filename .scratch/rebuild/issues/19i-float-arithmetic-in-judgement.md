# 19i：判定链上的 float 运算照官方（catch 接盘位置与转谱、osu 堆叠阈值）（追加票）

**Status:** done

**阻塞于**：**22e**（`lane/22e` 改 `src/modes/catch/CatchRuleset.ts`）。**性质**：数值 parity（边界上差一个 float ulp）。**起因**：DEBTS **D373**（2026-10-30 08e 第二段的实现方在 catch 目录里普查出，leader 读官方核实）。

## 现象

08e 把谱面里官方存 float 的字段改成了 float32，也把 catch 的判定 `judge()` 改成在 float 上比。判定链上还有几处官方是 float 运算，本仓在 double 上做：
- **catch 接盘位置**：官方 `Catcher.X` 是 float 字段，每次赋值都舍入。本仓 `CatchRuleset.ts:516`、`:664` 在 double 里累积，只在判定那一刻舍入。累积的漂移在少数情况下会让边界差一个 ulp。同一类的还有 `:500`、`:683` 的「到没到目标」相等比较，`:506`、`:689` 的方向，`:522-523`、`:673-674` 的越过就贴住（官方 `Catcher.cs:289`、`:302`、`:360-363`）。
- **catch 转谱**：`convert.ts:158` 的 `clampX` 和它在 `:277`、`:299`、`:317`、`:438` 的调用方是 double 求和，官方 `CatchHitObject.cs:72` 夹的是 float 的 `EffectiveX`。超级冲刺的 `convert.ts:476` 比较、`:478` 的距离，官方 `CatchBeatmapProcessor.cs:237` 起是 float。
- **osu 堆叠阈值**：官方 `calculateStackThreshold` 是 `(int)TimePreempt * StackLeniency`，int 乘 float 得 float（`OsuBeatmapProcessor.cs:281`），比较时再提升成 double。本仓 `src/beatmap/stacking.ts:92` 在 double 上乘。

现有 oracle（星级、可玩谱面、堆叠位置）与单测都没测出差别。

## 要做

1. 读官方，列规则表（`file:line`）：上面每处官方的类型与运算顺序。
2. 照官方改：在 float 上做的就 `Math.fround` 每一步。
3. 自写夹具，造出边界上 double 与 float 结论不同的情况（接盘刚好贴边、超级冲刺距离刚好等于阈值、堆叠时间差刚好等于阈值），进 diffcalc-oracle 默认作业，用官方实跑定对错。

## 验收

- 新夹具与官方一致；已有作业逐个不变。
- 拔线：每处去掉 fround，对应的夹具或用例要红。造不出 double 与 float 结论不同的输入的，在票面写明，并附上搜索过的范围。
- `npm run check` 退出 0。档位 haiku max，一段，不开浏览器。

## 第一阶段派发（2026-10-30，leader）

- 只读：官方规则表（含票面没列的同链普查）、本仓逐处对照、能区分 float 与 double 的输入、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/19i/`。[brief](../lane-reports-2026-10-01/19i-evidence/seg1-brief.md)。
- 票面原写「一段」。拆开的理由：接盘位置在 `CatchRuleset.ts` 里，`lane/22e` 也改这个文件，要等 22e 并入；osu 堆叠与 catch 转谱不碰它，可以先做。
- 这一段不跑 oracle 与检查链：leader 正在跑全量门禁，计时敏感。

## 第一阶段审查（2026-10-30，leader）

笔记、搜索脚本与输出入库在 [19i-evidence/seg1/](../lane-reports-2026-10-01/19i-evidence/seg1/)：
- `notes-02-official.txt`：规则表；
- `notes-03-local.txt`：本仓逐处对照；
- `notes-04-inputs.txt`：能区分 float 与 double 的输入；
- `notes-05-design.txt`：改法、夹具、分段；
- 脚本在 `scripts/`，扩展名改成 `.mjs.txt`，因为 `*.tmp.mjs` 被 `.gitignore` 忽略。

**leader 读官方原文核过的**
- 堆叠阈值是 `(int)TimePreempt * StackLeniency`，float 乘（`OsuBeatmapProcessor.cs:280-281`）；距离用 `Vector2Extensions.Distance`（`:100-101`、`:173`、`:181`、`:190`）。
  - 实现方的例子 V1：AR 10、默认 StackLeniency。
  - 本仓解析后的 StackLeniency 已是 float（0.699999988…，08e）。在 double 上乘出 314.9999946，间隔 315 ms 判不叠；官方在 float 上乘得 315.0，判叠。leader 用 node 复算了这两个数。
- 超级冲刺（`CatchBeatmapProcessor.cs:240-242`）：
  - `timeToNext` 是 int 减 int 再减 float `1000f / 60f / 4`，结果是 float；
  - `distanceToNext` 里 `EffectiveX` 的差是 float；
  - leader 复算了例子 V4 的 `timeToNext`：float 是 64.83333587646484，double 是 64.83333333333333。
- 接盘每帧 `(float)(X + Speed * dir * ElapsedFrameTime)`（`CatcherArea.cs:88-92`）；冲刺的方向与越界贴住在 float 上（`Catcher.cs:284-305`、`:356-366`）。
- CS 换算：`(float)(1.0f − 0.7f * DifficultyRange(cs)) / 2 * …`（`LegacyRulesetExtensions.cs:46-60`）。本仓三份（`difficultyRanges.ts:80`、`difficulty/catch/scale.ts:25`、`modes/catch/geometry.ts:49`）都写 `0.7`。
- HR 偏移（`CatchBeatmapProcessor.cs:125-156`）：`positionDiff`、`offsetPosition`、`XOffset` 都是 float。
- tiny droplet：
  - 官方嵌套物件的 `X = EffectiveX + Path.PositionAt(...).X` 不夹（`JuiceStream.cs:106`）；
  - 偏移夹到 `[−OriginalX, WIDTH − OriginalX]`（`CatchBeatmapProcessor.cs:104`），`EffectiveX` 最后才夹到 `[0, 512]`（`CatchHitObject.cs:72`）；
  - 本仓（`convert.ts` 的 tiny droplet 一段）先把 `originalX` 夹进 `[0, 512]` 再夹偏移，路径越过 512 时差最多 20 px。不是 float 问题，登记 **D384**。

**接受**：规则表、逐处对照、输入与设计。票面写的 `CatchRuleset.ts` 行号对应 `lane/22e`，集成分支上要再往后数 8 到 9 行。段 B 的 brief 按函数名引用。

**裁定**（实现方提的七个问题）
1. **0.7f** 在本票改，三份都改。票面要做的是「判定链上官方是 float 的地方照官方」，CS 换算决定 osu 的圆半径与 catch 的接盘宽度，都在判定链上。三份如果是同一个公式就只留一份（catch 的两份改调共用的那一个）。osu 半径受影响，靠 oracle 已有产出逐个不变、新夹具 `ow-cs-f32-scale` 与官方一致来证明。
2. **HR 偏移与 `XOffset` 的 float 和**：在本票改。票面「catch 转谱」一条已经包括 `EffectiveX`；HR 偏移是转谱的一部分。
3. **tiny droplet 的夹取顺序**：并进段 A（D384）。理由：同在 `convert.ts`，同一个夹具、同一套 oracle 比对就能证明，另开一票还得再开一条道改同一个文件。
4. **juice 嵌套物件的路径在 float 上求值**：段 C。现在 `oraclePlayable.test.mts` 对 catch 嵌套物件的 X 按 1e-4 判，正是因为本仓路径求值全程是 double（测试头注释写着）。这处偏离此前只记在测试注释里，没有登记，现在登记 **D385** → 19i 段 C。段 C 先量 `sliderPath.ts` 改走 float32 对 osu 与 catch 的 oracle 读数各有多大影响，再定改法，最后把 1e-4 收紧。
5. **oracle 不加字段**：超级冲刺的结论读默认产出里的 `hyperDash` 布尔就够了。`tools/ref/diffcalc-oracle/` 的源码 `lane/22f` 在改，本票不碰。
6. **段 B 不等 22e**：`lane/22e` 只改了 `CatchRuleset.ts` 的 import 和 `failVeto` 一行，与段 B 要改的接盘移动不重叠。后并入的一方在合并后的树上重跑 catch 的单测。段 B 排在段 A 之后，派发时从当时的集成分支起。
7. 行号：见上面「接受」。

**分段**
- **A**（现在开工）：`stacking.ts`、CS 换算三份、`convert.ts` 的超级冲刺 / juice / 香蕉 / tiny droplet、`catchHardRockOffset.ts`，F1–F6 夹具与单测。[brief](../lane-reports-2026-10-01/19i-evidence/segA-brief.md)。
  - 门禁在跑，所以分两步：先写代码与逐文件单测，交中途报告；门禁跑完后再跑 oracle、拔线与检查链。
  - `lane/19i` 起于记下本节的那次提交。
- **B**（段 A 并入后）：`CatchRuleset.ts` 的接盘每帧累积、冲刺方向与越界贴住、`positionDifference`。没有 oracle 可读，在 `CatchRuleset` 的公开接口上写单测，用笔记 S7b、snap2 的输入。
- **C**（D385）：路径求值的 float32。

**与 22f 的关系**：`lane/22f` 的 osu RD 测试拿 oracle 比堆叠后的坐标（708 个逐位一致）。19i 改了 0.7f 与堆叠阈值之后，两边谁后并入，谁在合并后的树上重跑 `osuRandom.test.mts` 与 22f 的 oracle 比对。

## 段 A 审查（2026-10-30，leader；修复轮 A2 已派）

段 A 改了堆叠、三份 CS 缩放、catch 转谱（超级冲刺、小水滴与嵌套物件的 X、香蕉、juice 的 lastPosition）与 HR 偏移，并加了 7 个新夹具（含 8b 的 `hardrock-offscreen-x.osu`）。工作树未提交，改动与证据在 `lane/19i` 工作树的 `.tmp/19i/evidence/segA/`，修复轮做完一起入库。

**接受**
- 实现与官方逐处对照，8b、8c 已在之前审过（leader 复跑 6/6、13/13）。
- oracle：新夹具的官方值与本仓一致。已有条目按 key 比 0 缺失、0 变化；`calibration.json`、`playable-taiko.json`、`playable-mania.json` 字节不变。
- 拔线 35 根，15 根红、20 根幸存。幸存的分三类，见 `mutations-notes.txt`：
  - **B 类 4 根按算术等价，接受**（D3、T2、H3、H4）。leader 重推过：
    - 浮点除以 4 是精确的；
    - `512 − O` 只在 O > 492 时取用，满足 Sterbenz 条件；
    - `position − rand` 的两处都只在结果 ≥ 0 时取用，rand 是 [0, 20] 的整数，结果落在不更高的二进制量级，是精确的。
  - **C 类 7 根，接受为「没有见证」**（S2、S5、D2、D5、H5、H7、H8）：大量随机输入 0 差异，等价没有证明。代码照官方保留 fround，判据是与官方一致，不靠这几根变异。

**不接受，修复轮 A2**
1. **`npm run check` 红 15 条**：都是新夹具在 oracle 比对上的红，根因是同一类 float 步，落在段 A 没列的两处。leader 读官方核过：
   - E1：`CatchBeatmapProcessor.cs:240` 的 `(int) − (int) − 1000f/60f/4` 是 int 减 float，结果是 float。本仓难度一侧 `src/difficulty/catch/objectModel.ts:178` 少了外层 fround。同一个公式在 `convert.ts` 段 A 已改，两处要逐行一致。
   - E2：`OsuHitObjectGenerationUtils.cs:130` 的 `BASE_SIZE.Y − osuObject.Y` 是 float 减。本仓 `src/mods/applyModsToBeatmap.ts:131` 是 double。
   - **裁定**：两处并进段 A。理由：触发它们的是段 A 自己的夹具，修法与本票同一类。
2. **A 类 9 根可杀而没杀**（S1、S3a、S3b、S4、D4、T3、T4、J1、H9），实现方都有见证输入。
   - 每根要有一条测试杀它，期望值取官方：见证输入做成夹具进 oracle，比对测试杀得了就够；被容差盖住的（catch 嵌套物件 X 按 1e-4 判），在模块的公开导出上写单测，期望值写 oracle 输出里的官方值并注出处。
   - 不用本仓原码的输出当期望。
3. `convert.test.mts:204` 括号里的说明不准，改正。
4. 修完全部拔线重跑，加 E1、E2 各一根，`npm run check` 退出 0。

**记给段 B、C**
- 段 B：`CatchRuleset.ts` 里两处 `1000 / 60` 的速度计算（`:556`、`:803`）开工时照官方核 float。
- 段 C：juice 的 `endPos` 仍是 double。
- 堆叠阈值的 `(int)TimePreempt`：preempt 恒为正，`Math.floor` 与截断一致，不用改。

## 修复轮 A2 审查与段 A 并入（2026-10-30，leader）

证据入库在 [19i-evidence/segA/](../lane-reports-2026-10-01/19i-evidence/segA/)：
- `mutations.txt` 与 `mutations-notes.txt`：拔线，A2 块在末尾；
- `mut-A2/summary.txt`：A2 那一批的汇总；
- `official-A2-witness-values.txt`：A 类见证的官方值；
- `oracle-diff-A2-final.txt`：oracle 产出的变化；
- `check.txt`：实现方的检查链，裁过中间。

**修复轮 A2 做了**
- E1、E2 两处 float 步：`objectModel.ts` 的超级冲刺与 `convert.ts` 逐行一致；HR 翻转的 y 是 float 减。
- A 类 9 根幸存变异各有一条测试杀它，期望值取官方：
  - 堆叠 4 根（S1、S3a、S3b、S4）与 D4 由新夹具进 oracle，现有的逐位比对就杀得了；
  - T3、T4、J1、H9 被嵌套物件 X 的 1e-4 容差盖住，在 `convert.test.mts` 写了逐位断言，注释写出 JSON 与 job。
- 难度一侧的 hyperDash 标记加了一条逐位断言（`calculator.test.mts`），E1 与难度一侧的 D4 都杀得了。
- `convert.test.mts` 那句不准的括号说明已改正。

**leader 复核**
- 逐文件复跑：`convert` 17/17、`calculator` 3/3、`catchHardRockOffset` 6/6、`stacking` 9/9、`oraclePlayable` 95/95、`oracle` 490/490。
  - 实现方报的 `oracle` 508、`oraclePlayable` 100，是删掉两个被取代的见证夹具之前的那一次，以这里为准。
- 抽核两条见证的官方值：`playable-catch.json` 里 `hardrock-f32-lastpos.osu` [HR] 第 2 个物件 x = 3.7189178，`hardrock-f32-chain.osu` [HR] 第 3 个 x = 5.059658，与测试里写的一致。
- 拔线 38 根，红 27、幸存 11；幸存的 B 类 4 根、C 类 7 根，理由同「段 A 审查」。
- 合并态（`40b1fcf1`）检查链：退出 0，单测 5358/5358。

**并入**：`lane/19i` = `0d657a5f`，合并提交 `40b1fcf1`。22f 后并入时，在合并后的树上重跑 `osuRandom.test.mts` 与 22f 的 oracle 比对（见上面「与 22f 的关系」）。

**实现方的发现，裁定**
1. **catch 难度的星级与官方不逐位相等**（`movement-hypothesis-A2.txt`）：
   - 现在 90 条 catch 作业里只有 23 条逐位相等，都在 1e-5 内。
   - 实现方只在副本里把 `movement.ts` 的三处 float 运算改成 float，逐位相等升到 72 条，但有 18 条变得更偏。说明还有没对齐的 float 步。
   - 与本票同一类，登记 **D393** → 19i 段 C。段 C 本来就要重生成 oracle，并照 oracle 读。
2. **嵌套物件的 X 有 579/2386 条差约 1 ulp**（`x-bitwise-count-A2.txt`）：这就是 D385，段 C 做。所以嵌套小水滴的逐位断言只挑了原码与官方本来就逐位相等的见证。
3. **夹具 `ow-stack-f32-distance.osu` 第 4 行注释的行号错了**（应为 `Vector2Extensions.cs:51-54`）：改夹具会改 oracle 的夹具哈希，段 C 重生成 oracle 时一起改。

**接下来**
- 段 B（`CatchRuleset.ts` 的接盘移动）现在可以开工，从集成分支起。
- 段 C 做 D385 与 D393。

## 段 B 派发（2026-10-30，leader）

- `lane/19i` 快进到 `<pruned>`，haiku max，不开浏览器，不跑 oracle。[brief](../lane-reports-2026-10-01/19i-evidence/segB-brief.md)。
- 范围：
  - `moveCatcher` 与 `resyncCatcherPosition` 两份的每帧位置、越过目标就贴住、超级冲刺的方向，逐行一致；
  - `judge` 与重放两处的 `positionDifference`。
- leader 读官方核过：
  - 每帧位置是 `(float)(X + Speed * dir * ElapsedFrameTime)`（`CatcherArea.cs:88-91`），夹取在 float 上（`:122-133`）；
  - 接住超级冲刺果实时，`positionDifference` 是 float 减（`Catcher.cs:252`），`1000.0 / 60.0` 是 double（`:253`）。所以「段 A 审查」记的两处 `1000 / 60` 不用改。
- 验收：
  - 单测写在 `CatchRuleset` 的公开接口上，期望值照官方算式写成字面量：B1 接盘贴边、B2 seek 与直播逐位一致、B3 超级冲刺；
  - B3 造不出的，写明搜过的范围；
  - 六根拔线；
  - `npm run check` 退出 0。

## 段 B 审查（2026-10-30，leader；修复轮 B2 已派）

实现方的报告写在它的返回文本里，证据在 `lane/19i` 工作树的 `.tmp/19i/evidence/segB/`，并入时入库。

**交付**
- `CatchRuleset.ts` 的六处 float 步：直播与 resync 的每帧位置、两处超级冲刺方向、两处速度里的位置差。
- 新单测 `CatchRuleset.float.test.mts` B1–B3，改动之前三条都红：
  - B1：旧实现在第二帧末的位置差 1 ulp，边缘的水果判成 Miss，官方是 Great；
  - B2：seek 与直播到第 6 帧的位置；
  - B3：超级冲刺第 4 帧的位置。
- M6 的容差从 1e-6 放到 1e-3。
- 超出 brief 的一处：`frameTimesMs` 记下直播每次 `advance()` 的时刻，resync 按它分段。按住一个键时，seek 与直播的位置因此逐位相等；不这样分段，N = 12、24、60 帧时差 2、4、10 ulp。
- 拔线 6 根，4 根被单测抓住。两处超级冲刺方向的 fround 在两个 float 相减时是恒等（200 万对探针 0 处不一致），拔线不可能红，保留是为了照官方的写法。

**leader 复核**
- 逐文件重跑：float 3/3、seek 8/8、seekProperty 4/5，红在 catch 的种子 4011、步长 50、非网格 M，与报告一致。
- 读 diff：六处与出处对上，即 `CatcherArea.cs:89-91`、`Catcher.cs:252`、`:302`。
- 检查链退出 1，就是 seekProperty 那一条。

**裁定**
1. **seekProperty 只对 catch 的非网格 M 放宽 `catcherX`**，容差为 4 个 float ulp。其余字段，以及网格对齐的 M、「前进回 T」两条，都仍逐位比较。
   - 原因：非网格 M 的最后一段，「只播放到 M」是一次 `advance(M)`，`seekTo` 的尾巴照 26d 契约按 1000/60 分步。接盘位置每步舍入成 float，所以位置与怎么分段有关。
   - 不选实现方的 B 案：把「只播放到 M」也改成 1000/60 分步，等于拿实现去测实现。
   - 不选 C 案：尾巴一步到位会改三条既有的 health 契约。
2. **`seekTo` 尾巴的分步也记进 `frameTimesMs`**，它的语义改成「产生当前状态的那串 `advance()` 调用」。截断改到 F0。补一条单测：非网格 seek 之后再 seek 回网格帧，位置要逐位相等。
3. M6 的 1e-3 接受，来源同第 1 条。
4. 官方「同一帧已经处理过超级水果就不再改超级冲刺状态」的守卫（`Catcher.cs:243-259`），本仓 `CatchRuleset.ts:30-32` 的头注释写着没做，但一直没登记。现在登记 **D395** → 本票段 C。

**比较过、不登记**：官方回放里接盘位置取自回放帧，在帧间插值（`CatcherArea.cs:83-91`、`CatchFramedReplayInputHandler.cs`）。本仓回放只记动作，按观看时的帧重新积分（`src/replay/types.ts` 头注释、`player.ts` 头注释）。两边都不保证回放与直播逐位相同：官方插值，本仓按帧积分。改成记位置要改 25 号票定的回放格式，不在本票。

**修复轮 B2**：已派给同一个实现方，不开浏览器。检查链要退出 0。

## 修复轮 B2 审查与段 B 并入（2026-10-30，leader）

**交付**：实现方的报告写在返回文本里，证据入库在 [19i-evidence/segB/](../lane-reports-2026-10-01/19i-evidence/segB/)，修复轮的在 `fix2/`。

- 裁定 1：做了。
  - seekProperty 加了 `offGridFloat` 分支，只对 catch 非网格 M 的「回退到 M」把 `catcherX` 放宽到 4 个 f32 ulp，其余字段仍逐位比。
  - 实测差：200 个种子、400 次非网格比较，最大 2 ulp，分布是 0 ulp 374 次、1 ulp 22 次、2 ulp 4 次（`fix2/robust-seekprop-catch-200.txt`）。网格对齐与「前进回 T」共 1200 次，没有一次不一致。
- 裁定 2：做了。
  - `frameTimesMs` 改成产生当前状态的那串 `advance()` 时刻，同一时刻不重复记；`seekTo` 截断到 F0，尾巴的分步照常记入。
  - 依据：每次 `advance()` 恰好写一条掉血日志（`fix2/notes-drainlog.txt`），所以 F0 与 M 之间没有直播帧。
  - 新单测 B4：按住右移，直播到 200，seekTo(235)，再直播到 300，然后 seekTo(250)，接盘位置要与直播到 250 时逐位相等。改动前红：实际 381，直播是 381.0000305175781。
  - 裁定里写的 M = 525 判不出差别：接盘 512 ms 时就撞墙了，所以改用 235。
- 检查链退出 0，单测 5362/5362（`fix2/check-final.txt`）。

**拔线**（`fix2/mutations-a.txt`、`mutations-b.txt`）
- M1a、M1b、M3a、M3b 照旧红。
- M2a、M2b 等价，不可能红。
- 新加两根：
  - M4（去掉 `resyncCatcherPosition`）红 float、seek、seekProperty；
  - M5（尾巴不记帧）只红 B4。seekProperty 在 200 个种子下也抓不住它，所以 B4 是裁定 2 唯一的守卫。

**leader 复核**
- 逐文件重跑：float 4/4、seek 8/8、seekProperty 5/5、`CatchRuleset.test.mts` 20/20。
- 读 diff：seekProperty 的放宽只在 `offGrid && opts.offGridFloat` 分支里，网格对齐与「前进回 T」仍是原来的 `deepEqual`。
- 在自建副本里复现 M5（`seekTo` 末尾把帧日志再截回 F0）：只红 B4，消息与报告一致。

**实现方提给 leader 的几条**
1. 容差余量只有 2 ulp（实测最大 2，阈值 4），接受。舍入层面的缺陷由 B1–B4 的逐位断言与网格对齐 M 的比较守着，不靠这条容差。
2. 代码注释里的「裁定 N（19i 段 B）」指向本票「段 B 审查」的裁定，指针有落点。
3. `CatchRuleset.seek.test.mts:238`、`:364`、`:430` 等处的注释指向早已不在的 `.tmp/26…` 复现脚本，这是 26 号票的历史出处，HEAD 里本来就有，`src/` 下还有十来处同类。不登记：注释正文已经写清复现的要点，指针只标来源，不影响行为。

**并入**：`lane/19i` = `f77bed8d`，合并提交 `c6692ae4`。合并态检查链退出 0，单测 5402/5402，日志在 [merge-2026-10-30/check-31addbd0.txt](../lane-reports-2026-10-01/merge-2026-10-30/check-31addbd0.txt)。

**下一段**：段 C 做 D385（juice 嵌套物件路径在 float 上求值）、D393（catch 难度 Movement 的 float 步）、D395（同一帧的超级冲刺守卫）。要重生成 oracle，需要 `19i/.tmp/diffcalc-oracle`，所以工作树先留着。

## 段 C1 派发（2026-10-30，leader）

段 C 拆成两段：
- **C1**（现在派）：
  - D395 写代码，即同一帧的超级冲刺守卫；
  - D385 与 D393 只在副本里做实验、量读数，路径 float32 与 catch 难度的 float 步分开量、合起来量。
  - 不跑 dotnet，只读已有的 oracle 产出。
  - haiku max，不开浏览器，`lane/19i` 从集成分支 `<pruned>` 起。[brief](../lane-reports-2026-10-01/19i-evidence/segC1-brief.md)。
- **C2**：按 C1 的读数定 D385、D393 怎么改。`ow-stack-f32-distance.osu` 注释里的行号要重生成 oracle，也放在 C2 一起做。

为什么先量：A2 的实验只改了 catch 难度的三处 float 步，有 18 条作业反而更偏。嵌套物件的 X（D385）也进难度计算，两处可能互相牵连。`sliderPath.ts` 也是 osu 的路径，改它要先知道 osu 的读数怎么动。

## 段 C1 审查（2026-10-30，leader；修复轮 C1b、测量 C1m 已派）

证据入库在 [19i-evidence/segC1/](../lane-reports-2026-10-01/19i-evidence/segC1/)。实现方不做 git 写操作，代码由 leader 按路径提交：`lane/19i` = `0119c6fa`。

**交付（D395）**
- `CatchRuleset.ts`：
  - 字段 `lastHyperDashStartMsState` 对应官方 `lastHyperDashStartTime`，只经 `setHyperDashState()` 写入：清除时置 null，开始时记当帧的 `trackTimeMs`（官方 `Catcher.cs:297`、`:308`）。
  - `judge()` 的 fruit/droplet 分支与 `resyncCatcherPosition()` 各判一次守卫（官方 `:247`）。
  - `undo()` 回退快照，载入谱面时清空。文件头那条「未实现」改成指向实现。
- 新单测 `CatchRuleset.hyperDashSameFrame.test.mts` 4 条：超级水果先判、普通水果先判（对照）、回退到那一帧之前、回退到那一帧之后。改动前红 3 条，对照那条绿（`red-D395-before-final.txt`）。
- 拔线三根（`mut-m1/2/3.diff.txt`）：
  - M1 去掉 `judge()` 的守卫：红 T1、T3、T4；
  - M2 `undo()` 不复原守卫字段：红 T3；
  - M3 重放不判守卫：红 T4。
- 检查链退出 0，单测 5406/5406。

**leader 复核**
- 逐文件重跑：同帧 4/4、`CatchRuleset.float` 4/4、`CatchRuleset.seek` 8/8、`CatchRuleset` 20/20、`seekProperty` 5/5。
- 读 diff，对照官方 `Catcher.cs:205-259`、`:262-275`、`:285-310`。

**第 2 部分（D385、D393 的测量）没交**：`progress.txt` 最后一行（10:05:15Z）写着开始第 2 部分，证据目录里没有它的产出。改派测量方 C1m，见下。

**裁定**
1. **「同一帧」= 同一次 `advance(trackTimeMs)`**：接受。官方 `Time.Current` 是这一帧的时钟读数。本仓一次 `advance()` 判定的物件，`judgedAtMs` 都等于这次的 `trackTimeMs`（`judge()` 头注释）。
2. **回退时守卫字段按快照复原，不照官方 `OnRevertResult`**：接受。
   - 官方回退只在 `HyperDashing` 与判定时记下的值不同时，调 `SetHyperDashState(2)` 或 `SetHyperDashState()`（`Catcher.cs:268-274`）。这是近似：目标取默认的 -1，倍率取 2，`lastHyperDashStartTime` 记成回退时刻。
   - 本仓 seek 的契约是「与直播推进到同一时刻一致」（`seekProperty.test.mts`），快照比官方的近似更贴这条契约。
   - 守卫字段与超级冲刺的其余字段同一组，一起按快照走。
3. **D398**：超冲收位那次清除不进判定栈，`seekTo` 落在开始冲刺的判定与收位之间时，冲刺状态与直播不一致。
   - 读数（`probe-overshoot-seek.txt`）：直播 1001 是 {x 286，冲刺中}；`seekTo(1001)` 之后是 {x 286，未冲刺}；再 `advance(1002)`，x = 286.5，直播是 316。
   - 改动前的 HEAD 上也是这样，不是 D395 引入的。实现方为此把 T3 的回退起点挪到收位之前，所以 T3 没有覆盖这种情况。
   - 登记 **D398** → 本票修复轮 C1b。病根在 `CatchRuleset.ts` 的 seek，这个文件正由本票占着；段 B 也刚改过 seek 的帧日志。
4. **D399**：香蕉判定在官方会清除超级冲刺，本仓不会。
   - 官方 `OnNewResult` 只有两处提前返回：不是 palpable 物件（`Catcher.cs:212`），以及 TinyDroplet（`:241`）。
   - 香蕉是 palpable 物件（`Objects/Banana.cs:17`、`Objects/Drawables/DrawableBanana.cs:13`），又没有冲刺目标（`Beatmaps/CatchBeatmapProcessor.cs:214-216`），所以每个香蕉判定都走到 `SetHyperDashState()`（`:258`）。
   - 本仓 `judge()` 的注释「banana 同样不参与（它从不携带 `hyperDashTarget`）」把「不开始」当成了「不清除」。
   - 实现方在 `progress.txt` 里点出，leader 回源核过。登记 **D399** → 修复轮 C1b。

**派发**
- **修复轮 C1b**（haiku max）：D398、D399，[brief](../lane-reports-2026-10-01/19i-evidence/segC1b-brief.md)。改 `CatchRuleset.ts`，新建单测，`seekProperty` 给 catch 加冲刺状态的比较。
- **测量 C1m**（haiku max）：段 C1 brief 第 2 节原样做，[brief](../lane-reports-2026-10-01/19i-evidence/segC1m-brief.md)。
  - 两位在同一工作树，文件不重叠：C1m 只写 `.tmp/19i-c1m-*` 与 `segC1m/`，不跑检查链。
  - C1m 的副本用 `.tmp/19i/c1m-copy.tmp.mjs` 建：拷完把 `src/` 换回 HEAD，并核对与 HEAD 逐字节相同，避免量到 C1b 改了一半的代码。
- 起点：`lane/19i` 并入集成分支之后的提交，写在派发消息里。

## 修复轮 C1b 与测量 C1m 审查（2026-10-30，leader；段 C2 已派）

### 修复轮 C1b（D398、D399）

接受。代码由 leader 按路径提交：`lane/19i` = `87486ed1`（`CatchRuleset.ts` 与两份新单测）。证据入库在 [segC1b/](../lane-reports-2026-10-01/19i-evidence/segC1b/)。

**leader 复核**
- 逐文件重跑：香蕉 5/5、seek 后冲刺 4/4、同一帧 4/4、`CatchRuleset.seek` 8/8、`CatchRuleset` 20/20、`CatchRuleset.float` 4/4、`seekProperty` 5/5。实现方检查链退出 0，单测 5415 条。
- 改动前的代码上两份新单测红 6 条（D398 三条、D399 三条，`final-red-base.txt`）；拔线 M1、M2 各红 3 条，M3 红 1 条，与报告一致。
- 读 diff，对照官方 `Catcher.cs:212`、`:241`、`:247`、`:258`、`:333-335`、`:360-364`。

**裁定**
1. **做法 (a) 接受**：seek 时冲刺的六个字段由 `resyncCatcherPosition` 的重放写回。判定栈 `undo()` 里同名字段的回退保留，紧接着被写回覆盖。
2. **重放的分段点含 tinyDroplet 与香蕉**：接受。现在只有实现方的 fuzz 守着它（M4 去掉 tinyDroplet 分段 161/900 不一致，M5 去掉香蕉分段 143/900），检查链里没有确定性单测。补单测归修复轮 C3。
3. **非网格 seek 的残差**：
   - 实现方拿「一次 `advance(M)`」当参考，得 108/900 不一致。这不是契约：段 B 裁定 1 已定，`seekTo` 的尾巴按 1000/60 分步。
   - 改用同样分步的尾巴当参考，仍有 35/900 不一致（`tailref-track.txt`：forwardBack 49、tf 7、x 28、ts 3）。其中 seed 30023、步长 50、M = 2690.35 那次「前进回 T」，score 是 197406，直播是 409067。原因没查。
   - `seekProperty` 的网格对齐与「前进回 T」1200 次全一致（段 B 修复轮）。fuzz 的参考与它不同，所以先要判定这 35 次是 fuzz 自己的问题还是 seek 的缺陷。
   - 登记 **D404** → 修复轮 C3（C2 之后）。
4. `CatchRuleset.hyperDashSameFrame.test.mts` 里那条「另一个问题（见报告）」的注释已过时（D398 已修），C3 顺手改。

### 测量 C1m（D385、D393）

接受。证据入库在 [segC1m/](../lane-reports-2026-10-01/19i-evidence/segC1m/)：规则表 `notes-rules.txt`（末尾有行号修正，冲突时以修正为准）；四组读数在 `X0/`～`X3/`；副本 diff 在 `X1-diff.txt`～`X3-diff.txt`；量法脚本在 `scripts/`。

**leader 复核**：用实现方的 `c1m-copy` 重建了 X0、X3 两份副本，都打印「与 HEAD 不同 0 个」。X3 打上 `X3-diff.txt`，四样读数各跑一遍（`leader-verify/`），与报告逐项相同：
- catch 星级：X0 23/72 逐位（最大偏差 1.45e-8），X3 54/72（2.74e-9）；
- osu 星级：X0 186/330（1.41e-7），X3 205/330（3.37e-8）；
- catch 嵌套 X：X0 1807/2386，X3 2302/2386，最大 1 个 ulp；
- osu 滑条终点：endX 111 → 192、endY 102 → 149（共 228 个）；x、y、堆叠高度 849 个四组都逐位。

X1、X2 没有复跑，数字取自报告。

**裁定**
1. **分母是 72**。段 A 的 90 里有 18 条来自已撤的 `ow-superdash-d4d` 见证（`segA/mutations-notes.txt:46`）。D393 那一行照改。
2. **juice 的 `endPos`**：官方 `JuiceStream.cs:141` 的 `EndX` 只有编辑器读（`Edit/CatchDistanceSnapProvider.cs:22`），难度与转谱都不读。段 A 那句指的是 juice 尾那个嵌套水果的 X（`objectModel.ts:152`，规则表 B20 的修正），X2 已经包含。
3. **C2 照官方改，不按命中数挑**：A、B 两张表里标 ✗ 的，官方在 float 上做的都改。X1、X2 的读数只说明方向对：osu 星级变好 63 条、变差 0 条；catch 转 catch 的 54 条全部逐位；catch 嵌套 X 修好 547 个。
4. **改在共用的路径求值这一层**（`sliderPath.ts`），不只改 catch 转谱那一路。`positionAtProgress` 是 osu 滑条与 catch 转谱共用的，只改一路就得复制一份 float 求值。
5. **容差**：
   - 星级的 `CHECK_PRECISION = 1e-5` 是 ppy 自己测试的精度，不收紧。
   - catch 嵌套 X 收紧到逐位，查不完的放进显式残差表，每条 1 个 float ulp。理由是 catch 判定在 float 上比，X 差一个 ulp 就能翻转贴边的判定（D385）。
6. **残差的查法与顺序**：先查量法里 456 个没配上 oracle 的嵌套物件，再查 tinyDroplet（X3 剩下的 84 个里有 68 个是它，X2 新错的 52 个里有 50 个），最后查星级。停止信号：连续一轮查不出新的、有官方出处的 float 步。
7. **工区外写入**：C1m 的一条后台命令连写成 `a && b &`，输出落进了 `C:/Program Files/Git/catch-x.stdout.txt` 与 `osu-slider.stdout.txt`（各 741 字节，内容是 node 找不到模块的报错）。照规矩不删。C2 brief 写明后台命令一条一条写。

### 段 C2 派发

- 档位 haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/19i-evidence/segC2-brief.md)，起点 `lane/19i` = `87486ed1`。
- 内容：照官方改两张表的 float 步；catch 嵌套 X 收紧到逐位并建残差表；按裁定 6 查残差；拔线。
- 修复轮 C3（D404 与裁定 2、4）等 C2 交回之后再派：C2 改了接盘位置的来源，C3 的 fuzz 要在新代码上跑。

## 段 C2 审查（2026-10-30，leader；修复轮 C2-F1 已派）

实现方的报告写在返回文本里，证据在 `lane/19i` 工作树的 `.tmp/19i/evidence/segC2/`，关票时入库。代码由 leader 按路径提交在 `lane/19i`（`60edadbb`，8 个文件）。

**交付**
- C1m 的 X3 二十块全部打上（路径近似、圆弧、贝塞尔细分与拆段、Catmull、`calculatedLength`、`interpolateVertices` 的 float 步；堆叠 `endPos`、`pathEndPos` 的 float 和；catch 移动评估三处 float 除法、`halfCatcherWidthForDifficulty`、juice 嵌套 X）。
- 加一步 H1：滑条延长段的方向单位化按 `dir × fround(1 / len)`。
- 读数（X0 → X3 → C2）：
  - catch 星级逐位相等 23 → 54 → 72/72；
  - catch 嵌套 X 2263 → 2758 → 2842/2842；
  - osu 滑条终点 186/201 → 219/222 → 228/228；
  - osu 星级 186 → 205 → 214/330，其余都在 1e-5 内。
- `oraclePlayable.test.mts` 去掉 `CATCH_X_TOLERANCE`，全部 catch X 逐位比，残差表为空。新增 5 个单测。拔线 m1–m13，m6 是等价突变（0.5 乘 float 只改指数，`fround` 是恒等），不加测试。检查链 5420/5420。

**leader 复核**
- 逐文件复跑：oraclePlayable 95、oracle 490、sliderPath 9、stacking 10、catch calculator 6、osu calculator 15，全过。
- H1 回源：osuTK `src/osuTK/Math/Vector2.cs:171-185`（`Normalized()` 调 `Normalize()`：`float scale = 1.0f / this.Length; X *= scale; Y *= scale;`），`Length` 在 `:103-109`（`(float)System.Math.Sqrt(X * X + Y * Y)`）。该文件最后一次改动是 2018-11-01，osu-framework 2026.629.0 引用的 `ppy.osuTK.NS20` 1.0.211 在它之后，所以就是这份。实现方报的是「按 oracle 读数推断」，现在有了出处。
- H4 回源：`osu.Game.Rulesets.Osu/Difficulty/Preprocessing/OsuDifficultyHitObject.cs:332` 是 `LazyEndPosition = slider.StackedPosition + slider.Path.PositionAt(endTimeMin)`，即 (Position + StackOffset) + PositionAt；本仓 `src/difficulty/osu/objectModel.ts:227` 是 (Position + PositionAt) + StackOffset。

**裁定**
1. **接受 C2。**
2. **H4 照官方改**：实现方预测、副本读数都成立（osu 星级 214 → 225/330，`ow-old-stack-v5` 那一簇 3.37e-8 → 4.4e-16）。`objectModel.ts` 不在 C2 的清单里，实现方没改、先报，做法对。修复轮 C2-F1 授权只改这一处，配 seam 上的单测（v5 的星级与 oracle 差 ≤ 1e-12）与拔线。
3. **H1 的注释改成 osuTK 的出处**，不再写「推断」。修复轮 C2-F1 一起做。
4. **剩下 105 行 ≤ 7.1e-15 不追**：float 步已经穷尽（位置、catch 全部逐位），剩下的是双精度运算顺序与数学库最后一位的差，离 `CHECK_PRECISION` 1e-5 远；ppy 的难度测试同样按 1e-5 比。段 C 的停止信号（一整轮找不到新的有官方出处的 float 步）以 H4 为最后一步。
5. **工区外写入**：实现方一条 `git show … > ~/.nowhere` 把 osu-framework 的 `PathApproximator.cs` 整份写到了工区外（44,556 字节）。照底线不删，报给所有者一次。修复轮的消息里要求以后只用管道接 `sed -n`。
6. D385、D393 在 `lane/19i` 上修好，19i 并入集成分支时核销。D404（seek 之后 35/900 不一致）留给段 C3：先在 C2 之后的代码上重跑同一个 fuzz，看是不是嵌套 X 的 float 差造成的。

## 修复轮 C2-F1 审查与段 C3 派发（2026-10-30，leader）

**C2-F1 接受**，代码由 leader 按路径提交：`lane/19i` = `930144e8`（3 个文件）。证据在工作树 `.tmp/19i/evidence/segC2/fix1/`，关票时入库。
- `objectModel.ts`：LazyEndPosition 改成 (Position + StackOffset) + PositionAt 两次 float 加法，官方 `OsuDifficultyHitObject.cs:333`（leader 先前写的 332 有误，333 是对的）。嵌套物件位置仍是 (Position + PositionAt) + StackOffset（`Slider.cs` 的嵌套位置、`OsuHitObject.cs:76` 的 `StackedPosition`）。
- `calculator.test.mts` 新增一条：`ow-old-stack-v5` 的 22 个作业星级与 oracle 差 ≤ 1e-12。拔线（改回旧顺序）19 个作业超差、红，最大 3.37e-8。差异只来自那张谱面第 19 个滑条，x 差 2 个 float ulp。
- `sliderPath.ts` 的 Normalize 注释改成 osuTK 出处。
- leader 复跑 `osu/calculator.test.mts` 16/16；实现方检查链 5421/5421，26 个相关文件 740 条全过；osu 星级 225/330 逐位相等，其余 ≤ 7.1e-15。

**零长度方向的守卫**（实现方报出）：`sliderPath.ts` 的 `len = … || 1` 早于 C2。官方在最后两个路径点重合时 `Normalized()` 得 NaN，位置变 NaN。官方只在子路径首点与上一段末点相同时去重（`SliderPath.cs:319`），同一段里重复的控制点会留下重合的相邻点，所以这种情形到得了。裁定：**保留守卫，作为有意的偏离**。理由是 NaN 位置会一路进渲染与判定，照官方做没有可见的 parity 收益。段 C3 在守卫旁写明。

**段 C3**（不开浏览器，sonnet xhigh：D404 要先诊断），[brief](../lane-reports-2026-10-01/19i-evidence/segC3-brief.md)，起点 `930144e8`：
1. 在 C2 之后的代码上重跑 C1b 的两个探针，看 35/900 变没变；
2. 按契约（段 B 裁定 1）定性剩下的不一致是探针的参考错了，还是 `seekTo` 有缺陷，是缺陷就修、配确定性单测与拔线；
3. 重放把 tinyDroplet、香蕉当分段点的两条确定性单测（C1b 裁定 2），M4、M5 各红；
4. `hyperDashSameFrame` 过时的注释（C1b 裁定 4）、零长度守卫的偏离注释。

## 段 C3 审查（2026-10-30，leader；修复轮 C3-F1 已派）

实现方（sonnet xhigh）的报告写在返回文本里，证据在工作树 `.tmp/19i/evidence/segC3/`，关票时入库。代码由 leader 按路径提交：`lane/19i` = `8839eb5c`（3 个文件）。

**D404 定性：探针的参考写错了，`seekTo` 没有缺陷**
- 在 `930144e8` 上重跑 C1b 的探针：track 35/900、random 5/360，与 C1b 的读数逐字节相同，C2 的 float 改动没有改变它。
- 不一致只出在排在别的非网格 seek 之后的那几次：第一次 seek 0/386（random 0/392），之后 35/514（random 46/508）。C1b 的参考用新实例只播网格帧再接尾巴，而被测实例在前一次 seek 后又前进回末尾，路径里已有前一次的尾巴帧，两边的帧切法不同。
- 换成三种与契约一致的参考（重放被测实例自己的帧日志、只用公开接口的独立路径模型、每次新建实例），track 与 random 都是 0/900；随机游走（连续非网格 seek 加前进）0/1470、0/1466，终版再跑 400 张 0/3865。
- 最小例子（seed 30090，两个物件）：第一个分叉是超级冲刺起点，原因是水果在两边落在不同的帧上判定。seed 30023 那次 score 197406 对 409067，比的是「seek 之前的快照」与「seek 之后前进回同一时刻」，两条路径的帧不同：两个水果在 seek 之前同在 2700 那一帧判定，官方同一帧守卫（`Catcher.cs:247`）不清冲刺；seek 之后分在两帧，清了。
- 这就是段 B 裁定 2 的后果：seek 到非网格点再回到原时刻，判定帧可能与第一次直播不同（track 7/900、random 5/900）。是已接受的性质，不是缺陷。

**交付**
- `CatchRuleset.seekSplitPoints.test.mts` 2 条：两个水果同帧判定触发冲刺，冲刺越过目标之后与下一帧之间各放一个 tinyDroplet 或香蕉；期望值是同一谱面同一输入直播到那一帧的快照。M4（去掉 tinyDroplet 分段）、M5（去掉香蕉分段）各红一条。
- `hyperDashSameFrame` 的过时注释改成现状（C1b 裁定 4）；`sliderPath.ts` 零长度守卫旁写明有意偏离（C2-F1 审查的裁定）。
- 检查链 5423/5423（= C2 的 5420 + C2-F1 的 1 + 本段 2）。

**leader 复核**：复跑 seekSplitPoints 2/2、hyperDashSameFrame 4/4、seekProperty 5/5；读了两处注释的 diff。

**裁定**
1. D404 定性接受，`seekTo` 不改，19i 并入时核销。
2. **修复轮 C3-F1**：检查链里没有东西守着「连续几次非网格 seek、中间夹着前进」这条契约，D398 那类缺陷当初只有 fuzz 抓得到。把独立路径模型并进 `seekProperty.test.mts`，固定种子、10 s 以内；拔线「重放只按网格帧、丢掉先前的尾巴帧」必须红。
3. 实现方一条 Bash 报了 `~/AppData/Local/Temp: Is a directory`：重定向的目标是目录，写入没有发生。

## 修复轮 C3-F1 审查与关票（2026-10-30，leader）

实现方（sonnet xhigh）的报告写在返回文本里。证据入库在 [19i-evidence/segC3/](../lane-reports-2026-10-01/19i-evidence/segC3/)：
- `fix1/`：属性的拔线 `mutations.txt`、检查链；
- `probes/`：段 C3 的探针、最小例子与路径模型原型，`.tmp.mjs` 改名为 `.mjs.txt`。

段 C2 的证据同时入库在 [19i-evidence/segC2/](../lane-reports-2026-10-01/19i-evidence/segC2/)。

**交付**：`seekProperty.test.mts` 末尾加一组 catch 属性：连续几次非网格 seek，中间夹着前进。代码由 leader 按路径提交：`lane/19i` = `<pruned>`，只加 188 行。
- 参考是路径模型：测试自己维护直播实际走过的帧序列，按段 B 裁定 1 的契约更新。每次比较时新建实例，只经公开的 `advance` / `applyInput` 按这份序列重放，不读被测实例的内部日志。
- 谱面是 200 张随机谱面，每张 16 步，70% 是随机 seek，30% 是网格前进。
- 覆盖下限自检取实测值的一半：带此前尾巴帧的 seek ≥ 800，超级冲刺中 ≥ 45，已判定 tinyDroplet ≥ 1000，已判定香蕉 ≥ 1000。
- 拔线：
  - 「重放丢掉尾巴帧」红：种子 41007，第 13 次 seek，x 差约 4.5e-5。这根只有路径里带着此前的尾巴帧才红，正是这组属性要守的那一类。
  - 去掉 tinyDroplet 分段、去掉香蕉分段各红。
  - 去掉 D398 的超级冲刺字段写回：**没抓住**。触发窗口只有几毫秒，随机 seek 碰不到。这一类仍由 `CatchRuleset.hyperDashSeek.test.mts` 守，它在这根拔线下红 3 条。

**leader 复核**
- 复跑 `seekProperty.test.mts`：6/6，新属性 1.03 s（同机另有两个 agent 在跑）；读了新属性的契约注释与参考的构造。
- 实现方的检查链退出 0，单测 5424/5424。

**裁定**
1. **接受。** 路径模型属性守的是「连续非网格 seek」那条契约；D398 那种窄窗口的缺陷由确定性单测守，两者分工写在属性的注释里。
2. 实现方报的「400 张时单独跑 1.5–2.2 s，在整个文件里跑 7.6–7.9 s」原因没查，它改成了 200 张。检查链里这组只占约 1 s，不追。

**并入与关票**
- `lane/19i`（`<pruned>`）并进集成分支，合并提交 `378d7c26`。
- 合并态检查链退出 0，单测 5497/5497。
- 核销：D373（票本身）、D384、D387（段 A 并入 `40b1fcf1`）、D385、D393（段 C2）、D395（段 C1）、D398、D399（修复轮 C1b）、D404（段 C3 定性、C3-F1 补属性）。
- **给 22f**：`lane/22f` 并入前，在合并后的树上重跑 `osuRandom.test.mts` 与 22f 的 oracle 比对（「与 22f 的关系」）。段 C2 又改了滑条路径的 float 步，osu 滑条终点、堆叠后的坐标都会变；官方值不变，本仓应当更接近官方。已记进 22f 票面。
