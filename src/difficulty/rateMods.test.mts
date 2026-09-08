import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clockRateForMods } from './rateMods.ts'

test('无 mods / undefined 时速率恒为 1', () => {
  assert.equal(clockRateForMods([]), 1)
  assert.equal(clockRateForMods(undefined), 1)
})

test('DT/NC → 1.5，HT/DC → 0.75', () => {
  assert.equal(clockRateForMods(['DT']), 1.5)
  assert.equal(clockRateForMods(['NC']), 1.5)
  assert.equal(clockRateForMods(['HT']), 0.75)
  assert.equal(clockRateForMods(['DC']), 0.75)
})

test('不影响速率的 mod（HR/EZ/HD 等）被忽略，不抛错、不改变速率', () => {
  assert.equal(clockRateForMods(['HD', 'HR']), 1)
  assert.equal(clockRateForMods(['DT', 'HD']), 1.5)
})

test('未识别的 acronym 原样忽略', () => {
  assert.equal(clockRateForMods(['XX']), 1)
})
