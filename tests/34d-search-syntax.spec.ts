// 34d 第一阶段：选歌页搜索语法从真实入口出发——`keys`（mania 键数）、`Artist - Title [难度名]`（方括号难度名）、
// `star>2 star<4`（同一键两次写入合成区间，D200）。
//
// 写好、本阶段不跑：第一阶段不开浏览器（不跑 vite、Playwright、e2e.mjs、shot.mjs）。第二阶段 leader 放行浏览器通道后再跑。
// 真实入口：首页 → 选歌页（gotoSongSelect），搜索框 `search-input` 里打字，读计数 `search-match-count` 与列表里的难度行。
// 计数与难度行都是页面上读到的结果，不读筛选的内部状态。
//
// 每条用例末尾的「拔线」写明：在 `node tools/local/mut-copy.mjs <槽位>` 建的副本里改哪一处、哪条断言会红。
// 拔线结果（编号与红的消息）见 .tmp/34d/evidence/seg1/mut-*-red.txt（单测层的拔线）。
import { test, expect, type Page } from '@playwright/test'
import { openLibrary, fixtureStars, setOfVersion } from './helpers/songSelect43m'
import { expandSet, difficultyRow } from './helpers/songSelect43o'
import { buildOsz34d } from './helpers/search34d'

async function search(page: Page, query: string): Promise<void> {
  await page.getByTestId('search-input').fill(query)
}

test('keys=4 只留 4 键的 mania 难度；7 键的那份被筛掉（官方 ManiaFilterCriteria.cs:40-63）', async ({ page }) => {
  const set = buildOsz34d({
    key: '34dkeys',
    setId: 876401,
    title: '34d Keys Title',
    artist: '34d Keys Artist',
    creator: 'Cr-34d',
    diffs: [
      { version: '34d-4K', mode: 'mania', keys: 4 },
      { version: '34d-7K', mode: 'mania', keys: 7 },
    ],
  })
  await openLibrary(page, [set], 2)

  await search(page, 'keys=4')
  // 唯一的集合会自动展开（43o 注释），所以这里不再调用 expandSet（它是点击，会把已展开的收起）。
  await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配')
  await expect(difficultyRow(page, '34d-4K')).toBeVisible()
  await expect(difficultyRow(page, '34d-7K')).toHaveCount(0)

  // 拔线 A：`src/screens/songSelectFilter.ts` 的 `matchesCriteria` 里 `if (criteria.keys && …) return false` 那一行删掉
  //   ⇒ 7K 也留下，计数变成 2，第一条断言红。
  // 拔线 B：`parseSearchQuery` 的 `mapped === 'keys'` 分支整段删掉
  //   ⇒ `keys=4` 变成自由词，计数为 0，第一条断言红。
})

test('Artist - Title [难度名] 读出难度名并把它作为难度筛选；难度名不含 Insane 的那份不显示（官方 FilterCriteria.cs:84-92）', async ({ page }) => {
  // 标题含 " - "：官方自由词按空白切开，每个词都要在某个字段里命中（AND across terms），所以 "-" 得在标题或艺术家里找得到。
  const set = buildOsz34d({
    key: '34dtitle',
    setId: 876402,
    title: '34d Title - Remix',
    artist: '34d Artist',
    creator: 'Cr-34d',
    diffs: [
      { version: '34d Insane', mode: 'osu' },
      { version: '34d Normal', mode: 'osu' },
    ],
  })
  await openLibrary(page, [set], 2)

  await search(page, '34d Artist - 34d Title [34d Insane]')
  await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配')
  await expect(difficultyRow(page, '34d Insane')).toBeVisible()
  await expect(difficultyRow(page, '34d Normal')).toHaveCount(0)

  // 拔线：`parseSearchQuery` 里 `for (const bracket of remainder.matchAll(DIFFICULTY_BRACKET))` 整个循环删掉
  //   ⇒ `[34d Insane]` 留在自由词里，没有字段含 "[" ，计数为 0，第一条断言红。
})

test('star>2 star<4：两个条件合成区间 (2, 4)，两端都开；区间外的难度不显示（D200；官方 FilterQueryParser.cs:301-369）', async ({ page }) => {
  // 星级由同一个官方难度计算器算出（songSelect43m 的 fixtureStars），用它定期望，而不是写死数字。
  const stars = await fixtureStars()
  const expected = [...stars].filter(([, star]) => star > 2 && star < 4).map(([version]) => version)
  // 前提：至少一份在区间内、至少一份在区间外，否则用例不能区分拔线。
  expect(expected.length).toBeGreaterThan(0)
  expect(expected.length).toBeLessThan(stars.size)

  await openLibrary(page)
  await search(page, 'star>2 star<4')
  await expect(page.getByTestId('search-match-count')).toHaveText(`${expected.length} 个匹配`)

  // 多个集合时不自动展开：每个集合点一次展开（同一集合只点一次，再点会收起）。
  const titles = [...new Set(expected.map((version) => setOfVersion(version).title))]
  for (const title of titles) await expandSet(page, title)
  for (const version of expected) await expect(difficultyRow(page, version)).toBeVisible()

  // 拔线：D200 合成改回「后一个覆盖前一个」（`updateNumericRange` 的调用处每次新建区间，即单测的 u2）
  //   ⇒ 只剩 `star<4`，2 星以下的难度也留下，计数变大，第一条断言红。
})
