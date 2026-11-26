// 244：分组面板的键与界面语言无关——选歌页分组下换语言，整排面板留在原地，只就地换标题文字。
//
//   node tools/local/e2e.mjs c-grpkey 42781 --gpu tests/244-group-panel-key-language-stable.spec.ts
//
// 官方：`GroupDefinition(int Order, LocalisableString Title)` 是 record，标题是 `LocalisableString`，换语言只就地换字、身份不变
// （`osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs` 的 `GroupDefinition` 用法，`BeatmapCarousel.cs:353-413` 的展开状态按 `GroupDefinition` 比较）。
//
// 先红：改前轮播项键拼着分组标题文字，换语言整排键变——旧面板进 200 ms 退场（`data-panel-expiring`）、新面板淡入，列表重来一遍。
// 判据全是 DOM 读数：
//   · 切语言前给分组标题、展开的集合面板、选中的难度面板各打一个标记，切完它们仍是同一个元素（还连在 DOM 里、标记还在）；
//   · 切语言前挂一个 MutationObserver，整个过程里没有任何面板节点被摘除、没有任何节点出现 `data-panel-expiring`（退场窗口只有 200 ms，
//     只在切完之后读会漏掉）；
//   · 选中的难度、展开状态、列表 scrollTop 不变；标题文字确实换了。
import { test, expect, type Page } from '@playwright/test'
import { selectOption } from './helpers/dropdown'
import { switchLanguage } from './helpers/noCjkResidual33'
import { collectPageErrors } from './helpers/pageErrors'
import { reloadToSongSelect } from './helpers/navigation'
import { openLibrary, listScroll, settle, setByKey } from './helpers/songSelect43m'
import { clickAtRest, dismissNotifications, ensureExpanded, quiet, selectAtRest } from './helpers/songSelect43v'

test.use({ locale: 'zh-CN' })

/** 分组方式 → 切到英文前（zh）与切到英文后（en）分组标题的文字：这些模式夹具里都落进同一个「标题随语言」的桶。 */
const MODES = [
  { mode: 'lastPlayed', zh: '从未游玩', en: 'Never' },
  // 「收藏」分组照官方只有一个「Favourites」组、只列收藏的难度；用例开始前先把库里每个难度都收藏上（`favouriteAll`），两种站位都有足够的集合。
  { mode: 'favourites', zh: '收藏', en: 'Favourites' },
  { mode: 'source', zh: '无来源', en: 'Unsourced' },
] as const

/**
 * 把库里每个难度都写进本地收藏库（`osu-web-favorites`，键 = `favoriteKey(集合 id, 难度文件名)`，值 `true`，同 `songSelectFavorites.ts`），再刷新让选歌页读回。
 * 走存储而不是逐个点右键菜单：这里要的是「收藏分组里有整个库」这个前提，菜单入口本身由 293 / 43v 的 spec 守。
 */
async function favouriteAll(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const openMeta = indexedDB.open('osu-web-library-meta')
        openMeta.onerror = () => reject(openMeta.error)
        openMeta.onsuccess = () => {
          const metaDb = openMeta.result
          const all = metaDb.transaction('meta', 'readonly').objectStore('meta').getAll()
          all.onerror = () => reject(all.error)
          all.onsuccess = () => {
            metaDb.close()
            const sets = all.result as Array<{ id: string; sets: Array<{ difficultyFilename: string }> }>
            const keys = sets.flatMap((set) => set.sets.map((diff) => `${set.id}::${diff.difficultyFilename}`))
            const openFav = indexedDB.open('osu-web-favorites')
            openFav.onupgradeneeded = () => {
              if (!openFav.result.objectStoreNames.contains('favorites')) openFav.result.createObjectStore('favorites')
            }
            openFav.onerror = () => reject(openFav.error)
            openFav.onsuccess = () => {
              const favDb = openFav.result
              const tx = favDb.transaction('favorites', 'readwrite')
              for (const key of keys) tx.objectStore('favorites').put(true, key)
              tx.oncomplete = () => {
                favDb.close()
                resolve()
              }
              tx.onerror = () => reject(tx.error)
            }
          }
        }
      }),
  )
  await reloadToSongSelect(page)
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 60_000 })
  await dismissNotifications(page)
}

/** 给「分组标题、展开的集合面板、选中的难度面板」打标记，并挂观察器记录之后任何面板节点的摘除与退场标记。 */
async function markAndObserve(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __g244: { removed: string[]; expiring: number; observer: MutationObserver } }
    document.querySelector('[data-testid="group-header"]')?.setAttribute('data-t244', 'group')
    document.querySelector('[data-testid="beatmap-set"][aria-expanded="true"]')?.setAttribute('data-t244', 'set')
    document.querySelector('[data-testid="beatmap-row"].active')?.setAttribute('data-t244', 'diff')
    const state = { removed: [] as string[], expiring: 0, observer: null as unknown as MutationObserver }
    state.observer = new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.removedNodes) {
          if (n instanceof HTMLElement && n.hasAttribute('data-panel-kind')) state.removed.push(n.getAttribute('data-panel-kind') ?? '?')
        }
        if (r.type === 'attributes' && r.attributeName === 'data-panel-expiring') state.expiring++
        for (const n of r.addedNodes) if (n instanceof HTMLElement && n.hasAttribute('data-panel-expiring')) state.expiring++
      }
    })
    state.observer.observe(document.querySelector('[data-testid="beatmap-sets"]')!, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-panel-expiring'] })
    w.__g244 = state
  })
}

