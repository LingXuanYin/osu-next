// 140：流畅度第三轮（124 交回的未完成项）。
//
//   A  C-06 剩余：过渡屏左列提示卡与右栏的滑入、淡入是合成器动画——主线程被长任务占住期间，屏幕上的卡片照样在走（CDP 截屏流逐帧量卡片右缘）。
//      官方在后台线程装配 Player（`PlayerLoader.cs:549-564` `LoadComponentAsync`），装配期间过渡屏动画不受影响；浏览器里最接近的就是合成器动画（leader 2026-11-17 裁定）。
//   A2 卡片与右栏的逐帧位置仍是官方曲线：750 ms 起 500 ms OutQuint 横移（`PlayerLoader.cs:622-629`），rAF 逐帧读计算样式。
//   B  设置页预挂载不在主菜单期间留下 ≥ 100 ms 的长任务（124 的空闲预挂载在远端是一整段 288 ms）。
//   C  片头开场（冷启动浏览器）不掉大帧：虚线环着色器的首次编译挪到片头挂载之前（126 交回的那一下，落在 el 300–450）。
//
// 采样写进 `OW_ARTIFACT_DIR`（远端 队列 跑完拉回 `<gate-dir>/<标签>-art/`）。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, chromium, type Page } from '@playwright/test'
import { gotoMainMenuInitial, gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { decodePng } from './helpers/pngTools'

const ART = process.env.OW_ARTIFACT_DIR

function artifact(name: string, data: unknown): void {
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, name), JSON.stringify(data, null, 1))
}

/** 带癫痫提示卡的谱面（`EpilepsyWarning: 1`，官方 `PlayerLoader.cs:310-313`）：过渡屏左列有一张卡。 */
function epilepsyOsz(): Buffer {
  const osu = buildMenuTestOsu({ setId: 1400001, version: 'Cards', previewTimeMs: 1000, lastObjectTimeMs: 1500, title: '140 Cards' })
    .replace('[General]\n', '[General]\nEpilepsyWarning: 1\n')
    .replace(/\[HitObjects\][\s\S]*$/, '[HitObjects]\n256,192,1500,1,0,0:0:0:0:\n256,192,7000,1,0,0:0:0:0:\n')
  return buildMenuTestOsz({ 'cards.osu': osu }, toneWav(10))
}

