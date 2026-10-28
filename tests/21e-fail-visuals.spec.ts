// 21e 第一阶段 1b-A1：实况失败演出的画面一层（内容层缩放 / 旋转 / 变灰、垫黑与遮罩、背景乘子、`.hud` 同步、红闪、返回键终态、重开复原），
// 以及 D316（离开游玩的唯一出口先停帧循环）。
//
// **本段只写不跑**（brief：不开浏览器）。第二阶段由 leader 放行浏览器后再跑。
// 运行（第二阶段）：node tools/local/e2e.mjs 21e 42100 --gpu --trace off tests/21e-fail-visuals.spec.ts
//
// 读数来源（都是只读钩子，`Gameplay.svelte`）：`__owFailStage()`（内容层、背景 tint、`.hud` 与红闪的计算样式）、`__owReplayFailState()`（回放失败）。
// 期望值在 `tests/helpers/failVisual21e.ts` 里手写（不 import 产品代码）；容差 = 斜率 × 采样间隔 + 最小取值单位，采样间隔取本次运行的中位数。
// 读数滞后一帧：钩子读到的是产品上一帧写下的值，读数 e 对应的真实时刻在 [e − dt, e] 里。所以「应在」只用 e，「应不在」与终态用 e − dt，背景在 e − dt ≥ 60 之后才用 ±1。
//
// 覆盖：
//   S1 osu 实况失败：0 / 1250 / 2500 ms 附近的读数，内容层、背景、红闪、`.hud`（矩阵拆解、brightness）。
//   S2 演出中按返回键：下一帧读到内容层终态，红闪不在，失败层出现。
//   S3 重试：新的一局内容层恒等、背景回到失败前的值、`.hud` 没有失败样式、红闪不在。
//   S4 taiko / catch / mania 各一条：e ≥ 2500 时内容层终态（同 S1）。物件掉落不在这一段。
//   S5 D316：回放失败后暂停，皮肤恢复挂起的情况下对「前往结算」派一次点击，之后没有页面错误。
//
// 拔线（只写，第二阶段在 `mut-copy` 副本里做；工作树源码不为变异而改）：
//   S1：`Gameplay.svelte` 的 `applyFailVisual` 不写内容层（不调 `scene.setFailContent`）→ S1 的内容层断言红。
//   S1：`applyFailVisual` 不乘背景（`setFailFactor` 不调）→ S1 的背景断言红。
//   S1：`.hud` 不写失败样式（`hudStyle` 的 `filter` 与失败那一层的 `transform` 去掉）→ S1 的 HUD 断言红。
//   S1：红闪不渲染（去掉 `{#if failVisualRedFlashAlpha > 0}` 的写入）→ S1 的红闪断言红。
//   S1：内容层不写变换（`GameplayScene.setFailContent` 的 `scale.set` 去掉）→ S1、S4 的内容层断言红。
//   S1、S4：副本里入场层改回分别挂 under / playfieldRoot / over 三个子节点（不挂 contentRoot）→ S1 的 `playfieldInContent` 断言红（第二阶段跑）。
//   S2：`finishFailAnimation` 分支不写终态（去掉 `applyFailVisual(..., true)`）→ S2 的终态断言红。
//   S3：重开不复原（`requestRestart` 里的 `clearFailVisual()` 去掉）→ S3 红（内容层不恒等、背景不回去）。
//   D316 / S5：去掉 `finishRun` 里新加的 `stopFrameLoop()` → S5 红（卸载窗口里仍有帧读已清空的纹理桥，页面错误非空）。
//
// 视觉循环（第二阶段，CLAUDE.md「视觉验证循环」）：失败演出中途与终态各截一张，亲眼看 PNG；本段不截图。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { failerOsz, silentWav } from './helpers/failFixtures'
import {
  startFromSongSelect,
  startFailingRun,
  waitForFailing,
  waitForFailMenu,
  nextFrame,
  openSeededFailReplay,
  sampleFailStageUntilElapsed,
  medianFrameIntervalMs,
  expectedScaleAt,
  expectedRotationDegAt,
  expectedGreyAt,
  expectedBackdropFactorAt,
  expectedRedFlashAt,
  greyOfTint,
  toleranceFor,
  describeReading,
  elapsedOf,
  samplesWithElapsedIn,
  MAX_SLOPE_SCALE_PER_MS,
  MAX_SLOPE_ROTATION_DEG_PER_MS,
  MAX_SLOPE_GREY_PER_MS,
  MAX_SLOPE_BACKDROP_PER_MS,
  MAX_SLOPE_REDFLASH_PER_MS,
  type FailStageReading,
  type FailStageSample,
} from './helpers/failVisual21e'
import { installSkinRestoreHold, armSkinRestoreHold, importManageFixtureSkin, skinRestoreHoldState } from './helpers/skin39c-manage'

