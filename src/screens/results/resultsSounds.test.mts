// 44 段 D：结算入场音（E7）的时刻表。期望值取官方 `.cs` 的常量与分支：
//   AccuracyCircle.cs:220-227（swoosh：443 ms、音量 0.4）、:304-312（徽章 dink：音高 1 + n × 0.05，最后一枚用 max 样本）、
//   :322-327（评级字母出现时的 impact，样本按评级选 :375-399）、:330-333（掌声延迟 545 ms）、ResultsScreen.cs:261-313（掌声音量 0.8、按评级选样本）。
// 填环期间的打点音（`scoreTickSound`，`AccuracyCircle.cs:204`、`:271-288`、`:368-372`；#17 PR-1 推翻 Q31 后做）不在这份静态时刻表里：它是按帧去抖的
// （`Update` 里 `now - last >= tickPlaybackRate`），由 `nextScoreTick` 逐帧决定，见本文件最后几条。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../../scoring/rank.ts'
import { BASE_ACCURACY_CUTOFFS } from '../../scoring/scoreProcessor.ts'
import { TEXT_APPEAR_AT, badgeStates } from '../resultsAccuracyTimeline.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { cuesDue, nextScoreTick, resultsEntryCues, resultsSoundCues, scoreTickParams, type ResultsSoundCue } from './resultsSounds.ts'

const CUTOFFS = BASE_ACCURACY_CUTOFFS

function cuesFor(rank: ScoreRank, accuracy: number, silver = false): ResultsSoundCue[] {
  return resultsSoundCues({ rank, accuracy, silver, cutoffs: CUTOFFS })
}

const ofKind = (cues: readonly ResultsSoundCue[], kind: ResultsSoundCue['kind']): ResultsSoundCue[] => cues.filter((c) => c.kind === kind)

test('swoosh：443 ms、音量 0.4（AccuracyCircle.cs:220-227）', () => {
  const swoosh = ofKind(cuesFor(ScoreRank.X, 1), 'swoosh')
  assert.equal(swoosh.length, 1)
  assert.equal(swoosh[0]!.atMs, 443)
  assert.equal(swoosh[0]!.volume, 0.4)
  assert.equal(swoosh[0]!.sample, 'resultsSwooshUp')
  assert.equal(swoosh[0]!.pitch, 1)
})

test('X 评级：六枚徽章各一声 dink，音高 1、1.05、…、1.25，前五枚用 dink、最后一枚用 dink-max（:304-312，badges.Count - 1 = 5）', () => {
  const cues = cuesFor(ScoreRank.X, 1)
  const dinks = ofKind(cues, 'dink')
  assert.equal(dinks.length, 6)
  assert.deepEqual(
    dinks.map((d) => d.pitch),
    [1, 1.05, 1.1, 1.15, 1.2, 1.25],
  )
  assert.deepEqual(
    dinks.map((d) => d.sample),
    ['resultsBadgeDink', 'resultsBadgeDink', 'resultsBadgeDink', 'resultsBadgeDink', 'resultsBadgeDink', 'resultsBadgeDinkMax'],
  )
})

test('dink 的时刻 = 该徽章出现的时刻（官方 :299-312 同一个 BeginDelayedSequence 里先 Appear、再 Schedule dink）', () => {
  const rank = ScoreRank.X
  const appearTimes = badgeStates(rank, 1, false, 0, CUTOFFS).map((b) => b.appearAt)
  const dinks = ofKind(cuesFor(rank, 1), 'dink')
  assert.deepEqual(
    dinks.map((d) => d.atMs),
    appearTimes,
  )
  // 第一枚（D）在准确率圈开始填充的那一刻，之后严格递增（AccuracyCircle.cs:44、:299-300）
  assert.equal(dinks[0]!.atMs, 450)
  for (let i = 1; i < dinks.length; i++) assert.ok(dinks[i]!.atMs > dinks[i - 1]!.atMs)
})

test('S 评级：只有五枚徽章出现（X 徽章 rank > 本局评级，:296-297），五声都是普通 dink，没有 dink-max', () => {
  const dinks = ofKind(cuesFor(ScoreRank.S, 0.96), 'dink')
  assert.equal(dinks.length, 5)
  assert.ok(dinks.every((d) => d.sample === 'resultsBadgeDink'))
  assert.deepEqual(
    dinks.map((d) => d.pitch),
    [1, 1.05, 1.1, 1.15, 1.2],
  )
})

test('A 评级四声、D 评级一声、失败（F）没有徽章也就没有 dink（:292）', () => {
  assert.equal(ofKind(cuesFor(ScoreRank.A, 0.92), 'dink').length, 4)
  assert.equal(ofKind(cuesFor(ScoreRank.D, 0.3), 'dink').length, 1)
  assert.equal(ofKind(cuesFor(ScoreRank.F, 0.3), 'dink').length, 0)
})

