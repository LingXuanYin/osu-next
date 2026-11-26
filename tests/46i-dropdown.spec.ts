// 46i：共用下拉（`src/shell/Dropdown.svelte`）照官方 `OsuDropdown` / `ShearedDropdown` / `FormDropdown`，替换浏览器原生 `<select>` 的弹出层。
//
// 规则表（逐条 `file:line`）：`.scratch/rebuild/lane-reports-2026-10-01/46i-evidence/official-rules.md`。本 spec 的期望值都来自那张表里的官方数字，
// 缓动曲线的期望值用官方 `DefaultEasingFunction.cs:85` 的公式 `(t − 1)^5 + 1`，不借产品里的 `--ease-out-quint`（它是三次贝塞尔近似，误差 ≤ 0.015）。
//
// 键盘与预选的纯逻辑在单测接缝上：`src/shell/dropdownLogic.test.mts`（先红后绿）。本 spec 钉的是**接线**——计算样式、过渡中段取样、无障碍树、
// 从真实入口出发的键盘与鼠标选择（读界面上的值与存下的设置值）、展开不被截断。
//
// 过渡中段取样：CSS 过渡进行中把它暂停到指定的 `currentTime` 再读计算样式，读数与时钟无关；暂停之前不依赖真实时间。
//
// 拔线：把设置页 HUD 可见性的 `variant="form"` 换成 `"osu"`，「Form 形态」那条的头部内边距 9 / 条目区内边距 9 / 菜单边框 / 上外边距 0 → 5 全部变红；
// 把斜切菜单 `layout()` 里的 `rect.left - 6 * u` 去掉，「斜切形态」那条的菜单左缘变红。两处接线只有端到端才能证明，
// 46i 没有另建变异副本，也没有单独的拔线浏览器轮，按 CLAUDE.md「计划与流程」写作「未取得先红」。
//
//   node tools/local/e2e.mjs 46i 42162 --gpu tests/46i-dropdown.spec.ts

import { expect, test, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { expandCustomisation, openSongSelectMods } from './helpers/songSelect43d'
import { dropdownOptions, selectOption, selectOptionByKeyboard } from './helpers/dropdown'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

/** 官方 `Easing.OutQuint`（`DefaultEasingFunction.cs:85`）。 */
const outQuint = (t: number): number => (t - 1) ** 5 + 1

/** 本仓 OutQuint 令牌（`app.css` 的 `--ease-out-quint`）的计算值：过渡参数的断言用它，取样的期望值用上面的官方公式。 */
const OUT_QUINT_CSS = 'cubic-bezier(0.23, 1, 0.32, 1)'

function near(actual: number, expected: number, tolerance: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：期望 ${expected}（容差 ${tolerance}），实测 ${actual}`).toBeLessThanOrEqual(tolerance)
}

// ---- 页面辅助 ----

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // 143：抽屉的滑入（600 ms，`SettingsPanel.cs:175-209`）走完再往下：滑入途中触发器在动，Playwright 的 `click()` 稳定性检查第一次没过就带着换了的滚动对齐方式重试
  // （把触发器滚到视口底部，菜单于是翻到上方）；滑入途中展开菜单本身由「滑入途中展开」那条专门覆盖。
  await page.waitForFunction(() => {
    const drawer = document.querySelector<HTMLElement>('[data-testid="settings-screen"]')?.closest<HTMLElement>('[data-shown]')
    return drawer?.dataset.shown === 'true' && drawer.getAnimations().length === 0
  })
}

/** 一个官方单位折成多少 CSS 像素（读组件自己的探针：宽 = 64 个单位，排版把宽度取整到 1/64 px，所以量 64 个再除回来）。 */
async function unitOf(trigger: Locator): Promise<number> {
  return trigger.evaluate((el) => el.closest('.dd')!.querySelector('.dd-probe')!.getBoundingClientRect().width / 64)
}

async function storedSetting(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    (k) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const req = db.transaction('kv', 'readonly').objectStore('kv').get(k)
          req.onsuccess = () => {
            db.close()
            resolve(req.result)
          }
          req.onerror = () => {
            db.close()
            reject(req.error)
          }
        }
      }),
    key,
  )
}

function fixtureOsz(setId: number, title: string) {
  const osu = buildMenuTestOsu({ setId, version: '46i', title, previewTimeMs: 300, lastObjectTimeMs: 3000 })
  return { name: `46i-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'd.osu': osu }, toneWav(1)) }
}

async function songSelectWithLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([fixtureOsz(874901, '46i alpha'), fixtureOsz(874902, '46i beta')])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2, { timeout: 60_000 })
  await expect(page.getByTestId('sort-select')).toBeEnabled()
}

/** 菜单与头部的几何、计算样式（一次同步读完）。 */
interface MenuFacts {
  u: number
  dpr: number
  trigger: { left: number; top: number; right: number; bottom: number; height: number }
  menu: { left: number; top: number; right: number; bottom: number; height: number; styleLeft: number; below: boolean }
  triggerStyle: { paddingTop: number; paddingRight: number; paddingBottom: number; paddingLeft: number; borderRadius: number; height: number }
  menuStyle: { borderTopWidth: number; borderTopStyle: string; marginTop: number; transform: string; borderRadius: number }
  itemsPadding: { top: number; right: number; bottom: number; left: number }
  itemFgTransform: string
  options: { value: string; left: number; top: number; right: number; bottom: number; covered: boolean }[]
  scrollable: boolean
  viewport: { width: number; height: number }
}

