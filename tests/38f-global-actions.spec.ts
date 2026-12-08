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
import { readStoredSetting } from './helpers/firstRunStorage41'
import { evenTimes, openWatch, pressFrames, type WatchFixture } from './helpers/watch27'
import {
  DEFAULT_FIXTURE,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  startFromSelect,
} from './helpers/loader16b'
import { SETTINGS_SCHEMA } from '../src/settings/schema'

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

  // ppy/osu PR 38956：全局 Alt+滚轮调音量（`ScrollAdjustsVolume(requireAltPressed: true)`），含设置抽屉这类浮层。
  // 「Alt 加 Shift / Ctrl / Meta 不算」与「按键绑定行不调」的判据在单测里（`isGlobalAltScroll`）。
  // 这里不测 Alt+Shift：Chromium 会把 Shift+滚轮的纵向滚动转成横向（deltaY 变 0），拔掉 Shift 排除后本用例照样不调音量，所以 e2e 证明不了它；排除逻辑由单测守住。
  test('A23 Alt+滚轮在设置抽屉开着时也调主音量；不按 Alt 的滚轮不调', async ({ page }) => {
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    const drawer = page.getByTestId('settings-screen')
    await expect(drawer).toBeVisible()
    const before = (await readBuses(page)).master
    // 合成滚轮事件（Playwright 的 `mouse.wheel` 不带修饰键）：落在抽屉里，冒泡到窗口上的全局处理。
    const wheelOnDrawer = (altKey: boolean): Promise<void> =>
      drawer.evaluate((el, alt) => {
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, deltaMode: 0, bubbles: true, cancelable: true, altKey: alt }))
      }, altKey)

    await wheelOnDrawer(false)
    await wheelOnDrawer(false)
    await page.waitForTimeout(200)
    expect(await overlay(page).getAttribute('data-visible'), '没按 Alt：不出音量浮层').toBe('false')
    expect((await readBuses(page)).master, '没按 Alt：不调音量').toBeCloseTo(before, 6)

    // 隐藏时第一格只出浮层（官方 `VolumeOverlay.Adjust`），第二格起改主音量。
    await wheelOnDrawer(true)
    await expectOverlay(page, true)
    await wheelOnDrawer(true)
    await expect.poll(async () => (await readBuses(page)).master).toBeGreaterThan(before)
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

