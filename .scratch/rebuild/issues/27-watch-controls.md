# 27: 观战控制面：暂停 / 快进快退 / 倍速 / 逐帧步进

**What to build:** 看回放时的控制面，按官方补齐：暂停继续、快进快退、观看倍速滑块、逐帧步进、
以及「正在观看 X 演奏 Y」的横幅。

**逐帧步进与倍速滑块都要求 seek 可随时重入**——这正是 26 号票存在的理由，本票消费它的能力。

**实况游玩不开放 seek**，只有观战与 autoplay 有。

**Blocked by:** 25, 26

**Status:** done

- [ ] 拖动播放头到任意位置，画面与成绩状态正确
- [ ] 逐帧步进可用，前进与后退各一帧的结果互为逆操作
- [ ] 倍速滑块生效，且判定不因倍速而偏移
- [ ] 连续快速拖动不产生渲染或音频异常

---

## 追加（2026-09-13，leader 核实）：官方常量与行为

决策地图"回放携带 mods / 观看控制面"那一题的常量是研究 agent 转述的，leader 回 `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 逐条核对过：

| 事实 | 出处 |
| --- | --- |
| 倍速 `UserPlaybackRate`：默认 1、`MinValue = 0.05`、`MaxValue = 2`、`Precision = 0.01`；绑到 `MasterGameplayClockContainer.UserPlaybackRate` | `osu.Game/Screens/Play/PlayerSettings/PlaybackSettings.cs:22-26`；`ReplayPlayer.cs` |
| `BASE_SEEK_AMOUNT = 1000` | `osu.Game/Screens/Play/ReplayPlayer.cs:33` |
| 面板上从左到右：`SeekInDirection(-10)`、`SeekInDirection(-1)`、`StepFrame(-1)`、暂停/继续、`StepFrame(1)`、`SeekInDirection(1)`、`SeekInDirection(10)` | `PlaybackSettings.cs:68-135` |
| `SeekInDirection(amount)`：目标 = `clamp(当前 + amount × 1000, 0, 谱面最后一个物件的时刻)` | `ReplayPlayer.cs:223-227` |
| 🔴 **键盘快进快退不是 ±1 s**：`SeekReplayBackward/Forward` = `SeekInDirection(∓5 × 当前倍速)`，即 ±5 s × 倍速 | `ReplayPlayer.cs:182-188` |
| `StepFrame(±1)`：跳到**回放帧**里严格早于/晚于当前时刻的那一帧的时间戳（没有就取首帧/末帧）；**没有帧时什么都不做**——不是固定毫秒步长 | `ReplayPlayer.cs:208-220` |
| 默认键位：Space 与鼠标中键 = 暂停/继续；← / → = 快退/快进；`,` / `.` = 逐帧后退/前进；Ctrl+H = 显示/隐藏回放设置 | `osu.Game/Input/Bindings/GlobalActionContainer.cs:192-199` |
| 另有 `FastForwardReplay`（按住加速，松开恢复之前的倍速，`e.Repeat` 时忽略）——**默认键位清单里没有它**，做不做看 spec | `ReplayPlayer.cs:195-200` |
| 按住连发（`RepeatingButtonBehaviour`，**在 `Screens/Edit/Timing/` 下**）：`initial_delay = 300`、`minimum_delay = 80`、每次 `delay = max(80, delay × 0.9)` | `osu.Game/Screens/Edit/Timing/RepeatingButtonBehaviour.cs:19-93` |
| 横幅：`Watching {用户名} play {谱面标题} on {日期}`，`ScrollingMessage`，`Y = 96`、顶部居中 | `ReplayPlayer.cs:111-125` |
| seek 追帧：`FrameStabilityContainer.max_catchup_milliseconds = 10` | `osu.Game/Rulesets/UI/FrameStabilityContainer.cs:34` |

⚠️ **核实 `PlaybackSettings` 的 ±按钮到底有没有挂 `RepeatingButtonBehaviour`**——上表只证明了这个行为类存在于编辑器计时面板，
没证明回放面板用了它（决策地图说用了）。查 `PlaybackSettings.cs` 里按钮的类型；没挂就不做按住连发，并在注释里写明。

## 范围追加（2026-10-14，45 号对账）：回放的失败重现（故事 270）

45 号对账查出 spec 故事 **270** 从未开票：

> 270. 作为观看一局最终失败（fail）的回放的玩家，我想要跳转到失败发生的原始时刻时，画面同样重现变灰、音调下滑的失败演出，而不是让回放表现得像从未失败过，以便准确复盘失败瞬间。

26 / 27 / 21 三张票的票面都没写它；`src/screens/gameplaySeek.ts` 与 `src/replay/player.ts` 不处理失败演出的重入。本票是 seek 控件的行为，失败演出必须能被 seek 重入，因此并入。

### ⚠️ 故事 270 的措辞更正（行为名，不是措辞）

故事 270 写「画面同样**重现变灰**」。**那个措辞是错的**：官方回放**刻意不跑**实况游玩的那套失败动画（它会把整屏变灰、并触发实况失败的那一整套演出），而是显示一个专门的失败指示器。本票按**官方行为**实现；spec 文字的更正在 spec 侧单独落（由 45 号票的收口负责），**本票只实现行为，不改 spec 文字**。实现时不要照「变灰」这三个字写。

### leader 已核实的事实（`pinned-b11b274d`，逐行读过）

| 事实 | 出处 |
| --- | --- |
| 回放**刻意抑制**实况那套失败动画，改成调 `ReplayFailIndicator.Display()` | `osu.Game/Screens/Play/ReplayPlayer.cs:240-245`（`PerformFail` 的 `// base logic intentionally suppressed - we have our own custom fail interaction`，随后 `ScoreProcessor.FailScore(Score.ScoreInfo)` 与 `failIndicator!.Display()`） |
| **非** autoplay 的回放只有在录制的帧**用完之后**才允许失败 | `ReplayPlayer.cs:55-70`：`CheckModsAllowFailure()` 里 autoplay 直接走 base（`:58-59`），其余分支的判据是 `if (GameplayClockContainer.CurrentTime >= lastFrameTime) return base.CheckModsAllowFailure(); return false;`（`:66-67`、`:69`），`lastFrameTime` 在 `:152` 被赋成 `Score.Replay.Frames.LastOrDefault()?.Time` |
| 指示器的整段扫频写成**绝对 transform**，所以任何 seek 都会把它倒回去 | `osu.Game/Screens/Play/ReplayFailIndicator.cs:43-44`——`RemoveCompletedTransforms => false;`，上一行的源码注释原文：「relied on to make arbitrary seeks / rewinding work pretty well out-of-the-box, leveraging custom clock and absolute transform sequences」——**倒回去正是这条设计的意图，不是副作用** |
| 指示器有两段文字：「回放失败」与「前往结算」 | `ReplayFailIndicator.cs:98`（`ReplayFailIndicatorStrings.ReplayFailed`）、`:105`（`GoToResults`），后者带 `Action = GoToResults`（`:106`） |
| `Track.Frequency` → 0 的扫频，时长 1000ms | `:133` 的 `const double audio_sweep_duration = 1000;`（注释「intentionally shorter than the actual fail animation」）→ `:137` 的 `this.TransformBindableTo(trackFreq, 0, audio_sweep_duration);`；同一段里还有 `:136` 的 `ScaleTo(1.1f, …, Easing.OutElasticHalf)` 与 `:138` 的 `volumeAdjustment` → 0.5 |
| 低通压到 300 Hz、时长同上 | `:139` 的 `failHighPassFilter.CutoffTo(300);`（**无时长参数**——高通是瞬时的）、`:140` 的 `failLowPassFilter.CutoffTo(300, audio_sweep_duration, Easing.OutCubic);` |
| 失败音效用 `Gameplay/failsound` | `:64` 的 `failSample = new SkinnableSound(new SampleInfo(@"Gameplay/failsound"))` ⚠️ **这是 `osu-resources` 的资源名，本仓不可抄这个样本**（见「红线」）；`failHighPassFilter` / `failLowPassFilter` 挂在 `audio.TrackMixer` 上（`:65-66`） |
| **失败音效的播放/停止无法用可倒带的 transform 表达，必须在 `Update` 里硬编码** | `:146-162`：源码注释原文「the playback of the fail sample is the one thing that cannot be easily written using rewindable transforms and such. this part needs to be hardcoded in update to work.」——判据是 `gameplayClockContainer.GetTrueGameplayRate() > 0 && Time.Current >= failTime && !failSamplePlaybackInitiated`（`:152`）；往回 seek 越过 `failTime` 时 `failSample.Stop()` 并复位标志（`:158-161`） |
| 指示器需要一个 `GoToResults` 回调；「前往结算」按钮**不**跟游戏时钟 | `:29` 的 `Action? GoToResults`；`:112-118` 的注释解释按钮为何要 `ApplyGameWideClock(host)`（悬停动画不该跟音频轨同步） |

### 要建什么

1. **规则表**：把上表逐条落成带 `file:line` 的表，并补上本仓的现状列（`gameplaySeek.ts`、`replay/player.ts`、`gameplayFailSequence.ts` 各自现在做了什么）。
2. **失败时刻的还原**：回放里定位到「这一局失败发生的那一时刻」。失败时刻从哪来——是回放/成绩里记录的，还是从「帧用完之后血量归零」那一刻推出来的，开工时核实（`ReplayPlayer` 的 `Score.ScoreInfo` 里有没有失败时刻；若没有，本仓要么存下来要么按同一判据推）。
3. **指示器**：一个可 seek 重入的失败指示器，含：两段文字（**中文文案要用本仓自己的**，不抄官方本地化字符串）、`Track.Frequency` → 0 的 1000ms 扫频、低通压到 300 Hz、音量到 0.5、以及**在 `Update` 里硬编码的失败音效播放/停止**（因为这条无法用可倒带 transform 表达）。
   - 失败音效**必须原创合成**，不得使用 `Gameplay/failsound`（见「红线」）。
