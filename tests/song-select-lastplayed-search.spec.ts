// 34b 第二修复轮：`lastplayed` 搜索键 + `lastPlayed` 排序——从真实入口出发。
//
// spec 故事 202 的 `lastplayed` 搜索键、35 号票票面第 28 行（"标记已游玩 = LastPlayed = 现在……
// 与 lastplayed 搜索键、最近游玩排序是同一个字段"）。官方出处：
// `osu.Game/Screens/Select/FilterQueryParser.cs` 的 `tryUpdateDateAgoRange`（578 行起）。
//
// 真实入口：难度面板右键菜单的「标记为已游玩」（35 号票接好、只在菜单里，写 `lastPlayedStore`）——
// 不重新发明另一条路径。搜 `lastplayed<1d` 应该能找到刚标记的那一份；未标记的那一份不应该出现。
// 排序按最近游玩，刚标记的那份应该排在"从未玩过"的前面（43o 起是默认方向；见下面用例 1 的 C10 说明）。
//
// 43o 改动（原因码 C1、C4、C7，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：两份谱面各是一个单难度集合；默认结构下它们是集合面板，
// 难度面板（右键菜单里有标记项）只在展开的集合里。所以：数量断言按 `beatmap-set` 数、哪一份留下来按展开后的难度面板认（单个集合自动选中并展开）；标记走 `markPlayed`（按难度名搜索 → 唯一的集合展开 → 菜单里点标记）；
// 「谁排最前」改为依次点第一个、最后一个集合面板读 `selected-version`（两份的标题、艺术家相同，集合面板上分不出谁是谁）；
// 分组用例：分组标题整串相等改取 `group-header-title`（标题上现在还有数量胶囊，R6），分组归属由「点标题展开 → 点它的集合面板 → 读选中版本」证明，不再靠 DOM 里标题后紧跟的行。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { filterDebounced, globalSettled } from './helpers/songSelect43m'
import { collectPageErrors } from './helpers/pageErrors'
import { difficultyRow } from './helpers/songSelect43o'
import { markPlayedViaMenu, rowMenuIds } from './helpers/panelMenu293'

