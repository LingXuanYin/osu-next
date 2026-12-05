// 26b 号票（票面第 6 条）：`gameplaySeek.ts` 的 `performSeek()` 单测——覆盖"向回 seek"、
// "挂着回放/autoplay 前跳"、"暂停态 seek" 三条分支，以及 no-op（`clock`/`ruleset` 缺席）与中途抛错两条边界。
// 27-3d：挂着回放前跳时 `performSeek` 只跳音轨，playfield 留在原处，由帧循环按每帧 10 ms 预算追（`catchUp`）；
// 方向按 playfield 时刻判（`currentPlayfieldTimeMs`），返回值带 `playfieldTimeMs`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { performSeek, type RequestSeekDeps, type SuppressibleSamplePlayer } from './gameplaySeek.ts'
import type { ModeRuleset } from '../modes/types.ts'
import type { ReplayPlayer } from '../replay/player.ts'
import type { AudioClock } from '../engine/AudioClock.ts'

function fakeSamplePlayer(): SuppressibleSamplePlayer & { suppressedCalls: boolean[] } {
  const suppressedCalls: boolean[] = []
  return {
    suppressedCalls,
    setSuppressed(v: boolean) {
      suppressedCalls.push(v)
    },
  }
}

function fakeClock(): AudioClock & { seekCalls: Array<{ t: number; rate: number }> } {
  const seekCalls: Array<{ t: number; rate: number }> = []
  return {
    seekCalls,
    seek(t: number, rate: number) {
      seekCalls.push({ t, rate })
    },
  } as unknown as AudioClock & { seekCalls: Array<{ t: number; rate: number }> }
}

function fakeRuleset(opts: { rate?: number; scoreState?: unknown } = {}): ModeRuleset & { seekToCalls: number[] } {
  const seekToCalls: number[] = []
  return {
    seekToCalls,
    seekTo(targetMs: number) {
      seekToCalls.push(targetMs)
      return 0
    },
    getGameplayRate() {
      return opts.rate ?? 1
    },
    getScoreState() {
      return opts.scoreState ?? { score: 0 }
    },
  } as unknown as ModeRuleset & { seekToCalls: number[] }
}

function fakeReplayPlayer(): ReplayPlayer & { advanceToCalls: number[]; seekToCalls: number[] } {
  const advanceToCalls: number[] = []
  const seekToCalls: number[] = []
  return {
    advanceToCalls,
    seekToCalls,
    advanceTo(_ruleset: unknown, trackTimeMs: number) {
      advanceToCalls.push(trackTimeMs)
    },
    seekTo(targetMs: number) {
      seekToCalls.push(targetMs)
    },
  } as unknown as ReplayPlayer & { advanceToCalls: number[]; seekToCalls: number[] }
}

test('performSeek: clock 或 ruleset 缺席时 no-op，返回 null，不碰 samplePlayer', () => {
  const samplePlayer = fakeSamplePlayer()
  const ruleset = fakeRuleset()
  const clock = fakeClock()

  assert.equal(
    performSeek({ clock: null, ruleset, replayPlayer: null, samplePlayer, currentPlayfieldTimeMs: 0 }, 100),
    null,
  )
  assert.equal(
    performSeek({ clock, ruleset: null, replayPlayer: null, samplePlayer, currentPlayfieldTimeMs: 0 }, 100),
    null,
  )
  assert.deepEqual(samplePlayer.suppressedCalls, [], 'no-op 路径不应该调用 setSuppressed')
})

