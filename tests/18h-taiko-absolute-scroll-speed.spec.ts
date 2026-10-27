// 18h（D258）：taiko 屏上滚速照官方 `Multiplier / timeRange`（绝对标度）——端到端。
//
// 票面第 1 条（先复现）与第 4 条（端到端）：
//   (a) 两张只差 BPM 的谱（120 与 240）：同一时刻屏上速度之比 = 2；
//   (b) 同一张谱，开 HR 与不开：屏上速度之比 = 1.4 × 4/3；
//   (c) 1280×720 下首物件的屏上速度 = Multiplier × 1040 / 4952（绝对值，拔线必须红）。
//
// 读数：`window.__owVisibility()` 里物件的屏上 x（`snap.objects[].x`，真实 Pixi 容器位置）。读数时刻与 x 在同一个钩子回调里取，
// 同一次 `seekPaused` 之后的一帧——两个物件（或同一物件两次）的 x 来自同一帧，不是两次独立 seek 的拼接。
//
// 容差（票面第 4 条「容差先用已知量校准再定」）：已知量 = 官方公式本身。容差在测量之前由两个误差源推出（`SPEED_TOL_PX_PER_MS`），
// 不由本次读数推出（那样会是同义反复）：像素量化 1 px / Δt，加上 seek 落点 v·2·SEEK_TOL_MS / Δt。
// 只要读数超出这个容差，本 spec 就红，不靠放宽容差过关。
//
// 拔线（端到端）：在 `18h-m0` 的副本里把 `TaikoPlayfieldRenderer.ts` 与 `taikoPreempt.ts` 换回 `git show HEAD:<path>`，
// 本 spec 的 (a)(b)(c) 必须全红——票面要求「修复前的副本上两个比值都是 1」。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { importOszAndStart, pauseOnce, saveJson, seekPaused } from './helpers/catch19f-page'
import { buildOsz, readVisibility, SEEK_TOL_MS, type TaikoVisibilitySnapshot } from './helpers/visibility22h'

/** 官方 `Multiplier = SM × SV × 1000 / 拍长`（`MultiplierControlPoint.cs:24`，BaseBeatLength = 1000）。 */
const officialMultiplier = (sliderMultiplier: number, sv: number, beatLength: number): number => (sliderMultiplier * sv * 1000) / beatLength

/** 1280×720 下官方 timeRange（`TaikoPlayfieldAdjustmentContainer.cs:62-90`，手写）与轨道宽（判定线 256 单位，`TaikoPlayfield.cs:32,95,57-58,138`）。 */
const W = 1280
const H = 720
const OFFICIAL_TIME_RANGE_MS = ((((Math.min(16 / 9, Math.max(5 / 4, W / H))) * 480 - 160) / 100) * 1000) / Math.fround(1.4)
const OFFICIAL_HIT_TARGET_X = ((H * (200 / 768)) * 256) / 200 // barHeight × 256/200（barHeight = H × 200/768，= 240 @ 720）
const OFFICIAL_TRACK_WIDTH = W - OFFICIAL_HIT_TARGET_X

/**
 * 自造谱面（纯 ASCII）：一张谱一个物件，`beatLength` 与 `sliderMultiplier` 决定官方 Multiplier，读数时刻 `t*` 之前的一段由同一个物件承载。
 * 三个谱面共用这一套：只差 BPM（a）、只差 HR（b，未完成，见下）、以及绝对值（c）。
 */
