// 16b S2：过渡屏（`PlayerLoader`）的流程与数值。时钟用手动时钟（`tests/helpers/loader16b.ts` 的 `installLoaderClock`）：
// 进场之后的毫秒由用例自己推进，所以「1799 / 1800 / 2299 / 2300 ms」这类边界是确定的，不靠真等。
// 装配（`Gameplay` 读谱、解码音频、建渲染器）仍是真实耗时，不受手动时钟影响——`advanceToAssembled` 等它。
//
// 官方出处（`pinned-b11b274d`）：`PlayerLoader.cs:57`（停留 1800 + 卡片数 × 500）、`:136-145`（`ReadyForGameplay`）、
// `:306`（`IdleTracker(1500)`）、`:702-734`（去抖 500）、`:429-448`（Back）、`:616-620`（650 ms 后才加载 Player）、
// `ReplayPlayerLoader.cs:21`（回放入口不要求窗口激活）、`SoloSongSelect.cs:99`（已在进场中不再响应开局）。
// 每条用例头注释写「拔线」：在 `.tmp/16b2-m*-mut/` 的副本里拔掉哪一根线，这条用例必须变红。

import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  expectedDisplay,
  installFocusStub,
  installLoaderClock,
  installTrackProbe,
  loaderOsz,
  loaderPhase,
  loaderRoot,
  openLibraryWith,
  readTrackProbe,
  reloadAndSelectFirst,
  seedReplayScore,
  setForcedFocus,
  setLoaderElapsed,
  startFromSelect,
  startReplayFromRanking,
  waitForAssembled,
  type LoaderFixture,
} from './helpers/loader16b'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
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

async function chooseMods(page: Page, acronyms: readonly string[]): Promise<void> {
  await openSongSelectMods(page)
  for (const acronym of acronyms) await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
  await closeSongSelectMods(page)
}

