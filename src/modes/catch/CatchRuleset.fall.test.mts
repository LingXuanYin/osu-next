// `CatchRuleset` 的下落模型（19h-a）：AR → `CatchFallModel` 经 `loadBeatmap` 到 `fallModelForRender`。
//
// 这条路径在浏览器里要靠 HR / EZ 端到端才能走通（新 spec `tests/19h-catch-fall-time.spec.ts`），这里在 Node 层先把「改后的 AR → 模型」钉死：
//   - HR、EZ 走 `applyModsToBeatmap`（`Gameplay.svelte:204` 同一个函数）烤进谱面，再 `loadBeatmap`（`:1098`），与产品同序；
//   - DA 在产品里还没有（D117 → 22f），官方 `CatchModDifficultyAdjust.cs:77-83` 只是直接写 `difficulty.ApproachRate`（扩展上限 11），
//     这里用同一个字段直接设 11，作为它的等价（19h Q7：DA 只在 Node 层验）；
//   - 官方次序：先所有 `IApplicableToDifficulty`，最后各物件 `ApplyDefaults` 读改后难度（`WorkingBeatmap.cs:298,307-315,328-332`），所以 T、P 都读改后的 AR。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { catchFallModel } from './catchFall.ts'

const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

function catchBeatmap(approachRate: string, firstObjectMs = 5000) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:${approachRate}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
256,192,${firstObjectMs},5,0,0:0:0:0:
256,192,${firstObjectMs + 1000},5,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

/** 与 `Gameplay.svelte:204,1098` 同序：先 `applyModsToBeatmap`，再 `loadBeatmap(baked, { mods, rawDifficulty })`。 */
function loadLikeGameplay(raw: ReturnType<typeof catchBeatmap>, mods: readonly string[]): CatchRuleset {
  const baked = applyModsToBeatmap(raw, mods)
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(baked, { mods, rawDifficulty: raw.difficulty })
  return ruleset
}

test('loadBeatmap 之前：模型是 AR 5 的初值（T = P = 1200）；之后换成谱面 AR 的模型，再次 loadBeatmap 会替换', () => {
  const ruleset = new CatchRuleset()
  assert.deepEqual(ruleset.fallModelForRender, catchFallModel(5))
  assert.equal(ruleset.fallModelForRender.timeRangeMs, 1200)
  ruleset.loadBeatmap(catchBeatmap('9'))
  assert.equal(ruleset.fallModelForRender.timeRangeMs, 600)
  ruleset.loadBeatmap(catchBeatmap('3'))
  assert.equal(ruleset.fallModelForRender.timeRangeMs, 1440)
})

test('AR 3 / 5 / 9 / 10 的谱面：loadBeatmap 之后 T、P、L 对得上表（官方 DifficultyRange(AR, 1800, 1200, 450)）；谱面文件写 AR 11 会被解析器夹成 10', () => {
  const rows: [string, number, number][] = [
    ['3', 1440, 1767.2727272727273],
    ['5', 1200, 1472.7272727272727],
    ['9', 600, 736.3636363636364],
    ['10', 450, 552.2727272727273],
    // 文件里的 AR 11 经解析器夹到 10；AR 11 只能由 DA 这类直接写字段的路径给出，见下面「DA 的等价」
    ['11', 450, 552.2727272727273],
  ]
  for (const [ar, t, l] of rows) {
    const ruleset = new CatchRuleset()
    ruleset.loadBeatmap(catchBeatmap(ar))
    const m = ruleset.fallModelForRender
    assert.equal(m.timeRangeMs, t, `AR ${ar} 的 T`)
    assert.equal(m.timePreemptMs, t, `AR ${ar} 的 P`)
    assert.ok(close(m.lifetimeLeadMs, l), `AR ${ar} 的 L`)
  }
})

