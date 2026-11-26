// 43o D162：删除集合、导入替换这两条路径要把 `RawBeatmapLoader` 里旧内容身份的解析缓存丢掉（`forget`）。
//
// 欠账来历：43i 关票时登记的 D162——`RawBeatmapLoader.forget(contentHash)` 在全仓没有调用点，旧身份的解析结果
// 一直留到会话结束；leader 在 43o 里裁定接上（`.scratch/rebuild/issues/43o-songselect-set-panels-group-folding.md`「裁定追加（D162）」）。
//
// 这份 spec 证明的是**接线**（loader 自己的行为——forget 之后在途读取不写回、不并进旧读取——由
// `src/screens/songSelectRawBeatmap.test.mts` 的确定性单测钉住，浏览器里造不出那个竞态）：
//   1. 删除集合：被删集合的内容身份在缓存里的条目数从 ≥ 1 变成 0，另一个集合的条目不受影响；
//   2. 导入替换：旧内容身份的条目数变成 0，新版本的内容身份被正常解析进缓存（条目数 ≥ 1，且身份不同于旧的）。
//
// 观测口径：`SongSelect.svelte` 的只读钩子 `window.__ow43oRawBeatmapCache`——`cachedCount(contentHash)` 与
// `cachedContentHashes()`，只返回条目数与内容身份摘要，不暴露谱面对象；钩子随组件挂载 / 卸载成对出现（与 `__ow43iStarFollower` 同一做法）。
// 缓存是怎么被填上的：选中 / 可见的难度面板订阅星级跟随器，跟随器经 `loadBeatmap` 走同一个 loader（`SongSelect.svelte` 的 `starFollower`），
// 所以只要集合展开、难度面板挂载，缓存里就会出现该内容身份的条目——用例用 `expect.poll` 等它出现，不靠挂钟。
//
// 夹具复用 `tests/helpers/menu05b.ts` 的 `buildMenuTestOsu` / `buildMenuTestOsz` / `toneWav`（本仓没有更通用的谱面工厂，05b 的那份是共享的）。
// 「替换」靠同一个 `beatmapSetId` + 不同的物件时间（整份内容哈希不同）触发（`import.ts` 的碰撞判据：`beatmapSetId > 0` 且相交）。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { expandSet, selectDifficulty } from './helpers/songSelect43o'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { deleteSetViaMenu } from './helpers/panelMenu293'

const ALPHA_TITLE = 'D162 Alpha'
const BRAVO_TITLE = 'D162 Bravo'
const ALPHA_SET_ID = 862001
const BRAVO_SET_ID = 862002

type RawCacheHook = { cachedCount: (contentHash: string) => number; cachedContentHashes: () => string[] }

/** 同一份音频供所有夹具共用（1 秒音调，够解析）。 */
const AUDIO = toneWav(1)

function alphaOsz(variant: 'v1' | 'v2'): { name: string; mimeType: string; buffer: Buffer } {
  // v1 / v2 的难度名相同、物件时间不同 ⇒ 整份内容哈希不同；`beatmapSetId` 相同 ⇒ 被判定为同一谱面集的新版本（替换）。
  const shift = variant === 'v1' ? 0 : 500
  const buffer = buildMenuTestOsz(
    {
      'a1.osu': buildMenuTestOsu({ setId: ALPHA_SET_ID, version: 'A1', previewTimeMs: 0, lastObjectTimeMs: 2000 + shift, title: ALPHA_TITLE }),
      'a2.osu': buildMenuTestOsu({ setId: ALPHA_SET_ID, version: 'A2', previewTimeMs: 0, lastObjectTimeMs: 3000 + shift, title: ALPHA_TITLE }),
    },
    AUDIO,
  )
  return { name: `d162-alpha-${variant}.osz`, mimeType: 'application/octet-stream', buffer }
}

function bravoOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const buffer = buildMenuTestOsz(
    { 'b1.osu': buildMenuTestOsu({ setId: BRAVO_SET_ID, version: 'B1', previewTimeMs: 0, lastObjectTimeMs: 4000, title: BRAVO_TITLE }) },
    AUDIO,
  )
  return { name: 'd162-bravo.osz', mimeType: 'application/octet-stream', buffer }
}

async function cachedHashes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __ow43oRawBeatmapCache?: RawCacheHook }).__ow43oRawBeatmapCache
    if (!hook) throw new Error('缺少只读钩子 window.__ow43oRawBeatmapCache（SongSelect.svelte 没挂载，或钩子被删了）')
    return hook.cachedContentHashes()
  })
}

