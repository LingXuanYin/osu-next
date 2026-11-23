// 16d：重开经过过渡屏、按住 `quickRetry` / `quickExit`（端到端）。
//
// 官方出处（`pinned-b11b274d`）：`Player.cs:769-784`（`Restart`：先出栈、退回 `PlayerLoader`，每次新建一局）、`PlayerLoader.cs:393-409`（`OnResuming`：重开音效、
// `contentIn`）、`:549-611`（`prepareForRestart`、快速重开的黑层 / 内容 500 ms 后淡入 / 返回钮先藏）、`:702-734`（去抖，快速重开且内容还没出现时为 0）、
// `HoldToConfirmContainer.cs`（按住确认）、`HoldToConfirmOverlay.cs:54-61`（黑层 alpha = 进度，音量乘 `1 − 进度`）、`UIHoldActivationDelay`（缺省 200，0–500）。
//
// 时钟：过渡屏的毫秒用手动时钟（`tests/helpers/loader16b.ts`），按住确认的进度用真实时钟（`performance.now()`，与过渡屏时钟无关）。装配（读谱、解码、建渲染器）是真实耗时。
//
// 每条用例头注释写「拔线」：接线之前（或拔掉那根线之后）这条用例必须变红。16d 按 CLAUDE.md「计划与流程」由单测接缝上的先红后绿满足（证据 `.tmp/16d-evidence/`），
// 不另建变异副本；只有端到端才能证明的接线（App / PlayerLoader / Gameplay / Results 之间的挂接）在返回报告里标「未取得先红」。

import { expect, test, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { failerOsz, silentWav } from './helpers/failFixtures'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { clickEmptySpotOnce, saveFailureWatchAndGoToResults } from './helpers/saveFailed21b'
import { readSkipCount, readSkipOverlay } from './helpers/skipIntroFixtures'
import { installRestartSoundProbe, noteUntaggedShortStarts, restartSoundCount } from './helpers/restartSoundProbe'
import { expectToolbarHidden } from './helpers/toolbarHidden'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  installFocusStub,
  installLoaderClock,
  installTrackProbe,
  loaderElapsed,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  readTrackProbe,
  reloadAndSelectFirst,
  seedReplayScore,
  setLoaderElapsed,
  startFromSelect,
  startReplayFromRanking,
  waitForAssembled,
  type LoaderFixture,
} from './helpers/loader16b'

test.setTimeout(150_000)

// ---------------------------------------------------------------------------------------------
// 页内探针（测试侧；产品代码一个字节都不为它们改）
// ---------------------------------------------------------------------------------------------

interface ProbeWindow {
  /** 直接接到 `AudioContext.destination` 的增益节点：[0] 是总音量节点，[1] 是按住确认的压低节点（首次压低才建）。 */
  __ow16dFeeders?: GainNode[]
  __ow16dHold?: Array<{ t: number; alpha: number; requested: number; gain: number }>
  __ow16dHoldRaf?: number
  __ow16dKeyAt?: number | null
  __ow16dLoaderAt?: number | null
  __ow16dLoaders?: string[]
  __owSetForcedFocus?: (v: boolean) => void
}

/** `page.addInitScript(installProbes16d)`。会被序列化进浏览器，**不能引用外部标识符**。 */
function installProbes16d(): void {
  const w = window as unknown as ProbeWindow
  w.__ow16dFeeders = []
  // 记下每个增益参数最近一次被产品要求的值：`AudioParam.value` 读到的是音频线程已经应用的值，比主线程的要求落后一个设备缓冲（慢机器、Linux 上十几毫秒），
  // 逐帧拿它去比黑层不透明度，比的是音频后端的延迟，不是产品。所以「要求的值」与黑层同帧比，「应用的值」只在平台期比。
  const originalSetValueAtTime = AudioParam.prototype.setValueAtTime
  AudioParam.prototype.setValueAtTime = function (this: AudioParam, value: number, startTime: number): AudioParam {
    ;(this as unknown as { __ow16dRequested?: number }).__ow16dRequested = value
    return originalSetValueAtTime.call(this, value, startTime)
  }
  const originalConnect = AudioNode.prototype.connect as unknown as (this: AudioNode, ...args: unknown[]) => unknown
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]): unknown {
    if (this instanceof GainNode && args[0] instanceof AudioDestinationNode) w.__ow16dFeeders!.push(this)
    return originalConnect.apply(this, args)
  } as unknown as typeof AudioNode.prototype.connect
}

/** 压低节点的增益（还没建过 = 1）：音频线程已经应用的值，落后产品的要求一个设备缓冲，要读「撤掉后回到 1」这类终态时用 `expect.poll` 等它。 */
async function readDimGain(page: Page): Promise<number> {
  return page.evaluate(() => {
    const f = (window as unknown as ProbeWindow).__ow16dFeeders ?? []
    return f.length >= 2 ? f[f.length - 1]!.gain.value : 1
  })
}

