// 16b S4：选歌页与过渡屏共用的三样东西，以及选歌页的列表加载层。
//
//   1. 共享返回钮（`src/shell/ScreenBackButton.svelte`）：两屏的返回钮是同一个组件，包围盒逐位一致（1280×720 / 1024×768 / 360×640）；
//   2. 共享星级缓存（`src/shell/beatmapDifficultyCache.ts`，官方 `BeatmapDifficultyCache` 全局唯一一份）：选歌页算过的 `(难度, 模式, mods)`，
//      过渡屏命中它、不再进计算器；缓存活过选歌页的重新挂载；换 mods 后取到新值；
//   3. D248：过渡屏的标题、艺术家、难度名是直体（官方 `OsuFont.cs:96-101` 的 `getItalics()` 恒为 false）；
//   4. 列表加载层（官方 `BeatmapCarousel.cs:780-803`）：首次进入立即出现并压暗列表，从游玩回来 250 ms 去抖；读得快就一次都不闪；读完后列表从压暗恢复。
//   5. 星级缓存的作废（官方 `BeatmapDifficultyCache.Invalidate`）：删除集合 / 导入替换之后，旧内容身份的星级条目归零；
//   6. 列表恢复补间从压暗的当前亮度起步（官方压暗与恢复都是颜色补间，从各自开始那一刻的当前颜色走）。
//
// 每条用例头注释写「拔线」：在 `.tmp/16b-m*-mut/` 副本里拔掉哪一根线必须变红（补丁见 `.tmp/16b-s4/unplug.tmp.mjs`）。
// 时钟：过渡屏用手动时钟（`installLoaderClock`）；列表加载层的用例量的是真实定时器（250 ms 去抖、压暗的 1000 ms 过渡），不依赖它。

import { expect, test, type Page } from '@playwright/test'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  expectedDisplay,
  expectDifficultyDelayEngaged,
  expectFooterBackAligned,
  difficultyDelayHits,
  installDifficultyDelayHook,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  setDifficultyDelay,
  startFromSelect,
  type LoaderFixture,
} from './helpers/loader16b'
import { gotoSongSelect, playFromMainMenu, reloadToSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { expandSet, selectDifficulty } from './helpers/songSelect43o'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { deleteSetViaMenu } from './helpers/panelMenu293'

test.setTimeout(150_000)

async function setup(page: Page): Promise<{ fixture: LoaderFixture; errors: string[] }> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await installDifficultyDelayHook(page)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  return { fixture: DEFAULT_FIXTURE, errors }
}

async function toggleMods(page: Page, acronyms: readonly string[]): Promise<void> {
  await openSongSelectMods(page)
  for (const acronym of acronyms) await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
  await closeSongSelectMods(page)
}

/** 确保这些 mod 处于选中：已经选中的不再点（点了是取消，22m 起离开选歌页后 mod 会保留），没选中的才点。 */
async function ensureMods(page: Page, acronyms: readonly string[]): Promise<void> {
  await openSongSelectMods(page)
  for (const acronym of acronyms) {
    const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
    if (!(await chip.evaluate((node) => node.classList.contains('active')))) await chip.click()
    await expect(chip).toHaveClass(/active/)
  }
  await closeSongSelectMods(page)
}

// ---------------------------------------------------------------------------------------------
// 1. 共享返回钮
// ---------------------------------------------------------------------------------------------

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 360, height: 640 },
]) {
  test.describe(`16b S4 共享返回钮（${viewport.width}×${viewport.height}）`, () => {
    test.use({ viewport })

    // 拔线：过渡屏改回自己的一份样式并偏几像素（`PlayerLoader.svelte` 不用 `ScreenBackButton`，自画一个 `.loader-back` 且 `left` 多 3 px）
    // → 包围盒不再逐位相同，且 `screen-back-button` 类断言红；恢复 `.loader-back`（共享组件被绕过）同理红。
    test('过渡屏与选歌页的返回钮包围盒逐位一致，且是同一个组件的两个实例（同类名、同计算样式）', async ({ page }) => {
      const { errors } = await setup(page)
      const styleOf = (testid: string) =>
        page.getByTestId(testid).evaluate((el) => {
          const cs = getComputedStyle(el)
          return {
            sharedClass: el.classList.contains('screen-back-button'),
            radius: cs.borderTopLeftRadius,
            background: cs.backgroundColor,
            color: cs.color,
            fontSize: cs.fontSize,
            paddingLeft: cs.paddingLeft,
            width: cs.width,
            height: cs.height,
            cursor: cs.cursor,
            text: el.textContent?.trim() ?? '',
          }
        })
      const selectStyle = await styleOf('footer-back')
      expect(selectStyle.sharedClass, '选歌页的返回钮是共享组件').toBe(true)

      // 逐位：容差 0（`expectFooterBackAligned` 对每个分量断言 |差| ≤ 0）。
      const { songSelect, loader } = await expectFooterBackAligned(page, 0)
      expect(loader).toEqual(songSelect)

      const loaderStyle = await styleOf('loader-back')
      expect(loaderStyle.sharedClass, '过渡屏的返回钮也是共享组件').toBe(true)
      expect(loaderStyle).toEqual(selectStyle)
      expect(loaderStyle.text).toBe('返回')

      // 官方单位换算后的绝对值（`songSelectMetrics`：u = 视口缩放；宽 240 单位、高 50 单位、边距 12 单位）：1280×720 的读数写死核对。
      if (viewport.width === 1280) {
        expect(loader.x).toBeCloseTo(10.7, 1)
        expect(loader.y).toBeCloseTo(664.9, 1)
        expect(loader.width).toBeCloseTo(213.3, 1)
        expect(loader.height).toBeCloseTo(44.4, 1)
      }
      // 命中区外扩：屏幕最左下角的那个像素也点得中它（`ScreenBackButton.cs:24-33`；`::before` 向左、向下各延伸一个屏幕边距）。
      const cornerHit = await page.evaluate(({ height }) => document.elementFromPoint(1, height - 1)?.closest('[data-testid="loader-back"]') !== null, viewport)
      expect(cornerHit, '左下角像素落在返回钮的命中区里').toBe(true)
      expect(errors).toEqual([])
    })
  })
}

