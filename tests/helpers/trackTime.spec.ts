// 02 号票的核心交付：唯一验证「墙钟时间戳 → 判定读到的音轨时间」这条还原公式的测试。
//
// 真正的 AudioClock（09 号票）此刻还不存在，所以这里对照的是一个最小的、行为等价的替身
// ——`stubClockCurrentTimeMs`——它只体现 CLAUDE.md / spec 已经钉死的那一条契约：
// `getCurrentTimeMs()` 返回「未修正的 buffer 位置 - totalOffsetMs」（totalOffsetMs =
// baseLatencyMs + userOffsetMs）。替身不模拟真时钟的其它任何行为（暂停/恢复、速率等），
// 只用来证明 trackTimeMsFromCapture 这条还原式算出的数，等于时钟对外会读到的数。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './pageErrors'
import { installTrackTimeCapture, trackTimeMsFromCapture, type TrackTimeCapture } from './trackTime'

/**
 * AudioClock.getCurrentTimeMs() 替身：见文件头注释，只还原「buffer 位置 - totalOffsetMs」这一条
 * 已经钉死的契约，不是真实现的行为等价物。
 */
function stubClockCurrentTimeMs(bufferPositionMs: number, totalOffsetMs: number): number {
  return bufferPositionMs - totalOffsetMs
}

test('trackTimeMsFromCapture 还原值等于替身时钟对外的读数', () => {
  const contextTimeAtStartSec = 12.5 // 任意非零起点：证明公式不依赖 currentTime 从 0 开始计
  const trackOffsetMs = 250 // AudioBufferSourceNode.start(when, offset) 里的 offset
  const outputLatencySec = 0.064 // headless 环境实测量级（票面写的 64ms）
  const elapsedSec = 3.2

  const capture: TrackTimeCapture = {
    contextTimeAtStartSec,
    whenSec: contextTimeAtStartSec, // 非延迟起播：when 与调用时刻重合（见下一条用例的延迟起播对比）
    trackOffsetMs,
    outputLatencySec,
    baseLatencySec: 0.01, // 刻意与 outputLatencySec 不同，用来证明 outputLatency 在场时优先生效
  }

  const restored = trackTimeMsFromCapture(capture, contextTimeAtStartSec + elapsedSec)

  // 测试场景里没有校准 UI 参与，userOffsetMs = 0，totalOffsetMs 因此约等于硬件延迟本身——
  // 这正是「用 outputLatency 兜底 totalOffsetMs」这个近似成立的前提（票面写明的近似，
  // 09 号票落地后可能要重新审视）。
  const bufferPositionMs = trackOffsetMs + elapsedSec * 1000
  const expected = stubClockCurrentTimeMs(bufferPositionMs, outputLatencySec * 1000)

  expect(restored).toBeCloseTo(expected, 9)
})

test('负数前奏（play(-2000,1) 这类倒计时）：还原值不与非延迟起播相差一整个前奏时长', () => {
  // 16 号票《追加》一节记录的真实 bug：AudioClock.play() 收到会让 raw buffer 位置为负的
  // trackTimeMs 时，把 `offset` 钳到 0 再用、把真正的延迟编码进 `start(when, offset)` 的
  // `when` 里（见 src/engine/AudioClock.ts play() 对负数分支的处理）。旧公式只认 `offset`
  // （这里的 trackOffsetMs）与「调用 start() 那一刻」的 contextTime，从不读 `when`，
  // 于是负数前奏场景下 `trackOffsetMs` 恒为 0、`contextTimeAtStartSec` 恒等于调用时刻，
  // 还原值会比真实值多出整整一个「从调用到真正延迟出声」的时长——不抛错，静默给错值。
  //
  // 这里手推一次 AudioClock.play(-500ms, rate=1) 在 nowSec=10 时会发生什么：
  //   rawTrackTimeMs = -500（trackTimeMs + totalOffsetMs，此处 totalOffsetMs 恰为 0 简化手推）
  //   bufferOffsetSec = -0.5 < 0 ⇒ 钳到 0，whenSec = nowSec + 0.5/rate = 10.5
  // 于是 capture 应为 { contextTimeAtStartSec: 10, whenSec: 10.5, trackOffsetMs: 0 }。
  // 在 currentContextTimeSec=11.0（真正出声后 0.5s、距调用 1.0s）查询时，真时钟会读到：
  //   -500 + (11.0-10)*1000*1 - totalOffsetMs(64) = 436
  const capture: TrackTimeCapture = {
    contextTimeAtStartSec: 10,
    whenSec: 10.5,
    trackOffsetMs: 0,
    outputLatencySec: 0.064,
    baseLatencySec: 0.01,
  }

  const restored = trackTimeMsFromCapture(capture, 11.0)

  expect(restored).toBeCloseTo(436, 9)
  // 等价地：锚点是 when，不是 contextTimeAtStartSec —— (t - when)*1000 - latency。
  expect(restored).toBeCloseTo((11.0 - capture.whenSec) * 1000 - 0.064 * 1000, 9)
})

test('outputLatency 缺席时退化到 baseLatency', () => {
  const capture: TrackTimeCapture = {
    contextTimeAtStartSec: 0,
    whenSec: 0,
    trackOffsetMs: 0,
    outputLatencySec: null, // 部分浏览器/环境不暴露 AudioContext.outputLatency
    baseLatencySec: 0.02,
  }

  const restored = trackTimeMsFromCapture(capture, 1)

  expect(restored).toBeCloseTo(stubClockCurrentTimeMs(1000, 0.02 * 1000), 9)
})

test('注入页面的拷贝与本模块导出的公式逐位相等', async ({ page }) => {
  // 这条测试打开了页面（about:blank），按 spec 的硬性要求收集 console error / pageerror。
  const errors = collectPageErrors(page)

  await installTrackTimeCapture(page)
  await page.goto('about:blank')

  const capture: TrackTimeCapture = {
    contextTimeAtStartSec: 5,
    whenSec: 5,
    trackOffsetMs: 400,
    outputLatencySec: 0.064,
    baseLatencySec: 0.01,
  }
  const currentContextTimeSec = 8.5

  // window.__owTrackTimeMsFromCapture 是 installTrackTimeCapture 把 trackTimeMsFromCapture
  // 原样 .toString() 搬进页面的那一份——不是浏览器里另外手写的等价实现。逐位相等直接证明了
  // 「全仓只有一处还原逻辑」这条验收条件：两边跑的是同一段源码。
  const restoredInBrowser = await page.evaluate(
    ({ capture, currentContextTimeSec }) => {
      const fn = (window as unknown as { __owTrackTimeMsFromCapture: (c: TrackTimeCapture, t: number) => number })
        .__owTrackTimeMsFromCapture
      return fn(capture, currentContextTimeSec)
    },
    { capture, currentContextTimeSec },
  )

  expect(restoredInBrowser).toBe(trackTimeMsFromCapture(capture, currentContextTimeSec))
  expect(errors, 'nothing may be silently ignored').toEqual([])
})
