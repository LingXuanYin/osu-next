// 280：设置抽屉预编副本的两处缺口（278 旁支，`close-2026-11-14/c-drawerwarm.md`）。
//
// 1. 焦点环预编没生效：原先 230 的 `prewarmDrawerFocus` 与 253 副本都想靠真聚焦搜索框来预编焦点环，被 `App.svelte` 的 190 守卫当场 blur（官方 `SettingsPanel.cs:190-191`），环从没被画过；
//    而靠放行守卫、真持有焦点两帧的做法，玩家在主菜单上按的键会被看不见的搜索框吞掉（leader 裁定退回）。
//    Skia 程序取决于画出来的东西（outline 的形状、颜色、偏移），与 `:focus-visible` 这个伪类无关：现在副本给搜索框套 `.warm-focus-ring`，它与 `:focus-visible` 写在同一条规则里（`app.css`，选择器 `:focus-visible, .warm-focus-ring`），
//    全程不碰 `document.activeElement`。
//    判据：副本期间搜索框带着环类、计算样式是焦点环的那一套（solid、2px、偏移 2px、颜色 `--focus-ring`）；样式表里确有一条同时含两个选择器的规则；
//    抽屉里的元素从未持有焦点（没有 `focusin`，逐帧 `activeElement` 不在抽屉里）；230 的同步预热也套过一次环类；预编期间主菜单收到键盘（Initial 态任意键展开）。
// 2. 副本不看当前所在屏：片头之后的预编期间玩家若已进了游玩，副本照样把抽屉挪进视口画一遍。
//    判据：预编副本（行内 `opacity: 0.001`）在游玩过渡屏 / 游玩屏上一帧也不该出现，抽屉的 `data-leaving` 也不该留着；回到选歌页之后预编续上并走完。
// 3. 撤副本时不收走真实焦点：玩家在副本的环阶段打开设置，设置自己聚焦的搜索框不得被副本的收尾 blur（123 B / I 远端偶发红的原因，见报告）；新做法下副本不持有焦点，这条保留作回归。
//
// 拔线：`app.css` 里把 `.warm-focus-ring` 从选择器里拿掉 → 1 红；副本 / 230 预热不套环类 → 1 红；预编 effect 里删屏幕判断与 cleanup → 2 红。
//
//   node tools/local/e2e.mjs c-drawerwarm2 42791 --gpu tests/280-drawer-prewarm-focus-and-screen.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { DEFAULT_FIXTURE, loaderOsz, openLibraryWith, reloadAndSelectFirst, startFromSelect } from './helpers/loader16b'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

/** 副本从开始到走完不会超过多久（278：主菜单挂上 2 s 静默 + 约 2.5–5 s 的逐分区与子面板）。 */
const DEADLINE_MS = 15_000

interface RingStyle {
  outlineStyle: string
  outlineWidth: string
  outlineOffset: string
  outlineColor: string
}

interface Probe {
  /** 抽屉里的元素收到过几次 focusin（预编期间应为 0：不靠真聚焦）。 */
  focusinsInDrawer: number
  /** `activeElement` 在抽屉里的帧数。 */
  activeInDrawerFrames: number
  /** 副本在跑的帧数；游玩过渡屏 / 游玩屏在场的帧数。 */
  ghostFrames: number
  ghostFramesOffScreen: number
  /** 副本期间搜索框带环类的帧数，以及第一帧读到的计算样式。 */
  ringClassFrames: number
  ringStyle: RingStyle | null
  /** 搜索框的环类被加上又摘掉的次数（`MutationObserver` 看 class 的旧值）：230 的同步预热一次、副本一次。 */
  ringCycles: number
  /** 副本第一次出现的 `performance.now()`；游玩屏第一次出现的 `performance.now()`。 */
  ghostStartAt: number | null
  playSeenAt: number | null
  /** 第三条：副本环阶段里从页内点工具栏「设置」。`arm` 置位后才点；`opened` 记点过了。 */
  arm: boolean
  opened: boolean
  /** 第四条：副本环阶段里按一个键（落到当前焦点元素上，没有焦点就落到 body，与真实按键一致）。 */
  armKey: boolean
  keyed: boolean
}

