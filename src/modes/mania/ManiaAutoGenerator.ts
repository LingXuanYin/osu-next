// Ports osu.Game.Rulesets.Mania/Replays/ManiaAutoGenerator.cs. Deliberately does NOT import
// anything from ManiaRuleset.ts (its private buildNotes() stays private) — this file re-derives the
// tiny (column, startTime, endTime, isHold) tuple set it needs straight from beatmap.hitObjects via
// the same already-exported column-math helpers ManiaRuleset itself uses (xToColumn/
// csToColumnCount, columns.ts), so this generator's collision footprint against ManiaRuleset.ts
// (independently under active edit elsewhere) is zero.
//
// Mania is 100% discrete-key-driven (no continuous position to inject — ManiaRuleset doesn't
// implement modes/shared/Ruleset.ts's setExternalCursorPosition), so unlike osu!/catch this needs
// nothing beyond the ReplayPlayer/replayData watch path already described in
// GameplayScreen.svelte's scope note.

import type { Beatmap } from '../../beatmap/types'
import type { ReplayFrame } from '../../replay/types'
import { csToColumnCount, xToColumn } from './columns'

/** `ManiaAutoGenerator.RELEASE_DELAY` — this generator's own constant, distinct from
 *  `AutoGenerator.KEY_UP_DELAY` (osu!/taiko's shared 50ms). */
const RELEASE_DELAY_MS = 20

interface ManiaNote {
  column: number
  startTime: number
  endTime: number
  isHold: boolean
}

export function generateManiaAutoplayFrames(beatmap: Beatmap): ReplayFrame[] {
  const columnCount = csToColumnCount(beatmap.difficulty.circleSize)
  const notes: ManiaNote[] = []
  for (const ho of beatmap.hitObjects) {
    if (ho.kind === 'circle') {
      notes.push({ column: xToColumn(ho.x, columnCount), startTime: ho.time, endTime: ho.time, isHold: false })
    } else if (ho.kind === 'maniaHold') {
      notes.push({ column: xToColumn(ho.x, columnCount), startTime: ho.time, endTime: ho.endTime, isHold: true })
    }
    // slider/spinner are not expected in a mania-mode beatmap; ignored defensively if present.
  }
  if (notes.length === 0) return []

  // App.svelte's resolveInputWiring assigns replayKeyBits[maniaColumnAction(c)] = 1 << c — this
  // generator's bits have to match that assignment exactly, so it's derived the identical way here.
  const bitFor = (column: number): number => 1 << column

  interface Ev {
    time: number
    bit: number
    down: boolean
  }
  const events: Ev[] = []

  const byColumn = new Map<number, ManiaNote[]>()
  for (const n of notes) {
    const list = byColumn.get(n.column)
    if (list) list.push(n)
    else byColumn.set(n.column, [n])
  }

  for (const [column, colNotes] of byColumn) {
    colNotes.sort((a, b) => a.startTime - b.startTime)
    const bit = bitFor(column)
    for (let i = 0; i < colNotes.length; i++) {
      const n = colNotes[i]
      const next = colNotes[i + 1]
      events.push({ time: n.startTime, bit, down: true })

      // Release time: a real hold (Duration > 0) must be timed EXACTLY at its own endTime, full
      // stop — official calculateReleaseTime returns `endTime` unconditionally for this case
      // ("hold note releases must be timed exactly") and explicitly does NOT run the
      // next-note-overlap shortening below against it, even if that leaves the release
      // overlapping/coinciding with the next same-column note's press
      // (https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Mania/Replays/ManiaAutoGenerator.cs).
      // ManiaRuleset.handleKeyUp judges the tail against `timeMs - note.endTime`, so releasing
      // early/late here directly costs accuracy the way it wouldn't for a tap (ManiaRuleset's
      // resolveTap judges — and resolves — entirely on the press, see that method's own doc: a
      // tap's release is never even inspected).
      if (n.isHold && n.endTime > n.startTime) {
        events.push({ time: n.endTime, bit, down: false })
        continue
      }

      // A zero-duration hold (endTime === startTime, a degenerate authoring case) gets a minimal
      // 1ms pulse instead so the down/up transition still exists. A plain tap gets
      // RELEASE_DELAY_MS — timing-irrelevant, just needs to clear the bit before this column's next
      // note. Both of these ARE subject to official's next-note-overlap shortening (its
      // `releaseDelay`-based `canDelayKeyUpFully` branch), unlike the real-hold case above.
      let releaseTime: number = n.isHold ? n.startTime + 1 : n.startTime + RELEASE_DELAY_MS

      if (next && releaseTime > next.startTime) {
        // Shortened so the release always clears the bit before the next same-column press needs
        // it again — officialBehaviour's own "shortened … if that would overlap the next note in
        // the same column" rule, generalised to cover both the tap and zero-duration-hold cases
        // this project's tap/hold split has (see file header).
        releaseTime = Math.max(n.startTime + 0.1, n.endTime + Math.max(0.1, (next.startTime - n.endTime) * 0.9))
      }
      events.push({ time: releaseTime, bit, down: false })
    }
  }

  events.sort((a, b) => a.time - b.time)

  // Group same-timestamp press/release points into one frame carrying the FULL held-column bitmask
  // (not a delta) — matches officialBehaviour's own description, and is what ReplayFrame.keys
  // already always represents (ReplayPlayer.dispatchFrame XOR-diffs consecutive frames' full
  // bitmasks itself).
  const frames: ReplayFrame[] = []
  let heldKeys = 0
  let i = 0
  while (i < events.length) {
    const t = events[i].time
    while (i < events.length && events[i].time === t) {
      heldKeys = events[i].down ? heldKeys | events[i].bit : heldKeys & ~events[i].bit
      i++
    }
    frames.push({ timeMs: t, x: 0, y: 0, keys: heldKeys })
  }
  return frames
}
