// 43n 端到端：三角纹原语接到四处（难度面板、跳过按钮、暂停层与失败层的按钮、评级小牌）。
//
// 读法：层上的 `data-*`（variant、count、triangle-scale、scale-adjust、thickness、velocity、clamp）是 DOM 契约；285 起三角纹是一个画布（`Triangles.svelte`），
// 三角形不再是元素，布局、解析出来的颜色、时钟读层元素上的测试读数 `__owTriangles()`（同本仓 `window.__ow*` 惯例），「画出来了」读画布像素（`getImageData`），
// 时钟是画布上的 Web Animation（`getAnimations()`）；层级关系仍按层叠顺序判断。
// 期望值是官方常量的字面值（`Triangles.cs`、`TrianglesV2.cs`、`DialogButton.cs:147-153`、`DrawableRank.cs:42-48`、`SkipOverlay.cs:361-365`）与按公式手算，
// 不从产品模块 import。每条断言的「拔线」靠先红后绿：这份 spec 先于接线写成，基线（没有三角纹）上跑是红的。
//
// 动效不随系统「减少动效」偏好改变（所有者裁定，决策地图 Q8 裁定 (3)；见 46j）：本文件不测这一项。
//
// 官方四处的参数（核对用）：
//   · 难度面板 `PanelBeatmap.cs:105-111,277`：TrianglesV2，ScaleAdjust 1.2、Thickness 0.01、Velocity 0.3，铺满面板；
//     Colour = GradientVertical(星级色.Opacity(0.25), 星级色.Opacity(0))。数量 = trunc(max(1, 面板宽（单位）× 0.02))。
//   · 跳过按钮 `SkipOverlay.cs:361-365`：TrianglesV2，其余缺省（ScaleAdjust 1、Thickness 0.02、Velocity 1），铺满 60×60 的方块，
//     Colour = GradientVertical(Orange3.Lighten(0.2), Orange3)；Lighten(0.2) = RGB × 1.2（截断到 1，`Color4Extensions.cs`）。
//     数量 = clamp(60 × 0.02, 1, …) = 1。
//   · 暂停 / 失败按钮 `DialogButton.cs:147-153`：Triangles（v1），TriangleScale 4、ColourDark = Gray(0.88)、ColourLight 缺省白、ClampAxes Y、Shear 反向；
//     按钮色乘上去（`ColourContainer.Colour = ButtonColour`），所以三角形是按钮色的 0.88–1.0 倍。数量 = trunc(色块宽 × 70 × 0.002 ÷ 16)，色块宽 = 行宽 × 0.8。
//   · 评级小牌 `DrawableRank.cs:42-48`：Triangles（v1），ColourDark = 评级色 Darken(0.1)（RGB ÷ 1.1）、ColourLight = Lighten(0.1)（RGB × 1.1）、Velocity 0.25，
//     按 64×32 排版：数量 = trunc(64 × 32 × 0.002) = 4。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { startSkipGameplay, type SkipFixtureSpec } from './helpers/skipIntroFixtures'
import { DEFAULT_FIXTURE, loaderOsz, openLibraryWith, startFromSelect } from './helpers/loader16b'
import { failerOsz } from './helpers/failFixtures'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildOsz, playSliderRound } from './helpers/results46'

type Rgb = readonly [number, number, number]

interface Colour {
  /** 0–255。 */
  readonly rgb: Rgb
  readonly alpha: number
}

interface ShapeReading {
  /** 三角形的宽、高（单位）、速度（单位/秒）、v1 的深浅（0 = ColourDark，1 = ColourLight）。 */
  readonly width: number
  readonly height: number
  readonly speed: number
  readonly shade: number
}

