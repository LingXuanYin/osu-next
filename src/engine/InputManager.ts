import type { AudioClock } from './AudioClock'
import type { InputEvent } from '../modes/shared/Ruleset'

export type InputListener = (event: InputEvent) => void

/**
 * Largest event queue age we're willing to trust and subtract (see eventTrackTimeMs).
 * Comfortably above any measured real dispatch lag (p99 was ~38ms, worst ~49ms under
 * headless load) but far below anything that could plausibly be a *correct* correction,
 * so a browser reporting a garbage `timeStamp` degrades to the old uncorrected behaviour
 * instead of throwing judgement wildly off.
 */
const MAX_EVENT_AGE_MS = 250

/**
 * Track time **at the moment the input physically happened**, not at the moment this
 * handler got to run.
 *
 * Why this exists (measured, not assumed — see the input-latency probe results recorded in
 * the task report): a DOM input event carries `timeStamp`, the `performance.now()`-based
 * instant the *browser* created it. Our handler only runs once the main thread finishes
 * whatever it was doing (rendering a frame, running Svelte reactivity, GC). Reading
 * `AudioClock.getCurrentTimeMs()` inside the handler therefore charges that entire queueing
 * delay to the player's timing.
 *
 * Measured during real gameplay (headless Chromium, demo beatmap, keydown events):
 *   mean 9.5ms, p50 6.9ms, p90 22.5ms, p99 38.2ms, max 49.1ms — always late, never early.
 *
 * Against OD5's ±49.5ms Great window that is up to 77% of the window consumed by pure
 * plumbing, and because it is *jittery* rather than constant, no amount of user latency
 * calibration can compensate for it. Subtracting the event's own age removes the term
 * entirely and turns the remaining offset into a constant that calibration *can* absorb.
 *
 * This does not touch hit windows or scoring — it only stops the engine from mis-attributing
 * its own scheduling delay to the player.
 *
 * Takes the raw `event.timeStamp` rather than the event, because not every input source has
 * one: Pixi normalises touch input into a `PixiTouch` that carries no timeStamp at all. A
 * missing/NaN value simply falls back to the uncorrected reading.
 *
 * `age` (the dispatch delay) is measured in *wall-clock* ms (`performance.now()` deltas always
 * tick at real-time speed), but it is being subtracted from a *track*-time reading —
 * AudioClock.getCurrentTimeMs() (src/engine/AudioClock.ts:155-160) advances `rate` track-ms per
 * real ms while playing (`elapsedSeconds * 1000 * this.rate`), the same multiplicative-rate
 * model osu-framework's StopwatchClock uses (Rate applied to elapsed time before folding it into
 * CurrentTime). Those two units only coincide at the default 1.00x: under DT/NC (1.5x) or HT/DC
 * (0.75x) `age` must first be scaled by the clock's current rate, or every corrected input event
 * carries a systematic timing error of `age * (rate - 1)`.
 */
export function eventTrackTimeMs(clock: AudioClock, eventTimeStampMs: number | undefined): number {
  const now = clock.getCurrentTimeMs()
  if (eventTimeStampMs === undefined) return now
  const age = performance.now() - eventTimeStampMs
  // !(age > 0) also catches NaN, and covers same-task synthetic events (tests dispatch
  // `new PointerEvent(...)` immediately, so age is ~0); > MAX rejects a bogus/zero timeStamp.
  if (!(age > 0) || age > MAX_EVENT_AGE_MS) return now
  return now - age * clock.currentRate
}

/**
 * Listens to raw keydown/keyup with no throttling/debouncing in between (SPEC.md #3:
 * nothing may sit between the browser event and judgement). Timestamps every event
 * against AudioClock so input and judgement share one clock — back-dated to the event's
 * own creation instant via eventTrackTimeMs(), so main-thread scheduling delay is not
 * charged to the player.
 *
 * Listeners are registered in the **capture** phase so gameplay input is timestamped and
 * dispatched before any bubbling UI handler can run (or swallow the key) — the earliest
 * point in the page at which we can observe the event.
 */
export class InputManager {
  private readonly clock: AudioClock
  private readonly keymap: Map<string, string>
  private readonly listeners = new Set<InputListener>()
  private readonly heldActions = new Set<string>()

  constructor(clock: AudioClock, keymap: Record<string, string>) {
    this.clock = clock
    this.keymap = new Map(Object.entries(keymap).map(([code, action]) => [code, action]))
    window.addEventListener('keydown', this.handleKeyDown, { capture: true })
    window.addEventListener('keyup', this.handleKeyUp, { capture: true })
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return
    const action = this.keymap.get(e.code)
    if (!action || this.heldActions.has(action)) return
    this.heldActions.add(action)
    this.emit({ timeMs: eventTrackTimeMs(this.clock, e.timeStamp), action, down: true })
  }

  private handleKeyUp = (e: KeyboardEvent): void => {
    const action = this.keymap.get(e.code)
    // Only report a release we actually reported a press for. A key already held when this
    // InputManager was constructed (retrying a map without letting go of Z, say) would
    // otherwise emit a lone `down: false`.
    if (!action || !this.heldActions.has(action)) return
    this.heldActions.delete(action)
    this.emit({ timeMs: eventTrackTimeMs(this.clock, e.timeStamp), action, down: false })
  }

  private emit(event: InputEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  subscribe(listener: InputListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown, { capture: true })
    window.removeEventListener('keyup', this.handleKeyUp, { capture: true })
    this.listeners.clear()
    this.heldActions.clear()
  }
}

export const DEFAULT_OSU_KEYMAP: Record<string, string> = {
  KeyZ: 'k1',
  KeyX: 'k2',
}

export const DEFAULT_TAIKO_KEYMAP: Record<string, string> = {
  KeyZ: 'kat1',
  KeyX: 'don1',
  Period: 'don2',
  Comma: 'kat2',
}
