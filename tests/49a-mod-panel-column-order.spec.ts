// 49a：Mods 浮层每个模式、每个类型栏的卡片次序 = 官方该模式 `GetModsFor(type)` 的次序（只列本仓有的 mod）。
//
// 契约（票面 `.scratch/rebuild/issues/49a-mod-panel-rd-da-order.md` 的 Agent Brief）：
//   · taiko Conversion RD DA SW SG CS（旧：DA RD SW CS SG）；mania Conversion RD DS MR DA IN CS HO 1K…10K（302 增 DS 与 1K–10K；302 前为 RD MR DA IN CS HO，更早为 DA RD MR IN CS HO）；
//   · Fun：osu WU WD MU AS SY（旧：WU WD AS MU SY），taiko、mania WU WD MU AS（旧：WU WD AS MU）；其余栏保持。
//   · 新选中的 mod 插入已选列表的位置按面板次序：其余已选的按面板次序整理，新点的在最后。
// 官方：pinned-b11b274d `OsuRuleset.cs:160-234`、`TaikoRuleset.cs:132-190`、`CatchRuleset.cs:112-169`、`ManiaRuleset.cs:236-307`（期望值手写在本文件里，不 import 产品里的次序表）。
//
// 测量：真实面板、DOM 里卡片的先后（`data-type` 分栏），不读产品里的目录常量。进选歌页只经 `navigation.ts` 的 `gotoSongSelect`，导入各模式的自造夹具，没有时序。
//
// 拔线：`challengeCatalogue.ts` 的 `panelModsForRuleset` 改回 `[...coreModsForRuleset(mode), ...challengeModsForRuleset(mode)]`（不按模式整理）⇒ 逐栏用例里 taiko / mania 的
// Conversion 与 osu / taiko / mania 的 Fun 红；`SongSelect.svelte` 的 `toggleModByAcronym` 不传 `panelOrder` ⇒ 选中次序用例红。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods } from './helpers/songSelect43d'
import { catchMap, clearAllChips, clickChip, importOnly, maniaMap, osuMap, taikoMap, type Mode } from './helpers/visibility22h4'

const BUILD: Record<Mode, (setId: number) => { osz: Buffer; name: string }> = { osu: osuMap, taiko: taikoMap, catch: catchMap, mania: maniaMap }
const SET_IDS: Record<Mode, number> = { osu: -49101, taiko: -49102, catch: -49103, mania: -49104 }

type Column = 'DifficultyReduction' | 'DifficultyIncrease' | 'Conversion' | 'Automation' | 'Fun'

const OFFICIAL: Record<Mode, Record<Column, readonly string[]>> = {
  osu: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['DA', 'RD', 'MR', 'AL', 'SG'],
    Automation: ['AT', 'CN', 'RX', 'AP', 'SO'],
    Fun: ['WU', 'WD', 'MU', 'AS', 'SY'],
  },
  taiko: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['RD', 'DA', 'SW', 'SG', 'CS'],
    Automation: ['AT', 'CN', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'AS'],
  },
  catch: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['DA', 'MR'],
    Automation: ['AT', 'CN', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'SY'],
  },
  mania: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC', 'NR'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'FI', 'HD', 'CO', 'FL', 'AC'],
    Conversion: ['RD', 'DS', 'MR', 'DA', 'IN', 'CS', 'HO', '1K', '2K', '3K', '4K', '5K', '6K', '7K', '8K', '9K', '10K'],
    Automation: ['AT', 'CN'],
    Fun: ['WU', 'WD', 'MU', 'AS'],
  },
}

/** 点芯片；选中 DA 会把定制区「由 mod 展开」、挡住浮层里其余位置（下一次点击只收起它，`ModCustomisationPanel.cs:126-130`），所以点完先 Esc 收起（Esc 先收定制区、不关浮层）。 */
async function pick(page: Page, acronym: string): Promise<void> {
  await clickChip(page, acronym)
  if (acronym === 'da') {
    await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('mod-customisation')).not.toHaveAttribute('data-expanded', 'true')
  }
}

async function openFor(page: Page, mode: Mode): Promise<void> {
  const m = BUILD[mode](SET_IDS[mode])
  await gotoSongSelect(page)
  await importOnly(page, m.osz, m.name)
  await openSongSelectMods(page)
}

/** 面板里的卡片按 DOM 先后，按 `data-type` 分栏。 */
async function columnsOnPanel(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(() => {
    const out: Record<string, string[]> = {}
    for (const el of document.querySelectorAll('.ss-mod-chips .ss-mod-chip')) {
      const type = el.getAttribute('data-type') ?? '?'
      ;(out[type] ??= []).push((el.getAttribute('data-testid') ?? '').replace('mod-chip-', '').toUpperCase())
    }
    return out
  })
}

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  test(`49a ${mode}：Mods 浮层每一栏的卡片次序等于官方 GetModsFor`, async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await openFor(page, mode)
    const columns = await columnsOnPanel(page)
    testInfo.annotations.push({ type: `49a-columns-${mode}`, description: JSON.stringify(columns) })
    for (const [type, expected] of Object.entries(OFFICIAL[mode])) {
      expect(columns[type], `${mode} 的 ${type} 栏`).toEqual([...expected])
    }
    // 面板上没有别的类型栏（System 官方不进面板）。
    expect(Object.keys(columns).sort(), `${mode} 的栏集合`).toEqual(Object.keys(OFFICIAL[mode]).sort())
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('49a taiko：选中列表按面板次序整理——先点 DA、RD、SG，底栏是 RD DA SG', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await openFor(page, 'taiko')
  await clearAllChips(page)
  await pick(page, 'da')
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('DA')
  // 新点的在最后：RD 在 DA 之后；官方次序是 RD 在 DA 之前，所以下一次点击整理其余已选时 RD、DA 换位。
  await clickChip(page, 'rd')
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('DA RD')
  await clickChip(page, 'sg')
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('RD DA SG')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('49a mania：先点 DA、MR、RD、HO 再取消 HO，其余按面板次序是 RD MR DA', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await openFor(page, 'mania')
  await clearAllChips(page)
  for (const a of ['da', 'mr', 'rd']) await pick(page, a)
  // 每次点击都把其余已选的整理成面板次序、新点的放最后：DA → DA MR → MR DA RD。
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('MR DA RD')
  await clickChip(page, 'ho')
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('RD MR DA HO')
  await clickChip(page, 'ho')
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('RD MR DA')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
