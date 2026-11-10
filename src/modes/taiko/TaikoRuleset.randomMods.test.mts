// 22f 段 B：taiko 的 RD 与 DA 在 `TaikoRuleset.loadBeatmap`（`ModeRuleset` 接缝）上的行为，对照官方实跑 oracle。
//
// 官方相位（WorkingBeatmap.cs:345-349）：RD 是 `IApplicableToBeatmap`，排在转谱、默认值、后处理之后——对转谱出来的顶层 `Hit` 各抽一次 `Next(2)`
// （TaikoModRandom.cs:27-31）。期望值来自 `src/mods/fixtures/oracle-22f/playable-taiko.json` 的每个物件的 `hitType` 与 `samples`（采样跟着类型变，Hit.cs:55-71）。
// DA 的 Scroll Speed 是 `SliderMultiplier` 的乘子（TaikoModDifficultyAdjust.cs:58），滚速与它成正比（`convert.ts` 的 `scrollPxPerMsAt`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { deserializeSelectedModSettings, withSelectedModSetting } from '../../mods/modSettings.ts'
import { TaikoRuleset } from './TaikoRuleset.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-taiko.json', import.meta.url)

interface OracleObject {
  readonly type: 'Hit' | 'DrumRoll' | 'Swell'
  readonly hitType?: 'Centre' | 'Rim'
  readonly strong?: boolean
  readonly samples?: readonly string[]
}
interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly objects: readonly OracleObject[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: OracleJob[] }).jobs
const randomJobs = jobs.filter((j) => j.mods.some((m) => m.acronym === 'RD'))

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

function loaded(job: OracleJob): TaikoRuleset {
  const raw = loadRaw(job.fixture)
  const mods = job.mods.map((m) => m.acronym)
  const modSettings = deserializeSelectedModSettings('taiko', Object.fromEntries(job.mods.map((m) => [m.acronym, m.settings])))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(applyModsToBeatmap(raw, mods, modSettings), { mods, rawDifficulty: raw.difficulty, modSettings })
  return ruleset
}

test('oracle 里有 taiko 的 RD 作业，含一份带大音符的谱面', () => {
  assert.ok(randomJobs.length >= 4)
  assert.ok(randomJobs.some((j) => j.fixture.endsWith('diffcalc-test-strong.osu')))
})

for (const job of randomJobs) {
  const seed = String(job.mods[0]!.settings['seed'])
  test(`RD（taiko）${job.fixture.split('/').pop()} seed=${seed}：每个顶层 Hit 的咚咔与采样名逐个等于官方`, () => {
    const hits = loaded(job).objectStates.filter((o) => o.kind === 'hit')
    const expected = job.objects.filter((o) => o.type === 'Hit')
    assert.equal(hits.length, expected.length)
    expected.forEach((o, i) => {
      const h = hits[i]!
      assert.equal(h.kind === 'hit' && h.hitType, o.hitType === 'Rim' ? 'rim' : 'centre', `#${i} 类型`)
      assert.deepEqual(h.kind === 'hit' ? h.samples.map((s) => s.name) : [], o.samples, `#${i} 采样`)
    })
  })
}

test('不开 RD：咚咔不动（同一份谱面、同一个入口）', () => {
  const raw = loadRaw('src/difficulty/taiko/fixtures/diffcalc-test.osu')
  const plain = new TaikoRuleset()
  plain.loadBeatmap(raw, { mods: [], rawDifficulty: raw.difficulty })
  const randomized = loaded(randomJobs.find((j) => j.mods[0]!.settings['seed'] === 42 && j.fixture.endsWith('diffcalc-test.osu'))!)
  const a = plain.objectStates.filter((o) => o.kind === 'hit').map((o) => (o.kind === 'hit' ? o.hitType : ''))
  const b = randomized.objectStates.filter((o) => o.kind === 'hit').map((o) => (o.kind === 'hit' ? o.hitType : ''))
  assert.equal(a.length, b.length)
  assert.notDeepEqual(a, b, '前提：种子 42 确实改了一些')
})

test('没有给种子时退到固定的回退种子 0（难度路径、预览用）', () => {
  const raw = loadRaw('src/difficulty/taiko/fixtures/diffcalc-test.osu')
  const types = (settings: ReturnType<typeof deserializeSelectedModSettings> | undefined): string[] => {
    const r = new TaikoRuleset()
    r.loadBeatmap(raw, { mods: ['RD'], rawDifficulty: raw.difficulty, ...(settings ? { modSettings: settings } : {}) })
    return r.objectStates.map((o) => (o.kind === 'hit' ? o.hitType : o.kind))
  }
  assert.deepEqual(types(undefined), types(withSelectedModSetting('taiko', {}, 'RD', 'seed', 0)))
})

test('DA 的 Scroll Speed：滚速与 SliderMultiplier 成正比，设 2 就是不开 DA 的两倍；转谱读的难度（鼓卷 tick 数）不随它变', () => {
  const raw = loadRaw('src/difficulty/taiko/fixtures/diffcalc-test.osu')
  const settings = withSelectedModSetting('taiko', {}, 'DA', 'scroll_speed', 2)
  const da = new TaikoRuleset()
  da.loadBeatmap(applyModsToBeatmap(raw, ['DA'], settings), { mods: ['DA'], rawDifficulty: raw.difficulty, modSettings: settings })
  const plain = new TaikoRuleset()
  plain.loadBeatmap(raw, { mods: [], rawDifficulty: raw.difficulty })
  assert.equal(da.objectStates.length, plain.objectStates.length)
  const first = (r: TaikoRuleset): number => r.objectStates.find((o) => o.kind === 'hit')!.scrollPxPerMs
  assert.ok(Math.abs(first(da) - 2 * first(plain)) <= 1e-12)
  const ticks = (r: TaikoRuleset): number[] => r.objectStates.map((o) => (o.kind === 'drumroll' ? o.ticks.length : -1))
  assert.deepEqual(ticks(da), ticks(plain))
})