async function readMenu(page: Page, testid: string): Promise<MenuFacts> {
  return page.evaluate((id) => {
    const trigger = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
    const menu = document.querySelector<HTMLElement>(`[data-testid="${id}-menu"]`)!
    const px = (v: string): number => Number.parseFloat(v)
    const box = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height }
    }
    const ts = getComputedStyle(trigger)
    const ms = getComputedStyle(menu)
    const items = menu.querySelector<HTMLElement>('.dd-items')!
    const is = getComputedStyle(items)
    const firstFg = menu.querySelector<HTMLElement>('.dd-item-fg')!
    const options = [...menu.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => {
      const r = option.getBoundingClientRect()
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
      return { value: option.dataset.value ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom, covered: hit?.closest('[role="option"]') !== option }
    })
    return {
      u: trigger.closest('.dd')!.querySelector('.dd-probe')!.getBoundingClientRect().width / 64, // 同 `unitOf`：探针宽 = 64 个单位
      dpr: window.devicePixelRatio,
      trigger: box(trigger),
      menu: { ...box(menu), styleLeft: px(menu.style.left), below: menu.classList.contains('is-below') },
      triggerStyle: { paddingTop: px(ts.paddingTop), paddingRight: px(ts.paddingRight), paddingBottom: px(ts.paddingBottom), paddingLeft: px(ts.paddingLeft), borderRadius: px(ts.borderTopLeftRadius), height: px(ts.height) },
      menuStyle: { borderTopWidth: px(ms.borderTopWidth), borderTopStyle: ms.borderTopStyle, marginTop: px(ms.marginTop), transform: ms.transform, borderRadius: px(ms.borderTopLeftRadius) },
      itemsPadding: { top: px(is.paddingTop), right: px(is.paddingRight), bottom: px(is.paddingBottom), left: px(is.paddingLeft) },
      itemFgTransform: getComputedStyle(firstFg).transform,
      options,
      scrollable: menu.scrollHeight > menu.clientHeight + 1,
      viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
    }
  }, testid)
}

/** 展开并等菜单长到目标高度、`margin-top` 等过渡走完（官方 300 ms）。 */
async function openSettled(page: Page, trigger: Locator): Promise<void> {
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await page.waitForFunction(
    (id) => {
      const menu = document.querySelector(`[data-testid="${id}-menu"]`)
      return menu !== null && menu.getAnimations().length === 0 && getComputedStyle(menu).opacity === '1'
    },
    await trigger.getAttribute('data-testid'),
  )
}

function matrixC(transform: string): number {
  if (!transform.startsWith('matrix(')) return Number.NaN
  return Number.parseFloat(transform.slice(7, -1).split(',')[2]!)
}

/** 触发器的边框 / 菜单边框在 Chromium 里按整设备像素向下取整。 */
const floorToDevicePx = (cssPx: number, dpr: number): number => Math.floor(cssPx * dpr) / dpr

// =============================================================================================================
// A. 三种头部形态各落在对应的调用点（计算样式）
// =============================================================================================================

