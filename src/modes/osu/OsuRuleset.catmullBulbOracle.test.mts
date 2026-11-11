// D365（12c 留下的比对，22f 段 B 收）：鼓泡夹具 `ow-catmull-bulb.osu` 的滑条长度与嵌套物件位置对照官方实跑 oracle。
// 12c 只比了路径终点（`src/beatmap/catmullOptimise.test.mts`）与星级；默认 oracle 产出不含长度与嵌套位置，这里读 `--profile 22f` 的产出
// （`src/mods/fixtures/oracle-22f/playable-osu.json` 里这份夹具的无 mod 作业：每根滑条的 `distance`（官方 `Path.Distance`）与 `nested`
// 里每个 tick / repeat / tail 的位置与时间）。
//
// 期望值全部取自 oracle，测试里不抄数值。比对的是 `OsuRuleset.loadBeatmap` 之后的 `sliderStates`：`geometry.distance`（滑条长度）、
// `nested`（tick / repeat / tail 的位置与名义时间，按时间升序，不含头）。夹具里每根滑条各自孤立，没有堆叠，`StackedPosition == Position`。
// 精度：官方 `Vector2` 是 float32，本仓路径全程 double。实测与官方的最大残差：位置 2.1e-5 osu!px，长度 0，时间 0；位置容差取 1e-3（约 50 倍余量）。
// 判别力：把 `sliderObjects.ts` 的 `optimiseCatmull` 原地改成 false 再跑（还原后提交），鼓泡 #2 的第一个 tick x 偏 8.9 px、对照 #4 的第一个 tick x 偏 0.11 px，
// 这两条红；滑条长度两种设置下都等于 `expectedDistance`，不判别开关，它锁的是「长度取声明长度」这一条。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-osu.json', import.meta.url)
const FIXTURE = 'src/difficulty/osu/fixtures/ow-catmull-bulb.osu'
const POSITION_TOLERANCE = 1e-3
const LENGTH_TOLERANCE = 1e-9

interface OracleNested {
  readonly type: 'SliderHeadCircle' | 'SliderTick' | 'SliderRepeat' | 'SliderTailCircle'
  readonly startTime: number
  readonly stackedX: number
  readonly stackedY: number
}
interface OracleSlider {
  readonly type: string
  readonly distance: number
  readonly nested: readonly OracleNested[]
}

const job = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: { fixture: string; mods: unknown[]; objects: OracleSlider[] }[] }).jobs.find(
  (j) => j.fixture === FIXTURE && j.mods.length === 0,
)
assert.ok(job, `oracle-22f 里应有 ${FIXTURE} 的无 mod 作业（D365：要跑 \`node tools/ref/diffcalc-oracle/run.mjs --profile 22f\`）`)
const oracleSliders = job.objects.filter((o) => o.type === 'Slider')

const raw = parseBeatmap(readFileSync(fileURLToPath(new URL(FIXTURE, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
const ruleset = new OsuRuleset()
ruleset.loadBeatmap(raw, { mods: [], rawDifficulty: raw.difficulty })

const KIND = { SliderTick: 'tick', SliderRepeat: 'repeat', SliderTailCircle: 'tail' } as const

test('前提：夹具的五根滑条都读到了，鼓泡（#0–#2）与对照（#3–#4）都在', () => {
  assert.equal(oracleSliders.length, 5)
  assert.equal(ruleset.sliderStates.length, 5)
})

oracleSliders.forEach((official, k) => {
  const kind = k <= 2 ? '鼓泡' : '对照'
  test(`${kind}滑条 #${k}：滑条长度等于官方 Path.Distance`, () => {
    const ours = ruleset.sliderStates[k]!.geometry.distance
    assert.ok(Math.abs(ours - official.distance) <= LENGTH_TOLERANCE, `ours=${ours} oracle=${official.distance}`)
  })

  test(`${kind}滑条 #${k}：嵌套物件（tick / repeat / tail）的个数、种类、时间、位置与官方一致`, () => {
    const expected = official.nested.filter((n) => n.type !== 'SliderHeadCircle')
    const nested = ruleset.sliderStates[k]!.nested
    assert.deepEqual(
      nested.map((n) => n.kind),
      expected.map((n) => KIND[n.type as keyof typeof KIND]),
      '种类与顺序',
    )
    expected.forEach((n, i) => {
      const o = nested[i]!
      assert.ok(Math.abs(o.time - n.startTime) <= 1e-6, `#${i} 时间 ours=${o.time} oracle=${n.startTime}`)
      assert.ok(Math.abs(o.x - n.stackedX) <= POSITION_TOLERANCE, `#${i}（${n.type}）x ours=${o.x} oracle=${n.stackedX}`)
      assert.ok(Math.abs(o.y - n.stackedY) <= POSITION_TOLERANCE, `#${i}（${n.type}）y ours=${o.y} oracle=${n.stackedY}`)
    })
  })
})
