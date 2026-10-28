// 18g（D245 / D246）：摇铃的目标环与扩张环、判定后本体淡出，鼓卷 tick 的位置 / 未命中形状 / HD 淡出——端到端 spec（钩子读数）。
//
// **本 spec 在第一阶段没有运行**（不开浏览器）。第二阶段由 leader 跑；失败时看断言消息（每条的读数写在消息里）。
//
// 夹具（自造，非社区谱面，纯 ASCII）：一行红线 120 BPM（拍长 500 ms），SM 1.4，SV 1（Multiplier 2.8）。
//   - 3000  hit（don）；
//   - 6000–8000  swell A（spinner，无按键 → 在 8000 失败判定）：目标环 / 失败后本体淡出的用例；
//   - 10000 长 2000 ms 的鼓卷（560 个单位）：tick 位置、未命中形状、HD 淡出的用例（无按键 → 所有 tick 未命中）；
//   - 13000–15000  swell B：连打用例（按 f / d 交替，见 T6）；
//   - 16500 hit，18000 hit（垫场）。
//
// 官方（`pinned-b11b274d`）：目标环 `DefaultSwell.cs:164-166`；扩张环 `:131-149`；判定后本体 `:169-175`；tick 形状 `ArgonTickPiece.cs:23,28-30,47-63`；
// 未命中无变换 `DrawableDrumRollTick.cs:77-86`；HD `TaikoModHidden.cs:47-57`；增强第一个物件可见 `ModWithVisibilityAdjustment.cs:80-82`。
//
// 用例与端到端拔线（每根在 `node tools/local/mut-copy.mjs 18g-<槽位>` 建的副本里改，再 `node tools/local/e2e.mjs <槽位> <端口> --from .tmp/<槽位>-mut tests/18g-*.spec.ts`）：
//   T1 目标环时间线：副本 `src/modes/taiko/swellRings.ts` 把 `SWELL_TARGET_RING_DELAY_MS = 100` 改成 `0` → T1 红（6100 ms 时的尺度与官方不符）。
//   T2 判定后本体淡出：副本把 `SWELL_BODY_FADE_MS = 300` 改成 `600` → T2 红（8300 ms 时 alpha 不为 0）。
//   T3 鼓卷 tick 位置：副本 `src/modes/taiko/TaikoPlayfieldRenderer.ts` 把 `tv.graphics.position.set((tick.time - obj.time) * obj.scrollPxPerMs * screenPxPerOsuPxMs, 0)` 改成
//      `tv.graphics.position.set(i * 20, 0)` → T3 红（tick 相对头心的偏移斜率不再等于头的滚速）。
//   T4 未命中的 tick：副本把 `inWindow` 的上界 `tick.time + tick.hitWindowMs` 改成 `tick.time + 10000` → T4 红（首个 tick 过了判定窗口，在第二个 tick 时刻之后仍画着）。
//   T5 HD 淡出：副本把 `tv.graphics.alpha = this.visibility.hidden ? ... : 1` 整行改成 `tv.graphics.alpha = 1` → T5 红。
//   T6 扩张环：副本 `src/modes/taiko/swellRings.ts` 的 `advanceSwellExpanding` 直接 `return state`（阻尼不走）→ T6 红（扩张环尺度停在 1，连打中的最大读数不超过 1.5）。
//   T7（阻塞，未接，见下）命中的 tick 200 ms 放大淡出。
//   T8（阻塞，未接，见下）HD 下命中的 tick 淡出。
//
// 阻塞：命中后的 tick 变换（`DrawableDrumRollTick.cs:81-83`）需要每个 tick 的判定时刻，`TaikoDrumRollTickState` 没有这个字段，本票不改 `TaikoRuleset.ts`。
// T7、T8 用 `test.skip` 占位，接上字段后再写正文。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { getStageBox, importOszAndStart, pauseOnce, seekPaused } from './helpers/catch19f-page'
import { waitForGameplayPlaying, waitForNextRenderFrame, waitUntilTrackTime } from './helpers/gameplayReady'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { buildOsz, readVisibility, SEEK_TOL_MS, type TaikoVisibilitySnapshot } from './helpers/visibility22h'

const SM = 1.4
const BEAT_MS = 500
/** SV 1 的 Multiplier（`SM × SV × 1000 / 拍长`，官方 `TaikoBeatmapConverter` 的滚速口径）。 */
const MULTIPLIER_SV1 = (SM * 1 * 1000) / BEAT_MS
const FX = {
  hitMs: 3000,
  swellAStart: 6000,
  swellAEnd: 8000,
  rollStart: 10000,
  rollLength: 560,
  rollEnd: 12000,
  swellBStart: 13000,
  swellBEnd: 15000,
  hitLateMs: 16500,
  tailMs: 18000,
  audioMs: 19000,
} as const