test.describe('46i A：形态与计算样式', () => {
  test('Form 形态（设置页 HUD 可见性）：头部内边距 9、条目区内边距 9、菜单有边框、展开后菜单上外边距 5', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    const trigger = page.getByTestId('settings-hud-visibility-mode')
    await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await expect(trigger).toBeVisible()
    await openSettled(page, trigger)
    const f = await readMenu(page, 'settings-hud-visibility-mode')
    expect(f.menu.below, '前提：菜单在触发器下方（上方翻转时没有上外边距这一说）').toBe(true)
    // 头部内边距 9（FormDropdown.cs:167）。
    for (const side of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const) near(f.triggerStyle[side], 9 * f.u, 0.01, `Form 头部 ${side}`)
    near(f.triggerStyle.borderRadius, 5 * f.u, 0.01, 'Form 头部圆角（FormControlBackground 5）')
    // 条目区内边距 9（FormDropdown.cs:294）。
    for (const side of ['top', 'right', 'bottom', 'left'] as const) near(f.itemsPadding[side], 9 * f.u, 0.01, `Form 菜单条目区 ${side} 内边距`)
    // 菜单有边框（FormDropdown.cs:296：BorderThickness = 2.5）。
    expect(f.menuStyle.borderTopStyle, 'Form 菜单有实线边框').toBe('solid')
    near(f.menuStyle.borderTopWidth, floorToDevicePx(2.5 * f.u, f.dpr), 0.01, 'Form 菜单边框宽')
    // 展开后菜单上外边距 5（FormDropdown.cs:305-308）、与头部的间隔 = 5。
    near(f.menuStyle.marginTop, 5 * f.u, 0.01, 'Form 菜单上外边距')
    near(f.menu.top - f.trigger.bottom, 5 * f.u, 0.6, 'Form 菜单与头部的间隔')
    expect(errors).toEqual([])
  })

  test('Form 形态：展开过程中菜单上外边距 0 → 5 / 透明度 / 高度 / 箭头翻转都是 300 ms OutQuint，过渡中段取样', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    const trigger = page.getByTestId('settings-hud-visibility-mode')
    await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const u = await unitOf(trigger)
    const fractions = [0.1, 0.4, 0.8]
    const sampled = await page.evaluate(
      async ({ id, fractions }) => {
        const trigger = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
        const raf = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
        trigger.click()
        const wanted = ['opacity', 'height', 'margin-top']
        let menu: HTMLElement | null = null
        let transitions: CSSTransition[] = []
        let chevron: CSSTransition | undefined
        for (let i = 0; i < 180; i++) {
          await raf()
          menu = document.querySelector<HTMLElement>(`[data-testid="${id}-menu"]`)
          if (!menu) continue
          transitions = menu.getAnimations().filter((a): a is CSSTransition => a instanceof CSSTransition)
          chevron = trigger.querySelector('.dd-chevron')!.getAnimations().find((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === 'transform')
          if (wanted.every((p) => transitions.some((t) => t.transitionProperty === p)) && chevron) break
        }
        if (!menu) throw new Error('菜单没有出现')
        const out: Record<string, { duration: number; values: number[] }> = {}
        const read = (property: string, animation: CSSTransition, element: Element, value: (cs: CSSStyleDeclaration) => number): void => {
          animation.pause()
          const duration = Number(animation.effect!.getTiming().duration)
          const values: number[] = []
          for (const f of fractions) {
            animation.currentTime = f * duration
            values.push(value(getComputedStyle(element)))
          }
          out[property] = { duration, values }
        }
        for (const property of wanted) {
          const transition = transitions.find((t) => t.transitionProperty === property)
          if (!transition) throw new Error(`菜单上没有 ${property} 的过渡`)
          read(property, transition, menu, (cs) => (property === 'opacity' ? Number.parseFloat(cs.opacity) : property === 'height' ? Number.parseFloat(cs.height) : Number.parseFloat(cs.marginTop)))
        }
        // 箭头翻转：scaleY 从 1 到 −1，矩阵第 4 项 d。
        read('chevron', chevron!, trigger.querySelector('.dd-chevron')!, (cs) => Number.parseFloat(cs.transform.slice(7, -1).split(',')[3]!))
        const targetHeight = Number.parseFloat(menu.style.height)
        for (const animation of [...transitions, chevron!]) animation.finish()
        return { out, targetHeight, timing: getComputedStyle(menu).transitionTimingFunction }
      },
      { id: 'settings-hud-visibility-mode', fractions },
    )
    expect(sampled.timing, '菜单的 opacity / height / margin-top 三个过渡都是 OutQuint').toBe([OUT_QUINT_CSS, OUT_QUINT_CSS, OUT_QUINT_CSS].join(', '))
    for (const key of ['opacity', 'height', 'margin-top', 'chevron']) expect(sampled.out[key]!.duration, `${key} 的过渡时长 300 ms（OsuDropdown.cs:94,121；FormDropdown.cs:308,262）`).toBe(300)
    fractions.forEach((f, i) => {
      const e = outQuint(f)
      near(sampled.out.opacity!.values[i]!, e, 0.03, `透明度 @${f * 300}ms`)
      near(sampled.out.height!.values[i]!, sampled.targetHeight * e, Math.max(1, sampled.targetHeight * 0.03), `高度 @${f * 300}ms（0 → ${sampled.targetHeight}）`)
      near(sampled.out['margin-top']!.values[i]!, 5 * u * e, 0.15 * u, `上外边距 @${f * 300}ms（0 → 5）`)
      near(sampled.out.chevron!.values[i]!, 1 - 2 * e, 0.06, `箭头 scaleY @${f * 300}ms（1 → −1）`)
    })
    expect(errors).toEqual([])
  })

  // 调用点 = Mods 定制区里 MR 的「Flipped axes」枚举下拉（`ModCustomisationPanel.svelte` 的 `variant="osu"`，`maxHeight=200`，单位是定制区自己的 `--ss-cz-u`）。
  // 几何断言：头高 40、圆角 5、条目区内边距 5、菜单无边框 / 无上外边距、与头部间隔 4——它们是 `OsuDropdown` 的官方数字，与调用点无关；
  // 单位探针（`.dd-probe` 宽 = 64 个单位）读到的就是定制区的单位，所以不受 Mods 浮层缩放影响。
  test('OsuDropdown 原形态（Mods 定制区 MR 枚举）：头高 40、圆角 5、条目区内边距 5、与头部间隔 4、菜单无边框', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([fixtureOsz(874901, '46i alpha')])
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-mr').click()
    await expandCustomisation(page)
    const trigger = page.getByTestId('mod-setting-mr-reflection')
    await trigger.scrollIntoViewIfNeeded()
    await openSettled(page, trigger)
    const f = await readMenu(page, 'mod-setting-mr-reflection')
    near(f.triggerStyle.height, 40 * f.u, 0.01, 'OsuDropdown 头高（OsuDropdown.cs:367）')
    near(f.triggerStyle.borderRadius, 5 * f.u, 0.01, 'OsuDropdown 头圆角（:366）')
    for (const side of ['top', 'right', 'bottom', 'left'] as const) near(f.itemsPadding[side], 5 * f.u, 0.01, `OsuDropdown 条目区 ${side} 内边距（:73）`)
    near(f.menuStyle.borderRadius, 5 * f.u, 0.01, 'OsuDropdown 菜单圆角（:67）')
    near(f.menuStyle.borderTopWidth, 0, 0.001, 'OsuDropdown 菜单没有边框')
    near(f.menuStyle.marginTop, 0, 0.001, 'OsuDropdown 菜单没有上外边距')
    if (f.menu.below) near(f.menu.top - f.trigger.bottom, 4 * f.u, 0.6, 'OsuDropdown 菜单与头部间隔（头部下外边距 4，OsuDropdown.cs:365）')
    expect(errors).toEqual([])
  })

  test('斜切形态（选歌页排序）：头高 30、菜单斜切、条目前景反向斜切、条目区内边距 5、菜单左缘 = 头部左缘 − 6、与头部间隔 5', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    const trigger = page.getByTestId('sort-select')
    await openSettled(page, trigger)
    const f = await readMenu(page, 'sort-select')
    near(f.triggerStyle.height, 30 * f.u, 0.01, '斜切头高（ShearedDropdown.cs:153-154 与 ShearedToggleButton 对齐）')
    near(matrixC(f.menuStyle.transform), -0.2, 0.01, '斜切菜单的斜切分量（OsuGame.SHEAR 0.2，竖边呈「/」）')
    near(matrixC(f.itemFgTransform), 0.2, 0.01, '条目前景反向斜切（ShearedDropdown.cs:77）')
    for (const side of ['top', 'right', 'bottom', 'left'] as const) near(f.itemsPadding[side], 5 * f.u, 0.01, `斜切菜单条目区 ${side} 内边距（OsuDropdown.cs:73）`)
    near(f.menu.styleLeft, f.trigger.left - 6 * f.u, 0.6, '菜单左缘 = 头部左缘 − 6（ShearedDropdown.cs:59-63 的 Padding L −6）')
    if (f.menu.below) near(f.menu.top - f.trigger.bottom, 5 * f.u, 0.6, '斜切菜单与头部间隔（上外边距 5，ShearedDropdown.cs:58）')
    expect(errors).toEqual([])
  })
})

// =============================================================================================================
// B. 条目与箭头的过渡（官方 OsuDropdown.cs:247-255、:326-336）
// =============================================================================================================

