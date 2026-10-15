// 43j（D79 + leader 裁定 2026-10-15 第 5 条）：Mods 浮层打开时 logo 淡出（200 ms OutQuint），**过渡中间帧里频谱环对背景的混合方式不得变**。
//
// 问题：频谱环的 `<svg>` 靠 `mix-blend-mode: plus-lighter` 对**页面**做加法（`LogoVisualiser.svelte` 注释、D28 结案）。如果把淡出的
// `opacity` 写在包裹层 `.ss-logo-facade` 上，`opacity < 1` 的那 200 ms 里包裹层是一个层叠上下文 + 隔离组：环只在组内部
// 相加（组内背景是全透明），整组再用普通 alpha 压到页面上，对页面的加法就变成了 alpha 合成。官方 osu-framework 的透明度是逐个乘到
// 子绘制上的，加法混合照常对背景生效。
//
// 测法（真实页面、真实像素）：
//   1. 背景换成中灰 150（`html, body`），让「加法」与「alpha 合成」读数分得开：k=3 根满曝光的条在**不透明**时 Δ = 3 × 25.5 = 76.5（150 → 226.5，不封顶）；
//      若退化成 alpha 合成、整组再乘 α，读数 ≈ (76.5 − 45α)·……（见下面的推导注释），与 α·76.5 差一大截。
//   2. 点开 Mods 浮层（真实点击），把页面上所有 `opacity` 过渡暂停在第 20 ms（OutQuint 在 t = 0.1 处已走了约 41%，α ≈ 0.59），
//      读各层的**有效不透明度**（祖先链连乘），截图。
//   3. 判据：Δ_mid ≈ Δ_closed × (环的有效不透明度之比)。加法模型下这条恒等；隔离组模型下差 ≈ 18 个色阶。
//
// 仪器自检：前提断言「中间帧的有效不透明度确实在 (0.2, 0.9) 之间」（否则暂停没生效、等于测了稳态）与「采样点邻域平坦」；
// 条形探针（`window.__owVisualiserProbeBars`）缺席时先报错，不让它静默读成 0。
//
// 本 spec 的背板隐藏样式（`.ss-footer-panel-backdrop { display: none }`）只用于测量：背板是 43d 的 35% 黑色遮罩，会把读数整体乘 0.65，与混合方式无关。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav, decodePng } from './helpers/menu05b'

// 必须 dpr = 4：选歌页小 logo 的条宽 < 1 个 device pixel（同 `05b-r11-blend-additive.spec.ts` 文件头）。
test.use({ deviceScaleFactor: 4 })

declare global {
  interface Window {
    __owVisualiserProbeBars?: (lengths: readonly number[]) => void
    __owVisualiserFreeze?: () => void
  }
}

type DecodedPng = ReturnType<typeof decodePng>

const PER_BAR_FULL_CHANNEL = 255 * 0.2 * 0.5 // 25.5：每根条形把底色加亮多少（条 opacity 0.2 × svg opacity 0.5）
const K = 3
/** 采样点：球心正上方（270°）、半径 R + 34（与 05b-r11 选歌页定半径用例同一几何）。 */
const THETA = (270 * Math.PI) / 180
const UX = Math.cos(THETA)
const UY = Math.sin(THETA)
const TX = -UY
const TY = UX
const R0_DX = 34
const BAR_LEN = 40
const BACKDROP = 150

const barsOfK = (k: number): number[] => [0, 1, 2, 3, 4].map((i) => (i < k ? BAR_LEN : 0))
const ZERO = [0, 0, 0, 0, 0] as const

function lum(img: DecodedPng, x: number, y: number): number {
  const [r, g, b] = img.getPixel(x, y)
  return (r + g + b) / 3
}

/** 逐 device px 的垂直带（±2 个像素），返回五个读数。 */
function band(img: DecodedPng, ball: { cx: number; cy: number }, rCss: number, dpr: number): number[] {
  const x = (ball.cx + UX * rCss) * dpr
  const y = (ball.cy + UY * rCss) * dpr
  return [-2, -1, 0, 1, 2].map((s) => lum(img, Math.round(x + TX * s), Math.round(y + TY * s)))
}

