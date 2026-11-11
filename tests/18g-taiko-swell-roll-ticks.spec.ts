// 18g（D245 / D246）：摇铃的目标环与扩张环、判定后本体淡出，鼓卷 tick 的位置 / 未命中形状 / HD 淡出——端到端 spec（钩子读数）。
//
// **本 spec 在第一阶段和 fix1 轮都没有运行**（不开浏览器）。第二阶段由 leader 跑；失败时看断言消息（每条的读数写在消息里）。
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
//   T2 判定后本体淡出：副本把 `SWELL_BODY_FADE_MS = 300` 改成 `600` → T2 红（150 ms 时 alpha 偏离 0.25 超出 0.08；拔线实测先红在这一条）。
//   T3 鼓卷 tick 位置：副本 `src/modes/taiko/TaikoPlayfieldRenderer.ts` 把 `tv.graphics.position.set((tick.time - obj.time) * obj.scrollPxPerMs * screenPxPerOsuPxMs, 0)` 改成
//      `tv.graphics.position.set(i * 20, 0)` → T3 红（tick 相对头心的偏移斜率不再等于头的滚速）。
//   T4 未命中的 tick：副本把 `inWindow` 的上界 `tick.time + tick.hitWindowMs` 改成 `tick.time + 10000` → T4 红（首个 tick 过了判定窗口，在第二个 tick 时刻之后仍画着）。
//   T5 HD 淡出：副本 `TaikoPlayfieldRenderer.ts` 把 `const hdAlpha = this.visibility.hidden ? taikoHdAlphaForObject(trackTimeMs, tick.time, preempt, increased) : 1` 改成 `const hdAlpha = 1` → T5 红（未命中的 tick 在 HD 下不淡出）。
//   T6 扩张环：副本 `src/modes/taiko/swellRings.ts` 的 `advanceSwellExpanding` 直接 `return state`（阻尼不走）→ T6 红（扩张环尺度停在 1，连打中的最大读数不超过 1.5）。
//   T7 命中的 tick 200 ms 放大淡出、判定时刻（两根拔线，各自红）：(a) 副本 `src/modes/taiko/TaikoRuleset.ts` 把 `tick.judgedAtMs = atTimeMs` 改成 `tick.judgedAtMs = tick.time` → T7 红（判定时刻落在 tick 时刻，离按键约 30 ms，超出 ±15 ms 容差）；(b) 副本 `TaikoPlayfieldRenderer.ts` 把 `tv.graphics.scale.set(hitState ? hitState.scale : 1)` 改成 `tv.graphics.scale.set(1)` → T7 红（尺度读 1，不是 1 + 0.4·OutQuint）。
//   T8 HD 下命中 tick 的 alpha：副本 `TaikoPlayfieldRenderer.ts` 把 `tv.graphics.alpha = hdAlpha * (hitState ? hitState.alpha : 1)` 改成 `tv.graphics.alpha = hitState ? hitState.alpha : 1` → T8 红（HD 下命中前 tick 的 alpha 应为 0，读数为 1；拔线实测先红在这一条）。
//   T9 中心圆旋转：副本 `src/modes/taiko/swellRings.ts` 的 `advanceSwellCentreRotation` 直接 `return currentDeg` → T9 红（旋转停在 0，`max > 0` 不成立）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { disableBreakLighten, getStageBox, importOszAndStart, pauseOnce, seekPaused } from './helpers/catch19f-page'
import { waitForGameplayPlaying, waitForNextRenderFrame, waitUntilTrackTime } from './helpers/gameplayReady'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { buildOsz, readVisibility, SEEK_TOL_MS, type TaikoVisibilitySnapshot } from './helpers/visibility22h'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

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
/** 开始播放（不暂停）。HD 与 `startFixture(page, true)` 同一套选 mod 的步骤；非 HD 直接导入并开始。 */
async function startPlaying(page: Page, hd = false): Promise<void> {
  await gotoSongSelect(page)
  if (hd) {
    await disableBreakLighten(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-taiko18g.osz', mimeType: 'application/octet-stream', buffer: buildFixtureTaiko18gOsz() })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
    await openSongSelectMods(page)
    const hdChip = page.getByTestId('mod-chip-hd')
    await hdChip.click()
    await expect(hdChip).toHaveClass(/active/)
    await closeSongSelectMods(page)
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await waitForGameplayPlaying(page)
  } else {
    await importOszAndStart(page, buildFixtureTaiko18gOsz(), 'fixture-taiko18g')
  }
}

async function startFixture(page: Page, hd = false): Promise<void> {
  await startPlaying(page, hd)
  await page.waitForTimeout(400)
  await pauseOnce(page)
}

async function readSnap(page: Page): Promise<TaikoVisibilitySnapshot> {
  const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
  expect(snap, '钩子 __owVisibility 应当存在').not.toBeNull()
  return snap!
}

/** 页面里现在的谱面时刻（`tests/helpers/trackTime.ts` 装的 `__owCurrentTrackTimeMs`）。读不到有限值就失败，不静默跳过。 */
async function currentTrackTimeMs(page: Page): Promise<number> {
  const t = await page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs?: () => number }).__owCurrentTrackTimeMs?.() ?? NaN)
  expect(Number.isFinite(t), '__owCurrentTrackTimeMs 应当返回有限的谱面时刻').toBe(true)
  return t
}

