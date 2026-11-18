// 05f 第一阶段：主菜单按钮的底色与投影、白色加法层（按下 / 触发）、悬停放大与占位、标签透明度随宽度、
// 图标随拍；logo 的阴影无彩色。逐条照官方，行号经 `.tmp/05f/evidence/seg1/official-*.txt` 核过。
//
// **第二阶段起开浏览器跑**（2026-10-30，seg2）。每条用例下面的 `拔线：`
// 行是端到端的变异：在 `.tmp` 副本里只改那一处，对应用例必须红，改回去必须绿。不要在工作树里拔。
//
// 官方出处（`osu.Game/Screens/Menu/`，pinned-b11b274d）：
//   MainMenuButton.cs:34-36    BOUNCE_COMPRESSION 0.9、HOVER_SCALE 1.2、BOUNCE_ROTATION 8
//   MainMenuButton.cs:98-110   background 容器：Masking = true（:102）；EdgeEffect 阴影（:104-110）黑 0.2、Roundness 5、Radius 8
//   MainMenuButton.cs:121-128  boxHoverLayer：白、Additive（:125）、平时 Alpha 0（:128）
//   MainMenuButton.cs:167-181  CreateBackground：Box，Colour = accentColour（:173）；Shear = WEDGE_WIDTH / initialSize.Y（:181）
//   MainMenuButton.cs:197-215  OnNewBeat：`if (!IsHovered) return`（:201）；icon 旋转（:205）；上移 -10、缩放 1.2 再回落压到 (1.2, 1.08)（:207-213）；rightward 翻转（:215）
//   MainMenuButton.cs:218-229  OnHover：仅展开态（:220）；duration = TimeUntilNextBeat（:222）；icon 转向与压缩（:224-226）；ResizeTo(1.5x, 500, OutElastic)（:229）
//   MainMenuButton.cs:234-242  OnHoverLost：icon 复位（:236-239）；展开态才 ResizeTo(initialSize, 500, OutElastic)（:241-242）
//   MainMenuButton.cs:252-256  OnMouseDown：boxHoverLayer.FadeTo(0.1, 1000, OutQuint)（:254）
//   MainMenuButton.cs:258-262  OnMouseUp：FadeTo(0, 1000, OutQuint)（:260）
//   MainMenuButton.cs:264-294  OnClick（:266）、OnKeyDown（:277）都调 trigger()：Alpha = 0.9（:292），FadeOut(800, OutExpo)（:293）
//   MainMenuButton.cs:301-305  Update：content.Alpha = clamp((宽 / 初始宽 - 0.5) / 0.3, 0, 1)（:303）
//   ButtonSystem.cs:38-39      BUTTON_WIDTH 140、WEDGE_WIDTH 20（原始宽 = 140 + 20 = 160，见 MainMenuButton.cs:74）
//   ButtonSystem.cs:112        设置按钮 Color4(85, 85, 85) = #555555
//   ButtonSystem.cs:134        LogoFacade.With(Scale 0.74) 作为按钮区子项（本实现的占位宽取满直径，见报告）
//   ButtonSystem.cs:137        buttonArea.Flow.CentreTarget = LogoFacade（按钮围着 logo 占位排）
//   OsuLogo.cs:39-41           logo 阴影烘在贴图里，无彩色外发光
//
// 下面每条用例的 `拔线：` 与 `预期` 是第二阶段要核的。`预期` 写的是当前实现上应得的结果。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { decodePng } from './helpers/pngTools'
import { readBothPreferences, readMenuHover } from './helpers/reducedMotion46j'
import { waitForLogoSettled } from './helpers/sharedLogo05e'
import { Easing, applyEasing } from '../src/storyboard/easing.ts'
import { readScreenUnit, screenUnitFor } from './helpers/screenUnit117'

/** `MainMenuButton.cs:229`、`:241-242`。 */
const RESIZE_MS = 500
/**
 * 117（A-01）：主菜单的长度都是官方屏幕单位，屏幕上乘 u（`--u`，`src/screens/menu/menuUnit.ts`）。本文件全部用例跑在配置的缺省视口 1280×720
 * （u = 0.888671875），`enterMenu` 核对实际视口的 u 与它相同；下面的「× U」把官方单位换成屏幕 px。
 */
const U = screenUnitFor(1280, 720)
/** 原始（展开）宽 = 官方 `initialSize` = `BUTTON_WIDTH` 140 + `WEDGE_WIDTH` 20（`MainMenuButton.cs:74`、`ButtonSystem.cs:38-39`）。 */
const INITIAL_WIDTH = 160 * U
/** 悬停宽 = `INITIAL_WIDTH` × 1.5（`MainMenuButton.cs:229`）。 */
const HOVER_WIDTH = 240 * U
/** 按钮投影的模糊半径（`MainMenuButton.cs:109`，Radius 8 个屏幕单位）。 */
const SHADOW_RADIUS_UNITS = 8
const SHADOW_RADIUS_PX = SHADOW_RADIUS_UNITS * U

interface Frame {
  readonly t: number
  readonly w: number
  /** 187：此刻舞台（`.screen-fit`）的缩放；`w` 是屏上宽，除以它才是官方 `background.Width` 所在的布局空间。 */
  readonly scale: number
  readonly op: number
  readonly after: number
  readonly iY: number
  readonly rot: number
}

interface Recording {
  readonly frames: Frame[]
  readonly enterT: number | null
  readonly leaveT: number | null
  readonly clickT: number | null
}

/**
 * 在页内每帧记录一个按钮：宽度、标签透明度、白层透明度、图标位移与旋转。时间零点是录制开始（`t`、`enterT` 等都相对它）。
 * 录制器先装好，再执行 `start`——否则 pointerenter 之类的瞬时事件会漏掉。
 */
async function record(page: Page, role: 'settings' | 'play', durationMs: number, start: () => Promise<void>): Promise<Recording> {
  await page.evaluate(
    ({ role, durationMs }) => {
      const el = document.querySelector(`[data-testid="menu-button-${role}"]`) as HTMLElement | null
      if (!el) throw new Error(`no button ${role}`)
      const label = el.querySelector('.mm-button-label') as HTMLElement
      const icon = el.querySelector('.mm-button-icon') as HTMLElement
      const fill = el.querySelector('.mm-button-fill') as HTMLElement
      const stage = document.querySelector('[data-testid="screen-fit"]') as HTMLElement
      const rec = {
        done: false,
        t0: performance.now(),
        frames: [] as Array<{ t: number; w: number; scale: number; op: number; after: number; iY: number; rot: number }>,
        marks: { enter: null as number | null, leave: null as number | null, click: null as number | null },
      }
      el.addEventListener('pointerenter', () => {
        rec.marks.enter ??= performance.now()
      })
      el.addEventListener('pointerleave', () => {
        rec.marks.leave = performance.now()
      })
      el.addEventListener('click', () => {
        rec.marks.click ??= performance.now()
      })
      const step = (): void => {
        const now = performance.now()
        const parts = icon.style.getPropertyValue('translate').split(' ')
        rec.frames.push({
          t: now - rec.t0,
          w: el.getBoundingClientRect().width,
          scale: Number.parseFloat(getComputedStyle(stage).scale) || 1, // `scale: none`（恒等）解析不出数
          op: Number(getComputedStyle(label).opacity),
          after: Number(getComputedStyle(fill, '::after').opacity),
          iY: parseFloat(parts[1] ?? '0') || 0,
          rot: parseFloat(icon.style.getPropertyValue('rotate')) || 0,
        })
        if (now - rec.t0 < durationMs) requestAnimationFrame(step)
        else rec.done = true
      }
      ;(window as unknown as { __rec?: typeof rec }).__rec = rec
      requestAnimationFrame(step)
    },
    { role, durationMs },
  )
  await start()
  await page.waitForFunction(() => (window as unknown as { __rec?: { done: boolean } }).__rec?.done === true, undefined, {
    timeout: durationMs + 5000,
  })
  return page.evaluate((): Recording => {
    const rec = (
      window as unknown as {
        __rec: { t0: number; frames: Frame[]; marks: { enter: number | null; leave: number | null; click: number | null } }
      }
    ).__rec
    const rel = (v: number | null): number | null => (v === null ? null : v - rec.t0)
    return {
      frames: rec.frames,
      enterT: rel(rec.marks.enter),
      leaveT: rel(rec.marks.leave),
      clickT: rel(rec.marks.click),
    }
  })
}