test('银色评级：SH 出现五枚徽章，XH 出现六枚且最后一枚用 dink-max（徽章比较用升银之后的评级）', () => {
  assert.equal(ofKind(cuesFor(ScoreRank.SH, 0.96, true), 'dink').length, 5)
  const xh = ofKind(cuesFor(ScoreRank.XH, 1, true), 'dink')
  assert.equal(xh.length, 6)
  assert.equal(xh[5]!.sample, 'resultsBadgeDinkMax')
})

test('评级字母出现的 impact：时刻 450 + 1500 = 1950；样本按评级选（AccuracyCircle.cs:375-399，F 落在 default 即 D 的样本）', () => {
  assert.equal(TEXT_APPEAR_AT, 1950)
  const expected: Array<[ScoreRank, string]> = [
    [ScoreRank.F, 'resultsRankImpactFailD'],
    [ScoreRank.D, 'resultsRankImpactFailD'],
    [ScoreRank.C, 'resultsRankImpactFail'],
    [ScoreRank.B, 'resultsRankImpactFail'],
    [ScoreRank.A, 'resultsRankImpactPass'],
    [ScoreRank.S, 'resultsRankImpactPass'],
    [ScoreRank.SH, 'resultsRankImpactPass'],
    [ScoreRank.X, 'resultsRankImpactPassSS'],
    [ScoreRank.XH, 'resultsRankImpactPassSS'],
  ]
  for (const [rank, sample] of expected) {
    const impact = ofKind(cuesFor(rank, 0.5, rank === ScoreRank.SH || rank === ScoreRank.XH), 'impact')
    assert.equal(impact.length, 1, `评级 ${rank}`)
    assert.equal(impact[0]!.sample, sample, `评级 ${rank}`)
    assert.equal(impact[0]!.atMs, 1950, `评级 ${rank}`)
  }
})

test('掌声：impact 之后 545 ms（= 2495）、音量 0.8；样本按评级分档，S 及以上同一档（ResultsScreen.cs:261-313、AccuracyCircle.cs:330-333）', () => {
  const expected: Array<[ScoreRank, string]> = [
    [ScoreRank.F, 'resultsApplauseD'],
    [ScoreRank.D, 'resultsApplauseD'],
    [ScoreRank.C, 'resultsApplauseC'],
    [ScoreRank.B, 'resultsApplauseB'],
    [ScoreRank.A, 'resultsApplauseA'],
    [ScoreRank.S, 'resultsApplauseS'],
    [ScoreRank.SH, 'resultsApplauseS'],
    [ScoreRank.X, 'resultsApplauseS'],
    [ScoreRank.XH, 'resultsApplauseS'],
  ]
  for (const [rank, sample] of expected) {
    const applause = ofKind(cuesFor(rank, 0.5, rank === ScoreRank.SH || rank === ScoreRank.XH), 'applause')
    assert.equal(applause.length, 1, `评级 ${rank}`)
    assert.equal(applause[0]!.sample, sample, `评级 ${rank}`)
    assert.equal(applause[0]!.atMs, 2495, `评级 ${rank}`)
    assert.equal(applause[0]!.volume, 0.8, `评级 ${rank}`)
  }
})

test('静态时刻表按时刻升序，只有 swoosh / dink / impact / applause 四类；打点音不在表里（它按帧去抖，见 nextScoreTick）', () => {
  for (const rank of [ScoreRank.X, ScoreRank.S, ScoreRank.A, ScoreRank.B, ScoreRank.D, ScoreRank.F]) {
    const cues = cuesFor(rank, 0.9)
    for (let i = 1; i < cues.length; i++) assert.ok(cues[i]!.atMs >= cues[i - 1]!.atMs)
    assert.ok(cues.every((c) => ['swoosh', 'dink', 'impact', 'applause'].includes(c.kind)))
    assert.ok(cues.every((c) => c.sample !== 'resultsScoreTick'))
  }
})