async function phaseAt(page: Page, ms: number): Promise<string | null> {
  await setLoaderElapsed(page, ms)
  return loaderPhase(page)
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

  // 拔线：`PlayerLoader` 里 `pushDelay` 写死成 0 → 1799 就已经 debouncing，红；`PUSH_DEBOUNCE_MS` 改 0 → 1800 直接 released，红；
  // `releaseLoaderSweep`/`handleLoaderRelease` 不调 `playGate.release()` → `waitForGameplayPlaying` 超时，红。
  test('无提示卡：1799 等待 / 1800 去抖 / 2299 去抖 / 2300 放行；放行后 300 ms 退场走完才卸载', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)

    expect(await phaseAt(page, 1799), '无卡：1799 还在停留时长内').toBe('waiting')
    expect(await phaseAt(page, 1800), '无卡：1800 首次检查，就绪，开始去抖').toBe('debouncing')
    expect(await phaseAt(page, 2299), '去抖 500 ms 差 1 ms').toBe('debouncing')
    await expect(page.getByTestId('gameplay')).not.toHaveAttribute('data-play-state', 'playing')
    expect(await phaseAt(page, 2300), '去抖走满：放行').toBe('released')
    await waitForGameplayPlaying(page)

    // 放行之后过渡屏还要退场 300 ms（官方 `CONTENT_OUT_DURATION`）：299 ms 时还在，300 ms 时卸载。
    await expect(loaderRoot(page)).toHaveCount(1)
    await advanceLoaderClock(page, 299)
    await expect(loaderRoot(page)).toHaveCount(1)
    await advanceLoaderClock(page, 1)
    await expect(loaderRoot(page)).toHaveCount(0, { timeout: 5_000 })
    expect(errors).toEqual([])
  })

  // 拔线：`buildCards` 恒返回 `[]` → 癫痫卡不显示，红；`pushDelay` 不计卡片数 → 2299 已经 debouncing，红。
  test('一张癫痫卡：卡片显示，停留时长 +500（2299 等待 / 2300 去抖 / 2799 去抖 / 2800 放行）', async ({ page }) => {
    const { errors } = await setup(page, { epilepsy: true })
    await startFromSelect(page)
    await advanceToAssembled(page)

    const card = page.getByTestId('loader-card-epilepsy')
    await expect(card).toBeVisible()
    await expect(card).toContainText('该谱面含有快速闪烁的画面')
    await expect(card).toContainText('如果你对光敏感或有癫痫，请谨慎继续。')

    expect(await phaseAt(page, 1800), '有一张卡时 1800 还不到首次检查').toBe('waiting')
    expect(await phaseAt(page, 2299)).toBe('waiting')
    expect(await phaseAt(page, 2300)).toBe('debouncing')
    expect(await phaseAt(page, 2799)).toBe('debouncing')
    expect(await phaseAt(page, 2800)).toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：`hoveringPane` 恒为 false → 悬停时 2300 就去抖，红；`IDLE_MS` 改 0 → 2300 时悬停也算闲置，红；
  // `isIdle` 的 `>` 改 `>=` → 2500（整 1500）就放行准备，红。
  test('悬停提示卡不放行；闲置 1500 ms（严格大于）后放行', async ({ page }) => {
    const { errors } = await setup(page, { epilepsy: true })
    await startFromSelect(page)
    await advanceToAssembled(page)

    await setLoaderElapsed(page, 1000)
    const box = await page.getByTestId('loader-card-epilepsy').boundingBox()
    if (!box) throw new Error('癫痫卡没有 bounding box')
    // 指针移动记一次交互（官方 `IdleTracker`，钟面 = 进场后 1000 ms）；此后指针留在卡上不动。
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    expect(await page.getByTestId('loader-card-epilepsy').evaluate((el) => el.matches(':hover')), '指针确实在卡上').toBe(true)

    expect(await phaseAt(page, 2300), '悬停卡 + 距上次交互 1300 ms：未闲置，未就绪').toBe('waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')
    expect(await phaseAt(page, 2500), '距上次交互整 1500 ms：严格大于才算闲置，仍未就绪').toBe('waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')
    expect(await phaseAt(page, 2501), '1501 ms：闲置，就绪').toBe('debouncing')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'false')
    expect(await phaseAt(page, 3001)).toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：`windowActive` 恒为 true → 失焦时 2300 仍去抖，红；回放入口的豁免（`windowActiveRequired = !replay`）改成恒 true 要求 → 回放那条红。
  test('实况入口要求窗口激活：失焦时不放行并显示「加载已暂停…」，恢复焦点后继续', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)

    await setForcedFocus(page, false)
    expect(await phaseAt(page, 2300), '失焦：过了停留时长也不去抖').toBe('waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')
    await expect(page.getByTestId('loader-blocked-layer')).toBeAttached()
    await setForcedFocus(page, true)
    await setLoaderElapsed(page, 2400)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'false')
    expect(await phaseAt(page, 2900)).toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：`handleKeydown` 里 Esc 分支删掉 → Esc 后 300 ms 过渡屏仍在，红；加一个「Enter / 空格 / 点击 → onRelease()」→ 否定断言红。
  test('Esc 退回选歌页；点击、Enter、空格都不能跳过', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)
    await setLoaderElapsed(page, 1000)

    const viewport = page.viewportSize()
    if (!viewport) throw new Error('没有 viewport')
    await page.mouse.click(viewport.width / 2, viewport.height / 2)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    await setLoaderElapsed(page, 1001)
    expect(await loaderPhase(page), '点击 / Enter / 空格之后仍在等待').toBe('waiting')
    // 若放行被误触发，游玩屏要几百毫秒才切到 playing：不等就读会漏。起播（`track-start`）与切 playing 是同一段同步代码里的事，两个都读。
    await page.waitForTimeout(600)
    await expect(page.getByTestId('gameplay')).not.toHaveAttribute('data-play-state', 'playing')
    expect((await readTrackProbe(page)).events.filter((e) => e.type === 'track-start'), '没有任何输入能触发游玩曲目起播').toHaveLength(0)
    expect(await phaseAt(page, 1799), '没有任何输入能把停留时长缩短').toBe('waiting')
    await expect(loaderRoot(page)).toHaveCount(1)

    await page.keyboard.press('Escape')
    // Esc 之后退场动画 300 ms：299 ms 时过渡屏还在，300 ms 时回到选歌页。
    await advanceLoaderClock(page, 299)
    await expect(loaderRoot(page)).toHaveCount(1)
    await advanceLoaderClock(page, 1)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await expect(loaderRoot(page)).toHaveCount(0)
    await expect(page.getByTestId('gameplay')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  // 拔线：`handleKeydown` 里删掉 `if (overlayOpen) return` → 设置浮层打开时 Esc 同时退出过渡屏，红；
  // `overlayFocused: overlayOpen` 改成 false → 浮层打开时 2300 照样去抖，红。
  test('浮层先吃 Back；浮层打开时不放行', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    expect(await phaseAt(page, 2300), '设置浮层有焦点：过了停留时长也不去抖').toBe('waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')

    // 浮层开着时过了 400 ms，过渡屏仍在（没有开始退场，也没回选歌页）。
    await advanceLoaderClock(page, 400)
    await expect(loaderRoot(page)).toHaveCount(1)
    // 第一下 Esc 归浮层（`OsuFocusedOverlayContainer.cs:102-117`：焦点浮层收到 Back 就 Hide()，屏幕收不到这一下）：只关抽屉，过渡屏不动。
    // 32c 第二阶段改成这样：旧断言是「设置开着时 Esc 不关设置」，那是整页设置的行为。
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await expect(loaderRoot(page)).toHaveCount(1)
    await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
    // 第二下 Esc 才轮到过渡屏。
    await page.keyboard.press('Escape')
    await advanceLoaderClock(page, 300)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    expect(errors).toEqual([])
  })

  // 拔线：`PlayerLoader` 的 `replay` 豁免（`windowActiveRequired = !replay`）改成 `true` → 失焦时回放入口 2300 不去抖，红；
  // 回放入口也渲染页脚与 `loader-back` → 那条断言红。
  test('回放入口：同一个过渡屏，没有返回钮，不要求窗口激活', async ({ page }) => {
    const { errors } = await setup(page)
    await seedReplayScore(page, [])
    await reloadAndSelectFirst(page)
    await startReplayFromRanking(page)

    const loader = loaderRoot(page)
    await expect(loader).toBeVisible({ timeout: 15_000 })
    await expect(loader).toHaveAttribute('data-loader-entry', 'replay')
    await expect(page.getByTestId('loader-back')).toHaveCount(0)
    await expect(page.getByTestId('loader-footer'), '重看没有页脚（`ReplayPlayerLoader` 不覆盖 `ShowFooter`）').toHaveCount(0)
    await advanceToAssembled(page)
    await setForcedFocus(page, false)
    expect(await phaseAt(page, 1800), '回放入口：失焦也照常去抖（官方 ReplayPlayerLoader.cs:21）').toBe('debouncing')
    expect(await phaseAt(page, 2300)).toBe('released')
    expect(errors).toEqual([])
  })

  // 42 第二段（票面「追加（2026-09-13）」的回归检查）：重看入口也要出癫痫卡，停留后自动放行，不阻断游玩。
  // 拔线：`buildCards` 只在实况分支接卡 → 重看的卡片不显示，红；停留时长不计卡片数 → 2299 已经 debouncing，红。
  test('回放入口：含闪烁标记的谱面同样出现癫痫卡（2299 等待 / 2300 去抖 / 2799 去抖 / 2800 放行），不阻断游玩', async ({ page }) => {
    const { errors } = await setup(page, { epilepsy: true })
    await seedReplayScore(page, [])
    await reloadAndSelectFirst(page)
    await startReplayFromRanking(page)

    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-entry', 'replay')
    await advanceToAssembled(page)
    const card = page.getByTestId('loader-card-epilepsy')
    await expect(card).toBeVisible()
    await expect(card).toContainText('该谱面含有快速闪烁的画面')
    expect(await phaseAt(page, 1800), '重看：有一张卡时 1800 还不到首次检查').toBe('waiting')
    expect(await phaseAt(page, 2299)).toBe('waiting')
    expect(await phaseAt(page, 2300)).toBe('debouncing')
    expect(await phaseAt(page, 2799)).toBe('debouncing')
    expect(await phaseAt(page, 2800)).toBe('released')
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 22g（D211）：自动游玩入口 = 选歌页 Ctrl+Enter（官方 `SoloSongSelect.cs:97-127` 先把 Autoplay 追加进 mods 再进入），过渡屏照常出现：
  // 仍是实况入口（官方走普通 `PlayerLoader`），mods 里带 AT，癫痫卡与停留 / 放行时刻同实况（要求窗口激活，不走回放入口的豁免）。
  // 拔线：`SongSelect.start` 不把 AT 追加进开局的 mods -> `loader-mod-at` 不在，红；`App.beginPlay` 不据 mods 里的 AT 推出 autoplay -> 游玩屏不是观看局，红。
  test('自动游玩入口（Ctrl+Enter）：过渡屏照常出现，带 AT 与癫痫卡，2299 等待 / 2300 去抖 / 2799 去抖 / 2800 放行，进入 autoplay', async ({ page }) => {
    const { errors } = await setup(page, { epilepsy: true })
    await page.keyboard.press('Control+Enter')

    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-entry', 'live')
    await expect(page.getByTestId('loader-mod-at')).toBeVisible()
    await advanceToAssembled(page)
    await expect(page.getByTestId('loader-card-epilepsy')).toBeVisible()
    expect(await phaseAt(page, 1800), '有一张卡时 1800 还不到首次检查').toBe('waiting')
    expect(await phaseAt(page, 2299)).toBe('waiting')
    expect(await phaseAt(page, 2300)).toBe('debouncing')
    expect(await phaseAt(page, 2799)).toBe('debouncing')
    expect(await phaseAt(page, 2800)).toBe('released')
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('watch-overlay'), 'autoplay 是观看局：有回放面板').toHaveCount(1)
    expect(errors).toEqual([])
  })
})

test.describe('16b 过渡屏：mods 下的星级与 mod 标签', () => {
  // 拔线：`mods` 传成 `[]` 给星级计算 → 星级等于无 mod，红。
  test('HR：mod 标签；星级 = 难度计算器在 HR 下的值', async ({ page }) => {
    const { fixture, errors } = await setup(page)
    await chooseMods(page, ['HR'])
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })

    await expect(page.getByTestId('loader-mod-hr')).toBeVisible()
    const expected = await expectedDisplay(fixture, ['HR'])
    const unmodded = await expectedDisplay(fixture, [])
    expect(expected.stars, '夹具的星级要能区分 HR 与无 mod，否则这条断言没有判别力').not.toBe(unmodded.stars)
    await expect(page.getByTestId('loader-stars-value')).toHaveText(expected.stars, { timeout: 20_000 })
    expect(errors).toEqual([])
  })

  test('DT：mod 标签；星级 = DT 下的值', async ({ page }) => {
    const { fixture, errors } = await setup(page)
    await chooseMods(page, ['DT'])
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })

    await expect(page.getByTestId('loader-mod-dt')).toBeVisible()
    const expected = await expectedDisplay(fixture, ['DT'])
    const unmodded = await expectedDisplay(fixture, [])
    expect(expected.stars).not.toBe(unmodded.stars)
    await expect(page.getByTestId('loader-stars-value')).toHaveText(expected.stars, { timeout: 20_000 })
    expect(errors).toEqual([])
  })
})