async function cachedCount(page: Page, contentHash: string): Promise<number> {
  return page.evaluate((hash) => {
    const hook = (window as unknown as { __ow43oRawBeatmapCache?: RawCacheHook }).__ow43oRawBeatmapCache
    if (!hook) throw new Error('缺少只读钩子 window.__ow43oRawBeatmapCache')
    return hook.cachedCount(hash)
  }, contentHash)
}

/** 确认框的按压确认（与 `library-management.spec.ts` 的同名局部函数一致：长按 650 ms）。 */
async function holdConfirm(page: Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const confirmBtn = page.getByTestId('confirm-dialog-confirm')
  const box = await confirmBtn.boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

test('D162 删除集合：被删集合的内容身份在 loader 缓存里的条目归零，别的集合的条目留着', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 只有 Alpha：它被自动选中并展开，难度面板订阅跟随器，缓存里出现它的内容身份。
  await page.getByTestId('osz-file-input').setInputFiles(alphaOsz('v1'))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect.poll(() => cachedHashes(page), { timeout: 30_000, message: 'Alpha 的难度被解析进缓存' }).toHaveLength(1)
  const alphaHash = (await cachedHashes(page))[0]!
  expect(await cachedCount(page, alphaHash)).toBeGreaterThanOrEqual(1)

  // 再导入 Bravo 并展开它：缓存里出现第二个内容身份。
  await page.getByTestId('osz-file-input').setInputFiles(bravoOsz())
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
  await expandSet(page, BRAVO_TITLE)
  await expect.poll(async () => (await cachedHashes(page)).length, { timeout: 30_000, message: 'Bravo 的难度被解析进缓存' }).toBe(2)
  const bravoHash = (await cachedHashes(page)).find((hash) => hash !== alphaHash)!
  expect(bravoHash).toBeTruthy()
  expect(await cachedCount(page, bravoHash)).toBeGreaterThanOrEqual(1)

  // 选回 Alpha 的一个难度，在 Alpha 集合面板的右键菜单里点「删除」（293），长按确认。
  await selectDifficulty(page, { set: ALPHA_TITLE, version: 'A1' })
  await deleteSetViaMenu(page, ALPHA_TITLE)
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).not.toBeVisible()
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)

  // 接线本身：被删集合的内容身份条目归零（没接 `forget` 时这里恒 ≥ 1，缓存一直留到会话结束）。
  await expect.poll(() => cachedCount(page, alphaHash), { timeout: 20_000, message: '删除之后 Alpha 的内容身份还有缓存条目——forget 没接上或调错了身份' }).toBe(0)
  expect(await cachedHashes(page)).not.toContain(alphaHash)
  // 对照：别的集合不受影响（Bravo 现在是库里唯一的集合、被选中并展开，它的条目在）。
  await expect.poll(() => cachedCount(page, bravoHash), { timeout: 20_000, message: 'Bravo 的缓存不该被删除 Alpha 连带丢掉（或丢掉后应当又被读回来）' }).toBeGreaterThanOrEqual(1)
  expect(errors).toEqual([])
})

test('D162 导入替换：旧内容身份在 loader 缓存里的条目归零，新版本被正常解析进缓存', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(alphaOsz('v1'))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect.poll(() => cachedHashes(page), { timeout: 30_000, message: 'v1 的难度被解析进缓存' }).toHaveLength(1)
  const oldHash = (await cachedHashes(page))[0]!
  expect(await cachedCount(page, oldHash)).toBeGreaterThanOrEqual(1)

  // 导入 v2：同一个 beatmapSetId、内容不同 ⇒ 替换。库里仍是一个集合。
  await page.getByTestId('osz-file-input').setInputFiles(alphaOsz('v2'))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)

  // 新版本被正常解析进缓存：出现一个不同于旧身份的内容身份，条目数 ≥ 1。
  await expect
    .poll(async () => (await cachedHashes(page)).filter((hash) => hash !== oldHash).length, { timeout: 30_000, message: '替换后新版本的难度被解析进缓存' })
    .toBe(1)
  const newHash = (await cachedHashes(page)).find((hash) => hash !== oldHash)!
  expect(await cachedCount(page, newHash)).toBeGreaterThanOrEqual(1)

  // 接线本身：旧身份条目归零（没接 `forget` 时旧版本的解析结果一直留着）。
  expect(await cachedCount(page, oldHash), '替换之后旧内容身份还有缓存条目——forget 没接上，或用了错的身份').toBe(0)
  expect(await cachedHashes(page)).not.toContain(oldHash)
  expect(errors).toEqual([])
})
