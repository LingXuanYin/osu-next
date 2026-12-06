// #160: real input of arcade modes. Attached by `src/arcade/registry.ts` through `attachModeSpecificInput`, like the mania,
// catch and taiko input layers; renderers return `null` from `toModelInput`, so this is the only input path.
//
//   - Pointers (mouse, touch, pen): each `pointerId` gets the lowest free slot (multi-finger). `pointerdown` asks the
//     renderer which action the point maps to (`actionAt`); `pointerup` / `pointercancel` releases the same action with the
//     same slot. Points outside the playable area (`null`) are ignored.
//   - Keyboard: fixed default keys per action (`ArcadeModeDef.keyBindings`, not in the rebinding panel in the first phase),
//     tracked with `HeldActionTracker` (an action is released when every key bound to it is up). Keyboard uses slot -1.
//   - Times are the queue-delay-corrected track time (`correctedTrackTimeMs`, the same formula as every other mode).
// Pause and replay gates sit on `applyInput` (`replay/patch.ts`), not here.
//
// Position input (#160 Pair 2), on when the renderer implements `positionAt`:
//   - Pointers. `pointerdown`, `pointermove` (window: drags keep working outside the canvas) and `pointerup` send
//     `{ kind: 'position', x, y, timeMs }` with the renderer's normalised coordinates, sampled by `PositionSampler`
//     (quantised, resting pointers record nothing, at most one move per 16 ms, turning points and the resting position
//     kept; a timer flushes a held-back move one interval later). A pointer's position is sent before its press and before
//     its release, so the judge knows where a press / release happened.
//   - One position, one finger. The position follows the tracking pointer: the first pressed pointer that has a position.
//     Other fingers only press and release actions (a Scanline tap with a second finger never yanks the drag finger's
//     position away). When the tracking finger lifts, the earliest other finger still down takes over (a Bounce player
//     who puts a second finger down and lifts the first keeps control without lifting everything).
//   - Hover (`ArcadePositionConfig.hover`): mouse moves without a button down drive the position (desktop catcher).
//   - Keyboard axis (`ArcadePositionConfig.keyboardAxis`, `keyboardAxis.ts`): every change of velocity sends one frame,
//     the position now plus a glide to the bound it is heading for; it starts from the ruleset's current position.
//   - Priority: a pressed pointer > the keyboard axis > hover. A touch / click is the strongest intent; hover jitter of a
//     mouse resting under the hand must not fight held arrow keys. While a pointer tracks, axis keys still update their
//     held state; lifting the last tracking pointer hands back to held keys from the pointer's last position.

import type { AudioClock } from '../../engine/AudioClock.ts'
import { correctedTrackTimeMs, HeldActionTracker } from '../../engine/InputCapture.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { physicalKeyFromKeyboardEvent } from '../../settings/inputEvents.ts'
import { chord, type PhysicalKey, type Slot } from '../../settings/keybinds.ts'
import { ArcadeRulesetBase } from './ArcadeRulesetBase.ts'
import { KeyboardAxis } from './keyboardAxis.ts'
import { DEFAULT_POSITION_ORIGIN, positionOfInput, type ArcadePoint } from './position.ts'
import { PositionSampler } from './positionSampler.ts'
import type { ArcadeAction, ArcadeButtonInput, ArcadePositionConfig, ArcadePositionInput, ArcadeRenderer } from './types.ts'

export const KEYBOARD_SOURCE = -1

export interface ArcadeInputHandle {
  detach(): void
  /** Releases everything held (pause, blur). */
  releaseAll(): void
}

export function keyBindingSlots(keyBindings: Readonly<Record<ArcadeAction, readonly PhysicalKey[]>>): Map<string, readonly Slot[]> {
  const map = new Map<string, readonly Slot[]>()
  for (const [action, keys] of Object.entries(keyBindings)) map.set(action, keys.map((k) => chord(k)))
  return map
}

