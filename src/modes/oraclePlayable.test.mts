// 22c 号票验收：游玩转谱对照**官方实跑 oracle** 的可玩谱面摘要（`src/difficulty/fixtures/oracle/playable-*.json`，
// 官方 `WorkingBeatmap.GetPlayableBeatmap(ruleset, mods)` 的输出；字段说明见 `tools/ref/diffcalc-oracle/README.md`）。
// oracle JSON 在本票只读；数字在测试运行时从 JSON 读，测试里不抄任何一个值。官方的 `float` 字段写成能还原为
// float32 的最短十进制，读入后套一次 `Math.fround` 才是官方的值。
//
// 「我们的游玩转谱」= `Gameplay.svelte` 的真实接线：`applyModsToBeatmap(原谱, mods)` 烤唯一一次，再
// `ruleset.loadBeatmap(可玩谱面, { mods, rawDifficulty: 原谱.difficulty })`。
//
// 不能逐字节一致的字段与官方原因：
// - catch 的 X：官方 `CatchHitObject.OriginalX` / `XOffset` / `EffectiveX` 是 C# `float`，JuiceStream 嵌套物件的
//   位置来自 `SliderPath.PositionAt`（`Vector2`，float32 的路径近似）；本仓路径求值全程 double。差值上限按
//   1e-4 osu!px 判（playfield 宽 512，float32 在 [256,512) 的一个 ULP 是 3.05e-5）。顶层 Fruit（含 HR 偏移）
//   与香蕉（`(float)(rng.NextDouble() * WIDTH)`，套 fround 后）要求精确相等。
// - catch 的时间：一个 repeat 滑条里有一处 1e-13 ms 的加法顺序差，按 1e-9 ms 判。
// - taiko / mania 开 EZ 时可玩难度的 CS / AR：官方 `ModEasy` 基类（`osu.Game/Rulesets/Mods/ModEasy.cs:23-27`）把四个
//   ruleset 的 CS、AR 都减半。22c 时本仓烤谱只对 osu! / catch 减半，这一项偏离曾在 `assertPlayableDifficulty`
//   里被钉住（D118）；22d 号票修掉，现在四个 ruleset 的 CS / AR 与其余字段一样直接等于 oracle。
// - osu!→taiko、osu!→mania 的作业不进验收：所有者 Q4 裁定不做转谱（spec 1471 行）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, DifficultySection, RulesetId } from '../beatmap/types.ts'
import { computeStacking } from '../beatmap/stacking.ts'
import { csToRadius } from '../difficulty/difficultyRanges.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { odToTaikoHitWindows } from './taiko/hitWindows.ts'
import { CatchRuleset } from './catch/CatchRuleset.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'
import { effectiveTotalColumnsFromCircleSize, totalColumnsFromCircleSize } from './mania/columns.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'

const REPO_ROOT = new URL('../../', import.meta.url)
const ORACLE_DIR = new URL('../difficulty/fixtures/oracle/', import.meta.url)

/** catch X 的容差，原因见文件头。 */
const CATCH_X_TOLERANCE = 1e-4
/** catch 时间的容差，原因见文件头。 */
const CATCH_TIME_TOLERANCE = 1e-9

interface OracleMod {
  readonly acronym: string
}

interface OracleDifficulty {
  readonly circleSize: number
  readonly approachRate: number
  readonly overallDifficulty: number
  readonly drainRate: number
  readonly sliderMultiplier: number
  readonly sliderTickRate: number
}

interface PlayableJob<TObject> {
  readonly fixture: string
  readonly sourceRuleset: RulesetId
  readonly targetRuleset: RulesetId
  readonly mods: readonly OracleMod[]
  readonly difficulty: OracleDifficulty
  readonly objectCount: number
  readonly objects: readonly TObject[]
  readonly columns?: number
  readonly stages?: number
}

interface TaikoObject {
  readonly type: 'Hit' | 'DrumRoll' | 'Swell'
  readonly startTime: number
  readonly endTime: number
  readonly hitType?: 'Centre' | 'Rim'
  readonly strong?: boolean
  readonly ticks?: number
  readonly requiredHits?: number
}

