// 22f 段 B：osu 的 RD 在 `OsuRuleset.loadBeatmap`（`ModeRuleset` 接缝）上的行为，对照官方实跑 oracle。
//
// 官方相位（WorkingBeatmap.cs:345-349）：RD 是 `IApplicableToBeatmap`，排在 PostProcess（堆叠）之后，所以它吃的是堆叠之后的物件，
// 堆叠高度不重算（官方不重算）；渲染器读到的位置是 `x + stackHeight × scale × −6.4`（`StackedPosition`）。
// 期望值全部来自 `src/mods/fixtures/oracle-22f/playable-osu.json` 的 RD 作业里每个物件的 `stackedX/stackedY`（含 `ow-rd-stack.osu` 这份带堆叠的夹具），
// 测试里不抄任何一个数值。容差与 `osuRandom.test.mts` 同一口径（3e-3 osu!px，原因见那个文件头）。
//
// 同一份谱面不开 RD 时 `circleStates` 保持原位（RD 不是默认开启的副作用）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { deserializeSelectedModSettings } from '../../mods/modSettings.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-osu.json', import.meta.url)
const TOLERANCE = 3e-3

interface OracleObject {
  readonly type: 'HitCircle' | 'Slider' | 'Spinner'
  readonly stackedX: number
  readonly stackedY: number
  readonly repeatCount?: number
  readonly nested?: readonly { readonly type: string; readonly stackedX: number; readonly stackedY: number }[]
}
interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly objects: readonly OracleObject[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: OracleJob[] }).jobs
const acronyms = (job: OracleJob): string[] => job.mods.map((m) => m.acronym)
const randomJobs = jobs.filter((j) => acronyms(j).includes('RD'))

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

/** 与 `Gameplay.svelte` 一致：先 `applyModsToBeatmap` 烤出可玩谱面，再把烤前的难度作为 `rawDifficulty`，mod 设置原样交给 `loadBeatmap`。 */
function loaded(job: OracleJob): OsuRuleset {
  const raw = loadRaw(job.fixture)
  const modSettings = deserializeSelectedModSettings('osu', Object.fromEntries(job.mods.map((m) => [m.acronym, m.settings])))
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(applyModsToBeatmap(raw, acronyms(job), modSettings), { mods: acronyms(job), rawDifficulty: raw.difficulty, modSettings })
  return ruleset
}

test('oracle 里有 RD 作业：带堆叠的与不带堆叠的夹具都有，且含 HR+RD', () => {
  assert.ok(randomJobs.length >= 8)
  assert.ok(randomJobs.some((j) => j.fixture.endsWith('ow-rd-stack.osu')))
  assert.ok(randomJobs.some((j) => acronyms(j).join('+') === 'HR+RD'))
})

for (const job of randomJobs) {
  const rd = job.mods.find((m) => m.acronym === 'RD')!.settings
  test(`RD（osu）${job.fixture.split('/').pop()} seed=${String(rd['seed'])} 锐度=${String(rd['angle_sharpness'])}${acronyms(job).length > 1 ? ' +HR' : ''}：渲染读到的圆圈与滑条头位置等于官方 StackedPosition`, () => {
    const ruleset = loaded(job)
    const expected = job.objects.filter((o) => o.type !== 'Spinner')
    assert.equal(ruleset.circleStates.length, expected.length)
    expected.forEach((o, i) => {
      const c = ruleset.circleStates[i]!
      assert.ok(Math.abs(c.x - o.stackedX) <= TOLERANCE, `#${i} x ours=${c.x} oracle=${o.stackedX}`)
      assert.ok(Math.abs(c.y - o.stackedY) <= TOLERANCE, `#${i} y ours=${c.y} oracle=${o.stackedY}`)
    })
  })
}

