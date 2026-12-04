// `ModeRuleset` 接缝：16 号票裁定的、四模式共用的最小生命周期契约。测试与真实调用方都只应该
// 打这五个动作——加载谱面 / 推进时间 / 施加输入 / 读取成绩状态 / 释放（见
// `.scratch/rebuild/issues/16-osu-tracer-bullet.md`「测在 ModeRuleset 这条接缝上」一节）。
//
// 游玩屏（`src/screens/Gameplay.svelte`）只认识这个接口，不 import 任何具体模式——`registry.ts`
// 是唯一的构造点。具体模式的输入形状彼此不同（osu! 是"屏幕上一个点 + 时刻"，taiko/mania 未来是
// "按下的是哪个键道 + 时刻"），所以 `applyInput` 故意留成 `unknown`，由各模式自己的 Ruleset 类
// 在实现里收窄成具体类型；调用方（游玩屏）拿到的是该模式自己 `registry.ts` 返回的具体实例，
// TypeScript 在那个更窄的类型上调用 `applyInput` 时会看到具体输入形状，不会真的经手 `unknown`。

import type { Beatmap, DifficultySection, SampleBankName } from '../beatmap/types.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'
import type { HitResult } from '../scoring/hitResult.ts'
import type { JudgementResult } from '../scoring/judgementResult.ts'
import type { ScoreRank } from '../scoring/rank.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

/**
 * 28b-fix 号：`RulesetSoundEvent.samples` 真正认识的形状——比 `HitSample` 更宽（`HitSample`
 * 结构性地满足它，四模式判定核心可以直接把自己的 `HitSample[]` 传过来，不需要显式转换）。
 * 存在的意义是让"一次要播放的采样"能表达三件 `HitSample` 表达不了的事（均为 28b-fix 号补齐,
 * catch tinyDroplet/droplet/banana 的官方 parity 缺口）：
 *   - `name` 放宽成 `string`：droplet 的 `Samples.Select(s => s.With("slidertick"))`
 *     （`JuiceStream.cs:81`）产出的逻辑名不是四个官方判定音之一。
 *   - `playbackRate`：banana `0.77 + BananaIndex*0.006`（`DrawableBanana.cs:78-82`），
 *     省略按 1（不变调）处理。
 *   - `lookupNames`/`skinOnly`：`BananaHitSampleInfo` 整体覆写 `LookupNames`
 *     （`Banana.cs:46-53`）——固定候选名,与 bank/index/suffix 无关,也不可能来自谱面自带文件
 *     （见 `src/audio/sampleResolution.ts` 的 `SampleLike` 同名字段注释）。
 */
export interface HitSamplePlayback {
  readonly name: string
  readonly normalSet: SampleBankName
  readonly additionSet?: SampleBankName
  readonly index: number
  readonly volume: number
  readonly filename: string
  readonly playbackRate?: number
  readonly lookupNames?: readonly string[]
  readonly skinOnly?: boolean
  /** 39b 号票：见 `beatmap/types.ts` 的 `HitSample.isLayered` 字段注释——`SamplePlayer` 消费。 */
  readonly isLayered?: boolean
  /** 官方 `ISampleInfo.IsHitsound`（`HitSampleInfo` 恒为 true，`HitSampleInfo.cs:33`；纯 `SampleInfo` 为 false，`SampleInfo.cs:17`）。省略按 true。
   *  false 的样本取自带 Effect 音量的样本库，所以在 mixer 里时是 effect × hitsound × master（`SamplePlayer` 经 `mixerEffectGain`）。 */
  readonly isHitsound?: boolean
}