interface CatchObject {
  readonly type: 'Fruit' | 'Droplet' | 'TinyDroplet' | 'Banana' | 'JuiceStream' | 'BananaShower'
  readonly startTime: number
  readonly x: number
  readonly hyperDash?: boolean
  readonly nested?: readonly CatchObject[]
}

interface ManiaObject {
  readonly type: 'Note' | 'HoldNote'
  readonly startTime: number
  readonly endTime: number
  readonly column: number
}

interface OsuObject {
  readonly type: string
  readonly startTime: number
  readonly x: number
  readonly y: number
  readonly stackHeight: number
  readonly radius: number
}

function readJobs<T>(name: string): readonly PlayableJob<T>[] {
  return (JSON.parse(readFileSync(fileURLToPath(new URL(name, ORACLE_DIR)), 'utf8')) as { jobs: readonly PlayableJob<T>[] }).jobs
}

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

const acronyms = (job: PlayableJob<unknown>): string[] => job.mods.map((m) => m.acronym)
const isConvert = (job: PlayableJob<unknown>): boolean => job.sourceRuleset !== job.targetRuleset
const label = (job: PlayableJob<unknown>): string =>
  `${job.fixture.split('/').pop()}${isConvert(job) ? ` (${job.sourceRuleset}→${job.targetRuleset})` : ''} [${acronyms(job).join('+') || 'nomod'}]`

/** 可玩难度逐字段对照：六个字段全部直接等于官方可玩谱面的值（D118 修好之后不再有已登记的偏离）。 */
function assertPlayableDifficulty(job: PlayableJob<unknown>, played: DifficultySection): void {
  const o = job.difficulty
  assert.equal(played.overallDifficulty, Math.fround(o.overallDifficulty), `${label(job)} OD`)
  assert.equal(played.hpDrainRate, Math.fround(o.drainRate), `${label(job)} HP`)
  assert.equal(played.sliderMultiplier, o.sliderMultiplier, `${label(job)} SliderMultiplier`)
  assert.equal(played.sliderTickRate, o.sliderTickRate, `${label(job)} SliderTickRate`)
  assert.equal(played.circleSize, Math.fround(o.circleSize), `${label(job)} CS`)
  assert.equal(played.approachRate, Math.fround(o.approachRate), `${label(job)} AR`)
}

// ---------------------------------------------------------------------------------------------- taiko

const taikoJobs = readJobs<TaikoObject>('playable-taiko.json')
const TAIKO_KIND = { Hit: 'hit', DrumRoll: 'drumroll', Swell: 'swell' } as const

function loadTaiko(job: PlayableJob<TaikoObject>): { raw: Beatmap; played: Beatmap; ruleset: TaikoRuleset } {
  const raw = loadRaw(job.fixture)
  const mods = acronyms(job)
  const played = applyModsToBeatmap(raw, mods)
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(played, { mods, rawDifficulty: raw.difficulty })
  return { raw, played, ruleset }
}

test('taiko：osu!→taiko 的作业不进验收（所有者 Q4 裁定不做转谱），原生作业覆盖 nomod / HR / EZ / DT', () => {
  const converts = taikoJobs.filter(isConvert)
  assert.ok(converts.length > 0)
  for (const job of converts) assert.equal(job.sourceRuleset, 'osu', label(job))
  for (const mods of ['', 'HR', 'EZ', 'DT']) assert.ok(taikoJobs.some((j) => !isConvert(j) && acronyms(j).join('+') === mods), `缺 [${mods || 'nomod'}]`)
})

