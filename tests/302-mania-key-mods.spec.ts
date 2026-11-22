// 302：mania 的 Dual Stages（DS）与 1K–10K 照官方作为普通可选转换类 mod 进面板（302 号票；spec 故事 118）。
//
// 官方依据（`git show pinned-b11b274d:<path>`）：
//   · 面板次序：`osu.Game.Rulesets.Mania/ManiaRuleset.cs` 的 `GetModsFor(ModType.Conversion)`：RD、DS、MR、DA、（CL 本仓没有）、IN、CS、HO，
//     然后 `MultiMod(Key1…Key10)` 展平成 1K…10K。
//   · 转谱：`ManiaKeyMod.ApplyToBeatmapConverter`、`ManiaModDualStages.ApplyToBeatmapConverter` 在 `IsForCurrentRuleset` 时早退，
//     本仓不做跨模式转谱（决策地图 Q4），所以它们不改原生谱面的列数、物件与判定。
//   · 倍率：`ManiaScoreMultiplierCalculator.cs` 对 `ManiaModKey1…10` 挂 `keyModMultiplier(Context.Score)`，没有 `IsForCurrentRuleset` 判断；
//     新分数取 0.9。所以键位在原生谱面上倍率也是 0.9（这里断言官方的 `0.90x`）。DS 没有倍率（1.0）。
//   · Ranked：`ManiaModKey1`、`Key2`、`Key3`、`Key10` 覆写为 false；`Key4`–`Key9` 沿用 `ManiaKeyMod.Ranked => UsesDefaultConfiguration`（键位没有设置，恒真）；
//     `ManiaModDualStages` 没有覆写（false）。Ranked 全表由 `src/mods/modRanked.test.mts` 守；E4 在面板开着时抽查页脚的 DS、4K、1K、10K。
//
// 端到端，从真实入口进：选歌页导入 → 开 mod 面板点芯片 → 开局 / 暂停退出。读数：`__owGameplayRuleset()`（物件表与判定）、
// 页脚 `footer-mods-summary-multiplier`（倍率）、`selected-star`（星级）、`mod-ranking-text` 与 `mod-ranking-status`（Ranked 盒，在面板里）、`footer-unranked-badge`（徽标）、`mod-chip-*` 的 `.active` 与 `data-type`（面板次序）。
//
// 夹具全部自造、纯 ASCII：一张原生 7K 谱（CircleSize 7，七列各一个单点），期望值在用例里手算。

import { test, expect, type Page } from '@playwright/test'
import { HitResult } from '../src/scoring/hitResult.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { activeChips, beginPlay, importOnly } from './helpers/visibility22h4'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures.ts'
import { pressKeyAt, readRuleset } from './helpers/failMods22e'
import { readManiaMeta, readManiaObjects } from './helpers/conversionMods22k'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** 面板上 mania 的 Conversion 栏，官方次序（`ManiaRuleset.cs` 的 `GetModsFor(Conversion)` 展平，只含本仓有的 mod）。 */
const CONVERSION_ORDER = ['RD', 'DS', 'MR', 'DA', 'IN', 'CS', 'HO', '1K', '2K', '3K', '4K', '5K', '6K', '7K', '8K', '9K', '10K']

/** 7K 的七个单点：第 i 列在 `TIMES_7K[i]` 毫秒。 */
const TIMES_7K = [3000, 3500, 4000, 4500, 5000, 5500, 6000] as const

/** 7K 的默认键位（`src/settings/keybinds.ts` 的 `generateVariantKeyBindings(7, …)`：左手 s d f，中间 space，右手 j k l）。 */
const KEY_7K = [
  { code: 'KeyS', key: 's' },
  { code: 'KeyD', key: 'd' },
  { code: 'KeyF', key: 'f' },
  { code: 'Space', key: ' ' },
  { code: 'KeyJ', key: 'j' },
  { code: 'KeyK', key: 'k' },
  { code: 'KeyL', key: 'l' },
] as const