test('performSeek: 倒放（没有 replayPlayer）——走 ruleset.seekTo，静音开→返回结果里带 pendingSeekSuppressionRelease:true', () => {
  const samplePlayer = fakeSamplePlayer()
  const ruleset = fakeRuleset({ rate: 1.5, scoreState: { score: 42 } })
  const clock = fakeClock()

  const result = performSeek(
    { clock, ruleset, replayPlayer: null, samplePlayer, currentPlayfieldTimeMs: 5000 },
    2000,
  )

  assert.deepEqual(ruleset.seekToCalls, [2000], '倒放必须调用 ruleset.seekTo(targetMs)')
  assert.deepEqual(clock.seekCalls, [{ t: 2000, rate: 1.5 }])
  assert.deepEqual(samplePlayer.suppressedCalls, [true], '成功路径只在开头静音一次，不在这里解除')
  assert.deepEqual(result, {
    trackTimeMs: 2000,
    playfieldTimeMs: 2000,
    scoreState: { score: 42 },
    lastAppliedClockRate: 1.5,
    rulesetMoved: true, // 66：ruleset 时间线真的搬到了落点——调用方据此通知渲染器（`ModeRenderer.onSeek`）
    revertedJudgements: 0, // #121：假 ruleset 的 seekTo 返回 0
    pendingSeekSuppressionRelease: true,
  })
})

test('performSeek: 倒放但挂着 replayPlayer——targetMs 仍然 < currentPlayfieldTimeMs，走 ruleset.seekTo + replayPlayer.seekTo 同步游标，不走 advanceTo', () => {
  const samplePlayer = fakeSamplePlayer()
  const ruleset = fakeRuleset()
  const clock = fakeClock()
  const replayPlayer = fakeReplayPlayer()

  performSeek({ clock, ruleset, replayPlayer, samplePlayer, currentPlayfieldTimeMs: 5000 }, 2000)

  assert.deepEqual(ruleset.seekToCalls, [2000])
  assert.deepEqual(replayPlayer.seekToCalls, [2000], '回放的帧游标必须同步归位，否则之后前进会漏喂帧')
  assert.deepEqual(replayPlayer.advanceToCalls, [], '倒放不应该走 advanceTo 分支')
})

test('performSeek: 前跳且挂着回放/autoplay（27-3d）——只把音轨跳到目标，ruleset 原地不动（帧循环摊帧去追），playfield 时刻仍是前跳前的', () => {
  const samplePlayer = fakeSamplePlayer()
  const ruleset = fakeRuleset({ rate: 1, scoreState: { score: 7 } })
  const clock = fakeClock()
  const replayPlayer = fakeReplayPlayer()

  const result = performSeek({ clock, ruleset, replayPlayer, samplePlayer, currentPlayfieldTimeMs: 1000 }, 3000)

  assert.deepEqual(replayPlayer.advanceToCalls, [], '前跳不在 seek 里一次追完——官方 FrameStabilityContainer 每帧至多追 10 ms')
  assert.deepEqual(ruleset.seekToCalls, [], '前跳挂回放不应该调用 ruleset.seekTo——那会把中间区间当空喂 miss')
  assert.deepEqual(replayPlayer.seekToCalls, [], '回放游标留在原处，追帧时接着喂')
  assert.deepEqual(clock.seekCalls, [{ t: 3000, rate: 1 }])
  assert.deepEqual(samplePlayer.suppressedCalls, [true], '追帧期间批量产生的判定不放音，解除留给帧循环追上之后')
  assert.deepEqual(result, {
    trackTimeMs: 3000,
    playfieldTimeMs: 1000,
    scoreState: { score: 7 },
    lastAppliedClockRate: 1,
    rulesetMoved: false, // 66：回放前跳靠追帧、不搬 ruleset：不通知渲染器，光标层走帧内跳变检测，行为不变
    revertedJudgements: 0,
    pendingSeekSuppressionRelease: true,
  })
})

test('performSeek: 前跳但没有挂 replayPlayer——退回 ruleset.seekTo（popAbove 对前跳天然是 no-op）', () => {
  const samplePlayer = fakeSamplePlayer()
  const ruleset = fakeRuleset()
  const clock = fakeClock()

  const result = performSeek({ clock, ruleset, replayPlayer: null, samplePlayer, currentPlayfieldTimeMs: 1000 }, 3000)

  assert.deepEqual(ruleset.seekToCalls, [3000], '没有回放挂载时，前跳也走 ruleset.seekTo 这条统一路径')
  assert.equal(result?.playfieldTimeMs, 3000)
  assert.equal(result?.rulesetMoved, true, '66：搬了 ruleset 就要通知渲染器')
})