test('条目底色预选 100 ms 渐入、不再预选 600 ms 淡出；悬停箭头 400 ms 淡入并移到 0、离开 200 ms；过渡中段取样', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const trigger = page.getByTestId('settings-hud-visibility-mode')
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  const u = await unitOf(trigger)
  await openSettled(page, trigger)

  // 静止状态的过渡参数：未悬停的箭头 200 ms（透明度线性、位移 `Easing.In`）；既不预选也未选中的条目底 600 ms 淡出；预选 / 选中的 100 ms。
  const rest = await page.evaluate(() => {
    const options = [...document.querySelectorAll<HTMLElement>('[data-testid="settings-hud-visibility-mode-menu"] [role="option"]')]
    const plain = options.find((o) => o.getAttribute('aria-selected') !== 'true')!
    const selected = options.find((o) => o.getAttribute('aria-selected') === 'true')!
    const style = (el: Element, prop: 'transitionDuration' | 'transitionProperty' | 'transitionTimingFunction') => getComputedStyle(el)[prop]
    return {
      plainBg: { property: style(plain.querySelector('.dd-item-bg')!, 'transitionProperty'), duration: style(plain.querySelector('.dd-item-bg')!, 'transitionDuration') },
      selectedBg: { property: style(selected.querySelector('.dd-item-bg')!, 'transitionProperty'), duration: style(selected.querySelector('.dd-item-bg')!, 'transitionDuration') },
      arrow: { property: style(plain.querySelector('.dd-item-arrow')!, 'transitionProperty'), duration: style(plain.querySelector('.dd-item-arrow')!, 'transitionDuration'), timing: style(plain.querySelector('.dd-item-arrow')!, 'transitionTimingFunction') },
    }
  })
  expect(rest.plainBg.property).toBe('opacity, background-color')
  expect(rest.plainBg.duration, '不再预选也未选中：透明度 600 ms 淡出（OsuDropdown.cs:254）、颜色 100 ms').toBe('0.6s, 0.1s')
  expect(rest.selectedBg.duration, '预选 / 选中：100 ms 渐入（:249-252）').toBe('0.1s, 0.1s')
  expect(rest.arrow.property).toBe('opacity, transform')
  expect(rest.arrow.duration, '离开悬停：箭头淡出 200 ms、移回 200 ms（:333-334）').toBe('0.2s, 0.2s')
  expect(rest.arrow.timing, '淡出线性，位移 Easing.In（= InQuad）').toBe('linear, cubic-bezier(0.11, 0, 0.5, 0)')

  // 预选（键盘）：↓ 预选第 2 项，其底色透明度 0 → 1，100 ms OutQuint。同一次同步里读，转场刚开始。
  const fade = await page.evaluate(async () => {
    const trigger = document.querySelector<HTMLElement>('[data-testid="settings-hud-visibility-mode"]')!
    const raf = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    const press = (): void => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    }
    const bgOf = (index: number): Element => document.querySelectorAll('[data-testid="settings-hud-visibility-mode-menu"] [role="option"]')[index]!.querySelector('.dd-item-bg')!
    const opacityTransition = (index: number): CSSTransition => {
      const found = bgOf(index).getAnimations().find((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === 'opacity')
      if (!found) throw new Error(`第 ${index} 项底色没有透明度过渡`)
      return found
    }
    const sample = (animation: CSSTransition, element: Element, fractions: number[]): { duration: number; values: number[] } => {
      animation.pause()
      const duration = Number(animation.effect!.getTiming().duration)
      const values = fractions.map((f) => {
        animation.currentTime = f * duration
        return Number.parseFloat(getComputedStyle(element).opacity)
      })
      return { duration, values }
    }
    press()
    await raf()
    const inTransition = opacityTransition(1)
    const fadeIn = sample(inTransition, bgOf(1), [0.2, 0.5])
    inTransition.finish()
    press()
    await raf()
    const outTransition = opacityTransition(1)
    const fadeOut = sample(outTransition, bgOf(1), [0.2, 0.5])
    outTransition.finish()
    return { fadeIn, fadeOut }
  })
  expect(fade.fadeIn.duration).toBe(100)
  near(fade.fadeIn.values[0]!, outQuint(0.2), 0.03, '预选渐入 @20ms')
  near(fade.fadeIn.values[1]!, outQuint(0.5), 0.03, '预选渐入 @50ms')
  expect(fade.fadeOut.duration).toBe(600)
  near(fade.fadeOut.values[0]!, 1 - outQuint(0.2), 0.03, '不再预选淡出 @120ms')
  near(fade.fadeOut.values[1]!, 1 - outQuint(0.5), 0.03, '不再预选淡出 @300ms')

  // 悬停箭头：真鼠标悬停第 1 项，箭头透明度 0 → 1、位移 −3 → 0，400 ms OutQuint。
  const target = page.locator('[data-testid="settings-hud-visibility-mode-menu"] [role="option"]').nth(0)
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const hovered = await page.evaluate(async () => {
    const arrow = document.querySelectorAll('[data-testid="settings-hud-visibility-mode-menu"] [role="option"]')[0]!.querySelector<SVGElement>('.dd-item-arrow')!
    const raf = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    let transitions: CSSTransition[] = []
    for (let i = 0; i < 30 && transitions.length < 2; i++) {
      transitions = arrow.getAnimations().filter((a): a is CSSTransition => a instanceof CSSTransition)
      if (transitions.length < 2) await raf()
    }
    const duration = getComputedStyle(arrow).transitionDuration
    const timing = getComputedStyle(arrow).transitionTimingFunction
    const out: Record<string, { duration: number; values: number[] }> = {}
    for (const property of ['opacity', 'transform']) {
      const animation = transitions.find((t) => t.transitionProperty === property)
      if (!animation) throw new Error(`箭头没有 ${property} 过渡`)
      animation.pause()
      const total = Number(animation.effect!.getTiming().duration)
      out[property] = {
        duration: total,
        values: [0.25, 0.6].map((f) => {
          animation.currentTime = f * total
          const cs = getComputedStyle(arrow)
          return property === 'opacity' ? Number.parseFloat(cs.opacity) : Number.parseFloat(cs.transform.slice(7, -1).split(',')[4]!)
        }),
      }
    }
    for (const animation of transitions) animation.finish()
    return { out, duration, timing }
  })
  expect(hovered.duration, '悬停：箭头淡入 400 ms、移动 400 ms（OsuDropdown.cs:328-329）').toBe('0.4s, 0.4s')
  expect(hovered.timing, '悬停箭头的 opacity / transform 两个过渡都是 OutQuint').toBe([OUT_QUINT_CSS, OUT_QUINT_CSS].join(', '))
  expect(hovered.out.opacity!.duration).toBe(400)
  near(hovered.out.opacity!.values[0]!, outQuint(0.25), 0.03, '箭头淡入 @100ms')
  near(hovered.out.opacity!.values[1]!, outQuint(0.6), 0.03, '箭头淡入 @240ms')
  near(hovered.out.transform!.values[0]!, -3 * u * (1 - outQuint(0.25)), 0.1 * u, '箭头位移 @100ms（−3 → 0）')
  near(hovered.out.transform!.values[1]!, -3 * u * (1 - outQuint(0.6)), 0.1 * u, '箭头位移 @240ms')
  expect(errors).toEqual([])
})