/** `ArgonCirclePiece.cs:20`、`TaikoHitObject.cs:17`、`TaikoPlayfieldAdjustmentContainer.cs:36-56`（同 18d 的 `officialBarHeight`）。 */
const ICON_SIZE = 20 / 70
function officialBarHeight(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}
/** `TaikoPlayfieldAdjustmentContainer.ComputeTimeRange`（同 18d 的 `officialTimeRangeMs`）。 */
function officialTimeRangeMs(width: number, height: number): number {
  const aspect = Math.min(16 / 9, Math.max(5 / 4, width / height))
  const inLength = aspect * 480 - 160
  return ((inLength / 100) * 1000) / Math.fround(1.4)
}

function buildFixtureTaiko18gOsz(): Buffer {
  const hit = (t: number): string => `256,192,${t},1,0,0:0:0:0:`
  const swell = (t: number, end: number): string => `256,192,${t},12,0,${end},0:0:0:0:`
  const roll = (t: number, length: number): string => `256,192,${t},2,0,L|${256 + length}:192,1,${length}`
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:18g Taiko Swell Roll Ticks
TitleUnicode:18g Taiko Swell Roll Ticks
Artist:18g
ArtistUnicode:18g
Creator:18g
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-18500

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${SM}
SliderTickRate:1

[TimingPoints]
0,${BEAT_MS},4,1,0,100,1,0

[HitObjects]
${[
    hit(FX.hitMs),
    swell(FX.swellAStart, FX.swellAEnd),
    roll(FX.rollStart, FX.rollLength),
    swell(FX.swellBStart, FX.swellBEnd),
    hit(FX.hitLateMs),
    hit(FX.tailMs),
  ].join('\n')}
`
  return buildOsz('fixture-taiko18g', text, FX.audioMs)
}

/** 导入、开局（播放中），等 400 ms 让画布尺寸落定（同 18d），再暂停。 */
async function startFixture(page: Page, hd = false): Promise<void> {
  await gotoSongSelect(page)
  if (hd) {
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-taiko18g.osz', mimeType: 'application/octet-stream', buffer: buildFixtureTaiko18gOsz() })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
    await openSongSelectMods(page)
    const hdChip = page.getByTestId('mod-chip-hd')
    await hdChip.click()
    await expect(hdChip).toHaveClass(/active/)
    await closeSongSelectMods(page)
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
    await page.getByTestId('start-difficulty').first().click()
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await waitForGameplayPlaying(page)
  } else {
    await importOszAndStart(page, buildFixtureTaiko18gOsz(), 'fixture-taiko18g')
  }
  await page.waitForTimeout(400)
  await pauseOnce(page)
}

async function readSnap(page: Page): Promise<TaikoVisibilitySnapshot> {
  const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
  expect(snap, '钩子 __owVisibility 应当存在').not.toBeNull()
  return snap!
}

// ---------------------------------------------------------------------------------------------------------------------------------
// T1 目标环（DefaultSwell.cs:164-166）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D245）T1：摇铃到达判定位置 100 ms 后目标环开始放大，500 ms 时尺度为 5', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startFixture(page)
  for (const at of [FX.swellAStart + 100 - SEEK_TOL_MS, FX.swellAStart + 100 + 3 * SEEK_TOL_MS, FX.swellAStart + 500]) {
    await seekPaused(page, at)
    const snap = await readSnap(page)
    const swell = snap.objects.find((o) => o.kind === 'swell' && o.time === FX.swellAStart)
    expect(swell?.taikoSwell, `${at} ms 时摇铃应在场`).toBeDefined()
    const elapsed = snap.trackTimeMs - FX.swellAStart
    // 期望值由官方公式按钩子读到的实际游玩时刻算：1（100 ms 以内）；1 + 4·OutQuint((e − 100)/400)（之后，封顶 5）。
    const p = Math.min(1, Math.max(0, (elapsed - 100) / 400))
    const u = p - 1
    const want = 1 + 4 * (u * u * u * u * u + 1)
    expect(Math.abs(swell!.taikoSwell!.targetRingScale - (elapsed <= 100 ? 1 : want))).toBeLessThan(1e-6)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T2 判定后本体淡出（DefaultSwell.cs:169-175）：swell A 无按键，在 endTime 失败判定
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D245）T2：判定后本体 300 ms 内淡出、放大到 1.4（失败的摇铃以 endTime 起算）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startFixture(page)
  await seekPaused(page, FX.swellAEnd + 150)
  let snap = await readSnap(page)
  let swell = snap.objects.find((o) => o.kind === 'swell' && o.time === FX.swellAStart)!
  // 失败判定的时刻在 endTime 之后的第一帧（至多差一帧），所以这里只断言量级：150 ms 时 alpha 约 0.25、尺度约 1.2。
  expect(Math.abs(swell.alpha - 0.25)).toBeLessThan(0.08)
  expect(Math.abs(swell.taikoSwell!.bodyScale - 1.2)).toBeLessThan(0.03)
  await seekPaused(page, FX.swellAEnd + 300 + SEEK_TOL_MS)
  snap = await readSnap(page)
  swell = snap.objects.find((o) => o.kind === 'swell' && o.time === FX.swellAStart)!
  expect(swell.alpha).toBeLessThan(0.02)
  expect(swell.taikoSwell!.bodyScale).toBeGreaterThan(1.38)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T3 鼓卷 tick 的位置与 ruleset 的 tick 时刻一致（嵌套物件的位置按父物件起点算：ScrollingHitObjectContainer.cs:276、283）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D246）T3：鼓卷的 tick 位置与 ruleset 的 tick 时刻一一对应：tick 相对头心的偏移斜率等于头的滚速', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startFixture(page)
  const rollAt = async (at: number) => {
    await seekPaused(page, at)
    const snap = await readSnap(page)
    const roll = snap.objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)
    expect(roll, `${at} ms 时鼓卷应在场`).toBeDefined()
    return { snap, roll: roll! }
  }
  // 头的滚速：同一个鼓卷的头在两个时刻的位置之差（头朝判定线左移，x 随时间减小）；时刻用钩子给出的实际游玩时刻，不用 seek 的落点。
  const early = await rollAt(FX.rollStart - 500)
  const late = await rollAt(FX.rollStart - 200)
  const headPxPerMs = (early.roll.x - late.roll.x) / (late.snap.trackTimeMs - early.snap.trackTimeMs)
  expect(headPxPerMs, '头应当朝判定线左移').toBeGreaterThan(0)
  const atRoll = await rollAt(FX.rollStart)
  const ticks = atRoll.roll.drumRoll!.ticks!
  expect(ticks.length, '鼓卷应当画出至少 4 个 tick').toBeGreaterThanOrEqual(4)
  for (const t of ticks) {
    if (t.time === FX.rollStart) continue // 第一个 tick 与头同时刻，偏移为 0
    const slope = (t.x - atRoll.roll.x) / (t.time - FX.rollStart)
    // 容差 2%：钩子给的是 Pixi 的世界坐标，像素取整后的误差在这个量级内。
    expect(Math.abs(slope - headPxPerMs) / headPxPerMs, `tick ${t.time} 的偏移斜率 ${slope} 应等于头的滚速 ${headPxPerMs}`).toBeLessThan(0.02)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T4 未命中的 tick：形状不变、判定窗口结束后原样移除（DrawableDrumRollTick.cs:58-59,77-86；DrawableHitObject.cs:487-488）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D246）T4：未命中的首个 tick 是直径 barHeight × ICON_SIZE 的圆，窗口内不变形，窗口结束后原样移除（不淡出）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startFixture(page)
  const stage = await getStageBox(page)
  const barHeight = officialBarHeight(stage.width, stage.height)
  await seekPaused(page, FX.rollStart)
  const ticks0 = (await readSnap(page)).objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)!.drumRoll!.ticks!
  expect(ticks0.length, '鼓卷应当画出至少 2 个 tick').toBeGreaterThanOrEqual(2)
  const first = ticks0[0]
  const second = ticks0[1]
  // 首个 tick 的时刻 = 鼓卷时刻（`convert.ts` 的第一个 tick 落在物件时刻）。判定窗口 = tick.time + HitWindow；这里取窗口内的一点。
  await seekPaused(page, FX.rollStart + 5)
  const inside = (await readSnap(page)).objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)!.drumRoll!.ticks!.find((t) => t.time === first.time)
  expect(inside, '窗口内未命中的 tick 仍在').toBeDefined()
  const diameter = inside!.bounds.right - inside!.bounds.left
  expect(Math.abs(diameter - barHeight * ICON_SIZE), `首个 tick 直径 ${diameter}`).toBeLessThan(1)
  expect(inside!.alpha).toBe(1)
  // 首个 tick 的判定窗口是 TickSpacing/2（本夹具 SliderTickRate 1 → 取 4，间距 125 ms，窗口 62.5 ms，convert.ts）。第二个 tick 的时刻已在它的窗口之外，
  // 所以此时首个 tick 应已移除；鼓卷本身还在（它的结束时刻是 12000，见 18d）。不能用 first.time + 2000：那时鼓卷已经结束，检查是空的。
  await seekPaused(page, second.time + 5)
  const later = (await readSnap(page)).objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)
  expect(later, '鼓卷本身仍在（它的结束时刻 12000 在这之后）').toBeDefined()
  expect(later!.drumRoll!.ticks!.find((t) => t.time === first.time), '首个 tick 过了判定窗口后已移除，不淡出').toBeUndefined()
  expect(later!.drumRoll!.ticks!.find((t) => t.time === second.time), '第二个 tick 仍在它自己的判定窗口内').toBeDefined()
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T5 HD 下 tick 的淡出（TaikoModHidden.cs:47-57）：物件序号 2 的鼓卷（第三个物件，不是第一个物件；序号 0 的 hit 才是第一个物件）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D246）T5：HD 下鼓卷的 tick 线性淡出：起点 tick − preempt，时长 0.375·preempt', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startFixture(page, true)
  const stage = await getStageBox(page)
  const preempt = officialTimeRangeMs(stage.width, stage.height) / MULTIPLIER_SV1
  // 鼓卷的第一个 tick 的时刻由钩子读出，不靠心算。
  await seekPaused(page, FX.rollStart)
  const tick0 = (await readSnap(page)).objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)!.drumRoll!.ticks![0]
  const fadeStart = tick0.time - preempt
  for (const f of [0.2, 0.5, 0.9]) {
    await seekPaused(page, fadeStart + f * 0.375 * preempt)
    const snap = await readSnap(page)
    const tick = snap.objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)?.drumRoll?.ticks?.find((t) => t.time === tick0.time)
    expect(tick, `淡出进度 ${f} 时 tick 应在场`).toBeDefined()
    // 允许 seek 的 ±2 ms 落点误差，换算成 alpha 的误差上界。
    expect(Math.abs(tick!.alpha - (1 - f))).toBeLessThan((SEEK_TOL_MS / (0.375 * preempt)) * 2 + 1e-6)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T6 连打：扩张环尺度随完成度单调增、不超过 5（DefaultSwell.cs:131-148）。播放中按 f / d 交替（centre / rim 必须交替，OnPressed）。
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D245）T6：连打过程中扩张环尺度随完成度单调增、不超过 5；暂停时不走', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureTaiko18gOsz(), 'fixture-taiko18g')
  await waitUntilTrackTime(page, FX.swellBStart + 50)
  const readings: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press(i % 2 === 0 ? 'f' : 'd')
    await waitForNextRenderFrame(page)
    const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
    const swell = snap?.objects.find((o) => o.kind === 'swell' && o.time === FX.swellBStart)
    if (!swell?.taikoSwell) break
    readings.push(swell.taikoSwell.expandingRingScale)
  }
  expect(readings.length, '摇铃 B 应当在按键过程中仍在场').toBeGreaterThanOrEqual(2)
  for (let i = 1; i < readings.length; i++) expect(readings[i]).toBeGreaterThanOrEqual(readings[i - 1] - 1e-9)
  for (const s of readings) expect(s).toBeLessThanOrEqual(5 + 1e-9)
  expect(Math.max(...readings), '连打后扩张环应当放大（停在 1 说明阻尼没接上）').toBeGreaterThan(1.5)
  await pauseOnce(page)
  const a = await readSnap(page)
  await page.waitForTimeout(300)
  const b = await readSnap(page)
  const sa = a.objects.find((o) => o.kind === 'swell' && o.time === FX.swellBStart)?.taikoSwell
  const sb = b.objects.find((o) => o.kind === 'swell' && o.time === FX.swellBStart)?.taikoSwell
  if (sa && sb) expect(sb.expandingRingScale).toBe(sa.expandingRingScale)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T7、T8：阻塞（未接，见文件头）。占位，不写正文。
// ---------------------------------------------------------------------------------------------------------------------------------

test.skip('18g（D246）T7：命中的 tick 200 ms 内放大到 1.4 并淡出（阻塞：TaikoDrumRollTickState 没有判定时刻字段）', async () => {
  // 接上判定时刻字段后补：按 tick 的命中时刻断言 `tickHitTransform`（`drumRollTick.ts`）的 scale 与 alpha。
})

test.skip('18g（D246）T8：HD 下命中的 tick 照 22h 的规则淡出（阻塞：同 T7）', async () => {
  // 接上判定时刻字段后补：HD 下命中的 tick 的 alpha 由命中变换接管（`DrawableDrumRollTick.cs:81-83` 以 HitStateUpdateTime 起算）。
  // 注意（代码推出，未运行核实）：官方 HD 路径把命中的 tick 的生命期终点设为命中时刻 + SECOND_HIT_WINDOW（TaikoModHidden.cs:61-65，DrawableHit.cs:208 为 30 ms），
  // 200 ms 的放大淡出会被截到约 30 ms，断言要按这个写，不能照 22h 的淡出写。
})
