// 22f 段 B：mania 的 RD 与 MR 在 `ManiaRuleset.loadBeatmap`（`ModeRuleset` 接缝）上的行为，对照官方实跑 oracle。
//
// 官方相位（WorkingBeatmap.cs:345-349）：RD、MR 是 `IApplicableToBeatmap`，排在转谱与 HO/IN（`IApplicableAfterBeatmapConversion`，`:301-305`）之后；
// 只改顶层物件的列号（`ManiaModRandom.cs:20-28`、`ManiaModMirror.cs:19-24`），列数取官方的 `ManiaBeatmap.TotalColumns`（几个舞台的列数之和，
// 即 `effectiveTotalColumnsFromCircleSize`；oracle 的 `columns` 字段）。期望值来自 `src/mods/fixtures/oracle-22f/playable-mania.json` 每个物件的 `column`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { deserializeSelectedModSettings, withSelectedModSetting } from '../../mods/modSettings.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-mania.json', import.meta.url)

interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly columns: number
  readonly objects: readonly { readonly type: string; readonly startTime: number; readonly column: number }[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: OracleJob[] }).jobs
const columnJobs = jobs.filter((j) => j.mods[0]!.acronym === 'RD' || j.mods[0]!.acronym === 'MR')

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

function loaded(job: OracleJob): ManiaRuleset {
  const raw = loadRaw(job.fixture)
  const mods = job.mods.map((m) => m.acronym)
  const modSettings = deserializeSelectedModSettings('mania', Object.fromEntries(job.mods.map((m) => [m.acronym, m.settings])))
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(applyModsToBeatmap(raw, mods, modSettings), { mods, rawDifficulty: raw.difficulty, modSettings })
  return ruleset
}

test('oracle 里有 mania 的 RD（多个种子，含负数与 int 最大值）与 MR 作业', () => {
  assert.ok(columnJobs.filter((j) => j.mods[0]!.acronym === 'RD').length >= 4)
  assert.ok(columnJobs.some((j) => j.mods[0]!.acronym === 'MR'))
})

for (const job of columnJobs) {
  const rd = job.mods[0]!
  test(`${rd.acronym}（mania）${rd.acronym === 'RD' ? `seed=${String(rd.settings['seed'])}` : ''}：每个物件的列号逐个等于官方（${job.columns} 列）`, () => {
    const ruleset = loaded(job)
    assert.equal(ruleset.columnObjects.length, job.objects.length)
    job.objects.forEach((o, i) => {
      assert.equal(ruleset.columnObjects[i]!.column, o.column, `#${i} @${o.startTime}`)
    })
  })
}

test('列变换后判定队列跟着走：官方的新列号上按键，才命中第一个物件', () => {
  const job = columnJobs.find((j) => j.mods[0]!.acronym === 'MR')!
  const first = job.objects[0]!
  const ruleset = loaded(job)
  ruleset.applyInput({ column: first.column, action: 'press', timeMs: first.startTime })
  assert.equal(ruleset.getScoreState().combo, 1)
})

test('不开 RD / MR：列号不动；没有给种子时 RD 退到固定的回退种子 0（难度路径、预览用）', () => {
  const raw = loadRaw('src/difficulty/mania/fixtures/diffcalc-test.osu')
  const plain = new ManiaRuleset()
  plain.loadBeatmap(raw, { mods: [], rawDifficulty: raw.difficulty })
  const columnsOf = (r: ManiaRuleset): number[] => r.columnObjects.map((o) => o.column)
  const unseeded = new ManiaRuleset()
  unseeded.loadBeatmap(raw, { mods: ['RD'], rawDifficulty: raw.difficulty })
  const zero = new ManiaRuleset()
  zero.loadBeatmap(raw, { mods: ['RD'], rawDifficulty: raw.difficulty, modSettings: withSelectedModSetting('mania', {}, 'RD', 'seed', 0) })
  assert.deepEqual(columnsOf(unseeded), columnsOf(zero))
  assert.notDeepEqual(columnsOf(zero), columnsOf(plain), '前提：种子 0 确实换了列')
})
