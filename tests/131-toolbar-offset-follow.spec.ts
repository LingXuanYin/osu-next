// 131：屏幕层与设置抽屉跟着工具栏的实时偏移走。
//
// 官方（pinned-b11b274d）：
//   - `toolbarOffset = Toolbar.Position.Y + Toolbar.DrawHeight`（`OsuGame.cs:183`）；每帧 `ScreenOffsetContainer.Padding.Top = toolbarOffset`、
//     `overlayOffsetContainer.Padding.Top = toolbarOffset`（`:1722-1723`）。
//   - 屏幕层 `ScalingContainer(ExcludeOverlays)` 在剩下的 W × (H − T) 里按 1024×768 等比缩放（`ScalingContainer.cs:86`、`:117-124`）：
//     单位 = min(W/1024, (H − T)/768)，T 在外层单位里是 0（收起）到 40（全显），乘 s1 = min(W/1024, H/768) 是 px。
//   - 工具栏滑动是 `MoveToY(0 / −H, 500, OutQuint)`（`Toolbar.cs:287-298`），所以 T、单位、区域中心都跟着它连续变。
// 期望值都从上面的公式独立算，不 import 产品代码。逐帧读数写进 `OW_ARTIFACT_DIR`。
import { test, expect, chromium, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { gotoMainMenuInitial, gotoSongSelect } from './helpers/navigation'
import { waitForLogoSettled } from './helpers/sharedLogo05e'
import { fitCurve, frameStats, saveReading, startLateMs, startSampler, stallMs, stopSampler, values, type Sample } from './helpers/motion118'

test.setTimeout(120_000)
test.use({ storageState: parallaxOffAtBoot })

const outQuint = (p: number): number => 1 - (1 - p) ** 5

/** 工具栏第一次出现时，位移轨从创建到真正起步多等的时间（毫秒）：拟合起点的搜索半宽在默认预算上加这一段，见主菜单展开用例里的说明。 */
const TOOLBAR_COMPOSITOR_START_MS = 90

function units(w: number, h: number): { s1: number; u: number; full: number } {
  const s1 = Math.min(w / 1024, h / 768)
  return { s1, u: Math.min(w / 1024, (h - 40 * s1) / 768), full: 40 * s1 }
}

/** 屏上一个屏幕单位的 px：工具栏占 T px 时。 */
const unitAt = (w: number, h: number, t: number): number => Math.min(w / 1024, (h - t) / 768)

/** 舞台此刻让出的高度：区域顶（排版 y = 40·s1）经 `translate` + `scale`（原点左上）落到屏上的 y。 */
function stageToolbarPx(s: Sample, full: number): number {
  return s.ty + full * s.scale
}

async function viewport(page: Page): Promise<{ w: number; h: number }> {
  const vp = page.viewportSize()
  if (!vp) throw new Error('没有视口')
  return { w: vp.width, h: vp.height }
}

async function rectOf(page: Page, selector: string): Promise<{ top: number; right: number; bottom: number; left: number }> {
  return page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, right: r.right, bottom: r.bottom, left: r.left }
  })
}