test('HR：基础 AR 7 → 9.8000002，T = 479.9999713897705、P = 479、L = 589.0909（经 applyModsToBeatmap + loadBeatmap）', () => {
  const raw = catchBeatmap('7')
  const baked = applyModsToBeatmap(raw, ['HR'])
  assert.equal(raw.difficulty.approachRate, 7)
  assert.equal(baked.difficulty.approachRate, 9.800000190734863, 'HR 烤出的 AR（float32 的 7 × 1.4）')
  const ruleset = loadLikeGameplay(raw, ['HR'])
  const m = ruleset.fallModelForRender
  assert.equal(m.timeRangeMs, 479.9999713897705)
  assert.equal(m.timePreemptMs, 479)
  assert.ok(close(m.lifetimeLeadMs, 589.0908739783547))
  // 没开 HR 的同一张谱面：AR 7 → T = P = 900，与 HR 的不同（HR 真的改了下落时长）
  const plain = loadLikeGameplay(raw, [])
  assert.equal(plain.fallModelForRender.timeRangeMs, 900)
  assert.notEqual(plain.fallModelForRender.timeRangeMs, m.timeRangeMs)
})

test('HR 的 AR 封顶 10：基础 AR 9 → 10，T = P = 450', () => {
  const m = loadLikeGameplay(catchBeatmap('9'), ['HR']).fallModelForRender
  assert.equal(m.timeRangeMs, 450)
  assert.equal(m.timePreemptMs, 450)
})

test('EZ：基础 AR 7 → 3.5，T = P = 1380、L = 1693.6364', () => {
  const raw = catchBeatmap('7')
  assert.equal(applyModsToBeatmap(raw, ['EZ']).difficulty.approachRate, 3.5)
  const m = loadLikeGameplay(raw, ['EZ']).fallModelForRender
  assert.equal(m.timeRangeMs, 1380)
  assert.equal(m.timePreemptMs, 1380)
  assert.ok(close(m.lifetimeLeadMs, 1693.6363636363635))
})

test('DA 的等价：直接把 approachRate 设成 11（扩展上限）⇒ T = P = 300；官方 DA 就是这样写字段（CatchModDifficultyAdjust.cs:77-83）', () => {
  const raw = catchBeatmap('9')
  const da = { ...raw, difficulty: { ...raw.difficulty, approachRate: 11 } }
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(da)
  assert.equal(ruleset.fallModelForRender.timeRangeMs, 300)
  assert.equal(ruleset.fallModelForRender.timePreemptMs, 300)
  assert.ok(close(ruleset.fallModelForRender.lifetimeLeadMs, 368.1818181818182))
})

test('AR 读的是传给 loadBeatmap 的谱面（改后的），不是 rawDifficulty（生谱面）', () => {
  const raw = catchBeatmap('7')
  const baked = applyModsToBeatmap(raw, ['HR'])
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(baked, { mods: ['HR'], rawDifficulty: raw.difficulty })
  assert.equal(ruleset.fallModelForRender.timeRangeMs, catchFallModel(9.800000190734863).timeRangeMs)
  assert.notEqual(ruleset.fallModelForRender.timeRangeMs, catchFallModel(7).timeRangeMs)
})

test('DT / HT 不进模型：变速 mod 不烤进谱面，所以 T、P 与不开 mod 时逐位相同（22 号票验收面 2 的同类）', () => {
  const raw = catchBeatmap('9')
  for (const mods of [['DT'], ['HT'], ['NC'], ['DC']] as const) {
    const m = loadLikeGameplay(raw, mods).fallModelForRender
    assert.deepEqual(m, catchFallModel(9), `${mods.join('+')} 不应改变 T / P / L`)
  }
})

test('getRecommendedStartTimeMs 读 P（timePreemptMs，取整的那个量），行为与旧的 preemptMs 相同：min(0, 第一个物件 − P)', () => {
  const at = (ar: string, first: number, mods: readonly string[] = []): number => loadLikeGameplay(catchBeatmap(ar, first), mods).getRecommendedStartTimeMs()
  assert.equal(at('9', 5000), 0)
  assert.equal(at('9', 300), 300 - 600)
  assert.equal(at('3', 300), 300 - 1440)
  assert.equal(at('10', 300), 300 - 450)
  // HR 的 AR 9.8000002：P = 479（取整），不是 T = 479.99997
  assert.equal(at('7', 300, ['HR']), 300 - 479)
  // 没有物件时 0
  const empty = new CatchRuleset()
  assert.equal(empty.getRecommendedStartTimeMs(), 0)
})