interface LayerReading {
  readonly data: Record<string, string | undefined>
  readonly rect: { x: number; y: number; width: number; height: number }
  /** 层里的画布个数（一个实例一个绘制面）。 */
  readonly canvases: number
  /** 层子树里带 `mask-image` / `clip-path` / 背景图的元素数（三角纹不用位图、不用蒙版）。 */
  readonly imagery: number
  /** 画布画出来的非透明像素数（> 0 = 真的画了）。 */
  readonly inkPixels: number
  /** 画布排版宽与屏幕盒宽之差（px）：不随宿主斜切。 */
  readonly unshearDelta: number
  /** 时钟：画布上的 Web Animation（无限循环、在跑）。 */
  readonly clock: { playState: string; iterations: number; count: number }
  /** 产品读数：解析出来的两种颜色（v2 = top、bottom；v1 = ColourDark、ColourLight）、是否竖直渐变、三角形。 */
  readonly colours: readonly (Colour | null)[]
  readonly ramp: boolean
  readonly shapes: readonly ShapeReading[]
  /** 层的父链上最近的一个「有名字的宿主」读数：由调用方传进来的 `hostRole` 决定读谁（见 `readLayers`）。 */
  readonly host: { rgb: Rgb; width: number; height: number }
}

/**
 * 读 `scope` 之下所有三角纹层。`hostOf`：从层往上找哪个元素当「宿主」（读它的文字色 / 背景色与盒子）：
 * `button` = 最近的 `.menu-button`（取 `color`），`rank` = 最近的 `.drawable-rank`（取 `background-color`），`parent` = 直接父元素（取背景色）。
 */
/**
 * 读层之前等每层画出第一帧：画布在挂上之后由尺寸观察、交叉观察回调与下一帧才画（`trianglesPainter.ts`），刚挂上就读会读到空画布
 * （远端 `c-tri-285-final-reg-3`：结算页小牌刚挂上就读，6 个里 5 个空）。等不到也照常返回，空画布由 `expectPainting` 报出来。
 */
async function readLayers(page: Page, scope: string, hostOf: 'button' | 'rank' | 'parent'): Promise<LayerReading[]> {
  let layers = await readLayersOnce(page, scope, hostOf)
  const deadline = Date.now() + 5_000
  while (layers.some((l) => l.inkPixels === 0) && Date.now() < deadline) {
    await page.waitForTimeout(100)
    layers = await readLayersOnce(page, scope, hostOf)
  }
  return layers
}

async function readLayersOnce(page: Page, scope: string, hostOf: 'button' | 'rank' | 'parent'): Promise<LayerReading[]> {
  return page.evaluate(
    ({ scope, hostOf }) => {
      const probe = document.createElement('canvas')
      probe.width = probe.height = 1
      const pctx = probe.getContext('2d', { willReadFrequently: true })!
      const toRgb = (css: string): [number, number, number] => {
        pctx.clearRect(0, 0, 1, 1)
        pctx.fillStyle = '#000'
        pctx.fillStyle = css
        pctx.fillRect(0, 0, 1, 1)
        const d = pctx.getImageData(0, 0, 1, 1).data
        return [d[0]!, d[1]!, d[2]!]
      }
      type Debug = {
        colours: (readonly [number, number, number, number] | null)[]
        ramp: boolean
        specs: { width: number; height: number; speed: number; shade: number }[]
      }
      const root = document.querySelector(scope)
      if (!root) return []
      return Array.from(root.querySelectorAll<HTMLElement>('[data-triangles]')).map((layer) => {
        const r = layer.getBoundingClientRect()
        const canvases = Array.from(layer.querySelectorAll('canvas'))
        const canvas = canvases[0]
        let inkPixels = 0
        if (canvas && canvas.width > 0 && canvas.height > 0) {
          const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
          for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) inkPixels++
        }
        const imagery = [layer, ...Array.from(layer.querySelectorAll('*'))].filter((el) => {
          const cs = getComputedStyle(el)
          return cs.maskImage !== 'none' || cs.clipPath !== 'none' || cs.backgroundImage !== 'none'
        }).length
        const anims = canvas ? canvas.getAnimations() : []
        const clock = anims[0]
        const debug = (layer as HTMLElement & { __owTriangles?: () => Debug }).__owTriangles?.()
        const hostEl =
          hostOf === 'button' ? layer.closest<HTMLElement>('.menu-button')! : hostOf === 'rank' ? layer.closest<HTMLElement>('.drawable-rank')! : layer.parentElement!
        const hs = getComputedStyle(hostEl)
        const hr = hostEl.getBoundingClientRect()
        return {
          data: Object.fromEntries(Object.entries(layer.dataset)),
          rect: { x: r.x, y: r.y, width: r.width, height: r.height },
          canvases: canvases.length,
          imagery,
          inkPixels,
          unshearDelta: canvas ? Math.abs(canvas.getBoundingClientRect().width - canvas.offsetWidth) : -1,
          clock: { playState: clock?.playState ?? 'none', iterations: Number(clock?.effect?.getComputedTiming().iterations ?? 0), count: anims.length },
          colours: (debug?.colours ?? []).map((c) => (c ? { rgb: [c[0] * 255, c[1] * 255, c[2] * 255] as [number, number, number], alpha: c[3] } : null)),
          ramp: debug?.ramp ?? false,
          shapes: (debug?.specs ?? []).map((t) => ({ width: t.width, height: t.height, speed: t.speed, shade: t.shade })),
          host: { rgb: toRgb(hostOf === 'button' ? hs.color : hs.backgroundColor), width: hr.width, height: hr.height },
        }
      })
    },
    { scope, hostOf },
  )
}

