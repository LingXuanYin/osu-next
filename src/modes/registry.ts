// Single factory point for "give me a ModeRuleset for this beatmap's mode", so UI code (App.svelte)
// never has to import a concrete src/modes/{osu,taiko,catch,mania} implementation directly.

import type { RulesetId } from '../beatmap/types'
import type { AudioClock } from '../engine/AudioClock'
import type { SkinSource } from '../skin/types'
import type { SamplePlayer } from '../audio/SamplePlayer'
import type { ModeRuleset } from './shared/Ruleset'
import { OsuRuleset } from './osu/OsuRuleset'
import { TaikoRuleset } from './taiko/TaikoRuleset'
import { CatchRuleset } from './catch/CatchRuleset'
import type { CatchActionName } from './catch/keymap'
import { ManiaRuleset } from './mania/ManiaRuleset'

export interface CreateRulesetOptions {
  /** Required by osu!standard's internal CursorInput and catch's CatcherInputController, which
   *  timestamp their self-attached async DOM events against this same clock (see OsuRuleset/
   *  CatchRuleset.loadBeatmap). taiko/mania only ever read time through the timeMs arguments
   *  already passed into update()/applyInput() and ignore this. */
  clock: AudioClock
  skin?: SkinSource
  /** Judgement hit-sound playback (src/audio/SamplePlayer.ts). Optional so a caller that hasn't
   *  set one up yet (or a future headless/test context) still gets a working ruleset — every mode
   *  treats a missing player as "play nothing", never as an error. */
  samplePlayer?: SamplePlayer
  /** mania-only: scroll speed / direction (ManiaRulesetOptions.scrollSpeed/scrollDirection — see
   *  its own doc for the official ScrollSpeed/ScrollDirection settings these mirror). Ignored by
   *  every other mode; harmless to pass unconditionally (see App.svelte's call site). */
  maniaScrollSpeed?: number
  maniaScrollDirection?: 'up' | 'down'
  /** catch-only: rebindable left/right/dash keymap (CatchRulesetOptions.keymap — see its own doc).
   *  Ignored by every other mode; harmless to pass unconditionally (see App.svelte's call site). */
  catchKeymap?: Record<string, CatchActionName>
  /** All modes: the frozen selected-mods acronyms for this play (App.svelte's session.mods). Each
   *  ruleset reads only the render/gameplay-layer mods it cares about (HD/SO/RX/… — the "selectable
   *  but previously inert" half of the panel); the difficulty-scaling (HR/EZ) and clock-rate (DT/HT)
   *  mods are already resolved upstream (applyMods.ts baking HR/EZ into the beatmap, AudioClock
   *  carrying the rate) and are deliberately not the ruleset's concern. Optional/defaulted so any
   *  caller that omits it (or a test) gets a plain nomod ruleset. */
  mods?: readonly string[]
}

export function createRuleset(mode: RulesetId, options: CreateRulesetOptions): ModeRuleset {
  switch (mode) {
    case 'osu':
      return new OsuRuleset({ clock: options.clock, skin: options.skin, samplePlayer: options.samplePlayer, mods: options.mods })
    case 'taiko':
      return new TaikoRuleset({ skin: options.skin, samplePlayer: options.samplePlayer, mods: options.mods })
    case 'catch':
      return new CatchRuleset({
        clock: options.clock, skin: options.skin, samplePlayer: options.samplePlayer, keymap: options.catchKeymap,
        mods: options.mods,
      })
    case 'mania':
      return new ManiaRuleset({
        skin: options.skin,
        samplePlayer: options.samplePlayer,
        scrollSpeed: options.maniaScrollSpeed,
        scrollDirection: options.maniaScrollDirection,
        mods: options.mods,
      })
  }
}