for (const job of taikoJobs.filter((j) => !isConvert(j))) {
  test(`taiko ${label(job)}：物件类型、起止时间、强击、swell 所需击打数、鼓卷 tick 数逐个等于官方；判定窗读改后 OD`, () => {
    const { played, ruleset } = loadTaiko(job)
    const ours = ruleset.objectStates
    assert.equal(ours.length, job.objects.length, '物件数')
    job.objects.forEach((o, i) => {
      const u = ours[i]!
      assert.equal(u.kind, TAIKO_KIND[o.type], `#${i} 类型`)
      assert.equal(u.time, o.startTime, `#${i} 起始时间`)
      if (u.kind === 'hit') {
        assert.equal(o.endTime, o.startTime, `#${i} 官方 Hit 没有时长`)
        assert.equal(u.hitType, o.hitType === 'Centre' ? 'centre' : 'rim', `#${i} 咚/咔`)
        assert.equal(u.isStrong, o.strong, `#${i} 强击`)
      } else if (u.kind === 'drumroll') {
        assert.equal(u.endTime, o.endTime, `#${i} 鼓卷结束时间`)
        assert.equal(u.isStrong, o.strong, `#${i} 强击`)
        assert.equal(u.ticks.length, o.ticks, `#${i} 鼓卷 tick 数`)
      } else {
        assert.equal(u.endTime, o.endTime, `#${i} swell 结束时间`)
        assert.equal(u.requiredHits, o.requiredHits, `#${i} swell 所需击打数`)
      }
    })
    assertPlayableDifficulty(job, played.difficulty)
    // 转谱之后的消费方读改后难度：判定窗用官方可玩谱面的 OD（HitObject.ApplyDefaults → HitWindows.SetDifficulty）。
    assert.deepEqual(ruleset.hitWindowsMs, odToTaikoHitWindows(Math.fround(job.difficulty.overallDifficulty)), '判定窗')
  })
}

test('taiko：滚动速度读改后 SliderMultiplier——HR / EZ 与 nomod 的逐物件速度比等于官方可玩谱面的 SliderMultiplier 之比', () => {
  for (const fixture of new Set(taikoJobs.filter((j) => !isConvert(j)).map((j) => j.fixture))) {
    const nomodJob = taikoJobs.find((j) => j.fixture === fixture && j.mods.length === 0)!
    const nomod = loadTaiko(nomodJob).ruleset.objectStates
    for (const acronym of ['HR', 'EZ']) {
      const job = taikoJobs.find((j) => j.fixture === fixture && acronyms(j).join('+') === acronym)!
      const expectedRatio = job.difficulty.sliderMultiplier / nomodJob.difficulty.sliderMultiplier
      assert.notEqual(expectedRatio, 1, `前提：${acronym} 改变 SliderMultiplier`)
      loadTaiko(job).ruleset.objectStates.forEach((u, i) => {
        const ratio = u.scrollPxPerMs / nomod[i]!.scrollPxPerMs
        assert.ok(Math.abs(ratio - expectedRatio) <= 1e-12 * expectedRatio, `${label(job)} #${i}：速度比 ${ratio}，官方 ${expectedRatio}`)
      })
    }
  }
})

// ---------------------------------------------------------------------------------------------- catch

const catchJobs = readJobs<CatchObject>('playable-catch.json')
const CATCH_KIND = { Fruit: 'fruit', Droplet: 'droplet', TinyDroplet: 'tinyDroplet', Banana: 'banana' } as const

/** 官方的可接住物件按 `StartTime` 稳定排序（`CatchBeatmap.GetPalpableObjects`）；JuiceStream / BananaShower 展开成嵌套物件。 */
function flattenCatch(objects: readonly CatchObject[]): { object: CatchObject; topLevel: boolean }[] {
  const flat = objects.flatMap((o) => (o.nested ? o.nested.map((n) => ({ object: n, topLevel: false })) : [{ object: o, topLevel: true }]))
  return flat
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => a.entry.object.startTime - b.entry.object.startTime || a.i - b.i)
    .map((x) => x.entry)
}