4. **与 28b 的协调**：28b 建「音乐滤波总线 + 失败音效」。本票的失败音效与 28b 的是**同一族但不同用例**（实况失败 vs 回放失败指示器）——开工时确认两边**共用一个音源**还是各用一个，并写明；不得两份实现互不知情。
5. **seek 重入**：往回拖动越过失败时刻后，指示器退场、音效停止、再拖回来重新演出（与 `:158-161` 同语义）。
6. **只在非 autoplay 回放里失败**：照 `:55-70` 的判据——autoplay 的回放只有在谱面根本打不过时才会失败，其余回放只有在帧用完之后才失败。本仓若已有等价判据就复用，没有就照抄这条语义并写明。

### 验收条件（本条）

1. 规则表逐条带出处，含上表每一行。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 从本地成绩打开一局**失败过的**回放）：
   - 把进度条拖到失败时刻，读指示器出现（两段文字可见）、音轨频率被拉向 0、低通压到 300 Hz、音量降到 0.5；拔线必须红。
   - 往回拖过失败时刻，读指示器消失、音效停止；拔线必须红。
   - 再拖回来，读它重新出现；**这条与上一条互为逆操作**，两条都要断言（只测一个方向会放过「演出只发生一次」的实现）。
   - 帧未用完的时刻**不**允许失败（造一个「帧序列还没结束但血量已归零」的夹具，读回放不进入失败状态）；拔线必须红。
3. 失败音效的播放/停止在 seek 下正确（不是靠 transform 表达的）；拔线（改成只播一次）必须红。
4. 回归：26 号票的 seek spec、本票原有的四条验收、`tests/gameplay-pause-fail.spec.ts`、回放相关 spec（开工时 `grep -rln "replay" tests/` 列全）；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：指示器出现的那一刻、扫频中间态、往回拖之后（不该有残留）。

### 红线（本条）

- ⛔ **失败音效必须原创合成**（16-bit PCM WAV 或 Web Audio 现场合成）；**不得**抄官方 `Gameplay/failsound` 或任何 `osu-resources` 音频；`src/skin/default/` 不得出现二进制。
- 指示器的两段中文文案本仓自己写，不抄 `ReplayFailIndicatorStrings` 的文本。
- 本票不碰 spec 文字（故事 270 的「变灰」措辞更正由 45 号票的收口落）。

## 第一段审查与裁定（2026-10-23，leader）

交付：[seg1-report.md](../lane-reports-2026-10-01/27-evidence/seg1-report.md)（实现方 haiku max 只读调研的返回文本，leader 原样落盘），这一段没改文件。**结论：接受，按下面的裁定分四段做。**

leader 回参照树（`pinned-b11b274d`）核过这几条：
- `PlaybackSettings.cs` 的 `SeekButton` 在构造函数里 `AddInternal(new RepeatingButtonBehaviour(this))`；
- Shift 默认绑 `FastForwardReplay`（`GlobalActionContainer.cs:194`）；
- `StepFrame` 先 `Stop()`，再判空帧（`ReplayPlayer.cs:208-221`）；
- 回放的 `PerformFail` 只做 `FailScore` 与 `failIndicator.Display()`（`:240-245`）；
- 指示器把音量瞬时设到 0.5（`ReplayFailIndicator.cs:138`，没有时长参数）；
- 失败被否决后 `HasFailed` 保持 false，倒放时随判定恢复（`HealthProcessor.cs:37-66`）；
- `GetTrueGameplayRate()` 只乘 mod 的频率与速度，注释写明不含用户调整（`GameplayClockExtensions.cs:10-23`）；
- 本仓失败的一局不落库（`src/App.svelte:733`；2026-10-30 订正，原写 `:536-541`，那几行后来变成了 46e 的注释）。

### 票面订正

- 「追加（2026-09-13）」表里三处与参照树不符：
  - `FastForwardReplay` **有**默认键位 Shift。
  - ± 按钮**挂了** `RepeatingButtonBehaviour`：六颗 `SeekButton`（±10、±1、逐帧 ±1）都按住连发，只有暂停钮是普通 `IconButton`。
    - 连发只走鼠标，且只在悬停时（`RepeatingButtonBehaviour.cs:48-60`、`:74`），键盘不连发。
    - 连发提示音 `UI/notch-tick` 是 osu-resources 素材，本仓原创合成。
  - `StepFrame` 在没有帧时也会先停住时钟。
- 「leader 已核实的事实」表：音量到 0.5 是**瞬时**的，不随扫频走。

### 裁定

1. **失败时刻照官方在运行时判定，不存，也不在加载时预扫。**
   - **门**：照 `ReplayPlayer.cs:55-70`、`:152`。
     - 非 autoplay 回放，只在「处理到的时刻 ≥ 最后一帧的时刻」时允许失败；
     - autoplay 走普通判据；
     - 没有帧的回放永不失败。
   - **门读的时刻**：用失败那次判定被处理的时刻，不用 seek 之后已经跳到目标的音频时钟。
     - 官方读的是主时钟。大跨度前跳时，追帧过程中处理的判定会被当成「帧已用完」，失败提前到帧用完之前。这一点不照搬。
     - 理由：失败时刻要与「怎么到达这里的」无关，故事 270 才成立。
   - **`T_fail`**：失败那次判定被处理的时刻，在内存里按本次观看记住。
     - 倒放到 `T_fail` 之前，官方的 `HasFailed` 随判定恢复（`HealthProcessor.cs:63`）。再前进时重新失败、重新演出，本仓照此。
   - **指示器与音效**：状态只由当前时钟与 `T_fail` 决定，不靠 `hasFailed` 闩锁。
     - 指示器照官方的绝对 transform（`ReplayFailIndicator.cs:43-44`、`:128-140`）。
     - 音效的播放与停止照 `Update`（`:146-163`）。
   - **不选的两案**：
     - 不存下来：官方不存，存的话要改回放格式与入库策略。
     - 不在加载时预扫：多一遍全量前推。运行时判定在「播放」与「seek」两条路上得到的是同一个时刻。
2. **SD / PF 在回放里**：照官方回放路径，不读 `restartOnFail`，照样出指示器、不自动重开。spec 377 说的是实况（`Player.cs:989-991`），两者不冲突。22e 落地时按这条接。
3. **失败回放的入口**：
   - 27 的端到端用 IDB 种子写一条失败记录，从真实入口（选歌页本地成绩 → 观看）打开。
   - 真实用户现在拿不到失败的回放：官方失败层有「保存成绩」钮（`SaveFailedScoreButton.cs`；`FailOverlay.cs:21`、`:53`；热键 `SaveReplay` 默认 F1，`GlobalActionContainer.cs:184`），本仓没有。
   - 为此开 [21b](21b-save-failed-score.md)（DEBTS **D264**）。它的端到端走「失败 → 保存 → 观看 → 指示器」整条链。
4. **失败音效共用一个音源**（报告第四节的案一）。
   - 失败音效的播放归 [28b](28b-music-filter-bus.md) 第一段：皮肤优先取 `failsound`，没有就用原创合成的兜底，照断连音 `combobreak` 的先例；`SamplePlayer` 给出可停止的句柄。
   - 样本挂在音效总线上，不经过音轨的频率与滤波。官方的样本走 SampleMixer，频率与滤波挂在音轨与 TrackMixer 上（`ReplayFailIndicator.cs:65-66`、`:122-123`）。
   - 实况由 28b 第二段接，回放由 27 第二段接。
5. **弹层压低（duck）归 28b**，裁定写在 28b 票面。
6. **键位**：
   - ←/→：照官方，±5 s × 用户倍速（`ReplayPlayer.cs:182-188`）。
   - Shift 快进：照官方，按下时倍速 ×2，忽略按键重复，松开恢复按下前的倍速（`:197-202`、`:230-238`）。
   - Space 与鼠标中键：暂停 / 继续。`,` / `.`：逐帧。Ctrl+H：显示 / 隐藏回放设置。
7. **独立暂停**：在 `gameplayPlayState.ts` 加回放专用的暂停 / 继续事件，只停走时钟，不弹暂停菜单。官方 `TogglePauseReplay` 只调 `Stop()` / `Start()`。
8. **用户倍速不计入判定记录的速率**：理由同上面 `GetTrueGameplayRate()` 那条。倍速与失败扫频都写 `source.playbackRate`，两者按乘法合成，官方的 Frequency 聚合也是乘法。
9. **P2（滑条头批量追认的入栈顺序）**：26 号票已经定义，并有测试。
   - 定义：`src/modes/osu/OsuRuleset.ts` 的 `postProcessHeadJudgement` 注释，「26 号票在这里定义批量追认的入栈顺序」。
   - 测试：`OsuRuleset.seek.test.mts`「seek：滑条头批量追认（头+tick 共享同一个判定时刻）整体回退，不会被从中间劈开」。
   - DEBTS P2 按此核销。
10. **seek 的追帧预算**：27 第三段先量，再决定要不要摊帧。
    - 量法：四个模式各一张约 5 分钟的高密度合成谱，量单次 seek 的主线程占用。
    - 超过本次运行实测帧间隔的 3 倍，就照官方把追帧摊到每帧至多 10 ms（`FrameStabilityContainer.cs:34`）。
    - 读数写进报告。

