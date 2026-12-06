// #159：mania 触屏输入（touchInput.ts）——触摸事件到判定输入的映射。前半用假的 apply 看发出的输入，后半接真的 ManiaRuleset 看长条判定。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createManiaTouchInput, type ManiaTouchGeometry } from './touchInput.ts'
import { ManiaRuleset, type ManiaInputEvent } from './ManiaRuleset.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'

/** 4K、宽 400、高 200、无空隙：列 i 在 [100 i, 100 i + 100)。 */
const GEOMETRY_4K: ManiaTouchGeometry = { width: 400, height: 200, columns: 4, spacingPx: 0 }

function harness(geometry: ManiaTouchGeometry = GEOMETRY_4K, toTrackTimeMs: (ts: number) => number = (ts) => ts - 1000) {
  const applied: ManiaInputEvent[] = []
  const pressedLog: number[][] = []
  const input = createManiaTouchInput({
    geometry: () => geometry,
    toTrackTimeMs,
    apply: (e) => applied.push(e),
    onPressedChange: (p) => pressedLog.push([...p].sort((a, b) => a - b)),
  })
  const t = input.tracker
  return {
    input,
    applied,
    pressedLog,
    down: (id: number, x: number, ts: number) => input.handle(t.down(id, x, 100, ts)),
    move: (id: number, x: number, ts: number) => input.handle(t.move(id, x, 100, ts)),
    up: (id: number, ts: number) => input.handle(t.up(id, ts)),
  }
}

test('按下 / 抬起映射成同一列的 press / release，时间戳经 toTrackTimeMs 换算', () => {
  const h = harness()
  h.down(7, 150, 2000)
  h.up(7, 2100)
  assert.deepEqual(h.applied, [
    { column: 1, action: 'press', timeMs: 1000 },
    { column: 1, action: 'release', timeMs: 1100 },
  ])
})

test('多指同时按不同列：每列各 press 一次，按下高光记着两列', () => {
  const h = harness()
  h.down(1, 50, 1500)
  h.down(2, 350, 1500)
  assert.deepEqual(h.applied, [
    { column: 0, action: 'press', timeMs: 500 },
    { column: 3, action: 'press', timeMs: 500 },
  ])
  assert.deepEqual([...h.input.pressedColumns()].sort(), [0, 3])
  assert.deepEqual(h.pressedLog.at(-1), [0, 3])
})

test('同列两指：只 press 一次；先抬起的那根不 release，最后一根抬起才 release', () => {
  const h = harness()
  h.down(1, 210, 1100)
  h.down(2, 290, 1150)
  h.up(1, 1300)
  assert.deepEqual(h.applied, [{ column: 2, action: 'press', timeMs: 100 }])
  h.up(2, 1400)
  assert.deepEqual(h.applied, [
    { column: 2, action: 'press', timeMs: 100 },
    { column: 2, action: 'release', timeMs: 400 },
  ])
})

test('按住后滑到别的列不换列（官方 TouchUp 回到按下的那一格），抬起时释放的仍是原列', () => {
  const h = harness()
  h.down(1, 50, 1000)
  h.move(1, 350, 1050)
  h.up(1, 1100)
  assert.deepEqual(h.applied, [
    { column: 0, action: 'press', timeMs: 0 },
    { column: 0, action: 'release', timeMs: 100 },
  ])
})

test('releaseAll：每个仍按着的列补发一次 release；之后再抬起什么也不发', () => {
  const h = harness()
  h.down(1, 50, 1000)
  h.down(2, 60, 1000)
  h.down(3, 250, 1000)
  h.input.releaseAll(1500)
  assert.deepEqual(
    h.applied.filter((e) => e.action === 'release').sort((a, b) => a.column - b.column),
    [
      { column: 0, action: 'release', timeMs: 500 },
      { column: 2, action: 'release', timeMs: 500 },
    ],
  )
  const n = h.applied.length
  h.up(1, 1600)
  h.up(3, 1600)
  assert.equal(h.applied.length, n)
  assert.deepEqual([...h.input.pressedColumns()], [])
})

