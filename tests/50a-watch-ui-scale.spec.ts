// 50a：回放界面（观看控件面板、回放横幅、失败指示器、图标按钮，以及面板里的视觉 / 音频设置组）随 HUD 单位缩放。
//
// 票面 `.scratch/rebuild/issues/50a-play-ui-not-scaled.md` 的 Agent Brief：HUD 本体与回放进度条用 `--hud-u`（1024 × 768 参考画布取短边，`hudLayout.ts` 的 `hudUnit`），
// 回放面板与横幅此前是固定 px，非 1024 × 768 视口下与 HUD 不等比。官方回放浮层在屏幕层里，随缩放链等比：
//   - 面板：`ReplaySettingsOverlay` / `SettingsToolboxGroup`，组宽 270、标题栏高 30、圆角 5（`SettingsToolboxGroup.cs:26-30`），展开宽 270 + 10 × 2（`ReplaySettingsOverlay.cs:24-28`）；
//   - 横幅：`ReplayPlayer.cs:122-127` 的 Y = 96；
//   - 图标按钮 30（`IconButton.cs:14`），暂停钮 ×1.4（`PlaybackSettings.cs:96-97`）；
//   - 1 px 描边不缩。
//
// 读数全是 DOM 盒子，预期值手写：u = min(宽 / 1024, 高 / 768)（不 import 产品里的 `hudUnit`），官方单位数写在用例里。
// 在 1024 × 768、1280 × 720、1920 × 1080、2560 × 1440 四个视口下量（同一局回放里换视口，面板与 HUD 都按容器单位重排）。
//
// 运行：node tools/local/e2e.mjs c-watch 42613 --gpu tests/50a-watch-ui-scale.spec.ts

import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { evenTimes, openWatch, pressFrames } from './helpers/watch27'

test.setTimeout(240_000)

const TIMES = evenTimes(1000, 200, 60)
const VIEWPORTS = [
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const

function unit(vp: { width: number; height: number }): number {
  return Math.min(vp.width / 1024, vp.height / 768)
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await locator.boundingBox()
  if (!b) throw new Error('取不到盒子')
  return b
}

/** 换视口、把指针移到右缘让面板展开，等宽度动画走完（展开宽 = 290·u）。 */
async function resizeAndExpand(page: Page, vp: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(vp)
  await page.mouse.move(vp.width - 4, vp.height / 2)
  await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'true')
  await expect.poll(async () => (await box(page.getByTestId('watch-controls'))).width, { timeout: 5000 }).toBeCloseTo(290 * unit(vp), 0)
}

test('回放面板、横幅、图标按钮、设置组的尺寸 = 官方单位数 × HUD 单位（四个视口）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWatch(page, { mode: 'osu', setId: 505001, label: '50a scale', objectTimes: TIMES, audioMs: 16000 }, pressFrames('osu', TIMES))
  await page.keyboard.press('Space')

  const readings: string[] = []
  for (const vp of VIEWPORTS) {
    const u = unit(vp)
    await resizeAndExpand(page, vp)
    const tag = `${vp.width}x${vp.height}（u = ${u.toFixed(4)}）`

    // 面板：展开宽 270 + 10 × 2；「播放」组宽 270、标题栏高 30、圆角 5。
    const panel = await box(page.getByTestId('watch-controls'))
    expect(panel.width, `${tag} 面板展开宽 290·u`).toBeCloseTo(290 * u, 0)
    const playback = page.getByTestId('watch-playback-group')
    expect((await box(playback)).width, `${tag} 「播放」组宽 270·u`).toBeCloseTo(270 * u, 0)
    expect((await box(playback.locator('header'))).height, `${tag} 标题栏高 30·u`).toBeCloseTo(30 * u, 0)
    const radius = await playback.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius))
    expect(radius, `${tag} 圆角 5·u`).toBeCloseTo(5 * u, 0)

    // 面板里共用的设置组与分析组：同样宽 270·u，且与「播放」组左缘对齐、组间距 20·u。
    const visual = await box(page.getByTestId('replay-settings-group-visual'))
    const audio = await box(page.getByTestId('replay-settings-group-audio'))
    const analysis = await box(page.getByTestId('watch-analysis-group'))
    const playbackBox = await box(playback)
    for (const [name, b] of [['视觉', visual], ['音频', audio], ['分析', analysis]] as const) {
      expect(b.width, `${tag} ${name}组宽 270·u`).toBeCloseTo(270 * u, 0)
      expect(b.x, `${tag} ${name}组与「播放」组左缘对齐`).toBeCloseTo(playbackBox.x, 0)
    }
    expect(visual.y - (playbackBox.y + playbackBox.height), `${tag} 「播放」与视觉组间距 20·u`).toBeCloseTo(20 * u, 0)
    expect(audio.y - (visual.y + visual.height), `${tag} 视觉与音频组间距 20·u`).toBeCloseTo(20 * u, 0)

    // 图标按钮 30、暂停钮 30 × 1.4。
    expect((await box(page.getByTestId('watch-seek-back-1'))).width, `${tag} 图标按钮 30·u`).toBeCloseTo(30 * u, 0)
    expect((await box(page.getByTestId('watch-toggle-pause'))).width, `${tag} 暂停钮 42·u`).toBeCloseTo(42 * u, 0)
    expect((await box(page.getByTestId('watch-cog'))).width, `${tag} 齿轮 30·u`).toBeCloseTo(30 * u, 0)

    // 开关的 nub 50 × 15（`OsuCheckbox.cs` 的 nub 尺寸，设置页共用令牌），面板里（分析组自己的开关与视觉组的开关）随 u。
    expect((await box(page.getByTestId('watch-analysis-click-markers'))).width, `${tag} 分析组开关 nub 宽 50·u`).toBeCloseTo(50 * u, 0)
    expect((await box(page.getByTestId('replay-setting-storyboard-video-input'))).width, `${tag} 视觉组开关 nub 宽 50·u`).toBeCloseTo(50 * u, 0)

    // 横幅：Y = 96（`ReplayPlayer.cs:122-127`），TopCentre、占满整宽。
    const banner = await box(page.getByTestId('watch-banner'))
    expect(banner.y, `${tag} 横幅顶 96·u`).toBeCloseTo(96 * u, 0)
    expect(banner.width, `${tag} 横幅占满整宽`).toBeCloseTo(vp.width, 0)
    const message = await box(page.locator('[data-testid="watch-banner"] .message'))
    expect(message.height, `${tag} 横幅文字行高随 u（Body 16·u 的行盒）`).toBeGreaterThan(16 * u * 0.9)
    expect(message.height, `${tag} 横幅文字行高随 u（Body 16·u 的行盒）`).toBeLessThan(16 * u * 2)

    readings.push(`${tag}：面板 ${panel.width.toFixed(1)}、组宽 ${playbackBox.width.toFixed(1)}、横幅顶 ${banner.y.toFixed(1)}`)
  }
  test.info().annotations.push({ type: 'reading', description: readings.join('；') })
  expect(errors).toEqual([])
})

