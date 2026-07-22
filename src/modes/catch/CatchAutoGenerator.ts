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
// outright — so it keeps the simpler teleport-on-impossible-jump trajectory below rather than
// reproducing the live hyperdash trajectory; both land the catcher at h.X at h.StartTime, which is
// all judgement ever reads.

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
        // impossibleJump — a single teleport frame at h.X, matching officialBehaviour's own
        // impossibleJump shape. Objects that would officially take the HyperDash branch also land
        // here: convert.ts now does carry a hyperDashTarget (PARITY #7, consumed by CatchRuleset's
        // live dash physics), but this generator drives position directly via
        // setExternalCursorPosition, so a teleport to h.X reaches the fruit on time without needing
        // to reproduce the hyperdash arc.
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