interface HoldSample {
  t: number
  alpha: number
  /** 产品最近一次要求的压低增益（`setHoldDim` → `setValueAtTime` 的值；还没建过 = 1）。与黑层不透明度同帧读。 */
  requested: number
  /** 音频线程已经应用的增益（`AudioParam.value`）。 */
  gain: number
}

/** 逐帧记下按住黑层的不透明度与压低节点的增益（要求的值与已应用的值）。 */
async function startHoldSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    w.__ow16dHold = []
    const loop = (): void => {
      const el = document.querySelector('[data-testid="hold-overlay"]')
      const alpha = el ? Number(el.getAttribute('data-hold-alpha')) : 0
      const f = w.__ow16dFeeders ?? []
      const param = f.length >= 2 ? f[f.length - 1]!.gain : null
      const requested = param ? ((param as unknown as { __ow16dRequested?: number }).__ow16dRequested ?? 1) : 1
      const gain = param ? param.value : 1
      w.__ow16dHold!.push({ t: performance.now(), alpha, requested, gain })
      w.__ow16dHoldRaf = requestAnimationFrame(loop)
    }
    loop()
  })
}

async function stopHoldSampler(page: Page): Promise<HoldSample[]> {
  return page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    if (w.__ow16dHoldRaf !== undefined) cancelAnimationFrame(w.__ow16dHoldRaf)
    return [...(w.__ow16dHold ?? [])]
  })
}

/** 记下 `Backquote` 按下的时刻与过渡屏出现的时刻（页内 `performance.now()`），用来量「按住多久触发」。 */
async function armFireTimer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    w.__ow16dKeyAt = null
    w.__ow16dLoaderAt = null
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'Backquote' && w.__ow16dKeyAt === null) w.__ow16dKeyAt = performance.now()
      },
      true,
    )
    new MutationObserver(() => {
      if (w.__ow16dLoaderAt === null && document.querySelector('[data-testid="player-loader"]')) w.__ow16dLoaderAt = performance.now()
    }).observe(document.body, { childList: true, subtree: true })
  })
}

async function readFireDelay(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    if (w.__ow16dKeyAt == null || w.__ow16dLoaderAt == null) return -1
    return w.__ow16dLoaderAt - w.__ow16dKeyAt
  })
}

/** 记下过渡屏出现过的「入口/重开」组合（`live/none`、`live/normal`、`live/quick`、`replay/quick`…），快进时钟下过渡屏只亮一两帧，轮询属性会漏。 */
async function watchLoaders(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    w.__ow16dLoaders = []
    const scan = (): void => {
      const el = document.querySelector('[data-testid="player-loader"]')
      if (!el) return
      const key = `${el.getAttribute('data-loader-entry')}/${el.getAttribute('data-loader-restart')}`
      if (!w.__ow16dLoaders!.includes(key)) w.__ow16dLoaders!.push(key)
    }
    scan()
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-loader-entry', 'data-loader-restart'] })
  })
}

async function seenLoaders(page: Page): Promise<string[]> {
  return page.evaluate(() => [...((window as unknown as ProbeWindow).__ow16dLoaders ?? [])])
}

/** 只改 `document.hasFocus()` 的读数、不发 blur / focus 事件：过渡屏要求窗口激活（实况入口），游玩屏不受影响。 */
async function forceFocus(page: Page, focused: boolean): Promise<void> {
  await page.evaluate((v) => (window as unknown as ProbeWindow).__owSetForcedFocus!(v), focused)
}

async function readLoaderVar(page: Page, name: string): Promise<number> {
  return loaderRoot(page).evaluate((el, n) => {
    const raw = el.style.getPropertyValue(n)
    return raw === '' ? Number.NaN : Number(raw) // 还没写过 = NaN，不能和「写过 0」混
  }, name)
}

/** 把当前的游玩屏节点存起来，之后用来判断「是不是新建的」。 */
async function rememberGameplayNode(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __ow16dOldGameplay?: Element | null }).__ow16dOldGameplay = document.querySelector('[data-testid="gameplay"]')
  })
}

/** 等到页面上的游玩屏是另一个节点（旧的停 250 ms 再卸载，新的在过渡屏进场缩放走完之后才挂）。 */
async function waitForNewGameplayNode(page: Page, timeoutMs = 20_000): Promise<void> {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="gameplay"]')
      return el !== null && el !== (window as unknown as { __ow16dOldGameplay?: Element | null }).__ow16dOldGameplay
    },
    undefined,
    { timeout: timeoutMs },
  )
}

// ---------------------------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------------------------

interface Setup {
  errors: string[]
}

