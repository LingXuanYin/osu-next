// 119（A-13）：片头节奏照官方 IntroTriangles（`osu.Game/Screens/Menu/IntroTriangles.cs:185-260`，pinned-b11b274d）。
//
// 三件事，各自用能抓到真问题的判据：
//   1. 真实时钟下页内 rAF 逐帧采样：把页面渲染出的欢迎字距、图标行间距与缩放、外层缩放、lazer logo 缩放与描画进度、
//      故障三角层的像素，逐帧对回 `introFrameAt(elapsed)` 的模型值（模型本身由 `introTimeline.test.mts` 对官方公式逐点核）；
//      再核「到点」与「瞬切」：三角层 1060 ms 第一帧就是满亮度（不是 100 ms 淡入）、1450 ms 当帧消失；图标行 1450/1650/1850 瞬切；
//      lazer logo 出现时已是 1.44 倍（不从小放大）、收尾缩到 0.4 附近；整段从起到终约 3000 ms。帧间隔统计写进采样 JSON。
//   2. 假时钟逐帧推进，在固定时刻做元件级截图（DPR 2，三个视口）；同时断言图标行没有出界、收尾 logo 环外径与主菜单球径（200）对得上。
// 采样 JSON 与截图写进环境变量 OW_ARTIFACT_DIR（缺省 `.tmp/c-ux-intro-art`），远端 队列 跑完会拉回。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { introFrameAt } from '../src/screens/menu/introTimeline.ts'
import { screenUnitFor } from './helpers/screenUnit117'

const OUT_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-ux-intro-art'
fs.mkdirSync(OUT_DIR, { recursive: true })

interface Sample {
  t: number
  el: number
  welcomeText: string | null
  spacing: number | null
  /** 125：欢迎字号与图标槽宽（px），按屏幕单位 u 换算回单位核。 */
  fontSize: number | null
  slotWidth: number | null
  gap: number | null
  innerScale: number | null
  outerScale: number | null
  logoScale: number | null
  logoProgress: number | null
  trianglesVisible: boolean
  /** 故障层容器区域内最亮像素的通道值与点亮像素数。 */
  litMax: number
  litCount: number
}

