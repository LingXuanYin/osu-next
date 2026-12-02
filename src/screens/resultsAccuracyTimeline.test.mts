import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyEasing } from '../storyboard/easing.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { BASE_ACCURACY_CUTOFFS, CATCH_ACCURACY_CUTOFFS } from '../scoring/scoreProcessor.ts'
import {
  ACCURACY_CIRCLE_RADIUS,
  ACCURACY_TRANSFORM_DELAY,
  ACCURACY_TRANSFORM_DURATION,
  APPEAR_DURATION,
  BADGE_FADE_IN,
  BADGE_OVERLAY_FADE_OUT,
  FAILED_S_ADJUST_DURATION,
  FAILED_S_PULL_BACK_DURATION,
  GRADE_SPACING_PERCENTAGE,
  RANK_CIRCLE_RADIUS,
  RANK_CIRCLE_TRANSFORM_DELAY,
  RANK_CIRCLE_TRANSFORM_DURATION,
  RANK_TEXT_TILT_DELAY,
  SCORE_APPEAR_AT,
  STAT_APPEAR_AT,
  STAT_APPEAR_INTERVAL,
  STAT_FADE_IN,
  TEXT_APPEAR_AT,
  TEXT_APPEAR_DELAY,
  TIMELINE_END,
  VIRTUAL_SS_PERCENTAGE,
  VISUAL_ALIGNMENT_OFFSET,
  accuracyBadges,
  accuracyCutoff,
  accuracyFillTarget,
  accuracyTimelineAt,
  badgeStates,
  inverseEasing,
  isFailedSDueToMisses,
  scoreOpacityAt,
  statOpacityAt,
} from './resultsAccuracyTimeline.ts'

const HALF_GRADE = GRADE_SPACING_PERCENTAGE / 2
const OSU = BASE_ACCURACY_CUTOFFS
const CATCH = CATCH_ACCURACY_CUTOFFS

test('时间常数逐个对照官方 AccuracyCircle.cs / RankBadge.cs / RankText.cs（pinned-b11b274d）', () => {
  assert.equal(APPEAR_DURATION, 200) // AccuracyCircle.cs:39
  assert.equal(ACCURACY_TRANSFORM_DELAY, 450) // :44
  assert.equal(ACCURACY_TRANSFORM_DURATION, 3000) // :49
  assert.equal(TEXT_APPEAR_DELAY, 1500) // :54
  assert.equal(RANK_CIRCLE_TRANSFORM_DELAY, 150) // :59
  assert.equal(RANK_CIRCLE_TRANSFORM_DURATION, 800) // :64
  assert.equal(RANK_CIRCLE_RADIUS, 0.05) // :69
  assert.equal(ACCURACY_CIRCLE_RADIUS, 0.2) // :74
  assert.equal(VIRTUAL_SS_PERCENTAGE, 0.01) // :79
  assert.ok(Math.abs(GRADE_SPACING_PERCENTAGE - 2 / 360) < 1e-15) // :84
  assert.equal(VISUAL_ALIGNMENT_OFFSET, 0.001) // :264
  assert.equal(FAILED_S_ADJUST_DURATION, 200) // :339
  assert.equal(FAILED_S_PULL_BACK_DURATION, 70) // :354
  assert.equal(BADGE_FADE_IN, 50) // RankBadge.cs:91
  assert.equal(BADGE_OVERLAY_FADE_OUT, 500) // RankBadge.cs:92
  assert.equal(RANK_TEXT_TILT_DELAY, 700) // RankText.cs:112
  assert.equal(TEXT_APPEAR_AT, 1950) // AccuracyCircle.cs:318 在 450 的延迟块里
  assert.equal(TIMELINE_END, 4950)
})

