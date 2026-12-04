// #87 D5 / D4：电台自动接过手的一局怎么归类、手打段的统计（`humanSegmentStats.ts`），与结算页自动下一张的倒数（`screens/results/autoNextCountdown.ts`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { HitResult } from '../scoring/hitResult.ts'
import { createHitEvent } from '../scoring/hitEvent.ts'
import { createJudgementResult, type JudgementResult } from '../scoring/judgementResult.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { generateOsuAutoplayFrames } from '../replay/autoplay/osu.ts'
import { attachRadioArbiter, type RadioArbiter } from '../replay/radioArbiter.ts'
import { classifyRadioRun, countObjects, humanSegmentStats, resultsStateForRun, summarizeRadioRun } from './humanSegmentStats.ts'
import { AUTO_NEXT_COUNTDOWN_MS, autoNextKeyEffect, cancelAutoNext, startAutoNext, stepAutoNext } from '../screens/results/autoNextCountdown.ts'

function j(type: HitResult, maxResult: HitResult, assisted: boolean): JudgementResult {
  const r = createJudgementResult({ type, maxResult })
  if (assisted) r.autoAssisted = true
  return r
}

// 手打：GREAT GREAT ｜自动：GREAT GREAT（夹一个自动的滑条尾）｜手打：OK MISS GREAT，外加一个手打的滑条 tick。
const MIXED: readonly JudgementResult[] = [
  j(HitResult.Great, HitResult.Great, false),
  j(HitResult.Great, HitResult.Great, false),
  j(HitResult.Great, HitResult.Great, true),
  j(HitResult.SliderTailHit, HitResult.SliderTailHit, true),
  j(HitResult.Great, HitResult.Great, true),
  j(HitResult.Ok, HitResult.Great, false),
  j(HitResult.LargeTickHit, HitResult.LargeTickHit, false),
  j(HitResult.Miss, HitResult.Great, false),
  j(HitResult.Great, HitResult.Great, false),
]

test('物件口径：只数基础判定（tick、滑条尾不算），手打与总数同一口径', () => {
  assert.deepEqual(countObjects(MIXED), { humanJudged: 5, total: 7 })
})

test('归类：自动没接过手 = human；接过手、一个物件都没手打 = auto；其余 = mixed', () => {
  assert.equal(classifyRadioRun(false, MIXED), 'human')
  assert.equal(classifyRadioRun(true, MIXED), 'mixed')
  assert.equal(classifyRadioRun(true, MIXED.filter((r) => r.autoAssisted === true)), 'auto')
  // 手打的只有 tick（没有一个物件）：仍是 auto。
  assert.equal(classifyRadioRun(true, [j(HitResult.LargeTickHit, HitResult.LargeTickHit, false), j(HitResult.Great, HitResult.Great, true)]), 'auto')
  // 切过自动但一个自动的判定都没有（马上又切回来）：仍是 mixed，不是 human（成绩库照 #115 的 everAuto 排除）。
  assert.equal(classifyRadioRun(true, [j(HitResult.Great, HitResult.Great, false)]), 'mixed')
})

test('混合局：计数、准确率、满数只算手打的判定；连击只在连续的手打段里累计', () => {
  const s = humanSegmentStats('osu', MIXED, [])
  assert.equal(s.scoreResultCounts.get(HitResult.Great), 3)
  assert.equal(s.scoreResultCounts.get(HitResult.Ok), 1)
  assert.equal(s.scoreResultCounts.get(HitResult.Miss), 1)
  assert.equal(s.scoreResultCounts.get(HitResult.LargeTickHit), 1)
  assert.equal(s.scoreResultCounts.get(HitResult.SliderTailHit), undefined, '自动的滑条尾不算')
  // (300·3 + 100 + 0 + 30) / (300·5 + 30)：同一套公式（`ScoreProcessor`），只喂手打的。
  assert.equal(s.accuracy, (900 + 100 + 30) / (1500 + 30))
  assert.equal(s.maximumResultCounts.get(HitResult.Great), 5)
  assert.equal(s.maximumResultCounts.get(HitResult.LargeTickHit), 1)
  assert.equal(s.maximumResultCounts.get(HitResult.SliderTailHit), undefined)
  // 前一段手打 2 连，被自动打断；后一段 OK、tick 接上 2，Miss 断，GREAT 1：最高 2（不是把两段手打接成 4）。
  assert.equal(s.highestCombo, 2)
  assert.equal(s.rank, ScoreRank.D)
  assert.deepEqual([s.humanJudged, s.total], [5, 7])
  // 原件不被重放改写（重放的是拷贝）。
  assert.equal(MIXED[0]!.comboAfterJudgement, 0)
})

