// osu!standard needs continuous cursor position, which InputManager (keyboard-only) doesn't
// provide. This listens directly on the playfield stage Container handed to loadBeatmap()
// using PixiJS's own federated pointer events -- which read screen coordinates through that
// same Container's transform (scale/position) that PixiApp.ts's resize handler maintains, so
// the screen->512x384-playfield mapping always matches what's on screen without duplicating
// PixiApp.ts's letterbox math here.
//
// Mouse buttons are treated as additional click actions ('m1'/'m2'), on equal footing with the
// keyboard k1/k2 actions the ruleset also accepts via InputManager/applyInput.
//
// ---------------------------------------------------------------------------------------------
// Input-latency notes (all figures MEASURED against this app in headless Chromium, not assumed;
// see the probe results in the input-latency task report):
//
// 1. Pixi v8's `globalpointermove` is NOT ticker-throttled. EventSystem registers a real DOM
//    `pointermove` listener and EventBoundary.mapPointerMove dispatches `globalpointermove`
//    synchronously from it, so this handler runs in the same task as the native event. (Pixi's
//    EventsTicker only *synthesises* extra moves while the pointer is idle; it never delays a
//    real one.) Measured: 240 injected moves -> 240 native callbacks -> 240 federated callbacks.
//
// 2. Chrome DOES coalesce pointer moves: 24 moves injected inside one frame arrived as a single
//    `pointermove` whose getCoalescedEvents() held all 24. That discards sub-frame motion, but
//    the dispatched event carries the *newest* sample's coordinates, so the position this class
//    reports is never behind the pointer.
//
// 3. The pending (coalesced) move is dispatched BEFORE a keydown that arrived after it, so
//    getPosition() is never BEHIND the pointer at a keypress. Measured over 40 fast
//    flick-then-press trials (moves strictly before the press): error 0.00 playfield units.
//
// 4. But it can be AHEAD. Coalescing does not stop at the key press: samples the mouse produced
//    *after* the press are delivered in the same batch, before the keydown handler runs. Measured
//    from event timestamps alone (so this is independent of injection ordering): firing
//    [32 moves A->B][keydown][32 moves B->C] as one ordered burst, in 23 of 30 trials the newest
//    pointer sample already delivered at keydown carried a `timeStamp` LATER than the keydown's
//    own — i.e. the page's "current cursor position" described motion that had not happened when
//    the key went down.
//
//    That is the positional twin of the timing bug in note 5: judging a press against "where the
//    cursor is now" charges the player for motion they made after committing to the press. During
//    a fast flick you press on circle N while the cursor is already being flung toward N+1, and
//    OsuRuleset.attemptClick tests the post-press point. Hence the timestamped sample trail below
//    and getPositionAt(): judgement asks where the cursor was AT THE PRESS.
//
//    Bound on the error: one frame of cursor motion (the batch cannot extend past the frame that
//    flushes it). The absolute px figures measured on the CI box are meaningless — it is a
//    software rasteriser and the injected sweep is compressed into ~1ms — so only the sign and
//    the mechanism are claimed here, not a magnitude.
//
// 5. The *time* on this path was wrong too — hence eventTrackTimeMs(). See engine/InputManager.ts
//    for those measurements and rationale.
// ---------------------------------------------------------------------------------------------

import { Container, Point, Rectangle, type FederatedPointerEvent } from 'pixi.js'
import type { AudioClock } from '../../engine/AudioClock'
import { eventTrackTimeMs } from '../../engine/InputManager'
import type { Vec2 } from '../../beatmap/sliderPath'
import type { InputEvent } from '../shared/Ruleset'

export type CursorClickListener = (timeMs: number, action: 'm1' | 'm2', down: boolean) => void

// Large enough to catch pointer events anywhere on screen even when the cursor strays outside
// the 512x384 playfield rect (osu! doesn't clamp the cursor to the playfield).
const HIT_AREA_MARGIN = 100_000

/** Cursor trail length. 256 samples span ~256ms even at a 1000Hz report rate — far more history
 *  than a judgement lookup needs, since the furthest back a press can ask is its own queue age. */
const TRAIL_CAPACITY = 256

/** Sanity bound on `performance.now() - event.timeStamp`, matching engine/InputManager.ts's
 *  MAX_EVENT_AGE_MS. Outside [0, this] the timestamp is from a clock domain we don't understand
 *  (or the tab was backgrounded mid-batch) — apply no correction rather than back-date wildly. */
const MAX_SAMPLE_AGE_MS = 250

function clampAge(age: number): number {
  return age > 0 && age <= MAX_SAMPLE_AGE_MS ? age : 0
}

