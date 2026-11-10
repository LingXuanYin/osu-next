// 22f 段 B：DA（难度调节）与 osu 的 MR（镜像）经 `applyModsToBeatmap` 系列的输出，对照官方实跑 oracle 与官方公式现算的期望。
//
// oracle：`src/mods/fixtures/oracle-22f/playable-*.json`（`node tools/ref/diffcalc-oracle/run.mjs --profile 22f`：pinned-b11b274d 的官方
// `GetPlayableBeatmap(ruleset, mods)`，mod 设置经官方 `APIMod.ToMod` 构造；每个作业记录了施加 mod 之后的 `difficulty` 与逐物件摘要）。
// 测试里不抄任何一个数值：设置从 oracle 作业里读，期望从 oracle 里读。官方的 `float` 字段写成能还原为 float32 的最短十进制，读入后套一次 `Math.fround`。
//
// 公式现算（不依赖 oracle 的部分）：
//   DA：`ModDifficultyAdjust.ApplySettings`（`ModDifficultyAdjust.cs:122-126`）与各模式子类（osu `OsuModDifficultyAdjust.cs:78-84`、
//       catch `CatchModDifficultyAdjust.cs:77-83`、taiko `TaikoModDifficultyAdjust.cs:54-59`：`SliderMultiplier *= ScrollSpeed`）。
//   MR：`OsuHitObjectGenerationUtils.ReflectHorizontallyAlongPlayfield`（x → 512 − x，控制点 x → −x）、`ReflectVerticallyAlongPlayfield`（y → 384 − y，控制点 y → −y）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, DifficultySection, HitObject, RulesetId } from '../beatmap/types.ts'
import { computeStacking } from '../beatmap/stacking.ts'
import { applyModsToBeatmap, applyModsToBeatmapForRuleset, applyModsToDifficulty, applyModsToHitObjects } from './applyModsToBeatmap.ts'
import { deserializeSelectedModSettings, withSelectedModSetting, type SelectedModSettings } from './modSettings.ts'

const REPO_ROOT = new URL('../../', import.meta.url)

interface OracleObject {
  readonly type: string
  readonly x?: number
  readonly y?: number
  readonly stackHeight?: number
  readonly controlPoints?: readonly { readonly x: number; readonly y: number }[]
}

interface OracleJob {
  readonly fixture: string
  readonly targetRuleset: RulesetId
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly difficulty: { readonly circleSize: number; readonly approachRate: number; readonly overallDifficulty: number; readonly drainRate: number; readonly sliderMultiplier: number; readonly sliderTickRate: number }
  readonly objects: readonly OracleObject[]
}

function loadOracle(mode: RulesetId): OracleJob[] {
  const file = new URL(`./fixtures/oracle-22f/playable-${mode}.json`, import.meta.url)
  return (JSON.parse(readFileSync(fileURLToPath(file), 'utf8')) as { jobs: OracleJob[] }).jobs
}

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

/** 作业里的 mod 设置（官方 `APIMod` 的线上形状）→ 本仓的选中设置集合。键是 snake_case，值里的 null 表示默认，读回时被忽略。 */
function settingsOf(mode: RulesetId, job: OracleJob): SelectedModSettings {
  // oracle 把枚举读回成名字（"Horizontal"），官方线上值是底层整数（0、1、2），这里换回整数。
  const reflection: Record<string, number> = { Horizontal: 0, Vertical: 1, Both: 2 }
  const wire = Object.fromEntries(
    job.mods.map((m) => [m.acronym, Object.fromEntries(Object.entries(m.settings).map(([k, v]) => [k, k === 'reflection' ? reflection[String(v)] : v]))]),
  )
  return deserializeSelectedModSettings(mode, wire)
}

const f = Math.fround

function assertDifficulty(actual: DifficultySection, expected: OracleJob['difficulty'], where: string): void {
  assert.equal(actual.circleSize, f(expected.circleSize), `${where} CS`)
  assert.equal(actual.approachRate, f(expected.approachRate), `${where} AR`)
  assert.equal(actual.overallDifficulty, f(expected.overallDifficulty), `${where} OD`)
  assert.equal(actual.hpDrainRate, f(expected.drainRate), `${where} HP`)
  // sliderMultiplier 是 double（`BeatmapDifficulty.SliderMultiplier`），taiko 的 Scroll Speed 是 double × float。
  assert.ok(Math.abs(actual.sliderMultiplier - expected.sliderMultiplier) <= 1e-9, `${where} sliderMultiplier ours=${actual.sliderMultiplier} oracle=${expected.sliderMultiplier}`)
  assert.equal(actual.sliderTickRate, expected.sliderTickRate, `${where} tick rate`)
}

