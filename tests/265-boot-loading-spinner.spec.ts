// 265：启动等待期（片头之前）右下角的加载圈，照官方 `osu.Game/Screens/Loader.cs:75-84`：等待超过 200 ms 就在右下角显示 `LoadingSpinner(withBox: true, inverted: true)`
// （白底 α0.7 的圆角方块、黑色的圈，`LoadingSpinner.cs:59-96`；边长 60、离右下边 40，屏幕单位）。
//
// 难点：247 起冷启动在片头之前要同步链完游玩程序（约 1.7 s，`main.ts`），这段时间主线程被占住，rAF 不来、脚本动画不走。所以这里不从页面里读，
// 用 CDP 屏幕录像（`Page.startScreencast`，合成器出的真实画面）逐帧取右下角那块：片头挂上之前、导航 200 ms 以后的帧里，要看得到加载圈（亮的方块），
// 而且相邻帧之间那块的像素在变（在转）。每条用例自己起新浏览器（冷：程序缓存是空的，等待最长）。
// 只在「第一帧到片头」够长（≥ 700 ms）时判：远端脚本到得慢、第一帧早，次次够长（先红 / 改后都在远端取）；本机脚本瞬到，第一帧常常紧贴片头，不判、只记 `265-judged`。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, chromium, type LaunchOptions } from '@playwright/test'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { decodePng } from './helpers/pngTools'

const W = 1280
const H = 720

interface Shot {
  /** 墙钟毫秒（CDP 帧元数据的 timestamp）。 */
  at: number
  png: Buffer
}