async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: Probe = {
      focusinsInDrawer: 0,
      activeInDrawerFrames: 0,
      ghostFrames: 0,
      ghostFramesOffScreen: 0,
      ringClassFrames: 0,
      ringStyle: null,
      ringCycles: 0,
      ghostStartAt: null,
      playSeenAt: null,
      arm: false,
      opened: false,
      armKey: false,
      keyed: false,
    }
    ;(window as unknown as { __ow280: Probe }).__ow280 = probe
    const drawerOf = (): HTMLElement | null => document.querySelector<HTMLElement>('.settings-overlay')
    const isGhost = (d: HTMLElement | null): boolean => d !== null && d.style.opacity === '0.001'
    document.addEventListener(
      'focusin',
      (e) => {
        if (e.target instanceof Node && drawerOf()?.contains(e.target)) probe.focusinsInDrawer++
      },
      true,
    )
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.target instanceof HTMLElement && r.target.getAttribute('data-testid') === 'settings-search' && (r.oldValue ?? '').includes('warm-focus-ring')) probe.ringCycles++
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true })
    const sample = (): void => {
      const drawer = drawerOf()
      const active = document.activeElement
      if (drawer && active && drawer.contains(active)) probe.activeInDrawerFrames++
      const onPlay = document.querySelector('[data-testid="player-loader"], [data-testid="gameplay"]') !== null
      if (onPlay && probe.playSeenAt === null) probe.playSeenAt = performance.now()
      if (isGhost(drawer)) {
        if (probe.ghostStartAt === null) probe.ghostStartAt = performance.now()
        probe.ghostFrames++
        if (onPlay) probe.ghostFramesOffScreen++
        const search = drawer!.querySelector<HTMLElement>('[data-testid="settings-search"]')
        const ringClass = search !== null && search.classList.contains('warm-focus-ring')
        if (ringClass) {
          probe.ringClassFrames++
          if (probe.ringStyle === null) {
            const s = getComputedStyle(search)
            probe.ringStyle = { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineOffset: s.outlineOffset, outlineColor: s.outlineColor }
          }
        }
        // 副本的环阶段（新做法是环类在，改前是搜索框真持有焦点）。
        const inRingStep = ringClass || (search !== null && active === search)
        if (inRingStep && probe.arm && !probe.opened) {
          probe.opened = true
          document.querySelector<HTMLElement>('[data-testid="toolbar-settings"]')?.click()
        }
        if (inRingStep && probe.armKey && !probe.keyed) {
          probe.keyed = true
          ;(active ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }))
        }
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
}

const readProbe = (page: Page): Promise<Probe> => page.evaluate(() => (window as unknown as { __ow280: Probe }).__ow280)

const rasterDone = (page: Page, timeout: number): Promise<void> =>
  page.waitForFunction(() => document.querySelector('.settings-overlay')?.getAttribute('data-raster-warm') === 'done', undefined, { timeout }).then(() => undefined)

test('280 焦点环预编：副本与 230 预热套环类（与 :focus-visible 同一条规则），抽屉里没有任何真实焦点', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installProbe(page)
  await gotoMainMenuInitial(page)
  await rasterDone(page, DEADLINE_MS) // 不碰抽屉，等副本走完
  const probe = await readProbe(page)
  test.info().annotations.push({ type: '280-probe', description: JSON.stringify(probe) })

  expect(probe.ringClassFrames, '副本运行期间搜索框带环类的帧').toBeGreaterThan(0)
  expect(probe.ringCycles, '环类加上又摘掉的次数：230 的同步预热一次 + 副本一次').toBeGreaterThanOrEqual(2)
  // 带环类时的计算样式就是焦点环：solid、2px、偏移 2px、颜色取 --focus-ring（解析成同一个 rgb）。
  const focusRingColor = await page.evaluate(() => {
    const probeEl = document.createElement('div')
    probeEl.style.color = 'var(--focus-ring)'
    document.body.appendChild(probeEl)
    const c = getComputedStyle(probeEl).color
    probeEl.remove()
    return c
  })
  expect(probe.ringStyle, '副本里搜索框带环类时的计算样式').toEqual({ outlineStyle: 'solid', outlineWidth: '2px', outlineOffset: '2px', outlineColor: focusRingColor })
  // 与 :focus-visible 写在同一条规则里：以后改环的样式，两边不会漂移。
  const shared = await page.evaluate(() => {
    let found = false
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList
      try {
        rules = sheet.cssRules
      } catch {
        continue
      }
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSStyleRule && rule.selectorText.includes(':focus-visible') && rule.selectorText.includes('.warm-focus-ring') && rule.style.getPropertyValue('outline') !== '') found = true
      }
    }
    return found
  })
  expect(shared, '样式表里有一条同时含 :focus-visible 与 .warm-focus-ring 选择器的 outline 规则').toBe(true)
  // 不靠真聚焦：抽屉里的元素没收到过 focusin，逐帧 activeElement 也不在抽屉里。
  expect(probe.focusinsInDrawer, '预编期间抽屉里没有元素被聚焦').toBe(0)
  expect(probe.activeInDrawerFrames, 'activeElement 全程不在抽屉里').toBe(0)
  expect(errors).toEqual([])
})

