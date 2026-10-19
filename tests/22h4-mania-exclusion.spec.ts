// 22h-4：E4（mod 面板的互斥：mania 的 HD / FI / CO / FL 两两互斥；osu! / taiko / catch 的 HD 与 FL 可以同时选，且面板里没有 CO / FI）。
//
// 契约（票面「裁定」第 1 条与「22h-3 验收」；官方 `ManiaModWithPlayfieldCover.cs:19`、`ManiaModHidden.cs`、`ManiaModFadeIn.cs`、`ManiaModCover.cs`、`ManiaModFlashlight.cs:16` 的
// `IncompatibleMods` 双向声明；`CORE_RULESET_COVERAGE`：FI、CO 只进 mania）：
//   * mania：四个 mod 共 6 对，每一对两个方向都测（共 12 个有序对）：先清空，点 a ⇒ 选中集合恰为 {a}；再点 b ⇒ 恰为 {b}（a 被顶掉）；
//   * osu! / taiko / catch：点 HD 再点 FL ⇒ 选中集合为 {FL, HD}（两者可以同时选）；`mod-chip-co`、`mod-chip-fi` 不存在。
//
// 测量：真实面板点击；读的是芯片 DOM 的 `.active` 类（用户看到的选中态）。进选歌页只经 `navigation.ts` 的 `gotoSongSelect`；导入各模式的夹具谱面后，面板按所选谱面的 ruleset 分桶。
// 整条用例不进游玩屏，不用时钟，没有时序。
//
// 拔线（第二段做）：拔掉 mania 互斥组 → 12 个有序对里 a、b 同时选中；让 CO / FI 进别的模式 → 非 mania 面板里能找到这两个芯片。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods } from './helpers/songSelect43d'
import { activeChips, catchMap, clearAllChips, clickChip, importOnly, maniaMap, osuMap, taikoMap, type Mode } from './helpers/visibility22h4'

const MANIA_GROUP = ['HD', 'FI', 'CO', 'FL'] as const
const BUILD: Record<Mode, (setId: number) => { osz: Buffer; name: string }> = { osu: osuMap, taiko: taikoMap, catch: catchMap, mania: maniaMap }
const SET_IDS: Record<Mode, number> = { osu: -22461, taiko: -22462, catch: -22463, mania: -22464 }

async function openFor(page: Page, mode: Mode): Promise<void> {
  const m = BUILD[mode](SET_IDS[mode])
  await gotoSongSelect(page)
  await importOnly(page, m.osz, m.name)
  await openSongSelectMods(page)
}

test('E4 mania：HD / FI / CO / FL 两两互斥，点一个顶掉另一个（12 个有序对）', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await openFor(page, 'mania')
  const bad: string[] = []
  const rows: unknown[] = []

  // 四个芯片都应存在。
  for (const a of MANIA_GROUP) {
    const n = await page.getByTestId(`mod-chip-${a.toLowerCase()}`).count()
    if (n !== 1) bad.push(`mania 面板里应恰有 1 个 ${a} 芯片，实际 ${n}`)
  }

  for (const a of MANIA_GROUP) {
    for (const b of MANIA_GROUP) {
      if (a === b) continue
      await clearAllChips(page)
      await clickChip(page, a)
      const afterA = await activeChips(page)
      await clickChip(page, b)
      const afterB = await activeChips(page)
      rows.push({ a, b, afterA, afterB })
      if (afterA.join(',') !== a) bad.push(`先点 ${a}：选中集合应为 {${a}}，实际 {${afterA.join(', ')}}`)
      if (afterB.join(',') !== b) bad.push(`再点 ${b}：应顶掉 ${a}，选中集合应为 {${b}}，实际 {${afterB.join(', ')}}`)
    }
  }
  testInfo.annotations.push({ type: '22h4-e4-mania', description: JSON.stringify(rows) })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

for (const mode of ['osu', 'taiko', 'catch'] as const) {
  test(`E4 ${mode}：HD 与 FL 可以同时选中；面板里没有 CO、FI`, async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await openFor(page, mode)
    const bad: string[] = []
    for (const a of ['hd', 'fl']) {
      const n = await page.getByTestId(`mod-chip-${a}`).count()
      if (n !== 1) bad.push(`${mode} 面板里应恰有 1 个 ${a.toUpperCase()} 芯片，实际 ${n}`)
    }
    for (const a of ['co', 'fi']) {
      const n = await page.getByTestId(`mod-chip-${a}`).count()
      if (n !== 0) bad.push(`${mode} 面板里不应有 ${a.toUpperCase()} 芯片（只进 mania），实际 ${n} 个`)
    }
    await clearAllChips(page)
    await clickChip(page, 'hd')
    const afterHd = await activeChips(page)
    await clickChip(page, 'fl')
    const afterBoth = await activeChips(page)
    testInfo.annotations.push({ type: `22h4-e4-${mode}`, description: JSON.stringify({ afterHd, afterBoth }) })
    if (afterHd.join(',') !== 'HD') bad.push(`${mode} 先点 HD：选中集合应为 {HD}，实际 {${afterHd.join(', ')}}`)
    if (afterBoth.join(',') !== 'FL,HD') bad.push(`${mode} 再点 FL：HD 与 FL 应同时选中 {FL, HD}，实际 {${afterBoth.join(', ')}}`)
    expect(bad, bad.join('\n')).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
