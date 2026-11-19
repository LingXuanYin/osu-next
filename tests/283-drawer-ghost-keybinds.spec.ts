// 283：设置抽屉的光栅预编副本（253 / 278，`drawerAnimator.ts` 的 `prewarmDrawerRaster`）开合改键子面板的那一段里，玩家打开设置。
//
// 现象（43m TR20 远端稳定红，本票诊断）：副本把 `subpanel-open` 加到真实的设置屏上、等 800 ms、摘掉、再等 800 ms。摘掉之后，子面板的 CSS 过渡（600 ms 滑出、
// `visibility` 延迟 600 ms 才变 hidden）照常在真实抽屉里播；玩家这时打开设置，副本被撤，但过渡还在播——抽屉一滑进来，玩家就看见改键子面板从侧栏后面滑出去、
// 侧栏从收窄态展开、主内容从左边淡回来。43m 的 `rebind` 读到子面板「可见」，就不去点「配置」，转而点一个正在滑走的页签：not stable → not visible，超时。
//
// 判据（玩家看到的样子）：副本走到子面板那一段（开着 / 刚摘掉）时从页内点工具栏「设置」，抽屉展开后的每一帧：
//   · 改键子面板不可见（计算样式 `visibility: hidden`）；
//   · 主内容不透明度 1、侧栏宽度等于展开态（展开 1.5 s 之后读到的宽度）。
// 之后照 43m `rebind` 的步骤：子面板没开 ⇒ 点「配置」⇒ 子面板可见 ⇒ 点「全局快捷键」页签点得上；1 s 后子面板仍开着。
//
// 拔线：副本开合子面板时不停用过渡（或撤副本时不等一帧再恢复过渡）⇒ 展开后头几帧子面板可见、侧栏宽度在变，红。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'

test.setTimeout(90_000)
test.use({ viewport: { width: 1280, height: 720 } })

/** 副本从开始到走完不会超过多久（278：主菜单挂上 2 s 静默 + 逐分区与子面板）。 */
const DEADLINE_MS = 20_000
/** 抽屉展开之后逐帧读多久（ms）：盖过子面板 600 ms 的滑出与 `visibility` 延迟。 */
const WATCH_MS = 900

type Phase = 'subpanel-in' | 'subpanel-out'

interface Frame {
  t: number
  subVisibility: string
  bodyOpacity: string
  navWidth: number
}

interface Probe {
  phase: Phase | null
  opened: boolean
  /** 抽屉展开（`data-shown="true"`）之后的逐帧读数。 */
  frames: Frame[]
  shownAt: number | null
}

async function installProbe(page: Page): Promise<void> {
  await page.addInitScript((watchMs) => {
    const probe: Probe = { phase: null, opened: false, frames: [], shownAt: null }
    ;(window as unknown as { __ow283: Probe }).__ow283 = probe
    let subpanelSeen = false
    const sample = (): void => {
      const drawer = document.querySelector<HTMLElement>('.settings-overlay')
      const screen = drawer?.querySelector<HTMLElement>('[data-testid="settings-screen"]') ?? null
      if (drawer && screen) {
        const ghost = drawer.style.opacity === '0.001'
        if (ghost) {
          const open = screen.classList.contains('subpanel-open')
          if (open) subpanelSeen = true
          const now: Phase | null = open ? 'subpanel-in' : subpanelSeen ? 'subpanel-out' : null
          if (!probe.opened && now !== null && probe.phase === now) {
            probe.opened = true
            document.querySelector<HTMLElement>('[data-testid="toolbar-settings"]')?.click()
          }
        }
        if (probe.opened && drawer.dataset.shown === 'true') {
          const t = performance.now()
          if (probe.shownAt === null) probe.shownAt = t
          if (t - probe.shownAt <= watchMs) {
            const sub = screen.querySelector<HTMLElement>('[data-testid="settings-keybinds-subpanel"]')
            const body = screen.querySelector<HTMLElement>('[data-testid="settings-body"]')
            const nav = screen.querySelector<HTMLElement>('[data-testid="settings-nav"]')
            probe.frames.push({
              t: Math.round(t - probe.shownAt),
              subVisibility: sub ? getComputedStyle(sub).visibility : 'missing',
              bodyOpacity: body ? getComputedStyle(body).opacity : 'missing',
              navWidth: nav ? Math.round(parseFloat(getComputedStyle(nav).width) * 100) / 100 : -1,
            })
          }
        }
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, WATCH_MS)
}

for (const phase of ['subpanel-in', 'subpanel-out'] as const) {
  test(`283 预编副本开合子面板（${phase}）时打开设置：展开后每帧都是主面板（子面板不可见、主内容不透明、侧栏展开），改键页签点得上`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installProbe(page)
    await gotoSongSelect(page)
    expect(await page.evaluate(() => document.querySelector('.settings-overlay')?.getAttribute('data-raster-warm') ?? null), '起点：副本还没走完').not.toBe('done')
    await page.evaluate((p) => {
      ;(window as unknown as { __ow283: Probe }).__ow283.phase = p
    }, phase)
    await page.waitForFunction(() => (window as unknown as { __ow283: Probe }).__ow283.opened, undefined, { timeout: DEADLINE_MS, polling: 'raf' })
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.waitForTimeout(1500)
    const probe = await page.evaluate(() => (window as unknown as { __ow283: Probe }).__ow283)
    const expandedNavWidth = await page.getByTestId('settings-nav').evaluate((nav) => Math.round(parseFloat(getComputedStyle(nav).width) * 100) / 100)
    test.info().annotations.push({ type: '283-frames', description: JSON.stringify({ expandedNavWidth, frames: probe.frames }) })

    expect(probe.frames.length, '抽屉展开后读到了逐帧样本').toBeGreaterThan(5)
    const wrong = probe.frames.filter((f) => f.subVisibility !== 'hidden' || f.bodyOpacity !== '1' || Math.abs(f.navWidth - expandedNavWidth) > 0.5)
    expect(wrong, `展开后每帧都是主面板：子面板 hidden、主内容不透明度 1、侧栏宽 ${expandedNavWidth}（不符的帧）`).toEqual([])

    // 43m `rebind` 的步骤：子面板没开才去点「配置」。
    await expect(page.getByTestId('keybinds-panel'), '子面板此时没开').not.toBeVisible()
    await page.getByTestId('settings-keybinds-configure').click()
    await expect(page.getByTestId('keybinds-panel')).toBeVisible()
    await page.getByTestId('keybinds-tab-global').click({ timeout: 5000 })
    await page.waitForTimeout(1000)
    const state = await page.evaluate(() => {
      const screen = document.querySelector('[data-testid="settings-screen"]')
      const sub = document.querySelector<HTMLElement>('[data-testid="settings-keybinds-subpanel"]')
      return { subpanelOpenClass: screen?.classList.contains('subpanel-open') ?? false, subInert: sub?.inert ?? null, subVisibility: sub ? getComputedStyle(sub).visibility : null }
    })
    expect(state, '1 s 后子面板仍开着：类名、inert、可见性三者一致').toEqual({ subpanelOpenClass: true, subInert: false, subVisibility: 'visible' })
    expect(errors).toEqual([])
  })
}
