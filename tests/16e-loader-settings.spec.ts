// 16e：过渡屏右栏（官方 `PlayerLoader` 的 `sideContent`，游玩前设置组：视觉 / 音频 / 输入）。端到端从真实入口（导入 → 选歌 → 开始）出发。
//
// 官方出处（`pinned-b11b274d`）：`PlayerLoader.cs:205-282`（右栏版式）、`:136-145`（`ReadyForGameplay`：悬停窗格不放行，闲置 1500 ms 放行，拖动不放行）、`:306`（`IdleTracker(1500)`）、
// `:380-383`、`:622-629`、`:650-666`（进退场）、`:514-537`（悬停视觉组预览）、`:586-611`（快速重开没有右栏）；`SettingsToolboxGroup.cs`（组头、折叠、淡入）；
// `VisualSettings.cs`、`AudioSettings.cs`、`InputSettings.cs`（条目）；`PlayerSettingsGroup.cs:17-22`（悬停截断）；`OsuScrollContainer.cs:138-141`（滚动条悬停截断）。
//
// 时钟：过渡屏的毫秒用手动时钟（`tests/helpers/loader16b.ts`）；组的淡入、折叠是 CSS 过渡（真实时间）；游玩屏背景的 800 ms 过渡读 `performance.now()`（真实时间）。
// 每条用例头注释写「拔线」：让这根线失效、用例必须红（16e 按 CLAUDE.md「计划与流程」由单测接缝上的先红后绿满足，不另建变异副本，见返回报告）。

import { chromium, expect, test, type LaunchOptions, type Page } from '@playwright/test'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { songSelectMetrics } from '../src/screens/songSelectLayout.ts'
import { backdropState, waitBackdropSettled } from './helpers/framebuffer36c'
import { seekToTrackTime, waitForGameplayPlaying } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { decodePng, meanRgb } from './helpers/pngTools'
import { evenTimes, expandWatchPanel, openWatch, pressFrames } from './helpers/watch27'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  installFocusStub,
  installLoaderClock,
  installTrackProbe,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  setForcedFocus,
  setLoaderElapsed,
  startFromSelect,
  waitForAssembled,
  type LoaderFixture,
} from './helpers/loader16b'

test.setTimeout(150_000)

// ---------------------------------------------------------------------------------------------
// 装配与读数
// ---------------------------------------------------------------------------------------------

async function setup(page: Page, overrides: Partial<LoaderFixture> = {}): Promise<{ errors: string[] }> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await page.addInitScript(installTrackProbe)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz({ ...DEFAULT_FIXTURE, ...overrides }))
  return { errors }
}

async function clearNotifications(page: Page): Promise<void> {
  const items = page.getByTestId('notification-item')
  const deadline = Date.now() + 15_000
  while ((await items.count()) > 0) {
    if (Date.now() > deadline) throw new Error('通知点不完')
    await page.getByTestId('notification-dismiss').first().click()
    await page.waitForTimeout(300)
  }
}

/** 开始 → 装配完成 → 钟面推到 1300 ms（右栏 750 ms 起、500 ms 淡入走完，1250 ms 到位）。返回时过渡屏还在等待。 */
async function toStable(page: Page): Promise<void> {
  await startFromSelect(page)
  await advanceToAssembled(page)
  // 导入产生的「导入完成」通知条（z-index 60）落在右上角，会盖住右栏第一个组的标题：等它出现（过渡屏期间才出现），点掉。
  await page.getByTestId('notification-item').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
  await clearNotifications(page)
  await setLoaderElapsed(page, 1300)
}

async function box(page: Page, testid: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await page.getByTestId(testid).boundingBox()
  if (!b) throw new Error(`${testid} 没有盒子`)
  return b
}

async function moveTo(page: Page, testid: string, dx = 0, dy = 0): Promise<void> {
  const b = await box(page, testid)
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy)
}

/** 指针挪到舞台左侧的空白处（没有提示卡、没有任何组）。 */
async function moveAway(page: Page): Promise<void> {
  await page.mouse.move(8, 420)
}

const phaseOf = (page: Page): Promise<string | null> => loaderRoot(page).getAttribute('data-loader-phase')

async function readVar(page: Page, name: string): Promise<number> {
  return loaderRoot(page).evaluate((el, n) => Number(el.style.getPropertyValue(n)), name)
}

/** 右栏里设一个滑条（百分比），走真实的 `input` 事件。 */
async function setSlider(page: Page, id: string, percent: number, scope = 'loader'): Promise<void> {
  await page.getByTestId(`${scope}-setting-${id}-input`).evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, percent)
}

async function sliderPercent(page: Page, id: string, scope = 'loader'): Promise<string> {
  return (await page.getByTestId(`${scope}-setting-${id}-value`).textContent())?.trim() ?? ''
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

async function setSettingsSlider(page: Page, testid: string, percent: number): Promise<void> {
  await page.getByTestId(testid).evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, percent)
}

/** 过渡屏背景替身的读数：滤镜里的模糊 σ（CSS px）与亮度变量（亮度 × (1 − 压暗)）。 */
async function domBackdrop(page: Page): Promise<{ blur: number; brightness: number }> {
  return loaderRoot(page).evaluate((root) => {
    const stage = root.querySelector('[data-testid="loader-backdrop"] .bg-stage') as HTMLElement
    const match = getComputedStyle(stage).filter.match(/blur\(([\d.]+)px\)/)
    return { blur: match ? Number(match[1]) : Number.NaN, brightness: Number(root.style.getPropertyValue('--loader-backdrop-brightness')) }
  })
}

/** 游玩屏入场层的压暗层不透明度（`1 − 亮度`，16e 的测试钩子）。 */
async function entryDimAlpha(page: Page): Promise<number | null> {
  return page.evaluate(() => (window as unknown as { __owEntryDimAlpha?: () => number | null }).__owEntryDimAlpha?.() ?? null)
}

async function computed(page: Page, testid: string, prop: string): Promise<string> {
  return page.getByTestId(testid).evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop)
}

