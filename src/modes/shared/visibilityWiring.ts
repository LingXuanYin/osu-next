// 22h-2：可见性类 mod（HD / FL / CO / FI）从游玩屏到四个渲染器的接线件（纯函数与类型，不 import pixi）。
//
// - `RendererOptions`：`createModeRenderer` 多收的一个参数（`registry.ts` 只转发、不解读）。
// - `NO_VISIBILITY`：没有任何可见性类 mod 时的配置。渲染器构造时 `options` 缺省（例如单测直接 new）就用它，
//   此时渲染器的行为必须与 22h-2 之前逐字一致（nomod 不变，见票面「补充裁定」）。
// - `visibilityConfigFor`：`buildVisibilityConfig` 不认识谱面，这里补上 `breaks` 与 `gameplayStartTimeMs`。
//   首局与重开两处 `Gameplay.svelte` 传同一份。
//
// 出处（`pinned-b11b274d`，用 `git show` 回源核过）：
//   - osu!：`DrawableOsuRuleset.cs:82-90`，`GameplayStartTime = first.StartTime − max(2000, first.TimePreempt)`，没有物件时 0；
//   - 其余三个模式：`DrawableRuleset.cs:64`，`GameplayStartTime = Objects.FirstOrDefault()?.StartTime − 2000 ?? 0`；
//   - 消费者：`Player.cs:297` 把它交给 `BreakTracker`（`BreakTracker.cs:54-68`）。

import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import { arToPreemptMs } from '../../difficulty/difficultyRanges.ts'
import { buildVisibilityConfig, type VisibilityConfig, type VisibilitySettings } from '../../mods/visibility.ts'

/** 渲染器的构造选项（`createModeRenderer` 的第 5 个参数）。 */
export interface RendererOptions {
  readonly visibility: VisibilityConfig
}

/** 没有任何可见性类 mod 的配置（对任何模式都一样：HD、FL、CO、FI 全关）。 */
export const NO_VISIBILITY: VisibilityConfig = buildVisibilityConfig('osu', [])

/** 官方 `GameplayStartTime` 里 osu! 之外的固定提前量（`DrawableRuleset.cs:64`）。 */
export const DEFAULT_GAMEPLAY_LEAD_MS = 2000
/** osu! 的提前量下限（`DrawableOsuRuleset.cs:87` 的 `Math.Max(2000, …)`）。 */
export const OSU_GAMEPLAY_LEAD_FLOOR_MS = 2000

/**
 * 官方 `GameplayStartTime`。`firstObjectTimeMs` 为 null 表示谱面没有物件，官方两处都回落到 0。
 * `osuPreemptMs` 只有 osu! 读（第一个物件的 `TimePreempt`，由改后的 AR 给出）。
 */
export function gameplayStartTimeMsFor(mode: RulesetId, firstObjectTimeMs: number | null, osuPreemptMs: number): number {
  if (firstObjectTimeMs === null) return 0
  if (mode === 'osu') return firstObjectTimeMs - Math.max(OSU_GAMEPLAY_LEAD_FLOOR_MS, osuPreemptMs)
  return firstObjectTimeMs - DEFAULT_GAMEPLAY_LEAD_MS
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
