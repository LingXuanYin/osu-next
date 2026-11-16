// 38g（DEBTS D169、D178）：游玩与结算期间，点唱机不能换曲；用户的播放 / 暂停只在结算页可用。
//
// 官方出处（`pinned-b11b274d`，规则表在 `.scratch/rebuild/issues/38g-lock-track-change-during-play.md` 的「裁定」）：
//   - 全局选中的租约：`PlayerLoader.cs:61`、`ResultsScreen.cs:45` 声明 `DisallowExternalBeatmapRulesetChanges`；`Player` 不声明，
//     与 `PlayerLoader` 共用同一份（`OsuScreenDependencies.cs:28`、`:54-56`）。`PlayerLoader` 被 Push 时同步取
//     （`OsuScreenStack.cs:56` → `OsuScreenDependencies.cs:32`），它退出时归还（`ScreenStack.cs:68`、`:353`）。
//   - `AllowGlobalTrackControl`：`PlayerLoader.cs:63` false，`Player` 不声明沿用，`ResultsScreen.cs:47` true。
//   - `MusicController.cs:176`、`:200`、`:214`（用户发起的播放 / 暂停 / 切换）与 `:244`、`:348`（上一首 / 下一首）在不允许时直接返回。
//   - `NowPlayingOverlay.cs:414-426` `updateEnabledStates`：选中被锁或不允许控制音轨，任一成立就收起播放列表并禁用上一首 / 下一首 /
//     列表按钮；播放 / 暂停只看是否允许控制音轨；随机按钮不在其中。
//
// 判据：
//   - 浮层的按钮状态（`disabled`）与队列区是否存在；
//   - **绕过按钮的 disabled** 直接触发它的 `onclick`（`clickBypassingDisabled`）：证明锁在点唱机层，不只是按钮灰着；
//   - 元素探针（`tests/helpers/jukeboxLoadWindow.ts`）：`play()` 计数只增不减，「点了不出声」读的是计数与暂停态，不靠恰好采到某一瞬。
//
// 用例（红 = 在 HEAD 的 `src/` 上必须红）：
//   T1  打到结算页：上一首 / 下一首禁用、队列区收起、播放 / 暂停可用且真的操作同一个元素、随机可用；返回选歌页后全部恢复、下一首能换曲。[红]
//   T2  观看回放到结算页（回放路径）：同上的锁定态；再从结算页点工具栏「首页」（另一条出口）：主菜单上全部恢复、下一首能换曲。[红]
//   T3  游玩中 Esc → 退出（另一条出口，不经结算页）：选歌页上全部恢复、下一首能换曲。[守卫：HEAD 上本来就是可用的]
//   T4  点「开始」之后、游玩屏挂载之前的皮肤恢复等待窗口（最长 3 s，工具栏仍显示；这段时间在过渡屏上）：上一首 / 下一首 / 队列 / 播放 / 暂停都已锁，
//       强行触发播放 / 暂停也不改变点唱机的状态；**点唱机在这段时间里照常在响（16b 裁定 R5：让位挪到放行时）**，放行进游玩后才让位；
//       进游玩再退出后全部恢复。[红]
//
// 16b S3 改写（T4）：
//   原值：`:309` 前置「窗口里没有元素在响（App 已让位）」——旧版 `handleStart` 一进入就 `jukebox.pause()`。
//   新值：窗口里点唱机仍是唯一在响的那一个元素；强行触发后探针不变（`expectProbeUnchangedFor` 同时证明没被暂停）；曲目不变；放行进游玩后无元素在响。
//   理由：官方 `PlayerLoader` 期间音轨照常在播（`AllowGlobalTrackControl => false` 只挡用户操作，不停轨），系统让位发生在 `PlayerLoader.OnSuspending`
//   （`PlayerLoader.cs:411-427`，裁定 R5）。本用例要证明的是「锁」（强行触发也动不了点唱机），锁的判据没变，变的只是窗口里点唱机在不在响。
//   再一处（同一用例，窗口之后）：原值「窗口过后直接 `waitForGameplayPlaying`」→ 新值「先 `closeJukeboxPopover`，再 `waitForGameplayPlaying`」。
//   理由：过渡屏的就绪条件含「没有浮层在前台」（`PlayerLoader.svelte` 的 `overlayFocused`，官方 `PlayerLoader` 同样要求），点唱机浮层一直开着，
//   放行就一直不来，游玩屏停在 `loading`（本机实测：不收浮层时 20 s 超时，`data-play-state="loading"`）。收浮层是真实用户的做法，不是放宽断言。
//   拔线（`.tmp/16b2-m1-mut/` 副本）：`beginPlay` 里点击时就 `jukebox.pause()`（把让位挪回点击）→ 前置「恰有一个元素在响」红；
//   `handleLoaderRelease` 里的 `jukebox.pause()` 摘掉 → 放行之后「无元素在响」红。
import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { openJukeboxPlaylist } from './helpers/jukeboxPlaylist'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { installJukeboxAudioProbe, readJukeboxAudioProbe, type JukeboxAudioElementSeen } from './helpers/jukeboxLoadWindow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { armSkinRestoreHold, installSkinRestoreHold, releaseSkinRestoreHold, skinRestoreHoldState } from './helpers/skin39c-manage'
import {
  clickStart,
  clickStartButton,
  closeJukeboxPopover,
  goToMenu,
  importSets,
  isSounding,
  jukeboxNext,
  leaveGameplay,
  openJukeboxPopover,
  playSingleCircleToResults,
  rowOf,
  type TestSet,
} from './helpers/jukeboxFlow'