### 分段

| 段 | 内容 | 浏览器 | 依赖 |
| --- | --- | --- | --- |
| 27-1 | 纯模块与单测：<br>· 失败门；<br>· 指示器状态函数：输入当前时钟与 `T_fail`，输出可见性、音轨频率、低通、高通、音量、文字淡入与缩放，时长与缓动照官方；<br>· 音效播放 / 停止判定，照 `Update`；<br>· `gameplayFailSequence.ts` 参数化（时长、音量幂等、相位起点），实况行为不变 | 不要 | 无，可与 46d 2b 并行 |
| 27-2 | 接线：<br>· 回放失败走指示器，不进实况演出；<br>· 门接成 health 的否决；<br>· 记 `T_fail`，seek 重入；<br>· 「前往结算」；<br>· 端到端：种子失败记录 → 本地成绩 → 观看；<br>· 指示器的视觉循环 ≥ 3 轮：指示器出现、扫频中间态、倒回后无残留（2026-10-23 从 27-4 挪来） | 要 | 27-1；28b 第一段的失败音效播放；21d-1 与 21d-1b（时钟随频率减速，以及按谱面时间线性的斜坡，见「27-2 开工前的裁定」） |
| 27-3 | 控制面：<br>· 暂停钮；±10 / ±1 / 逐帧（鼠标按住连发）；<br>· 倍速滑块与 `0.00x`；进度条；键位；<br>· 倍速接时钟；追帧预算；<br>· 顺带改掉 `Gameplay.svelte` 里「`performSeek` 当前没有任何调用点」这句过期注释；<br>· 控制面的视觉循环 ≥ 3 轮（2026-10-23 从 27-4 挪来） | 要 | 27-2 |
| ~~27-4~~ | ~~视觉循环 ≥ 3 轮：指示器出现、扫频中间态、倒回后无残留，以及控制面~~ 2026-10-23 拆进 27-2 与 27-3：哪一段改了界面，就由哪一段自己走视觉循环 | — | — |

## 27-1 审查（2026-10-23，leader）

交付：[27-1-report.md](../lane-reports-2026-10-01/27-evidence/27-1-report.md)（实现方 haiku max 的返回文本，leader 原样落盘），证据在 [27-1/](../lane-reports-2026-10-01/27-evidence/27-1/)。**结论：接受，并进集成分支。**

**leader 复核**：
- **单测**：逐文件重跑五份，通过数与报告一致：`failGate` 9/9、`failIndicator` 26/26、`gameplayFailSequence` 4/4（原有，未改）、`gameplayFailSequence.replay` 19/19、`AudioClock` 41/41。
- **拔线**：在自建副本里复现 m1（门的 `>=` 改成 `>`），两条边界单测红，与报告的拔线表一致。
- **读 diff**：
  - 实况调用点不传 `options`，与改动前逐项相同。
  - `AudioClock` 只加了一个可选参数 `fromRate`，不传时行为不变。
  - 指示器状态、音效判定、门三处都逐行照官方。

**审查中查出的新问题，挪出本票**：官方失败扫频是音轨的频率调整，`Track.Rate` 含频率（framework `Track.cs:110-112`），游戏时钟以音轨为源，所以扫频期间物件越走越慢、直到停住。本仓 `AudioClock` 只降可听速率，时钟照常走。实况与回放同病。
- 开 [21d](21d-fail-clock-slowdown.md)（DEBTS **D267**）。
- **27-2 排在 21d 之后**：~~回放失败后时钟要在 1 s 里停住，用的是 21d 建的同一个机制。~~ 2026-10-23 订正：回放的时钟不会在 1 s 里停住，而是渐近地逼近 `T_fail` + 1000 ms，见下面「27-2 开工前的裁定」第 1 条。

**留给 27-2 的事项**（报告第 6 节，leader 认可）：
1. 「处理时刻」从哪里取：让 HP 归零的那次判定被处理时的谱面时刻。
2. 在浏览器里核两件 Web Audio 行为：在进行中的 `setValueCurveAtTime` 上 `cancelScheduledValues` 会截断曲线；零长斜坡等于立即设值。
3. 暂停状态下越过 `T_fail` 怎么处理：`rampFrequencyTo` 在不播放时什么都不做。
4. 失败音效（28b-1）**不受** seek 的静音门控，这一点照官方，见 28b 票面验收第 3 条的订正。`Update` 判定在 seek 落定之后的那一帧照常起播。

## 27-2 开工前的裁定（2026-10-23，leader，审 21d-1 时）

leader 回参照树（`pinned-b11b274d`）核过下面引用的每一处。

### 1. 回放的失败扫频走游戏时钟

**官方事实**：
- **回放的指示器挂在游戏时钟上**。
  - 构造函数里 `Clock = this.gameplayClockContainer = gameplayClockContainer`（`ReplayFailIndicator.cs:48`）。
  - `Display()` 先取 `failTime = Clock.CurrentTime`（`:128`），再把整段写在 `BeginAbsoluteSequence(failTime)` 里（`:130-141`），这些时长都按游戏时间计：
    - 文字淡入 200 ms（`:135`）；
    - 缩放 1000 ms（`:136`）；
    - `trackFreq` 1 → 0，1000 ms（`:137`）；
    - 低通 OutCubic，1000 ms（`:140`）。
- **实况的 `FailAnimationContainer` 没有改时钟**：
  - 它挂在 `GameplayClockContainer.Content` 下（`Player.cs:304`、`:311`）；
  - `GameplayClockContainer` 不给 `Content` 设时钟（`GameplayClockContainer.cs:66-70`）；
  - `Player.cs` 里显式设 `FrameStableClock` 的只有 `:360`、`:504` 两处，都不是它。
  - 所以实况的 2500 ms 按墙钟线性走，21d 票面验收里的数是对的。

**推论**：游戏时钟的速率含 `trackFreq`（21d），而回放的 `trackFreq` 又按游戏时间线性下降，两者构成反馈。记：
- 游戏时间为 g；
- 墙钟毫秒为 t；
- 基准速率为 r（mod 速率 × 用户倍速）；
- 指示器起扫时的乘数为 m₀（从头起扫时 m₀ = 1，从中途接上时是那一刻的值）。

则：

- dg/dt = r·m(g)，其中 m(g) = 1 − (g − T_fail)/1000。
- 解得 m(t) = m₀·e^(−r·t/1000)。
- g(t) = g₀ + 1000·m₀·(1 − e^(−r·t/1000))，其中 g₀ = T_fail + 1000·(1 − m₀)。

所以 g 渐近地逼近 T_fail + 1000，**不会停住**。r = 1 时：
- 墙钟 1 s：m ≈ 0.37，谱面走了 632 ms；
- 墙钟 3 s：m ≈ 0.05，谱面走了 950 ms。

**本仓的做法**：
- **视觉**（文字淡入、缩放）按游戏时间走。每帧用时钟读数调 27-1 的 `failIndicatorStateAt` 就自然对，状态函数不用改。
- **音频参数排在 `AudioContext` 的墙钟时间线上**，要换成墙钟时间：
  - 播放速率：用 `setTargetAtTime(0, t₀, 1/r 秒)`，与 m(t) 精确相等。由 `AudioClock` 的第二种斜坡提供（第 2 条）。
  - 低通：按 p(t) = 1 − m₀·e^(−r·t/1000) 取 OutCubic，排成曲线，或每帧跟随。验收是任一墙钟时刻的截止频率等于 OutCubic(p(t))，容差写明依据。
  - 高通瞬时到 300、音量瞬时到 0.5，与墙钟无关。
- **订正**：21d 票面「现象」里的「回放：1 s 里停住」，与本票「27-1 审查」末段的同类说法，都已就地订正。

### 2. `AudioClock` 加第二种斜坡（21d-1b）

由 21d-1 的实现方续做（它对 `AudioClock` 已经有完整上下文），不开浏览器。

- **语义**：频率乘数按**谱面时间**线性降到 0，从起点乘数 m₀ 起算，谱面时间每走 D 毫秒，乘数降 1。
  - 与 `rampFrequencyTo` 并列，同一时刻只有一条斜坡生效，后调用的替换先前的。
  - 只需支持终点为 0（回放失败只用到它）。
- **闭式**（τ 为锚点之后的墙钟秒数）：
  - 乘数 m(τ) = m₀·e^(−r·τ/D')，D' 为以秒计的 D；
  - 谱面推进 1000·D'·m₀·(1 − e^(−r·τ/D'))；
  - 逆运算 τ = −(D'/r)·ln(1 − Δg/(1000·D'·m₀))，Δg 到达或超过 1000·D'·m₀ 时永远到不了，返回 `NEVER_CONTEXT_TIME_SEC`。
- **可听速率**：`setValueAtTime(r·m₀, now)` 之后接 `setTargetAtTime(0, now, D'/r)`。
- **四种操作碰到这种斜坡**：
  - 暂停：定格积分、作废斜坡，照 21d-1；
  - `seek` 与 `play`：作废斜坡，照 21d-1；
  - `setRate`：在当前积分上重锚，乘数按此刻的值带过去。斜率按谱面时间计，与 r 无关，所以重锚后时间常数变成 D'/r_new。
- **单测**：
  - r = 1 与 r = 1.5，在若干墙钟时刻与闭式比对；
  - 从中途起扫（给 `fromRate`）；
  - 暂停、`seek`、`setRate` 各一条；
  - 逆运算在斜坡段与渐近线之外各一条；
  - 插值层用有效速率；
  - 可听速率的调度参数。
