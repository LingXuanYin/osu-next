// Ports osu.Game.Rulesets.Taiko/Replays/TaikoAutoGenerator.cs. Taiko is 100% discrete-key-driven
// (no continuous cursor/aim to inject — modes/shared/Ruleset.ts's setExternalCursorPosition isn't
// implemented by TaikoRuleset at all), so this generator only ever needs to produce key-bit frames;
// the ReplayPlayer/replayData watch path (GameplayScreen.svelte's scope note) is all the plumbing
// this needs, exactly like a recorded human taiko replay.
//
// TaikoRuleset.applyInput (TaikoRuleset.ts) only ever reacts to `down: true` transitions — a
// release carries no judgement meaning here (unlike mania's hold tails). The only reason this
// generator still emits explicit releases at all is so ReplayPlayer's XOR-diff frame dispatch
// (replay/player.ts's dispatchFrame) can detect a *fresh* press the next time the same bit is
// needed — a bit that's never cleared would read as "no change" on its next press and silently
// drop it. Each press below is therefore modelled as a short down->up pulse; the exact release
// timing (unlike official's KEY_UP_DELAY/(nextStart-endTime)*0.9 formula, which exists to avoid
// visually-overlapping held notes on screen, a concern this port has no equivalent for) is not
// judgement-relevant here and is intentionally simplified to "just far enough ahead of the next
// same-bit use", flagged rather than silently diverging.

import type { Beatmap } from '../../beatmap/types'
import type { ReplayFrame } from '../../replay/types'
import { convertTaikoBeatmap } from './convert'

// Matches App.svelte's TAIKO_REPLAY_KEY_BITS = { kat1: 1, don1: 2, don2: 4, kat2: 8 } — these
// values have to line up with that map (not be internally arbitrary), since the same map decodes
// both a recorded human replay's frames and this generator's.
const KAT1_BIT = 1
const DON1_BIT = 2
const DON2_BIT = 4
const KAT2_BIT = 8

/** Short pulse width for a "press then release" — see file header on why the exact value here
 *  doesn't affect judgement (TaikoRuleset.applyInput ignores `down:false` entirely). */
const RELEASE_PULSE_MS = 1
/** Gap (ms) between the two same-type key presses that upgrades a big/finisher note to a strong
 *  hit — TaikoRuleset.ts's own SIMULTANEOUS_BIG_WINDOW_MS. Kept well under that window. */
const STRONG_PAIR_GAP_MS = 2

export function generateTaikoAutoplayFrames(beatmap: Beatmap): ReplayFrame[] {
  const { objects } = convertTaikoBeatmap(beatmap)
  if (objects.length === 0) return []

  const frames: ReplayFrame[] = []
  let lastTimeMs = objects[0].time - 1000 // `first frame at StartTime[0]-1000 (no action)`
  frames.push({ timeMs: lastTimeMs, x: 0, y: 0, keys: 0 })
  let heldKeys = 0

  function pushFrame(t: number): void {
    lastTimeMs = Math.max(t, lastTimeMs)
    frames.push({ timeMs: lastTimeMs, x: 0, y: 0, keys: heldKeys })
  }
  function press(bit: number, t: number): void {
    heldKeys |= bit
    pushFrame(t)
  }
  function release(bit: number, t: number): void {
    heldKeys &= ~bit
    pushFrame(t)
  }
  function pulse(bit: number, t: number): void {
    press(bit, t)
    release(bit, t + RELEASE_PULSE_MS)
  }

  // `hitButton` (global, alternates every hit-note object — not every press) picks which of the
  // two same-type keys a single (non-strong) note uses.
  let hitButtonToggle = 0

  for (const obj of objects) {
    if (obj.kind === 'hit') {
      const isKat = obj.hitType === 'kat'
      const primary = isKat ? (hitButtonToggle === 0 ? KAT1_BIT : KAT2_BIT) : hitButtonToggle === 0 ? DON1_BIT : DON2_BIT
      hitButtonToggle = hitButtonToggle === 0 ? 1 : 0

      if (obj.big) {
        // IsStrong: both same-type keys pressed close enough together (<=
        // SIMULTANEOUS_BIG_WINDOW_MS=30ms) upgrade the note to a strong hit
        // (TaikoRuleset.tryUpgradeToStrong) — the first press judges the note normally, the second
        // retroactively upgrades it.
        const secondary = isKat ? (primary === KAT1_BIT ? KAT2_BIT : KAT1_BIT) : primary === DON1_BIT ? DON2_BIT : DON1_BIT
        press(primary, obj.time)
        press(secondary, obj.time + STRONG_PAIR_GAP_MS)
        release(secondary, obj.time + STRONG_PAIR_GAP_MS + RELEASE_PULSE_MS)
        release(primary, obj.time + STRONG_PAIR_GAP_MS + 2 * RELEASE_PULSE_MS)
      } else {
        pulse(primary, obj.time)
      }
    } else if (obj.kind === 'drumroll') {
      // DrumRoll: `totalTicks` tap opportunities, alternating LeftCentre/RightCentre (don1/don2),
      // reusing the same running toggle concept official's `hitButton` does — this project's
      // tickDrumrollInput (TaikoRuleset.ts) only counts presses-during-window, not per-tick
      // timestamps or hit type, so evenly spacing `totalTicks` don1/don2-alternating taps across
      // the roll reproduces the judgement-relevant behaviour exactly (see convert.ts's own doc on
      // why exact upstream tick timestamps aren't required here).
      let toggle = 0
      const span = obj.endTime - obj.time
      const n = Math.max(0, obj.totalTicks)
      for (let i = 0; i < n; i++) {
        const t = obj.time + (span * (i + 1)) / (n + 1)
        pulse(toggle === 0 ? DON1_BIT : DON2_BIT, t)
        toggle = toggle === 0 ? 1 : 0
      }
    } else {
      // spinner (shake-to-fill): swell taps must ALTERNATE hit type to count
      // (TaikoRuleset.tickSpinnerInput's `if (obj.lastHitType === hitType) continue`), matching
      // official's don->kat->don->kat cycling.
      const cycle = [DON1_BIT, KAT1_BIT, DON2_BIT, KAT2_BIT]
      const span = obj.endTime - obj.time
      const n = Math.max(0, obj.requiredHits)
      for (let i = 0; i < n; i++) {
        const t = obj.time + (span * (i + 1)) / (n + 1)
        pulse(cycle[i % cycle.length], t)
      }
    }
  }

  return frames
}
