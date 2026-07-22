// Live-gameplay replay recording. Produces a ReplayData (replay/types.ts) frame stream that
// ReplayPlayer (replay/player.ts) can later feed back into a ModeRuleset as if it were live input.
//
// Deliberately generic across all four modes (osu/taiko/catch/mania): this module knows nothing
// about hit objects, judgements, or mode-specific action names. Callers (the per-mode gameplay
// integration layer) supply:
//   - a `keyBits` map translating each InputEvent.action string the active ModeRuleset emits into
//     the bit(s) that should represent it in ReplayFrame.keys (mirrors the .osr key-bitflag field,
//     see docs/FORMATS.md Part 4.4 — M1=1,M2=2,K1=4,K2=8 for osu!/taiko/catch, per-column bits for
//     mania). Recommended: keep each action's bit(s) disjoint from every other action's, otherwise
//     XOR-based diffing on playback (ReplayPlayer) can't tell which action changed.
//   - a `cursorSource` callback returning the current playfield-space pointer/aim position, since
//     InputEvent itself carries no cursor coordinates (it only models discrete key transitions) —
//     exactly mirroring how live gameplay reads pointer position out-of-band from key events.
//
// Sampling strategy: a frame is always recorded immediately on every key transition (so press/
// release timing is exact, never smeared by the sample grid), AND on a fixed cadence of track time
// (`sampleIntervalMs`, default ~17ms — close to a 60Hz frame and to osu!'s own historical "roughly
// one frame per rendered game update" approach) so cursor motion between key events is still
// reconstructable. The cadence is driven by explicit `update(timeMs)` calls from the host's
// existing per-frame loop (the same loop already calling ModeRuleset.update/PixiApp render) rather
// than an internal setInterval/rAF of its own — SPEC.md #3 keeps AudioClock the only judgement time
// source and forbids async timer queues between input and judgement; recording piggybacks on
// infrastructure that already exists instead of adding another clock.

import type { AudioClock } from '../engine/AudioClock'
import type { InputManager } from '../engine/InputManager'
import type { InputEvent } from '../modes/shared/Ruleset'
import type { RulesetId } from '../beatmap/types'
import type { ReplayData, ReplayFrame } from './types'

export type CursorPositionSource = () => { x: number; y: number }

/** Score-summary fields ReplayData needs that only the caller (who owns the ModeRuleset/ScoreState
 *  mapping for its specific mode) can fill in correctly — recorder only ever owns the frame stream. */
export interface ReplayScoreSummary {
  counts: ReplayData['counts']
  totalScore: number
  maxCombo: number
  perfect: boolean
}

export interface ReplayRecorderOptions {
  mode: RulesetId
  beatmapMd5: string
  playerName: string
  mods: number
  /** InputEvent.action -> replay key-bitflag bit(s). See module doc comment above. */
  keyBits: Record<string, number>
  cursorSource: CursorPositionSource
  /** Minimum spacing between periodic cursor-sample frames, in AudioClock track ms. Default 17
   *  (~60Hz). Key-transition frames are always recorded immediately regardless of this spacing. */
  sampleIntervalMs?: number
}

export class ReplayRecorder {
  private readonly opts: ReplayRecorderOptions
  private readonly keyBits: Record<string, number>
  private readonly cursorSource: CursorPositionSource
  private readonly sampleIntervalMs: number
  private readonly unsubscribeInput: () => void

  private readonly frames: ReplayFrame[] = []
  private heldKeys = 0
  private lastSampleTimeMs = Number.NEGATIVE_INFINITY
  private recording = false

