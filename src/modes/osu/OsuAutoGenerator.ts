// Ports osu.Game.Rulesets.Osu/Replays/OsuAutoGenerator.cs (+ OsuAutoGeneratorBase.cs) — the DELAYED
// MOVEMENTS=false path only (true is Autopilot-only, out of scope here, same restriction the task
// spec for #11 carries). Produces a ReplayFrame[] a ReplayPlayer can drive exactly like a recorded
// human play: this is how official Autoplay itself works too (ModAutoplay : ICreateReplayData hands
// a generated replay to the normal replay-playback pipeline, see osu.Game/Rulesets/Mods/
// ModAutoplay.cs) — not an analogy this project is choosing, the actual official architecture.
//
// Reuses buildGameplayObjects(beatmap) (gameplayObjects.ts) for every piece of geometry/timing this
// needs (stacked positions, slider positionAt(), spinner requiredSpins) — no geometry is
// re-derived here.

import type { Beatmap } from '../../beatmap/types'
import { arToPreemptMs } from '../../beatmap/difficultyRanges'
import type { Vec2 } from '../../beatmap/sliderPath'
import type { ReplayFrame } from '../../replay/types'
import { buildGameplayObjects, type GameplayObject } from './gameplayObjects'

// Matches App.svelte's OSU_REPLAY_KEY_BITS = { m1: 1, m2: 2, k1: 4, k2: 8 } — the same map
// ReplayPlayer decodes both a recorded human replay's and this generator's frames with, so the
// bits chosen here have to line up with that map, not be internally arbitrary. Only k1/k2 are ever
// emitted (never m1/m2): AutoGenerator.cs's own frames are keyboard-shaped (OsuAction.LeftButton/
// RightButton, which this project's k1/k2 already model 1:1), and staying off m1/m2 means this
// generator's correctness never depends on OsuRuleset.applyInput's m1/m2 fix (#15) having landed.
const K1_BIT = 4
const K2_BIT = 8

/** `AutoGenerator.KEY_UP_DELAY` — public const, shared by osu!/taiko upstream. */
const KEY_UP_DELAY_MS = 50
/** `OsuAutoGeneratorBase.GetFrameDelay(t) = ApplyModsToRate(t, 1000.0/60)` — no mod-rate scaling in
 *  this port (v1: this project's mod system doesn't feed a rate into replay/autoplay generation),
 *  so this is the unscaled 60Hz interval verbatim. */
const FRAME_DELAY_MS = 1000 / 60
/** `OsuAutoGeneratorBase`'s `reactionTime = ApplyModsToRate(t, 100)`, unscaled for the same reason. */
const REACTION_TIME_MS = 100
/** `OsuAutoGenerator.MIN_FRAME_SEPARATION_FOR_ALTERNATING` — gap (ms) below which a fast stream
 *  forces the button choice to alternate rather than resetting back to Left. */
const MIN_FRAME_SEPARATION_FOR_ALTERNATING_MS = 266
/** `OsuAutoGeneratorBase.SPIN_RADIUS` / spin rate, "as per stable" per the upstream source comment. */
const SPIN_RADIUS = 50
const SPIN_RATE_RAD_PER_MS = 0.05

/** `Easing.Out` (osu.Framework `DefaultEasingFunction.ApplyEasing`) — quadratic ease-out, fraction
 *  clamped to [0,1] before applying (matches `Interpolation.ValueAt`'s own clamping behaviour at
 *  the two ends of a glide). */
function easeOutFraction(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return c * (2 - c)
}

function lerpEase(a: Vec2, b: Vec2, fraction: number): Vec2 {
  const e = easeOutFraction(fraction)
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e }
}

/**
 * Builder that mirrors AutoGenerator<TFrame>'s own running state (Frames list + "last placed
 * frame") across the whole beatmap, one call site instead of the base class's shared mutable
 * fields. `frames` stays time-sorted by construction (every push clamps to non-decreasing time),
 * so this doesn't need AutoGenerator.Generate()'s own post-hoc sort.
 *
 * SIMPLIFICATION (flagged): official's addHitObjectReplay retroactively rewrites already-emitted
 * frames' held-action set when two overlapping objects force the button to alternate mid-hold
 * (OsuAutoGenerator.cs lines ~300-339). That rewrite only matters for beatmaps with genuinely
 * overlapping (not just close-together) hit objects, which this port does not reproduce — flagged
 * here rather than silently dropped. It does not affect this generator's core correctness
 * guarantee (miss=0/accuracy=1 on a normal, non-overlapping beatmap): every press below still lands
 * exactly on its own object at its own StartTime.
 */