/** 一个绘制面、在画、时钟在跑（无限循环），没有位图、蒙版、裁剪路径。 */
function expectPainting(layer: LayerReading, what: string): void {
  expect.soft(layer.canvases, `${what}：一个画布`).toBe(1)
  expect.soft(layer.shapes.length, `${what}：至少有一个三角形`).toBeGreaterThan(0)
  expect.soft(layer.inkPixels, `${what}：画布上画出了三角形`).toBeGreaterThan(0)
  expect.soft(layer.clock.count, `${what}：画布上恰有一条时钟动画`).toBe(1)
  expect.soft(layer.clock.iterations, `${what}：无限循环`).toBe(Infinity)
  expect.soft(layer.clock.playState, `${what}：在跑`).toBe('running')
  expect.soft(layer.imagery, `${what}：没有位图、蒙版、裁剪路径`).toBe(0)
}

/** 真的在动：层的读数里「画到的时钟时刻」随时间前进，画的帧数在涨。 */
async function expectAnimationAdvances(page: Page, selector: string, what: string): Promise<void> {
  const read = (): Promise<{ t: number; frames: number }> =>
    page.evaluate((sel) => {
      const el = document.querySelector(sel) as (HTMLElement & { __owTriangles?: () => { timeMs: number; frames: number } }) | null
      const d = el?.__owTriangles?.()
      return { t: Number(d?.timeMs ?? -1), frames: Number(d?.frames ?? -1) }
    }, selector)
  const a = await read()
  await page.waitForTimeout(400)
  const b = await read()
  expect.soft(a.t, `${what}：读得到画布时钟`).toBeGreaterThanOrEqual(0)
  expect.soft(b.t - a.t, `${what}：400 ms 后画到的时刻应前进`).toBeGreaterThan(250)
  expect.soft(b.frames - a.frames, `${what}：400 ms 里重画了多帧`).toBeGreaterThan(5)
}

/** 速度 ≥ 下限（单位/秒）。 */
function speedOf(shape: ShapeReading): number {
  return shape.speed
}

/**
 * `above` 是否画在 `below` 之上（两者在同一个层叠上下文里）：都是定位元素，比 z-index（auto 按 0），相同则 DOM 靠后的在上。
 * 不用 `elementFromPoint`：三角纹层 `pointer-events: none`，命中测试会直接穿过它，层序反了也读不出来。
 */
