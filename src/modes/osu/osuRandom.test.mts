// osu! 的 Random（`osuRandom.ts`）对照**官方实跑 oracle** 的单测。seam 是导出的 `applyOsuRandom` 与 `OSU_PLAYFIELD_DIAGONAL`。
//
// 期望值全部来自 `src/mods/fixtures/oracle-22f/playable-osu.json`（`node tools/ref/diffcalc-oracle/run.mjs --profile 22f`：
// pinned-b11b274d 的官方 `OsuModRandom` 对 ppy 的合成夹具与一份本票自写的夹具实跑，种子与 AngleSharpness 经官方 `APIMod` 写进 mod）；
// 测试里不抄任何一个数值。官方的 `float` 字段写成能还原为 float32 的最短十进制，读入后套一次 `Math.fround`。
//
// 容差（位置、滑条控制点，osu!px）：`POSITION_TOLERANCE = 3e-3`。两边的算法逐行相同，差来自两处浮点：
//   1. 本仓的滑条路径近似（Bézier 细分、圆弧）全程 double，官方 `SliderPath` 的路径点是 float32；
//   2. 官方的 `MathF.Atan2/Cos/Sin` 是 C 运行时的 float 版本，这里是 `Math.fround(Math.atan2(...))`，最后一位可能不同。
//   RD 是链式的（每个物件摆在前一个之后），差沿链累积，滑条的旋转角把它放大到控制点上（杠杆臂最长约 400 px）。实测最大偏差
//   （22f 段 B，19i 与 12c 并入之后，12 个作业、1121 个物件、743 个控制点）：位置 5.2e-4，控制点 4.0e-4，Catmull 滑条的位置与控制点都精确相等；
//   位置逐位相等的物件 1065 个（段 A2 时 919 个）。取 3e-3，余量约 6 倍。
// Catmull 滑条（22f 段 B）：段 A2 时本仓滑条路径没有官方 `OptimiseCatmull`（Slider.cs:45、SliderPath.cs:375-428），Catmull 滑条的控制点
//   差 2.4e-2，所以当时给它单独放宽到 5e-2。12c 并入后这一步在堆叠、难度、判定、游玩时长四处已开，但 `osuRandom.ts` 自己算路径的那一处
//   漏开（同样的 `Slider.Path`），差没有降下来；补上之后 Catmull 滑条与其它滑条一个口径，不再有单独的容差。
//
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { computeStacking, type StackedObject } from '../../beatmap/stacking.ts'
import { computeSliderGeometry, positionAtProgress, type PathControlPoint } from '../../beatmap/sliderPath.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { applyOsuRandom, OSU_PLAYFIELD_DIAGONAL } from './osuRandom.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-osu.json', import.meta.url)

/** 位置与控制点的容差，原因见文件头。 */
const POSITION_TOLERANCE = 3e-3

interface OracleControlPoint {
  readonly x: number
  readonly y: number
  readonly type: 'Catmull' | 'BSpline' | 'Linear' | 'PerfectCurve' | null
  readonly degree?: number
}

interface OracleNested {
  readonly type: 'SliderHeadCircle' | 'SliderTailCircle' | 'SliderTick' | 'SliderRepeat'
  readonly x: number
  readonly y: number
  readonly stackedX: number
  readonly stackedY: number
  readonly stackHeight: number
  readonly pathProgress?: number
}

interface OracleObject {
  readonly type: 'HitCircle' | 'Slider' | 'Spinner'
  readonly startTime: number
  readonly x: number
  readonly y: number
  readonly stackHeight: number
  readonly stackedX: number
  readonly stackedY: number
  readonly scale: number
  readonly endX?: number
  readonly endY?: number
  readonly repeatCount?: number
  readonly expectedDistance?: number | null
  readonly controlPoints?: readonly OracleControlPoint[]
  readonly nested?: readonly OracleNested[]
}

interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, number | boolean | string | null> }[]
  readonly objectCount: number
  readonly objects: readonly OracleObject[]
}

const oracle = JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as {
  readonly constants: { readonly osuModRandomPlayfieldDiagonal: number; readonly osuPlayfieldBaseSizeLength: number }
  readonly jobs: readonly OracleJob[]
}

const acronyms = (job: OracleJob): string[] => job.mods.map((m) => m.acronym)
const label = (job: OracleJob): string => `${job.fixture.split('/').pop()} [${job.mods.map((m) => `${m.acronym}${Object.keys(m.settings).length ? JSON.stringify(m.settings) : ''}`).join('+') || 'nomod'}]`
const randomJobs = oracle.jobs.filter((j) => acronyms(j).includes('RD'))

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