test('RD：滑条路径跟着滑条一起搬——单段滑条的路径终点等于官方尾圈的 StackedPosition（本仓的滑条路径全程 double，官方是 float，容差放到 1e-2）', () => {
  let checked = 0
  for (const job of randomJobs) {
    const ruleset = loaded(job)
    const sliders = job.objects.filter((o) => o.type === 'Slider')
    assert.equal(ruleset.sliderStates.length, sliders.length)
    sliders.forEach((o, k) => {
      if (o.repeatCount !== 0) return
      const tail = o.nested!.find((n) => n.type === 'SliderTailCircle')!
      const end = ruleset.sliderStates[k]!.pathPoints.at(-1)!
      assert.ok(Math.abs(end.x - tail.stackedX) <= 1e-2 && Math.abs(end.y - tail.stackedY) <= 1e-2, `${job.fixture} 滑条 ${k} 终点 ours=(${end.x},${end.y}) oracle=(${tail.stackedX},${tail.stackedY})`)
      checked++
    })
  }
  assert.ok(checked >= 20, `前提：核过的单段滑条不少（实际 ${checked}）`)
})

test('不开 RD：位置不动（同一份谱面、同一个入口）', () => {
  const raw = loadRaw('src/mods/fixtures/oracle-22f/ow-rd-stack.osu')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(raw, { mods: [], rawDifficulty: raw.difficulty })
  const pre = jobs.find((j) => j.fixture.endsWith('ow-rd-stack.osu') && j.mods.length === 0)!
  pre.objects.filter((o) => o.type !== 'Spinner').forEach((o, i) => {
    assert.ok(Math.abs(ruleset.circleStates[i]!.x - o.stackedX) <= 1e-4, `#${i} x`)
    assert.ok(Math.abs(ruleset.circleStates[i]!.y - o.stackedY) <= 1e-4, `#${i} y`)
  })
})

test('RD 不改连击信息：颜色序号与连击内序号逐个与不开 RD 时相同（连击信息按物件顺序算，RD 换了物件引用也不丢）', () => {
  const job = randomJobs.find((j) => j.fixture.endsWith('diffcalc-test.osu'))!
  const withRd = loaded(job)
  const raw = loadRaw(job.fixture)
  const plain = new OsuRuleset()
  plain.loadBeatmap(raw, { mods: [], rawDifficulty: raw.difficulty })
  assert.equal(withRd.circleStates.length, plain.circleStates.length)
  assert.ok(plain.circleStates.some((c) => c.comboIndex > 0), '前提：夹具里有换色')
  plain.circleStates.forEach((c, i) => {
    assert.equal(withRd.circleStates[i]!.comboIndex, c.comboIndex, `#${i} comboIndex`)
    assert.equal(withRd.circleStates[i]!.indexInCurrentCombo, c.indexInCurrentCombo, `#${i} indexInCurrentCombo`)
    assert.equal(withRd.circleStates[i]!.newCombo, c.newCombo, `#${i} newCombo`)
  })
})

test('同一个种子两次载入结果相同；没有给种子时退到固定的回退种子（难度路径、预览用，游玩路径开局前会写入种子）', () => {
  const job = randomJobs.find((j) => j.fixture.endsWith('diffcalc-test.osu'))!
  const a = loaded(job)
  const b = loaded(job)
  assert.deepEqual(a.circleStates.map((c) => [c.x, c.y]), b.circleStates.map((c) => [c.x, c.y]))
  const raw = loadRaw(job.fixture)
  const unseeded = new OsuRuleset()
  unseeded.loadBeatmap(raw, { mods: ['RD'], rawDifficulty: raw.difficulty })
  const zero = new OsuRuleset()
  zero.loadBeatmap(raw, { mods: ['RD'], rawDifficulty: raw.difficulty, modSettings: deserializeSelectedModSettings('osu', { RD: { seed: 0 } }) })
  assert.deepEqual(unseeded.circleStates.map((c) => [c.x, c.y]), zero.circleStates.map((c) => [c.x, c.y]))
})
