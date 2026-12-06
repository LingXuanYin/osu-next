// #160: the values the play screen and the shell take from an arcade mode definition instead of the official tables.
// Pure functions of the play mode, so `Gameplay.svelte` / `App.svelte` keep one-line calls and the logic is unit tested.

import type { DifficultySection } from '../../beatmap/types.ts'
import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'
import type { Replay } from '../../replay/types.ts'
import type { MeterWindow } from '../../screens/hud/hitErrorMeterModel.ts'
import type { HitResult } from '../../scoring/hitResult.ts'
import type { PhysicalKey } from '../../settings/keybinds.ts'
import { readableKeyName } from '../../settings/keybindEditorLogic.ts'
import { arcadeDifficulty } from '../core/mods.ts'
import { arcadeModeDef } from '../registry.ts'

/** Key counter actions of an arcade mode; `null` for official modes (the play screen keeps its own table). */
export function arcadeKeyCounterActions(playMode: PlayModeId): readonly string[] | null {
  return isArcadeMode(playMode) ? arcadeModeDef(playMode).keyCounterActions : null
}

/** Hit error meter windows of an arcade session (raw difficulty, EZ halves OD like the judge); `null` for official modes. */
export function arcadeMeterWindows(playMode: PlayModeId, rawDifficulty: DifficultySection, mods: readonly string[]): MeterWindow[] | null {
  if (!isArcadeMode(playMode)) return null
  return arcadeModeDef(playMode).meterWindows(arcadeDifficulty(rawDifficulty, mods).overallDifficulty)
}

/** Judgement kinds an arcade mode can produce (results breakdown); `null` for official modes. */
export function arcadeResultKinds(playMode: PlayModeId): readonly HitResult[] | null {
  return isArcadeMode(playMode) ? arcadeModeDef(playMode).resultKinds : null
}

/** Great window (ms) of an arcade session for the results timing bar; `null` for official modes. */
export function arcadeGreatWindowMs(playMode: PlayModeId, rawDifficulty: DifficultySection, mods: readonly string[]): number | null {
  const windows = arcadeMeterWindows(playMode, rawDifficulty, mods)
  if (windows === null || windows.length === 0) return null
  return Math.min(...windows.map((w) => w.lengthMs))
}

/** Whether an arcade mode's fixed keys use this key (the shell lets gameplay keep it). `false` for official modes. */
export function arcadeConsumesKey(playMode: PlayModeId, trigger: PhysicalKey): boolean {
  if (!isArcadeMode(playMode)) return false
  return Object.values(arcadeModeDef(playMode).keyBindings).some((keys) => keys.includes(trigger))
}

export type ReplayRefusal =
  | { readonly kind: 'mode'; readonly replayMode: PlayModeId }
  | { readonly kind: 'converter'; readonly recorded: number | undefined; readonly current: number }

/**
 * Why a replay cannot be watched in this session, or `null` when it can. The mode must match the play mode; an arcade
 * replay must also come from the current converter version (another version converts a different chart, so it would
 * play back wrong instead of failing loudly).
 */
export function replayRefusal(replay: Pick<Replay, 'mode' | 'converterVersion'>, playMode: PlayModeId): ReplayRefusal | null {
  if (replay.mode !== playMode) return { kind: 'mode', replayMode: replay.mode }
  if (!isArcadeMode(playMode)) return null
  const current = arcadeModeDef(playMode).converterVersion
  return replay.converterVersion === current ? null : { kind: 'converter', recorded: replay.converterVersion, current }
}

/** Converter version an arcade recording carries; `undefined` for official modes (their replays have no such field). */
export function recorderConverterVersion(playMode: PlayModeId): number | undefined {
  return isArcadeMode(playMode) ? arcadeModeDef(playMode).converterVersion : undefined
}

/**
 * The keys a framed arcade mode tells desktop players about (mode banner): the first `limit` distinct default keys of the
 * mode, in definition order, readable names joined by " / ". Empty for official modes.
 */
export function arcadeKeyHint(playMode: PlayModeId, limit = 3): string {
  if (!isArcadeMode(playMode)) return ''
  const keys: string[] = []
  for (const list of Object.values(arcadeModeDef(playMode).keyBindings)) for (const key of list) if (!keys.includes(key)) keys.push(key)
  return keys.slice(0, limit).map(readableKeyName).join(' / ')
}
