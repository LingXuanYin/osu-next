// 12c（Catmull 滑条照官方做 OptimiseCatmull）的单测：`computeSliderGeometry` + `positionAtProgress` 这一组导出接口，
// 对照 diffcalc-oracle 实跑出的官方 `EndPosition`（`playable-osu.json` 里 mods 为空的那一条作业，`endX/endY`）。
//
// 测试只在导出接口上：夹具用 `parseBeatmap` 读（公开入口），几何用 `computeSliderGeometry` + `positionAtProgress`。
// 夹具 `src/difficulty/osu/fixtures/ow-catmull-bulb.osu`：下标 0–2 是鼓泡滑条（结点重合，OptimiseCatmull 会改路径末端），
// 3–4 是对照（无重合结点）。
//
// 精度：官方 `Vector2` 是 float32，oracle 写进 JSON 的 `endX/endY` 是能还原为 float32 的最短十进制；读入后套一次
// `Math.fround` 得到官方的值。官方 `EndPosition = Position + CurvePositionAt(1)`，本仓用
// `x + positionAtProgress(geometry, 奇数次 ? 1 : 0)` 复现（与 `stacking.ts` 的 endPos 同一公式）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from './parser.ts'
import { computeSliderGeometry, positionAtProgress } from './sliderPath.ts'

const REPO_ROOT = new URL('../../', import.meta.url)
const FIXTURE = 'src/difficulty/osu/fixtures/ow-catmull-bulb.osu'
const ORACLE = new URL('../difficulty/fixtures/oracle/playable-osu.json', import.meta.url)

// 容差依据：官方按 float32 计算，本仓按 float64 计算；开了 OptimiseCatmull 之后，终点剩下的差最大 9.45e-5 px（逐步来源未追到底）。
// TOLERANCE 取 1e-3 px，约为最大残差的 10 倍，同时小于改之前对照 #3 的最大分量偏差 3.2e-3 px，使它能被判别。
// 改之前（OptimiseCatmull 关）：鼓泡 #2 最大分量偏差 8.9 px，对照 #3 最大分量偏差 3.2e-3 px，都超出容差，因此是判别点。
// 改之后（开）：残差（最大分量）分别为 #0 9.45e-5、#1 1.3e-5、#2 3.0e-6、#3 1.0e-5、#4 0 px。#0、#1 开与关的终点在 5 位小数内相同，所以它们不判别开关。
const TOLERANCE = 1e-3

interface OracleSliderEnd {
  readonly endX: number
  readonly endY: number
}
interface OracleJob {
  readonly fixture: string
  readonly mods: readonly unknown[]
  readonly objects: readonly OracleSliderEnd[]
}

const oracleJobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: readonly OracleJob[] }).jobs
const oracleJob = oracleJobs.find((j) => j.fixture === FIXTURE && j.mods.length === 0)
assert.ok(oracleJob, `oracle 里应有 ${FIXTURE} 的无 mod 作业`)

const beatmap = parseBeatmap(readFileSync(fileURLToPath(new URL(FIXTURE, REPO_ROOT)), 'utf8'), { onWarning: () => {} })

// 夹具里的滑条顺序与 oracle 作业的 objects 一一对应（都是 [HitObjects] 的顺序）。
const sliderIndices = beatmap.hitObjects.flatMap((o, i) => (o.kind === 'slider' ? [i] : []))
assert.equal(sliderIndices.length, oracleJob.objects.length, '滑条物件数应与 oracle 一致')

// 与 osu 的 `Slider` 相同：OptimiseCatmull 打开（osu.Game.Rulesets.Osu/Objects/Slider.cs:45）。
function endPositionLocal(sliderOrdinal: number): { x: number; y: number } {
  const o = beatmap.hitObjects[sliderIndices[sliderOrdinal]]
  if (o.kind !== 'slider') throw new Error('not a slider')
  const g = computeSliderGeometry(o.controlPoints, o.expectedDistance, { optimiseCatmull: true })
  const rel = positionAtProgress(g, o.slides % 2 === 1 ? 1 : 0)
  return { x: o.x + rel.x, y: o.y + rel.y }
}

for (let k = 0; k < oracleJob.objects.length; k++) {
  const kind = k <= 2 ? '鼓泡' : '对照'
  test(`${kind}滑条 #${k}：路径终点与官方 EndPosition 在容差内一致`, () => {
    const off = oracleJob.objects[k]
    const got = endPositionLocal(k)
    const ex = Math.fround(off.endX)
    const ey = Math.fround(off.endY)
    const dx = Math.abs(got.x - ex)
    const dy = Math.abs(got.y - ey)
    assert.ok(dx <= TOLERANCE && dy <= TOLERANCE, `终点偏差 dx=${dx.toExponential(3)} dy=${dy.toExponential(3)}（容差 ${TOLERANCE}）；本仓 (${got.x}, ${got.y}) 官方 (${ex}, ${ey})`)
  })
}
