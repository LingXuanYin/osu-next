// 278：253 的设置抽屉光栅预编（`prewarmDrawerRaster`，`drawerAnimator.ts`）在主菜单空闲期要稳定跑完，并且避开 260 的读数窗。
//
// 现象（260 c-boot 报告「范围外」第 1 条）：远端首访 36 次，只有 2 次在测试时长内看到预编副本；253 的用例等 `data-raster-warm` 经常等到超时。
// 原因（本票诊断，远端 ×5 每次一样）：抽屉分区挂齐后 230 的预热帧（`prewarmDrawerFrame`）会因为字体晚到再来一次，打上 `data-leaving` 撑两帧；
// 预编入口的早退检查恰好落在这两帧里就 `return false`，而它只在分区挂齐那一次被调用，之后再没有机会。
// 判据：
//   1. 页面到达主菜单 Initial 态之后，什么都不碰，抽屉根节点 `.settings-overlay` 的 `data-raster-warm` 在 `DEADLINE_MS` 内变 `done`；
//   2. 副本（行内 `opacity: 0.001`）开始的时刻晚于主菜单挂上之后 `QUIET_MS`（260 的 F-N4 读数窗 1.5 s）。
// 两种浏览器各一条：首访（没有 260 的预编记录）与回访（存量 spec 的预置）。
import { test, expect, type Page } from '@playwright/test'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { gotoMainMenuInitial } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

/** 主菜单 Initial 态出现之后，预编标记最迟多久（ms）该落下。 */
const DEADLINE_MS = 12_000
/** 副本开始不早于主菜单挂上之后多久（ms）：260 的 F-N4 窗是 1500。 */
const QUIET_MS = 1500

test.use({ viewport: { width: 1280, height: 720 } })

/** 首访的浏览器：向导已走完，但没有 260 的预编记录（`parallaxOffAtBoot` 同款夹具写法，取当前配置的 `baseURL`）。 */
async function firstVisitAtBoot({ baseURL }: { baseURL: string | undefined }, use: (state: never) => Promise<void>): Promise<void> {
  await use(firstRunDismissedStorage(new URL(baseURL!).origin, {}, { precompiled: false }) as never)
}

/** 页内打点：主菜单挂上、副本开始（抽屉行内 `opacity: 0.001`）、预编标记落下。 */
async function installMarks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const mark = (name: string): void => {
      if (!performance.getEntriesByName(name).length) performance.mark(name)
    }
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="main-menu"]')) mark('ow278-menu')
      const drawer = document.querySelector<HTMLElement>('.settings-overlay')
      if (drawer && drawer.style.opacity === '0.001') mark('ow278-ghost')
      if (drawer?.getAttribute('data-raster-warm') === 'done') mark('ow278-warm')
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-raster-warm'] })
  })
}

async function expectWarmsWhileIdle(page: Page, testInfo: { annotations: Array<{ type: string; description?: string }> }): Promise<void> {
  const errors = collectPageErrors(page)
  await installMarks(page)
  await gotoMainMenuInitial(page)
  const warmed = await page
    .waitForFunction(() => document.querySelector('.settings-overlay')?.getAttribute('data-raster-warm') === 'done', undefined, { timeout: DEADLINE_MS })
    .then(
      () => true,
      () => false,
    )
  const at = await page.evaluate(() => {
    const t = (n: string): number | null => {
      const e = performance.getEntriesByName(n)[0]
      return e ? Math.round(e.startTime) : null
    }
    return { menu: t('ow278-menu'), ghost: t('ow278-ghost'), warm: t('ow278-warm') }
  })
  const afterMenu = (v: number | null): number | null => (v === null || at.menu === null ? null : v - at.menu)
  testInfo.annotations.push({ type: '278-reading', description: JSON.stringify({ warmed, ghostAfterMenuMs: afterMenu(at.ghost), warmAfterMenuMs: afterMenu(at.warm) }) })
  expect(warmed, `主菜单 Initial 之后 ${DEADLINE_MS} ms 内抽屉光栅预编走完（读数 ${JSON.stringify(at)}）`).toBe(true)
  expect(afterMenu(at.ghost), `副本开始于主菜单挂上之后 ≥ ${QUIET_MS} ms（读数 ${JSON.stringify(at)}）`).toBeGreaterThanOrEqual(QUIET_MS)
  expect(errors).toEqual([])
}

test('278 回访：主菜单空闲期抽屉光栅预编走完，且避开主菜单头 1.5 s', async ({ page }, testInfo) => {
  test.setTimeout(60_000)
  await expectWarmsWhileIdle(page, testInfo)
})

test.describe('首访', () => {
  test.use({ storageState: firstVisitAtBoot })
  test('278 首访：没有预编记录的新浏览器，主菜单空闲期抽屉光栅预编走完，且避开主菜单头 1.5 s', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await expectWarmsWhileIdle(page, testInfo)
  })
})