test('命中事件：只留不带 autoAssisted 的', () => {
  const ev = (offset: number, assisted: boolean) =>
    createHitEvent({ timeOffsetMs: offset, gameplayRate: 1, result: HitResult.Great, hitObject: null, lastHitObject: null, autoAssisted: assisted })
  const s = humanSegmentStats('osu', MIXED, [ev(-12, false), ev(0, true), ev(8, false)])
  assert.deepEqual(
    s.hitEvents.map((e) => e.timeOffsetMs),
    [-12, 8],
  )
})

test('结算页的成绩状态：混合局换成手打段的数，总分照整局；真人局与纯自动局原样', () => {
  const whole = {
    totalScore: 123456,
    accuracy: 0.9,
    scoreResultCounts: new Map([[HitResult.Great, 6]]),
    maximumResultCounts: new Map([[HitResult.Great, 7]]),
    highestCombo: 6,
    rank: ScoreRank.A,
    hitEvents: [],
  }
  const mixed = summarizeRadioRun({ mode: 'osu', everAuto: true, endedUnderAuto: false, judgements: MIXED, hitEvents: [] })
  assert.equal(mixed.kind, 'mixed')
  const shown = resultsStateForRun(whole, mixed)
  assert.equal(shown.totalScore, 123456)
  assert.equal(shown.accuracy, mixed.human!.accuracy)
  assert.equal(shown.highestCombo, 2)
  assert.equal(shown.rank, ScoreRank.D)
  const human = summarizeRadioRun({ mode: 'osu', everAuto: false, endedUnderAuto: false, judgements: MIXED, hitEvents: [] })
  assert.equal(human.human, null)
  assert.equal(resultsStateForRun(whole, human), whole)
  const auto = summarizeRadioRun({ mode: 'osu', everAuto: true, endedUnderAuto: true, judgements: MIXED.filter((r) => r.autoAssisted === true), hitEvents: [] })
  assert.equal(auto.kind, 'auto')
  assert.equal(resultsStateForRun(whole, auto), whole)
})