/**
 * 28b 号票：判定/按键 → 打击音的对外事件通道。**`ModeRuleset` 本身不知道 `SamplePlayer` 存在**
 * （不 import `src/audio/*`）——它只把"发生了什么、该配哪组采样"喂给调用方注册的监听器,
 * `Gameplay.svelte` 才是唯一知道两者都存在、把它们接在一起的地方（16 号票"游玩屏是泵"这条
 * 不变量的直接推论：模式层不认识播放引擎，播放引擎不认识具体模式）。
 *
 * 两种事件对应官方两条完全不同的发声路径（见 28-hitsounds.md 追加段"官方发声时机"表）：
 *   - `'judgement'`：物件被判定（`DrawableHitObject.PlaySamples`，只在命中时真正出声,
 *     `osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs:494`）。osu!/catch/mania 都走
 *     这条（**28b-fix 号更正**：官方 mania 没有覆写 `GetSamples()`/`LoadSamples()`——taiko 才有
 *     `DrawableTaikoHitObject.cs:122-123`，mania 的 tap/头/尾都是裸 `DrawableNote`，命中同样会
 *     经基类 `PlaySamples()`；只有长条尾恒为空，见 `ManiaRuleset.applyAndTrack` 注释），
 *     `samples` 是该物件（或滑条头/tick/repeat/tail 各自）自己的采样组;miss 时 ruleset 仍应该
 *     发出这个事件（`samples: []`）——监听器一部分用它做断连音真值表检查
 *     （`SamplePlayer.onJudgement` 的 `shouldPlayComboBreak`，与是否命中无关）。
 *   - `'press'`：taiko 鼓面反馈（`DrumSampleTriggerSource.Play`）/mania 列反馈
 *     （`GameplaySampleTriggerSource.Play`，`osu.Game.Rulesets.Mania/UI/Column.cs:192`）——
 *     按键即触发,与这一按键是否真的命中了什么物件无关,`samples` 来自"当前最合适物件"
 *     （`GetMostValidObject`，见 `src/audio/mostValidObject.ts`）。**28b-fix 号更正**：mania 的
 *     `judgement`/`press` 两条通道官方确实会同一次命中各响一次（不是互斥设计，源码里就是两条
 *     独立路径），taiko 因为 `GetSamples()` 被覆写成空,`judgement` 通道天然不发声,不需要额外
 *     互斥处理。
 *
 * `position`：0..1 归一化声像位置（`SamplePlayer.onJudgement`/`playHitSamples` 的 `opts.position`
 * 语义），各模式按自己的坐标系换算好再传——osu! 用**物件自身**的 x（`DrawableHitObject.
 * CalculateSamplePlaybackBalance` 读 `SamplePlaybackPosition`,官方是物件的 `HitObject.X` 换算,
 * 不是玩家点击位置)；mania **28b-fix 号更正**：`judgement` 通道用
 * `column/effectiveTotalColumns`（`DrawableManiaHitObject.cs:29-36`），`press` 通道恒 0.5
 * （`GameplaySampleTriggerSource.PlaySamples` 从不写 `.Balance`，见 `ManiaRuleset.
 * triggerColumnFeedback` 注释）。
 *
 * 28b-fix 号新增第三种 `kind:'loop'`：osu! 滑条滑行/whistle、转盘旋转这类**状态**而非**事件**的
 * 持续音源（`DrawableSlider.Update()`/`DrawableSpinner.updateSpinningSample` 每帧重新断言一次
 * "现在该不该在响",不是边缘触发）。`ModeRuleset` 实现应当在 `advance()` 里对每一个仍然相关的
 * 物件**每帧**都 emit 一条（不只在状态变化的那一帧），调用方（`SamplePlayer.setLoopState`）内部
 * 做幂等 start/stop，见该方法文档。`loopId` 是这条循环音自己的稳定标识（同一物件跨帧必须复用
 * 同一个字符串）,`active`/`samples` 语义与 `SamplePlayer.setLoopState` 完全一致
 * （`active:false` 或 `samples:[]` 都表示"这一刻不该有声音"）,`result` 对这个 kind 无意义。
 */