// =============================================================================================================
// C. 无障碍树（WAI-ARIA select-only combobox）
// =============================================================================================================

test('无障碍树：触发器是有名称与当前值的 combobox，展开后有 listbox 与 option，选中项 aria-selected，预选项由 aria-activedescendant 指出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const trigger = page.getByRole('combobox', { name: 'HUD 可见性' })
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await expect(trigger, '名称来自 aria-labelledby 指向的设置项标签').toBeVisible()
  await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger, '当前值就是触发器里的文字').toHaveText('总是显示')
  await expect(page.getByRole('listbox')).toHaveCount(0)

  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const listbox = page.getByRole('listbox', { name: 'HUD 可见性' })
  await expect(listbox).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-controls', (await listbox.getAttribute('id'))!)
  const options = listbox.getByRole('option')
  await expect(options).toHaveCount(3)
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'false')
  await expect(page.locator('[role="option"][aria-selected="true"]'), '只有一个选中项').toHaveCount(1)
  // 选项不可聚焦，焦点留在触发器（ARIA select-only combobox）。
  expect(await options.evaluateAll((els) => els.map((el) => (el as HTMLElement).tabIndex))).toEqual([-1, -1, -1])
  await expect(trigger).toBeFocused()
  // 预选项：展开时是选中项；↓ 之后移到下一项，由 aria-activedescendant 指出。
  const ids = await options.evaluateAll((els) => els.map((el) => el.id))
  await expect(trigger).toHaveAttribute('aria-activedescendant', ids[0]!)
  await page.keyboard.press('ArrowDown')
  await expect(trigger).toHaveAttribute('aria-activedescendant', ids[1]!)
  await expect(trigger, '预选不改值：触发器里仍是原值').toHaveText('总是显示')

  // Esc 关闭不改值，焦点还在触发器上。
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toHaveText('总是显示')
  await expect(trigger).toBeFocused()
  await expect(page.getByTestId('settings-screen'), 'Esc 只关下拉，没有落到设置抽屉上').toBeVisible()

  // 选歌页的两个下拉有名称（46a 另有逐个核对）。
  await page.getByTestId('settings-close').click()
  await expect(page.getByRole('combobox', { name: '排序方式' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '分组方式' })).toBeVisible()
  expect(errors).toEqual([])
})

// =============================================================================================================
// D. 端到端，从真实入口：键盘与鼠标各选一次，读界面上的值与存下的设置值
// =============================================================================================================

test('设置页 HUD 可见性：鼠标选「从不显示」、键盘选「游玩中隐藏」，界面上的值与存下的设置值一致；打字筛选，Esc 先清词再关闭，Tab 关闭不提交、点外面关闭', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const trigger = page.getByTestId('settings-hud-visibility-mode')
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  expect(await storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key), '前提：没有存过值（默认「总是显示」）').toBeUndefined()

  await selectOption(trigger, 'never')
  await expect(trigger).toHaveAttribute('data-value', 'never')
  await expect(trigger).toHaveText('从不显示')
  await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)).toBe('never')

  await selectOptionByKeyboard(trigger, 'hideDuringGameplay')
  await expect(trigger).toHaveAttribute('data-value', 'hideDuringGameplay')
  await expect(trigger).toHaveText('游玩中隐藏')
  await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)).toBe('hideDuringGameplay')

  // 闭合头部持焦点时 ↑ / ↓ 改选（网页补的、代替官方「悬停」的触发条件）：到头停住，不循环。
  await trigger.focus()
  await page.keyboard.press('ArrowDown')
  await expect(trigger).toHaveAttribute('data-value', 'never')
  await page.keyboard.press('ArrowDown')
  await expect(trigger).toHaveAttribute('data-value', 'never')
  await page.keyboard.press('Home')
  await expect(trigger).toHaveAttribute('data-value', 'always')
  await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)).toBe('always')

  // 展开后打字（用帧率上限：标签带数字，ASCII 键才有 keydown）：按子串筛选并预选第一项；Esc 先清词（菜单还开着），再按 Esc 关闭，值没变。
  const frame = page.getByTestId('settings-frame-limit-select')
  await frame.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect(frame).toHaveAttribute('data-value', 'limit2x')
  await frame.click()
  await page.keyboard.type('8')
  const listbox = page.locator(`[id="${await frame.getAttribute('aria-controls')}"]`)
  await expect(listbox.getByRole('option')).toHaveCount(1)
  await expect(listbox.getByRole('option').first()).toHaveText('8 倍刷新率')
  await expect(frame, '预选了筛出来的第一项').toHaveAttribute('aria-activedescendant', (await listbox.getByRole('option').first().getAttribute('id'))!)
  await page.keyboard.press('Escape')
  await expect(listbox.getByRole('option')).toHaveCount(5)
  await expect(frame).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(frame).toHaveAttribute('aria-expanded', 'false')
  await expect(frame).toHaveAttribute('data-value', 'limit2x')

  // Tab 关闭且不提交，且不被吞掉：keydown 照常传到冒泡阶段的窗口监听（焦点去哪归设置抽屉自己的 Tab 循环管，不在本组件内）。
  await page.evaluate(() => {
    const seen: string[] = []
    ;(window as unknown as { __tabSeen: string[] }).__tabSeen = seen
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') seen.push('bubbled')
    })
  })
  await frame.click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  await expect(frame).toHaveAttribute('aria-expanded', 'false')
  await expect(frame).toHaveAttribute('data-value', 'limit2x')
  expect(await page.evaluate(() => (window as unknown as { __tabSeen: string[] }).__tabSeen), 'Tab 没有被吞掉').toEqual(['bubbled'])

  // 点菜单外关闭，值不变。
  await frame.click()
  await expect(frame).toHaveAttribute('aria-expanded', 'true')
  const nav = (await page.getByTestId('settings-nav').boundingBox())!
  await page.mouse.click(nav.x + 6, nav.y + nav.height - 6) // 分区导航栏下方的空白处
  await expect(frame).toHaveAttribute('aria-expanded', 'false')
  await expect(frame).toHaveAttribute('data-value', 'limit2x')
  expect(errors).toEqual([])
})