test.describe('16b 过渡屏：重开经过过渡屏（16d 改写：原验收 7「重开不出现过渡屏」作废）', () => {
  // 官方 `Player.Restart` 先出栈、退回 `PlayerLoader`，由它新建一个 `Player`（`Player.cs:769-784`、`PlayerLoader.cs:393-409`）。
  // 16d 前这里断言「重开期间过渡屏从未出现」——那是原地重建的旧行为，已按票面作废；本条改写成新行为（数值与分支细节在 `16d-restart-loader.spec.ts`）。
  // 拔线：`App.restartPlay` 不换 `loaderEpoch`、不挂新过渡屏（原地重建）→ `player-loader` 可见那一条红；游玩屏不换实例 → 「新游玩屏是新建的节点」红。
  test('游玩中暂停 → 重试：回到过渡屏（重开），旧游玩屏卸载、新挂一个，放行后回到 playing', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)
    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await advanceLoaderClock(page, 1200) // 进场动画（750 ms）走完，HUD 与按钮都可点
    await expect(loaderRoot(page)).toHaveCount(0)

    await page.evaluate(() => {
      ;(window as unknown as { __oldGameplay: Element | null }).__oldGameplay = document.querySelector('[data-testid="gameplay"]')
    })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-restart').click()

    // 回到过渡屏（普通重开）。零点是点击的这一刻；不再等 1800 ms 的停留时长（官方 `:387` 的首次检查只排一次，重开之后每帧都在检查）。
    await expect(loaderRoot(page)).toBeVisible()
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await setLoaderElapsed(page, 650) // 内容缩放走完，才挂新的游玩屏
    // 旧的那个先停在最后一帧 250 ms 再卸载（官方旧 `Player` 的 `FadeOut(250)`），之后新挂的是另一个节点。
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="gameplay"]')
        return el !== null && el !== (window as unknown as { __oldGameplay: Element | null }).__oldGameplay
      },
      undefined,
      { timeout: 15_000 },
    )
    await expect(page.getByTestId('gameplay')).toHaveCount(1)
    await waitForAssembled(page)
    await expect(page.getByTestId('gameplay')).not.toHaveAttribute('data-play-state', 'playing')
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    await advanceLoaderClock(page, 500) // 去抖 500 ms 走满
    await waitForGameplayPlaying(page)
    await advanceLoaderClock(page, 400) // 退场 300 ms 走完
    await expect(loaderRoot(page)).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

