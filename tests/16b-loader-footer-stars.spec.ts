// 16b 修复轮（leader 审 S2 交付时从截图看出来的两处）：
//   A1 返回钮挪到左下角，与选歌页页脚的返回钮同位置同尺寸（官方全局页脚：`SoloSongSelect.cs:181-189` 的 `ShowFooter => !QuickRestart`，
//      `ScreenFooter.cs:122-127` 返回钮在 BottomLeft、边距 `SCREEN_EDGE_MARGIN`）；
//   A2 星级画成官方 `StarRatingDisplay` 的 Regular 胶囊（`BeatmapMetadataDisplay.cs:193-199`、`StarRatingDisplay.cs:67-160`），
//      底色用选歌页同一套 `starColour`，300 ms InQuint 淡入（`BeatmapMetadataDisplay.cs:253-258`），初值是谱面库里存下的无 mod 星级。
// 时钟用手动时钟（`installLoaderClock`）：进场之后的毫秒由用例自己推进。每条用例头注释写「拔线」：在 `.tmp/16b2-m*-mut/` 副本里拔掉哪一根线必须变红。

import { expect, test, type Page } from '@playwright/test'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  expectedDisplay,
  expectFooterBackAligned,
  expectDifficultyDelayEngaged,
  installDifficultyDelayHook,
  installFocusStub,
  installLoaderClock,
  loaderBackLabel,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  readStarPill,
  setDifficultyDelay,
  setLoaderElapsed,
  startFromSelect,
  starTokens,
  type LoaderFixture,
} from './helpers/loader16b'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { songSelectMetrics } from '../src/screens/songSelectLayout.ts'
import { evaluateStarColour, starColourMix, starTextBand } from '../src/screens/songSelectStarColour.ts'
import { FOOTER_POP_OUT_UNITS, STAR_PILL_FADE_IN_MS, footerPopOutAt, starPillAlphaAt } from '../src/screens/loader/loaderTimeline.ts'

test.setTimeout(150_000)

async function setup(page: Page, overrides: Partial<LoaderFixture> = {}): Promise<{ fixture: LoaderFixture; errors: string[] }> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await installDifficultyDelayHook(page)
  const errors = collectPageErrors(page)
  const fixture = { ...DEFAULT_FIXTURE, ...overrides }
  await openLibraryWith(page, loaderOsz(fixture))
  return { fixture, errors }
}

async function chooseMods(page: Page, acronyms: readonly string[]): Promise<void> {
  await openSongSelectMods(page)
  for (const acronym of acronyms) await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
  await closeSongSelectMods(page)
}

/** 与浏览器里 `color-mix(in srgb-linear, …)` 独立的取色：13 个令牌的 sRGB 通道 + 官方 `SampleFromLinearGradient` 的断点与比例，在线性 RGB 里混。 */
async function expectedPillRgb(page: Page, star: number): Promise<[number, number, number]> {
  const stops = await starTokens(page)
  const [r, g, b] = evaluateStarColour(
    stops.map(([r, g, b]) => [r / 255, g / 255, b / 255] as const),
    starColourMix(star),
  )
  return [r * 255, g * 255, b * 255]
}

function expectRgbNear(actual: readonly number[], expected: readonly number[], tolerance: number, label: string): void {
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(actual[i]! - expected[i]!), `${label} 通道 ${i}：实际 ${actual[i]!.toFixed(1)}，期望 ${expected[i]!.toFixed(1)}`).toBeLessThanOrEqual(tolerance)
  }
}