function patchRange(img: DecodedPng, ball: { cx: number; cy: number }, rCss: number, dpr: number, half: number): [number, number] {
  const x0 = Math.round((ball.cx + UX * rCss) * dpr)
  const y0 = Math.round((ball.cy + UY * rCss) * dpr)
  let lo = Infinity
  let hi = -Infinity
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      const v = lum(img, x0 + dx, y0 + dy)
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
  }
  return [lo, hi]
}

async function shotWithBars(page: Page, lengths: readonly number[]): Promise<DecodedPng> {
  await page.evaluate((l) => window.__owVisualiserProbeBars?.(l), lengths)
  await page.waitForTimeout(180)
  return decodePng(await page.screenshot())
}

/** 冻结**动画**（环的 keyframes），但**不**关 transition——本测的对象就是 opacity 过渡。 */
async function freezeAnimationsKeepTransitions(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `*, *::before, *::after { animation-play-state: paused !important; }
              .game-wide-flash { display: none !important; }`,
  })
  await page.waitForSelector('[data-testid="game-wide-flash"]', { state: 'detached', timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(1100)
  await page.evaluate(() => window.__owVisualiserFreeze?.())
  await page.waitForTimeout(150)
}

test('Mods 浮层打开的 logo 淡出过渡中间帧：频谱环对背景仍是加法（读数 = 稳态读数 × 环的有效不透明度之比），而不是隔离组里的 alpha 合成', async ({ page }) => {
  // dpr = 4 的整屏截图一张要数秒，本用例要拍 4 张 + 冻结等待：默认 30 s 不够（超时表现为「Target page ... closed」）。
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const version = '43jFadeAdditive'
  const osuText = buildMenuTestOsu({ setId: 822001, version, previewTimeMs: 500, lastObjectTimeMs: 6000 })
  await page.getByTestId('osz-file-input').setInputFiles({
    name: `${version}.osz`,
    mimeType: 'application/octet-stream',
    buffer: buildMenuTestOsz({ 'fixture.osu': osuText }, toneWav(8)),
  })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await expect(page.locator('[data-testid="song-select-logo"] .logo-visualiser')).toHaveCount(1)

  await freezeAnimationsKeepTransitions(page)
  await page.addStyleTag({
    content: `.menu-logo { box-shadow: none !important; }
              html, body { background: rgb(${BACKDROP}, ${BACKDROP}, ${BACKDROP}) !important; }
              .ss-footer-panel-backdrop { display: none !important; }`,
  })
  await page.waitForTimeout(150)
  expect(await page.evaluate(() => typeof window.__owVisualiserProbeBars), '探针 __owVisualiserProbeBars 不在').toBe('function')

  const ball = await page.evaluate(() => {
    const r = document.querySelector('[data-testid="song-select-logo"] [data-testid="menu-logo"]')!.getBoundingClientRect()
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, radius: r.width / 2 }
  })
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  const r0 = ball.radius + R0_DX

  /** 环与球的**有效不透明度**：自身与全部祖先的计算 opacity 连乘（官方「透明度逐个乘到子绘制上」的等价量）。 */
  const effectiveAlphas = () =>
    page.evaluate(() => {
      const eff = (el: Element | null): number => {
        let a = 1
        for (let n: Element | null = el; n; n = n.parentElement) a *= Number.parseFloat(getComputedStyle(n).opacity)
        return a
      }
      return {
        ring: eff(document.querySelector('[data-testid="song-select-logo"] .logo-visualiser')),
        ball: eff(document.querySelector('[data-testid="song-select-logo"] [data-testid="menu-logo"]')),
      }
    })

  // ---- 稳态（浮层关闭）：有条 − 无条 ----
  const closedAlpha = await effectiveAlphas()
  const offClosed = await shotWithBars(page, ZERO)
  const [lo, hi] = patchRange(offClosed, ball, r0, dpr, 4)
  expect(hi - lo, `采样点 9×9 邻域在无条形时不平（${lo.toFixed(2)}..${hi.toFixed(2)}），读数会被静态结构顶替`).toBeLessThanOrEqual(2)
  expect(Math.abs(lo - BACKDROP), `背景应是 ${BACKDROP}（承托层 = body），实测 ${lo.toFixed(2)}`).toBeLessThanOrEqual(2)
  const offBand = band(offClosed, ball, r0, dpr)
  const onClosed = await shotWithBars(page, barsOfK(K))
  const deltaClosed = Math.max(...band(onClosed, ball, r0, dpr).map((v, i) => v - offBand[i]!))
  expect(
    Math.abs(deltaClosed - PER_BAR_FULL_CHANNEL * K),
    `稳态：k=${K} 的增量应 ≈ ${PER_BAR_FULL_CHANNEL * K}，实测 ${deltaClosed.toFixed(2)}（这一步不过说明尺子本身不准，后面的比较无意义）`,
  ).toBeLessThanOrEqual(3)

  // ---- 过渡中间帧：真实点击打开浮层，把 opacity 过渡暂停在第 20 ms ----
  await page.getByTestId('footer-mods').click()
  const paused = await page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const facade = document.querySelector('[data-testid="song-select-logo"]')!
    const transitions = document
      .getAnimations()
      .filter((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === 'opacity')
      .filter((a) => facade.contains(((a.effect as KeyframeEffect | null)?.target ?? null) as Node | null))
    for (const t of transitions) {
      t.pause()
      t.currentTime = 20
    }
    return transitions.length
  })
  expect(paused, '点开 Mods 后在 logo 内（包裹层或其子元素）应有 opacity 过渡在跑——没有说明淡出没生效').toBeGreaterThan(0)
  await page.waitForTimeout(60)

  const midAlpha = await effectiveAlphas()
  const ringRatio = midAlpha.ring / closedAlpha.ring
  const ballRatio = midAlpha.ball / closedAlpha.ball
  expect(ringRatio, `中间帧环的有效不透明度之比应在 (0.2, 0.9)，实测 ${ringRatio.toFixed(3)}——暂停没生效则等于测了稳态`).toBeGreaterThan(0.2)
  expect(ringRatio).toBeLessThan(0.9)
  expect(ballRatio, `球也应在淡出中，实测 ${ballRatio.toFixed(3)}`).toBeLessThan(0.9)

  const offMid = await shotWithBars(page, ZERO)
  const offMidBand = band(offMid, ball, r0, dpr)
  const onMid = await shotWithBars(page, barsOfK(K))
  const deltaMid = Math.max(...band(onMid, ball, r0, dpr).map((v, i) => v - offMidBand[i]!))

  // 加法模型：Δ_mid = Δ_closed × ringRatio。隔离组 + alpha 合成：Δ_mid = (255·0.1k − B·0.1k)·α ≈ 0.41 × α × Δ_closed（B = 150、k = 3），差一大截。
  const additivePrediction = deltaClosed * ringRatio
  const isolatedPrediction = (255 * 0.1 * K - BACKDROP * 0.1 * K) * ringRatio
  const report = {
    closedAlpha,
    midAlpha,
    ringRatio: Number(ringRatio.toFixed(4)),
    ballRatio: Number(ballRatio.toFixed(4)),
    deltaClosed: Number(deltaClosed.toFixed(2)),
    deltaMid: Number(deltaMid.toFixed(2)),
    additivePrediction: Number(additivePrediction.toFixed(2)),
    isolatedGroupPrediction: Number(isolatedPrediction.toFixed(2)),
    offMidMinusOffClosed: Number((Math.max(...offMidBand) - Math.max(...offBand)).toFixed(2)),
  }
  console.log(`\n[43j logo 淡出中间帧 · 加法混合读数]\n${JSON.stringify(report, null, 2)}`)
  test.info().annotations.push({ type: 'blend-reading', description: JSON.stringify(report) })

  expect(
    Math.abs(deltaMid - additivePrediction),
    `中间帧（环有效不透明度之比 ${ringRatio.toFixed(3)}）：实测 Δ=${deltaMid.toFixed(2)}，加法模型预测 ${additivePrediction.toFixed(2)}，` +
      `隔离组 alpha 合成预测 ${isolatedPrediction.toFixed(2)}。更接近后者 ⇒ 淡出的 opacity 把环关进了隔离组，对页面的加法丢了；该把透明度放到各子元素上`,
  ).toBeLessThanOrEqual(6)

  expect(errors).toEqual([])
})
