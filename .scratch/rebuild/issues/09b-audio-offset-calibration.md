# 09b：音频偏移：全局值 + 建议值 + 节拍器敲击向导（追加票）

**Status:** done

**阻塞于**：**32c**（设置页抽屉的音频分区，同改 `SettingsScreen.svelte`，必须串行）；**29 已关**（本地成绩里要有命中误差——开工时先确认它从哪来）。
**性质**：功能补漏（功能）。**起因**：45 号对账（2026-10-14）查出 spec 故事 341、342、369、370、371、372、520 从未开票。Q9 裁定。

## 现象

- **播放偏移的管道在，零调用方**：`src/engine/AudioClock.ts:246` 的 `setUserOffsetMs(ms)` 与 `:250` 的 `userOffsetMs` getter 都在，文件头注释写着「设置校准向导/设置页写入的全局偏移。不分谱面/曲目集，全站只有这一个值」——**全仓没有调用方**，所以用户偏移恒为 0。
- **设置里没有音频偏移项**，没有节拍器敲击向导，没有「按近期命中误差算建议偏移 + 手动采纳」，也没有历史散点。
- DEBTS 和任何票面都没有一行提到这些故事。
- **谱面级偏移已被 Q9 裁掉**（`spec.md:1856`），只做一个全局值（故事 372）。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Overlays/Settings/Sections/Audio/OffsetSettings.cs`：音频设置分区里偏移项的位置与顺序。
   - `osu.Game/Overlays/Settings/Sections/Audio/AudioOffsetAdjustControl.cs`：控件形态——当前值、调整步进、重置按钮、**建议值怎么展示、采纳按钮的语义**（故事 371：必须手动点一次）。
   - `osu.Game/Screens/Utility/LatencyCertifierScreen.cs`：**独立的顶屏向导**（已核实它在 `Screens/Utility/` 下，是独立屏，不是弹窗——这与 `restart-2026-09/issues/25-*.md` 的裁定五「历史统计 + 一键采纳做成设置页内的控件；节拍器向导做成从设置进入的独立屏」一致）。
     - 覆盖：节拍器怎么发、敲击怎么判定「准」、多少次敲击后给结果、算法是什么（均值？去掉离群的均值？）、结果怎么回填。
   - `osu.Game/Screens/Play/PlayerSettings/BeatmapOffsetControl.cs`：**建议偏移由命中误差统计得出**的那套算法（平均误差？中位数？样本筛选？），以及历史散点的形态。**谱面级那一半不做**（Q9），只借它的算法。
2. **实现**：
   - 全局偏移设置键 + `AudioClock.setUserOffsetMs` 接上调用方；
   - 设置页音频分区的偏移控件（当前值 + 建议值 + 采纳按钮）；
   - 独立向导屏（从设置进入）；
   - **建议值的来源**：近期几局真实游玩（不受计时类 mod 干扰、样本量足够）的命中误差滚动平均——开工时先确认命中误差从哪里取（29 号票的本地成绩里有没有？还是得从回放重算？plan.tsv 的 filenote 点名「需先确认回放重算是否可得」）；
   - 历史散点图。
3. **绝不自动生效**：故事 371 明确要求必须手动点一次。
4. **音源**：向导的节拍器复用 `src/mods/metronome.ts` 的合成音源，不新写一份。

## 验收条件

1. 规则表逐条带出处，含建议值的采样与筛选规则。
2. 单测：向导的判定算法在已知敲击序列上给出已知结果；建议偏移的滚动平均在已知误差序列上等于手算值；「样本不足不给建议」的边界。
3. 🔴 **端到端从真实入口**（设置页 → 音频分区）：
   - 改全局偏移后，读 `AudioClock` 的实际输出偏移跟着变（读真实状态）；拔线必须红。
   - 从设置进入向导屏、敲 N 次、得到一个偏移值、确认后回填到设置里（走完整往返）；拔线必须红。
   - **建议值出现后，不改设置页的值，直接开局游玩，读实际偏移仍是旧值**（证明没有自动生效）；拔线（让它自动生效）必须红。
4. 回归：`tests/gameplay-rate-wiring.spec.ts`、`tests/32b-settings-reach-game.spec.ts`、09 号票的时钟单测；`npm run check` 退出 0。
5. 视觉循环 ≥3 轮：偏移控件、向导屏、散点图。

## 红线 / 约束

- port 块：**42520**。
- `src/settings/SettingsScreen.svelte` 排在 32c 之后串行。
- **素材边界**：节拍器音源是自写合成的 16-bit PCM WAV（`CLAUDE.md`），不得引用官方音效名。

## 第一阶段派发（2026-10-29，leader）

- 只读，不开浏览器，haiku max；借 leader 的工作树，笔记写在 `.tmp/09b/`。[brief](../lane-reports-2026-10-01/09b-evidence/seg1-brief.md)。
- 阻塞改写：32c 已关；设置页的分区与搜索正在 **32d** 照官方重排（`lane/32d`），本票改 `SettingsScreen.svelte`、`settingsSearch.ts` 的那一段排在 32d 并入之后。
- 票面「要建什么」第 1 条把 `osu.Game/Screens/Utility/LatencyCertifierScreen.cs` 当成节拍器敲击向导，这一点没核过。第一阶段先核它是什么；官方没有敲击向导的话，向导照 spec 故事 341、369、520 设计，并写明哪些是推的。
- 建议值的统计在官方是 `osu.Game/Configuration/SessionAverageHitErrorTracker.cs`，票面没点名，补进规则表。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记与官方源码副本入库在 [09b-evidence/seg1/](../lane-reports-2026-10-01/09b-evidence/seg1/)（`notes-01-offset-rules.txt` 规则表、`notes-02-local.txt` 本仓现状、`notes-03-design.txt` 设计与待定项 D1–D11、发现 F-1–F-6）。

**leader 回源核过的**（`pinned-b11b274d`）
- `osu.Game/Configuration/SessionAverageHitErrorTracker.cs:35-58`：每局结束取一个点 =（这一局开始时的全局偏移，这一局的命中误差中位数）；跳过含 `!UserPlayable` 或 `IHasNoTimedInputs` 的 mod 的局（`:40`）；全部 `HitEvents` 少于 50 条跳过（`:43`）；最多存 50 个点，只在内存里（`:20-21`、`:49-50`）。建议值 = 全局偏移 − 中位数（`:64`）。
- `osu.Game/Rulesets/Scoring/HitEventExtensions.cs:81-95`：中位数只取 `AffectsUnstableRate` 的事件（有判定窗、判为命中），偶数个取中间两个的平均。
- `osu.Game/Overlays/Settings/Sections/Audio/AudioOffsetAdjustControl.cs`：采纳按钮写入建议值并清空历史（`:94-100`）；建议值 = 所有点的建议值取平均再 `Math.Round`（`:152`）；每加一个点，旧刻度透明度乘 0.95（`:122`）；刻度容器宽 0.5、靠右，左右各缩进半个滑块头（`:75-86`），即对齐在滑条的轨道下面，刻度位置就是这个值在滑条上的位置（`:155`）。
- `osu.Game/Screens/Play/SubmittingPlayer.cs:240-246`：离开游玩时（通关、失败、退出都走这里）写入「上一局」，所以失败与中途退出的局也算。
- `osu.Game/Screens/Play/OffsetCorrectionClock.cs:39-43`、`osu.Game/Beatmaps/FramedBeatmapClock.cs:83-90`：平台偏移与用户全局偏移都按实时偏移乘当前速率。本仓不乘（下面裁定 4）。
- `IHasNoTimedInputs` 只有 `OsuModRelax` 实现（本仓没有 RX）。

**票面更正**（原文不动，以这里为准）
1. 官方**没有**节拍器敲击向导。`osu.Game/Screens/Utility/LatencyCertifierScreen.cs` 是帧率感知的 A/B 测试，入口在「维护 → 通用」，与音频偏移无关；只有一个没接上的字符串 "Offset wizard"（`AudioSettingsStrings.cs:90`）。`restart-2026-09/issues/25` 第五条「官方两者都有」不成立。向导仍要做：spec 故事 341、369、520 要求它，载体照 Q9 做成从设置进入的独立屏。
2. 建议值不是「滚动平均命中误差」：是每局一个点（全局偏移 − 命中误差中位数），所有点取平均再取整。
3. 谱面级偏移的裁定在 `spec.md:1902`，不是 `:1856`。`AudioClock` 的两处现在是 `:295`、`:299`。节拍器的合成音在 `src/audio/SamplePlayer.ts:143-155`（私有函数），不在 `src/mods/metronome.ts`（那是纯时序）。

**裁定**
1. **符号照官方**：设置里存官方的 o（正值 = 判得更晚、物件更早出现，默认 0，范围 [−500, 500]，步进 1，`OsuConfigManager.cs:109`）；本仓 `AudioClock` 的用户偏移是反号，在建时钟的地方换一次号（u = −o），只这一处。
2. **建议值照官方 `SessionAverageHitErrorTracker`**：
   - 存哪：只存本次会话的内存，最多 50 个点（D1 → 官方）。刷新即清，与官方关掉游戏即清一致。成绩记录不加字段。
   - 几局：1 局就给建议（D2 → 官方）。
   - 哪些局：通关、失败、中途退出都算，只要这一局全部判定事件 ≥ 50（样本门照全局 tracker 的 `:43`，不用 `BeatmapOffsetControl` 的口径；F-3）；中位数只取有判定窗、判为命中的事件。看回放、自动游玩不算（官方只有玩家自己的局写「上一局」）。
   - 排除：官方的两类（不可游玩的 mod、没有计时输入的 mod，本仓对应 AP 一类，开工时逐个核 `catalogue.ts`），**再加上变速 mod**（DT、HT、NC、DC、WU、WD、AS）。这一条是 spec 故事 370「不受计时类 mod 干扰」的要求，官方不滤，登记为照 spec 的偏离（D4）。
   - 采纳：写入建议值，清空历史（D5 → 官方 `:99`）。spec 370 的「历史散点」就是官方的刻度：刻度对齐在滑条的轨道下面，位置是建议值在滑条上的位置，旧刻度每次乘 0.95（D10 → 官方）。
   - 取整：`Math.Round` 不带参数时中点取偶（.NET 的行为，参照树外）。单测钉一个 .5 的向量。
3. **向导**（官方没有，照 spec 341、369、520 设计）：独立屏，从设置的偏移一节进入；节拍器用本仓自合成的点击音（导出 `SamplePlayer.ts` 的合成函数，D8 准许改 `SamplePlayer.ts`、`wavSynth.ts` 只为导出），合成节拍轨经 `AudioClock` 播放，按键时刻用与判定同一个函数读（D6、D9 → 实现方的推荐）。数字照实现方的推荐（D11）：BPM 120，预热 4 拍，采 16 次，偏离最近一拍超过半拍的丢掉，有效少于 6 次不给结果，取中位数 m，结果 o' = round(o − m) 夹到 [−500, 500]；不做 σ 分档。确认后回填设置，同样要用户点一次。
4. **D352：偏移不随速率缩放，本票修（D7）。** 官方的平台偏移与用户偏移都按实时偏移乘当前速率；本仓连输出延迟的补偿在变速局里都偏了。本票接用户偏移，同一条路，一并改：`AudioClock` 的偏移换算成「实时偏移 × 当前速率」的谱面毫秒，速率变（WU、WD、AS、失败演出的减速）时随之更新。先由甲段写出改法与单测设计、不动 `AudioClock.ts`，leader 审过再改。回归加 24d、21d 的时钟单测与 `tests/gameplay-rate-wiring.spec.ts`。
5. 实现方报告第 5 节的推断：F-1 的 1/1.5 是代数推算，D352 修完后用单测在速率 1.5、0.75 下读实际补偿直接证明。

### 分段

- **甲（不开浏览器，现在派）**：新工作树 `lane/09b`。纯模块与单测：建议值（每局的点、筛选、窗口、平均与取整、采纳清空）、向导的敲击分析、符号换算；`SamplePlayer.ts` 导出合成函数；官方测试向量（`TestSceneAudioOffsetAdjustControl`）换算成单测。D352 只写改法与单测设计，不改 `AudioClock.ts`。不碰 `schema.ts`、设置页、`Gameplay.svelte`、`App.svelte`。
- **甲 2（不开浏览器）**：leader 审过 D352 的改法后，改 `AudioClock.ts` 与单测。
- **乙（开浏览器）**：等 32d 并进集成分支。设置键、偏移一节的控件与刻度、向导屏、`Gameplay.svelte` 的接线（建时钟时换号读偏移、局末交一个点），端到端 E1–E4 与拔线，视觉循环 ≥ 3 轮。

## 甲段审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据在 `lane/09b` 工作树的 `.tmp/09b/evidence/segA/`（七根拔线的 diff 与输出、检查链、`notes-d352.txt`），关票时入库。代码由 leader 按路径提交在 `lane/09b`（`2f8e68bc`）：`src/settings/offset/` 下三个模块与单测，`SamplePlayer.ts` 导出节拍器的合成函数。

**leader 复核**
- 直接：三份单测逐个重跑，`offsetMath` 14/14、`offsetSuggestion` 32/32、`offsetWizard` 13/13；读了 `SamplePlayer.ts` 的 diff（只加 `export`）。
- 实现方的数：检查链退出 0，单测 4509 条全过；拔线 m1–m7 都红。官方测试向量 `TestSceneAudioOffsetAdjustControl.cs` 八组逐条换算成单测。

**裁定**
1. **AP 不排除**：裁定 2 写的「官方两类对应 AP 一类」不对。官方 `OsuModAutopilot` 可游玩、有计时输入，`SessionAverageHitErrorTracker.cs:40` 不排它；本仓没有官方那两类 mod 的对应项。排除表只剩变速 mod（照 spec 370）。甲段 2 顺手改。
2. 取值时点（开局的 o 还是局末的 o）：本仓游玩中打不开设置抽屉（`App.svelte:1065`），两者相同，接受开局值。
3. 刻度位置铺满滑条轨道、与滑条值的位置一致：接受，乙段视觉循环里对照官方的版式再看一次。
4. 「偏离最近一拍超过半拍就丢」在等距拍上只在拍列两端起作用（最近一拍的误差本来不超过半拍）：接受，稳健性靠中位数。
5. **D352 的改法（`notes-d352.txt`）接受**，派甲段 2 实现，档位 sonnet xhigh：时钟锚点、插值层与连续速率斜坡上的不变量，改错了每一局都受影响。范围：`AudioClock.ts`、`gameplayFailSequence.ts`、`metronome.ts`、`pitchPreservation.ts` 的注释、`Gameplay.svelte` 里读 `outputLatencyMs` 的三处（同一个契约同一次改完）。端到端的 helper 与 spec（`tests/helpers/trackTime.ts` 等）放乙段，甲段 2 列清单。[brief](../lane-reports-2026-10-01/09b-evidence/segA2-brief.md)。

## 甲段 2 审查（2026-10-29，leader）

实现方的报告写在返回文本里（两轮），证据在 `lane/09b` 工作树的 `.tmp/09b/evidence/segA2/`（拔线 M-D1–M-D13 的 diff 与输出、两次检查链、`notes-e2e-todo.txt` 乙段清单、数值模拟），关票时入库。代码由 leader 按路径提交在 `lane/09b`（`dacbc3db`）。

**leader 复核**
- 直接：八份单测逐个重跑，`AudioClock` 84、`gameplayFailSequence.wall` 9、`.replay` 19、`gameplayFailSequence` 4、`metronome` 29、`metronomeSchedule` 5、`offsetSuggestion` 32、`pitchPreservation` 3，全过；读了 `Gameplay.svelte` 的 diff，只有回放失败扫频那两处 `toCtx`。
- 实现方的数：检查链退出 0，单测 4581 条全过；新测放在旧的 `AudioClock` 上，82 条里 11 条红；拔线 M-D1–M-D12 都红，M-D13 不红（见裁定 3）。

**裁定**
1. 改法接受：读数 = 不含偏移的谱面位置 − 偏移 × 此刻有效速率；锚点存谱面位置；起播位置加偏移 × 入参速率；`contextTimeAtTrackTime` 只把用户偏移乘速率，输出延迟仍不加（D13 的不对称保留）。斜坡中用闭式解第一次到达，不用迭代（线性斜坡末端迭代会发散）。底稿 §5 的两组数值有误，以实现方重算的为准。
2. **回放失败扫频的低通改用新加的 `contextTimeAtReading`**（读数的精确逆）。底稿的「谱面时刻 + 输出延迟 × 基准速率」在扫频中有斜坡乘数，m ≈ 0.3、输出延迟 64 ms 时偏约 150 ms 墙钟；精确逆没有这个偏差，单测钉住了两者的差。
3. M-D13（`Gameplay.svelte` 那两行改回近似式）单测不红：那两行是胶水，没有单测接缝。乙段的端到端量一次低通相对扫频的偏差，要能抓到它。
4. 离散变速（`setRate`、斜坡带 `fromRate`）时读数有一个台阶 T × (旧速率 − 新速率)，与官方每帧按 `Offset × Rate` 算同形；AS 逐帧变速的台阶在单测里有界（≤ 0.052 ms）。插值层不改：连续变速时读数滞后远小于硬对齐阈值（实测 0.44 ms 与 3.24 ms，阈值 ≥ 16.7 ms）。
5. **甲段 2 不单独并进集成分支**：恒速下读数不变，但起播的谱面位置、节拍器的提前量、变速后的读数都变了。端到端的 helper（`tests/helpers/trackTime.ts` 等）还按旧模型还原，DT 用例（16c、24d、24f）会红。`notes-e2e-todo.txt` 列了要改的 helper 与 spec。
6. **乙段拆成两段**：
   - 乙 1：开浏览器，不等 32d。只改端到端的 helper 与 spec，跟上 D352；重跑受影响的 spec（DT、HT、AS、WU 的局，回放失败扫频），带拔线。之后连同甲段、甲段 2 一起并进集成分支。
   - 乙 2：设置页的偏移控件、建议值、向导，等 32d 并入。
   - 乙 1 排进浏览器队列。

## 乙 1 brief（2026-10-30，leader）

- [brief](../lane-reports-2026-10-01/09b-evidence/segB1-brief.md)：只改 `tests/`，先在改动之前跑一遍拿到红的清单，对照 `notes-e2e-todo.txt` 的预言；helper 的 L 项乘此刻速率、暂停的 rate 0 锚点往前找；24d 判别量按实测样本重定线；回放失败扫频那条要抓到 M-D13；拔线四根以上；回归加 `gameplay-rate-wiring`、`32b-settings-reach-game`。端口 42520，haiku max，浏览器队列 32。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `795d512a`。impl/09b 97aa3f90；leader 在合并树上 npm run check 8058/8058。实现方：09b 端到端 E1–E4 + 32d S1 5 passed（--gpu）；视觉三轮（第 1 轮 ms 塞数字格 → 第 2 轮修，第 3 轮无改动）；impeccable detect --json 两文件 []。未取得先红：Gameplay 建时钟读偏移与局末交点、设置滑条与应用建议、App 向导开关（无单元接缝，E1–E4 覆盖）。甲段证据在 .scratch/rebuild/lane-reports-2026-10-01/09b-evidence/。范围外发现列入待开 needs-triage。
