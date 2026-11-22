// 43s（DEBTS D166、D168）：回到选歌页时点唱机的续播，和进入选歌页时选中谱面的取法。
//
// 官方出处（`pinned-b11b274d`，规则表在 `.scratch/rebuild/issues/43s-songselect-return-stale-jukebox-blip.md` 的「裁定」）：
//   - 开始游玩只走 `SelectAndRun`（`SongSelect.cs:545-563`）：先把全局选中设成要玩的那份，`MusicController` 的音轨跟着换
//     （`MusicController.cs:97-100`、`:466`），所以进游玩时音轨就是被玩的那份。
//   - 从游玩 / 结算回来是 `OnResuming`（`:671-689`）：`ensurePlayingSelected()` 之后无条件 `music.Play(requestedByUser: true)`
//     ——用户暂停也播，并清掉用户暂停，不重启（`MusicController.cs:174-185`）。从主菜单进来是 `OnEntering`（`:663-669`）：
//     只做 `ensurePlayingSelected()`，用户暂停保持（`:498`）。
//   - 全局选中 = 当前音轨：点唱机换曲改的就是全局 `Beatmap.Value`（`MusicController.cs:513-514`），所以进选歌页时选中是点唱机当前那首（D168）。
//
// 观测全在测试侧，复用 38e 落地的工具（`tests/helpers/jukeboxLoadWindow.ts`）：元素探针记下每个 blob `<audio>` 的 `play()` 次数，
// 加载窗口把换首的 `track.load()` 里那次谱面集原始字节读推迟到测试给定的时刻。判据是「某个元素 `play()` 了几次」——
// 计数器只增不减，元素被释放后仍在，所以回来之后任何一刻的一次读数都能证明「曾经响过没有」，不依赖恰好采到那一瞬
// （38e 的原断言正是因为轮询落在乙在播的一瞬而时绿时红）。两首的音频时长不同（甲 40 s、乙 50 s），用 `duration` 认身份；
// 被释放的元素读不到 `duration`，所以身份在它还活着的时候记下来（`knownDuration`）。
//
// 用例（红 = 在 125c630 的 `src/` 上必须红）：
//   ①a 点唱机在乙、从甲进游玩、回来 ⇒ 乙的元素回来之后 0 次 `play()`，出声的只有甲的。无加载窗口。[红]
//   ①b 同上，乙的加载还拖在窗口里就进了游玩。[红]
//   ④  点甲那一行的「开始」、游玩屏挂载时，点唱机手里的是甲。[红]
//   ②  用户暂停过、选中就是点唱机当前曲目：从游玩回来照官方 `OnResuming` 播放（同一个元素、不新建）。[红]
//   ②b 用户暂停在乙、从甲进游玩：回来之后乙 0 次 `play()`，甲出声。[守卫]
//   ③  选中就是点唱机当前曲目、没有用户暂停：从暂停处续播同一个元素，不回预览起点。[守卫]
//   ⑥  用户暂停后经主菜单再进选歌页（`OnEntering`）：照官方从预览点重开，用户暂停也播（新元素、旧元素释放、位置回到预览点附近）。
//      官方：每次进入都是新的 `SoloSongSelect`（`MainMenu.cs:486`），`lastTrack` 初值为空（`SongSelect.cs:483`）⇒ `isNewTrack` 恒真（`:496`），
//      音轨停着就 `Play(restart: true)`（`:498-504`）。（原写「保持暂停」，2026-10-15「裁定订正」第 1 条作废。）[红：在 phase 2 的代码上]
//   ⑧  从结算页回来：用户暂停过、甲打到结算、点「返回选歌」⇒ 照 `OnResuming` 播放同一个元素、从暂停处接着播（不新建、不回预览点）。
//      变异「结算页返回走 'enter'」打红它。[红-先行不适用：这条路径 phase 2 就已经修好；HEAD 125c630 上的结果见报告]
//   ⑨  点唱机在播时经主菜单进选歌页：不重开（官方 `:498` 的 `!track.IsRunning` 为假）。[守卫]
//   ⑦  D168：打完甲、回主菜单、点唱机换到乙、再进选歌页 ⇒ 选中在乙的集合里，乙不被打断，甲的元素 0 次 `play()`。[红]
// 43o 改动（原因码 C1；见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：「行」改成集合面板（`helpers/jukeboxFlow.ts` 头注释），
// 进选歌页后的数量断言按 `beatmap-set` 数；⑦ 的「选中是乙」原先读 `.ss-row.active` 的文字（含标题），集内难度面板没有标题，改读乙的集合面板 `aria-expanded`
// （展开状态由选中派生，官方 R17）。`.ss-row.active` 仍只数难度面板，个数不变。
import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import {
  installJukeboxAudioProbe,
  installJukeboxLoadWindow,
  jukeboxLoadWindowStatus,
  readJukeboxAudioProbe,
  waitForJukeboxLoadWindowEnd,
  widenJukeboxLoadWindow,
  type JukeboxAudioElementSeen,
} from './helpers/jukeboxLoadWindow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import {
  clickStart,
  closeJukeboxPopover,
  enterSongSelectFromMenu,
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