export interface RulesetSoundEvent {
  /** 28c-A 号新增 `'oneshot'`：与判定/按键都无关的一次性效果音（目前只有 osu! 转盘
   *  `spinnerbonus-max`——`DrawableSpinner.cs:358` `maxBonusSample.Play()`,超出生成的 tick 池
   *  仍在转时触发的一次性"满"加成音,与任何 `HitObject` 判定事件都无关,不适合套进
   *  `kind:'judgement'`（会误触发断连音真值表）或 `kind:'press'`（语义上专属 taiko/mania 按键
   *  反馈）,因此单开一种）。 */
  kind: 'judgement' | 'press' | 'loop' | 'oneshot'
  /** 仅 `kind:'judgement'` 有意义——断连音真值表需要读 `comboAtJudgement`/`comboAfterJudgement`。 */
  result?: JudgementResult
  samples: readonly HitSamplePlayback[]
  position: number
  /** 仅 `kind:'loop'` 有意义：这条循环音自己的稳定标识。 */
  loopId?: string
  /** 仅 `kind:'loop'` 有意义：本帧这条循环音是否应该在响。 */
  active?: boolean
  /** 28c-A 号新增，仅 `kind:'loop'` 有意义：这条循环音本帧的播放速率倍数（1=不变调）——
   *  `DrawableSpinner.cs:286-288`（latest-20261126）`Frequency.Value =
   *  min(100000/44100, 20000/44100 + progressUnclamped × 40000/44100)`。省略按 1 处理。 */
  frequencyRatio?: number
  /** 28c-A 号新增，仅 `kind:'loop'` 有意义：这条循环音从"不响"变"响"时的音量淡入时长（ms）——
   *  `DrawableSpinner.cs:159` `spinningSample.VolumeTo(1, 300)`。省略/0 表示瞬时到位（sliderslide/
   *  sliderwhistle 官方本来就是瞬时 `Play()`,不带淡入）。 */
  fadeInMs?: number
  /** 28c-B 号新增，仅 `kind:'press'` 有意义：这条按键反馈音属于哪个并发频道（`SamplePlayer.
   *  playWhiffSamples`/`flushChannel` 的分组键）——taiko 鼓面反馈传 `'centre'`/`'rim'`
   *  （`DrumSampleTriggerSource` 每类鼓面各自一份 `AudioContainer`/并发池的等价物）,
   *  省略落在共享的默认频道（mania 列反馈、其余调用行为不变）。 */
  channel?: string
  /** 28c-B 号新增，仅 `kind:'press'` 有意义：在播放这次的采样**之前**先打断哪个频道仍在响的
   *  一次性音——`DrumSamplePlayer.flushCenterTriggerSources`/`flushRimTriggerSources`
   *  （`DrumSamplePlayer.cs:83-95`）,taiko 强击命中时传对应类别,其余情况省略（不 flush）。 */
  flushChannel?: string
  /** 28c-B 号新增，仅 `kind:'press'` 有意义：叠加 `DrumSampleTriggerSource.ApplySampleInfo`
   *  的 `-0.05 + RNG.NextDouble(0.1)` 随机声像抖动（`DrumSampleTriggerSource.cs:61-66`）——
   *  只有 taiko 鼓面反馈传 `true`。 */
  randomPanJitter?: boolean
  /** 28c-A 号新增，仅 `kind:'loop'` 有意义：这条循环音从"响"变"不响"时的音量淡出时长（ms）——
   *  `DrawableSpinner.cs:163` `spinningSample.VolumeTo(0, fade_out_duration)`。省略/0 表示瞬时
   *  停止（sliderslide/sliderwhistle 官方是瞬时 `Stop()`）。**与 `SamplePlayer.stopAllLoops()`
   *  无关**——暂停/失败演出走的是官方 `ISamplePlaybackDisabler` 那条独立的"立即静音"路径
   *  （`Player.cs:564` `samplePlaybackDisabled.Value = ... || GameplayClockContainer.IsPaused`,
   *  `PausableSkinnableSound.SamplePlaybackDisabledChanged` 直接 `base.Stop()`,不带淡出),
   *  `stopAllLoops()` 因此永远是瞬时的，不读这个字段。 */
  fadeOutMs?: number
}

export type RulesetSoundListener = (event: RulesetSoundEvent) => void

