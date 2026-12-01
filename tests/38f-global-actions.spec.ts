// 38f：全局动作、音量浮层、设置变更提示条（屏幕提示条）的端到端。合同是票面文末的 agent brief 与 seg2-brief。
//
// 官方出处见 `src/shell/volumeControl.ts`、`globalActions.ts`、`globalHandlers.ts`、`src/settings/osd.ts` 的文件头。
// 本文件只跑真实浏览器里才能证明的事：接线（App 把键与滚轮交给分发表与控制器）、浮层与提示条的 DOM、总线读数。
// 规则本身（步长、加速、静音的层次、分发顺序、键位归属）在单测里：`volumeControl` / `globalActions` / `globalHandlers` / `gameplayKeyOwnership` / `osd` 各自的 `*.test.mts`。
//
// 与旧版（第一阶段写好、未跑）的差别：
//   · T2：官方隐藏时第一次音量键只出浮层、不改音量（`VolumeOverlay.cs:100-112`），第二次起才改——按官方写，票面裁定 1 确认；
//   · T4：设置变更提示不进通知托盘，读屏幕提示条 `osd-toast`（裁定 5）；
//   · 新增：静音（T4）。
//
// 每条用例末尾的「拔线」注释写明：改掉哪一处，哪一句断言会红。

import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { importSets, type TestSet } from './helpers/jukeboxFlow'

const SET_X: TestSet = { setId: 843932, title: '38f 乙', audioSeconds: 50, lastObjectMs: 30_000 }

type Buses = { master: number; music: number; effect: number }

/** 三条音量总线的当前读数（App.svelte 的 `__owAudioBusVolumes`，读 `audioManager.volumes`，静音时主音量是 0）。焦点在后台时是「设置值 × 失焦系数」，所以只比较变化。 */
async function readBuses(page: Page): Promise<Buses> {
  const buses = await page.evaluate(() => {
    const read = (window as unknown as { __owAudioBusVolumes?: () => Buses }).__owAudioBusVolumes
    return read ? read() : null
  })
  expect(buses, '前置：__owAudioBusVolumes 钩子存在').not.toBeNull()
  return buses!
}

const overlay = (page: Page): Locator => page.getByTestId('volume-overlay')

/** 音量浮层此刻是不是显示（`data-visible`）。 */
async function expectOverlay(page: Page, visible: boolean, options?: { timeout?: number }): Promise<void> {
  await expect(overlay(page)).toHaveAttribute('data-visible', visible ? 'true' : 'false', options)
}

/** 等浮层自动收起：官方 1 秒后收（`VolumeOverlay.cs:190-199`）。 */
async function waitOverlayGone(page: Page): Promise<void> {
  await expectOverlay(page, false, { timeout: 4_000 })
}

test.describe('38f：全局动作、音量浮层、屏幕提示条', () => {

  test('T2 Alt+↑ / Alt+↓：隐藏时第一次只出浮层，第二次起改主音量；浮层约 1 秒后收起（验收 2）', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    const before = await readBuses(page)

    await page.keyboard.press('Alt+ArrowUp')
    await expectOverlay(page, true)
    expect((await readBuses(page)).master, '首键只出浮层，不改音量').toBeCloseTo(before.master, 6)

    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(async () => (await readBuses(page)).master).toBeGreaterThan(before.master)
    const raised = (await readBuses(page)).master
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(async () => (await readBuses(page)).master).toBeLessThan(raised)
    await waitOverlayGone(page)
    // 拔线：`dispatchGlobalKey` 不再分发 increaseVolume（App 没接进来）→ 第二次按键后音量不变，红；
    //       `handleAction` 的隐藏分支改成「先改音量再出浮层」→ 首键音量就变，红。
  })

  test('T4 静音（Ctrl+F4）：出浮层、总线主音量为 0；设置里的主音量不变；再按恢复；刷新后不静音（运行时状态，不落盘）', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    const before = await readBuses(page)
    expect(before.master).toBeGreaterThan(0)

    await page.keyboard.press('Control+F4')
    await expectOverlay(page, true)
    await expect(overlay(page)).toHaveAttribute('data-muted', 'true')
    await expect.poll(async () => (await readBuses(page)).master, { message: '静音：总线主音量为 0' }).toBe(0)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await expect(page.getByTestId('settings-volume-master-value'), '设置里的主音量没被静音改写').toHaveText('60%')
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()

    await page.keyboard.press('Control+F4')
    await expect(overlay(page)).toHaveAttribute('data-muted', 'false')
    await expect.poll(async () => (await readBuses(page)).master, { message: '再按一次恢复' }).toBeGreaterThan(0)

    await page.keyboard.press('Control+F4')
    await expect(overlay(page)).toHaveAttribute('data-muted', 'true')
    await page.reload()
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __owAudioBusVolumes?: () => Buses }).__owAudioBusVolumes?.().master ?? -1)), { message: '刷新后不静音' }).toBeGreaterThan(0)
    await expect(overlay(page)).toHaveAttribute('data-muted', 'false')
    // 拔线：`audioSettingsBridge` 的 `computeEffectiveMaster` 不乘静音（或 `setOutputMuted` 不接）→ 「总线主音量为 0」红；
    //       静音改成写 `volumeMaster` 设置 → 设置页读到 0%、「没被改写」与「刷新后不静音」红。
  })

})