async function paintsAbove(page: Page, aboveSelector: string, belowSelector: string): Promise<boolean> {
  return page.evaluate(
    ({ aboveSelector, belowSelector }) => {
      const above = document.querySelector(aboveSelector) as HTMLElement
      const below = document.querySelector(belowSelector) as HTMLElement
      const z = (el: HTMLElement): number => {
        const v = getComputedStyle(el).zIndex
        return v === 'auto' ? 0 : Number(v)
      }
      const positioned = (el: HTMLElement): boolean => getComputedStyle(el).position !== 'static'
      if (!positioned(above) || !positioned(below)) return false
      if (z(above) !== z(below)) return z(above) > z(below)
      return (below.compareDocumentPosition(above) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    },
    { aboveSelector, belowSelector },
  )
}

/** 解析 `rgb(r, g, b)` / `rgba(…)` / `color(srgb r g b / a)`，返回 0–255 的通道与 0–1 的不透明度。 */
function parseCssColour(css: string): { rgb: Rgb; alpha: number } {
  const nums = css.match(/-?\d*\.?\d+(?:e-?\d+)?/g)?.map(Number) ?? []
  if (css.startsWith('color(srgb-linear')) {
    const encode = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255
    return { rgb: [encode(nums[0]!), encode(nums[1]!), encode(nums[2]!)], alpha: nums[3] ?? 1 }
  }
  if (css.startsWith('color(')) return { rgb: [nums[0]! * 255, nums[1]! * 255, nums[2]! * 255], alpha: nums[3] ?? 1 }
  return { rgb: [nums[0]!, nums[1]!, nums[2]!], alpha: nums[3] ?? 1 }
}

test('难度面板：面板里有 TrianglesV2 层（ScaleAdjust 1.2、Thickness 0.01、Velocity 0.3，星级色 0.25 → 0 的竖直渐变），在内容之下，循环动画，没有位图', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  const row = page.getByTestId('beatmap-row').first()
  await expect(row).toBeVisible()
  await expect.poll(async () => (await readLayers(page, '[data-testid="beatmap-row"]', 'parent')).length).toBe(1)

  const layers = await readLayers(page, '[data-testid="beatmap-row"]', 'parent')
  const layer = layers[0]!
  expect.soft(layer.data.triangles, 'TrianglesV2').toBe('v2')
  expect.soft(layer.data.scaleAdjust, 'ScaleAdjust 1.2').toBe('1.2')
  expect.soft(layer.data.thickness, 'Thickness 0.01').toBe('0.01')
  expect.soft(layer.data.velocity, 'Velocity 0.3').toBe('0.3')

  // 铺满面板：层的盒子与面板的盒子同高；宽度按「选歌页单位」排数量：trunc(max(1, 滚动口宽 ÷ u × 0.02))。
  const geometry = await page.evaluate(() => {
    const u = parseFloat(getComputedStyle(document.querySelector('[data-testid="song-select"]')!).getPropertyValue('--ss-u'))
    const list = document.querySelector('[data-testid="beatmap-sets"]') as HTMLElement
    const rowEl = document.querySelector('[data-testid="beatmap-row"]') as HTMLElement
    return { u, listWidth: list.clientWidth, rowHeight: rowEl.getBoundingClientRect().height, rowWidth: rowEl.getBoundingClientRect().width }
  })
  // 面板有 1 px 的下边框（`.ss-row` 的 `border-bottom`），层铺满内边距盒，所以比面板的外框矮 1 px。
  expect.soft(Math.abs(layer.rect.height - (geometry.rowHeight - 1)), '层铺满面板（外框高 − 1 px 下边框）').toBeLessThan(0.1)
  const expectedCount = Math.trunc(Math.max(1, (geometry.listWidth / geometry.u) * 0.02))
  expect.soft(Number(layer.data.count), `数量 = trunc(max(1, ${geometry.listWidth} ÷ ${geometry.u.toFixed(3)} × 0.02))`).toBe(expectedCount)

  // 颜色：竖直渐变 上端 = 面板的星级色（左侧色条 `.ss-diff-icon` 的底色）× 不透明度 0.25，下端透明（官方 `Opacity(0)`）。
  expect.soft(layer.ramp, '竖直渐变').toBe(true)
  const star = parseCssColour(await row.locator('.ss-diff-icon').evaluate((el) => getComputedStyle(el).backgroundColor))
  const topColour = layer.colours[0]
  const bottomColour = layer.colours[1]
  expect(topColour, '读得到上端色').toBeTruthy()
  expect.soft(topColour!.alpha, '上端不透明度 0.25').toBeCloseTo(0.25, 2)
  for (let c = 0; c < 3; c++) expect.soft(Math.abs(topColour!.rgb[c]! - star.rgb[c]!), `上端色 = 星级色（通道 ${c}）`).toBeLessThanOrEqual(2)
  expect.soft(bottomColour?.alpha, '下端透明').toBe(0)

  expectPainting(layer, '难度面板')
  // 速度 = max(0.5, 乘数) × Velocity × 50 = ≥ 0.5 × 0.3 × 50 = 7.5 单位/秒；三角形宽 100 × 1.2 = 120（高 120 × 0.866）。
  for (const sh of layer.shapes) {
    expect.soft(sh.width, '三角形宽 = 100 × ScaleAdjust').toBeCloseTo(120, 0)
    expect.soft(speedOf(sh), '速度下限 7.5 单位/秒').toBeGreaterThanOrEqual(7.5 - 0.05)
  }
  // 层序：三角纹在面板底色之上、内容之下（`z-index: -1`，面板自成层叠上下文）；左侧色条盖住它。
  const z = await row.evaluate((el) => ({
    layer: getComputedStyle(el.querySelector('.ss-row-tri')!).zIndex,
    rowStacking: getComputedStyle(el).transform !== 'none' || getComputedStyle(el).zIndex !== 'auto',
  }))
  expect.soft(z.layer, '三角纹层 z-index').toBe('-1')
  expect.soft(z.rowStacking, '面板自成层叠上下文（否则 z-index:-1 会掉到列表背后）').toBe(true)
  expect.soft(await row.locator('.ss-row-title').isVisible(), '面板文字仍可见').toBe(true)
  await expectAnimationAdvances(page, '[data-testid="beatmap-row"] [data-triangles]', '难度面板')
  expect(errors).toEqual([])
})