/**
 * 25e 号票段 0：ruleset 在 `applyInput` 真正施加了一个按下或松开之后发出的通知，给视觉用（按键反馈、
 * 按键计数器）。与 `RulesetSoundEvent` 并列、各管各的：声音只说"该不该响"，这里只说"哪个动作被按下或松开"。
 *
 * 真实输入（各模式的 `attach*Input`、osu 的 `attachInputCapture`）与回放/自动游玩（`ReplayPlayer` 经
 * `originalApplyInput`）最终都打到 `applyInput` 上，所以这条通道对两者一视同仁，调用方不需要区分。
 * 暂停（`attachRecordingPatch` 的闸门）与观战（`attachPlaybackPatch` 的静音）挡在 `applyInput` 之前，
 * 不发通知。
 *
 * - `type`：`'press'` 按下，`'release'` 松开。
 * - `action`：各模式自己的动作值，接口层不解释（同 `applyInput(input: unknown)`）：taiko 为 `TaikoAction`，
 *   mania 为列号（`ManiaInputEvent.column`），catch 为 `CatchAction`，osu 为 `OsuTrackedAction`；没有指明
 *   具体动作时为 `undefined`（osu 的合并松开 `kind:'up'`，以及没带动作的按下）。
 * - `timeMs`：这次输入的谱面时间，与传给 `applyInput` 的 `timeMs` 相同。
 *
 * 只在 `applyInput` 没有忽略这次输入时才发；各模式的早退逐个写在各自实现的注释里。回调是同步的，不得在里面
 * 等待 Promise，也不得再调 `applyInput`（会把同一次输入施加两遍）。
 */
export interface RulesetInputEvent<A = unknown> {
  type: 'press' | 'release'
  action: A
  timeMs: number
  /** 只有 `type:'press'` 且被模式的输入拦截器拦下时才有（taiko 的 Single Tap：官方拦截器排在计数触发器之后、鼓面之前，
   *  `TaikoModSingleTap.cs:56`、`RulesetInputManager.cs:174-184`；osu 的 Single Tap / Alternate：`heldOnly` 的按下，`InputBlockingMod.cs:98`）：
   *  这次按下只给按键计数器数，不判定、不发声；taiko 的鼓面不该亮，osu 的光标闪红。 */
  blocked?: true
}

/** `A` 按模式收窄 `action`：各 ruleset 的 `setInputListener` 用自己的动作类型声明（方法参数双变，仍满足 `ModeRuleset`）。 */
export type RulesetInputListener<A = unknown> = (event: RulesetInputEvent<A>) => void

/** 游玩屏/HUD 需要的成绩快照——只读，`getScoreState()` 每次调用返回一份新对象，调用方不应该
 *  假设它是内部状态的引用（`ModeRuleset` 实现可以自由决定要不要在内部缓存/复用）。 */
export interface ModeRulesetScoreState {
  totalScore: number
  accuracy: number
  /** 23b 号票补齐：`ScoreProcessor.maximumAccuracy`（"如果从此刻起全部拿到最高判定，最终 accuracy
   *  会是多少"）——Accuracy Challenge 的 `AccuracyMode.MaximumAchievable` 档需要它
   *  （见 `src/mods/accuracyChallenge.ts` 的 `pickAccuracyForMode`），此前四个 ruleset 内部都已经
   *  持有这个值（`ScoreProcessor.maximumAccuracy` 字段），只是没有透传到这里。 */
  maximumAccuracy: number
  combo: number
  highestCombo: number
  /** 0..1。 */
  health: number
  hasFailed: boolean
  /** 让 `hasFailed` 变成 true 的那次判定被处理时的谱面时刻（ms）；未失败为 `null`。回放的失败指示器以它为零点（27-2）。 */
  failTimeMs: number | null
  rank: ScoreRank
  /** 已经产生判定结果的物件数（含自动 miss）。 */
  judgedCount: number
  /** 这份谱面总共有多少个「会产生判定」的物件——用于进度条/"是否打完"判断。 */
  totalCount: number

  // ---- 结算页要用的三样。31 号票（结算页）不许改本文件，所以它把形状写在
  // `src/screens/resultsTypes.ts` 里等接线；这里是 leader 在批次末把电线接上的那一头。
  // 三样都直接来自各 ruleset 已经持有的 `ScoreProcessor`，不是新算出来的。