/** Lowest non-negative integer not in `used`. */
export function lowestFreeSlot(used: Iterable<number>): number {
  const taken = new Set(used)
  let slot = 0
  while (taken.has(slot)) slot++
  return slot
}

export function attachArcadeInput(
  target: HTMLElement,
  clock: AudioClock,
  ruleset: ModeRuleset,
  renderer: ArcadeRenderer,
  keyBindings: Readonly<Record<ArcadeAction, readonly PhysicalKey[]>>,
  position?: ArcadePositionConfig,
): ArcadeInputHandle {
  const bindings = keyBindingSlots(keyBindings)
  const tracker = new HeldActionTracker()
  /** Pressed pointers in press order. `slot` / `action` are null for a pointer that only drives the position. */
  const pointers = new Map<number, { readonly slot: number | null; readonly action: ArcadeAction | null; lastPoint: ArcadePoint | null }>()
  const positionAt = renderer.positionAt === undefined ? null : (x: number, y: number) => renderer.positionAt!(x, y)
  const axis = positionAt !== null && position?.keyboardAxis !== undefined ? new KeyboardAxis(position.keyboardAxis) : null
  const hover = positionAt !== null && position?.hover === true
  const sampler = new PositionSampler(position?.sampling)
  /** The pointer that drives the position, `null` when none does. */
  let trackingId: number | null = null
  let lastSent: ArcadePositionInput | null = null
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  function trackTime(timeStampMs: number): number {
    return correctedTrackTimeMs(timeStampMs, clock)
  }

  function send(kind: ArcadeButtonInput['kind'], action: ArcadeAction, source: number, timeMs: number): void {
    const input: ArcadeButtonInput = { kind, action, timeMs, source }
    ruleset.applyInput(input)
  }

  function sendPositions(frames: readonly ArcadePositionInput[]): void {
    for (const frame of frames) {
      lastSent = frame
      ruleset.applyInput(frame)
    }
  }

  function cancelFlush(): void {
    if (flushTimer === null) return
    clearTimeout(flushTimer)
    flushTimer = null
  }

  /** Sends a held-back move now: before any other input, so call order stays time order. */
  function flushNow(): void {
    cancelFlush()
    sendPositions(sampler.flush())
  }

  function offerMove(point: ArcadePoint, timeMs: number): void {
    sendPositions(sampler.offer({ kind: 'position', x: point.x, y: point.y, timeMs }))
    if (sampler.hasPending && flushTimer === null) {
      flushTimer = setTimeout(() => {
        flushTimer = null
        sendPositions(sampler.flush())
      }, sampler.minIntervalMs)
    }
  }

  function forcePosition(point: ArcadePoint, timeMs: number): void {
    cancelFlush()
    sendPositions(sampler.force({ kind: 'position', x: point.x, y: point.y, timeMs }))
  }

  /** Where the position is now: the ruleset's track when it has one (it is what the judge sees, also after a seek or
   *  inputs dropped by the pause gate), else what this layer last sent. */
  function currentPoint(timeMs: number): ArcadePoint {
    if (ruleset instanceof ArcadeRulesetBase) return ruleset.currentPosition(timeMs)
    return lastSent === null ? DEFAULT_POSITION_ORIGIN : positionOfInput(lastSent, Math.max(timeMs, lastSent.timeMs))
  }

  /** Sends the keyboard axis frame for its current velocity (unless a pointer has the position). */
  function steer(timeMs: number): void {
    if (axis === null || trackingId !== null) return
    flushNow()
    const frame = axis.frameAt(currentPoint(timeMs), timeMs)
    sendPositions(sampler.force(frame))
  }

  function pointOf(e: PointerEvent): ArcadePoint | null {
    if (positionAt === null) return null
    const rect = target.getBoundingClientRect()
    return positionAt(e.clientX - rect.left, e.clientY - rect.top)
  }

  function onPointerDown(e: PointerEvent): void {
    if (pointers.has(e.pointerId)) return
    const rect = target.getBoundingClientRect()
    const action = renderer.actionAt(e.clientX - rect.left, e.clientY - rect.top)
    const point = pointOf(e)
    if (action === null && point === null) return
    const timeMs = trackTime(e.timeStamp)
    const usedSlots: number[] = []
    for (const p of pointers.values()) if (p.slot !== null) usedSlots.push(p.slot)
    const slot = action === null ? null : lowestFreeSlot(usedSlots)
    pointers.set(e.pointerId, { slot, action, lastPoint: point })
    if (point !== null && trackingId === null) {
      trackingId = e.pointerId
      forcePosition(point, timeMs)
    } else {
      flushNow()
    }
    if (action !== null && slot !== null) send('press', action, slot, timeMs)
  }

  function onPointerMove(e: PointerEvent): void {
    if (positionAt === null) return
    const held = pointers.get(e.pointerId)
    if (held !== undefined) {
      const point = pointOf(e)
      if (point === null) return
      held.lastPoint = point
      if (trackingId === null) {
        // Pressed outside the playable area, now inside: this finger takes the position.
        trackingId = e.pointerId
        forcePosition(point, trackTime(e.timeStamp))
      } else if (trackingId === e.pointerId) {
        offerMove(point, trackTime(e.timeStamp))
      }
      return
    }
    if (!hover || e.pointerType !== 'mouse' || e.buttons !== 0 || trackingId !== null || axis?.steering === true) return
    const point = pointOf(e)
    if (point !== null) offerMove(point, trackTime(e.timeStamp))
  }

  function onPointerUp(e: PointerEvent): void {
    const held = pointers.get(e.pointerId)
    if (held === undefined) return
    pointers.delete(e.pointerId)
    const timeMs = trackTime(e.timeStamp)
    const wasTracking = trackingId === e.pointerId
    if (wasTracking) {
      trackingId = null
      const point = (e.type === 'pointercancel' ? null : pointOf(e)) ?? held.lastPoint
      if (point !== null) forcePosition(point, timeMs)
      else flushNow()
    } else {
      flushNow()
    }
    if (held.action !== null && held.slot !== null) send('release', held.action, held.slot, timeMs)
    if (!wasTracking) return
    for (const [pointerId, other] of pointers) {
      if (other.lastPoint === null) continue
      trackingId = pointerId
      forcePosition(other.lastPoint, timeMs)
      return
    }
    if (axis?.steering === true) steer(timeMs)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return
    const key = physicalKeyFromKeyboardEvent(e)
    if (key === null) return
    const timeMs = trackTime(e.timeStamp)
    flushNow()
    if (axis !== null && axis.press(key)) steer(timeMs)
    for (const action of tracker.press(bindings, key)) send('press', action, KEYBOARD_SOURCE, timeMs)
  }

  function onKeyUp(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key === null) return
    const timeMs = trackTime(e.timeStamp)
    flushNow()
    if (axis !== null && axis.release(key)) steer(timeMs)
    for (const action of tracker.release(bindings, key)) send('release', action, KEYBOARD_SOURCE, timeMs)
  }

  function releaseEverything(timeStampMs: number): void {
    const timeMs = trackTime(timeStampMs)
    flushNow()
    for (const [pointerId, held] of [...pointers]) {
      pointers.delete(pointerId)
      if (held.action !== null && held.slot !== null) send('release', held.action, held.slot, timeMs)
    }
    trackingId = null
    for (const action of tracker.releaseAll()) send('release', action, KEYBOARD_SOURCE, timeMs)
    if (axis !== null && axis.releaseAll()) steer(timeMs)
  }

  function onBlur(): void {
    releaseEverything(performance.now())
  }

  target.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', onBlur)

  return {
    releaseAll(): void {
      releaseEverything(performance.now())
    },
    detach(): void {
      cancelFlush()
      target.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    },
  }
}