// ---------------------------------------------------------------------------------------------
// A1：返回钮在左下角，与选歌页页脚返回钮一致
// ---------------------------------------------------------------------------------------------

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
]) {
  test.describe(`16b 修复轮 A1：页脚返回钮（${viewport.width}×${viewport.height}）`, () => {
    test.use({ viewport })

    // 拔线：把返回钮放回右上（`.loader-back` 改成右上定位）→ 与选歌页 `footer-back` 的包围盒对不上，红；
    // `onclick={requestBack}` 摘掉 → 「点它回选歌页」红；页脚条（`.loader-footer`）去掉 → 条的几何断言红。
    test('过渡屏的返回钮与选歌页 footer-back 同位置同尺寸（≤ 1 px），在左下角；点它回选歌页', async ({ page }) => {
      const { errors } = await setup(page)
      const { loader } = await expectFooterBackAligned(page, 1)
      // 左下角（不是右上）。
      expect(loader.x, '返回钮在左半边').toBeLessThan(viewport.width / 2)
      expect(loader.y, '返回钮在下半边').toBeGreaterThan(viewport.height / 2)
      expect(await loaderBackLabel(page)).toBe('返回')

      // 页脚条：贴底、全宽、高 = 50 单位（`FOOTER_HEIGHT_UNITS`，与选歌页 `--ss-footer-h` 同一函数算出）。
      const metrics = songSelectMetrics(viewport.width, viewport.height)
      const footer = await page.getByTestId('loader-footer').boundingBox()
      expect(footer, '页脚条存在').not.toBeNull()
      expect(footer!.x).toBeCloseTo(0, 0)
      expect(footer!.width).toBeCloseTo(viewport.width, 0)
      expect(footer!.height).toBeCloseTo(metrics.footerPx, 0)
      expect(footer!.y + footer!.height).toBeCloseTo(viewport.height, 0)

      // 点返回钮：与 Esc 同一个出口（`requestBack`），退场 300 ms 之后回选歌页。
      await page.getByTestId('loader-back').click()
      await advanceLoaderClock(page, 400)
      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
      await expect(loaderRoot(page)).toHaveCount(0)
      expect(errors).toEqual([])
    })
  })
}

test.describe('16b 修复轮 A1：页脚的退场', () => {
  // 拔线：放行时页脚不下沉（`footerSlide` 恒 0）→ 放行后 +150 ms 的 translateY 读数为 0，红；
  // Esc 也让页脚下沉（`exitReason === 'released'` 判据去掉）→ Esc 那一半红（页脚在回选歌页的 300 ms 里应该纹丝不动）。
  test('放行进游玩：页脚按 OutQuint 下沉；Esc 回选歌页：页脚不动', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)
    const u = songSelectMetrics(1280, 720).u
    const translateY = async (): Promise<number> =>
      page.getByTestId('loader-footer').evaluate((el) => {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
        return m.m42
      })

    expect(await translateY(), '进场时页脚不动').toBeCloseTo(0, 1)
    await advanceToRelease(page)
    await advanceLoaderClock(page, 150)
    // 151：放行时进游玩，工具栏收起（`Player.HideOverlaysOnEnter`），页脚与屏幕栈同在屏幕层的 `ScalingContainer` 里（`OsuGame.cs:1108-1130`），
    // 单位跟着工具栏从 u 走向 s1（工具栏走真实时钟，过渡屏是手动时钟，所以此刻走到哪不固定）。下沉量按页脚此刻的单位比，单位本身夹在 [u, s1] 里。
    // 单位与位移在同一次求值里读（同一份计算样式），工具栏在两次读之间不会走。
    const s1 = Math.min(1280 / 1024, 720 / 768)
    const now = await page.getByTestId('loader-footer').evaluate((el) => {
      const cs = getComputedStyle(el)
      return { unit: Number.parseFloat(cs.getPropertyValue('--ss-u')), ty: new DOMMatrixReadOnly(cs.transform).m42 }
    })
    expect(now.unit, `页脚此刻的单位 ${now.unit} 在 u = ${u} 与 s1 = ${s1} 之间`).toBeGreaterThanOrEqual(u - 1e-3)
    expect(now.unit).toBeLessThanOrEqual(s1 + 1e-3)
    const expected = footerPopOutAt(150) * FOOTER_POP_OUT_UNITS * now.unit
    expect(expected, '读数有判别力：+150 ms 时已下沉可见的一段').toBeGreaterThan(20)
    expect(now.ty, '放行 +150 ms：页脚下沉量').toBeCloseTo(expected, 0)
    expect(errors).toEqual([])
  })

  test('Esc 回选歌页：退场期间页脚不动', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)
    await page.keyboard.press('Escape')
    await advanceLoaderClock(page, 150)
    const y = await page.getByTestId('loader-footer').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42)
    expect(y, 'Esc 退场中页脚留在原位（选歌页自己也显示页脚）').toBeCloseTo(0, 1)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// A2：星级胶囊