// ---------------------------------------------------------------------------------------------
// 本地夹具：S4 的三个模式。照 `failerOsz`（`tests/helpers/failFixtures.ts`）的结构：HP 10、12 个物件、间隔 400 ms、一个都不点。
// 只换 `Mode` 与物件的 x（mania 的列由 x 决定；taiko、catch 的位置不影响血量耗尽）。
// ---------------------------------------------------------------------------------------------

function modeFailerOsz(mode: 1 | 2 | 3, label: string): { name: string; mimeType: string; buffer: Buffer } {
  const x = mode === 3 ? 64 : 256
  const objects = Array.from({ length: 12 }, (_, i) => `${x},192,${1000 + i * 400},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mode}
StackLeniency: 0.7

[Metadata]
Title:21e ${label}
TitleUnicode:21e ${label}
Artist:21e
ArtistUnicode:21e
Creator:21e
Version:${label}
Tags:
BeatmapID:0
BeatmapSetID:-21${mode}

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const zipped = zipSync({ [`21e-${label}.osu`]: new TextEncoder().encode(osu), 'audio.wav': silentWav(8) })
  return { name: `21e-${label}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}

// ---------------------------------------------------------------------------------------------
// 读数的解析与断言辅助
// ---------------------------------------------------------------------------------------------

/** 从 `.hud` 的计算样式 `matrix(a, b, c, d, e, f)` 拆出缩放与旋转（度）。`none` 或缺失时返回恒等。 */
function decomposeHudTransform(transform: string): { scale: number; rotationDeg: number } {
  if (transform === 'none' || transform === '') return { scale: 1, rotationDeg: 0 }
  const m = /^matrix\(([^)]+)\)$/.exec(transform)
  if (!m) throw new Error(`.hud 的 transform 不是 matrix(...)：${transform}`)
  const [a, b] = m[1]!.split(',').map((s) => Number.parseFloat(s))
  return { scale: Math.hypot(a!, b!), rotationDeg: (Math.atan2(b!, a!) * 180) / Math.PI }
}

/** 从 `filter` 读出 `brightness(x)` 的 x；`none` 返回 null。 */
function brightnessOf(filter: string): number | null {
  if (filter === 'none' || filter === '') return null
  const m = /brightness\(([\d.eE+-]+)\)/.exec(filter)
  if (!m) throw new Error(`.hud 的 filter 不是 brightness(...)：${filter}`)
  return Number.parseFloat(m[1]!)
}

/** 内容层在 e 时的读数：缩放、旋转、灰度与期望值比对，容差按本次的采样间隔定。 */
function assertContentAt(e: number, r: FailStageReading, dt: number): void {
  const c = r.content
  expect(c, `e=${e.toFixed(1)} 时内容层不存在`).not.toBeNull()
  const scaleTol = toleranceFor(MAX_SLOPE_SCALE_PER_MS, dt, 1e-6)
  const rotTol = toleranceFor(MAX_SLOPE_ROTATION_DEG_PER_MS, dt, 1e-6)
  const greyTol = toleranceFor(MAX_SLOPE_GREY_PER_MS, dt, 1 / 255)
  expect(Math.abs(c!.scaleX - expectedScaleAt(e)), `缩放 ${describeReading(e, r)}`).toBeLessThanOrEqual(scaleTol)
  expect(Math.abs(c!.rotationDeg - expectedRotationDegAt(e)), `旋转 ${describeReading(e, r)}`).toBeLessThanOrEqual(rotTol)
  expect(Math.abs(greyOfTint(c!.tint) - expectedGreyAt(e)), `灰度 ${describeReading(e, r)}`).toBeLessThanOrEqual(greyTol)
}

