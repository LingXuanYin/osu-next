import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ACCURACY_CHALLENGE_DEFAULT_MINIMUM_ACCURACY,
  ACCURACY_CHALLENGE_DEFAULT_MODE,
  ACCURACY_CHALLENGE_MAX,
  ACCURACY_CHALLENGE_MIN,
  normalizeAccuracyChallengeSettings,
  pickAccuracyForMode,
  shouldTriggerAccuracyChallengeFailure,
} from './accuracyChallenge.ts'

test('normalizeAccuracyChallengeSettings：默认值是 0.9 / maximumAchievable（不是 Standard）', () => {
  const s = normalizeAccuracyChallengeSettings({})
  assert.equal(s.minimumAccuracy, ACCURACY_CHALLENGE_DEFAULT_MINIMUM_ACCURACY)
  assert.equal(s.mode, ACCURACY_CHALLENGE_DEFAULT_MODE)
  assert.equal(s.mode, 'maximumAchievable')
})

test('normalizeAccuracyChallengeSettings：夹紧到官方边界 [0.6, 0.999]', () => {
  assert.equal(normalizeAccuracyChallengeSettings({ minimumAccuracy: 0 }).minimumAccuracy, ACCURACY_CHALLENGE_MIN)
  assert.equal(normalizeAccuracyChallengeSettings({ minimumAccuracy: 1 }).minimumAccuracy, ACCURACY_CHALLENGE_MAX)
})

test('normalizeAccuracyChallengeSettings：吸附到最近的 0.001 刻度', () => {
  assert.equal(normalizeAccuracyChallengeSettings({ minimumAccuracy: 0.85555 }).minimumAccuracy, 0.856)
})

test('shouldTriggerAccuracyChallengeFailure：低于门槛触发', () => {
  assert.equal(shouldTriggerAccuracyChallengeFailure(0.59, 0.6), true)
})

test('shouldTriggerAccuracyChallengeFailure：等于门槛不触发（严格小于）', () => {
  assert.equal(shouldTriggerAccuracyChallengeFailure(0.6, 0.6), false)
})

test('shouldTriggerAccuracyChallengeFailure：高于门槛不触发', () => {
  assert.equal(shouldTriggerAccuracyChallengeFailure(0.95, 0.6), false)
})

test('pickAccuracyForMode：standard 读 accuracy', () => {
  assert.equal(pickAccuracyForMode('standard', { accuracy: 0.5, maximumAccuracy: 0.9 }), 0.5)
})

test('pickAccuracyForMode：maximumAchievable 读 maximumAccuracy', () => {
  assert.equal(pickAccuracyForMode('maximumAchievable', { accuracy: 0.5, maximumAccuracy: 0.9 }), 0.9)
})

test('pickAccuracyForMode：maximumAccuracy 缺席时退回 accuracy（接口缺口的已知退化，见头注释）', () => {
  assert.equal(pickAccuracyForMode('maximumAchievable', { accuracy: 0.5 }), 0.5)
})

test('官方测试场景复现：MaximumAchievable 模式下，前几次 miss 不会立刻把 maximumAccuracy 拉穿 0.6', () => {
  // TestSceneModAccuracyChallenge.TestMaximumAchievableAccuracy：5 个物件、MinimumAccuracy=0.6、
  // 不打——PassCondition 要求 `JudgedHits >= 3` 才失败（即前两次 miss 还不会跌破门槛）。
  // 用 osu! 的 maximumAccuracy 定义模拟：maximumAccuracy = 剩余可达最高分 / 理论满分基准，
  // 这里只验证"判定越多、maximumAccuracy 单调不升"这条形状级性质，不重算 ScoreProcessor 内部公式
  // （那是 11 号票的范围，本文件不重复）。
  const maximumAccuracyAfterNMisses = (misses: number, total: number): number => 1 - misses / total
  assert.equal(shouldTriggerAccuracyChallengeFailure(maximumAccuracyAfterNMisses(1, 5), 0.6), false)
  assert.equal(shouldTriggerAccuracyChallengeFailure(maximumAccuracyAfterNMisses(2, 5), 0.6), false)
  assert.equal(shouldTriggerAccuracyChallengeFailure(maximumAccuracyAfterNMisses(3, 5), 0.6), true)
})