async function sampleIntro(page: Page): Promise<Sample[]> {
  return page.evaluate(
    () =>
      new Promise<Sample[]>((resolve) => {
        const samples: Sample[] = []
        const scaleOf = (el: Element | null): number | null => {
          if (!el) return null
          const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
          return m.a
        }
        const step = (): void => {
          const stage = document.querySelector('[data-testid="intro-screen"]')
          if (!stage) {
            resolve(samples)
            return
          }
          const welcome = document.querySelector('[data-testid="intro-welcome-text"]')
          const flow = document.querySelector('[data-testid="intro-rulesets"]')
          const outer = document.querySelector('[data-testid="intro-rulesets-outer"]')
          const logo = document.querySelector('[data-testid="intro-lazer-logo"]')
          const tri = document.querySelector('[data-testid="intro-triangles"]') as HTMLCanvasElement | null
          let litMax = 0
          let litCount = 0
          if (tri && tri.width > 0) {
            const ctx = tri.getContext('2d')
            const dpr = tri.width / stage.clientWidth
            const w = Math.round(stage.clientWidth * 0.4 * dpr)
            const h = Math.round(stage.clientHeight * 0.16 * dpr)
            const x = Math.round((tri.width - w) / 2)
            const y = Math.round((tri.height - h) / 2)
            const d = ctx!.getImageData(x, y, w, h).data
            for (let i = 0; i < d.length; i += 4) {
              const a = d[i + 3]!
              if (a > 0) {
                litCount++
                const m = Math.max(d[i]!, d[i + 1]!, d[i + 2]!) * (a / 255)
                if (m > litMax) litMax = m
              }
            }
          }
          samples.push({
            t: performance.now(),
            el: Number(stage.getAttribute('data-elapsed')),
            welcomeText: welcome ? (welcome.textContent ?? '') : null,
            spacing: welcome ? parseFloat(getComputedStyle(welcome).letterSpacing) : null,
            fontSize: welcome ? parseFloat(getComputedStyle(welcome).fontSize) : null,
            slotWidth: flow?.firstElementChild ? parseFloat(getComputedStyle(flow.firstElementChild).width) : null,
            gap: flow ? parseFloat(getComputedStyle(flow).columnGap) : null,
            innerScale: scaleOf(flow),
            outerScale: scaleOf(outer),
            logoScale: scaleOf(logo),
            logoProgress: logo ? Number(logo.getAttribute('data-progress')) : null,
            trianglesVisible: tri?.getAttribute('data-visible') === 'true',
            litMax,
            litCount,
          })
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
}

function stats(samples: Sample[]) {
  const dts = samples.slice(1).map((s, i) => s.t - samples[i]!.t)
  const sorted = [...dts].sort((a, b) => a - b)
  const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0
  return { frames: samples.length, p50: q(0.5), p95: q(0.95), max: sorted[sorted.length - 1] ?? 0, over25: dts.filter((d) => d > 25).length }
}

test('真实时钟逐帧采样：欢迎字距、图标行瞬切与缩放、lazer logo 缩放与描画、故障三角层都对上官方时间轴', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('intro-screen')).toBeVisible()
  const samples = await sampleIntro(page)
  const st = stats(samples)
  fs.writeFileSync(path.join(OUT_DIR, '119-intro-samples.json'), JSON.stringify({ stats: st, samples }, null, 1))
  test.info().annotations.push({ type: 'frame-stats', description: JSON.stringify(st) })
  const frameMs = Math.max(34, st.p95 * 1.5)
  // 125：片头在官方 ScalingContainer 里，长度都是屏幕单位；屏幕上乘 u（与主菜单同一个 u，117），默认视口 1280×720 时 0.8887。
  const vp = page.viewportSize()!
  const u = screenUnitFor(vp.width, vp.height)

  // 整段约 3000 ms（官方 logo_2）。
  const first = samples.find((s) => s.el > 0) ?? samples[0]!
  const last = samples[samples.length - 1]!
  expect(last.el, '最后一帧在 3000 ms 之前（再下一帧就切走）').toBeLessThan(3000)
  expect(last.el, '最后一帧离 3000 不超过一个帧间隔').toBeGreaterThan(3000 - frameMs)
  expect(Math.abs(last.t - first.t - (last.el - first.el)), '时间轴 ms 与真实时钟一致（容一两帧的采样相位与卡顿）').toBeLessThan(100)

  // 1) 欢迎字距：每帧等于模型值，且真的在变（起 5，1450 前涨到约 9.95）。
  const welcomeFrames = samples.filter((s) => s.spacing !== null)
  expect(welcomeFrames.length).toBeGreaterThan(10)
  for (const s of welcomeFrames) {
    expect(Math.abs(s.spacing! - introFrameAt(s.el).welcomeSpacing * u), `el=${s.el} 字距（单位 × u）`).toBeLessThan(0.02)
    expect(Math.abs(s.fontSize! - 42 * u), `el=${s.el} 字号 42 个单位`).toBeLessThan(0.02)
  }
  const spacingRange = Math.max(...welcomeFrames.map((s) => s.spacing!)) - Math.min(...welcomeFrames.map((s) => s.spacing!))
  expect(spacingRange, '欢迎文字字距随时间变大').toBeGreaterThan(3 * u)

  // 2) 图标行：内层缩放与间距只取 {1,2,4} / {200,30,10}（瞬切，没有中间值）；外层每帧等于模型。
  const rulesetFrames = samples.filter((s) => s.innerScale !== null)
  expect(rulesetFrames.length).toBeGreaterThan(10)
  for (const s of rulesetFrames) {
    const m = introFrameAt(s.el)
    expect([1, 2, 4], `el=${s.el} 内层缩放不是三级之一`).toContain(Math.round(s.innerScale! * 1000) / 1000)
    expect(Math.abs(s.innerScale! - m.rulesetsScale), `el=${s.el} 内层缩放`).toBeLessThan(0.001)
    expect(Math.abs(s.gap! - m.rulesetsSpacing * u), `el=${s.el} 间距（单位 × u）`).toBeLessThan(0.01)
    expect(Math.abs(s.slotWidth! - 30 * u), `el=${s.el} 图标槽 30 个单位`).toBeLessThan(0.01)
    expect(Math.abs(s.outerScale! - m.rulesetsOuterScale), `el=${s.el} 外层缩放`).toBeLessThan(0.001)
  }
  const firstRuleset = rulesetFrames[0]!
  expect(firstRuleset.el, '图标行在 1450 的第一帧出现').toBeGreaterThanOrEqual(1450)
  expect(firstRuleset.el).toBeLessThan(1450 + frameMs)
  expect(firstRuleset.innerScale).toBe(1)
  expect(Math.round(firstRuleset.gap! / u)).toBe(200)
  // 间距的每次切换都落在 1650 / 1850 之后的第一帧，且一步到位。
  const gaps = rulesetFrames.map((s) => Math.round(s.gap! / u))
  expect(Array.from(new Set(gaps))).toEqual([200, 30, 10])

  // 3) lazer logo：出现的第一帧就是 1.2×1.2，不是小的；描画进度线性；收尾缩到 0.4 附近。
  const logoFrames = samples.filter((s) => s.logoScale !== null)
  expect(logoFrames.length).toBeGreaterThan(10)
  const lf = logoFrames[0]!
  expect(lf.el).toBeGreaterThanOrEqual(2080)
  expect(lf.el).toBeLessThan(2080 + frameMs)
  expect(lf.logoScale!, '出现时 1.44 倍（官方先放大再收缩）').toBeGreaterThan(1.3)
  for (const s of logoFrames) {
    const m = introFrameAt(s.el)
    expect(Math.abs(s.logoScale! - m.lazerLogoScale) / m.lazerLogoScale, `el=${s.el} logo 缩放`).toBeLessThan(0.002)
    expect(Math.abs(s.logoProgress! - m.lazerLogoProgress), `el=${s.el} 进度`).toBeLessThan(0.001)
  }
  const peak = Math.max(...logoFrames.map((s) => s.logoScale!))
  expect(peak, '最大值出现在最前面').toBeCloseTo(lf.logoScale!, 2)
  expect(logoFrames[logoFrames.length - 1]!.logoScale!, '收尾前已收缩到出现时的一半以下（InQuint 最后几十毫秒才到底，终值 0.4 由单测钉住）').toBeLessThan(peak * 0.55)

  // 4) 故障三角层：1060 起、1450 止，开关瞬时；第一帧就是满亮度；开着的时候大多数帧里有像素。
  const triFrames = samples.filter((s) => s.trianglesVisible)
  expect(triFrames.length).toBeGreaterThan(5)
  expect(triFrames[0]!.el).toBeGreaterThanOrEqual(1060)
  expect(triFrames[0]!.el).toBeLessThan(1060 + frameMs)
  expect(triFrames[0]!.litMax, '第一帧就是满亮度，不是淡入').toBeGreaterThan(150)
  expect(triFrames[triFrames.length - 1]!.el).toBeLessThan(1450)
  expect(triFrames.filter((s) => s.litCount > 0).length / triFrames.length, '开着时多数帧有三角').toBeGreaterThan(0.8)
  for (const s of samples.filter((x) => !x.trianglesVisible)) expect(s.litCount, `el=${s.el} 关闭后没有残留像素`).toBe(0)
  expect(errors).toEqual([])
})

const VIEWPORTS = [
  { w: 1280, h: 720 },
  { w: 1920, h: 1080 },
  { w: 1024, h: 768 },
] as const
// 截图时刻（ms，片头时间轴）：欢迎文字前后两个字距、故障层、图标行三级与收尾前、lazer logo 出现 / 停住 / 收缩中 / 收尾。
const SHOT_TIMES = [600, 1000, 1300, 1500, 1700, 1900, 2070, 2090, 2400, 2800, 2900, 2990] as const

for (const vp of VIEWPORTS) {
  test.describe(`元件级截图 ${vp.w}x${vp.h}`, () => {
    test.use({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 2 })

    test('假时钟逐帧推进，固定时刻截图；图标行不出界，收尾 logo 环外径对上主菜单球径', async ({ page }) => {
      test.setTimeout(120_000)
      const errors = collectPageErrors(page)
      const start = Date.UTC(2026, 10, 10)
      await page.clock.install({ time: start })
      await page.clock.pauseAt(start + 1000)
      await page.goto('/')
      const elapsed = async (): Promise<number> => {
        const v = await page.getByTestId('intro-screen').getAttribute('data-elapsed')
        return Number(v)
      }
      await expect(page.getByTestId('intro-screen')).toBeVisible()
      const tag = `${vp.w}x${vp.h}`
      let ringOuter = 0
      for (const target of SHOT_TIMES) {
        for (let i = 0; i < 400 && (await elapsed()) < target; i++) await page.clock.runFor(16)
        const el = await elapsed()
        expect(el, `推进到 ${target}`).toBeGreaterThanOrEqual(target)
        expect(el).toBeLessThan(target + 40)
        // 元件：优先取当前可见的最内层部件，退到整个舞台中心区域。
        const clip = await page.evaluate(() => {
          const pick = (id: string): Element | null => document.querySelector(`[data-testid="${id}"]`)
          const el = pick('intro-lazer-logo') ?? pick('intro-rulesets') ?? pick('intro-welcome-text')
          const vw = window.innerWidth
          const vh = window.innerHeight
          if (!el) return { x: vw / 2 - 300, y: vh / 2 - 100, width: 600, height: 200, kind: 'stage', left: 0, right: 0 }
          const r = el.getBoundingClientRect()
          const pad = 16
          const x = Math.max(0, r.left - pad)
          const y = Math.max(0, r.top - pad)
          const x2 = Math.min(vw, r.right + pad)
          const y2 = Math.min(vh, r.bottom + pad)
          return { x, y, width: x2 - x, height: y2 - y, kind: el.getAttribute('data-testid') ?? '', left: r.left, right: r.right }
        })
        if (clip.kind === 'intro-rulesets') {
          expect(clip.left, `${tag} el=${el} 图标行左缘在视口内`).toBeGreaterThanOrEqual(0)
          expect(clip.right, `${tag} el=${el} 图标行右缘在视口内`).toBeLessThanOrEqual(vp.w)
        }
        await page.screenshot({ path: path.join(OUT_DIR, `119-${tag}-t${String(target).padStart(4, '0')}-${clip.kind}.png`), clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height } })
        if (target === 2990) {
          ringOuter = await page.evaluate(() => {
            const svg = document.querySelector('[data-testid="intro-lazer-logo"]')
            const c = svg?.querySelector('circle') // 最外层的那一圈（125 起是 highlight 层）
            return c ? c.getBoundingClientRect().width : 0
          })
        }
      }
      // 收尾环：环外径（含描边 480~502 个单位）按当前总缩放换算。InQuint 在最后几毫秒才收到底，2990 时还是 0.5 倍左右；
      // 落到 0.4 倍的值（500 个单位 x 0.4 = 200 = MAIN_MENU_LOGO_DIAMETER）由 introTimeline.test.mts 的 2999 那一行钉住。
      // 117（A-01）：lazer logo 的 960 见方是官方屏幕单位，屏幕上乘 u（与主菜单球径 200u 对上），换算回单位时除掉。
      const modelScale = introFrameAt(await elapsed()).lazerLogoScale
      const u = screenUnitFor(vp.w, vp.h)
      expect(ringOuter / modelScale / u, `${tag} 环外径按缩放与屏幕单位换算回单位`).toBeGreaterThan(470)
      expect(ringOuter / modelScale / u).toBeLessThan(510)
      expect(errors).toEqual([])
    })
  })
}