for (const job of catchJobs) {
  test(`catch ${label(job)}：物件类型与时间、偏移后的 X、hyperdash 逐个等于官方`, () => {
    const raw = loadRaw(job.fixture)
    const mods = acronyms(job)
    // catch 规则集玩这份谱：catch 原生谱本来就是 osu! 格式物件；osu! 格式的夹具在这里按 catch 的 mod 公式烤。
    const asCatch: Beatmap = { ...raw, general: { ...raw.general, mode: 'catch' } }
    const played = applyModsToBeatmap(asCatch, mods)
    const ruleset = new CatchRuleset()
    ruleset.loadBeatmap(played, { mods, rawDifficulty: raw.difficulty })
    const ours = ruleset.objectStates
    const expected = flattenCatch(job.objects)
    assert.equal(ours.length, expected.length, '物件数')
    expected.forEach(({ object: o, topLevel }, i) => {
      const u = ours[i]!
      assert.equal(u.kind, CATCH_KIND[o.type as keyof typeof CATCH_KIND], `#${i} 类型`)
      assert.ok(Math.abs(u.time - o.startTime) <= CATCH_TIME_TOLERANCE, `#${i} 时间 ours=${u.time} oracle=${o.startTime}`)
      if (topLevel || o.type === 'Banana') assert.equal(Math.fround(u.x), Math.fround(o.x), `#${i}（${o.type}）X 要精确`)
      else assert.ok(Math.abs(u.x - Math.fround(o.x)) <= CATCH_X_TOLERANCE, `#${i}（${o.type}）X ours=${u.x} oracle=${o.x}`)
      if (o.hyperDash !== undefined) assert.equal(u.hyperDashTarget !== null, o.hyperDash, `#${i} hyperdash`)
    })
    assertPlayableDifficulty(job, played.difficulty)
  })
}

test('catch：HR 偏移确实改变了果实位置（hardrock-stream 的 nomod 与 HR 作业在官方那里不同），两边都对上', () => {
  const pair = catchJobs.filter((j) => j.fixture.endsWith('/hardrock-stream.osu'))
  const xs = (job: PlayableJob<CatchObject>) => flattenCatch(job.objects).map((e) => e.object.x)
  const nomod = pair.find((j) => j.mods.length === 0)!
  const hr = pair.find((j) => acronyms(j).join('+') === 'HR')!
  assert.notDeepEqual(xs(hr), xs(nomod), '前提：官方 HR 偏移改变了这张谱的果实 X')
})

// ---------------------------------------------------------------------------------------------- mania

const maniaJobs = readJobs<ManiaObject>('playable-mania.json')

for (const job of maniaJobs.filter((j) => !isConvert(j))) {
  test(`mania ${label(job)}：列数、每个物件的列与起止时间等于官方`, () => {
    const raw = loadRaw(job.fixture)
    const mods = acronyms(job)
    const played = applyModsToBeatmap(raw, mods)
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(played, { mods, rawDifficulty: raw.difficulty })
    assert.equal(job.stages, totalColumnsFromCircleSize(raw.difficulty.circleSize) > 10 ? 2 : 1, '前提：舞台数由原谱 CS 决定')
    assert.equal(ruleset.stageSplit.effectiveTotalColumns, job.columns, '列数')
    const ours = ruleset.columnObjects
    assert.equal(ours.length, job.objects.length, '物件数')
    job.objects.forEach((o, i) => {
      const u = ours[i]!
      assert.equal(u.kind, o.type === 'Note' ? 'tap' : 'hold', `#${i} 类型`)
      assert.equal(u.column, o.column, `#${i} 列`)
      assert.equal(u.kind === 'tap' ? u.time : u.headTime, o.startTime, `#${i} 起始时间`)
      assert.equal(u.kind === 'tap' ? u.time : u.tailTime, o.endTime, `#${i} 结束时间`)
    })
    assertPlayableDifficulty(job, played.difficulty)
  })
}

test('mania：osu!→mania 的作业不进验收（所有者 Q4 裁定不做转谱）', () => {
  const converts = maniaJobs.filter(isConvert)
  assert.ok(converts.length > 0)
  for (const job of converts) assert.equal(job.sourceRuleset, 'osu', label(job))
})

// ---------------------------------------------------------------------------------------------- osu!

const osuJobs = readJobs<OsuObject>('playable-osu.json')