  /**
   * `inputManager` is `null` for modes whose input is entirely self-attached rather than routed
   * through an external InputManager (osu!'s CursorInput, catch's CatcherInputController) — those
   * callers feed events via recordExternalEvent() instead (see modes/shared/Ruleset.ts's
   * ModeRuleset.setInputEventListener). Both sources record through the exact same handleInput()
   * logic; a mode like osu! that has *both* (keyboard k1/k2 via InputManager, mouse m1/m2 via the
   * bypass) can freely use both at once since they're always disjoint action sets, never double
   * counted.
   */
  constructor(_clock: AudioClock, inputManager: InputManager | null, options: ReplayRecorderOptions) {
    this.opts = options
    this.keyBits = options.keyBits
    this.cursorSource = options.cursorSource
    this.sampleIntervalMs = options.sampleIntervalMs ?? 17
    // `_clock` isn't read directly here: every timestamp this recorder ever records arrives
    // already-stamped from AudioClock, either via InputEvent.timeMs (InputManager stamps it at
    // dispatch time, see engine/InputManager.ts) or via the timeMs the host passes into update().
    // It's kept as a constructor parameter anyway so the type signature documents/enforces that
    // callers must be wiring this up against the same AudioClock instance driving judgement.
    this.unsubscribeInput = inputManager ? inputManager.subscribe(this.handleInput) : () => {}
  }

  /** Feed an InputEvent from a source other than the subscribed InputManager — same recording
   *  logic either way (see the constructor's `inputManager` doc above). */
  recordExternalEvent(event: InputEvent): void {
    this.handleInput(event)
  }

  /** Begin (or restart) accumulating frames. Call once gameplay actually starts (post count-in). */
  start(): void {
    this.recording = true
    this.frames.length = 0
    this.heldKeys = 0
    this.lastSampleTimeMs = Number.NEGATIVE_INFINITY
  }

  /** Stop recording and assemble the final ReplayData. `summary` supplies the score-header fields
   *  the recorder itself has no way to know (mode-specific judgement→count mapping is the caller's
   *  job — see modes/shared/Ruleset ScoreState). */
  stop(summary: ReplayScoreSummary): ReplayData {
    this.recording = false
    return {
      mode: this.opts.mode,
      beatmapMd5: this.opts.beatmapMd5,
      playerName: this.opts.playerName,
      counts: summary.counts,
      totalScore: summary.totalScore,
      maxCombo: summary.maxCombo,
      perfect: summary.perfect,
      mods: this.opts.mods,
      playedAt: Date.now(),
      frames: this.frames.slice(),
    }
  }

  /** Abandon the in-progress recording (e.g. player retried/quit) without producing ReplayData. */
  cancel(): void {
    this.recording = false
    this.frames.length = 0
  }

  get isRecording(): boolean {
    return this.recording
  }

  /** Snapshot of frames recorded so far (e.g. for a live "replay so far" preview). */
  getFrames(): readonly ReplayFrame[] {
    return this.frames
  }

  /** Call once per host update tick (the same loop already calling ModeRuleset.update) with the
   *  current AudioClock time, so cursor motion between key presses still gets sampled. */
  update(timeMs: number): void {
    if (!this.recording) return
    if (timeMs - this.lastSampleTimeMs < this.sampleIntervalMs) return
    this.pushFrame(timeMs)
  }

  dispose(): void {
    this.unsubscribeInput()
  }

  private handleInput = (event: InputEvent): void => {
    if (!this.recording) return
    const bit = this.keyBits[event.action]
    if (bit === undefined) return
    this.heldKeys = event.down ? this.heldKeys | bit : this.heldKeys & ~bit
    this.pushFrame(event.timeMs)
  }

  private pushFrame(timeMs: number): void {
    // Defensive monotonicity clamp: every real caller stamps frames from the same monotonic
    // AudioClock, but guard against a stray out-of-order call (e.g. a queued input event landing
    // just after a later periodic sample) corrupting frame ordering for the player/encoder.
    const last = this.frames[this.frames.length - 1]
    const clampedTime = last ? Math.max(timeMs, last.timeMs) : timeMs
    const { x, y } = this.cursorSource()

    if (last && clampedTime === last.timeMs) {
      // Coincident-time events (e.g. a key down and the periodic sampler landing on the exact
      // same ms) collapse into one frame rather than emitting a wasted zero-delta duplicate.
      last.x = x
      last.y = y
      last.keys = this.heldKeys
      return
    }

    this.frames.push({ timeMs: clampedTime, x, y, keys: this.heldKeys })
    this.lastSampleTimeMs = clampedTime
  }
}
