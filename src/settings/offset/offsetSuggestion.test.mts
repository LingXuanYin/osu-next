// 建议偏移的单测（09b 甲段）。
// 官方向量逐条对应 osu.Game.Tests/Visual/Settings/TestSceneAudioOffsetAdjustControl.cs（pinned-b11b274d），
// 行号写在每条的名字里。期望值是字面量；手算写在注释里；不用被测模块的常数来算期望。
// 「官方没有」的条目（.5 的中点取偶的 2.5/3.5、变速 mod 排除）在名字里标明。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { createHitEvent, type HitEvent } from '../../scoring/hitEvent.ts'
import {
  createOffsetSuggestionStore,
  decideOffsetPoint,
  excludedModFor,
  offsetSuggestionStore,
  OFFSET_HISTORY_LIMIT,
  OFFSET_SAMPLE_MIN_EVENTS,
  OFFSET_TICK_FADE,
  type OffsetPlayInput,
} from './offsetSuggestion.ts'
import { offsetTickPosition } from './offsetMath.ts'

/** 一个命中（Perfect）。hasHitWindows 默认 true；false 对应官方 HitWindows.Empty（catch 等）。 */
function hit(timeOffsetMs: number, hasHitWindows = true): HitEvent {
  return createHitEvent({
    timeOffsetMs,
    gameplayRate: 1,
    result: HitResult.Perfect,
    hitObject: null,
    lastHitObject: null,
    hasHitWindows,
  })
}

/** 一次 miss（有判定窗，但不算命中）。 */
function miss(timeOffsetMs = 0): HitEvent {
  return createHitEvent({
    timeOffsetMs,
    gameplayRate: 1,
    result: HitResult.Miss,
    hitObject: null,
    lastHitObject: null,
  })
}

function repeat<T>(item: () => T, count: number): T[] {
  return Array.from({ length: count }, item)
}

/**
 * 官方 `TestSceneHitEventTimingDistributionGraph.CreateHitEvents(offset, count = 50)`（:171-182）：
 * count × count 个偏移都是 offset 的命中。
 */
function createHitEvents(offset: number, count = 50): HitEvent[] {
  return repeat(() => hit(offset), count * count)
}

/**
 * 官方 `CreateDistributedHitEvents(centre, range = 25)`（:184-197）：第 i 组偏移是 centre + i − range，
 * 个数 = (int)(Math.Pow(range − |i − range|, 2)) / 10（C# 的整数除法，这里用 Math.floor 等价）。
 * 个数关于 i = range 对称，所以中位数正好是 centre。
 */
function createDistributedHitEvents(centre: number, range = 25): HitEvent[] {
  const events: HitEvent[] = []
  for (let i = 0; i < range * 2; i++) {
    const count = Math.floor((range - Math.abs(i - range)) ** 2 / 10)
    for (let j = 0; j < count; j++) events.push(hit(centre + i - range))
  }
  return events
}

/** 官方 `setScore(x)` + 当时的全局偏移 o：一局 = CreateDistributedHitEvents(x)、o。 */
function play(centre: number, globalOffsetMs = 0): OffsetPlayInput {
  return { hitEvents: createDistributedHitEvents(centre), mods: [], globalOffsetMs }
}

// ---- 官方测试向量（TestSceneAudioOffsetAdjustControl.cs）----

test('官方 TestRounding :92：CreateHitEvents(0.6)、o=0 → 建议 -1（Round(-0.6)）', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay({ hitEvents: createHitEvents(0.6), mods: [], globalOffsetMs: 0 })
  assert.equal(store.suggestion(), -1)
})

test('官方 TestNegligibleChangeNotApplicable :110：CreateHitEvents(0.5)、o=0 → 建议 0（中点 -0.5 取偶为 0，不是 -1）', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay({ hitEvents: createHitEvents(0.5), mods: [], globalOffsetMs: 0 })
  assert.equal(store.suggestion(), 0)
})

test('官方 TestBehaviour :118：中心 -20、o=0 → 建议 20', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(-20))
  assert.equal(store.suggestion(), 20)
})

test('官方 TestBehaviour :125：中心 40、o=0 → 建议 -40', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(40))
  assert.equal(store.suggestion(), -40)
})

test('官方 TestNonZeroGlobalOffset :135：中心 -20、o=-20 → 建议 0', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(-20, -20))
  assert.equal(store.suggestion(), 0)
})