// 门禁 46i:451 间歇红的根因：鼠标选完，Playwright 的指针停在条目上；键盘再展开同一个菜单，条目又长在指针下面，Chrome 对停着不动的指针补发 `pointerenter`
// （菜单可点之后 20 ~ 370 ms），预选被拽回指针下的条目。官方同样悬停即预选（`Dropdown.cs:691-694`、`InputManager.cs:501-504` 每帧补更新悬停），产品照官方，不改。
// 键盘选择的 helper 必须让指针离开菜单：在方向键落下的那一刻，指针不能压在任何条目的矩形里（时序上的红只有 5 ~ 10 ms 的窗口，用位置断言才稳定）。
test('键盘选择：鼠标刚选过，指针停在老位置；键盘展开后方向键落下时，指针不压在任何条目上（不会被补发的悬停拽走预选）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.addInitScript(() => {
    const w = window as unknown as { __pointer: { x: number; y: number } }
    w.__pointer = { x: -1, y: -1 }
    for (const type of ['pointermove', 'pointerdown'])
      window.addEventListener(type, (event) => (w.__pointer = { x: (event as PointerEvent).clientX, y: (event as PointerEvent).clientY }), true)
  })
  await gotoSongSelect(page)
  await openSettings(page)
  const trigger = page.getByTestId('settings-hud-visibility-mode')
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await selectOption(trigger, 'never') // 指针停在「从不显示」条目上
  await expect(trigger).toHaveAttribute('data-value', 'never')

  await page.evaluate(() => {
    const w = window as unknown as { __pointer: { x: number; y: number }; __underPointer: boolean[] }
    w.__underPointer = []
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        const { x, y } = w.__pointer
        w.__underPointer.push(
          [...document.querySelectorAll('.dd-menu [role="option"]')].some((el) => {
            const r = el.getBoundingClientRect()
            return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
          }),
        )
      },
      true,
    )
  })
  await selectOptionByKeyboard(trigger, 'hideDuringGameplay') // 从「从不显示」到「游玩中隐藏」：一次 ↑
  await expect(trigger).toHaveAttribute('data-value', 'hideDuringGameplay')
  expect(await page.evaluate(() => (window as unknown as { __underPointer: boolean[] }).__underPointer), '方向键落下时指针是否压在条目上').toEqual([false])
  expect(errors).toEqual([])
})

test('选歌页排序与分组：鼠标选排序、键盘选分组，界面上的值与存下的设置值一致；鼠标选定后焦点收回搜索框，键盘选定后留在触发器', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  const sort = page.getByTestId('sort-select')
  const group = page.getByTestId('group-select')
  await expect(sort).toHaveAttribute('data-value', 'title')
  await expect(group).toHaveAttribute('data-value', 'none')

  await selectOption(sort, 'artist')
  await expect(sort).toHaveAttribute('data-value', 'artist')
  await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.songSelectSortMode.key)).toBe('artist')
  await expect(page.getByTestId('search-input'), '选定之后焦点收回搜索框（43l）').toBeFocused()

  await selectOptionByKeyboard(group, 'artist')
  await expect(group).toHaveAttribute('data-value', 'artist')
  await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.songSelectGroupMode.key)).toBe('artist')
  await expect(group, '键盘选定不收回搜索框焦点：焦点本来就在触发器上、玩家在用键盘（43l T3 只对鼠标选）').toBeFocused()

  // 刷新后读回存下的值。
  await reloadToSongSelect(page)
  await expect(page.getByTestId('sort-select')).toHaveAttribute('data-value', 'artist')
  await expect(page.getByTestId('group-select')).toHaveAttribute('data-value', 'artist')
  expect(errors).toEqual([])
})

/** 一份有三条成绩的本地排行榜：分数与日期的次序故意相反（同 `local-scores.spec.ts`），排序下拉是摆设就红。 */
async function openRankingWithScores(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(fixtureOsz(874911, '46i ranking'))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }>((resolve, reject) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => resolve((read.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>)[0]!.sets[0]!)
        }
      }),
  )
  await page.evaluate(async (meta) => {
    const open = (dbName: string, storeName: string): Promise<IDBDatabase> =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName, 1)
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const put = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite')
        tx.objectStore(storeName).put(value, key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    const recordsDb = await open('osu-web-scores', 'records')
    const replaysDb = await open('osu-web-scores-replays', 'replays')
    const base = { beatmapMd5: meta.beatmapMd5, mode: meta.mode, title: meta.title, artist: meta.artist, version: meta.version, mods: [] as string[] }
    const records = [
      { id: 'd-low', totalScore: 500_000, accuracy: 0.8, highestCombo: 50, rank: 1, playedAt: Date.parse('2026-03-01') },
      { id: 'd-high', totalScore: 900_000, accuracy: 0.95, highestCombo: 90, rank: 3, playedAt: Date.parse('2026-01-01') },
      { id: 'd-mid', totalScore: 700_000, accuracy: 0.88, highestCombo: 70, rank: 2, playedAt: Date.parse('2026-02-01') },
    ]
    for (const record of records) {
      await put(recordsDb, 'records', record.id, { ...base, ...record })
      await put(replaysDb, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: [], frames: [] })
    }
    recordsDb.close()
    replaysDb.close()
  }, meta)
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(3)
}