test.describe('121 过渡屏：撤层淡出与标题字重（DPR 2 截图）', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1280, height: 720 } })

  // 121（C-09 / C-10）。拔线：撤层时透明度直接写 0（改前的做法）→ 撤后 50 ms 读到 0，红；标题写回 700 → 字重那一条红。
  test('121：「加载已暂停」撤掉时从当前透明度 500 ms OutQuint 淡出（BeatmapMetadataDisplay.cs:76-77）；谱面标题是常规体（:116-123）', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await advanceToAssembled(page)
    const fontWeight = (testid: string) => page.getByTestId(testid).evaluate((el) => getComputedStyle(el).fontWeight)
    // 字重用 soft 断言：改前的实现上两处红都看得到（字重红了也接着量撤层淡出）。
    expect.soft(await fontWeight('loader-title'), 'C-10：标题没指定字重（官方缺省 Medium，Torus 落到 Regular）').toBe('400')
    expect.soft(await fontWeight('loader-artist'), '艺术家一行同为常规体').toBe('400')

    const blockedAlpha = () => page.getByTestId('loader-blocked-layer').evaluate((el) => Number(getComputedStyle(el).opacity))
    // 时钟停在 700（已装配）：失焦的下一帧起被挡；500 ms 后 300 ms 淡入，700 + 800 时正好到 1。首次放行检查在 1800，撤层后的样本都在它之前。
    await setForcedFocus(page, false)
    await setLoaderElapsed(page, 700)
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')
    await setLoaderElapsed(page, 1500)
    expect(await blockedAlpha(), '被挡 800 ms：淡入走完').toBeCloseTo(1, 3)
    await setForcedFocus(page, true)
    await setLoaderElapsed(page, 1500) // 时钟不动，这一帧撤层，撤层时刻 = 1500
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'false')
    const outQuint = (t: number): number => 1 - Math.pow(1 - t, 5)
    const curve: { since: number; alpha: number; expected: number }[] = []
    for (const since of [0, 50, 100, 200, 300, 450]) {
      await setLoaderElapsed(page, 1500 + since)
      curve.push({ since, alpha: await blockedAlpha(), expected: 1 - outQuint(since / 500) })
    }
    for (const p of curve) expect(Math.abs(p.alpha - p.expected), `撤层后 ${p.since} ms：${JSON.stringify(curve)}`).toBeLessThan(0.002)
    // 改后截图（DPR 2，元件级）：谱面信息一栏，三档视口。时钟停着，过渡屏不会放行。
    const art = process.env.OW_ARTIFACT_DIR
    if (art) {
      mkdirSync(art, { recursive: true })
      for (const viewport of [
        { width: 1280, height: 720 },
        { width: 1920, height: 1080 },
        { width: 1024, height: 768 },
      ]) {
        await page.setViewportSize(viewport)
        await setLoaderElapsed(page, 1950)
        await page.getByTestId('loader-title').locator('xpath=..').screenshot({ path: join(art, `121-c10-metadata-${viewport.width}x${viewport.height}.png`) })
      }
    }
    expect(errors).toEqual([])
  })
})