// ---------------------------------------------------------------------------------------------
// 2. 共享星级缓存
// ---------------------------------------------------------------------------------------------

interface StarCacheSnapshot {
  size: number
  keys: string[]
  hits: number
  misses: number
  writes: number
  calculations: string[]
}

async function starSnapshot(page: Page): Promise<StarCacheSnapshot> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __ow16bStarCache?: { snapshot: () => StarCacheSnapshot } }).__ow16bStarCache
    if (!hook) throw new Error('__ow16bStarCache 钩子不在')
    return hook.snapshot()
  })
}

/** 诊断记录里 `模式|mods` 为 `key` 的条数（`osu|HR`、`osu|`）。 */
function calculationCount(snapshot: StarCacheSnapshot, key: string): number {
  return snapshot.calculations.filter((entry) => entry === key).length
}

/** 等选歌页的星级计算安静下来：诊断记录的条数连续 3 次（间隔 250 ms，> 150 ms 防抖）不变。 */
async function settleStarCalculations(page: Page): Promise<StarCacheSnapshot> {
  let previous = -1
  let stable = 0
  const deadline = Date.now() + 20_000
  for (;;) {
    const snapshot = await starSnapshot(page)
    if (snapshot.calculations.length === previous) stable += 1
    else stable = 0
    previous = snapshot.calculations.length
    if (stable >= 3) return snapshot
    if (Date.now() > deadline) throw new Error('星级计算一直没有安静下来')
    await page.waitForTimeout(250)
  }
}

/**
 * 等某个键进了全局缓存。选歌页对选中难度的无 mod 请求有 150 ms 防抖，点 HR 来得早会把它取消（官方 `BeatmapDifficultyCache` 同样「mods 一变就取消在途」），
 * 所以「无 mod 的值已在缓存里」要显式等，不能当成既成事实。
 */
async function waitForStarKey(page: Page, suffix: string): Promise<void> {
  await expect.poll(async () => (await starSnapshot(page)).keys.some((key) => key.endsWith(suffix)), { timeout: 20_000, message: `全局缓存里等一个以 ${suffix} 结尾的键` }).toBe(true)
}

