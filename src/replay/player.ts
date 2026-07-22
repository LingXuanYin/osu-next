// Replay playback driver: turns a recorded ReplayData's frame stream back into the same
// InputEvent-shaped calls a live InputManager would have produced, so a "watch replay" screen can
// drive any ModeRuleset with zero mode-specific knowledge in this file.
//
// This module intentionally mirrors recorder.ts's contract: the same `keyBits` action<->bitflag
// map used to record a replay (or a hand-authored one, for foreign/imported .osr files) is required
// here to invert ReplayFrame.keys bitmasks back into discrete down/up InputEvents.
//
// What this module does NOT do: call ModeRuleset.update(timeMs). Time progression (hit object
// motion, judgement windows expiring, etc.) is identical whether the input source is a live player
// or a replay — the host's existing per-frame loop keeps driving ruleset.update() itself; this
// class only replaces the *input* half of that loop. Per SPEC.md #3, judgement must key off
// AudioClock time — tick()/advanceTo() only ever dispatch events carrying the recorded frame's own
// timeMs (never the current wall-clock/rAF time), exactly like a live InputEvent would.

import type { AudioClock } from '../engine/AudioClock'
import type { InputEvent, ModeRuleset } from '../modes/shared/Ruleset'
import type { ReplayData, ReplayFrame } from './types'

export interface ReplayPlayerOptions {
  /** InputEvent.action -> replay key-bitflag bit(s). Must match the mapping the replay was
   *  recorded with (see recorder.ts's doc comment). */
  keyBits: Record<string, number>
  /** Optional: lets tick() read "now" straight from the clock instead of the caller threading a
   *  timestamp through manually every frame. */
  clock?: AudioClock
}

export class ReplayPlayer {
  readonly replay: ReplayData

  private readonly frames: readonly ReplayFrame[]
  private readonly bitActions: ReadonlyArray<{ action: string; bit: number }>
  private readonly clock: AudioClock | null

  private ruleset: ModeRuleset | null = null
  private nextFrameIndex = 0
  private previousKeys = 0

  constructor(replay: ReplayData, options: ReplayPlayerOptions) {
    this.replay = replay
    this.frames = replay.frames
    this.bitActions = Object.entries(options.keyBits).map(([action, bit]) => ({ action, bit }))
    this.clock = options.clock ?? null
  }

  /**
   * Wire this player up to the ruleset it should drive. Playback position resets to the start.
   *
   * Also wires this player's own getCursorPosition(timeMs) into the ruleset's optional
   * setExternalCursorPosition hook (modes/shared/Ruleset.ts) — the fix for the gap that used to
   * keep osu!/catch out of replay-watch entirely (PARITY #15): getCursorPosition already did the
   * exact interpolation official's `OsuFramedReplayInputHandler`/`CatchFramedReplayInputHandler`
   * do (`Interpolation.ValueAt` between the two bracketing frames), it just had no consumer.
   * taiko/mania don't implement the optional method, so this is a no-op for them, same as before.
   *
   * This single call is also what makes Autoplay (#11, replay/autoplay.ts) work for osu!/catch:
   * an Autoplay "replay" is just a generated ReplayData played back through this exact same class,
   * so a generator's cursor/catcher positions reach judgement through the identical path a
   * recorded human replay's do.
   */
  attach(ruleset: ModeRuleset): void {
    this.ruleset = ruleset
    this.reset()
    ruleset.setExternalCursorPosition?.((timeMs) => this.getCursorPosition(timeMs))
  }

  reset(): void {
    this.nextFrameIndex = 0
    this.previousKeys = 0
  }

  get frameCount(): number {
    return this.frames.length
  }

  /** Recorded track-time (ms) of the final frame; 0 for an empty replay. */
  get durationMs(): number {
    return this.frames.length > 0 ? this.frames[this.frames.length - 1].timeMs : 0
  }

  get isFinished(): boolean {
    return this.nextFrameIndex >= this.frames.length
  }

  /** Convenience for playback loops already holding an AudioClock: reads its current time and
   *  dispatches due frames. Requires `clock` to have been passed into the constructor. */
  tick(): void {
    if (!this.clock) {
      throw new Error(
        'ReplayPlayer.tick() requires an AudioClock passed via ReplayPlayerOptions.clock; use advanceTo(timeMs) otherwise.',
      )
    }
    this.advanceTo(this.clock.getCurrentTimeMs())
  }

  /**
   * Dispatch every not-yet-processed frame whose recorded time is `<= timeMs`, in order, as
   * synthesized InputEvents on the attached ruleset. Safe to call every host frame (like a live
   * InputManager, most calls will find zero due frames and no-op) or in bursts when catching up
   * after a dropped render frame — playback fidelity (matching the exact recorded key-transition
   * order/timestamps) does not depend on how often this is called, only on it being called with a
   * monotonically non-decreasing `timeMs` for continuous forward playback. For seeking/scrubbing
   * backward, use seekTo() instead.
   */
  advanceTo(timeMs: number): void {
    if (!this.ruleset) throw new Error('ReplayPlayer.advanceTo() called before attach(ruleset)')
    while (this.nextFrameIndex < this.frames.length && this.frames[this.nextFrameIndex].timeMs <= timeMs) {
      this.dispatchFrame(this.frames[this.nextFrameIndex])
      this.nextFrameIndex++
    }
  }

  /**
   * Resync internal playback position to an arbitrary time (forward or backward) without replaying
   * every intermediate key transition as a live event — only the resulting held-key state and frame
   * index are recomputed. Use this for scrubbing a replay UI; use advanceTo()/tick() for normal
   * forward playback where every transition must fire in order.
   */
  seekTo(timeMs: number): void {
    this.nextFrameIndex = 0
    this.previousKeys = 0
    while (this.nextFrameIndex < this.frames.length && this.frames[this.nextFrameIndex].timeMs <= timeMs) {
      this.previousKeys = this.frames[this.nextFrameIndex].keys
      this.nextFrameIndex++
    }
  }

  /**
   * Interpolated cursor/aim position at an arbitrary playback time, for cursor-trail rendering or
   * for mode code that wants to sample replay "pointer position" the same out-of-band way it would
   * read a live pointer (InputEvent carries no coordinates — see recorder.ts's doc comment).
   * Clamps to the first/last frame outside the recorded range.
   */
  getCursorPosition(timeMs: number): { x: number; y: number } {
    const frames = this.frames
    if (frames.length === 0) return { x: 0, y: 0 }

    const first = frames[0]
    if (timeMs <= first.timeMs) return { x: first.x, y: first.y }

    const last = frames[frames.length - 1]
    if (timeMs >= last.timeMs) return { x: last.x, y: last.y }

    let lo = 0
    let hi = frames.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (frames[mid].timeMs <= timeMs) lo = mid
      else hi = mid
    }
    const a = frames[lo]
    const b = frames[hi]
    const span = b.timeMs - a.timeMs
    const t = span > 0 ? (timeMs - a.timeMs) / span : 0
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  }

  private dispatchFrame(frame: ReplayFrame): void {
    const changed = frame.keys ^ this.previousKeys
    if (changed !== 0) {
      for (const { action, bit } of this.bitActions) {
        if ((changed & bit) === 0) continue
        const event: InputEvent = { timeMs: frame.timeMs, action, down: (frame.keys & bit) !== 0 }
        this.ruleset!.applyInput(event)
      }
    }
    this.previousKeys = frame.keys
  }
}
