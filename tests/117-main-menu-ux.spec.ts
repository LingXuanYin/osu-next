// 117：主菜单的 UI/UX 自查条目（`.scratch/rebuild/audit-2026-11-16/findings.md` A-02、A-09、A-14）。
//
// 期望值都从官方源码（pinned-b11b274d）与 osu-framework 缓动的闭式来，不调用产品的实现：
//   OutElastic / Out / OutQuint 见下面的闭式（framework `DefaultEasingFunction.cs`）。
// 动效的逐帧采样（rAF，performance.now）与帧间隔写进 `OW_ARTIFACT_DIR`（远端 队列 拉回）或本用例的输出目录。
// 时钟：共享 logo 与主菜单的进场 / 退场读可冻结的 `__owHandoffClock`（`tests/helpers/sharedLogo05e.ts`）。
import { expect, type Browser, type Page, type TestInfo } from '@playwright/test'
import { assertSeedReadable, test } from './helpers/seededTest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { firstRunDismissedStorage, parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { OSU_WEBSITE_URL, PROJECT_URL, SITE_URL, UPSTREAM_OSU_REPO_URL } from '../src/settings/projectLinks.ts'
import { installHandoffClock, readLogoFrame, settleFrames } from './helpers/sharedLogo05e'

test.setTimeout(120_000)
test.use({ storageState: parallaxOffAtBoot })

const ELASTIC_K = (2 * Math.PI) / 0.3
const outElastic = (p: number): number => 2 ** (-10 * p) * Math.sin((p - 0.075) * ELASTIC_K) + 1 - 2 ** -10 * Math.sin(0.925 * ELASTIC_K) * p

function artifact(info: TestInfo, name: string, data: unknown): void {
  const dir = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '117') : info.outputPath()
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1))
}

/** 帧间隔统计（p50 / p95 / 最大，> 25 ms 的帧数）。 */
function frameStats(times: readonly number[]): { frames: number; p50: number; p95: number; max: number; over25: number } {
  const d = times.slice(1).map((t, i) => t - times[i]!).sort((a, b) => a - b)
  const q = (k: number): number => d[Math.min(d.length - 1, Math.floor(k * d.length))] ?? 0
  return { frames: d.length, p50: q(0.5), p95: q(0.95), max: d[d.length - 1] ?? 0, over25: d.filter((x) => x > 25).length }
}

async function gotoMenuInitial(page: Page): Promise<void> {
  await installHandoffClock(page)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await page.mouse.move(5, 5)
  await expect.poll(async () => (await readLogoFrame(page)).alpha, { timeout: 5_000 }).toBeGreaterThan(0.999)
  await page.waitForSelector('[data-testid="game-wide-flash"]', { state: 'detached', timeout: 5_000 })
}

interface MotionReading {
  hoverScale: number
  bounceScale: number
  dragX: number
  dragY: number
  amplitudeScale: number
  beatScale: number
  trianglesVelocity: number
}

/** 逐帧采样 `__owLogoMotion()` 与时间戳，持续 `ms`。 */
async function sampleMotion(page: Page, ms: number): Promise<{ t: number; m: MotionReading; w: number }[]> {
  return page.evaluate(
    (dur) =>
      new Promise<{ t: number; m: MotionReading; w: number }[]>((resolve) => {
        const out: { t: number; m: MotionReading; w: number }[] = []
        const read = (window as unknown as { __owLogoMotion?: () => MotionReading }).__owLogoMotion
        const visual = document.querySelector('[data-testid="menu-logo-visual"]')
        const t0 = performance.now()
        const tick = (): void => {
          const t = performance.now()
          out.push({ t, m: read ? read() : ({} as MotionReading), w: visual?.getBoundingClientRect().width ?? NaN })
          if (t - t0 < dur) requestAnimationFrame(tick)
          else resolve(out)
        }
        requestAnimationFrame(tick)
      }),
    ms,
  )
}

