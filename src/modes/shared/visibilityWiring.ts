// 22h-2：可见性类 mod（HD / FL / CO / FI）从游玩屏到四个渲染器的接线件（纯函数与类型，不 import pixi）。
//
// - `RendererOptions`：`createModeRenderer` 多收的一个参数（`registry.ts` 只转发、不解读）。
// - `NO_VISIBILITY`：没有任何可见性类 mod 时的配置。渲染器构造时 `options` 缺省（例如单测直接 new）就用它，
//   此时渲染器的行为必须与 22h-2 之前逐字一致（nomod 不变，见票面「补充裁定」）。
// - `visibilityConfigFor`：`buildVisibilityConfig` 不认识谱面，这里补上 `breaks` 与 `gameplayStartTimeMs`。
//   首局与重开两处 `Gameplay.svelte` 传同一份。
//
// `GameplayStartTime` 的规则与出处（`pinned-b11b274d`）在 `gameplayStartTime.ts`，这里只引用它。
// 消费者：`Player.cs:297` 把它交给 `BreakTracker`（`BreakTracker.cs:54-68`）。

import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import type { Storyboard } from '../../storyboard/types.ts'
import { arToPreemptMs } from '../../difficulty/difficultyRanges.ts'
import { buildVisibilityConfig, type VisibilityConfig, type VisibilitySettings } from '../../mods/visibility.ts'
import { gameplayStartTimeMs } from './gameplayStartTime.ts'

/** 渲染器的构造选项（`createModeRenderer` 的第 5 个参数）。 */
export interface RendererOptions {
  readonly visibility: VisibilityConfig
  /** 39j：本局谱面的故事板（没有为 null / 缺省）。taiko 的旧版卷轴要数里面的精灵（官方 `DrawableTaikoRuleset.cs:55-66`），别的模式不读。 */
  readonly storyboard?: Pick<Storyboard, 'layers'> | null
}

/** 没有任何可见性类 mod 的配置（对任何模式都一样：HD、FL、CO、FI 全关）。 */
export const NO_VISIBILITY: VisibilityConfig = buildVisibilityConfig('osu', [])

export { DEFAULT_GAMEPLAY_LEAD_MS, OSU_GAMEPLAY_LEAD_FLOOR_MS } from './gameplayStartTime.ts'

/**
 * 官方 `GameplayStartTime`，导出名与签名保留（`visibilityConfigFor` 与 `visibilityWiring.test.mts` 用它）。
 * 规则只在 `gameplayStartTime.ts` 写一份。`firstObjectTimeMs` 为 null 时回落到 0。
 */
export function gameplayStartTimeMsFor(mode: RulesetId, firstObjectTimeMs: number | null, osuPreemptMs: number): number {
  return gameplayStartTimeMs(mode, firstObjectTimeMs, osuPreemptMs)
}

/**
 * 本局的可见性配置：`buildVisibilityConfig` + 谱面给出的休息段与游玩开始时刻。
 * `beatmap` 必须是烤过 mods 的那份（`applyModsToBeatmap`）：osu! 的 `TimePreempt` 读改后的 AR。
 */
export function visibilityConfigFor(mode: RulesetId, mods: readonly string[], beatmap: Pick<Beatmap, 'hitObjects' | 'breaks' | 'difficulty'>, settings?: VisibilitySettings): VisibilityConfig {
  const base = buildVisibilityConfig(mode, mods, settings)
  const first = beatmap.hitObjects[0]
  return {
    ...base,
    breaks: beatmap.breaks,
    gameplayStartTimeMs: gameplayStartTimeMsFor(mode, first ? first.time : null, arToPreemptMs(beatmap.difficulty.approachRate)),
  }
}