/**
 * T7 专用的按键定时：页面里用 setTimeout 轮询 `__owCurrentTrackTimeMs`（读的是 AudioContext 时钟，不随帧走），到点即返回。
 * `waitUntilTrackTime` 用 rAF 轮询，本机 rAF 约 32 Hz（CLAUDE.md），超调可达一帧 31 ms，按键会落到 tick 判定窗（半宽 62.5 ms）之外，
 * 2026-10-28 第二次运行就这样红在「tick 不在读数里」。
 */
async function waitUntilTrackTimePrecise(page: Page, targetMs: number): Promise<number> {
  return page.evaluate(
    (t) =>
      new Promise<number>((resolve, reject) => {
        const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
        const poll = (): void => {
          const now = w.__owCurrentTrackTimeMs()
          if (!Number.isFinite(now)) reject(new Error('waitUntilTrackTimePrecise：__owCurrentTrackTimeMs 没有有限读数'))
          else if (now >= t) resolve(now)
          else setTimeout(poll, 1)
        }
        poll()
      }),
    targetMs,
  )
}

/** 鼓卷（`FX.rollStart`）里时刻为 `time` 的 tick 的读数；不在读数里则为 undefined。 */
function tickAt(snap: TaikoVisibilitySnapshot, time: number) {
  return snap.objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)?.drumRoll?.ticks?.find((t) => t.time === time)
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
  // 移除时刻是 endTime + 300（TaikoPlayfieldRenderer.ts 的 renderSwell，disappearAt）：过了它，本体已淡完并被释放，读数里就没有它了。
  // 所以探测放在移除之前：读数的 trackTimeMs 在 ±SEEK_TOL_MS 内，最大不超过 endTime + 300，不会过 disappearAt。
  await seekPaused(page, FX.swellAEnd + 300 - SEEK_TOL_MS)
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
// T7 命中的 tick 的变换（DrawableDrumRollTick.cs:81-83）：判定后 200 ms 内以 OutQuint 放大到 1.4 并淡出；读数是真实 Pixi 状态。
// 端到端拔线：副本 `src/modes/taiko/drumRollTick.ts` 把 `tickHitTransform` 改成恒返回 `{ scale: 1, alpha: 1 }` → T7 红（100 ms 时尺度不是 1.3875）。
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D246）T7：命中一个 tick，判定后 200 ms 内放大到 1.4 并淡出；读数的判定时刻与按键时刻一致', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startPlaying(page)
  await waitUntilTrackTime(page, FX.rollStart - 200)
  // tick 的时刻取自钩子读数，不靠心算。
  const tick0 = (await readSnap(page)).objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)!.drumRoll!.ticks![0]!
  // 按键在第一个 tick 之后 30 ms：判定窗口半宽 62.5 ms（TickSpacing/2，间距 125 ms，convert.ts:286）。离 tick 足够远，判定时刻与 tick 时刻才分得开。
  await waitUntilTrackTimePrecise(page, tick0.time + 30)
  const before = await currentTrackTimeMs(page)
  await page.keyboard.press('d')
  const after = await currentTrackTimeMs(page)
  // 判定之后 100 ms 读，不暂停：暂停会晚到，命中的 tick 在判定后 200 ms 就移除。
  await waitUntilTrackTime(page, tick0.time + 130)
  const snap = await readSnap(page)
  const hit = tickAt(snap, tick0.time)
  // 判定时刻的实测记录（修复轮审查裁定 5）：按键前后读到的时刻、读数里的判定时刻、两者之差。先于断言写进 annotations（JSON 里每次运行一份），断言失败时也留得下读数。
  const judgedRead = hit?.judgedAtMs ?? null
  test.info().annotations.push({
    type: 'T7-judgement-timing',
    description: JSON.stringify({
      keyBeforeMs: before,
      keyAfterMs: after,
      readTrackTimeMs: snap.trackTimeMs,
      tickTimeMs: tick0.time,
      tickReadingFound: hit !== undefined,
      judgedAtMs: judgedRead,
      judgedMinusKeyBefore: judgedRead === null ? null : judgedRead - before,
      judgedMinusKeyAfter: judgedRead === null ? null : judgedRead - after,
    }),
  })
  expect(hit, '判定后 100 ms 时命中的 tick 应当仍在场（200 ms 内）').toBeDefined()
  expect(hit!.judgedAtMs, '命中后判定时刻不应为 null').not.toBeNull()
  const judged = hit!.judgedAtMs!
  const bracket = `判定时刻 ${judged} 应落在按键前后的谱面时刻之间（按键前 ${before}，按键后 ${after}，容差 15 ms；tick 时刻 ${tick0.time}）`
  expect(judged, bracket).toBeGreaterThanOrEqual(before - 15)
  expect(judged, bracket).toBeLessThanOrEqual(after + 15)
  // 读数的尺度与 alpha 应当等于 `tickHitTransform(读数的时刻 − 判定时刻)`：OutQuint，200 ms 内放大到 1.4 并淡出。
  const elapsed = snap.trackTimeMs - judged
  expect(elapsed, `读数时刻 ${snap.trackTimeMs} 与判定时刻 ${judged} 之差 ${elapsed} 应在 (20, 200) ms 内，否则这一读不在变换之中`).toBeGreaterThan(20)
  expect(elapsed).toBeLessThan(200)
  const p = Math.min(1, Math.max(0, elapsed / 200))
  const eased = 1 - Math.pow(1 - p, 5)
  expect(Math.abs(hit!.scale - (1 + 0.4 * eased)), `尺度 ${hit!.scale} 应为 1 + 0.4·OutQuint(${p.toFixed(3)}) = ${1 + 0.4 * eased}`).toBeLessThan(1e-3)
  expect(Math.abs(hit!.alpha - (1 - eased)), `alpha ${hit!.alpha} 应为 1 − OutQuint(${p.toFixed(3)}) = ${1 - eased}`).toBeLessThan(1e-3)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T8 HD 下命中的 tick（裁定 5，TaikoModHidden.cs:45-57）：tick 在命中前已淡到 0，命中之后 alpha 始终为 0，命中的变换不会让它重新出现。
