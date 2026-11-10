// 22f 段 B：catch 难度计算路径上的 DA（`calculateCatchDifficulty`）。MR 在 `objectModel.ts` 里接线（`mirror`），它的星级对照官方 oracle 的 `[MR]` 行（`src/difficulty/oracle.test.mts`：
// 原生谱 `diffcalc-test.osu` 开 MR 的星级与不开不同，起初误以为镜像不改星级，没接线，是新 oracle 行把它测红的）。
//
// 官方 `DifficultyCalculator.Calculate` 经 `GetPlayableBeatmap(ruleset, mods)`（`WorkingBeatmap.cs:277-352`）：DA 是 `IApplicableToDifficulty`，其 Spicy Patterns
// 是 `IApplicableToBeatmapProcessor`，与 HR 同一个开关（`CatchModDifficultyAdjust.cs:85-89`）。期望值是独立构造的等价输入：
//   - DA 的 CS、AR：把谱面的字段直接改成同一个值、不开 mod 算出的星级；
//   - DA 的 Spicy Patterns：开 HR 与「DA 设成 HR 施加之后的 CS/AR/OD/HP + Spicy Patterns」应得到同一个星级（HR 的标量路径已由 22c 对 oracle 验过）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { applyModsToDifficulty } from '../../mods/applyModsToBeatmap.ts'
import { withSelectedModSetting, type SelectedModSettings } from '../../mods/modSettings.ts'
import { calculateCatchDifficulty } from './calculator.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

function set(settings: SelectedModSettings, key: string, value: number | boolean): SelectedModSettings {
  return withSelectedModSetting('catch', settings, 'DA', key, value)
}

test('星级（catch DA）：CS、AR 等于把谱面对应字段改成同一个值、不开 mod 算出的星级；不设任何项等于不开 DA', async () => {
  const raw = loadRaw('src/difficulty/catch/fixtures/diffcalc-test.osu')
  const edited: Beatmap = { ...raw, difficulty: { ...raw.difficulty, circleSize: 5.5, approachRate: 9.5 } }
  const viaDa = await calculateCatchDifficulty(raw, ['DA'], undefined, set(set({}, 'circle_size', 5.5), 'approach_rate', 9.5))
  assert.equal(viaDa.starRating, (await calculateCatchDifficulty(edited, [])).starRating)
  assert.notEqual(viaDa.starRating, (await calculateCatchDifficulty(raw, [])).starRating, '前提：CS、AR 确实影响星级')
  assert.equal((await calculateCatchDifficulty(raw, ['DA'])).starRating, (await calculateCatchDifficulty(raw, [])).starRating)
})

test('星级（catch DA）：Spicy Patterns 与 HR 的位置扰动是同一个开关——DA 设成 HR 施加之后的难度并开它，星级等于开 HR；不开它则不同', async () => {
  const raw = loadRaw('src/difficulty/catch/fixtures/diffcalc-test.osu')
  const hrDifficulty = applyModsToDifficulty('catch', raw.difficulty, ['HR'])
  let s = set({}, 'circle_size', hrDifficulty.circleSize)
  s = set(s, 'approach_rate', hrDifficulty.approachRate)
  s = set(s, 'overall_difficulty', hrDifficulty.overallDifficulty)
  s = set(s, 'drain_rate', hrDifficulty.hpDrainRate)
  const hr = await calculateCatchDifficulty(raw, ['HR'])
  assert.equal((await calculateCatchDifficulty(raw, ['DA'], undefined, set(s, 'hard_rock_offsets', true))).starRating, hr.starRating)
  assert.notEqual((await calculateCatchDifficulty(raw, ['DA'], undefined, s)).starRating, hr.starRating, '前提：位置扰动确实影响这份谱面的星级')
})