test('截断准确率逐档对照：基类 ScoreProcessor.cs:34-39，catch CatchScoreProcessor.cs:14-19（46g 裁定 2）', () => {
  assert.equal(accuracyCutoff(OSU, ScoreRank.X), 1)
  assert.equal(accuracyCutoff(OSU, ScoreRank.XH), 1)
  assert.equal(accuracyCutoff(OSU, ScoreRank.S), 0.95)
  assert.equal(accuracyCutoff(OSU, ScoreRank.A), 0.9)
  assert.equal(accuracyCutoff(OSU, ScoreRank.B), 0.8)
  assert.equal(accuracyCutoff(OSU, ScoreRank.C), 0.7)
  assert.equal(accuracyCutoff(OSU, ScoreRank.D), 0)
  assert.equal(accuracyCutoff(CATCH, ScoreRank.X), 1)
  assert.equal(accuracyCutoff(CATCH, ScoreRank.S), 0.98)
  assert.equal(accuracyCutoff(CATCH, ScoreRank.A), 0.94)
  assert.equal(accuracyCutoff(CATCH, ScoreRank.B), 0.9)
  assert.equal(accuracyCutoff(CATCH, ScoreRank.C), 0.85)
  assert.equal(accuracyCutoff(CATCH, ScoreRank.D), 0)
})

test('准确率圈目标值：落在缝里时挪出半个缝（AccuracyCircle.cs:244-254）', () => {
  // 恰好在 S 线上：正方向 "就高"，挪到 S 线上方半个缝，再减视觉偏移。
  assert.ok(Math.abs(accuracyFillTarget(0.95, ScoreRank.S, OSU) - (0.95 + HALF_GRADE - 0.001)) < 1e-12)
  // 落在 S 线下方不到半个缝：挪到 S 线下方半个缝，封顶不影响。
  assert.ok(Math.abs(accuracyFillTarget(0.9499, ScoreRank.A, OSU) - (0.95 - HALF_GRADE - 0.001)) < 1e-12)
})

test('准确率圈目标值：SS 段之前封顶、X 填满、视觉偏移只在 [0.001, 1) 内减（AccuracyCircle.cs:256-267）', () => {
  // 非 SS 且不在缝里：封顶在 X - VIRTUAL - 半个缝。
  assert.ok(Math.abs(accuracyFillTarget(0.995, ScoreRank.S, OSU) - (1 - 0.01 - HALF_GRADE - 0.001)) < 1e-12)
  // X / XH：直接 1，不减偏移。
  assert.equal(accuracyFillTarget(1, ScoreRank.X, OSU), 1)
  assert.equal(accuracyFillTarget(1, ScoreRank.XH, OSU), 1)
  // 小于 0.001 时不减偏移。
  assert.equal(accuracyFillTarget(0.0005, ScoreRank.D, OSU), 0.0005)
})

test('catch 局的缝与基类不同：缝的修正用 catch 的截断（0.98 / 0.94 / 0.90 / 0.85），0.95 在 catch 里不是缝', () => {
  // 恰好在 catch 的 S 线（0.98）上：就高，挪到 S 线上方半个缝，再减视觉偏移。
  assert.ok(Math.abs(accuracyFillTarget(CATCH.s, ScoreRank.S, CATCH) - (CATCH.s + HALF_GRADE - 0.001)) < 1e-12)
  // 落在 catch 的 A 线（0.94）下方不到半个缝：挪到 A 线下方半个缝。
  assert.ok(Math.abs(accuracyFillTarget(CATCH.a - 0.0001, ScoreRank.B, CATCH) - (CATCH.a - HALF_GRADE - 0.001)) < 1e-12)
  // 0.95 对基类是 S 线（就高），对 catch 不在任何缝里：只减视觉偏移。
  assert.ok(Math.abs(accuracyFillTarget(0.95, ScoreRank.A, CATCH) - (0.95 - 0.001)) < 1e-12)
  // SS 封顶同样用 catch 的 X（1）算，这里 X - VIRTUAL - 半个缝 与基类一致。
  assert.ok(Math.abs(accuracyFillTarget(0.995, ScoreRank.S, CATCH) - (1 - 0.01 - HALF_GRADE - 0.001)) < 1e-12)
})

test('inverseEasing 反解 OutPow10（AccuracyCircle.cs:409-426）', () => {
  assert.equal(inverseEasing(35, 0), 0)
  const t = inverseEasing(35, 0.5)
  assert.ok(Math.abs(applyEasing(35, t) - 0.5) <= 0.005)
  // 非数：循环一次都不进，返回 0（和官方一样）。
  assert.equal(inverseEasing(35, Number.NaN), 0)
})

