// 08c 号票（D358）：难度物件模型的堆叠后位置对照 22f 段 A2 的官方 oracle（`stackedX/Y`）。
// `buildOsuBeatmapModel` 导出的 `stackedPosition`（圆圈与滑条头 = 未堆叠位置 + `StackOffset`，
// 经 `computeStacking` 的堆叠高度算出）是本仓唯一导出的逐物件堆叠后位置。
//
// 精度：官方 `Vector2` 是 float32。oracle 写进 JSON 时是能还原为 float32 的最短十进制，读入后套一次
// `Math.fround` 得到官方的值；本仓 `vec2f` 在每一步基础运算后 fround，与之对齐。实测作业里的坐标
// （x、y 各算一个）与官方逐位相等，最大偏差 0，所以比较不设容差。若以后舍入顺序的改动造成 1 个 float32 ULP
// 的偏差（[256,512) 上是 2^-15 ≈ 3.05e-5 px），再按 ULP 放宽，并在这里写明理由。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { buildOsuBeatmapModel } from './objectModel.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE_22F = new URL('../../mods/fixtures/oracle-22f/playable-osu.json', import.meta.url)

interface Oracle22fJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly objects: readonly { readonly stackedX: number; readonly stackedY: number }[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE_22F), 'utf8')) as { jobs: readonly Oracle22fJob[] }).jobs
// 与 `computeStacking` 的对照用例同一批：不带 mod 的 4 个作业（D365 加进来的鼓泡夹具也是不带 mod 的，它没有堆叠，位置不动），加上只带 HR 的 1 个作业。
const stackJobs = jobs.filter((job) => job.mods.every((m) => m.acronym === 'HR'))
assert.equal(stackJobs.length, 5, 'oracle-22f 里应有 4 个不带 mod 的作业与 1 个只带 HR 的作业')

for (const job of stackJobs) {
  const mods = job.mods.map((m) => m.acronym)
  const label = `${job.fixture.split('/').pop()} [${mods.join('+') || 'nomod'}]`
  test(`buildOsuBeatmapModel 对照官方 oracle：${label} 堆叠后位置（stackedX/Y）逐位相等`, () => {
    const raw = parseBeatmap(readFileSync(fileURLToPath(new URL(job.fixture, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
    const model = buildOsuBeatmapModel(applyModsToBeatmap(raw, mods))
    assert.equal(model.objects.length, job.objects.length, '物件数')
    const mismatches: string[] = []
    job.objects.forEach((o, i) => {
      const p = model.objects[i]!.stackedPosition
      const ex = Math.fround(o.stackedX)
      const ey = Math.fround(o.stackedY)
      if (p.x !== ex) mismatches.push(`#${i} x 本仓 ${p.x} 官方 ${ex}`)
      if (p.y !== ey) mismatches.push(`#${i} y 本仓 ${p.y} 官方 ${ey}`)
    })
    assert.deepEqual(mismatches, [], '与官方 float32 值不逐位相等的坐标（逐个列出）')
  })
}