interface TrailSample {
  /** AudioClock track time, ms. */
  t: number
  /** Raw client px — converted to playfield units at read time (see `trail`). */
  cx: number
  cy: number
}

/** Pixi's `nativeEvent` is a DOM event for mouse/pen but a normalised `PixiTouch` for touch,
 *  and the latter carries no `timeStamp` — eventTrackTimeMs() then skips the correction. */
function nativeTimeStamp(e: FederatedPointerEvent): number | undefined {
  const native = e.nativeEvent
  return 'timeStamp' in native ? native.timeStamp : undefined
}

export class CursorInput {
  private readonly stage: Container
  private readonly clock: AudioClock
  private readonly onClick: CursorClickListener
  /** Optional replay-recording bypass (modes/shared/Ruleset.ts's ModeRuleset.setInputEventListener)
   *  — fired with the exact same (timeMs, action, down) as onClick, just InputEvent-shaped, so a
   *  ReplayRecorder that can't subscribe to an external InputManager (this input is self-attached)
   *  can still see it. */
  private readonly onInputEvent?: (event: InputEvent) => void
  private position: Vec2 = { x: -1, y: -1 }
  /** Replay-watch/Autoplay position override — see modes/shared/Ruleset.ts's
   *  ModeRuleset.setExternalCursorPosition and setExternalSampler's own doc below. */
  private externalSampler: ((timeMs: number) => Vec2) | null = null

  /** Ring buffer of recent cursor samples (track time + raw client px), oldest-to-newest.
   *  Fixed size and written in place: SPEC.md #3 rules out allocation on the input path.
   *  Client px rather than playfield units so the stage transform is applied at read time,
   *  keeping PixiApp.ts's letterbox math the single owner of that mapping (see file header). */
  private readonly trail: TrailSample[] = []
  private trailHead = 0
  private trailCount = 0

  /** Maps a native clientX/clientY into Pixi screen space, refreshed from every federated event.
   *  Pixi's own client->screen map is `(client - canvasRect.topLeft) * (canvas.width / rect.width)
   *  / resolution`, which is exactly 1:1 under `autoDensity: true` (engine/PixiApp.ts sets it, and
   *  tests/gameplay-judgement.spec.ts already documents and depends on that identity). Rather than
   *  re-derive the canvas rect here, take Pixi's own answer for the event it just mapped as ground
   *  truth and place the batch's other samples relative to it. */
  private anchorClientX = 0
  private anchorClientY = 0
  private anchorGlobalX = 0
  private anchorGlobalY = 0
  private hasAnchor = false

  /** Scratch for stage.toLocal() in getPositionAt — one press-time conversion, no per-sample cost. */
  private readonly scratch = new Point()

  constructor(stage: Container, clock: AudioClock, onClick: CursorClickListener, onInputEvent?: (event: InputEvent) => void) {
    this.stage = stage
    this.clock = clock
    this.onClick = onClick
    this.onInputEvent = onInputEvent
    stage.eventMode = 'static'
    stage.hitArea = new Rectangle(-HIT_AREA_MARGIN, -HIT_AREA_MARGIN, HIT_AREA_MARGIN * 2, HIT_AREA_MARGIN * 2)
    stage.on('globalpointermove', this.handleMove)
    stage.on('pointerdown', this.handleDown)
    stage.on('pointerup', this.handleUp)
    stage.on('pointerupoutside', this.handleUp)
    // Capture-phase (so this sees the batch before Pixi's own document-level listener) and passive
    // (so it can never hold up the compositor). Purely additive: it reads getCoalescedEvents(),
    // which the federated event Pixi hands handleMove has already discarded by then.
    window.addEventListener('pointermove', this.handleNativeMove, { capture: true, passive: true })
  }

  /** Writes `this.position` in place — this runs on every pointer sample, and SPEC.md #3 rules
   *  out per-frame allocation on the input/judgement path. Also refreshes the client->screen
   *  anchor the coalesced-sample trail is placed against. */
  private track(e: FederatedPointerEvent): void {
    const local = this.stage.toLocal(e.global)
    this.position.x = local.x
    this.position.y = local.y
    const native = e.nativeEvent
    if (native && typeof (native as { clientX?: number }).clientX === 'number') {
      this.anchorClientX = (native as { clientX: number }).clientX
      this.anchorClientY = (native as { clientY: number }).clientY
      this.anchorGlobalX = e.global.x
      this.anchorGlobalY = e.global.y
      this.hasAnchor = true
    }
  }