/** 落点偏差上限（与 22k 同口径）。 */
const ON_TIME_MS = 12
const LATE_MS = 10

/** 原生 7K 谱：七列各一个单点，列 i 的 x 取列中心（官方列号 = floor(x × 列数 / 512)）。 */
function sevenKeyMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-302-mania-7k'
  const x = (column: number): number => Math.floor(((column + 0.5) * 512) / 7)
  const objects = TIMES_7K.map((t, column) => `${x(column)},192,${t},1,0,0:0:0:0:`)
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3
StackLeniency: 0

[Metadata]
Title:302 native 7K
TitleUnicode:302 native 7K
Artist:302
ArtistUnicode:302
Creator:302
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:7
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${objects.join('\n')}
`
  return { osz: buildOsz22h4(name, text, 8000), name }
}

/** 七个单点，播完之前（未判定）与判定后的期望值。 */
const TAPS_7K = TIMES_7K.map((time, column) => ({ kind: 'tap' as const, column, time }))

/** 选中一个 mod（打开面板 → 点芯片 → 关面板），与用户路径一致。 */
async function pickMod(page: Page, acronym: string): Promise<void> {
  await openSongSelectMods(page)
  const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
  await chip.click()
  await expect(chip).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

/** 读一个芯片的选中态（芯片只在面板打开时渲染）。 */
async function expectChip(page: Page, acronym: string, selected: boolean): Promise<void> {
  await openSongSelectMods(page)
  const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
  if (selected) await expect(chip).toHaveClass(/active/)
  else await expect(chip).not.toHaveClass(/active/)
  await closeSongSelectMods(page)
}

/** 页脚 Ranked 盒与徽标，三处一起看（同 43j 的 expectState，`tests/43j-songselect-mods-panel.spec.ts:203-207`）。Ranked 盒在浮层里，调用时面板须开着。 */
async function expectRankingBox(page: Page, text: 'Ranked' | 'Unranked', what: string): Promise<void> {
  const ranked = text === 'Ranked'
  await expect(page.getByTestId('mod-ranking-text'), `${what}：Ranked 盒文字`).toHaveText(text)
  await expect(page.getByTestId('mod-ranking-status'), `${what}：data-ranked`).toHaveAttribute('data-ranked', ranked ? 'true' : 'false')
  await expect(page.getByTestId('footer-unranked-badge'), `${what}：页脚徽标`).toHaveClass(ranked ? /is-ranked/ : /is-unranked/)
}

/** 页脚摘要条的 mod 文字（`activeMods.join(' ')`）。 */
async function summaryMods(page: Page): Promise<string> {
  return (await page.getByTestId('footer-mods-summary-mods').textContent()) ?? ''
}

/** 开局：点「开始」→ 等游玩画面（与 22m 同）。 */
async function startPlay(page: Page): Promise<void> {
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
}

test.describe('302 mania 的 Dual Stages 与 1K–10K（端到端）', () => {
  test.setTimeout(120_000)

  test('E1 面板：mania 的 Conversion 栏次序 = 官方 RD、DS、MR、DA、IN、CS、HO、1K…10K', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const m = sevenKeyMap(-30201)
    await importOnly(page, m.osz, m.name)
    await openSongSelectMods(page)
    const order = await page.locator('[data-testid^="mod-chip-"][data-type="Conversion"]').evaluateAll((els) =>
      els.map((el) => (el.getAttribute('data-testid') ?? '').replace('mod-chip-', '').toUpperCase()),
    )
    expect(order).toEqual(CONVERSION_ORDER)
    await closeSongSelectMods(page)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('E2 互斥：十个键位 mod 两两互斥；DS 与键位同开', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const m = sevenKeyMap(-30202)
    await importOnly(page, m.osz, m.name)
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-4k').click()
    await page.getByTestId('mod-chip-7k').click()
    expect(await activeChips(page), '4K 被 7K 顶掉').toEqual(['7K'])
    await page.getByTestId('mod-chip-10k').click()
    expect(await activeChips(page), '7K 被 10K 顶掉').toEqual(['10K'])
    await page.getByTestId('mod-chip-ds').click()
    expect(await activeChips(page), 'DS 不入键位组，与 10K 同开').toEqual(['10K', 'DS'])
    await page.getByTestId('mod-chip-1k').click()
    expect(await activeChips(page), '1K 顶掉 10K，DS 留着').toEqual(['1K', 'DS'])
    await closeSongSelectMods(page)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  for (const [label, mods] of [
    ['不选', []],
    ['选 4K 与 DS', ['4k', 'ds']],
  ] as const) {
    test(`E3 原生 7K 谱（${label}）：七列、七个单点的时刻与判定逐项相同`, async ({ page }) => {
      const errors = collectPageErrors(page)
      const m = sevenKeyMap(-30203)
      await beginPlay(page, m.osz, m.name, [...mods], false)

      // 物件表：列与时刻照谱面（列数仍是 7，没有被压成 4 列）；判定还没有。
      expect(await readManiaObjects(page)).toEqual(TAPS_7K.map((o) => ({ ...o, result: null })))
      expect(await readManiaMeta(page)).toEqual({ breakCount: 0, constantSpeed: false })

      // 逐个在时刻上按下（与 22k 同口径：落点偏差超限即抛错）。
      for (let column = 0; column < 7; column++) await pressKeyAt(page, KEY_7K[column]!, TIMES_7K[column]! + LATE_MS, ON_TIME_MS)

      expect(await readManiaObjects(page)).toEqual(TAPS_7K.map((o) => ({ ...o, result: HitResult.Perfect })))
      const rs = await readRuleset(page)
      expect(rs.judgedCount).toBe(7)
      expect(rs.hits.map((h) => h.result)).toEqual(Array(7).fill(HitResult.Perfect))
      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  }

  test('E4 选歌页：DS 的倍率 1.00x；4K 的倍率 0.90x（官方 keyModMultiplier(null)）；星级不因选中而变；页脚 Ranked 照官方', async ({ page }) => {
    await gotoSongSelect(page)
    const m = sevenKeyMap(-30204)
    await importOnly(page, m.osz, m.name)
    const star = page.getByTestId('selected-star')
    const starBefore = await star.textContent()
    await pickMod(page, 'DS')
    await expect(page.getByTestId('footer-mods-summary-multiplier')).toHaveText('1.00x')
    await pickMod(page, '4K')
    await expect(page.getByTestId('footer-mods-summary-multiplier')).toHaveText('0.90x')
    expect(await star.textContent(), '星级不变').toBe(starBefore)

    // Ranked（官方）：面板开着时看页脚。DS 与 4K 同开 ⇒ Unranked（任一不 Ranked）；取消 DS 只剩 4K ⇒ Ranked；
    // 1K、10K 覆写为 false，各自单独 ⇒ Unranked（选 1K 时 4K 被顶掉，选 10K 时 1K 被顶掉）。
    await openSongSelectMods(page)
    await expectRankingBox(page, 'Unranked', 'DS + 4K')
    await page.getByTestId('mod-chip-ds').click()
    await expectRankingBox(page, 'Ranked', '4K 单独')
    await page.getByTestId('mod-chip-1k').click()
    await expectRankingBox(page, 'Unranked', '1K 单独')
    await page.getByTestId('mod-chip-10k').click()
    await expectRankingBox(page, 'Unranked', '10K 单独')
    await closeSongSelectMods(page)
  })

  test('E5 持久化：选 10K 与 DS → 开局 → 暂停退出 → 回到选歌页，两者仍选中', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const m = sevenKeyMap(-30205)
    await importOnly(page, m.osz, m.name)
    await pickMod(page, '10K')
    await pickMod(page, 'DS')
    expect(await summaryMods(page)).toContain('10K')

    await startPlay(page)
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-quit').click()

    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
    await expectChip(page, '10K', true)
    await expectChip(page, 'DS', true)
    expect(await summaryMods(page)).toContain('10K')
    expect(await summaryMods(page)).toContain('DS')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