test('280 预编期间在主菜单按键：主菜单照常收到（不被看不见的搜索框吞掉）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installProbe(page)
  await gotoMainMenuInitial(page)
  await page.evaluate(() => {
    ;(window as unknown as { __ow280: Probe }).__ow280.armKey = true
  })
  await page.waitForFunction(() => (window as unknown as { __ow280: Probe }).__ow280.keyed, undefined, { timeout: DEADLINE_MS, polling: 'raf' })
  // Initial 态任意键展开（官方 `ButtonSystem.OnKeyDown`，`MainMenu.svelte` 的 `isExpandTriggerKey`）：按键落在 body 上才会展开。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel', { timeout: 5000 })
  expect(errors).toEqual([])
})

test('280 所在屏：预编期间进入游玩，副本立即撤下；回到选歌页后续上并走完', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installProbe(page)
  // 先在选歌页把夹具导进库（库落在 IndexedDB，刷新后还在），再刷新：新页面的副本从主菜单挂上之后 2 s 才开始，足够赶在它之前回到选歌页并选好谱面。
  await openLibraryWith(page, loaderOsz({ ...DEFAULT_FIXTURE, setId: 928001 }))
  await reloadAndSelectFirst(page)
  expect(await page.evaluate(() => document.querySelector('.settings-overlay')?.getAttribute('data-raster-warm')), '起点：刷新后的新页面，副本还没走完').not.toBe('done')

  // 等副本开始，立刻开局。
  await page.waitForFunction(() => (window as unknown as { __ow280: Probe }).__ow280.ghostStartAt !== null, undefined, { timeout: DEADLINE_MS, polling: 'raf' })
  await startFromSelect(page)
  await expect(page.getByTestId('player-loader')).toBeVisible({ timeout: 20_000 })
  // 过渡屏在场：抽屉上不许有副本的行内样式与 data-leaving，也不许已经走完。
  const during = await page.evaluate(() => {
    const d = document.querySelector<HTMLElement>('.settings-overlay')!
    return { opacity: d.style.opacity, transform: d.style.transform, leaving: d.dataset.leaving ?? null, done: d.dataset.rasterWarm ?? null }
  })
  expect(during, '游玩过渡屏上抽屉没有预编副本的痕迹').toEqual({ opacity: '', transform: '', leaving: null, done: null })
  await waitForGameplayPlaying(page) // 过渡屏之后的游玩屏也算：副本在它们上面一帧都不许出现
  await page.waitForTimeout(500)
  const mid = await readProbe(page)
  expect(mid.ghostFramesOffScreen, '游玩过渡屏 / 游玩屏在场的每一帧里都没有预编副本').toBe(0)
  expect(mid.playSeenAt, '探针确实看到过游玩屏').not.toBeNull()
  expect(mid.ghostStartAt, '副本确实在进游玩之前开始过（用例前提）').not.toBeNull()
  expect(await page.evaluate(() => document.querySelector('.settings-overlay')?.getAttribute('data-raster-warm')), '游玩期间副本不继续走').not.toBe('done')

  // 退回选歌页：预编续上并走完。
  await page.keyboard.press('Escape')
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
  await rasterDone(page, DEADLINE_MS)
  expect(errors).toEqual([])
})

test('280 环阶段里玩家打开设置：副本撤掉后设置自己聚焦的搜索框不被收走，Esc 照常关得掉', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installProbe(page)
  await gotoMainMenuInitial(page)
  await page.evaluate(() => {
    ;(window as unknown as { __ow280: Probe }).__ow280.arm = true
  })
  await page.waitForFunction(() => (window as unknown as { __ow280: Probe }).__ow280.opened, undefined, { timeout: DEADLINE_MS, polling: 'raf' })
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.waitForTimeout(1000) // 副本那条异步流程的收尾（它在两帧之后才醒）与抽屉的 handleOpened 聚焦都落定
  const state = await page.evaluate(() => {
    const d = document.querySelector<HTMLElement>('.settings-overlay')!
    const a = document.activeElement
    const search = d.querySelector<HTMLElement>('[data-testid="settings-search"]')
    return {
      shown: d.dataset.shown ?? null,
      focusOnSearch: a instanceof HTMLElement && a.getAttribute('data-testid') === 'settings-search',
      ghostLeft: d.style.opacity === '0.001',
      ringClassLeft: search?.classList.contains('warm-focus-ring') ?? null,
    }
  })
  expect(state, '抽屉开着、搜索框持有真实焦点、副本与环类已撤').toEqual({ shown: 'true', focusOnSearch: true, ghostLeft: false, ringClassLeft: false })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  expect(errors).toEqual([])
})