/** 结算用：只有一个物件、在 1.5 s，精确点一下就打完（与 43s ⑧ 同款）。 */
const SET_R: TestSet = { setId: 843911, title: '38g 结算 甲', audioSeconds: 40, lastObjectMs: 1_500 }
/** 游玩用：物件在 30 s，游玩由用例自己退出。 */
const SET_L: TestSet = { setId: 843912, title: '38g 游玩 甲', audioSeconds: 40, lastObjectMs: 30_000 }
/** 队列里的另一首：「下一首」一定落在它身上。 */
const SET_X: TestSet = { setId: 843913, title: '38g 乙', audioSeconds: 50, lastObjectMs: 30_000 }

/**
 * 视觉循环用：设了 `OW_38G_SHOT_DIR` 才截图，不设就是空操作（日常回归不写任何文件）。`OW_38G_SHOT_VIEWPORTS`（如 `1280x720,800x600`）
 * 给出要依次截的视口，截完恢复；不设就用当前视口。文件名 = `<name>-<宽>x<高>.png`。
 */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_38G_SHOT_DIR
  if (!dir) return
  const original = page.viewportSize()
  const wanted = (process.env.OW_38G_SHOT_VIEWPORTS ?? '').split(',').filter(Boolean)
  for (const v of wanted.length > 0 ? wanted : [null]) {
    if (v) {
      const [w, h] = v.split('x').map(Number)
      await page.setViewportSize({ width: w!, height: h! })
      await page.waitForTimeout(400) // 让布局与弹出动效落定
    }
    const size = page.viewportSize()
    await page.screenshot({ path: `${dir}/${name}-${size?.width}x${size?.height}.png` })
  }
  if (original) await page.setViewportSize(original)
}

/** 视觉循环用（同 `shot`，没设 `OW_38G_SHOT_DIR` 就什么都不做）：鼠标悬停在禁用的「下一首」上、再把键盘焦点放到浮层里第一个可聚焦元素上各截一张。 */
async function shotHoverAndFocus(page: Page, popover: Locator, name: string): Promise<void> {
  if (!process.env.OW_38G_SHOT_DIR) return
  await popover.getByTestId('jukebox-next').hover()
  await shot(page, `${name}-hover-disabled-next`)
  await page.mouse.move(640, 500)
  await page.keyboard.press('Tab')
  await shot(page, `${name}-tab-focus`)
}