/** 同一张谱面、同样的非 RD mod、不带 RD 的官方作业：RD 之前（HR 之后、堆叠之后）的状态。 */
function preRandomJob(job: OracleJob): OracleJob {
  const others = acronyms(job).filter((a) => a !== 'RD')
  const pre = oracle.jobs.find((j) => j.fixture === job.fixture && acronyms(j).join('+') === others.join('+'))
  assert.ok(pre, `oracle 里没有 ${job.fixture} [${others.join('+') || 'nomod'}] 的作业`)
  return pre
}

function randomSettings(job: OracleJob): { seed: number; angleSharpness: number } {
  const rd = job.mods.find((m) => m.acronym === 'RD')!
  return { seed: rd.settings['seed'] as number, angleSharpness: rd.settings['angle_sharpness'] as number }
}

/**
 * 官方 RD 之前的输入：应用非 RD mod 的谱面，加上本仓 `computeStacking` 算出的堆叠（官方 P8 之后）。
 * 08c（D358）修了滑条末端的堆叠之前，这里借官方作业的堆叠高度；现在 `computeStacking` 的高度与官方逐个相等，
 * 直接用它，同时断言这一点，保证 RD 吃到的就是游玩路径上 `OsuRuleset.loadBeatmap` 吃到的东西。
 */
function randomInput(job: OracleJob): { beatmap: Beatmap; stacked: StackedObject[] } {
  const beatmap = applyModsToBeatmap(loadRaw(job.fixture), acronyms(job).filter((a) => a !== 'RD'))
  const pre = preRandomJob(job)
  assert.equal(beatmap.hitObjects.length, pre.objects.length, '物件数')
  const stacked = computeStacking(beatmap)
  assert.deepEqual(stacked.map((s) => s.stackHeight), pre.objects.map((o) => o.stackHeight), '本仓的堆叠高度等于官方 RD 之前的')
  return { beatmap, stacked }
}

const KIND = { HitCircle: 'circle', Slider: 'slider', Spinner: 'spinner' } as const

/** 官方 `PathType` 与本仓 `PathType.kind` 的对应：不带阶数的 BSpline 是 Bézier。 */
function sameType(ours: PathControlPoint['type'], theirs: OracleControlPoint): boolean {
  if (ours === null || theirs.type === null) return ours === null && theirs.type === null
  switch (theirs.type) {
    case 'Linear': return ours.kind === 'linear'
    case 'PerfectCurve': return ours.kind === 'perfectCurve'
    case 'Catmull': return ours.kind === 'catmull'
    case 'BSpline': return theirs.degree === undefined ? ours.kind === 'bezier' : ours.kind === 'bSpline' && ours.degree === theirs.degree
  }
}

