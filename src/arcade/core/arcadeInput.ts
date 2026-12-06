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

import type { AudioClock } from '../../engine/AudioClock.ts'
import { correctedTrackTimeMs, HeldActionTracker } from '../../engine/InputCapture.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { physicalKeyFromKeyboardEvent } from '../../settings/inputEvents.ts'
import { chord, type PhysicalKey, type Slot } from '../../settings/keybinds.ts'
import type { ArcadeAction, ArcadeButtonInput, ArcadeRenderer } from './types.ts'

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
): ArcadeInputHandle {
  const bindings = keyBindingSlots(keyBindings)
  const tracker = new HeldActionTracker()
  const pointers = new Map<number, { readonly slot: number; readonly action: ArcadeAction }>()

  function send(kind: ArcadeButtonInput['kind'], action: ArcadeAction, source: number, timeStampMs: number): void {
    const input: ArcadeButtonInput = { kind, action, timeMs: correctedTrackTimeMs(timeStampMs, clock), source }
    ruleset.applyInput(input)
  }

  function onPointerDown(e: PointerEvent): void {
    if (pointers.has(e.pointerId)) return
    const rect = target.getBoundingClientRect()
    const action = renderer.actionAt(e.clientX - rect.left, e.clientY - rect.top)
    if (action === null) return
    const slot = lowestFreeSlot([...pointers.values()].map((p) => p.slot))
    pointers.set(e.pointerId, { slot, action })
    send('press', action, slot, e.timeStamp)
  }

  function onPointerUp(e: PointerEvent): void {
    const held = pointers.get(e.pointerId)
    if (held === undefined) return
    pointers.delete(e.pointerId)
    send('release', held.action, held.slot, e.timeStamp)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return
    const key = physicalKeyFromKeyboardEvent(e)
    if (key === null) return
    for (const action of tracker.press(bindings, key)) send('press', action, KEYBOARD_SOURCE, e.timeStamp)
  }

  function onKeyUp(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key === null) return
    for (const action of tracker.release(bindings, key)) send('release', action, KEYBOARD_SOURCE, e.timeStamp)
  }

  function releaseEverything(timeStampMs: number): void {
    for (const [pointerId, held] of [...pointers]) {
      pointers.delete(pointerId)
      send('release', held.action, held.slot, timeStampMs)
    }
    for (const action of tracker.releaseAll()) send('release', action, KEYBOARD_SOURCE, timeStampMs)
  }

  function onBlur(): void {
    releaseEverything(performance.now())
  }

  target.addEventListener('pointerdown', onPointerDown)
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
      target.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    },
  }
}