test('徽章位置参数（AccuracyCircle.cs:184-190）：D 位于 lerp(0, 0.7, 0.5)，X 位于 1', () => {
  const badges = accuracyBadges(false, OSU)
  assert.equal(badges.length, 6)
  assert.ok(Math.abs(badges[0]!.position - 0.35) < 1e-12)
  assert.equal(badges[5]!.position, 1)
  // 银色：S / X 徽章换成 SH / XH。
  const silver = accuracyBadges(true, OSU)
  assert.equal(silver[4]!.rank, ScoreRank.SH)
  assert.equal(silver[5]!.rank, ScoreRank.XH)
})

test('catch 局的徽章位置：各徽章的准确率与位置由 catch 的截断算出（AccuracyCircle.cs:177-192）', () => {
  const badges = accuracyBadges(false, CATCH)
  // 徽章的准确率就是各档截断本身。
  assert.equal(badges[0]!.accuracy, CATCH.d)
  assert.equal(badges[1]!.accuracy, CATCH.c)
  assert.equal(badges[2]!.accuracy, CATCH.b)
  assert.equal(badges[3]!.accuracy, CATCH.a)
  assert.equal(badges[4]!.accuracy, CATCH.s)
  assert.equal(badges[5]!.accuracy, CATCH.x)
  // 位置公式照官方：D/C/B 取中点，A 与 S 取 1/4 处，X 在 1。
  assert.ok(Math.abs(badges[0]!.position - (CATCH.d + CATCH.c) * 0.5) < 1e-12)
  assert.ok(Math.abs(badges[3]!.position - (CATCH.a + (CATCH.s - CATCH.a) * 0.25)) < 1e-12)
  assert.ok(Math.abs(badges[4]!.position - (CATCH.s + (CATCH.x - VIRTUAL_SS_PERCENTAGE - CATCH.s) * 0.25)) < 1e-12)
  assert.equal(badges[5]!.position, 1)
})

test('徽章出现时刻 = 450 + inverseEasing(OutPow10, min(X - VIRTUAL, 徽章准确率) / 目标) × 3000（AccuracyCircle.cs:299-300）', () => {
  // C 评级：只有 D、C 两个徽章出现。D 的目标比例是 0，反解得 0，出现在 450 ms。
  const states = badgeStates(ScoreRank.C, 0.75, false, 10_000, OSU)
  assert.equal(states.length, 6)
  assert.equal(states[0]!.appearAt, 450)
  assert.equal(states[0]!.alpha, 1)
  assert.equal(states[2]!.alpha, 0) // B 不出现
  // X 评级：X 徽章的时刻 = 450 + inverse(0.99) × 3000，落在 1400 与 1700 之间。
  const x = badgeStates(ScoreRank.X, 1, false, 10_000, OSU)[5]!
  assert.ok(x.appearAt > 1400 && x.appearAt < 1700, `appearAt=${x.appearAt}`)
  // 出现那一刻淡入从 0 开始，光晕层从 1 开始淡出（RankBadge.cs:91-92）。
  const atAppear = badgeStates(ScoreRank.C, 0.75, false, 450, OSU)[0]!
  assert.equal(atAppear.alpha, 0)
  assert.equal(atAppear.overlayAlpha, 1)
  const after = badgeStates(ScoreRank.C, 0.75, false, 500, OSU)[0]!
  assert.equal(after.alpha, 1)
  assert.ok(Math.abs(after.overlayAlpha - (1 - applyEasing(2, 50 / 500))) < 1e-12)
})

test('catch 局的 A 徽章出现时刻：按 catch 的截断 0.94 与 catch 的目标值反解（不是基类的 0.90）', () => {
  // 同一个准确率 0.95 在两种截断下目标值不同（catch 下不在缝里），A 徽章的出现时刻也不同。
  const target = accuracyFillTarget(0.95, ScoreRank.A, CATCH)
  const expectedAt = 450 + inverseEasing(35, Math.min(1 - VIRTUAL_SS_PERCENTAGE, CATCH.a) / target) * 3000
  const got = badgeStates(ScoreRank.A, 0.95, false, 10_000, CATCH)[3]!
  assert.ok(Math.abs(got.appearAt - expectedAt) < 1e-6, `appearAt=${got.appearAt} expected=${expectedAt}`)
  const baseAt = badgeStates(ScoreRank.A, 0.95, false, 10_000, OSU)[3]!.appearAt
  assert.ok(Math.abs(got.appearAt - baseAt) > 1, '两种截断的出现时刻应当不同')
})

