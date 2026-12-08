// #160 S1: the provisional mode itself: one tap per rhythm event (holds only with `holdSpans`), and a renderer whose
// notes share one cached geometry and are pooled (a frame only moves / tints / fades them).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Container, type Graphics } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { NO_VISIBILITY } from '../../modes/shared/visibilityWiring.ts'
import { PROVISIONAL_ACTION, provisionalConvert, provisionalMode, type ProvisionalRuleset } from './provisional.ts'

function fixture(): Beatmap {
  return parseBeatmap(readFileSync(new URL('./fixtures/osu-mini.osu', import.meta.url), 'utf8'), { onWarning: () => {} })
}

test('convert: one tap per rhythm event by default; spans and spins become holds only with holdSpans', () => {
  const bm = fixture()
  const taps = provisionalConvert('trace', { beatmap: bm, difficulty: bm.difficulty })
  assert.equal(taps.mode, 'trace')
  assert.deepEqual(
    taps.objects.map((o) => [o.time, o.endTime, o.hold]),
    [
      [1000, 1000, false],
      [1500, 1500, false],
      [2000, 2000, false],
      [3000, 3000, false],
      [4500, 4500, false],
    ],
  )
  const holds = provisionalConvert('trace', { beatmap: bm, difficulty: bm.difficulty }, true)
  assert.deepEqual(
    holds.objects.filter((o) => o.hold).map((o) => [o.time, o.endTime]),
    [
      [2000, 2500],
      [3000, 3800],
    ],
  )
})

test('renderer: the whole canvas maps to the single action; outside is null; toModelInput is always null', async () => {
  const mode = provisionalMode('trace', { available: true })
  const root = new Container()
  const renderer = await mode.createRenderer(root, 390, 844, { visibility: NO_VISIBILITY })
  assert.equal(renderer.actionAt(10, 10), PROVISIONAL_ACTION)
  assert.equal(renderer.actionAt(389, 843), PROVISIONAL_ACTION)
  assert.equal(renderer.actionAt(-1, 10), null)
  assert.equal(renderer.actionAt(10, 900), null)
  assert.equal(renderer.toModelInput(10, 10, 0, 'down'), null)
  renderer.dispose()
  assert.equal(root.children.length, 0, 'dispose removes everything it added')
})

test('renderer: notes are pooled and share one geometry context across frames', async () => {
  const mode = provisionalMode('trace', { available: true })
  const ruleset = mode.createRuleset() as ProvisionalRuleset
  ruleset.loadBeatmap(fixture())
  const root = new Container()
  const renderer = await mode.createRenderer(root, 390, 844, { visibility: NO_VISIBILITY })
  const layer = root.children[0]!.children[1]!
  renderer.render(ruleset, 500)
  const notes = () => layer.children as Graphics[]
  const firstFrame = notes().slice()
  assert.equal(firstFrame.filter((g) => g.visible).length, 2, 'two notes are within the 1.2 s preempt at t = 500')
  renderer.render(ruleset, 520)
  assert.deepEqual(notes(), firstFrame, 'the same objects are reused, nothing is rebuilt')
  renderer.render(ruleset, 2100)
  const contexts = new Set(notes().map((g) => g.context))
  assert.equal(contexts.size, 1, 'every note draws the same cached context')
  renderer.render(ruleset, 0)
  assert.ok(notes().length >= firstFrame.length)
  renderer.dispose()
})