function buildSpeedFixture(beatmapSetId: number, options: { beatLength: number; sliderMultiplier: number }): Buffer {
  const hit = (t: number): string => `256,192,${t},1,0,0:0:0:0:`
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:18h Speed
TitleUnicode:18h Speed
Artist:18h
ArtistUnicode:18h
Creator:18h
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${options.sliderMultiplier}
SliderTickRate:1

[TimingPoints]
0,${options.beatLength},4,1,0,100,1,0

[HitObjects]
${[hit(9000), hit(9100), hit(9200), hit(16000)].join('\n')}
`
  return buildOsz(`fixture-18h-${beatmapSetId}`, text, 17000)
}

/**
 * 同一时刻读屏上 x：一次 `seekPaused`（落点在 ±SEEK_TOL_MS 内才算数），钩子读数与 x 在同一个回调里取——两个物件的 x 来自同一帧。
 * 返回 `{ trackTimeMs, hitTargetX, x: Map<time, x> }`。
 */
async function readXsAt(page: Page, tMs: number, times: readonly number[]): Promise<{ trackTimeMs: number; hitTargetX: number; xs: Map<number, number> }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await seekPaused(page, tMs)
    const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
    expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
    if (Math.abs(snap!.trackTimeMs - tMs) > SEEK_TOL_MS) continue
    const xs = new Map<number, number>()
    for (const t of times) {
      const o = snap!.objects.find((e) => e.time === t)
      if (o) xs.set(t, o.x)
    }
    return { trackTimeMs: snap!.trackTimeMs, hitTargetX: snap!.hitTargetX, xs }
  }
  throw new Error(`seek 到 ${tMs} ms 三次都没有落到渲染里（钩子回报的 trackTimeMs 一直不在 ±${SEEK_TOL_MS} ms 内）`)
}

/**
 * 屏上速度（px/ms）：同一物件在 `t1` 与 `t2` 两帧的 x 之差 / Δt。两帧各自是一次 seek + 一次钩子读数。
 */
async function measuredSpeed(page: Page, objectTimeMs: number, t1: number, t2: number): Promise<{ speed: number; dx: number; dt: number }> {
  const a = await readXsAt(page, t1, [objectTimeMs])
  const b = await readXsAt(page, t2, [objectTimeMs])
  const xa = a.xs.get(objectTimeMs)
  const xb = b.xs.get(objectTimeMs)
  expect(xa, `t=${t1} 时物件 ${objectTimeMs} 应在场`).toBeDefined()
  expect(xb, `t=${t2} 时物件 ${objectTimeMs} 应在场`).toBeDefined()
  const dt = b.trackTimeMs - a.trackTimeMs
  const dx = xa! - xb!
  return { speed: dx / dt, dx, dt }
}

/**
 * 速度容差（px/ms），在测量之前由两个误差源推出，不由本次读数推出（那样会是同义反复）：
 *   (1) 像素量化：x 以 CSS 像素读，速度误差 ≈ 1 px / Δt；
 *   (2) seek 落点：两次读数各有 ≤ SEEK_TOL_MS 的时间误差，速度误差 ≈ v × 2·SEEK_TOL_MS / Δt。
 * 两项相加，取较短的 Δt（200 ms）——它给出最大的误差，因此是保守的。v 取 1280×720 下 Multiplier 2.8 的官方速度（测量的物件）。
 */
const CALIBRATION_DT_MS = 200
const OFFICIAL_SPEED_FOR_TOL = (officialMultiplier(1.4, 1, 500) * OFFICIAL_TRACK_WIDTH) / OFFICIAL_TIME_RANGE_MS
const SPEED_TOL_PX_PER_MS = 1 / CALIBRATION_DT_MS + (OFFICIAL_SPEED_FOR_TOL * 2 * SEEK_TOL_MS) / CALIBRATION_DT_MS

test('18h 端到端 (c)：1280×720 下 SM 1.4、拍长 500、SV 1 的首物件屏上速度 = 官方 Multiplier × 1040 / timeRange（绝对值，不是 0.21 px/ms）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildSpeedFixture(-18810, { beatLength: 500, sliderMultiplier: 1.4 }), 'fixture-18h-c')
  await pauseOnce(page)

  const multiplier = officialMultiplier(1.4, 1, 500) // = 2.8
  const officialSpeed = (multiplier * OFFICIAL_TRACK_WIDTH) / OFFICIAL_TIME_RANGE_MS
  // 首物件的读数在出现窗口内：物件时刻 9000，测量 t1 = 8100、t2 = 8300 / 8500（都在它滚进来之后，见 `measuredSpeed` 的调用处）。
  const s200 = await measuredSpeed(page, 9000, 8100, 8300)
  const s400 = await measuredSpeed(page, 9000, 8100, 8500)
  await saveJson(testInfo, '18h-c-speed.json', { officialSpeed, s200, s400, tol: SPEED_TOL_PX_PER_MS })
  expect(Math.abs(s200.speed - officialSpeed), `Δt=200 的屏上速度 ${s200.speed} 应等于官方 ${officialSpeed}（容差 ${SPEED_TOL_PX_PER_MS}）`).toBeLessThanOrEqual(SPEED_TOL_PX_PER_MS)
  expect(Math.abs(s400.speed - officialSpeed), `Δt=400 的屏上速度 ${s400.speed} 应等于官方 ${officialSpeed}（容差 ${SPEED_TOL_PX_PER_MS}）`).toBeLessThanOrEqual(SPEED_TOL_PX_PER_MS)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('18h 端到端 (a)：两张只差 BPM 的谱（120 与 240），同一时刻屏上速度之比 = 2', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await importOszAndStart(page, buildSpeedFixture(-18811, { beatLength: 500, sliderMultiplier: 1.4 }), 'fixture-18h-a120')
  await pauseOnce(page)
  const v120 = await measuredSpeed(page, 9000, 8100, 8500)

  await importOszAndStart(page, buildSpeedFixture(-18812, { beatLength: 250, sliderMultiplier: 1.4 }), 'fixture-18h-a240')
  await pauseOnce(page)
  const v240 = await measuredSpeed(page, 9000, 8100, 8500)

  const ratio = v240.speed / v120.speed
  // 比值容差：两边各自的量化误差相对速度的比（不是绝对容差）。
  const relTol = 0.02
  await saveJson(testInfo, '18h-a-ratio.json', { v120, v240, ratio })
  expect(Math.abs(ratio - 2) / 2, `屏上速度之比 ${ratio}，官方应为 2（相对容差 ${relTol}）；旧式（按第一个物件归一化）恒为 1`).toBeLessThanOrEqual(relTol)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test.fixme('18h 端到端 (b)：同一张谱，开 HR 与不开，屏上速度之比 = 1.4 × 4/3（官方 TaikoModHardRock，TaikoModHardRock.cs:20,27）', async ({ page }, testInfo) => {
  // 【未完成，第一阶段留下的缺口】：HR 必须经游戏真实的选 mod 路径开启（`mods` 是页面上的设置，不是谱面文件的内容），
  // 而 `buildSpeedFixture` 不携带 mods，`importOszAndStart` 也没有 mod 参数，目前没有 helper 去选 HR。
  // 在补上「在选歌/游玩页开 HR」的真实路径之前，本用例用 test.fixme 标记，不是绿的。下面的代码只是骨架，不要当作已验证。
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await importOszAndStart(page, buildSpeedFixture(-18813, { beatLength: 500, sliderMultiplier: 1.4 }), 'fixture-18h-b-nomod')
  await pauseOnce(page)
  const vNoHr = await measuredSpeed(page, 9000, 8100, 8500)

  // 【未完成】这里应在游戏里开 HR 后再读数；尚无选 mod 的 helper，见上方 fixme 的说明。不要把这一行当作 HR 已验证。
  await importOszAndStart(page, buildSpeedFixture(-18814, { beatLength: 500, sliderMultiplier: 1.4 }), 'fixture-18h-b-hr')
  await pauseOnce(page)
  const vHr = await measuredSpeed(page, 9000, 8100, 8500)

  const ratio = vHr.speed / vNoHr.speed
  const want = (1.4 * 4) / 3
  const relTol = 0.02
  await saveJson(testInfo, '18h-b-ratio.json', { vNoHr, vHr, ratio, want })
  expect(Math.abs(ratio - want) / want, `HR 屏上速度之比 ${ratio}，官方应为 ${want}（相对容差 ${relTol}）`).toBeLessThanOrEqual(relTol)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