function buildOsu(opts: { version: string; setId: number }): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:34b2 LastPlayed Fixture
TitleUnicode:34b2 LastPlayed Fixture
Artist:34b2-agent
ArtistUnicode:34b2-agent
Creator:34b2-agent
Version:${opts.version}
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
100,100,300,5,0,0:0:0:0:
`
}

function silentWav(): Uint8Array {
  const bytes = new Uint8Array(44 + 100)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true)
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true)
  view.setUint32(12, 0x20746d66, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, 44100 * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x61746164, true)
  view.setUint32(40, 100, true)
  return bytes
}

function buildOsz(entries: Record<string, string>): Buffer {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav() }
  for (const [filename, osuText] of Object.entries(entries)) files[filename] = new TextEncoder().encode(osuText)
  return Buffer.from(zipSync(files))
}

/** 43o：把某个难度标成已游玩。标记项在难度面板的右键菜单里（293），而默认结构里难度面板只在展开的集合里：按难度名搜索让库里只剩那一个集合（官方 `attemptSelectSingleFilteredResult`：
 *  只剩一个集合就自动选中并展开它），在菜单里点标记，再清空搜索。返回时库里恢复两个集合，选中项留在被标记的那个难度。 */
async function markPlayed(page: Page, version: string): Promise<void> {
  await page.getByTestId('search-input').fill(version)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  const row = difficultyRow(page, version)
  await expect(row).toHaveCount(1)
  expect(await rowMenuIds(page, version), '没玩过：菜单里是「标记为已游玩」').toContain('mark-played')
  await markPlayedViaMenu(page, version)
  expect(await rowMenuIds(page, version), '标记之后：菜单里换成「标记为未游玩」').toContain('mark-not-played')
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
}

test('标记已游玩后，搜索 lastplayed<1d 能找到它；未标记的另一份谱面不出现；按最近游玩排序它排最前', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osz = buildOsz({
    'played.osu': buildOsu({ version: 'PlayedRecently', setId: 900201 }),
  })
  const oszNever = buildOsz({
    'never.osu': buildOsu({ version: 'NeverPlayed', setId: 900202 }),
  })
  await page.getByTestId('osz-file-input').setInputFiles([
    { name: 'played.osz', mimeType: 'application/octet-stream', buffer: osz },
    { name: 'never.osz', mimeType: 'application/octet-stream', buffer: oszNever },
  ])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

  // ---- 标记"PlayedRecently"为已游玩（真实入口：难度面板右键菜单的「标记为已游玩」；见 `markPlayed`） -------
  await markPlayed(page, 'PlayedRecently')

  // ---- 搜索 lastplayed<1d：应该只找到刚标记的那一份 -------------------------------------------
  await page.getByTestId('search-input').fill('lastplayed<1d')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  // 只剩一个集合 ⇒ 自动选中并展开：难度面板认出是哪一份。
  await expect(difficultyRow(page, 'PlayedRecently')).toHaveCount(1)
  await expect(difficultyRow(page, 'NeverPlayed')).toHaveCount(0)

  // ---- 搜索 lastplayed>1d：反过来应该只剩"从未玩过"的那一份（官方已知边界：MinValue 落在"更早"一侧） ----
  await page.getByTestId('search-input').fill('lastplayed>1d')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect(difficultyRow(page, 'NeverPlayed')).toHaveCount(1)
  await expect(difficultyRow(page, 'PlayedRecently')).toHaveCount(0)

  // ---- 清空搜索，按"最近游玩"降序排序：刚标记的那份应该排在最前面 --------------------------------------
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
  await selectOption(page.getByTestId('sort-select'), 'lastPlayed')
  await filterDebounced(page) // 137：排序走 250 ms 防抖，下面要读列表顺序
  // 43o 原值 → 新值 + 理由（原因码 C10：D193 把排序比较器换成官方的，方向语义随之变；标签按 leader 裁定 SORTLABEL-6033 改正）：
  // 原值：先读到「升序」就点一下切成「降序」，再期望刚标记的排最前（旧实现里降序 = 时间戳大的在前）。
  // 新值：官方对最近游玩本来就是新的在前（`BeatmapCarouselFilterSorting.cs:93-97`），所以**默认**就读「降序」（箭头朝下）且刚标记的排最前；点一下读「升序」（箭头朝上）且顺序反过来。
  // 标签与顺序都断言（标签说实话 = 标签对应的方向就是实际顺序）。理由：`sortRows` 的开关是「把官方顺序整体反过来」，按钮文案由 `sortDirectionLabel` 按键的官方方向表派生。
  const directionBtn = page.getByTestId('sort-direction')
  await expect(directionBtn, '最近游玩默认读「降序」（官方新的在前）').toHaveText('降序')
  await expect(directionBtn.locator('[data-icon]'), '默认降序：箭头朝下').toHaveAttribute('data-icon', 'arrow-down')

  // 集合面板（两份标题、艺术家相同）分不出谁是谁：点第一个、再点最后一个，读选中的难度名。
  const sets = page.getByTestId('beatmap-set')
  await expect(sets).toHaveCount(2)
  await sets.first().click()
  await globalSettled(page)
  await expect(page.getByTestId('selected-version'), '默认方向：第一个集合是刚标记的那份（官方 LastPlayed 新的在前）').toHaveText('PlayedRecently')
  await sets.last().click()
  await globalSettled(page)
  await expect(page.getByTestId('selected-version'), '默认方向：最后一个集合是从未玩过的那份').toHaveText('NeverPlayed')
  await directionBtn.click()
  await expect(directionBtn, '点一下之后读「升序」').toHaveText('升序')
  await expect(directionBtn.locator('[data-icon]'), '升序：箭头朝上').toHaveAttribute('data-icon', 'arrow-up')
  await filterDebounced(page) // 137：方向也走 250 ms 防抖，等列表反过来再点
  await sets.first().click()
  await globalSettled(page)
  await expect(page.getByTestId('selected-version'), '反转后：第一个集合是从未玩过的那份').toHaveText('NeverPlayed')
  await sets.last().click()
  await globalSettled(page)
  await expect(page.getByTestId('selected-version'), '反转后：最后一个集合是刚标记的那份').toHaveText('PlayedRecently')
  // 对照：官方默认升序的键（按标题）切过去，反转状态保持，文案随键翻回：反转 + 升序键 ⇒「降序」；再点一下（取消反转）⇒「升序」。
  await selectOption(page.getByTestId('sort-select'), 'title')
  await expect(directionBtn, '按标题 + 已反转 ⇒ 降序').toHaveText('降序')
  await expect(directionBtn.locator('[data-icon]'), '降序：箭头朝下').toHaveAttribute('data-icon', 'arrow-down')
  await directionBtn.click()
  await expect(directionBtn, '按标题 + 未反转 ⇒ 升序（默认）').toHaveText('升序')
  await expect(directionBtn.locator('[data-icon]'), '升序：箭头朝上').toHaveAttribute('data-icon', 'arrow-up')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 34b 第三修复轮：`GroupMode.LastPlayed` 分组接线——官方 `GroupMode.cs:38-39`（枚举成员）、
// `BeatmapCarouselFilterGrouping.cs:160-161,191-200`（`LastPlayed` 分支按日期分桶，从未游玩的
// 谱面单独归到"从未游玩"一组）。「按最近游玩分组」选项之前 `songSelectFilter.ts` 的
// `GroupMode` 里没有，只有搜索键/排序接了 `lastPlayedStore`。
test('按"最近游玩"分组：标记已游玩的落进"今天"分组，未标记的落进"从未游玩"分组', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osz = buildOsz({
    'played.osu': buildOsu({ version: 'PlayedRecently', setId: 900301 }),
  })
  const oszNever = buildOsz({
    'never.osu': buildOsu({ version: 'NeverPlayed', setId: 900302 }),
  })
  await page.getByTestId('osz-file-input').setInputFiles([
    { name: 'played.osz', mimeType: 'application/octet-stream', buffer: osz },
    { name: 'never.osz', mimeType: 'application/octet-stream', buffer: oszNever },
  ])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

  await markPlayed(page, 'PlayedRecently')

  await selectOption(page.getByTestId('group-select'), 'lastPlayed')

  const headers = page.getByTestId('group-header')
  await expect(headers).toHaveCount(2)
  await expect(headers.nth(0).getByTestId('group-header-title')).toHaveText('今天')
  await expect(headers.nth(1).getByTestId('group-header-title')).toHaveText('从未游玩')
  await expect(headers.nth(0).getByTestId('group-header-count'), '每组一个集合（数量胶囊数的是集合）').toHaveText('1')
  await expect(headers.nth(1).getByTestId('group-header-count')).toHaveText('1')

  // 分组归属：选中项是刚标记的那份，分组后它所在的"今天"自动展开（R17），只有它的集合面板可见；
  // 点"从未游玩"的标题 ⇒ 它展开、"今天"收起，唯一的集合面板点下去选中的是另一份——不是只看"两个 header 都出现了"这种弱断言。
  await expect(headers.nth(0)).toHaveAttribute('aria-expanded', 'true')
  await expect(headers.nth(1)).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await globalSettled(page)
  await expect(page.getByTestId('selected-version')).toHaveText('PlayedRecently')
  await headers.nth(1).click()
  await expect(headers.nth(1)).toHaveAttribute('aria-expanded', 'true')
  await expect(headers.nth(0)).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await page.getByTestId('beatmap-set').click()
  await globalSettled(page)
  await expect(page.getByTestId('selected-version')).toHaveText('NeverPlayed')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
