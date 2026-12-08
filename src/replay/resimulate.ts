// 30 号票：由「生谱面 + 回放」重新模拟出终局成绩状态，不需要任何渲染上下文（没有 Pixi、没有 DOM、没有音频）。
//
// 成绩详情页不读存档里固化的统计，而是把那一局的回放重新喂给判定核心，所以统计口径永远是当前的计分规则
// （04 号票 Q3；官方 `StatisticsPanel.cs:114` 留的 TODO 预定的方向）。走的是 `ModeRuleset` 接缝：
// `createModeRuleset` → `loadBeatmap` → `ReplayPlayer.advanceTo` → `getScoreState`，与 `Gameplay.svelte` 看回放时
// 是同一套判定 / 计分 / HP 核心，没有第二份实现（spec 故事 253、256）。
//
// 装配照 `Gameplay.svelte` 的看回放路径：烤了 HR/EZ 的谱面、`mods` 与未烤的原始难度一并交给 ruleset、非 autoplay 回放挂失败门、
// 按 mods 驱动速率（`mods/rateMode.ts`，游玩屏共用同一份）。回放自带 mods，调用方不另传（`Replay.mods`，25 号票）。
// 22i：mod 的设置值同样取回放携带的（`Replay.modSettings`，格式 1 的回放没有，全取默认），与游玩屏看回放同一条路：交给 ruleset、驱动速率、AS 初速。
//
// **与原局不完全逐位相等的只有一处**：Wind Up / Wind Down 的速率是谱面时间的函数，原局每个渲染帧取一次，这里每个输入帧取一次，
// 命中事件里的 `gameplayRate` 可能差到百分位（`Math.Round(·, 2)` 的那一位），UR 随之有极小的差。其余统计（总分、准确率、连击、判定计数、
// 命中偏差、命中位置）逐位相等。看回放本身（`Gameplay.svelte`）也是这个口径。

import { getLastObjectTime } from '../beatmap/parser.ts'
import type { Beatmap } from '../beatmap/types.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'
import { deserializeSelectedModSettings } from '../mods/modSettings.ts'
import { adaptiveSpeedInitialRateOf } from '../mods/modSettingsConsumers.ts'
import { determineRateMode, sampleRateMode } from '../mods/rateMode.ts'
import { createModeRuleset } from '../modes/registry.ts'
import { modRulesetOf } from '../modes/playMode.ts'
import type { ModeRulesetScoreState } from '../modes/types.ts'
import { replayFailVeto } from './failGate.ts'
import { attachPlaybackPatch } from './patch.ts'
import { ReplayPlayer } from './player.ts'
import type { Replay } from './types.ts'

/** 回放最后一帧与谱面最后一个物件的结束时刻，取较晚者，再往后推进这么久，让只靠时间流逝触发的判定（自动 miss、滑条尾、长条尾）全部落地。 */
const TAIL_MS = 5000

/**
 * @param beatmap 生谱面（没有烤过 HR/EZ），即 `BeatmapArchive` 里 `load()` 出来的那份。
 * @param replay 那一局录下的回放；`replay.mods` 决定怎么烤谱面、怎么驱动速率。
 */
export function resimulateReplay(beatmap: Beatmap, replay: Replay): ModeRulesetScoreState {
  const mods = replay.mods
  // #160：街机回放的 mod 设置按宿主（osu）的规则还原。
  const modSettings = deserializeSelectedModSettings(modRulesetOf(replay.mode), replay.modSettings)
  const played = applyModsToBeatmap(beatmap, mods, modSettings)
  const ruleset = createModeRuleset(replay.mode)
  ruleset.loadBeatmap(played, {
    mods,
    modSettings,
    rawDifficulty: beatmap.difficulty,
    failVeto: replayFailVeto(replay.frames),
  })
  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(replay.frames, patch.originalApplyInput)

  const rateMode = determineRateMode(mods, played, modSettings)
  const frames = replay.frames
  if (rateMode.kind === 'adaptive') ruleset.enableAdaptiveSpeed?.(adaptiveSpeedInitialRateOf(modRulesetOf(replay.mode), modSettings))
  else ruleset.setGameplayRate(sampleRateMode(rateMode, frames.length > 0 ? frames[0]!.timeMs : 0))

  // 逐帧推进：每一帧之前先把这一刻的速率推给 ruleset（真实判定会把它写进命中事件），与 `Gameplay.svelte` 的 `syncGameplayRate` 同一顺序。
  // 恒定速率 mod 不需要逐帧同步，一次性推进即可。
  if (rateMode.kind === 'windRamp') {
    for (const frame of frames) {
      ruleset.setGameplayRate(sampleRateMode(rateMode, frame.timeMs))
      player.advanceTo(ruleset, frame.timeMs)
    }
  }
  const lastFrameMs = frames.length > 0 ? frames[frames.length - 1]!.timeMs : 0
  const endMs = Math.max(lastFrameMs, getLastObjectTime(played)) + TAIL_MS
  if (rateMode.kind === 'windRamp') ruleset.setGameplayRate(sampleRateMode(rateMode, endMs))
  player.advanceTo(ruleset, endMs)
  return ruleset.getScoreState()
}