- **拔线**至少三根：积分改用墙钟线性的公式；`setRate` 不改时间常数；逆运算不认这种斜坡。

### 3. 端到端的 seek 入口

- 进度条是 27-3 的，27-2 的端到端用既有的测试钩子 `__owRequestSeek`。它走真实的 `requestSeek()`（`Gameplay.svelte` 「26 号票接线」一节）。
- 入口的其余部分照验收第 2 条：首页 → 选歌 → 本地成绩 → 观看。
- 27-3 交付进度条之后，用拖动进度条把第 2 条的 seek 断言重跑一遍。

### 4. 21d-2 与 27-2 由同一实现方按顺序做

- 两段同改 `Gameplay.svelte`，用同一套失败机制。分给两个实现方，要各自从零读一遍同一批文件。
- 顺序：先 21d-2（实况），再 27-2（回放）。
- **第一阶段不开浏览器**：读代码、实现、单测与单测层的拔线、写好 spec 但不跑。做完交一次报告。
- **第二阶段等 leader 放行浏览器通道**：跑 spec、端到端拔线、视觉循环、回归。
- ~~档位用 sonnet xhigh~~。**2026-10-23 派发前订正：档位 haiku max。**
  - 原写的理由是 27-2 属于「比较复杂的实现」（`CLAUDE.md`「协作与工具」）。
  - 但所有者 2026-10-19 的新要求是：派出去的活默认用最便宜的档，升到 sonnet 以上要写明便宜档做不了这一类，或这张工单没过验收。
  - 同等复杂的 27-1、28b-1、46d 2b，haiku max 都按工单交付并通过了审查，两条都不成立。
  - 第一阶段的报告过不了审查，再升档。

## 27-2 第一阶段审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase1-report.md)，是实现方 haiku max 的返回文本，leader 原样落盘。代码在 `lane/27-2` 的工作树里，还没提交。

**结论：设计接受。出「第一阶段 b」补两处缺口，仍然不开浏览器；第二阶段等全量门禁交回浏览器通道后放行。**

**裁定**：
1. **报告第 5 节缺口 (a)：被动 Miss 的处理时刻没有钳位。** 取实现方的候选 (i)，钳位做成判定结果自己的属性。
   - 现状下大跨度前跳会把被动 Miss 记在落点时刻，所以 `T_fail` 随到达方式变化，过不了 brief 的验收「失败时刻与到达方式无关」。
   - 官方 `TimeAbsolute = min(RawTime, End + MaximumJudgementOffset)`（`JudgementResult.cs:55`）。`MaximumJudgementOffset` 默认是 `WindowFor(Miss)`（`HitObject.cs:203`）。四处覆盖 leader 已核：`HoldNote.cs:94`、`TailNote.cs:23`、`SpinnerTick.cs:21`、`DrumRollTick.cs:39`。
   - 倒放回退仍用未钳位的时刻，对应官方 `RawTime`（`JudgementResult.cs:36` 的注释：判断是否回退时用它）。
2. **(d)：回放里 AC 的失败绕过了门。** 改成经 HP 的 `triggerFailure`，判定条件的计算位置不动。
   - 依据：官方 `ModAccuracyChallenge : ModFailCondition`，失败走 HP 的 `FailConditions` → `TriggerFailure` → `CheckModsAllowFailure`（`ReplayPlayer.cs:55-70`）。
3. **`src/modes/types.ts`**：实现方改了四个 ruleset 共用的契约，这个文件不在 brief 的可改清单里。接受，补进清单。
4. **处理时刻的取法**：官方的门与指示器读的都是主时钟（`ReplayPlayer.cs:66`、`ReplayFailIndicator.cs:128`），本仓读的是判定自己的时刻。这是 brief 定下的偏离，理由是让 `T_fail` 与到达方式无关，实现方已在 `failGate.ts` 头注释里写明。

## 27-2 第一阶段 b 审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase1b-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。

**结论：缺口 (d) 接受。缺口 (a) 的取法改为「被动结果取规范时刻」（报告里的 B2）。出第一阶段 c，仍然不开浏览器。**

**裁定**：

1. **冲突 1：被动结果的处理时刻，取 B2。** 按 (i) 只钳位，大跨度前跳与逐帧播放之间仍差 150 ms（6000 对 6150/6160），逐帧本身也依赖帧网格（6150 对 6160）。brief 的验收「失败时刻与到达方式无关」因此不成立。
   - **官方怎样达到一致**：官方 `RawTime` 是检测到结果的那一帧，前跳时由帧稳定容器（`FrameStabilityContainer`）按每帧不超过约 16.7 ms 追赶。所以前跳和逐帧的检测时刻相差不超过一帧，靠的是追赶，不是钳位。
   - **本仓的情况**：seek 是一步跳到目标，没有追赶，只钳位对不齐。
   - **B2 的定义**：被动结果（自动 Miss，以及到点即判的结果）的处理时刻，取「这次结果变得确定的那一刻」，即 End + 该类物件的被动阈值。
     - 阈值就是不能再被击中的边界，例如圆圈是 `CanBeHit` 的最后一档窗口。
     - tick、滑条尾、转盘本体、catch 物件这类到点即判的结果，阈值为 0。
     - 主动判定仍取输入时刻。
   - **与官方的差**：这是官方 `RawTime` 在帧无限细时的极限值，与官方相差不超过一帧，并且与网格、与到达方式都无关。
   - **对 (i) 的处理**：钳位留作上界，倒放回退仍用原始时刻（官方 `RawTime`）。
2. **冲突 2：AC 的求值时机改成「每次判定提交之后」，接受。** 理由有两条：
   - 官方 `ModAccuracyChallenge : ModFailCondition` 的判据，是 HP 在每次判定里求的；
   - `failedAtJudgement` 的快照要求失败闩锁在那一次判定上，帧末闩锁会让同一帧里后面那些判定的快照出错。
   - **实况行为的变化**：AC 失败现在会设置 `hasFailed`，与官方经 HP 闩锁一致。这一条记作 parity 修正，不算回归。
3. **报告新查出的问题：无门时，前跳与逐帧的 HP 轨迹不同**，失败的物件不一样（2800 对 2350）。
   - 推断：前跳时掉血与判定没有交错处理，官方帧稳定追赶是逐步交错的。
   - 这直接影响 autoplay 回放在 seek 之后的血量，以及「失败时刻与到达方式无关」这一条验收。
   - 第一阶段 c 要查清根因，附官方机制的出处。修法在 27-2 的文件范围内就修，配单测；超出范围的，报给 leader。
4. 补鼓卷 tick 的单测。改成 B2 之后，E2E 用例 2 去掉「预期红」，期望相等。

## 27-2 第一阶段 c 审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase1c-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。代码在工作树 `.claude/worktrees/27-2` 里，还没提交。

**结论：接受。第二阶段等全量门禁跑完再放行浏览器通道。**

**读数**（实现方的探针与单测，直接）：
- **osu，无门**：逐帧（1 ms 与 16 ms）、`seekTo(END)`、`advance(END)` 四种走法，`T_fail` 都是 2349.5，判定序列与血量逐项相同。
  - 修复前：前跳 2800、逐帧 2350。
- **有门（6000）**：三种走法都是 6149.5。
  - 修复前：6150、6160、6000。
- **四模式，无门**：逐帧与前跳的判定序列一致。
- **检查链**：退出 0，单测 4066/4066。
- **拔线**：
  - 被动结果改回检测时刻：9 红；
  - 去掉根因 A：2 红；
  - 去掉根因 B：1 红；
  - AC 绕过门：3 红。

**两个根因**（实现方查出，leader 核过官方）：
- **A：首帧丢了一段掉血。** 本仓首帧的起点等于本帧，从 `DrainStartTime` 到首帧这一段的掉血就没算。
  - 官方每帧掉 `DrainRate × (clamp(当前) − clamp(当前 − 帧长))`，两头都钳在 `[DrainStartTime, 结束]` 之内（`osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs:85-97`），所以从 `DrainStartTime` 起一点不丢。
  - 修复后实况的血量也跟着变。`gameplayFailSemantics` 单测第 1 个快照从 0.8 变成 0.77187，另外三个与 0.5 ms 逐步播放的参考值逐次相等。改动在 27-2 名下，接受。
- **B：一帧之内先整段掉血、再判定。** 官方靠帧稳定追赶，每步不超过约 16.7 ms，掉血与判定是交错的。
  - 本仓改成同一帧里的被动判定按规范时刻排序：先掉血到这次判定的时刻，再应用判定，最后掉到帧末。
  - 实况与回放都受益。

**对报告标记的裁定**：
- **C1，接受**：taiko 强击的附属判定、mania 断开的 hold 身体，取 End + 阈值，不钳到 End。
  - 官方 `TimeAbsolute` 会把这两类钉在 End。可它们实际在更晚的时刻才判定，钉在 End 会让批量掉血与逐帧对不上。
  - 这两类判定成为致命判定时，本仓的处理时刻比官方的 `TimeAbsolute` 晚。登记在本票，不另开。
- **F1，接受**：滑条尾命中的阈值取 −36（官方 `SliderEventGenerator.cs:24` `TAIL_LENIENCY = -36`，leader 已核），未命中取 0。
- **F2、F3，接受**：转盘 tick 的阈值取 `endTime − nominal`（`DrawableSpinner.cs:257-259`），鼓卷 tick 的阈值取 `hitWindowMs`（`DrawableDrumRollTick.cs:54-66`）。
- **F5，接受**：输入触发的自动 Miss 立即应用，时刻就是输入时刻，而回放里的输入时刻与网格无关。

