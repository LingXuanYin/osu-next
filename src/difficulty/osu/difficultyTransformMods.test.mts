// 22f 段 B：osu 难度计算路径上的 DA / MR / RD（`calculator.ts` 的 `buildOsuModelForMods` 与 `calculateOsuDifficulty`）。
//
// 官方 `DifficultyCalculator.Calculate` 经 `GetPlayableBeatmap(ruleset, mods)`：DA、MR 与 RD 都在那一步施加（`WorkingBeatmap.cs:277-352`），
// RD 排在堆叠之后（`:345-349`）。期望值：
//   - 位置：`src/mods/fixtures/oracle-22f/playable-osu.json` 里官方实跑的 `stackedX/Y`；
//   - DA 的半径与 preempt：同一个 oracle 作业里的 `radius`、`timePreempt`；
//   - 星级：DA 设的 AR 等于直接把谱面的 AR 改成同一个值、不开任何 mod 算出的星级（两条路径无共用代码，是独立构造）。
// RD 的种子没写入时用固定回退种子（官方每次算都取新随机种子，显示值会随算而变，这里不照搬），所以同一份谱面同一组设置的星级可重复。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { deserializeSelectedModSettings, withSelectedModSetting, type SelectedModSettings } from '../../mods/modSettings.ts'
import { buildOsuModelForMods, calculateOsuDifficulty } from './calculator.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const ORACLE = new URL('../../mods/fixtures/oracle-22f/playable-osu.json', import.meta.url)
const POSITION_TOLERANCE = 3e-3

interface OracleJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, unknown> }[]
  readonly objects: readonly { readonly stackedX: number; readonly stackedY: number; readonly radius: number; readonly timePreempt: number }[]
}

const jobs = (JSON.parse(readFileSync(fileURLToPath(ORACLE), 'utf8')) as { jobs: OracleJob[] }).jobs
const acronyms = (job: OracleJob): string[] => job.mods.map((m) => m.acronym)

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

function settingsOf(job: OracleJob): SelectedModSettings {
  const reflection: Record<string, number> = { Horizontal: 0, Vertical: 1, Both: 2 }
  return deserializeSelectedModSettings(
    'osu',
    Object.fromEntries(job.mods.map((m) => [m.acronym, Object.fromEntries(Object.entries(m.settings).map(([k, v]) => [k, k === 'reflection' ? reflection[String(v)] : v]))])),
  )
}

for (const kind of ['RD', 'MR'] as const) {
  for (const job of jobs.filter((j) => acronyms(j).includes(kind))) {
    const label = `${job.fixture.split('/').pop()} ${JSON.stringify(job.mods.map((m) => [m.acronym, m.settings]))}`
    test(`难度模型（${kind}）${label}：堆叠后的物件位置等于官方 StackedPosition`, () => {
      const model = buildOsuModelForMods(loadRaw(job.fixture), acronyms(job), settingsOf(job))
      assert.equal(model.objects.length, job.objects.length)
      job.objects.forEach((o, i) => {
        const p = model.objects[i]!.stackedPosition
        assert.ok(Math.abs(p.x - o.stackedX) <= POSITION_TOLERANCE, `#${i} x ours=${p.x} oracle=${o.stackedX}`)
        assert.ok(Math.abs(p.y - o.stackedY) <= POSITION_TOLERANCE, `#${i} y ours=${p.y} oracle=${o.stackedY}`)
      })
    })
  }
}

for (const job of jobs.filter((j) => acronyms(j).join('+') === 'DA')) {
  test(`难度模型（DA）${JSON.stringify(job.mods[0]!.settings)}：半径与 preempt 等于官方施加之后的`, () => {
    const model = buildOsuModelForMods(loadRaw(job.fixture), ['DA'], settingsOf(job))
    assert.ok(Math.abs(model.radius - job.objects[0]!.radius) <= 1e-9, `半径 ours=${model.radius} oracle=${job.objects[0]!.radius}`)
    assert.equal(model.preemptMs, job.objects[0]!.timePreempt)
  })
}

test('星级：DA 设的 AR 与直接把谱面 AR 改成同一个值、不开 mod 算出的星级逐位相等；DA 不设任何项等于不开 DA', async () => {
  const raw = loadRaw('src/difficulty/osu/fixtures/diffcalc-test.osu')
  const edited: Beatmap = { ...raw, difficulty: { ...raw.difficulty, approachRate: 9.4, circleSize: 5.2 } }
  let s: SelectedModSettings = withSelectedModSetting('osu', {}, 'DA', 'approach_rate', 9.4)
  s = withSelectedModSetting('osu', s, 'DA', 'circle_size', 5.2)
  const viaDa = await calculateOsuDifficulty(raw, ['DA'], undefined, s)
  const viaEdit = await calculateOsuDifficulty(edited, [])
  assert.equal(viaDa.starRating, viaEdit.starRating)
  assert.notEqual(viaDa.starRating, (await calculateOsuDifficulty(raw, [])).starRating, '前提：这两项确实影响星级')
  assert.equal((await calculateOsuDifficulty(raw, ['DA'])).starRating, (await calculateOsuDifficulty(raw, [])).starRating)
})

test('星级：RD 同一个种子两次相同、不同种子不同；没写入种子时可重复（固定回退种子），并与不开 RD 不同', async () => {
  const raw = loadRaw('src/difficulty/osu/fixtures/diffcalc-test.osu')
  const seeded = (seed: number): SelectedModSettings => withSelectedModSetting('osu', {}, 'RD', 'seed', seed)
  const a = await calculateOsuDifficulty(raw, ['RD'], undefined, seeded(42))
  const b = await calculateOsuDifficulty(raw, ['RD'], undefined, seeded(42))
  const c = await calculateOsuDifficulty(raw, ['RD'], undefined, seeded(43))
  assert.equal(a.starRating, b.starRating)
  assert.notEqual(a.starRating, c.starRating)
  const none1 = await calculateOsuDifficulty(raw, ['RD'])
  const none2 = await calculateOsuDifficulty(raw, ['RD'], undefined, {})
  assert.equal(none1.starRating, none2.starRating)
  assert.notEqual(none1.starRating, (await calculateOsuDifficulty(raw, [])).starRating)
})