/** 内容层的终态（e ≥ 2500 或返回键之后）：缩放 0.85、旋转 1°、tint 0x808080、有遮罩、黑块在。 */
function assertContentTerminal(r: FailStageReading): void {
  const c = r.content
  expect(c, '终态时内容层不存在').not.toBeNull()
  expect(Math.abs(c!.scaleX - 0.85), `终态缩放 ${JSON.stringify(c)}`).toBeLessThanOrEqual(1e-6)
  expect(Math.abs(c!.scaleY - 0.85), `终态缩放 Y ${JSON.stringify(c)}`).toBeLessThanOrEqual(1e-6)
  expect(Math.abs(c!.rotationDeg - 1), `终态旋转 ${JSON.stringify(c)}`).toBeLessThanOrEqual(1e-6)
  expect(c!.tint, '终态 tint 应为 0x808080').toBe(0x808080)
  expect(c!.hasMask, '终态应有遮罩').toBe(true)
  expect(c!.hasBlack, '终态应有黑块').toBe(true)
}

/** 内容层的恒等（重开之后）：缩放 1、旋转 0、tint 白、无遮罩、无黑块。 */
function assertContentIdentity(r: FailStageReading): void {
  const c = r.content
  expect(c, '恒等时内容层不存在').not.toBeNull()
  expect(c!.scaleX, '恒等缩放').toBe(1)
  expect(c!.scaleY, '恒等缩放 Y').toBe(1)
  expect(Math.abs(c!.rotationDeg), '恒等旋转').toBeLessThanOrEqual(1e-9)
  expect(c!.tint, '恒等 tint 应为 0xffffff').toBe(0xffffff)
  expect(c!.hasMask, '恒等时不应有遮罩').toBe(false)
  expect(c!.hasBlack, '恒等时不应有黑块').toBe(false)
}

/** 取 e 最接近 target 的采样（用来报 0 / 1250 / 2500 附近的读数）。 */
function nearestTo(samples: readonly FailStageSample[], target: number): { e: number; reading: FailStageReading } | null {
  let best: { e: number; reading: FailStageReading } | null = null
  for (const s of samples) {
    const e = elapsedOf(s.stage)
    if (e === null) continue
    if (best === null || Math.abs(e - target) < Math.abs(best.e - target)) best = { e, reading: s.stage }
  }
  return best
}

// ---------------------------------------------------------------------------------------------
// S1 osu 实况失败：0 / 1250 / 2500 ms 附近，内容层、背景、红闪、`.hud`。
// ---------------------------------------------------------------------------------------------

