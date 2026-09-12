// 23b 号票：局内速率贯通——`ModeRuleset.setGameplayRate`/`getGameplayRate`/`enableAdaptiveSpeed`
// 接缝的直接单元测试（node --test，纯逻辑，不碰 DOM/pixi/Gameplay.svelte）。
//
// 验收条件 1（逐事件 gameplayRate）与验收条件 3（Adaptive Speed 方向/夹取）在这里落地——
// 验收条件 2（Wind Up/Down 驱动时钟）、4（面板互斥）、5（AC 失败判定）需要真实 `Gameplay.svelte`/
// `SongSelect.svelte` 才能验证，见 `tests/gameplay-rate-wiring.spec.ts` 新增的端到端用例
// （由 leader 事后统一跑，见票面硬约束第 3 条——且该文件头注释记录了一个阻塞性缺口：
// `App.svelte` 从未把 `mods` 转发给 `Gameplay`，这批 e2e 在缺口补上之前会红）。
//
// 这份测试只驱动"真实入口"（`loadBeatmap`/`advance`/`applyInput`/`setGameplayRate`），不直接篡改
// ruleset 内部字段——CLAUDE.md「已经害过人的陷阱」第二条：弱断言/自洽性断言放不过真 bug。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'
import { CatchRuleset } from './catch/CatchRuleset.ts'
import { computeUnstableRate } from '../scoring/unstableRate.ts'
import { ADAPTIVE_MIN_ALLOWABLE_RATE, ADAPTIVE_MAX_ALLOWABLE_RATE } from '../mods/adaptiveSpeedRate.ts'

function osuBeatmap(circles: readonly { time: number; x: number; y: number }[], od = 5): ReturnType<typeof parseBeatmap> {
  const lines = circles.map((c) => `${c.x},${c.y},${c.time},1,0,0:0:0:0:`).join('\n')
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:${od}
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines}
`,
    { onWarning: () => {} },
  )
}

function taikoBeatmap(times: readonly number[]): ReturnType<typeof parseBeatmap> {
  const lines = times.map((t) => `256,192,${t},1,0,0:0:0:0:`).join('\n')
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines}
`,
    { onWarning: () => {} },
  )
}

