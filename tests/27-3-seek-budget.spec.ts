// 27-3：seek 的追帧预算量测（27-2 第一段审查裁定 10；27-3 第一阶段报告 3.5）。只量、只记读数，不设阈值断言（阈值断言在 `27-3d-catch-up.spec.ts`）。
//
// 运行：node tools/local/e2e.mjs 27 42107 --gpu --global-timeout <毫秒> --reporter=line,json tests/27-3-seek-budget.spec.ts
//   （读数在 annotations 里，`--reporter=line` 不打印，见 tools/local/README.md。）
//
// 量法：四个模式各一张约 5 分钟的高密度合成谱（`tests/helpers/watch27.ts` 的 `denseTimes` / `denseFrames`）。
// 27-3c 量的是 seek 里一次追完的同步耗时（taiko 0 → 末尾中位 199.9 ms，超过 3 × rAF 中位 31.2 ms），按裁定 10 改成摊帧（27-3d）。
// 现在量摊帧之后的读数，入口是真实输入，回放暂停着量：
//   - 前跳：点进度条到 10 s、60 s，把进度条拖到最右。读帧循环每一帧的追帧记录（`__owWatchProbe().catchUps`）：
//     追了几帧、每帧主线程用时的中位与最大、合计用时、从第一帧到追上的墙钟时间。
//   - 倒放：末尾 → 0 仍在 seek 里同步回退判定栈（不摊帧），经 `__owRequestSeek` 量同步耗时。
// 每种 5 次。对照：同一次运行里 rAF 帧间隔的中位数。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import {
  denseFixture,
  denseFrames,
  denseTimes,
  dragProgressToEnd,
  openWatch,
  playState,
  progressPointFor,
  rafMedianMs,
  readWatchProbe,
  waitCaughtUp,
  type WatchMode,
} from './helpers/watch27'

const REPEATS = 5

async function timedSeek(page: Page, targetMs: number): Promise<number> {
  return page.evaluate((t) => {
    const seek = (window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek
    const t0 = performance.now()
    seek(t)
    return performance.now() - t0
  }, targetMs)
}

const pageNow = (page: Page): Promise<number> => page.evaluate(() => performance.now())

interface SpreadReading {
  frames: number
  perFrameMedian: number
  perFrameMax: number
  totalMs: number
  wallMs: number
}

/** 发一次前跳输入，等音轨跳过 `jumpedPastMs`（进度条的点击在下一个 rAF 才 seek），再等追上，读这次追帧的逐帧记录。 */
async function spreadSeek(page: Page, jumpedPastMs: number, input: () => Promise<void>): Promise<SpreadReading> {
  const since = await pageNow(page)
  await input()
  await expect.poll(async () => (await readWatchProbe(page)).trackTimeMs).toBeGreaterThan(jumpedPastMs)
  await waitCaughtUp(page, 30_000)
  const entries = (await readWatchProbe(page)).catchUps.filter((c) => c.atMs > since)
  const elapsed = entries.map((c) => c.elapsedMs).sort((a, b) => a - b)
  const first = entries[0]!
  const last = entries[entries.length - 1]!
  return {
    frames: entries.length,
    perFrameMedian: elapsed[Math.floor(elapsed.length / 2)]!,
    perFrameMax: elapsed[elapsed.length - 1]!,
    totalMs: elapsed.reduce((a, b) => a + b, 0),
    wallMs: last.atMs - (first.atMs - first.elapsedMs),
  }
}

async function rendererName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl')
    if (!gl) return '无 WebGL'
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER))
  })
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
const max = (xs: number[]): number => Math.max(...xs)

const CASES: ReadonlyArray<{ mode: WatchMode; setId: number }> = [
  { mode: 'osu', setId: 273101 },
  { mode: 'taiko', setId: 273102 },
  { mode: 'catch', setId: 273103 },
  { mode: 'mania', setId: 273104 },
]

for (const c of CASES) {
  test(`追帧预算（${c.mode}，5 分钟高密度）：摊帧后每帧的追帧用时、追上要几帧；倒放的同步耗时；rAF 帧间隔`, async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    const ts = denseTimes(c.mode)
    const frames = denseFrames(c.mode, ts)
    await openWatch(page, denseFixture(c.mode, c.setId, ts), frames)
    await page.keyboard.press('Space')
    await expect.poll(() => playState(page)).toBe('replayPaused')
    const firstMs = ts[0]!
    const endMs = ts[ts.length - 1]!
    const clickAt = (timeMs: number) => async (): Promise<void> => {
      const p = await progressPointFor(page, timeMs, firstMs, endMs)
      await page.mouse.click(p.x, p.y)
    }

    const spread: Record<string, SpreadReading[]> = { '0→10s': [], '0→60s': [], '0→末尾': [] }
    const backward: number[] = []
    for (let i = 0; i < REPEATS; i++) {
      await timedSeek(page, 0)
      spread['0→10s']!.push(await spreadSeek(page, 9000, clickAt(10_000)))
      await timedSeek(page, 0)
      spread['0→60s']!.push(await spreadSeek(page, 59_000, clickAt(60_000)))
      await timedSeek(page, 0)
      spread['0→末尾']!.push(await spreadSeek(page, endMs - 1, () => dragProgressToEnd(page)))
      backward.push(await timedSeek(page, 0))
    }
    expect(await playState(page)).toBe('replayPaused')
    const raf = await rafMedianMs(page)
    const renderer = await rendererName(page)
    const lines = Object.entries(spread).map(([k, rs]) => {
      return (
        `${k}：追 ${median(rs.map((r) => r.frames))} 帧（最多 ${max(rs.map((r) => r.frames))}），` +
        `每帧中位 ${median(rs.map((r) => r.perFrameMedian)).toFixed(1)} ms、最大 ${max(rs.map((r) => r.perFrameMax)).toFixed(1)} ms，` +
        `合计 ${median(rs.map((r) => r.totalMs)).toFixed(1)} ms，墙钟 ${median(rs.map((r) => r.wallMs)).toFixed(0)} ms`
      )
    })
    lines.push(`末尾→0（同步）：中位 ${median(backward).toFixed(1)} ms、最大 ${max(backward).toFixed(1)} ms`)
    test.info().annotations.push({
      type: 'reading',
      description: `${c.mode}：物件 ${ts.length}、回放帧 ${frames.length}；rAF 中位 ${raf.toFixed(1)} ms；渲染 ${renderer}；${lines.join('；')}`,
    })
    for (const rs of Object.values(spread)) for (const r of rs) expect(r.frames).toBeGreaterThan(0)
    expect(errors).toEqual([])
  })
}
