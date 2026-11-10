# 28b：音乐滤波总线：弹层压低 + 失败音效（追加票）

**Status:** done

**阻塞于**：**16b**（它要建进出场扫频，会先在音乐总线上建出滤波节点；本票复用，避免两套）。
**性质**：功能 parity（音频）+ 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 340、379 从未开票，故事 338、377（音效部分）部分交付。

## 现象

- **失败演出已有三层、缺第四层**：`src/screens/gameplayFailSequence.ts:75` 的 `startFailAudioSequence` 已做频率补间（`clock.rampFrequencyTo(0, FAIL_ANIMATION_DURATION_MS)`）、低通/高通、音量砍半（注释自陈用「当前音量 × 0.5」近似官方那套分层 Bindable 音量聚合）。**缺官方的独立失败音效**（官方 `FailAnimationContainer.cs:80` 的 `failSample`）。
- **故事 377 的「自动重开类 mod 不触发整套演出」**：SD/PF 不在面板上（→ 22e），目前无从谈起。本票在 22e 落地后接这条。
- **弹层打开时背景音乐压低音色**（故事 340、379）：全仓没有为弹层加滤波的代码。官方的 `MusicController` 有一个 `audioDuckFilter`（plan.tsv 写 `:76-86,307-309`）与 `Duck()` 方法，`DialogOverlay.cs:118` 是弹层侧的触发点。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Overlays/MusicController.cs`：`audioDuckFilter` 的类型与参数（低通截止频率？Q 值？）、`Duck()` 与 `Unduck()` 的调用点、过渡时长与缓动。
   - `osu.Game/Overlays/DialogOverlay.cs:118`：弹层打开/关闭怎么触发 Duck/Unduck；**哪些弹层会 Duck**（所有确认对话框？还是只有特定几个？逐行核实）。
   - `osu.Game/Audio/Effects/AudioFilter.cs`：滤波器的实现（本仓要用 Web Audio 的 BiquadFilterNode 等价物，参数照抄）。
   - `osu.Game/Screens/Play/FailAnimationContainer.cs:80`：`failSample` 的播放时机、音量、与频率补间的相对顺序；**fail sample 在官方是不是受速率影响**（`Frequency` 补间会不会也作用在它身上）。
2. **音乐总线**：与 16b 一起建一个共享的滤波节点链（**不要在 16b 之外另建一套**——两套滤波会互相打架）。本票在它之上加：
   - `duck(ms)` / `unduck(ms)` 两个方法，参数照官方；
   - 弹层打开/关闭的接线。
3. **失败音效**：**原创合成**的一个失败音效（16-bit PCM WAV 或 Web Audio 现场合成），在失败演出的正确时刻播放。
   - ⛔ **不得抄官方 `osu-resources` 的 `failsound`**（素材边界）。
4. **故事 377 的联动**：22e 落地后，SD/PF 这类自动重开的 mod 触发时不跑整套演出（含本票的失败音效）。

## 验收条件

1. 规则表逐条带出处，含 Duck 的滤波参数与触发点清单。
2. 🔴 **端到端从真实入口**：
   - 打开一个确认对话框（例如删除谱面的确认），读音乐总线上滤波节点的**实际频率参数**被压低、关闭后恢复；拔线必须红。
   - 失败时读失败音效被播放（读播放器状态），且在正确的时序（频率补间开始的同时或之前）；拔线必须红。
3. ~~失败音效不叠加在静音期：seek / rewind 静音期不误触发（参照 28 号票的既有约束）。~~ **2026-10-23 订正（leader，审 28b-1 时）**：失败样本照官方，不受 seek 的静音门控。
   - 官方实况与回放用的都是普通 `SkinnableSound`（`FailAnimationContainer.cs:80`、`ReplayFailIndicator.cs:36`），它的 `Play()` 不查 `ISamplePlaybackDisabler`（`SkinnableSound.cs:122-134`）；只有 `PausableSkinnableSound` 查。
   - 实况里没有 seek。回放里越过 `T_fail` 才播、倒回就停，由 27 的 `Update` 逻辑保证（27 票面「第一段审查与裁定」第 1 条）。
4. 自动重开 mod（22e 落地后）：SD/PF 触发失败时不跑演出。
5. 回归：`tests/gameplay-pause-fail.spec.ts`、`tests/gameplay-hitsounds.spec.ts`、`tests/05b-confirm-dialog-stacking.spec.ts`（弹层面）；`npm run check` 退出 0。
6. 视觉循环：不适用（音频面），票面写明。

## 红线 / 约束

- port 块：**42540**。
- ⛔ **失败音效必须原创合成**，不得抄官方 `failsound` 或任何 `osu-resources` 音效；`src/skin/default/` 不得出现二进制。
- 音乐总线与 16b 共用一套滤波节点，开工前确认 16b 的产物形状。

## 范围追加（2026-10-15，leader）

- DEBTS **D170**：进入选歌页时音乐没在播，官方用 `DuckMomentarily` 让音量从 0 以 800 ms OutQuint 渐回（`osu.Game/Screens/Select/SongSelect.cs:721-732`，`OnEntering` 与 `OnResuming` 都走）。它与本票的 `Duck()` 是同一套 `MusicController` 机制。`DuckParameters` 的音量、低通两项都要逐项核实，写进规则表。
- 验收追加：从主菜单进入、从游玩回来，这两种进入方式下音乐没在播时，开播的增益曲线照官方；拔线必须红。关票核销 D170。

## 裁定（2026-10-23，leader，审 27 第一段时）

27 第一段的只读调研顺带核了本票的官方事实（[报告](../lane-reports-2026-10-01/27-evidence/seg1-report.md)第四节）。leader 回参照树（`pinned-b11b274d`）核过下面引用的每一处。

### 票面订正

- **没有 `Unduck()`**。官方的接口是两个：
  - `Duck(DuckParameters)` 返回一个 `IDisposable`，释放即恢复（`MusicController.cs:296-326`）；
  - `DuckMomentarily(delay, params)` 到点自动恢复（`:333-344`）。
- **duck 的滤波是独立的一个节点**：`audioDuckFilter = new AudioFilter(audio.TrackMixer)`（`:86`）。
  - 它与游玩加载的那一对滤波（`PlayerLoader.cs:634-635`）、回放失败指示器的那一对（`ReplayFailIndicator.cs:65-66`）各自独立，串在同一个 TrackMixer 上。
  - 串联的滤波是相乘的关系，不会「互相打架」。所以「要什么做」第 2 条的「与 16b 共用一套滤波节点」改为：**同一条音乐总线，各自一个节点，串联**。不改 16b 的 `trackFilters.ts` 单例。
- **参数**：
  - `DuckParameters` 缺省（`:594-631`）：时长 100、音量到 0.25、低通 300 Hz、缓动 Out；恢复 500、缓动 In。
  - `AudioFilter`：Q 0.7（`AudioFilter.cs:60`）；低通初值 22049（`:16`、`:76`），到 22049 时整个节点旁路（`:89`）。
  - 多个 duck 同时生效时：音量取最小的、截止频率取最小的（`MusicController.cs:304-310`）；释放时按剩下的重算（`:316-324`）。
  - 样本音量为 0 时整段不做（`:298-300`、`:336-337`）。
- **弹层**：`DialogOverlay.PopIn` 调 `Duck`，参数是音量到 1、时长 100、恢复 100（`DialogOverlay.cs:116-124`）；`PopOut` 释放（`:126-134`）。所以弹层只压低音色，不降音量。
- **失败音效**：样本走 SampleMixer，音轨的频率与滤波不作用在它身上（framework `AudioManager.cs:203-204`、`:214-216`）。实况与回放用同一个样本名（`FailAnimationContainer.cs:80`、`ReplayFailIndicator.cs:64`）。

### 裁定

1. **失败音效只有一个音源，照断连音 `combobreak` 的先例做**（同日写 28b-1 brief 时订正：原写「放在 `src/audio/failSample.ts`」）：
   - 官方用的是可换皮的音效（`SkinnableSound`），`failsound.wav` 是公开的皮肤音效名（`docs/FORMATS.md:821`，出处是官方 wiki 的 Skinning/Sounds），所以：
     - 皮肤优先取 `failsound`；
     - 皮肤没有，就用本仓原创合成的兜底，用 `src/skin/audio/wavSynth.ts` 合成，与 `comboBreakFallbackUrl` 同一做法（`src/audio/SamplePlayer.ts:106-109`、`:874-885`）。
   - 播放挂在音效总线上，不进音轨的滤波链。
   - `SamplePlayer` 加一个播放失败音效的方法，返回可停止的句柄：回放倒放越过 `T_fail` 时要停。
   - 实况由本票接，回放由 27 接（27 票面「第一段审查与裁定」第 4 条）。
2. **duck**：
   - 独立的低通节点，串在音乐总线上；
   - 接口照官方：可撤销句柄 + `duckMomentarily`，多个同时生效时按官方取最小值；
   - 弹层的挂接点放在 `ConfirmDialog.svelte` 的挂载与卸载，一处覆盖全部调用方，对应官方的 `DialogOverlay` 单点。
3. **分两段**：

| 段 | 内容 | 浏览器 | 文件 |
| --- | --- | --- | --- |
| 28b-1 | 规则表；失败音效（皮肤 `failsound` 优先，原创合成兜底，`SamplePlayer` 的播放方法与停止句柄）；duck 的纯状态机与 Web Audio 薄适配层；全部单测 + 拔线 | 不要 | `src/audio/SamplePlayer.ts` 与它的单测；`src/audio/` 下 duck 的新文件与单测 |
| 28b-2 | 接线：<br>· `ConfirmDialog.svelte` 挂载与卸载时 duck；<br>· D170 选歌页进入时的渐回（`SongSelect.cs:719-735`）；<br>· 实况失败接样本；<br>· 端到端与拔线（验收第 2、3 条与 D170 那条） | 要 | `ConfirmDialog.svelte`、`SongSelect.svelte`、`Gameplay.svelte`。排在 27 第二段之后，并与 `SongSelect.svelte` 链串行 |

4. **D170 的行号**：DEBTS 里写的 `jukebox.ts:431` 已过期（报告里现在的增益写入在 `:485-491`），28b-2 开工时重核。

## 28b-1 审查（2026-10-23，leader）

交付：
- [首轮报告](../lane-reports-2026-10-01/28b-evidence/28b-1-report.md)、[修复轮报告](../lane-reports-2026-10-01/28b-evidence/28b-1-repair-report.md)：实现方 haiku max 的返回文本，leader 原样落盘；
- 证据在 [28b-1/](../lane-reports-2026-10-01/28b-evidence/28b-1/)。

**结论：接受，并进集成分支（`90b412f`）。**

**修复轮改的两处**：
1. 失败音效不受 seek 的静音门控，照官方普通 `SkinnableSound`，见上面验收第 3 条的订正。
2. 曲线采样复用 `trackFilters.ts` 的 `sampleCurve`：它只加了导出，不改行为。实现方逐点比对 640 个采样点，差为 0。

**接受的偏离**（都照官方，或有官方依据）：
- duck 每一轴的时长与缓动取那一轴最小者，照 `MusicController.cs:309-310`。brief 原写「取这次增或减的那个操作」，是 brief 写得不准。
- 入口多一个单位增益节点，用来旁路低通，同时保持上游连接稳定。
- 失败音效直连音效总线，不经打击音的 dim 总线：官方 MU 压不到失败样本。
- 换谱面时停掉失败音效：官方 `FailAnimationContainer.Stop()` 与 `ReplayFailIndicator` 的 Dispose 都停。

**leader 复核**：
- 逐文件重跑三份单测：`SamplePlayer` 108/108、`musicDuck` 14/14、`trackFilters` 20/20；
- 复现拔线 m7：抑制判断加回调用入口，新单测红；
- 并入后在集成态跑检查链（单测限并发 4）：退出 0，svelte-check 1180 个文件 0 错误，单测 3955/3955。
- 读数在 `28b-1/leader/`。

**审查中查出的既有缺陷，挪出本票**：开 [28d](28d-synth-sweep-and-combobreak-bus.md)，对应 DEBTS **D265**、**D266**。
- `wavSynth` 的扫频实际扫到 `2f1−f0`；噪声层不确定。
- 断连音错走打击音的 dim 总线，开 MU 时被一起压低。
- 失败音效兜底的 `sweepToHz = 261.5` 是对扫频缺陷的补偿，28d 修好扫频后要改回 131。

**留给 28b-2 与 27-2**：
- `musicDuck` 的 `detachSettled()` 要由持有者定期调用；
- 失败音效没有预热进 `warmRunSamples`，第一次播放时才解码，首播的延迟没量。

## 来自 28e（2026-10-24，leader）

`musicDuck.ts` 的 `scheduleTransition` 打断正在走的曲线时用的是 `cancelAndHoldAtTime`，在 Chromium 149 上会偶发 overlaps 异常（DEBTS D278，机制见 [28e](28e-interrupt-param-curve.md)）。
- 28e 把它改成共用函数（`cancelScheduledValues` 加从此刻值起的曲线），只改打断的做法，不改 `MusicDuck` 的对外接口。
- 28b-2 接线时以 28e 并入后的版本为准。两张票的文件不重叠：28b-2 改 `ConfirmDialog.svelte`、`SongSelect.svelte`、`Gameplay.svelte`。

## 28b-2 范围调整（2026-10-27，leader）

- **实况失败音效挪给 21b-1**：
  - 它就在 21b-1 要改的失败流程里（演出开始、离开游玩屏时停）。挪过去之后，本段不再碰 `Gameplay.svelte`，可以与 21b-1 并行。
  - 验收第 2 条的第二点（失败音效被播放、时序在频率补间开始的同时或之前）与「失败音效预热」由 21b-1 交付，见 [21b-1 brief](../lane-reports-2026-10-01/21b-evidence/21b-1-brief.md) 要做 5。
- **本段剩下的**：
  - duck 挂上音乐总线，与载入屏的扫频链串联共存；
  - 确认框压低音色；
  - D170（进入选歌页时音量从 0 渐回）；
  - `detachSettled()` 的定期调用。
  - [brief](../lane-reports-2026-10-01/28b-evidence/28b-2-brief.md)。
- **排期**：46f 也在改 `SongSelect.svelte`，本段排在 46f 并入之后派。
- **关票条件**：本段交付，加上 21b-1 交付失败音效，D148 才核销。

## 28b-2 第一阶段派发（2026-10-29，leader）

- 不开浏览器，haiku max，照 [brief](../lane-reports-2026-10-01/28b-evidence/28b-2-brief.md) 的第一阶段。工作树 `.claude/worktrees/28b-2`，分支 `lane/28b-2` 起于集成分支 `4ae0312b`（46f、32c、21b-1 都已并入）。
- `SongSelect.svelte` 另有 `lane/10b`（导入结果）、`lane/46h`（`onWatch`）在改，本段只为 D170 动它；后并入的那一道由 leader 合并。

## 28b-2 第一阶段审查（2026-10-29，leader）

实现方交了第一阶段，接受。提交为 `lane/28b-2` `82e6dcdf`，证据在该工作树 `.tmp/28b-2/evidence/`，第二阶段收尾时入库。没开浏览器。

**leader 复核**
- 直接：逐文件复跑 `musicBusWiring` 13/13、`AudioManager` 9/9、`jukebox` 84/84、`loaderSweep` 3/3。实现方报的检查链 4410 条全过。
- 回源：`SongSelect.cs:718-734`（没在播才 `DuckMomentarily(0, …)`，音量 0、`DuckDuration` 0、恢复 800 ms OutQuint）；`DialogOverlay.cs:116-134`。
- 读 diff：
  - 接线是 `musicGain → 扫频链 → musicBusOut → duck → masterGain`，扫频与 duck 各动各的边。
  - `ConfirmDialog.svelte` 跟着 `open` 压低：选歌页的清空成绩框一直挂着，只切 `open`，跟 `open` 才对得上官方的 `PopIn`、`PopOut`。
  - `SongSelect.svelte` 只加两行。

**实现方要定的几条**
1. **16b 的探针要改**（`tests/helpers/loader16b.ts` 的 `pick`）：批准。duck 的低通与扫频的低通 Q 相同，进选歌页就建了 duck，探针会先拿到它。按「紧跟一个高通、两者都是扫频 Q」认扫频的低通，产品代码不动。
2. **`tests/16b-loader-audio.spec.ts:134` 的说明文字**：批准，照新接线改，断言不动。
3. **打开确认框时会不会断音**：先照现在的做法（惰性建 duck、低通按需挂）。第二阶段在播放中开关确认框，用 `AnalyserNode` 读输出，看有没有一段全零或突跳。量出来再改。
4. **钩子加 `ctxSec`**：批准，曲线按 AudioContext 时间断言。
5. 第二阶段端口照 brief：42541。

**新登记 D344 → 28b**：选歌页筛选结果从有变成没有时，官方压低音色。
- `SongSelect.cs:912-928`：没结果的占位从隐藏变成显示时，调 `DuckMomentarily(400, …)`，参数是音量 1、截止 500、压低 250、恢复 2000。
- 本仓有这个占位（`SongSelect.svelte:3778` 的 `no-search-results`），没有压低。
- 同一个机制，放进本段的修复轮。

**修复轮 1**（不开浏览器，haiku max）：上面第 1、2、4 条与 D344。[brief](../lane-reports-2026-10-01/28b-evidence/28b-2-fix1-brief.md)。

## 28b-2 修复轮 1 审查（2026-10-29，leader）

代码由 leader 按路径提交在 `lane/28b-2`（`e846b224`）。leader 读了 diff，单独重跑了单测：`songSelectNoResultsDuck.test.mts` 5/5、`musicBusWiring.test.mts` 15/15，`musicDuck.test.mts`、`AudioManager.test.mts` 退出 0。

接受：
- 16b 探针只认扫频那一对（`tests/helpers/loader16b.ts:449-465`）；
- `tests/16b-loader-audio.spec.ts:134` 的说明文字；
- 压低钩子的 `ctxSec`；
- 预设 `SONG_SELECT_NO_RESULTS_DUCK` 与参数逐项。缺省的 `DuckEasing` 为 Out、`RestoreEasing` 为 In（`MusicController.cs:618`、`:630`）。官方的条件在 `SongSelect.cs:912-914`，调用在 `:920-926`，D344 原文写的 `:912-928` 偏了。

### 裁定

1. **D344 照官方占位的显示语义压，不照「有结果变没结果」的边沿**（实现方的 (b) 案）。
   - 官方：占位初始隐藏。每次筛选完成（`newItemsPresented`）时，结果数为 0 且占位隐藏，就压一次再显示占位；有结果就隐藏（`SongSelect.cs:908-927`）。
   - 空库也是同一个占位，显示「没有谱面」那一套文字（`osu.Game/Screens/Select/NoResultsPlaceholder.cs:141`），所以空库进选歌页也压一次。
   - 本仓的两个元素都对应官方这一个占位：`empty-library`（库是空的）与 `no-search-results`（筛选没结果）。加载中两者都不显示，与官方「筛选完成之前不更新占位」一致。
   - 改法：「占位显示中」= 不在加载中，且库是空的或可见项为 0。它从假变真的那一刻压一次，初值为假。写成纯函数，单测覆盖：进场时库是空的、进场筛选即无结果、加载中、有→无、无→有、一直无、无→有→无。
   - 报告里写清从游玩回来时选歌页是不是重新挂载。重新挂载且仍无结果时会再压一次；官方选歌页只是被游玩盖住，回来时不重建，不会再压。无结果时能不能开局，由实现方读代码判断，照实记下。
2. **16b 的冻结窗口开在扫频那一对建出来的时候。**
   - 现在 `installBiquadProbe` 的冻结开在页面第一个 `createBiquadFilter` 上。没音乐时进选歌页，先建的是压低用的低通（`jukebox.ts` 的 `duckForArrival`），窗口就落在进场时。加载页扫频建立时时钟不再停住，16b「扫频建立时时钟停 80 ms」的前提不成立。
   - 改成认出扫频那一对时再开窗口：低通紧跟高通，两者都是扫频 Q。类型与 Q 在建出来之后的同一段同步代码里才设，所以在微任务里判断。冻结值取那一对低通建出来时的读数。
   - 用与探针相同的离线 harness 证明三种情形下窗口都开在扫频那一对上：压低先建、只有扫频、两者都有。
3. 第二阶段的端到端照报告的设计，再加第 1 条的两条进场用例（库是空的、进场筛选即无结果）。

[修复轮 2 brief](../lane-reports-2026-10-01/28b-evidence/28b-2-fix2-brief.md)，haiku max，不开浏览器。

## 28b-2 修复轮 2 审查（2026-10-29，leader）

代码由 leader 按路径提交在 `lane/28b-2`（`b40768b6`）。leader 读了 diff，单独重跑 `songSelectNoResultsDuck.test.mts` 8/8；实现方的检查链末轮退出 0，单测 4420 条全过。

- **接受**：「占位显示中」= 不在加载中，且库是空的或可见项为 0（`src/screens/songSelectNoResultsDuck.ts`），从假变真的那一刻压一次。三个输入与 `list-loading`、`empty-library`、`no-search-results` 三个分支的条件一致（`SongSelect.svelte:3757-3790`）。拔线两根都红。
- **接受**：16b 的冻结窗口改为在微任务里认出扫频那一对再开，与探针的 `pick` 共用一个判断（`tests/helpers/loader16b.ts:434-459`）。离线 harness 四种情形工作树版全过；HEAD 版在「压低先建」「只有压低」「扫频低通加缺省 Q 高通」三种情形下失败。浏览器里的时序留给第二阶段实跑。
- **无结果时能开局**（之前选中的那一行被筛掉时）：与官方一致，官方 `SongSelect.cs:1038-1044` 的注释写的就是用环境选中的谱面开局，不改。
- **回选歌页重新挂载**：实现方查出回来时选歌页是新实例（`App.svelte:942-943`），搜索与筛选回到初值，官方原样还在（`SongSelect.cs:671-690`）。不在本票范围，登记 **D347** → 新开 **43y**。连带的「回来仍无结果时再压一次」一并归 43y。

## 28b-2 第二阶段 brief（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/28b-evidence/28b-2-seg2-brief.md) 已写好。只写测试、跑测试，不改产品代码。

- 新 spec 写 E1–E10：
  - 第一阶段 brief 验收里的三条：确认框、两种进入方式、扫频与 duck 共存；
  - 在播不压；
  - D344 的三条（含修复轮 1 裁定 3 的两条进场用例）；
  - 播放中开关确认框不断音（第一阶段审查第 3 条，先测基线再判）；
  - 16b 冻结窗口在浏览器里的时序（修复轮 2 留下的）。
- 每条一根拔线，加上回归。
- 派发前 leader 用 `git worktree add .claude/worktrees/28b-2 lane/28b-2` 重建工作树，再把集成分支并进来。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `c691652c`。28b-2 交付：音乐总线 musicGain → 扫频链 → musicBusOut → duck → masterGain，确认框压低（低通 300 Hz、音量不变）、进选歌页 OutQuint 800 ms 渐回、无结果占位压低；先红 10/10（集成分支原样）→ 后绿 10/10（tests/28b-2-music-duck.spec.ts）；check 6534/6534。最终 tip 上 spec 未重跑（其后并入的 20b、32d 修复不碰音频），repeat-each 未跑，交门禁。
