// Pure-function gate for PARITY #13 (mania/catch keybind rebinding) — same category as
// tests/mania-scroll-segments.spec.ts/mod-difficulty-scaling.spec.ts: no rendering, no audio
// device, no `page` fixture, just "call the exported pure function, assert the output" (see
// mania-scroll-segments.spec.ts's header for the full "trustworthy on the GPU-less dev box"
// rationale this project uses for what belongs in a page-less spec).
//
// What this locks down:
//   1. mergeManiaKeymap's hard regression guard: with no override, it must be byte-identical to
//      buildManiaKeymap for every keycount 1..9 (the range independently verified against
//      ManiaRuleset.cs's SingleStageVariantGenerator/VariantMappingGenerator — see keymap.ts's own
//      header). Shipping the rebind feature must never silently change an already-correct default.
//   2. The 10K special case (buildManiaKeymap(10) now matches official's A S D F V | N J K L ; —
//      V/N expand inward, not outward like every other keycount) — this project's own pre-existing
//      table was wrong here (Q A S D F | J K L ; ') before this task's fix.
//   3. Per-keycount isolation: an override written for one keycount must not bleed into any other
//      keycount's effective keymap, and must not mutate buildManiaKeymap's own (unrelated) output.
//   4. catch's DEFAULT_CATCH_KEYMAP: exactly one physical key per action (this project's
//      one-key-per-action convention, see modes/catch/keymap.ts's own doc), matching the arrow-
//      key/Shift half of CatchRuleset.cs's official dual-bound defaults.
import { test, expect } from '@playwright/test'
import { buildManiaKeymap, MAX_SINGLE_STAGE_KEY_COUNT, maniaColumnAction, mergeManiaKeymap } from '../src/modes/mania/keymap'
import { DEFAULT_CATCH_KEYMAP } from '../src/modes/catch/keymap'

test.describe('mergeManiaKeymap (pure)', () => {
  test('MAX_SINGLE_STAGE_KEY_COUNT matches ManiaRuleset.cs MAX_STAGE_KEYS', () => {
    expect(MAX_SINGLE_STAGE_KEY_COUNT).toBe(10)
  })

  for (let n = 1; n <= 9; n++) {
    test(`with no override, mergeManiaKeymap(${n}, ...) === buildManiaKeymap(${n}) (regression guard)`, () => {
      const expected = buildManiaKeymap(n)
      expect(mergeManiaKeymap(n, undefined)).toEqual(expected)
      expect(mergeManiaKeymap(n, null)).toEqual(expected)
      expect(mergeManiaKeymap(n, {})).toEqual(expected)
    })
  }

  test('buildManiaKeymap(10) matches the official A S D F V | N J K L ; special case (V/N expand inward)', () => {
    expect(buildManiaKeymap(10)).toEqual({
      KeyA: 'col0', KeyS: 'col1', KeyD: 'col2', KeyF: 'col3', KeyV: 'col4',
      KeyN: 'col5', KeyJ: 'col6', KeyK: 'col7', KeyL: 'col8', Semicolon: 'col9',
    })
    expect(mergeManiaKeymap(10, undefined)).toEqual(buildManiaKeymap(10))
  })

  test('every 1..MAX_SINGLE_STAGE_KEY_COUNT default keymap is a bijection onto col0..col(n-1)', () => {
    for (let n = 1; n <= MAX_SINGLE_STAGE_KEY_COUNT; n++) {
      const map = buildManiaKeymap(n)
      expect(Object.keys(map)).toHaveLength(n)
      const actions = new Set(Object.values(map))
      expect(actions.size).toBe(n)
      for (let column = 0; column < n; column++) expect(actions.has(maniaColumnAction(column))).toBe(true)
    }
  })

  test('an override for one keycount does not leak into another (per-keycount isolation)', () => {
    const custom4k = { KeyD: 'col0', KeyF: 'col1', KeyJ: 'col2', KeyK: 'col3' }
    const overrides = { 4: custom4k }

    expect(mergeManiaKeymap(4, overrides)).toEqual(custom4k)
    // Every other keycount must still fall back to its own computed default — untouched by the 4K
    // override sitting right next to it in the same sparse table.
    for (const n of [1, 2, 3, 5, 6, 7, 8, 9, 10]) {
      expect(mergeManiaKeymap(n, overrides)).toEqual(buildManiaKeymap(n))
    }
  })

  test('an unrelated overrides table never mutates buildManiaKeymap\'s own output', () => {
    const before = buildManiaKeymap(4)
    mergeManiaKeymap(4, { 4: { KeyD: 'col0', KeyF: 'col1', KeyJ: 'col2', KeyK: 'col3' } })
    expect(buildManiaKeymap(4)).toEqual(before)
  })
})

test.describe('DEFAULT_CATCH_KEYMAP (pure)', () => {
  test('one physical key per action — arrow-key/Shift half of CatchRuleset.cs\'s dual-bound defaults', () => {
    expect(DEFAULT_CATCH_KEYMAP).toEqual({
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ShiftLeft: 'dash',
    })
  })

  test('every action (left/right/dash) has exactly one bound key', () => {
    const actions = Object.values(DEFAULT_CATCH_KEYMAP)
    expect(new Set(actions).size).toBe(actions.length)
    expect(actions.sort()).toEqual(['dash', 'left', 'right'])
  })
})