// ---------------------------------------------------------------------------------------------
// 1. 版式与条目
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：版式与条目', () => {
  // 拔线：`PlayerLoader` 不挂 `LoaderSettingsColumn` → 全红；组间距、内边距、宽度改一个数 → 对应断言红；条目顺序换一个 → 条目顺序那条红；输入组读写不取反 → 同步那条用例红。
  test('右上角三个组：宽 320、组宽 270、间距 20、内边距 25、底部让出页脚；组头 30 高、大写粗体 17；条目顺序与控件类型照官方；左侧留 20 的槽', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)

    const viewport = page.viewportSize()!
    // 46c：右栏与左列同在过渡屏里，长度是官方单位数 × 本屏单位；从选歌页进来工具栏显示，单位是 u = min(W/1024, (H − 40·s1)/768)。
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
    const u = Math.min(viewport.width / 1024, (viewport.height - 40 * s1) / 768)
    const side = await box(page, 'loader-side')
    const toolbar = await box(page, 'toolbar')
    expect(side.width, '右栏宽 = 270 + 25 × 2').toBeCloseTo(320 * u, 0)
    expect(side.x + side.width, '贴右').toBeCloseTo(viewport.width, 0)
    expect(side.y, '顶部让出工具栏（与左边的提示卡同一个让法）').toBeCloseTo(toolbar.y + toolbar.height, 0)
    const footerPx = songSelectMetrics(viewport.width, viewport.height).footerPx
    expect(side.y + side.height, '底部让出页脚高度').toBeCloseTo(viewport.height - footerPx, 0)
    expect(await computed(page, 'loader-side-scroll', 'overflow-y'), '纵向可滚动').toBe('auto')

    const scroll = await box(page, 'loader-side-scroll')
    const ids = ['visual', 'audio', 'input']
    const groups = []
    for (const id of ids) groups.push(await box(page, `loader-settings-group-${id}`))
    expect(groups[0]!.y, '内边距 25').toBeCloseTo(scroll.y + 25 * u, 0)
    expect(groups[0]!.x, '左内边距 25').toBeCloseTo(scroll.x + 25 * u, 0)
    for (const g of groups) expect(g.width, '组宽 270').toBeCloseTo(270 * u, 0)
    for (let i = 0; i < 2; i++) expect(groups[i + 1]!.y - (groups[i]!.y + groups[i]!.height), `第 ${i + 1}、${i + 2} 组之间间距 20`).toBeCloseTo(20 * u, 0)
    expect(groups[2]!.y + groups[2]!.height + 25 * u, '内容放得下，不需要滚动').toBeLessThanOrEqual(scroll.y + scroll.height + 1)

    // 组头：高 30、标题大写粗体 17。
    for (const id of ids) {
      expect(await page.getByTestId(`loader-settings-title-${id}`).evaluate((el) => (el.parentElement as HTMLElement).getBoundingClientRect().height), `${id} 组头高 30`).toBeCloseTo(30 * u, 0)
      expect(await computed(page, `loader-settings-title-${id}`, 'text-transform')).toBe('uppercase')
      expect(Number.parseFloat(await computed(page, `loader-settings-title-${id}`, 'font-size')), '标题字号 17').toBeCloseTo(17 * u, 1)
      expect(Number(await computed(page, `loader-settings-title-${id}`, 'font-weight'))).toBeGreaterThanOrEqual(700)
    }

    // 条目顺序（官方 `VisualSettings.cs:23-43`、`AudioSettings.cs:21-32`、`InputSettings.cs:14-31`）。
    const itemIds = async (id: string): Promise<(string | null)[]> =>
      page.locator(`[data-testid="loader-settings-group-${id}"] .lsi`).evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
    expect(await itemIds('visual')).toEqual([
      'loader-setting-background-dim',
      'loader-setting-background-blur',
      'loader-setting-storyboard-video',
      'loader-setting-beatmap-skins',
      'loader-setting-beatmap-colours',
      'loader-setting-combo-colour-normalisation',
    ])
    expect(await itemIds('audio')).toEqual(['loader-setting-beatmap-hitsounds'])
    expect(await itemIds('input')).toEqual(['loader-setting-mouse-buttons-disabled'])

    // 控件类型与缺省值：三个百分比滑条（压暗 70%、模糊 0%、归一化 20%），其余是开关（缺省都开，禁用鼠标按键缺省不勾）。
    for (const [id, percent] of [['background-dim', '70'], ['background-blur', '0'], ['combo-colour-normalisation', '20']] as const) {
      const input = page.getByTestId(`loader-setting-${id}-input`)
      await expect(input).toHaveAttribute('type', 'range')
      await expect(input).toHaveValue(percent)
      await expect(page.getByTestId(`loader-setting-${id}-value`)).toHaveText(`${percent}%`)
    }
    for (const id of ['storyboard-video', 'beatmap-skins', 'beatmap-colours', 'beatmap-hitsounds']) {
      await expect(page.getByTestId(`loader-setting-${id}-input`)).toHaveAttribute('type', 'checkbox')
      await expect(page.getByTestId(`loader-setting-${id}-input`)).toBeChecked()
    }
    await expect(page.getByTestId('loader-setting-mouse-buttons-disabled-input')).not.toBeChecked()

    // 条目：左侧 20 是「恢复默认」钮的槽，右侧留白 20（`SettingsItem.cs:189-205`）；组的内容内边距水平 10。
    const label = await page.getByTestId('loader-setting-background-dim').locator('label').boundingBox()
    expect(label!.x - groups[0]!.x, '标签左缘 = 组内边距 10 + 槽 20').toBeCloseTo(30 * u, 0)
    expect((await box(page, 'loader-setting-background-dim-input')).width, '控件宽 = 270 − 10 × 2 − 20 × 2').toBeCloseTo(210 * u, 0)
    expect(errors).toEqual([])
  })

  // 拔线：`sideOffset` / `sideAlpha` 不写进根元素 → 位置与透明度读数红；`PlayerLoader` 的右栏不读它们（恒到位）→ 749 ms 的读数红。
  test('进场：750 ms 之后 500 ms 淡入（Easing.Out）、右移到位（OutQuint）；放行时 300 ms 淡出、600 ms 右移（OutQuint）', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)
    const viewport = page.viewportSize()!

    await setLoaderElapsed(page, 749)
    expect(await readVar(page, '--loader-side-alpha')).toBe(0)
    expect(await readVar(page, '--loader-side-offset')).toBe(1)
    expect((await box(page, 'loader-side')).x, '749 ms：整栏还在屏外').toBeCloseTo(viewport.width, 0)

    // 1000 ms = 进入 250 ms（进度 0.5）：Easing.Out = t(2 − t) = 0.75；OutQuint = 1 − (1 − t)^5 = 0.96875 ⇒ 剩 0.03125。
    await setLoaderElapsed(page, 1000)
    expect(await readVar(page, '--loader-side-alpha')).toBeCloseTo(0.75, 3)
    expect(await readVar(page, '--loader-side-offset')).toBeCloseTo(0.03125, 3)
    await setLoaderElapsed(page, 1250)
    expect(await readVar(page, '--loader-side-alpha')).toBe(1)
    expect(await readVar(page, '--loader-side-offset')).toBe(0)
    expect((await box(page, 'loader-side')).x + (await box(page, 'loader-side')).width).toBeCloseTo(viewport.width, 0)

    // 放行：从 1250 起读不到抖动，直接走到放行（点设置不会发生，钟面上没有交互）。
    await advanceToRelease(page, 3000)
    await advanceLoaderClock(page, 150)
    // 退场 150 ms：淡出 300 ms OutQuint 走了一半 ⇒ alpha = 1 − 0.96875；右移 600 ms OutQuint 走了 1/4 ⇒ offset = 1 − 0.75^5 = 0.7627。
    expect(await readVar(page, '--loader-side-alpha')).toBeCloseTo(0.03125, 3)
    expect(await readVar(page, '--loader-side-offset')).toBeCloseTo(0.7627, 3)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 2. 悬停闸
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：悬停闸', () => {
  // 拔线：`PlayerLoader` 的 `hoveringPane` 不算 `.loader-settings-group` → 1800 就去抖，红；`IDLE_MS` 改 0 → 悬停时 1800 也算闲置，红；
  // `isIdle` 的 `>` 改 `>=` → 2800 就放行准备，红。
  test('到点时指针停在设置组上且最近 1500 ms 内操作过：不放行；闲置满 1500 ms（严格大于）后进入去抖，再 500 ms 放行', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    await moveTo(page, 'loader-settings-title-visual')
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    expect(await page.getByTestId('loader-settings-group-visual').evaluate((el) => el.matches(':hover')), '指针确实在组上').toBe(true)

    await setLoaderElapsed(page, 1800)
    expect(await phaseOf(page), '到点：悬停组且 500 ms 前动过，未闲置').toBe('waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')
    await setLoaderElapsed(page, 2800)
    expect(await phaseOf(page), '距上次交互整 1500 ms：严格大于才算闲置').toBe('waiting')
    await setLoaderElapsed(page, 2801)
    expect(await phaseOf(page), '1501 ms：闲置，就绪，开始去抖').toBe('debouncing')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'false')
    await setLoaderElapsed(page, 3300)
    expect(await phaseOf(page), '去抖 499 ms').toBe('debouncing')
    await setLoaderElapsed(page, 3301)
    expect(await phaseOf(page), '去抖走满：放行').toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：同上；`PUSH_DEBOUNCE_MS` 改 0 → 移开就放行，「去抖 499」红。
  test('指针移开后经 500 ms 去抖放行；去抖中又回到组上则取消、重新计', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    await moveTo(page, 'loader-settings-title-audio')
    await setLoaderElapsed(page, 1800)
    expect(await phaseOf(page)).toBe('waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')

    await moveAway(page)
    await advanceLoaderClock(page, 0)
    expect(await phaseOf(page), '移开：就绪，开始去抖').toBe('debouncing')
    await advanceLoaderClock(page, 300)
    await moveTo(page, 'loader-settings-title-input')
    await advanceLoaderClock(page, 0)
    expect(await phaseOf(page), '去抖中又悬停到组上：取消').toBe('waiting')
    await moveAway(page)
    await advanceLoaderClock(page, 0)
    expect(await phaseOf(page), '再次移开：重新计').toBe('debouncing')
    await advanceLoaderClock(page, 499)
    expect(await phaseOf(page), '重新计时的 499 ms').toBe('debouncing')
    await advanceLoaderClock(page, 1)
    expect(await phaseOf(page), '满 500 ms 放行').toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：把 logo 也算进 `hoveringPane` → 1800 时仍在等待，红。
  test('指针在 logo 上、不在任何设置组上：放行不受影响', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    await moveTo(page, 'loader-logo')
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await setLoaderElapsed(page, 1800)
    expect(await phaseOf(page), '悬停 logo 不拦').toBe('debouncing')
    await setLoaderElapsed(page, 2300)
    expect(await phaseOf(page)).toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：`dragging` 写死 false（16e 之前的样子）→ 3000 时放行，红；组不置 `data-dragging` → 同样红。
  test('拖滑条期间不放行：拖住不动超过 1500 ms 也不放行；松开后回到悬停闸的规则', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    const input = await box(page, 'loader-setting-background-dim-input')
    // 压暗缺省 70%：nub 中心 = 左缘 + 25 + (210 − 50) × 0.7。
    const nubX = input.x + 25 + (input.width - 50) * 0.7
    const y = input.y + input.height / 2
    await page.mouse.move(nubX, y)
    await page.mouse.down()
    await page.mouse.move(nubX + 30, y)
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-dragging', 'true')
    expect(Number((await sliderPercent(page, 'background-dim')).replace('%', '')), '拖动改了压暗').toBeGreaterThan(70)

    // 钟面上一次交互是 1300（这次拖动）；一动不动推到 3000：早已闲置，但还在拖。
    await setLoaderElapsed(page, 3000)
    expect(await phaseOf(page), '拖住不动超过 1500 ms：仍不放行').toBe('waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')

    await page.mouse.up()
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-dragging', 'false')
    await advanceLoaderClock(page, 0)
    expect(await phaseOf(page), '松开：指针仍在组上但已闲置，进入去抖').toBe('debouncing')
    await advanceLoaderClock(page, 500)
    expect(await phaseOf(page)).toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 3. 组头、折叠、淡入
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：组头与折叠', () => {
  // 拔线：`groupTargets` 的 `mouseInBounds` 分支恒为假 → 淡入读数红；背景与钮的 transition 改时长 → 声明值红；展开钮不渲染 → 点击红。
  test('指针进出组：背景透明度 0.1 ↔ 1、展开钮 0 ↔ 1，500 ms OutQuint；点按钮折叠，指针在组内时内容保持展开、只有标题变灰（200 ms OutQuint）', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    await setForcedFocus(page, false) // 不让过渡屏在这里放行
    const bg = (): Promise<number> => page.getByTestId('loader-settings-group-visual').locator('.lsg-bg').evaluate((el) => Number(getComputedStyle(el).opacity))
    const toggleOpacity = (): Promise<number> => page.getByTestId('loader-settings-toggle-visual').evaluate((el) => Number(getComputedStyle(el).opacity))

    // 声明的过渡：500 ms OutQuint（`SettingsToolboxGroup.cs:199`）。
    const bgTransition = await page.getByTestId('loader-settings-group-visual').locator('.lsg-bg').evaluate((el) => ({ d: getComputedStyle(el).transitionDuration, f: getComputedStyle(el).transitionTimingFunction }))
    expect(bgTransition.d).toBe('0.5s')
    expect(bgTransition.f).toBe('cubic-bezier(0.23, 1, 0.32, 1)')
    expect(await computed(page, 'loader-settings-toggle-visual', 'transition-duration')).toContain('0.5s')

    await moveAway(page)
    await expect.poll(bg).toBeCloseTo(0.1, 2)
    await expect.poll(toggleOpacity).toBeCloseTo(0, 2)
    await moveTo(page, 'loader-settings-title-visual')
    await expect.poll(bg, { timeout: 2000 }).toBeCloseTo(1, 2)
    await expect.poll(toggleOpacity, { timeout: 2000 }).toBeCloseTo(1, 2)
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-pointer-in', 'true')
    await moveAway(page)
    await expect.poll(bg, { timeout: 2000 }).toBeCloseTo(0.1, 2)
    await expect.poll(toggleOpacity, { timeout: 2000 }).toBeCloseTo(0, 2)

    // 折叠：点按钮，指针仍在组内 ⇒ 内容保持展开；标题变灰 0.7（200 ms OutQuint）。
    const contentHeight = (id: string) => (): Promise<number> => page.getByTestId(`loader-settings-content-${id}`).evaluate((el) => el.getBoundingClientRect().height)
    const openHeight = await contentHeight('visual')()
    expect(openHeight, '展开时内容有高度').toBeGreaterThan(100)
    expect(await computed(page, 'loader-settings-content-visual', 'transition-duration')).toContain('0.25s')
    const title = (): Promise<string> => page.getByTestId('loader-settings-title-visual').evaluate((el) => getComputedStyle(el.parentElement as HTMLElement).filter)
    expect(await title()).toBe('brightness(1)')
    await moveTo(page, 'loader-settings-toggle-visual')
    await expect.poll(toggleOpacity, { timeout: 2000 }).toBeCloseTo(1, 2)
    await page.getByTestId('loader-settings-toggle-visual').click()
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-expanded', 'false')
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-content-open', 'true')
    await expect.poll(title, { timeout: 2000 }).toBe('brightness(0.7)')
    await page.waitForTimeout(400)
    expect(await contentHeight('visual')(), '指针还在组内：内容没收').toBeCloseTo(openHeight, 0)

    // 指针移出：内容 250 ms 收到 0。
    await moveAway(page)
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-content-open', 'false')
    await expect.poll(contentHeight('visual'), { timeout: 2000 }).toBe(0)

    // 折叠状态下指针移入：自动展开，标题仍是灰的；移出后收回。
    await moveTo(page, 'loader-settings-title-visual')
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-content-open', 'true')
    await expect.poll(contentHeight('visual'), { timeout: 2000 }).toBeCloseTo(openHeight, 0)
    expect(await title(), '悬停展开时标题仍是灰的').toBe('brightness(0.7)')
    await moveAway(page)
    await expect.poll(contentHeight('visual'), { timeout: 2000 }).toBe(0)

    // 折叠状态下拖组内的滑条：拖动期间（指针已经移出组）保持展开，松手并移出后收回。
    await moveTo(page, 'loader-settings-title-visual')
    await expect.poll(contentHeight('visual'), { timeout: 2000 }).toBeCloseTo(openHeight, 0)
    const input = await box(page, 'loader-setting-background-blur-input')
    const nubX = input.x + 25 // 模糊缺省 0%：nub 在最左
    const y = input.y + input.height / 2
    await page.mouse.move(nubX, y)
    await page.mouse.down()
    await page.mouse.move(8, 420, { steps: 4 }) // 拖出组外（原生滑条拖动时浏览器抓着指针，组仍收到后续的指针事件，`data-pointer-in` 此时不变，不断言它）
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-dragging', 'true')
    await page.waitForTimeout(400)
    expect(await contentHeight('visual')(), '拖动期间保持展开').toBeCloseTo(openHeight, 0)
    await page.mouse.up()
    await page.mouse.move(8, 424) // 松手后指针才真正离开组
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-dragging', 'false')
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-content-open', 'false')
    await expect.poll(contentHeight('visual'), { timeout: 2000 }).toBe(0)

    // 再点按钮恢复展开：标题回白。
    await moveTo(page, 'loader-settings-title-visual')
    await expect.poll(toggleOpacity, { timeout: 2000 }).toBeCloseTo(1, 2)
    await page.getByTestId('loader-settings-toggle-visual').click()
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-expanded', 'true')
    await expect.poll(title, { timeout: 2000 }).toBe('brightness(1)')
    await moveAway(page)
    await page.waitForTimeout(400)
    expect(await contentHeight('visual')(), '展开状态下移出：内容不收').toBeCloseTo(openHeight, 0)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 4. 悬停预览
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：悬停视觉组时背景预览', () => {
  // 拔线：`previewPlan` 的悬停分支删掉（恒按加载页的值）→ 悬停读数红；`Gameplay` 不读 `loaderPreview`（Pixi 背景不跟）→ Pixi 的 dim / σ 红；
  // 入场层不收亮度（`setPreReleaseBrightness` 不调）→ 压暗层读数红；音频组、输入组也触发预览 → 「音频组不预览」红。
  test('悬停视觉组：背景压暗取用户值、模糊 = 等级 × 25、撤掉 0.8 的压暗（替身与 Pixi 两处）；移开后 800 ms 内回到加载页的值；悬停音频组不预览', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    await setForcedFocus(page, false)
    await setSlider(page, 'background-dim', 40)
    await setSlider(page, 'background-blur', 40)

    // 基线：加载页自己的背景——压暗 0、模糊 15、亮度 0.8。
    await moveAway(page)
    await setLoaderElapsed(page, 1500)
    expect(await domBackdrop(page)).toEqual({ blur: 15, brightness: expect.closeTo(0.8, 3) })
    await waitBackdropSettled(page, { dim: 0, blurSigma: 15 })
    await expect.poll(() => entryDimAlpha(page)).toBeCloseTo(0.2, 3)

    // 悬停音频组：不是视觉组，不预览（官方 `:516` 只认 VisualSettings）。
    await moveTo(page, 'loader-settings-title-audio')
    await setLoaderElapsed(page, 2400)
    expect(await domBackdrop(page)).toEqual({ blur: 15, brightness: expect.closeTo(0.8, 3) })
    expect(await entryDimAlpha(page)).toBeCloseTo(0.2, 3)

    // 悬停视觉组：压暗 0.4、模糊 0.4 × 25 = 10、亮度 1（撤掉 0.8）⇒ 亮度变量 = 1 × (1 − 0.4)。
    await moveTo(page, 'loader-settings-title-visual')
    await setLoaderElapsed(page, 3300) // 钟面走过 900 ms ≥ 800 ms：压暗与模糊到位
    const preview = await domBackdrop(page)
    expect(preview.blur).toBeCloseTo(10, 2)
    expect(preview.brightness).toBeCloseTo(0.6, 3)
    await waitBackdropSettled(page, { dim: 0.4, blurSigma: 10 })
    await expect.poll(() => entryDimAlpha(page), { timeout: 5000 }).toBe(0)
    await expect(page.getByTestId('loader-settings-group-visual')).toHaveAttribute('data-pointer-in', 'true')

    // 移开：800 ms 内回到加载页的值。
    await moveAway(page)
    await setLoaderElapsed(page, 4300)
    const back = await domBackdrop(page)
    expect(back.blur).toBeCloseTo(15, 2)
    expect(back.brightness).toBeCloseTo(0.8, 3)
    await waitBackdropSettled(page, { dim: 0, blurSigma: 15 })
    await expect.poll(() => entryDimAlpha(page), { timeout: 5000 }).toBeCloseTo(0.2, 3)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 5. 读写同一份存储
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：与设置页同一份存储', () => {
  // 拔线：条目写的不是设置页的键（如另起一个键）→ 设置页读数红；订阅不接（`subscribeSetting` / `onSkinChanged`）→ 设置页改、右栏不跟，红；
  // 输入组不取反 → 设置页「允许鼠标按键」的读数红；`Gameplay` 不读 `dimLevel` → 游玩后 dim 红。
  test('在右栏改一项，设置页看到同一个值；在设置页改，右栏同步；进入游玩后背景压暗取右栏改的值', async ({ page }) => {
    const { errors } = await setup(page, { objectMs: 1500 })
    await toStable(page)

    // 滑条：压暗。
    await setSlider(page, 'background-dim', 30)
    expect(await sliderPercent(page, 'background-dim')).toBe('30%')
    await setSlider(page, 'combo-colour-normalisation', 55)
    // 开关：故事板与视频（设置键）、谱面皮肤、谱面打击音（皮肤开关）、禁用鼠标按键（取反）。
    await page.getByTestId('loader-setting-storyboard-video-input').uncheck()
    await page.getByTestId('loader-setting-beatmap-skins-input').uncheck()
    await page.getByTestId('loader-setting-beatmap-hitsounds-input').uncheck()
    await page.getByTestId('loader-setting-mouse-buttons-disabled-input').check()

    await openSettings(page)
    await expect(page.getByTestId('settings-background-dim')).toHaveValue('30')
    await expect(page.getByTestId('settings-background-dim-value')).toHaveText('30%')
    await expect(page.getByTestId('settings-combo-colour-normalisation')).toHaveValue('55')
    await expect(page.getByTestId('settings-storyboard-video-toggle')).not.toBeChecked()
    await expect(page.getByTestId('settings-beatmap-skins-toggle')).not.toBeChecked()
    await expect(page.getByTestId('settings-beatmap-hitsounds-toggle')).not.toBeChecked()
    await expect(page.getByTestId('settings-beatmap-colours-toggle'), '没动过的开关仍是开').toBeChecked()
    await expect(page.getByTestId('settings-mouse-buttons-toggle'), '右栏「禁用」勾上 = 设置页「允许」不勾').not.toBeChecked()

    // 反向：设置页改，右栏（过渡屏仍挂着）同步。
    await setSettingsSlider(page, 'settings-background-dim', 50)
    await setSettingsSlider(page, 'settings-background-blur', 20)
    await page.getByTestId('settings-storyboard-video-toggle').check()
    await page.getByTestId('settings-beatmap-hitsounds-toggle').check()
    await page.getByTestId('settings-mouse-buttons-toggle').check()
    // 开场之前官方算间奏（`BreakTracker.IsBreakTime`），压暗会减 0.3；关掉「间奏时减弱压暗」，读数才直接是用户值。
    await page.getByTestId('settings-lighten-during-breaks-toggle').uncheck()
    await expect(page.getByTestId('loader-setting-background-dim-input')).toHaveValue('50')
    expect(await sliderPercent(page, 'background-dim')).toBe('50%')
    expect(await sliderPercent(page, 'background-blur')).toBe('20%')
    await expect(page.getByTestId('loader-setting-storyboard-video-input')).toBeChecked()
    await expect(page.getByTestId('loader-setting-beatmap-hitsounds-input')).toBeChecked()
    await expect(page.getByTestId('loader-setting-beatmap-skins-input'), '设置页没动的仍是关').not.toBeChecked()
    await expect(page.getByTestId('loader-setting-mouse-buttons-disabled-input')).not.toBeChecked()
    await closeSettings(page)

    // 进入游玩后生效：背景压暗 0.5、模糊 0.2 × 25 = 5。点设置的交互都记在钟面 1300 ms，放行要距上次交互严格大于 1500 ms，所以首次检查放到 3100。
    await advanceToRelease(page, 3100)
    await waitForGameplayPlaying(page)
    await page.waitForTimeout(2500) // 800 ms 过渡走完；第一个物件（1500 ms）也已经出现，皮肤纹理的读取会走到
    const settled = await backdropState(page)
    expect({ dim: settled?.dim, blurSigma: settled?.blurSigma, errors }, '进入游玩后的背景读数与页面错误').toEqual({ dim: 0.5, blurSigma: 5, errors: [] })
  })

  // 拔线：输入组读写不经 `mouseButtonsEnabledInGameplay`（或不取反）→ 「禁用」那一组 combo 变 1，红；对照组（没勾）combo 为 1 说明点击坐标与时刻没问题。
  for (const disabled of [true, false]) {
    test(`游玩中禁用鼠标按键${disabled ? '勾上：鼠标点击不产生判定' : '没勾（对照）：鼠标点击命中'}`, async ({ page }) => {
      const { errors } = await setup(page, { objectMs: 2000, objectCount: 2, objectGapMs: 1000 })
      await toStable(page)
      if (disabled) await page.getByTestId('loader-setting-mouse-buttons-disabled-input').check()
      await advanceToRelease(page, 3100)
      await waitForGameplayPlaying(page)

      const stage = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        const rect = el.getBoundingClientRect()
        return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
      })
      const c0 = createOsuPlayfieldTransform(stage.width, stage.height).toCanvas(128, 192)
      await seekToTrackTime(page, 2000)
      await page.evaluate(
        ({ clientX, clientY }) => {
          const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
          const init = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
          stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
          stageEl.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
        },
        { clientX: stage.left + c0.x, clientY: stage.top + c0.y },
      )
      await seekToTrackTime(page, 2900)
      await expect(page.getByTestId('hud-progress')).toHaveText('1 / 2')
      await expect(page.getByTestId('hud-combo')).toHaveText(disabled ? '0x' : '1x', { timeout: 3000 })
      expect(errors).toEqual([])
    })
  }
})

// ---------------------------------------------------------------------------------------------
// 6. 窄视口、滚动条
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：窄视口', () => {
  test.use({ viewport: { width: 480, height: 360 } })

  // 拔线：滚动容器 `overflow-y` 不是 auto → 滚不到底，红；把滚动容器的空白处也算悬停 → 间隙那一步红。
  test('固定宽 320、纵向滚动、没有窄屏分支：滚到底能看到输入组；指针在组之间的空白处不拦', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    // 88：窄而矮的视口里整层纵向滚动，右栏在内容之后：先滚进视野，后面指针才落在它的组之间。
    await page.getByTestId('loader-side').evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

    const side = await box(page, 'loader-side')
    expect(side.width, '窄视口也是 320').toBeCloseTo(320, 0)
    expect(side.x, '整栏在视口里').toBeGreaterThanOrEqual(0)
    expect(side.x + side.width).toBeCloseTo(480, 0)
    const m = await page.getByTestId('loader-side-scroll').evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
    expect(m.scrollHeight, '内容比容器高').toBeGreaterThan(m.clientHeight)

    const before = (await box(page, 'loader-settings-group-input')).y
    await page.getByTestId('loader-side-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const scroll = await box(page, 'loader-side-scroll')
    const input = await box(page, 'loader-settings-group-input')
    expect(input.y, '滚动之后输入组上移').toBeLessThan(before)
    expect(input.y + input.height, '滚到底：输入组完整在容器里').toBeLessThanOrEqual(scroll.y + scroll.height + 1)

    // 组之间的空白（滚动容器自己的区域，不是组也不是滚动条）：不拦。滚到底之后视觉组与音频组之间的缝可能滚出容器，滚回顶再量。
    await page.getByTestId('loader-side-scroll').evaluate((el) => (el.scrollTop = 0))
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const visual0 = await box(page, 'loader-settings-group-visual')
    const audio0 = await box(page, 'loader-settings-group-audio')
    const gap0 = (visual0.y + visual0.height + audio0.y) / 2
    await page.getByTestId('loader-side-scroll').evaluate((el, delta) => (el.scrollTop = delta), gap0 - scroll.y - scroll.height / 2)
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const visual = await box(page, 'loader-settings-group-visual')
    const audio = await box(page, 'loader-settings-group-audio')
    const gapY = (visual.y + visual.height + audio.y) / 2
    expect(gapY, '缝落在容器里').toBeGreaterThan(scroll.y)
    expect(gapY, '缝落在容器里').toBeLessThan(scroll.y + scroll.height)
    await page.mouse.move(visual.x + 100, gapY)
    await setLoaderElapsed(page, 1800)
    expect(await phaseOf(page), '空白处不算悬停在窗格上').toBe('debouncing')
    expect(errors).toEqual([])
  })

  // 拔线：`pointOnVerticalScrollbar` 不并进 `hoveringPane` → 滚动条上不拦，红。
  // Playwright 的无头浏览器默认带 `--hide-scrollbars`（滚动条宽 0，指针不可能落在上面），所以这一条自己起一个去掉该参数的浏览器，其余启动参数照项目配置。
  test('指针在右栏的滚动条上：不放行（官方 OsuScrollbar 在滚动条上截住悬停）；移开后恢复', async ({}, testInfo) => {
    const use = testInfo.project.use as { channel?: string; baseURL?: string; launchOptions?: LaunchOptions }
    const base = use.launchOptions ?? {}
    const ignore = Array.isArray(base.ignoreDefaultArgs) ? base.ignoreDefaultArgs : []
    const browser = await chromium.launch({ ...base, channel: use.channel, ignoreDefaultArgs: [...ignore, '--hide-scrollbars'] })
    try {
      const context = await browser.newContext({ baseURL: use.baseURL, viewport: { width: 480, height: 360 } })
      const page = await context.newPage()
      const { errors } = await setup(page)
      await toStable(page)
      const m = await page.getByTestId('loader-side-scroll').evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, bar: (el as HTMLElement).offsetWidth - el.clientWidth }))
      expect(m.scrollHeight, '内容比容器高').toBeGreaterThan(m.clientHeight)
      expect(m.bar, '滚动条可见（宽 > 0）').toBeGreaterThan(0)
      // 88：窄而矮的视口里整层纵向滚动，右栏在内容之后，先把它滚进视野，指针才够得着它的滚动条。
      await page.getByTestId('loader-side').evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      const scroll = await box(page, 'loader-side-scroll')

      await page.mouse.move(scroll.x + scroll.width - m.bar / 2, scroll.y + scroll.height / 2)
      await setLoaderElapsed(page, 1800)
      expect(await phaseOf(page), '滚动条上：不就绪').toBe('waiting')
      await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')
      // 同一高度、挪到滚动条左边一点（仍在滚动容器里，但不在滚动条上，也不在任何组上）：恢复。
      await page.mouse.move(scroll.x + scroll.width - m.bar - 4, scroll.y + scroll.height / 2)
      await advanceLoaderClock(page, 0)
      expect(await phaseOf(page), '离开滚动条：就绪').toBe('debouncing')
      expect(errors).toEqual([])
      await context.close()
    } finally {
      await browser.close()
    }
  })
})