test('触摸区外的按下（上半屏）不进判定', () => {
  const h = harness()
  h.input.handle(h.input.tracker.down(1, 100, -5, 1000))
  h.input.handle(h.input.tracker.down(2, 100, 201, 1000))
  assert.deepEqual(h.applied, [])
})

test('几何每次按下现取：列数变了（换谱）立刻按新列数分', () => {
  let geometry: ManiaTouchGeometry = GEOMETRY_4K
  const applied: ManiaInputEvent[] = []
  const input = createManiaTouchInput({ geometry: () => geometry, toTrackTimeMs: (ts) => ts, apply: (e) => applied.push(e) })
  input.handle(input.tracker.down(1, 390, 10, 0))
  input.handle(input.tracker.up(1, 1))
  geometry = { ...GEOMETRY_4K, columns: 7 }
  input.handle(input.tracker.down(1, 390, 10, 2))
  assert.deepEqual(
    applied.filter((e) => e.action === 'press').map((e) => e.column),
    [3, 6],
  )
})

// ---------------------------------------------------------------------------
// 接真的 ManiaRuleset：长条按住期间另一根手指在同一列抬起，不会提前松开长条

function maniaBeatmap(hitObjectLines: string, circleSize = 4) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjectLines}
`,
    { onWarning: () => {} },
  )
}

function rulesetHarness(lines: string, circleSize = 4) {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(lines, circleSize))
  const input = createManiaTouchInput({
    geometry: () => ({ width: 400, height: 200, columns: circleSize, spacingPx: 0 }),
    toTrackTimeMs: (ts) => ts,
    apply: (e) => ruleset.applyInput(e),
  })
  const at = (t: number) => ruleset.advance(t)
  const down = (id: number, x: number, t: number) => {
    at(t)
    input.handle(input.tracker.down(id, x, 100, t))
  }
  const up = (id: number, t: number) => {
    at(t)
    input.handle(input.tracker.up(id, t))
  }
  const results = () => ruleset.getScoreState().hitEvents.filter((e) => e.hasHitWindows).map((e) => e.result)
  return { ruleset, at, down, up, results }
}

test('长条：两指按住同一列，中途一指抬起不释放，另一指按到尾才抬起 → 头尾都 Perfect', () => {
  // 列 0 长条，头 1000、尾 2000。
  const h = rulesetHarness('64,192,1000,128,0,2000:0:0:0:0:')
  h.down(1, 50, 1000)
  h.down(2, 60, 1200)
  h.up(1, 1500)
  h.up(2, 2000)
  h.at(3000)
  assert.deepEqual(h.results(), [HitResult.Perfect, HitResult.Perfect])
})

test('对照：同样的长条只有一根手指且中途抬起 → 尾不是 Perfect（证明上一条测到的是「另一指还按着」）', () => {
  const h = rulesetHarness('64,192,1000,128,0,2000:0:0:0:0:')
  h.down(1, 50, 1000)
  h.up(1, 1500)
  h.at(3000)
  const r = h.results()
  assert.equal(r[0], HitResult.Perfect)
  assert.notEqual(r[1], HitResult.Perfect)
})

test('多指同时按不同列的两个音符：都判定命中', () => {
  // 7K：x=36→列0，x=475→列6（列 = floor(x × 7 / 512)）。触摸区宽 400：列 0 = [0, 57)，列 6 = [343, 400]。
  const h = rulesetHarness('36,192,1000,1,0,0:0:0:0:\n475,192,1000,1,0,0:0:0:0:', 7)
  h.down(1, 20, 1000)
  h.down(2, 390, 1000)
  h.up(1, 1050)
  h.up(2, 1050)
  h.at(2000)
  assert.deepEqual(h.results(), [HitResult.Perfect, HitResult.Perfect])
})