const SET_A: TestSet = { setId: 843901, title: '43s 返回 甲', audioSeconds: 40, lastObjectMs: 30_000 }
const SET_B: TestSet = { setId: 843902, title: '43s 返回 乙', audioSeconds: 50, lastObjectMs: 30_000 }
const SETS_AB: readonly TestSet[] = [SET_A, SET_B]
/** ⑧ 用：只有一个物件、在 1.5 s，精确点一下就打完。 */
const SET_RESULTS: TestSet = { setId: 843903, title: '43s 结算 甲', audioSeconds: 40, lastObjectMs: 1_500 }

/** 本机帧率 / 延迟数字要写明渲染后端（CLAUDE.md）；`--gpu` = `OW_E2E_GPU=1` = 独显 D3D11 硬件渲染，否则默认 SwiftShader 软件渲染。 */
const RENDERER = process.env.OW_E2E_GPU === '1' ? 'D3D11 硬件渲染' : 'SwiftShader 软件渲染'

type Whose = 'A' | 'B' | '?'

type ElementSeen = JukeboxAudioElementSeen & {
  /** `HTMLMediaElement.duration`（秒）；被释放的元素与尚未读到元数据的元素是 `NaN`。 */
  readonly durationS: number
  /** 这个元素放的是哪一首。**活着时读到过时长才认得出**；一次都没读到过的是 `'?'`。 */
  readonly whose: Whose
}

/** 页面 → （元素序号 → 它活着时读到的时长，取整秒）。元素列表只增不减，序号稳定。 */
const knownDuration = new WeakMap<Page, Map<number, number>>()

function whoseOf(seconds: number | undefined): Whose {
  if (seconds === SET_A.audioSeconds) return 'A'
  if (seconds === SET_B.audioSeconds) return 'B'
  return '?'
}

/**
 * 探针快照 + 每个元素的 `duration` 与身份。共用的探针（`readJukeboxAudioProbe`）不带 `duration`，这里读 `window.__38eAudioProbe`
 * ——那是 `installJukeboxAudioProbe` 装的全局，不是第二份探针；元素列表只增不减，按下标对上。
 */
async function snapshot(page: Page): Promise<ElementSeen[]> {
  const seen = await readJukeboxAudioProbe(page)
  const durations = await page.evaluate(() => {
    const state = (window as unknown as { __38eAudioProbe?: { created: HTMLAudioElement[] } }).__38eAudioProbe
    return (state?.created ?? []).map((el) => el.duration)
  })
  let ids = knownDuration.get(page)
  if (!ids) knownDuration.set(page, (ids = new Map()))
  return seen.map((e, i) => {
    const d = durations[i] ?? Number.NaN
    if (Number.isFinite(d)) ids.set(e.seq, Math.round(d))
    return { ...e, durationS: d, whose: whoseOf(ids.get(e.seq)) }
  })
}

const soundingWhose = (all: readonly ElementSeen[]): Whose[] => all.filter(isSounding).map((e) => e.whose)

/** 此刻出声的元素恰好一个，且是 `set` 的。导入时自动选中的行可能先开过播，所以轮询到只剩 `set` 的那一个。 */
async function expectOnlySounding(page: Page, set: TestSet, message: string): Promise<void> {
  await expect
    .poll(async () => (await snapshot(page)).filter(isSounding).map((e) => Math.round(e.durationS)), { message, timeout: 10_000 })
    .toEqual([set.audioSeconds])
}

