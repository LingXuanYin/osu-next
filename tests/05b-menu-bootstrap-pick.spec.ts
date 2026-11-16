// 05b 号追加票 · 关票修复轮 item 3（leader 2026-10-04，DEBTS D50 差异 1/2）：刷新后点唱机为空、
// 主菜单从曲库垫底时**挑哪一首**。
//
// 官方（`osu.Game/Overlays/MusicController.cs` @ pinned-b11b274d）：`EnsurePlayingSomething()`（:145-162）
// 在没有真实曲目时调 `NextTrack()` → `next()`（:346-373）；`Shuffle` 默认开（:53）⇒ `getNextRandom()`
// （:375-446）在全部未删除的集合里（:459-464）等概率 `RNG.Next(count)` 取一个（:426），播它的第一个难度（:363）。
// 本移植（`src/screens/menu/MainMenu.svelte` `bootstrapJukeboxFromLibrary()`）：每个集合一条曲目、整库入队
// （差异 2），`Math.floor(Math.random() * n)` 起播一首（差异 1）。此前的实现固定取 `library.meta` 的第一个集合
// 的第一个难度、只入队这一首。
//
// 本用例把随机源钉死（`addInitScript` 把 `Math.random` 换成常数 0.5），导入 **3** 个集合后刷新回主菜单：
//   - 期望起播的是曲库存储顺序里的**第 2 个**（`floor(0.5 × 3) = 1`）——既不是第一个（旧实现 / 拔线 M1），
//     也不是最后一个，任何「固定取某一端」的实现都红；
//   - 曲库存储顺序由本用例自己从 IndexedDB 读出（集合 id 是 `crypto.randomUUID()`，`src/storage/import.ts`
//     的 `generateId()`，导入顺序 ≠ 存储顺序，不能按夹具顺序写死期望）；
//   - 点唱机队列 = 整库三首、顺序同存储顺序（差异 2；旧实现只有一首）。
// 期望值全部是精确文本（夹具自己的标题），不是「变了」。
//
// 拔线证据（服务器槽位副本，不改本机源码）：`.tmp/05b-close/mut-bootstrap.sh`
//   M1 = 起播改回第一个集合（`tracks[0]`，即旧实现的选法）⇒ 应红在「当前曲目」那一行；
//   M2 = 只入队起播的那一首（旧实现的队列形状）⇒ 应红在「队列 = 整库」那一行。
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// C1（原因码见 phase1-design.md 5.3）：三份单难度谱面在默认结构下是三个集合面板，导入后的数量断言按 `beatmap-set` 数（难度面板只在集合展开后才挂载）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { openJukeboxPlaylist } from './helpers/jukeboxPlaylist'

// 三份夹具标题互不相同、互不包含（`toHaveText` 精确比对）。内容各不相同，避开导入的内容去重
// （`src/storage/setContentHash.ts`，`menu05b.ts` 的 `title` 选项头注释）。
const FIXTURE_TITLES = ['Bootstrap Pick Alpha', 'Bootstrap Pick Beta', 'Bootstrap Pick Gamma'] as const

/** 钉死的随机数。`floor(STUB_RANDOM × 3) = 1`：落在中间那个，两端的固定选法都会被区分出来。 */
const STUB_RANDOM = 0.5

/** 曲库 meta store（`src/storage/library.ts:55` `createIdbStore('osu-web-library-meta', 'meta')`）按存储
 *  顺序读出每个集合第一个难度的标题——产品侧 `library.meta.values()`（idb-keyval `values()`）返回的就是
 *  这个顺序（IndexedDB 主键升序）。只读，不经任何产品测试钩子。 */
async function readLibraryTitlesInStoreOrder(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const req = db.transaction('meta', 'readonly').objectStore('meta').getAll()
        req.onsuccess = () => resolve(req.result as unknown[])
        req.onerror = () => reject(req.error)
      })
      return rows.map((row) => (row as { sets: { title: string }[] }).sets[0]!.title)
    } finally {
      db.close()
    }
  })
}

test('05b D50：刷新后主菜单从曲库垫底——整库入队，按随机源等概率起播一首（Math.random 钉成 0.5 ⇒ 存储顺序第 2 个）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(
    FIXTURE_TITLES.map((title, i) => ({
      name: `bootstrap-pick-${i}.osz`,
      mimeType: 'application/octet-stream',
      buffer: buildMenuTestOsz(
        { 'pick.osu': buildMenuTestOsu({ setId: 850201 + i, version: 'BootstrapPick', previewTimeMs: 500, lastObjectTimeMs: 6000, title }) },
        toneWav(8),
      ),
    })),
  )
  await expect(page.getByTestId('beatmap-set')).toHaveCount(FIXTURE_TITLES.length, { timeout: 10000 })

  const storeOrder = await readLibraryTitlesInStoreOrder(page)
  expect([...storeOrder].sort(), `曲库里应恰好是本用例导入的三首：${JSON.stringify(storeOrder)}`).toEqual([...FIXTURE_TITLES].sort())
  const expectedTitle = storeOrder[Math.floor(STUB_RANDOM * storeOrder.length)]!

  // 只对之后的导航生效（刷新那一次起）。产品里所有 `rng = Math.random` 的默认参数都在模块求值/调用时
  // 读全局，init script 先于页面脚本执行，所以连点唱机构造时捕获的洗牌随机源也是这个常数——无害：
  // `buildShuffleOrder()` 是有限次 Fisher–Yates，常数输入照样终止。
  await page.addInitScript((value) => {
    Math.random = () => value
  }, STUB_RANDOM)

  // 刷新——点唱机是纯内存单例，刷新后「从没选过任何曲目」；Intro 播完自动落到主菜单，主菜单挂载即垫底。
  await page.reload()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  // 前置条件：钉死确实生效（否则下面的红/绿都只是 1/3 的运气）。
  expect(await page.evaluate(() => [Math.random(), Math.random()])).toEqual([STUB_RANDOM, STUB_RANDOM])

  await revealToolbar(page) // 118 A-03：刷新后落在 Initial 态，工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来
  await page.getByTestId('toolbar-jukebox-toggle').click()
  const popover = page.getByTestId('jukebox-popover')
  await expect(popover).toBeVisible()

  // 差异 2：队列 = 整库，顺序 = 存储顺序（旧实现只入队一首）。132：列表默认收着，先展开；行文字是「标题 + 艺术家」，这里只比标题那一段。
  await openJukeboxPlaylist(popover)
  await expect(popover.getByTestId('jukebox-queue-item-title')).toHaveText(storeOrder)

  // 差异 1：起播的是随机源指向的那一首（旧实现 = 存储顺序第一个）。
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(expectedTitle)
  await expect(popover.locator('[data-testid="jukebox-queue-item"].is-current').getByTestId('jukebox-queue-item-title')).toHaveText(expectedTitle)

  // 主菜单自己的跑马灯走另一条渲染路径，同样是这一首。
  await expect(page.getByTestId('menu-ticker').locator('.mm-ticker-title')).toHaveText(expectedTitle)

  expect(errors).toEqual([])
})