const FIX_SKIP: SkipFixtureSpec = { name: 'tri', setId: 4_300_001, firstObjectMs: 9000 }

test('跳过按钮：方块里有 TrianglesV2 层（缺省参数、竖直渐变 明色 → 底色），循环动画，没有位图', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_SKIP)
  await expect(page.getByTestId('skip-button')).toBeVisible({ timeout: 15_000 })

  const layers = await readLayers(page, '[data-testid="skip-button"]', 'parent')
  expect(layers.length, '方块里恰有一层三角纹').toBe(1)
  const layer = layers[0]!
  expect.soft(layer.data.triangles, 'TrianglesV2').toBe('v2')
  expect.soft(layer.data.count, '60 × 0.02 = 1.2 → 1 个').toBe('1')
  expect.soft(layer.data.scaleAdjust, 'ScaleAdjust 缺省 1').toBe('1')
  expect.soft(layer.data.thickness, 'Thickness 缺省 0.02').toBe('0.02')
  expect.soft(layer.data.velocity, 'Velocity 缺省 1').toBe('1')

  // 铺满方块（官方 `RelativeSizeAxes = Both`）：两者同缩放，盒子重合。
  const box = await page.getByTestId('skip-button').boundingBox()
  expect(box).not.toBeNull()
  expect.soft(Math.abs(layer.rect.width - box!.width)).toBeLessThan(1)
  expect.soft(Math.abs(layer.rect.height - box!.height)).toBeLessThan(1)

  // 竖直渐变：上端明色、下端底色。底色取按钮自己的 Orange3（剩余时间条，官方同色），明色 = RGB × 1.2。
  const base = await page.getByTestId('skip-remaining').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect.soft(base, '剩余时间条是 Orange3').toBe('rgb(204, 166, 51)')
  expect.soft(layer.ramp, '竖直渐变').toBe(true)
  const lighten = (c: number): number => Math.min(255, Math.round(c * 1.2))
  const baseRgb: Rgb = [204, 166, 51]
  const topColour = layer.colours[0]
  const bottomColour = layer.colours[1]
  expect(topColour && bottomColour, '读得到两端色').toBeTruthy()
  for (let i = 0; i < 3; i++) {
    expect.soft(Math.abs(bottomColour!.rgb[i]! - baseRgb[i]!), `下端 = 底色 Orange3（通道 ${i}）`).toBeLessThanOrEqual(0.5)
    expect.soft(Math.abs(topColour!.rgb[i]! - lighten(baseRgb[i]!)), `上端 = 底色提亮 0.2（通道 ${i}）`).toBeLessThanOrEqual(1)
  }
  expect.soft(bottomColour!.alpha, '下端不透明').toBe(1)

  expectPainting(layer, '跳过按钮')
  // 速度 ≥ max(0.5, …) × 50 = 25 单位/秒（v2 的 `Math.Max(0.5f, SpeedMultiplier)`）。
  expect.soft(speedOf(layer.shapes[0]!), '速度下限 25 单位/秒').toBeGreaterThanOrEqual(25 - 0.1)
  await expectAnimationAdvances(page, '[data-testid="skip-button"] [data-triangles]', '跳过按钮')
  expect(errors).toEqual([])
})

