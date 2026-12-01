// #13：选歌页分组下拉的「按键数」与「按获得评级」。官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   `Screens/Select/FilterControl.cs:459-469`   下拉里只有变体数 > 1 的 ruleset（mania）才有 Variant 一项；
//   `FilterControl.cs:480-505`                  当前模式没有这一项时显示「None」，设置里存的值不改写，切回去自动恢复；
//   `BeatmapCarouselFilterGrouping.cs:154-167`  `RankAchieved` 时每个难度单独成行（集合不成组）；
//   `:226-230`、`:469-475`、`:485-490`          两种分组的取值；`BeatmapCarousel.cs:1208` 评级组的 order。
//
// 夹具全部现场合成、纯 ASCII：mania 三个集合（Alpha：4K + 7K 各一个难度；Bravo：4K；Charlie：10K）与一个 osu! 集合。
// 期望值在用例里手算，不 import 产品的 `src/screens/songSelect*.ts`。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { reloadToSongSelect } from './helpers/navigation'
import { dropdownOptions, expectDropdownValue, selectOption } from './helpers/dropdown'
import { readStoredSetting } from './helpers/firstRunStorage41'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { RANK, groupSelect, headerReadings, headers, openLibraryIn, seedRanks, switchRuleset } from './helpers/groupKeyRank13'

test.describe('#13 选歌分组：按键数、按获得评级', () => {
  test.setTimeout(180_000)

  test('mania 的下拉里有「按键数」与「按获得评级」，选「按键数」后按 4K / 7K / 10K 成组，数字小的在前，集合成组、同集合出现在两个组里', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    const values = (await dropdownOptions(groupSelect(page))).map((o) => o.value)
    expect(values).toContain('rankAchieved')
    expect(values.at(-1), '按键数是下拉最后一项（官方 Variant 在枚举末尾）').toBe('keyCount')

    await selectOption(groupSelect(page), 'keyCount')
    await expect(headers(page)).toHaveCount(3)
    // 4K 组：Alpha、Bravo 两个集合；7K：Alpha；10K：Charlie。数量胶囊是集合数（集合成组时数集合）。
    expect(await headerReadings(page)).toEqual([
      { key: 'keys:4', title: '4K', count: '2' },
      { key: 'keys:7', title: '7K', count: '1' },
      { key: 'keys:10', title: '10K', count: '1' },
    ])

    // 展开 7K 组：里面是 Alpha 集合面板（同一个集合在 4K 组里也有一份）。
    await headers(page).nth(1).click()
    await expect(page.getByTestId('beatmap-sets').locator('.ss-set')).toHaveCount(1)
    await expect(page.getByTestId('beatmap-sets').locator('.ss-set')).toContainText('13gr Alpha')
    expect(errors).toEqual([])
  })

  test('切到 osu! 后「按键数」从下拉里消失、列表不分组，设置里仍记着它；切回 mania 自动恢复', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    await selectOption(groupSelect(page), 'keyCount')
    await expect(headers(page)).toHaveCount(3)

    await switchRuleset(page, 'osu')
    await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配')
    await expect(headers(page)).toHaveCount(0)
    await expectDropdownValue(groupSelect(page), 'none')
    expect((await dropdownOptions(groupSelect(page))).map((o) => o.value)).not.toContain('keyCount')
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.songSelectGroupMode.key)).toBe('keyCount')

    await switchRuleset(page, 'mania')
    await expect(headers(page)).toHaveCount(3)
    await expectDropdownValue(groupSelect(page), 'keyCount')
    expect(errors).toEqual([])
  })

  test('按获得评级：按本地最佳成绩（总分最高那局）的评级成组，XH 在最前、没打过的垫底，每个难度单独成行', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    // Alpha-4K：总分最高的一局是 A（更高评级 S 的那局总分低，不算）；Alpha-7K：HD 打出的 S，显示成银色 S；Bravo-4K：失败（F）；Charlie-10K 没有成绩。
    await seedRanks(page, {
      'Alpha-4K': [
        { rank: RANK.A, totalScore: 900_000 },
        { rank: RANK.S, totalScore: 800_000 },
      ],
      'Alpha-7K': [{ rank: RANK.S, totalScore: 700_000, mods: ['HD'] }],
      'Bravo-4K': [{ rank: RANK.F, totalScore: 100_000 }],
    })
    await reloadToSongSelect(page)
    await expect(page.getByTestId('search-match-count')).toHaveText('4 个匹配', { timeout: 60_000 })
    await selectOption(groupSelect(page), 'rankAchieved')
    await expect(headers(page)).toHaveCount(4)
    // SH → A → F → Unplayed（order = -rank：SH -5、A -3、F +1、Unplayed 最大）；每组一个难度（难度单独成行，数量胶囊数难度）。
    expect(await headerReadings(page)).toEqual([
      { key: 'rank:SH', title: '银色 S', count: '1' },
      { key: 'rank:A', title: 'A', count: '1' },
      { key: 'rank:F', title: 'F', count: '1' },
      { key: 'rank:unplayed', title: '未游玩', count: '1' },
    ])

    // 评级组的标题是评级色（官方 `PanelGroupRankDisplay`），「未游玩」是普通组标题。
    const colours = await headers(page).evaluateAll((els) => els.map((h) => (h as HTMLElement).style.getPropertyValue('--ss-group-colour')))
    expect(colours).toEqual(['var(--rank-sh)', 'var(--rank-a)', 'var(--rank-f)', ''])

    // 展开 A 组：里面是单独成行的难度行（不是集合面板），带本地评级小牌。
    await headers(page).nth(1).click()
    const rows = page.getByTestId('beatmap-sets').locator('.ss-row')
    await expect(rows).toHaveCount(1)
    await expect(page.getByTestId('beatmap-sets').locator('.ss-set')).toHaveCount(0)
    await expect(rows.first()).toContainText('Alpha-4K')
    await expect(rows.first().getByTestId('row-local-rank')).toHaveAttribute('data-rank', 'A')
    expect(errors).toEqual([])
  })

  test('osu! 下也有「按获得评级」，没有「按键数」', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'osu', 1)
    const values = (await dropdownOptions(groupSelect(page))).map((o) => o.value)
    expect(values).toContain('rankAchieved')
    expect(values).not.toContain('keyCount')
    await selectOption(groupSelect(page), 'rankAchieved')
    // 没有任何成绩：全部在「未游玩」里（分组条件经 250 ms 防抖才生效，先等标题出现）。
    await expect(headers(page)).toHaveCount(1)
    expect(await headerReadings(page)).toEqual([{ key: 'rank:unplayed', title: '未游玩', count: '1' }])
    expect(errors).toEqual([])
  })
})
