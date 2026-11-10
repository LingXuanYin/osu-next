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
//   S6 / S6b osu 物件掉落与物件层淡出（1b-A2）：失败夹具（圆）与混合夹具（圆 + 滑条 + 转盘），自然播完。
//   S7 osu 演出中按返回键：物件终态（进度 1、物件层 alpha 0）。
//   S8 catch 物件掉落与物件层淡出（1b-A2）：单个果实与果实串，自然播完；包括「套用之后枢轴不再随滚动变」。
//   S9 taiko 物件掉落与物件层淡出（1b-B1）：打击音符、鼓卷、摇铃，自然播完；枢轴冻在套用那一帧；判定文字的世界 alpha 不随物件层淡。
//   S10 mania 物件掉落与物件层不淡出（1b-B2）：音符、长条、小节线，自然播完；枢轴（底边中点，长条为头那一端）冻在套用那一帧；物件层 alpha 恒为 1。
//
// 拔线（只写，第二阶段在 `mut-copy` 副本里做；工作树源码不为变异而改）：
//   S1：`Gameplay.svelte` 的 `applyFailVisual` 不写内容层（不调 `scene.setFailContent`）→ S1 的内容层断言红。
//   S1：`applyFailVisual` 不乘背景（`setFailFactor` 不调）→ S1 的背景断言红。
//   S1：`.hud` 不写失败样式（`hudStyle` 的 `filter` 与失败那一层的 `transform` 去掉）→ S1 的 HUD 断言红。
//   S1：红闪不渲染（去掉 `{#if failVisualRedFlashAlpha > 0}` 的写入）→ S1 的红闪断言红。
//   S1：内容层不写变换（`GameplayScene.setFailContent` 的 `scale.set` 去掉）→ S1、S4 的内容层断言红。
//   S1、S4：副本里入场层改回分别挂 under / playfieldRoot / over 三个子节点（不挂 contentRoot）→ S1 的 `playfieldInContent` 断言红（第二阶段跑）。
//   S2：`finishFailAnimation` 分支不写终态（去掉 `applyFailVisual(..., true)`）→ S2 的终态断言红。
//   S3：重开不复原（16d 起重开新建一个 `Gameplay`，失败样式随旧实例卸载；拔线改为：`App.restartPlay` 不换实例、旧 `Gameplay` 原地继续——失败样式不复原）→ S3 红（内容层不恒等、背景不回去）。
//   （D316 / S5 的 `stopFrameLoop()` 不列为拔线：等价变异，读代码的推断，见 S5 用例旁的注释。）
//   S6：渲染器不套掉落（`OsuPlayfieldRenderer.render` 里 `applyCircleFailDrop` 调用去掉）→ 旋转 / 缩放 / 位置断言红；物件层不淡出（`objectsLayer.alpha = …` 去掉）→ 物件层 alpha 断言红。
//   S6b：滑条只套主体容器不套其余部件容器 → 滑条 `parts` 读数红；转盘不套 → 转盘读数红。
//   S7：`finishFailAnimation` 不传 `terminal: true` → 终态读数的进度、物件层 alpha 断言红。
//   S8：catch 不分组（`failGroupInfo` 恒返回单个果实）→ 串的键与刚体距离 / 夹角断言红；catch 去掉下移并让枢轴每帧跟着滚动 → 冻结枢轴、枢轴的像增量、位置断言红。
//
// 视觉循环（第二阶段，CLAUDE.md「视觉验证循环」）：失败演出中途与终态各截一张，亲眼看 PNG；本段不截图。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { failerOsz, silentWav } from './helpers/failFixtures'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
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
  MAX_SLOPE_TRACK_PER_WALL,
  sampleFailDrop,
  readFailDrop,
  installPixiAppCapture,
  medianDropFrameIntervalMs,
  newDropCheckState,
  checkOsuDropSample,
  checkCatchDropSample,
  checkCatchScrollUnderneath,
  checkTaikoDropSample,
  checkManiaDropSample,
  expectedDropScaleFactor,
  near,
  type DropCheckState,
  type FailDropSample,
  type FailStageReading,
  type FailStageSample,
} from './helpers/failVisual21e'
import { installSkinRestoreHold, armSkinRestoreHold, importManageFixtureSkin, skinRestoreHoldState } from './helpers/skin39c-manage'

// ---------------------------------------------------------------------------------------------
// 本地夹具：S4 的三个模式。照 `failerOsz`（`tests/helpers/failFixtures.ts`）的结构：HP 10、一个都不点。taiko、catch 是 12 个物件、间隔 400 ms。
// 只换 `Mode`、物件的 x 与个数（mania 的列由 x 决定；taiko、catch 的位置不影响血量耗尽）。
// ---------------------------------------------------------------------------------------------