test('A-02：悬停 500 ms OutElastic 放大到 1.1；按住 1000 ms Out 缩到 0.9；拖动按 len^0.6 跟手，松开 800 ms OutElastic 回原处', { tag: '@gpu' }, async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  const ball = (await page.getByTestId('menu-logo').boundingBox())!
  const cx = ball.x + ball.width / 2
  const cy = ball.y + ball.height / 2
  const restW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width

  // 悬停：逐帧采样 700 ms，与 OutElastic 闭式比对。
  // 零点取指针进入球的那一刻（页内 `pointerenter` 监听记的 performance.now()，与产品处理同一事件时读的时钟同源）。
  await page.evaluate(() => {
    const w = window as unknown as { __enterT: number | null }
    w.__enterT = null
    document.querySelector('[data-testid="menu-logo"]')!.addEventListener('pointerenter', () => (w.__enterT ??= performance.now()))
  })
  await page.mouse.move(cx, cy)
  const hover = await sampleMotion(page, 700)
  const hoverStart = await page.evaluate(() => (window as unknown as { __enterT: number }).__enterT)
  const hoverErr = hover.map((s) => Math.abs(s.m.hoverScale - (1 + 0.1 * outElastic(Math.min(1, Math.max(0, (s.t - hoverStart) / 500)))))).filter((x) => Number.isFinite(x))
  const hoveredW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width
  // 按住：1000 ms。
  await page.mouse.down()
  await page.waitForTimeout(1100)
  const pressed = await page.evaluate(() => (window as unknown as { __owLogoMotion: () => MotionReading }).__owLogoMotion())
  const pressedW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width
  // 拖动：按住往右下 300 / 80 px。134：球径 432.4 个屏幕单位以后，原来的 150 / 40 px 松开时仍在球上，而 logo 的拖动不挡点击
  // （`OsuLogo.cs:436` `DragBlocksClick => false`，framework `MouseButtonEventManager.cs:130`）⇒ 会点到 logo、展开菜单；拖到球外再松开才是「只拖不点」。
  const DRAG_X = 300
  const DRAG_Y = 80
  await page.mouse.move(cx + DRAG_X, cy + DRAG_Y, { steps: 6 })
  await settleFrames(page, 3)
  const dragged = (await page.getByTestId('menu-logo-visual').boundingBox())!
  const draggedMotion = await page.evaluate(() => (window as unknown as { __owLogoMotion: () => MotionReading }).__owLogoMotion())
  await page.mouse.up()
  await page.waitForTimeout(1000)
  const back = (await page.getByTestId('menu-logo-visual').boundingBox())!
  artifact(info, 'A02-logo-interaction.json', { restW, hoveredW, pressedW, pressed, dragged, draggedMotion, back, hover, hoverStats: frameStats(hover.map((s) => s.t)), hoverMaxErr: Math.max(...hoverErr) })

  // 节拍与振幅会让球在 ±1% 里起伏（静息 60 BPM），宽度比较留 1.5%。
  expect(hoveredW / restW, `悬停后宽度比 ${hoveredW / restW}`).toBeGreaterThan(1.1 * 0.985)
  expect(Math.max(...hoverErr), '悬停缩放与 OutElastic 闭式的最大偏差（采样时刻与产品时钟同为 performance.now，偏差来自一帧以内的时刻差）').toBeLessThan(0.03)
  expect(Math.abs(pressed.bounceScale - 0.9), `按住 1.1 s 后的按下缩放 ${pressed.bounceScale}`).toBeLessThan(1e-3)
  expect(pressedW / hoveredW, `按下后宽度比 ${pressedW / hoveredW}`).toBeLessThan(0.9 * 1.015)
  // 拖动：屏幕 (DRAG_X, DRAG_Y)，logo 本地单位 = 球径 / 432.4，位移 = 悬停 × 单位 × (len/单位)^0.6 的方向分量。
  const unitPx = ball.width / (460 * 0.94)
  const len = Math.hypot(DRAG_X, DRAG_Y) / unitPx
  const wantPx = draggedMotion.hoverScale * unitPx * len ** 0.6
  const gotPx = Math.hypot(dragged.x + dragged.width / 2 - cx, dragged.y + dragged.height / 2 - cy)
  expect(Math.abs(gotPx - wantPx), `拖动位移 ${gotPx} px，应为 ${wantPx} px`).toBeLessThan(1.5)
  expect(Math.hypot(back.x + back.width / 2 - cx, back.y + back.height / 2 - cy), '松开 1 s 后回到原处').toBeLessThan(1)
  expect(errors).toEqual([])
})

