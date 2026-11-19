// 259：过渡屏上按 Esc 返回选歌页，返回窗口里没有长帧。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：`Screens/Play/PlayerLoader.cs:429-438` `OnExiting` 里 `cancelLoad()`、`ContentOut()`，
// 屏幕延后 300 ms 过期；栈在同一帧对选歌页调 `OnResuming`（`Screens/Select/SongSelect.cs:671-689`），两屏交叉淡出淡入，不出长帧。
//
// 来历（`close-2026-11-14/c-perf2.md` 的 259 一节）：251 的远端读数里这个窗口有 183–350 ms 的帧。逐线程归因：
// 渲染主线程在 setTimeout 任务里同步等 GPU（`CommandBufferProxyImpl::WaitForGetOffset`，GPU 主线程 `Finish` 76–283 ms），
// 是还在装配的那一局游玩建 Pixi 应用、逐条预热 WebGL 程序（`shaderWarmup.ts`）；按 Esc 之后它们照样跑完（应用归还给池、不销毁，预热的 `alive()` 一直为真）。
// 247（`2226ae7f`）把 Pixi 应用与程序挪到启动期之后，这一组长帧消失。本用例守住它：在 251 的合并点（`926e5ac4`）上远端红，在集成分支上绿。
//
// 读法：与 251 B-N2 同一场景（六个带背景图的谱面集、真实过渡屏时钟、过渡屏出来 700 ms 后按 Esc）。页内 rAF 只记时刻（不读样式、不读动画，
// 不给帧添活）；起点在按键之前就地记下。窗口 = 起点后 1000 ms。Playwright 的 trace 关掉（它会给每个动作拍整页快照，混进长帧读数，见 tools/local/README.md）。
// 判据：窗口内最长的帧间隔 ≤ `MAX_FRAME_MS`。集成分支远端读数 50–100 ms（远端负载重、中位帧 33 ms 时也不超过 67 ms），改前 300–350 ms。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { DEFAULT_FIXTURE, loaderOsz, type LoaderFixture } from './helpers/loader16b'
import { dismissNotifications, quiet } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 }, trace: 'off' })
test.setTimeout(120_000)

/** 返回窗口里允许的最长帧间隔（ms）。 */
const MAX_FRAME_MS = 150
const WINDOW_MS = 1000

const FIXTURES: LoaderFixture[] = Array.from({ length: 6 }, (_, i) => ({
  ...DEFAULT_FIXTURE,
  setId: 925901 + i,
  title: `259 Back ${String(i + 1).padStart(2, '0')}`,
  version: `V259-${String(i + 1).padStart(2, '0')}`,
  audioSeconds: 30,
  objectMs: 20_000,
  objectCount: 8,
}))

async function openLibrary(page: Page): Promise<void> {
  // 真实过渡屏时钟：快进时钟会让游玩在量返回之前就装配完、甚至放行。
  useRealLoaderClock(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(FIXTURES.map(loaderOsz))
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 30_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 30_000 }).toBeGreaterThan(3)
  await expect(page.locator('.ss-row.active')).toHaveCount(1, { timeout: 20_000 })
  await dismissNotifications(page)
  await page.mouse.move(8, 360)
  await quiet(page)
}

interface Frames {
  raf: number[]
  mark: number
  loaf: Array<{ start: number; dur: number; blocking: number; scripts: string[] }>
}

test('过渡屏按 Esc 返回：返回窗口里最长的帧不超过 150 ms（PlayerLoader.cs:429-438、SongSelect.cs:671-689）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('player-loader')).toBeVisible()
  await expect(page.getByTestId('loader-backdrop')).toHaveCount(1)
  await page.waitForTimeout(700)
  // 按 Esc 时游玩还在装配（返回取消的是一局装配中的游玩，官方 `cancelLoad()`）。
  await expect(page.getByTestId('player-loader')).toHaveAttribute('data-loader-phase', 'waiting')

  await page.evaluate(() => {
    const st: Frames = { raf: [], mark: performance.now(), loaf: [] }
    ;(window as unknown as { __f259: Frames }).__f259 = st
    const loop = (t: number): void => {
      st.raf.push(t)
      if (t - st.mark < 1200) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as Array<{ startTime: number; duration: number; blockingDuration?: number; scripts?: Array<{ invoker?: string; duration: number }> }>) {
          if (e.startTime + e.duration < st.mark) continue
          st.loaf.push({ start: Math.round(e.startTime - st.mark), dur: Math.round(e.duration), blocking: Math.round(e.blockingDuration ?? 0), scripts: (e.scripts ?? []).filter((s) => s.duration >= 5).map((s) => `${s.invoker ?? '?'} ${Math.round(s.duration)}ms`) })
        }
      }).observe({ type: 'long-animation-frame' })
    } catch {
      // 不支持 LoAF：只少了注解
    }
  })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(WINDOW_MS + 300)
  const f = await page.evaluate(() => (window as unknown as { __f259: Frames }).__f259)

  // 返回的语义：过渡屏退场走完撤掉，选歌页回到前台。
  await expect(page.getByTestId('player-loader')).toHaveCount(0)
  await expect(page.getByTestId('song-select')).toBeVisible()

  const inWindow = f.raf.filter((t) => t >= f.mark && t <= f.mark + WINDOW_MS)
  expect(inWindow.length, '窗口里采到了帧').toBeGreaterThan(2)
  const gaps = inWindow.slice(1).map((t, i) => ({ at: Math.round(inWindow[i]! - f.mark), ms: +(t - inWindow[i]!).toFixed(1) }))
  const sorted = [...gaps].sort((a, b) => b.ms - a.ms)
  const median = [...gaps].sort((a, b) => a.ms - b.ms)[Math.floor(gaps.length / 2)]!.ms
  test.info().annotations.push({ type: '259:frames', description: JSON.stringify({ n: inWindow.length, median, top: sorted.slice(0, 5), loaf: f.loaf.slice(0, 8) }) })
  expect(sorted[0]!.ms, `返回窗口里最长的帧（起点后 ${sorted[0]!.at} ms 处；中位 ${median} ms；LoAF ${JSON.stringify(f.loaf.slice(0, 4))}）`).toBeLessThanOrEqual(MAX_FRAME_MS)
  expect(errors).toEqual([])
})
