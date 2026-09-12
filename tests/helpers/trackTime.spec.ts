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
    rateAnchors: [{ anchorContextTimeSec: contextTimeAtStartSec, anchorRawTrackTimeMs: trackOffsetMs, rate: 1 }],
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
    rateAnchors: [{ anchorContextTimeSec: 10.5, anchorRawTrackTimeMs: 0, rate: 1 }],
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
    rateAnchors: [{ anchorContextTimeSec: 0, anchorRawTrackTimeMs: 0, rate: 1 }],
  }

  const restored = trackTimeMsFromCapture(capture, 1)

  expect(restored).toBeCloseTo(stubClockCurrentTimeMs(1000, 0.02 * 1000), 9)
})

// 23 号票《追加》一节记录的真实缺口：公式里没有乘速率项，rate===1 时才与 AudioClock.
// getCurrentTimeMs() 数学等价，开着 DT/HT/NC/DC/WU/WD/AS 就会分叉。补上速率项之前，
// 这条用例会失败（旧公式给 1936，而不是下面推导出的 2936）——先构造这个红用例，再让公式变绿。
test('rate ≠ 1（DT/NC 这类恒定变速 mod）：还原值必须乘上速率，不能当 1x 处理', () => {
  // AudioClock.play(0, 1.5) 在 nowSec=0 时起播（无延迟），之后按 1.5x 匀速前进。
  const capture: TrackTimeCapture = {
    contextTimeAtStartSec: 0,
    whenSec: 0,
    trackOffsetMs: 0,
    outputLatencySec: 0.064,
    baseLatencySec: 0.01,
    rateAnchors: [{ anchorContextTimeSec: 0, anchorRawTrackTimeMs: 0, rate: 1.5 }],
  }

  const restored = trackTimeMsFromCapture(capture, 2) // 墙钟过了 2 秒

  // 真时钟：rawTrackTimeMs = 0 + 2*1000*1.5 = 3000，再减 totalOffsetMs(64) = 2936。
  // 旧公式（没有 rate 项）会算成 trackOffsetMs + (2-0)*1000 - 64 = 1936——整整差了 1000ms，
  // 恰好是"墙钟 2 秒 × 缺失的 0.5 倍速率差"，不是舍入误差量级的偏差。
  expect(restored).toBeCloseTo(2936, 9)
  expect(restored).not.toBeCloseTo(1936, 0)
})

test('播放中途 setRate() 重锚（Wind Up/Down、Adaptive Speed）：分段速率，锚点处连续不跳变', () => {
  // 手推一次 AudioClock 的真实序列：play(0, 1) 在 nowSec=0 起播；播放到 nowSec=2 时調用
  // setRate(1.5)——AudioClock.setRate() 会把"此刻"重新钉成新锚点：
  //   trackTimeMs（此刻，setRate 之前）= getCurrentTimeMs() = 0 + 2*1000*1 - totalOffsetMs
  //   新锚点的 anchorRawTrackTimeMs = trackTimeMs + totalOffsetMs = 2000（不含 offset，纯 raw 值）
  // 换句话说：重锚那一刻的 raw 值就是"旧锚点按旧速率外推到重锚时刻"的值，与旧锚点的公式完全连续。
  const totalOffsetMs = 0 // 这条用例只关心分段速率本身，把延迟置零避免和前面几条用例重复验证同一件事
  const capture: TrackTimeCapture = {
    contextTimeAtStartSec: 0,
    whenSec: 0,
    trackOffsetMs: 0,
    outputLatencySec: totalOffsetMs / 1000,
    baseLatencySec: 0,
    rateAnchors: [
      { anchorContextTimeSec: 0, anchorRawTrackTimeMs: 0, rate: 1 },
      { anchorContextTimeSec: 2, anchorRawTrackTimeMs: 2000, rate: 1.5 },
    ],
  }

  // 锚点处（currentContextTimeSec 恰好等于第二个锚点的时刻）：两段公式必须算出同一个数，
  // 这正是"重锚不产生时间跳变"这条不变量在还原式这一侧的对应验证。
  const atAnchor = trackTimeMsFromCapture(capture, 2)
  expect(atAnchor).toBeCloseTo(2000, 9)

  // 重锚之后 2 秒（nowSec=4）：按新速率 1.5 从新锚点继续外推——2000 + 2*1000*1.5 = 5000。
  const afterRateChange = trackTimeMsFromCapture(capture, 4)
  expect(afterRateChange).toBeCloseTo(5000, 9)

  // 重锚之前（nowSec=1）：仍然落在第一段区间内，按旧速率 1 外推——0 + 1*1000*1 = 1000。
  const beforeRateChange = trackTimeMsFromCapture(capture, 1)
  expect(beforeRateChange).toBeCloseTo(1000, 9)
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
    rateAnchors: [{ anchorContextTimeSec: 5, anchorRawTrackTimeMs: 400, rate: 1 }],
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