test('performSeek: 暂停态 seek（currentPlayfieldTimeMs 与 targetMs 无关，clock 是否在播放对本函数透明）——照常同步 clock/scoreState', () => {
  // performSeek 本身对 playState 无感知（原函数头注释：那是 UI 层的职责）——这里验证的是
  // "暂停时拖动预览"这个真实场景：currentPlayfieldTimeMs 是暂停前定格的时间，targetMs 可以往前
  // 也可以往后，`clock.seek()` 被原样调用而不是 `clock.play()`（`AudioClock.seek()` 自己按
  // 播放/暂停状态分支，这里只需要确认 performSeek 把 targetMs/rate 原样转发）。
  const samplePlayer = fakeSamplePlayer()
  const ruleset = fakeRuleset({ rate: 1, scoreState: { score: 1 } })
  const clock = fakeClock()

  const result = performSeek({ clock, ruleset, replayPlayer: null, samplePlayer, currentPlayfieldTimeMs: 4000 }, 4500)

  assert.deepEqual(clock.seekCalls, [{ t: 4500, rate: 1 }])
  assert.equal(result?.trackTimeMs, 4500)
  assert.equal(result?.pendingSeekSuppressionRelease, true)
})

test('performSeek: 中途抛错——立即解除静音（没有下一次 render 可以兜底），异常原样重新抛出，调用方拿不到返回值', () => {
  const samplePlayer = fakeSamplePlayer()
  const clock = fakeClock()
  const boom = new Error('seekTo 内部炸了')
  const ruleset = {
    seekTo() {
      throw boom
    },
    getGameplayRate() {
      return 1
    },
    getScoreState() {
      return { score: 0 }
    },
  } as unknown as ModeRuleset

  assert.throws(
    () => performSeek({ clock, ruleset, replayPlayer: null, samplePlayer, currentPlayfieldTimeMs: 0 }, 100),
    boom,
  )
  assert.deepEqual(
    samplePlayer.suppressedCalls,
    [true, false],
    '抛错路径必须自己把静音解除掉，不能指望"下一次 render"——那次 render 可能因为异常传播根本不会发生',
  )
})

test('#121 performSeek: 前跳且电台自动在手（`feedsForward`，没有 replayPlayer）——同挂着回放：只跳音轨，ruleset 不动，由帧循环经裁决追帧', () => {
  const samplePlayer = fakeSamplePlayer()
  const ruleset = fakeRuleset()
  const clock = fakeClock()
  const result = performSeek({ clock, ruleset, replayPlayer: null, feedsForward: true, samplePlayer, currentPlayfieldTimeMs: 1000 }, 6000)
  assert.deepEqual(ruleset.seekToCalls, [], 'ruleset 不跳（那一段由自动的帧喂过去，不是空着判 Miss）')
  assert.deepEqual(clock.seekCalls, [{ t: 6000, rate: 1 }])
  assert.equal(result?.playfieldTimeMs, 1000)
  assert.equal(result?.rulesetMoved, false)
  assert.equal(result?.revertedJudgements, 0)
})

test('#121 performSeek: 往回 seek 交回撤销的判定条目数（`ruleset.seekTo` 的返回值），电台据此截掉手打段统计里撤销的判定', () => {
  const samplePlayer = fakeSamplePlayer()
  const clock = fakeClock()
  const ruleset = { ...fakeRuleset(), seekTo: () => 3 } as unknown as ModeRuleset
  const back = performSeek({ clock, ruleset, replayPlayer: null, feedsForward: true, samplePlayer, currentPlayfieldTimeMs: 5000 }, 2000)
  assert.equal(back?.rulesetMoved, true)
  assert.equal(back?.revertedJudgements, 3)
})
