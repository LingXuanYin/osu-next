// 27-1：回放失败门的单测（`failGate.ts`）。覆盖：边界（处理时刻恰好等于最后一帧、最后一帧时刻为 0）、
// autoplay 旁路、没有帧的回放永不失败、帧未用完时不允许。照 `ReplayPlayer.cs:55-70`、`:152`。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { replayLastFrameTimeMs, replayMayFailAt } from './failGate.ts'

test('replayLastFrameTimeMs：没有帧时为 null（官方 LastOrDefault()?.Time，ReplayPlayer.cs:152）', () => {
  assert.equal(replayLastFrameTimeMs([]), null)
})

test('replayLastFrameTimeMs：只有一帧且时刻为 0 时返回 0，不是 null（0 是合法时刻，不能被当成"没有"）', () => {
  assert.equal(replayLastFrameTimeMs([{ timeMs: 0 }]), 0)
})

test('replayLastFrameTimeMs：取末元素的时刻（帧按 timeMs 升序）', () => {
  const frames = [{ timeMs: 100 }, { timeMs: 250 }, { timeMs: 9000 }]
  assert.equal(replayLastFrameTimeMs(frames), 9000)
})

test('replayMayFailAt：autoplay 直接放行，交给普通判据，与帧无关（ReplayPlayer.cs:58-59）', () => {
  // 没有帧、处理时刻为 0：autoplay 仍然允许。
  assert.equal(replayMayFailAt({ autoplay: true, lastFrameTimeMs: null, processedAtMs: 0 }), true)
  // 帧还没用完：autoplay 仍然允许。
  assert.equal(replayMayFailAt({ autoplay: true, lastFrameTimeMs: 10000, processedAtMs: 500 }), true)
})

test('replayMayFailAt：非 autoplay 的空帧回放永不失败（C# 里 CurrentTime >= null 为 false，:66）', () => {
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: null, processedAtMs: 0 }), false)
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: null, processedAtMs: 1e12 }), false)
})

test('replayMayFailAt：非 autoplay，帧未用完（处理时刻早于最后一帧）不允许失败（:66-69）', () => {
  // 帧序列还没结束，但血量已经归零：门必须拦住。
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: 10000, processedAtMs: 0 }), false)
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: 10000, processedAtMs: 9999 }), false)
})

test('replayMayFailAt：边界——处理时刻恰好等于最后一帧时允许（>=，不是 >）', () => {
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: 10000, processedAtMs: 10000 }), true)
})

test('replayMayFailAt：帧用完之后（处理时刻晚于最后一帧）允许失败', () => {
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: 10000, processedAtMs: 10001 }), true)
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: 10000, processedAtMs: 60000 }), true)
})

test('replayMayFailAt：边界——最后一帧时刻为 0 时，处理时刻 0 即允许（0 是合法时刻）', () => {
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: 0, processedAtMs: 0 }), true)
  assert.equal(replayMayFailAt({ autoplay: false, lastFrameTimeMs: 0, processedAtMs: -1 }), false)
})
