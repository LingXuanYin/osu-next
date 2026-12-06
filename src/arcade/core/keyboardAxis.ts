// #160 Pair 2 prerequisite: keyboard control of a position axis (`KeyboardAxisSpec`, declared by the mode in
// `ArcadeModeDef.position.keyboardAxis`). Pure logic; `arcadeInput.ts` feeds it key presses and sends its frames.
//
// Like the osu!catch catcher (`CatcherArea.OnPressed` / `OnReleased` count the held directions, the dash key switches the
// speed): direction = (positive held) - (negative held), both held cancel out; dash multiplies the speed while held.
// Every change of velocity produces one frame: the position now (clamped into [min, max]) and, when moving, a glide to the
// bound it is heading for, so the judge's track knows the position at any time without per-frame input.

import type { PhysicalKey } from '../../settings/keybinds.ts'
import type { ArcadePoint } from './position.ts'
import type { ArcadePositionInput, KeyboardAxisSpec } from './types.ts'

const DEFAULT_DASH_MULTIPLIER = 2

export class KeyboardAxis {
  readonly spec: KeyboardAxisSpec
  private readonly held = new Set<PhysicalKey>()
  private readonly min: number
  private readonly max: number

  constructor(spec: KeyboardAxisSpec) {
    this.spec = spec
    this.min = spec.min ?? 0
    this.max = spec.max ?? 1
  }

  handles(key: PhysicalKey): boolean {
    return this.spec.negativeKeys.includes(key) || this.spec.positiveKeys.includes(key) || (this.spec.dashKeys?.includes(key) ?? false)
  }

  /** `true` when the velocity changed (a frame is due). */
  press(key: PhysicalKey): boolean {
    if (!this.handles(key) || this.held.has(key)) return false
    const before = this.velocity
    this.held.add(key)
    return this.velocity !== before
  }

  release(key: PhysicalKey): boolean {
    if (!this.held.has(key)) return false
    const before = this.velocity
    this.held.delete(key)
    return this.velocity !== before
  }

  releaseAll(): boolean {
    const before = this.velocity
    this.held.clear()
    return this.velocity !== before
  }

  /** A direction key is held (even if both directions cancel out): the keyboard is steering. */
  get steering(): boolean {
    return this.anyHeld(this.spec.negativeKeys) || this.anyHeld(this.spec.positiveKeys)
  }

  /** Signed normalised units per ms of track time. */
  get velocity(): number {
    const direction = (this.anyHeld(this.spec.positiveKeys) ? 1 : 0) - (this.anyHeld(this.spec.negativeKeys) ? 1 : 0)
    if (direction === 0) return 0
    const dash = this.anyHeld(this.spec.dashKeys ?? []) ? (this.spec.dashMultiplier ?? DEFAULT_DASH_MULTIPLIER) : 1
    return direction * this.spec.speed * dash
  }

  /** The frame for the current velocity, starting from `from` at `timeMs`. */
  frameAt(from: ArcadePoint, timeMs: number): ArcadePositionInput {
    const axis = this.spec.axis
    const start = Math.min(this.max, Math.max(this.min, from[axis]))
    const x = axis === 'x' ? start : from.x
    const y = axis === 'y' ? start : from.y
    const v = this.velocity
    const bound = v > 0 ? this.max : this.min
    const distance = Math.abs(bound - start)
    if (v === 0 || distance === 0) return { kind: 'position', x, y, timeMs }
    // Microsecond precision keeps the glide end free of float noise (0.4 / 0.001 = 400.00000000000006).
    const endMs = Math.round((timeMs + distance / Math.abs(v)) * 1000) / 1000
    return {
      kind: 'position',
      x,
      y,
      timeMs,
      glideTo: { x: axis === 'x' ? bound : x, y: axis === 'y' ? bound : y, timeMs: endMs },
    }
  }

  private anyHeld(keys: readonly PhysicalKey[]): boolean {
    for (const k of keys) if (this.held.has(k)) return true
    return false
  }
}