test('够 S 只因 miss 得 A（`isFailedSDueToMisses`）：只认 A；阈值按模式的 S 线（catch 0.98）', () => {
  assert.equal(isFailedSDueToMisses(ScoreRank.A, 0.96, OSU), true)
  assert.equal(isFailedSDueToMisses(ScoreRank.A, 0.94, OSU), false)
  assert.equal(isFailedSDueToMisses(ScoreRank.S, 0.99, OSU), false)
  assert.equal(isFailedSDueToMisses(ScoreRank.F, 0.99, OSU), false)
  assert.equal(isFailedSDueToMisses(ScoreRank.A, 0.96, CATCH), false)
  assert.equal(isFailedSDueToMisses(ScoreRank.A, 0.985, CATCH), true)
})

test('数值淡入（46g 裁定 5）：分数 450 ms 直接显示；统计项从 450 起每隔 200 ms 一项，每项 100 ms', () => {
  assert.equal(SCORE_APPEAR_AT, 450)
  assert.equal(STAT_APPEAR_AT, 450)
  assert.equal(STAT_APPEAR_INTERVAL, 200)
  assert.equal(STAT_FADE_IN, 100)
  assert.equal(scoreOpacityAt(449), 0)
  assert.equal(scoreOpacityAt(450), 1)
  // 统计项序号：0 准确率（450）、1 最大连击（650）、2 空着（850，官方 pp 的位置，本仓不做 pp）、3 起为判定明细（1050、1250…）。
  assert.equal(statOpacityAt(0, 450), 0)
  assert.equal(statOpacityAt(0, 500), 0.5)
  assert.equal(statOpacityAt(0, 550), 1)
  assert.equal(statOpacityAt(1, 650), 0)
  assert.equal(statOpacityAt(1, 750), 1)
  assert.equal(statOpacityAt(2, 849), 0)
  assert.equal(statOpacityAt(2, 950), 1)
  assert.equal(statOpacityAt(3, 1050), 0)
  assert.equal(statOpacityAt(4, 1250 + 100), 1)
})

test('数值淡入：不播（elapsed = Infinity）时全部是终态', () => {
  assert.equal(scoreOpacityAt(Number.POSITIVE_INFINITY), 1)
  for (let i = 0; i < 8; i++) assert.equal(statOpacityAt(i, Number.POSITIVE_INFINITY), 1)
  assert.equal(scoreOpacityAt(0), 0)
})

test('不播时间线（elapsed = Infinity）= 终态：分级环展开完、环填到目标值（ExpandedPanelMiddleContent.cs:262-263）', () => {
  const done = accuracyTimelineAt({ rank: ScoreRank.D, accuracy: 0.5, silver: false, cutoffs: OSU }, Number.POSITIVE_INFINITY)
  assert.equal(done.gradeProgress, 1)
  assert.equal(done.fill, accuracyFillTarget(0.5, ScoreRank.D, OSU))
})

test('TIMELINE_END 之后与终态完全一致（所有变换已结束）', () => {
  const input = { rank: ScoreRank.X, accuracy: 1, silver: false, cutoffs: OSU }
  assert.deepEqual(accuracyTimelineAt(input, TIMELINE_END), accuracyTimelineAt(input, Number.POSITIVE_INFINITY))
})

test('F 不出徽章；分级圈照常展开（AccuracyCircle.cs:292）', () => {
  const f = accuracyTimelineAt({ rank: ScoreRank.F, accuracy: 0.2, silver: false, cutoffs: OSU }, 10_000)
  assert.ok(badgeStates(ScoreRank.F, 0.2, false, 10_000, OSU).every((b) => b.alpha === 0))
  assert.equal(f.gradeProgress, 1)
})