for (const vp of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 900, height: 1000 }, // 宽度受限（W/H < 1024/808）：单位恒为 W/1024，区域高变
]) {
  test.describe(`${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp })

    test('主菜单 Initial（工具栏收起）：单位是 s1，logo 在整屏中心，跑马灯贴着屏幕右上角，背景铺满整屏', async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoMainMenuInitial(page)
      await page.mouse.move(5, 5)
      const { w, h } = await viewport(page)
      const { s1, u } = units(w, h)
      await expect(page.locator('[data-testid="toolbar"][data-shown="true"]')).toHaveCount(0)
      const initial = await waitForLogoSettled(page)
      expect(Math.abs(initial.cx - w / 2), `logo 圆心 x ${initial.cx}`).toBeLessThanOrEqual(0.75)
      expect(Math.abs(initial.cy - h / 2), `logo 圆心 y ${initial.cy}（整屏中心 ${h / 2}）`).toBeLessThanOrEqual(0.75)
      // 跑马灯：`Anchor/Origin = TopRight`、`Margin { Right = 15, Top = 5 }`（`MainMenu.cs:183-187`），屏幕区域此刻就是整屏
      const ticker = await rectOf(page, '[data-testid="menu-ticker"]')
      expect(Math.abs(ticker.top - 5 * s1), `跑马灯顶 ${ticker.top}，应为 5·s1 = ${5 * s1}`).toBeLessThanOrEqual(0.75)
      expect(Math.abs(ticker.right - (w - 15 * s1)), `跑马灯右缘 ${ticker.right}，应为 W − 15·s1 = ${w - 15 * s1}`).toBeLessThanOrEqual(0.75)
      const bg = await rectOf(page, '[data-testid="menu-background-parallax"]')
      expect(bg.top, '背景顶').toBeLessThanOrEqual(0.5)
      expect(bg.bottom, '背景底').toBeGreaterThanOrEqual(h - 0.5)
      expect(bg.left, '背景左').toBeLessThanOrEqual(0.5)
      expect(bg.right, '背景右').toBeGreaterThanOrEqual(w - 0.5)

      // 展开、工具栏滑入停稳后：区域是工具栏以下 W × (H − 40·s1)，单位 u，中心在 (H + 40·s1) / 2。
      await page.getByTestId('menu-logo').click()
      await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
      await expect(page.locator('[data-testid="toolbar"][data-shown="true"]')).toHaveCount(1)
      await page.mouse.move(5, 5)
      await page.waitForTimeout(900)
      const top = await waitForLogoSettled(page)
      // 同一个 logo 基准：Initial 的球径 / s1 与 TopLevel（scale 0.5）的球径 / (0.5·u) 应是同一个官方单位数（`ButtonSystem.cs:474`、`:514`）。
      expect(Math.abs(initial.diameter / s1 - top.diameter / (0.5 * u)), `Initial ${initial.diameter / s1} 单位，TopLevel ${top.diameter / (0.5 * u)} 单位`).toBeLessThanOrEqual(0.5)
      const centreY = (h + 40 * s1) / 2
      expect(Math.abs(top.cy - centreY), `TopLevel logo 圆心 y ${top.cy}，区域中心 ${centreY}`).toBeLessThanOrEqual(0.75)
      const shown = await rectOf(page, '[data-testid="menu-ticker"]')
      expect(Math.abs(shown.top - (40 * s1 + 5 * u)), `工具栏全显时跑马灯顶 ${shown.top}`).toBeLessThanOrEqual(0.75)
      expect(Math.abs(shown.right - (w - 15 * u)), `工具栏全显时跑马灯右缘 ${shown.right}`).toBeLessThanOrEqual(0.75)
      // 背景也在屏幕区域里（背景屏幕栈在 `OsuScreenStack` 里，`OsuGame.cs:1103-1115`）：视差容器是工具栏以下那一块，视差中心与尺寸按它算。
      const area = await rectOf(page, '.mm-background')
      expect(Math.abs(area.top - 40 * s1), `工具栏全显时背景区域顶 ${area.top}，应为 40·s1 = ${40 * s1}`).toBeLessThanOrEqual(0.5)
      expect(Math.abs(area.bottom - h), '背景区域底').toBeLessThanOrEqual(0.5)
      expect(errors).toEqual([])
    })
  })
}

test.describe('1280×720 动效', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('主菜单展开：工具栏 200 ms 后滑入，舞台让出的高度与单位逐帧跟着它（OutQuint 500 ms），停下后是恒等（暖档约束曲线，冷档只记读数）', async ({}, testInfo) => {
    // 192：冷暖分档（142，`tools/local/README.md`「量长帧先分冷暖」；做法同 164 / 140 B）。同一个新浏览器里连走两遍：
    // 第 0 遍是冷档——浏览器第一次用到这些层的 GPU 程序，编译落在工具栏滑入的头 200 ms 里（远端 ×8 每次都有 100–300 ms 的长帧，整个滑动只采到 1 个中途样本：
    // 基线 fa52fc18 的 `mid` = 1 ×8），采样稀疏时曲线与起点读数都没有意义，只记读数；第 1 遍是暖档（同一浏览器、新上下文），曲线、起点、中途样本数都在这一档断言，阈值没有放宽。
    // 与帧数无关的两条（每一帧单位与让出的高度一致、停下后恒等）两档都断言。
    testInfo.setTimeout(180_000)
    const use = testInfo.project.use
    let storageState: unknown
    await parallaxOffAtBoot({ baseURL: use.baseURL }, async (state) => {
      storageState = state
    })
    const browser = await chromium.launch({ ...(use.launchOptions ?? {}), channel: use.channel, headless: use.headless ?? true })
    try {
      for (const tier of ['cold', 'warm'] as const) {
        const ctx = await browser.newContext({ baseURL: use.baseURL, storageState: storageState as never, viewport: { width: 1280, height: 720 } })
        try {
          const page = await ctx.newPage()
          const errors = collectPageErrors(page)
          await gotoMainMenuInitial(page)
          await page.mouse.move(5, 5)
          await waitForLogoSettled(page)
          await page.waitForTimeout(800)
          const { w, h } = await viewport(page)
          const { full, u } = units(w, h)

          await startSampler(page, { toolbar: '[data-testid="toolbar"]', fit: '[data-testid="screen-fit"]' }, { afterFrame: true })
          await page.getByTestId('menu-logo').click()
          await page.mouse.move(5, 5)
          await page.waitForTimeout(1100)
          const r = await stopSampler(page)
          const click = r.events.find((e) => e.type === 'click')!.t
          const stage = values(r.series.fit!, (s) => stageToolbarPx(s, full))
          const bar = values(r.series.toolbar!, (s) => s.rectTop + s.rectHeight)
          // `ButtonSystem.cs:498`：离开 Initial 时 `logoDelayedAction = Scheduler.AddDelayed(() => toolbar.Show(), 200)`
          // 起点搜索的半宽（只是拟合时搜多远，不是断言）：默认预算（3 帧 + 15 ms，加上名义起点附近的卡顿）再加一段 `TOOLBAR_COMPOSITOR_START_MS`。
          // 暖档远端 ×10 拟合出的起点比 click + 200 晚 55–72 ms（无卡顿的 8 次：55 / 56 / 58 / 63 / 66 / 66 / 70 / 72），默认预算 66 ms 正压在中位数上，
          // 晚 70 ms 的两次被夹在搜索上界，曲线误差读成 0.098 / 0.074（舞台与工具栏两条曲线逐个采样相差不到 0.07 px，形状没有问题，是起点超出了搜索范围）。
          // 晚的来源：工具栏第一次出现，位移轨创建后要等合成器第一次提交这一层才开始走（trace：创建到 `running` 相隔约 3 帧）。
          // 202 核对：199 / 202 把外壳合成器轨改成创建即起步之后，远端暖档 ×6 读到的起点是 33–59 ms（33 / 42 / 42 / 57 / 59 / 59），仍压在默认预算 66 ms 附近，
          // 所以这 90 ms 的搜索半宽不撤（撤掉没有余量）；剩下这 33–59 ms 不属于合成器 pending（那一段已去掉），来源没有再查，记在 202 报告的范围外发现里。
          // 断言不动：曲线误差仍 ≤ 0.05，舞台与工具栏起点仍相差 ≤ 20 ms；绝对起点晚多少记在读数里。
          const slack = Math.ceil(startLateMs() + stallMs(r.frames, click + 200 - 250, click + 200 + 300) + TOOLBAR_COMPOSITOR_START_MS)
          const stageFit = fitCurve(stage, { startAt: click + 200, durationMs: 500, from: 0, to: full, easing: outQuint, startSlackMs: slack })
          const barFit = fitCurve(bar, { startAt: click + 200, durationMs: 500, from: 0, to: full, easing: outQuint, startSlackMs: slack })
          // 每一帧：舞台的屏上单位 = 由舞台让出的高度算出的官方单位（区域四边与单位是同一个 T 推出的）
          let unitErr = 0
          for (const s of r.series.fit!.filter((x) => x.present)) unitErr = Math.max(unitErr, Math.abs(u * s.scale - unitAt(w, h, stageToolbarPx(s, full))))
          const mid = stage.filter((s) => s.v > 0.05 * full && s.v < 0.95 * full).length
          const stats = frameStats(r.frames)
          await saveReading(testInfo, `131-menu-slide-${tier}`, { tier, stageFit, barFit, unitErr, mid, stats })
          testInfo.annotations.push({ type: `131-${tier}`, description: JSON.stringify({ mid, stageMaxError: stageFit.maxError, stageStartMs: stageFit.startOffsetMs, barStartMs: barFit.startOffsetMs, frames: stats.count, p50: stats.p50, max: stats.max, over25: stats.over25 }) })
          expect(unitErr, `${tier}：单位与让出的高度一致`).toBeLessThanOrEqual(1e-4)
          const last = r.series.fit!.at(-1)!
          expect(Math.abs(last.scale - 1) + Math.abs(last.ty), `${tier}：停下后恒等`).toBeLessThanOrEqual(1e-6)
          expect(errors, `${tier} 页面错误`).toEqual([])
          if (tier === 'warm') {
            expect(mid, '暖档：滑动中途的采样数').toBeGreaterThanOrEqual(3)
            expect(stageFit.maxError, `暖档：舞台曲线误差 ${stageFit.maxError}`).toBeLessThanOrEqual(0.05)
            expect(Math.abs(stageFit.startOffsetMs - barFit.startOffsetMs), `暖档：舞台起点 ${stageFit.startOffsetMs} ms，工具栏 ${barFit.startOffsetMs} ms`).toBeLessThanOrEqual(20)
          }
        } finally {
          await ctx.close()
        }
      }
    } finally {
      await browser.close()
    }
  })

  test('选歌页开着设置时 Ctrl+T：设置抽屉顶边与舞台都跟着工具栏收起（OutQuint 500 ms），收好后舞台单位是 s1', async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.waitForTimeout(1500)
    const { w, h } = await viewport(page)
    const { full, s1, u } = units(w, h)
    await page.getByTestId('toolbar-settings').click()
    const drawer = page.locator('.settings-overlay')
    await expect(drawer).toHaveAttribute('data-shown', 'true')
    await page.waitForTimeout(900)
    expect(Math.abs((await rectOf(page, '.settings-overlay')).top - full), '抽屉顶边在工具栏底').toBeLessThanOrEqual(0.5)

    await startSampler(page, { toolbar: '[data-testid="toolbar"]', fit: '[data-testid="screen-fit"]', drawer: '.settings-overlay' }, { afterFrame: true })
    await page.keyboard.press('Control+t')
    await page.waitForTimeout(900)
    const r = await stopSampler(page)
    const key = r.events.find((e) => e.type === 'keydown' && e.key === 't')!.t
    const drawerTop = values(r.series.drawer!, (s) => s.rectTop)
    const stage = values(r.series.fit!, (s) => stageToolbarPx(s, full))
    const drawerFit = fitCurve(drawerTop, { startAt: key, durationMs: 500, from: full, to: 0, easing: outQuint })
    const stageFit = fitCurve(stage, { startAt: key, durationMs: 500, from: full, to: 0, easing: outQuint })
    await saveReading(testInfo, '131-select-ctrl-t', { drawerFit, stageFit, stats: frameStats(r.frames) })
    expect(drawerFit.maxError, `抽屉顶边曲线误差 ${drawerFit.maxError}`).toBeLessThanOrEqual(0.05)
    expect(stageFit.maxError, `舞台曲线误差 ${stageFit.maxError}`).toBeLessThanOrEqual(0.05)
    const end = r.series.fit!.at(-1)!
    expect(Math.abs(u * end.scale - s1), `收好后舞台单位 ${u * end.scale}，应为 s1 = ${s1}`).toBeLessThanOrEqual(1e-4)
    expect(Math.abs(stageToolbarPx(end, full)), '收好后舞台顶不留空').toBeLessThanOrEqual(0.05)
    expect(Math.abs((await rectOf(page, '.settings-overlay')).top), '抽屉顶边到 0').toBeLessThanOrEqual(0.5)
    expect(errors).toEqual([])
  })
})

// 199：工具栏第一次出现时，位移动画要在调度之后的下一帧起步，不是三帧之后。
//
// 量法：页内把 `Element.prototype.animate` 包一层，工具栏的位移动画（关键帧里有 `translate`）创建时记下那一帧的时钟（`document.timeline.currentTime`，帧内所有回调共用同一个值）；
// 此后每个 rAF 记 `currentTime` 与 `pending`。从创建那一帧往后数：第 1 帧动画被「定起点」（`currentTime` 仍是 0），第 2 帧 `currentTime > 0`，这是 WAAPI 在主线程上的最好成绩，
// 所以判据是 `currentTime > 0` 最晚出现在创建之后的第 2 帧。官方的变换在调度那一帧的 `Update` 里就从 0 起步（`Toolbar.cs:287-298`、`ButtonSystem.cs:498`）。
// 冷 / 暖分档同上（192）：冷档（新浏览器第一次）里 GPU 程序编译会让头几帧变成长帧，只记读数；暖档断言。
test.describe('1280×720 工具栏首次出现的起步', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('主菜单点 logo：工具栏位移动画创建后 2 帧内 currentTime > 0（暖档断言，冷档记读数）', async ({}, testInfo) => {
    testInfo.setTimeout(180_000)
    const use = testInfo.project.use
    let storageState: unknown
    await parallaxOffAtBoot({ baseURL: use.baseURL }, async (state) => {
      storageState = state
    })
    const browser = await chromium.launch({ ...(use.launchOptions ?? {}), channel: use.channel, headless: use.headless ?? true })
    try {
      for (const tier of ['cold', 'warm'] as const) {
        const ctx = await browser.newContext({ baseURL: use.baseURL, storageState: storageState as never, viewport: { width: 1280, height: 720 } })
        try {
          const page = await ctx.newPage()
          const errors = collectPageErrors(page)
          await gotoMainMenuInitial(page)
          await page.mouse.move(5, 5)
          await waitForLogoSettled(page)
          await page.waitForTimeout(800)
          await page.evaluate(() => {
            const w = window as unknown as { __owSlide: { created: number | null; frames: { now: number; ct: number | null; pending: boolean }[]; anim: Animation | null; stop: boolean } }
            const state: typeof w.__owSlide = { created: null, frames: [], anim: null, stop: false }
            w.__owSlide = state
            const orig = Element.prototype.animate
            Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
              const a = orig.call(this, keyframes, options)
              if (state.anim === null && this.getAttribute('data-testid') === 'toolbar' && Array.isArray(keyframes) && keyframes.some((k) => 'translate' in k)) {
                state.anim = a
                state.created = Number(document.timeline.currentTime)
              }
              return a
            }
            const frame = (now: number): void => {
              if (state.stop) return
              const a = state.anim
              state.frames.push({ now, ct: a === null ? null : typeof a.currentTime === 'number' ? a.currentTime : Number(a.currentTime), pending: a?.pending ?? false })
              requestAnimationFrame(frame)
            }
            requestAnimationFrame(frame)
          })
          await page.getByTestId('menu-logo').click()
          await page.mouse.move(5, 5)
          await page.waitForTimeout(1100)
          const r = await page.evaluate(() => {
            const s = (window as unknown as { __owSlide: { created: number | null; frames: { now: number; ct: number | null; pending: boolean }[]; stop: boolean } }).__owSlide
            s.stop = true
            return { created: s.created, frames: s.frames }
          })
          expect(r.created, `${tier}：工具栏位移动画有创建`).not.toBeNull()
          const after = r.frames.filter((f) => f.now > r.created!)
          const idx = after.findIndex((f) => f.ct !== null && f.ct > 0 && !f.pending)
          const framesToStart = idx < 0 ? Infinity : idx + 1
          const startMs = idx < 0 ? null : after[idx]!.now - r.created!
          const stats = frameStats(r.frames.map((f) => f.now))
          await saveReading(testInfo, `131-first-show-start-${tier}`, { tier, created: r.created, framesToStart, startMs, firstFrames: after.slice(0, 8), stats })
          testInfo.annotations.push({ type: `131-first-show-${tier}`, description: JSON.stringify({ framesToStart, startMs, p50: stats.p50, max: stats.max }) })
          expect(errors, `${tier} 页面错误`).toEqual([])
          if (tier === 'warm') expect(framesToStart, `暖档：创建后第 ${framesToStart} 帧 currentTime 才 > 0（${startMs} ms），应 ≤ 2`).toBeLessThanOrEqual(2)
        } finally {
          await ctx.close()
        }
      }
    } finally {
      await browser.close()
    }
  })
})