// 端到端拔线：副本把 `TaikoPlayfieldRenderer.ts` 的 `tv.graphics.alpha = hdAlpha * (…)` 改成 `tv.graphics.alpha = hitState ? hitState.alpha : 1` → T8 红
// （HD 下命中后 alpha 变回 1 − OutQuint，不是 0）。
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D246）T8：HD 下命中一个 tick，命中前后 alpha 始终为 0', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startPlaying(page, true)
  await waitUntilTrackTime(page, FX.rollStart - 200)
  const tick0 = (await readSnap(page)).objects.find((o) => o.kind === 'drumroll' && o.time === FX.rollStart)!.drumRoll!.ticks![0]!
  await waitUntilTrackTime(page, tick0.time - 20)
  const beforeTick = tickAt(await readSnap(page), tick0.time)
  expect(beforeTick, 'HD 下命中前 tick 仍应在读数里（alpha 为 0，不是不在场）').toBeDefined()
  expect(beforeTick!.alpha, `命中前 HD 下 tick 的 alpha 应为 0（HD 淡出已在 tick − 0.625·preempt 之后完成），实际 ${beforeTick!.alpha}`).toBeLessThan(1e-6)
  await waitUntilTrackTime(page, tick0.time + 30)
  await page.keyboard.press('d')
  // 按键后 60 ms 读，不暂停：暂停会晚到，命中的 tick 在判定后 200 ms 就移除。
  await waitUntilTrackTime(page, tick0.time + 90)
  const afterTick = tickAt(await readSnap(page), tick0.time)
  expect(afterTick, '按键后 60 ms 时命中的 tick 应仍在读数里（判定后 200 ms 内）').toBeDefined()
  expect(afterTick!.scale, `按键后 60 ms 尺度 ${afterTick!.scale} 应大于 1（说明这一下是命中，不是被动未命中）`).toBeGreaterThan(1)
  expect(afterTick!.alpha, `HD 下命中后 alpha 应仍为 0，实际 ${afterTick!.alpha}`).toBeLessThan(1e-6)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T9 摇铃中心圆的旋转（DefaultSwell.cs:145-146）：连打时旋转角单调增、不超过目标 completion·Duration/8 度；暂停 300 ms 内不变。
