// 02 号票的核心交付：唯一验证「墙钟时间戳 → 判定读到的音轨时间」这条还原公式的测试。
//
// 真正的 AudioClock（09 号票）此刻还不存在，所以这里对照的是一个最小的、行为等价的替身
// ——`stubClockCurrentTimeMs`——它只体现 CLAUDE.md / spec 已经钉死的那一条契约：
// `getCurrentTimeMs()` 返回「未修正的 buffer 位置 - totalOffsetMs」（totalOffsetMs =
// baseLatencyMs + userOffsetMs）。替身不模拟真时钟的其它任何行为（暂停/恢复、速率等），
// 只用来证明 trackTimeMsFromCapture 这条还原式算出的数，等于时钟对外会读到的数。
import { expect } from '@playwright/test'
import { test } from './seededTest'
import { collectPageErrors } from './pageErrors'
import { installTrackTimeCapture, trackTimeMsFromCapture, type TrackTimeCapture } from './trackTime'

/**
 * AudioClock.getCurrentTimeMs() 替身：见文件头注释，只还原「buffer 位置 - totalOffsetMs × 此刻速率」这一条
 * 已经钉死的契约（D352：偏移是真实毫秒，`src/engine/AudioClock.ts` 文件头），不是真实现的行为等价物。
 */
function stubClockCurrentTimeMs(bufferPositionMs: number, totalOffsetMs: number, rate = 1): number {
  return bufferPositionMs - totalOffsetMs * rate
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

  // 真时钟：rawTrackTimeMs = 0 + 2*1000*1.5 = 3000，再减 totalOffsetMs(64) × 1.5 = 2904（D352：偏移是真实毫秒，乘速率）。
  // 旧公式（没有 rate 项）会算成 trackOffsetMs + (2-0)*1000 - 64 = 1936——整整差了 1000ms，
  // 恰好是"墙钟 2 秒 × 缺失的 0.5 倍速率差"，不是舍入误差量级的偏差。
  // D352 之前的口径（偏移不乘速率）给 3000 - 64 = 2936，差 64 × 0.5 = 32 ms（门禁修复 09b：16c 的 DT 用例就红在这一项上）。
  expect(restored).toBeCloseTo(stubClockCurrentTimeMs(3000, 64, 1.5), 9)
  expect(restored).toBeCloseTo(2904, 9)
  expect(restored).not.toBeCloseTo(1936, 0)
  expect(restored).not.toBeCloseTo(2936, 0)
})

test('D352：setRate() 1 → 1.5 之后偏移项按新速率算（延迟 64 ms）', () => {
  // play(0, 1) 在 nowSec=0 起播，buffer 位置 0 + 64×1 = 64；nowSec=2 时 setRate(1.5)：track 连续，重锚的 raw = 64 + 2000 = 2064。
  // 再过 2 秒（nowSec=4）：buffer 位置 2064 + 3000 = 5064，读数 = 5064 − 64 × 1.5 = 4968。重锚前一刻读数 2064 − 64 = 2000，之后台阶 −32（T × (r旧 − r新)）。
  const capture: TrackTimeCapture = {
    contextTimeAtStartSec: 0,
    whenSec: 0,
    trackOffsetMs: 64,
    outputLatencySec: 0.064,
    baseLatencySec: 0.01,
    rateAnchors: [
      { anchorContextTimeSec: 0, anchorRawTrackTimeMs: 64, rate: 1 },
      { anchorContextTimeSec: 2, anchorRawTrackTimeMs: 2064, rate: 1.5 },
    ],
  }
  expect(trackTimeMsFromCapture(capture, 1.999)).toBeCloseTo(stubClockCurrentTimeMs(2063, 64, 1), 9)
  expect(trackTimeMsFromCapture(capture, 4)).toBeCloseTo(stubClockCurrentTimeMs(5064, 64, 1.5), 9)
  expect(trackTimeMsFromCapture(capture, 4)).toBeCloseTo(4968, 9)
})

