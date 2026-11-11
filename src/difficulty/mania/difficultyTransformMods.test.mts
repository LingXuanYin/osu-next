// 22f 段 B：mania 难度计算路径上的 RD、MR、DA——都不改星级，所以难度计算器里没有为它们接线。
//
// 官方 `DifficultyCalculator.Calculate` 经 `GetPlayableBeatmap(ruleset, mods)`（`WorkingBeatmap.cs:277-352`）：RD、MR 是转谱之后的 `IApplicableToBeatmap`
// （`ManiaModRandom.cs:20-28`、`ManiaModMirror.cs:19-24`），只改列号。但 mania 的星级与列号无关：`IndividualStrainEvaluator` 只看同一列内的相邻物件，
// `OverallStrainEvaluator`（`Evaluators/OverallStrainEvaluator.cs:17-58`）只看别的物件的起止时刻，没有任何一处读列号的相对位置，所以任何列的置换（RD）与
// 翻转（MR）都得到同一个星级与最大连击。DA 在 mania 只有 OD 与 HP，星级路径不读任何难度字段（`calculator.ts` 头注释）。
//
// 这里用 oracle（`playable-mania.json`，官方实跑）里 RD、MR 作业的列号，写回谱面的 x（`x = floor((列 + 0.5) × 512 / 列数)`，转谱读回同一列）后不开 mod 算出的星级，
// 与不开 mod、开 RD / MR / DA 的星级逐位相等。若以后官方的 mania 星级读了列号（例如按相邻列加权），这几条会变红，那时要在 `buildManiaBeatmapModel` 接上
// `applyManiaColumnMods`（`modes/mania/columnTransforms.ts`，游玩路径已经在用）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { deserializeSelectedModSettings, withSelectedModSetting } from '../../mods/modSettings.ts'
import { calculateManiaDifficulty } from './calculator.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-mania.json', import.meta.url)

interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly columns: number
  readonly objects: readonly { readonly column: number }[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: OracleJob[] }).jobs

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

function withColumns(beatmap: Beatmap, columns: readonly number[], total: number): Beatmap {
  assert.equal(beatmap.hitObjects.length, columns.length)
  return { ...beatmap, hitObjects: beatmap.hitObjects.map((o, i) => ({ ...o, x: Math.floor(((columns[i]! + 0.5) * 512) / total) })) }
}

for (const job of jobs.filter((j) => j.mods[0]!.acronym === 'RD' || j.mods[0]!.acronym === 'MR')) {
  const mod = job.mods[0]!
  test(`星级（mania ${mod.acronym}）${mod.acronym === 'RD' ? `seed=${String(mod.settings['seed'])}` : ''}：官方的列号写回谱面、开 ${mod.acronym}，星级与最大连击都等于不开 mod`, async () => {
    const raw = loadRaw(job.fixture)
    const nomod = await calculateManiaDifficulty(raw, [])
    const permuted = await calculateManiaDifficulty(withColumns(raw, job.objects.map((o) => o.column), job.columns), [])
    const viaMod = await calculateManiaDifficulty(raw, [mod.acronym], undefined, deserializeSelectedModSettings('mania', { [mod.acronym]: mod.settings }))
    assert.equal(permuted.starRating, nomod.starRating)
    assert.equal(viaMod.starRating, nomod.starRating)
    assert.equal(viaMod.maxCombo, nomod.maxCombo)
  })
}

test('星级（mania DA）：OD 与 HP 不影响星级', async () => {
  const raw = loadRaw('src/difficulty/mania/fixtures/diffcalc-test.osu')
  let s = withSelectedModSetting('mania', {}, 'DA', 'overall_difficulty', 10)
  s = withSelectedModSetting('mania', s, 'DA', 'drain_rate', 1)
  assert.equal((await calculateManiaDifficulty(raw, ['DA'], undefined, s)).starRating, (await calculateManiaDifficulty(raw, [])).starRating)
})
