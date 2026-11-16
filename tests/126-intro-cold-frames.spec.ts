// 126：片头在冷启动的浏览器里不掉大帧。
//
// 根因（远端冷启动 trace，`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-intro2/126/`）：浏览器 GPU 进程第一次画某种图元时
// 要现编着色器程序，编译期间合成停住，页面的 rAF 跟着停：
//   - lazer logo 出现后约 40 ms：环的虚线进度（Skia `ButtCappedDashedCircleOp`）→ `driver_link_program` 约 95 ms；
//   - text_glitch（1060 ms）：GPU 画布第一次描三角（`StrokeTessellateOp`）→ 约 200 ms。
// 同一个浏览器进程里只有第一次放片头会这样（程序编好就进缓存），所以每轮都起一个新浏览器（新 profile、新 GPU 进程）。
// 判据：这两段时间窗里帧间隔都不超过 max(50 ms, 3 × 本轮中位帧间隔)。整段的帧统计写进 OW_ARTIFACT_DIR。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, chromium } from '@playwright/test'

const OUT_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-intro2-art'
fs.mkdirSync(OUT_DIR, { recursive: true })

interface Frame {
  t: number
  el: number
}

/** 两段要看的时间窗（片头时间轴 ms）：故障层出现、lazer logo 出现，各自往后留够编译落地的余量。 */
const WINDOWS: ReadonlyArray<readonly [string, number, number]> = [
  ['text_glitch', 1040, 1450],
  ['logo_1', 2060, 2400],
]

test('冷启动的浏览器里放片头：故障层出现与 lazer logo 出现这两段没有大帧', async () => {
  test.setTimeout(180_000)
  const use = test.info().project.use
  const runs: Array<{ stats: Record<string, number>; long: Array<[number, number, number]> }> = []
  for (let k = 0; k < 2; k++) {
    const browser = await chromium.launch({ ...(use.launchOptions ?? {}), channel: use.channel, headless: use.headless ?? true })
    try {
      const ctx = await browser.newContext({ baseURL: use.baseURL, storageState: use.storageState as never, viewport: { width: 1280, height: 720 } })
      const page = await ctx.newPage()
      const pageErrors: string[] = []
      page.on('pageerror', (e) => pageErrors.push(String(e)))
      await page.goto('/')
      await page.getByTestId('intro-screen').waitFor()
      const frames = await page.evaluate(
        () =>
          new Promise<Frame[]>((resolve) => {
            const out: Frame[] = []
            const step = (): void => {
              const st = document.querySelector('[data-testid="intro-screen"]')
              if (!st) return resolve(out)
              out.push({ t: performance.now(), el: Number(st.getAttribute('data-elapsed')) })
              requestAnimationFrame(step)
            }
            requestAnimationFrame(step)
          }),
      )
      const dts = frames.slice(1).map((f, i) => f.t - frames[i]!.t)
      const sorted = [...dts].sort((a, b) => a - b)
      const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0
      const stats = { frames: frames.length, p50: q(0.5), p95: q(0.95), max: sorted[sorted.length - 1] ?? 0, over25: dts.filter((d) => d > 25).length }
      const long: Array<[number, number, number]> = []
      for (let i = 1; i < frames.length; i++) {
        const d = frames[i]!.t - frames[i - 1]!.t
        if (d > 25) long.push([Math.round(frames[i - 1]!.el), Math.round(frames[i]!.el), Math.round(d * 10) / 10])
      }
      runs.push({ stats, long })
      fs.writeFileSync(path.join(OUT_DIR, `126-cold-run${k}.json`), JSON.stringify({ stats, long, frames }))
      test.info().annotations.push({ type: `cold-run${k}`, description: JSON.stringify({ stats, long }) })
      expect(pageErrors).toEqual([])

      const limit = Math.max(50, 3 * stats.p50)
      for (const [name, from, to] of WINDOWS) {
        for (let i = 1; i < frames.length; i++) {
          const a = frames[i - 1]!
          const b = frames[i]!
          // 帧间隔与时间窗有交集就算这一段的。
          if (b.el < from || a.el > to) continue
          expect(b.t - a.t, `第 ${k} 轮 ${name} 段 el ${Math.round(a.el)}→${Math.round(b.el)} 的帧间隔`).toBeLessThanOrEqual(limit)
        }
      }
    } finally {
      await browser.close()
    }
  }
})
