// Shared "selected mods" state for single-player play (docs/SPEC.md §0 selectpage bullet: footer
// = 返回 + mod 选择入口"必须实现" + 开始游玩). This module does NOT invent a new mods concept —
// the acronym vocabulary is exactly the subset difficulty/osu/classic.ts's resolveMods()
// already implements (see that function's own "A deliberately small subset of the full mod
// matrix (EZ/HR/DT/NC/HT/DC/HD/FL/RX/NF/SO/TD)" comment), which every DifficultyCalculator.calculate
// (beatmap, mods?: string[]) and PerformanceCalculator.calculate's ScoreInput.mods (difficulty/
// types.ts) already accept.
//
// `.svelte.ts` extension / singleton-class-instance shape mirrors audio/previewPlayer.svelte.ts
// (see that file's own doc comment for why: Svelte 5 disallows exporting a reassigned
// module-level `$state` binding, so a class instance with private `#selected` + a public getter/
// methods is the standard way to share rune state across components here).
//
// 2026-07-23 (mod-gameplay-wiring stage): the mod CATALOGUE (ModDef/AVAILABLE_MODS/modsForMode/
// filterModsForMode/settingsForMode/sliderBoundsFor — everything that doesn't touch `$state`) moved
// out to ./modCatalogue.ts, re-exported below (`export *`) so every existing import path stays
// identical. See that file's own header doc for exactly why: difficulty/applyMods.ts needed to read
// this catalogue (`filterModsForMode`) from a context that must stay importable by a plain-Node
// Playwright test (tests/mod-difficulty-scaling.spec.ts) with zero Svelte compilation — which a
// static `import` reaching this file's own `$state`-using singleton construction cannot survive.
//
// Consumption status (2026-07-23, be honest about this): SongSelect.svelte is the mod panel's only
// writer. As of this stage, DA/MR/RD/mania-key-mods/taiko-CS/SW/RX are read at PLAY time too —
// difficulty/applyMods.ts (DA's cs/ar/od/hp/scrollSpeed + MR's osu direction picker, via the lazy
// `readModSetting` bridge documented in that file) and each ruleset's own loadBeatmap() (which
// modes/registry.ts's `createRuleset` already threads the frozen mods array into, same as the
// original 12). SR (taiko SimplifiedRhythm) and mania's DS/IN/HO remain selectable-only — see
// applyMods.ts / TaikoRuleset.ts / ManiaRuleset.ts's own doc comments for the authoritative "done vs
// not done" list, not this paragraph.

export * from './modCatalogue'

import type { RulesetId } from '../beatmap/types'
import { AVAILABLE_MODS, filterModsForMode } from './modCatalogue'

class ModSelectionStore {
  #selected = $state<string[]>([])
  /** acronym -> (setting key -> value). Only mods with a `settings` list ever get an entry here.
   *  A key missing from the inner record means "not customised" — callers should fall back to
   *  whatever the setting's own semantics say the "no override" value is (the beatmap's own
   *  CS/AR/OD/HP for DA's stat sliders; the setting's own `default` for e.g. DA's Scroll Speed or
   *  MR's direction). */
  #settings = $state<Record<string, Record<string, number | string>>>({})

  /** Read-only view — mutate via toggle()/clear() so every write funnels through the
   *  exclusion rule below. */
  get selected(): string[] { return this.#selected }

  isSelected(acronym: string): boolean { return this.#selected.includes(acronym) }

  /** Same as `.selected`, filtered to acronyms `modsForMode(mode)` actually offers. Use this (not
   *  the raw `.selected`) wherever a specific ruleset's mod list is what's meant — e.g. so a stray
   *  mania-only acronym left selected from browsing a different mode earlier doesn't get treated as
   *  meaningful for the mode being displayed/launched now. */
  selectedForMode(mode: RulesetId): string[] {
    return filterModsForMode(mode, this.#selected)
  }

  toggle(acronym: string): void {
    if (this.#selected.includes(acronym)) {
      this.#selected = this.#selected.filter((m) => m !== acronym)
      return
    }
    const excludes = AVAILABLE_MODS.find((m) => m.acronym === acronym)?.excludes ?? []
    this.#selected = [...this.#selected.filter((m) => !excludes.includes(m)), acronym]
  }

  getSetting(acronym: string, key: string): number | string | undefined {
    return this.#settings[acronym]?.[key]
  }

  setSetting(acronym: string, key: string, value: number | string): void {
    this.#settings = { ...this.#settings, [acronym]: { ...this.#settings[acronym], [key]: value } }
  }

  /** Drops one setting back to "not customised" (e.g. a slider's own reset control). */
  clearSetting(acronym: string, key: string): void {
    if (!(acronym in this.#settings)) return
    const { [key]: _dropped, ...rest } = this.#settings[acronym]
    this.#settings = { ...this.#settings, [acronym]: rest }
  }

  clear(): void {
    this.#selected = []
    this.#settings = {}
  }
}

/** The single shared mod-selection instance for the whole app. */
export const modSelection = new ModSelectionStore()
