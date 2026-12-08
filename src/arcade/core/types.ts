// #160 arcade modes: the shared shapes of the arcade core (Trace, Dash, Scanline, Bounce).
//
// Arcade modes are not official rulesets: they are original modes that convert any `.osu` beatmap (any source mode) into
// their own chart with a deterministic converter. They therefore do not widen `RulesetId` (which keeps meaning "the `.osu`
// source format / official ruleset"); the play pipeline takes `PlayModeId = RulesetId | ArcadeModeId` (`src/modes/playMode.ts`)
// and every arcade branch is delegated to `src/arcade/registry.ts`.

import type { Container } from 'pixi.js'
import type { Beatmap, BreakPeriod, DifficultySection } from '../../beatmap/types.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { RendererOptions } from '../../modes/shared/visibilityWiring.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import type { MeterWindow } from '../../screens/hud/hitErrorMeterModel.ts'
import type { HitResult } from '../../scoring/hitResult.ts'
import type { PhysicalKey } from '../../settings/keybinds.ts'

/** The four arcade modes, in switcher order. */
export const ARCADE_MODE_IDS = ['trace', 'dash', 'scanline', 'bounce'] as const

export type ArcadeModeId = (typeof ARCADE_MODE_IDS)[number]

/** A logical action of an arcade mode (`'tap'`, `'lane0'`, `'lane1'`, ...). Each mode names its own. */
export type ArcadeAction = string

/** Press / release of a logical action. `source` is the pointer slot (multi-finger); keyboard uses a negative slot. */
export interface ArcadeButtonInput {
  readonly kind: 'press' | 'release'
  readonly action: ArcadeAction
  readonly timeMs: number
  readonly source: number
}

/**
 * Position of position-driven modes (Scanline drag chains, Bounce catcher): normalised playfield coordinates (the renderer's
 * `positionAt`). Without `glideTo` the position holds until the next position input; with it the position moves linearly from
 * (`x`, `y`) at `timeMs` to (`glideTo.x`, `glideTo.y`) at `glideTo.timeMs` and stays there (the keyboard axis and autoplay use
 * it; the same idea as the catch position frames' `glideTo`). Evaluate with `positionOfInput` (`position.ts`).
 */
export interface ArcadePositionInput {
  readonly kind: 'position'
  readonly x: number
  readonly y: number
  readonly timeMs: number
  readonly glideTo?: { readonly x: number; readonly y: number; readonly timeMs: number }
}

/** The argument of an arcade ruleset's `applyInput`. Serialisable: replay frames store it as-is and it always carries `timeMs`. */
export type ArcadeInput = ArcadeButtonInput | ArcadePositionInput

export interface ArcadeConvertInput {
  /** Parsed beatmap of any source mode (`general.mode` is any `RulesetId`). Its `difficulty` is the raw one (not mod-baked). */
  readonly beatmap: Beatmap
  /** Raw difficulty (not changed by EZ). EZ is applied by the hit window formula and the drain fit, not by conversion. */
  readonly difficulty: DifficultySection
}

export interface ArcadeChart<O> {
  readonly mode: ArcadeModeId
  /** Written into replays: a replay recorded with another converter version is refused instead of being played back wrong. */
  readonly converterVersion: number
  /** Ascending by `time`, stable. */
  readonly objects: readonly O[]
  readonly breaks: readonly BreakPeriod[]
}

/** A pure function of the beatmap content: no clock, no settings, no `Math.random`. */
export type ArcadeConverter<O> = (input: ArcadeConvertInput) => ArcadeChart<O>

export interface ArcadeRenderer extends ModeRenderer {
  /** Canvas pixel to logical action; `null` when the point is outside the playable area. The judge only knows actions. */
  actionAt(canvasX: number, canvasY: number): ArcadeAction | null
  /**
   * Position-driven modes: canvas pixel to normalised playfield coordinates; `null` when the point is not playable. Implementing
   * it turns on position input (`arcadeInput.ts`). Modes that only use one axis return a constant for the other one (so
   * movement along it is never recorded). Clamp inside the playfield here if drags may leave it.
   */
  positionAt?(canvasX: number, canvasY: number): { x: number; y: number } | null
}

/**
 * Keyboard control of a position axis (like the osu!catch catcher): while a direction key is held the position moves at
 * `speed` towards `min` / `max` and stops there; both directions held cancel out; a dash key multiplies the speed.
 */
export interface KeyboardAxisSpec {
  readonly axis: 'x' | 'y'
  /** Keys moving towards `min` (left / up). */
  readonly negativeKeys: readonly PhysicalKey[]
  /** Keys moving towards `max` (right / down). */
  readonly positiveKeys: readonly PhysicalKey[]
  /** Normalised units per millisecond of track time (so DT / HT scale it like everything else). */
  readonly speed: number
  readonly dashKeys?: readonly PhysicalKey[]
  /** Default 2. */
  readonly dashMultiplier?: number
  /** Default 0. */
  readonly min?: number
  /** Default 1. */
  readonly max?: number
}

/** Position input settings of a mode (`ArcadeModeDef.position`). */
export interface ArcadePositionConfig {
  readonly keyboardAxis?: KeyboardAxisSpec
  /** Mouse moves without a button down drive the position too (desktop catcher). Default false: only pressed pointers do. */
  readonly hover?: boolean
  /** Replay sampling of pointer moves (`positionSampler.ts`). */
  readonly sampling?: { readonly minIntervalMs?: number }
}

export interface ArcadeModeDef<O = unknown> {
  readonly id: ArcadeModeId
  /** `false` keeps the mode out of the switcher (not shipped yet). */
  readonly available: boolean
  readonly converterVersion: number
  readonly convert: ArcadeConverter<O>
  createRuleset(): ModeRuleset
  createRenderer(playfieldRoot: Container, initialWidth: number, initialHeight: number, options: RendererOptions): Promise<ArcadeRenderer>
  /** `ruleset` comes from `createRuleset()` and has been `loadBeatmap`ed. */
  autoplay(ruleset: ModeRuleset): ReplayFrame[]
  /** Fixed default keys per action (not in the rebinding panel in the first phase). */
  readonly keyBindings: Readonly<Record<ArcadeAction, readonly PhysicalKey[]>>
  readonly keyCounterActions: readonly ArcadeAction[]
  /** Hit error meter windows for an effective OD (EZ already applied, see `arcadeDifficulty`). */
  meterWindows(overallDifficulty: number): MeterWindow[]
  /** Judgement kinds this mode can produce (results screen breakdown). */
  readonly resultKinds: readonly HitResult[]
  /** Multiplies the arcade hit windows (`hitWindows.ts`). 1 unless a mode needs otherwise. */
  readonly windowScale: number
  /** Position-driven modes: keyboard axis, hover, sampling. The pointer side only needs the renderer's `positionAt`. */
  readonly position?: ArcadePositionConfig
}
