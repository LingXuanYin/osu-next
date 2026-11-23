// 05e：全站唯一的共享 logo 的交接与主菜单退场。端到端，时钟用可冻结的 `window.__owHandoffClock`（`tests/helpers/sharedLogo05e.ts`）：
// 平时跟着真实时间走（Intro 与导航照常），要读关键帧时冻结，再按毫秒推进；`window.__owLogoFrame()` 给出共享层最近一帧的圆心、直径、缩放、透明度。
// 期望值是官方曲线的闭式（InSine、OutQuint），不调用产品的缓动实现。出处（`pinned-b11b274d`）：
//   H1 主菜单 → 选歌页：`MainMenu.cs:341-351`（LogoSuspending）、`SongSelect.cs:768-785`（LogoArriving，logo_scale 0.4）。
//   H2 选歌页 → 过渡屏：`PlayerLoader.cs:452-477`。H3 过渡屏 → 选歌页：`SongSelect.cs:768-793`（resuming，alpha > 0.8 走 400 ms OutQuint 跟踪）。
//   H5 过渡屏放行：`PlayerLoader.cs:479-498`。D319 退场：`MainMenu.cs:361-377`、`MainMenuButton.cs:340-343`。
//   D308：`ButtonSystem.cs:72`、`:134`、`LogoTrackingContainer.cs:94`。D309/D310：`OsuLogo.cs:331-342`、`:400-404`。Impact：`ButtonSystem.cs:486-505`、`OsuLogo.cs:429-434`。

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { decodePng } from './helpers/menu05b'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  startFromSelect,
} from './helpers/loader16b'
import { useRealLoaderClock } from './helpers/navigation'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { official, pointerPoints } from './helpers/songSelect43m'
import {
  advanceHandoff,
  centreOf,
  freezeHandoff,
  inSine,
  installHandoffClock,
  lerp,
  logoOwner,
  outQuint,
  readLogoFrame,
  settleFrames,
  thawHandoff,
  waitForLogoSettled,
} from './helpers/sharedLogo05e'
import { readInitialScreenUnit, readScreenUnit } from './helpers/screenUnit117'

/** 134：主菜单 logo 在 scale 1 时的球径（屏幕单位）= 贴图 460 × 0.94（`OsuLogo.cs:42`、`IntroSequence.cs:21`）。 */
const BALL_UNITS = 460 * 0.94

/** 131：工具栏收起（片头、主菜单 Initial）时屏幕区域就是整个视口，屏心 = 视口中心（`OsuGame.cs:1722` 的 toolbarOffset 为 0）。 */
function viewportCentre(page: Page): { cx: number; cy: number } {
  const vp = page.viewportSize()!
  return { cx: vp.width / 2, cy: vp.height / 2 }
}

test.setTimeout(150_000)

/**
 * 点难度行开局之后把指针挪到左侧：难度行在选歌页右侧，指针留在那里会被约 750 ms 后从右滑进来的过渡屏右栏盖住，悬停视觉组就预览用户的压暗与模糊、
 * 悬停闸还会把放行拖后约 2 s（`PlayerLoader.cs:514-537`、`:136-145`）。做法同 `tests/helpers/framebuffer36c.ts` 的 `parkPointerOffLoaderColumn`（挪到 (8, 360)）。
 */
async function parkPointerOffLoaderColumn(page: Page): Promise<void> {
  await page.mouse.move(8, 360)
}