  /** 各判定档次的当前计数（`ScoreProcessor.scoreResultCounts`），判定分布明细面板用。 */
  scoreResultCounts: ReadonlyMap<HitResult, number>
  /** 满分模拟计数（`ScoreProcessor.maximumResultCounts`）——让"实际 0 次"的档次仍显示成
   *  一行「0 次 / 0%」而不是整行消失。 */
  maximumResultCounts: ReadonlyMap<HitResult, number>
  /** 命中事件序列（`ScoreProcessor.hitEvents`），供时间分布直方图 / UR / 平均偏差 /
   *  （仅 osu!）命中热力图使用。**26 号票之前 catch 的 `trackHitEvents` 恒为 false，这里恒为
   *  空数组**——26 号票为了让 `ScoreProcessor.revertResult()` 在 seek 回退时不抛错，把 catch
   *  改回了默认的 `trackHitEvents:true`（见 `CatchRuleset.loadBeatmap` 头注释），本字段（`Catch
   *  Ruleset.getScoreState()` 透传的 `this.scoreProcessor.hitEvents`）因此**不再恒为空数组**。
   *  "catch 的命中事件恒为空"这条对外契约仍然成立，但改由 `CatchRuleset` 自己另一个硬编码返回
   *  `[]` 的 `get hitEvents()` getter 承担（两者是分开的两个访问路径，`getScoreState().hitEvents`
   *  不再自动为空）——已核实调用方（`Results.svelte` 的 `showTimingStats`）按 `mode` 而不是按
   *  `hitEvents` 是否为空来决定要不要用它，catch 被显式排除在外，不受影响。 */
  hitEvents: readonly HitEvent[]
}

/**
 * 22b 号票：`loadBeatmap` 第二参——解锁"mod 真正进到 ruleset"这条线（分数倍率 / mania HR·EZ
 * 判定窗 / catch HR 偏移）。`beatmap` 参数本身在真实调用点已经是 `applyModsToBeatmap` 烤过
 * HR/EZ 的那份（CS/AR/OD/HP 已改），因此**恢复不出**官方 `ScoreMultiplierContext.
 * difficultyWithoutMods` 要求的"未改难度"——必须由调用方另外传 `rawDifficulty`。 */
export interface LoadBeatmapOptions {
  /** 本局生效的 mod acronym 集合（大写，如 `'HR'`）。省略等价空数组——分数倍率取 1，
   *  mania 判定窗/catch 转换走 nomod 路径。 */
  readonly mods?: readonly string[]
  /** 官方 `ScoreMultiplierContext.difficultyWithoutMods`：**没有被 HR/EZ 烤过**的原始四维难度
   *  （`osu.Game/Rulesets/Ruleset.cs:216` 用 `BeatmapInfo.Difficulty`，不是应用 mod 之后那份）。
   *  省略时回退用第一个参数自身的 `beatmap.difficulty`（等价"调用方没有单独的生谱面可传"，
   *  只影响读这个上下文的少数 mod，如 `DA`）。
   *  22c 号票：它同时是**转谱阶段**读的难度——官方先转谱、后施加 HR/EZ（`osu.Game/Beatmaps/
   *  WorkingBeatmap.cs:298,308-313`），taiko 的鼓卷时长与 swell 所需击打数、mania 的列数都读它；
   *  开了 HR/EZ 却不传，taiko 会按改后难度转谱（D111）。 */
  readonly rawDifficulty?: DifficultySection
  /** 27-2：非 autoplay 回放的失败门（`src/replay/failGate.ts` 的 `replayFailVeto`）。挂在 `loadBeatmap` 里
   *  模拟满分之后才装上的 `HealthProcessor` 上，所以模拟本身不过门。省略即普通判据（实况、autoplay）。 */
  readonly failVeto?: (processedAtMs: number) => boolean
  /** 27-2/AC：每次判定提交之后调用一次（两个 applyResult 都已跑完，同一次 advance 内、下一次提交之前），参数是该判定的规范时刻（judgementProcessedTimeMs：被动结果为 End+被动阈值，主动结果为钳位后的输入时刻）。
   *  Accuracy Challenge 的谓词在 Gameplay.svelte 里对 `getScoreState()` 求值，命中则调 `triggerAccuracyFailure`。省略即不回调。 */
  readonly onJudgementCommitted?: (processedTimeMs: number) => void
  /** #87：每次真实判定（不含 `loadBeatmap` 里的满分模拟）在施加到 HealthProcessor / ScoreProcessor **之前**调用一次，参数是那条判定本身。
   *  漫游的电台自动在这里给它打 `autoAssisted`（随后生成的 `HitEvent` 带上同一个标记），并收下判定供结算的手打段统计（`roam/humanSegmentStats.ts`）。
   *  回调是同步的，只许写 `autoAssisted`、不得改别的字段。省略即不回调。 */
  readonly tagJudgement?: (result: JudgementResult) => void
  /** 22i：本局 mod 的设置值（`src/mods/modSettings.ts` 的 `SelectedModSettings`，缺的取默认）。分数倍率、失败类 mod、
   *  mania 判定窗的 `SpeedChange` 读它；观看回放时是回放携带的那份（`Replay.modSettings`）。 */
  readonly modSettings?: SelectedModSettings
}

