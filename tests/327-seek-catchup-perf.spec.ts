// 327：快进追帧的读数。autoplay 观看一张 5 分钟的合成密集谱，暂停在 5 s，进度条点到 180 s（最大前跳），量：
//   · 墙钟：从 seek 到追上（playfield 等于音轨）；
//   · 最长帧：这一段里 rAF 相邻两帧的最大间隔；
//   · 追帧 CPU：这一段里每次追帧的 `elapsedMs` 之和，以及墙钟 / CPU 的比值（与运行状态无关的读数）；
//   · 追帧步数与每步微秒：这一段里每次追帧的 `steps`（每步一次 `advance`）之和，以及 CPU 除以步数。追帧慢下来时，要分清是每步变贵了，还是步数变多了；
//   · 状态探针：一段纯 JS 循环（5e6 次）的耗时，用来标出这一轮是快档还是慢档（`tools/local/README.md`「本机 GPU 与帧率」，诊断报告第 3 节）。
// 每一轮（`--repeat-each=3`）是新浏览器，先做一次 60 s 的预热前跳，再量 5 → 180 s。
// 只断言「追上了、分了多帧」，不断言耗时（读数写进 annotation 与 OW_ARTIFACT_DIR 的 JSON）。
//
// 运行（本机，`tools/local`）：`node tools/local/e2e.mjs <槽位> <端口> --gpu --trace off --repeat-each=3 tests/327-seek-catchup-perf.spec.ts`（用法见 `tools/local/README.md`「常用命令」）。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { pageWait, pauseBeforeFirstJudgement, startAutoplay } from './helpers/autoplay327'
import { denseFixture, denseTimes, progressPointFor, rafMedianMs, readWatchProbe, requestSeekHook, waitCaughtUp } from './helpers/watch27'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, trace: 'off' })
test.setTimeout(480_000)

const TS = denseTimes('osu')
const FIXTURE = denseFixture('osu', 327301, TS)
const FIRST_MS = TS[0]!
const LAST_MS = TS[TS.length - 1]!
const FROM_MS = 5_000
const TO_MS = 180_000
const WARM_MS = 60_000

interface RafSample {
  t: number
  track: number
  playfield: number
}

/** 每个 rAF 记一次时间戳与两个时刻；`jumpedPastMs` 之后、追上之后再记 `settleFrames` 帧。 */
function sampleRaf(page: Page, jumpedPastMs: number, settleFrames: number): Promise<RafSample[]> {
  return page.evaluate(
    ({ jumpedPastMs, settleFrames }) =>
      new Promise<RafSample[]>((resolve) => {
        const out: { t: number; track: number; playfield: number }[] = []
        let settled = 0
        const frame = (t: number): void => {
          const p = (window as unknown as { __owWatchProbe: () => { trackTimeMs: number; playfieldTimeMs: number } }).__owWatchProbe()
          out.push({ t, track: p.trackTimeMs, playfield: p.playfieldTimeMs })
          if (p.trackTimeMs > jumpedPastMs && p.playfieldTimeMs === p.trackTimeMs) settled++
          if (settled >= settleFrames || out.length > 20_000) resolve(out)
          else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }),
    { jumpedPastMs, settleFrames },
  )
}

/** 纯 JS 循环（5e6 次）的耗时，毫秒：快档约 5–10 ms，慢档约 40 ms（诊断报告第 3 节）。 */
function pureLoopMs(page: Page): Promise<number> {
  return page.evaluate(() => {
    const t0 = performance.now()
    let x = 0
    for (let i = 0; i < 5_000_000; i++) x += i * 1e-9
    const ms = performance.now() - t0
    return x < 0 ? -1 : ms
  })
}

test('autoplay 5 分钟密集谱：暂停在 5 s，进度条点到 180 s，量墙钟、最长帧、追帧 CPU', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await startAutoplay(page, FIXTURE)
  await pauseBeforeFirstJudgement(page)
  // 预热：先去 60 s 再回 5 s（不计入读数），让这一轮的浏览器先把追帧路径与着色器用一遍。
  await requestSeekHook(page, WARM_MS)
  await waitCaughtUp(page, 60_000)
  await requestSeekHook(page, FROM_MS)
  await waitCaughtUp(page, 60_000)

  const rafMs = await rafMedianMs(page)
  const probeBefore = await pureLoopMs(page)

  const sampling = sampleRaf(page, TO_MS - 1000, 30)
  const at = await progressPointFor(page, TO_MS, FIRST_MS, LAST_MS)
  await page.mouse.click(at.x, at.y)
  const samples = await sampling

  const probeAfter = await pureLoopMs(page)
  const startIdx = samples.findIndex((s) => s.track >= TO_MS - 1000)
  const caughtIdx = samples.findIndex((s, i) => i >= startIdx && s.track > TO_MS - 1000 && s.playfield === s.track)
  expect(startIdx, '点击之后没有看到音轨跳到 180 s').toBeGreaterThanOrEqual(0)
  expect(caughtIdx, '没有追上').toBeGreaterThan(startIdx)

  const win = samples.slice(startIdx, caughtIdx + 1)
  let maxFrameMs = 0
  for (let i = 1; i < win.length; i++) maxFrameMs = Math.max(maxFrameMs, win[i]!.t - win[i - 1]!.t)
  const wallMs = win[win.length - 1]!.t - win[0]!.t
  const catchUps = (await readWatchProbe(page)).catchUps.filter((c) => c.atMs >= win[0]!.t && c.atMs <= win[win.length - 1]!.t)
  const cuMs = catchUps.reduce((sum, c) => sum + c.elapsedMs, 0)
  const catchUpSteps = catchUps.reduce((sum, c) => sum + c.steps, 0)
  const reading = {
    seek: `${FROM_MS}->${TO_MS}`,
    repeat: testInfo.repeatEachIndex,
    rafMedianMs: Math.round(rafMs * 10) / 10,
    probeBeforeMs: Math.round(probeBefore * 10) / 10,
    probeAfterMs: Math.round(probeAfter * 10) / 10,
    wallMs: Math.round(wallMs),
    maxFrameMs: Math.round(maxFrameMs * 10) / 10,
    rafFrames: win.length - 1,
    catchUpFrames: catchUps.length,
    catchUpCpuMs: Math.round(cuMs * 10) / 10,
    catchUpSteps,
    usPerStep: catchUpSteps > 0 ? Math.round(((cuMs * 1000) / catchUpSteps) * 10) / 10 : null,
    wallPerCpu: cuMs > 0 ? Math.round((wallMs / cuMs) * 10) / 10 : null,
  }
  testInfo.annotations.push({ type: 'reading', description: JSON.stringify(reading) })
  const dir = process.env.OW_ARTIFACT_DIR
  if (dir) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `perf-327-${testInfo.repeatEachIndex}.json`), JSON.stringify(reading, null, 2))
  }
  expect(catchUps.length, '追帧断成了多帧').toBeGreaterThan(1)
  expect(errors).toEqual([])
})