function modeFailerOsz(mode: 1 | 2 | 3, label: string): { name: string; mimeType: string; buffer: Buffer } {
  // catch 的 x 取 40：接盘初始在 256 附近，x = 256 的果实会被接住、血量不会归零（1b-A2 在 Node 里直接推进 `CatchRuleset` 核过：x = 256 不失败，x = 40 在 2608 ms 失败）。
  const x = mode === 3 ? 64 : mode === 2 ? 40 : 256
  // mania 的 12 个物件（间隔 400 ms）在 Node 里直接推进 `ManiaRuleset`，12 s 内都不失败（第一次浏览器跑：演出没开始，结果页先出来了）。
  // 改成 60 个、间隔 80 ms：失败在 2111.5 ms（同一探针）。taiko、catch 的 12 个不动（第一次跑两者都失败了）。
  const [count, gap] = mode === 3 ? [60, 80] : [12, 400]
  const objects = Array.from({ length: count }, (_, i) => `${x},192,${1000 + i * gap},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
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
  // 背景有 800 ms 的淡入（相位切到 playing 时开始，`BACKGROUND_FADE_DURATION_MS`）：等它落定再读。第一次跑在 playing 之后立即读，读到的是中途值（0xbcbcbc；落定后是 0x4d4d4d）。
  await page.waitForTimeout(1000)
  // 失败前的背景 tint（factor = 1）。失败之后它应为这个值的 0.3 倍（每通道 ±1）。
  const beforeFail = await page.evaluate(() => (window as unknown as { __owFailStage: () => { backdropTint: number | null } }).__owFailStage().backdropTint)
  expect(beforeFail, '失败前应能读到背景 tint').not.toBeNull()
  // 采样先开始，再等失败：`waitForFailing` 的轮询有延迟，第一次跑最早的采样在 e ≈ 468 ms，0 ms 附近没有读数。
  const samplesP = sampleFailStageUntilElapsed(page, 3000)
  await waitForFailing(page)
  const samples = await samplesP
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
  // 拔线：`finishFailAnimation` 分支不写终态（去掉 `applyFailVisual(..., true)`）→ 同一个按键事件里的读数红（「当场」）。
  // 只读下一帧看不出来：每帧循环（`Gameplay.svelte` 的 `loop` 里的 `applyFailVisual(…, failVisualTerminal)`）也会写终态。
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startFailingRun(page)
  // 失败后约 500 ms 按返回键（Escape，`back` 槽的缺省键）。
  await sampleFailStageUntilElapsed(page, 500)
  // 「当场」：在同一个键盘事件里读一次（window 冒泡阶段，应用自己的 keydown 处理之后，下一帧之前）。
  await page.evaluate(() => {
    window.addEventListener(
      'keydown',
      (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return
        const w = window as unknown as { __owFailStage: () => FailStageReading; __owSameEvent?: FailStageReading }
        w.__owSameEvent = w.__owFailStage()
      },
      { once: true },
    )
  })
  await page.keyboard.press('Escape')
  const same = await page.evaluate(() => (window as unknown as { __owSameEvent?: FailStageReading }).__owSameEvent ?? null)
  expect(same, '按键事件处理之后应读到失败舞台（同一个事件里）').not.toBeNull()
  assertContentTerminal(same!)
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
  // 拔线：重开不新建 `Gameplay`（16d 之前是 `requestRestart` 里的 `clearFailVisual()`，现已随原地重建删除）→ 内容层不恒等、背景不回去，断言红。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startFromSongSelect(page, failerOsz())
  // 背景淡入落定之后再读（见 S1）。
  await page.waitForTimeout(1000)
  const beforeFail = await page.evaluate(() => (window as unknown as { __owFailStage: () => FailStageReading }).__owFailStage().backdropTint)
  await waitForFailing(page)
  await waitForFailMenu(page)
  await page.getByTestId('fail-retry').click()
  await expect(page.getByTestId('fail-menu')).toHaveCount(0)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
  // 16d：重开新建一局，背景淡入从头来一遍（同首局，见上面的 1000 ms）；落定之后再读。
  await page.waitForTimeout(1000)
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
    // 拔线：同 S1（内容层不写变换 → 终态断言红）。夹具：HP 10、不按；mania 是 60 个 80 ms 间隔的物件（见 `modeFailerOsz`），taiko、catch 是 12 个 400 ms 间隔的。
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
  // 不列为拔线（等价变异）：读代码的推断，未直接测量。`finishRun` 里 `onFinish` 之后到卸载之前不跑帧；卸载（`Gameplay.svelte` onMount 的清理，约 2259–2294 行）
  // 里 `cancelAnimationFrame` 取消了 rAF。所以去掉 `stopFrameLoop()` 这一行，在本用例的时间线里没有可观察的差别（第二阶段 e9：去掉后本条仍过）。
  // 本条的通过不是这一行的覆盖，是等价的结果。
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
  // 暂停：回放不弹暂停菜单，Esc 直接离开（27 号票，`Player.cs:1054-1060`）；回放的暂停是 Space（`TogglePauseReplay`，只停时钟）。
  await page.keyboard.press('Space')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'replayPaused', { timeout: 10_000 })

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

// ---------------------------------------------------------------------------------------------
// 1b-A2：物件掉落与物件层淡出。S6 / S6b osu 自然播完，S7 osu 返回键，S8 catch 自然播完。
//
// 读数：渲染器装的 `window.__owFailObjects()`（Pixi 容器的真实旋转 / 缩放 / 位置，加渲染器自己报的 θ、起点、进度、枢轴）与 `Gameplay.svelte` 的 `window.__owGameplayTrackTimeMs()`。
// 检查器在 `tests/helpers/failVisual21e.ts`（`checkOsuDropSample`、`checkCatchDropSample`）：自洽（Pixi 读回 vs 渲染器报的值，紧容差）加对独立时钟（进度 / 物件层 alpha vs
// 用 `__owGameplayTrackTimeMs()` 与失败起点手算，容差 = 斜率 × 采样间隔中位数 + 最小单位，斜率按游戏时间对墙钟 ≤ 1 算）。
// 自然播完的终点值（进度 0.5、物件层 alpha 0）来自 21d 的时钟线性减速：游戏时间在 2500 ms 墙钟里前进 ∫(1 − w/2500)dw = 1250 ms。
// ---------------------------------------------------------------------------------------------

/** 自然播完时失败那一刻在场的物件的终点进度：游戏时间前进 1250 ms / 2500 ms。容差 0.03（75 ms 游戏时间）：时钟末段几乎停住，终点值对墙钟抖动不敏感，超过它就是时钟斜坡本身变了。 */
const NATURAL_END_PROGRESS = 0.5
const NATURAL_END_PROGRESS_TOL = 0.03
/** 自然播完时物件层 alpha 的终点值 0，容差 0.05（62 ms 游戏时间）。 */
const NATURAL_END_ALPHA_TOL = 0.05

async function stageSize(page: Page): Promise<{ width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    return { width: el.clientWidth, height: el.clientHeight }
  })
}

/** 失败那一刻已经在场的物件（起点恰为失败起点）的个数、之后才进场的个数。 */
function countAtFailureAndLate(state: DropCheckState): { atFailure: number; late: number } {
  return { atFailure: state.atFailure.size, late: state.theta.size - state.atFailure.size }
}

/** 失败开始之前的最后一个采样：钩子在（渲染器在场），没有任何记录，物件层 alpha 1。 */
function expectNoDropBeforeFailure(pre: FailDropSample | null): void {
  expect(pre, '失败之前应有至少一个采样（钩子在）').not.toBeNull()
  expect(pre!.snap.failStartTrackMs, '失败之前钩子读不到起点').toBeNull()
  expect(pre!.snap.objects, '失败之前钩子没有任何物件记录').toEqual([])
  expect(pre!.snap.layerAlpha, '失败之前物件层 alpha 1').toBe(1)
}

/** 失败起点是失败那一帧的游戏时间：落在「失败后第一个采样的游戏时间往回两帧」到「这个采样的游戏时间」之间（独立时钟读数）。 */
function expectFailStartNearFirstSample(state: DropCheckState, first: FailDropSample, dt: number): void {
  const failStart = state.failStartTrackMs
  expect(failStart, '应读到失败起点').not.toBeNull()
  expect(failStart!, `失败起点 ${failStart} 不该晚于失败后第一个采样的游戏时间 ${first.track}`).toBeLessThanOrEqual(first.track + 1e-6)
  expect(failStart!, `失败起点 ${failStart} 不该比失败后第一个采样的游戏时间 ${first.track} 早过两帧（dt=${dt.toFixed(2)}）`).toBeGreaterThanOrEqual(first.track - 2 * dt * MAX_SLOPE_TRACK_PER_WALL - 1)
}

/** 自定义夹具：HP 10、AR 指定、物件行指定、不按键。音轨 8 秒。定时点的偏移缺省 0（mania 的 S10 用 1000，使小节线落在失败时刻的场上）。 */
function customFailerOsz(options: { mode: 0 | 1 | 2 | 3; label: string; setId: number; ar: number; timingOffsetMs?: number; objectLines: readonly string[] }): { name: string; mimeType: string; buffer: Buffer } {
  const { mode, label, setId, ar, objectLines, timingOffsetMs = 0 } = options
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
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:0
ApproachRate:${ar}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timingOffsetMs},500,4,1,1,100,1,0

[HitObjects]
${objectLines.join('\n')}
`
  const zipped = zipSync({ [`21e-${label}.osu`]: new TextEncoder().encode(osu), 'audio.wav': silentWav(8) })
  return { name: `21e-${label}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}
/**
 * S6 / S7 的夹具：`failerOsz()` 的 12 个圆全在 (256, 192)、间隔 400 ms。AR 9 时堆叠阈值是 600 × 0.7 = 420 ms，它们会堆叠（StackLeniency 0.7），
 * 圆的位置离开 (256, 192)（第一次跑 circle:4 的枢轴偏了 38 像素）。这里改成交替放在 x = 128 与 384：间距 256 远大于堆叠距离，不堆叠；
 * 不按键、HP 只看 miss 的次数与时刻，失败时刻不变（Node 探针：2399.5 ms）。
 */
function spreadFailerOsz(label: string): { name: string; mimeType: string; buffer: Buffer } {
  const objectLines = Array.from({ length: 12 }, (_, i) => `${i % 2 === 0 ? 128 : 384},192,${1000 + i * 400},${i === 0 ? 5 : 1},0,0:0:0:0:`)
  return customFailerOsz({ mode: 0, label, setId: -2164, ar: 9, objectLines })
}

/** `spreadFailerOsz` 的圆在画布上的枢轴（键 `circle:<序号>`，序号即物件先后）。 */
function spreadCentreOf(transform: { toCanvas: (x: number, y: number) => { x: number; y: number } }): (key: string) => { x: number; y: number } | undefined {
  return (key) => {
    if (!key.startsWith('circle:')) return undefined
    const index = Number(key.slice('circle:'.length))
    return transform.toCanvas(index % 2 === 0 ? 128 : 384, 192)
  }
}

// ---------------------------------------------------------------------------------------------
// S6 osu 实况失败：失败夹具（圆），从失败起读到自然播完之后。
// ---------------------------------------------------------------------------------------------

test('S6 osu 实况失败：失败那一刻在场与之后才进场的圆各按自己的 θ 绕圆心转、缩、下移，物件层 1250 ms 淡出；自然播完时在场的圆进度 0.5、物件层 alpha 0', async ({ page }) => {
  // 拔线：`OsuPlayfieldRenderer.render` 里的 `applyCircleFailDrop` 调用去掉（渲染器不套掉落）→ 旋转 / 缩放 / 位置断言红；
  //       `this.objectsLayer.alpha = this.failBook.layerAlpha(...)` 去掉（物件层不淡出）→ 物件层 alpha 断言红。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startFromSongSelect(page, spreadFailerOsz('osu-spread'))
  const box = await stageSize(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  // 圆的枢轴 = 圆心（不堆叠，见 `spreadFailerOsz`）。
  const centreOf = spreadCentreOf(transform)

  const { pre, samples } = await sampleFailDrop(page, 3600)
  expectNoDropBeforeFailure(pre)
  expect(samples.length, '失败后应有足够的采样').toBeGreaterThan(20)
  const dt = medianDropFrameIntervalMs(samples)
  test.info().annotations.push({ type: 'frame-interval-median-ms', description: dt.toFixed(3) })
  expect(Number.isFinite(dt)).toBe(true)

  const state = newDropCheckState()
  let liveReadings = 0
  let maxProgress = 0
  for (const sample of samples) {
    expect(Math.abs(sample.snap.canvasScale / transform.scale - 1), 'canvasScale 应等于独立换算的画布缩放').toBeLessThan(1e-3)
    checkOsuDropSample(sample, state, { dt }, centreOf)
    for (const o of sample.snap.objects) {
      // 进度取记录（离场之后记录仍在，`checkOsuDropSample` 每个采样都对独立时钟核过）；在场读数只数在场的。
      maxProgress = Math.max(maxProgress, o.progress)
      if (o.live) liveReadings += 1
    }
  }
  expectFailStartNearFirstSample(state, samples[0]!, dt)
  const counts = countAtFailureAndLate(state)
  test.info().annotations.push({ type: 'objects', description: `atFailure=${counts.atFailure} late=${counts.late} liveReadings=${liveReadings} maxProgress=${maxProgress.toFixed(3)}` })
  expect(counts.atFailure, '失败那一刻应有在场的圆').toBeGreaterThanOrEqual(1)
  expect(counts.late, '失败后游戏时间还前进 1250 ms，应有之后才进场的圆').toBeGreaterThanOrEqual(1)
  expect(liveReadings, '应检查过足够多的（采样, 在场物件）读数').toBeGreaterThan(20)
  expect(maxProgress, '应观察到明显的掉落进度').toBeGreaterThan(0.4)

  // 自然播完：失败那一刻在场的圆进度 ≈ 0.5，物件层 alpha ≈ 0。
  const last = samples[samples.length - 1]!
  expect(last.snap.layerAlpha, '自然播完之后物件层 alpha').toBeLessThanOrEqual(NATURAL_END_ALPHA_TOL)
  for (const o of last.snap.objects.filter((x) => state.atFailure.has(x.key))) {
    expect(Math.abs(o.progress - NATURAL_END_PROGRESS), `${o.key} 自然播完时进度 ${o.progress}`).toBeLessThanOrEqual(NATURAL_END_PROGRESS_TOL)
  }
  await waitForFailMenu(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S6b osu 实况失败：滑条（主体与其余部件两个容器、头圈）、转盘与圆混合的夹具，覆盖三种枢轴。
// ---------------------------------------------------------------------------------------------

test('S6b osu 实况失败：滑条（三个容器同一组值）、转盘、圆各绕自己的枢轴（头 / 中心 / 圆心）转、缩、下移，物件层淡出', async ({ page }) => {
  // 拔线：同 S6；另：`applySliderFailDrop` 只套主体容器不套其余部件容器 → 滑条 `parts` 读数的旋转断言红；`applySpinnerFailDrop` 去掉 → 转盘读数红。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  // 圆 idx0 (100,100)@1000、idx1 (400,100)@1400、idx2 (100,300)@1800、idx3 (400,300)@2200、idx4 (300,100)@2400；滑条 idx0 头 (200,300)@2700（头圈是圆 idx5）；
  // 转盘 idx0 (256,192)@2700–8700；圆 idx6 (256,100)@3500、idx7 (256,300)@6500。一个都不按，HP 10。
  // 失败时刻由第五次 miss 定：圆 idx4 的 miss（2400 + 199.5），Node 探针 2599.5 ms。头圈要在场：它的可见窗口是 [2700 − 600, 2700 + 200]，失败时在窗口里，余量约 300 ms。
  // 第一版（头圈 2200、圆 2600）失败在 2700 ms，头圈 2400 ms 就消失了，head 容器读不到；失败时刻由头圈自己的 miss 决定，离它消失只差 0.5 ms，也不行。
  const objectLines = [
    '100,100,1000,5,0,0:0:0:0:',
    '400,100,1400,1,0,0:0:0:0:',
    '100,300,1800,1,0,0:0:0:0:',
    '400,300,2200,1,0,0:0:0:0:',
    '300,100,2400,1,0,0:0:0:0:',
    '200,300,2700,2,0,L|350:300,1,150',
    '256,192,2700,12,0,8700,0:0:0:0:',
    '256,100,3500,1,0,0:0:0:0:',
    '256,300,6500,5,0,0:0:0:0:',
  ]
  await startFromSongSelect(page, customFailerOsz({ mode: 0, label: 'osu-mixed', setId: -2161, ar: 9, objectLines }))
  const box = await stageSize(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const circles = [
    [100, 100], // 圆 0
    [400, 100], // 圆 1
    [100, 300], // 圆 2
    [400, 300], // 圆 3
    [300, 100], // 圆 4（第五次 miss，失败时刻）
    [200, 300], // 圆 5：滑条头圈（枢轴按滑条头算，键是 slider:0）
    [256, 100], // 圆 6
    [256, 300], // 圆 7
  ] as const
  const pivotOf = (key: string): { x: number; y: number } | undefined => {
    const [kind, indexText] = key.split(':') as [string, string]
    const index = Number(indexText)
    if (kind === 'circle') {
      const c = circles[index]
      return c ? transform.toCanvas(c[0], c[1]) : undefined
    }
    if (kind === 'slider') return index === 0 ? transform.toCanvas(200, 300) : undefined
    if (kind === 'spinner') return index === 0 ? transform.toCanvas(256, 192) : undefined
    return undefined
  }

  const { pre, samples } = await sampleFailDrop(page, 3600)
  expectNoDropBeforeFailure(pre)
  expect(samples.length).toBeGreaterThan(20)
  const dt = medianDropFrameIntervalMs(samples)
  test.info().annotations.push({ type: 'frame-interval-median-ms', description: dt.toFixed(3) })

  const state = newDropCheckState()
  const seenKinds = new Set<string>()
  const sliderContainerNames = new Set<string>()
  for (const sample of samples) {
    checkOsuDropSample(sample, state, { dt }, pivotOf)
    for (const o of sample.snap.objects) {
      if (!o.live) continue
      seenKinds.add(o.key.split(':')[0]!)
      if (o.key.startsWith('slider:')) for (const c of o.containers) sliderContainerNames.add(c.name)
    }
  }
  expectFailStartNearFirstSample(state, samples[0]!, dt)
  test.info().annotations.push({ type: 'kinds', description: [...seenKinds].join(',') + ' slider containers=' + [...sliderContainerNames].join(',') })
  // 三种物件都应在场被检查过；滑条的三个容器（主体、其余部件、头圈）都读到过。
  expect(seenKinds.has('circle'), '应检查过圆').toBe(true)
  expect(seenKinds.has('slider'), '应检查过滑条（失败那一刻滑条在场）').toBe(true)
  expect(seenKinds.has('spinner'), '应检查过转盘（失败那一刻转盘在场）').toBe(true)
  expect([...sliderContainerNames].sort(), '滑条的三个容器').toEqual(['body', 'head', 'parts'])
  const last = samples[samples.length - 1]!
  expect(last.snap.layerAlpha, '自然播完之后物件层 alpha').toBeLessThanOrEqual(NATURAL_END_ALPHA_TOL)
  await waitForFailMenu(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S7 osu 演出中按返回键：下一帧所有物件进度 1、物件层 alpha 0。
// ---------------------------------------------------------------------------------------------

test('S7 osu 演出中按返回键：约 500 ms 时按 Escape，之后每个物件进度 1（旋转 θ、缩放 0.5、下移 400）、物件层 alpha 0，并保持', async ({ page }) => {
  // 拔线：`Gameplay.svelte` 的 `finishFailAnimation` 分支不传 `terminal: true`（去掉那一行 `setFailDrop`）→ 终态读数的进度、物件层 alpha 断言红。
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startFromSongSelect(page, spreadFailerOsz('osu-spread-s7'))
  const box = await stageSize(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const centreOf = spreadCentreOf(transform)

  const { pre, samples } = await sampleFailDrop(page, 500)
  expectNoDropBeforeFailure(pre)
  const dt = medianDropFrameIntervalMs(samples)
  // 按下之前还是进行中：没有 terminal，进度没到 1，物件层 alpha 在 0 与 1 之间。
  const before = samples[samples.length - 1]!
  expect(before.snap.terminal, '按返回键之前不是终态').toBe(false)
  for (const o of before.snap.objects) expect(o.progress, `${o.key} 按返回键之前进度未满`).toBeLessThan(0.9)
  expect(before.snap.layerAlpha, '按返回键之前物件层还没淡完').toBeGreaterThan(0)

  await page.keyboard.press('Escape')
  await nextFrame(page)
  await nextFrame(page)
  const after = await readFailDrop(page)
  expect(after, '钩子应在').not.toBeNull()
  expect(after!.snap.terminal, '按返回键之后钩子应报 terminal').toBe(true)
  expect(after!.snap.failStartTrackMs, '起点还是失败那一刻').toBe(before.snap.failStartTrackMs)
  const state = newDropCheckState()
  checkOsuDropSample(after!, state, { dt, terminal: true }, centreOf)
  expect(after!.snap.objects.filter((o) => o.live).length, '终态时应有在场的物件被检查').toBeGreaterThanOrEqual(1)
  expect(after!.snap.layerAlpha, '终态物件层 alpha').toBe(0)
  for (const o of after!.snap.objects) expect(o.progress, `${o.key} 终态进度`).toBe(1)

  // 终态保持：失败层出现之后再读，仍是终态。
  await waitForFailMenu(page)
  await nextFrame(page)
  const later = await readFailDrop(page)
  expect(later!.snap.layerAlpha, '失败层出现之后物件层 alpha 仍为 0').toBe(0)
  for (const o of later!.snap.objects) expect(o.progress, `${o.key} 失败层出现之后进度仍为 1`).toBe(1)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S8 catch 实况失败：单个果实与果实串，从失败起读到自然播完之后。
// ---------------------------------------------------------------------------------------------

test('S8 catch 实况失败：单个果实停在套用那一帧的位置、绕自己的中心转缩并下移；果实串整串绕物件区左边缘转、距离乘 s、夹角转 θp；枢轴套用之后不再随滚动变；物件层 1250 ms 淡出', async ({ page }) => {
  // 拔线：`CatchPlayfieldRenderer.failGroupInfo` 恒返回单个果实（不按 `indexInBeatmap` 分组，串里每个部件各转各的）→ 「串」的键、刚体距离 / 夹角断言红；
  //       `applyFailDrop` 去掉下移并让枢轴每帧跟着滚动（`pivots.fx = px; pivots.fy = py`、`offsetY = 0`）→ 冻结枢轴不随帧变、相邻采样枢轴的像增量、位置断言红。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  // 夹具（AR 5，下落时长 T = 1200 ms）：顶层序号 0–5 单个果实（x = 40…90，@1000…3000，接盘初始在 256 附近接不到）、序号 6 果实串（头 x = 30 @3400，一串水滴 / 小水滴，尾 x = 170）、序号 7、8 单个果实。
  // Node 里直接推进 ruleset：HP 10 不按，失败在 2608 ms 左右；失败时串的头果实与前几个部件已进入存活窗，后面的部件与序号 7、8 在失败后才进场。
  const objectLines = [
    ...Array.from({ length: 6 }, (_, i) => `${40 + i * 10},100,${1000 + i * 400},${i === 0 ? 5 : 1},0,0:0:0:0:`),
    '30,300,3400,6,0,L|130:300,1,140',
    '50,100,5000,1,0,0:0:0:0:',
    '70,100,5400,1,0,0:0:0:0:',
  ]
  await startFromSongSelect(page, customFailerOsz({ mode: 2, label: 'catch-drop', setId: -2162, ar: 5, objectLines }))
  const { pre, samples } = await sampleFailDrop(page, 3600)
  expectNoDropBeforeFailure(pre)
  expect(samples.length, '失败后应有足够的采样').toBeGreaterThan(20)
  const dt = medianDropFrameIntervalMs(samples)
  test.info().annotations.push({ type: 'frame-interval-median-ms', description: dt.toFixed(3) })

  const state = newDropCheckState()
  let canvasScale = 0
  let streamRigidChecks = 0
  let liveReadings = 0
  let maxProgress = 0
  let maxStreamParts = 0
  for (const sample of samples) {
    canvasScale = sample.snap.canvasScale
    checkCatchDropSample(sample, state, { dt })
    for (const o of sample.snap.objects) {
      if (!o.live) continue
      liveReadings += 1
      maxProgress = Math.max(maxProgress, o.progress)
      if (o.key !== 'group:6') continue
      maxStreamParts = Math.max(maxStreamParts, o.parts.length)
      // 整串是刚体（只用 Pixi 读回来的位置与渲染器报的自然位置，不用枢轴）：首尾两个部件的距离乘 s、连线转过 θ·p。
      if (o.parts.length >= 2 && o.progress > 0.05) {
        const a = o.parts[0]!
        const b = o.parts[o.parts.length - 1]!
        const ca = a.containers[0]!
        const cb = b.containers[0]!
        const beforeX = b.naturalX - a.naturalX
        const beforeY = b.naturalY - a.naturalY
        const afterX = cb.x - ca.x
        const afterY = cb.y - ca.y
        const beforeLen = Math.hypot(beforeX, beforeY)
        if (beforeLen > 20) {
          near(Math.hypot(afterX, afterY), expectedDropScaleFactor(o.progress) * beforeLen, 0.002 * beforeLen + 0.05, `串 w=${sample.w.toFixed(0)} 首尾部件距离`)
          let dAngle = Math.atan2(afterY, afterX) - Math.atan2(beforeY, beforeX)
          dAngle = Math.atan2(Math.sin(dAngle), Math.cos(dAngle))
          near(dAngle, (o.thetaDeg * o.progress * Math.PI) / 180, 2e-3, `串 w=${sample.w.toFixed(0)} 首尾部件连线转过的角度（弧度）`)
          streamRigidChecks += 1
        }
      }
    }
  }
  expectFailStartNearFirstSample(state, samples[0]!, dt)
  const counts = countAtFailureAndLate(state)
  test.info().annotations.push({ type: 'objects', description: `atFailure=${counts.atFailure} late=${counts.late} liveReadings=${liveReadings} maxProgress=${maxProgress.toFixed(3)} streamRigidChecks=${streamRigidChecks} maxStreamParts=${maxStreamParts}` })
  expect(counts.atFailure, '失败那一刻应有在场的顶层物件').toBeGreaterThanOrEqual(1)
  expect(counts.late, '失败后游戏时间还前进 1250 ms，应有之后才进场的顶层物件').toBeGreaterThanOrEqual(1)
  expect(liveReadings, '应检查过足够多的（采样, 在场物件）读数').toBeGreaterThan(20)
  expect(maxProgress, '应观察到明显的掉落进度').toBeGreaterThan(0.4)

  // 分组：夹具里序号 6 是果实串，序号 0–5、7、8 是单个果实。串只出现 `group:6`，从不出现 `fruit:6`；每个单个果实恰一个部件（检查器里已核）；串同时有多个部件。
  const keys = [...state.theta.keys()]
  expect(keys, '串的键').toContain('group:6')
  expect(keys, '串里的部件不该被当成单个果实').not.toContain('fruit:6')
  expect(keys.filter((k) => k.startsWith('fruit:')).length, '应观察到单个果实').toBeGreaterThanOrEqual(1)
  expect(maxStreamParts, '串在场时应同时有多个部件').toBeGreaterThanOrEqual(3)
  expect(streamRigidChecks, '应做过足够多次整串刚体检查').toBeGreaterThan(5)
  // 下面的滚动照常走：（滚动算出的）枢轴下移了 画布缩放 × 440 / 1200 × Δ游戏时间。
  checkCatchScrollUnderneath(state, canvasScale, 1200)

  // 自然播完：失败那一刻在场的顶层物件进度 ≈ 0.5，物件层 alpha ≈ 0。
  const last = samples[samples.length - 1]!
  expect(last.snap.layerAlpha, '自然播完之后物件层 alpha').toBeLessThanOrEqual(NATURAL_END_ALPHA_TOL)
  for (const o of last.snap.objects.filter((x) => state.atFailure.has(x.key))) {
    expect(Math.abs(o.progress - NATURAL_END_PROGRESS), `${o.key} 自然播完时进度 ${o.progress}`).toBeLessThanOrEqual(NATURAL_END_PROGRESS_TOL)
  }
  await waitForFailMenu(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S9 taiko 实况失败（1b-B1）：失败那一刻在场的打击音符、鼓卷、摇铃各按自己的 θ 绕枢轴转、缩、下移，枢轴冻在套用那一帧；物件层 1250 ms 淡出；
// 判定文字的世界 alpha 等于它自己的 alpha（它不在物件层里）。
// ---------------------------------------------------------------------------------------------

/** taiko 的 barHeight（画布像素），手写的官方公式（`TaikoPlayfieldAdjustmentContainer.cs:36-56`）：高 × min(200/768 × 宽高比修正, 1/3)。 */
function taikoBarHeightOf(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}

/**
 * S9 夹具（taiko，HP 10，不按键）：鼓卷 1000 起、长 700 px，时长 700 / (1.4 × 100) × 500 = 2500 ms（滑条时长公式；probe 的 endTime 3500 与之一致），结束于 3500；摇铃 1000–3400；
 * 打击音符 1000、1400、…、3000 与 3300。失败时刻由 `TaikoRuleset.advance` 推进定出（约 3562 ms，即鼓卷结束之后）；那一刻鼓卷、摇铃、3300 的音符都在场；
 * 自然播完的游戏时间约 4812 ms，在 8 秒音轨之内。第二阶段实跑确认失败时刻与在场物件（「失败那一刻在场」的断言会报）。
 */
const TAIKO_DROP_LINES = [
  '256,192,1000,2,0,L|956:192,1,700',
  '256,192,1000,12,0,3400,0:0:0:0:',
  ...Array.from({ length: 6 }, (_, i) => `256,192,${1000 + i * 400},${i === 0 ? 5 : 1},0,0:0:0:0:`),
  '256,192,3300,1,0,0:0:0:0:',
  // 18b（D298）：漏判的打击音符判定后 100 ms 淡出并离场，3300 的那个在失败时刻（约 3562）已不在场。3450 的音符此时还没过 Ok 窗口（3450 + 120 = 3570），
  // 保证失败那一刻有在场的打击音符；它也不晚于鼓卷结束（3500），不改变谱面的有效长度，失败时刻（HP 消耗速率随长度变）不动。
  '256,192,3450,1,0,0:0:0:0:',
]

test('S9 taiko 实况失败：失败那一刻在场的打击音符、鼓卷、摇铃各绕自己的枢轴转、缩、下移（枢轴冻在套用那一帧）；物件层 1250 ms 淡出；判定文字的世界 alpha 等于自己的 alpha', async ({ page }) => {
  // 拔线：
  //   `TaikoPlayfieldRenderer` 的三处 `applyFailDrop` 调用（`renderHit` / `renderDrumRoll` / `renderSwell` 末尾）去掉（不套掉落）→ 三种物件的旋转、缩放、位置断言红；
  //   `applyFailDrop` 每帧把冻结枢轴重置成这一帧的位置（枢轴不冻结，跟着滚动走）→ 冻结枢轴在采样之间不变的断言红，位置 x 也跟着滚动走；
  //   判定文字挂回物件层（`acquireFloatingText` 里 `judgementLayer.addChild` 改成 `objectsLayer.addChild`）→ 判定文字的世界 alpha 随物件层淡，与它自己的 alpha 不等 → 红；
  //   物件层不淡（`render` 里 `objectsLayer.alpha = failBook.layerAlpha(…)` 去掉）→ 物件层 alpha 断言红；
  //   静态部件跟着物件层淡（`render` 里 `objectsLayer.alpha` 那一行后面把 `bar`、`hitTarget`、`drumBody` 的 alpha 也设成物件层的）→ 下面的静态部件断言红。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  // 静态部件的读数要 Pixi 应用的初始化钩子，必须在页面加载前装上（见 `installPixiAppCapture`）。
  await installPixiAppCapture(page)
  await startFromSongSelect(page, customFailerOsz({ mode: 1, label: 'taiko-drop', setId: -2163, ar: 5, objectLines: TAIKO_DROP_LINES }))
  const box = await stageSize(page)
  // 1 个官方单位 = barHeight / 200 个画布像素：下移 400 个单位就是 400 × 它。
  const unit = taikoBarHeightOf(box.width, box.height) / 200
  const { pre, samples } = await sampleFailDrop(page, 3600, undefined, { taikoParts: true })
  expectNoDropBeforeFailure(pre)
  expect(samples.length, '失败后应有足够的采样').toBeGreaterThan(20)
  const dt = medianDropFrameIntervalMs(samples)
  test.info().annotations.push({ type: 'frame-interval-median-ms', description: dt.toFixed(3) })

  const state = newDropCheckState()
  let liveReadings = 0
  let maxProgress = 0
  let maxPivotShift = 0
  let textReadings = 0
  for (const sample of samples) {
    near(sample.snap.canvasScale, unit, 1e-3 * unit, 'canvasScale 应等于 barHeight / 200（手写公式）')
    checkTaikoDropSample(sample, state, { dt })
    for (const o of sample.snap.objects) {
      // 进度取记录（同 S6：`checkTaikoDropSample` 每个采样都对独立时钟核过）。在场读数只数在场的。
      maxProgress = Math.max(maxProgress, o.progress)
      if (!o.live) continue
      liveReadings += 1
      // 不失败时的枢轴还在滚；冻结枢轴与它之间的距离说明冻结确实在起作用（否则冻结没被检验到）。
      if (o.pivot !== null && o.pivotFrozen !== null) maxPivotShift = Math.max(maxPivotShift, Math.hypot(o.pivot.x - o.pivotFrozen.x, o.pivot.y - o.pivotFrozen.y))
    }
    textReadings += sample.snap.judgementTexts?.length ?? 0
  }
  expectFailStartNearFirstSample(state, samples[0]!, dt)
  const kinds = new Set([...state.atFailure].map((k) => k.slice(0, k.indexOf(':'))))
  test.info().annotations.push({ type: 'objects', description: `atFailure=${[...state.atFailure].join(',')} liveReadings=${liveReadings} maxProgress=${maxProgress.toFixed(3)} maxPivotShift=${maxPivotShift.toFixed(1)} textReadings=${textReadings}` })
  expect(kinds.has('hit'), '失败那一刻应有在场的打击音符').toBe(true)
  expect(kinds.has('drumRoll'), '失败那一刻应有在场的鼓卷').toBe(true)
  expect(kinds.has('swell'), '失败那一刻应有在场的摇铃').toBe(true)
  // 在场窗口短：鼓卷、摇铃在结束 +200 / +300 ms 之后释放，失败时刻是鼓卷结束后 62.5 ms（探针），所以在场只剩约 140 ms 游戏时间、13 个读数。
  expect(liveReadings, '应检查过足够多的（采样, 在场物件）读数').toBeGreaterThan(5)
  expect(maxProgress, '应观察到明显的掉落进度（记录里的进度，自然播完时为 0.5）').toBeGreaterThan(0.4)
  expect(maxPivotShift, '套用之后不失败时的枢轴还在滚，冻结枢轴应与它分开').toBeGreaterThan(5)
  expect(textReadings, '应有仍在飘的判定文字（物件层淡出期间核它的世界 alpha）').toBeGreaterThan(0)

  // 静态部件（leader 2026-10-29 裁定 1）：轨道条、判定圈、鼓面不淡出、不移动。失败之后两个窗口（墙钟 e≈1250、e≈2400，从第一个失败采样起算）里，
  // 每个采样的 alpha 与舞台内的局部位置都等于失败前的读数，且窗口里没有渲染中的打击物件（`__owVisibility().objects` 为空，`live` 全为假）。
  // 读数是真实 Pixi 状态（`installPixiAppCapture` 拿到的应用，沿场景树找 `taiko-objects` 所在的舞台）。官方里判定区与鼓面不随失败淡出（失败只作用于物件层，
  // `FailAnimationContainer.cs:133`），所以它们的 alpha 与局部位置在失败前后应是同一个值。
  // 拔线（第二阶段 e21）：`render` 里让这三件跟着物件层淡（`bar`、`hitTarget`、`drumBody` 的 alpha 设成 `objectsLayer.alpha`）→ 下面的 alpha 断言红。
  const base = pre?.parts
  expect(base, '失败前应读到 taiko 静态部件（需要 installPixiAppCapture 装上的 Pixi 应用）').toBeDefined()
  for (const key of ['bar', 'hitTarget', 'drum'] as const) {
    expect(base![key].width, `${key} 失败前应画出了东西（局部包围盒宽度 > 0）`).toBeGreaterThan(0)
    expect(base![key].alpha, `${key} 失败前 alpha 应为正`).toBeGreaterThan(0)
  }
  const origin = samples[0]!.w
  const staticWindows: Array<{ name: string; lo: number; hi: number }> = [
    { name: 'e≈1250', lo: 1150, hi: 1350 },
    { name: 'e≈2400', lo: 2300, hi: 2500 },
  ]
  const staticCounts: Record<string, number> = {}
  let maxAlphaDev = 0
  let maxPosDev = 0
  for (const win of staticWindows) {
    const inWin = samples.filter((s) => s.w - origin >= win.lo && s.w - origin <= win.hi)
    staticCounts[win.name] = inWin.length
    expect(inWin.length, `${win.name} 窗口里应有采样`).toBeGreaterThan(0)
    for (const s of inWin) {
      expect(s.parts, `${win.name} 采样应读到静态部件`).toBeDefined()
      for (const key of ['bar', 'hitTarget', 'drum'] as const) {
        const want = base![key]
        const got = s.parts![key]
        const dAlpha = Math.abs(got.alpha - want.alpha)
        const dPos = Math.max(Math.abs(got.x - want.x), Math.abs(got.y - want.y))
        maxAlphaDev = Math.max(maxAlphaDev, dAlpha)
        maxPosDev = Math.max(maxPosDev, dPos)
        expect(dAlpha, `${win.name} ${key} alpha：失败前 ${want.alpha}，实际 ${got.alpha}`).toBeLessThanOrEqual(1e-6)
        expect(dPos, `${win.name} ${key} 局部位置：失败前 (${want.x}, ${want.y})，实际 (${got.x}, ${got.y})`).toBeLessThanOrEqual(1e-6)
      }
      expect(s.onScreen, `${win.name} 不应有渲染中的打击物件（实际 ${s.onScreen} 个）`).toBe(0)
      expect(s.snap.objects.filter((o) => o.live).map((o) => o.key), `${win.name} 不应有在场的物件`).toEqual([])
    }
  }
  const fmtPart = (p: { alpha: number; x: number; y: number; width: number }): string => `alpha ${p.alpha}, 局部 (${p.x.toFixed(1)}, ${p.y.toFixed(1)}), 包围宽 ${p.width.toFixed(1)}`
  test.info().annotations.push({
    type: 'static-parts',
    description: `失败前 bar: ${fmtPart(base!.bar)}；hitTarget: ${fmtPart(base!.hitTarget)}；drum: ${fmtPart(base!.drum)}；窗口采样 ${JSON.stringify(staticCounts)}；窗口内最大 alpha 偏差 ${maxAlphaDev}、最大位置偏差 ${maxPosDev}`,
  })

  // 自然播完：失败那一刻在场的物件进度 ≈ 0.5，物件层 alpha ≈ 0。
  const last = samples[samples.length - 1]!
  expect(last.snap.layerAlpha, '自然播完之后物件层 alpha').toBeLessThanOrEqual(NATURAL_END_ALPHA_TOL)
  for (const o of last.snap.objects.filter((x) => state.atFailure.has(x.key))) {
    expect(Math.abs(o.progress - NATURAL_END_PROGRESS), `${o.key} 自然播完时进度 ${o.progress}`).toBeLessThanOrEqual(NATURAL_END_PROGRESS_TOL)
  }
  await waitForFailMenu(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// S10 mania 实况失败（1b-B2）：失败那一刻在场的音符、长条、小节线各绕自己的枢轴（底边中点；长条是头那一端）转、缩、下移，枢轴冻在套用那一帧；
// 物件层不淡出（alpha 恒为 1）。
// ---------------------------------------------------------------------------------------------

/**
 * S10 夹具（mania，HP 10，不按键）：列 0（x = 64）60 个 tap，1000 起、间隔 80 ms（与 `modeFailerOsz` 的 mania 节奏相同）；列 1（x = 192）一条长条 1700–2800，不按。
 * 定时点偏移 1000：4/4、500 ms 一拍，小节线在 1000、3000、5000…。偏移 0 时的线在 2000，而失败时刻 2031.5 之前它的 relative 已小于 0，`renderBarLines` 会剔除它，那一刻场上就没有小节线。
 * 失败时刻（Node 探针：`ManiaRuleset` 逐毫秒 advance、不按键，不开浏览器）是 2031.5 ms。mania 的被动掉血恒为 0，血量只由判定罚（`healthProcessor.ts` 的 `ManiaHealthProcessor`）：
 * miss 罚 (HP + 1) × 0.0075，长条的头与尾减半。不按键，判定都是 miss，失败时刻由这些罚血的累计决定。
 */
const MANIA_DROP_LINES = [
  ...Array.from({ length: 60 }, (_, i) => `64,192,${1000 + i * 80},${i === 0 ? 5 : 1},0,0:0:0:0:`),
  '192,192,1700,128,0,2800:0:0:0:0:',
]

test('S10 mania 实况失败：失败那一刻在场的音符、长条、小节线各绕自己的枢轴转、缩、下移（枢轴冻在套用那一帧）；物件层不淡出（alpha 恒为 1）', async ({ page }) => {
  // 拔线：
  //   `ManiaPlayfieldRenderer` 的音符、长条分支与小节线分支都不套掉落（`renderObjects` 与 `renderBarLines` 里的 `applyFailDropSprite` / `applyFailDropHold` 调用去掉）
  //     → 「进度 > 0 但没有冻结枢轴（掉落没套上）」的断言红（任一种物件在场且进度 > 0 时即红）；
  //   枢轴不冻结（`applyFailDropSprite`、`applyFailDropHold` 每帧把冻结枢轴改成这一帧的底边中点）→ 冻结枢轴在采样之间不变的断言红，位置 y 跟着滚动走；
  //   物件层照 osu 那样淡出（`render` 里写 `notesLayer.alpha = failBook.layerAlpha(trackTimeMs)`）→ 层 alpha 断言红（读数 < 1）；
  //   小节线不掉（只去掉 `renderBarLines` 里 `applyFailDropSprite('barLine', …)` 那一处）→ 小节线的「进度 > 0 但没有冻结枢轴」断言红（记录还在，精灵不动）；
  //   下移不乘画布缩放（`failDropPose(…, FAIL_DROP_OFFSET_Y * this.layout.gameScale)` 去掉 gameScale，两处）→ 容器 y 的「冻结枢轴 + 下移」断言红；
  //     浏览器里画布一般不是 1024×768，gameScale ≠ 1，这一条在那时才红（单测用 512×384 的一条专门测它）。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startFromSongSelect(page, customFailerOsz({ mode: 3, label: 'mania-drop', setId: -2165, ar: 9, timingOffsetMs: 1000, objectLines: MANIA_DROP_LINES }))
  const { pre, samples } = await sampleFailDrop(page, 3600)
  expectNoDropBeforeFailure(pre)
  expect(samples.length, '失败后应有足够的采样').toBeGreaterThan(20)
  const dt = medianDropFrameIntervalMs(samples)
  test.info().annotations.push({ type: 'frame-interval-median-ms', description: dt.toFixed(3) })

  const state = newDropCheckState()
  let liveReadings = 0
  let maxProgress = 0
  let maxPivotShift = 0
  // 按种类收「在场且已经在掉」的读数：音符、长条、小节线各自要有一条。拔线（掉落没套上）时它们的 live 为假，这里就缺席。
  const droppingKinds = new Set<string>()
  for (const sample of samples) {
    checkManiaDropSample(sample, state, { dt })
    for (const o of sample.snap.objects) {
      // 进度取记录（`checkManiaDropSample` 每个采样都对独立时钟核过）。在场读数只数在场的。
      maxProgress = Math.max(maxProgress, o.progress)
      if (!o.live) continue
      liveReadings += 1
      if (o.progress > 0) droppingKinds.add(o.kind)
      // 不失败时的枢轴还在滚；冻结枢轴与它之间的距离说明冻结确实在起作用（否则冻结没被检验到）。
      if (o.pivot !== null && o.pivotFrozen !== null) maxPivotShift = Math.max(maxPivotShift, Math.hypot(o.pivot.x - o.pivotFrozen.x, o.pivot.y - o.pivotFrozen.y))
    }
  }
  // 物件层不淡出：整段采样里层 alpha 的取值集合只有 1（`checkManiaDropSample` 已逐采样核过；这里再断言一次取值集合）。
  expect([...new Set(samples.map((s) => s.snap.layerAlpha))], '整段采样里物件层 alpha（mania 不淡出）').toEqual([1])
  expectFailStartNearFirstSample(state, samples[0]!, dt)
  const kinds = new Set([...state.atFailure].map((k) => k.slice(0, k.indexOf(':'))))
  test.info().annotations.push({ type: 'objects', description: `atFailure=${[...state.atFailure].join(',')} liveReadings=${liveReadings} maxProgress=${maxProgress.toFixed(3)} maxPivotShift=${maxPivotShift.toFixed(1)}` })
  expect(kinds.has('note'), '失败那一刻应有在场的音符').toBe(true)
  expect(kinds.has('hold'), '失败那一刻应有在场的长条（这里不按，失败时尾还没到，长条一直在场）').toBe(true)
  expect(kinds.has('barLine'), '失败那一刻应有在场的小节线').toBe(true)
  expect(liveReadings, '应检查过足够多的（采样, 在场物件）读数').toBeGreaterThan(5)
  // 按种类：音符、长条、小节线各自至少有一条「在场且已经在掉」的读数。只靠 `liveReadings` 时，少拔的一种会被其它两种的读数盖住（b2e1x 实测整份绿）。
  for (const kind of ['note', 'hold', 'barLine']) {
    expect(droppingKinds.has(kind), `${kind} 应有至少一条在场且进度 > 0 的读数（掉落套上了）`).toBe(true)
  }
  expect(maxProgress, '应观察到明显的掉落进度（记录里的进度，自然播完时为 0.5）').toBeGreaterThan(0.4)
  expect(maxPivotShift, '套用之后不失败时的枢轴还在滚，冻结枢轴应与它分开').toBeGreaterThan(5)

  // 自然播完：还在场的、失败那一刻就在的物件，进度 ≈ 0.5。判定过的音符在游戏时间「判定时刻之后 200 ms」（`renderObjects` 的 `disappear`，
  // 游戏时间上的生命期，失败中照旧）消失，消失之后 `live` 为假，不在这里核；小节线没有判定状态，一直在场到播完，所以至少有它。
  const last = samples[samples.length - 1]!
  const endLive = last.snap.objects.filter((x) => x.live && state.atFailure.has(x.key))
  expect(endLive.map((x) => x.kind), '自然播完时仍在场的失败那一刻的物件里应有小节线').toContain('barLine')
  for (const o of endLive) {
    expect(Math.abs(o.progress - NATURAL_END_PROGRESS), `${o.key} 自然播完时进度 ${o.progress}`).toBeLessThanOrEqual(NATURAL_END_PROGRESS_TOL)
  }
  await waitForFailMenu(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

