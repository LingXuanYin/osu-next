// Autoplay entry point (#11): dispatches to one of the four per-mode frame generators and wraps
// the result in a ReplayData, so the rest of the app never needs to know Autoplay exists as
// anything other than "a replay that happens to be generated instead of recorded". This mirrors
// official's own architecture — `ModAutoplay : ICreateReplayData` does `new
// XAutoGenerator(beatmap).Generate()` and hands the result to the normal replay-playback pipeline
// (osu.Game/Rulesets/Mods/ModAutoplay.cs) — not an analogy this project is choosing.
//
// GameplayScreen.svelte's `replayData` prop is the only thing that consumes this: App.svelte's
// startAutoplay() builds a session with `replayData: generateAutoplayReplay(...)` the exact same
// way startReplayWatch() builds one from a decoded stored replay, and everything downstream
// (ReplayPlayer, the position-injection hooks in modes/osu/CursorInput.ts +
// modes/catch/CatchRuleset.ts, seek-while-watching) is shared, unmodified code.

import type { Beatmap } from '../beatmap/types'
import type { ReplayData, ReplayFrame } from './types'
import { generateOsuAutoplayFrames } from '../modes/osu/OsuAutoGenerator'
import { generateTaikoAutoplayFrames } from '../modes/taiko/TaikoAutoGenerator'
import { generateCatchAutoplayFrames } from '../modes/catch/CatchAutoGenerator'
import { generateManiaAutoplayFrames } from '../modes/mania/ManiaAutoGenerator'

function generateFrames(beatmap: Beatmap): ReplayFrame[] {
  switch (beatmap.general.mode) {
    case 'osu': return generateOsuAutoplayFrames(beatmap)
    case 'taiko': return generateTaikoAutoplayFrames(beatmap)
    case 'catch': return generateCatchAutoplayFrames(beatmap)
    case 'mania': return generateManiaAutoplayFrames(beatmap)
  }
}

/**
 * Builds a full ReplayData for an Autoplay run of `beatmap`. Only `.frames` is ever read by
 * GameplayScreen's playback path (confirmed by grep — the header fields below are never consulted
 * there); they're still filled in with honest placeholders rather than left undefined, matching
 * `ModAutoplay`'s own per-ruleset `CreateReplayData` username override ('Autoplay').
 */
export function generateAutoplayReplay(beatmap: Beatmap, beatmapMd5: string): ReplayData {
  return {
    mode: beatmap.general.mode,
    beatmapMd5,
    playerName: 'Autoplay',
    counts: { count300: 0, count100: 0, count50: 0, countGeki: 0, countKatu: 0, countMiss: 0 },
    totalScore: 0,
    maxCombo: 0,
    perfect: false,
    mods: 0,
    playedAt: Date.now(),
    frames: generateFrames(beatmap),
  }
}