class FrameBuilder {
  readonly frames: ReplayFrame[] = []
  cursor: Vec2
  private lastTimeMs: number
  private heldKeys = 0

  constructor(startTimeMs: number, startPos: Vec2) {
    this.lastTimeMs = startTimeMs
    this.cursor = startPos
    this.frames.push({ timeMs: startTimeMs, x: startPos.x, y: startPos.y, keys: 0 })
  }

  /** Push a frame at `timeMs` (clamped to never precede the last one) with the *current* held-key
   *  state, moving the tracked cursor to `pos`. */
  push(timeMs: number, pos: Vec2): void {
    const t = Math.max(timeMs, this.lastTimeMs)
    this.frames.push({ timeMs: t, x: pos.x, y: pos.y, keys: this.heldKeys })
    this.lastTimeMs = t
    this.cursor = pos
  }

  press(bit: number, timeMs: number, pos: Vec2): void {
    this.heldKeys |= bit
    this.push(timeMs, pos)
  }

  release(bit: number, timeMs: number, pos: Vec2): void {
    this.heldKeys &= ~bit
    // `AutoGenerator<TFrame>`'s own frame insertion (`if (Frames[^1].Time <= endFrame.Time)
    // AddFrameToReplay(endFrame)`): a delayed key-up frame is DROPPED, not clamped forward, when a
    // later object's own frame has already been added within KEY_UP_DELAY_MS. Clamping it forward
    // (what a naive `push()` call would do here) instead pushes the release's timestamp past that
    // next object's own StartTime — which then clamps THAT object's press frame forward too,
    // registering the click late on any pair of objects packed within 50ms of each other (fast
    // streams/triplets/close slider ticks). The key-state change above still applies regardless —
    // whatever frame gets pushed next correctly carries the already-released bit — only the
    // frame that would have marked this exact release instant is skipped, matching official.
    if (timeMs < this.lastTimeMs) return
    this.push(timeMs, pos)
  }

  get lastTime(): number {
    return this.lastTimeMs
  }

  /**
   * `moveToHitObject`: waitTime = target's own approach-preempt-derived wait point; if the last
   * frame is earlier than that, hold the current cursor position there (an "idle" frame — the
   * cursor doesn't start drifting toward the next object until the approach circle would first be
   * meaningfully visible), then glide with Easing.Out one frame per FRAME_DELAY_MS, landing exactly
   * at `arriveAtMs`. Does not push the final landing frame itself — callers push that themselves
   * (it usually also carries a key-press, e.g. addHitObjectClickFrames below).
   */
  glideTo(target: Vec2, arriveAtMs: number, preemptMs: number): void {
    const waitTimeMs = arriveAtMs - Math.max(0, preemptMs - REACTION_TIME_MS)
    if (waitTimeMs > this.lastTimeMs) this.push(waitTimeMs, this.cursor)
    const glideStartMs = this.lastTimeMs
    const glideStartPos = this.cursor
    const span = arriveAtMs - glideStartMs
    if (span <= 0) return
    for (let t = glideStartMs + FRAME_DELAY_MS; t < arriveAtMs; t += FRAME_DELAY_MS) {
      this.push(t, lerpEase(glideStartPos, target, (t - glideStartMs) / span))
    }
  }
}

/**
 * `calcSpinnerStartPosAndDirection`: entry point on the SPIN_RADIUS circle around the spinner's own
 * centre, closest to wherever the cursor already was.
 *
 * SIMPLIFICATION (flagged): official's outside-the-circle branch computes a tangent-line entry
 * point plus a *signed* spin direction from the geometry between the previous cursor position and
 * the SPIN_RADIUS circle (the sign alternates which way different spinners get entered). This port
 * always enters at the nearest point on the circle toward the previous position and always spins in
 * the same direction. That diverges from official's exact cursor path, but preserves what actually
 * governs judgement here: OsuRuleset.sweptRadians measures `Math.abs(wrapAngle(...))` — an unsigned
 * magnitude — so direction never affects rotation counting, and the spin RATE below is pinned to
 * the same 0.05 rad/ms official uses either way.
 */