/** 绕过按钮自己的 `disabled`，直接触发它的 `onclick`——按钮灰着只是 UI，要证明的是点唱机层不认这次调用。 */
async function clickBypassingDisabled(button: Locator): Promise<void> {
  await button.evaluate((el) => {
    const b = el as HTMLButtonElement
    const was = b.disabled
    b.disabled = false
    b.click()
    b.disabled = was
  })
}

const popoverTitle = (popover: Locator): Locator => popover.getByTestId('jukebox-current-title')

/** 锁定态：上一首 / 下一首禁用、队列区收起（官方 `playlist?.Hide()`）、随机不受影响；播放 / 暂停由 `playPause` 指定。 */
async function expectLocked(popover: Locator, playPause: 'enabled' | 'disabled', timeout = 5_000): Promise<void> {
  await expect(popover.getByTestId('jukebox-prev'), '上一首禁用').toBeDisabled({ timeout })
  await expect(popover.getByTestId('jukebox-next'), '下一首禁用').toBeDisabled({ timeout })
  await expect(popover.getByTestId('jukebox-queue-item'), '队列区收起：一个队列项都没有').toHaveCount(0, { timeout })
  await expect(popover.getByTestId('jukebox-queue'), '队列区收起：列表本身也没有').toHaveCount(0, { timeout })
  await expect(popover.getByTestId('jukebox-playlist'), '132：播放列表整个收起（官方 `playlist?.Hide()`，解锁前它是开着的）').toHaveCount(0, { timeout })
  await expect(popover.getByTestId('jukebox-playlist-toggle'), '132：列表钮禁用（`NowPlayingOverlay.cs:424`）').toBeDisabled({ timeout })
  const pp = popover.getByTestId('jukebox-play-pause')
  if (playPause === 'enabled') await expect(pp, '结算页上播放 / 暂停可用').toBeEnabled({ timeout })
  else await expect(pp, '播放 / 暂停禁用').toBeDisabled({ timeout })
  await expect(popover.getByTestId('jukebox-shuffle'), '随机按钮不进官方 updateEnabledStates').toBeEnabled({ timeout })
}

/** 解锁态：全部可用，队列区回来且是整条队列。 */
async function expectUnlocked(popover: Locator, queueSize: number): Promise<void> {
  await expect(popover.getByTestId('jukebox-prev'), '上一首可用').toBeEnabled()
  await expect(popover.getByTestId('jukebox-next'), '下一首可用').toBeEnabled()
  await expect(popover.getByTestId('jukebox-play-pause'), '播放 / 暂停可用').toBeEnabled()
  await expect(popover.getByTestId('jukebox-playlist-toggle'), '132：列表钮可用').toBeEnabled()
  await openJukeboxPlaylist(popover) // 132：播放列表默认收着，解锁后要点列表钮才回来；前置里开着它，锁定时才证明得了「收起」
  await expect(popover.getByTestId('jukebox-queue-item'), '解锁后队列区回来').toHaveCount(queueSize)
}

/** 在 `ms` 毫秒内反复读探针：元素个数、每个元素的 `play()` 次数与暂停态都不许变——「什么都不该发生」的观察窗口。 */
async function expectProbeUnchangedFor(page: Page, base: readonly JukeboxAudioElementSeen[], ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms
  let reads = 0
  do {
    const now = await readJukeboxAudioProbe(page)
    reads++
    expect(now.length, `${what}：不许建新元素`).toBe(base.length)
    for (const [i, before] of base.entries()) {
      expect(now[i]!.playCalls, `${what}：元素 #${before.seq} 不许被 play()`).toBe(before.playCalls)
      expect(now[i]!.paused, `${what}：元素 #${before.seq} 暂停态不许变`).toBe(before.paused)
    }
    await page.waitForTimeout(80)
  } while (Date.now() < deadline)
  expect(reads, '观察窗口里要读到足够多次，否则这次观察没有意义').toBeGreaterThanOrEqual(3)
}

/** 此刻出声的元素个数——不靠身份，只数「持有 blob、`play()` 过、没暂停」的。 */
async function soundingCount(page: Page): Promise<number> {
  return (await readJukeboxAudioProbe(page)).filter(isSounding).length
}