/** 暂停层 / 失败层共用的读法与断言。`rootTestId` 下每个 `.menu-button` 各有一层 v1 三角纹。 */
async function expectMenuButtonTriangles(page: Page, rootTestId: string): Promise<void> {
  const root = `[data-testid="${rootTestId}"]`
  // 等进场淡入、按钮宽度测量落定（三角纹层在 `bind:clientWidth` 量到宽度后才有三角形）。
  await expect(page.locator(`${root} .menu-button`).first()).toBeVisible()
  await expect.poll(async () => (await readLayers(page, root, 'button')).every((l) => Number(l.data.count) > 0), { timeout: 10_000 }).toBe(true)
  const buttons = await page.locator(`${root} .menu-button`).count()
  const layers = await readLayers(page, root, 'button')
  expect(buttons, '至少有按钮').toBeGreaterThanOrEqual(2)
  // 46c：游玩中工具栏隐藏，菜单的单位是外层 s1 = min(W/1024, H/768)；三角纹的宽以单位计（像素 ÷ s1）。
  const vp = page.viewportSize()!
  const s1 = Math.min(vp.width / 1024, vp.height / 768)
  expect(layers.length, '每个按钮各有一层三角纹').toBe(buttons)

  for (const [i, layer] of layers.entries()) {
    const what = `${rootTestId} 按钮 ${i}`
    expect.soft(layer.data.triangles, `${what}：Triangles（v1）`).toBe('v1')
    expect.soft(layer.data.triangleScale, `${what}：TriangleScale 4`).toBe('4')
    expect.soft(layer.data.velocity, `${what}：Velocity 缺省 1`).toBe('1')
    expect.soft(layer.data.clamp, `${what}：ClampAxes = Y`).toBe('y')
    // 数量 = trunc(色块宽 × 70 × 0.002 ÷ 16)（单位），色块闲置宽 = 行宽 × 0.8。
    const expectedCount = Math.trunc(((layer.host.width / s1) * 0.8 * 70 * 0.002) / 16)
    expect.soft(Number(layer.data.count), `${what}：数量 = trunc(${layer.host.width} ÷ ${s1} × 0.8 × 70 × 0.002 ÷ 16)`).toBe(expectedCount)
    expect.soft(layer.ramp, `${what}：v1 没有渐变`).toBe(false)
    const shapes = layer.shapes
    expect.soft(shapes.length, `${what}：三角形个数与 data-count 一致`).toBe(expectedCount)
    expectPainting(layer, what)

    // 颜色 = 按钮色 × (0.88 … 1.0)：ColourDark = Gray(0.88)、ColourLight = 白，整层乘按钮色（`rgb(from currentColor …)`，探针解析出来的就是乘过的色）。
    const [dark, light] = layer.colours
    expect(dark && light, `${what}：读得到两端色`).toBeTruthy()
    for (let c = 0; c < 3; c++) {
      const base = layer.host.rgb[c]!
      expect.soft(Math.abs(dark!.rgb[c]! - base * 0.88), `${what}：ColourDark 通道 ${c} = 按钮色 × 0.88`).toBeLessThanOrEqual(1)
      expect.soft(Math.abs(light!.rgb[c]! - base), `${what}：ColourLight 通道 ${c} = 按钮色`).toBeLessThanOrEqual(1)
    }
    // 深浅是随机的（每个三角形在两端之间各取一处），不是纯色。
    const shades = shapes.map((s) => s.shade)
    expect.soft(Math.max(...shades) - Math.min(...shades), `${what}：三角形深浅不一`).toBeGreaterThan(0.05)

    // 速度 = max(0.5, scale) × Velocity × 50 ÷ TriangleScale，scale = 三角形高 ÷ 86.6。
    for (const s of shapes) {
      const scale = s.height / 86.6
      expect.soft(speedOf(s), `${what}：速度`).toBeCloseTo((Math.max(0.5, scale) * 1 * 50) / 4, 0)
    }
    // 抵消色块的斜切：画布的屏幕包围盒宽 = 它自己的排版宽（斜切过的话会多出 高 × 0.2）。
    expect.soft(layer.unshearDelta, `${what}：三角纹直立，不随色块斜切`).toBeLessThan(0.6)
  }

  // 层序：字在三角纹之上（三角纹层 `pointer-events: none`，用层叠顺序判断，不用命中测试）；三角纹与色块的先后在视觉轮里看。
  expect.soft(await paintsAbove(page, `${root} .menu-button .label`, `${root} .menu-button .tri-block`), `${rootTestId}：按钮的字应盖在三角纹之上`).toBe(true)

  // 几何与 `::after` 色块一致，悬停时一起变宽到 0.9（官方 ColourContainer 的宽度，三角纹在它里面）。
  await page.locator(`${root} .menu-button`).nth(1).hover()
  await page.waitForTimeout(600)
  const widths = await page.evaluate((sel) => {
    const button = document.querySelectorAll(`${sel} .menu-button`)[1] as HTMLElement
    const block = button.querySelector('.tri-block') as HTMLElement
    return {
      block: parseFloat(getComputedStyle(block).width),
      after: parseFloat(getComputedStyle(button, '::after').width),
      button: button.getBoundingClientRect().width,
      overflow: getComputedStyle(block).overflow,
    }
  }, root)
  expect.soft(Math.abs(widths.block - widths.after), `${rootTestId}：悬停时三角纹载体与色块同宽`).toBeLessThan(0.6)
  expect.soft(widths.after / widths.button, `${rootTestId}：悬停时色块宽 0.9`).toBeCloseTo(0.9, 2)
  expect.soft(widths.overflow, `${rootTestId}：沿平行四边形裁剪`).toBe('hidden')
}