// ---------------------------------------------------------------------------------------------

test.describe('16b 修复轮 A2：星级胶囊', () => {
  // 拔线：把 `.loader-stars` 退回成黄色文字（去掉背景、圆角、图标）→ 胶囊几何、底色、图标断言红；
  // `style:background-color={starColour(stars)}` 换成常量 → 底色与 `evaluateStarColour` 的独立结果对不上，红；
  // `starTextBand` 的 `data-star-band` 写死 'dark' → 无 mod（3.18★，落在 3.06–3.34 的浅字档）那条红。
  test('无 mod：胶囊几何（官方 Regular 档）、底色 = 星级色、字色走浅字档（3.18★）', async ({ page }) => {
    const { fixture, errors } = await setup(page)
    await startFromSelect(page)
    const expected = await expectedDisplay(fixture, [])
    await expect(page.getByTestId('loader-stars-value')).toHaveText(expected.stars, { timeout: 20_000 })
    expect(expected.stars, '夹具星级').toBe('3.18')

    const pill = await readStarPill(page)
    expect(pill.text).toBe('3.18')
    expect(pill.text, '不再显示「—」或文字星').not.toMatch(/[—★]/)
    expectRgbNear(pill.rgb, await expectedPillRgb(page, expected.starValue), 2.5, '底色 = 星级色')
    expect(starTextBand(expected.starValue)).toBe('light')
    expect(pill.band).toBe('light')
    expect(pill.color, '浅字档 = 纯白').toBe('rgb(255, 255, 255)')

    // 官方 Regular 档（`StarRatingDisplay.cs:67-160`）：横向内边距 8、纵向 2、圆角胶囊、星形 8、间距 3、数字 14.4 粗体、数字最小宽 25。
    // 手动时钟停在进场初期，内容层还带着 0.7 倍缩放：包围盒是缩放后的，布局像素要用 `offset*` 与计算样式读，间距按缩放比例还原。
    const geometry = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="loader-stars"]')!
      const icon = el.querySelector<SVGElement>('svg')!
      const value = el.querySelector<HTMLElement>('[data-testid="loader-stars-value"]')!
      const cs = getComputedStyle(el)
      const iconCs = getComputedStyle(icon)
      const iconBox = icon.getBoundingClientRect()
      const valueBox = value.getBoundingClientRect()
      const scale = el.getBoundingClientRect().width / el.offsetWidth
      return {
        padL: parseFloat(cs.paddingLeft),
        padR: parseFloat(cs.paddingRight),
        padT: parseFloat(cs.paddingTop),
        padB: parseFloat(cs.paddingBottom),
        radius: parseFloat(cs.borderTopLeftRadius),
        height: el.offsetHeight,
        icon: { w: parseFloat(iconCs.width), h: parseFloat(iconCs.height) },
        gap: (valueBox.left - iconBox.right) / scale,
        fontSize: parseFloat(getComputedStyle(value).fontSize),
        fontWeight: Number(getComputedStyle(value).fontWeight),
        valueMinWidth: value.offsetWidth,
      }
    })
    // 46c：过渡屏从选歌页进来时单位是屏幕层的 u = min(W/1024, (H − 40·s1)/768)，上面的官方单位数都乘它。
    const vp = page.viewportSize()!
    const s1 = Math.min(vp.width / 1024, vp.height / 768)
    const u = Math.min(vp.width / 1024, (vp.height - 40 * s1) / 768)
    expect(geometry.padL).toBeCloseTo(8 * u, 1)
    expect(geometry.padR).toBeCloseTo(8 * u, 1)
    expect(geometry.padT).toBeCloseTo(2 * u, 1)
    expect(geometry.padB).toBeCloseTo(2 * u, 1)
    expect(geometry.radius, '圆角胶囊（半径 ≥ 半高）').toBeGreaterThanOrEqual(geometry.height / 2)
    expect(geometry.icon.w).toBeCloseTo(8 * u, 1)
    expect(geometry.icon.h).toBeCloseTo(8 * u, 1)
    expect(geometry.gap, '图标与数字的间距 3').toBeCloseTo(3 * u, 1)
    expect(geometry.fontSize).toBeCloseTo(14.4 * u, 1)
    expect(geometry.fontWeight).toBeGreaterThanOrEqual(700)
    expect(geometry.valueMinWidth, '数字最小宽 25').toBeGreaterThanOrEqual(Math.floor(25 * u))
    expect(errors).toEqual([])
  })

  // 拔线：算出来的星级不覆盖初值（`onChange` 摘掉）→ 一直是无 mod 的 3.18，HR 那一步红；`modsToFollower` 不传 mods（`setMods` 摘掉）→ 同样红；
  // 库里存的星级读不到（`loadStoredStarRating` 摘掉）→ 4 s 里胶囊不出现，第一条断言红。
  //
  // 16b S4 改动（原值 → 新值 + 理由）：`setDifficultyDelay(4_000)` 从「选完 HR 之后、点开始之前」→「选 HR 之前」。
  // 理由：过渡屏现在与选歌页共用全局星级缓存（官方 `BeatmapDifficultyCache` 唯一一份）。原顺序下选歌页的 HR 计算在拖慢生效之前就算完了，
  // 过渡屏会直接命中缓存、一上来就显示 HR 值，「先显示库里存的无 mod 值」这一步根本看不到。想验初值，就得让过渡屏**未命中**——
  // 把拖慢提前到选 HR 之前，选歌页的 HR 请求被拖住、点开始时还没算完（离开选歌页后它的结果不写缓存），过渡屏自己要算，4 s 里只能靠初值。
  // 所有断言原样保留，没有放宽。命中缓存那一半由 `16b-s4-shared-parts.spec.ts` 的「选歌页算过 HR 之后，过渡屏命中同一份缓存」负责。
  test('HR：先显示库里存下的无 mod 星级（初值），再变成跟随 HR 的值；底色与字色（深字档）随之变', async ({ page }) => {
    const { fixture, errors } = await setup(page)
    // 把难度 worker 拖 4 s，在选 HR 之前：选歌页的 HR 请求也被拖住，过渡屏不会命中缓存（见上）。
    await setDifficultyDelay(page, 4_000)
    await chooseMods(page, ['HR'])
    const hr = await expectedDisplay(fixture, ['HR'])
    const unmodded = await expectedDisplay(fixture, [])
    expect(hr.stars).not.toBe(unmodded.stars)
    expect(hr.stars, '夹具 HR 星级').toBe('3.45')

    // 这 4 s 里胶囊只能靠谱面库里存下的无 mod 值。
    await startFromSelect(page)
    await expect(page.getByTestId('loader-stars-value')).toHaveText(unmodded.stars, { timeout: 5_000 })
    const before = await readStarPill(page)
    expectRgbNear(before.rgb, await expectedPillRgb(page, unmodded.starValue), 2.5, '初值阶段的底色 = 无 mod 星级色')

    // 拖延结束之后算出跟随 HR 的值。
    await expect(page.getByTestId('loader-stars-value')).toHaveText(hr.stars, { timeout: 20_000 })
    const after = await readStarPill(page)
    expectRgbNear(after.rgb, await expectedPillRgb(page, hr.starValue), 2.5, 'HR 星级的底色')
    expect(starTextBand(hr.starValue)).toBe('dark')
    expect(after.band).toBe('dark')
    expect(after.color, '深字档 = 纯黑').toBe('rgb(0, 0, 0)')
    expect(Math.max(...before.rgb.map((c, i) => Math.abs(c - after.rgb[i]!))), '两个星级的底色确实不同').toBeGreaterThan(5)
    expect(errors).toEqual([])
  })

  // 拔线：淡入曲线换成线性或瞬时（`starPillAlphaAt` 的缓动不是 InQuint）→ 150 ms 处读数 0.5 而不是 0.031，红；
  // 起点不是「第一次有值」（`starsShownAt` 恒为 0 或进场时刻）→ `data-loader-stars-t` 对不上，红。
  test('淡入：第一次有值起 300 ms InQuint（读过渡屏时钟，不是 CSS 动画）', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-stars-t', /^\d+$/, { timeout: 10_000 })
    const t0 = Number(await loaderRoot(page).getAttribute('data-loader-stars-t'))
    const opacityAt = async (dt: number): Promise<number> => {
      await setLoaderElapsed(page, t0 + dt)
      return (await readStarPill(page)).opacity
    }
    expect(STAR_PILL_FADE_IN_MS).toBe(300)
    for (const dt of [0, 75, 150, 240, 300]) {
      const actual = await opacityAt(dt)
      const expected = starPillAlphaAt(dt)
      expect(Math.abs(actual - expected), `起点 +${dt} ms：实际 ${actual.toFixed(4)}，期望 ${expected.toFixed(4)}`).toBeLessThan(0.01)
    }
    expect(starPillAlphaAt(150), '读数有判别力：线性会是 0.5，InQuint 是 0.031').toBeLessThan(0.05)
    expect(errors).toEqual([])
  })

  // 拔线：`loadStoredStarRating` 摘掉（初值恒为 null）→ 拖慢 worker 的 4 s 里胶囊不出现，第一条断言红。
  // 这条把「初值」单独钉住：无 mod、worker 被拖慢时，胶囊也要立刻显示库里存的值。
  //
  // 16b S4 改动（原值 → 新值 + 理由）：拖慢从「导入完成、点开始之前」→「导入之前」（`setup()` 拆开，在 `gotoSongSelect` 与导入之间设拖慢）。
  // 理由：全局星级缓存之后，选歌页对选中难度的无 mod 请求在拖慢生效之前就算完，过渡屏会命中缓存，初值（库里存的 3.18）与算出来的 3.18 是同一个数，
  // 这条用例即使把初值整条摘掉也不会红。导入之前就拖慢：导入时的星级计算与选歌页的无 mod 请求都被拖住（约 4 s），点开始时缓存里还没有，
  // 过渡屏未命中，4 s 里只能靠库里存的值。断言原样保留，没有放宽。
  test('初值：worker 被拖慢时，胶囊先显示库里存下的无 mod 星级', async ({ page }) => {
    await installLoaderClock(page)
    await installFocusStub(page)
    await installDifficultyDelayHook(page)
    const errors = collectPageErrors(page)
    const fixture = DEFAULT_FIXTURE
    const unmodded = await expectedDisplay(fixture, [])
    await gotoSongSelect(page)
    await setDifficultyDelay(page, 4_000)
    await page.getByTestId('osz-file-input').setInputFiles(loaderOsz(fixture))
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
    await expectDifficultyDelayEngaged(page)
    await startFromSelect(page)
    await expect(page.getByTestId('loader-stars-value')).toHaveText(unmodded.stars, { timeout: 2_000 })
    const pill = await readStarPill(page)
    expectRgbNear(pill.rgb, await expectedPillRgb(page, unmodded.starValue), 2.5, '初值的底色')
    expect(errors).toEqual([])
  })

  // 低星与两个高星：字色两档（选歌页同一套 `starTextBand`），底色各自对应。夹具用相邻圆圈间隔拉出星级：
  // 500 ms → 1.89★（深字）、110 ms → 7.09★（≥ 6.5 但 < 7.85，深字）、90 ms → 8.91★（浅字）。
  for (const variant of [
    { name: '低星', gap: 500, count: 40, cs: 4, od: 5, ar: 7, star: '1.89', band: 'dark', color: 'rgb(0, 0, 0)' },
    { name: '≥ 6.5 星', gap: 110, count: 80, cs: 4, od: 9, ar: 9, star: '7.09', band: 'dark', color: 'rgb(0, 0, 0)' },
    { name: '≥ 7.85 星', gap: 90, count: 100, cs: 4, od: 9, ar: 9.5, star: '8.91', band: 'light', color: 'rgb(255, 255, 255)' },
  ] as const) {
    // 拔线：同「无 mod」那条（背景换常量 / 字色档写死）。
    test(`${variant.name}（${variant.star}★）：底色 = 星级色，字色走${variant.band === 'dark' ? '深' : '浅'}字档`, async ({ page }) => {
      const { fixture, errors } = await setup(page, { objectGapMs: variant.gap, objectCount: variant.count, cs: variant.cs, od: variant.od, ar: variant.ar })
      const expected = await expectedDisplay(fixture, [])
      expect(expected.stars, '夹具星级（确认夹具没有漂）').toBe(variant.star)
      await startFromSelect(page)
      await expect(page.getByTestId('loader-stars-value')).toHaveText(variant.star, { timeout: 20_000 })
      const pill = await readStarPill(page)
      expectRgbNear(pill.rgb, await expectedPillRgb(page, expected.starValue), 2.5, `${variant.star}★ 底色`)
      expect(starTextBand(expected.starValue)).toBe(variant.band)
      expect(pill.band).toBe(variant.band)
      expect(pill.color).toBe(variant.color)
      expect(errors).toEqual([])
    })
  }

  // 247 附带（模块复查 B-N4 的过渡屏一侧）：≥ 9 星时字色不再是黑 / 白两档，而是沿文字谱取色（官方 `StarRatingDisplay.cs:162-165` 的
  // `ForStarDifficultyText`，`OsuColour.cs:67-76`：原值 ≥ 9.0 时在 `STAR_DIFFICULTY_TEXT_SPECTRUM` 上取色，取色前四舍五入到两位小数）。
  // 谱的位置列 9.0 / 9.9 / 10.6 / 11.5 / 12.4 照官方 `OsuColour.cs:50-57`，颜色是本站 `app.css` 的 `--star-text-0..4`（官方 hex 不抄）。
  // 期望值在这里独立算：浏览器解析出的令牌 sRGB → 线性 RGB 里按比例混 → 编回 sRGB；再与选歌页楔形胶囊（252 已按同一规则改过）的字色比对。
  // 拔线：`.loader-stars` 的字色只看 `data-star-band`（改前）→ 10.89★ 读到纯白，红。
  test('≥ 9 星（10.89★）：字色沿文字谱取色（不是黑 / 白两档），与选歌页楔形胶囊同色', async ({ page }) => {
    const { fixture, errors } = await setup(page, { objectGapMs: 80, objectCount: 120, cs: 4, od: 9, ar: 9.5 })
    const expected = await expectedDisplay(fixture, [])
    expect(expected.stars, '夹具星级（确认夹具没有漂）').toBe('10.89')
    await expect(page.getByTestId('selected-star')).toHaveText(/10\.89/, { timeout: 20_000 })
    const wedgeColor = await page.getByTestId('selected-star').evaluate((el) => getComputedStyle(el).color)
    await startFromSelect(page)
    await expect(page.getByTestId('loader-stars-value')).toHaveText('10.89', { timeout: 20_000 })
    const pill = await readStarPill(page)

    // 官方：先四舍五入到两位小数（10.89），落在 10.6 与 11.5 之间，比例 (10.89 − 10.6) / (11.5 − 10.6)。
    const t = (10.89 - Math.fround(10.6)) / (Math.fround(11.5) - Math.fround(10.6))
    const [from, to] = await page.evaluate(() =>
      [2, 3].map((i) => {
        const probe = document.createElement('span')
        probe.style.color = `var(--star-text-${i})`
        document.body.appendChild(probe)
        const rgb = (getComputedStyle(probe).color.match(/[0-9.]+/g) ?? []).slice(0, 3).map(Number)
        probe.remove()
        return rgb
      }),
    )
    const lin = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
    const enc = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255
    const want = [0, 1, 2].map((i) => enc(lin(from![i]!) * (1 - t) + lin(to![i]!) * t))
    const toRgb = (css: string): number[] => {
      const nums = (css.match(/-?[0-9.]+(?:e-?[0-9]+)?/g) ?? []).map(Number)
      if (css.startsWith('color(srgb-linear')) return nums.slice(0, 3).map((c) => enc(c))
      if (css.startsWith('color(srgb')) return nums.slice(0, 3).map((c) => c * 255)
      return nums.slice(0, 3)
    }
    expect(pill.color, '不是浅字档的纯白').not.toBe('rgb(255, 255, 255)')
    expect(pill.color, '不是深字档的纯黑').not.toBe('rgb(0, 0, 0)')
    expectRgbNear(toRgb(pill.color), want, 2.5, '10.89★ 字色 = 文字谱 --star-text-2 → --star-text-3 的线性混合')
    expectRgbNear(toRgb(pill.color), toRgb(wedgeColor), 1, '过渡屏胶囊字色 = 选歌页楔形胶囊字色')
    expect(errors).toEqual([])
  })
})
