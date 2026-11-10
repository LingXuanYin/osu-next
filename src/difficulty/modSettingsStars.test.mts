// 22i：难度计算读 mod 的设置值（速率与 osu HD 的 only_fade_approach_circles）。
//
// 期望值是官方代码实算的：oracle（`tools/ref/diffcalc-oracle`）编译的 `pinned-b11b274d` 官方 dll，设置经 `APIMod.ToMod` 写进 mod 实例，
// 再 `CreateDifficultyCalculator(working).Calculate(mods)`；谱面用 oracle 同一个 `Fixtures.Load`（ppy 自造的合成夹具）。
// 探针代码与产出在 22i 证据目录（`official-stars-with-settings.tsv`）。容差同官方 `DifficultyCalculatorTest.CHECK_PRECISION`。
//
// 官方读这些设置的地方：速率 `ModUtils.CalculateRateWithMods`（`osu.Game/Utils/ModUtils.cs:288-297`）；
// HD `Reading.cs:27`、`FlashlightEvaluator.cs:74`（`OnlyFadeApproachCircles` 开时不算「隐藏物件本体」）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { RulesetId } from '../beatmap/types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'
import { getDifficultyCalculator } from './registry.ts'

const OFFICIAL_TOLERANCE = 1e-5

function load(path: string) {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'), { onWarning: () => {} })
}

const CASES: readonly { mode: RulesetId; fixture: string; mods: string[]; settings: SelectedModSettings; stars: number; maxCombo: number }[] = [
  { mode: 'osu', fixture: './osu/fixtures/diffcalc-test.osu', mods: ['DT'], settings: { DT: { speed_change: 1.2, adjust_pitch: false } }, stars: 7.356029590408992, maxCombo: 239 },
  { mode: 'osu', fixture: './osu/fixtures/diffcalc-test.osu', mods: ['HT'], settings: { HT: { speed_change: 0.6, adjust_pitch: false } }, stars: 4.655460991976424, maxCombo: 239 },
  { mode: 'osu', fixture: './osu/fixtures/diffcalc-test.osu', mods: ['WU'], settings: { WU: { initial_rate: 1.25, final_rate: 1.5, adjust_pitch: true } }, stars: 7.565580503861228, maxCombo: 239 },
  { mode: 'osu', fixture: './osu/fixtures/diffcalc-test.osu', mods: ['HD'], settings: { HD: { only_fade_approach_circles: true } }, stars: 6.524323005451469, maxCombo: 239 },
  { mode: 'osu', fixture: './osu/fixtures/diffcalc-test.osu', mods: ['HD'], settings: {}, stars: 6.668296616486053, maxCombo: 239 },
  { mode: 'taiko', fixture: './taiko/fixtures/diffcalc-test-strong.osu', mods: ['DT'], settings: { DT: { speed_change: 1.2, adjust_pitch: false } }, stars: 3.7831093753007115, maxCombo: 200 },
  { mode: 'catch', fixture: './catch/fixtures/diffcalc-test.osu', mods: ['DT'], settings: { DT: { speed_change: 1.2, adjust_pitch: false } }, stars: 4.4823324423553395, maxCombo: 127 },
  { mode: 'mania', fixture: './mania/fixtures/diffcalc-test.osu', mods: ['DT'], settings: { DT: { speed_change: 1.2, adjust_pitch: false } }, stars: 2.5236112798810018, maxCombo: 242 },
  { mode: 'mania', fixture: './mania/fixtures/diffcalc-test.osu', mods: ['AS'], settings: { AS: { initial_rate: 0.8, adjust_pitch: true } }, stars: 2.0967631107053215, maxCombo: 242 },
]

for (const c of CASES) {
  test(`${c.mode} ${c.mods.join('+')} ${JSON.stringify(c.settings)}：星级等于官方实算`, async () => {
    const attrs = await getDifficultyCalculator(c.mode).calculate(load(c.fixture), c.mods, c.settings)
    assert.equal(attrs.maxCombo, c.maxCombo)
    assert.ok(Math.abs(attrs.starRating - c.stars) < OFFICIAL_TOLERANCE, `实际 ${attrs.starRating}，官方 ${c.stars}`)
  })
}