// ---------------------------------------------------------------------------------------------------------------- DA 对 oracle

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  const jobs = loadOracle(mode).filter((j) => j.mods.some((m) => m.acronym === 'DA'))
  test(`DA（${mode}）：oracle 里有 ${jobs.length} 个作业，难度逐项等于官方施加之后的`, () => {
    assert.ok(jobs.length >= 2, '前提：每个模式至少两个 DA 作业')
    for (const job of jobs) {
      const label = `${job.fixture.split('/').pop()} ${JSON.stringify(job.mods[0]!.settings)}`
      const out = applyModsToBeatmapForRuleset(mode, loadRaw(job.fixture), ['DA'], settingsOf(mode, job))
      assertDifficulty(out.difficulty, job.difficulty, label)
    }
  })
}

test('DA：不带设置（全默认）等于没开——难度原样，同一个引用', () => {
  const beatmap = loadRaw('src/difficulty/osu/fixtures/diffcalc-test.osu')
  assert.equal(applyModsToDifficulty('osu', beatmap.difficulty, ['DA']), beatmap.difficulty)
  assert.equal(applyModsToDifficulty('osu', beatmap.difficulty, ['DA'], {}), beatmap.difficulty)
  assert.equal(applyModsToBeatmap(beatmap, ['DA']), beatmap)
})

test('DA：每一项只改自己（公式现算）：osu 的 CS、AR、OD、HP 是绝对值，别的项不动', () => {
  const base: DifficultySection = { circleSize: 4, approachRate: 8.3, overallDifficulty: 7, hpDrainRate: 5, sliderMultiplier: 1.6, sliderTickRate: 1 }
  const keys = [
    ['circle_size', 'circleSize'],
    ['approach_rate', 'approachRate'],
    ['overall_difficulty', 'overallDifficulty'],
    ['drain_rate', 'hpDrainRate'],
  ] as const
  for (const [key, field] of keys) {
    const out = applyModsToDifficulty('osu', base, ['DA'], withSelectedModSetting('osu', {}, 'DA', key, 9.4))
    for (const [, other] of keys) assert.equal(out[other], other === field ? f(9.4) : base[other], `${key} → ${other}`)
    assert.equal(out.sliderMultiplier, 1.6)
  }
})

test('DA：osu 的 AR 可以到 −10（Extended Limits 的下限）、CS 与 OD 可以到 11；设值就是绝对值，不是比例', () => {
  const base: DifficultySection = { circleSize: 4, approachRate: 8.3, overallDifficulty: 7, hpDrainRate: 5, sliderMultiplier: 1.6, sliderTickRate: 1 }
  let s: SelectedModSettings = {}
  s = withSelectedModSetting('osu', s, 'DA', 'extended_limits', true)
  s = withSelectedModSetting('osu', s, 'DA', 'approach_rate', -10)
  s = withSelectedModSetting('osu', s, 'DA', 'circle_size', 11)
  const out = applyModsToDifficulty('osu', base, ['DA'], s)
  assert.equal(out.approachRate, -10)
  assert.equal(out.circleSize, 11)
})

test('DA：taiko 的 Scroll Speed 是 SliderMultiplier 的乘子（TaikoModDifficultyAdjust.cs:58），不是绝对值；OD、HP 是绝对值；CS、AR 不动（taiko 没有这两项）', () => {
  const base: DifficultySection = { circleSize: 4, approachRate: 8.3, overallDifficulty: 7, hpDrainRate: 5, sliderMultiplier: 1.6, sliderTickRate: 1 }
  let s: SelectedModSettings = {}
  s = withSelectedModSetting('taiko', s, 'DA', 'scroll_speed', 2)
  s = withSelectedModSetting('taiko', s, 'DA', 'overall_difficulty', 3.5)
  s = withSelectedModSetting('taiko', s, 'DA', 'drain_rate', 2)
  const out = applyModsToDifficulty('taiko', base, ['DA'], s)
  assert.equal(out.sliderMultiplier, 1.6 * 2)
  assert.equal(out.overallDifficulty, 3.5)
  assert.equal(out.hpDrainRate, 2)
  assert.equal(out.circleSize, 4)
  assert.equal(out.approachRate, 8.3)
  const half = applyModsToDifficulty('taiko', base, ['DA'], withSelectedModSetting('taiko', {}, 'DA', 'scroll_speed', 0.5))
  assert.equal(half.sliderMultiplier, 1.6 * 0.5)
})