async function gotoMenu(page: Page): Promise<void> {
  await installHandoffClock(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
  await page.mouse.move(5, 5)
  // 片头 → 主菜单的交接（100 ms）走完：共享 logo 在屏心、缩放 1、不透明。
  await expect.poll(async () => (await readLogoFrame(page)).alpha, { timeout: 5_000 }).toBeGreaterThan(0.999)
}

function expectNear(actual: number, want: number, tolerance: number, label: string): void {
  expect(Math.abs(actual - want), `${label}：应为 ${want}，实际 ${actual}`).toBeLessThanOrEqual(tolerance)
}

function parseRgb(css: string): [number, number, number] {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(css)
  if (!m) throw new Error(`解析不了颜色：${css}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** WCAG 2.x 相对亮度与对比度（独立于产品实现）。 */
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number): number => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
function contrast(a: [number, number, number], b: [number, number, number]): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

test.describe('05e 主菜单：唯一的 logo、颜色、占位与按钮行偏移', () => {
  // 50h：量的是按钮系统自己的版式（占位宽、按钮行偏移），开机即关菜单视差，屏幕坐标 = 版式坐标（理由见 `parallaxOffAtBoot`）。
  test.use({ storageState: parallaxOffAtBoot })
  // 拔线：`App.svelte` 里去掉 `<SharedLogo />`（或让 `MainMenu` 又自己画一个 `<MenuLogo>`）→ 「恰好一个 logo 元素」与随后的帧读数红。
  test('只有一个 logo 元素；Initial 时在屏心、缩放 1、直径 432.4 个单位（选歌页与过渡屏上的计数见 H2 一条）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMenu(page)
    await expect(page.locator('.menu-logo')).toHaveCount(1)
    await expect(page.getByTestId('menu-logo')).toHaveCount(1)
    await expect(page.getByTestId('shared-logo')).toHaveCount(1)
    expect(await logoOwner(page)).toBe('menu')
    const frame = await readLogoFrame(page)
    // 131：屏心是屏幕区域的中心；Initial 态工具栏收起，区域就是整个视口（`OsuGame.cs:1722`），单位是 s1。
    const stage = viewportCentre(page)
    expectNear(frame.cx, stage.cx, 1, 'Initial cx')
    expectNear(frame.cy, stage.cy, 1, 'Initial cy')
    expectNear(frame.scale, 1, 1e-6, 'Initial scale')
    // 134：球径 = 贴图 460 × 0.94 = 432.4 个屏幕单位（`OsuLogo.cs:42`、`IntroSequence.cs:21`）。
    expectNear(frame.diameter, BALL_UNITS * (await readInitialScreenUnit(page)), 0.5, 'Initial 直径（432.4 个屏幕单位，单位 s1）')
    expect(errors).toEqual([])
  })

  // D402。拔线：`MenuLogo.svelte` 的球背景改回径向渐变（或单色）→ 上下两处读数的亮度差消失，红。
  test('D402：球的底色是自上而下的渐变 #ff66ab → #cc5289（取样读数：上方更亮更粉，下方更深）', async ({ page }) => {
    await gotoMenu(page)
    // 片头结束的全屏白闪（`GameWideFlash`，1000 ms 淡出，`App.svelte`）盖在球上会把读数整体抬亮：等它卸载。
    await page.waitForSelector('[data-testid="game-wide-flash"]', { state: 'detached', timeout: 5_000 })
    await page.mouse.move(5, 5)
    await settleFrames(page, 4)
    const ball = await centreOf(page, 'menu-logo')
    // 134：球径 432.4 个屏幕单位（不再是 200），取样点按实测球径定。
    const r = (await waitForLogoSettled(page)).diameter / 2
    const png = decodePng(await page.screenshot())
    // 取 ±0.8 r 处，对应渐变的 10% 与 90%（避开中心的 osu! 字样与边缘的投影）。球里有随时间漂移的三角形（`OsuLogo.cs:194-201`），
    // 球放大到 432.4 个单位后三角形也跟着变大，单点容易落在一块三角形上：沿水平方向取 9 个点（渐变是竖向的，同一行理应同色），逐通道取中位数。
    const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
    const rowAt = (dy: number): [number, number, number] => {
      const px = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((i) => png.getPixel(Math.round(ball.cx + i * 0.075 * r), Math.round(ball.cy + dy)))
      return [0, 1, 2].map((c) => median(px.map((p) => p[c]!))) as [number, number, number]
    }
    const top = rowAt(-0.8 * r)
    const bottom = rowAt(0.8 * r)
    const at = (k: number): [number, number, number] => [lerp(255, 204, k), lerp(102, 82, k), lerp(171, 137, k)]
    const wantTop = at(0.1)
    const wantBottom = at(0.9)
    for (let c = 0; c < 3; c++) {
      expectNear(top[c], wantTop[c], 14, `上方通道 ${c}`)
      expectNear(bottom[c], wantBottom[c], 14, `下方通道 ${c}`)
    }
    expect(top[0] - bottom[0], '上方比下方更亮（红通道）').toBeGreaterThan(25)
  })

  // D403。拔线：`MainMenuButton.svelte` 的 `.mm-button-text` 改回 `var(--surface-1)` → 计算颜色不是白色，红；底色改回 `--accent` → 对比度 < 4.5，红。
  test('D403：「开始游玩」文字是白色，压在按钮底色上的对比度 ≥ 4.5:1', async ({ page }) => {
    await gotoMenu(page)
    await page.getByTestId('menu-logo').click()
    await expect.poll(async () => (await readLogoFrame(page)).scale, { timeout: 5_000 }).toBeCloseTo(0.5, 3)
    const play = page.getByTestId('menu-button-play')
    const text = await play.locator('.mm-button-text').evaluate((el) => getComputedStyle(el).color)
    const fill = await play.locator('.mm-button-fill').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(parseRgb(text)).toEqual([255, 255, 255])
    expect(contrast(parseRgb(text), parseRgb(fill))).toBeGreaterThanOrEqual(4.5)
  })

  // D308、D310、Impact（同一次点击）。拔线：`MainMenu.svelte` 的 `onFrame` 不再写占位宽度 → 占位宽仍是 200/0.94×0.74 的初值，展开后与 78.72 不符，红；
  // `.mm-row` 的 `--mm-row-offset` 不写 → 行偏移为 0，红；`SharedLogo.svelte` 的 `press()` 里 `writePulse` 删掉 → 点击同一刻读不到 0.4，红；
  // `logoLayer.ts` 的 `impactStart` 不安排 → Impact 一直是 0，红。
  test('D310 点击闪光同帧；Impact 在展开 200 ms 后开始；D308 占位尺寸与按钮行偏移', async ({ page }) => {
    await gotoMenu(page)
    await freezeHandoff(page)
    // 同一个 JS 任务里点击并读闪光层：不经过任何 rAF，读到的就是输入处理当帧写下的值。
    // 闪光、Impact 的自定义属性写在读它们的那一层自己身上（117：`.menu-logo-flash`、`.menu-logo-impact`；写在祖先上会让频谱环、球面三角纹逐帧重算样式）。
    const flashAtClick = await page.evaluate(() => {
      const button = document.querySelector('[data-testid="menu-logo"]') as HTMLButtonElement
      button.click()
      return (document.querySelector('.menu-logo-flash') as HTMLElement).style.getPropertyValue('--logo-flash-alpha')
    })
    expectNear(Number(flashAtClick), 0.4, 1e-3, '点击同帧的闪光 alpha')

    const impact = async (): Promise<{ alpha: number; scale: number }> =>
      page.evaluate(() => {
        const layer = document.querySelector('.menu-logo-impact') as HTMLElement
        return {
          alpha: Number(layer.style.getPropertyValue('--logo-impact-alpha')),
          scale: Number(layer.style.getPropertyValue('--logo-impact-scale')),
        }
      })
    await settleFrames(page, 3)
    expectNear((await impact()).alpha, 0, 1e-3, 'Impact t=0（延迟 200 ms 之内不出现）')
    await advanceHandoff(page, 199)
    expectNear((await impact()).alpha, 0, 1e-3, 'Impact t=199')
    await advanceHandoff(page, 126) // t=325：Impact 开始后 125 ms，p=0.5，alpha = 1 - In(0.5) = 0.75，scale = 0.94 + 0.18 × 0.5
    const mid = await impact()
    expectNear(mid.alpha, 0.75, 0.02, 'Impact 开始后 125 ms 的 alpha')
    expectNear(mid.scale, 1.03, 0.01, 'Impact 开始后 125 ms 的 scale')
    await advanceHandoff(page, 200) // t=525：Impact 走完（250 ms）
    expectNear((await impact()).alpha, 0, 1e-3, 'Impact 走完后 alpha 回 0')
    // 点击闪光 1500 ms OutExpo：t=525 时已经很低，t>1500 为 0。
    await advanceHandoff(page, 1500)
    const flashEnd = await page.locator('.menu-logo-flash').evaluate((el) => Number((el as HTMLElement).style.getPropertyValue('--logo-flash-alpha')))
    expectNear(flashEnd, 0, 1e-3, '点击闪光 1500 ms 后')

    // D308：展开态 logo 缩到 0.5（134：直径 216.2），占位宽 = 216.2 / 0.94 × 0.74；按钮行整行左移 20 × 2 - (140 + 460 / 4)。
    // 117（A-01）：这些长度都是官方屏幕单位，屏幕上乘 u（131：展开后工具栏全显）。
    // 131：工具栏滑入（500 ms OutQuint）走真实时钟，不随上面的交接假时钟推进；屏幕单位跟着它从 s1 走到 u。等它滑完、舞台停在恒等再量。
    await expect.poll(() => page.getByTestId('toolbar').evaluate((el) => el.getAnimations().length), { message: '工具栏滑入走完' }).toBe(0)
    await settleFrames(page, 3)
    const u = await readScreenUnit(page)
    const frame = await readLogoFrame(page)
    expectNear(frame.scale, 0.5, 1e-6, 'TopLevel scale')
    expectNear(frame.diameter, 0.5 * BALL_UNITS * u, 0.5, 'TopLevel 直径')
    const facade = await centreOf(page, 'menu-logo-facade')
    expectNear(facade.width, ((0.5 * BALL_UNITS * u) / 0.94) * 0.74, 0.6, '占位宽')
    expectNear(frame.cx, facade.cx, 1, 'logo 跟着占位 cx')
    expectNear(frame.cy, facade.cy, 1, 'logo 跟着占位 cy')
    const rowShift = await page.locator('.mm-row').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41)
    expectNear(rowShift, u * (20 * 2 - (140 + BALL_UNITS / 0.94 / 4)), 0.05, '按钮行偏移')
    // 按钮的内端藏在 logo 底下（原先露出约 30 px 色带）。
    const logoBox = (await page.getByTestId('menu-logo').boundingBox())!
    const playBox = (await page.getByTestId('menu-button-play').boundingBox())!
    const settingsBox = (await page.getByTestId('menu-button-settings').boundingBox())!
    expect(playBox.x, '开始游玩的内端在 logo 之内').toBeLessThan(logoBox.x + logoBox.width - 10)
    expect(settingsBox.x + settingsBox.width, '设置的内端在 logo 之内').toBeGreaterThan(logoBox.x + 10)
  })
})

test.describe('05e 主菜单 → 选歌页：D319 退场与 H1 交接', () => {
  // 50h：退场读的是按钮宽与 logo 相对占位的位置（版式），开机即关菜单视差（理由见 `parallaxOffAtBoot`）。
  test.use({ storageState: parallaxOffAtBoot })
  // 拔线：`App.svelte` 的 `menuLeaving` 不挂主菜单（立即卸载）→ t=200 读不到整屏透明度，红；`MainMenu.svelte` 退场 `$effect` 不写 `stageOpacity` 等 → 读数不随时间变，红；
  // `Intro`/`MainMenu` 不认领占位 → `data-logo-owner` 不是 select，红；`SongSelect` 的 `geometry()` 不读页脚占位 → t=300 的位置不在页脚，红。
  test('退场 0 / 200 / 400 / 1000 ms 的读数；logo 在 0 / 240 / 300 / 420 / 540 ms 的位置、缩放、透明度', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMenu(page)
    await page.getByTestId('menu-logo').click()
    await expect.poll(async () => (await readLogoFrame(page)).scale, { timeout: 5_000 }).toBeCloseTo(0.5, 3)
    await page.mouse.move(5, 5)
    await settleFrames(page, 3)
    await freezeHandoff(page)
    await page.getByTestId('menu-button-play').click() // 选歌页立即挂载；主菜单留着退场；这一刻起 t=0（时钟冻结）
    await expect(page.getByTestId('song-select')).toBeVisible()
    await settleFrames(page, 3)
    await page.mouse.move(5, 5)

    const stage = page.getByTestId('main-menu')
    const exitReading = async (): Promise<{ screenAlpha: number; rowX: number; buttonWidth: number; buttonAlpha: number; bottomScale: number; bottomAlpha: number }> =>
      stage.evaluate((el) => {
        const button = el.querySelector('[data-testid="menu-button-play"]') as HTMLElement
        const area = el.querySelector('.mm-area') as HTMLElement
        return {
          screenAlpha: Number(getComputedStyle(el).opacity),
          rowX: new DOMMatrixReadOnly(getComputedStyle(area).transform).m41,
          buttonWidth: button.getBoundingClientRect().width,
          buttonAlpha: Number(button.style.opacity),
          bottomScale: Number((el as HTMLElement).style.getPropertyValue('--mm-bottom-scale')),
          bottomAlpha: Number((el as HTMLElement).style.getPropertyValue('--mm-bottom-alpha')),
        }
      })

    // t=0：各量在静止值；logo 仍由主菜单的占位承载（选歌页已认领，交接起点是主菜单最后一帧）。
    // 117（A-01）：按钮宽 160 与按钮行位移 −800 都是官方屏幕单位（`MainMenu.cs:368`），屏幕上乘 u。
    const u = await readScreenUnit(page)
    const r0 = await exitReading()
    expectNear(r0.screenAlpha, 1, 1e-3, 't=0 整屏 alpha')
    expectNear(r0.buttonWidth, 160 * u, 1, 't=0 按钮宽')
    expectNear(r0.buttonAlpha, 1, 1e-3, 't=0 按钮 alpha')
    expect(await logoOwner(page)).toBe('select')
    const f0 = await readLogoFrame(page)
    expectNear(f0.scale, 0.5, 1e-6, 'H1 t=0 scale')
    expectNear(f0.alpha, 1, 1e-6, 'H1 t=0 alpha')
    const facade0 = await centreOf(page, 'menu-logo-facade')
    expectNear(f0.cx, facade0.cx, 1.5, 'H1 t=0 cx 在主菜单占位上')
    expectNear(f0.cy, facade0.cy, 1.5, 'H1 t=0 cy 在主菜单占位上')

    await advanceHandoff(page, 200)
    const r200 = await exitReading()
    const k200 = inSine(0.5)
    expectNear(r200.screenAlpha, 1 - k200, 0.01, 't=200 整屏 alpha（InSine）')
    expectNear(r200.rowX, -800 * u * k200, 1.5, 't=200 按钮行位移（InSine）')
    expectNear(r200.buttonWidth, 160 * u * (1 - k200), 1.5, 't=200 按钮宽（InSine）')
    expectNear(r200.buttonAlpha, 0.75, 0.01, 't=200 按钮 alpha（线性 800 ms，不是 InSine）')
    expectNear(r200.bottomScale, 1 - 0.1 * outQuint(0.2), 0.005, 't=200 底部元素组缩放（OutQuint 1000 ms）')
    expectNear(r200.bottomAlpha, 1 - outQuint(0.4), 0.01, 't=200 底部元素组 alpha（OutQuint 500 ms）')

    await advanceHandoff(page, 40) // t=240
    const f240 = await readLogoFrame(page)
    expectNear(f240.alpha, 1 - inSine(0.8), 0.01, 'H1 t=240 alpha')
    expectNear(f240.scale, 0.5 - 0.3 * inSine(0.8), 0.005, 'H1 t=240 scale')
    const facade240 = await centreOf(page, 'menu-logo-facade')
    expectNear(f240.cx, facade240.cx, 1.5, 'H1 t=240 仍跟着主菜单占位（占位随按钮行左移）')

    await advanceHandoff(page, 60) // t=300：释放，logo 贴住页脚占位，alpha 0，scale 0.2
    const f300 = await readLogoFrame(page)
    const footer = await centreOf(page, 'song-select-logo')
    expectNear(f300.alpha, 0, 0.01, 'H1 t=300 alpha')
    expectNear(f300.scale, 0.2, 0.005, 'H1 t=300 scale')
    expectNear(f300.cx, footer.cx, 2, 'H1 t=300 cx 在页脚占位')
    expectNear(f300.cy, footer.cy, 2, 'H1 t=300 cy 在页脚占位')
    const r300 = await exitReading()
    expect(r300.screenAlpha, 't=300 主菜单仍挂着、仍在淡出').toBeGreaterThan(0)

    await advanceHandoff(page, 100) // t=400
    const r400 = await exitReading()
    expectNear(r400.screenAlpha, 0, 0.01, 't=400 整屏 alpha')
    expectNear(r400.rowX, -800 * u, 1.5, 't=400 按钮行位移')
    expectNear(r400.buttonWidth, 0, 1.5, 't=400 按钮宽')
    expectNear(r400.buttonAlpha, 0.5, 0.01, 't=400 按钮 alpha')
    await expect(stage, 't=400 主菜单还挂着').toBeAttached()

    await advanceHandoff(page, 20) // t=420
    const f420 = await readLogoFrame(page)
    expectNear(f420.alpha, outQuint(0.5), 0.01, 'H1 t=420 alpha（页脚 FadeIn 240 ms OutQuint 的一半）')
    expectNear(f420.scale, 0.2 + 0.2 * outQuint(0.5), 0.005, 'H1 t=420 scale')

    await advanceHandoff(page, 120) // t=540：到位
    const f540 = await readLogoFrame(page)
    const footerEnd = await centreOf(page, 'song-select-logo')
    expectNear(f540.alpha, 1, 0.01, 'H1 t=540 alpha')
    expectNear(f540.scale, 0.4, 0.005, 'H1 t=540 scale')
    expectNear(f540.diameter, footerEnd.width, 1, 'H1 t=540 直径 = 页脚占位边长')
    expectNear(f540.cx, footerEnd.cx, 1.5, 'H1 t=540 cx')
    expectNear(f540.cy, footerEnd.cy, 1.5, 'H1 t=540 cy')

    await advanceHandoff(page, 470) // t=1010：最长一段（底部元素组缩放 1000 ms）走完，主菜单卸载
    await expect(stage).toHaveCount(0)
    await thawHandoff(page)
    expect(errors).toEqual([])
  })

  // 拔线：主菜单 `handleActivateLogo` 里去掉 `exiting` 判断 → 退场期间点 logo 还能再触发，选歌页被再次推入（这里看不到），所以另读一条：退场期间 `inert`。
  test('退场期间主菜单不接收输入（inert），点击落到它底下的选歌页', async ({ page }) => {
    await gotoMenu(page)
    await page.getByTestId('menu-logo').click()
    await expect.poll(async () => (await readLogoFrame(page)).scale, { timeout: 5_000 }).toBeCloseTo(0.5, 3)
    await freezeHandoff(page)
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    await settleFrames(page, 3)
    expect(await page.getByTestId('main-menu').evaluate((el) => el.hasAttribute('inert'))).toBe(true)
    await thawHandoff(page)
  })
})

async function toSelectSettled(page: Page): Promise<void> {
  useRealLoaderClock(page) // 不装 16b 的快进：用下面自己的手动时钟
  await installLoaderClock(page)
  await installFocusStub(page)
  await installHandoffClock(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await page.mouse.move(5, 5)
  // 主菜单 → 选歌页的交接（540 ms）走完：logo 在页脚，缩放 0.4，不透明。
  await expect
    .poll(async () => {
      const f = await readLogoFrame(page)
      return f.alpha > 0.999 && Math.abs(f.scale - 0.4) < 1e-3
    }, { timeout: 10_000 })
    .toBe(true)
}

test.describe('05e 选歌页 → 过渡屏 → 回选歌页 / 放行', () => {
  // 拔线：`PlayerLoader` 不认领占位 → owner 不是 loader，红；`logoHandoff.ts` 里 H2 的 MoveTo(屏心) 去掉 → t=150 的位置不在屏心方向，红；
  // 过渡屏的 `geometry()` 不读标题上方的占位 → t=750 的位置不在占位上，红。
  test('H2：选歌页 → 过渡屏。t=0 在页脚；t=150 向屏心；t=250 到屏心；t=750 在标题上方的占位（边长 69 单位，缩放 0.15）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toSelectSettled(page)
    await freezeHandoff(page)
    const from = await readLogoFrame(page)
    const layer = (await page.locator('.shared-logo-layer').boundingBox())!
    const centre = { cx: layer.x + layer.width / 2, cy: layer.y + layer.height / 2 }

    await startFromSelect(page)
    await parkPointerOffLoaderColumn(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await settleFrames(page, 3)
    expect(await logoOwner(page)).toBe('loader')

    const f0 = await readLogoFrame(page)
    expectNear(f0.cx, from.cx, 1.5, 'H2 t=0 cx')
    expectNear(f0.cy, from.cy, 1.5, 'H2 t=0 cy')
    expectNear(f0.scale, 0.4, 1e-3, 'H2 t=0 scale')
    expectNear(f0.alpha, 1, 1e-3, 'H2 t=0 alpha（FadeIn(350) 取代基类 FadeOut(300)，起点是进入时的 1）')

    await advanceHandoff(page, 150)
    const f150 = await readLogoFrame(page)
    const k150 = outQuint(0.5)
    expectNear(f150.scale, 0.4 - 0.25 * k150, 0.005, 'H2 t=150 scale（OutQuint 300 ms）')
    expectNear(f150.cx, lerp(from.cx, centre.cx, k150), 2, 'H2 t=150 cx（MoveTo 屏心，OutQuint 300 ms）')
    expectNear(f150.cy, lerp(from.cy, centre.cy, k150), 2, 'H2 t=150 cy')
    expectNear(f150.alpha, 1, 1e-3, 'H2 t=150 alpha')

    await advanceHandoff(page, 100) // t=250：MoveTo 的第 250 ms，跟踪从这里起算
    const f250 = await readLogoFrame(page)
    const k250 = outQuint(250 / 300)
    expectNear(f250.cx, lerp(from.cx, centre.cx, k250), 2, 'H2 t=250 cx')
    expectNear(f250.cy, lerp(from.cy, centre.cy, k250), 2, 'H2 t=250 cy')

    await advanceHandoff(page, 500) // t=750：InOutExpo 跟踪走完，logo 在标题上方的占位上
    const f750 = await readLogoFrame(page)
    const box = await centreOf(page, 'loader-logo')
    expectNear(f750.cx, box.cx, 1.5, 'H2 t=750 cx = 占位中心')
    expectNear(f750.cy, box.cy, 1.5, 'H2 t=750 cy = 占位中心')
    expectNear(f750.scale, 0.15, 1e-3, 'H2 t=750 scale')
    // 占位边长 = 官方 logo 参照尺寸 460 × 0.15 = 69 单位，过渡屏的单位是 `--loader-u`（46c：从选歌页进来是 u）。
    // 布局边长（样式里的 width），不是屏幕矩形：内容层 0.7 → 1 的缩放（过渡屏时钟冻结时还没走完）会把占位的屏幕矩形缩小，logo 的直径不受它影响。
    const layoutWidth = await page.getByTestId('loader-logo').evaluate((el) => Number.parseFloat(getComputedStyle(el).width))
    expectNear(layoutWidth, 69 * official(1280, 720).u, 0.5, 'H2 占位边长 = 69 单位 × u')
    // 151：球径 = 占位边长 × SCALE_ADJUST 0.94（`OsuLogo.cs:42`、`:177`；占位是 `SizeForFlow × Scale`，`LogoTrackingContainer.cs:94`，不含 0.94）。
    expectNear(f750.diameter, layoutWidth * 0.94, 1, 'H2 t=750 直径 = 占位布局边长 × 0.94')
    expectNear(f750.alpha, 1, 1e-3, 'H2 t=750 alpha')
    await expect(page.locator('.menu-logo')).toHaveCount(1)
    await thawHandoff(page)
    expect(errors).toEqual([])
  })

  // 拔线：`PlayerLoader` 的 `beginExit('back')` 也释放占位 → 回选歌页时 logo 已经淡掉（alpha 过不了 0.8 的门），t=0 的位置不在过渡屏的占位上，红。
  test('H3：Esc 回选歌页。t=0 仍在过渡屏的占位上（alpha 1 > 0.8，走 400 ms OutQuint 跟踪）；t=240 缩放 0.4；t=400 在页脚', async ({ page }) => {
    await toSelectSettled(page)
    await startFromSelect(page)
    await parkPointerOffLoaderColumn(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    // 过渡屏进场的交接走完（真实时间 ≥ 750 ms），之后冻结。
    await expect
      .poll(async () => {
        const f = await readLogoFrame(page)
        const box = await centreOf(page, 'loader-logo')
        return Math.abs(f.cx - box.cx) < 1 && Math.abs(f.cy - box.cy) < 1 && Math.abs(f.scale - 0.15) < 1e-3
      }, { timeout: 10_000 })
      .toBe(true)
    await freezeHandoff(page)
    const atLoader = await readLogoFrame(page)

    await page.keyboard.press('Escape')
    await advanceLoaderClock(page, 400) // 退场 300 ms（过渡屏时钟）走完，App 回选歌页
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 15_000 })
    await settleFrames(page, 3)
    expect(await logoOwner(page)).toBe('select')

    const f0 = await readLogoFrame(page)
    expectNear(f0.cx, atLoader.cx, 1.5, 'H3 t=0 cx 仍在过渡屏的占位')
    expectNear(f0.cy, atLoader.cy, 1.5, 'H3 t=0 cy')
    expectNear(f0.scale, 0.15, 1e-3, 'H3 t=0 scale')
    expectNear(f0.alpha, 1, 1e-3, 'H3 t=0 alpha（> 0.8 的门：不隐藏）')

    const footer = await centreOf(page, 'song-select-logo')
    await advanceHandoff(page, 200)
    const f200 = await readLogoFrame(page)
    const k = outQuint(0.5)
    expectNear(f200.cx, lerp(atLoader.cx, footer.cx, k), 2, 'H3 t=200 cx（OutQuint 400 ms）')
    expectNear(f200.cy, lerp(atLoader.cy, footer.cy, k), 2, 'H3 t=200 cy')
    expectNear(f200.scale, 0.15 + 0.25 * outQuint(200 / 240), 0.005, 'H3 t=200 scale（OutQuint 240 ms，已走 200 ms）')
    expectNear(f200.alpha, 1, 1e-3, 'H3 t=200 alpha')

    await advanceHandoff(page, 200) // t=400
    const f400 = await readLogoFrame(page)
    expectNear(f400.cx, footer.cx, 1.5, 'H3 t=400 cx = 页脚')
    expectNear(f400.cy, footer.cy, 1.5, 'H3 t=400 cy')
    expectNear(f400.scale, 0.4, 1e-3, 'H3 t=400 scale')
    await thawHandoff(page)
  })

  // 拔线：`PlayerLoader` 的 `beginExit('released')` 不释放占位 → owner 仍是 loader、alpha 不降，红；`planLogoRelease` 的 loader 分支换成 300 ms → t=150 的 alpha 不是 0，红。
  test('H5：过渡屏放行进游玩。占位释放，logo 原地 150 ms OutQuint 淡出', async ({ page }) => {
    await toSelectSettled(page)
    await startFromSelect(page)
    await parkPointerOffLoaderColumn(page)
    await advanceToAssembled(page)
    await expect
      .poll(async () => {
        const f = await readLogoFrame(page)
        const box = await centreOf(page, 'loader-logo')
        return Math.abs(f.cx - box.cx) < 1 && Math.abs(f.scale - 0.15) < 1e-3
      }, { timeout: 10_000 })
      .toBe(true)
    await freezeHandoff(page)
    const before = await readLogoFrame(page)
    await advanceToRelease(page) // 过渡屏时钟推进，放行；交接时钟冻结，所以放行这一刻是 t=0
    await settleFrames(page, 3)
    expect(await logoOwner(page)).toBe('')
    const f0 = await readLogoFrame(page)
    expectNear(f0.alpha, 1, 0.01, 'H5 t=0 alpha')
    expectNear(f0.cx, before.cx, 1.5, 'H5 位置冻结在释放时的占位 cx')
    await advanceHandoff(page, 75)
    expectNear((await readLogoFrame(page)).alpha, 1 - outQuint(0.5), 0.01, 'H5 t=75 alpha')
    await advanceHandoff(page, 75)
    expectNear((await readLogoFrame(page)).alpha, 0, 0.01, 'H5 t=150 alpha')
    await thawHandoff(page)
  })
})

test.describe('05e 选歌页：占位移动 logo 跟着走；回主菜单（H4）', () => {
  // 拔线：`SongSelect` 的 `geometry()` 只在认领时读一次占位（不每帧重读）→ 改视口后 logo 留在旧位置，红。
  test('视口尺寸变了，页脚占位换位置，logo 下一帧跟到新位置、新直径', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toSelectSettled(page)
    for (const size of [{ width: 1600, height: 900 }, { width: 1100, height: 700 }]) {
      await page.setViewportSize(size)
      await waitForLogoSettled(page)
      const f = await readLogoFrame(page)
      const facade = await centreOf(page, 'song-select-logo')
      expectNear(f.cx, facade.cx, 1.5, `${size.width}×${size.height} cx 在页脚占位`)
      expectNear(f.cy, facade.cy, 1.5, `${size.width}×${size.height} cy 在页脚占位`)
      expectNear(f.diameter, facade.width, 1, `${size.width}×${size.height} 直径 = 占位边长`)
    }
    expect(errors).toEqual([])
  })

  // 拔线：`.ss-logo-facade` 不跟 `is-reveal-hidden`（43q 的页脚下移）→ 占位不动，「占位已经下移」那条红；共享层不每帧重读占位 → logo 不跟着下移，红。
  test('（43q 页脚揭示）空白处按住后页脚占位下移、logo 跟着下移；松手后跟回来', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toSelectSettled(page)
    const unit = official(1280, 720).u
    const points = await pointerPoints(page, unit)
    const rest = await readLogoFrame(page)
    const restFacade = await centreOf(page, 'song-select-logo')
    expectNear(rest.cy, restFacade.cy, 1.5, '静止：logo 在页脚占位上')

    await page.mouse.move(points.middle.x, points.middle.y)
    await page.mouse.down()
    await expect(page.getByTestId('song-select-logo')).toHaveClass(/is-reveal-hidden/, { timeout: 3_000 })
    await expect
      .poll(async () => (await centreOf(page, 'song-select-logo')).cy - restFacade.cy, { timeout: 3_000 })
      .toBeGreaterThan(75 * unit - 2)
    await waitForLogoSettled(page)
    const hidden = await readLogoFrame(page)
    const hiddenFacade = await centreOf(page, 'song-select-logo')
    expectNear(hidden.cy, hiddenFacade.cy, 1.5, '揭示中：logo 跟着占位下移')
    expectNear(hidden.cx, hiddenFacade.cx, 1.5, '揭示中：logo 水平不动')

    await page.mouse.up()
    await expect(page.getByTestId('song-select-logo')).not.toHaveClass(/is-reveal-hidden/, { timeout: 3_000 })
    await expect
      .poll(async () => Math.abs((await centreOf(page, 'song-select-logo')).cy - restFacade.cy), { timeout: 3_000 })
      .toBeLessThan(1)
    await waitForLogoSettled(page)
    const back = await readLogoFrame(page)
    expectNear(back.cy, restFacade.cy, 1.5, '松手后：logo 回到原位')
    expect(errors).toEqual([])
  })

  // 拔线：`SongSelect` 卸载时不释放占位 / 主菜单不认领 → owner 不是 menu，红；`planLogoHandoff` 的 select→menu 分支删掉 → 起点不是选歌页最后一帧，红。
  test('H4：工具栏首页回主菜单。选歌页 120 ms Out 淡出缩小，120 ms 起主菜单 100 ms OutQuint 淡入、200 ms OutQuint 放大到主菜单静止缩放', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toSelectSettled(page)
    await freezeHandoff(page)
    const from = await readLogoFrame(page)
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await page.mouse.move(5, 5)
    await settleFrames(page, 3)
    expect(await logoOwner(page)).toBe('menu')

    const outQuad = (p: number): number => 1 - (1 - p) ** 2
    const f0 = await readLogoFrame(page)
    expectNear(f0.cx, from.cx, 1.5, 'H4 t=0 cx 仍在页脚')
    expectNear(f0.cy, from.cy, 1.5, 'H4 t=0 cy')
    expectNear(f0.scale, 0.4, 1e-3, 'H4 t=0 scale')
    expectNear(f0.alpha, 1, 1e-3, 'H4 t=0 alpha')

    await advanceHandoff(page, 60)
    const f60 = await readLogoFrame(page)
    expectNear(f60.alpha, 1 - outQuad(0.5), 0.01, 'H4 t=60 alpha（Out 120 ms）')
    expectNear(f60.scale, 0.4 - 0.2 * outQuad(0.5), 0.005, 'H4 t=60 scale')
    expectNear(f60.cx, from.cx, 1.5, 'H4 t=60 cx 位置冻结在释放点')

    await advanceHandoff(page, 60) // t=120
    const f120 = await readLogoFrame(page)
    // 主菜单回来是 Initial（05b 的既有行为，见返回单里的越界发现）：logo 在舞台中心；展开态才跟按钮行里的占位。
    const initial = (await page.getByTestId('main-menu').getAttribute('data-stage')) === 'initial'
    const facade = initial ? viewportCentre(page) : await centreOf(page, 'menu-logo-facade')
    expectNear(f120.alpha, 0, 0.01, 'H4 t=120 alpha')
    expectNear(f120.scale, 0.2, 0.005, 'H4 t=120 scale')
    expectNear(f120.cx, facade.cx, 2, 'H4 t=120 cx 在主菜单占位上')
    expectNear(f120.cy, facade.cy, 2, 'H4 t=120 cy')

    await advanceHandoff(page, 50) // t=170
    const f170 = await readLogoFrame(page)
    expectNear(f170.alpha, outQuint(0.5), 0.02, 'H4 t=170 alpha（FadeIn 100 ms OutQuint 的一半）')

    await advanceHandoff(page, 300) // t=470：全部走完
    const end = await readLogoFrame(page)
    expectNear(end.alpha, 1, 0.01, 'H4 终点 alpha')
    const endFacade = initial ? viewportCentre(page) : await centreOf(page, 'menu-logo-facade')
    expectNear(end.cx, endFacade.cx, 1.5, 'H4 终点 cx = 主菜单上 logo 的位置')
    expectNear(end.diameter, BALL_UNITS * (initial ? await readInitialScreenUnit(page) : await readScreenUnit(page)) * end.scale, 1, 'H4 终点直径 = 432.4 个单位 × 主菜单静止缩放（117 起按屏幕单位；131：Initial 工具栏收起是 s1）')
    expectNear(f170.scale, 0.2 + (end.scale - 0.2) * outQuint(50 / 200), 0.01, 'H4 t=170 scale（200 ms OutQuint 从 0.2 到静止缩放）')
    await thawHandoff(page)
    expect(errors).toEqual([])
  })
})

test.describe('05e 片头 → 主菜单：原地交接', () => {
  // 拔线：`Intro.svelte` 不调 `claimIntroLogo()`（片头不占位）→ 认领记录里没有 intro，主菜单的第一次认领 `from` 为 null，红；
  // `claimIntroLogo` 的几何改成别处（不是屏心）→ intro 交来的最后一帧不在屏心，红；`SharedLogo` 在片头结束时换新元素（`{#key}`）→ 标记丢失，红。
  test('片头结束：logo 以 intro 身份占位（屏心、缩放 1、alpha 1），主菜单原地接手；全程 .menu-logo 恒 1 个且是同一个元素；几帧的圆心 / 直径 / alpha 对上计划值', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installHandoffClock(page)
    // 交接时钟从页面一加载就冻结：片头自己走真实 rAF 时间（3 s），片头结束那一刻主菜单认领，交接的 t=0 就是冻结的这个时刻，之后按毫秒推进。
    await page.addInitScript(() => (window as unknown as { __owHandoffFreeze: () => void }).__owHandoffFreeze())
    await page.goto('/')

    // 片头期间：已经只有一个 logo 元素（共享层恒挂载，没有持有者时隐藏）。给它打上标记，交接之后还在，就是同一个元素。
    await expect(page.getByTestId('intro-screen')).toBeVisible()
    await expect(page.locator('.menu-logo')).toHaveCount(1)
    await page.evaluate(() => {
      ;(document.querySelector('.menu-logo') as unknown as { __owMark: string }).__owMark = 'same-element'
    })

    // 片头结束：主菜单出现，认领记录里依次是 intro、menu。
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await page.mouse.move(5, 5)
    await settleFrames(page, 3)
    const claims = await page.evaluate(
      () =>
        (window as unknown as { __owLogoClaims?: { owner: string; from: { owner: string; last: { cx: number; cy: number; diameter: number; scale: number; alpha: number } } | null }[] }).__owLogoClaims ?? [],
    )
    expect(claims.map((c) => c.owner), '认领顺序：片头先占位，主菜单再接手').toEqual(['intro', 'menu'])
    expect(claims[0]!.from, '片头是第一个持有者，没有上一个').toBeNull()
    const handed = claims[1]!.from
    expect(handed, '主菜单接手时拿到上一个持有者（intro）交来的最后一帧').not.toBeNull()
    expect(handed!.owner).toBe('intro')
    const stage = viewportCentre(page) // 131：片头与 Initial 态都是工具栏收起，屏心 = 视口中心
    expectNear(handed!.last.cx, stage.cx, 1, 'intro 最后一帧 cx（屏心）')
    expectNear(handed!.last.cy, stage.cy, 1, 'intro 最后一帧 cy（屏心）')
    expectNear(handed!.last.scale, 1, 1e-6, 'intro 最后一帧 scale')
    expectNear(handed!.last.alpha, 1, 1e-6, 'intro 最后一帧 alpha（官方片头结束时 logo 完全不透明）')
    // 117（A-01）：片头与主菜单的 logo 是同一个基准，交接不跳。131：两者都是工具栏收起，单位 s1；134：432.4 个单位。
    const u = await readInitialScreenUnit(page)
    expectNear(handed!.last.diameter, BALL_UNITS * u, 0.5, 'intro 最后一帧直径')

    // 交接的几帧（时钟冻结，t=0 即认领那一刻）：官方主菜单到达是原地 `FadeIn(100, OutQuint)`、不移动不缩放（`MainMenu.cs:278-289`），
    // 同一属性上起点相同的两段取后一段（H2 同理），起点是进入时的 1，所以 alpha 恒 1、位置恒在屏心、缩放恒 1、直径恒 200。
    expect(await logoOwner(page)).toBe('menu')
    let elapsed = 0
    for (const t of [0, 50, 100, 150, 400]) {
      await advanceHandoff(page, t - elapsed)
      elapsed = t
      const f = await readLogoFrame(page)
      const label = `主菜单接手后 ${t} ms`
      expectNear(f.cx, stage.cx, 1, `${label} cx`)
      expectNear(f.cy, stage.cy, 1, `${label} cy`)
      expectNear(f.scale, 1, 1e-6, `${label} scale`)
      expectNear(f.diameter, BALL_UNITS * u, 0.5, `${label} 直径`)
      expectNear(f.alpha, 1, 1e-6, `${label} alpha`)
      await expect(page.locator('.menu-logo'), `${label}：.menu-logo 恒 1 个`).toHaveCount(1)
    }
    expect(await page.evaluate(() => (document.querySelector('.menu-logo') as unknown as { __owMark?: string }).__owMark), '交接前后是同一个元素').toBe('same-element')
    await thawHandoff(page)
    expect(errors).toEqual([])
  })
})
