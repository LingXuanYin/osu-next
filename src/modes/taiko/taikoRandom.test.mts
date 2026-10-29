// `src/modes/taiko/taikoRandom.ts` 的单测。seam 只有导出的两个函数：`setTaikoHitType`（改类型并同步采样）与
// `applyTaikoRandom`（RD 的整体变换）。随机数用 `DotNetRandom`（已用微软 ExpectedValues 验过）。
//
// 官方出处见 taikoRandom.ts 头注释：TaikoModRandom.cs:20-32、Hit.cs:23-27、:36-40、:53、:55-71、HitObject.cs:229-243。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { HitSample } from '../../beatmap/types.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { DotNetRandom } from '../../mods/dotnetRandom.ts'
import { convertTaikoBeatmap, type TaikoDrumRollDef, type TaikoHitDef, type TaikoHitType, type TaikoObjectDef, type TaikoSwellDef } from './convert.ts'
import { applyTaikoRandom, setTaikoHitType } from './taikoRandom.ts'

function sample(name: HitSample['name'], volume = 100, extra: Partial<HitSample> = {}): HitSample {
  return { name, normalSet: 'normal', additionSet: 'normal', index: 0, volume, filename: '', ...extra }
}

function hit(hitType: TaikoHitType, samples: HitSample[], time = 1000): TaikoHitDef {
  return { kind: 'hit', time, hitType, isStrong: false, samples, scrollPxPerMs: 0.1 }
}

const drumRoll: TaikoDrumRollDef = { kind: 'drumroll', time: 500, endTime: 900, isStrong: false, ticks: [], samples: [], scrollPxPerMs: 0.1 }
const swell: TaikoSwellDef = { kind: 'swell', time: 2000, endTime: 2600, requiredHits: 10, samples: [], scrollPxPerMs: 0.1 }

function hitTypeOf(object: TaikoObjectDef): TaikoHitType {
  assert.equal(object.kind, 'hit')
  return object.hitType
}

test('改成 rim 时追加一份 hitclap，沿用 normal 采样的整组字段，isLayered 也带过去（Hit.cs:63-64、HitObject.cs:238-240、ConvertHitObjectParser.cs:665-668）', () => {
  const h = hit('centre', [sample('hitnormal', 70, { isLayered: true })])
  const out = setTaikoHitType(h, 'rim')
  assert.equal(out.hitType, 'rim')
  assert.deepEqual(out.samples, [
    { name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 70, filename: '', isLayered: true },
    { name: 'hitclap', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 70, filename: '', isLayered: true },
  ])
})

test('没有 isLayered 的 normal 采样时，追加的 hitclap 也没有 isLayered 字段', () => {
  const out = setTaikoHitType(hit('centre', [sample('hitnormal', 70)]), 'rim')
  assert.deepEqual(out.samples.at(-1), { name: 'hitclap', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 70, filename: '' })
  assert.equal('isLayered' in (out.samples.at(-1) ?? {}), false)
})

test('已有非 normal 采样时，hitclap 沿用它的 additionSet、音量与序号（HitObject.cs:234-235，addition 优先）', () => {
  const h = hit('centre', [sample('hitnormal', 90), sample('hitfinish', 60, { additionSet: 'soft', index: 2 })])
  const out = setTaikoHitType(h, 'rim')
  assert.deepEqual(out.samples.at(-1), { name: 'hitclap', normalSet: 'normal', additionSet: 'soft', index: 2, volume: 60, filename: '' })
})

test('改成 centre 时去掉所有 hitclap 与 hitwhistle，保留 hitnormal 与 hitfinish（Hit.cs:67-68）', () => {
  const h = hit('rim', [sample('hitnormal'), sample('hitclap'), sample('hitwhistle'), sample('hitfinish')])
  const out = setTaikoHitType(h, 'centre')
  assert.equal(out.hitType, 'centre')
  assert.deepEqual(out.samples.map((s) => s.name), ['hitnormal', 'hitfinish'])
})

