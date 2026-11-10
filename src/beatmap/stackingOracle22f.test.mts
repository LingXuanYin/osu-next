// 08c 号票（D358）：堆叠高度对照 22f 段 A2 的官方实跑 oracle（`src/mods/fixtures/oracle-22f/playable-osu.json`）。
// 滑条参与堆叠时用的是它的末端位置 `Slider.EndPosition = Position + CurvePositionAt(1)`（官方
// `osu.Game.Rulesets.Osu/Objects/Slider.cs:41`），即滑条头加上「走完全部 slides 次之后」的路径坐标（奇数次是路径终点，偶数次回到滑条头）。`ow-rd-stack.osu` 不带 mod 时，
// 0 起算的第 5、6 个物件的官方高度是 −1、−2，本仓原先算成 1、0。
//
// 只走导出接口：`parseBeatmap` 读夹具 →（HR 作业）`applyModsToBeatmap` 烤 HR（堆叠之前施加，与
// `OsuRuleset.loadBeatmap` 的顺序一致）→ `computeStacking`。堆叠高度是整数，逐个物件精确相等，不设容差。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from './parser.ts'
import { computeStacking } from './stacking.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'

const REPO_ROOT = new URL('../../', import.meta.url)
const ORACLE_22F = new URL('../mods/fixtures/oracle-22f/playable-osu.json', import.meta.url)

interface Oracle22fJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly objects: readonly { readonly stackHeight: number }[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE_22F), 'utf8')) as { jobs: readonly Oracle22fJob[] }).jobs
// 不带 mod 的 4 个作业（含 D365 加进来的鼓泡夹具，它没有堆叠，堆叠高度全为 0），加上只带 HR 的 1 个作业，共 5 个。
const stackJobs = jobs.filter((job) => job.mods.every((m) => m.acronym === 'HR'))
assert.equal(stackJobs.length, 5, 'oracle-22f 里应有 4 个不带 mod 的作业与 1 个只带 HR 的作业')

for (const job of stackJobs) {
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