  private pushSample(trackTimeMs: number, clientX: number, clientY: number): void {
    // Keep `t` non-decreasing: a coalesced batch is ordered oldest-first and back-dating is
    // clamped, but AudioClock time is quantised (~3ms render quanta), so ties are routine and
    // getPositionAt's binary search depends on monotonicity.
    const newest = this.trailCount > 0 ? this.sampleAt(this.trailCount - 1) : null
    const t = newest && trackTimeMs < newest.t ? newest.t : trackTimeMs
    if (this.trailCount < TRAIL_CAPACITY) {
      const idx = (this.trailHead + this.trailCount) % TRAIL_CAPACITY
      const slot = this.trail[idx]
      if (slot) { slot.t = t; slot.cx = clientX; slot.cy = clientY } else { this.trail[idx] = { t, cx: clientX, cy: clientY } }
      this.trailCount++
    } else {
      const slot = this.trail[this.trailHead]
      slot.t = t; slot.cx = clientX; slot.cy = clientY
      this.trailHead = (this.trailHead + 1) % TRAIL_CAPACITY
    }
  }

  private sampleAt(i: number): TrailSample {
    return this.trail[(this.trailHead + i) % TRAIL_CAPACITY]
  }

  /** Records a press/release's own coordinates into the trail. Button events are not `pointermove`,
   *  so handleNativeMove never sees them, yet they are the most authoritative position sample there
   *  is — the event carries the exact point the button went down at. Without this a click that
   *  follows a slider would resolve getPositionAt() to the slider's last *move* sample instead of
   *  the press's own point. */
  private recordFederated(e: FederatedPointerEvent, trackTimeMs: number): void {
    const native = e.nativeEvent as { clientX?: number; clientY?: number } | undefined
    if (!native || typeof native.clientX !== 'number' || typeof native.clientY !== 'number') return
    this.pushSample(trackTimeMs, native.clientX, native.clientY)
  }

  /** The only place a coalesced batch's *intermediate* samples are visible — the federated event
   *  Pixi dispatches carries just the batch's final point (file header note 2). */
  private handleNativeMove = (e: PointerEvent): void => {
    // See setExternalSampler's doc: while an external sampler drives judgement, real pointer
    // samples must be fully ignored, not merely superseded — this is what stops a live mouse drift
    // over the canvas during replay-watch/autoplay from ever reaching the trail or a click.
    if (this.externalSampler) return
    const clockNow = this.clock.getCurrentTimeMs()
    const perfNow = performance.now()
    // Untrusted/synthesised events (the judgement tests dispatch `new PointerEvent(...)`) and any
    // browser without coalescing report an empty list — fall back to the event's own point so this
    // path is never worse than reading the single sample.
    const batch = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    if (batch.length === 0) {
      this.pushSample(clockNow - clampAge(perfNow - e.timeStamp), e.clientX, e.clientY)
      return
    }
    for (const s of batch) this.pushSample(clockNow - clampAge(perfNow - s.timeStamp), s.clientX, s.clientY)
  }

  private handleMove = (e: FederatedPointerEvent): void => {
    if (this.externalSampler) return
    this.track(e)
  }

  private handleDown = (e: FederatedPointerEvent): void => {
    if (this.externalSampler) return
    // Judge against the press event's OWN coordinates, never the last move sample.
    this.track(e)
    const timeMs = eventTrackTimeMs(this.clock, nativeTimeStamp(e))
    this.recordFederated(e, timeMs)
    const action = e.button === 2 ? 'm2' : 'm1'
    this.onClick(timeMs, action, true)
    this.onInputEvent?.({ timeMs, action, down: true })
  }

  private handleUp = (e: FederatedPointerEvent): void => {
    if (this.externalSampler) return
    // A release carries a position too; letting slider-tracking read a stale one would judge the
    // tail against wherever the pointer last *moved*, not where it was let go.
    this.track(e)
    const timeMs = eventTrackTimeMs(this.clock, nativeTimeStamp(e))
    this.recordFederated(e, timeMs)
    const action = e.button === 2 ? 'm2' : 'm1'
    this.onClick(timeMs, action, false)
    this.onInputEvent?.({ timeMs, action, down: false })
  }

  /**
   * Wires (or clears, via `null`) an external position source — see modes/shared/Ruleset.ts's
   * ModeRuleset.setExternalCursorPosition for the full rationale (replay-watch/Autoplay driving
   * judgement instead of live input). While set:
   *   - Every real DOM/federated pointer callback above (handleMove/handleNativeMove/handleDown/
   *     handleUp) becomes a no-op — a real mouse drifting across the canvas while the user is only
   *     *watching* a replay must not reposition the trail or synthesize a click, mirroring
   *     official's `RulesetInputManager<T>.ReplayInputHandler` setter
   *     (`UseParentInput = replayInputHandler == null`): a replay/autoplay source in place is a
   *     full swap of the input path, not an overlay on top of live input.
   *   - getPositionAt() (below) and getPositionForJudgement() (below) both read through it instead
   *     of the live position/trail.
   */
  setExternalSampler(sampler: ((timeMs: number) => Vec2) | null): void {
    this.externalSampler = sampler
  }

