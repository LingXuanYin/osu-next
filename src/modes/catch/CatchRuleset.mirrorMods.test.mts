// 22f 段 B：catch 的 MR 与 DA（Spicy Patterns）在 `CatchRuleset.loadBeatmap`（`ModeRuleset` 接缝）上的行为，对照官方实跑 oracle。
//
// 官方相位（WorkingBeatmap.cs:321-349）：DA 的 `HardRockOffsets` 与 HR 同一条路——`IApplicableToBeatmapProcessor` 把 `CatchBeatmapProcessor.HardRockOffsets` 置 true
// （`CatchModDifficultyAdjust.cs:85-89`），偏移在 PostProcess 里算；MR 是 `IApplicableToBeatmap`，在偏移之后镜像（`CatchModMirror.cs:20-29`）。
// 期望值来自 `src/mods/fixtures/oracle-22f/playable-catch.json`：官方的 JuiceStream / BananaShower 展开成嵌套物件，按开始时间稳定排序后与 `objectStates` 逐个比。
// 容差同 `catchMirror.test.mts`（位置 1e-4 osu!px，时间 1e-9 ms，原因见那个文件）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { applyModsToBeatmapForRuleset } from '../../mods/applyModsToBeatmap.ts'
import { deserializeSelectedModSettings } from '../../mods/modSettings.ts'
import { CatchRuleset } from './CatchRuleset.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-catch.json', import.meta.url)
const X_TOLERANCE = 1e-4
const TIME_TOLERANCE = 1e-9

interface OracleObject {
  readonly type: 'Fruit' | 'Droplet' | 'TinyDroplet' | 'Banana' | 'JuiceStream' | 'BananaShower'
  readonly startTime: number
  readonly x: number
  readonly nested?: readonly OracleObject[]
}
interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly objects: readonly OracleObject[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: OracleJob[] }).jobs
const acronyms = (job: OracleJob): string[] => job.mods.map((m) => m.acronym)
const label = (job: OracleJob): string => `${job.fixture.split('/').pop()} ${JSON.stringify(job.mods.map((m) => [m.acronym, m.settings]))}`

function flatten(objects: readonly OracleObject[]): OracleObject[] {
  return objects
    .flatMap((o) => (o.nested ? [...o.nested] : [o]))
    .map((o, i) => ({ o, i }))
    .sort((a, b) => a.o.startTime - b.o.startTime || a.i - b.i)
    .map((e) => e.o)
}

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

function loaded(job: OracleJob): CatchRuleset {
  const raw = loadRaw(job.fixture)
  const mods = acronyms(job)
  const modSettings = deserializeSelectedModSettings('catch', Object.fromEntries(job.mods.map((m) => [m.acronym, m.settings])))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(applyModsToBeatmapForRuleset('catch', raw, mods, modSettings), { mods, rawDifficulty: raw.difficulty, modSettings })
  return ruleset
}

const relevant = jobs.filter((j) => acronyms(j).includes('MR') || (j.mods[0]!.acronym === 'DA' && j.mods[0]!.settings['hard_rock_offsets'] === true))

test('oracle 里有 catch 的 MR（含 HR+MR）与开 Spicy Patterns 的 DA 作业', () => {
  assert.ok(relevant.some((j) => acronyms(j).join('+') === 'MR'))
  assert.ok(relevant.some((j) => acronyms(j).join('+') === 'HR+MR'))
  assert.ok(relevant.some((j) => j.mods[0]!.acronym === 'DA'))
})

for (const job of relevant) {
  test(`catch ${label(job)}：每个物件（含果汁流的嵌套与香蕉）的位置与时间逐个等于官方`, () => {
    const states = loaded(job).objectStates
    const expected = flatten(job.objects)
    assert.equal(states.length, expected.length)
    expected.forEach((o, i) => {
      assert.ok(Math.abs(states[i]!.time - o.startTime) <= TIME_TOLERANCE, `#${i} 时间 ours=${states[i]!.time} oracle=${o.startTime}`)
      assert.ok(Math.abs(states[i]!.x - Math.fround(o.x)) <= X_TOLERANCE, `#${i}（${o.type}）x ours=${states[i]!.x} oracle=${o.x}`)
    })
  })
}

test('不开 MR 也不开 Spicy Patterns：位置不动（同一份谱面、同一个入口）', () => {
  const raw = loadRaw('src/mods/fixtures/catch-conversion/hardrock-stream.osu')
  const plain = new CatchRuleset()
  plain.loadBeatmap(raw, { mods: [], rawDifficulty: raw.difficulty })
  const mirrored = loaded(relevant.find((j) => acronyms(j).join('+') === 'MR' && j.fixture.endsWith('hardrock-stream.osu'))!)
  assert.equal(plain.objectStates.length, mirrored.objectStates.length)
  assert.notDeepEqual(plain.objectStates.map((o) => o.x), mirrored.objectStates.map((o) => o.x), '前提：MR 确实换了位置')
})