test.describe('16b S4 共享星级缓存', () => {
  // 拔线：过渡屏改回各算各的（`PlayerLoader.svelte` 的 `followLoaderStars` 传私有缓存，或 `starIdentity` 恒为 null）→ 过渡屏要重新进计算器：
  // worker 被拖 4 s，胶囊在这 4 s 里只能显示库里存的 3.18，第一条断言红；诊断记录里 `osu|HR` 多一条。
  test('选歌页算过 HR 之后，过渡屏命中同一份缓存：worker 被拖慢也立刻显示 HR 的星级，计算器一次都没再调用', async ({ page }) => {
    const { fixture, errors } = await setup(page)
    const hr = await expectedDisplay(fixture, ['HR'])
    const unmodded = await expectedDisplay(fixture, [])
    expect(hr.stars, '夹具星级要能区分 HR 与无 mod').not.toBe(unmodded.stars)

    await waitForStarKey(page, '|osu|') // 先让无 mod 的值进缓存，再点 HR（见 `waitForStarKey`）
    await toggleMods(page, ['HR'])
    await expect(page.getByTestId('selected-star')).toHaveText(`${hr.stars}`, { timeout: 20_000 })
    const settled = await settleStarCalculations(page)
    const hrCalculations = calculationCount(settled, 'osu|HR')
    expect(hrCalculations, '选歌页算过 HR').toBeGreaterThanOrEqual(1)
    expect(settled.keys.some((key) => key.endsWith('|osu|HR')), '缓存键里有 mods：…|osu|HR').toBe(true)
    expect(settled.keys.some((key) => key.endsWith('|osu|')), '无 mod 的键也在（…|osu|）').toBe(true)

    // 此后任何一次真正进计算器的请求都要等 4 s；命中缓存的不受影响。
    await setDifficultyDelay(page, 4_000)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible()
    await expect(page.getByTestId('loader-stars-value')).toHaveText(hr.stars, { timeout: 2_000 })

    const after = await starSnapshot(page)
    expect(calculationCount(after, 'osu|HR'), '过渡屏没有再把 HR 送进计算器').toBe(hrCalculations)
    expect(after.calculations.length, '整条链上没有任何新的计算').toBe(settled.calculations.length)
    expect(after.hits, '过渡屏那一次是缓存命中').toBeGreaterThan(settled.hits)
    expect(after.keys.slice().sort(), '没有多出新键').toEqual(settled.keys.slice().sort())
    expect(errors).toEqual([])
  })

  // 拔线：缓存放回组件实例里（`beatmapDifficultyCache` 每次导入都是新的 / `SongSelect` 自带 `new StarRatingCache()`）→ 回到选歌页后重新计算，
  // `osu|` 与 `osu|HR` 的条数增加，红；`starRatingCacheKey` 去掉 mods → 换 mods 后取到旧值，红。
  test('缓存活过选歌页的重新挂载：回到选歌页后切回无 mod 与 HR 都是命中；换 mods（DT）后过渡屏取到新值且只算一次', async ({ page }) => {
    const { fixture, errors } = await setup(page)
    const hr = await expectedDisplay(fixture, ['HR'])
    const dt = await expectedDisplay(fixture, ['DT'])
    const unmodded = await expectedDisplay(fixture, [])
    expect(new Set([hr.stars, dt.stars, unmodded.stars]).size, '三组 mods 的星级互不相同').toBe(3)

    // 第一轮：HR。
    await waitForStarKey(page, '|osu|') // 先让无 mod 的值进缓存，再点 HR（见 `waitForStarKey`）
    await toggleMods(page, ['HR'])
    await expect(page.getByTestId('selected-star')).toHaveText(`${hr.stars}`, { timeout: 20_000 })
    const settled = await settleStarCalculations(page)
    await startFromSelect(page)
    await expect(page.getByTestId('loader-stars-value')).toHaveText(hr.stars, { timeout: 20_000 })
    expect(calculationCount(await starSnapshot(page), 'osu|HR'), '过渡屏没有再算 HR').toBe(calculationCount(settled, 'osu|HR'))

    // 回选歌页（组件重新挂载）。22m 起 `activeMods` 在离开选歌页之后保留（`src/mods/activeMods.ts`），所以 HR 还选着；
    // 无 mod 的值仍在全局缓存里，要切回无 mod 就先把 HR 取消（点掉），再等无 mod 的星级。
    await page.getByTestId('loader-back').click()
    await advanceLoaderClock(page, 400)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await expect(loaderRoot(page)).toHaveCount(0)
    await openSongSelectMods(page)
    await expect(page.getByTestId('mod-chip-hr'), 'HR 在离开选歌页之后仍选中（22m）').toHaveClass(/active/)
    await closeSongSelectMods(page)
    await toggleMods(page, ['HR']) // 取消 HR：这里 HR 已选中，点它就是取消
    await expect(page.getByTestId('selected-star')).toHaveText(`${unmodded.stars}`, { timeout: 20_000 })
    await ensureMods(page, ['HR'])
    await expect(page.getByTestId('selected-star')).toHaveText(`${hr.stars}`, { timeout: 20_000 })
    const remounted = await settleStarCalculations(page)
    expect(calculationCount(remounted, 'osu|HR'), '重新挂载后再选 HR 是命中，没有新的 HR 计算').toBe(calculationCount(settled, 'osu|HR'))
    expect(calculationCount(remounted, 'osu|'), '重新挂载后无 mod 也是命中').toBe(calculationCount(settled, 'osu|'))
    expect(remounted.hits, '这两次是命中').toBeGreaterThan(settled.hits)

    // 第二轮：换成 DT（先把 HR 点掉）。
    await toggleMods(page, ['HR', 'DT'])
    await expect(page.getByTestId('selected-star')).toHaveText(`${dt.stars}`, { timeout: 20_000 })
    const withDt = await settleStarCalculations(page)
    const dtCalculations = calculationCount(withDt, 'osu|DT')
    expect(dtCalculations, '选歌页算过 DT').toBeGreaterThanOrEqual(1)
    await startFromSelect(page)
    await expect(page.getByTestId('loader-stars-value')).toHaveText(dt.stars, { timeout: 20_000 })
    const final = await starSnapshot(page)
    expect(calculationCount(final, 'osu|DT'), '换 mods 后过渡屏取到新值，且 DT 只算了选歌页那几次').toBe(dtCalculations)
    expect(final.keys.filter((key) => key.endsWith('|osu|DT')).length, 'DT 的键只有一个').toBe(1)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 3. D248：过渡屏三处直体
// ---------------------------------------------------------------------------------------------

test.describe('16b S4 D248 直体', () => {
  // 拔线：恢复任何一处 `font-style: italic`（标题 / 艺术家 / 难度名各一根）→ 对应那一条红；整棵子树里没有斜体的断言兜住新增的斜体。
  test('过渡屏的标题、艺术家、难度名都是直体，整个过渡屏里没有任何斜体元素', async ({ page }) => {
    const { errors } = await setup(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible()
    await expect(page.getByTestId('loader-title')).toHaveText(DEFAULT_FIXTURE.title)
    const fontStyle = (testid: string) => page.getByTestId(testid).evaluate((el) => getComputedStyle(el).fontStyle)
    expect(await fontStyle('loader-title'), '标题（官方 36 号）').toBe('normal')
    expect(await fontStyle('loader-artist'), '艺术家（官方 26 号）').toBe('normal')
    expect(await fontStyle('loader-difficulty'), '难度名（官方 26 号）').toBe('normal')
    const slanted = await loaderRoot(page).evaluate((root) =>
      [root, ...Array.from(root.querySelectorAll('*'))].filter((el) => getComputedStyle(el).fontStyle !== 'normal').map((el) => el.getAttribute('data-testid') ?? el.tagName),
    )
    expect(slanted, '过渡屏里没有斜体元素').toEqual([])
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 4. 选歌页列表加载层
// ---------------------------------------------------------------------------------------------

/**
 * 页内探针：用 MutationObserver 记下加载分支的外框（`list-loading`）、加载层（`list-loading-layer`）、真正的列表（`beatmap-sets`）进出 DOM 的时刻（`performance.now()`），
 * 列表进来的那一刻同时读它身上的 CSS 动画（名字、时长、关键帧里的 filter）。
 */
async function installListLoadingProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    interface Entry {
      type: string
      t: number
      animations?: Array<{ name: string; duration: number; filters: string[] }>
      undimFrom?: string
    }
    const log: Entry[] = []
    ;(window as unknown as { __owListLoadingLog: Entry[] }).__owListLoadingLog = log
    // 268：250 ms 定时器排下的时刻（`timer-250`）。外框进 DOM 与去抖计时器起点在同一个任务里，但 MutationObserver 的回调要等这个任务的同步工作做完，
    // 晚多少取决于同一个任务里后面还有什么（谁先付这一帧的布局账）。去抖的下界要从计时器起点量，才是「定时器不会提前」那个确定的下界。
    const nativeSetTimeout = window.setTimeout.bind(window)
    ;(window as unknown as { setTimeout: (handler: TimerHandler, ms?: number, ...args: unknown[]) => number }).setTimeout = (handler, ms, ...args) => {
      if (ms === 250) log.push({ type: 'timer-250', t: performance.now() })
      return nativeSetTimeout(handler, ms, ...args)
    }
    const watched: Array<[string, string, string]> = [
      ['list-loading', 'frame-in', 'frame-out'],
      ['list-loading-layer', 'layer-in', 'layer-out'],
      ['beatmap-sets', 'list-in', 'list-out'],
    ]
    function visit(node: Node, added: boolean): void {
      if (!(node instanceof Element)) return
      for (const [testid, inType, outType] of watched) {
        const hits = node.matches(`[data-testid="${testid}"]`) ? [node] : Array.from(node.querySelectorAll(`[data-testid="${testid}"]`))
        for (const el of hits) {
          const entry: Entry = { type: added ? inType : outType, t: performance.now() }
          if (added && testid === 'beatmap-sets') {
            entry.undimFrom = (el as HTMLElement).style.getPropertyValue('--ss-undim-from')
            entry.animations = el.getAnimations().map((animation) => ({
              name: (animation as CSSAnimation).animationName ?? '',
              duration: Number(animation.effect?.getTiming().duration ?? 0),
              filters: (animation.effect as KeyframeEffect).getKeyframes().map((frame) => String(frame.filter ?? '')),
            }))
          }
          log.push(entry)
        }
      }
    }
    new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => visit(node, true))
        record.removedNodes.forEach((node) => visit(node, false))
      }
    }).observe(document, { childList: true, subtree: true })
  })
}

/**
 * 清掉谱面库的轻量索引（`meta`），原始 .osz 留着：下一次进选歌页走 `reconcileLibrary` 的自愈重建（`library.ts`），
 * 重建要为每个难度算一次星级——经过被拖慢的 worker（`installDifficultyDelayHook`），所以「读谱面库」这件事可以被确定性地拖长。走的是产品里真实的路径，没有为测试加任何开关。
 */
async function clearLibraryMeta(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('meta', 'readwrite')
          tx.objectStore('meta').clear()
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
  )
}

interface ProbeEntry {
  type: string
  t: number
  animations?: Array<{ name: string; duration: number; filters: string[] }>
  undimFrom?: string
}

async function listLoadingLog(page: Page): Promise<ProbeEntry[]> {
  return page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as { __owListLoadingLog: unknown[] }).__owListLoadingLog)) as ProbeEntry[])
}