function maniaBeatmap(times: readonly number[]): ReturnType<typeof parseBeatmap> {
  const lines = times.map((t) => `64,192,${t},1,0,0:0:0:0:`).join('\n')
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 3
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines}
`,
    { onWarning: () => {} },
  )
}

// ---------------------------------------------------------------------------------------------
// 验收条件 1：逐事件 gameplayRate——四个模式都要接住 setGameplayRate，不再恒为 1。
// ---------------------------------------------------------------------------------------------

test('osu!：setGameplayRate(1.5) 后每条 hitEvent 记录 1.5，UR 与按 1.0 算的结果不同', () => {
  const objects = [
    { time: 1000, x: 100, y: 100 },
    { time: 1500, x: 300, y: 100 },
    { time: 2000, x: 500, y: 100 },
  ]
  // 已知非零时间偏移（毫秒），落在 OD=5 的 Great 窗口内——UR 只在偏移非零时才有区分度。
  const offsets = [8, -6, 4]

  function playWithRate(rate: number) {
    const beatmap = osuBeatmap(objects)
    const ruleset = new OsuRuleset()
    ruleset.loadBeatmap(beatmap)
    ruleset.setGameplayRate(rate)
    for (let i = 0; i < objects.length; i++) {
      const c = ruleset.circleStates[i]!
      ruleset.advance(c.time)
      ruleset.applyInput({ x: c.x, y: c.y, timeMs: c.time + offsets[i]! })
    }
    ruleset.advance(3200)
    return ruleset.getScoreState()
  }

  const at1_5 = playWithRate(1.5)
  assert.equal(at1_5.hitEvents.length, 3)
  for (const e of at1_5.hitEvents) assert.equal(e.gameplayRate, 1.5)

  const at1 = playWithRate(1)
  for (const e of at1.hitEvents) assert.equal(e.gameplayRate, 1)

  // 手算 UR：population stddev(offset/rate) * 10。
  const urAt1_5 = computeUnstableRate(at1_5.hitEvents)!
  const urAt1 = computeUnstableRate(at1.hitEvents)!
  const expectedAt1_5 = (() => {
    const values = offsets.map((o) => o / 1.5)
    const mean = values.reduce((a, b) => a + b, 0) / values.length
    const variance = values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length
    return 10 * Math.sqrt(variance)
  })()
  assert.ok(Math.abs(urAt1_5 - expectedAt1_5) < 1e-9, `${urAt1_5} vs ${expectedAt1_5}`)
  assert.notEqual(urAt1_5, urAt1)
})

test('taiko：setGameplayRate 在真实判定时刻生效，命中窗口内不同速率下 hitEvents 记录不同值', () => {
  const beatmap = taikoBeatmap([1000, 1500, 2000])
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.setGameplayRate(0.75)
  for (const t of [1000, 1500, 2000]) {
    ruleset.advance(t)
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: t })
  }
  ruleset.advance(2500)
  const state = ruleset.getScoreState()
  assert.equal(state.hitEvents.length, 3)
  for (const e of state.hitEvents) assert.equal(e.gameplayRate, 0.75)
})

test('mania：setGameplayRate 在真实判定时刻生效', () => {
  const beatmap = maniaBeatmap([1000, 1500])
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.setGameplayRate(1.5)
  for (const t of [1000, 1500]) {
    ruleset.advance(t)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: t })
  }
  ruleset.advance(2000)
  const state = ruleset.getScoreState()
  assert.equal(state.hitEvents.length, 2, '两次按下都正好落在音符时刻，应当恰好两条命中事件——少一条说明有一次按下没进判定，下面逐条检查速率的循环就会空转')
  for (const e of state.hitEvents) assert.equal(e.gameplayRate, 1.5)
})

test('catch：setGameplayRate/getGameplayRate 接口存在且不再硬编码为 1（catch 没有时间判定窗，hitEvents 恒为空，这里只验证接口本身接住了）', () => {
  const ruleset = new CatchRuleset()
  assert.equal(ruleset.getGameplayRate(), 1)
  ruleset.setGameplayRate(1.5)
  assert.equal(ruleset.getGameplayRate(), 1.5)
})

// ---------------------------------------------------------------------------------------------
// 验收条件 3：Adaptive Speed——连续 miss 下压，连续命中上推，恒夹在 [0.4, 2.5]。
// ---------------------------------------------------------------------------------------------

test('Adaptive Speed（taiko）：连续 miss 把 speedChange 往下压且不低于 min_allowable_rate，随后足够多的连续早打最终把它推回超过 miss 低谷且不超过 max_allowable_rate', () => {
  // 物件间隔 500ms（远大于 ADAPTIVE_DAMP_HALF_TIME_MS=50ms 的 10 倍），让每次判定之间的阻尼
  // 有充分时间收敛，方向性断言不会被"还没跟上"的瞬态掩盖。
  //
  // 8 次 miss 之后紧接 16 次早打——这组具体数字与提前量（-45ms，落在 OD=5 taiko 的 ok 窗口
  // [20,80]ms 内，是合法命中不是被 canBeHit 拒收的"太早"）不是拍脑袋定的：用
  // `src/mods/adaptiveSpeedRate.ts` 已经过 43 条黄金用例核实过的纯函数（`stepFrame`/
  // `pushHitResult`/`getRelativeRateChange`）独立跑一遍完全相同的时间序列核对过——`recentRates`
  // 队列里还残留大量 miss 记忆时，前 4~5 次早打会先继续小幅走低（队列大部分成员仍是更低的
  // miss 值，`updateTargetRate` 的一致性加权把 targetRate 拉向队列平均值，不是拉向最新一次
  // 判定）——这是公式本身的真实瞬态行为，不是"应该单调回升"的直觉；断言据此只按"最终结果 vs
  // 谷底"比较，不断言逐步单调（见 CLAUDE.md「不要凭'合理'推断官方行为再锁成预期」——这里锁的是
  // 用同一份已核实纯函数独立复算出的真实轨迹，不是推断）。
  const spacing = 500
  const objectCount = 24
  const times = Array.from({ length: objectCount }, (_, i) => spacing * (i + 1))
  const beatmap = taikoBeatmap(times)
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.enableAdaptiveSpeed(1)
  assert.equal(ruleset.getGameplayRate(), 1)

  // 前 8 个物件全部漏打（自动 miss）——`recentRates` 队列长度是 8，8 次都是 miss 足以让它
  // 完全被 `ADAPTIVE_RATE_CHANGE_ON_MISS` 填满。每漏一个都采样一次，断言"单调不增、且至少真的
  // 降过"——比"打完 8 个之后只看头尾"更强，能挡住"中途瞎跳但恰好首尾符合预期"这类假阳性。
  // 这一段轨迹确实单调（miss 的相对速率变化恒为常数 0.95，不像"早打多少"那样逐次不同）。
  const missCount = 8
  const ratesDuringMisses: number[] = [ruleset.getGameplayRate()]
  for (let i = 0; i < missCount; i++) {
    // 每 20ms 推进一次，精确跨过 ok 窗口（80ms）触发自动 miss。
    for (let t = times[i]! - spacing + 20; t <= times[i]! + 90; t += 20) ruleset.advance(t)
    ratesDuringMisses.push(ruleset.getGameplayRate())
    assert.ok(ratesDuringMisses[i + 1]! >= ADAPTIVE_MIN_ALLOWABLE_RATE, `不应该低于下限，实际 ${ratesDuringMisses[i + 1]}`)
  }
  for (let i = 1; i < ratesDuringMisses.length; i++) {
    assert.ok(
      ratesDuringMisses[i]! <= ratesDuringMisses[i - 1]! + 1e-12,
      `第 ${i} 次 miss 后应该不增：${ratesDuringMisses[i - 1]} → ${ratesDuringMisses[i]}`,
    )
  }
  const rateAfterMisses = ratesDuringMisses[ratesDuringMisses.length - 1]!
  assert.ok(rateAfterMisses < 1, `连续 miss 之后应该低于 1，实际 ${rateAfterMisses}`)

  // 后 16 个物件全部提前 45ms 命中——只断言每一步都还在合法区间内，以及"打了足够多次之后"
  // 确实比 miss 低谷高，不断言逐步单调（见上面对瞬态行为的说明）。
  const ratesDuringHits: number[] = [rateAfterMisses]
  for (let i = missCount; i < objectCount; i++) {
    for (let t = times[i]! - spacing + 20; t < times[i]! - 45; t += 20) ruleset.advance(t)
    ruleset.advance(times[i]! - 45)
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: times[i]! - 45 })
    const rate = ruleset.getGameplayRate()
    ratesDuringHits.push(rate)
    assert.ok(rate >= ADAPTIVE_MIN_ALLOWABLE_RATE && rate <= ADAPTIVE_MAX_ALLOWABLE_RATE, `第 ${i} 次早打后越界：${rate}`)
  }
  const rateAfterHits = ratesDuringHits[ratesDuringHits.length - 1]!
  assert.ok(rateAfterHits > rateAfterMisses, `打完全部早打之后应该比 miss 低谷高，实际 ${rateAfterHits} vs ${rateAfterMisses}`)
  assert.ok(rateAfterHits > 1, `打完全部早打之后应该已经推过 1.0（一致地打早于官方节奏），实际 ${rateAfterHits}`)

  // hitEvents 里的 gameplayRate 应该与"判定发生那一刻"的 `getGameplayRate()` 采样完全一致——
  // 这才是真正在验证"接线"，不是验证 Adaptive Speed 公式本身（那 43 条测试已经在
  // `adaptiveSpeedRate.test.mts` 里覆盖过）。
  const allRates = [...ratesDuringMisses.slice(1), ...ratesDuringHits.slice(1)]
  const hitEvents = ruleset.getScoreState().hitEvents
  assert.equal(hitEvents.length, objectCount)
  for (let i = 0; i < objectCount; i++) {
    assert.ok(Math.abs(hitEvents[i]!.gameplayRate - allRates[i]!) < 1e-9, `第 ${i} 条 hitEvent 的 gameplayRate 与采样值不一致`)
  }
})

test('Adaptive Speed：只有 setGameplayRate 或只有 enableAdaptiveSpeed 时行为互不干扰——未启用时 setGameplayRate 正常生效', () => {
  const beatmap = taikoBeatmap([1000])
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.setGameplayRate(1.5)
  assert.equal(ruleset.getGameplayRate(), 1.5)
  ruleset.advance(1000)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  const state = ruleset.getScoreState()
  assert.equal(state.hitEvents[0]!.gameplayRate, 1.5)
})

test('dispose() 之后 gameplayRate 状态复位为 1，不残留上一局的速率/Adaptive Speed 状态', () => {
  const beatmap = taikoBeatmap([1000])
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.setGameplayRate(1.5)
  ruleset.enableAdaptiveSpeed(2)
  ruleset.dispose()
  assert.equal(ruleset.getGameplayRate(), 1)
})
