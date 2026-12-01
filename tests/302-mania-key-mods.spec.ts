// 302：mania 的 Dual Stages（DS）与 1K–10K 照官方作为普通可选转换类 mod 进面板（302 号票；spec 故事 118）。
//
// 端到端，从真实入口进：选歌页导入 → 开 mod 面板点芯片 → 开局 / 暂停退出。读数：`__owGameplayRuleset()`（物件表与判定）、
// 页脚 `footer-mods-summary-multiplier`（倍率）、`selected-star`（星级）、`mod-ranking-text` 与 `mod-ranking-status`（Ranked 盒，在面板里）、`footer-unranked-badge`（徽标）、`mod-chip-*` 的 `.active` 与 `data-type`（面板次序）。
//
// 夹具全部自造、纯 ASCII：一张原生 7K 谱（CircleSize 7，七列各一个单点），期望值在用例里手算。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { importOnly } from './helpers/visibility22h4'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** 7K 的七个单点：第 i 列在 `TIMES_7K[i]` 毫秒。 */
const TIMES_7K = [3000, 3500, 4000, 4500, 5000, 5500, 6000] as const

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