/** 手动时钟 + 焦点桩 + 音轨探针 + 本文件的探针，导入夹具（唯一一首被自动选中）。 */
async function setup(page: Page, overrides: Partial<LoaderFixture> = {}): Promise<Setup> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await page.addInitScript(installTrackProbe)
  await page.addInitScript(installProbes16d)
  await installRestartSoundProbe(page)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz({ ...DEFAULT_FIXTURE, ...overrides }))
  return { errors }
}

/** 从选歌页点开始，手动时钟走完首次进场，等到 playing，过渡屏卸载。 */
async function reachPlaying(page: Page, pushDelayMs = 1800): Promise<void> {
  await startFromSelect(page)
  await advanceToAssembled(page)
  await advanceToRelease(page, pushDelayMs)
  await waitForGameplayPlaying(page)
  await advanceLoaderClock(page, 1200) // 进场动画（750 ms）与退场（300 ms）走完
  await expect(loaderRoot(page)).toHaveCount(0)
}

async function pressBackquote(page: Page): Promise<void> {
  await page.keyboard.down('Backquote')
}

async function releaseBackquote(page: Page): Promise<void> {
  await page.keyboard.up('Backquote')
}

// ---------------------------------------------------------------------------------------------
// 普通重开：暂停菜单与失败菜单的「重试」、失败即重开
// ---------------------------------------------------------------------------------------------