test('官方 TestNonZeroGlobalOffset :140：中心 40、o=20 → 建议 -20', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(40, 20))
  assert.equal(store.suggestion(), -20)
})

test('官方 TestMultiplePlays :149：两局（中心 -20、-10，o 都是 0）→ 点 20、10，平均 15', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(-20, 0))
  store.recordPlay(play(-10, 0))
  assert.equal(store.suggestion(), 15)
})

test('官方 TestMultiplePlays :155：第二局录入时 o=30（不是现在的值）→ 点 (o=0,中心 -20)、(o=30,中心 10)，建议 20、20，平均 20', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(-20, 0))
  store.recordPlay(play(10, 30))
  assert.equal(store.suggestion(), 20)
})

// ---- 本仓补的（官方没有直接向量）----

test('中点取偶（官方没有直接向量；按 C# Math.Round 默认 ToEven）：中位数 2.5、o=0 → 建议 -2；中位数 3.5 → 建议 -4', () => {
  const low = createOffsetSuggestionStore()
  low.recordPlay({ hitEvents: [...repeat(() => hit(2), 25), ...repeat(() => hit(3), 25)], mods: [], globalOffsetMs: 0 })
  assert.equal(low.suggestion(), -2)

  const high = createOffsetSuggestionStore()
  high.recordPlay({ hitEvents: [...repeat(() => hit(3), 25), ...repeat(() => hit(4), 25)], mods: [], globalOffsetMs: 0 })
  assert.equal(high.suggestion(), -4)
})

test('平均后的中点取偶：点的建议 15 与 16，平均 15.5 → 16（偶数）', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay({ hitEvents: createHitEvents(-15), mods: [], globalOffsetMs: 0 })
  store.recordPlay({ hitEvents: createHitEvents(-16), mods: [], globalOffsetMs: 0 })
  assert.equal(store.suggestion(), 16)
})

// ---- 中位数 ----

test('中位数奇数个：51 个命中，25 个 0、26 个 10，中位数是第 26 个 = 10，建议 o − 10 = -10', () => {
  const decision = decideOffsetPoint({ hitEvents: [...repeat(() => hit(0), 25), ...repeat(() => hit(10), 26)], mods: [], globalOffsetMs: 0 })
  assert.ok(decision.taken)
  assert.equal(decision.point.medianHitErrorMs, 10)
  assert.equal(decision.point.suggestedOffsetMs, -10)
})

test('只取判为命中、有判定窗的事件：20 个命中在 0，30 个 miss 在 100 → 中位数 0（若把 miss 算进去是 100）', () => {
  const events = [...repeat(() => hit(0), 20), ...repeat(() => miss(100), 30)]
  const decision = decideOffsetPoint({ hitEvents: events, mods: [], globalOffsetMs: 0 })
  assert.ok(decision.taken)
  assert.equal(decision.point.medianHitErrorMs, 0)
})

test('只取有判定窗的事件：30 个 hasHitWindows=false 的命中在 100，20 个有判定窗的命中在 0 → 中位数 0', () => {
  const events = [...repeat(() => hit(100, false), 30), ...repeat(() => hit(0), 20)]
  const decision = decideOffsetPoint({ hitEvents: events, mods: [], globalOffsetMs: 0 })
  assert.ok(decision.taken)
  assert.equal(decision.point.medianHitErrorMs, 0)
})

test('没有任何可用的命中（全是 miss）→ 不取，原因 no-hit-median', () => {
  const decision = decideOffsetPoint({ hitEvents: repeat(() => miss(5), 50), mods: [], globalOffsetMs: 0 })
  assert.deepEqual(decision, { taken: false, reason: 'no-hit-median' })
})

test('点的建议 = 这一局开始时的 o − 中位数：o=20、中位数 40 → -20；点记下了 o', () => {
  const decision = decideOffsetPoint({ hitEvents: createHitEvents(40), mods: [], globalOffsetMs: 20 })
  assert.ok(decision.taken)
  assert.equal(decision.point.globalOffsetMs, 20)
  assert.equal(decision.point.medianHitErrorMs, 40)
  assert.equal(decision.point.suggestedOffsetMs, -20)
})

// ---- 样本门（全部判定事件 >= 50，官方 :43）----