  getPosition(): Vec2 {
    return this.position
  }

  /**
   * Judgement-time cursor read for OsuRuleset's attemptClick/isTrackingSlider/updateSpinner.
   * Delegates to the external sampler when one is wired (see setExternalSampler above); otherwise
   * returns the exact same live `this.position` getPosition() always has. Deliberately NOT
   * getPositionAt()'s trail interpolation for the live (no-sampler) branch — reusing that for live
   * click judgement previously regressed missCount (see OsuRuleset.attemptClick's own doc comment/
   * measured numbers for why), so this stays a separate call path from getPositionAt even though
   * both now resolve through the same external sampler when one is active.
   */
  getPositionForJudgement(timeMs: number): Vec2 {
    return this.externalSampler ? this.externalSampler(timeMs) : this.position
  }

  /**
   * Cursor position for VISUAL rendering only (renderer.ts's cursor + cursor-trail sprite, and its
   * flashlight-mod follow position) — a deliberately SEPARATE call path from
   * getPositionForJudgement above, even though both currently resolve identically (external
   * sampler when replay/Autoplay has one wired via setExternalSampler, else the live position).
   * Keeping them distinct means a future change to judgement's read (e.g. re-enabling
   * getPositionAt's trail interpolation, see that method's own doc comment) can never accidentally
   * also change what the player's eyes see, and vice versa — rendering must never influence
   * judgement, and this project's judgement-zero-regression contract is easier to keep when the
   * two can't drift onto the same call site by accident.
   */
  getVisualPosition(timeMs: number): Vec2 {
    return this.externalSampler ? this.externalSampler(timeMs) : this.position
  }

  /**
   * Cursor position as of AudioClock track time `timeMs`, linearly interpolated between the two
   * bracketing samples of the cursor trail.
   *
   * This is what a *keypress* must be judged against. `getPosition()` answers "where did the mouse
   * end up by the time this callback ran", and because Chromium keeps coalescing pointer samples
   * past the key press before flushing the batch, that can be a point the cursor only reached
   * after the player committed to the press (file header note 4).
   *
   * Clamps to the ends of the trail rather than extrapolating, so it never invents motion, and
   * falls back to the live position while the trail is still empty (or when no client->screen
   * anchor has been established yet, i.e. before the first federated event).
   */
  getPositionAt(timeMs: number): Vec2 {
    // sweptRadians (OsuRuleset.ts) is the one caller of getPositionAt — its per-substep spinner
    // sampling needs the correct interpolated position at arbitrary sub-frame timestamps exactly
    // the same way live trail interpolation does, so this short-circuits to the external sampler
    // first rather than needing a second call site in OsuRuleset.
    if (this.externalSampler) return this.externalSampler(timeMs)
    if (this.trailCount === 0 || !this.hasAnchor) return this.position

    const oldest = this.sampleAt(0)
    const newest = this.sampleAt(this.trailCount - 1)
    let cx: number
    let cy: number
    if (timeMs <= oldest.t) {
      cx = oldest.cx; cy = oldest.cy
    } else if (timeMs >= newest.t) {
      cx = newest.cx; cy = newest.cy
    } else {
      let lo = 0
      let hi = this.trailCount - 1
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1
        if (this.sampleAt(mid).t <= timeMs) lo = mid
        else hi = mid
      }
      const a = this.sampleAt(lo)
      const b = this.sampleAt(hi)
      const span = b.t - a.t
      const f = span > 0 ? (timeMs - a.t) / span : 1
      cx = a.cx + (b.cx - a.cx) * f
      cy = a.cy + (b.cy - a.cy) * f
    }

    this.scratch.set(
      this.anchorGlobalX + (cx - this.anchorClientX),
      this.anchorGlobalY + (cy - this.anchorClientY),
    )
    const local = this.stage.toLocal(this.scratch)
    return { x: local.x, y: local.y }
  }

  dispose(): void {
    this.stage.off('globalpointermove', this.handleMove)
    this.stage.off('pointerdown', this.handleDown)
    this.stage.off('pointerup', this.handleUp)
    this.stage.off('pointerupoutside', this.handleUp)
    window.removeEventListener('pointermove', this.handleNativeMove, { capture: true })
    this.trailCount = 0
    this.trailHead = 0
  }
}