// ---------------------------------------------------------------------------------------------
// 7. 重开
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：重开', () => {
  // 拔线：`{#if !quickRestart}` 去掉 → 快速重开时右栏出现，红；`previewPlan` 的 `|| quickRestart` 去掉 → 快速重开背景读数红；
  // `Gameplay` 的 `loaderPreview` 不接 → Pixi 的 dim / σ / 压暗层红；普通重开的 `sideOffset` 用首次进场的 750 ms 延迟 → 0 ms 的读数红。
  test('快速重开：右栏不显示，背景是预览状态（用户的压暗与模糊、撤掉 0.8）；普通重开：右栏延迟 0 淡入，背景回到加载页的值', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    await setSlider(page, 'background-dim', 30)
    await setSlider(page, 'background-blur', 40)
    await advanceToRelease(page, 3100)
    await waitForGameplayPlaying(page)
    await advanceLoaderClock(page, 1200)
    await expect(loaderRoot(page)).toHaveCount(0)

    // 快速重开：按住 quickRetry（默认 `）满 200 ms。只让过渡屏读到「窗口未激活」，时间线停住逐点读数。
    await setForcedFocus(page, false)
    await page.keyboard.down('Backquote')
    await expect(loaderRoot(page)).toBeVisible({ timeout: 5000 })
    await page.keyboard.up('Backquote')
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'quick')
    await expect(page.getByTestId('loader-side'), '快速重开没有右栏').toHaveCount(0)
    await expect(page.getByTestId('loader-footer')).toHaveCount(0) // 返回钮先藏（16d）：证明这是快速重开的 t = 0
    await waitForAssembled(page)
    await setLoaderElapsed(page, 800)
    const quick = await domBackdrop(page)
    expect(quick.blur, '快速重开的替身：模糊 = 0.4 × 25').toBeCloseTo(10, 2)
    expect(quick.brightness, '亮度 1、压暗 0.3 ⇒ 0.7').toBeCloseTo(0.7, 3)
    await waitBackdropSettled(page, { dim: 0.3, blurSigma: 10 })
    expect(await entryDimAlpha(page), '快速重开：压暗层撤掉').toBe(0)

    // 放行掉快速重开，再走一次普通重开（暂停菜单「重试」）。
    await setForcedFocus(page, true)
    await setLoaderElapsed(page, 1300)
    await advanceLoaderClock(page, 500)
    await waitForGameplayPlaying(page)
    await advanceLoaderClock(page, 1200)
    await expect(loaderRoot(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-restart').click()
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
    await setForcedFocus(page, false)
    await expect(page.getByTestId('loader-side'), '普通重开有右栏').toHaveCount(1)
    // 普通重开延迟 0：进入 250 ms（进度 0.5）时 alpha = 0.75（Easing.Out），而不是首次进场的 0。
    await setLoaderElapsed(page, 0)
    expect(await readVar(page, '--loader-side-alpha')).toBe(0)
    await setLoaderElapsed(page, 250)
    expect(await readVar(page, '--loader-side-alpha')).toBeCloseTo(0.75, 3)
    await setLoaderElapsed(page, 700)
    const normal = await domBackdrop(page)
    expect(normal.blur, '普通重开：背景回到加载页的 σ15').toBeCloseTo(15, 2)
    expect(normal.brightness).toBeCloseTo(0.8, 3)
    expect(errors).toEqual([])
  })
})