test('排行榜成绩排序：键盘选「日期」、鼠标选回「分数」，界面上的值与成绩列表的次序一致', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page)
  const sort = page.getByTestId('score-sort')
  const totals = (): Promise<string[]> => page.getByTestId('score-total').allTextContents()
  await expect(sort, '官方默认按分数（OsuConfigManager.cs:45）').toHaveAttribute('data-value', 'score')
  expect(await totals()).toEqual(['900,000', '700,000', '500,000'])

  await selectOptionByKeyboard(sort, 'date')
  await expect(sort).toHaveAttribute('data-value', 'date')
  await expect(sort).toHaveText(/日期/)
  expect(await totals(), '按日期：最近的一局排最前').toEqual(['500,000', '700,000', '900,000'])

  await selectOption(sort, 'score')
  await expect(sort).toHaveAttribute('data-value', 'score')
  expect(await totals()).toEqual(['900,000', '700,000', '500,000'])
  expect(errors).toEqual([])
})

// =============================================================================================================
// E. 展开不被截断：设置抽屉、选歌页、排行榜、Mods 面板，以及触发器靠近视口底部
// =============================================================================================================

/** 菜单完整落在视口内，每个选项的中心点命中它自己（没有被别的层盖住、没有被裁掉）。 */
function expectMenuUsable(f: MenuFacts, what: string): void {
  expect(f.menu.top, `${what}：菜单上缘在视口内`).toBeGreaterThanOrEqual(-0.5)
  expect(f.menu.bottom, `${what}：菜单下缘在视口内（${f.menu.bottom} ≤ ${f.viewport.height}）`).toBeLessThanOrEqual(f.viewport.height + 0.5)
  expect(f.menu.left, `${what}：菜单左缘在视口内`).toBeGreaterThanOrEqual(-0.5)
  expect(f.menu.right, `${what}：菜单右缘在视口内`).toBeLessThanOrEqual(f.viewport.width + 0.5)
  if (!f.scrollable) for (const option of f.options) expect(option.covered, `${what}：选项 ${option.value} 的中心被别的元素盖住了`).toBe(false)
}

// 回归（32b :213 / :622 / :641、32d :316 在本机批次 1 里红的原因）：点击远处的触发器时浏览器先把它滚进视野再发鼠标事件，scroll 事件下一帧才派发，
// 菜单刚打开就收到一个迟到的 scroll。触发器相对排版时没动，菜单不该关；真的被滚走了才关。
test('点击前刚滚过：迟到的 scroll 事件不关菜单；之后真的把触发器滚走才关', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const id = 'settings-hud-visibility-mode'
  const trigger = page.getByTestId(id)
  const kept = await page.evaluate(async (id) => {
    const trigger = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
    const body = document.querySelector<HTMLElement>('[data-testid="settings-body"]')!
    const raf = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    // 触发器位置连续三帧不变再开始（抽屉入场动画走完；Playwright 自己的 click 也等位置稳定）。
    let last = ''
    for (let stable = 0; stable < 3; ) {
      await raf()
      const r = trigger.getBoundingClientRect()
      const now = `${r.top},${r.left}`
      stable = now === last ? stable + 1 : 0
      last = now
    }
    let scrolls = 0
    window.addEventListener('scroll', () => scrolls++, true)
    const topBefore = trigger.getBoundingClientRect().top
    trigger.scrollIntoView({ block: 'center' }) // 同一个任务里：scroll 事件排在下一帧
    const scrolledBy = trigger.getBoundingClientRect().top - topBefore
    trigger.click()
    const tops: number[] = []
    for (let i = 0; i < 3; i++) {
      await raf()
      tops.push(trigger.getBoundingClientRect().top)
    }
    const afterLateScroll = trigger.getAttribute('aria-expanded')
    const lateScrolls = scrolls
    body.scrollTop += 200 // 之后真的把触发器滚走
    await raf()
    await raf()
    return { afterLateScroll, afterRealScroll: trigger.getAttribute('aria-expanded'), scrolledBy, lateScrolls, tops }
  }, id)
  expect(Math.abs(kept.scrolledBy), '触发器真的被 scrollIntoView 滚动过（否则这条用例是空转）').toBeGreaterThan(1)
  expect(kept.lateScrolls, '菜单打开之后收到了迟到的 scroll 事件').toBeGreaterThan(0)
  expect(kept.afterLateScroll, `点击前刚滚过，迟到的 scroll 不该把刚打开的菜单关掉（逐帧触发器 top：${kept.tops.join(' → ')}）`).toBe('true')
  expect(kept.afterRealScroll, '触发器被滚走之后菜单与它脱节，应收起').toBe('false')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})