test('回放失败指示器：面板宽与标题字号按单位数不变（四个视口）', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 60 个圆、HP 5，只点第一个，之后全部 miss：失败时刻约 2349.5 ms（同 27-3 的故事 270）。
  await openWatch(page, { mode: 'osu', setId: 505002, label: '50a fail', objectTimes: TIMES, audioMs: 16000, hp: 5 }, pressFrames('osu', [1000]))
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __owReplayFailState: () => { visible: boolean } }).__owReplayFailState().visible), { timeout: 30_000 }).toBe(true)

  const indicator = page.getByTestId('replay-fail-indicator')
  const readings: Array<{ tag: string; u: number; panelWidth: number; titlePx: number; buttonPadTop: number; buttonFontPx: number; buttonRadius: number; buttonHeight: number }> = []
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp)
    await expect(indicator).toBeVisible()
    await page.waitForTimeout(300)
    const read = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="replay-fail-indicator"] .panel') as HTMLElement
      const title = document.querySelector('[data-testid="replay-fail-title"]') as HTMLElement
      const button = document.querySelector('[data-testid="replay-fail-goto-results"]') as HTMLElement
      const cs = getComputedStyle(button)
      return {
        panelWidth: panel.offsetWidth,
        titlePx: parseFloat(getComputedStyle(title).fontSize),
        buttonPadTop: parseFloat(cs.paddingTop),
        buttonFontPx: parseFloat(cs.fontSize),
        buttonRadius: parseFloat(cs.borderTopLeftRadius),
        buttonHeight: button.offsetHeight,
      }
    })
    readings.push({ tag: `${vp.width}x${vp.height}`, u: unit(vp), ...read })
  }
  const base = readings[0]!
  for (const r of readings) {
    expect(r.panelWidth / r.u, `${r.tag} 面板宽按单位数与 1024×768 一致`).toBeCloseTo(base.panelWidth / base.u, 0)
    expect(r.titlePx / r.u, `${r.tag} 标题字号按单位数一致`).toBeCloseTo(base.titlePx / base.u, 1)
    // 按钮：读计算样式里的内边距、字号、圆角（都是精确值）。整块高度 = 内边距 + 1 px 描边（不缩）+ 一行字（`line-height: normal`，字体度量取整），
    // 不是单位的整倍数，所以高度只记读数、不断言。
    expect(r.buttonPadTop / r.u, `${r.tag} 按钮上内边距按单位数一致`).toBeCloseTo(base.buttonPadTop / base.u, 1)
    expect(r.buttonFontPx / r.u, `${r.tag} 按钮字号按单位数一致`).toBeCloseTo(base.buttonFontPx / base.u, 1)
    expect(r.buttonRadius / r.u, `${r.tag} 按钮圆角按单位数一致`).toBeCloseTo(base.buttonRadius / base.u, 1)
  }
  test.info().annotations.push({ type: 'reading', description: JSON.stringify(readings) })
  expect(errors).toEqual([])
})