for (const job of osuJobs) {
  test(`osu! ${label(job)}：HR 翻转之后的位置、堆叠高度、半径等于官方`, () => {
    const raw = loadRaw(job.fixture)
    const mods = acronyms(job)
    const played = applyModsToBeatmap(raw, mods)
    // `OsuRuleset.loadBeatmap` 里的转谱就是这两步：烤好的物件位置 + `computeStacking`（官方 PostProcess 的堆叠，
    // 读改后 AR 的 preempt）。
    const stacked = computeStacking(played)
    assert.equal(stacked.length, job.objects.length, '物件数')
    job.objects.forEach((o, i) => {
      const u = stacked[i]!
      assert.equal(u.object.time, o.startTime, `#${i} 起始时间`)
      assert.equal(u.object.x, Math.fround(o.x), `#${i} x`)
      assert.equal(u.object.y, Math.fround(o.y), `#${i} y（HR 翻转之后）`)
      assert.equal(u.stackHeight, o.stackHeight, `#${i} 堆叠高度`)
    })
    const ruleset = new OsuRuleset()
    ruleset.loadBeatmap(played, { mods, rawDifficulty: raw.difficulty })
    const expectedRadius = Math.fround(job.objects[0]!.radius)
    assert.equal(Math.fround(csToRadius(played.difficulty.circleSize)), expectedRadius, '半径（改后 CS）')
    for (const c of ruleset.circleStates) assert.equal(Math.fround(c.radius), expectedRadius, '游玩里的圆圈半径')
    assertPlayableDifficulty(job, played.difficulty)
  })
}

// ---------------------------------------------------------------------------------------------- EZ（D118，22d）

test('EZ：四个 ruleset 都有 oracle 的 EZ 作业，官方的 CS / AR 是原谱的一半（上面的等式断言因此有区分力）；mania 开 EZ 时列数仍读原谱 CS', () => {
  const byRuleset: readonly (readonly [string, readonly PlayableJob<unknown>[]])[] = [
    ['osu', osuJobs],
    ['taiko', taikoJobs],
    ['catch', catchJobs],
    ['mania', maniaJobs],
  ]
  for (const [ruleset, jobs] of byRuleset) {
    const ezJobs = jobs.filter((j) => !isConvert(j) && acronyms(j).join('+') === 'EZ')
    assert.ok(ezJobs.length > 0, `${ruleset}：oracle 里没有原生 EZ 作业`)
    for (const job of ezJobs) {
      const raw = loadRaw(job.fixture).difficulty
      assert.equal(Math.fround(job.difficulty.circleSize), Math.fround(raw.circleSize * 0.5), `${label(job)} 官方 CS 是 ModEasy 减半`)
      assert.equal(Math.fround(job.difficulty.approachRate), Math.fround(raw.approachRate * 0.5), `${label(job)} 官方 AR 是 ModEasy 减半`)
      assert.notEqual(Math.fround(job.difficulty.circleSize), Math.fround(raw.circleSize), `${label(job)} 前提：减半之后与原谱不同`)
    }
  }

  // mania：官方列数取自转谱时的原谱 CS（`ManiaBeatmapConverter.cs:77-80`），不是烤过 EZ 之后的 CS。
  for (const job of maniaJobs.filter((j) => !isConvert(j) && acronyms(j).join('+') === 'EZ')) {
    const raw = loadRaw(job.fixture)
    const played = applyModsToBeatmap(raw, ['EZ'])
    assert.notEqual(played.difficulty.circleSize, raw.difficulty.circleSize, '前提：烤出来的 CS 与原谱 CS 不同')
    assert.notEqual(totalColumnsFromCircleSize(played.difficulty.circleSize), totalColumnsFromCircleSize(raw.difficulty.circleSize), '前提：两个 CS 换算出的列数不同')
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(played, { mods: ['EZ'], rawDifficulty: raw.difficulty })
    assert.equal(ruleset.stageSplit.effectiveTotalColumns, job.columns, '列数等于官方')
    assert.equal(ruleset.stageSplit.effectiveTotalColumns, effectiveTotalColumnsFromCircleSize(raw.difficulty.circleSize), '列数读原谱 CS（经双舞台拆分）')
  }
})