export interface ModeRuleset {
  /** 加载一份已解析完毕的谱面，重置内部状态。对应接缝的「加载谱面」。`options` 见
   *  `LoadBeatmapOptions` 文档——22b 号票新增，四个具体实现都必须消费 `mods`/`rawDifficulty`
   *  才能让分数倍率与 mania/catch 的 mod 效果真正生效。 */
  loadBeatmap(beatmap: Beatmap, options?: LoadBeatmapOptions): void
  /** 把内部状态推进到给定的谱面时间（毫秒，来自 `AudioClock.getCurrentTimeMs()`）——自动 miss
   *  等"时间流逝本身触发的判定"在这里发生。对应接缝的「推进时间」。主循环每帧调用，与渲染节流
   *  无关（判定分辨率不受渲染限帧影响，见 16 号票正文第 3 条）。 */
  advance(trackTimeMs: number): void
  /** 施加一次玩家输入（点击/按键，已经过坐标变换、落在该模式自己的判定坐标系里）。
   *  对应接缝的「施加输入」。输入分发是同步调用，不得在这条路径上等待任何 Promise。 */
  applyInput(input: unknown): void
  /** 读取当前成绩状态快照。对应接缝的「读取成绩状态」。 */
  getScoreState(): ModeRulesetScoreState
  /** 27-2/AC：Accuracy Challenge 命中时经 HealthProcessor 的闩锁失败（同一道回放门，`triggerFailure`）。 */
  triggerAccuracyFailure(processedAtMs: number): void
  /** 这一局是否已经打完（最后一个可判定物件已经有结果，无论是命中还是自动 miss）。 */
  isComplete(): boolean
  /**
   * 23b 号票：`Gameplay.svelte` 每帧调用，把当前真实时钟速率（官方 `GameplayClockExtensions.
   * GetTrueGameplayRate()` 的等价物）同步进 ruleset——真实判定发生时（不是 `loadBeatmap` 里
   * 满分模拟用的 `descriptors`，那份官方模拟路径本来就不设置 `GameplayRate`，见 `DrawableHitObject.
   * ApplyResult<T>` 里只在真实判定时写 `Result.GameplayRate = ... GetTrueGameplayRate()`，
   * `JudgementProcessor.SimulateAutoplay` 走的 `CreateResult` 从不碰这个字段）用它填充
   * `HitEvent.gameplayRate`，而不是硬编码 1。恒定速率 mod（DT/HT/NC/DC）与 Wind Up/Wind Down
   * 由 `Gameplay.svelte` 在外部算好速率后调用它；Adaptive Speed 启用后（见 `enableAdaptiveSpeed`）
   * 由 ruleset 自己接管演进，这个方法此时的入参会被忽略。
   */
  setGameplayRate(rate: number): void
  /**
   * 读取当前生效的 gameplayRate——普通模式下等于上一次 `setGameplayRate` 设的值；Adaptive Speed
   * 启用后是 ruleset 内部按 `src/mods/adaptiveSpeedRate.ts` 逐判定/逐帧演进的 `speedChange`。
   * 调用方每帧读它去驱动 `AudioClock.setRate()`——"先问 ruleset 要当前速率，再把它写回时钟与
   * 下一帧的 setGameplayRate"这个顺序,是 Adaptive Speed 下唯一能让"驱动时钟的速率"与"HitEvent
   * 里记录的速率"始终一致的做法（ruleset 才是这条速率真正的权威来源）。
   */
  getGameplayRate(): number
  /**
   * 23b 号票：启用 Adaptive Speed 的判定反馈闭环（`pushHitResult`/`getRelativeRateChange`，
   * 见 `src/mods/adaptiveSpeedRate.ts`）——只应该在 `loadBeatmap` 之后、真正开始游玩之前调用一次。
   * 启用后 `getGameplayRate()` 改为返回内部 `speedChange`，`advance()` 每帧驱动阻尼演进。
   * 可选：**catch 官方没有注册 `ModAdaptiveSpeed`**（05 号草稿 §1 已核实），`CatchRuleset`
   * 不需要实现这个方法——调用方（`registry.ts`/`Gameplay.svelte`）不会在 catch 上调用它。
   */
  enableAdaptiveSpeed?(initialRate: number): void
  /**
   * 26 号票：seek——把内部状态跳变到 `targetMs`，正确性靠"已判定条目按判定时刻 LIFO 撤销
   * （`src/modes/judgementStack.ts`）+ `advance()` 重新推导"（票面原话）。倒放与快进走同一个
   * 方法（票面"时钟直接跳"）。四个 ruleset 各自的实现头注释有各自的成本论证——统一保证：
   * 耗时只随 `(targetMs, 调用前进度]` 区间内被撤销的判定条目数变化，不随 `targetMs` 在整曲里
   * 的绝对位置变化（针对归档"越往后拖越慢"那个陷阱的直接反面）。
   *
   * 返回值：本次实际从判定栈弹出（=撤销）的判定条目数——快进（`targetMs` 晚于任何已判定条目）
   * 恒为 0。供成本类测试断言用，不供玩法逻辑消费。
   *
   * **不负责重建"输入历史驱动的连续状态"**（osu! 光标位置、catch 接盘连续坐标）——这类状态与
   * `OsuRuleset.seekTo` 头注释同一条架构边界：`seekTo()` 只保证判定/计分/血量与"从零只播放到
   * `targetMs`"完全一致，连续物理状态的正确性由调用方重新喂 `(seek 目标, 原进度]` 区间的真实
   * 输入 / 回放帧（`ReplayPlayer.seekTo` + `advanceTo`）来恢复。
   */
  seekTo(targetMs: number): number
  /**
   * 28b 号票：注册打击音事件监听器——`loadBeatmap` 之后随时可调，传 `null` 取消订阅
   * （`Gameplay.svelte` 卸载/重开旧实例时调用）。**必须实现**（不是可选方法）：这正是 28 号票
   * 交付后又没有任何调用点的那条线,做成可选签名会让"某个模式忘了接"这类错误重新变得可以
   * 静默通过 `npm run check`。四个具体 Ruleset 各自决定何时触发、`samples` 里放什么
   * （见 `RulesetSoundEvent` 文档）,调用方（`Gameplay.svelte`）对四个模式一视同仁,只管转发给
   * `SamplePlayer`。 */
  setSoundListener(listener: RulesetSoundListener | null): void
  /**
   * 25e 号票段 0：注册输入事件监听器——见 `RulesetInputEvent` 文档。`loadBeatmap` 之后随时可调，传 `null`
   * 取消订阅。**必须实现**（不是可选方法）：理由同 `setSoundListener`，做成可选签名会让"某个模式忘了接"
   * 静默通过 `npm run check`。
   */
  setInputListener(listener: RulesetInputListener | null): void
  /** 释放内部引用。对应接缝的「释放」。纯逻辑层没有需要显式销毁的 GPU/DOM 资源——那是渲染器
   *  （`OsuPlayfieldRenderer` 等）的职责，本方法只清空自己持有的谱面/判定状态数组。 */
  dispose(): void
}
