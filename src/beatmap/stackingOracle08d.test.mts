// 08d 号票：`computeStacking` 对照官方 oracle 的两份自写夹具。ow-old-stack-v5.osu（format version 5）走 applyStackingOld，
// ow-old-stack-v6.osu（format version 6）走 applyStacking；两份的物件与坐标完全相同，只有版本行不同。
// 只走导出接口：`parseBeatmap` 读夹具 →（HR 作业）`applyModsToBeatmap` 烤 HR（堆叠之前施加，与 `OsuRuleset.loadBeatmap` 的顺序一致）→ `computeStacking`。
// 作业来自 `src/difficulty/fixtures/oracle/playable-osu.json`：每份夹具的不带 mod 与只带 HR 各一个。堆叠高度是整数，逐个物件精确相等，不设容差。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from './parser.ts'
import { computeStacking } from './stacking.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'

const REPO_ROOT = new URL('../../', import.meta.url)
const ORACLE = new URL('../difficulty/fixtures/oracle/playable-osu.json', import.meta.url)
const V5 = 'src/difficulty/osu/fixtures/ow-old-stack-v5.osu'
const V6 = 'src/difficulty/osu/fixtures/ow-old-stack-v6.osu'

interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly objects: readonly { readonly stackHeight: number }[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: readonly OracleJob[] }).jobs
const newJobs = jobs.filter((job) => (job.fixture === V5 || job.fixture === V6) && job.mods.every((m) => m.acronym === 'HR'))
assert.equal(newJobs.length, 4, '两份新夹具各有 1 个不带 mod 与 1 个只带 HR 的作业')

for (const job of newJobs) {
  const mods = job.mods.map((m) => m.acronym)
  const label = `${job.fixture.split('/').pop()} [${mods.join('+') || 'nomod'}]`
  test(`computeStacking 对照官方 oracle：${label} 每个物件的 stackHeight 与官方相等`, () => {
    const raw = parseBeatmap(readFileSync(fileURLToPath(new URL(job.fixture, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
    const stacked = computeStacking(applyModsToBeatmap(raw, mods))
    assert.deepEqual(
      stacked.map((s) => s.stackHeight),
      job.objects.map((o) => o.stackHeight),
      '各物件 stackHeight（0 起算的数组，与官方 oracle 逐位比较）',
    )
  })
}

test('两份夹具经 computeStacking 的结果不同：夹具对两种算法有区分力', () => {
  const stackOf = (path: string) =>
    computeStacking(parseBeatmap(readFileSync(fileURLToPath(new URL(path, REPO_ROOT)), 'utf8'), { onWarning: () => {} })).map((s) => s.stackHeight)
  assert.notDeepEqual(stackOf(V5), stackOf(V6), 'v5 与 v6 的 stackHeight 应当至少在一个物件上不同')
})
