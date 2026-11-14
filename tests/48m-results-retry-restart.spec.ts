// 48m：结算页底栏「重试」走普通重开（端到端）。
//
// 官方 `RetryButton.cs:51` 的 `Action = () => player.Restart()`，即 `Restart(quickRestart: false)`（`Player.cs:769-782`），经 `PrepareLoaderForRestart(false)`
// 进过渡屏的 `prepareForRestart(false)`（`PlayerLoader.cs:570-580`，`hideOverlays = true`）；过渡屏恢复时播重开音效（`:406`），重试次数续数（`:556`）。
// 实况、观看回放、autoplay 三种局的「重试」都是这一支：普通重开，不是快速重开（不自动跳前奏，不走快速重开的黑场）。
// 按住 `quickRetry` 的快速重开由 `16d-restart-loader.spec.ts` 守着，这里不重复。
//
// 运行：node tools/local/e2e.mjs c-res 42670 --gpu tests/48m-results-retry-restart.spec.ts
//
// 读数：过渡屏根节点的 `data-loader-entry` / `data-loader-restart`（快进时钟下过渡屏只亮一两帧，用 MutationObserver 记下出现过的组合，同 16d）；
// 重开音效是皮肤没有 `pause-retry-click` 时的合成兜底（180 ms 的短缓冲，同 16d 的探针）。
//
// 拔线：`retryFromResults` 不带 `'normal'` → 过渡屏按首次进场处理，`live/none`（或 `replay/none`），红。

import { expect, test, type Page } from '@playwright/test'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import {
  DEFAULT_FIXTURE,
  advanceToAssembled,
  advanceToRelease,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  reloadAndSelectFirst,
  seedReplayScore,
  startReplayFromRanking,
} from './helpers/loader16b'

test.setTimeout(150_000)

interface ProbeWindow {
  /** 时长约 180 ms 的短缓冲起播时刻：重开音效的合成兜底（`restartSoundFallbackSpec`，180 ms）。 */
  __ow48mShort?: number[]
  __ow48mLoaders?: string[]
}

/** `page.addInitScript(installRestartProbe)`。会被序列化进浏览器，**不能引用外部标识符**。 */
function installRestartProbe(): void {
  const w = window as unknown as ProbeWindow
  w.__ow48mShort = []
  const originalStart = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>): void {
    const duration = this.buffer?.duration ?? 0
    if (duration > 0.17 && duration < 0.19) w.__ow48mShort!.push(performance.now())
    originalStart.apply(this, args)
  }
}

async function restartSoundCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as ProbeWindow).__ow48mShort?.length ?? -1)
}

/** 记下过渡屏出现过的「入口/重开」组合（`live/none`、`live/normal`、`replay/normal`…）。 */
async function watchLoaders(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    w.__ow48mLoaders = []
    const scan = (): void => {
      const el = document.querySelector('[data-testid="player-loader"]')
      if (!el) return
      const key = `${el.getAttribute('data-loader-entry')}/${el.getAttribute('data-loader-restart')}`
      if (!w.__ow48mLoaders!.includes(key)) w.__ow48mLoaders!.push(key)
    }
    scan()
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-loader-entry', 'data-loader-restart'] })
  })
}

async function seenLoaders(page: Page): Promise<string[]> {
  return page.evaluate(() => [...((window as unknown as ProbeWindow).__ow48mLoaders ?? [])])
}

const circle = (x: number, y: number, t: number): string => `${x},${y},${t},1,0,0:0:0:0:`
/** 6 个圆，2000 起每 1000 ms 一个；HP 0，一个都不点也不会失败，约 8 s 走完进结算页。 */
const circlesOsz = (setId: number): Buffer => mapOsz25e({ mode: 0, setId, objects: [2000, 3000, 4000, 5000, 6000, 7000].map((t, i) => circle(i % 2 === 0 ? 128 : 384, 192, t)), audioMs: 9000 })

async function waitForResults(page: Page): Promise<void> {
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
}