test('样本门：49 个判定事件不取（原因 too-few-events，个数 49）；50 个取', () => {
  assert.equal(OFFSET_SAMPLE_MIN_EVENTS, 50)
  assert.deepEqual(decideOffsetPoint({ hitEvents: repeat(() => hit(0), 49), mods: [], globalOffsetMs: 0 }), {
    taken: false,
    reason: 'too-few-events',
    eventCount: 49,
  })
  assert.ok(decideOffsetPoint({ hitEvents: repeat(() => hit(0), 50), mods: [], globalOffsetMs: 0 }).taken)
})

test('样本门数的是全部判定事件（含 miss）：50 个里只有 30 个命中，仍然取（与 BeatmapOffsetControl 的口径不同）', () => {
  const events = [...repeat(() => hit(0), 30), ...repeat(() => miss(0), 20)]
  assert.ok(decideOffsetPoint({ hitEvents: events, mods: [], globalOffsetMs: 0 }).taken)
})

test('样本门：49 个事件（其中 40 个命中、9 个 miss）不取', () => {
  const events = [...repeat(() => hit(0), 40), ...repeat(() => miss(0), 9)]
  assert.deepEqual(decideOffsetPoint({ hitEvents: events, mods: [], globalOffsetMs: 0 }), {
    taken: false,
    reason: 'too-few-events',
    eventCount: 49,
  })
})

// ---- 被排除的 mod ----

test('变速 mod 各一条：DT、HT、NC、DC、WU、WD、AS 都不取，原因 excluded-mod 并写出是哪一个（spec 370；本仓 rateModDefs.ts:81）', () => {
  for (const mod of ['DT', 'HT', 'NC', 'DC', 'WU', 'WD', 'AS']) {
    const decision = decideOffsetPoint({ hitEvents: createHitEvents(0), mods: [mod], globalOffsetMs: 0 })
    assert.deepEqual(decision, { taken: false, reason: 'excluded-mod', mod }, mod)
  }
})

test('excludedModFor 认得变速 mod（集合取自 rateModDefs.ts:81）', () => {
  assert.equal(excludedModFor(['DT']), 'DT')
  assert.equal(excludedModFor(['WU']), 'WU')
  assert.equal(excludedModFor(['AS']), 'AS')
  assert.equal(excludedModFor(['HR']), null)
})

test('AP 的局照常取点（甲段审查裁定 1：官方 OsuModAutopilot 可游玩、有计时输入，SessionAverageHitErrorTracker.cs:40 不排它）', () => {
  assert.equal(excludedModFor(['AP']), null)
  // o = 20、命中误差 40：和 NM 的局一样取点，建议 20 − 40 = −20。
  const decision = decideOffsetPoint({ hitEvents: createHitEvents(40), mods: ['AP'], globalOffsetMs: 20 })
  assert.ok(decision.taken)
  assert.equal(decision.point.globalOffsetMs, 20)
  assert.equal(decision.point.medianHitErrorMs, 40)
  assert.equal(decision.point.suggestedOffsetMs, -20)
})

test('不排除的 mod：NM（空）、HR、EZ、HD、FL、FI、CO、AC、MU、AL、SG 与 HR+HD 组合都取', () => {
  const kept: string[][] = [[], ['HR'], ['EZ'], ['HD'], ['FL'], ['FI'], ['CO'], ['AC'], ['MU'], ['AL'], ['SG'], ['HR', 'HD']]
  for (const mods of kept) {
    const decision = decideOffsetPoint({ hitEvents: createHitEvents(0), mods, globalOffsetMs: 0 })
    assert.ok(decision.taken, mods.join('+'))
  }
})

test('一局里混着 HR 与 DT：不取，指出 DT', () => {
  assert.deepEqual(decideOffsetPoint({ hitEvents: createHitEvents(0), mods: ['HR', 'DT'], globalOffsetMs: 0 }), {
    taken: false,
    reason: 'excluded-mod',
    mod: 'DT',
  })
})

test('排除先于样本门：DT 且只有 10 个事件，原因是 excluded-mod（官方 :40 先于 :43）', () => {
  assert.deepEqual(decideOffsetPoint({ hitEvents: repeat(() => hit(0), 10), mods: ['DT'], globalOffsetMs: 0 }), {
    taken: false,
    reason: 'excluded-mod',
    mod: 'DT',
  })
})