test('DA：mania 只有 OD 与 HP；catch 有 CS、AR、OD、HP；两者的 HP 与 OD 都是绝对值', () => {
  const base: DifficultySection = { circleSize: 4, approachRate: 8.3, overallDifficulty: 7, hpDrainRate: 5, sliderMultiplier: 1.6, sliderTickRate: 1 }
  const mania = applyModsToDifficulty('mania', base, ['DA'], withSelectedModSetting('mania', withSelectedModSetting('mania', {}, 'DA', 'overall_difficulty', 12), 'DA', 'drain_rate', 3))
  assert.deepEqual([mania.overallDifficulty, mania.hpDrainRate, mania.circleSize, mania.approachRate], [12, 3, 4, 8.3])
  const catchOut = applyModsToDifficulty('catch', base, ['DA'], withSelectedModSetting('catch', withSelectedModSetting('catch', {}, 'DA', 'circle_size', 6), 'DA', 'approach_rate', 9.5))
  assert.deepEqual([catchOut.circleSize, catchOut.approachRate, catchOut.overallDifficulty], [6, 9.5, 7])
})

test('DA 与其它 mod 不互相污染：不选 DA 时，设置里的 DA 值不生效', () => {
  const base: DifficultySection = { circleSize: 4, approachRate: 8.3, overallDifficulty: 7, hpDrainRate: 5, sliderMultiplier: 1.6, sliderTickRate: 1 }
  const s = withSelectedModSetting('osu', {}, 'DA', 'approach_rate', 2)
  assert.equal(applyModsToDifficulty('osu', base, [], s), base)
  assert.equal(applyModsToDifficulty('osu', base, ['DT'], s), base)
})

// ---------------------------------------------------------------------------------------------------------------- osu 的 MR

const reflectionName = (settings: Record<string, unknown>): string => String(settings['reflection'])
const mirrorJobs = loadOracle('osu').filter((j) => j.mods.length === 1 && j.mods[0]!.acronym === 'MR')

function sliderOf(object: HitObject): Extract<HitObject, { kind: 'slider' }> {
  assert.equal(object.kind, 'slider')
  return object as Extract<HitObject, { kind: 'slider' }>
}

test('MR（osu）：oracle 里三种反射轴 × 两份谱面都有', () => {
  assert.deepEqual(
    [...new Set(mirrorJobs.map((j) => reflectionName(j.mods[0]!.settings)))].sort(),
    ['Both', 'Horizontal', 'Vertical'],
  )
  assert.ok(new Set(mirrorJobs.map((j) => j.fixture)).size >= 2)
})

for (const job of mirrorJobs) {
  const label = `${job.fixture.split('/').pop()} [MR ${reflectionName(job.mods[0]!.settings)}]`
  test(`${label}：每个物件的位置、滑条控制点逐个等于官方，堆叠高度也相同`, () => {
    const mirrored = applyModsToBeatmap(loadRaw(job.fixture), ['MR'], settingsOf('osu', job))
    assert.equal(mirrored.hitObjects.length, job.objects.length)
    job.objects.forEach((o, i) => {
      const u = mirrored.hitObjects[i]!
      assert.equal(u.x, f(o.x!), `#${i} x`)
      assert.equal(u.y, f(o.y!), `#${i} y`)
      if (o.type !== 'Slider') return
      const slider = sliderOf(u)
      assert.equal(slider.controlPoints.length, o.controlPoints!.length, `#${i} 控制点个数`)
      o.controlPoints!.forEach((c, k) => {
        // 官方 `-point.Position.X` 对 0 得到 -0f，oracle 写成 0；两者数值相等，比较时用 `+ 0` 抹掉零的符号。
        assert.equal(slider.controlPoints[k]!.position.x + 0, f(c.x) + 0, `#${i} 控制点 ${k} x`)
        assert.equal(slider.controlPoints[k]!.position.y + 0, f(c.y) + 0, `#${i} 控制点 ${k} y`)
      })
    })
    // 官方的堆叠在 MR 之后（PostProcess 晚于 ApplyToHitObject）：本仓对镜像后的谱面算出同样的堆叠高度。
    assert.deepEqual(computeStacking(mirrored).map((s) => s.stackHeight), job.objects.map((o) => o.stackHeight))
  })
}