test('D352：1.5x 下暂停，定格读数的偏移项仍按暂停前的速率算（rate: 0 锚点不把偏移项清零）', () => {
  // play(0, 1.5) 在 nowSec=0 起播，buffer 位置 96；nowSec=2 时 pause()：stop() 拦截追加 { raw: 96 + 3000, rate: 0 }。
  // AudioClock 暂停定格的读数 = 3096 − 64 × 1.5 = 3000；之后任何时刻读都是它。按 rate 0 算偏移项会给 3096。
  const capture: TrackTimeCapture = {
    contextTimeAtStartSec: 0,
    whenSec: 0,
    trackOffsetMs: 96,
    outputLatencySec: 0.064,
    baseLatencySec: 0.01,
    rateAnchors: [
      { anchorContextTimeSec: 0, anchorRawTrackTimeMs: 96, rate: 1.5 },
      { anchorContextTimeSec: 2, anchorRawTrackTimeMs: 3096, rate: 0 },
    ],
  }
  expect(trackTimeMsFromCapture(capture, 2)).toBeCloseTo(3000, 9)
  expect(trackTimeMsFromCapture(capture, 7)).toBeCloseTo(3000, 9)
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

// 02b 收口重做（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）地基自身的回归：捕获只认
// 「主音轨」这个 buffer 对象，别的 buffer（打击音/节拍器/断连音等一次性采样）的 `start()` 不应该
// 污染或重置主音轨的读数——这正是导致"回退 seek 之后残留陈旧 Miss"这个此前被误判为产品缺陷的现象
// 的根因（旧实现按"第一次 start()"锁定，reset 之后下一次任意 buffer 的 start() 都会被误当成新
// 主音轨）。直接在页面里构造真实的 `AudioContext`/`AudioBufferSourceNode`，不需要完整的游玩栈——
// `installTrackTimeCapture` 装的补丁只依赖这两个 Web Audio 原语。
test('trackTime 捕获只认主音轨：别的 buffer 的 start() 不污染读数，同一条主音轨重新 start() 会正确重新起锚', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await page.goto('about:blank')

  const result = await page.evaluate(async () => {
    const ctx = new AudioContext()
    await ctx.resume()

    const w = window as unknown as {
      __owCurrentTrackTimeMs: () => number
      __owTrackTimeCaptureIsStale: () => boolean
    }

    // 主音轨：代表一局游玩用的谱面音频。
    const mainBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const mainSource1 = ctx.createBufferSource()
    mainSource1.buffer = mainBuffer
    mainSource1.start(ctx.currentTime, 0)

    const beforeOtherStart = w.__owCurrentTrackTimeMs()
    const staleBeforeOther = w.__owTrackTimeCaptureIsStale()

    // 别的 buffer：代表打击音/节拍器/断连音这类一次性采样——长度与内容都与主音轨不同，
    // 确保对象引用不等于 mainBuffer。offset 故意给一个与主音轨（0）相差极大的值（9 秒）——如果
    // 捕获错误地按这次 start() 重新起锚，读数会跳到 9000ms 附近，与"正确忽略、继续反映主音轨"
    // 时几乎不变的读数形成天壤之别，不会被"offset 恰好也是 0，看起来没区别"这种巧合掩盖。
    const otherBuffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.1), ctx.sampleRate)
    const otherSource = ctx.createBufferSource()
    otherSource.buffer = otherBuffer
    otherSource.start(ctx.currentTime, 9)

    const afterOtherStart = w.__owCurrentTrackTimeMs()
    const staleAfterOther = w.__owTrackTimeCaptureIsStale()

    // 同一条主音轨重新 start()（模拟 seek / 恢复 / 变速重锚建的新 source），offset=500ms——
    // 必须正确重新起锚，不能被上面那次别的 buffer 的 start() 污染或提前锁死。
    const mainSource2 = ctx.createBufferSource()
    mainSource2.buffer = mainBuffer
    mainSource2.start(ctx.currentTime, 0.5)
    const afterReseek = w.__owCurrentTrackTimeMs()

    const ctxTimeBeforeWait = ctx.currentTime
    await new Promise<void>((resolve) => setTimeout(resolve, 200))
    const ctxTimeAfterWait = ctx.currentTime
    const afterWait = w.__owCurrentTrackTimeMs()

    return {
      beforeOtherStart,
      staleBeforeOther,
      afterOtherStart,
      staleAfterOther,
      afterReseek,
      afterWait,
      ctxElapsedMs: (ctxTimeAfterWait - ctxTimeBeforeWait) * 1000,
    }
  })

  expect(result.staleBeforeOther, '主音轨已经起播，不该被判定为过期').toBe(false)
  expect(Number.isFinite(result.beforeOtherStart), '主音轨起播后应该能读到一个有限数').toBe(true)

  // 核心断言：别的 buffer 的 start() 之后，读数不应该被重置/污染——两次读取之间只隔着几条同步
  // 语句（没有真实时间流逝），差值应该是几毫秒量级，不是"按打击音自己的起播基准重新外推"那种
  // 几百/几千毫秒量级的跳变。
  expect(result.staleAfterOther, '别的 buffer 的 start() 不应该让主音轨捕获过期').toBe(false)
  expect(
    Math.abs(result.afterOtherStart - result.beforeOtherStart),
    `别的 buffer 的 start() 前后读数差了 ${result.afterOtherStart - result.beforeOtherStart}ms——` +
      '说明它污染了主音轨的捕获',
  ).toBeLessThan(100)

  // 重新起锚：offset=500ms，几乎立即读到的值应该落在 500ms 减延迟常量附近（headless 环境延迟量级
  // 在几十到一百多毫秒，见本文件其它用例注释），而不是继续按第一次起播的旧锚点外推出完全不同的数字。
  expect(result.afterReseek, `重新起锚后应该立刻反映新的 offset（500ms 附近），实际=${result.afterReseek}`).toBeGreaterThan(200)
  expect(result.afterReseek).toBeLessThan(550)

  // 第 4 次终态核实（opus，2026-09-23）推翻原来"前进量必须落在 120~400ms"的写法：捕获读数由
  // `ctx.currentTime` 推算，这条断言却拿它跟墙钟的 200ms 比——负载下音频时钟可以比墙钟走得慢
  // （核实方构造 F153：与另一批异构同时跑，`ctx.currentTime` 流逝量 / 墙钟流逝量的比值最低到
  // 0.652，前进量最低到 130.6ms，离旧阈值 120ms 只差 10ms，是 D11 要根除的那一类偶发红，恰好
  // 就在 02b 自己的这份文件里）。改成只比读数与同一段 `ctx.currentTime` 流逝量本身是否一致
  // （F153 同时证实：读数前进量与 `ctx.currentTime` 流逝量逐位相等，说明捕获本身没有问题）——
  // 这样测的是"重新起锚之后是不是在新锚点上正常累计时间，不是卡死或悄悄回退到旧锚点"这件事，
  // 与运行环境的墙钟/音频时钟比值无关，负载多重都不影响。
  const advanced = result.afterWait - result.afterReseek
  expect(result.ctxElapsedMs, 'ctx.currentTime 在 200ms 真实等待期间应该有正的流逝量，不能是 0 或负数').toBeGreaterThan(0)
  expect(
    Math.abs(advanced - result.ctxElapsedMs),
    `读数前进量(${advanced}ms)应该约等于同一段 ctx.currentTime 流逝量(${result.ctxElapsedMs}ms)——` +
      '差值超出误差范围说明重新起锚之后没有按 ctx.currentTime 正常累计时间',
  ).toBeLessThan(2)

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

// ── 第 2 次终态核实（opus，2026-09-23）三条数值回归 ──
//
// 核实方指出：上面那条"捕获只认主音轨"用例只走了「同一条主音轨重新 start()」与「别的 buffer 被
// 忽略」这两条正常路径，从没触发过 initScriptSource 头注释第 1 条的抛错分支——`Tb` 构造（把整段
// 抛错逻辑拿掉，只留 `mainTrackBuffer = this.buffer; armMainTrackCapture(...)`）跑现有 7 条用例
// 全绿，证明那条防线本身是零回归覆盖的。下面三条分别补上抛错分支、暂停冻结（头注释第 2 条）、
// 延迟当场重读（头注释第 3 条）各自的数值断言，三条各自在服务器上做过拔线验证（把对应的产品
// 代码改回旧行为，本条用例必须变红），证明见 `.tmp/02b-report.md` 本轮小节。
// 门禁修复（2026-11-11）：本条原来钉「还没认定主音轨时，一次性采样抢先 start() 会显式抛错」。点开始之前页面里本来就可能响一声别的采样
// （主菜单喷泉发射音，0.7 s，首次使用异步解码、离开主菜单之后才 start()），抛错把它变成与用例无关的 pageerror（39j :214）。
// 新契约：时长不够的一次性采样在未认定时被忽略——不抛错、不认定、不起锚，闩锁保持未认定（读数 NaN、stale 为真），之后真正的主音轨正常认定。
// 误调 reset 的老场景（diag-s2）仍不会读到错数：短采样从不被认定。
test('trackTime 捕获：一次性采样（时长 <1s）在还没认定主音轨时抢先 start() 被忽略（不抛错、不认定），随后真正的主音轨正常认定', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await page.goto('about:blank')

  const result = await page.evaluate(async () => {
    const ctx = new AudioContext()
    await ctx.resume()
    const w = window as unknown as {
      __owTrackTimeCaptureIsStale: () => boolean
      __owCurrentTrackTimeMs: () => number
      __owTrackTimeCaptureLastError?: string
    }

    // 0.26 秒（SamplePlayer.ts 里最长的一次性采样，断连音）与 0.7 秒（主菜单喷泉发射音，门禁上真实撞到的那一个）：都明显短于
    // MIN_MAIN_TRACK_DURATION_SEC=1s 的判据，也明显短于任何测试夹具的主音轨（恒 ≥4s）。
    const threw: boolean[] = []
    const staleAfter: boolean[] = []
    const readingAfter: number[] = []
    for (const seconds of [0.26, 0.7]) {
      const shortSource = ctx.createBufferSource()
      shortSource.buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate)
      try {
        shortSource.start(ctx.currentTime, 0)
        threw.push(false)
      } catch {
        threw.push(true)
      }
      staleAfter.push(w.__owTrackTimeCaptureIsStale())
      readingAfter.push(w.__owCurrentTrackTimeMs())
    }

    // 忽略之后闩锁仍是未认定，紧接着一条真正的主音轨（≥4s，与测试夹具同量级）必须能正常认定捕获。
    const mainSource = ctx.createBufferSource()
    mainSource.buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
    mainSource.start(ctx.currentTime, 0)
    const staleAfterMain = w.__owTrackTimeCaptureIsStale()
    const readingAfterMain = w.__owCurrentTrackTimeMs()

    return { threw, staleAfter, readingAfter, staleAfterMain, readingAfterMain, lastError: w.__owTrackTimeCaptureLastError ?? null }
  })

  expect(result.threw, '一次性采样抢先 start() 不应抛错').toEqual([false, false])
  expect(result.staleAfter, '忽略之后不应有任何捕获被认定——mainTrackBuffer 仍应是 null').toEqual([true, true])
  expect(result.readingAfter.every((v) => Number.isNaN(v)), `未认定时读数应是 NaN，实际 ${JSON.stringify(result.readingAfter)}`).toBe(true)
  expect(result.lastError, '忽略不是错误，不写诊断字段').toBeNull()
  expect(result.staleAfterMain, '忽略之后紧接着一次真正的主音轨 start() 必须能正常认定捕获').toBe(false)
  expect(Number.isFinite(result.readingAfterMain), `主音轨认定后读数应是有限数，实际 ${result.readingAfterMain}`).toBe(true)

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

test('trackTime 捕获：主音轨 source.stop() 之后读数保持冻结，不再继续外推（暂停语义）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await page.goto('about:blank')

  const result = await page.evaluate(async () => {
    const ctx = new AudioContext()
    await ctx.resume()

    const w = window as unknown as { __owCurrentTrackTimeMs: () => number }

    const mainBuffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
    const mainSource = ctx.createBufferSource()
    mainSource.buffer = mainBuffer
    mainSource.start(ctx.currentTime, 0)

    await new Promise<void>((resolve) => setTimeout(resolve, 150))
    // AudioClock.pause() 的真实调用形状（src/engine/AudioClock.ts）：只 stop() 这一条 source，
    // 不做别的——不 suspend AudioContext 本身，ctx.currentTime 之后仍会继续走。
    mainSource.stop()

    const rightAfterStop = w.__owCurrentTrackTimeMs()
    await new Promise<void>((resolve) => setTimeout(resolve, 300))
    const afterWaitWhilePaused = w.__owCurrentTrackTimeMs()

    return { rightAfterStop, afterWaitWhilePaused }
  })

  // 旧实现（只拦 start()，不拦 stop()）会在这 300ms 真实等待里继续按暂停前的速率线性外推——
  // 核实方 K2 实测暂停期间读数漂移量级 29→438→847ms，随等待时长线性增长。冻结之后应该几乎
  // 不变（残留量级只是同步语句本身的执行开销，不是几百毫秒的外推量）。
  const drift = Math.abs(result.afterWaitWhilePaused - result.rightAfterStop)
  expect(
    drift,
    `stop() 之后等了 300ms 真实时间，读数从 ${result.rightAfterStop} 漂到了 ${result.afterWaitWhilePaused}` +
      `（差 ${drift}ms）——说明暂停期间仍在继续外推，没有冻结`,
  ).toBeLessThan(50)

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

test('trackTime 捕获：outputLatency 每次 armMainTrackCapture 当场重读，不沿用上一局构造 AudioContext 时冻结的旧值', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await page.goto('about:blank')

  const result = await page.evaluate(async () => {
    const ctx = new AudioContext()
    await ctx.resume()

    const w = window as unknown as {
      __owCurrentTrackTimeMs: () => number
      __owResetTrackTimeCapture: () => void
    }

    // 第 1 局：模拟这一局的 AudioClock 实例构造时采到的 outputLatency=0.05s。
    // configurable:true 的实例自有属性会遮住 AudioContext.prototype 上的 outputLatency 存取器
    // （不管原生实现是否暴露它——即使原生环境里这个属性压根不存在，这里也能正常生效）。
    Object.defineProperty(ctx, 'outputLatency', { value: 0.05, configurable: true })
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
    const source1 = ctx.createBufferSource()
    source1.buffer = buffer
    source1.start(ctx.currentTime, 0)
    const readingSession1 = w.__owCurrentTrackTimeMs()

    // 换局：reset + 模拟这一局的 AudioClock 实例构造时采到了不同的 outputLatency=0.2s——真实
    // 产品每局都会 new 一个新的 AudioClock 重新读一次这个值（src/engine/AudioClock.ts:96，
    // Gameplay.svelte:1199 每局重新 new AudioClock），这里用同一个 ctx 改写 outputLatency 属性
    // 来模拟"这一局的真实硬件延迟读数与上一局不同"。
    w.__owResetTrackTimeCapture()
    Object.defineProperty(ctx, 'outputLatency', { value: 0.2, configurable: true })
    const source2 = ctx.createBufferSource()
    source2.buffer = buffer
    source2.start(ctx.currentTime, 0)
    const readingSession2 = w.__owCurrentTrackTimeMs()

    return { readingSession1, readingSession2 }
  })

  // 两次 start() 都在 offset=0、几乎同一个 ctx.currentTime 发生（中间只隔几条同步语句，没有真实
  // 时间流逝）——若延迟真的是"当场重读"，第 1 局（延迟 0.05s）的读数应该比第 2 局（延迟 0.2s）
  // 大约多 150ms（延迟越大，"判定应该读到的时间"越落后于 buffer 位置本身）；若延迟被冻结在
  // CapturingAudioContext 构造那一刻的旧值（这里其实连旧值都没有，因为 defineProperty 发生在
  // 构造之后），两次读数会几乎相等，与下面的区间断言明显不符。
  const diff = result.readingSession1 - result.readingSession2
  expect(
    diff,
    `第 1 局延迟 0.05s、第 2 局延迟 0.2s，第 1 局读数应该比第 2 局大约落后 150ms 少减（即数值上大约多 150ms），` +
      `实际差值=${diff}ms（session1=${result.readingSession1}, session2=${result.readingSession2}）——` +
      '说明延迟没有跟着每一局当场重读',
  ).toBeGreaterThan(100)
  expect(diff).toBeLessThan(200)

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

// 第 3 次终态核实（opus，2026-09-23）K1：黑名单换成时长判据之后，仍有一半场景没有防线——「跨局
// 忘记调用 __owResetTrackTimeCapture()」。之前的时长判据只挡"mainTrackBuffer 还是 null 时抢先
// start() 的一次性采样"（误重置场景），但如果调用方漏调 reset，mainTrackBuffer 会继续指向上一局
// 的 buffer，新一局真正的主音轨因为对象不相等而被当成"别的 buffer"静默忽略——读数停在上一局退出
// 时的旧值不动，`__owTrackTimeCaptureIsStale()` 还报"不过期"，连报错的机会都没有。补上：当前追踪
// 的主音轨 source 已经被 stop() 过之后，若又有一个不同的、时长像主音轨的 buffer 开始 start()，
// 显式抛错——真正的跨局边界必然先经过一次 stop()（quit/pause 时 AudioClock.pause()/卸载都会先
// stopSource()）。
test('trackTime 捕获：主音轨已 stop() 之后，若又有不同的长 buffer 起播而未调用 reset，显式抛错（跨局漏 reset 加固）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await page.goto('about:blank')

  const result = await page.evaluate(async () => {
    const ctx = new AudioContext()
    await ctx.resume()

    const w = window as unknown as { __owTrackTimeCaptureIsStale: () => boolean }

    // 第 1 局：主音轨 A（4s），起播、再 stop()——模拟 quit/pause 时 AudioClock.pause() 的真实形状。
    const bufferA = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
    const sourceA = ctx.createBufferSource()
    sourceA.buffer = bufferA
    sourceA.start(ctx.currentTime, 0)
    sourceA.stop()

    // 第 2 局：**没有调用 __owResetTrackTimeCapture()**——真正的新主音轨 B（另一条 4s 的 buffer，
    // 对象不同于 A）开始 start()。这必须显式抛错，不能静默忽略。
    const bufferB = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
    const sourceB = ctx.createBufferSource()
    sourceB.buffer = bufferB

    let threw = false
    let message = ''
    try {
      sourceB.start(ctx.currentTime, 0)
    } catch (e) {
      threw = true
      message = e instanceof Error ? e.message : String(e)
    }
    const staleAfterThrow = w.__owTrackTimeCaptureIsStale()

    // 对照组：主音轨已 stop() 之后，一个明显是一次性采样的短 buffer（0.2s，模拟暂停菜单音效）
    // 起播——不该抛错，这不是"忘记 reset"的场景，只是暂停期间正常播放的界面音效。
    const shortBuffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.2), ctx.sampleRate)
    const shortSource = ctx.createBufferSource()
    shortSource.buffer = shortBuffer
    let shortThrew = false
    try {
      shortSource.start(ctx.currentTime, 0)
    } catch {
      shortThrew = true
    }

    return { threw, message, staleAfterThrow, shortThrew }
  })

  expect(
    result.threw,
    '主音轨已 stop() 之后，一个不同的、时长像主音轨的 buffer 未经 reset 就 start()，必须显式抛错——' +
      '这是跨局漏调 __owResetTrackTimeCapture() 最隐蔽的一种，之前会静默忽略、读数停在上一局的旧值不动',
  ).toBe(true)
  expect(result.message).toContain('已经 stop()')
  // 抛错之后闩锁的状态不必然是"过期"（mainTrackBuffer 仍指向上一局的 A，没有被这次失败的 start()
  // 改写）——这里只确认抛错本身发生了，不对闩锁抛错之后的具体状态做额外假设。
  expect(typeof result.staleAfterThrow).toBe('boolean')
  expect(
    result.shortThrew,
    '主音轨已 stop() 之后，一个明显是一次性采样的短 buffer（0.2s）起播不应该被这条新防线误伤',
  ).toBe(false)

  expect(errors, 'nothing may be silently ignored').toEqual([])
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