async function enterMenu(page: Page): Promise<void> {
  expect(await readScreenUnit(page), '本文件按 1280×720 的屏幕单位换算（见 U 的注释）').toBeCloseTo(U, 9)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
}

/** 点 logo 展开，等 150 ms 延迟与 500 ms 过渡落定（宽度到原始宽 160），再把指针移开。 */
async function expandMenu(page: Page): Promise<void> {
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await expect
    .poll(() => page.evaluate(() => document.querySelector('[data-testid="menu-button-play"]')!.getBoundingClientRect().width))
    .toBeGreaterThan(INITIAL_WIDTH - 1)
  await page.mouse.move(2, 2)
  await page.waitForTimeout(700)
}

async function rectOf(page: Page, selector: string): Promise<{ left: number; right: number; width: number; centre: number }> {
  const box = await page.locator(selector).boundingBox()
  if (!box) throw new Error(`no box for ${selector}`)
  return { left: box.x, right: box.x + box.width, width: box.width, centre: box.x + box.width / 2 }
}

/** 官方宽度动画（经本仓的 `applyEasing`，不另写一份）：宽度从 `from` 到 `to`，`elapsed` 毫秒后的值。 */
function expectedWidth(elapsed: number, from: number, to: number): number {
  if (elapsed >= RESIZE_MS) return to
  return from + (to - from) * applyEasing(Easing.OutElastic, Math.max(0, elapsed) / RESIZE_MS)
}

/**
 * 本次运行实测的帧间隔：页内 rAF 采样相邻时间差排序后取中位数。按帧计时的容差一律从它推出，不写死 16.7 或 31.3
 * （`tools/local/README.md`：按帧计时的阈值从本次运行实测的帧间隔推出；远端约 21 ms，本机 `--gpu` 约 31 ms，加载 16 个忙等进程后 50 ms 以上）。
 */
function medianFrameMs(frames: readonly { readonly t: number }[]): number {
  const gaps = frames.slice(1).map((f, i) => f.t - frames[i]!.t).sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)] ?? Number.NaN
}

/**
 * 第 `i` 帧的宽度读数最多可能落后宽度的真实值多少毫秒。读数来自页内 rAF 回调里的 `getBoundingClientRect()`，读到的是产品自己的 rAF 回调
 * （`MainMenuButton.svelte` 的 `tick`）最近一次写下的宽度；产品的回调与采样回调在同一帧里先后执行时，读数落后一个回调间隔，
 * 采样回调排在产品之前时落后上一帧的整个间隔（负载下个别帧很长，所以取本帧自己的间隔，不取中位数）。再加一个中位帧长，盖住同一帧里两个回调之间的距离。
 * 间隔均匀时就是两帧。
 */
function readingLagMs(frames: readonly { readonly t: number }[], i: number, frameMs: number): number {
  const gap = i > 0 ? frames[i]!.t - frames[i - 1]!.t : frameMs
  return gap + frameMs
}

/**
 * 容差：读数落后 `lagMs` 以内的任何值都算对，所以允许的偏差是「此刻」的期望值与「落后 0 到 `lagMs` 毫秒」的期望值之间的最大差，再加 2px 的取整。
 * 不能只比「此刻」与「落后整整 `lagMs`」两个端点：OutElastic 不是单调的，在峰谷附近两个端点的值可能恰好接近，而中间某个落后量的差已经很大
 * （远端 U6 在 t = 88 ms 读到 132.1 对官方 139.6：落后约 13 ms 就会这样，端点差只有 4 px，旧容差 6 px 把它判成了红）。
 */
function widthTolerance(elapsed: number, from: number, to: number, lagMs: number): number {
  const now = expectedWidth(elapsed, from, to)
  let worst = 0
  for (let lag = 0; lag <= lagMs; lag += 0.5) worst = Math.max(worst, Math.abs(now - expectedWidth(Math.max(0, elapsed - lag), from, to)))
  return worst + 2
}

/**
 * 官方标签透明度公式（`MainMenuButton.cs:301-305`：`content.Alpha = clamp((background.Width / initialSize.X - 0.5) / 0.3)`）。
 * 187：`background.Width` 与 `initialSize.X` 同在布局空间里；屏上宽含舞台缩放（Initial 态与工具栏滑动中比布局宽大约 5%），所以先除以 `scale`。
 */
function expectedLabelOpacity(screenWidth: number, scale: number): number {
  return Math.min(1, Math.max(0, (screenWidth / scale / INITIAL_WIDTH - 0.5) / 0.3))
}

function hueOf(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => v / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  if (d === 0) return 0
  let h: number
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return (h * 60 + 360) % 360
}

function circularDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

async function afterOpacity(page: Page, role: 'settings' | 'play'): Promise<number> {
  return page.evaluate((r) => {
    const fill = document.querySelector(`[data-testid="menu-button-${r}"] .mm-button-fill`) as HTMLElement
    return Number(getComputedStyle(fill, '::after').opacity)
  }, role)
}