function near(actual: number, expected: number, tolerance: number, what: string): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}：ours=${actual} oracle=${expected} 差 ${Math.abs(actual - expected)}（容差 ${tolerance}）`)
}

function sliderOf(object: HitObject): Extract<HitObject, { kind: 'slider' }> {
  assert.equal(object.kind, 'slider')
  return object as Extract<HitObject, { kind: 'slider' }>
}

/** 滑条上进度 p 处的位置：滑条头 + 路径点（官方 `Position + Path.PositionAt(p)`）。 */
function pathPoint(slider: Extract<HitObject, { kind: 'slider' }>, progress: number): { x: number; y: number } {
  const p = positionAtProgress(computeSliderGeometry(slider.controlPoints, slider.expectedDistance, { optimiseCatmull: true }), progress)
  return { x: Math.fround(slider.x + p.x), y: Math.fround(slider.y + p.y) }
}

// ---------------------------------------------------------------------------------------------------------------- 常量

test('playfield_diagonal 是官方 BASE_SIZE.LengthFast（快速反平方根），不是精确的 640', () => {
  assert.equal(oracle.constants.osuPlayfieldBaseSizeLength, 640, '前提：精确长度是 640')
  assert.notEqual(Math.fround(oracle.constants.osuModRandomPlayfieldDiagonal), 640, '前提：官方用的值不是 640')
  assert.equal(OSU_PLAYFIELD_DIAGONAL, Math.fround(oracle.constants.osuModRandomPlayfieldDiagonal))
})

// ---------------------------------------------------------------------------------------------------------------- 与 oracle 逐个比

test('oracle 里有足够的 RD 作业：至少 3 个种子 × 2 个 AngleSharpness，含 HR + RD', () => {
  const sharedFixture = randomJobs.filter((j) => j.fixture.endsWith('/diffcalc-test.osu') && acronyms(j).join('+') === 'RD')
  assert.ok(new Set(sharedFixture.map((j) => randomSettings(j).seed)).size >= 3)
  assert.ok(new Set(sharedFixture.map((j) => randomSettings(j).angleSharpness)).size >= 2)
  assert.ok(randomJobs.some((j) => acronyms(j).join('+') === 'HR+RD'))
})

for (const job of randomJobs) {
  test(`${label(job)}：每个物件的位置、滑条控制点与终点、嵌套物件的位置等于官方`, () => {
    const { beatmap, stacked } = randomInput(job)
    const out = applyOsuRandom(beatmap, stacked, randomSettings(job))
    assert.equal(out.length, job.objects.length, '物件数')

    job.objects.forEach((o, i) => {
      const u = out[i]!.object
      const tolerance = POSITION_TOLERANCE
      assert.equal(u.kind, KIND[o.type], `#${i} 类型`)
      assert.equal(u.time, o.startTime, `#${i} 起始时间`)
      near(u.x, Math.fround(o.x), POSITION_TOLERANCE, `#${i}（${o.type}）x`)
      near(u.y, Math.fround(o.y), POSITION_TOLERANCE, `#${i}（${o.type}）y`)

      if (o.type !== 'Slider') return
      const slider = sliderOf(u)
      assert.equal(slider.controlPoints.length, o.controlPoints!.length, `#${i} 控制点个数`)
      o.controlPoints!.forEach((c, k) => {
        const p = slider.controlPoints[k]!
        assert.ok(sameType(p.type, c), `#${i} 控制点 ${k} 类型 ours=${JSON.stringify(p.type)} oracle=${c.type}`)
        near(p.position.x, Math.fround(c.x), tolerance, `#${i} 控制点 ${k} x`)
        near(p.position.y, Math.fround(c.y), tolerance, `#${i} 控制点 ${k} y`)
      })

      // 滑条终点 `EndPosition = Position + CurvePositionAt(1)`：奇数个 span 在路径终点，偶数个回到起点。
      const end = pathPoint(slider, slider.slides % 2 === 1 ? 1 : 0)
      near(end.x, Math.fround(o.endX!), tolerance, `#${i} 终点 x`)
      near(end.y, Math.fround(o.endY!), tolerance, `#${i} 终点 y`)
    })
  })
}

test('转盘不动：位置与官方一致（256, 192），输出就是输入那个对象', () => {
  const job = randomJobs.find((j) => j.objects.some((o) => o.type === 'Spinner'))!
  const { beatmap, stacked } = randomInput(job)
  const out = applyOsuRandom(beatmap, stacked, randomSettings(job))
  job.objects.forEach((o, i) => {
    if (o.type !== 'Spinner') return
    assert.equal(out[i]!.object, stacked[i]!.object, `#${i} 转盘原样`)
    assert.deepEqual([o.x, o.y], [256, 192], `#${i} 官方转盘的位置`)
  })
})

// ---------------------------------------------------------------------------------------------------------------- I2：堆叠

test('I2：官方 RD 不重算堆叠——RD 作业的 stackHeight 逐个等于 RD 之前的作业，stackedX/Y = 新位置 + 旧高度的偏移；本函数的 stackHeight 原样不变', () => {
  let nonZero = 0
  for (const job of randomJobs) {
    const pre = preRandomJob(job)
    const { beatmap, stacked } = randomInput(job)
    const out = applyOsuRandom(beatmap, stacked, randomSettings(job))
    job.objects.forEach((o, i) => {
      assert.equal(o.stackHeight, pre.objects[i]!.stackHeight, `${label(job)} #${i}：官方 RD 之后的堆叠高度等于 RD 之前`)
      assert.equal(out[i]!.stackHeight, o.stackHeight, `${label(job)} #${i}：本函数不改堆叠高度`)
      // `OsuHitObject.StackOffset => new Vector2(StackHeight * Scale * -6.4f)`、`StackedPosition => Position + StackOffset`：float。
      const offset = Math.fround(Math.fround(o.stackHeight * Math.fround(o.scale)) * Math.fround(-6.4))
      assert.equal(Math.fround(o.stackedX), Math.fround(Math.fround(o.x) + offset), `${label(job)} #${i} stackedX 是新位置加旧高度的偏移`)
      assert.equal(Math.fround(o.stackedY), Math.fround(Math.fround(o.y) + offset), `${label(job)} #${i} stackedY`)
      if (o.stackHeight !== 0) nonZero++
    })
  }
  assert.ok(nonZero > 0, '前提：夹具里有被堆叠的物件，否则这条断言没有区分力')
})