**第二阶段要补的单测缺口**（实现方自己列出的）：
- catch 带真实接盘的前跳与逐帧对比。现在的夹具全是 miss，没覆盖接盘物理（`moveCatcher` 每次 advance 走一整步）。
- taiko、mania 被动判定的排序真正起作用的夹具，例如血量钳到 0 或 1 时，顺序会改变失败时刻。
- 同一实例倒回之后再前跳。

## 27-2 第二阶段交付（2026-10-24，leader 未审，随后停工）

交付：[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase2-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。
- 实现方自报第二阶段没有做完：浏览器项 U1–U9 未做，非浏览器项 N1–N3 未做。
- 代码存成 WIP 提交 `47ce303`，在分支 `lane/27-2` 上，已推送，没有并入。
- 所有者 2026-10-24 要求暂停，所以没有审。恢复时先审这份报告，顺序见[停工交接](../../handoff-2026-10-24/README.md)。

## 27-2 第二阶段审查（2026-10-27，leader）

审的是 2026-10-24 落盘的[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase2-report.md)与 `lane/27-2` 的 diff（WIP `47ce303`）。

**结论：不接受，出第二阶段 b。** 报告自己写着没做完（U1–U9、N1–N3）。另外，leader 读 diff 查出一处产品改动，报告只在第 5 节列了它的修改时刻（下面第 1 条）。

**裁定**：

1. **catch 判定改读物件时刻的接盘位置：接受，记为偏离。** 这是第二阶段新改的。
   - **改了什么**：`CatchRuleset.advance()` 把接盘的积分与掉血一样，按物件时刻分段推进，判定读的是物件时刻的接盘位置。原来是整帧先积分到帧末再判定。`CatchRuleset.seek.test.mts` 里一条既有用例因此从 4 个接住变成 3 个（419947 → 269562）。
   - **官方**（`pinned-b11b274d`）：
     - `osu.Game.Rulesets.Catch/UI/CatchPlayfield.cs:75-83` 把 `CatcherArea` 排在 `HitObjectContainer` 前面，注释说是为了让判定读到最新的接盘位置；
     - `UI/CatcherArea.cs:83-92` 在 `Update` 里按 `Clock.ElapsedFrameTime` 移动接盘，回放里直接取帧里记的 `CatcherX`；
     - `Objects/Drawables/DrawableCatchHitObject.cs:61-70` 在 `timeOffset >= 0` 的第一帧判定。
     - 所以官方读的是判定那一帧的帧末位置，结果随帧率变。走路速度是 0.5 px/ms，冲刺是 1.0 px/ms（`UI/Catcher.cs:71`、`:76`），一帧 16.7 ms 最多差 8～17 px。
   - **本仓的取法**：取帧无限细时的极限，也就是物件时刻的位置。这与 B2（「第一阶段 b 审查」第 1 条）同一个取法，与网格、与到达方式都无关，前跳与逐帧一致。
   - **代价**：边缘的水果在低帧率下，结果可能与官方在同一帧率下的结果不同。
   - **要补**：报告里写明这条改动和读数；catch 的端到端补跑，见第 3 条。
2. **U5、U7：票面「低通压到 300 Hz」不改，补断言。**
   - **官方**：`ReplayFailIndicator.cs:139` 把高通瞬时设到 300 Hz，`:140` 把低通按游戏时间 OutCubic 在 1000 ms 内压到 300 Hz。两条都是官方，票面那句指的是 `:140`。
   - **实现**：照「27-2 开工前的裁定」第 1 条，低通在 AudioContext 时间线上排成墙钟曲线。缺的是断言。
   - **读法**：
     - 页内同一时刻读低通的 `frequency.value` 与音源的 `playbackRate.value`。两者都是当前渲染量子的值，输出延迟互相抵消。
     - 记 m = playbackRate / r，期望截止频率 = S + (300 − S)·(1 − m³)。依据：官方 m = 1 − q，低通是 OutCubic(q) = 1 − (1 − q)³ = 1 − m³。
     - m 的衰减用相邻两次读数核：m₂ / m₁ = e^(−r·Δt / 1000)，Δt 取两次 `ctx.currentTime` 之差（毫秒）。
     - 容差从渲染量子与曲线分段误差推出，写明依据；分段误差的推导见 `REPLAY_LOWPASS_TOLERANCE_HZ`。
     - 先在一个已知排程的节点上校准这套读法，再用到产品上。
   - **报告里的读数可能有问题**：第 2、3 轮的表里，用同一行的音轨频率乘数算 1 − m³，期望的截止频率比读数高约四成：
     - m = 0.473，期望约 2600 Hz，读数 1842；
     - m = 0.402，期望约 1710 Hz，读数 1202；
     - m = 0.308，期望约 935 Hz，读数 650。
     - 那一列取的是 `replayFailView.trackFrequencyMultiplier`，即上一帧按游戏时间算的模型值；低通读的是 AudioParam 的当前值。两者不是同一时刻。
     - 先用上面的读法查清，差异出在仪器还是产品，查清之前不写断言。
3. **N2：回归范围。**
   - 「26 号票的 seek spec」是单测：`src/modes/*/…Ruleset.seek.test.mts` 四份，以及 `src/screens/gameplaySeek*.test.mts`。检查链会跑它们，N1 重跑时逐文件报通过数。
   - 端到端里走 `__owRequestSeek` 的 spec，`16c-skip-intro` 没进清单，补上。
   - 「本票原有的四条验收」是控制面的（拖动、逐帧、倍速、连续拖动），属于 27-3，27-2 不跑。
   - catch 的判定改了：`tests/19*.spec.ts` 与名字含 catch 的 spec，没跑过的全部补跑。其余三个模式的 spec 已在 62 份清单里，并入之后的全量门禁再覆盖一遍。
4. **报告第 6 节的单测缺口：四条都补。**
   - 前三条是本票「27-2 第一阶段 c 审查」末节列的。
   - 第四条是实现方自己在第一阶段 c 报告里列的：输入触发的自动 Miss 先于 advance，以及滑条尾提前命中对网格的依赖。它同属「失败时刻与到达方式无关」这条验收，一并补。
   - 每条写清夹具、断言，以及对应的拔线。
5. **U3：21d 验收 3 订正后再测。**
   - 订正见 21d 票面「验收」第 3 条：闩锁之后的判定不再改 HP 与计分，掉血照常按谱面时间进行。
   - **夹具**：失败那一刻 HP > 0、分数 > 0，例如开 SD，先打中几下，再漏一个。
   - **读数**：失败那一刻与演出结束各读一次。分数、连击、各类判定计数不变；HP 不升，下降量等于掉血率 × 这段谱面时间，容差写依据。
   - **拔线**：闩锁之后的判定照常计分 → 红。
6. **视觉循环（U1、U2）在最终代码上重拍**：
   - 每轮三个时刻齐全，每张记下墙钟与谱面读数。
   - 27 的三个时刻：指示器出现、扫频中间态、倒回之后。
   - 21d 的是 0.5、1.5、2.5 s。2.5 s 那张若被失败层盖住，另补一张 2.45 s，写明原因。
   - 顶部残留的「导入完成」是 D251（38h 承接），不归本票。
   - leader 自己抽看 PNG。
7. **拔线**：
   - 4 的原版拔不红，换成 4b：接受。4b 就是验收 3 字面的「改成只播一次」。
   - 2 的红出在 harness，重做：保住测试钩子，只改分支，让目标断言红。
   - 6 的结果只留在 error-context.md 里，把那次的结果文件拷进证据目录。
   - 7 在浏览器里跑一次。
8. **U4**：WD 变体把读数写进 annotation，再跑。
9. **N1**：在最终工作树上跑检查链；改过的单测文件逐个单独跑，报通过数。
10. **D268**：`tests/39c-catch-gameplay.spec.ts` 只改了注释，接受，随本票并入后核销。

## 27-2 第二阶段 b 审查（2026-10-27，leader）

交付：[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase2b-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。

**结论：浏览器项接受；检查链红 3 条，出第二阶段 c。**

**leader 复核**：
- 三条红在工作树上重跑，与报告一致（leader 自己跑的 TAP 在 `.claude/worktrees/27-2/<leader-scratch>/`）：
  - `src/modes/seekProperty.test.mts`：4/5；
  - `src/modes/replayFailGate.test.mts`：37/39。
- **A、C 的根因 leader 读代码定位，在副本里核过**：
  - 副本 `.claude/worktrees/27-2/<leader-scratch>/`，按裁定 1、2 各改一行。
  - 结果：`seekProperty` 5/5，`replayFailGate` 38/39（只剩 B）。
  - mania 的 12 个单测文件 92/92、catch 的 25 个 278/278，与工作树上的数目相同。
  - 改动与 TAP 入库在 [27-2-phase2b-leader/](../lane-reports-2026-10-01/27-evidence/27-2-phase2b-leader/)。
- **报告写「没有改产品代码」，不对**。这一轮改了 `Gameplay.svelte`、`gameplayFailSequence.ts`、`failSequencer.ts`，leader 读过 diff：
  - 第二阶段那四成的低通差，根因在产品：低通曲线的时间基少了一个输出延迟。`contextTimeAtTrackTime` 只加用户偏移，扫频减的是整个 totalOffset，所以低通比扫频早约 0.21–0.25 s 墙钟。另外，扫频的起点乘数用的是同一帧里更早读到的时刻，晚了 20–30 ms。
  - 两处都改成按「此刻音频时刻对应的游戏时间」算，用同一个映射。改完之后，同一时刻读到的低通与播放速率在一个渲染量子的容差内吻合（248 个读数，最大偏差是容差的 0.91）。**接受。**
  - 新加了三个只读测试钩子（`__owReplayFailAudioProbe`、`__owReplayFailAudioCtx`、`__owGameplayDrainRate`），照既有 `__owReplayFailState` 的写法，卸载时删掉。**接受。**
  - 第二阶段 c 的报告里，把这些产品改动和根因写进改动清单。
- **这一轮的 `--gpu` 全跑在核显上**：
  - 27-2 工作树的 `.tmp/local-gpu-adapter.json` 给这次开机缓存了空的 LUID，所以没加 `--use-adapter-luid`，落到默认适配器 Intel UHD（D3D11 硬件渲染）。
  - leader 现场跑 `node tools/local/gpu-adapter.mjs`，读到的是独显 `0,86649`。所以空值来自一次失败的探测；工具把失败也缓存了一整次开机。
  - 读数仍是硬件渲染，时序断言按实测帧间隔定线，结论不受影响；以后的门禁要在独显上跑。工具的修复登记 D279，由 28e 做。

**裁定**：

1. **发现 C（catch 改动破坏 seek 等价）：修产品，不改属性测试。**
   - seek 等价是 26 号票的不变量：回退到 M 等于只播放到 M（`src/modes/seekProperty.test.mts`）。
   - **根因**：
     - 第二阶段起，`advance()` 先把接盘积分到物件时刻，再判定。接住水果引起的超冲开始或取消，因此发生在物件时刻。
     - `seekTo()` 重建接盘用的是 `resyncCatcherPosition`。它把每个接住事件排在 `o.judgedAtMs`，而 `judgedAtMsOf()` 是 `endTimeMs + timeOffsetMs`，对 catch 就是判定那一帧的帧末。
     - 两条路径的超冲转移不在同一时刻，接盘位置就分开了（种子 4018 第 33 步：490.78 对 481.84）。
   - **改法**：重建时用 `advance()` 实际用过的那个时刻。建议在物件状态上记下 `advance()` 的分段点，重建时读它，不另算一遍：首帧和 seek 之后的第一帧，分段点不是物件时刻。
   - leader 副本里把这一处改成读 `o.time`，`seekProperty` 5/5，catch 单测全过。这只是为了定位，正式改法照上一条。
   - **验收**：`seekProperty` 5/5；第二阶段 b 的 catch 单测、seek 单测全绿。
   - **拔线**：重建路径改回读 `judgedAtMs` → `seekProperty` 红。
2. **发现 A（mania 一次前跳丢了长条尾的判定）：修到前跳与逐帧的判定序列相同。**
   - **根因**：`advanceNow()` 的物件循环里，头被动判完之后直接 `continue`，同一次 `advance()` 不再查尾。
     - 一次前跳越过头、尾两个漏判窗时，只出头的 Miss，尾的 Miss 和断体的 ComboBreak 要等下一次 `advance()`。
     - 这个写法 `<pruned>` 就有，不是 27-2 引入的；27-2 的前跳单测把它暴露出来。
     - leader 副本里把这个 `continue` 改成「头还没判才 `continue`」，那条单测转绿，mania 单测全过。
   - 官方没有「一次前跳」：头、尾各自每帧查一次。帧稳定播放时，时钟差距超过 1.2 帧，每步最多走 1000/60 ms（`osu.Game/Rulesets/UI/FrameStabilityContainer.cs:256-277`；首次推进除外）。所以前跳的结果要与逐帧相同。
   - 修在 `ManiaRuleset.ts` 里，属于 27-2 的文件范围。
   - **拔线**：恢复那个 `continue` → 「mania：一次前跳的提交按规范时刻排序」那条红。
   - **审查中查出的相关偏离，不在本票修**：mania 的按下只交给列游标指向的物件，游标要等长条尾判完才前移。下一个物件开始之后，按下会被丢掉，或者被前面头已判、尾没判的长条拿去续按，到不了下一个物件。
     - 官方：`osu.Game.Rulesets.Mania/UI/OrderedHitPolicy.cs` 的 `IsHittable` 让前一个物件在下一个开始之后不可击，按下落到后面的物件；命中后 `HandleHit` 把更早的未判物件强制 miss（接线在 `UI/Column.cs:173`、`:179`）。
     - 登记 D281，开追加票 20f。
3. **发现 B（输入先于 advance 时，判定归属不同）：输入在 t 时刻生效之前，先把规范时刻不晚于 t 的被动结果都判完。**
   - **依据**：B2 取帧无限细时的极限。在这个极限下，A 的漏判窗 1149.5 一关就已判 Miss，1160 的按下落到 B（官方 osu 的命中顺序见 `StartTimeOrderedHitPolicy`）。所以「先 advance 再输入」的序列 [1149.5, 1160] 是对的，「先输入」那一种是网格的产物。
   - F5 照旧：输入时刻的判定取输入时刻。
   - **验收**：`replayFailGate` 的 d1 两种到达顺序结果相同，等于 [1149.5, 1160]。
   - **拔线**：去掉「先判完被动结果」→ d1 红。
4. **缺口 (c) 补 taiko**：现在的夹具血量恒为 0，判定级复原没被拔线覆盖。补一个血量在 0 与 1 之间的 taiko 夹具；拔线 uc2 要让它红。
5. **浏览器项接受**：
   - 27-2 全量 8/8；
   - 验收 3（AC 夹具，在回放里跑）：闩锁之后的判定不改分数与计数，掉血照常。闩锁在 `HealthProcessor`、`ScoreProcessor` 里，实况与回放走同一份代码，所以这条对实况是间接证据；
   - 低通与音轨频率的断言与读法校准；
   - 墙钟指数衰减；
   - 21d-2 的 3/3 与 WD 读数；
   - 回归 19 个 spec、121 条全过；
   - 拔线 U3、2b、7，以及 6 的结果文件；
   - 视觉三轮，leader 抽看了报告点名的那几张（见下一条）。
6. **21d 视觉 2.5 s 那张是结算页，与本票无关**：本地失败演出结束就进结算页（`gameplayPlayState.ts` 的 `failAnimationComplete` → `finishRun`），官方是弹出失败层（`osu.Game/Screens/Play/Player.cs:1020-1025` 的 `onFailComplete` → `FailOverlay.Show()`）。登记 D280，由 21b 承接。21d 的视觉验收以 0.5 s、1.5 s 两张，加上 2.45 s 第 1 轮那张为准：物件越来越慢，最后停住。
7. **第二阶段 c 的顺序**：
   - 先做 1–4，不开浏览器：单测、单测层拔线、检查链。做完报一次，停下等浏览器通道。
   - 浏览器通道这时先给 28e 第二阶段。之后 27-2 再跑受影响的端到端：catch 相关的 spec、`27-2-replay-fail`、`21d-2-fail-clock`、mania 与 osu 的游玩 spec。
   - 第一次开浏览器之前，先删掉自己工作树里的 `.tmp/local-gpu-adapter.json`（那是这台机器这次开机缓存下的空值）；跑完读它，LUID 不是空的才算在独显上跑过。

## 27-2 第二阶段 c 审查（2026-10-27，leader）

交付：[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase2c-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。证据入库在 [phase2c/](../lane-reports-2026-10-01/27-evidence/phase2c/)。代码与第二阶段 b 一起由 leader 提交在 `lane/27-2` 的 `f220937`。

**结论：单测层接受，放行浏览器通道跑端到端。**

**读数**（实现方，直接）：
- 检查链退出 0，单测 4085/4085。
- 逐文件：`replayFailGate` 42/42、`seekProperty` 5/5、`OsuRuleset.test` 33/33、`TaikoRuleset.test` 24/24、`failSequencer` 13/13。
- 裁定 1–4 的拔线各红，副本读数在 `phase2c/f-mut-f1.txt`–`f6.txt`。
- 裁定 3 在 taiko、mania 上拔线也红，所以这两处原来确实有同样的问题，不是只补了 osu。

**leader 读 diff**（osu 的扫除与掉血游标，`OsuRuleset.ts` 的 `advance`、`sweepPassiveBefore`、`passivePass`）：
- 圆按「严格早于输入时刻」判被动 Miss；滑条、转盘只在确有到期判定时才推进，没有判定的输入不改任何状态。
- 扫除与 `advance()` 共用一个掉血游标，掉血与判定按时刻交错生效。帧推进落后于游标时，这一帧不再积分掉血、不记日志，日志保持单调。
- 回放输入紧跟在所在帧的 `advance()` 之后，扫除对它是空操作。这一点是读代码推出的，由端到端的回放 spec 间接覆盖。

**对四处偏离的裁定**：
1. **扫除的边界用「严格早于」，接受**。裁定 3 原写「不晚于 t」，改成「早于 t」：
   - 圆的被动 Miss 判据本来就是严格的：官方 `CanBeHit` 在 `timeOffset` 等于 meh 窗时仍可击中。
   - 官方一帧之内先处理输入、再查被动判定，所以同一时刻的输入先于被动判定。
   - 按「不晚于」实现时，滑条的 tick 在输入时刻当刻先被判掉，缺了同刻的移动，7 条既有用例红。
2. **两条既有用例改了期望，接受**：
   - osu note lock：原夹具两圆相隔 500 ms，按下前第一个圆的漏判窗早已关闭。官方那时它已经被动判过 Miss，强制 miss 的路径走不到。所以原用例测的是一个官方不会出现的状态。新夹具间隔小于漏判窗，测的还是「点中更晚的圆，更早的未判圆被强制 miss」。
   - taiko 窗口边界：漏判窗外 1 ms 按下，那个圆已在规范时刻 1000+ok 被动判 Miss；按下本身不判定，用例加了提交序列的断言。
3. **回放路径上扫除是空操作，接受为间接证据**：由端到端的回放 spec 覆盖，见下面的清单。
4. **帧推进落后于掉血游标时跳过掉血积分，接受**：原来会积分一段负值。由端到端里带掉血的游玩 spec 间接覆盖。

**放行端到端**（实现方，浏览器通道现在归 27-2）：
- leader 先把集成分支（带 28e）并进 `lane/27-2`，实现方先跑一遍检查链，退出 0 再开浏览器。并入之后守卫单测扫到的是 28e 版的音频文件，27-2 自己的文件里没有提到打断 API。
- 清单 40 个 spec：
  - 本票的两个：`27-2-replay-fail`、`21d-2-fail-clock`。
  - 文件名以 `18`、`19`、`22d`、`24c`、`24e`、`39c-catch` 开头的全部。
  - `gameplay-*` 全部，以及 `results-screen`、`16c-skip-intro`。
  - 理由：第二阶段 c 改了四个 ruleset 的输入入口与被动判定，catch 改了接盘重建，影响面是四个模式的游玩、回放保真与 catch 的画面。
- 红的用例先在集成分支上跑同一条，分清是本票引入的还是原来就红的，两边的读数都写进报告。
- 视觉循环不再重做：第二阶段 b 已接受，第二阶段 c 不改画面代码。

## 27-2 第二阶段 c 端到端审查与并入（2026-10-27，leader）

交付：[报告](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-phase2c-e2e-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。证据入库在 [phase2c-e2e/](../lane-reports-2026-10-01/27-evidence/phase2c-e2e/)；`.gitignore` 忽略 `.log`，入库时改名成 `.log.txt`。

**结论：接受。`lane/27-2` 并进集成分支 `<pruned>`。** 21d 随之关票（见 21d 票面「关票」）。27 号票没关：27-3（控制面）还没做。

**读数**（实现方，直接；每次运行都在独显 `LUID=0,86649` 上，会话是远程桌面）：
- 浏览器开跑前，检查链退出 0，单测 4094/4094；守卫单测单独跑 1/1。
- 40 个 spec 共 196 条，全过：0 红、0 跳过、0 flaky，没有需要拿集成分支对照的红。
- leader 核对了 `phase2c-e2e/batch-status.txt`：每个 spec 的退出码都是 0。另抽了 3 份 JSON（`27-2-replay-fail` 8、`39c-catch-gameplay` 15、`gameplay-real-input` 8），通过数与报告一致。

**并入**：
- `<pruned>` 在 `.scratch` 之外与 `lane/27-2` 逐字节相同，端到端的读数直接沿用。
- 集成态检查链由 leader 在并入后再跑一次，结果见 [phase2c-e2e/leader/](../lane-reports-2026-10-01/27-evidence/phase2c-e2e/leader/)。

**欠账**：
- D268 核销：只改了注释，第二阶段审查裁定 10 定的是随并入核销。
- D153（故事 270）记为部分交付，不核销：
  - 已交付：失败重现（指示器、扫频、倒回越过失败时刻的复位），经 `__owRequestSeek` 验过；
  - 还差：用进度条把 seek 断言重跑一遍，归 27-3。

**留给 27-3**：
- 控制面：暂停、±10 s、±1 s、逐帧、倍速滑块、进度条、横幅、键位；
- 本票原有的四条验收（拖动、逐帧、倍速、连续拖动）；
- 用进度条重跑故事 270 的 seek 断言。

## 清理（2026-10-29，leader）

- D 盘只剩 3.3 GB，删掉了 `.claude/worktrees/27-2/.tmp/27-2-arch-8ba2d27/` 与 `27-2-arch-6bfe342/`（各约 0.8 GB）。第二阶段 b 报告第 76 行引用过这两份。删之前核过：两份都没有链接，用临时索引对各自的提交逐文件比，没有差异，也没有多出的文件。要用时 `git archive <pruned>`、`git archive <pruned>` 即可还原。`lane/27-2` 已全部并进集成分支，其余证据没动。

## 清理：删 27-2 工作树（2026-10-29，leader）

- D 盘只剩 2.3 GB。`lane/27-2` 已全部并进集成分支，删掉 `.claude/worktrees/27-2` 腾空间。
- 删之前，把工作树里还被文档引用的证据整份归档进 [`27-evidence/worktree-archive/`](../lane-reports-2026-10-01/27-evidence/worktree-archive/)，共 481 个文件：
  - 工作树的 `.tmp/27-2/evidence/` → `worktree-archive/27-2-evidence/`（451 个）；
  - `.tmp/21d-2/evidence/` → `worktree-archive/21d-2-evidence/`（20 个）；
  - `<leader-scratch>/` → `worktree-archive/leader-review/`（10 个）。
  - `.gitignore` 会忽略的后缀加了 `.txt`。
- 本票、21d 票与 `27-evidence/` 下各份报告里写的 `.tmp/27-2/evidence/…`、`.tmp/21d-2/evidence/…`、`.claude/worktrees/27-2/<leader-scratch>/…`，照上面的对应关系到归档目录里找。
- 其余的 `.tmp` 内容没有归档，是拔线副本（`*-mut/`）、构建产物与浏览器结果目录。拔线的改法都写在各自的报告里，要用时照着重建。

## 27-3 第一阶段派发（2026-10-30，leader）

派出一个只读的第一阶段（haiku max，不开浏览器）：控制面的规则表、现状、设计、分段。它读集成分支 `aa44c228`，暂存目录 `.tmp/27-3-seg1/`，[brief](../lane-reports-2026-10-01/27-evidence/27-3-seg1-brief.md)。写代码要等 `Gameplay.svelte` 空出来（现在归 21e）。

**事实表的 ⚠️ 那条已查清**（leader，`pinned-b11b274d`）：
- ±10 s、±1 s、逐帧 ±1 这六个按钮是 `SeekButton`，挂了 `RepeatingButtonBehaviour`（`PlaybackSettings.cs:179-183`），按住会连发；
- 暂停 / 继续是普通 `IconButton`（`:93`），不连发；
- 倍速文字的格式是 `{0.00}x`（`:161`）。

## 27-3 第一阶段审查（2026-10-30，leader）

报告与核对笔记入库在 [27-evidence/27-3-seg1/](../lane-reports-2026-10-01/27-evidence/27-3-seg1/report.md)。实现方只读，读的是集成分支 `aa44c228`。

**事实表订正**（报告 1.1，leader 回源抽查过 `ReplayPlayer.cs:174-238`、`RepeatingButtonBehaviour.cs`、`Player.cs:642-700`、`:957-1000`）：
- `FastForwardReplay` 有默认键 Shift（`GlobalActionContainer.cs:194`），票面旧表写的「没有」不成立；
- `StepFrame` 先 `Stop()` 再判空帧（`ReplayPlayer.cs:210`、`:214-215`），无帧时也停钟；
- 按住连发的首段间隔约 270 ms，不是 300：300 只是初值，第一次点击之后就乘了 `0.9f`（`RepeatingButtonBehaviour.cs:77`）；
- 回放设置面板的显隐没有计时器，也不看悬停，只看鼠标 x（`ReplaySettingsOverlay.cs:120-128`）。

**leader 自己查出、报告没写的**：官方回放帧不是输入事件，而是持续采样（见裁定 4）。报告 3.1 的 `stepTargetMs` 只对已有帧做二分，直接用本仓的帧，逐帧步进在 mania 上会一步跨过几秒。

**裁定**
1. **回放里按 Esc：照官方直接退出，不弹暂停菜单。**
   - 官方：`pausingSupportedByCurrentState` 含 `!HasReplayLoaded`（`Player.cs:1054-1060`），所以 `PerformExitWithConfirmation`（`:642-666`）落到 `PerformExit`（`:668-700`）。已通过（`HasPassed`）时去结算，否则退出。
   - 回放的 `PerformFail` 不设 `HasFailed`（`ReplayPlayer.cs:240-245`，「base logic intentionally suppressed」），所以 `:650` 的「加速失败动画」分支在回放里走不到。
   - Back 不响应重复键（`HoldForMenuButton.cs:302-309`）。
   - 本仓现在弹暂停菜单（`gameplayPlayState.ts:182-186`），是偏离，27-3a-2 一起改。退出去哪，照现有暂停菜单「退出」的去向，开工时读 `App.svelte` 确认。
2. **回放暂停用新状态 `replayPaused`**，接受报告的推荐。paused 加标记要让 `menuKindFor` 与 `PauseMenu` 的挂载都判断标记。时间推进块的条件（`Gameplay.svelte:2156-2157`）不含它，暂停时自然冻结。
3. **两个官方持久化开关都进 schema，照官方默认 true。**
   - `ReplaySettingsOverlay`（`OsuConfigManager.cs:153`）：Ctrl+H 反转并持久化（`ReplayOverlay.cs:62-75`）；设置页也有入口（`HUDSettings.cs:30-31`，「游玩 > HUD」）。
   - `ReplayPlaybackControlsExpanded`（`:154`）：折叠状态（`ReplayPlayer.cs:103`）。
   - 这三处都归 27-3b，它开工时 32d 应已并入。设置页入口按 32d 重排后的分区加。
4. **逐帧的帧，照官方录制的节奏合成。**
   - 官方：`ReplayRecorder` 每次 `Update` 都试着记一帧（`ReplayRecorder.cs:51-55`），距上一帧不到 `1000/60 × Clock.Rate` 才跳过（`:80`）；按键变化是 important，不受限（`:63-74`）；鼠标移动不是（`:57-61`）。合并相同帧的 `IsEquivalentTo` 含 `Time ==`（`ManiaReplayFrame.cs:52-53`、`CatchReplayFrame.cs:69-74`），只合并同一时刻的帧。所以官方回放全程约 60 帧每时钟秒，逐帧一步约 16.7 ms × 速率。
   - 本仓：一帧是一次 `applyInput` 的实参（`src/replay/types.ts`，25 号票定的内部格式）。mania、taiko、catch 只有按键变化，osu 是每个指针事件。这份帧要全量重放以保真，不能改。
   - 做法：逐帧用的时刻表单独算，不动录制与格式。
     - `buildStepFrameTimes`（27-3a-1，纯函数，不认识具体模式）照官方贪心：下一帧 = min(下一个 important 事件, 上一帧 + 1000/60 × 速率)；
     - 哪些帧算 important，由 27-3b 接线时按模式给：osu 的 `kind === 'move'` 不算，其余都算；
     - 速率取 mod 速率，WU、WD、AS 这类变速按时刻取。用户倍速不进来：官方 `Clock.Rate` 是录制当时的，录制时没有用户倍速；
     - 起点、终点在接线时定，见下面「27-3b」。
   - 官方的实际间隔还随屏幕刷新率抖动（`Update` 才记），本仓取理想网格，这一点不追。
5. **系统重复键照官方的代码路径。**
   - 按住 ←/→、`,`/`.`、Space 都按系统重复速率反复执行：`GlobalActionContainer` 没有覆写 `HandleRepeats`（`KeyBindingContainer.cs:471` 默认 true），`ReplayPlayer.cs:174-196` 不查 `e.Repeat`。
   - 只有 FastForward（`:198`）与 Ctrl+H（`ReplayOverlay.cs:62-75`）查。
   - 报告标了「推断，未运行核」。这里的依据是代码路径本身，照它写；端到端的 27-3c 量 Space 按住时的切换。
6. **实况的只读进度条归 07b。** 07b 票面已写「进度条改成 Argon 形态」。27-3b 做的进度条组件带 `interactive`，27 只挂在观看时；07b 改 HUD 时复用它，实况传假（`SongProgress.cs:84-89` 实况 `HasReplayLoaded` 为假）。在 07b 票面记一条。
7. **进度条的第二层（追帧色）等量测。**
   - 官方两层各跟 `GameplayClock` 与 `FrameStableClock`（`ArgonSongProgressBar.cs:131-152`），只有追帧时才分开。本仓 `performSeek` 同步完成，没有追帧。
   - 27-3b 只做一层。27-3c 量出要摊帧（裁定 10）时，第二层跟摊帧一起做（27-3d）。
8. **回放面板的 VisualSettings、AudioSettings 归 16e。** 16e 第一阶段已定这两组的组件（「不另加设置键」）。官方两处用的是同一组件（`ReplaySettingsOverlay.cs:56-63`）。27-3b 做面板外壳与 PlaybackSettings，留好位置，登记 **D400** → 16e。
9. **`setUserRate` 放在 `AudioClock` 内部**：接受报告的推荐。现有五处写入点继续只传 mod 速率，`ruleset.getGameplayRate()` 仍只含 mod（判定口径，`GameplayClockExtensions.cs:10-23`，裁定 8）。
10. **过期注释**：`Gameplay.svelte:1598-1601`、`:1916-1919` 与 `tests/helpers/gameplayReady.ts:111` 的行号，都由 27-3b 改。

### 分段（替换报告第 4 节）

| 段 | 内容 | 浏览器 | 文件 | 等谁 |
|---|---|---|---|---|
| 27-3a-1 | `src/replay/` 下七个纯模块与 `player.ts` 只读帧，[brief](../lane-reports-2026-10-01/27-evidence/27-3a-1-brief.md) | 不要 | 只有 `src/replay/` | 现在开 |
| 27-3a-2 | `AudioClock.setUserRate`、`gameplayPlayState` 的 `replayPaused` 与 Esc 退出、`SamplePlayer` 的连发提示音（原创合成，官方 `UI/notch-tick` 不可抄） | 不要 | `src/engine/AudioClock.ts`、`src/screens/gameplayPlayState.ts`、`src/audio/SamplePlayer.ts` | **09b**（改 `AudioClock`、`SamplePlayer`）、**22e**（改 `gameplayPlayState`）并入 |
| 27-3b | 组件（面板、横幅、进度条）、接线、两个持久化开关与设置页入口、`icons.ts` 八个字形、逐帧时刻表的接线（important 判定、起止时刻）；impeccable | 要 | `src/screens/Gameplay.svelte`、`src/replay/*.svelte`、`src/settings/schema.ts`、`src/shell/icons.ts` | 27-3a-2；**21e** 关票（`Gameplay.svelte`）；**32d** 并入（设置页分区、`schema.ts`） |
| 27-3c | 端到端（报告 3.4，真实入口）、追帧量测（裁定 10）、回归、视觉循环 ≥ 3 轮 | 要 | `tests/27-3-*.spec.ts` | 27-3b |
| 27-3d | 量出要摊帧才开：摊帧与进度条第二层 | 要 | `src/screens/gameplaySeek.ts` 等 | 27-3c 的读数 |

`lane/22i` 改 `src/replay/types.ts`，27-3a-1 不碰这个文件，不撞。

**端到端的补充**（给 27-3c，加在报告 3.4 上）：
- 逐帧：四个模式各一例，一步的跨度断言在 1000/60 × 速率以内（按键附近可以更短）。拔线：时刻表换成原始帧，mania 必须红。
- 回放中 Esc：直接离开，不出暂停菜单。拔线：恢复弹菜单，必须红。
- 按住 Space、←、Shift：Space 反复切换、← 反复跳、Shift 只算一次。

## 27-3a-1 审查（2026-10-30，leader）

实现方（haiku max）交了 27-3a-1，报告写在返回文本里，证据入库在 [27-evidence/27-3a-1/](../lane-reports-2026-10-01/27-evidence/27-3a-1/)。代码由 leader 按路径提交在 `lane/27-3a`（`514c4346`，16 个文件），起点是集成分支 `25aaa1f7`。

**leader 复核**
- 直接：八个单测文件逐个复跑：
  - watchSeek 18、watchKeys 6、holdRepeat 7、playbackRate 10；
  - watchProgress 11、watchBanner 5、watchOverlay 4、player 7；
  - 共 68 条全过，与报告一致。
- 实现方检查链退出 0，单测 5464 条。拔线 8 根全红。
- 回源：
  - `ReplayPlayer.cs:182-188`：`±5 * (float)rate` 是 float 乘积，再乘 double 的 `BASE_SEEK_AMOUNT`；
  - `:208-228`：逐帧用严格不等号，前后各回落到首帧、末帧；seek 钳到 `[0, GetLastObjectTime()]`；
  - `osu.Game/Screens/Edit/Timing/RepeatingButtonBehaviour.cs:19-93`：先点击、再衰减 `× 0.9f`、再按新延迟算音高；不悬停时延迟回到 300；
  - 回放的 seek 按钮挂的是同一个行为（`PlaybackSettings.cs:183`），不设 `SampleFrequencyModifier`。
  - 代码与以上一致。
- 读了 `watchSeek.ts` 的贪心：下一帧取「晚于上一帧的第一个重要事件」与「上一帧 + 间隔」中较早的那个，相等只出一帧。与第一阶段审查裁定 4 一致。

**裁定**
1. **接受。**
3. **进度提示的百分比写成 `xx%`**：官方用 .NET 的 `P0`，格式随区域设置；本仓界面是中文，中文区域下没有空格。舍入照实现方的半上舍，m:ss 部分与银行家舍入在非负长度上分不出。27-3b 照这条接，不另定。
4. **用户倍速的取整**：框架在 `decimal` 上 `Math.Round`（`osu-framework` `BindableNumber.cs:77-84`，leader 读过）。double 转 decimal 按 15 位有效数字这一步，实现方没拿到 Microsoft 文档原句，记为推断。它只影响恰在半格、而 double 略小于半格的输入，单测里只有 `1.015 → 1.02` 一条依赖它。22i 的设置取值用的是同一条规则。
6. **并入时机**：本段只有新模块和 `player.ts` 的一个可见性改动，不急着并。下一个浏览器空档时 leader 把 `lane/27-3a` 并进集成分支，跑合并态检查链；27-3a-2 从并入后的集成分支起。

## 27-3a-1 并入（2026-10-30，leader）

- 照「27-3a-1 审查」裁定 6，在 21e 关票后的浏览器空档把 `lane/27-3a`（`514c4346`）并进集成分支 `9f8124f4`，合并态检查链退出 0（单测数见提交信息）。27-3a-2 从这个提交起。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `e30d98e6`。回放观看控制面（27-3a/3b/3c，并入 e30d98e6）与 27-3d（并入 43c8ade1）：追帧摊到每帧至多 10 ms（FrameStabilityContainer.cs:34），taiko 最大前跳由 199.9 ms 同步降到每帧 ≤10.3 ms、40 帧；进度条第二层（ArgonSongProgressBar.cs:131-152）；设置页「显示回放设置浮层」（HUDSettings.cs:30-36）。四份 spec 27/27（936de3df），check 6714/6714，视觉三轮无改动，impeccable []。有意偏离：倒放保留同步（实测最大 6.9 ms），理由在 gameplaySeek.ts 注释；__owRequestSeek 仍一次追完以保 27-2/22e 同步语义。搁置：回放面板 VisualSettings/AudioSettings → 16e（D400）。
