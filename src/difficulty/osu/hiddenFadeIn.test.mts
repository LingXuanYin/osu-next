// 22h-3b 第二段：HD 下逐物件 `TimeFadeIn`（官方 `OsuModHidden.ApplyToBeatmap`，`OsuModHidden.cs:35-51`）。
//
// 官方语义（`pinned-b11b274d`，`git show` 只读核对）：
//   - 开 HD 时，每个非滑条的 `OsuHitObject` 的 `TimeFadeIn = TimePreempt * 0.4`；滑条保持默认
//     `400 * min(1, TP / PREEMPT_MIN)`（`OsuModHidden.cs:44-46`，注释「Sliders retain their default TimeFadeIn to match Stable」）。
//   - `OsuDifficultyHitObject.OpacityAt`（`OsuDifficultyHitObject.cs:146-175`）：淡入时长用**未调整**的
//     `400 * min(1, TP / PREEMPT_MIN)`（`:159`）；hidden 分支的淡出起点读 `BaseObject.TimeFadeIn`（`:164`），即调整后的值。
//
// 期望值来源：
//   - 手算：AR 8.3 → `TimePreempt = 704`（`(int)` 截断，官方导出读数 `timePreempt: 704`）；圆圈 HD 下 `TimeFadeIn = 281.6`，
//     滑条 400（官方导出读数 `timeFadeIn`）。淡出起点 = S − TP + TimeFadeIn，淡出时长 = 0.3·TP = 211.2。
//   - 分量值（`flashlightRating`、`readingRating`）取自官方 oracle 工具的 `diagnose-osu`（`tools/ref/diffcalc-oracle/Diagnose.cs`）
//     对 `diffcalc-test.osu` 的读数，容差 1e-8 / 1e-9（比 oracle.test.mts 的 1e-5 紧：本仓已知的滑条 float32 噪声约 1e-9 量级，见 22h-3b 报告）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { applyModsToBeatmapForRuleset } from '../../mods/applyModsToBeatmap.ts'
import { calculateOsuDifficulty, calculateOsuDifficultyTimed } from './calculator.ts'
import { buildOsuBeatmapModel } from './objectModel.ts'
import { buildOsuDifficultyHitObjects } from './preprocessing.ts'

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

const TIME_PREEMPT = 704
const CIRCLE_HD_TIME_FADE_IN = 281.6 // 704 * 0.4
const DEFAULT_TIME_FADE_IN = 400 // 400 * min(1, 704 / 450)
const FADE_OUT_DURATION = 211.2 // 704 * 0.3

function modelFor(hidden: boolean | undefined) {
  const baked = applyModsToBeatmapForRuleset('osu', loadFixture('diffcalc-test'), hidden ? ['HD'] : [])
  return buildOsuBeatmapModel(baked, hidden === undefined ? undefined : { hidden })
}

function difficultyObjects(hidden: boolean) {
  const model = modelFor(hidden)
  return buildOsuDifficultyHitObjects(model.objects, 1, model.hitWindows.great, model.preemptMs, model.timeFadeInMs, model.radius)
}

test('HD 下物件模型：非滑条（圆圈、转盘）TimeFadeIn = 0.4·TP，滑条保持默认（OsuModHidden.cs:44-46）', () => {
  const model = modelFor(true)
  assert.equal(model.preemptMs, TIME_PREEMPT, '前提：diffcalc-test（AR 8.3）的 TimePreempt 为 704')
  assert.equal(model.timeFadeInMs, DEFAULT_TIME_FADE_IN, '谱面级的默认 TimeFadeIn 不随 HD 变')

  const kinds = { circle: 0, slider: 0, spinner: 0 }
  for (const o of model.objects) {
    kinds[o.kind]++
    assert.equal(o.timeFadeIn, o.kind === 'slider' ? DEFAULT_TIME_FADE_IN : CIRCLE_HD_TIME_FADE_IN, `${o.kind} @${o.startTime}`)
  }
  assert.ok(kinds.circle > 0 && kinds.slider > 0 && kinds.spinner > 0, `前提：夹具里三种物件都有（${JSON.stringify(kinds)}）`)
})

test('没有 HD 时每个物件的 TimeFadeIn 都是默认值（不传选项、hidden:false 一样）', () => {
  for (const model of [modelFor(undefined), modelFor(false)]) {
    for (const o of model.objects) assert.equal(o.timeFadeIn, DEFAULT_TIME_FADE_IN, `${o.kind} @${o.startTime}`)
  }
})

