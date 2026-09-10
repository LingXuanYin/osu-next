// `ModeRuleset` 接缝：16 号票裁定的、四模式共用的最小生命周期契约。测试与真实调用方都只应该
// 打这五个动作——加载谱面 / 推进时间 / 施加输入 / 读取成绩状态 / 释放（见
// `.scratch/rebuild/issues/16-osu-tracer-bullet.md`「测在 ModeRuleset 这条接缝上」一节）。
//
// 游玩屏（`src/screens/Gameplay.svelte`）只认识这个接口，不 import 任何具体模式——`registry.ts`
// 是唯一的构造点。具体模式的输入形状彼此不同（osu! 是"屏幕上一个点 + 时刻"，taiko/mania 未来是
// "按下的是哪个键道 + 时刻"），所以 `applyInput` 故意留成 `unknown`，由各模式自己的 Ruleset 类
// 在实现里收窄成具体类型；调用方（游玩屏）拿到的是该模式自己 `registry.ts` 返回的具体实例，
// TypeScript 在那个更窄的类型上调用 `applyInput` 时会看到具体输入形状，不会真的经手 `unknown`。

import type { Beatmap } from '../beatmap/types.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'
import type { HitResult } from '../scoring/hitResult.ts'
import type { ScoreRank } from '../scoring/rank.ts'

/** 游玩屏/HUD 需要的成绩快照——只读，`getScoreState()` 每次调用返回一份新对象，调用方不应该
 *  假设它是内部状态的引用（`ModeRuleset` 实现可以自由决定要不要在内部缓存/复用）。 */
export interface ModeRulesetScoreState {
  totalScore: number
  accuracy: number
  combo: number
  highestCombo: number
  /** 0..1。 */
  health: number
  hasFailed: boolean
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
   *  （仅 osu!）命中热力图使用。**catch 的 `trackHitEvents` 恒为 false，这里就是空数组**
   *  ——调用方不需要为 catch 特判，结算页见空数组自然不渲染那几块。 */
  hitEvents: readonly HitEvent[]
}

export interface ModeRuleset {
  /** 加载一份已解析完毕的谱面，重置内部状态。对应接缝的「加载谱面」。 */
  loadBeatmap(beatmap: Beatmap): void
  /** 这一局应该从哪个谱面时间开始播放（喂给 `AudioClock.play()`）——可以是负数：`AudioClock`
   *  支持负数谱面时间（09 号票，倒计时/前奏建模，`play()` 会把真正出声推迟到虚拟位置到达 0），
   *  各模式据此给"第一个物件出现前需要多久预判时间"留出足够的前置量，不需要游玩屏认识"预判"
   *  这个概念本身（那是具体模式的判定细节）。必须在 `loadBeatmap` 之后调用。 */
  getRecommendedStartTimeMs(): number
  /** 把内部状态推进到给定的谱面时间（毫秒，来自 `AudioClock.getCurrentTimeMs()`）——自动 miss
   *  等"时间流逝本身触发的判定"在这里发生。对应接缝的「推进时间」。主循环每帧调用，与渲染节流
   *  无关（判定分辨率不受渲染限帧影响，见 16 号票正文第 3 条）。 */
  advance(trackTimeMs: number): void
  /** 施加一次玩家输入（点击/按键，已经过坐标变换、落在该模式自己的判定坐标系里）。
   *  对应接缝的「施加输入」。输入分发是同步调用，不得在这条路径上等待任何 Promise。 */
  applyInput(input: unknown): void
  /** 读取当前成绩状态快照。对应接缝的「读取成绩状态」。 */
  getScoreState(): ModeRulesetScoreState
  /** 这一局是否已经打完（最后一个可判定物件已经有结果，无论是命中还是自动 miss）。 */
  isComplete(): boolean
  /** 释放内部引用。对应接缝的「释放」。纯逻辑层没有需要显式销毁的 GPU/DOM 资源——那是渲染器
   *  （`OsuPlayfieldRenderer` 等）的职责，本方法只清空自己持有的谱面/判定状态数组。 */
  dispose(): void
}
