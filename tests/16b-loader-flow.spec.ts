// 16b S2：过渡屏（`PlayerLoader`）的流程与数值。时钟用手动时钟（`tests/helpers/loader16b.ts` 的 `installLoaderClock`）：
// 进场之后的毫秒由用例自己推进，所以「1799 / 1800 / 2299 / 2300 ms」这类边界是确定的，不靠真等。
// 装配（`Gameplay` 读谱、解码音频、建渲染器）仍是真实耗时，不受手动时钟影响——`advanceToAssembled` 等它。
//
// 官方出处（`pinned-b11b274d`）：`PlayerLoader.cs:57`（停留 1800 + 卡片数 × 500）、`:136-145`（`ReadyForGameplay`）、
// `:306`（`IdleTracker(1500)`）、`:702-734`（去抖 500）、`:429-448`（Back）、`:616-620`（650 ms 后才加载 Player）、
// `ReplayPlayerLoader.cs:21`（回放入口不要求窗口激活）、`SoloSongSelect.cs:99`（已在进场中不再响应开局）。
// 每条用例头注释写「拔线」：在 `.tmp/16b2-m*-mut/` 的副本里拔掉哪一根线，这条用例必须变红。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { DEFAULT_FIXTURE, expectedDisplay, installFocusStub, installLoaderClock, installTrackProbe, loaderOsz, loaderRoot, openLibraryWith, setLoaderElapsed, startFromSelect, type LoaderFixture } from './helpers/loader16b'
import { collectPageErrors } from './helpers/pageErrors'

test.setTimeout(150_000)

interface Setup {
  fixture: LoaderFixture
  errors: string[]
}

async function setup(page: Page, overrides: Partial<LoaderFixture> = {}): Promise<Setup> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await page.addInitScript(installTrackProbe)
  const errors = collectPageErrors(page)
  const fixture = { ...DEFAULT_FIXTURE, ...overrides }
  await openLibraryWith(page, loaderOsz(fixture))
  return { fixture, errors }
}

test.describe('16b 过渡屏：流程（手动时钟）', () => {
  // 拔线：`PlayerLoader` 的 `onContentIn` 改成立刻触发（`Gameplay` 在 t=0 就挂）→ 「649 ms 时游玩屏还没挂」那一条红；
  // `beginPlay` 不切 `phase:'loader'`（直接进游玩）→ 第一条 `player-loader` 可见就红。
  test('实况入口：过渡屏在前，650 ms 才挂游玩屏，装配完成前不放行，元数据', async ({ page }) => {
    const { fixture, errors } = await setup(page)
    await startFromSelect(page)

    const loader = loaderRoot(page)
    await expect(loader).toBeVisible({ timeout: 15_000 })
    await expect(loader).toHaveAttribute('data-loader-entry', 'live')
    await expect(loader).toHaveAttribute('data-loader-phase', 'waiting')
    await expect(loader).toHaveAttribute('data-loader-assembled', 'false')

    // 官方 `:616-620`：内容缩放走完（650 ms）才开始加载 Player。649 时没有游玩屏，650 时挂。
    await expect(page.getByTestId('gameplay')).toHaveCount(0)
    await setLoaderElapsed(page, 649)
    await expect(page.getByTestId('gameplay')).toHaveCount(0)
    await setLoaderElapsed(page, 650)
    await expect(page.getByTestId('gameplay')).toHaveCount(1, { timeout: 15_000 })

    await expect(loader).toHaveAttribute('data-loader-assembled', 'true', { timeout: 30_000 })
    // 装配完成但还在停留时长内：游玩屏停在闸上，不是 playing。
    await expect(page.getByTestId('gameplay')).not.toHaveAttribute('data-play-state', 'playing')

    // 元数据：官方 `BeatmapMetadataDisplay` 各项（`:118-226`）。
    await expect(page.getByTestId('loader-title')).toHaveText(fixture.title)
    await expect(page.getByTestId('loader-artist')).toHaveText(fixture.artist)
    await expect(page.getByTestId('loader-difficulty')).toHaveText(fixture.version)
    await expect(page.getByTestId('loader-source')).toHaveText(fixture.source)
    await expect(page.getByTestId('loader-mapper')).toHaveText(fixture.creator)
    await expect(page.getByTestId('loader-thumbnail')).toBeVisible()
    await expect(page.getByTestId('loader-mods')).toHaveCount(0)

    const expected = await expectedDisplay(fixture, [])
    await expect(page.getByTestId('loader-stars-value')).toHaveText(expected.stars, { timeout: 20_000 })
    expect(errors).toEqual([])
  })
})