test.describe('16d 普通重开经过过渡屏', () => {
  // 拔线：`App.restartPlay` 不挂新过渡屏（原地重建）→ 「过渡屏出现」红；不换 `Gameplay` 实例 → 「新节点」红；过渡屏里去掉重开分支（`restarted` 恒为假）→ 1800 ms 的停留又回来，
  // 「装配完成就进入去抖」红；去抖不是 500 → 1149 / 1150 的边界红；`PlayerLoader` 不播重开音效 → 计数红；`restartToolbarHidden` 不置 → 工具栏断言红。
  test('暂停菜单「重试」：回到过渡屏（普通重开），不等 1800 ms，500 ms 去抖放行；新建一局从头起播；重开音效响一次；工具栏隐藏（首次进入时显示）', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'none')
    await expect(page.getByTestId('toolbar'), '从选歌页第一次进过渡屏：工具栏照常显示').toBeVisible()
    expect(await restartSoundCount(page), '首次进场不放重开音效').toBe(0)
    await advanceToAssembled(page)
    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await advanceLoaderClock(page, 1200)
    await expect(loaderRoot(page)).toHaveCount(0)
    const firstRunStart = await page.evaluate(() => (window as unknown as { __owGameplayStartTimeMs?: number }).__owGameplayStartTimeMs ?? null)
    expect(firstRunStart, '第一局记下了起播时刻').not.toBeNull()

    await rememberGameplayNode(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    const clickedAt = await page.evaluate(() => performance.now())
    await page.getByTestId('pause-restart').click()

    // 回到过渡屏（普通重开）；零点是这一刻，页面上的暂停菜单、工具栏都没了。
    await expect(loaderRoot(page)).toBeVisible()
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-entry', 'live')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await expectToolbarHidden(page, '重开回到过渡屏：工具栏隐藏（官方 `prepareForRestart` 置 `hideOverlays`）')
    expect(await loaderElapsed(page)).toBe(0)
    await expect.poll(() => restartSoundCount(page), { message: '重开音效在重开那一刻响一次（玩家皮肤没有 pause-retry-click，用合成兜底）' }).toBe(1)

    // 旧的一局停在最后一帧 250 ms 再卸载；新的一局要等内容缩放走完（650 ms，官方 `:616-620`）才挂。
    await setLoaderElapsed(page, 649)
    await expect(page.getByTestId('gameplay'), '649 ms：旧的已卸载（250 ms 后）、新的还没挂').toHaveCount(0, { timeout: 5_000 })
    await setLoaderElapsed(page, 650)
    await waitForNewGameplayNode(page)
    await waitForAssembled(page)
    await expect(page.getByTestId('gameplay')).not.toHaveAttribute('data-play-state', 'playing')

    // 重开不再等停留时长（官方 `:387` 的首次检查只排一次，之后每帧都在检查）：装配完成、就绪，立刻进入去抖；去抖仍是 500 ms。
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    expect(await loaderElapsed(page), '时钟没有推到 1800').toBe(650)
    await setLoaderElapsed(page, 1149)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    await setLoaderElapsed(page, 1150)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'released')
    await waitForGameplayPlaying(page)
    await advanceLoaderClock(page, 400)
    await expect(loaderRoot(page)).toHaveCount(0)

    // 新一局从头起播：起播时刻与第一局相同；旧一局的主音轨停了、新一局的起了，任何时刻最多一路。
    expect(await page.evaluate(() => (window as unknown as { __owGameplayStartTimeMs?: number }).__owGameplayStartTimeMs ?? null), '新一局的起播时刻与第一局相同（从头起播）').toBe(firstRunStart)
    const probe = await readTrackProbe(page)
    const events = probe.events.filter((e) => e.at >= clickedAt && (e.type === 'track-start' || e.type === 'track-stop'))
    expect(events.map((e) => e.type), '点重开之后：新一局起播了一路主音轨').toContain('track-start')
    expect(probe.max, '整个过程同时在响的音轨不超过 1 路').toBeLessThanOrEqual(1)
    expect(await restartSoundCount(page), '本次重开只响一次重开音效').toBe(1)
    await noteUntaggedShortStarts(page, test.info())

    // 普通重开不自动跳前奏（只有快速重开才跳）：夹具的第一个物件在 20 s，等一会儿，计数仍是 0、时钟在开头。
    await page.waitForTimeout(1500)
    expect(await readSkipCount(page), '普通重开不自动跳前奏').toBe(0)
    expect((await readSkipOverlay(page))!.clockTimeMs!, '时钟还在前奏里').toBeLessThan(10_000)
    expect(errors).toEqual([])
  })

  // 329 先红：普通重开时旧的一局停在 restarting，250 ms 后卸载；新的一局要等手动时钟走到 650 ms（过渡屏内容走完）才挂，这中间屏上没有游玩屏。
  // 旧的辅助函数把旧节点记成「挂载过」，一卸载就判成「出现过又消失」。要在旧节点还在时就开始等，才会撞上这段空档。
  test('普通重开：旧的一局还在时就开始等 waitForGameplayPlaying，旧节点卸载、新的一局未挂的空档里不判失败，等到新的一局 playing', async ({ page }) => {
    await setup(page)
    await reachPlaying(page)

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-restart').click()
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'restarting')
    const playing = waitForGameplayPlaying(page).then(() => null, (err: unknown) => err)

    await expect(page.getByTestId('gameplay'), '旧的一局已卸载，新的一局还没挂（手动时钟停在 0 ms）').toHaveCount(0, { timeout: 5_000 })
    await setLoaderElapsed(page, 650)
    await waitForAssembled(page)
    await setLoaderElapsed(page, 1149)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    await setLoaderElapsed(page, 1150)
    expect(await playing, '旧节点卸载的空档不是失败：新的一局 playing 时辅助函数正常返回').toBeNull()
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
  })

  // 拔线：同上（`idleCarryMs` 不传给新过渡屏 / `onRelease` 不带最后一次交互时刻）→ 重开后的闲置计时从进场归零：悬停提示卡时不闲置、不就绪，「去抖」那一条红。
  test('闲置计时跨重开沿用：第一次进场之后一直没动过指针，重开后指针停在提示卡上也照样就绪（不是从重开起重新数 1500 ms）', async ({ page }) => {
    const { errors } = await setup(page, { epilepsy: true })
    await startFromSelect(page)
    await advanceToAssembled(page)
    await setLoaderElapsed(page, 1000)
    const box = await page.getByTestId('loader-card-epilepsy').boundingBox()
    if (!box) throw new Error('癫痫卡没有 bounding box')
    await advanceToRelease(page, 2300)
    await waitForGameplayPlaying(page)
    await advanceLoaderClock(page, 1200)
    await expect(loaderRoot(page)).toHaveCount(0)

    // 指针停在重开后提示卡会出现的位置：此时过渡屏已经卸载，它的指针监听不在，这一下不算它的交互。之后到过渡屏放行，指针与键盘都不再动。
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    // 程序发出的点击（不经过指针事件）：不给新过渡屏记任何交互。
    await page.evaluate(() => (document.querySelector('[data-testid="pause-restart"]') as HTMLElement).click())
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
    await setLoaderElapsed(page, 650)
    await waitForAssembled(page)
    await expect
      .poll(() => page.getByTestId('loader-card-epilepsy').evaluate((el) => el.matches(':hover')), { message: '前提：指针确实在提示卡上（否则沿用与否分不出来）', timeout: 5_000 })
      .toBe(true)
    // 沿用：上一个过渡屏的最后一次交互是第一次进场（时钟 0），重开时已经过了 1500 ms，闲置 ⇒ 悬停也算就绪，直接去抖。
    // 不沿用（从重开归零）：650 ms 时只闲置了 650 ms，悬停挡住，停在 waiting、「加载已暂停…」。
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'false')
    expect(errors).toEqual([])
  })

  // 拔线：失败层的「重试」仍原地重建 → 过渡屏没出现（`live/normal` 不在记录里）红；新游玩屏不是新节点 → 红。
  test('失败层「重试」：回到过渡屏（普通重开），新建一局', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
    await watchLoaders(page)
    await rememberGameplayNode(page)

    await page.getByTestId('fail-retry').click()
    await expect(page.getByTestId('fail-menu')).toHaveCount(0)
    await waitForNewGameplayNode(page)
    await waitForGameplayPlaying(page)
    expect(await seenLoaders(page), '重试经过过渡屏，是普通重开').toContain('live/normal')
    expect(errors).toEqual([])
  })

  // 拔线：`restartOnFail` 不接 `quickRestartRun` 的快速分支（改成普通）→ 记录里是 `live/normal`、没有 `live/quick`，红；失败层出现了 → 红。
  test('失败即重开（PF）：不出失败层，走快速重开的过渡屏', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-pf').click()
    await expect(page.getByTestId('mod-chip-pf')).toHaveClass(/active/)
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page)
    await watchLoaders(page)
    // 一个都不点：第一个圆 miss（非最高判定）⇒ PF 失败 ⇒ 失败即重开。
    await expect.poll(async () => (await seenLoaders(page)).includes('live/quick'), { timeout: 30_000, message: '失败即重开应走快速重开的过渡屏' }).toBe(true)
    await expect(page.getByTestId('fail-menu'), '失败即重开不出失败层').toHaveCount(0)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 按住 quickRetry / quickExit（游玩屏）