test('A-09 / A-14：球随节拍「快压慢弹」（60 ms 压到 1 − 0.02·adj，再两拍 OutQuint 回弹）；球面有 12 个 TrianglesV2 三角，拍上提速', { tag: '@gpu' }, async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  // 静息：没有曲目，60 BPM 默认拍（`BeatSyncedContainer` 的 idle 拍），amp = 0.4 ⇒ 最低 0.992。
  const samples = await sampleMotion(page, 2300)
  const ballW = samples.map((s) => s.w)
  const beat = samples.map((s) => s.m.beatScale)
  const minBeat = Math.min(...beat)
  // 快压慢弹：从最近的 1 走到最低点用时约 60 ms，从最低点回弹 90% 用时远长于它（OutQuint 两拍：1 − 0.1^0.2 = 0.37 × 2000 ≈ 740 ms）。
  // 取第一个波谷的局部最低点（不取全局最低：各拍波谷随采样相位差几个万分之一，全局最低若落在窗口末尾那一拍，回弹会被窗口截断）。
  let iMin = beat.findIndex((v) => v < 1 - 0.5 * (1 - minBeat))
  while (iMin < beat.length - 1 && beat[iMin + 1]! < beat[iMin]!) iMin++
  let iStart = iMin
  while (iStart > 0 && beat[iStart - 1]! > beat[iStart]! + 1e-6) iStart--
  let iBack = iMin
  while (iBack < beat.length - 1 && beat[iBack]! < 1 - 0.1 * (1 - minBeat)) iBack++
  const attackMs = samples[iMin]!.t - samples[iStart]!.t
  const releaseMs = samples[iBack]!.t - samples[iMin]!.t
  const tri = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="menu-logo-ball"] [data-triangles]') as HTMLElement | null
    if (!host) return null
    return { count: Number(host.dataset.count), thickness: host.dataset.thickness, scaleAdjust: host.dataset.scaleAdjust, rates: host.getAnimations({ subtree: true }).map((a) => a.playbackRate) }
  })
  const velocities = samples.map((s) => s.m.trianglesVelocity)
  artifact(info, 'A09-beat.json', { minBeat, attackMs, releaseMs, ballW, beat, velocities, tri, stats: frameStats(samples.map((s) => s.t)) })
  expect(Math.max(...ballW) / Math.min(...ballW), '球的屏幕宽度随拍变化（此前是空层在缩放，球恒定）').toBeGreaterThan(1.004)
  expect(Math.abs(minBeat - 0.992), `最低点 ${minBeat}`).toBeLessThan(0.002)
  expect(attackMs, `压缩用时 ${attackMs} ms`).toBeLessThan(120)
  expect(releaseMs, `回弹用时 ${releaseMs} ms`).toBeGreaterThan(300)
  expect(tri, '球里有三角纹').not.toBeNull()
  expect(tri!.count).toBe(12)
  expect(tri!.thickness).toBe('0.009')
  expect(tri!.scaleAdjust).toBe('3')
  // 没有曲目时 Damp 底数 0.9（每毫秒），提速在一帧之内就落回大半：只要求拍上看得到高出静息速度 0.5。
  expect(Math.max(...velocities), '拍上提速（+0.4×3，随即快速回落）').toBeGreaterThan(0.52)
  expect(new Set(tri!.rates.map((r) => r.toFixed(3))).size, '三角的动画速度跟着 Velocity（所有三角同一个值）').toBe(1)
  expect(errors).toEqual([])
})

// ---- #153：主菜单首屏的归属块（`MenuUnofficialNotice.svelte`）与第三方部署提示 ----
// LICENSE 第 2、3 节：四条规范地址原样显示、可直接点击，首屏第一眼可见，不被遮挡、不靠滚动、不用 CSS 藏起来；非官方域名上另有第三方部署提示。
// 地址取产品常量（`src/settings/projectLinks.ts`）；常量逐字等于 LICENSE 原文由它的单测钉住，这里只查界面是否原样用了它们。