async function toLoaderReady(page: Page): Promise<void> {
  useRealLoaderClock(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([{ name: 'cards.osz', mimeType: 'application/octet-stream', buffer: epilepsyOsz() }])
  await expect(page.getByTestId('beatmap-set').or(page.getByTestId('beatmap-row')).first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500)
}

/** 官方 OutQuint（`DefaultEasingFunction.cs`）：1 − (1 − x)^5。 */
function outQuint(x: number): number {
  const c = Math.min(1, Math.max(0, x))
  return 1 - (1 - c) ** 5
}

/** 首次进场的左列横移（列宽倍数）：750 ms 之前 −1，之后 500 ms OutQuint 到 0（`PlayerLoader.cs:375,622-629`）。 */
function cardOffsetAt(tMs: number): number {
  return -1 + outQuint((tMs - 750) / 500)
}

test.describe('140 流畅度第三轮', () => {
  test('A C-06 主线程被 350 ms 长任务占住期间，过渡屏左列提示卡仍在滑入（屏幕上的位置逐帧在变，不停住再一下跳到位）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await toLoaderReady(page)
    // 卡片涂成品红，截屏流里好认；只改颜色，不碰位置、透明度与动画。
    await page.addStyleTag({ content: '.loader-card { background: rgb(255, 0, 255) !important; box-shadow: none !important; }' })
    // 卡片刚开始滑（过渡屏时钟 780 ms）时，在 rAF 回调里忙等 350 ms：模拟过渡屏帧回调里挂游玩屏组件那一段（124 报告：远端 282 ms + 188 ms）。
    await page.evaluate(() => {
      const w = window as unknown as { __stall140: { start: number; end: number } | null }
      w.__stall140 = null
      const loop = (): void => {
        const root = document.querySelector<HTMLElement>('[data-loader-t]')
        if (root && Number(root.dataset.loaderT) >= 780 && w.__stall140 === null) {
          const start = performance.timeOrigin + performance.now()
          while (performance.timeOrigin + performance.now() - start < 350) {
            // 忙等
          }
          w.__stall140 = { start, end: performance.timeOrigin + performance.now() }
          return
        }
        requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    const cdp = await page.context().newCDPSession(page)
    const shots: { ts: number; data: string }[] = []
    cdp.on('Page.screencastFrame', (f) => {
      shots.push({ ts: f.metadata.timestamp! * 1000, data: f.data })
      void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    })
    await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 640, maxHeight: 360, everyNthFrame: 1 })
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('loader-card-epilepsy')).toBeVisible({ timeout: 10_000 })
    await expect.poll(() => page.evaluate(() => (window as unknown as { __stall140: unknown }).__stall140 !== null), { timeout: 15_000 }).toBe(true)
    await page.waitForTimeout(800)
    await cdp.send('Page.stopScreencast')
    const stall = await page.evaluate(() => (window as unknown as { __stall140: { start: number; end: number } }).__stall140)

    // 每帧：左上四分之一里品红像素的最右 x（卡片右缘，截屏流像素）。透明度太低认不出时记 null。
    const frames = shots.map((s) => {
      const png = decodePng(Buffer.from(s.data, 'base64'))
      let right: number | null = null
      for (let y = 0; y < png.height / 2; y += 2) {
        for (let x = Math.floor(png.width / 2); x >= 0; x--) {
          const [r, g, b] = png.getPixel(x, y)
          // 品红：红蓝相当、绿很低（主题紫的红明显低于蓝，不会被认成卡片）。
          if (r - g > 60 && b - g > 60 && Math.abs(r - b) < 25) {
            if (right === null || x > right) right = x
            break
          }
        }
      }
      return { t: Math.round(s.ts - stall.start), right }
    })
    const during = frames.filter((f) => f.t >= 0 && f.t <= stall.end - stall.start)
    const positions = [...new Set(during.flatMap((f) => (f.right === null ? [] : [f.right])))]
    artifact('A-compositor-slide.json', { stall: { dur: stall.end - stall.start }, frames })
    // 长任务正中的那一帧原图，留作肉眼核对。
    const mid = shots.find((s) => s.ts - stall.start >= (stall.end - stall.start) / 2)
    if (ART && mid) fs.writeFileSync(path.join(ART, 'A-stall-mid.png'), Buffer.from(mid.data, 'base64'))
    // 主线程卡住的 350 ms 里，屏幕上的卡片右缘至少换过 3 个位置，且一直往右（OutQuint 横移单调）。
    expect(positions.length, `长任务期间截屏流里卡片右缘出现过的位置：${JSON.stringify(during)}`).toBeGreaterThanOrEqual(3)
    const seen = during.flatMap((f) => (f.right === null ? [] : [f.right]))
    expect(
      seen.every((x, i) => i === 0 || x >= seen[i - 1]! - 1),
      `卡片右缘单调右移：${JSON.stringify(seen)}`,
    ).toBe(true)
    expect(errors).toEqual([])
  })

  test('A2 C-06 左列与右栏逐帧仍是官方曲线：750 ms 起 500 ms OutQuint 横移（rAF 逐帧读计算样式）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await toLoaderReady(page)
    await page.evaluate(() => {
      const w = window as unknown as { __curve140: { lt: number; card: number; side: number; late: number }[]; __curve140stop: boolean }
      w.__curve140 = []
      w.__curve140stop = false
      const tx = (el: HTMLElement): number => {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform)
        return m.m41 / el.offsetWidth
      }
      const loop = (ts: number): void => {
        const root = document.querySelector<HTMLElement>('[data-loader-t]')
        const cards = document.querySelector<HTMLElement>('[data-testid="loader-cards"]')
        const side = document.querySelector<HTMLElement>('[data-testid="loader-side"]')
        // `late`：这次读样式比本帧起点晚了多少（同一帧里过渡屏自己的回调可能先占住主线程几百毫秒，比如挂游玩屏；合成器动画在这段时间里照走）。
        if (root && cards && side) w.__curve140.push({ lt: Number(root.dataset.loaderT), card: tx(cards), side: tx(side), late: performance.now() - ts })
        if (!w.__curve140stop) requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    await page.keyboard.press('Control+Enter')
    await expect.poll(() => page.evaluate(() => (window as unknown as { __curve140: { lt: number }[] }).__curve140.some((f) => f.lt > 1400)), { timeout: 15_000 }).toBe(true)
    const samples = await page.evaluate(() => {
      const w = window as unknown as { __curve140: { lt: number; card: number; side: number; late: number }[]; __curve140stop: boolean }
      w.__curve140stop = true
      return w.__curve140.filter((f) => f.lt <= 1400)
    })
    artifact('A2-curve.json', samples)
    // 主线程装配游玩屏期间 rAF 本来就停（合成器动画照走，那是 A 量的），这里只要求滑入段里有采样可比。
    expect(samples.filter((s) => s.lt > 750 && s.lt < 1250).length, '滑入期间的采样帧').toBeGreaterThanOrEqual(2)
    for (const s of samples) {
      // `data-loader-t` 是过渡屏在本帧起点附近读的时钟；读计算样式时动画取的是读的那一刻（合成器动画不等主线程），
      // 所以允许落在 [lt − 40, lt + late + 5] 这段时刻的曲线值之间（`late` = 读样式时距本帧起点多久）。
      const lo = cardOffsetAt(s.lt - 40) - 0.01
      const hi = cardOffsetAt(s.lt + s.late + 5) + 0.01
      expect(s.card, `左列横移 @${s.lt}（官方 OutQuint 在 ${lo.toFixed(3)}..${hi.toFixed(3)}）`).toBeGreaterThanOrEqual(lo)
      expect(s.card, `左列横移 @${s.lt}`).toBeLessThanOrEqual(hi)
      // 右栏与左列镜像（`:376,626`）。
      expect(s.side, `右栏横移 @${s.lt}`).toBeGreaterThanOrEqual(-hi)
      expect(s.side, `右栏横移 @${s.lt}`).toBeLessThanOrEqual(-lo)
    }
    expect(errors).toEqual([])
  })

  test('B 主菜单出现之后（含设置页空闲预挂载）主线程没有 ≥ 100 ms 的长任务；设置页照样预挂上', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(() => {
      const w = window as unknown as { __lt140: { start: number; dur: number }[]; __menuAt140: number | null; __settingsAt140: number | null }
      w.__lt140 = []
      w.__menuAt140 = null
      w.__settingsAt140 = null
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) w.__lt140.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) })
        }).observe({ type: 'longtask', buffered: true })
      } catch {
        // 不支持 longtask：记录为空
      }
      new MutationObserver(() => {
        if (w.__menuAt140 === null && document.querySelector('[data-testid="main-menu"]')) w.__menuAt140 = performance.now()
        if (w.__settingsAt140 === null && document.querySelector('[data-testid="settings-screen"]')) w.__settingsAt140 = performance.now()
        // 诊断：各分区挂上的时刻（分片挂载时逐个出现）。
        const sections = (window as unknown as { __sections140?: Record<string, number> }).__sections140 ?? ((window as unknown as { __sections140: Record<string, number> }).__sections140 = {})
        for (const el of document.querySelectorAll<HTMLElement>('[data-testid="settings-screen"] section[data-section]')) sections[el.dataset.section!] ??= Math.round(performance.now())
      }).observe(document, { subtree: true, childList: true })
    })
    await gotoMainMenuInitial(page)
    await expect(page.locator('[data-testid="settings-screen"]'), '空闲时预挂上').toHaveCount(1, { timeout: 8000 })
    // 分片挂载可能还在跑：再等 2 s，覆盖主菜单出现后的整段空闲。
    await page.waitForTimeout(2000)
    const { tasks, menuAt, settingsAt, sections } = await page.evaluate(() => {
      const w = window as unknown as { __lt140: { start: number; dur: number }[]; __menuAt140: number; __settingsAt140: number; __sections140?: Record<string, number> }
      return { tasks: w.__lt140, menuAt: w.__menuAt140, settingsAt: w.__settingsAt140, sections: w.__sections140 ?? {} }
    })
    const after = tasks.filter((t) => t.start >= menuAt)
    artifact('B-menu-longtasks.json', { menuAt, settingsAt, sections, tasks })
    expect(Math.max(0, ...after.map((t) => t.dur)), `主菜单出现（${Math.round(menuAt)}）之后的长任务：${JSON.stringify(after)}`).toBeLessThan(100)
    expect(errors).toEqual([])
  })

  test('C 冷启动的浏览器里放片头：开场段（片头时钟起步到 600 ms）没有大帧（虚线环着色器在片头挂载之前就已编好）', async () => {
    test.setTimeout(180_000)
    const use = test.info().project.use
    for (let k = 0; k < 2; k++) {
      const browser = await chromium.launch({ ...(use.launchOptions ?? {}), channel: use.channel, headless: use.headless ?? true })
      try {
        const ctx = await browser.newContext({ baseURL: use.baseURL, storageState: use.storageState as never, viewport: { width: 1280, height: 720 } })
        const page = await ctx.newPage()
        const pageErrors: string[] = []
        page.on('pageerror', (e) => pageErrors.push(String(e)))
        // 从片头第一帧起逐帧记（导航前装，不漏开场那几帧）。
        await page.addInitScript(() => {
          const w = window as unknown as { __intro140: { t: number; el: number }[] }
          w.__intro140 = []
          const step = (): void => {
            const st = document.querySelector('[data-testid="intro-screen"]')
            if (st) w.__intro140.push({ t: performance.now(), el: Number(st.getAttribute('data-elapsed')) })
            if (!st && w.__intro140.length > 0) return
            requestAnimationFrame(step)
          }
          requestAnimationFrame(step)
        })
        await page.goto('/')
        await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
        const frames = await page.evaluate(() => (window as unknown as { __intro140: { t: number; el: number }[] }).__intro140)
        const dts = frames.slice(1).map((f, i) => f.t - frames[i]!.t)
        const sorted = [...dts].sort((a, b) => a - b)
        const p50 = sorted[Math.floor(sorted.length / 2)] ?? 0
        const long: [number, number, number][] = []
        for (let i = 1; i < frames.length; i++) {
          const d = frames[i]!.t - frames[i - 1]!.t
          if (d > 25) long.push([Math.round(frames[i - 1]!.el), Math.round(frames[i]!.el), Math.round(d * 10) / 10])
        }
        artifact(`C-intro-cold-run${k}.json`, { p50, max: sorted[sorted.length - 1], long, frames })
        test.info().annotations.push({ type: `cold-run${k}`, description: JSON.stringify({ p50, long }) })
        expect(pageErrors).toEqual([])
        const limit = Math.max(50, 3 * p50)
        // 从片头时钟写出第一个非 0 读数的那一帧起算，到 600 ms。之前那几帧 `data-elapsed` 还是 0：挂载那一段（远端改前改后都是约 250 ms 的一个间隔，
        // 屏幕上是黑底、还没有任何东西——200 ms 之前欢迎字为空），不是这里要量的着色器编译；它单独记在报告里。
        // 改前（126 之后）预热环自己的编译落在 el 283–400（远端 88 ms），正好在「wel」出现之后。
        for (let i = 1; i < frames.length; i++) {
          const a = frames[i - 1]!
          const b = frames[i]!
          if (a.el <= 0) continue
          if (a.el > 600) break
          expect(b.t - a.t, `第 ${k} 轮开场段 el ${Math.round(a.el)}→${Math.round(b.el)} 的帧间隔`).toBeLessThanOrEqual(limit)
        }
      } finally {
        await browser.close()
      }
    }
  })
})