test('采样里已有 rim 采样时改成 rim 只改类型，不追加（Hit.cs:61，isRimType != rimSamples.Any() 为假）', () => {
  const h = hit('centre', [sample('hitnormal'), sample('hitwhistle')])
  const out = setTaikoHitType(h, 'rim')
  assert.equal(out.hitType, 'rim')
  assert.deepEqual(out.samples, h.samples)
})

test('值没变时原样返回同一个对象（BindValueChanged 只在值真的变化时触发，Hit.cs:36-40）', () => {
  const centre = hit('centre', [sample('hitnormal')])
  const rim = hit('rim', [sample('hitnormal'), sample('hitclap')])
  assert.equal(setTaikoHitType(centre, 'centre'), centre)
  assert.equal(setTaikoHitType(rim, 'rim'), rim)
})

test('setTaikoHitType 不改入参', () => {
  const h = hit('centre', [sample('hitnormal')])
  setTaikoHitType(h, 'rim')
  assert.equal(h.hitType, 'centre')
  assert.equal(h.samples.length, 1)
})

test('applyTaikoRandom 只对顶层 Hit 各抽一次 next(2)，按物件顺序；鼓卷与转盘不抽数（TaikoModRandom.cs:27-31）', () => {
  const objects: TaikoObjectDef[] = [hit('centre', [sample('hitnormal')]), drumRoll, hit('centre', [sample('hitnormal')]), swell, hit('centre', [sample('hitnormal')])]
  const calls: number[] = []
  const values = [0, 1, 1]
  const stub = {
    next(maxValue: number): number {
      calls.push(maxValue)
      return values[calls.length - 1] ?? -1
    },
  }
  const out = applyTaikoRandom(objects, stub)
  assert.deepEqual(calls, [2, 2, 2])
  assert.equal(hitTypeOf(out[0] as TaikoObjectDef), 'centre')
  assert.equal(out[1], drumRoll)
  assert.equal(hitTypeOf(out[2] as TaikoObjectDef), 'rim')
  assert.equal(out[3], swell)
  assert.equal(hitTypeOf(out[4] as TaikoObjectDef), 'rim')
})

test('种子 0 的 Random 在 10 个顶层咚咔上的结果：next(2) 依次为 1,1,1,1,0,1,1,0,1,0（由微软 ExpectedValues 第 0 行推出）', () => {
  const hits: TaikoObjectDef[] = Array.from({ length: 10 }, (_, i) => hit('centre', [sample('hitnormal')], 1000 + i))
  const out = applyTaikoRandom(hits, new DotNetRandom(0))
  assert.deepEqual(out.map(hitTypeOf), ['rim', 'rim', 'rim', 'rim', 'centre', 'rim', 'rim', 'centre', 'rim', 'centre'])
})

test('同步采样的不变式：applyTaikoRandom 之后 hitType 为 rim 当且仅当采样里有 hitclap 或 hitwhistle（Hit.getRimSamples，Hit.cs:53）', () => {
  const hits: TaikoObjectDef[] = Array.from({ length: 200 }, (_, i) => hit('centre', [sample('hitnormal')], 1000 + i))
  const out = applyTaikoRandom(hits, new DotNetRandom(42))
  for (const o of out) {
    if (o.kind !== 'hit') continue
    const hasRimSample = o.samples.some((s) => s.name === 'hitclap' || s.name === 'hitwhistle')
    assert.equal(o.hitType === 'rim', hasRimSample, `时间 ${o.time}`)
  }
  const rimCount = out.filter((o) => o.kind === 'hit' && o.hitType === 'rim').length
  assert.ok(rimCount > 0 && rimCount < 200, `两种类型都应出现：rim=${rimCount}`)
})

test('同种子两次结果逐项相等，不同种子不同', () => {
  const hits = (): TaikoObjectDef[] => Array.from({ length: 64 }, (_, i) => hit('centre', [sample('hitnormal')], 1000 + i))
  const a = JSON.stringify(applyTaikoRandom(hits(), new DotNetRandom(7)))
  const b = JSON.stringify(applyTaikoRandom(hits(), new DotNetRandom(7)))
  const c = JSON.stringify(applyTaikoRandom(hits(), new DotNetRandom(8)))
  assert.equal(a, b)
  assert.notEqual(a, c)
})