test('暂停层：每个按钮的色块里有 Triangles（v1，TriangleScale 4，灰 0.88 → 白乘按钮色，ClampAxes Y，反向斜切），循环动画，没有位图', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await startFromSelect(page)
  await waitForGameplayPlaying(page)
  const menu = page.getByTestId('pause-menu')
  await expect(async () => {
    if ((await menu.count()) === 0) await page.keyboard.press('Escape')
    await expect(menu).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 10_000, intervals: [300] })
  await expectMenuButtonTriangles(page, 'pause-menu')
  await expectAnimationAdvances(page, '[data-testid="pause-menu"] .menu-button [data-triangles]', '暂停层')
  expect(errors).toEqual([])
})

test('失败层：每个按钮的色块里同样有 Triangles（v1，参数同暂停层）', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, failerOsz())
  await startFromSelect(page)
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
  await expectMenuButtonTriangles(page, 'fail-menu')
  expect(errors).toEqual([])
})

test('评级小牌：结算页每个小牌里有 Triangles（v1，评级色 ±0.1，Velocity 0.25，64×32 排版 → 4 个），循环动画，没有位图', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await openLibraryWith(page, { name: '43n-rank.osz', mimeType: 'application/octet-stream', buffer: buildOsz(4_300_002) })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await startFromSelect(page)
  await playSliderRound(page, 'none')

  const badges = page.locator('[data-testid^="results-rank-badge-"]')
  await expect(badges.first()).toBeAttached()
  const badgeCount = await badges.count()
  expect(badgeCount, '结算页有评级小牌').toBeGreaterThanOrEqual(4)
  const layers = await readLayers(page, '[data-testid="results-accuracy-circle"]', 'rank')
  expect(layers.length, '每个小牌各有一层三角纹').toBe(badgeCount)

  for (const [i, layer] of layers.entries()) {
    const what = `小牌 ${i}`
    expect.soft(layer.data.triangles, `${what}：Triangles（v1）`).toBe('v1')
    expect.soft(layer.data.count, `${what}：trunc(64 × 32 × 0.002) = 4`).toBe('4')
    expect.soft(layer.data.triangleScale, `${what}：TriangleScale 缺省 1`).toBe('1')
    expect.soft(layer.data.velocity, `${what}：Velocity 0.25`).toBe('0.25')
    expect.soft(layer.data.clamp, `${what}：ClampAxes 缺省 Both`).toBe('both')
    const shapes = layer.shapes
    expectPainting(layer, what)
    // 颜色：ColourDark = 评级色 ÷ 1.1（Darken(0.1)），ColourLight = × 1.1（Lighten(0.1)，截断到 255）。底色读 `.drawable-rank` 的 background-color（不含祖先的不透明度）。
    const [dark, light] = layer.colours
    expect(dark && light, `${what}：读得到两端色`).toBeTruthy()
    for (let c = 0; c < 3; c++) {
      const base = layer.host.rgb[c]!
      expect.soft(Math.abs(dark!.rgb[c]! - base / 1.1), `${what}：ColourDark 通道 ${c} = 评级色 ÷ 1.1`).toBeLessThanOrEqual(1.5)
      expect.soft(Math.abs(light!.rgb[c]! - Math.min(255, base * 1.1)), `${what}：ColourLight 通道 ${c} = 评级色 × 1.1`).toBeLessThanOrEqual(1.5)
    }
    // 速度 = max(0.5, scale) × 0.25 × 50 ÷ 1（TriangleScale 1，scale = 三角形高 ÷ 86.6）。
    for (const s of shapes) expect.soft(speedOf(s), `${what}：速度`).toBeCloseTo(Math.max(0.5, s.height / 86.6) * 0.25 * 50, 0)
  }
  // 至少一个小牌上的三角形深浅不一（在 ∓0.1 两端之间各取一处，不是同一个颜色）。
  const spread = layers.some((layer) => {
    const shades = layer.shapes.map((s) => s.shade)
    return Math.max(...shades) - Math.min(...shades) > 0.2
  })
  expect.soft(spread, '同一个小牌上的三角形深浅不一').toBe(true)

  // 字母盖在三角纹之上。
  expect.soft(
    await paintsAbove(page, '[data-testid^="results-rank-badge-"] .drawable-rank-letter', '[data-testid^="results-rank-badge-"] [data-triangles]'),
    '评级字母应盖在三角纹之上',
  ).toBe(true)
  expect(errors).toEqual([])
})
