import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getDifficultyCalculator } from './registry.ts'
import { OSU_DIFFICULTY_VERSION } from './osu/calculator.ts'

test('getDifficultyCalculator("osu") 返回唯一构造点产出的实例，mode/version 字段正确', () => {
  const calc = getDifficultyCalculator('osu')
  assert.equal(calc.mode, 'osu')
  assert.equal(calc.version, OSU_DIFFICULTY_VERSION)
  assert.equal(typeof calc.calculate, 'function')
})

test('getDifficultyCalculator 对尚未注册的模式（13 号票范围）抛出明确错误，而不是返回 undefined/静默失败', () => {
  assert.throws(() => getDifficultyCalculator('taiko'), /no difficulty calculator registered/)
  assert.throws(() => getDifficultyCalculator('catch'), /no difficulty calculator registered/)
  assert.throws(() => getDifficultyCalculator('mania'), /no difficulty calculator registered/)
})