const CANONICAL_URLS = [SITE_URL, PROJECT_URL, UPSTREAM_OSU_REPO_URL, OSU_WEBSITE_URL]
const OFFICIAL_SITE = SITE_URL
const ATTRIBUTION_LANGS = ['en', 'zh', 'ja', 'ko'] as const

interface Box {
  x: number
  y: number
  r: number
  b: number
}

const overlaps = (a: Box, b: Box): boolean => a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b

/** 主菜单上要互不相交的几样东西的矩形，与归属块自身的可读性读数（全部在页内读）。 */
async function readAttribution(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null): Box | null => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, r: b.right, b: b.bottom } : null
    }
    const notice = document.querySelector('[data-testid="menu-unofficial-notice"]')
    const buttons = [...document.querySelectorAll('[data-testid^="menu-button-"]')].map((el) => box(el)).filter((b): b is Box => b !== null)
    // 透明度：从每条链接一路乘到根（平时没有退场变量，整条链都应是 1）。
    const chainOpacity = (el: Element): number => {
      let a = 1
      for (let e: Element | null = el; e; e = e.parentElement) a *= Number(getComputedStyle(e).opacity)
      return a
    }
    const links = [...document.querySelectorAll('[data-testid="menu-attribution-link"]')].map((a) => ({
      href: a.getAttribute('href'),
      text: a.textContent,
      box: box(a),
      opacity: chainOpacity(a),
      visibility: getComputedStyle(a).visibility,
      underline: getComputedStyle(a).textDecorationLine,
      color: getComputedStyle(a).color,
    }))
    const attribution = document.querySelector('.mm-attribution')
    const third = document.querySelector('[data-testid="menu-third-party-notice"]')
    const thirdLink = document.querySelector('[data-testid="menu-third-party-link"]')
    return {
      notice: box(notice),
      third: box(third),
      thirdLink: thirdLink ? { href: thirdLink.getAttribute('href'), text: thirdLink.textContent, box: box(thirdLink), opacity: chainOpacity(thirdLink), color: getComputedStyle(thirdLink).color } : null,
      thirdBg: third ? getComputedStyle(third).backgroundColor : null,
      thirdText: third ? getComputedStyle(third).color : null,
      disclaimer: document.querySelector('[data-testid="menu-unofficial-disclaimer"]')?.textContent ?? null,
      textColor: attribution ? getComputedStyle(attribution).color : null,
      bg: attribution ? getComputedStyle(attribution).backgroundColor : null,
      links,
      tip: box(document.querySelector('[data-testid="menu-tip"]')),
      fps: box(document.querySelector('[data-testid="fps-meter"]')),
      toolbar: box(document.querySelector('[data-testid="toolbar"]')),
      logo: box(document.querySelector('[data-testid="menu-logo"]')),
      buttons,
      viewport: { w: innerWidth, h: innerHeight },
      scroll: { w: document.scrollingElement!.scrollWidth, h: document.scrollingElement!.scrollHeight },
    }
  })
}

/** CSS 颜色（`rgb()` / `rgba()` / `color(srgb …)`）→ [r, g, b, a]，r/g/b 取 0–1。 */
function parseColor(css: string): [number, number, number, number] {
  const srgb = /color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)/.exec(css)
  if (srgb) return [Number(srgb[1]), Number(srgb[2]), Number(srgb[3]), srgb[4] === undefined ? 1 : Number(srgb[4])]
  const rgb = /rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:[,/] ?([\d.]+))?\)/.exec(css)
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255, rgb[4] === undefined ? 1 : Number(rgb[4])]
  throw new Error(`读不懂的颜色：${css}`)
}

/** WCAG 2.x 对比度；背景带 alpha 时先叠在纯白上（浅色字的最坏情形：皮肤或谱面背景可以是任意图）。 */
function contrastOnWhite(fg: string, bg: string): number {
  const [br, bg_, bb, ba] = parseColor(bg)
  const over = (c: number): number => c * ba + 1 * (1 - ba)
  const lum = ([r, g, b]: number[]): number => {
    const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!)
  }
  const lf = lum(parseColor(fg).slice(0, 3))
  const lb = lum([over(br), over(bg_), over(bb)])
  return (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05)
}