/** 选中 `set` 那一行并等点唱机稳定在播它：浮层标题是它、此刻恰好一个元素出声。 */
async function selectAndWaitPlaying(page: Page, rows: Locator, set: TestSet): Promise<void> {
  await rowOf(rows, set).click()
  const popover = await openJukeboxPopover(page)
  await expect(popoverTitle(popover)).toHaveText(set.title)
  await expect.poll(() => soundingCount(page), { message: `前置：${set.title} 稳定在播`, timeout: 15_000 }).toBe(1)
  await closeJukeboxPopover(page)
}

/** 点 `set` 的「开始」、精确点一下打到结算页（`set.lastObjectMs` 处只有一个圆）。 */
async function startAndPlayToResults(page: Page, rows: Locator, set: TestSet, testInfo: TestInfo): Promise<void> {
  await clickStart(page, rows, set)
  await waitForGameplayPlaying(page)
  await playSingleCircleToResults(page, testInfo, set.lastObjectMs)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
}

test.describe('38g：游玩与结算期间锁住点唱机换曲与用户的播放 / 暂停（D169、D178）', () => {
  test('T1 打到结算页：上一首 / 下一首禁用、队列收起、播放 / 暂停可用并真的操作同一个元素；返回选歌页后全部恢复、下一首能换曲', async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    await page.addInitScript(installJukeboxAudioProbe)
    await installTrackTimeCapture(page)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_R, SET_X])

    // 前置：解锁时队列区就在、里面有两首（否则「队列区收起」什么都证明不了）。
    await selectAndWaitPlaying(page, rows, SET_R)
    const before = await openJukeboxPopover(page)
    await expectUnlocked(before, 2)
    await closeJukeboxPopover(page)

    await startAndPlayToResults(page, rows, SET_R, testInfo)

    // 结算页：选中被锁、音轨控制允许。
    const popover = await openJukeboxPopover(page)
    await expect(popoverTitle(popover), '结算页上点唱机手里是刚打的那份').toHaveText(SET_R.title)
    await expectLocked(popover, 'enabled')
    await shot(page, 'T1-results-locked')
    await shotHoverAndFocus(page, popover, 'T1-results-locked')

    // 绕过按钮的 disabled 直接触发上一首 / 下一首：点唱机层不认，曲目与元素都不变。
    const base = await readJukeboxAudioProbe(page)
    const held = base.filter((e) => e.src !== null)
    expect(held, '前置：结算页上点唱机手里恰好一个元素（刚打的那份）').toHaveLength(1)
    expect(held[0]!.paused, '前置：进游玩时让位，结算页上没有元素在播').toBe(true)
    await clickBypassingDisabled(popover.getByTestId('jukebox-next'))
    await clickBypassingDisabled(popover.getByTestId('jukebox-prev'))
    await expectProbeUnchangedFor(page, base, 600, '结算页上绕过 disabled 点上一首 / 下一首')
    await expect(popoverTitle(popover), '曲目不变').toHaveText(SET_R.title)

    // 播放 / 暂停：可用，且操作的是同一个元素（不新建、`play()` 次数 +1、真的在响）。
    const heldSeq = held[0]!.seq
    const playPause = popover.getByTestId('jukebox-play-pause')
    await expect(playPause).toHaveText('播放')
    await playPause.click()
    await expect(playPause).toHaveText('暂停')
    const playing = await readJukeboxAudioProbe(page)
    expect(playing.length, '结算页上点播放：不许建新元素').toBe(base.length)
    expect(playing[heldSeq - 1]!.playCalls, '同一个元素被 play() 了一次').toBe(held[0]!.playCalls + 1)
    expect(playing[heldSeq - 1]!.paused, '真的在响').toBe(false)
    await playPause.click()
    await expect(playPause).toHaveText('播放')
    expect((await readJukeboxAudioProbe(page))[heldSeq - 1]!.paused, '再点一次暂停：停了').toBe(true)
    const shuffle = popover.getByTestId('jukebox-shuffle')
    await expect(shuffle, '随机按钮照常能点').toBeEnabled()
    await expect(shuffle).toHaveAttribute('aria-pressed', 'true') // 官方 Shuffle 默认真
    await shuffle.click()
    await expect(shuffle, '锁定时切换随机照常生效').toHaveAttribute('aria-pressed', 'false')
    await expect(popoverTitle(popover), '切换随机不换曲').toHaveText(SET_R.title)
    await shuffle.click()
    await expect(shuffle).toHaveAttribute('aria-pressed', 'true')
    await closeJukeboxPopover(page)

    // 返回选歌页：租约归还，全部恢复；下一首能换曲并出声。
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    const after = await openJukeboxPopover(page)
    await expectUnlocked(after, 2)
    await shot(page, 'T1-select-unlocked')
    await closeJukeboxPopover(page)
    await jukeboxNext(page, SET_X.title)
    await expect.poll(() => soundingCount(page), { message: '解锁后下一首换到乙并出声', timeout: 10_000 }).toBe(1)
    expect(errors).toEqual([])
  })

  test('T2 观看回放到结算页同样锁住；再从结算页点工具栏「首页」：主菜单上全部恢复、下一首能换曲', async ({ page }, testInfo) => {
    test.setTimeout(240_000)
    await page.addInitScript(installJukeboxAudioProbe)
    await installTrackTimeCapture(page)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_R, SET_X])

    // 先真人打一局存下成绩（回放要有记录），回到选歌页。
    await selectAndWaitPlaying(page, rows, SET_R)
    await startAndPlayToResults(page, rows, SET_R, testInfo)
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible()

    // 经排行榜点那条成绩观看回放（`handleWatch`）。
    await rowOf(rows, SET_R).click()
    await page.getByTestId('ranking-tab').click()
    await expect(page.getByTestId('score-row')).toHaveCount(1)
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await page.getByTestId('score-row').first().click()
    // 30 号票：点卡片先进成绩详情页，回放从详情页的「回放」进；详情页本身也是 `results`，先等游玩屏出现，之后的 `results` 才是回放放完的结算页。
    await page.getByTestId('results-replay').click()
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })

    const popover = await openJukeboxPopover(page)
    await expect(popoverTitle(popover)).toHaveText(SET_R.title)
    await expectLocked(popover, 'enabled')
    await shot(page, 'T2-replay-results-locked')
    const base = await readJukeboxAudioProbe(page)
    await clickBypassingDisabled(popover.getByTestId('jukebox-next'))
    await expectProbeUnchangedFor(page, base, 500, '回放结算页上绕过 disabled 点下一首')
    await expect(popoverTitle(popover)).toHaveText(SET_R.title)

    // 另一条出口：结算页点工具栏「首页」。
    await closeJukeboxPopover(page)
    await goToMenu(page)
    const atMenu = await openJukeboxPopover(page)
    await expectUnlocked(atMenu, 2)
    await shot(page, 'T2-menu-unlocked')
    await closeJukeboxPopover(page)
    await jukeboxNext(page, SET_X.title)
    expect(errors).toEqual([])
  })

  test('T3 游玩中 Esc → 退出（不经结算页）：选歌页上全部恢复、下一首能换曲', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_L, SET_X])

    await selectAndWaitPlaying(page, rows, SET_L)
    await clickStart(page, rows, SET_L)
    await waitForGameplayPlaying(page)
    await leaveGameplay(page)

    const popover = await openJukeboxPopover(page)
    await expectUnlocked(popover, 2)
    await closeJukeboxPopover(page)
    await jukeboxNext(page, SET_X.title)
    expect(errors).toEqual([])
  })

  test('T4 点「开始」之后、游玩屏挂载之前（皮肤恢复等待窗口，工具栏仍显示）：上一首 / 下一首 / 队列 / 播放 / 暂停都已锁，强行触发也不出声', async ({ page }) => {
    test.setTimeout(120_000)
    await installSkinRestoreHold(page)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    // 拖住启动时那次皮肤恢复（`App.svelte` 的 `awaitSkinRestoreBeforePlay` 最长等 3 s 再放行进游玩）。
    await armSkinRestoreHold(page)
    await reloadToSongSelect(page)
    const rows = await importSets(page, [SET_L, SET_X])
    const hold = await skinRestoreHoldState(page)
    expect(hold.intercepted, '前置：IndexedDB 拦截生效，皮肤恢复被拖住').toBeGreaterThan(0)
    expect(hold.restored, '前置：恢复还没完成，所以点开始之后会撞上 3 s 等待').toBe(false)
    await selectAndWaitPlaying(page, rows, SET_L)

    const t0 = Date.now()
    await clickStartButton(rows, SET_L)
    const popover = await openJukeboxPopover(page)
    // 锁在 `handleStart` 一进入就取，不等游玩屏挂载；浮层靠订阅实时更新（打开时可能还没锁）。
    await expectLocked(popover, 'disabled', 2_500)
    await shot(page, 'T4-window-locked')

    // 强行触发播放 / 暂停 / 上一首 / 下一首：此刻点唱机被「进游玩让位」暂停着，点唱机层不认，不许出声、不许建新元素。
    const base = await readJukeboxAudioProbe(page)
    // 16b S3 改写：原值 `.toEqual([])`（窗口里没有元素在响）→ 新值 `toHaveLength(1)`（点唱机仍在响）。理由见文件头 T4 的改写说明（R5）。
    expect(base.filter(isSounding), '前置：窗口里点唱机仍在响（过渡屏期间不让位，裁定 R5）').toHaveLength(1)
    const soundingSeq = base.filter(isSounding)[0]!.seq
    await clickBypassingDisabled(popover.getByTestId('jukebox-play-pause'))
    await clickBypassingDisabled(popover.getByTestId('jukebox-next'))
    await clickBypassingDisabled(popover.getByTestId('jukebox-prev'))
    await expectProbeUnchangedFor(page, base, 400, '窗口里强行点播放 / 下一首 / 上一首')
    // 16b S3 新增：强行触发之后，还在响的仍是同一个元素（`expectProbeUnchangedFor` 已证明它的 `paused` 没变、也没建新元素；这里直接读「出声」）。
    const stillSounding = (await readJukeboxAudioProbe(page)).filter(isSounding)
    expect(stillSounding.map((e) => e.seq), '强行触发之后，在响的仍是同一个元素').toEqual([soundingSeq])
    await expect(popoverTitle(popover), '曲目不变').toHaveText(SET_L.title)
    const elapsed = Date.now() - t0
    console.log(`[38g T4] 窗口内断言用时 ${elapsed} ms（窗口最长 3000 ms）`)
    expect(await page.getByTestId('gameplay').count(), `前置：以上全部发生在游玩屏挂载之前（用时 ${elapsed} ms）`).toBe(0)

    // 窗口过后进游玩；放行恢复，退出，回选歌页：全部恢复。
    // 16b S3 修复轮：浮层开着时过渡屏不放行——官方 `PlayerLoader.cs` 要求浮层不在前台才起玩（本屏的
    // `playerEntryRules` 把 `overlayFocused` 算进就绪条件；见 `PlayerLoader.svelte:228`）。所以先按真实用户的做法把浮层收起来，
    // 再等游玩屏挂载（皮肤恢复仍被拖住，最多 3 s 后由产品自己放行）。
    await closeJukeboxPopover(page)
    await waitForGameplayPlaying(page)
    // 16b S3 新增：放行进游玩之后点唱机才让位（`handleLoaderRelease` 的 `jukebox.pause()`）——此刻没有任何点唱机元素在响。
    expect(await soundingCount(page), '放行进游玩后点唱机已让位（让位在放行时，不在点击时）').toBe(0)
    await releaseSkinRestoreHold(page)
    await leaveGameplay(page)
    const after = await openJukeboxPopover(page)
    await expectUnlocked(after, 2)
    await closeJukeboxPopover(page)
    await jukeboxNext(page, SET_X.title)
    expect(errors).toEqual([])
  })
})