test('S1 osu 实况失败：内容层（缩放、旋转、变灰、垫黑与遮罩）、背景 0.3 倍、红闪、`.hud` 的同一组变换与亮度，从失败起读到 3000 ms', async ({ page }) => {
  // 拔线：`applyFailVisual` 不写内容层 → 内容层断言红；不乘背景 → 背景断言红；`.hud` 不写失败样式 → HUD 断言红；红闪不渲染 → 红闪断言红。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startFromSongSelect(page, failerOsz())
  // 失败前的背景 tint（factor = 1）。失败之后它应为这个值的 0.3 倍（每通道 ±1）。
  const beforeFail = await page.evaluate(() => (window as unknown as { __owFailStage: () => { backdropTint: number | null } }).__owFailStage().backdropTint)
  expect(beforeFail, '失败前应能读到背景 tint').not.toBeNull()
  await waitForFailing(page)

  const samples = await sampleFailStageUntilElapsed(page, 3000)
  const dt = medianFrameIntervalMs(samples)
  test.info().annotations.push({ type: 'frame-interval-median-ms', description: dt.toFixed(3) })
  expect(Number.isFinite(dt), '应有至少两个采样').toBe(true)

  // 0 / 1250 / 2500 附近三个采样（brief：特别报出这三个）。
  for (const target of [0, 1250, 2500]) {
    const near = nearestTo(samples, target)
    expect(near, `e≈${target} 附近应有采样`).not.toBeNull()
    test.info().annotations.push({ type: `near-${target}ms`, description: describeReading(near!.e, near!.reading) })
  }

  // 逐个采样：内容层、背景、红闪、`.hud`。
  const inRange = samplesWithElapsedIn(samples, 0, 3000)
  expect(inRange.length, '在 0..3000 ms 之间应有足够的采样').toBeGreaterThan(10)
  for (const { e, reading } of inRange) {
    assertContentAt(e, reading, dt)
    expect(reading.content?.playfieldInContent, `e=${e.toFixed(1)} 玩法根应挂在内容层下面`).toBe(true)
    // 背景：读数对应的真实时刻在 [e − dt, e]。e − dt ≥ 60 时整段都在 60 ms 之后，恒为失败前的 0.3 倍（每通道 ±1）；之前按线性过渡（容差 = 斜率 × dt）。
    if (reading.backdropTint !== null && beforeFail !== null) {
      const expectFactor = expectedBackdropFactorAt(e)
      const base = beforeFail & 0xff
      const got = reading.backdropTint & 0xff
      const settled = e - dt >= 60
      const tol = settled ? 1 : toleranceFor(MAX_SLOPE_BACKDROP_PER_MS * base, dt, 1)
      expect(Math.abs(got - base * expectFactor), `背景 e=${e.toFixed(1)}`).toBeLessThanOrEqual(tol)
    }
    // 红闪：e − dt ≥ 0 且 e < 1000 时整段都在红闪期内，应在；e − dt ≥ 1000 时整段都在之后，应不在；其余的边界采样两边都可能，不判。
    const flash = reading.redFlash
    if (e - dt >= 0 && e < 1000) {
      expect(flash.present, `e=${e.toFixed(1)} 时红闪应在`).toBe(true)
      const opacity = Number.parseFloat(flash.opacity ?? 'NaN')
      const tol = toleranceFor(MAX_SLOPE_REDFLASH_PER_MS, dt, 1e-6)
      expect(Math.abs(opacity - expectedRedFlashAt(e)), `红闪 e=${e.toFixed(1)}`).toBeLessThanOrEqual(tol)
      expect(flash.mixBlendMode, '红闪应为加法混合').toBe('plus-lighter')
      expect(flash.backgroundColor, '红闪底色应为 rgb(255, 0, 0) 的 0.6').toBe('rgba(255, 0, 0, 0.6)')
    } else if (e - dt >= 1000) {
      expect(flash.present, `e=${e.toFixed(1)} 之后红闪应不在`).toBe(false)
    }
    // `.hud`：矩阵拆出的缩放与旋转，对照同一时刻的内容层；filter 的亮度等于颜色乘子。
    if (reading.hud && reading.content) {
      const hud = decomposeHudTransform(reading.hud.transform)
      expect(Math.abs(hud.scale - reading.content.scaleX), `.hud 缩放 e=${e.toFixed(1)}`).toBeLessThanOrEqual(1e-4)
      expect(Math.abs(hud.rotationDeg - reading.content.rotationDeg), `.hud 旋转 e=${e.toFixed(1)}`).toBeLessThanOrEqual(1e-3)
      const b = brightnessOf(reading.hud.filter)
      if (b !== null) expect(Math.abs(b - greyOfTint(reading.content.tint)), `.hud filter 亮度 e=${e.toFixed(1)}`).toBeLessThanOrEqual(1 / 255 + 1e-6)
    }
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S2 演出中按返回键：下一帧读到内容层终态，红闪不在，失败层出现。
// ---------------------------------------------------------------------------------------------

test('S2 演出中按返回键：按下后下一帧内容层为终态、红闪不在、失败层出现（背景照走 60 ms，不跳）', async ({ page }) => {
  // 拔线：`finishFailAnimation` 分支不写终态（去掉 `applyFailVisual(..., true)`）→ 下面的终态断言红。
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startFailingRun(page)
  // 失败后约 500 ms 按返回键（Escape，`back` 槽的缺省键）。
  await sampleFailStageUntilElapsed(page, 500)
  await page.keyboard.press('Escape')
  await nextFrame(page)
  const after = await page.evaluate(() => (window as unknown as { __owFailStage: () => FailStageReading }).__owFailStage())
  assertContentTerminal(after)
  expect(after.redFlash.present, '按返回键之后红闪应不在').toBe(false)
  await waitForFailMenu(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S3 重试：新的一局内容层恒等、背景回到失败前的值、`.hud` 没有失败样式、红闪不在。
// ---------------------------------------------------------------------------------------------

test('S3 重试：新的一局画面复原——内容层恒等、背景 tint 回到失败前的值、`.hud` 没有失败样式、红闪不在', async ({ page }) => {
  // 拔线：`requestRestart` 里的 `clearFailVisual()` 去掉 → 内容层不恒等、背景不回去，断言红。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startFromSongSelect(page, failerOsz())
  const beforeFail = await page.evaluate(() => (window as unknown as { __owFailStage: () => FailStageReading }).__owFailStage().backdropTint)
  await waitForFailing(page)
  await waitForFailMenu(page)
  await page.getByTestId('fail-retry').click()
  await expect(page.getByTestId('fail-menu')).toHaveCount(0)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
  await nextFrame(page)

  const reading = await page.evaluate(() => (window as unknown as { __owFailStage: () => FailStageReading }).__owFailStage())
  assertContentIdentity(reading)
  expect(reading.backdropTint, '背景 tint 应回到失败前的值').toBe(beforeFail)
  expect(reading.redFlash.present, '重开之后红闪不在').toBe(false)
  const hudEl = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="hud"]')
    if (!el) return null
    const cs = getComputedStyle(el)
    return { transform: cs.transform, filter: cs.filter }
  })
  expect(hudEl, '.hud 应存在').not.toBeNull()
  expect(hudEl!.transform === 'none' || hudEl!.transform === '' || hudEl!.transform === 'matrix(1, 0, 0, 1, 0, 0)', `.hud 不应有失败样式，实际 transform=${hudEl!.transform}`).toBe(true)
  expect(hudEl!.filter === 'none' || hudEl!.filter === '', `.hud 不应有失败的 filter，实际 ${hudEl!.filter}`).toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S4 taiko / catch / mania：e ≥ 2500 时内容层的终态，同 S1。物件掉落不在这一段。
// ---------------------------------------------------------------------------------------------

for (const [mode, label] of [
  [1, 'taiko'],
  [2, 'catch'],
  [3, 'mania'],
] as const) {
  test(`S4 ${label}：实况失败后 e ≥ 2500 ms 时内容层为终态（缩放 0.85、旋转 1°、tint 0x808080、遮罩与黑块在）`, async ({ page }) => {
    // 拔线：同 S1（内容层不写变换 → 终态断言红）。夹具：HP 10、12 个物件、不按；它能否在该模式下归零未实跑验证（第二阶段确认）。
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await startFromSongSelect(page, modeFailerOsz(mode, label))
    await waitForFailing(page)
    const samples = await sampleFailStageUntilElapsed(page, 2600)
    const dt = medianFrameIntervalMs(samples)
    test.info().annotations.push({ type: 'frame-interval-median-ms', description: dt.toFixed(3) })
    // 终态：读数对应的真实时刻在 [e − dt, e]，e − dt ≥ 2500 才全在终态里。
    const tail = samplesWithElapsedIn(samples, 2500 + dt, Number.POSITIVE_INFINITY)
    expect(tail.length, 'e − Δframe ≥ 2500 之后应有采样').toBeGreaterThan(0)
    for (const { reading } of tail) {
      assertContentTerminal(reading)
      expect(reading.content?.playfieldInContent, '玩法根应挂在内容层下面').toBe(true)
    }
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---------------------------------------------------------------------------------------------
// S5 D316：回放失败后暂停，皮肤恢复挂起时对「前往结算」派一次点击，之后没有页面错误。
// ---------------------------------------------------------------------------------------------

test('S5 D316：失败回放暂停、皮肤恢复挂起时点「前往结算」，之后没有页面错误（离开游玩的唯一出口先停帧循环）', async ({ page }) => {
  // 拔线：去掉 `finishRun` 里新加的 `stopFrameLoop()` → 卸载窗口里仍有帧读已清空的纹理桥，页面错误非空，本条红。
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  // 皮肤恢复挂起（照 39c R1 (b)）：挂起在进游玩之前装好，reload 之后仍生效。
  await installSkinRestoreHold(page)
  await gotoSongSelect(page)
  await importManageFixtureSkin(page)
  await armSkinRestoreHold(page)
  await reloadToSongSelect(page)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })

  await openSeededFailReplay(page)
  // 等回放失败（`__owReplayFailState().visible`，与 27-2 一致）。
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __owReplayFailState: () => { visible: boolean } }).__owReplayFailState().visible), { timeout: 30_000 }).toBe(true)
  // 暂停（回放里的返回键是 Escape）：暂停层开着。
  await expect(async () => {
    if ((await page.getByTestId('pause-menu').count()) === 0) await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 10_000, intervals: [300] })

  // 皮肤恢复仍挂起（挂起期间不应有恢复完成）。
  const hold = await skinRestoreHoldState(page)
  expect(hold.intercepted, '皮肤恢复应确实被挂起（拦截生效）').toBeGreaterThan(0)
  expect(hold.restored, '挂起期间皮肤恢复不应完成').toBe(false)

  // 读屏点击的等价物：对「前往结算」派一次点击（`replay-fail-goto-results`，27-2 的同一按钮）。
  await page.getByTestId('replay-fail-goto-results').dispatchEvent('click')
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
  // 之后没有页面错误（停了帧循环，卸载窗口里没有帧读已清空的纹理桥）。
  await page.waitForTimeout(500)
  expect(errors, `离开游玩之后不应有页面错误:\n${errors.join('\n')}`).toEqual([])
})