test('打点音参数（AccuracyCircle.cs:275-286）：间隔 18 → 300 ms、音高 1 → 1 + 目标、音量 0.6 → 1，三条都是 3000 ms 的 OutSine', () => {
  const target = 0.8
  const at = (elapsed: number) => scoreTickParams(elapsed, target)!
  const start = at(450)
  assert.equal(start.intervalMs, 18)
  assert.equal(start.pitch, 1)
  assert.equal(start.volume, 0.6)
  const q = applyEasing(Easing.OutSine, 0.25)
  const mid = at(450 + 750)
  assert.ok(Math.abs(mid.intervalMs - (18 + (300 - 18) * q)) < 1e-9)
  assert.ok(Math.abs(mid.pitch - (1 + target * q)) < 1e-9)
  assert.ok(Math.abs(mid.volume - (0.6 + 0.4 * q)) < 1e-9)
  // 只响到评级落下（1950 ms）：此时三条曲线只走了 OutSine 的前半段
  const end = at(1949)
  const half = applyEasing(Easing.OutSine, 1499 / 3000)
  assert.ok(Math.abs(end.intervalMs - (18 + 282 * half)) < 1e-9)
  assert.ok(end.intervalMs < 300 && end.pitch < 1 + target && end.volume < 1)
})

test('打点音只在 [450, 1950) 内响（isTicking 在准确率圈起填时置真、评级落下时置假，:271-288、:318-322）', () => {
  assert.equal(scoreTickParams(449, 0.9), null)
  assert.notEqual(scoreTickParams(450, 0.9), null)
  assert.notEqual(scoreTickParams(1949, 0.9), null)
  assert.equal(scoreTickParams(1950, 0.9), null)
  assert.equal(scoreTickParams(Number.POSITIVE_INFINITY, 0.9), null)
})

test('nextScoreTick：每帧至多一声；距上一声不到「当时的间隔」不响；一帧很长也只补一声，不连发（官方 Update 的去抖）', () => {
  const first = nextScoreTick(450, Number.NEGATIVE_INFINITY, 0.9)
  assert.ok(first !== null)
  assert.equal(first.atMs, 450)
  assert.equal(nextScoreTick(460, 450, 0.9), null, '间隔 18 ms：10 ms 之后不响')
  assert.notEqual(nextScoreTick(475, 450, 0.9), null, '间隔 18 ms 起、缓缓变长：25 ms 之后响')
  const longFrame = nextScoreTick(900, 450, 0.9)
  assert.ok(longFrame !== null)
  assert.equal(longFrame.atMs, 900)
  assert.equal(nextScoreTick(300, Number.NEGATIVE_INFINITY, 0.9), null, '还没到 450')
})

test('按 30 Hz 与 60 Hz 的帧序列走一遍：声数随间隔变长而稀疏、间隔单调不减，最后一声早于 1950 ms', () => {
  for (const frame of [1000 / 60, 1000 / 30]) {
    const times: number[] = []
    let last = Number.NEGATIVE_INFINITY
    for (let t = 0; t < 3000; t += frame) {
      const tick = nextScoreTick(t, last, 0.9)
      if (tick) {
        times.push(tick.atMs)
        last = tick.atMs
      }
    }
    assert.ok(times.length >= 12 && times.length <= 60, `${frame} ms 帧：${times.length} 声`)
    assert.ok(times[0]! >= 450 && times.at(-1)! < 1950)
    const gaps = times.slice(1).map((t, i) => t - times[i]!)
    for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i]! >= gaps[i - 1]! - frame, '间隔不应变短（容一帧的量化）')
    assert.ok(gaps.at(-1)! > gaps[0]! * 3, '末尾的间隔明显比开头长')
  }
})

test('cuesDue：只取时刻已到、还没触发过的；一次跳过多个时刻时全部取出；已经取完则为空', () => {
  const cues = cuesFor(ScoreRank.X, 1)
  assert.deepEqual(cuesDue(cues, 0, 442), { due: [], fired: 0 })
  const first = cuesDue(cues, 0, 443)
  assert.equal(first.due.length, 1)
  assert.equal(first.due[0]!.kind, 'swoosh')
  assert.equal(first.fired, 1)
  const jump = cuesDue(cues, first.fired, 1e9)
  assert.equal(jump.due.length, cues.length - 1)
  assert.equal(jump.fired, cues.length)
  assert.deepEqual(cuesDue(cues, jump.fired, 1e9), { due: [], fired: cues.length })
})

test('入场两声（#17 PR-1）：panel-focus 音高 0.99 + 0.2 r（ScorePanel.cs:236，r 是 [0,1) 的随机数）、top-appear 音高 1（ExpandedPanelTopContent.cs:46）；随机源注入', () => {
  const low = resultsEntryCues(() => 0)
  assert.deepEqual(low.map((c) => c.sample), ['resultsPanelFocus', 'resultsTopAppear'])
  assert.equal(low[0]!.pitch, 0.99)
  assert.equal(low[1]!.pitch, 1)
  const high = resultsEntryCues(() => 0.999)
  assert.ok(Math.abs(high[0]!.pitch - (0.99 + 0.2 * 0.999)) < 1e-12)
  assert.ok(high[0]!.pitch < 1.19)
  assert.ok(low.every((c) => c.volume === 1))
})