/** 等到几样东西的矩形连续两次读数相同（进场、提示卡弹出、按钮展开都走完）。 */
async function settledAttribution(page: Page): Promise<Awaited<ReturnType<typeof readAttribution>>> {
  let prev = ''
  let last: Awaited<ReturnType<typeof readAttribution>> | null = null
  await expect
    .poll(
      async () => {
        last = await readAttribution(page)
        const key = JSON.stringify([last.notice, last.third, last.tip, last.logo, last.buttons])
        const same = key === prev && last.notice !== null && last.tip !== null
        prev = key
        return same
      },
      { message: '归属块、提示卡、logo、按钮的矩形稳定下来', timeout: 15_000, intervals: [300] },
    )
    .toBe(true)
  return last!
}

/** 归属块在这一刻的全部断言：四条链接原样、可读、不被裁切、不与提示卡 / FPS / 工具栏 / 按钮 / logo 相交、不需要滚动。 */
function expectAttributionClean(r: Awaited<ReturnType<typeof readAttribution>>, where: string): void {
  expect(r.links.map((l) => l.href), `${where}：四条链接的 href`).toEqual(CANONICAL_URLS)
  expect(r.links.map((l) => l.text), `${where}：四条链接的可见文字就是地址原文`).toEqual(CANONICAL_URLS)
  expect(r.disclaimer, `${where}：免责句`).toMatch(/ppy Pty Ltd/)
  const notice = r.notice!
  expect(notice, `${where}：归属块在`).not.toBeNull()
  for (const l of r.links) {
    expect(l.box, `${where}：${l.href} 有尺寸`).not.toBeNull()
    expect(l.opacity, `${where}：${l.href} 不透明（整条祖先链）`).toBe(1)
    expect(l.visibility).toBe('visible')
    expect(l.underline, `${where}：${l.href} 有下划线`).toContain('underline')
    expect(l.box!.x >= notice.x - 0.5 && l.box!.r <= notice.r + 0.5 && l.box!.y >= notice.y - 0.5 && l.box!.b <= notice.b + 0.5, `${where}：${l.href} 没有溢出归属块`).toBe(true)
    expect(contrastOnWhite(l.color, r.bg!), `${where}：链接色对底色（底叠在纯白上）`).toBeGreaterThanOrEqual(4.5)
  }
  expect(contrastOnWhite(r.textColor!, r.bg!), `${where}：正文对底色（底叠在纯白上）`).toBeGreaterThanOrEqual(4.5)
  expect(notice.x >= 0 && notice.y >= 0 && notice.r <= r.viewport.w && notice.b <= r.viewport.h, `${where}：归属块整块在视口里 ${JSON.stringify(notice)}`).toBe(true)
  expect(r.scroll, `${where}：页面不需要滚动`).toEqual(r.viewport)
  const others: [string, Box | null][] = [
    ['提示卡', r.tip],
    ['FPS 计数器', r.fps],
    ['工具栏', r.toolbar],
    ['logo', r.logo],
    ...r.buttons.map((b, i): [string, Box] => [`主菜单按钮 ${i}`, b]),
  ]
  for (const [name, other] of others) {
    if (other) expect(overlaps(notice, other), `${where}：归属块 ${JSON.stringify(notice)} 与${name} ${JSON.stringify(other)} 相交`).toBe(false)
  }
}

async function openMenuOn(browser: Browser, origin: string, lang: string, viewport: { width: number; height: number }, baseURL: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const state = firstRunDismissedStorage(origin, {
    [SETTINGS_SCHEMA.language.key]: lang,
    [SETTINGS_SCHEMA.fpsMeterEnabled.key]: true,
    [SETTINGS_SCHEMA.menuParallaxScale.key]: 0,
  })
  const context = await browser.newContext({ viewport, storageState: state })
  await assertSeedReadable(context, state)
  const page = await context.newPage()
  if (origin !== new URL(baseURL).origin) {
    // 假主机：请求原样转给本地 preview（路径与查询不变），页面的 `location.hostname` 仍是假主机。产品代码里没有任何开关参与。
    await page.route(`${origin}/**`, async (route) => {
      const u = new URL(route.request().url())
      await route.fulfill({ response: await route.fetch({ url: new URL(u.pathname + u.search, baseURL).href }) })
    })
  }
  await page.goto(`${origin}/`)
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await page.mouse.move(viewport.width * 0.85, viewport.height * 0.3)
  await expect(page.getByTestId('menu-tip')).toBeVisible({ timeout: 15_000 })
  return { page, close: () => context.close() }
}

