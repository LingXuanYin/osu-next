// Ports osu.Game.Rulesets.Catch/Replays/CatchAutoGenerator.cs's moveToNext(). Catch judges purely
// on catcher X at each object's own time (no timing windows at all — CatchHitObject.cs's
// CreateHitWindows() => HitWindows.Empty), so this generator never emits key bits (`keys: 0`
// always) — it drives judgement entirely through CatchRuleset's setExternalCursorPosition override
// (see that file's advanceCatcher doc), which vetoes the walk/dash speed model outright rather than
// blending with it, exactly mirroring official's `CatcherArea.Update()`:
// `SetCatcherPosition(replayState?.CatcherX ?? Catcher.X + Catcher.Speed*direction*elapsed)`.

import type { Beatmap } from '../../beatmap/types'
import type { ReplayFrame } from '../../replay/types'
import { convertBeatmapToCatchObjects } from './convert'
import { BASE_DASH_SPEED, BASE_WALK_SPEED, CATCHER_Y, catchWidth, clampCatcherX } from './geometry'

// BASE_WALK_SPEED/BASE_DASH_SPEED come from geometry.ts (the single source PARITY #7's live dash +
// hyperdash model in CatchRuleset.ts also reads). This autoplay generator drives the catcher's
// position directly via setExternalCursorPosition, which vetoes the walk/dash/hyperdash physics
// outright — so the actual in-game hyperdash speed ramp/overshoot correction is never reproduced
// here; only CatchAutoGenerator.cs's own frame-generation shape (impossibleJump / HyperDash /
// dashRequired / plain glide, see the branches below) is. Every branch still lands the catcher at
// h.X at h.StartTime, which is all judgement ever reads.

export function generateCatchAutoplayFrames(beatmap: Beatmap): ReplayFrame[] {
  const objects = convertBeatmapToCatchObjects(beatmap)
  if (objects.length === 0) return []

  const halfCatchWidth = catchWidth(beatmap.difficulty.circleSize) / 2
  const frames: ReplayFrame[] = []

  function push(timeMs: number, x: number): void {
    const t = frames.length > 0 ? Math.max(timeMs, frames[frames.length - 1].timeMs) : timeMs
    frames.push({ timeMs: t, x: clampCatcherX(x), y: CATCHER_Y, keys: 0 })
  }

  // Starts already positioned under the first object, one ms early — matches CatchRuleset's own
  // spawn-time catcher placement being irrelevant to judgement (only the position AT each object's
  // own time is ever read), and guarantees the very first catch regardless of the walk/dash model.
  let lastX = clampCatcherX(objects[0].x)
  let lastTime = objects[0].time - 1
  push(lastTime, lastX)

  for (const obj of objects) {
    const dist = Math.abs(obj.x - lastX)
    const dt = obj.time - lastTime
    const direction = obj.x >= lastX ? 1 : -1

    if (dist <= halfCatchWidth) {
      // moveToNext: already under the plate — a single static frame, no movement needed.
      push(obj.time, lastX)
    } else if (dt <= 0) {
      // Degenerate/zero-gap timing (two objects sharing a timestamp) — defensive teleport, not a
      // case officialBehaviour's citation describes explicitly.
      push(obj.time, obj.x)
    } else {
      const speedRequired = dist / dt
      if (speedRequired > BASE_DASH_SPEED) {
        // impossibleJump — a single teleport frame at h.X, matching official's own impossibleJump
        // shape (CatchAutoGenerator.cs: `if (impossibleJump) addFrame(h.StartTime, h.EffectiveX);`).
        push(obj.time, obj.x)
      } else if (obj.hyperDashTarget) {
        // `else if (h.HyperDash)` — triggered off the precomputed hyperDashTarget flag (this
        // object itself is a hyperdash *source* for whatever comes next, matching
        // CatchBeatmapProcessor.initialiseHyperDash setting `HyperDashTarget` on the current
        // object), not off this frame's own speedRequired: `addFrame(h.StartTime - timeAvailable,
        // lastPosition); addFrame(h.StartTime, h.EffectiveX);` — pins at lastPosition for the whole
        // available window then snaps straight to h.EffectiveX, i.e. a full-window linear
        // interpolation identical in shape to the impossibleJump branch above (not the
        // dash-then-walk split used below). Previously this branch was omitted entirely, so a
        // hyperdash-source object reachable within walk/dash speed took the dashRequired/walk split
        // trajectory instead — a different (but landing-identical, since judgement only ever reads
        // obj.x at obj.time) autoplay/RX visual path than official (audit finding, high_suspicion —
        // confirmed against source).
        push(lastTime, lastX)
        push(obj.time, obj.x)
      } else if (speedRequired > BASE_WALK_SPEED) {
        // dashRequired: split `dt` into a dash portion and a walk portion whose combined distance
        // covers `dist` exactly, so the catcher arrives precisely on time. Re-derived directly from
        // the two speed constants (dashDuration*(DASH-WALK) + dt*WALK = dist) rather than reused
        // verbatim from officialBehaviour's `timeAtDashSpeed = (positionChange/BASE_WALK_SPEED -
        // timeAvailable)/2` citation — plugging that closed form back into the walk+dash distance
        // equation above does not solve it for this project's WALK=0.5/DASH=1.0 pair, so it is not
        // reproduced verbatim; what's reproduced is the invariant that actually matters for an
        // autoplay path (arriving exactly at h.X at h.StartTime), flagged here rather than silently
        // using an unverified formula.
        const dashDurationMs = (dist - dt * BASE_WALK_SPEED) / (BASE_DASH_SPEED - BASE_WALK_SPEED)
        const midX = lastX + direction * BASE_DASH_SPEED * dashDurationMs
        push(lastTime + dashDurationMs, midX)
        push(obj.time, obj.x)
      } else {
        // Plain walk-speed glide — two points (start already pushed, destination here) are enough:
        // ReplayPlayer.getCursorPosition linearly interpolates the catcher's X between them exactly
        // like it interpolates an osu!/recorded-catch position.
        push(obj.time, obj.x)
      }
    }

    lastX = obj.x
    lastTime = obj.time
  }

  return frames
}