test.describe('05f 主菜单按钮底色、投影与悬停（第二阶段，开浏览器）', () => {
  // 50h：按钮宽、占位位置、悬停宽度随时间都是按钮系统自己的版式，开机即关菜单视差，屏幕坐标 = 版式坐标（理由见 `parallaxOffAtBoot`）。
  test.use({ storageState: parallaxOffAtBoot })
  test('U1 底色与投影（计算样式）：背景图 none；设置 #555555；开始游玩 --accent；黑 0.2、模糊 8px', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的 `.mm-button[data-role='play'] .mm-button-fill` 底色改回 linear-gradient → 应红。
    const errors = collectPageErrors(page)
    await enterMenu(page)

    const read = await page.evaluate(() => {
      const of = (role: string): { image: string; colour: string; shadow: string } => {
        const fill = document.querySelector(`[data-testid="menu-button-${role}"] .mm-button-fill`) as HTMLElement
        const cs = getComputedStyle(fill)
        return { image: cs.backgroundImage, colour: cs.backgroundColor, shadow: cs.boxShadow }
      }
      const probe = document.createElement('div')
      probe.style.background = 'var(--accent)'
      document.body.appendChild(probe)
      const accent = getComputedStyle(probe).backgroundColor
      probe.remove()
      return { settings: of('settings'), play: of('play'), accent }
    })

    expect(read.settings.image, '设置：背景是纯色，不是渐变（官方 Box）').toBe('none')
    expect(read.play.image, '开始游玩：背景是纯色，不是渐变').toBe('none')
    expect(read.settings.colour, '设置底色 = #555555（ButtonSystem.cs:112）').toBe('rgb(85, 85, 85)')
    // 05e（D403）：文字改白色后 `--accent`（rgb(154, 90, 226)）压白字只有 4.25:1，不到正文线 4.5:1；同色相、同饱和度把明度从 62% 降到 56%
    // （`hsl(268 70% 56%)` = rgb(138, 64, 221)，白字 5.4:1，见 `tests/05e-shared-logo-handoff.spec.ts` 的 D403 一条）。仍是官方的纯色 Box，没有渐变。
    expect(read.play.colour, '开始游玩底色 = hsl(accent-h 70% 56%)（accentColour 压暗一档，D403）').toBe('rgb(138, 64, 221)')
    expect(read.accent, '`--accent` 本身没改（别处仍用它）').toBe('rgb(154, 90, 226)')
    // 117（A-01）：Radius 8 是屏幕单位，计算样式里是 8u px（浏览器取到 1/64 px 左右）。
    const shadowRe = /^rgba\(0, 0, 0, 0\.2\) 0px 0px ([\d.]+)px 0px$/
    for (const [name, sh] of [
      ['设置', read.settings.shadow],
      ['开始游玩', read.play.shadow],
    ] as const) {
      const m = shadowRe.exec(sh)
      expect(m, `${name}：黑 0.2、无偏移（MainMenuButton.cs:104-110），实际 ${sh}`).not.toBeNull()
      expect(Number(m![1]), `${name}：模糊 Radius 8u`).toBeCloseTo(SHADOW_RADIUS_PX, 1)
    }
    expect(errors).toEqual([])
  })

  test('U2 logo 阴影无彩色分量（球 .menu-logo-ball 每一层颜色 R = G = B）', async ({ page }) => {
    // 拔线：MenuLogo.svelte 的 `.menu-logo` 两层外发光改回 hsl(var(--accent-h, 268) …) → 应红。
    const errors = collectPageErrors(page)
    await enterMenu(page)

    // 117：`menu-logo` 改成透明的命中区，球（含阴影）是里面的 `menu-logo-ball`（随悬停 / 节拍缩放，命中区不动）。
    const shadow = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="menu-logo-ball"]')!).boxShadow)
    const colours = [...shadow.matchAll(/rgba?\(([^)]*)\)/g)].map((m) => m[1]!.split(',').slice(0, 3).map((v) => Number(v.trim())))
    expect(colours.length, `logo 阴影应有颜色层，实际 ${shadow}`).toBeGreaterThanOrEqual(2)
    for (const [r, g, b] of colours) {
      expect([r, g, b], `阴影层颜色应无彩色，实际 ${shadow}`).toEqual([r, r, r])
    }
    expect(errors).toEqual([])
  })

  test('U3 logo 外圈像素色相不随 --accent-h 改变（仪器：截图，外圈环带 115 与 125 px）', async ({ page }) => {
    // 拔线：同 U2 → 应红（彩色外发光随 --accent-h 变色）。
    // 假定：静息时频谱环（LogoVisualiser）不画在这个环带上。第二阶段若 U3 误红，先查这个假定。
    const errors = collectPageErrors(page)
    await enterMenu(page)

    const logoBox = await page.locator('[data-testid="menu-logo"]').boundingBox()
    if (!logoBox) throw new Error('no logo box')
    const cx = logoBox.x + logoBox.width / 2
    const cy = logoBox.y + logoBox.height / 2
    const ballR = (await waitForLogoSettled(page)).diameter / 2

    const ringHue = async (): Promise<number> => {
      const png = decodePng(await page.screenshot({ type: 'png' }))
      const viewportWidth = await page.evaluate(() => window.innerWidth)
      const k = png.width / viewportWidth
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let deg = 0; deg < 360; deg += 10) {
        // 134：球径 432.4 个屏幕单位以后，原来写死的 115 / 125 px 落进了球里；环带按球半径取 1.23 r 与 1.33 r（与原先相对球边的位置相同）。
        for (const radius of [1.23 * ballR, 1.33 * ballR]) {
          const x = Math.round((cx + radius * Math.cos((deg * Math.PI) / 180)) * k)
          const y = Math.round((cy + radius * Math.sin((deg * Math.PI) / 180)) * k)
          if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue
          const [pr, pg, pb] = png.getPixel(x, y)
          r += pr
          g += pg
          b += pb
          n += 1
        }
      }
      expect(n, '环带取样点数').toBeGreaterThan(40)
      return hueOf([Math.round(r / n), Math.round(g / n), Math.round(b / n)])
    }

    const before = await ringHue()
    await page.evaluate(() => document.documentElement.style.setProperty('--accent-h', '120'))
    await page.waitForTimeout(100)
    const after = await ringHue()
    await page.evaluate(() => document.documentElement.style.removeProperty('--accent-h'))

    expect(circularDiff(before, after), `环带色相 ${before.toFixed(1)}° → ${after.toFixed(1)}°`).toBeLessThanOrEqual(5)
    expect(errors).toEqual([])
  })

  test('U4 不悬停时布局对称：占位居中，按钮咬进占位 20px（宽 160）', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的两条 `justify-self` 删掉 → 应红（两个按钮都从左缘排，占位偏开）。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    const stage = await rectOf(page, '[data-testid="main-menu"]')
    const facade = await rectOf(page, '.mm-logo-facade')
    const settings = await rectOf(page, '[data-testid="menu-button-settings"]')
    const play = await rectOf(page, '[data-testid="menu-button-play"]')

    expect(settings.width).toBeCloseTo(INITIAL_WIDTH, 0)
    expect(play.width).toBeCloseTo(INITIAL_WIDTH, 0)
    // 05e（D308）：按钮行整行左移 `WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4)`（`ButtonSystem.cs:72`），占位仍在行的正中。
    // 134：SizeForFlow = 贴图边长 460（`OsuLogo.cs:59`，本仓代用值），此前是 200 / 0.94。
    const rowOffset = U * (20 * 2 - (140 + 460 / 4))
    expect(facade.centre, '占位中心 = 舞台中心 + 行偏移（行内居中）').toBeCloseTo(stage.centre + rowOffset, 0)
    expect(settings.right, '设置右缘咬进占位 20u（WEDGE_WIDTH）').toBeCloseTo(facade.left + 20 * U, 0)
    expect(play.left, '开始游玩左缘咬进占位 20u').toBeCloseTo(facade.right - 20 * U, 0)
    expect(errors).toEqual([])
  })

  test('U5 悬停放大：只朝远离占位的方向长到 240，OutElastic 500 ms；占位不动', async ({ page }) => {
    // 拔线 A：MainMenu.svelte 的 `.mm-row` 改回 flex + justify-content: center → 应红（占位随宽度移动）。
    // 拔线 B：MainMenuButton.svelte 的 HOVER_WIDTH_RATIO 改 1.3 → 应红。
    // 拔线 C：expectedWidth 的缓动换成 Easing.Out（OutQuad）后、实现不变 → 仪器自检或曲线检查应红（两种曲线被分开）。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    const facadeBefore = await rectOf(page, '.mm-logo-facade')
    const settingsBefore = await rectOf(page, '[data-testid="menu-button-settings"]')
    const playBefore = await rectOf(page, '[data-testid="menu-button-play"]')

    // 仪器自检要的「能分开 OutElastic 与 OutQuad 的采样」不够时（帧间隔大、采样稀，例如加载了忙等进程）：离开、等收回、重新悬停再录一轮，
    // 累计到 ≥ 3 或到轮数上限（4 轮）。每一轮的逐帧断言都照做，不放宽。容差里的帧长是本次运行实测的帧间隔中位数（见 `medianFrameMs`），不写死。
    const MAX_ROUNDS = 4
    let discriminating = 0
    let rounds = 0
    const frameMsSeen: string[] = []
    while (rounds < MAX_ROUNDS && discriminating < 3) {
      if (rounds > 0) {
        await page.mouse.move(2, 2)
        await page.waitForTimeout(RESIZE_MS + 200)
      }
      rounds += 1
      const rec = await record(page, 'settings', 800, () => page.getByTestId('menu-button-settings').hover({ force: true }))
      expect(rec.enterT, '悬停事件应被页面捕获').not.toBeNull()
      const t0 = rec.enterT!
      const frameMs = medianFrameMs(rec.frames)
      frameMsSeen.push(frameMs.toFixed(1))
      for (const [i, f] of rec.frames.entries()) {
        const e = f.t - t0
        if (e < 0) {
          expect(Math.abs(f.w - INITIAL_WIDTH), `悬停前宽度应是 160，实际 ${f.w.toFixed(1)}`).toBeLessThanOrEqual(1)
        } else if (e >= RESIZE_MS + 100) {
          expect(Math.abs(f.w - HOVER_WIDTH), `悬停稳定后宽度应是 240，实际 ${f.w.toFixed(1)}`).toBeLessThanOrEqual(1)
        } else {
          const exact = expectedWidth(e, INITIAL_WIDTH, HOVER_WIDTH)
          const tol = widthTolerance(e, INITIAL_WIDTH, HOVER_WIDTH, readingLagMs(rec.frames, i, frameMs))
          expect(Math.abs(f.w - exact), `t=${e.toFixed(0)} ms 宽度 ${f.w.toFixed(1)}，官方 ${exact.toFixed(1)}（容差 ${tol.toFixed(1)}，帧间隔中位数 ${frameMs.toFixed(1)} ms）`).toBeLessThanOrEqual(tol)
          const quad = INITIAL_WIDTH + (HOVER_WIDTH - INITIAL_WIDTH) * applyEasing(Easing.Out, Math.min(1, e / RESIZE_MS))
          if (Math.abs(exact - quad) > tol) discriminating += 1
        }
      }
    }
    test.info().annotations.push({ type: 'u5-reading', description: `轮数 ${rounds}，可分辨采样 ${discriminating}，各轮帧间隔中位数 ${frameMsSeen.join(' / ')} ms` })
    expect(discriminating, '仪器自检：这些采样能把 OutElastic 与 OutQuad 分开（否则换了缓动也会过）').toBeGreaterThanOrEqual(3)

    const settingsAfter = await rectOf(page, '[data-testid="menu-button-settings"]')
    const playAfter = await rectOf(page, '[data-testid="menu-button-play"]')
    const facadeAfter = await rectOf(page, '.mm-logo-facade')
    expect(settingsAfter.width).toBeCloseTo(HOVER_WIDTH, 0)
    expect(settingsAfter.left, '设置只向左长 80（240 − 160）').toBeCloseTo(settingsBefore.left - (HOVER_WIDTH - INITIAL_WIDTH), 0)
    expect(settingsAfter.right, '设置右缘（靠占位那一侧）不动').toBeCloseTo(settingsBefore.right, 0)
    expect(playAfter.width, '开始游玩宽度不变').toBeCloseTo(playBefore.width, 0)
    expect(facadeAfter.centre, '占位不动').toBeCloseTo(facadeBefore.centre, 0)
    expect(errors).toEqual([])
  })

  test('U6 离开悬停收回：OutElastic 500 ms 回到 160', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的 endHover() 里删掉 `if (expanded) resizeTo(INITIAL_WIDTH, now)` → 应红。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)
    await page.getByTestId('menu-button-settings').hover({ force: true })
    await page.waitForTimeout(700)

    const rec = await record(page, 'settings', 800, () => page.mouse.move(2, 2))
    expect(rec.leaveT, '离开事件应被页面捕获').not.toBeNull()
    const t0 = rec.leaveT!
    // 容差里的帧长是本次运行实测的帧间隔中位数（`medianFrameMs`），读数落后的窗口见 `readingLagMs`，不写死 60 Hz。
    const frameMs = medianFrameMs(rec.frames)
    let worstRatio = 0
    for (const [i, f] of rec.frames.entries()) {
      const e = f.t - t0
      if (e < 0 || e > RESIZE_MS + 100) continue
      const exact = expectedWidth(e, HOVER_WIDTH, INITIAL_WIDTH)
      const tol = widthTolerance(e, HOVER_WIDTH, INITIAL_WIDTH, readingLagMs(rec.frames, i, frameMs))
      worstRatio = Math.max(worstRatio, Math.abs(f.w - exact) / tol)
      expect(
        Math.abs(f.w - exact),
        `离开 t=${e.toFixed(0)} ms 宽度 ${f.w.toFixed(1)}，官方 ${exact.toFixed(1)}（容差 ${tol.toFixed(1)}，帧间隔中位数 ${frameMs.toFixed(1)} ms）`,
      ).toBeLessThanOrEqual(tol)
    }
    test.info().annotations.push({ type: 'u6-reading', description: `帧间隔中位数 ${frameMs.toFixed(1)} ms，${rec.frames.length} 帧；偏差 / 容差 最坏 ${worstRatio.toFixed(3)}` })
    const settingsEnd = await rectOf(page, '[data-testid="menu-button-settings"]')
    expect(settingsEnd.width).toBeCloseTo(INITIAL_WIDTH, 0)
    expect(errors).toEqual([])
  })

  test('U7 标签透明度随宽度（同一帧的宽度与透明度满足官方 clamp 公式，允许落后一帧；展开与收起都测）', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的 frame() 里删掉 labelEl.style.opacity 写入 → 应红（CSS 基础值 0，标签永远不显示）。
    const errors = collectPageErrors(page)
    await enterMenu(page)

    // 仪器自检：中段采样（透明度落在 (0.05, 0.95) 的帧）要 ≥ 3。标签透明度只在宽度约 82–126 px 之间是中间值，展开与收起各自只过这一段几十毫秒：
    // 本机 `--gpu` 的 rAF 约 32 Hz、远端约 21 Hz、加载忙等进程后更疏，一轮「展开 + 收起」常常只数到 2 个。不够时再来一轮「展开、收起」，累计到 ≥ 3 或到轮数上限（5 轮）。
    // 每一帧的公式断言（同一帧或落后一帧的宽度算出的透明度，差 ≤ 0.02）每一轮都照做，不放宽。
    const MAX_ROUNDS = 5
    let mid = 0
    let rounds = 0
    while (rounds < MAX_ROUNDS && mid < 3) {
      rounds += 1
      const open = await record(page, 'play', 1000, async () => { const b = (await page.getByTestId('menu-logo').boundingBox())!; await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2) }) // 真指针点在 logo 中心；不用 locator.click()：它的可操作性等待可能吃掉 1000 ms 录制窗口，展开就采不到了（run3 的 e9 因此 mid=0）
      const close = await record(page, 'play', 900, () => page.keyboard.press('Escape'))
      for (const rec of [open, close]) {
        const frames = rec.frames
        for (let i = 1; i < frames.length; i++) {
          const f = frames[i]!
          const prev = frames[i - 1]!
          const now = Math.abs(f.op - expectedLabelOpacity(f.w, f.scale))
          const lagged = Math.abs(f.op - expectedLabelOpacity(prev.w, prev.scale))
          expect(Math.min(now, lagged), `第 ${rounds} 轮 t=${f.t.toFixed(0)} ms：宽 ${f.w.toFixed(1)}，标签透明度 ${f.op.toFixed(3)}`).toBeLessThanOrEqual(0.02)
          if (f.op > 0.05 && f.op < 0.95) mid += 1
        }
      }
      expect(open.frames[open.frames.length - 1]!.op, `第 ${rounds} 轮展开落定后标签应不透明`).toBeGreaterThanOrEqual(0.98)
      expect(close.frames[close.frames.length - 1]!.op, `第 ${rounds} 轮收起落定后标签应透明`).toBeLessThanOrEqual(0.02)
    }
    test.info().annotations.push({ type: 'u7-reading', description: `轮数 ${rounds}，中段采样 ${mid}` })
    expect(mid, `展开与收起的过程中应有足够的中间透明度采样（否则没有测到公式的中段）；${rounds} 轮后只有 ${mid} 个`).toBeGreaterThanOrEqual(3)
    expect(errors).toEqual([])
  })

  test('U8 按下白层 0.1、松开回 0（1000 ms OutQuint；松开不点击）', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的 `.mm-button:global(.is-pressable):active .mm-button-fill::after` 的 opacity 0.1 删掉 → 应红。
    // 松开时指针已移开按钮，不触发 click，所以不会真的进入游玩。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    const playBox = await page.locator('[data-testid="menu-button-play"]').boundingBox()
    if (!playBox) throw new Error('no play box')
    await page.mouse.move(playBox.x + playBox.width / 2, playBox.y + playBox.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(1200)
    expect(await afterOpacity(page, 'play'), '按下 1200 ms 后白层应停在 0.1').toBeCloseTo(0.1, 1)

    await page.mouse.move(2, 2)
    await page.mouse.up()
    await page.waitForTimeout(100)
    const early = await afterOpacity(page, 'play')
    expect(early, `松开 100 ms 后白层应仍在淡出中（1000 ms 过渡），实际 ${early.toFixed(3)}`).toBeGreaterThanOrEqual(0.03)
    await page.waitForTimeout(1100)
    expect(await afterOpacity(page, 'play'), '松开 1200 ms 后白层应回到 0').toBeLessThan(0.01)
    expect(errors).toEqual([])
  })

  test('U9 点击闪：点击「设置」后、第一个宏任务之前（只跑微任务）白层 ≥ 0.8；闪后 900 ms 淡到 0（官方 trigger()）', async ({ page }) => {
    // 拔线 A：MainMenuButton.svelte 的触发效果里 `fillEl.animate(...)` 删掉 → 应红（白层不闪）。
    // 拔线 B：把触发效果改回「先清类、下一帧再起播」（`animate()` 包进 requestAnimationFrame）→ 应红（第一个宏任务时还没起播）。
    // 拔线 C：MainMenu.svelte 的 handleActivateSettings 里删掉 `settingsTriggers += 1` → 应红（点击仍会开设置，但不闪）。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    // 一次 page.evaluate：派发点击，只跑微任务（Svelte 的效果在微任务里起播），不让出宏任务，读白层；再等 900 ms 读尾部。
    // 不用 setTimeout(0) 当取样点：rAF 要等渲染帧，偶尔会赶在那一个 0 ms 定时器之前执行，拔线 B 就时红时绿。
    const flash = await page.evaluate(async (role) => {
      const el = document.querySelector(`[data-testid="menu-button-${role}"]`) as HTMLElement
      const fill = el.querySelector('.mm-button-fill') as HTMLElement
      const layer = (): number => Number(getComputedStyle(fill, '::after').opacity)
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      for (let i = 0; i < 10; i++) await Promise.resolve()
      const first = layer()
      await new Promise((r) => setTimeout(r, 900))
      return { first, tail: layer() }
    }, 'settings')
    expect(flash.first, '点击后、第一个宏任务之前（只跑微任务）白层应已 ≥ 0.8（官方同步置位 0.9）').toBeGreaterThanOrEqual(0.8)
    expect(flash.tail, '闪后 900 ms 白层应已到 0（800 ms OutExpo 淡出）').toBeLessThan(0.05)
    expect(errors).toEqual([])
  })

  test('U10 键盘回车也闪（聚焦「设置」按回车：同一个任务里起播 0.9 → 0、800 ms OutExpo 的白层动画）', async ({ page }) => {
    // 拔线 A：MainMenuButton.svelte 的触发效果里 `fillEl.animate(...)` 删掉 → 应红（回车仍开设置，白层不闪：第一个宏任务里找不到白层动画）。
    // 拔线 B：MainMenu.svelte 的 handleActivateSettings 里删掉 `settingsTriggers += 1` → 应红（同上）。
    // 拔线 C：把 `animateNow(...)` 包进 requestAnimationFrame（下一帧才起播）→ 应红（第一个宏任务里还没有动画）。
    // 回车是真按键，浏览器在它上面合成 click（detail 0），不能用 page.evaluate 里派发的合成事件代替；
    // 所以探针装在按钮上，读 click 之后的第一个宏任务，按键由 Playwright 发出。
    //
    // 229：判据不再读「第一个宏任务里的白层不透明度 ≥ 0.8」。点「设置」的第一次打开要在同一个点击任务里做完抽屉的首次样式与布局（约 1100 个元素，聚焦搜索框、读位置都强制布局），
    // 远端冷启动单跑量到 60–160 ms（暖态第二次打开仍有 26–38 ms）；动画在点击一开始就起播（startTime 比 click 晚 1–7 ms），
    // 那段主线程占用期间白层照时钟淡出，第一个宏任务到来时已经走了 60–160 ms（OutExpo 下 0.25–0.55）。这与「回车触发了闪」无关，只和首次打开的成本有关，
    // 所以整文件跑时（前面的用例让浏览器预热）多数是绿的、单跑必红。读动画本身：它在 click 的同一个任务里已经建好、起点贴着 click、关键帧 0.9 → 0、800 ms、OutExpo。
    // （官方 `trigger()` 是输入处理里同步置位 0.9，`MainMenuButton.cs:291-293`；「第一帧就画出 0.9」归主线程占用的问题，不在这条用例里量。）
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="menu-button-settings"]') as HTMLElement
      const fill = el.querySelector('.mm-button-fill') as HTMLElement
      const w = window as unknown as { __flash?: unknown }
      w.__flash = undefined
      el.addEventListener(
        'click',
        () => {
          const clickAt = performance.now() // 捕获阶段、在 Svelte 的委托处理之前
          setTimeout(() => {
            const anims = document
              .getAnimations()
              .filter((a) => a.effect instanceof KeyframeEffect && a.effect.target === fill && a.effect.pseudoElement === '::after')
            const a = anims[0]
            const eff = a?.effect as KeyframeEffect | undefined
            w.__flash = {
              count: anims.length,
              startOffset: a?.startTime == null ? null : Number(a.startTime) - clickAt,
              keyframes: eff ? eff.getKeyframes().map((k) => String(k.opacity)) : null,
              duration: eff ? Number(eff.getTiming().duration) : null,
              easing: eff ? String(eff.getTiming().easing) : null,
            }
          }, 0)
        },
        { once: true, capture: true },
      )
    })
    await page.getByTestId('menu-button-settings').focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => (window as unknown as { __flash?: unknown }).__flash !== undefined, undefined, { timeout: 5000 })
    const flash = (await page.evaluate(() => (window as unknown as { __flash?: unknown }).__flash)) as {
      count: number
      startOffset: number | null
      keyframes: string[] | null
      duration: number | null
      easing: string | null
    }
    expect(flash.count, '回车后的第一个宏任务里应已有一条白层（::after）动画').toBe(1)
    expect(flash.keyframes, '关键帧：0.9 → 0（官方同步置位 0.9，再 FadeOut）').toEqual(['0.9', '0'])
    expect(flash.duration, '800 ms（官方 FadeOut(800, OutExpo)）').toBe(800)
    expect(flash.easing, 'OutExpo').toBe('cubic-bezier(0.19, 1, 0.22, 1)')
    expect(flash.startOffset!, '动画在 click 的同一个任务里起播（不等下一帧）：起点距 click ≤ 15 ms').toBeLessThanOrEqual(15)
    test.info().annotations.push({ type: 'u10-reading', description: `起点距 click ${flash.startOffset!.toFixed(1)} ms` })
    expect(errors).toEqual([])
  })

  test('U11 悬停时图标随拍：上移约 10 px 再回到 0；旋转在 ±8° 之间交替（静息 60 BPM）', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的 BOUNCE_LIFT 改 0 → 应红。拔线 B：startBeat 里 rightward 不翻转 → 应红（旋转不交替）。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    const rec = await record(page, 'settings', 4200, () => page.getByTestId('menu-button-settings').hover({ force: true }))
    expect(rec.enterT, '悬停事件应被页面捕获').not.toBeNull()
    const after = rec.frames.filter((f) => f.t >= rec.enterT!)
    const ys = after.map((f) => f.iY)
    expect(Math.min(...ys), `一拍内图标最高应到约 -10 px，实际最小 ${Math.min(...ys).toFixed(2)}`).toBeLessThanOrEqual(-8)
    expect(Math.max(...ys), '图标不应被抬到正向').toBeLessThanOrEqual(1)
    const rots = after.map((f) => f.rot)
    expect(rots.some((v) => v <= -6), '应出现约 -8° 的旋转').toBe(true)
    expect(rots.some((v) => v >= 6), '应出现约 +8° 的旋转').toBe(true)
    // 交替（拔线 B 的判据）：第一拍之后，旋转要先到约 -8°，再回到约 +8°。hover 开始的 +8° 不算在内，只看拍子里的几次。
    const firstNeg = rots.findIndex((v) => v <= -6)
    expect(firstNeg, '第一拍之后应出现约 -8°').toBeGreaterThanOrEqual(0)
    expect(rots.slice(firstNeg + 1).some((v) => v >= 6), '第一拍（-8°）之后应回到约 +8°：旋转在两侧之间交替').toBe(true)
    expect(errors).toEqual([])
  })

  test('U13 按钮投影不被祖先裁掉（结构检查：投影模糊半径 8 px 之内的祖先不得有 overflow 裁剪）', async ({ page }) => {
    // 官方 background 是 Masking 容器，阴影画在遮罩之外（MainMenuButton.cs:102、:104-110）；本仓的 `.mm-button` 不裁剪（票面 R1），
    // 所以投影外缘之内的祖先都不得有非 visible 的 overflow。拔线：给 `.mm-button` 加回 `overflow: hidden` → 应红。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    for (const role of ['settings', 'play'] as const) {
      const clipping = await page.evaluate(({ r, blurPx }) => {
        const fill = document.querySelector(`[data-testid="menu-button-${r}"] .mm-button-fill`) as HTMLElement
        const f = fill.getBoundingClientRect()
        const bad: string[] = []
        let el: Element | null = fill.parentElement
        for (; el; el = el.parentElement) {
          const cs = getComputedStyle(el)
          if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
          const b = el.getBoundingClientRect()
          const blur = blurPx
          if (b.left > f.left - blur || b.right < f.right + blur || b.top > f.top - blur || b.bottom < f.bottom + blur) {
            bad.push(`${el.className || el.tagName}: overflow ${cs.overflowX}/${cs.overflowY}`)
          }
        }
        return bad
      }, { r: role, blurPx: SHADOW_RADIUS_PX })
      expect(clipping, `${role}：投影之内的裁剪祖先（阴影被裁）`).toEqual([])
    }
    expect(SHADOW_RADIUS_UNITS).toBe(8)
    expect(errors).toEqual([])
  })

  test('U12 减少动效：系统偏好为 reduce 时，悬停放大、图标弹跳与 logo 拍点照常播（与 no-preference 同一时刻读数相等）', async ({ browser }, testInfo) => {
    // 46j 撤掉了按减少动效偏好退回静态的分支（决策地图 Q8 裁定 (3)）：这里不再断言「reduce 下直接到 240、不弹跳」，改成两种偏好读数相等。
    test.setTimeout(180_000)
    const { reduce, noPreference } = await readBothPreferences(browser, testInfo, readMenuHover)
    expect(reduce, '悬停放大、图标与 logo 拍点的读数应与 no-preference 相等').toEqual(noPreference)
    expect(new Set(noPreference.map((f) => f.w)).size, 'no-preference 下宽度应在动（否则两边都静止也会相等）').toBeGreaterThan(2)
  })

  test('U14 整体透明度：收起为 0、展开落定为 1；收起时 500 ms 线性淡出（官方 FadeOut(500)），展开 500/6 ms 线性淡入', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的基础规则 `.mm-button` 的 `transition` 里删掉 `opacity var(--duration-menu-expand) linear` → 应红
    // （收起时透明度瞬间为 0，采样点全部落在 0，与线性淡出不符）。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    const opacityOf = (role: 'settings' | 'play'): Promise<number> =>
      page.evaluate((r) => Number(getComputedStyle(document.querySelector(`[data-testid="menu-button-${r}"]`)!).opacity), role)
    expect(await opacityOf('settings'), '收起态按钮整体不透明度为 0（官方 Alpha = 0，MainMenuButton.cs:94）').toBe(0)

    await expandMenu(page)
    expect(await opacityOf('settings'), '展开落定后不透明度为 1（设置）').toBe(1)
    expect(await opacityOf('play'), '展开落定后不透明度为 1（开始游玩）').toBe(1)

    // 收起：Escape 走 topLevel → initial。整体淡出是 CSS 过渡（`.mm-button` 基础规则的 `opacity var(--duration-menu-expand) linear`，官方 `FadeOut(500)`）。
    // 计时用这条过渡自己的时间轴，不用 keydown 的时刻当 0 点：keydown 到过渡起步之间隔着「状态变更 → 样式重算 → 下一帧才开始过渡」，
    // 远端实测落后 2–3 帧（约 50 ms；读数阶梯 0.967 / 0.933 / 0.900 = 1 − k/30），把它记成淡出的一部分曲线就整体晚了一截。
    // 每一帧在 rAF 回调里同时读：计算样式的不透明度、该元素上 opacity 的 CSSTransition 的 `currentTime`（它在同一帧、同一条文档时间线上，
    // 读到的就是这一帧样式用的过渡进度）。期望值 = 1 − currentTime / 500（线性、500 ms），容差只留读数取整的余量。
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="menu-button-settings"]') as HTMLElement
      const rec = {
        startedAt: performance.now(),
        keyT: null as number | null,
        frames: [] as Array<{ ts: number; op: number; cur: number | null }>,
        timing: null as { duration: number; delay: number; easing: string; startTime: number | null } | null,
        done: false,
      }
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Escape' && rec.keyT === null) rec.keyT = performance.now()
        },
        { capture: true },
      )
      const step = (ts: number): void => {
        const tr = el.getAnimations().find((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === 'opacity')
        if (tr) {
          const t = tr.effect!.getTiming()
          rec.timing ??= { duration: Number(t.duration), delay: Number(t.delay), easing: String(t.easing), startTime: null }
          if (tr.startTime !== null) rec.timing.startTime = Number(tr.startTime)
        }
        rec.frames.push({ ts, op: Number(getComputedStyle(el).opacity), cur: tr && tr.currentTime !== null ? Number(tr.currentTime) : null })
        // 收到 keydown 之后再录 900 ms；一直没有 keydown 时 3 s 后自己收尾，让外面的断言报「没收到 Escape」。
        const limit = rec.keyT !== null ? rec.keyT + 900 : rec.startedAt + 3000
        if (ts < limit) requestAnimationFrame(step)
        else rec.done = true
      }
      ;(window as unknown as { __fade?: typeof rec }).__fade = rec
      requestAnimationFrame(step)
    })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => (window as unknown as { __fade?: { done: boolean } }).__fade?.done === true, undefined, {
      timeout: 5000,
    })
    const rec = await page.evaluate(
      () =>
        (window as unknown as {
          __fade: {
            keyT: number | null
            frames: Array<{ ts: number; op: number; cur: number | null }>
            timing: { duration: number; delay: number; easing: string; startTime: number | null } | null
          }
        }).__fade,
    )
    expect(rec.keyT, '应收到 Escape 的 keydown').not.toBeNull()
    expect(rec.timing, '收起时按钮上应有一条 opacity 的 CSS 过渡（官方 FadeOut(500)）').not.toBeNull()
    const timing = rec.timing!
    // 官方 `FadeOut(500)`（`MainMenuButton.cs:337`）：500 ms、线性、没有延迟（收起方向不带 `--mm-expand-delay`）。
    const FADE_OUT_MS = 500
    expect({ duration: timing.duration, easing: timing.easing, delay: timing.delay }, '收起淡出的过渡参数应是 500 ms、linear、无延迟').toEqual({ duration: FADE_OUT_MS, easing: 'linear', delay: 0 })
    // 本次运行实测的帧间隔（rAF 时间戳相邻差的中位数）：只用来换算「过渡起步滞后几帧」，不写死 16.7 或 31.3。
    const frameMs = medianFrameMs(rec.frames.map((f) => ({ t: f.ts })))
    expect(timing.startTime, '过渡应已起步（有 startTime）').not.toBeNull()
    const startLagMs = timing.startTime! - rec.keyT!
    test.info().annotations.push({
      type: 'u14-fade-start-lag',
      description: `过渡起点比 keydown 晚 ${startLagMs.toFixed(1)} ms（${(startLagMs / frameMs).toFixed(2)} 帧；帧间隔中位数 ${frameMs.toFixed(1)} ms，${rec.frames.length} 帧）`,
    })
    // 起步滞后的界限：keydown → 状态变更 → 下一帧样式重算 → 过渡起步，实测 2–3 帧；界限取 5 帧（实测的两倍），按本次实测帧长换算。
    // 它只是防「收起根本不开始 / 隔了很久才开始」，不参与曲线判断。
    expect(startLagMs, `过渡起点相对 keydown 的滞后应在 5 帧（${(5 * frameMs).toFixed(0)} ms）之内`).toBeLessThanOrEqual(5 * frameMs)
    // 容差：只留读数取整的余量（计算样式的不透明度是 6 位有效数字的序列化，currentTime 是双精度），0.01 ≈ 线性曲线上的 5 ms；
    // 同一帧、同一条时间线上读，没有读数落后，所以不再按帧长放宽。
    const FADE_ROUNDING_TOL = 0.01
    let mid = 0
    for (const f of rec.frames) {
      if (f.cur === null || f.cur < 0 || f.cur > FADE_OUT_MS) continue
      const expected = 1 - f.cur / FADE_OUT_MS
      expect(
        Math.abs(f.op - expected),
        `收起 过渡进度 ${f.cur.toFixed(1)} ms：不透明度 ${f.op.toFixed(3)}，线性 500 ms 应为 ${expected.toFixed(3)}`,
      ).toBeLessThanOrEqual(FADE_ROUNDING_TOL)
      if (f.cur >= 50 && f.cur <= 450) mid += 1
    }
    expect(mid, '仪器自检：过渡中段（50–450 ms）要有 ≥ 3 个采样').toBeGreaterThanOrEqual(3)
    expect(await opacityOf('settings'), '收起落定后不透明度为 0').toBeLessThan(0.01)
    expect(errors).toEqual([])
  })

  test('U15 内容版式：图标 32 px、中心比内容层中心高 2 px；文字底边距内容层底 7 px、水平中心比图标左移 1.5 px；挨着 logo 的 20 px 内边距（设置的内容中心偏左 10 px，开始游玩偏右 10 px）；文字计算字重 400（R11）', async ({ page }) => {
    // 拔线 A：MainMenuButton.svelte 的 `.mm-button[data-role='settings'] .mm-button-label` 的 padding-right: 20px（及 play 的 padding-left）删掉
    // → 应红（内容中心回到按钮中心，水平偏移为 0）。
    // 拔线 B（R11）：`.mm-button-text` 的 font-weight 改回 `var(--font-weight-semibold)` → 应红（计算字重 600）。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    const boxOf = async (sel: string): Promise<{ x: number; y: number; w: number; h: number }> => {
      const b = await page.locator(sel).boundingBox()
      if (!b) throw new Error(`no box for ${sel}`)
      return { x: b.x, y: b.y, w: b.width, h: b.height }
    }
    const cx = (b: { x: number; w: number }): number => b.x + b.w / 2
    const cy = (b: { y: number; h: number }): number => b.y + b.h / 2
    for (const role of ['settings', 'play'] as const) {
      const btn = `[data-testid="menu-button-${role}"]`
      const button = await boxOf(btn)
      const label = await boxOf(`${btn} .mm-button-label`)
      const icon = await boxOf(`${btn} .mm-button-icon`)
      const text = await boxOf(`${btn} .mm-button-text`)
      const weight = await page.evaluate((sel) => getComputedStyle(document.querySelector(sel)!).fontWeight, `${btn} .mm-button-text`)
      expect(weight, `${role}：文字计算字重应是 400（官方 Medium 在 Torus 下退回 Regular，OsuFont.cs:134-141）`).toBe('400')

      // 117（A-01）：以下长度都是官方屏幕单位，乘 U。
      expect(Math.abs(icon.w - 32 * U), `${role}：图标宽应是 32u，实际 ${icon.w.toFixed(2)}`).toBeLessThanOrEqual(1)
      expect(Math.abs(icon.h - 32 * U), `${role}：图标高应是 32u，实际 ${icon.h.toFixed(2)}`).toBeLessThanOrEqual(1)
      const iconDy = cy(icon) - cy(label)
      expect(Math.abs(iconDy + 2 * U), `${role}：图标中心应比内容层中心高 2u，实际 ${iconDy.toFixed(2)}`).toBeLessThanOrEqual(1)
      const textBottomGap = label.y + label.h - (text.y + text.h)
      expect(Math.abs(textBottomGap - 7 * U), `${role}：文字底边应距内容层底 7u，实际 ${textBottomGap.toFixed(2)}`).toBeLessThanOrEqual(1)
      const iconDx = cx(icon) - cx(button)
      const expectedDx = (role === 'settings' ? -10 : 10) * U
      expect(
        Math.abs(iconDx - expectedDx),
        `${role}：内容中心应偏 ${expectedDx} px（挨着 logo 的 20 px 内边距），实际 ${iconDx.toFixed(2)}`,
      ).toBeLessThanOrEqual(1)
      const textDx = cx(text) - cx(icon)
      expect(Math.abs(textDx + 1.5 * U), `${role}：文字水平中心应比图标中心偏左 1.5u，实际 ${textDx.toFixed(2)}`).toBeLessThanOrEqual(1)
    }
    expect(errors).toEqual([])
  })

  test('U16 点击门槛：收起中宽度在 (0, 128) 之间的真实指针点击（detail > 0）不触发；回车照常进选歌页', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的 handleClick 里删掉 `event.detail > 0 && width / INITIAL_WIDTH < POSITIONAL_MIN_RATIO` 的判断 → 应红
    // （设置面板会开，settings-screen 可见）。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    // 收起过程中每帧读宽度；读到 0 < 宽 < 128 的那一帧，对按钮派一次 detail = 1 的点击（官方 HandlePositionalInput 在这一刻不收）。
    // 先装好探针，再按 Escape（按键在探针之后发出）。
    const probe = page.evaluate(
      (gate) =>
        new Promise<number>((resolve, reject) => {
          const el = document.querySelector('[data-testid="menu-button-settings"]') as HTMLElement
          const started = performance.now()
          const tick = (): void => {
            const w = el.getBoundingClientRect().width
            if (w > 0 && w < gate) {
              el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
              resolve(w)
              return
            }
            if (performance.now() - started > 3000) {
              reject(new Error(`收起过程中没有读到 0 < 宽 < ${gate} 的帧`))
              return
            }
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }),
      0.8 * INITIAL_WIDTH,
    )
    await page.keyboard.press('Escape')
    const widthAtClick = await probe
    expect(widthAtClick, '派发点击时宽度应大于 0').toBeGreaterThan(0)
    expect(widthAtClick, '派发点击时宽度应小于 0.8 × 160u').toBeLessThan(0.8 * INITIAL_WIDTH)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await expect(page.getByTestId('song-select')).toBeHidden()

    // 再展开，聚焦「开始游玩」按回车：键盘路径（detail = 0）不受门槛限制，照常进选歌页。
    await expandMenu(page)
    await page.getByTestId('menu-button-play').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })
    expect(errors).toEqual([])
  })

  test('U17 悬停门槛：指针在按钮里、按钮展开、宽 ≥ 128 三者同时成立才开始悬停（is-resizing 首次出现的前一帧，外推到它的时刻后宽 ≥ 128，容差 1 px）', async ({ page }) => {
    // 拔线：MainMenuButton.svelte 的 hoverGateOpen() 里 `&& width >= POSITIONAL_MIN_RATIO * INITIAL_WIDTH` 去掉（只留 pointerInside && expanded）
    // → 应红：指针停在落点上，按钮宽约 11 px 时就进入悬停，is-resizing 首次出现的前一帧宽远小于 128。
    const errors = collectPageErrors(page)
    await enterMenu(page)
    await expandMenu(page)

    // 落点：「开始游玩」展开后的矩形里，离挨着 logo 的那条边（左缘）30 px 的一点，避开 logo 占位（占位右缘 = 左缘 + 20）。
    const playBox = await page.locator('[data-testid="menu-button-play"]').boundingBox()
    if (!playBox) throw new Error('no play box')
    const facade = await rectOf(page, '.mm-logo-facade')
    // 05e（D308）：球（直径 100）比占位（100 / 0.94 × 0.74 ≈ 78.7）宽，球压在按钮内端之上并先接收悬停（官方 logo 同样在按钮之上）；
    // 落点要越过球的右缘再留 8 px，才是按钮自己的区域。
    const ball = await rectOf(page, '[data-testid="menu-logo"]')
    const point = { x: Math.max(playBox.x + 30, ball.right + 8), y: playBox.y + playBox.height / 2 }
    expect(point.x, '落点应在占位之外（占位右缘之外）').toBeGreaterThan(facade.right)
    expect(point.x, '落点应在球之外').toBeGreaterThan(ball.right)

    // 收起，等宽度收到 0（收起中指针不能在按钮里）。
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
    await expect
      .poll(() => page.evaluate(() => document.querySelector('[data-testid="menu-button-play"]')!.getBoundingClientRect().width))
      .toBeLessThan(1)

    // 指针移到落点（此时按钮宽 0，不在里面），再用键盘展开：每帧记宽度与 is-resizing 类。
    await page.mouse.move(point.x, point.y)
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="menu-button-play"]') as HTMLElement
      const rec = {
        t0: performance.now(),
        frames: [] as Array<{ t: number; w: number; resizing: boolean }>,
        done: false,
      }
      const step = (): void => {
        const now = performance.now()
        rec.frames.push({ t: now - rec.t0, w: el.getBoundingClientRect().width, resizing: el.classList.contains('is-resizing') })
        if (now - rec.t0 < 1500) requestAnimationFrame(step)
        else rec.done = true
      }
      ;(window as unknown as { __hoverGate?: typeof rec }).__hoverGate = rec
      requestAnimationFrame(step)
    })
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => (window as unknown as { __hoverGate?: { done: boolean } }).__hoverGate?.done === true, undefined, {
      timeout: 5000,
    })
    const { frames } = await page.evaluate(
      () =>
        (window as unknown as { __hoverGate: { frames: Array<{ t: number; w: number; resizing: boolean }> } }).__hoverGate,
    )

    const first = frames.findIndex((f) => f.resizing)
    expect(first, '指针停在落点、按钮展开后，悬停应开始（is-resizing 出现）').toBeGreaterThan(0)
    // 外推：布局在第 first 帧读到的宽度，由第 first − 1 帧的宽度加上它与第 first − 2 帧之间的斜率推到第 first 帧的时刻。
    // 斜率与帧间隔都取本次运行实测的值，不写死 16.7 或 31.3。
    const prev = frames[first - 1]!
    const prev2 = frames[first - 2]
    const slope = prev2 ? (prev.w - prev2.w) / (prev.t - prev2.t) : 0
    const extrapolated = prev.w + slope * (frames[first]!.t - prev.t)
    const ts = frames.map((f) => f.t)
    const gaps = ts.slice(1).map((t, i) => t - ts[i]!).sort((a, b) => a - b)
    const frameMs = gaps[Math.floor(gaps.length / 2)]!
    // 读数写进 annotation（--repeat-each 时每次一份），供证据逐次核对，不从通过反推。
    test.info().annotations.push({
      type: 'u17-hover-gate',
      description: `first=${first} t=${frames[first]!.t.toFixed(1)} prevW=${prev.w.toFixed(2)} prev2W=${prev2?.w.toFixed(2) ?? 'n/a'} extrapolated=${extrapolated.toFixed(2)} frameMs=${frameMs.toFixed(2)} settledW=${frames[frames.length - 1]!.w.toFixed(2)}`,
    })
    expect(
      extrapolated,
      `is-resizing 首次出现（t=${frames[first]!.t.toFixed(0)} ms）的前一帧宽 ${prev.w.toFixed(1)}，外推后 ${extrapolated.toFixed(1)}，应已 ≥ 0.8 × 160u = ${(0.8 * INITIAL_WIDTH).toFixed(1)}`,
    ).toBeGreaterThanOrEqual(0.8 * INITIAL_WIDTH - 1)
    const settled = frames[frames.length - 1]!
    expect(Math.abs(settled.w - HOVER_WIDTH), `悬停开始后宽度应到 240，实际 ${settled.w.toFixed(1)}`).toBeLessThanOrEqual(1)
    expect(errors).toEqual([])
  })
})
