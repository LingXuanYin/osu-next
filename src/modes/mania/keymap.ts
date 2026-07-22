// Conventional keyboard layout for osu!mania, keyed off column count.
//
// This is NOT DEFAULT_OSU_KEYMAP/DEFAULT_TAIKO_KEYMAP (those are 2/4-button layouts that don't
// generalise to an N-column stage). Instead we use a symmetric expansion outward from the DF|JK
// home-row core — verified (raw-source cross-checked, see PARITY #13's spec citations) to match
// the real game's own default per-keycount tables for every single-stage keycount 1..10
// (ManiaRuleset.cs's SingleStageVariantGenerator + VariantMappingGenerator.GenerateKeyBindingsFor):
//
//   1K: Space
//   2K: F J
//   3K: F Space J
//   4K: D F J K              <- conventional 4K baseline
//   5K: D F Space J K
//   6K: S D F J K L
//   7K: S D F Space J K L
//   8K: A S D F J K L ;
//   9K: A S D F Space J K L ;
//  10K: A S D F V N J K L ;  <- official's one asymmetry: V/N expand *inward* (towards centre),
//                                every other keycount expands outward. buildManiaKeymap special-
//                                cases this rather than trying to fold it into the general
//                                outward-expansion algorithm below.
//
// Odd column counts get a centre Space key; even counts split evenly left/right. The two
// expansion tables below have 9 entries each, which covers every column count up to
// MAX_MANIA_KEY_COUNT (18, docs/FORMATS.md §1.2) without running out of keys — beyond the 8K/9K
// range the bindings stop being ergonomic on a real keyboard, but every column still gets a
// unique key. Charts that wide are rare, and 11K+ is where official switches to "Dual" stages
// (two independent halves, variant number = 1000 + 2*i, DualStageVariantGenerator) — this module
// (and the ruleset) does not attempt to model Dual at all; columns 11..18 keep using this file's
// own single-stage outward expansion instead, which is not a parity claim for that range.
//
// Rebinding (PARITY #13): MAX_SINGLE_STAGE_KEY_COUNT below is the rebind-UI ceiling — Settings.svelte
// only offers per-column rebinding for 1K..10K (mirroring AvailableVariants' single-stage range).
// mergeManiaKeymap() is the one shared "what's actually bound right now" entry point for both
// Settings.svelte (editing) and App.svelte (real gameplay): with no override it falls back to this
// file's own computed default, so turning on the rebind feature changes nothing for a keycount the
// user has never touched.

const LEFT_INNER_TO_OUTER = ['KeyF', 'KeyD', 'KeyS', 'KeyA', 'KeyQ', 'KeyZ', 'KeyX', 'KeyC', 'KeyV']
const RIGHT_INNER_TO_OUTER = ['KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'KeyM', 'KeyN', 'KeyB', 'KeyG']
const CENTER_CODE = 'Space'

/** ManiaRuleset.cs's MAX_STAGE_KEYS: the highest single-stage keycount official models
 *  (AvailableVariants yields variant numbers 1..MAX_STAGE_KEYS, and — for single-stage beatmaps —
 *  variant number *is* the column count). This project's rebind UI (Settings.svelte) uses it as
 *  the ceiling for how many per-keycount tabs to generate; buildManiaKeymap itself still computes
 *  a (best-effort, non-Dual) default for every column count up to MAX_MANIA_KEY_COUNT regardless. */
export const MAX_SINGLE_STAGE_KEY_COUNT = 10

/** SingleStageVariantGenerator's 10K special case: `leftKeys=[A,S,D,F,V]`, `rightKeys=[N,J,K,L,;]`
 *  — V/N sit in the middle of the row, not the outside, unlike every other keycount. Kept as a
 *  literal table rather than bent into the general half/half algorithm below, which only knows
 *  how to expand outward. */
const TEN_KEY_MAP: Record<string, string> = {
  KeyA: 'col0', KeyS: 'col1', KeyD: 'col2', KeyF: 'col3', KeyV: 'col4',
  KeyN: 'col5', KeyJ: 'col6', KeyK: 'col7', KeyL: 'col8', Semicolon: 'col9',
}

/** Action-string naming convention consumed by ManiaRuleset.applyInput: 'col0'..'col{columnCount-1}', left to right. */
export function maniaColumnAction(column: number): string {
  return `col${column}`
}

/** Parses a 'col{N}' action back into a column index, or null if it isn't one. */
export function parseManiaColumnAction(action: string): number | null {
  const match = /^col(\d+)$/.exec(action)
  if (!match) return null
  return Number(match[1])
}

/** Builds a `KeyboardEvent.code -> action` map (per the InputManager contract) for a given column
 *  count — this project's own computed default, before any user rebind is applied (see
 *  mergeManiaKeymap for the rebind-aware entry point real gameplay/Settings.svelte actually use). */
export function buildManiaKeymap(columnCount: number): Record<string, string> {
  if (columnCount === 10) return { ...TEN_KEY_MAP }
  const half = Math.floor(columnCount / 2)
  const hasCenter = columnCount % 2 === 1
  const leftKeys = LEFT_INNER_TO_OUTER.slice(0, half).reverse()
  const rightKeys = RIGHT_INNER_TO_OUTER.slice(0, half)
  const orderedCodes = hasCenter ? [...leftKeys, CENTER_CODE, ...rightKeys] : [...leftKeys, ...rightKeys]

  const keymap: Record<string, string> = {}
  orderedCodes.forEach((code, column) => {
    keymap[code] = maniaColumnAction(column)
  })
  return keymap
}

/**
 * Rebind-aware "what's actually bound for this keycount right now" lookup — the single entry
 * point App.svelte (real gameplay) and Settings.svelte (the rebind UI) both read through, so
 * neither can drift from the other. `overrides` is settingsKeys.ts's KEYMAP_MANIA_KEY: a sparse
 * `columnCount -> full code->action map` table that only contains entries for keycounts the user
 * has actually rebound at least one key on (Settings.svelte seeds a keycount's entry from
 * buildManiaKeymap() the first time any of its columns is touched — see its own rebind function's
 * doc — so an entry, once present, is always a *complete* map for that keycount, never a partial
 * diff against the default).
 *
 * Hard regression guard for PARITY #13: with `overrides` null/undefined/missing the requested
 * keycount, this returns exactly `buildManiaKeymap(columnCount)` — verified byte-for-byte for
 * every 1..9 by this module's own tests, so shipping the rebind feature changes nothing for a
 * keycount nobody has customised yet.
 */
export function mergeManiaKeymap(
  columnCount: number,
  overrides: Record<number, Record<string, string>> | null | undefined,
): Record<string, string> {
  return overrides?.[columnCount] ?? buildManiaKeymap(columnCount)
}