test('I10：在 RD 之后的位置上重新算堆叠，得不到官方的堆叠高度——所以施加 RD 必须在 computeStacking 之后', () => {
  const job = randomJobs.find((j) => j.fixture.endsWith('/ow-rd-stack.osu'))!
  const { beatmap, stacked } = randomInput(job)
  const out = applyOsuRandom(beatmap, stacked, randomSettings(job))
  const restacked = computeStacking({ ...beatmap, hitObjects: out.map((o) => o.object) }).map((s) => s.stackHeight)
  assert.ok(job.objects.some((o) => o.stackHeight !== 0), '前提：官方的堆叠高度里有非零')
  assert.notDeepEqual(restacked, job.objects.map((o) => o.stackHeight))
})

// ---------------------------------------------------------------------------------------------------------------- I6：滑条嵌套位置

test('I6：官方滑条的嵌套物件（头、尾、重复点、tick）跟着 RD 之后的路径走——位置 = 滑条位置 + 路径上 pathProgress 处的点；本函数输出的路径给出同样的位置', () => {
  let checked = 0
  for (const job of randomJobs) {
    const { beatmap, stacked } = randomInput(job)
    const out = applyOsuRandom(beatmap, stacked, randomSettings(job))
    job.objects.forEach((o, i) => {
      if (o.type !== 'Slider') return
      const slider = sliderOf(out[i]!.object)
      const tolerance = POSITION_TOLERANCE
      for (const n of o.nested!) {
        const expected =
          n.type === 'SliderHeadCircle' ? { x: slider.x, y: slider.y }
          : n.type === 'SliderTailCircle' ? pathPoint(slider, slider.slides % 2 === 1 ? 1 : 0)
          : pathPoint(slider, n.pathProgress!)
        near(expected.x, Math.fround(n.x), tolerance, `${label(job)} #${i} ${n.type} x`)
        near(expected.y, Math.fround(n.y), tolerance, `${label(job)} #${i} ${n.type} y`)
        checked++
      }
    })
  }
  assert.ok(checked > 100, `前提：核了足够多的嵌套物件（${checked}）`)
})

// ---------------------------------------------------------------------------------------------------------------- 一般性质

test('同一种子两次输出逐字节相同；不同种子不同；AngleSharpness 改变结果；入参不被修改', () => {
  const job = randomJobs.find((j) => j.fixture.endsWith('/diffcalc-test.osu') && acronyms(j).join('+') === 'RD')!
  const { beatmap, stacked } = randomInput(job)
  const settings = randomSettings(job)
  const before = JSON.stringify(stacked)

  const a = applyOsuRandom(beatmap, stacked, settings)
  const b = applyOsuRandom(beatmap, stacked, settings)
  assert.equal(JSON.stringify(a), JSON.stringify(b), '同种子')
  assert.notEqual(JSON.stringify(applyOsuRandom(beatmap, stacked, { ...settings, seed: settings.seed + 1 })), JSON.stringify(a), '不同种子')
  assert.notEqual(JSON.stringify(applyOsuRandom(beatmap, stacked, { ...settings, angleSharpness: settings.angleSharpness === 7 ? 3 : 7 })), JSON.stringify(a), 'AngleSharpness')
  assert.equal(JSON.stringify(stacked), before, '入参不变')
})

test('空物件列表得到空列表；mania 长条抛 RangeError', () => {
  const beatmap = loadRaw('src/difficulty/osu/fixtures/diffcalc-test.osu')
  assert.deepEqual(applyOsuRandom(beatmap, [], { seed: 1, angleSharpness: 7 }), [])
  const hold: StackedObject = { object: { kind: 'maniaHold', x: 0, y: 0, time: 0, endTime: 100, newCombo: false, comboColourSkip: 0, samples: [] }, stackHeight: 0 }
  assert.throws(() => applyOsuRandom(beatmap, [hold], { seed: 1, angleSharpness: 7 }), RangeError)
})