/**
 * 两种站位：
 *   top  —— 目标是第一个集合，分组标题、集合面板、难度面板都挂在 DOM 里，三者都核对「还是同一个元素」；
 *   deep —— 目标是靠后的集合，列表滚到中段（分组标题被虚拟化卸载了），核对集合面板、难度面板、滚动位置与展开状态不变。
 */
const PLACEMENTS = [
  { place: 'top', target: setByKey('Ash'), scrolled: false },
  { place: 'deep', target: setByKey('Kauri'), scrolled: true },
] as const

for (const { mode, zh, en } of MODES) {
  for (const { place, target, scrolled } of PLACEMENTS) {
    test(`244 分组方式 ${mode}（${place}）：zh → en，面板还是原来那几个元素，没有重建、没有退场，选中与滚动位置不变`, async ({ page }) => {
      test.setTimeout(240_000)
      const errors = collectPageErrors(page)
      await openLibrary(page)
      await dismissNotifications(page)
      if (mode === 'favourites') await favouriteAll(page)
      await selectOption(page.getByTestId('group-select'), mode)
      // 分组标题是轮播的第一项，列表滚在中段时被虚拟化卸载（官方同样只画可见窗口）。收藏模式的 `favouriteAll` 刷新了页面，刷新后没有「刚打的难度」
      // 可恢复，选中走空选补位，落在列表的哪一位每次不同（远端 ×5 的失败现场里选中的是 16 个集合里的第 13 个，列表居中在它身上，标题早已被卸载）（315）。
      // 先等换组引起的滚动落定，再回到顶部，标题才一定挂着；其余模式没刷新、选中的集合就在顶部，这一步不改变它们的站位。
      await quiet(page)
      await page.getByTestId('beatmap-sets').evaluate((el) => (el.scrollTop = 0))
      await settle(page)
      const header = page.getByTestId('group-header').first()
      await expect(header.getByTestId('group-header-title')).toHaveText(zh)
      // 展开这个分组（点分组标题只切换展开；已展开就不点），再展开并选中目标集合里的难度。
      await quiet(page)
      if ((await header.getAttribute('aria-expanded')) !== 'true') await clickAtRest(page, header)
      await expect(header).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('beatmap-set').first()).toBeVisible()
      if (scrolled) {
        await page.getByTestId('beatmap-sets').evaluate((el) => (el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2)))
        await settle(page)
      }
      await ensureExpanded(page, target.title)
      await selectAtRest(page, target.diffs[0]!.version)
      await settle(page)
      await quiet(page)

      const before = await listScroll(page)
      const selectedBefore = await page.getByTestId('selected-version').textContent()
      if (scrolled) expect(before.scrollTop, '前置：列表已经滚到中段').toBeGreaterThan(50)
      await markAndObserve(page)
      const marked = await page.evaluate(() => ({
        group: document.querySelector('[data-t244="group"]') !== null,
        set: document.querySelector('[data-t244="set"]') !== null,
        diff: document.querySelector('[data-t244="diff"]') !== null,
      }))
      expect(marked.set && marked.diff, '前置：集合面板与难度面板都挂着、都打上了标记').toBe(true)
      if (!scrolled) expect(marked.group, '前置：分组标题挂着、打上了标记').toBe(true)

      await switchLanguage(page, 'en')
      // 退场是 200 ms 的过渡：多等 400 ms 再读观察器，退场节点一定已经摘掉。
      await page.waitForTimeout(400)
      await quiet(page)

      const state = await page.evaluate(() => {
        const w = window as unknown as { __g244: { removed: string[]; expiring: number; observer: MutationObserver } }
        w.__g244.observer.disconnect()
        const connected = (name: string) => {
          const el = document.querySelector(`[data-t244="${name}"]`)
          return el !== null && el.isConnected
        }
        return {
          removed: w.__g244.removed,
          expiring: w.__g244.expiring,
          expiringNow: document.querySelectorAll('[data-panel-expiring]').length,
          group: connected('group'),
          set: connected('set'),
          diff: connected('diff'),
        }
      })
      expect(state.removed, '切语言期间没有任何面板节点被摘除（旧面板退场 = 键变了）').toEqual([])
      expect(state.expiring, '没有任何面板进入退场').toBe(0)
      expect(state.expiringNow).toBe(0)
      expect(state.set && state.diff, '集合面板、难度面板仍是切语言前打过标记的那个元素').toBe(true)
      if (!scrolled) {
        expect(state.group, '分组面板仍是切语言前打过标记的那个元素').toBe(true)
        await expect(header.getByTestId('group-header-title')).toHaveText(en)
        await expect(header).toHaveAttribute('aria-expanded', 'true')
      }
      await expect(page.getByTestId('selected-version')).toHaveText(selectedBefore ?? '')
      await expect(page.getByTestId('beatmap-set').filter({ hasText: target.title }).first()).toHaveAttribute('aria-expanded', 'true')
      const after = await listScroll(page)
      expect(Math.abs(after.scrollTop - before.scrollTop), `滚动位置 ${before.scrollTop} → ${after.scrollTop}`).toBeLessThanOrEqual(1)
      expect(errors).toEqual([])
    })
  }
}
