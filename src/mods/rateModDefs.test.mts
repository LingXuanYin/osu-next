import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ADAPTIVE_SPEED_APPLIES_TO,
  ADAPTIVE_SPEED_DEF,
  EXPANDED_RATE_EXCLUSION_GROUP,
  WIND_DOWN_DEF,
  WIND_UP_DEF,
} from './rateModDefs.ts'

test('WIND_UP_DEF：官方默认 1→1.5，范围与 ModWindUp.cs 逐字一致', () => {
  assert.equal(WIND_UP_DEF.acronym, 'WU')
  assert.deepEqual(WIND_UP_DEF.initialRate, { min: 0.5, default: 1, max: 1.99 })
  assert.deepEqual(WIND_UP_DEF.finalRate, { min: 0.51, default: 1.5, max: 2 })
  assert.equal(WIND_UP_DEF.classicHotkey, null)
})

test('WIND_DOWN_DEF：官方默认 1→0.75，范围与 ModWindDown.cs 逐字一致', () => {
  assert.equal(WIND_DOWN_DEF.acronym, 'WD')
  assert.deepEqual(WIND_DOWN_DEF.initialRate, { min: 0.51, default: 1, max: 2 })
  assert.deepEqual(WIND_DOWN_DEF.finalRate, { min: 0.5, default: 0.75, max: 1.99 })
})

test('默认值方向正确：Wind Up 默认从慢到快，Wind Down 默认从快到慢', () => {
  // 官方靠 InitialRate/FinalRate 的 BindValueChanged 互相顶开（本文件不搬运这条运行时联动，
  // 只保证默认值本身指向正确方向——UI 层接线时另行处理"改一个值把另一个顶开"的交互）。
  assert.ok(WIND_UP_DEF.initialRate.default < WIND_UP_DEF.finalRate.default)
  assert.ok(WIND_DOWN_DEF.initialRate.default > WIND_DOWN_DEF.finalRate.default)
})

test('ADAPTIVE_SPEED_DEF：官方默认 InitialRate=1，范围 [0.5,2]，type 显式是 Fun', () => {
  assert.equal(ADAPTIVE_SPEED_DEF.acronym, 'AS')
  assert.deepEqual(ADAPTIVE_SPEED_DEF.initialRate, { min: 0.5, default: 1, max: 2 })
  assert.equal(ADAPTIVE_SPEED_DEF.type, 'Fun')
})

test('ADAPTIVE_SPEED_APPLIES_TO：catch 不在列表里——官方没有注册这个 mod', () => {
  assert.deepEqual([...ADAPTIVE_SPEED_APPLIES_TO].sort(), ['mania', 'osu', 'taiko'])
})

test('EXPANDED_RATE_EXCLUSION_GROUP：七个变速类 acronym 互斥成一整簇，没有重复也没有漏掉核心集的四个', () => {
  const sorted = [...EXPANDED_RATE_EXCLUSION_GROUP].sort()
  assert.deepEqual(sorted, ['AS', 'DC', 'DT', 'HT', 'NC', 'WD', 'WU'])
  assert.equal(new Set(EXPANDED_RATE_EXCLUSION_GROUP).size, EXPANDED_RATE_EXCLUSION_GROUP.length)
})