// 两种浏览器：回访（存量预置，带 260 的预编记录，等待里只有 247 的链接）与首访（没有预编记录，等待里还有 260 的启动期预编，leader 裁定由加载圈承接）。
for (const visit of ['回访', '首访'] as const) {
  test(`265（${visit}）：冷启动片头之前，导航 200 ms 以后的画面里右下角有加载圈，而且在转`, async ({}, testInfo) => {
    test.setTimeout(90_000)
    const precompiled = visit === '回访'
    const use = testInfo.project.use as { baseURL?: string; channel?: string; headless?: boolean; launchOptions?: LaunchOptions; locale?: string }
    const lo: LaunchOptions = use.launchOptions ?? {}
    const browser = await chromium.launch({ channel: use.channel, headless: use.headless ?? true, args: lo.args, env: lo.env, ignoreDefaultArgs: lo.ignoreDefaultArgs })
    try {
      const context = await browser.newContext({ baseURL: use.baseURL, viewport: { width: W, height: H }, deviceScaleFactor: 1, locale: use.locale, storageState: firstRunDismissedStorage(new URL(use.baseURL!).origin, {}, { precompiled }) })
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.addInitScript(() => {
        new MutationObserver(() => {
          if (!performance.getEntriesByName('ow265-intro').length && document.querySelector('[data-testid="intro-screen"]')) performance.mark('ow265-intro')
        }).observe(document, { subtree: true, childList: true })
      })
      await page.goto('/', { waitUntil: 'commit' })
      const cdp = await context.newCDPSession(page)
      const shots: Shot[] = []
      cdp.on('Page.screencastFrame', (e) => {
        shots.push({ at: e.metadata.timestamp! * 1000, png: Buffer.from(e.data, 'base64') })
        void cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => undefined)
      })
      await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: W, maxHeight: H })
      await expect(page.getByTestId('intro-screen')).toBeAttached({ timeout: 30_000 })
      await page.waitForTimeout(800)
      await cdp.send('Page.stopScreencast').catch(() => undefined)
      const t = await page.evaluate(() => ({ origin: performance.timeOrigin, intro: performance.getEntriesByName('ow265-intro')[0]?.startTime ?? NaN }))
      const introAt = t.origin + t.intro

      // 加载圈的盒子（官方：边长 60、离右、下边各 40 个屏幕单位；1280×720 时一个单位 = min(1280/1024, 720/768) = 0.9375 px）。取盒子中心那一块。
      const s1 = Math.min(W / 1024, H / 768)
      const cx = W - (40 + 30) * s1
      const cy = H - (40 + 30) * s1
      const half = Math.round(24 * s1)
      const crop = (png: Buffer): number[] => {
        const img = decodePng(png)
        const k = img.width / W
        const out: number[] = []
        for (let y = Math.round((cy - half) * k); y < Math.round((cy + half) * k); y += 2) for (let x = Math.round((cx - half) * k); x < Math.round((cx + half) * k); x += 2) out.push(...img.getPixel(x, y).slice(0, 3))
        return out
      }
      // 「等待」从页面第一次出帧算起（官方 `Loader` 一显示就开始计 200 ms）：第一帧之前浏览器什么都没画，脚本到得快时它取决于浏览器自己起渲染管线
      // （本机刚起的浏览器 0.4–2 s）。第一帧到片头不足 700 ms（200 ms 延时 + 出现动画走到看得清）时，官方的加载圈同样来不及出现，不判。
      const firstAt = shots.find((s) => s.at >= t.origin)?.at ?? introAt
      const judged = introAt - firstAt >= 700
      const before = shots.filter((s) => s.at >= t.origin + 200 && s.at < introAt - 20)
      const rows = before.map((s) => {
        const px = crop(s.png)
        const mean = px.reduce((a, b) => a + b, 0) / px.length
        // 加载圈的样子：白底 α0.7 的方块（亮）里有一道黑弧（暗）。整页还是白的（样式表还没到）或整页暗，都不算。
        const lum: number[] = []
        for (let j = 0; j + 2 < px.length; j += 3) lum.push((px[j]! + px[j + 1]! + px[j + 2]!) / 3)
        const bright = lum.filter((v) => v > 150).length / Math.max(1, lum.length)
        const dark = lum.filter((v) => v < 80).length / Math.max(1, lum.length)
        return { ms: Math.round(s.at - t.origin), mean: Math.round(mean), px, spinner: bright > 0.3 && dark > 0.03 }
      })
      const diffs = rows.slice(1).map((r, i) => {
        let d = 0
        for (let j = 0; j < r.px.length; j++) d += Math.abs(r.px[j]! - rows[i]!.px[j]!)
        return Math.round(d / r.px.length)
      })
      const dir = path.join(process.env.OW_ARTIFACT_DIR ?? '.tmp/c-boot-art', '265')
      fs.mkdirSync(dir, { recursive: true })
      const shown = rows.filter((r) => r.spinner)
      if (shown.length) fs.writeFileSync(path.join(dir, `spinner-${precompiled ? 'return' : 'first'}-${testInfo.repeatEachIndex}.png`), before[rows.indexOf(shown[Math.floor(shown.length / 2)]!)]!.png)
      testInfo.annotations.push({ type: '265', description: JSON.stringify({ introMs: Math.round(t.intro), frames: shots.length, before: rows.map((r) => [r.ms, r.mean, r.spinner ? 1 : 0]), diffs }) })

      expect(errors).toEqual([])
      expect(t.intro, '片头之前要有一段等待（冷启动）').toBeGreaterThan(600)
      testInfo.annotations.push({ type: '265-judged', description: `${judged}（第一帧 ${Math.round(firstAt - t.origin)} ms，片头 ${Math.round(t.intro)} ms）` })
      if (!judged) return
      expect(shown.length, `片头之前 200 ms 以后的帧里，右下角看得到加载圈（亮方块里一道暗弧；片头 ${Math.round(t.intro)} ms，共 ${shots.length} 帧（全部帧时刻 ${shots.map((s) => Math.round(s.at - t.origin)).join(' ')}）；逐帧均值 ${rows.map((r) => `${r.ms}:${r.mean}${r.spinner ? '*' : ''}`).join(' ')}）`).toBeGreaterThan(0)
      const moving = diffs.filter((d, i) => d > 2 && rows[i]!.spinner && rows[i + 1]!.spinner).length
      expect(moving, `看得到加载圈的相邻帧之间那块要在变（在转；逐帧差 ${diffs.join(' ')}）`).toBeGreaterThanOrEqual(2)
      await context.close()
    } finally {
      await browser.close()
    }
  })
}