// 端到端拔线：副本 `src/modes/taiko/swellRings.ts` 把 `advanceSwellCentreRotation` 直接 `return currentDeg` → T9 红（旋转停在 0）。
// ---------------------------------------------------------------------------------------------------------------------------------

test('18g（D245）T9：连打时摇铃中心圆的旋转角单调增，不超过目标；暂停 300 ms 内不变', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startPlaying(page)
  await waitUntilTrackTime(page, FX.swellBStart + 50)
  const angles: number[] = []
  const requiredHits = 16
  const durationMs = FX.swellBEnd - FX.swellBStart
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press(i % 2 === 0 ? 'f' : 'd')
    await waitForNextRenderFrame(page)
    const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
    const swell = snap?.objects.find((o) => o.kind === 'swell' && o.time === FX.swellBStart)
    if (!swell?.taikoSwell) break
    angles.push(swell.taikoSwell.centreRotationDeg)
  }
  expect(angles.length, '摇铃 B 应当在按键过程中仍在场').toBeGreaterThanOrEqual(2)
  for (let i = 1; i < angles.length; i++) expect(angles[i], `第 ${i} 次读数不应比上一次小`).toBeGreaterThanOrEqual(angles[i - 1]! - 1e-9)
  const ceiling = (durationMs / 8) * 1 + 1e-6
  for (const a of angles) expect(a, `旋转角 ${a} 不应超过满进度的目标 ${durationMs / 8} 度（requiredHits=${requiredHits}）`).toBeLessThanOrEqual(ceiling)
  expect(Math.max(...angles), '连打后中心圆应当转起来（停在 0 说明阻尼没接上）').toBeGreaterThan(0)
  await pauseOnce(page)
  const a = await readSnap(page)
  await page.waitForTimeout(300)
  const b = await readSnap(page)
  const sa = a.objects.find((o) => o.kind === 'swell' && o.time === FX.swellBStart)?.taikoSwell
  const sb = b.objects.find((o) => o.kind === 'swell' && o.time === FX.swellBStart)?.taikoSwell
  if (sa && sb) expect(sb.centreRotationDeg, '暂停 300 ms 内中心圆的旋转角不动').toBe(sa.centreRotationDeg)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