/**
 * 回到选歌页之后的共同断言（①a ①b ②b）：
 * - 此刻出声的元素恰好一个，且是甲的（轮询，因为恢复要异步读库）；
 * - 回来之后 `play()` 次数增加过的元素，每一个都是甲的（`base` = 游玩期间的快照）——乙的元素一次都不许被续播。
 *   43s 之前：`onMount` 的无参 `ensurePlaying()` 续播点唱机手里的乙。
 * 返回回来之后的快照。
 */
async function expectReturnSoundsOnlyA(page: Page, base: readonly ElementSeen[], returnedAt: number): Promise<ElementSeen[]> {
  await expect
    .poll(async () => soundingWhose(await snapshot(page)), { message: '回到选歌页之后，此刻出声的只有甲的元素', timeout: 15_000 })
    .toEqual(['A'])
  console.log(`[43s] 回到选歌页 → 甲出声：${Date.now() - returnedAt} ms（${RENDERER}）`)
  const after = await snapshot(page)
  const grown = after.filter((e) => e.playCalls > (base[e.seq - 1]?.playCalls ?? 0))
  expect(
    grown.map((e) => `#${e.seq}:${e.whose}`),
    '回来之后被 play() 过的元素只能是甲的（计数器只增不减，乙被续播一瞬也会留下）',
  ).toEqual(grown.filter((e) => e.whose === 'A').map((e) => `#${e.seq}:A`))
  expect(grown.length, '回来之后应有甲的元素被 play()').toBeGreaterThanOrEqual(1)
  return after
}

/** 对「什么都不该发生」的断言：在 `ms` 毫秒内反复读探针，元素个数与每个元素的 `play()` 次数、暂停状态都不许变。 */
async function expectNothingPlaysFor(page: Page, base: readonly ElementSeen[], ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms
  let reads = 0
  do {
    const now = await snapshot(page)
    reads++
    expect(now.length, `${what}：不许建新元素`).toBe(base.length)
    for (const [i, before] of base.entries()) {
      expect(now[i]!.playCalls, `${what}：元素 #${before.seq} 不许被 play()`).toBe(before.playCalls)
      expect(now[i]!.paused, `${what}：元素 #${before.seq} 必须保持暂停`).toBe(true)
    }
    await page.waitForTimeout(100)
  } while (Date.now() < deadline)
  expect(reads, '观察窗口里要读到足够多次，否则这次观察没有意义').toBeGreaterThanOrEqual(10)
}

