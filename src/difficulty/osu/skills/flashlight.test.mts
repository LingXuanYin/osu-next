// 22h-1 单测：osu! Flashlight 技能的 OD 系数（D116，`Flashlight.cs:73`，U13）。
//
// 测试走真实路径：`Flashlight.process` → `strainValueAt` → `evaluateFlashlightDifficulty`（不 mock）。
// 输入是一个 index=0 的滑条假物件：评估器在 index=0 时不进邻接循环，只走滑条分支，那里只读
// `baseObject.lazyTravelDistance`、`baseObject.repeatCount`、`travelTime`。`processInternal` 在 startTime=0 时
// 不调用 `previous`。其余字段（`index`、`startTime`、`deltaTime`、`overallDifficulty`）在下面一并给出。
//
// 手算期望值（radius=52，scalingFactor=1）：pixelTravel=100，travelTime=100，
//   sliderBonus = √(100/100 − 0.5)·100 = 100·√0.5，difficulty = 1.3·sliderBonus = 130·√0.5，
//   strain = difficulty·0.058·(0.985 + max(0, OD)²/4000)（AP 时再 ×0.4）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Flashlight } from './flashlight.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'

const RADIUS = 52
const MODS_NONE = { hidden: false, hiddenOnlyFadeApproachCircles: false }

/** 手算的未修正难度：130·√0.5（见文件头）。 */
const BASE_DIFFICULTY = 130 * Math.SQRT1_2

function firstSliderAt(overallDifficulty: number): OsuDifficultyHitObject {
  return {
    index: 0,
    startTime: 0,
    deltaTime: 0,
    travelTime: 100,
    overallDifficulty,
    baseObject: { kind: 'slider', lazyTravelDistance: 100, repeatCount: 0 },
    previous: () => null,
  } as unknown as OsuDifficultyHitObject
}

function strainWith(mods: readonly string[], overallDifficulty: number): number {
  const skill = new Flashlight(mods, 1, RADIUS, MODS_NONE)
  skill.process(firstSliderAt(overallDifficulty))
  const [strain] = skill.getObjectDifficulties()
  assert.notEqual(strain, undefined)
  return strain!
}

test('U13 D116：OD=0 时系数 0.985（一个物件的单步 strain = 130·√0.5·0.058·0.985）', () => {
  const expected = BASE_DIFFICULTY * 0.058 * 0.985
  assert.ok(Math.abs(strainWith([], 0) - expected) < 1e-12, `actual=${strainWith([], 0)} expected=${expected}`)
})

test('U13 D116：OD=5 时系数 0.99125（0.985 + 25/4000）', () => {
  const expected = BASE_DIFFICULTY * 0.058 * 0.99125
  assert.ok(Math.abs(strainWith([], 5) - expected) < 1e-12)
})

test('U13 D116：OD=8 时系数 1.001（0.985 + 64/4000）', () => {
  const expected = BASE_DIFFICULTY * 0.058 * 1.001
  assert.ok(Math.abs(strainWith([], 8) - expected) < 1e-12)
})

test('U13 D116：OD=10 时系数 1.01（0.985 + 100/4000）', () => {
  const expected = BASE_DIFFICULTY * 0.058 * 1.01
  assert.ok(Math.abs(strainWith([], 10) - expected) < 1e-12)
})

test('U13 D116：OD 为负时按 max(0, OD) 取 0，系数 0.985（官方 Math.Max(0, OD)）', () => {
  const expected = BASE_DIFFICULTY * 0.058 * 0.985
  assert.ok(Math.abs(strainWith([], -3) - expected) < 1e-12)
})

test('U13 D116 与 AP 同时存在：AP 的 ×0.4 与 OD 系数相乘（OD=10）', () => {
  const expected = BASE_DIFFICULTY * 0.4 * 0.058 * 1.01
  assert.ok(Math.abs(strainWith(['AP'], 10) - expected) < 1e-12)
})