test.describe('48m 结算页底栏「重试」走普通重开', () => {
  test('实况局：过渡屏是 live/normal，工具栏隐藏、重开音效响一次、重试次数比上一局多 1；之后新一局照常起播', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installRestartProbe)
    await gotoSongSelect(page)
    await importMap25e(page, circlesOsz(948001))
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page)
    await waitForResults(page)
    await expect(page.getByTestId('toolbar')).toBeVisible()
    const soundsBefore = await restartSoundCount(page)
    expect(soundsBefore, '首次进场不放重开音效').toBe(0)
    await watchLoaders(page)

    // 设置抽屉：点着「重试」时抽屉不可能开着（抽屉盖住整屏、`#app` 拦截指针事件，点不到底栏），所以「重开把已打开的浮层关掉」（官方 `prepareForRestart` 置 `hideOverlays`）
    // 在这条路径上没有可点的前提；它走的是 `beginPlay` 的同一个重开分支（`closeSettings()`），按住 `quickRetry` 途中开抽屉的那条由 16d 的端到端守着。
    await page.getByTestId('results-retry').click()

    await expect.poll(async () => await seenLoaders(page), { timeout: 15_000, message: '点「重试」：回到过渡屏，按普通重开进入' }).toContain('live/normal')
    expect(await seenLoaders(page), '不是首次进场、也不是快速重开').toEqual(['live/normal'])
    await expect(page.getByTestId('results')).toHaveCount(0)
    await expect(page.getByTestId('toolbar'), '重开回到过渡屏：工具栏隐藏').toHaveCount(0)
    await expect.poll(() => restartSoundCount(page), { message: '重开音效响一次' }).toBe(soundsBefore + 1)

    await waitForGameplayPlaying(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await expect(page.getByTestId('pause-retry-count'), '第一局 0，结算页重试一次后 1').toHaveText('1')
    expect(await restartSoundCount(page), '本次重开只响一次重开音效').toBe(soundsBefore + 1)
    expect(errors).toEqual([])
  })

  test('观看回放局：结算页「重试」同样是普通重开（replay/normal），重试次数续数', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installLoaderClock(page)
    await installFocusStub(page)
    await page.addInitScript(installRestartProbe)
    await openLibraryWith(page, loaderOsz({ ...DEFAULT_FIXTURE, setId: 948002, objectMs: 1500, objectCount: 4, objectGapMs: 300, audioSeconds: 6 }))
    await seedReplayScore(page, [])
    await reloadAndSelectFirst(page)
    await startReplayFromRanking(page)
    await advanceToAssembled(page)
    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await waitForResults(page)
    await watchLoaders(page)
    const soundsBefore = await restartSoundCount(page)

    await page.getByTestId('results-retry').click()
    await expect.poll(async () => await seenLoaders(page), { timeout: 15_000, message: '回放结算页点「重试」：普通重开这份回放' }).toContain('replay/normal')
    expect(await seenLoaders(page)).toEqual(['replay/normal'])
    await expect(page.getByTestId('results')).toHaveCount(0)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
    await expect(page.getByTestId('toolbar')).toHaveCount(0)
    await expect.poll(() => restartSoundCount(page), { message: '重开音效响一次' }).toBe(soundsBefore + 1)
    // 手动时钟：重开的过渡屏从 0 起算，推到进场缩放走完、新一局的 `Gameplay` 装配完成。
    await advanceToAssembled(page)
    expect(errors).toEqual([])
  })

  test('autoplay 局：结算页「重试」同样是普通重开（live/normal），不是首次进场', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installRestartProbe)
    await gotoSongSelect(page)
    await importMap25e(page, circlesOsz(948003))
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-at').click()
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page)
    await waitForResults(page)
    await expect(page.getByTestId('results-mods')).toHaveText('AT')
    await watchLoaders(page)
    const soundsBefore = await restartSoundCount(page)

    await page.getByTestId('results-retry').click()
    await expect.poll(async () => await seenLoaders(page), { timeout: 15_000, message: 'autoplay 结算页点「重试」：普通重开' }).toContain('live/normal')
    expect(await seenLoaders(page)).toEqual(['live/normal'])
    await expect(page.getByTestId('toolbar')).toHaveCount(0)
    await expect.poll(() => restartSoundCount(page), { message: '重开音效响一次' }).toBe(soundsBefore + 1)
    await waitForGameplayPlaying(page)
    await waitForResults(page)
    await expect(page.getByTestId('results-mods'), '重开的仍是 autoplay 局').toHaveText('AT')
    expect(errors).toEqual([])
  })
})