test('OpacityAt hidden 分支的淡出起点读调整后的逐物件 TimeFadeIn（OsuDifficultyHitObject.cs:164）', () => {
  const circle = difficultyObjects(true)[5]
  assert.equal(circle.baseObject.kind, 'circle')
  assert.equal(circle.baseObject.startTime, 3750)

  // 淡出起点 = 3750 − 704 + 281.6 = 3327.6；t = 3500 在淡出区间内。
  assert.ok(Math.abs(circle.opacityAt(3500, true) - (1 - (3500 - 3327.6) / FADE_OUT_DURATION)) < 1e-12, `actual=${circle.opacityAt(3500, true)}`)

  // reading.ts:150 / ReadingEvaluator.cs:137 判的是 `opacityAt(上一个物件的起点, true) === 0`：
  // 离圆圈 150 ms 的时刻，官方（0.4·TP）已经全透明 = 0；用默认 400 算则还有 1 − (3600 − 3446) / 211.2 ≈ 0.27。
  assert.equal(circle.opacityAt(3750 - 150, true), 0)
})

test('OpacityAt 的淡入时长是未调整的 400·min(1, TP/450)，不随 HD 变（OsuDifficultyHitObject.cs:159）', () => {
  // t = 3200：淡入进度 (3200 − (3750 − 704)) / 400 = 0.385；若误用调整后的 281.6 则是 0.5469。
  const expectedFadeIn = (3200 - (3750 - TIME_PREEMPT)) / DEFAULT_TIME_FADE_IN
  for (const hidden of [false, true]) {
    const circle = difficultyObjects(hidden)[5]
    assert.ok(Math.abs(circle.opacityAt(3200, false) - expectedFadeIn) < 1e-12, `hidden=${hidden}, hidden 参数 false`)
  }
  // hidden 参数为 true 时，t=3200 还没到淡出起点 3327.6，取到的仍是淡入进度。
  assert.ok(Math.abs(difficultyObjects(true)[5].opacityAt(3200, true) - expectedFadeIn) < 1e-12)
})

test('滑条作为当前物件：HD 下淡出起点仍用默认 TimeFadeIn（滑条不被调整）', () => {
  const slider = difficultyObjects(true).find((o) => o.baseObject.kind === 'slider')!
  const t = slider.baseObject.startTime - 200
  // 淡出起点 = S − 704 + 400 = S − 304；t = S − 200 → 1 − 104 / 211.2。
  assert.ok(Math.abs(slider.opacityAt(t, true) - (1 - 104 / FADE_OUT_DURATION)) < 1e-12, `actual=${slider.opacityAt(t, true)}`)
})

test('diffcalc-test 的分量对官方 diagnose-osu 读数：HD+FL 的 flashlightRating、HD 的 readingRating、单独 FL 不受 HD 调整影响', async () => {
  const beatmap = loadFixture('diffcalc-test')

  const hdFl = await calculateOsuDifficulty(beatmap, ['HD', 'FL'])
  assert.ok(Math.abs(hdFl.flashlightRating - 1.2990384968266473) < 1e-8, `HD+FL flashlightRating=${hdFl.flashlightRating}`)
  assert.ok(Math.abs(hdFl.starRating - 6.9183535448956235) < 1e-8, `HD+FL starRating=${hdFl.starRating}`)

  const hd = await calculateOsuDifficulty(beatmap, ['HD'])
  assert.ok(Math.abs(hd.readingRating - 2.2105684615868535) < 1e-9, `HD readingRating=${hd.readingRating}`)

  const fl = await calculateOsuDifficulty(beatmap, ['FL'])
  assert.ok(Math.abs(fl.flashlightRating - 0.9981467229794527) < 1e-8, `FL flashlightRating=${fl.flashlightRating}`)
})

test('逐时刻星级收敛到总星级：HD+FL 同样成立（CalculateTimed 与整谱两个调用点都按 HD 建模型）', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const timed = calculateOsuDifficultyTimed(beatmap, ['HD', 'FL'])
  const total = await calculateOsuDifficulty(beatmap, ['HD', 'FL'])
  assert.deepEqual(timed[timed.length - 1].attributes, total)
})
