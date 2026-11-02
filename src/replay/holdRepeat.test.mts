// 27-3a-1：holdRepeat.ts 的单测。用假调度器（虚拟时钟）走时间；点击时刻与音高序列手算写死。
// 期望值由 .tmp/27-3a/evidence/seg1/calc-holdrepeat.mjs 用 BigInt 有理数算出（不 import 实现）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHoldRepeat, nextRepeatDelayMs, repeatPitch, REPEAT_INITIAL_DELAY_MS, REPEAT_MIN_DELAY_MS } from './holdRepeat.ts'

/** 首段衰减后的延迟：300 × fround(0.9) = 270 − 120/2^24，精确可表示。 */
const D1 = 269.999992847442626953125

interface Timer {
  readonly at: number
  readonly seq: number
  readonly fn: () => void
  cancelled: boolean
}

/** 假调度器：虚拟时钟，按时刻、同刻按排队顺序执行未取消的计时器。 */
function fakeScheduler() {
  let now = 0
  let seq = 0
  const timers: Timer[] = []
  return {
    now: () => now,
    schedule(fn: () => void, delayMs: number): () => void {
      const t: Timer = { at: now + delayMs, seq: seq++, fn, cancelled: false }
      timers.push(t)
      return () => {
        t.cancelled = true
      }
    },
    /** 推进到 untilMs（含）。 */
    runUntil(untilMs: number): void {
      for (;;) {
        let next: Timer | undefined
        for (const t of timers) {
          if (t.cancelled || t.at > untilMs) continue
          if (next === undefined || t.at < next.at || (t.at === next.at && t.seq < next.seq)) next = t
        }
        if (next === undefined) break
        next.cancelled = true
        now = next.at
        next.fn()
      }
      now = untilMs
    },
  }
}

test('nextRepeatDelayMs：首段是 300 × fround(0.9)，不是整 270（RepeatingButtonBehaviour.cs:77）', () => {
  assert.equal(nextRepeatDelayMs(300), D1)
  assert.notEqual(nextRepeatDelayMs(300), 270)
})

test('nextRepeatDelayMs：下限钳到 80（:77 的 Math.Max）', () => {
  assert.equal(nextRepeatDelayMs(REPEAT_MIN_DELAY_MS), 80) // 80 × 0.9 < 80
  assert.equal(nextRepeatDelayMs(81), 80) // 81 × 0.9 = 72.9
})

test('repeatPitch：1 + fround(0.05) × |d − 300| / 80（:83-84）；d = 300 时为 1；modifier 加在最后', () => {
  assert.equal(repeatPitch(REPEAT_INITIAL_DELAY_MS), 1)
  assert.equal(repeatPitch(300, 0.5), 1.5)
  // 首段音高（d = D1），手算 1.0187500047497451971523
  assert.ok(Math.abs(repeatPitch(D1) - 1.0187500047497451971523) < 1e-12)
  // 下限 80 时的音高，手算 1.1375000020489096641540（若不走 fround，会得到精确的 1.1375，差约 2e-9）
  assert.ok(Math.abs(repeatPitch(80) - 1.137500002048909664154) < 1e-12)
})

test('按住（悬停）：点击时刻与音高序列手算写死。首段间隔是 D1 而不是 270', () => {
  const s = fakeScheduler()
  const clicks: number[] = []
  const pitches: number[] = []
  const hr = createHoldRepeat({
    schedule: (fn, ms) => s.schedule(fn, ms),
    onClick: () => clicks.push(s.now()),
    isHovered: () => true,
    onTick: (p) => pitches.push(p),
  })
  hr.press()
  s.runUntil(740)
  // 点击时刻：0；D1；D1 + D2（D2 = 300 × fround(0.9)^2 = 242.999987125396899…）；D1 + D2 + D3（≈ 731.699962592125569926789039）
  assert.equal(clicks[0], 0)
  assert.equal(clicks[1], D1) // 精确相等
  assert.ok(Math.abs(clicks[2]! - 512.999979972839525999006582) < 1e-9)
  assert.ok(Math.abs(clicks[3]! - 731.699962592125569926789039) < 1e-9)
  // 音高序列：每次点击的音高由该次衰减后的延迟算出（D1、D2、D3）
  assert.ok(Math.abs(pitches[0]! - 1.0187500047497451971523) < 1e-12)
  assert.ok(Math.abs(pitches[1]! - 1.0356250085774809255312) < 1e-12)
  assert.ok(Math.abs(pitches[2]! - 1.0508125116201116375780) < 1e-12)
})

test('松开即停：松开之后不再点击，也不再出声', () => {
  const s = fakeScheduler()
  const clicks: number[] = []
  let ticks = 0
  const hr = createHoldRepeat({
    schedule: (fn, ms) => s.schedule(fn, ms),
    onClick: () => clicks.push(s.now()),
    isHovered: () => true,
    onTick: () => {
      ticks++
    },
  })
  hr.press()
  s.runUntil(100)
  hr.release()
  s.runUntil(2000)
  assert.deepEqual(clicks, [0])
  assert.equal(ticks, 1) // 只有 press 时的那一次点击出过声
})

test('移出空转不点，移回从 300 重新衰减', () => {
  const s = fakeScheduler()
  const clicks: number[] = []
  const pitches: number[] = []
  let hovered = true
  const hr = createHoldRepeat({
    schedule: (fn, ms) => s.schedule(fn, ms),
    onClick: () => clicks.push(s.now()),
    isHovered: () => hovered,
    onTick: (p) => pitches.push(p),
  })
  hr.press()
  s.runUntil(300) // 0 与 D1 两次点击都在悬停时
  hovered = false
  s.runUntil(1000) // 512.99… 与之后每 300 ms 的轮询都不点击，延迟被重置为 300
  hovered = true
  s.runUntil(1200) // 1112.99… 点击；延迟从 300 重新衰减到 D1
  assert.equal(clicks.length, 3)
  assert.equal(clicks[1], D1)
  assert.ok(Math.abs(clicks[2]! - 1112.999979972839525999006582) < 1e-9)
  assert.equal(pitches.length, 3)
  assert.ok(Math.abs(pitches[2]! - pitches[0]!) < 1e-12) // 移回后的第一次点击，音高与首次点击相同
})

test('下限：延迟钳在 80 之后，每次间隔都是 80，第 13 次点击的音高是 80 对应的音高', () => {
  const s = fakeScheduler()
  const clicks: number[] = []
  const pitches: number[] = []
  const hr = createHoldRepeat({
    schedule: (fn, ms) => s.schedule(fn, ms),
    onClick: () => clicks.push(s.now()),
    isHovered: () => true,
    onTick: (p) => pitches.push(p),
  })
  hr.press()
  s.runUntil(2100)
  // 第 13 次点击之后的延迟 = max(80, 300 × fround(0.9)^13 ≈ 76.2) = 80
  assert.ok(Math.abs(pitches[12]! - 1.137500002048909664154) < 1e-12)
  assert.ok(Math.abs(clicks[13]! - clicks[12]! - 80) < 1e-9)
})