// -------------------- merged from tests/i10a3-hitsound-volume.spec.ts --------------------
test.describe('i10a3-hitsound-volume', () => {
  // issue #10 A3：独立的打击音音量（官方 latest-20261126 `OsuConfigManager.cs:106`、`VolumeSettings.cs:54-60`、`VolumeOverlay.cs:77-90`、`DrawableRuleset.cs:201-202`）。
  // 这里只证明真实浏览器里才能证明的接线：设置滑条 → 音频总线读数、刷新后保留；音量浮层四条的顺序、Alt+←/→ 的循环、音量键只改选中的那一条。
  // 总线连接图（打击音经 hitsoundGain 直接到 master、不经 effectGain；断连 / 失败音只经 effectGain）在单测里：`SamplePlayer.test.mts`、`AudioManager.test.mts`。
  // 不打 tag（进 full 层）。

  type Buses = { master: number; music: number; effect: number; hitsound: number }

  async function readBuses(page: Page): Promise<Buses> {
    const buses = await page.evaluate(() => {
      const read = (window as unknown as { __owAudioBusVolumes?: () => Buses }).__owAudioBusVolumes
      return read ? read() : null
    })
    expect(buses, '前置：__owAudioBusVolumes 钩子存在').not.toBeNull()
    return buses!
  }

  async function openAudioSettings(page: Page): Promise<void> {
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('settings-volume-hitsound').scrollIntoViewIfNeeded()
  }

  test.beforeEach(async ({}, testInfo) => {
    // Actions 的软件渲染 runner 上每一步 Playwright 往返要 2 s 以上，回放面板那条在轮询存储值的途中就超过了 30 s 的缺省上限
    // （2026-12-02 full 层 run 46788440780，trace 里设置值之前的各步都通过，只是慢）。和 `36-replay-mod-display.spec.ts` 同样处理。
    testInfo.setTimeout(120_000)
  })

  test.describe('A3：打击音音量', () => {
    test('设置页音量区的打击音滑条：默认 60%，拖动只改打击音总线，刷新后保留', async ({ page }) => {
      await gotoSongSelect(page)
      await openAudioSettings(page)

      const slider = page.getByTestId('settings-volume-hitsound')
      await expect(slider).toBeVisible()
      await expect(page.getByTestId('settings-volume-hitsound-value')).toHaveText('60%')
      const before = await readBuses(page)
      expect(before.hitsound).toBeCloseTo(0.6, 6)

      await slider.fill('35')
      await expect(page.getByTestId('settings-volume-hitsound-value')).toHaveText('35%')
      await expect.poll(async () => (await readBuses(page)).hitsound).toBeCloseTo(0.35, 6)
      const after = await readBuses(page)
      expect(after.effect, '效果音量不跟着动').toBeCloseTo(before.effect, 6)
      expect(after.music, '音乐音量不跟着动').toBeCloseTo(before.music, 6)

      // 设置落盘有 100 ms 防抖（`store.ts` 的 `bindPersistence`）：先等记录真的写进设置库，再刷新。
      await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.volumeHitsound.key)).toBeCloseTo(0.35, 6)
      await page.reload()
      await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __owAudioBusVolumes?: () => Buses }).__owAudioBusVolumes?.().hitsound ?? -1))).toBeCloseTo(0.35, 6)
      // 拔线：`audioSettingsBridge` 不订阅 `volumeHitsound` → 总线读数不变，红；设置存储不收这个键 → 刷新后回到 0.6，红。
    })

    test('音量浮层：四个条按 Master / Music / Effect / Hitsound 排列，Alt+→ 循环到打击音，音量键只改它', async ({ page }) => {
      await gotoSongSelect(page)
      await page.keyboard.press('Alt+ArrowUp') // 隐藏时第一次只出浮层（官方 `VolumeOverlay.cs:100-112`）
      const overlay = page.getByTestId('volume-overlay')
      await expect(overlay).toHaveAttribute('data-visible', 'true')

      const ids = await overlay.locator('[role="meter"]').evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.testid))
      expect(ids).toEqual(['volume-meter-master', 'volume-meter-music', 'volume-meter-effect', 'volume-meter-hitsound'])
      await expect(overlay).toHaveAttribute('data-selected', 'master')

      // 圆盘直径：Master 140，其余 100（`VolumeOverlay.cs:77-80`）；比值与屏幕缩放无关。
      const diameter = async (id: string): Promise<number> => (await page.getByTestId(`volume-meter-dial-${id}`).boundingBox())!.width
      const master = await diameter('master')
      for (const id of ['music', 'effect', 'hitsound']) expect(await diameter(id) / master).toBeCloseTo(100 / 140, 1)

      for (const expectSelected of ['music', 'effect', 'hitsound', 'master']) {
        await page.keyboard.press('Alt+ArrowRight')
        await expect(overlay).toHaveAttribute('data-selected', expectSelected)
      }
      await page.keyboard.press('Alt+ArrowLeft')
      await expect(overlay).toHaveAttribute('data-selected', 'hitsound')

      const before = await readBuses(page)
      await page.keyboard.press('Alt+ArrowDown')
      await expect.poll(async () => (await readBuses(page)).hitsound).toBeLessThan(before.hitsound)
      const after = await readBuses(page)
      expect(after.master).toBeCloseTo(before.master, 6)
      expect(after.effect).toBeCloseTo(before.effect, 6)
      await expect(page.getByTestId('volume-meter-hitsound')).toHaveAttribute('data-value', '59')
      // 拔线：`VOLUME_METER_ORDER` 少了 hitsound → 第四个条不在，红；`BUS_DEFINITION.hitsound` 指向 `volumeEffect` → effect 跟着变，红。
    })

    test('过渡屏「音频设置」组里谱面打击音开关之后有一条「打击音音量」滑条，与设置页同一个值', async ({ page }) => {
      // 官方 latest `PlayerSettings/AudioSettings.cs:36-42`；回放设置面板用同一个组件（`WatchControls.svelte`），读写同一份设置。
      await installLoaderClock(page)
      await installFocusStub(page)
      await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
      await startFromSelect(page)
      await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })

      const group = page.getByTestId('loader-settings-group-audio')
      await group.hover()
      const items = await group.locator('[data-testid^="loader-setting-"]:not([data-testid$="-input"]):not([data-testid$="-value"]):not([data-testid$="-revert"])').evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.testid))
      expect(items).toEqual(['loader-setting-beatmap-hitsounds', 'loader-setting-hitsound-volume'])

      const input = page.getByTestId('loader-setting-hitsound-volume-input')
      await expect(page.getByTestId('loader-setting-hitsound-volume-value')).toHaveText('60%')
      await input.fill('42')
      await expect(page.getByTestId('loader-setting-hitsound-volume-value')).toHaveText('42%')
      await expect.poll(async () => (await readBuses(page)).hitsound).toBeCloseTo(0.42, 6)
      await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.volumeHitsound.key)).toBeCloseTo(0.42, 6)
      // 拔线：`LOADER_SETTINGS_GROUPS` 的 audio 组里去掉这一条 → 条目列表断言红；def 指向别的设置 → 总线读数不变，红。
    })

    test('回放设置面板（scope="replay"）的音频组也有「打击音音量」滑条，与设置页同一个值', async ({ page }) => {
      // 官方 `ReplaySettingsOverlay` 与过渡屏右栏共用 `PlayerSettings/AudioSettings.cs`；本仓同一个 `LoaderSettingsGroups` 组件。
      const fixture: WatchFixture = { mode: 'osu', setId: 10301, label: 'a3-replay', objectTimes: evenTimes(3000, 1000, 200), audioMs: 240_000 }
      await openWatch(page, fixture, pressFrames('osu', fixture.objectTimes))

      await page.getByTestId('watch-cog').click()
      const input = page.getByTestId('replay-setting-hitsound-volume-input')
      await expect(input).toBeVisible()
      await expect(page.getByTestId('replay-setting-hitsound-volume-value')).toHaveText('60%')
      await input.fill('27')
      await expect(page.getByTestId('replay-setting-hitsound-volume-value')).toHaveText('27%')
      await expect.poll(async () => (await readBuses(page)).hitsound).toBeCloseTo(0.27, 6)
      await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.volumeHitsound.key)).toBeCloseTo(0.27, 6)
      // 拔线：回放面板的音频组不渲染这一条（`groupIds` 去掉 audio）→ 找不到滑条，红。
    })
  })
})