test('真 ruleset 打一局：真人空过第一个圆（Miss），切自动打完 → mixed，手打 1 / 总 6，手打段准确率 0、整局不是 0', () => {
  const map = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:2
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${[1000, 1500, 2000, 2500, 3000, 3500].map((t) => `256,192,${t},1,0,0:0:0:0:`).join('\n')}
`
  const ruleset = new OsuRuleset()
  let arbiter: RadioArbiter | null = null
  const judgements: JudgementResult[] = []
  ruleset.loadBeatmap(parseBeatmap(map, { onWarning: () => {} }), {
    failVeto: () => arbiter?.mayFail() ?? true,
    tagJudgement: (r) => {
      r.autoAssisted = arbiter?.judgementAssisted() ?? false
      judgements.push(r)
    },
  })
  arbiter = attachRadioArbiter(ruleset, { mode: 'osu', frames: generateOsuAutoplayFrames(ruleset) })
  arbiter.advanceTo(1300)
  arbiter.engage(1300)
  arbiter.advanceTo(5000)
  const state = ruleset.getScoreState()
  const run = summarizeRadioRun({ mode: 'osu', everAuto: arbiter.everAuto, endedUnderAuto: arbiter.state === 'auto', judgements, hitEvents: state.hitEvents })
  assert.equal(run.kind, 'mixed')
  assert.equal(run.endedUnderAuto, true)
  assert.deepEqual([run.human!.humanJudged, run.human!.total], [1, 6])
  assert.equal(run.human!.accuracy, 0)
  assert.equal(run.human!.scoreResultCounts.get(HitResult.Miss), 1)
  assert.equal(run.human!.hitEvents.length, 1)
  assert.ok(state.accuracy > 0.8, `整局的准确率 ${state.accuracy} 含自动打的五个`)
})

// ---- 自动下一张的倒数（D4、Q10、Q12）----

test('倒数：不合格的局不走；合格的局第一帧起算，2.5 s 走完开一次', () => {
  assert.deepEqual(startAutoNext(false), { phase: 'off' })
  let s = startAutoNext(true)
  let step = stepAutoNext(s, 10_000, false)
  assert.deepEqual([step.progress, step.fire], [0, false])
  s = step.state
  step = stepAutoNext(s, 10_000 + AUTO_NEXT_COUNTDOWN_MS / 2, false)
  assert.deepEqual([step.progress, step.fire], [0.5, false])
  s = step.state
  step = stepAutoNext(s, 10_000 + AUTO_NEXT_COUNTDOWN_MS, false)
  assert.equal(step.fire, true)
  s = step.state
  assert.equal(stepAutoNext(s, 20_000, false).fire, false, '只开一次')
})

test('倒数：标签页隐藏时停在 0、不开；回到前台从头走', () => {
  let s = stepAutoNext(startAutoNext(true), 0, false).state
  s = stepAutoNext(s, 2000, false).state
  const hidden = stepAutoNext(s, 60_000, true)
  assert.deepEqual([hidden.progress, hidden.fire], [0, false])
  const back = stepAutoNext(hidden.state, 61_000, false)
  assert.deepEqual([back.progress, back.fire], [0, false])
  assert.equal(stepAutoNext(back.state, 61_000 + AUTO_NEXT_COUNTDOWN_MS - 1, false).fire, false)
  assert.equal(stepAutoNext(back.state, 61_000 + AUTO_NEXT_COUNTDOWN_MS, false).fire, true)
})

test('倒数：指针按下取消（留在结算页，不再走）；按键：任意键开、已有含义的键取消、重复与修饰键不理', () => {
  const running = stepAutoNext(startAutoNext(true), 0, false).state
  const cancelled = cancelAutoNext(running)
  assert.equal(cancelled.phase, 'cancelled')
  assert.equal(stepAutoNext(cancelled, 99_999, false).fire, false)
  assert.equal(autoNextKeyEffect(running, { code: 'KeyA', repeat: false, bound: false }), 'advance')
  assert.equal(autoNextKeyEffect(running, { code: 'Space', repeat: false, bound: false }), 'advance')
  assert.equal(autoNextKeyEffect(running, { code: 'Escape', repeat: false, bound: true }), 'cancel')
  assert.equal(autoNextKeyEffect(running, { code: 'KeyA', repeat: true, bound: false }), 'ignore')
  assert.equal(autoNextKeyEffect(running, { code: 'ShiftLeft', repeat: false, bound: false }), 'ignore')
  assert.equal(autoNextKeyEffect(cancelled, { code: 'KeyA', repeat: false, bound: false }), 'ignore')
})

test('倒数：组合键、Tab、功能键、媒体键不开下一张，停掉倒数、照原来的意思走', () => {
  const running = stepAutoNext(startAutoNext(true), 0, false).state
  const eff = (code: string, chord = false) => autoNextKeyEffect(running, { code, repeat: false, bound: false, chord })
  assert.equal(eff('KeyR', true), 'cancel', 'Ctrl+R 是浏览器的刷新')
  assert.equal(eff('KeyT', true), 'cancel')
  assert.equal(eff('Tab'), 'cancel')
  assert.equal(eff('F11'), 'cancel')
  assert.equal(eff('F12'), 'cancel')
  assert.equal(eff('MediaPlayPause'), 'cancel')
  assert.equal(eff('AudioVolumeUp'), 'cancel')
  assert.equal(eff('BrowserBack'), 'cancel')
  assert.equal(eff('Enter'), 'advance')
  assert.equal(eff('KeyZ'), 'advance')
  assert.equal(eff('Digit1'), 'advance')
})
