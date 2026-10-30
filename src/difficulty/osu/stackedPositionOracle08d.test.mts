// 08d 号票：难度物件模型的堆叠后位置，对照官方可玩谱面的 x、y、stackHeight、radius（两份新夹具，不带 mod 与只带 HR）。
// 官方 `OsuHitObject.StackOffset => new Vector2(StackHeight * Scale * -6.4f)`（osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs:92），
// 堆叠后位置 = Position + StackOffset；`Radius = OBJECT_RADIUS * Scale`（:94，OBJECT_RADIUS = 64），所以 Scale = radius / 64 精确可逆。
// 官方 float32 逐步计算：`StackHeight * Scale` 一步，再乘 `-6.4f`（= fround(-6.4)），再与 Position 相加。本测试照这个顺序算出官方的堆叠后位置，
// 套 Math.fround 后与 `buildOsuBeatmapModel` 的 `stackedPosition` 逐位比较，不设容差。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { buildOsuBeatmapModel } from './objectModel.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../fixtures/oracle/playable-osu.json', import.meta.url)
const V5 = 'src/difficulty/osu/fixtures/ow-old-stack-v5.osu'
const V6 = 'src/difficulty/osu/fixtures/ow-old-stack-v6.osu'
const OBJECT_RADIUS = 64

interface OracleObject {
  readonly x: number
  readonly y: number
  readonly stackHeight: number
  readonly radius: number
}

interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly objects: readonly OracleObject[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: readonly OracleJob[] }).jobs
const newJobs = jobs.filter((job) => (job.fixture === V5 || job.fixture === V6) && job.mods.every((m) => m.acronym === 'HR'))
assert.equal(newJobs.length, 4, '两份新夹具各有 1 个不带 mod 与 1 个只带 HR 的作业')

for (const job of newJobs) {
  const mods = job.mods.map((m) => m.acronym)
  const label = `${job.fixture.split('/').pop()} [${mods.join('+') || 'nomod'}]`
  test(`buildOsuBeatmapModel 对照官方 oracle：${label} 堆叠后位置逐位相等（x、y 套 Math.fround）`, () => {
    const raw = parseBeatmap(readFileSync(fileURLToPath(new URL(job.fixture, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
    const model = buildOsuBeatmapModel(applyModsToBeatmap(raw, mods))
    assert.equal(model.objects.length, job.objects.length, '物件数')
    const mismatches: string[] = []
    job.objects.forEach((o, i) => {
      const scale = Math.fround(o.radius / OBJECT_RADIUS)
      const offset = Math.fround(Math.fround(o.stackHeight * scale) * Math.fround(-6.4))
      const ex = Math.fround(Math.fround(o.x) + offset)
      const ey = Math.fround(Math.fround(o.y) + offset)
      const p = model.objects[i]!.stackedPosition
      if (p.x !== ex) mismatches.push(`#${i} x 本仓 ${p.x} 官方 ${ex}`)
      if (p.y !== ey) mismatches.push(`#${i} y 本仓 ${p.y} 官方 ${ey}`)
    })
    assert.deepEqual(mismatches, [], '与官方 float32 值不逐位相等的坐标（逐个列出）')
  })
}
