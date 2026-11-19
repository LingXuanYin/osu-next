// 280：设置抽屉预编副本的两处缺口（278 旁支，`close-2026-11-14/c-drawerwarm.md`）。
//
// 1. 焦点预编被 190 守卫吞掉：`drawerAnimator.ts` 里 230 的 `prewarmDrawerFocus` 与 253 副本的 `search.focus()` 都在抽屉收起期间聚焦搜索框，
//    而 `App.svelte` 的 190 守卫在抽屉收起时遇到抽屉内的 `focusin` 就立刻 `blur()`：焦点环样式（全站 `:focus-visible` 环，`app.css`）从没被算过、画过。官方依据：`SettingsPanel.cs:190-191`。
//    判据：document 上的冒泡阶段 `focusin` 监听（晚于抽屉自己的守卫）读到搜索框仍是 `activeElement`；副本运行期间有帧是「搜索框持有焦点且焦点环样式已生效」。
// 2. 副本不看当前所在屏：片头之后的预编期间玩家若已进了游玩，副本照样把抽屉挪进视口画一遍。
//    判据：预编副本（行内 `opacity: 0.001`）在游玩过渡屏 / 游玩屏上一帧也不该出现，抽屉的 `data-leaving` 也不该留着；回到选歌页之后预编续上并走完。
//
// 拔线：删掉 `App.svelte` 守卫里的 `isDrawerWarmFocus` 放行 → 1 的两条红；删掉预编 effect 里的屏幕判断与 cleanup → 2 红。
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

interface Probe {
  /** document 冒泡阶段读到的搜索框 focusin：此刻搜索框是否仍是 activeElement（晚于抽屉上的 190 守卫，守卫若 blur 了这里就是 false）；`ghost` 是副本是否在跑。 */
  focusins: Array<{ held: boolean; ghost: boolean }>
  /** 副本在跑的帧数；其中搜索框持有焦点且焦点环样式生效的帧数；游玩过渡屏 / 游玩屏在场的帧数。 */
  ghostFrames: number
  ringFrames: number
  ghostFramesOffScreen: number
  /** 副本第一次出现的 `performance.now()`；游玩屏第一次出现的 `performance.now()`。 */
  ghostStartAt: number | null
  playSeenAt: number | null
  /** 280 第三条：副本持有搜索框焦点的那一帧里，探针从页内点一下工具栏「设置」。`arm` 置位后才点；`opened` 记点过了。 */
  arm: boolean
  opened: boolean
}

async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: Probe = { focusins: [], ghostFrames: 0, ringFrames: 0, ghostFramesOffScreen: 0, ghostStartAt: null, playSeenAt: null, arm: false, opened: false }
    ;(window as unknown as { __ow280: Probe }).__ow280 = probe
    const drawerOf = (): HTMLElement | null => document.querySelector<HTMLElement>('.settings-overlay')
    const isGhost = (d: HTMLElement | null): boolean => d !== null && d.style.opacity === '0.001'
    document.addEventListener('focusin', (e) => {
      const target = e.target
      if (!(target instanceof HTMLElement) || target.getAttribute('data-testid') !== 'settings-search') return
      probe.focusins.push({ held: document.activeElement === target, ghost: isGhost(drawerOf()) })
    })
    const sample = (): void => {
      const drawer = drawerOf()
      const onPlay = document.querySelector('[data-testid="player-loader"], [data-testid="gameplay"]') !== null
      if (onPlay && probe.playSeenAt === null) probe.playSeenAt = performance.now()
      if (isGhost(drawer)) {
        if (probe.ghostStartAt === null) probe.ghostStartAt = performance.now()
        probe.ghostFrames++
        if (onPlay) probe.ghostFramesOffScreen++
        const search = drawer!.querySelector<HTMLElement>('[data-testid="settings-search"]')
        if (search && document.activeElement === search) {
          const style = getComputedStyle(search)
          if (style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) > 0) probe.ringFrames++
          if (probe.arm && !probe.opened) {
            probe.opened = true
            document.querySelector<HTMLElement>('[data-testid="toolbar-settings"]')?.click()
          }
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

test('280 焦点预编：230 的预热与副本的 search.focus() 不被 190 守卫吞掉，焦点环样式真的被算过、画过', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installProbe(page)
  await gotoMainMenuInitial(page)
  await rasterDone(page, DEADLINE_MS) // 不碰抽屉，等副本走完
  const probe = await readProbe(page)
  test.info().annotations.push({ type: '280-probe', description: JSON.stringify(probe) })

  const preheat = probe.focusins.filter((f) => !f.ghost)
  const ghost = probe.focusins.filter((f) => f.ghost)
  expect(preheat.length, '230 的预热聚焦发生过').toBeGreaterThan(0)
  expect(preheat.every((f) => f.held), '230 预热聚焦之后搜索框仍持有焦点（没被守卫 blur）').toBe(true)
  expect(ghost.length, '副本里的聚焦发生过').toBeGreaterThan(0)
  expect(ghost.every((f) => f.held), '副本聚焦之后搜索框仍持有焦点').toBe(true)
  expect(probe.ringFrames, '副本运行期间至少有一帧是「搜索框持有焦点且 :focus-visible 环已生效」').toBeGreaterThan(0)
  // 副本结束后焦点还给页面：不留在抽屉里。
  expect(await page.evaluate(() => document.activeElement === document.body), '预编走完后页面没有残留焦点').toBe(true)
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

test('280 持有焦点的两帧里玩家打开设置：副本撤掉后不再把设置搜索框的真实焦点收走，Esc 照常关得掉', async ({ page }) => {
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
    return { shown: d.dataset.shown ?? null, focusOnSearch: a instanceof HTMLElement && a.getAttribute('data-testid') === 'settings-search', ghostLeft: d.style.opacity === '0.001' }
  })
  expect(state, '抽屉开着、搜索框持有真实焦点、副本已撤').toEqual({ shown: 'true', focusOnSearch: true, ghostLeft: false })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  expect(errors).toEqual([])
})