function firstOf(log: readonly ProbeEntry[], type: string): ProbeEntry | undefined {
  return log.find((entry) => entry.type === type)
}

/**
 * 从选歌页回主菜单、再从主菜单进选歌页：选歌页是新实例，但 `App` 还记得刚打的那个难度（`lastSelection`）⇒ 挂载时「有可恢复的选中」。
 * 这是现在唯一一条「新挂载 + 有可恢复选中」的路径（官方 `SongSelect.criteriaChanged` 里 `isSelectionValid` 为真的那一支，`SongSelect.cs:874-885`）：
 * 129 之后，游玩 / 结算 / 过渡屏返回选歌页是同一个实例的恢复（官方 `OnResuming`，`SongSelect.cs:671-689`，不调 `carousel.Filter`），不再重读库。
 */
async function reenterSongSelectFromMenu(page: Page): Promise<void> {
  await page.getByTestId('toolbar-home').click()
  await playFromMainMenu(page)
}

async function setupListLoading(page: Page): Promise<{ errors: string[] }> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await installListLoadingProbe(page)
  await installDifficultyDelayHook(page)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  return { errors }
}

test.describe('16b S4 选歌页列表加载层', () => {
  // 拔线：加载层不画（`{#if listLoadingShown}` 恒假）→ `list-loading-layer` 一直不出现，第一条断言红；
  // 立即出现改成永远 250 ms 去抖（`begin(initialSelection === null)` 改 `begin(false)`）→ 出现间隔 ≥ 250 ms，间隔断言红；
  // 压暗摘掉（`is-dimmed` 不加）→ `brightness(0.5)` 断言红；读完后不恢复（`is-undimming` 不加）→ 列表上没有 `ss-list-undim` 动画，红。
  test('首次进入（没有可恢复的选中）：读库期间加载层立即出现并把列表外框压暗到 0.5；读完后层消失，列表从 0.5 用 500 ms 恢复', async ({ page }) => {
    const { errors } = await setupListLoading(page)
    await clearLibraryMeta(page)
    await setDifficultyDelay(page, 3_000)
    await reloadToSongSelect(page)

    // 读库期间：外框在、真正的列表还没有；加载层出现，里面是共享的加载指示。
    await expect(page.getByTestId('list-loading')).toBeVisible()
    await expect(page.getByTestId('beatmap-sets')).toHaveCount(0)
    await expect(page.getByTestId('list-loading-layer')).toBeVisible({ timeout: 2_000 })
    await expect(page.getByTestId('list-loading-spinner')).toBeVisible()
    await expect(page.getByTestId('list-loading')).toHaveAttribute('data-layer', 'shown')
    // 压暗：官方 `Scroll.FadeColour(Gray(0.5), 1000, OutQuint)`——终值 brightness(0.5)，过渡时长 1 s、OutQuint。
    const scroll = page.getByTestId('list-loading-scroll')
    await expect.poll(() => scroll.evaluate((el) => getComputedStyle(el).filter), { timeout: 3_000 }).toBe('brightness(0.5)')
    const transition = await scroll.evaluate((el) => {
      const cs = getComputedStyle(el)
      return { property: cs.transitionProperty, duration: cs.transitionDuration, easing: cs.transitionTimingFunction }
    })
    expect(transition).toEqual({ property: 'filter', duration: '1s', easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
    // 加载指示不被压暗：层与 `Scroll` 是兄弟，不在被压暗的元素里。
    expect(await page.getByTestId('list-loading-spinner').evaluate((el, scrollEl) => scrollEl !== null && !scrollEl.contains(el), await scroll.elementHandle())).toBe(true)

    // 读完：外框与层都没了，真正的列表在。
    await expect(page.getByTestId('beatmap-sets')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('list-loading')).toHaveCount(0)
    await expect(page.getByTestId('list-loading-layer')).toHaveCount(0)
    await expectDifficultyDelayEngaged(page)
    const log = await listLoadingLog(page)
    const frameIn = firstOf(log, 'frame-in')
    const layerIn = firstOf(log, 'layer-in')
    const listIn = firstOf(log, 'list-in')
    expect(frameIn && layerIn && listIn, `探针记录：${JSON.stringify(log)}`).toBeTruthy()
    // 立即显示：外框进 DOM 到层进 DOM 之间只隔一个 0 ms 定时器，远小于 250 ms 去抖。
    expect(layerIn!.t - frameIn!.t, '首次进入：加载层立即出现（不是 250 ms 去抖）').toBeLessThan(220)
    expect(listIn!.t - frameIn!.t, '读库确实被拖了约 3 s').toBeGreaterThan(2_500)
    // 恢复：真正的列表一进 DOM 就带着 500 ms 的 ss-list-undim 动画，从 brightness(0.5) 到 brightness(1)。
    // Svelte 会给 keyframes 名加作用域前缀（`svelte-<hash>-ss-list-undim`），所以按后缀认。
    const undim = listIn!.animations?.find((animation) => animation.name.endsWith('ss-list-undim'))
    expect(undim, `列表上的动画：${JSON.stringify(listIn!.animations)}`).toBeTruthy()
    expect(undim!.duration).toBe(500)
    expect(undim!.filters[1], '终点亮度 1').toBe('brightness(1)')
    // 起点 = 层可见了多久就压暗到哪：读库约 3 s > 1000 ms，压暗早已到位 ⇒ 0.5（独立算出的值，见下一条用例）。
    expect(Number(listIn!.undimFrom), '压暗到位之后读完，恢复补间从 0.5 起步').toBeCloseTo(0.5, 3)
    await expect.poll(() => page.getByTestId('beatmap-sets').evaluate((el) => getComputedStyle(el).filter), { timeout: 3_000 }).toBe('none')
    expect(errors).toEqual([])
  })

  // 官方：从游玩 / 结算回到选歌页是 `OnResuming`（`SongSelect.cs:671-689`），只 `FadeIn`、`onArrivingAtScreen`、`ensureGlobalBeatmapValid`、`detailsArea.Refresh`、放音乐，
  // 不调 `carousel.Filter`，所以没有 `loading.Show()`（`BeatmapCarousel.cs:780-803`，只在 `Filter` 里）。129 之后本仓同样：选歌页留在屏幕栈里，回来是恢复，不重读库。
  // 拔线：恢复路径重新读库并开加载层（`arriveAtScreen` 的恢复分支里 `loading = true` + `listLoadingGate.begin(false)` + `refresh()`）→ 外框 / 层出现、列表被换掉，本条红。
  test('从游玩回来（官方 OnResuming，不重新过滤）：即使索引被清空、读库被拖慢，也不出现外框与加载层，列表一直在 DOM 里立即可用', async ({ page }) => {
    const { errors } = await setupListLoading(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible()
    // 留在过渡屏上把索引清掉、把 worker 拖到 2 s：若回来时重读库，这里会慢到足以显示加载层（对照下面「再次进入」的用例）。
    await clearLibraryMeta(page)
    await setDifficultyDelay(page, 2_000)
    const before = (await listLoadingLog(page)).length
    await page.getByTestId('loader-back').click()
    await advanceLoaderClock(page, 400)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('song-select')).not.toHaveAttribute('data-suspended', 'true')
    // 立即可用：回来的第一刻列表就在、没有外框；再等过加载层本该出现的时刻（250 ms 去抖之后），仍然没有。
    await expect(page.getByTestId('beatmap-sets')).toBeVisible()
    await expect(page.getByTestId('list-loading')).toHaveCount(0)
    await page.waitForTimeout(900)
    await expect(page.getByTestId('list-loading')).toHaveCount(0)
    await expect(page.getByTestId('list-loading-layer')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-sets')).toBeVisible()
    // 探针：回来之后列表节点没进出过 DOM、外框与层都没出现过。
    const sinceReturn = (await listLoadingLog(page)).slice(before)
    expect(sinceReturn.filter((entry) => ['frame-in', 'layer-in', 'list-in', 'list-out'].includes(entry.type)), `回来之后的探针记录：${JSON.stringify(sinceReturn)}`).toEqual([])
    expect(errors).toEqual([])
  })

  // 拔线：去抖摘掉（`loadingLayerDelayMs` 恒 0）→ 读得快也闪一下，第一条红；
  // 去抖加长或取消待决计划摘掉（`finish()` 不 `cancelScheduled`）→ 250 ms 点上层才出现，层在列表之后才进 DOM，红。
  test('再次进入选歌页（从主菜单，有可恢复的选中）：读得快（< 250 ms）加载层一次都不出现', async ({ page }) => {
    const { errors } = await setupListLoading(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible()
    await page.getByTestId('loader-back').click()
    await advanceLoaderClock(page, 400)
    await expect(page.getByTestId('song-select')).toBeVisible()
    await reenterSongSelectFromMenu(page)
    await expect(page.getByTestId('beatmap-sets')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('song-select')).toBeVisible()

    const log = await listLoadingLog(page)
    // 这一次挂载：外框出现过（读库这件事确实发生了），层一次都没出现。
    const frames = log.filter((entry) => entry.type === 'frame-in')
    expect(frames.length, `读库期间外框出现过：第一次进入 + 再次进入这一次（探针记录：${JSON.stringify(log)}）`).toBeGreaterThanOrEqual(2)
    const returnFrameIn = frames[frames.length - 1]!
    const returnListIn = log.find((entry) => entry.type === 'list-in' && entry.t >= returnFrameIn.t)
    expect(returnListIn, '再次进入之后列表进了 DOM').toBeTruthy()
    // 前提：这一次读库确实比 250 ms 快——否则这条用例证明不了什么（环境慢到读库超过去抖时，直接红在这里，而不是悄悄变成另一个用例）。
    expect(returnListIn!.t - returnFrameIn.t, '前提：这一次读库用时').toBeLessThan(250)
    const layersDuringReturn = log.filter((entry) => entry.type === 'layer-in' && entry.t >= returnFrameIn.t)
    expect(layersDuringReturn, '读得快：层一次都不出现').toEqual([])
    // 读得快 → 列表也不带压暗恢复的动画（层没出现过就没有压暗可恢复）。
    expect(returnListIn!.animations?.some((animation) => animation.name.endsWith('ss-list-undim')) ?? false).toBe(false)
    expect(errors).toEqual([])
  })

  // 拔线：同上（去抖摘掉 → 间隔小于 250）；`initialSelection === null` 判据写反（有选中也立即显示）→ 间隔小于 250，红。
  test('再次进入选歌页（从主菜单，有可恢复的选中）、读库很慢：加载层在外框出现 250 ms 之后才出现（官方 250 ms 去抖），读完后消失', async ({ page }) => {
    const { errors } = await setupListLoading(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible()
    // 留在过渡屏上把索引清掉、把 worker 拖到 2 s：再次进选歌页时读库要走重建，慢。
    const hitsBefore = await difficultyDelayHits(page)
    await clearLibraryMeta(page)
    await setDifficultyDelay(page, 2_000)
    await page.getByTestId('loader-back').click()
    await advanceLoaderClock(page, 400)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await reenterSongSelectFromMenu(page)

    await expect(page.getByTestId('list-loading-layer')).toBeVisible({ timeout: 3_000 })
    await expectDifficultyDelayEngaged(page, hitsBefore)
    const log = await listLoadingLog(page)
    const frameEntries = log.filter((entry) => entry.type === 'frame-in')
    const returnFrameIn = frameEntries[frameEntries.length - 1]
    // 第一次进入选歌页时（没有可恢复的选中）层也出现过，所以只看「再次进入这一次的外框」之后的第一个层。
    const returnLayerIn = log.find((entry) => entry.type === 'layer-in' && entry.t >= returnFrameIn!.t)
    expect(returnFrameIn && returnLayerIn, `探针记录：${JSON.stringify(log)}`).toBeTruthy()
    // 起点：外框进 DOM 的那个任务里排下的 250 ms 定时器（`timer-250`，同一个任务、在 MutationObserver 回调之前）；没有就退回外框的观察时刻。
    // 去抖被摘掉、或「有选中也立即显示」时根本不排 250 ms 定时器，退回外框时刻，照样红。
    const timerStart = log.filter((entry) => entry.type === 'timer-250' && entry.t <= returnFrameIn!.t && entry.t >= returnFrameIn!.t - 100).pop()
    const from = timerStart ?? returnFrameIn!
    const gap = returnLayerIn!.t - from.t
    // 下界是确定的（浏览器的定时器不会提前），上界只是不让它悄悄变成别的值。
    expect(gap, `外框（${from.type}）→ 层的间隔 ${gap.toFixed(0)} ms 应当 ≥ 250 − 5（外框观察时刻晚于计时器起点 ${(returnFrameIn!.t - from.t).toFixed(1)} ms）`).toBeGreaterThanOrEqual(245)
    expect(gap, `外框 → 层的间隔 ${gap.toFixed(0)} ms 不应远大于 250`).toBeLessThan(900)

    await expect(page.getByTestId('beatmap-sets')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('list-loading-layer')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

/**
 * 从过渡屏回到选歌页、再经主菜单重新进选歌页一次（过渡屏上清索引、让难度 worker 的请求晚 `delayMs` 才发），返回最后这次挂载的探针记录。
 * 只有重新挂载才会读库（回来是恢复，不读，见上面「从游玩回来」那条），所以要绕主菜单一圈；此时有可恢复的选中，走 250 ms 去抖那一支。
 * 调用时加载层已经在过渡屏上（`loaderRoot` 可见）。
 */
async function returnToSongSelectOnce(page: Page, delayMs: number): Promise<{ frameIn: ProbeEntry; layerIn: ProbeEntry | undefined; listIn: ProbeEntry }> {
  const hitsBefore = await difficultyDelayHits(page)
  await clearLibraryMeta(page)
  await setDifficultyDelay(page, delayMs)
  await page.getByTestId('loader-back').click()
  await advanceLoaderClock(page, 400)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await reenterSongSelectFromMenu(page)
  await expect(page.getByTestId('beatmap-sets')).toBeVisible({ timeout: 20_000 })
  await expectDifficultyDelayEngaged(page, hitsBefore)
  const log = await listLoadingLog(page)
  const frameEntries = log.filter((entry) => entry.type === 'frame-in')
  const frameIn = frameEntries[frameEntries.length - 1]!
  const layerIn = log.find((entry) => entry.type === 'layer-in' && entry.t >= frameIn.t)
  const listIn = log.find((entry) => entry.type === 'list-in' && entry.t >= frameIn.t)
  expect(listIn, `探针记录：${JSON.stringify(log)}`).toBeTruthy()
  return { frameIn, layerIn, listIn: listIn! }
}

test.describe('16b S4 列表恢复补间从当前亮度起步', () => {
  // 拔线：恢复补间的起点写成常量 0.5（`listUndimFrom` 不按 shownForMs 算）→ 折算回的层可见时长与探针测得的差 > 60 ms，红；
  // 起点写成常量 1（恢复补间摘掉）→ 同样红；`listDimBrightnessAt` 的缓动换成线性 → 同样红。
  // 官方：压暗与恢复都是 `Scroll.FadeColour` 颜色补间（`BeatmapCarousel.cs:791,800`），恢复从**当前**颜色起步；读得越快，列表越接近全亮。
  test('再次进入、读库约 0.5 s（层可见约 100–430 ms 就读完）：恢复补间的起点亮度 = 1 − 0.5 × OutQuint(层可见毫秒 / 1000)，不是固定的 0.5', async ({ page }) => {
    const { errors } = await setupListLoading(page)
    // D320：层可见的时长 = 拖延 + 读库耗时 − 250 ms 去抖。读库耗时（含星级重算）在两趟之间会变（同一台机器上实测 60–560 ms），
    // 拿一趟校准去反推下一趟的拖延不可靠，所以每一趟都量层可见的实际时长（探针的 layer-in → list-in），落在可接受的带里才算数；
    // 不在带里就按这一趟的读数补拖延，再来一趟（最多 8 趟），每趟写进 annotation。层没出现（读库太快）时换到较大的拖延。
    test.setTimeout(150_000)
    // 接受的层可见区间：下限 100 ms 让「起点 = 1」的拔线在时间域里拉得开；上限 430 ms 保证期望值仍高于 0.52（有判别力）。
    const BAND_MS = { min: 100, max: 430 }
    const TARGET_SHOWN_MS = 250
    const tries: string[] = []
    let delayMs = 100
    let shownMs = 0
    let undimFrom = Number.NaN
    for (let attempt = 1; attempt <= 8; attempt++) {
      await startFromSelect(page)
      await expect(loaderRoot(page)).toBeVisible()
      const { layerIn, listIn } = await returnToSongSelectOnce(page, delayMs)
      shownMs = layerIn ? listIn.t - layerIn.t : 0
      undimFrom = Number(listIn.undimFrom)
      tries.push(`第 ${attempt} 次：拖延 ${delayMs} ms，层可见 ${layerIn ? `${shownMs.toFixed(0)} ms` : '未出现'}`)
      if (shownMs >= BAND_MS.min && shownMs <= BAND_MS.max) break
      delayMs = layerIn ? Math.max(0, Math.round(delayMs + TARGET_SHOWN_MS - shownMs)) : 470
    }
    test.info().annotations.push({ type: 'list-shown', description: `${tries.join('；')}（目标 ${TARGET_SHOWN_MS} ms，带 ${BAND_MS.min}–${BAND_MS.max} ms）` })
    // 前提：层确实出现过，可见时长落在带里（压暗还没走完，且离探针的一两帧错位远）。
    expect(shownMs, `前提：层可见 ${shownMs.toFixed(0)} ms，${tries.length} 趟之内没有落进 ${BAND_MS.min}–${BAND_MS.max} ms 的带`).toBeGreaterThanOrEqual(BAND_MS.min)
    expect(shownMs).toBeLessThanOrEqual(BAND_MS.max)
    // 起点亮度折算回层可见时长（OutQuint 的反函数，手写，不 import 被测函数）：1 − 0.5 × OutQuint(t) = 起点 ⇒ t = 1 − (1 − 2 × (1 − 起点))^(1/5)。
    // 比较放在时间域（±60 ms，两到三帧）：起点是常量 0.5 或 1、或缓动换成线性时，折算出的时长与探针的相差几百毫秒，照样红；
    // 探针的 layer-in 比产品的 onShow 晚一两帧（no-load 实测 14–19 ms），在亮度域里 0.015 的容差会被它吃掉。
    const impliedMs = (1 - Math.pow(1 - 2 * (1 - undimFrom), 1 / 5)) * 1000
    expect(Math.abs(impliedMs - shownMs), `起点亮度 ${undimFrom} 折算回的层可见 ${impliedMs.toFixed(0)} ms，与探针测得的 ${shownMs.toFixed(0)} ms 相差超过 60 ms`).toBeLessThanOrEqual(60)
    // 判别力：期望值（按探针测得的层可见时长算）与「固定 0.5」「固定 1」都差得开。
    const t = Math.min(1, shownMs / 1000)
    const expected = 1 - 0.5 * (1 - Math.pow(1 - t, 5))
    expect(expected, '期望值高于固定 0.5').toBeGreaterThan(0.52)
    expect(expected, '期望值低于固定 1').toBeLessThan(0.97)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 5. 星级缓存的作废（官方 `BeatmapDifficultyCache.Invalidate`，`BeatmapDifficultyCache.cs:101-108`）
// ---------------------------------------------------------------------------------------------
// 缓存是全局的、活得比选歌页久：删除集合 / 导入替换之后，旧内容身份下的星级条目必须一并作废。做法与 `43o-d162-raw-loader-forget.spec.ts` 同构
// （夹具与导航复用 `helpers/menu05b.ts`、`helpers/songSelect43o.ts`，只读复用）；内容身份从 D162 的只读钩子 `__ow43oRawBeatmapCache` 读，星级条目从 `__ow16bStarCache` 读。

const GC_ALPHA_SET_ID = 916101
const GC_BRAVO_SET_ID = 916102
const GC_AUDIO = toneWav(1)

function gcAlphaOsz(variant: 'v1' | 'v2'): { name: string; mimeType: string; buffer: Buffer } {
  const shift = variant === 'v1' ? 0 : 500
  const buffer = buildMenuTestOsz(
    {
      'a1.osu': buildMenuTestOsu({ setId: GC_ALPHA_SET_ID, version: 'A1', previewTimeMs: 0, lastObjectTimeMs: 2000 + shift, title: '16b S4 Alpha' }),
      'a2.osu': buildMenuTestOsu({ setId: GC_ALPHA_SET_ID, version: 'A2', previewTimeMs: 0, lastObjectTimeMs: 3000 + shift, title: '16b S4 Alpha' }),
    },
    GC_AUDIO,
  )
  return { name: `16b-s4-alpha-${variant}.osz`, mimeType: 'application/octet-stream', buffer }
}

function gcBravoOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const buffer = buildMenuTestOsz(
    { 'b1.osu': buildMenuTestOsu({ setId: GC_BRAVO_SET_ID, version: 'B1', previewTimeMs: 0, lastObjectTimeMs: 4000, title: '16b S4 Bravo' }) },
    GC_AUDIO,
  )
  return { name: '16b-s4-bravo.osz', mimeType: 'application/octet-stream', buffer }
}

async function rawHashes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __ow43oRawBeatmapCache?: { cachedContentHashes: () => string[] } }).__ow43oRawBeatmapCache
    if (!hook) throw new Error('缺少只读钩子 window.__ow43oRawBeatmapCache')
    return hook.cachedContentHashes()
  })
}

async function starKeysOf(page: Page, contentHash: string): Promise<string[]> {
  return (await starSnapshot(page)).keys.filter((key) => key.startsWith(`${contentHash}|`))
}

async function holdConfirmDialog(page: Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const confirmBtn = page.getByTestId('confirm-dialog-confirm')
  const box = await confirmBtn.boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

test.describe('16b S4 星级缓存的作废', () => {
  // 拔线：`SongSelect.svelte` 删除路径里的 `beatmapDifficultyCache.forget(deletedContentHash)` 摘掉 → 删除之后 Alpha 的星级条目还在，红；
  // 替换路径里的那一行摘掉 → 替换之后旧身份的条目还在，红（`StarRatingCache.forget` 本身由单测 `songSelectStarRating.test.mts` 钉住）。
  test('删除集合：被删集合内容身份下的星级条目归零，别的集合的条目留着', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(gcAlphaOsz('v1'))
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    await expect.poll(() => rawHashes(page), { timeout: 30_000 }).toHaveLength(1)
    const alphaHash = (await rawHashes(page))[0]!
    await expect.poll(async () => (await starKeysOf(page, alphaHash)).length, { timeout: 30_000, message: 'Alpha 的星级进了全局缓存' }).toBeGreaterThanOrEqual(1)

    await page.getByTestId('osz-file-input').setInputFiles(gcBravoOsz())
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
    await expandSet(page, '16b S4 Bravo')
    await expect.poll(async () => (await rawHashes(page)).length, { timeout: 30_000 }).toBe(2)
    const bravoHash = (await rawHashes(page)).find((hash) => hash !== alphaHash)!
    await expect.poll(async () => (await starKeysOf(page, bravoHash)).length, { timeout: 30_000, message: 'Bravo 的星级进了全局缓存' }).toBeGreaterThanOrEqual(1)

    await selectDifficulty(page, { set: '16b S4 Alpha', version: 'A1' })
    await deleteSetViaMenu(page, '16b S4 Alpha')
    await holdConfirmDialog(page)
    await expect(page.getByTestId('confirm-dialog')).not.toBeVisible()
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)

    await expect.poll(async () => (await starKeysOf(page, alphaHash)).length, { timeout: 20_000, message: '删除之后 Alpha 的星级条目还在全局缓存里——forget 没接上或调错了身份' }).toBe(0)
    await expect.poll(async () => (await starKeysOf(page, bravoHash)).length, { timeout: 20_000, message: 'Bravo 的星级条目不该被连带作废' }).toBeGreaterThanOrEqual(1)
    expect(errors).toEqual([])
  })

  test('导入替换：旧内容身份下的星级条目归零，新版本的星级进缓存', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(gcAlphaOsz('v1'))
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    await expect.poll(() => rawHashes(page), { timeout: 30_000 }).toHaveLength(1)
    const oldHash = (await rawHashes(page))[0]!
    await expect.poll(async () => (await starKeysOf(page, oldHash)).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(1)

    await page.getByTestId('osz-file-input').setInputFiles(gcAlphaOsz('v2'))
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    await expect.poll(async () => (await rawHashes(page)).filter((hash) => hash !== oldHash).length, { timeout: 30_000 }).toBe(1)
    const newHash = (await rawHashes(page)).find((hash) => hash !== oldHash)!
    await expect.poll(async () => (await starKeysOf(page, newHash)).length, { timeout: 30_000, message: '新版本的星级进了全局缓存' }).toBeGreaterThanOrEqual(1)
    expect(await starKeysOf(page, oldHash), '替换之后旧内容身份的星级条目归零').toEqual([])
    expect(errors).toEqual([])
  })
})