test('MR（osu）：公式现算——水平 x → 512 − x，控制点 x → −x；垂直 y → 384 − y，控制点 y → −y；两者是两步复合；入参不被修改', () => {
  const beatmap = loadRaw('src/difficulty/osu/fixtures/diffcalc-test.osu')
  const before = JSON.stringify(beatmap.hitObjects)
  const reflect = (reflection: 'horizontal' | 'vertical' | 'both'): HitObject[] =>
    applyModsToHitObjects('osu', beatmap.hitObjects, ['MR'], withSelectedModSetting('osu', {}, 'MR', 'reflection', reflection))
  const horizontal = reflect('horizontal')
  const vertical = reflect('vertical')
  const both = reflect('both')
  let sliders = 0
  beatmap.hitObjects.forEach((o, i) => {
    assert.equal(horizontal[i]!.x, f(512 - o.x), `#${i} 水平 x`)
    assert.equal(horizontal[i]!.y, o.y, `#${i} 水平 y 不动`)
    assert.equal(vertical[i]!.x, o.x, `#${i} 垂直 x 不动`)
    assert.equal(vertical[i]!.y, f(384 - o.y), `#${i} 垂直 y`)
    assert.equal(both[i]!.x, f(512 - o.x))
    assert.equal(both[i]!.y, f(384 - o.y))
    if (o.kind !== 'slider') return
    sliders++
    o.controlPoints.forEach((c, k) => {
      assert.equal(sliderOf(horizontal[i]!).controlPoints[k]!.position.x + 0, -c.position.x + 0)
      assert.equal(sliderOf(horizontal[i]!).controlPoints[k]!.position.y, c.position.y)
      assert.equal(sliderOf(vertical[i]!).controlPoints[k]!.position.x, c.position.x)
      assert.equal(sliderOf(vertical[i]!).controlPoints[k]!.position.y + 0, -c.position.y + 0)
      assert.equal(sliderOf(both[i]!).controlPoints[k]!.position.x + 0, -c.position.x + 0)
      assert.equal(sliderOf(both[i]!).controlPoints[k]!.position.y + 0, -c.position.y + 0)
    })
  })
  assert.ok(sliders > 0, '前提：夹具里有滑条')
  assert.equal(JSON.stringify(beatmap.hitObjects), before, '入参不变')
})

test('MR（osu）：不带设置时默认是水平（Bindable<MirrorType> 没给默认，取枚举的 0 值）；只在 osu 生效', () => {
  const beatmap = loadRaw('src/difficulty/osu/fixtures/diffcalc-test.osu')
  const out = applyModsToHitObjects('osu', beatmap.hitObjects, ['MR'])
  assert.equal(out[0]!.x, f(512 - beatmap.hitObjects[0]!.x))
  assert.equal(out[0]!.y, beatmap.hitObjects[0]!.y)
  for (const mode of ['taiko', 'catch', 'mania'] as const) assert.equal(applyModsToHitObjects(mode, beatmap.hitObjects, ['MR']), beatmap.hitObjects, `${mode} 的位置不在这一步镜像`)
})

test('MR 两次等于没有镜像（水平两次回到原位置）；HR 仍是垂直翻转，与 MR 共用同一对反射函数', () => {
  const beatmap = loadRaw('src/difficulty/osu/fixtures/diffcalc-test.osu')
  const once = applyModsToHitObjects('osu', beatmap.hitObjects, ['MR'])
  const twice = applyModsToHitObjects('osu', once, ['MR'])
  twice.forEach((o, i) => assert.ok(Math.abs(o.x - beatmap.hitObjects[i]!.x) <= 1e-4, `#${i}`))
  const hr = applyModsToHitObjects('osu', beatmap.hitObjects, ['HR'])
  const mrVertical = applyModsToHitObjects('osu', beatmap.hitObjects, ['MR'], withSelectedModSetting('osu', {}, 'MR', 'reflection', 'vertical'))
  assert.deepEqual(hr, mrVertical)
})