test.describe('43s：回到选歌页时的点唱机续播与进入时的选中（D166、D168）', () => {
  test('①a 点唱机在乙、从甲进游玩、回到选歌页：乙的元素回来之后 0 次 play()，出声的只有甲的（无加载窗口）', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    // 前置：甲在播 → 点唱机「下一首」换到乙并在播 → 点甲那一行的「开始」进游玩。
    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    await jukeboxNext(page, SET_B.title)
    await expectOnlySounding(page, SET_B, '前置：点唱机换到乙并在播')
    expect((await snapshot(page)).find(isSounding)?.whose, '前置：在播的这个元素认得出是乙的').toBe('B')
    await closeJukeboxPopover(page)
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)
    const inGameplay = await snapshot(page)

    const returnedAt = await leaveGameplay(page)
    await expectReturnSoundsOnlyA(page, inGameplay, returnedAt)

    // 终态：浮层读甲、在播。
    const popover = await openJukeboxPopover(page)
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(SET_A.title)
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    expect(errors).toEqual([])
  })

  test('①b 同上，乙的加载还拖在窗口里就进了游玩：乙的元素从未 play() 过，出声的只有甲的', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    await page.addInitScript(installJukeboxLoadWindow)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    const elementsBefore = (await readJukeboxAudioProbe(page)).length

    // 与 38c「窗口里进入游玩」同一套路（`tests/38c-jukebox-next-plays.spec.ts`）：放宽 6 s，「下一首」去加载乙（被拖住），
    // 再点甲那一行的「开始」——`start()` 读甲的归档不被拖住，游玩在乙的加载窗口里开始。
    // 147 改写：原值 `widenJukeboxLoadWindow(page, 6_000)`（拦所有集合，靠「甲的归档在单份缓存里，`start()` 不读库」）→ 新值 `{ onlyTitle: SET_B.title }`。
    //   理由同 38e：124（36b20d87）起试听不再填单份整归档缓存，`start()` 读甲也被拖到窗口结束（远端 15628be4 上 10/10 红）。
    const win = await widenJukeboxLoadWindow(page, 6_000, { onlyTitle: SET_B.title })
    await jukeboxNext(page, SET_B.title)
    await closeJukeboxPopover(page)
    await clickStart(page, rows, SET_A)
    const atGameplay = await jukeboxLoadWindowStatus(page)
    console.log(`[43s ①b] 游玩挂载时窗口还剩 ${Math.round(atGameplay.remainingMs)} ms（共 ${win.windowMs} ms），被拖住的读 ${atGameplay.held} 次、已交还 ${atGameplay.released} 次`)
    expect(
      atGameplay.held >= 1 && atGameplay.released === 0,
      '前置：进入游玩时点唱机对乙的加载必须还被拖在窗口里，否则这次观测测的不是加载窗口',
    ).toBe(true)
    await waitForGameplayPlaying(page)

    // 窗口结束、被拖住的读交还之后：43s 之前乙的元素在游玩期间建好（让位被保留，不播）；之后乙的加载被甲取代，不会建。
    await waitForJukeboxLoadWindowEnd(page)
    await expect
      .poll(async () => (await snapshot(page)).length, { message: '窗口结束后点唱机手里有了元素', timeout: 10_000 })
      .toBeGreaterThan(elementsBefore)
    // 给元数据一点时间读出 `duration`（身份靠它认）。
    await expect
      .poll(async () => (await snapshot(page)).slice(elementsBefore).every((e) => e.whose !== '?'), { timeout: 10_000 })
      .toBe(true)
    const inGameplay = await snapshot(page)
    console.log(`[43s ①b] 游玩期间窗口之后的元素：${JSON.stringify(inGameplay.slice(elementsBefore).map((e) => ({ seq: e.seq, whose: e.whose, playCalls: e.playCalls, paused: e.paused })))}`)
    expect(
      inGameplay.slice(elementsBefore).filter((e) => e.whose === 'B' && e.playCalls > 0),
      '前置：乙在游玩期间没有被 play() 过（让位被保留）',
    ).toEqual([])

    const returnedAt = await leaveGameplay(page)
    const after = await expectReturnSoundsOnlyA(page, inGameplay, returnedAt)
    // 43m-c（R3）原值：`after.filter(…)`（含导入时的元素）→ 新值：`after.slice(elementsBefore).filter(…)`（只看点「甲」之后新建的元素）。
    // 理由：导入后自动选中的可能是乙（谁先导入完谁被选；HEAD 上 8 次里 3 次点「甲」之前就有一个先开播的元素，只是它活得短、没读到 `duration`、身份是 '?'，滤不进这条）。
    // 选中改成防抖之后，点「甲」要等 150 ms 才提交，这个导入时的乙元素多活一会儿、读到了时长，身份变成 'B'，就被这条逮住——它不属于本用例要证明的「乙的加载在窗口里就进了游玩」。
    // 上面 `inGameplay.slice(elementsBefore)` 的前置断言本来就是这个范围。
    for (const e of after.slice(elementsBefore).filter((x) => x.whose === 'B')) {
      expect(e.playCalls, `乙的元素 #${e.seq} 从头到尾 0 次 play()`).toBe(0)
      expect(e.playedRanges, `乙的元素 #${e.seq} 从来没有真的播过（38e 复跑里这里是 1 段、currentTime 0.0047 s）`).toBe(0)
    }

    const popover = await openJukeboxPopover(page)
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(SET_A.title)
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    expect(errors).toEqual([])
  })

  test('④ 点甲那一行的「开始」（点唱机原本在乙）：游玩屏挂载时点唱机手里的是甲，不是乙', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    await jukeboxNext(page, SET_B.title)
    await expectOnlySounding(page, SET_B, '前置：点唱机换到乙并在播')
    await closeJukeboxPopover(page)
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)

    // 游玩期间工具栏与浮层都不可见，点唱机当前曲目只能从它持有的元素读：没被释放（`src` 还在）的元素就是它手里的曲目。
    // 官方 `SelectAndRun` 先把全局选中设成要玩的那份，所以这里一定是甲。
    await expect
      .poll(async () => (await snapshot(page)).filter((e) => e.src !== null).map((e) => e.whose), {
        message: '游玩屏挂载之后，点唱机手里（未释放的元素）只有甲的',
        timeout: 8_000,
      })
      .toEqual(['A'])
    const held = (await snapshot(page)).filter((e) => e.src !== null)
    expect(held[0]!.paused, '进游玩时点唱机让位（App 的 jukebox.pause()），甲的元素暂停').toBe(true)
    expect(errors).toEqual([])
  })

  test('② 用户在点唱机里暂停过、选中就是点唱机当前曲目：从游玩回到选歌页照官方 OnResuming 播放（同一个元素、不新建）', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    // 用户暂停：浮层的播放/暂停键走 `togglePlayPause()` → `pause(true)`，置 `UserPauseRequested`。
    const popover = await openJukeboxPopover(page)
    await popover.getByTestId('jukebox-play-pause').click()
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('播放')
    await closeJukeboxPopover(page)
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)

    const inGameplay = await snapshot(page)
    const held = inGameplay.filter((e) => e.src !== null)
    expect(held.map((e) => e.whose), '前置：点唱机手里是甲的元素').toEqual(['A'])
    expect(inGameplay.every((e) => e.paused), '前置：游玩期间没有任何元素在播').toBe(true)
    const heldIdx = held[0]!.seq - 1

    const returnedAt = await leaveGameplay(page)
    await expect
      .poll(async () => soundingWhose(await snapshot(page)), {
        message: '回到选歌页之后甲的元素出声（官方 `SongSelect.cs:682-687`：用户暂停也播）',
        timeout: 15_000,
      })
      .toEqual(['A'])
    console.log(`[43s ②] 回到选歌页 → 甲续播出声：${Date.now() - returnedAt} ms（${RENDERER}）`)
    const after = await snapshot(page)
    expect(after.length, '续播是同一个元素：不许新建元素').toBe(inGameplay.length)
    expect(after[heldIdx]!.src, '续播的就是游玩前那个元素').toBe(held[0]!.src)
    expect(after[heldIdx]!.currentTime, '从暂停处接着播，不回预览起点').toBeGreaterThanOrEqual(held[0]!.currentTime)

    const popoverAfter = await openJukeboxPopover(page)
    await expect(popoverAfter.getByTestId('jukebox-current-title')).toHaveText(SET_A.title)
    await expect(popoverAfter.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    expect(errors).toEqual([])
  })

  test('②b 用户在点唱机里暂停在乙、从甲进游玩：回到选歌页后乙的元素 0 次 play()，甲出声', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    await jukeboxNext(page, SET_B.title)
    await expectOnlySounding(page, SET_B, '前置：点唱机换到乙并在播')
    const popover = await openJukeboxPopover(page)
    await popover.getByTestId('jukebox-play-pause').click()
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('播放')
    await closeJukeboxPopover(page)
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)

    const inGameplay = await snapshot(page)
    expect(inGameplay.every((e) => e.paused), '前置：游玩期间没有任何元素在播').toBe(true)

    const returnedAt = await leaveGameplay(page)
    await expectReturnSoundsOnlyA(page, inGameplay, returnedAt)
    expect(errors).toEqual([])
  })

  test('③ 选中就是点唱机当前曲目、没有用户暂停：回到选歌页从暂停处续播同一个元素，不新建元素、不回预览起点', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    // 预览起点是 0 s（`PreviewTime: 0`，`previewStartMs` 再提前 30 ms 夹到 0）。等它走过 2 s，「回到预览起点」才和「接着播」分得开。
    await expect
      .poll(async () => (await snapshot(page)).find(isSounding)?.currentTime ?? 0, { message: '前置：甲已经播过预览起点之后 2 s', timeout: 15_000 })
      .toBeGreaterThan(2)
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)

    const inGameplay = await snapshot(page)
    const held = inGameplay.filter((e) => e.src !== null)
    expect(held, '前置：点唱机手里恰好一个元素（甲的）').toHaveLength(1)
    const heldA = held[0]!
    const heldIdx = heldA.seq - 1
    expect(heldA.paused, '前置：进游玩时点唱机让位，甲的元素暂停').toBe(true)
    expect(heldA.currentTime, '前置：暂停位置在预览起点之后').toBeGreaterThan(2)

    const returnedAt = await leaveGameplay(page)
    await expect
      .poll(async () => (await snapshot(page)).some(isSounding), { message: '回到选歌页之后，甲应当重新出声', timeout: 15_000 })
      .toBe(true)
    console.log(`[43s ③] 回到选歌页 → 甲续播出声：${Date.now() - returnedAt} ms（${RENDERER}）`)
    const after = await snapshot(page)
    expect(after.length, '续播是同一个元素：不许新建元素（重新开播会建新元素）').toBe(inGameplay.length)
    expect(after[heldIdx]!.src, '续播的就是游玩前那个元素').toBe(heldA.src)
    expect(after[heldIdx]!.playCalls, '那个元素被 play() 了').toBeGreaterThan(heldA.playCalls)
    expect(after[heldIdx]!.paused).toBe(false)
    expect(after[heldIdx]!.currentTime, '从暂停处接着播：位置不小于暂停时的位置，不是回到预览起点').toBeGreaterThanOrEqual(heldA.currentTime)

    const popover = await openJukeboxPopover(page)
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(SET_A.title)
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    expect(errors).toEqual([])
  })

  test('⑥ 打过甲之后用户暂停、经主菜单再进选歌页（官方 OnEntering）：从预览点重开，用户暂停也播（新元素、旧元素释放）', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    // 打一局甲再回来（`lastSelection` 非空：重新进入时选中恢复走 `selectRow()`，那条路径 `ensurePlaying(id)` 尊重用户暂停——
    // 所以「重开」只可能来自 `onMount` 的 'enter' 分支，不会被它掩盖）。
    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)
    await leaveGameplay(page)
    await expectOnlySounding(page, SET_A, '前置：回到选歌页之后甲在播（OnResuming 强制播放）')
    // 让它走过预览起点（0 s）之后 2 s，「重开回预览点」才和「接着播」分得开。
    await expect
      .poll(async () => (await snapshot(page)).find(isSounding)?.currentTime ?? 0, { message: '前置：甲播过预览起点之后 2 s', timeout: 15_000 })
      .toBeGreaterThan(2)

    // 用户暂停，回主菜单，再进选歌页。
    const popover = await openJukeboxPopover(page)
    await popover.getByTestId('jukebox-play-pause').click()
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('播放')
    await closeJukeboxPopover(page)
    await expect.poll(async () => soundingWhose(await snapshot(page)), { message: '前置：用户暂停后没有元素在播' }).toEqual([])
    const base = await snapshot(page)
    const pausedEl = base.find((e) => e.src !== null)!
    expect(pausedEl.whose, '前置：点唱机手里是甲的元素').toBe('A')
    expect(pausedEl.currentTime, '前置：暂停位置在预览起点之后').toBeGreaterThan(2)
    await goToMenu(page)
    // 主菜单里它仍然暂停（主菜单的 `attemptAutoplay` 走无参 `ensurePlaying()`，尊重用户暂停）：重开只发生在进选歌页那一刻。
    expect((await snapshot(page)).length, '前置：在主菜单里没有新元素').toBe(base.length)
    await enterSongSelectFromMenu(page)
    const enteredAt = Date.now()

    // 官方 `isNewTrack` 恒真 ⇒ `Play(restart: true)`：新元素、从预览点开播、用户暂停也播。
    //  - 旧代码（'enter' 走无参 ensurePlaying()）：用户暂停 ⇒ 保持暂停，没有新元素 ⇒ 红；
    //  - `resume(true)` 变体：复用同一个元素从暂停处接着播，没有新元素、旧元素没释放 ⇒ 红。
    await expect
      .poll(async () => (await snapshot(page)).slice(base.length).filter(isSounding).map((e) => e.whose), {
        message: '进选歌页之后甲的新元素出声（重开）',
        timeout: 15_000,
      })
      .toEqual(['A'])
    console.log(`[43s ⑥] 进选歌页 → 甲重开出声：${Date.now() - enteredAt} ms（${RENDERER}）`)
    const after = await snapshot(page)
    expect(after.length, '重开建了一个新元素').toBe(base.length + 1)
    const restarted = after[base.length]!
    expect(restarted.currentTime, `新元素从预览点附近开播：位置小于暂停时的 ${pausedEl.currentTime.toFixed(2)} s（不是从暂停处接着播）`).toBeLessThan(pausedEl.currentTime)
    expect(after[pausedEl.seq - 1]!.src, '旧元素在重开时被释放（teardown），不是被复用').toBeNull()
    expect(after[pausedEl.seq - 1]!.playCalls, '旧元素没有再被 play()').toBe(pausedEl.playCalls)

    const popoverAfter = await openJukeboxPopover(page)
    await expect(popoverAfter.getByTestId('jukebox-current-title')).toHaveText(SET_A.title)
    await expect(popoverAfter.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    expect(errors).toEqual([])
  })

  test('⑨ 点唱机在播时经主菜单进选歌页：不重开（同一个元素、不新建、位置只增不减）', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    await expect
      .poll(async () => (await snapshot(page)).find(isSounding)?.currentTime ?? 0, { message: '前置：甲播过预览起点之后 2 s', timeout: 15_000 })
      .toBeGreaterThan(2)
    await goToMenu(page)
    const base = await snapshot(page)
    const playing = base.filter(isSounding)
    expect(playing.map((e) => e.whose), '前置：主菜单里甲仍在播（点唱机跨屏不打断）').toEqual(['A'])
    const el = playing[0]!

    await enterSongSelectFromMenu(page)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2, { timeout: 15_000 })
    await expect(page.locator('.ss-row.active')).toHaveCount(1, { timeout: 15_000 })

    // 观察 2.5 s：官方 `ensurePlayingSelected()` 在 `track.IsRunning` 时什么都不做（`SongSelect.cs:498`）。
    const deadline = Date.now() + 2_500
    let reads = 0
    let last = el.currentTime
    do {
      const now = await snapshot(page)
      reads++
      expect(now.length, '不许建新元素（重开会建）').toBe(base.length)
      const cur = now[el.seq - 1]!
      expect(cur.src, '同一个元素没被释放').toBe(el.src)
      expect(cur.paused, '仍在播').toBe(false)
      expect(cur.playCalls, '没有被再次 play()').toBe(el.playCalls)
      expect(cur.currentTime, '位置只增不减（没回到预览点）').toBeGreaterThanOrEqual(last)
      last = cur.currentTime
      await page.waitForTimeout(100)
    } while (Date.now() < deadline)
    expect(reads).toBeGreaterThanOrEqual(10)
    expect(last, '位置确实一直在走').toBeGreaterThan(el.currentTime)
    expect(errors).toEqual([])
  })

  test('⑦（D168）打完甲、回主菜单、点唱机换到乙、再进选歌页：选中在乙的集合里，乙不被打断，甲的元素 0 次 play()', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(installJukeboxAudioProbe)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, SETS_AB)

    // 打一局甲（`lastSelection` = 甲）并回来，再回主菜单。
    await rowOf(rows, SET_A).click()
    await expectOnlySounding(page, SET_A, '前置：甲稳定在播')
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)
    await leaveGameplay(page)
    await expectOnlySounding(page, SET_A, '前置：回到选歌页之后甲在播')
    await goToMenu(page)

    // 主菜单里点唱机换到乙（工具栏在主菜单上照常显示）。
    await jukeboxNext(page, SET_B.title)
    await expectOnlySounding(page, SET_B, '前置：点唱机在主菜单里换到乙并在播')
    await closeJukeboxPopover(page)
    const base = await snapshot(page)
    const heldB = base.filter((e) => e.src !== null)
    expect(heldB.map((e) => e.whose), '前置：点唱机手里只有乙的元素').toEqual(['B'])

    await enterSongSelectFromMenu(page)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2, { timeout: 15_000 })
    // 官方：全局选中 = 点唱机当前曲目，进选歌页时选中是乙（`MusicController.cs:513-514`）。43s 之前：恢复效果把选中拉回甲。
    await expect(rowOf(page.getByTestId('beatmap-set'), SET_B), '进选歌页之后选中的是点唱机当前那首（乙）：乙的集合面板展开').toHaveAttribute('aria-expanded', 'true', { timeout: 15_000 })
    await expect(page.locator('.ss-row.active')).toHaveCount(1)

    // 乙不被打断：元素还是同一个、没被释放、在播、`play()` 次数不变；没有新元素；甲的元素一次都没被 play()。
    const deadline = Date.now() + 2_500
    let reads = 0
    do {
      const now = await snapshot(page)
      reads++
      expect(now.length, '不许建新元素（43s 之前：选中被拉回甲，点唱机切回甲，建了甲的新元素）').toBe(base.length)
      const b = now[heldB[0]!.seq - 1]!
      expect(b.src, '乙的元素没被释放').toBe(heldB[0]!.src)
      expect(b.paused, '乙的元素仍在播').toBe(false)
      expect(b.playCalls, '乙的元素没有被再次 play()').toBe(heldB[0]!.playCalls)
      for (const [i, before] of base.entries()) {
        if (before.whose === 'A') expect(now[i]!.playCalls, `甲的元素 #${before.seq} 0 次 play()`).toBe(before.playCalls)
      }
      await page.waitForTimeout(100)
    } while (Date.now() < deadline)
    expect(reads).toBeGreaterThanOrEqual(10)

    const popover = await openJukeboxPopover(page)
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(SET_B.title)
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    expect(errors).toEqual([])
  })

  test('⑧ 从结算页回来：用户暂停过、甲打到结算、点「返回选歌」⇒ 照官方 OnResuming 播放同一个元素，从暂停处接着播（不新建、不回预览点）', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    await page.addInitScript(installJukeboxAudioProbe)
    await installTrackTimeCapture(page)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    // 谱面只有一个物件、在 1.5 s：精确点一下就打完，结算页出现。音频 40 s，点唱机的元素够长。
    const rows = await importSets(page, [SET_RESULTS])

    await rowOf(rows, SET_RESULTS).click()
    await expectOnlySounding(page, SET_RESULTS, '前置：甲稳定在播')
    await expect
      .poll(async () => (await snapshot(page)).find(isSounding)?.currentTime ?? 0, { message: '前置：甲播过预览起点之后 2 s', timeout: 15_000 })
      .toBeGreaterThan(2)
    // 用户暂停（置 UserPauseRequested）：回来要被 `resume(true)` 清掉并接着播；「走 'enter'」的变体会重开成新元素。
    const popover = await openJukeboxPopover(page)
    await popover.getByTestId('jukebox-play-pause').click()
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('播放')
    await closeJukeboxPopover(page)
    await expect.poll(async () => soundingWhose(await snapshot(page)), { message: '前置：用户暂停后没有元素在播' }).toEqual([])

    await clickStart(page, rows, SET_RESULTS)
    await waitForGameplayPlaying(page)
    // 精确点一下那个圆（与 `gameplay-osu-tracer.spec.ts` 同一个共用实现：`playCirclesPreciselyUntilTimedIn`）。
    await playSingleCircleToResults(page, testInfo, SET_RESULTS.lastObjectMs)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
    const restarts = testInfo.annotations.filter((a) => a.type === 'precise-click-attempt-invalid').length
    console.log(`[43s ⑧] 结算页出现（精确点击重开 ${restarts} 次）`)

    const atResults = await snapshot(page)
    const held = atResults.filter((e) => e.src !== null)
    expect(held, '前置：结算页上点唱机手里恰好一个元素（甲的）').toHaveLength(1)
    const heldA = held[0]!
    expect(heldA.paused, '前置：结算页上没有元素在播').toBe(true)
    expect(heldA.currentTime, '前置：暂停位置在预览起点之后').toBeGreaterThan(2)

    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    const returnedAt = Date.now()

    await expect
      .poll(async () => soundingWhose(await snapshot(page)), { message: '从结算页回来之后甲的元素出声（官方 OnResuming：用户暂停也播）', timeout: 15_000 })
      .toEqual(['A'])
    console.log(`[43s ⑧] 从结算页回到选歌页 → 甲续播出声：${Date.now() - returnedAt} ms（${RENDERER}）`)
    const after = await snapshot(page)
    expect(after.length, "续播是同一个元素：不许新建元素（'enter' 的重开会建）").toBe(atResults.length)
    expect(after[heldA.seq - 1]!.src, '续播的就是结算页上那个元素').toBe(heldA.src)
    expect(after[heldA.seq - 1]!.playCalls, '那个元素被 play() 了').toBeGreaterThan(heldA.playCalls)
    expect(after[heldA.seq - 1]!.currentTime, '从暂停处接着播，不回预览点').toBeGreaterThanOrEqual(heldA.currentTime)

    const popoverAfter = await openJukeboxPopover(page)
    await expect(popoverAfter.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    expect(errors).toEqual([])
  })
})