// ---- 历史、建议、采纳 ----

test('被排除或不取的局不进历史；空仓库没有建议，采纳也没有值', () => {
  const store = createOffsetSuggestionStore()
  const decision = store.recordPlay({ hitEvents: createHitEvents(0), mods: ['DT'], globalOffsetMs: 0 })
  assert.equal(decision.taken, false)
  assert.deepEqual(store.points(), [])
  assert.equal(store.suggestion(), null)
  assert.equal(store.adopt(), null)
})

test('历史最多 50 个点，满了丢最早的（官方 :50-51）：第 1 局 s=100，之后 50 局 s=0 → 留下 50 个，建议 0（不是 100/51）', () => {
  assert.equal(OFFSET_HISTORY_LIMIT, 50)
  const store = createOffsetSuggestionStore()
  store.recordPlay({ hitEvents: createHitEvents(-100), mods: [], globalOffsetMs: 0 })
  for (let i = 0; i < 50; i++) store.recordPlay({ hitEvents: createHitEvents(0), mods: [], globalOffsetMs: 0 })
  assert.equal(store.points().length, 50)
  assert.equal(store.points()[0].suggestedOffsetMs, 0)
  assert.equal(store.suggestion(), 0)
})

test('历史按旧到新排：先 s=10 后 s=20 → points() 第一个是 10', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay({ hitEvents: createHitEvents(-10), mods: [], globalOffsetMs: 0 })
  store.recordPlay({ hitEvents: createHitEvents(-20), mods: [], globalOffsetMs: 0 })
  assert.deepEqual(
    store.points().map((p) => p.suggestedOffsetMs),
    [10, 20],
  )
})

test('采纳：返回建议值 15 并清空历史；之后没有建议', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(-20, 0))
  store.recordPlay(play(-10, 0))
  assert.equal(store.adopt(), 15)
  assert.deepEqual(store.points(), [])
  assert.equal(store.suggestion(), null)
  assert.equal(store.adopt(), null)
})

test('采纳夹紧：o=500、中位数 -100 → 建议 600（显示用的原值），采纳写入 500', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay({ hitEvents: createHitEvents(-100), mods: [], globalOffsetMs: 500 })
  assert.equal(store.suggestion(), 600)
  assert.equal(store.adopt(), 500)
})

test('采纳只返回值，不写别的：采纳后再记一个空局不进历史，第二次采纳没有值', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay(play(-20, 0))
  const first = store.adopt()
  assert.equal(first, 20)
  assert.equal(store.recordPlay({ hitEvents: [], mods: [], globalOffsetMs: 0 }).taken, false)
  assert.equal(store.adopt(), null)
})

test('刻度：三局 s=10、20、30 → 位置 0.51、0.52、0.53；透明度 0.95²、0.95、1（每加一个点旧的乘 0.95）', () => {
  const store = createOffsetSuggestionStore()
  store.recordPlay({ hitEvents: createHitEvents(-10), mods: [], globalOffsetMs: 0 })
  store.recordPlay({ hitEvents: createHitEvents(-20), mods: [], globalOffsetMs: 0 })
  store.recordPlay({ hitEvents: createHitEvents(-30), mods: [], globalOffsetMs: 0 })
  const ticks = store.ticks()
  assert.equal(ticks.length, 3)
  assert.ok(Math.abs(ticks[0].position - 0.51) < 1e-12)
  assert.ok(Math.abs(ticks[1].position - 0.52) < 1e-12)
  assert.ok(Math.abs(ticks[2].position - 0.53) < 1e-12)
  assert.ok(Math.abs(ticks[0].alpha - 0.9025) < 1e-12)
  assert.ok(Math.abs(ticks[1].alpha - 0.95) < 1e-12)
  assert.equal(ticks[2].alpha, 1)
  assert.equal(OFFSET_TICK_FADE, 0.95)
  assert.ok(Math.abs(ticks[0].position - offsetTickPosition(10)) < 1e-12)
})

test('工厂每次给出互不相干的仓库；会话单例初始为空', () => {
  const a = createOffsetSuggestionStore()
  const b = createOffsetSuggestionStore()
  a.recordPlay(play(-20, 0))
  assert.equal(a.suggestion(), 20)
  assert.equal(b.suggestion(), null)
  assert.equal(offsetSuggestionStore.suggestion(), null)
})
