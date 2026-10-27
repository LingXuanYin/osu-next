// 18f 号票（D242）：taiko 滚动速度对 SV 线性——端到端（钩子读数）。
//
// 官方公式（本 spec 的期望值全部由它从夹具写下的 SV 与拍长算出，不写结果数）：
//   屏上位置 = (time − currentTime) / timeRange × Multiplier × scrollLength   （OverlappingScrollAlgorithm.cs:36-37，taiko 恒用它）
//   Multiplier = SliderMultiplier × ScrollSpeed × BaseBeatLength / TimingPoint.BeatLength   （MultiplierControlPoint.cs:24；taiko 的 BaseBeatLength = 1000）
//   ScrollSpeed = 绿线的 speedMultiplier（LegacyBeatmapDecoder.cs:493,558），夹在 [0.01, 10]（EffectControlPoint.cs:22-26）
//
// 两个用例：
//   A. 22h 夹具（buildFixtureTaiko22hOsz，SV 1 / 0.5 / 2）：ruleset 里三个物件的滚速比值 = 官方公式的比值（0.5 / 1 / 2）。
//   B. 同一时刻的屏上 x：buildFixtureTaiko22hOsz 的三个物件相隔 19 s，渲染器的在场窗口（[出现时刻, 时刻 + 360 ms]）
//      不可能让三者同时在场，所以 B 用一份时间压缩的夹具（仍用同一个导出的 buildOsz 组装，纯 ASCII）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { importOszAndStart, pauseOnce, saveJson, seekPaused } from './helpers/catch19f-page'
import { buildFixtureTaiko22hOsz, buildOsz, readTaikoScrollSpeeds, readVisibility, SEEK_TOL_MS, TAIKO22H, type TaikoVisibilitySnapshot } from './helpers/visibility22h'

/** 两份夹具共用的 SliderMultiplier 与红线拍长（与 buildFixtureTaiko22hOsz 一致）。 */
const SLIDER_MULTIPLIER = 1.4
const RED_BEAT_LENGTH = 500

/** 官方 `MultiplierControlPoint.Multiplier`，BaseBeatLength 取 taiko 默认 1000。scrollSpeed 为夹具里的 SV（都在 [0.01, 10] 内，不需要夹紧）。 */
function officialMultiplier(scrollSpeed: number, beatLength: number): number {
  return (SLIDER_MULTIPLIER * scrollSpeed * 1000) / beatLength
}

/**
 * 用例 B 的夹具。三个 SV 段紧挨着，三个物件落在一个 ~200 ms 的窗口里。
 * 出现窗口：物件第一次在场的时刻 = `S − (timeRange/Multiplier)·(1 + 余量/轨道宽)`（`taikoPreempt.ts`）。
 * 18h（D258）：`Multiplier` 是官方的绝对值（不再对第一个物件归一化）。本 spec 的 ratio 断言（`base` 取基准物件）只是比值，在 18h 之后仍成立；
 * 绝对值（首物件屏上速度 = Multiplier × 轨道宽 / timeRange）由 `TaikoPlayfieldRenderer.scale.test.mts` 与 18h 的端到端 spec 管。
 * 按绝对 Multiplier：SV 0.5 的物件 preempt = 2T，SV 1 的 = T，SV 2 的 = T/2（18h 之前，base 是慢物件，三者分别是 T、T/2、T/4，已废止）。
 * timeRange T 由画布宽高决定：`computeTaikoTimeRangeMs` 把宽高比夹在 [5/4, 16/9]，T ∈ [3143, 4952] ms（layout.ts:15-18,60-66）。
 * 读数时刻 t* = 9900：最晚出现的是 SV 2 的物件（基准物件之后），它的出现时刻 = 10200 − (T/2)(1 + 余量/轨道宽)；
 * 三个物件里出现最晚的那个必须在 t* 已在场。T ≤ 4952 时，该时刻 ≤ 10200 − T/2 ≈ 7724，早于 9900，所以三者在 9900 都在场；
 * 用例内的「应在场」断言会把不成立的情况报出来。
 * 三个物件的屏上 x 都在判定线右侧（Δt > 0）。
 */
const FX = {
  slowMs: 10000, // 慢物件，SV 0.5（段 9000 起）
  baseMs: 10100, // 基准物件，SV 1（段 10050 起）
  fastMs: 10200, // 快物件，SV 2（段 10150 起）
  tailMs: 13000, // 垫场，SV 2，防止 isComplete() 提前变真
  slowSectionMs: 9000,
  baseSectionMs: 10050,
  fastSectionMs: 10150,
  readAtMs: 9900, // t* = slowMs − 100
  audioMs: 16000,
} as const