// ---------------------------------------------------------------------------------------------

test.describe('16d 按住 quickRetry / quickExit（游玩屏）', () => {
  // 拔线：黑层不写进度（`holdOverlayAlpha` 恒 0）→ 峰值红；`setHoldDim` 不接 → 增益断言红；`holdToConfirm` 的松开不先停 200 ms → 「峰值停住」红；
  // 激活时长被写成 50 → 60 ms 的轻按就触发，「没有过渡屏」红。
  test('按住不足激活时长就松开：黑层随进度升起、音量同乘 (1 − 进度) 压低；松开后先停住约 200 ms 再回落；不触发重开', async ({ page }) => {
    const { errors } = await setup(page)
    await reachPlaying(page)
    await startHoldSampler(page)
    await pressBackquote(page)
    await page.waitForTimeout(60)
    await releaseBackquote(page)
    await page.waitForTimeout(900) // 停住 200 + 回落 200 + 余量
    const samples = await stopHoldSampler(page)

    await expect(loaderRoot(page), '轻按不触发').toHaveCount(0)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
    const peak = Math.max(...samples.map((s) => s.alpha))
    expect(peak, '黑层升起过').toBeGreaterThan(0.1)
    expect(peak, '没有走满').toBeLessThan(1)
    // 留一条读数：已应用的增益落后要求的值多少（只看本机音频后端的延迟，不参与判定）。
    test.info().annotations.push({ type: 'applied-gain-lag-max', description: Math.max(...samples.map((s) => Math.abs(s.gain - s.requested))).toFixed(3) })
    // 产品要求的音量乘数与黑层不透明度是同一帧里同一次变化写出来的，所以每一帧都相等（黑层属性只有 3 位小数，容差 0.001）。
    for (const s of samples) expect(Math.abs(s.requested - (1 - s.alpha)), `音量乘数 = 1 − 黑层不透明度（t=${s.t.toFixed(0)}：alpha ${s.alpha}，要求 ${s.requested}）`).toBeLessThanOrEqual(0.001)
    const atPeak = samples.filter((s) => s.alpha >= peak - 0.02)
    expect(atPeak.length, '松开后先停住约 200 ms：峰值附近至少有几帧').toBeGreaterThanOrEqual(3)
    // 音频线程真的应用了这个值：平台期（黑层停在峰值不动）的后半段，已应用的增益 = 1 − 峰值。升降途中不比，那时音频线程的读数落后一个设备缓冲。
    const plateau = samples.filter((s) => Math.abs(s.alpha - peak) <= 0.001)
    const settled = plateau.filter((s) => s.t >= plateau[0]!.t + 120)
    expect(settled.length, '平台期后半段至少有一帧').toBeGreaterThanOrEqual(1)
    for (const s of settled) expect(Math.abs(s.gain - (1 - peak)), `平台期的已应用增益 = 1 − 峰值（t=${s.t.toFixed(0)}：增益 ${s.gain}，峰值 ${peak}）`).toBeLessThanOrEqual(0.001)
    expect(samples.at(-1)!.alpha, '回落到 0').toBe(0)
    await expect.poll(() => readDimGain(page), { message: '压低撤掉，音量回到 1' }).toBe(1)
    expect(errors).toEqual([])
  })

  // 拔线：`Gameplay` 不挂按住监听 → 一直没有过渡屏，红；触发后不走 `quickRestartRun`（走普通重开）→ `data-loader-restart` 是 normal，红；过渡屏的快速分支黑层 / 页脚 / 内容淡入
  // 任一条不接 → 对应的读数红；快速重开仍等 650 ms → 「时钟没动就装配好了」红；自动跳前奏不接（`automaticSkipIntro` 不传）→ 计数红；`handOffRestart` 不停声 → 「旧的先停」红。
  test('按住 quickRetry 到点：快速重开——黑层、卡片不出现、内容 500 ms 后淡入、返回钮先藏后现、不等 650 ms、自动跳前奏、旧一局先停声', async ({ page }) => {
    const { errors } = await setup(page)
    await reachPlaying(page)
    await rememberGameplayNode(page)
    await armFireTimer(page)
    // 只让过渡屏读到「窗口未激活」（实况入口要求窗口激活），时间线停住，逐点读数。
    await forceFocus(page, false)
    const pressedAt = await page.evaluate(() => performance.now())
    await pressBackquote(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 5_000 })
    await releaseBackquote(page)

    const fireDelay = await readFireDelay(page)
    test.info().annotations.push({ type: 'fire-delay-ms', description: String(Math.round(fireDelay)) })
    expect(fireDelay, '缺省激活时长 200 ms：按下到过渡屏出现的间隔（含一帧与挂载）').toBeGreaterThanOrEqual(190)
    expect(fireDelay).toBeLessThan(600)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'quick')
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-entry', 'live')
    await expectToolbarHidden(page)
    await expect.poll(() => restartSoundCount(page)).toBe(1)
    await noteUntaggedShortStarts(page, test.info())

    // t = 0：全黑、卡片与内容都还没出来、返回钮藏着；新游玩屏立刻装配，不等进场缩放的 650 ms。
    expect(await loaderElapsed(page)).toBe(0)
    expect(await readLoaderVar(page, '--loader-quick-black-alpha')).toBe(1)
    expect(await readLoaderVar(page, '--loader-content-alpha')).toBe(0)
    expect(await readLoaderVar(page, '--loader-card-alpha')).toBe(0)
    await expect(page.getByTestId('loader-footer'), '返回钮先藏').toHaveCount(0)
    await waitForNewGameplayNode(page)
    await waitForAssembled(page)
    expect(await loaderElapsed(page), '时钟一毫秒没动，新一局已经装配完成').toBe(0)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'waiting')
    await expect(loaderRoot(page)).toHaveAttribute('data-blocked', 'true')

    // 500 ms：返回钮出现；黑层 `Delay(50)` 后 5000 ms OutQuint 淡出，500 ms 时 = (1 − 450/5000)^5；内容 `Delay(500).FadeInFromZero(500, OutQuint)`。
    await setLoaderElapsed(page, 499)
    await expect(page.getByTestId('loader-footer')).toHaveCount(0)
    await setLoaderElapsed(page, 500)
    await expect(page.getByTestId('loader-footer'), '500 ms 后返回钮恢复').toHaveCount(1)
    expect(await readLoaderVar(page, '--loader-quick-black-alpha')).toBeCloseTo(0.6240, 2)
    expect(await readLoaderVar(page, '--loader-content-alpha')).toBe(0)
    await setLoaderElapsed(page, 750)
    expect(await readLoaderVar(page, '--loader-content-alpha'), '750 ms：内容淡入走了一半，OutQuint = 1 − 0.5^5').toBeCloseTo(0.96875, 2)
    expect(await readLoaderVar(page, '--loader-card-alpha'), '快速重开提示卡不回来').toBe(0)

    // 窗口恢复：内容已经出现（alpha > 0），去抖是 500 ms，不是 0。
    await forceFocus(page, true)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    await setLoaderElapsed(page, 1249)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
    await setLoaderElapsed(page, 1250)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'released')
    await waitForGameplayPlaying(page)

    // 快速重开自动跳前奏（官方 `Player` 的 `automaticallySkipIntro`）：不按任何键，计数变 1，时钟落到前奏末尾（夹具第一个物件在 20 s）。
    await expect.poll(() => readSkipCount(page), { timeout: 15_000, message: '快速重开自动跳过前奏' }).toBe(1)
    expect((await readSkipOverlay(page))!.clockTimeMs!, '跳到了前奏末尾').toBeGreaterThan(15_000)

    // 声音：旧一局先停，新一局后起，任何时刻最多一路。
    const probe = await readTrackProbe(page)
    const events = probe.events.filter((e) => e.at >= pressedAt && (e.type === 'track-start' || e.type === 'track-stop'))
    const firstStop = events.findIndex((e) => e.type === 'track-stop')
    const firstStart = events.findIndex((e) => e.type === 'track-start')
    expect(firstStop, '旧一局的主音轨被停掉').toBeGreaterThanOrEqual(0)
    expect(firstStart, '新一局起播').toBeGreaterThanOrEqual(0)
    expect(firstStop, '旧的先停、新的后起').toBeLessThan(firstStart)
    expect(probe.max, '同时在响的音轨不超过 1 路').toBeLessThanOrEqual(1)
    await expect.poll(() => readDimGain(page), { message: '重开之后音量压低撤掉（旧一局的按住状态随它卸载）' }).toBe(1)
    expect(errors).toEqual([])
  })

  // 拔线：快速重开的去抖不看内容 alpha（恒 500）→ 时钟不动就放行那条红。
  test('快速重开：内容还没淡入（alpha 0）时去抖为 0，装配完成就放行——时钟一毫秒不动', async ({ page }) => {
    const { errors } = await setup(page)
    await reachPlaying(page)
    await pressBackquote(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 5_000 })
    await releaseBackquote(page)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'quick')
    await waitForAssembled(page)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'released')
    expect(await loaderElapsed(page), '时钟没动').toBe(0)
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：状态机在暂停态不接 `restart` 事件 → 暂停菜单开着时按住没反应，红；触发后暂停菜单不收 → 红。
  test('暂停菜单开着时按住 quickRetry：快速重开；在快速重开的过渡屏上 Esc 回选歌页，工具栏回来', async ({ page }) => {
    const { errors } = await setup(page)
    await reachPlaying(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    // 49f：同一游玩会话里重开复用解码好的音轨，新一局几乎立刻装配完成，快速重开的过渡屏（去抖为 0）装配完就放行；窗口激活的闸一直开着时，
    // 下面的 Esc 可能落在放行之后的游玩屏上（那是暂停），不是过渡屏。和上一条一样只让过渡屏读到「窗口未激活」，过渡屏就停在等待上，Esc 才确定落在它身上。
    await forceFocus(page, false)
    await pressBackquote(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 5_000 })
    await releaseBackquote(page)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'quick')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await expectToolbarHidden(page)

    await page.keyboard.press('Escape')
    await advanceLoaderClock(page, 400) // 过渡屏退场走完
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('toolbar'), '离开游玩屏：工具栏恢复').toBeVisible()
    expect(errors).toEqual([])
  })

  // 拔线：`quickExit` 接成重开 → 记录里出现过渡屏，红；不接 → 一直在游玩屏，红。
  test('按住 quickExit（Ctrl + `）到点：回到选歌页，不开新的一局', async ({ page }) => {
    const { errors } = await setup(page)
    await reachPlaying(page)
    await watchLoaders(page)
    await startHoldSampler(page)
    await page.keyboard.down('Control')
    await pressBackquote(page)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 10_000 })
    await releaseBackquote(page)
    await page.keyboard.up('Control')
    const samples = await stopHoldSampler(page)
    expect(Math.max(...samples.map((s) => s.alpha)), '按住期间黑层升起过').toBeGreaterThan(0.1)
    expect(await seenLoaders(page), '没有再开过渡屏').toEqual([])
    await expect(page.getByTestId('player-loader')).toHaveCount(0)
    await expect(page.getByTestId('toolbar')).toBeVisible()
    await expect.poll(() => readDimGain(page), { message: '离开游玩屏：音量压低撤掉' }).toBe(1)
    expect(errors).toEqual([])
  })

  // 拔线：driver 的激活时长不读设置（写死 200）→ 设成 500 之后 300 ms 就触发，红；设置项没接到 `store` → 滑块改了不生效，红。
  test('设置里的「按住确认的激活时长」：设成 500 ms，按住 300 ms 还没触发，约 500 ms 触发', async ({ page }) => {
    const { errors } = await setup(page)
    await page.getByTestId('toolbar-settings').click()
    const slider = page.getByTestId('settings-hold-activation-delay')
    await expect(slider).toBeAttached()
    await slider.evaluate((el) => {
      const input = el as HTMLInputElement
      input.value = '500'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await expect(page.getByTestId('settings-hold-activation-delay-value')).toContainText('500 ms')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-hold-activation-delay')).toBeHidden()

    await reachPlaying(page)
    await armFireTimer(page)
    await startHoldSampler(page)
    await pressBackquote(page)
    await page.waitForTimeout(300)
    await expect(loaderRoot(page), '300 ms 还没到 500 ms：不触发').toHaveCount(0)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 3_000 })
    await releaseBackquote(page)
    const fireDelay = await readFireDelay(page)
    test.info().annotations.push({ type: 'fire-delay-ms-500', description: String(Math.round(fireDelay)) })
    expect(fireDelay, '激活时长 500 ms').toBeGreaterThanOrEqual(490)
    expect(fireDelay).toBeLessThan(900)
    const samples = await stopHoldSampler(page)
    const mid = samples.find((s) => s.t >= samples[0]!.t + 250)
    expect(mid!.alpha, '按住 250 ms 时进度约 Out(0.5) = 0.75，黑层已经升起但没满').toBeGreaterThan(0.3)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 结算页按住 quickRetry
// ---------------------------------------------------------------------------------------------

/** HP 0、3 个圆、一个都不点：不会失败，走完进结算页。 */
function passerOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const objects = [1000, 1400, 1800].map((t, i) => `256,192,${t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:16d Passer
TitleUnicode:16d Passer
Artist:16d-agent
ArtistUnicode:16d-agent
Creator:16d-agent
Version:Passer
Tags:
BeatmapID:0
BeatmapSetID:-16

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const zipped = zipSync({ '16d-passer.osu': new TextEncoder().encode(osu), 'audio.wav': silentWav(6) })
  return { name: '16d-passer.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}

test.describe('16d 结算页按住 quickRetry', () => {
  // 拔线：`Results` 不挂按住监听 / `App` 不传 `onQuickRetry` → 按住没反应，没有过渡屏，红；走的是普通重开 → `live/normal`，红。
  test('实况局的结算页：按住 quickRetry 到点，回到快速重开的过渡屏，再开一局；工具栏隐藏', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(passerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('toolbar')).toBeVisible()
    await watchLoaders(page)
    await startHoldSampler(page)

    await pressBackquote(page)
    await expect.poll(async () => (await seenLoaders(page)).includes('live/quick'), { timeout: 10_000, message: '结算页按住 quickRetry 到点：快速重开' }).toBe(true)
    await releaseBackquote(page)
    const samples = await stopHoldSampler(page)
    expect(Math.max(...samples.map((s) => s.alpha)), '按住期间黑层升起过').toBeGreaterThan(0.3)
    await expect(page.getByTestId('results')).toHaveCount(0)
    await waitForGameplayPlaying(page)
    await expectToolbarHidden(page)
    expect(errors).toEqual([])
  })

  // 拔线：`App.beginPlay` 的重开分支不调 `closeSettings()` → 到点重开后设置抽屉还开着，红；不置 `restartToolbarHidden` → 工具栏还在，红。
  // 浮层开着时屏幕热键不响应（`overlayGate.ts`，所以不能「先开抽屉再按」）；可达的路径是：按住途中用鼠标点工具栏开抽屉，按住到点。激活时长先调到 500 ms，留出点击的时间。
  test('按住 quickRetry 途中打开设置抽屉：到点重开后抽屉关闭、工具栏隐藏（官方 `hideOverlays`）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await page.getByTestId('settings-hold-activation-delay').evaluate((el) => {
      const input = el as HTMLInputElement
      input.value = '500'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.getByTestId('osz-file-input').setInputFiles(passerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
    await watchLoaders(page)
    // 118 A-03：结算页出现时工具栏才开始 PopIn（500 ms），点击会等它停稳；按住只有 500 ms，等它停稳再开始按，点击才落在按住途中。
    await revealToolbar(page)

    await pressBackquote(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen'), '前提：按住途中抽屉已经打开').toBeVisible()
    await expect.poll(async () => (await seenLoaders(page)).includes('live/quick'), { timeout: 10_000, message: '按住到点：快速重开' }).toBe(true)
    await releaseBackquote(page)
    await expect(page.getByTestId('settings-screen'), '重开把已打开的浮层关掉').toBeHidden()
    await expectToolbarHidden(page)
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })

  // 拔线：同上（失败回放点「前往结算」进入的结算页也要有 `onQuickRetry`，且走回放分支）→ `replay/quick` 不在记录里，红。
  test('失败回放点「前往结算」进入的结算页：按住 quickRetry 到点，回到快速重开的过渡屏，再看一遍这份失败回放', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page)
    await clickEmptySpotOnce(page) // 录下至少一帧：没有帧的回放永不失败
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
    await saveFailureWatchAndGoToResults(page)
    await watchLoaders(page)

    await pressBackquote(page)
    await expect.poll(async () => (await seenLoaders(page)).includes('replay/quick'), { timeout: 10_000, message: '失败回放的结算页按住 quickRetry：快速重开这份回放' }).toBe(true)
    await releaseBackquote(page)
    await expect(page.getByTestId('results')).toHaveCount(0)
    await expect(page.getByTestId('replay-fail-indicator'), '新一遍回放同样演到失败').toBeVisible({ timeout: 40_000 })
    expect(errors).toEqual([])
  })

  // 拔线：回放结算页的重试不带 `restart` → 走首次进场分支，`replay/quick` 不在记录里，红。
  test('回放的结算页：按住 quickRetry 到点，回到快速重开的过渡屏，再看一遍这份回放', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installLoaderClock(page)
    await installFocusStub(page)
    await openLibraryWith(page, loaderOsz({ ...DEFAULT_FIXTURE, setId: 916016, objectMs: 1500, objectCount: 4, objectGapMs: 300, audioSeconds: 6 }))
    await seedReplayScore(page, [])
    await reloadAndSelectFirst(page)
    await startReplayFromRanking(page)
    await advanceToAssembled(page)
    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
    await watchLoaders(page)

    await pressBackquote(page)
    await expect.poll(async () => (await seenLoaders(page)).includes('replay/quick'), { timeout: 10_000, message: '回放结算页按住 quickRetry：快速重开同一份回放' }).toBe(true)
    await releaseBackquote(page)
    await expect(page.getByTestId('results')).toHaveCount(0)
    await waitForAssembled(page)
    expect(errors).toEqual([])
  })
})