// ---------------------------------------------------------------------------------------------
// 7b. 37b 遗留：过渡屏右栏切「故事板与视频」总开关时，癫痫卡 250 ms 淡出 / 淡回
// ---------------------------------------------------------------------------------------------

test.describe('16e 右栏：故事板与视频总开关（37b 遗留）', () => {
  // 拔线：右栏的开关不写 `showStoryboard`（写别的键）→ 卡不淡出，红；`.loader-card` 去掉 opacity 的 transition → 250 ms 内读不到中间值，红。
  test('在右栏切「故事板与视频」：癫痫卡 250 ms 淡出 / 淡回（仍在列表里）', async ({ page }) => {
    const { errors } = await setup(page, { epilepsy: true })
    await toStable(page)
    await setForcedFocus(page, false)
    const card = async (): Promise<{ visible: string | null; opacity: number; count: number }> =>
      page.evaluate(() => {
        const el = document.querySelector('[data-testid="loader-card-epilepsy"]') as HTMLElement | null
        return { visible: el?.getAttribute('data-visible') ?? null, opacity: el ? Number(getComputedStyle(el).opacity) : -1, count: document.querySelectorAll('[data-testid="loader-card-epilepsy"]').length }
      })
    await setLoaderElapsed(page, 1500)
    expect(await card()).toMatchObject({ visible: 'true', count: 1 })

    await page.evaluate(() => {
      const w = window as unknown as { __16eTrace: Array<{ t: number; opacity: number }>; __16eTraceOn: boolean }
      w.__16eTrace = []
      w.__16eTraceOn = true
      const tick = (): void => {
        if (!w.__16eTraceOn) return
        const el = document.querySelector('[data-testid="loader-card-epilepsy"]') as HTMLElement | null
        if (el) w.__16eTrace.push({ t: performance.now(), opacity: Number(getComputedStyle(el).opacity) })
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const stopTrace = (): Promise<Array<{ t: number; opacity: number }>> =>
      page.evaluate(() => {
        const w = window as unknown as { __16eTrace: Array<{ t: number; opacity: number }>; __16eTraceOn: boolean }
        w.__16eTraceOn = false
        return w.__16eTrace
      })

    await page.getByTestId('loader-setting-storyboard-video-input').uncheck()
    await expect.poll(async () => (await card()).opacity, { timeout: 3000 }).toBe(0)
    const trace = await stopTrace()
    const start = trace.find((p) => p.opacity < 0.99)
    const end = trace.find((p) => p.opacity === 0)
    expect(start && end, `淡出过程中读到了中间值：${JSON.stringify(trace.filter((_, i) => i % 4 === 0))}`).toBeTruthy()
    expect(trace.some((p) => p.opacity > 0.02 && p.opacity < 0.98), '中间值').toBe(true)
    const fadeMs = end!.t - start!.t
    test.info().annotations.push({ type: 'card-fade-ms', description: fadeMs.toFixed(0) })
    expect(Math.abs(fadeMs - 250), `淡出时长 ${fadeMs.toFixed(0)} ms 应约 250`).toBeLessThanOrEqual(120)
    expect(await card()).toMatchObject({ visible: 'false', count: 1 })

    await page.getByTestId('loader-setting-storyboard-video-input').check()
    await expect.poll(async () => (await card()).opacity, { timeout: 3000 }).toBe(1)
    expect(await card()).toMatchObject({ visible: 'true', count: 1 })
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 8. 回放设置面板里的两组（D400；27-3b 已并入，本票接上）
// ---------------------------------------------------------------------------------------------

test.describe('16e 回放设置面板：视觉、音频两组', () => {
  // 拔线：`WatchControls` 不挂 `LoaderSettingsGroups` → 全红；多挂输入组 → 「没有输入组」红；`groupsDragging` 不接 → 拖出面板后面板收起，红；
  // 条目不读写同一份存储 → 设置页读数红。
  test('「播放」之后是视觉、音频两组（没有输入组），条目与过渡屏一致；拖组里的滑条时面板保持展开；面板里改的值设置页看到同一个', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const times = evenTimes(1000, 200, 60)
    await openWatch(page, { mode: 'osu', setId: 16501, label: '16e-replay', objectTimes: times, audioMs: 16000 }, pressFrames('osu', times))
    await expandWatchPanel(page)

    await expect(page.getByTestId('replay-settings-group-input'), '回放面板只有视觉、音频两组').toHaveCount(0)
    const playback = await box(page, 'watch-playback-group')
    const visual = await box(page, 'replay-settings-group-visual')
    const audio = await box(page, 'replay-settings-group-audio')
    expect(visual.x, '与「播放」组左缘对齐').toBeCloseTo(playback.x, 0)
    // 50a：回放面板的单位是 HUD 单位 u = min(宽 / 1024, 高 / 768)（默认视口 1280 × 720 下是 0.9375），长度 = 官方单位数 × u。
    const u = Math.min(1280 / 1024, 720 / 768)
    expect(visual.width, '组宽 270·u').toBeCloseTo(270 * u, 0)
    expect(visual.y - (playback.y + playback.height), '组间距 20·u').toBeCloseTo(20 * u, 0)
    expect(audio.y - (visual.y + visual.height), '组间距 20·u').toBeCloseTo(20 * u, 0)
    const itemIds = async (id: string): Promise<(string | null)[]> =>
      page.locator(`[data-testid="replay-settings-group-${id}"] .lsi`).evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
    expect(await itemIds('visual')).toEqual([
      'replay-setting-background-dim',
      'replay-setting-background-blur',
      'replay-setting-storyboard-video',
      'replay-setting-beatmap-skins',
      'replay-setting-beatmap-colours',
      'replay-setting-combo-colour-normalisation',
    ])
    expect(await itemIds('audio')).toEqual(['replay-setting-beatmap-hitsounds'])
    await expect(page.getByTestId('replay-setting-background-dim-input')).toHaveValue('70')

    // 拖视觉组里的滑条，指针拖出面板：面板保持展开（`ExpandingContainer` 拖着滑块不收）；松手后收起。
    await page.getByTestId('replay-setting-background-dim-input').scrollIntoViewIfNeeded()
    const input = await box(page, 'replay-setting-background-dim-input')
    const nubX = input.x + 25 * u + (input.width - 50 * u) * 0.7 // 50a：nub 宽 50·u
    const y = input.y + input.height / 2
    await page.mouse.move(nubX, y)
    await page.mouse.down()
    await page.mouse.move(40, y, { steps: 6 })
    await expect(page.getByTestId('replay-settings-group-visual')).toHaveAttribute('data-dragging', 'true')
    await page.waitForTimeout(700)
    await expect(page.getByTestId('watch-controls'), '拖着滑条：保持展开').toHaveAttribute('data-expanded', 'true')
    await page.mouse.up()
    await expect(page.getByTestId('watch-controls'), '松手后指针在面板外：收起').toHaveAttribute('data-expanded', 'false')

    // 面板里改的值：设置页同一份（离开回放 → 选歌页 → 设置）。
    await expandWatchPanel(page)
    await setSlider(page, 'background-dim', 35, 'replay')
    expect(await sliderPercent(page, 'background-dim', 'replay')).toBe('35%')
    // 回放里点皮肤开关：挂起到离开回放，渲染不受影响（此前实测在回放里点「谱面打击音」会抛 `followpoint was not preloaded`）；设置页读到同一个值。
    await page.getByTestId('replay-setting-beatmap-hitsounds-input').uncheck()
    await page.waitForTimeout(1500)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await openSettings(page)
    await expect(page.getByTestId('settings-background-dim')).toHaveValue('35')
    await expect(page.getByTestId('settings-beatmap-hitsounds-toggle')).not.toBeChecked()
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 9. 回放设置面板里四个组的组底色（71）
// ---------------------------------------------------------------------------------------------

/** 一个组头里「没有字也没有钮」的位置：指针停在组头左缘内侧；取样块在字的右缘与折叠钮的左缘正中（离指针至少一个标题宽）。 */
interface HeaderSpot {
  pointer: { x: number; y: number }
  patch: { x: number; y: number; size: number }
  gap: number
}

const PATCH_SIZE = 6

async function headerSpot(page: Page, group: { id: string; title: string; toggle: string }): Promise<HeaderSpot> {
  return page.evaluate(
    ({ id, title, toggle, size }) => {
      const groupEl = document.querySelector(`[data-testid="${id}"]`)
      const titleEl = groupEl?.querySelector(title)
      const toggleEl = document.querySelector(`[data-testid="${toggle}"]`)
      if (!groupEl || !titleEl || !toggleEl) throw new Error(`${id}：找不到组、标题或折叠钮`)
      const range = document.createRange()
      range.selectNodeContents(titleEl)
      const text = range.getBoundingClientRect()
      const btn = toggleEl.getBoundingClientRect()
      const box = groupEl.getBoundingClientRect()
      const centerY = btn.top + btn.height / 2
      const mid = (text.right + btn.left) / 2
      return {
        pointer: { x: box.left + 4, y: centerY },
        patch: { x: Math.round(mid - size / 2), y: Math.round(centerY - size / 2), size },
        gap: btn.left - text.right,
      }
    },
    { ...group, size: PATCH_SIZE },
  )
}

/** 浏览器合成之后的像素：`page.screenshot` 截一小块，解码取平均。 */
async function patchRgb(page: Page, patch: HeaderSpot['patch']): Promise<[number, number, number]> {
  const png = await page.screenshot({ clip: { x: patch.x, y: patch.y, width: patch.size, height: patch.size } })
  const [r, g, b] = meanRgb(decodePng(png), 0, 0, patch.size, patch.size)
  return [Math.round(r), Math.round(g), Math.round(b)]
}

/** 样式里的颜色值按浏览器的算法解成 rgb（用一个挂在 body 上的探针元素）。 */
async function resolvedColour(page: Page, cssValue: string): Promise<[number, number, number, number]> {
  return page.evaluate((value) => {
    const probe = document.createElement('div')
    probe.style.background = value
    document.body.appendChild(probe)
    const rgba = getComputedStyle(probe).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? []
    probe.remove()
    return [rgba[0] ?? 0, rgba[1] ?? 0, rgba[2] ?? 0, rgba[3] ?? 1] as [number, number, number, number]
  }, cssValue)
}

test.describe('16e 回放设置面板：四个组的组底色（71）', () => {
  // 官方四组都是 `PlayerSettingsGroup`（`SettingsToolboxGroup`），底色取 `colourProvider.Background4`，指针在组内时 0.1 → 1（`SettingsToolboxGroup.cs:89-94`、`:197-203`）。
  // 本仓「播放」「分析设置」两组由 `WatchControls` 手写、「视觉」「音频」两组复用 `LoaderSettingsGroup`：组底色必须从同一个令牌取。
  // 拔线：「播放」「分析设置」的 `.group` 底色改回 `rgb(0 0 0 / …)` 或另写一个色值 → 四组读数不一致，红；`LoaderSettingsGroup` 的 `.lsg-bg` 不读令牌（取值改了别的）→ 与令牌不等，红。
  test('osu! 存档回放，指针依次停在四个组的组头空白处（每次 ≥ 700 ms）：四组取样块的颜色逐通道相差不超过 2 级，且等于「设置工具组底色」令牌', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const times = evenTimes(1000, 200, 60)
    await openWatch(page, { mode: 'osu', setId: 16502, label: '71-replay', objectTimes: times, audioMs: 16000 }, pressFrames('osu', times))
    await expandWatchPanel(page)

    const groups = [
      { name: '播放', id: 'watch-playback-group', title: 'h3', toggle: 'watch-playback-group-toggle' },
      { name: '视觉', id: 'replay-settings-group-visual', title: '[data-testid="replay-settings-title-visual"]', toggle: 'replay-settings-toggle-visual' },
      { name: '音频', id: 'replay-settings-group-audio', title: '[data-testid="replay-settings-title-audio"]', toggle: 'replay-settings-toggle-audio' },
      { name: '分析设置', id: 'watch-analysis-group', title: 'h3', toggle: 'watch-analysis-group-toggle' },
    ]
    const readings: { name: string; rgb: [number, number, number] }[] = []
    for (const group of groups) {
      await page.getByTestId(group.id).scrollIntoViewIfNeeded()
      const spot = await headerSpot(page, group)
      expect(spot.gap, `${group.name}：组头里字与折叠钮之间要有放得下取样块的空白`).toBeGreaterThan(PATCH_SIZE + 4)
      await page.mouse.move(spot.pointer.x, spot.pointer.y, { steps: 4 })
      await expect(page.getByTestId('watch-controls'), `${group.name}：指针还在面板里，面板保持展开`).toHaveAttribute('data-expanded', 'true')
      await page.waitForTimeout(700)
      readings.push({ name: group.name, rgb: await patchRgb(page, spot.patch) })
    }

    const summary = readings.map((r) => `${r.name} rgb(${r.rgb.join(', ')})`).join('；')
    for (let channel = 0; channel < 3; channel++) {
      const values = readings.map((r) => r.rgb[channel]!)
      expect(Math.max(...values) - Math.min(...values), `四组读到的颜色逐通道相差不超过 2 级（通道 ${channel}）：${summary}`).toBeLessThanOrEqual(2)
    }

    // 令牌本身：解得出来（不是透明），而且四组读到的就是它。
    const token = await resolvedColour(page, 'var(--settings-toolbox-group-bg)')
    expect(token[3], '`--settings-toolbox-group-bg` 必须声明、不透明').toBe(1)
    for (const r of readings) {
      for (let channel = 0; channel < 3; channel++) {
        expect(Math.abs(r.rgb[channel]! - token[channel]!), `${r.name} 读到 rgb(${r.rgb.join(', ')})，令牌是 rgb(${token.slice(0, 3).join(', ')})`).toBeLessThanOrEqual(2)
      }
    }
    expect(errors).toEqual([])
  })
})