// ---------------------------------------------------------------------------------------------------------------- 对照官方 oracle（22f 段 A2）
//
// 期望值来自 `src/mods/fixtures/oracle-22f/playable-taiko.json`：pinned-b11b274d 的官方 `TaikoModRandom` 对 ppy 的合成夹具实跑，种子经官方
// `APIMod` 写进 mod（`node tools/ref/diffcalc-oracle/run.mjs --profile 22f`）。测试里不抄任何一个值。比对的是每个物件的类型、起始时间，
// 以及每个 Hit 的咚咔、强击与采样名列表（官方 `Hit.Type` 的 setter 同步改采样：改成咔追加 hitclap，改成咚去掉 hitclap 与 hitwhistle）。
// 不涉及浮点，所以精确相等，没有容差。

interface OracleTaikoObject {
  readonly type: 'Hit' | 'DrumRoll' | 'Swell'
  readonly startTime: number
  readonly endTime: number
  readonly hitType?: 'Centre' | 'Rim'
  readonly strong?: boolean
  readonly samples?: readonly string[]
}

interface OracleTaikoJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, number | boolean | string | null> }[]
  readonly objects: readonly OracleTaikoObject[]
}

const taikoOracle = JSON.parse(readFileSync(fileURLToPath(new URL('../../mods/fixtures/oracle-22f/playable-taiko.json', import.meta.url)), 'utf8')) as { readonly jobs: readonly OracleTaikoJob[] }
const taikoRandomJobs = taikoOracle.jobs.filter((j) => j.mods.some((m) => m.acronym === 'RD'))
const TAIKO_KIND = { Hit: 'hit', DrumRoll: 'drumroll', Swell: 'swell' } as const

test('oracle 里有 taiko 的 RD 作业：三个以上的种子，含带强击的夹具', () => {
  assert.ok(new Set(taikoRandomJobs.map((j) => j.mods[0]!.settings['seed'])).size >= 3)
  assert.ok(taikoRandomJobs.some((j) => j.fixture.endsWith('diffcalc-test-strong.osu')))
})

for (const job of taikoRandomJobs) {
  const seed = job.mods.find((m) => m.acronym === 'RD')!.settings['seed'] as number
  test(`taiko ${job.fixture.split('/').pop()} [RD seed=${seed}]：每个 Hit 的咚咔、强击与采样名、每个物件的类型与时间等于官方`, () => {
    const raw = parseBeatmap(readFileSync(fileURLToPath(new URL(job.fixture, new URL('../../../', import.meta.url))), 'utf8'), { onWarning: () => {} })
    const played = applyModsToBeatmap(raw, [])
    const before = convertTaikoBeatmap(played, { rawDifficulty: raw.difficulty }).objects
    const out = applyTaikoRandom(before, new DotNetRandom(seed))
    assert.equal(out.length, job.objects.length, '物件数')

    let changedType = 0
    let changedSamples = 0
    job.objects.forEach((o, i) => {
      const u = out[i]!
      assert.equal(u.kind, TAIKO_KIND[o.type], `#${i} 类型`)
      assert.equal(u.time, o.startTime, `#${i} 起始时间`)
      if (u.kind !== 'hit') return
      assert.equal(u.hitType, o.hitType === 'Centre' ? 'centre' : 'rim', `#${i} 咚咔`)
      assert.equal(u.isStrong, o.strong, `#${i} 强击`)
      assert.deepEqual(u.samples.map((s) => s.name), o.samples, `#${i} 采样名`)
      const b = before[i] as TaikoHitDef
      if (b.hitType !== u.hitType) changedType++
      if (b.samples.length !== u.samples.length) changedSamples++
    })
    // 前提：这个种子确实改了一部分音符（否则对 oracle 的相等什么也没证明），也改了采样。
    assert.ok(changedType > 0, '前提：RD 改了一部分咚咔')
    assert.ok(changedSamples > 0, '前提：RD 同步改了采样')
  })
}