function buildFixture18fScroll(beatmapSetId: number): Buffer {
  const hit = (t: number): string => `256,192,${t},1,0,0:0:0:0:`
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:18f Scroll
TitleUnicode:18f Scroll
Artist:18f
ArtistUnicode:18f
Creator:18f
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${SLIDER_MULTIPLIER}
SliderTickRate:1

[TimingPoints]
0,${RED_BEAT_LENGTH},4,1,0,100,1,0
${FX.slowSectionMs},${-100 / 0.5},4,1,0,100,0,0
${FX.baseSectionMs},${-100 / 1},4,1,0,100,0,0
${FX.fastSectionMs},${-100 / 2},4,1,0,100,0,0

[HitObjects]
${[FX.slowMs, FX.baseMs, FX.fastMs, FX.tailMs].map(hit).join('\n')}
`
  return buildOsz('fixture-18f-scroll', text, FX.audioMs)
}

/** 暂停态 seek 到 `tMs` 并读钩子；落点与请求相差超过 SEEK_TOL_MS 时重试（最多 3 次，同 22h 的 readPresenceAt）。 */
async function readSnapshotAt(page: Page, tMs: number): Promise<TaikoVisibilitySnapshot> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await seekPaused(page, tMs)
    const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
    expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
    if (Math.abs(snap!.trackTimeMs - tMs) <= SEEK_TOL_MS) return snap!
  }
  throw new Error(`seek 到 ${tMs} ms 三次都没有落到渲染里（钩子回报的 trackTimeMs 一直不在 ±${SEEK_TOL_MS} ms 内）`)
}

test('18f 用例 A：22h 夹具三段 SV（1 / 0.5 / 2）在 ruleset 里的滚速比值 = 官方公式的比值（0.5 / 1 / 2）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureTaiko22hOsz(-18100), 'fixture-18f-ratio')
  await pauseOnce(page)
  const speeds = await readTaikoScrollSpeeds(page)
  const c = TAIKO22H
  const byTime = (t: number): number => {
    const e = speeds.find((o) => o.time === t)
    expect(e, `ruleset 里应有 time=${t} 的物件`).toBeDefined()
    return e!.scrollPxPerMs
  }
  const base = byTime(c.baseMs)
  const ratioSlow = byTime(c.slowMs) / base
  const ratioFast = byTime(c.fastMs) / base
  // 前提：夹具的 SV 真的生效（否则比值是 1，下面的断言会假绿）。
  expect(ratioSlow, 'SV 0.5 的物件 s/base 应 < 1').toBeLessThan(1)
  expect(ratioFast, 'SV 2 的物件 s/base 应 > 1').toBeGreaterThan(1)

  const officialSlow = officialMultiplier(c.slowSv, RED_BEAT_LENGTH) / officialMultiplier(1, RED_BEAT_LENGTH)
  const officialFast = officialMultiplier(c.fastSv, RED_BEAT_LENGTH) / officialMultiplier(1, RED_BEAT_LENGTH)
  expect(ratioSlow, `SV ${c.slowSv} 的滚速比应等于官方公式的 ${officialSlow}（平方律会得到 ${c.slowSv * c.slowSv}）`).toBeCloseTo(officialSlow, 9)
  expect(ratioFast, `SV ${c.fastSv} 的滚速比应等于官方公式的 ${officialFast}（平方律会得到 ${c.fastSv * c.fastSv}）`).toBeCloseTo(officialFast, 9)

  await saveJson(testInfo, '18f-ratio-a.json', { base, ratioSlow, ratioFast, officialSlow, officialFast })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('18f 用例 B：同一时刻三个物件的屏上 x 与「判定线 x + (物件时刻 − 当前时刻) × 滚速 × 屏幕缩放」一致（官方线性公式）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixture18fScroll(-18200), 'fixture-18f-scroll')
  await pauseOnce(page)

  // ruleset 的比值也要对（前提自检：三段 SV 生效，base 取第一个物件即慢物件）。
  const speeds = await readTaikoScrollSpeeds(page)
  const sOf = (t: number): number => {
    const e = speeds.find((o) => o.time === t)
    expect(e, `ruleset 里应有 time=${t} 的物件`).toBeDefined()
    return e!.scrollPxPerMs
  }
  expect(sOf(FX.baseMs) / sOf(FX.slowMs), '基准 SV 1 对慢物件 SV 0.5 的 s 比').toBeCloseTo(2, 9)
  expect(sOf(FX.fastMs) / sOf(FX.slowMs), '快物件 SV 2 对慢物件 SV 0.5 的 s 比').toBeCloseTo(4, 9)

  // 同一时刻：一次 seek，一次钩子读数，三个物件的 x 都来自这一帧。
  const snap = await readSnapshotAt(page, FX.readAtMs)
  const tr = snap.trackTimeMs
  const hit = snap.hitTargetX
  const reading = (t: number): { x: number; dt: number } => {
    const o = snap.objects.find((e) => e.time === t)
    expect(o, `time=${t} 的物件应在场（渲染器的出现窗口：[出现时刻, 时刻 + 360 ms]）；当前读数时刻 ${tr} ms`).toBeDefined()
    return { x: o!.x, dt: t - tr }
  }
  const slow = reading(FX.slowMs)
  const base = reading(FX.baseMs)
  const fast = reading(FX.fastMs)
  // 三个物件都在判定线右侧，且都没到判定线。
  for (const [label, r] of [
    ['慢物件', slow],
    ['基准物件', base],
    ['快物件', fast],
  ] as const) {
    expect(r.dt, `${label} 的 Δt 应为正`).toBeGreaterThan(0)
    expect(r.x, `${label} 应在判定线右侧`).toBeGreaterThan(hit)
  }

  // 屏幕缩放：在这一帧用基准物件（SV 1，官方 Multiplier = officialMultiplier(1, 500)）标定；其余两个物件由官方公式预测 x。
  const officialOf = (sv: number): number => officialMultiplier(sv, RED_BEAT_LENGTH)
  const scale = (base.x - hit) / (base.dt * officialOf(1))
  const rec: Record<string, unknown> = { trackTimeMs: tr, hitTargetX: hit, scale, slow, base, fast }
  for (const [label, r, sv] of [
    ['慢物件 SV 0.5', slow, 0.5],
    ['快物件 SV 2', fast, 2],
  ] as const) {
    const predicted = hit + r.dt * officialOf(sv) * scale
    const tol = 1e-6 * Math.max(1, Math.abs(r.x - hit))
    expect(Math.abs(r.x - predicted), `${label}：x=${r.x}，官方线性公式预测 ${predicted}（平方律会偏离 ${((r.x - hit) / (predicted - hit)).toFixed(3)} 倍）`).toBeLessThanOrEqual(tol)
  }

  await saveJson(testInfo, '18f-readings-b.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