function spinnerEntryPoint(centre: Vec2, prevPos: Vec2): Vec2 {
  const dx = prevPos.x - centre.x
  const dy = prevPos.y - centre.y
  const dist = Math.hypot(dx, dy)
  if (dist < 1e-6) return { x: centre.x, y: centre.y - SPIN_RADIUS } // degenerate: cursor exactly at centre
  return { x: centre.x + (dx / dist) * SPIN_RADIUS, y: centre.y + (dy / dist) * SPIN_RADIUS }
}

export function generateOsuAutoplayFrames(beatmap: Beatmap): ReplayFrame[] {
  const model = buildGameplayObjects(beatmap)
  const objects: GameplayObject[] = model.objects
  if (objects.length === 0) return []

  const preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
  // `AddFrameToReplay(new OsuReplayFrame(StartTime[0] - 1500, new Vector2(256, 500)))` — parked
  // below the 512x384 playfield.
  const builder = new FrameBuilder(objects[0].time - 1500, { x: 256, y: 500 })

  let buttonIndex = 0
  let lastClickTimeMs: number | null = null

  for (const obj of objects) {
    if (obj.kind === 'circle' || obj.kind === 'slider') {
      builder.glideTo(obj.position, obj.time, preemptMs)

      // Button choice: alternate whenever the gap since the previous click is tight enough to be a
      // stream (< MIN_FRAME_SEPARATION_FOR_ALTERNATING_MS), otherwise always reset to Left (k1).
      if (lastClickTimeMs !== null && obj.time - lastClickTimeMs < MIN_FRAME_SEPARATION_FOR_ALTERNATING_MS) {
        buttonIndex++
      } else {
        buttonIndex = 0
      }
      lastClickTimeMs = obj.time
      const bit = buttonIndex % 2 === 0 ? K1_BIT : K2_BIT

      builder.press(bit, obj.time, obj.position)

      if (obj.kind === 'circle') {
        builder.release(bit, obj.time + KEY_UP_DELAY_MS, obj.position)
      } else {
        // Slider body: one frame per FRAME_DELAY_MS at positionAt(t) (this project's
        // SliderGameplayObject.positionAt is the same StackedPositionAt(fraction) function official
        // uses, just already parameterised by absolute ms instead of a duration fraction), held the
        // whole way, plus a final frame exactly at endTime.
        for (let t = obj.time + FRAME_DELAY_MS; t < obj.endTime; t += FRAME_DELAY_MS) {
          builder.push(t, obj.positionAt(t))
        }
        builder.push(obj.endTime, obj.positionAt(obj.endTime))
        builder.release(bit, obj.endTime + KEY_UP_DELAY_MS, obj.positionAt(obj.endTime))
      }
    } else {
      // spinner. `SpinsRequired == 0` auto-completes with no frames at all — matches the ladder in
      // OsuRuleset.finalizeSpinner (`requiredSpins > 0 ? ... : 1` — an empty spinner is already a
      // guaranteed Great with zero rotation needed).
      if (obj.requiredSpins <= 0) continue

      const entry = spinnerEntryPoint(obj.position, builder.cursor)
      builder.glideTo(entry, obj.time, preemptMs)
      // A held button is what makes OsuRuleset.updateSpinner accumulate rotation at all
      // (`this.heldButtons.size > 0`) — which of k1/k2 is used doesn't matter, so this doesn't
      // participate in the click-alternation bookkeeping above.
      builder.press(K1_BIT, obj.time, entry)

      let angle = Math.atan2(entry.y - obj.position.y, entry.x - obj.position.x)
      let lastFrameMs = obj.time
      for (let t = obj.time + FRAME_DELAY_MS; t < obj.endTime; t += FRAME_DELAY_MS) {
        angle += SPIN_RATE_RAD_PER_MS * (t - lastFrameMs)
        lastFrameMs = t
        builder.push(t, { x: obj.position.x + SPIN_RADIUS * Math.cos(angle), y: obj.position.y + SPIN_RADIUS * Math.sin(angle) })
      }
      angle += SPIN_RATE_RAD_PER_MS * (obj.endTime - lastFrameMs)
      const finalPos = { x: obj.position.x + SPIN_RADIUS * Math.cos(angle), y: obj.position.y + SPIN_RADIUS * Math.sin(angle) }
      builder.push(obj.endTime, finalPos)
      // KEY_UP_DELAY + 1ms extra specifically for spinners, per officialBehaviour's citation.
      builder.release(K1_BIT, obj.endTime + KEY_UP_DELAY_MS + 1, finalPos)
    }
  }

  return builder.frames
}
