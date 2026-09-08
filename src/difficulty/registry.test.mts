import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getDifficultyCalculator } from './registry.ts'
import { OSU_DIFFICULTY_VERSION } from './osu/calculator.ts'
import { TAIKO_DIFFICULTY_VERSION } from './taiko/calculator.ts'
import { CATCH_DIFFICULTY_VERSION } from './catch/calculator.ts'
import { MANIA_DIFFICULTY_VERSION } from './mania/calculator.ts'

test('getDifficultyCalculator("osu") 返回唯一构造点产出的实例，mode/version 字段正确', () => {
  const calc = getDifficultyCalculator('osu')
  assert.equal(calc.mode, 'osu')
  assert.equal(calc.version, OSU_DIFFICULTY_VERSION)
  assert.equal(typeof calc.calculate, 'function')
})

// 13 号票落地：taiko/catch/mania 三个模式补齐注册，下面把"尚未注册应抛错"的旧用例换成
// "已注册、mode/version 字段正确"——四个模式现在都能拿到实例。
test('getDifficultyCalculator("taiko"/"catch"/"mania") 均返回已注册实例，mode/version 字段正确', () => {
  const taiko = getDifficultyCalculator('taiko')
  assert.equal(taiko.mode, 'taiko')
  assert.equal(taiko.version, TAIKO_DIFFICULTY_VERSION)
  assert.equal(typeof taiko.calculate, 'function')

  const catchCalc = getDifficultyCalculator('catch')
  assert.equal(catchCalc.mode, 'catch')
  assert.equal(catchCalc.version, CATCH_DIFFICULTY_VERSION)
  assert.equal(typeof catchCalc.calculate, 'function')

  const mania = getDifficultyCalculator('mania')
  assert.equal(mania.mode, 'mania')
  assert.equal(mania.version, MANIA_DIFFICULTY_VERSION)
  assert.equal(typeof mania.calculate, 'function')
})