test('设置抽屉里触发器靠近视口底部：菜单翻到上方，完整可见', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const trigger = page.getByTestId('settings-hud-visibility-mode')
  // 把触发器滚到滚动区的最下沿：它贴着视口底部，下方放不下菜单。
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await expect(trigger).toBeVisible()
  // 键盘展开（聚焦后按 Enter）：Playwright 的 click() 在命中检查不过时会自己换滚动方式重试，把触发器滚回别处。
  await trigger.focus()
  await page.keyboard.press('Enter')
  await openSettled(page, trigger)
  const f = await readMenu(page, 'settings-hud-visibility-mode')
  expect(f.viewport.height - f.trigger.bottom, '前提：触发器下方放不下一个 Form 菜单（3 项 + 内边距约 90 单位）').toBeLessThan(90 * f.u)
  expect(f.menu.below, `下方只剩 ${Math.round(f.viewport.height - f.trigger.bottom)} px，菜单应翻到触发器上方（菜单高 ${f.menu.height}）`).toBe(false)
  expect(f.menu.bottom, '翻到上方后菜单下缘不压住触发器').toBeLessThanOrEqual(f.trigger.top + 0.5)
  expectMenuUsable(f, '设置抽屉近视口底部')

  // 上翻的菜单贴着触发器向上长：展开中途下缘就在触发器上沿之上一个间隔处（不是顶边固定、下缘从远处伸过来）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-hud-visibility-mode-menu')).toHaveCount(0)
  const mid = await page.evaluate(async () => {
    const trigger = document.querySelector<HTMLElement>('[data-testid="settings-hud-visibility-mode"]')!
    const raf = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    trigger.click()
    for (let i = 0; i < 120; i++) {
      await raf()
      const menu = document.querySelector<HTMLElement>('[data-testid="settings-hud-visibility-mode-menu"]')
      const growth = menu?.getAnimations().find((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === 'height')
      if (!menu || !growth) continue
      growth.pause()
      growth.currentTime = 90
      await raf()
      const r = menu.getBoundingClientRect()
      const out = { bottom: r.bottom, height: r.height, target: Number.parseFloat(menu.style.height), triggerTop: trigger.getBoundingClientRect().top }
      growth.finish()
      return out
    }
    throw new Error('没有等到菜单的高度过渡')
  })
  expect(mid.height, '取样点在过渡中段（高度还没长到目标）').toBeLessThan(mid.target - 1)
  near(mid.bottom, mid.triggerTop - 5 * f.u, 0.6, '上翻菜单展开中途的下缘 = 触发器上沿 − 5u')
  expect(errors).toEqual([])
})

// 143：设置抽屉用 `transform` 滑入（600 ms OutQuint，`SettingsPanel.cs:175-209`），菜单挂在 body 下、`position: fixed`，不随抽屉的 transform 走。
// 滑入途中展开（键盘、不等稳定性检查）时，菜单按那一刻触发器的位置排版：左缘落在视口外的 −44 px，之后触发器滑到位、菜单留在原地。
// 官方的菜单是抽屉的子节点，跟着抽屉动；这里菜单要一直跟着触发器，滑完之后左缘与触发器对齐，并且完整可见。
test('设置抽屉滑入途中展开：菜单跟着触发器走，滑完后左缘与触发器对齐', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const trigger = page.getByTestId('settings-hud-visibility-mode')
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await trigger.focus()
  // 等到抽屉真的在滑（位移还没到 0）再展开：这一刻触发器在最终位置的左边。
  await page.waitForFunction(() => {
    const drawer = document.querySelector<HTMLElement>('[data-testid="settings-hud-visibility-mode"]')?.closest<HTMLElement>('[data-shown]')
    if (!drawer) return false
    const transform = getComputedStyle(drawer).transform
    return transform !== 'none' && new DOMMatrixReadOnly(transform).m41 < -60 && new DOMMatrixReadOnly(transform).m41 > -400
  })
  const leftAtOpen = await trigger.evaluate((el) => el.getBoundingClientRect().left)
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  // 抽屉滑完（动画都结束）、菜单展开过渡走完。
  await page.waitForFunction(() => {
    const drawer = document.querySelector<HTMLElement>('[data-testid="settings-hud-visibility-mode"]')?.closest<HTMLElement>('[data-shown]')
    return drawer !== null && drawer !== undefined && drawer.getAnimations().length === 0
  })
  await openSettled(page, trigger)
  const f = await readMenu(page, 'settings-hud-visibility-mode')
  expect(f.trigger.left - leftAtOpen, '前提：展开的那一刻抽屉还在滑，触发器此后又向右走了一段（否则这条用例是空转）').toBeGreaterThan(8)
  near(f.menu.left, f.trigger.left, 0.6, '抽屉滑完后菜单左缘 = 触发器左缘')
  near(f.menu.right - f.menu.left, f.trigger.right - f.trigger.left, 0.6, '菜单宽 = 触发器宽')
  expectMenuUsable(f, '抽屉滑入途中展开')
  expect(errors).toEqual([])
})

test('设置抽屉、选歌页（排序）、排行榜（成绩排序）、Mods 面板（热键风格）里展开：菜单完整可见、不被面板盖住', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page)

  // 选歌页排序。
  const sort = page.getByTestId('sort-select')
  await openSettled(page, sort)
  expectMenuUsable(await readMenu(page, 'sort-select'), '选歌页排序')
  await page.keyboard.press('Escape')
  await expect(sort).toHaveAttribute('aria-expanded', 'false')

  // 排行榜成绩排序。
  const scoreSort = page.getByTestId('score-sort')
  await openSettled(page, scoreSort)
  expectMenuUsable(await readMenu(page, 'score-sort'), '排行榜成绩排序')
  await page.keyboard.press('Escape')
  await expect(scoreSort).toHaveAttribute('aria-expanded', 'false')

  // 设置抽屉。
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // Mod 选择热键风格（51 R2：原来内嵌在 Mods 面板里，挪进设置页「用户界面 → 选歌」）。
  const hotkey = page.getByTestId('settings-mod-select-hotkey-style')
  await hotkey.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await openSettled(page, hotkey)
  expectMenuUsable(await readMenu(page, 'settings-mod-select-hotkey-style'), '设置抽屉里的 Mod 选择热键风格')
  expect((await dropdownOptions(hotkey)).length, '热键风格有选项').toBeGreaterThan(1) // 读完选项已按 Esc 收起菜单；再按一次 Esc 会落到设置抽屉上把它关掉
  const hud = page.getByTestId('settings-hud-visibility-mode')
  await hud.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await openSettled(page, hud)
  expectMenuUsable(await readMenu(page, 'settings-hud-visibility-mode'), '设置抽屉')
  expect(errors).toEqual([])
})