test('#153：本地域名下，主菜单首屏有四条规范地址的归属块；1280×720 与 1920×1080、四种语言下都不与提示卡 / FPS / 工具栏 / 按钮 / logo 相交、不裁切、不滚动、正文与链接对比度 ≥ 4.5；没有第三方部署提示', async ({ browser, baseURL }) => {
  test.setTimeout(240_000)
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
    for (const lang of ATTRIBUTION_LANGS) {
      const where = `${lang} ${viewport.width}×${viewport.height}`
      const { page, close } = await openMenuOn(browser, new URL(baseURL!).origin, lang, viewport, baseURL!)
      const errors = collectPageErrors(page)
      const initial = await settledAttribution(page)
      expectAttributionClean(initial, `${where} Initial`)
      expect(initial.third, `${where}：本地域名下没有第三方部署提示`).toBeNull()
      // TopLevel：按钮行展开、工具栏滑入之后仍不相交。
      await page.getByTestId('menu-logo').click()
      await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
      const top = await settledAttribution(page)
      expect(top.buttons.length, `${where}：TopLevel 有按钮`).toBeGreaterThan(0)
      expectAttributionClean(top, `${where} TopLevel`)
      expect(errors).toEqual([])
      await close()
    }
  }
})

test('#153：第三方域名下主菜单首屏有第三方部署提示（导流到官网，可见文字是地址原文），不遮挡提示卡 / 按钮 / FPS；官方域名下没有', async ({ browser, baseURL }) => {
  test.setTimeout(240_000)
  for (const [origin, thirdParty] of [
    ['https://thirdparty.test', true],
    [new URL(SITE_URL).origin, false],
    ['https://lingxuanyin.github.io', false],
  ] as const) {
    for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
      for (const lang of thirdParty ? ATTRIBUTION_LANGS : (['zh'] as const)) {
        const where = `${origin} ${lang} ${viewport.width}×${viewport.height}`
        const { page, close } = await openMenuOn(browser, origin, lang, viewport, baseURL!)
        expect(await page.evaluate(() => location.hostname), `${where}：页面就在这个主机上`).toBe(new URL(origin).hostname)
        const initial = await settledAttribution(page)
        expectAttributionClean(initial, where)
        if (!thirdParty) {
          expect(initial.third, `${where}：官方域名下没有第三方部署提示`).toBeNull()
          await close()
          continue
        }
        expect(initial.third, `${where}：第三方部署提示在`).not.toBeNull()
        expect(initial.thirdLink!.href).toBe(OFFICIAL_SITE)
        expect(initial.thirdLink!.text).toBe(OFFICIAL_SITE)
        expect(initial.thirdLink!.opacity).toBe(1)
        expect(contrastOnWhite(initial.thirdText!, initial.thirdBg!), `${where}：提示正文对底色`).toBeGreaterThanOrEqual(4.5)
        expect(contrastOnWhite(initial.thirdLink!.color, initial.thirdBg!), `${where}：提示里的链接对底色`).toBeGreaterThanOrEqual(4.5)
        await page.getByTestId('menu-logo').click()
        await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
        const top = await settledAttribution(page)
        expectAttributionClean(top, `${where} TopLevel`)
        for (const [name, other] of [['提示卡', top.tip], ['FPS 计数器', top.fps], ['logo', top.logo], ...top.buttons.map((b, i) => [`按钮 ${i}`, b] as const)] as const) {
          if (other) expect(overlaps(top.third!, other), `${where}：第三方提示 ${JSON.stringify(top.third)} 与${name} ${JSON.stringify(other)} 相交`).toBe(false)
        }
        await close()
      }
    }
  }
})
