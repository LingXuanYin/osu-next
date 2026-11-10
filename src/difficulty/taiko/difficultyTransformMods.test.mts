// 22f 段 B：taiko 难度计算路径上的 DA 与 RD（`calculateTaikoDifficulty`）。
//
// 官方 `DifficultyCalculator.Calculate` 经 `GetPlayableBeatmap(ruleset, mods)`（`WorkingBeatmap.cs:277-352`）：DA 是 `IApplicableToDifficulty`，RD 在转谱之后
// （`TaikoModRandom.cs:27-31`）。期望值是独立构造出来的等价输入，不与被测代码共用路径：
//   - DA：把谱面的 OD、HP、SliderMultiplier（Scroll Speed 是它的乘子）直接改成施加之后的值、不开 mod 算出的星级；
//   - RD：把 oracle（`playable-taiko.json`，官方实跑）里每个 Hit 的咚咔写进谱面的采样（咔 = hitclap）、不开 mod 算出的星级。
// RD 的种子没写入时用固定回退种子 0（官方每次算都取新随机种子，显示值会随算而变，这里不照搬）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, HitObject, HitSample } from '../../beatmap/types.ts'
import { deserializeSelectedModSettings, withSelectedModSetting } from '../../mods/modSettings.ts'
import { calculateTaikoDifficulty } from './calculator.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-taiko.json', import.meta.url)

interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly objects: readonly { readonly type: string; readonly hitType?: 'Centre' | 'Rim' }[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: OracleJob[] }).jobs

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

/** 把每个圆圈的咚咔按 oracle 的顺序写进采样：咔 = 去掉 hitclap、hitwhistle 之外再加一个 hitclap；咚 = 去掉它们。 */
function withHitTypes(beatmap: Beatmap, types: readonly ('Centre' | 'Rim')[]): Beatmap {
  let next = 0
  const hitObjects: HitObject[] = beatmap.hitObjects.map((o) => {
    if (o.kind !== 'circle') return o
    const type = types[next++]!
    const kept = o.samples.filter((s) => s.name !== 'hitclap' && s.name !== 'hitwhistle')
    const clap: HitSample = { name: 'hitclap', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }
    return { ...o, samples: type === 'Rim' ? [...kept, clap] : kept }
  })
  assert.equal(next, types.length, '圆圈数等于 oracle 的 Hit 数')
  return { ...beatmap, hitObjects }
}

for (const job of jobs.filter((j) => j.mods[0]!.acronym === 'RD')) {
  const seed = job.mods[0]!.settings['seed'] as number
  test(`星级（taiko RD）${job.fixture.split('/').pop()} seed=${seed}：等于把官方的咚咔写进谱面、不开 mod 算出的星级`, async () => {
    const raw = loadRaw(job.fixture)
    const types = job.objects.filter((o) => o.type === 'Hit').map((o) => o.hitType!)
    const viaRd = await calculateTaikoDifficulty(raw, ['RD'], undefined, deserializeSelectedModSettings('taiko', { RD: job.mods[0]!.settings }))
    const viaTypes = await calculateTaikoDifficulty(withHitTypes(raw, types), [])
    assert.equal(viaRd.starRating, viaTypes.starRating)
    assert.equal(viaRd.maxCombo, viaTypes.maxCombo)
  })
}

test('星级（taiko RD）：同一个种子两次相同、不同种子不同；没写入种子时等于种子 0', async () => {
  const raw = loadRaw('src/difficulty/taiko/fixtures/diffcalc-test.osu')
  const seeded = (seed: number) => withSelectedModSetting('taiko', {}, 'RD', 'seed', seed)
  const a = await calculateTaikoDifficulty(raw, ['RD'], undefined, seeded(42))
  assert.equal(a.starRating, (await calculateTaikoDifficulty(raw, ['RD'], undefined, seeded(42))).starRating)
  assert.notEqual(a.starRating, (await calculateTaikoDifficulty(raw, ['RD'], undefined, seeded(2147483647))).starRating)
  assert.equal((await calculateTaikoDifficulty(raw, ['RD'])).starRating, (await calculateTaikoDifficulty(raw, ['RD'], undefined, seeded(0))).starRating)
  assert.notEqual(a.starRating, (await calculateTaikoDifficulty(raw, [])).starRating, '前提：RD 确实改了星级')
})

test('星级（taiko DA）：Scroll Speed、OD 与 HP 等于把谱面对应字段改成施加之后的值、不开 mod 算出的星级', async () => {
  const raw = loadRaw('src/difficulty/taiko/fixtures/diffcalc-test.osu')
  let s = withSelectedModSetting('taiko', {}, 'DA', 'scroll_speed', 2)
  s = withSelectedModSetting('taiko', s, 'DA', 'overall_difficulty', 3.5)
  s = withSelectedModSetting('taiko', s, 'DA', 'drain_rate', 2)
  const edited: Beatmap = { ...raw, difficulty: { ...raw.difficulty, overallDifficulty: 3.5, hpDrainRate: 2, sliderMultiplier: raw.difficulty.sliderMultiplier * 2 } }
  const viaDa = await calculateTaikoDifficulty(raw, ['DA'], undefined, s)
  assert.equal(viaDa.starRating, (await calculateTaikoDifficulty(edited, [])).starRating)
  assert.notEqual(viaDa.starRating, (await calculateTaikoDifficulty(raw, [])).starRating, '前提：这几项确实影响星级')
  assert.equal((await calculateTaikoDifficulty(raw, ['DA'])).starRating, (await calculateTaikoDifficulty(raw, [])).starRating, '不设任何项等于不开 DA')
})
