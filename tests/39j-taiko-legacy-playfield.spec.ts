// 39j 号票：taiko 导入旧版皮肤（鼓面、判定圈、左右轨道条、鼓卷 tick、摇铃与剩余次数数字、卷轴、kiai 光、载入时灰阶、`Version` 语义）端到端。
//
// 合同：`.scratch/rebuild/issues/39j-taiko-legacy-playfield-skin.md` 文末 Agent Brief。官方出处 `pinned-b11b274d`：`LegacyInputDrum.cs`、`TaikoLegacyHitTarget.cs`、
// `TaikoLegacyPlayfieldBackgroundRight.cs`、`LegacySwell.cs`、`LegacyTaikoScroller.cs`、`LegacyKiaiGlow.cs`、`LegacyKiaiFlashingDrawable.cs`、`LegacyTextureLoaderStore.cs`。
//
// 断言纪律：预期值由本 spec 里手写的官方公式 / 官方常量给出，不 import 产品里的计算函数；读数取真实 Pixi 节点状态（`__owVisibility`、`__owTaikoEffects`）与 `page.screenshot()` 的真实像素。
// 夹具（`tests/helpers/skin39j.ts`）全是脚本生成的纯色 PNG / 合成 WAV / 自造谱面，纯 ASCII 命名。
// 已知偏离（票面 Agent Brief「Desired behavior」开头）：官方在门满足而组件内部缺图时取 classic 皮肤的贴图，本仓用内置外观当替身、内置里没有对应零件的不画；
// 本 spec 的缺图用例断言的是这个偏离后的行为，不把「那一张为空」当官方行为。
//
// 本 spec 不覆盖：回放 / 自动游玩下旧版鼓面随按键亮起——等 25e 段 1（回放 / 自动游玩的按键流）并入集成分支后补（本票搁置）。

import { test, expect } from '@playwright/test'
import {
  buildMapOsz,
  buildOsk,
  closeTo,
  digitFiles,
  DIGIT_RGB,
  hitSoundLog,
  importSkin,
  layoutOf,
  newSession,
  pause,
  pixelAt,

  readSwells,
  readVis,
  resume,
  ring,
  seekPaused,
  shot,
  solid,
  startGame,
  stageBox,
  stripes,
  waitTrackPrecise,
  type Decoded,
  type Rgb,
  type StageBox,
  type TaikoVis,
} from './helpers/skin39j'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'

const SWELL_FILES = (): Record<string, Buffer> => ({
  'spinner-circle.png': solid(120, 120, [255, 128, 0]),
  'spinner-warning.png': solid(80, 80, [255, 0, 255]),
  'spinner-approachcircle.png': ring(200, 0.92, [0, 255, 255]),
  'spinner-osu.png': solid(100, 100, [255, 255, 0]),
  ...digitFiles(),
})

const SLIDER_FILES = (): Record<string, Buffer> => ({
  'taiko-slider.png': stripes(64, 32, 0.25, [255, 0, 255], [40, 40, 80]),
  'taiko-slider-fail.png': stripes(64, 32, 0.25, [0, 255, 255], [80, 40, 40]),
})

const isMagenta = (p: Rgb): boolean => p[0] > 150 && p[2] > 150 && p[1] < 90
const isCyan = (p: Rgb): boolean => p[1] > 150 && p[2] > 150 && p[0] < 90

/** 一行上满足 `test` 的连续游程（舞台坐标）。 */
function runsOnRow(img: Decoded, box: StageBox, y: number, test: (p: Rgb) => boolean): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = []
  let start = -1
  for (let x = 0; x < box.width; x++) {
    const hit = test(pixelAt(img, box, x, y))
    if (hit && start < 0) start = x
    if (!hit && start >= 0) {
      runs.push({ start, end: x - 1 })
      start = -1
    }
  }
  if (start >= 0) runs.push({ start, end: box.width - 1 })
  return runs
}

/** 把偏移归一进 (−tile, 0]。 */
function wrap(offset: number, tile: number): number {
  let v = offset % tile
  if (v > 0) v -= tile
  if (v <= -tile) v += tile
  return v
}
/** 两个偏移在 tile 的整数倍意义下的距离。 */
function wrapDistance(a: number, b: number, tile: number): number {
  const d = Math.abs((a - b) % tile)
  return Math.min(d, tile - d)
}

const DON_TINT: Rgb = [0xe0, 0x33, 0x4d]
const mult = (base: Rgb, tint: Rgb): Rgb => [Math.floor((base[0] * tint[0]) / 255), Math.floor((base[1] * tint[1]) / 255), Math.floor((base[2] * tint[2]) / 255)]
const outQuad = (x: number): number => 1 - (1 - x) * (1 - x)
const outEase = (x: number): number => x * (2 - x)

// ---------------------------------------------------------------------------------------------------------------------------------
// 载入时灰阶（官方 `LegacyTextureLoaderStore`）
// ---------------------------------------------------------------------------------------------------------------------------------

test('39j 灰阶：彩色 taikohitcircle 画出来是 don 着色 × 灰度（不混入贴图的彩色），彩色 taiko-bar-right 画出来是灰色（R = G = B）', async ({ browser }) => {
  test.setTimeout(120_000)
  const s = await newSession(browser)
  try {
    // 红 (255,0,0) 的灰度 = round(0.299 × 255) = 76；品红 (255,0,255) 的灰度 = round(0.299 × 255 + 0.114 × 255) = 105。
    await importSkin(s.page, buildOsk({ 'taikohitcircle.png': solid(128, 128, [255, 0, 0]), 'taiko-bar-right.png': solid(64, 64, [255, 0, 255]) }))
    await startGame(s.page, buildMapOsz({ setId: -39001, hits: [{ t: 2000 }, { t: 9000 }] }))
    await pause(s.page)
    await seekPaused(s.page, 2000)
    const box = await stageBox(s.page)
    const L = layoutOf(box.width, box.height)
    const img = await shot(s.page)

    const circle = pixelAt(img, box, L.hitX, L.laneY)
    const want = mult([76, 76, 76], DON_TINT)
    expect(closeTo(circle, want, 8), `音符圈中心应是 don 着色 × 灰度 76 = ${want}（没转灰阶会是 (224, 0, 0)），实际 ${circle}`).toBe(true)

    // 右条不着色：x = 900 在 2000 ms 与 4000 ms 两条小节线（x ≈ 660 与 1080）之间。
    const bar = pixelAt(img, box, 900, L.laneY - 60)
    expect(closeTo(bar, [105, 105, 105], 4), `右条应是灰色 (105, 105, 105)，实际 ${bar}（品红 (255, 0, 255) 说明没转灰阶）`).toBe(true)
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 判定圈、鼓面、鼓卷 tick、门满足的静态摆放
// ---------------------------------------------------------------------------------------------------------------------------------

test('39j 判定圈 / 鼓面 / 鼓卷 tick：有图时画贴图、尺寸与位置照官方；按键点亮只亮那一张，透明度与读数一致', async ({ browser }) => {
  test.setTimeout(120_000)
  const s = await newSession(browser)
  try {
    await importSkin(
      s.page,
      buildOsk({
        'taikobigcircle.png': solid(100, 100, [0, 0, 255]),
        'approachcircle.png': solid(128, 128, [0, 255, 0]),
        'taiko-bar-left.png': solid(180, 200, [200, 100, 0]),
        'taiko-drum-outer.png': solid(60, 50, [0, 255, 255]),
        'taiko-drum-inner.png': solid(40, 30, [255, 0, 255]),
        'sliderscorepoint.png': solid(16, 16, [255, 255, 0]),
      }),
    )
    await startGame(s.page, buildMapOsz({ setId: -39002, rolls: [{ t: 3000, length: 300 }], hits: [{ t: 12000 }] }))
    const box = await stageBox(s.page)
    const L = layoutOf(box.width, box.height)

    // 按下 d（rimLeft）后约 30 ms 暂停：画面与读数都冻在按下之后的一刻。
    await s.page.keyboard.down('d')
    await s.page.waitForTimeout(30)
    await s.page.keyboard.press('Escape')
    await expect(s.page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
    await s.page.keyboard.up('d')
    await hidePauseMenuForPixels(s.page)
    await s.page.waitForTimeout(100)

    const pressed = await readVis(s.page)
    const keys = pressed.drum.legacy?.keys
    expect(keys, '旧版鼓面应在场（有 taiko-bar-left）').toBeTruthy()
    // 官方位置表（`Version >= 2.1`，`LegacyInputDrum.cs:71-74`）：左半 Rim / Centre 在 (0, 0)；右半在半鼓内 (112.5 − 56)·1.6 = 90.4，整体镜像 ⇒ 画布 x = (180 − 90.4)·u。
    const wantAnchors = { rimLeft: 0, centreLeft: 0, centreRight: 89.6 * L.unit, rimRight: 89.6 * L.unit }
    for (const [action, x] of Object.entries(wantAnchors)) {
      const key = keys![action as keyof typeof wantAnchors]
      expect(key, `${action} 应有按键精灵`).toBeTruthy()
      expect(Math.abs(key!.x - x), `${action} 锚点 x ${key!.x}，应为 ${x}`).toBeLessThan(0.5)
      expect(Math.abs(key!.y - L.barTop), `${action} 锚点 y ${key!.y}，应为播放场顶边 ${L.barTop}`).toBeLessThan(0.5)
    }
    const a = keys!.rimLeft!.alpha
    expect(a, `按下后约 30–70 ms，外圈（rimLeft）的透明度应已升起（Out 淡入 80 ms），实际 ${a}`).toBeGreaterThan(0.3)
    expect(keys!.centreLeft!.alpha + keys!.centreRight!.alpha + keys!.rimRight!.alpha, '没按的三个键不亮').toBe(0)

    // 外圈（60 × 50 青色）只在 x ∈ (40, 60) 单位处没有内盘（40 × 30）盖着：像素 = 底图橙 (200, 100, 0) 与青 (0, 255, 255) 按读数 a 的混合。
    let img = await shot(s.page)
    const rimPx = pixelAt(img, box, 50 * L.unit, L.barTop + 25 * L.unit)
    const mix: Rgb = [200 * (1 - a), 100 * (1 - a) + 255 * a, 255 * a]
    expect(closeTo(rimPx, mix, 14), `外圈区像素应是底图橙与青按 α = ${a.toFixed(3)} 的混合 ${mix.map(Math.round)}，实际 ${rimPx}`).toBe(true)
    const baseRight = pixelAt(img, box, 150 * L.unit, L.barTop + 140 * L.unit)
    expect(closeTo(baseRight, [200, 100, 0], 6), `鼓面底图（180 × 200 单位）应是橙色 (200, 100, 0)，实际 ${baseRight}`).toBe(true)

    // 判定圈与鼓卷 tick：暂停后 seek 到 2500 ms（按键效果已过；鼓卷 3000 起，Multiplier 2.8 的物件提前约 1.9 s 入场，头在 x ≈ 534，三个 tick 在 534 / 828 / 1122，都在画面里，也不压在判定圈上）。
    await seekPaused(s.page, 2500)
    img = await shot(s.page)
    const vis = await readVis(s.page)
    expect(vis.drum.legacy?.keys.rimLeft?.alpha, '过了 230 ms，按键透明度回到 0').toBe(0)
    // `approachcircle` 128 px 原生 × 0.83 缩放，不转灰阶；绿色混在深色轨道上仍是 G 主导。
    const isGreen = (p: Rgb): boolean => p[1] > p[0] + 60 && p[1] > p[2] + 60
    let left = -1
    let right = -1
    for (let x = Math.round(L.hitX - 80); x <= Math.round(L.hitX + 80); x++) {
      if (!isGreen(pixelAt(img, box, x, L.laneY))) continue
      if (left < 0) left = x
      right = x
    }
    const wantDiameter = 128 * 0.83 * L.unit
    expect(left, `判定圈所在行应扫到 approachcircle 的绿色`).toBeGreaterThan(0)
    expect(Math.abs(right - left + 1 - wantDiameter), `approachcircle 直径 ${right - left + 1} px，应为 128 × 0.83 × ${L.unit} = ${wantDiameter.toFixed(1)}`).toBeLessThanOrEqual(5)
    expect(Math.abs((left + right) / 2 - L.hitX), `approachcircle 圆心 x ${(left + right) / 2}，应在判定线 ${L.hitX}`).toBeLessThanOrEqual(3)

    const roll = vis.objects.find((o) => o.kind === 'drumroll')
    expect(roll?.drumRoll?.ticks?.length, '鼓卷应画出至少 3 个 tick').toBeGreaterThanOrEqual(3)
    const tick = roll!.drumRoll!.ticks![2]!
    const tickPx = pixelAt(img, box, tick.x, tick.y)
    expect(closeTo(tickPx, [255, 255, 0], 14), `tick (${tick.x.toFixed(1)}, ${tick.y.toFixed(1)}) 应是 sliderscorepoint 的黄色，实际 ${tickPx}`).toBe(true)
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 门不满足 ⇒ 整个画内置；门满足而内部缺图 ⇒ 那一张回落内置
// ---------------------------------------------------------------------------------------------------------------------------------

test('39j 回落：所有门都不满足的皮肤画面与不导入皮肤逐像素一致；有 taiko-bar-left 而缺 drum-outer ⇒ 外圈回落内置的咔、内盘仍是旧版贴图', async ({ browser }) => {
  test.setTimeout(180_000)
  const map = { setId: -39003, hits: [{ t: 3300 }], rolls: [{ t: 4500, length: 300 }], swells: [{ start: 5000, end: 7000 }], kiai: { from: 1000, to: 20000 } }
  const sample = async (osk: Buffer | null): Promise<{ img: Decoded; box: StageBox; errors: string[]; legacyKeys: Record<string, unknown> | null }> => {
    const s = await newSession(browser)
    try {
      if (osk) await importSkin(s.page, osk)
      await startGame(s.page, buildMapOsz(map))
      await pause(s.page)
      await seekPaused(s.page, 3500)
      const box = await stageBox(s.page)
      const vis = await readVis(s.page)
      return { img: await shot(s.page), box, errors: s.errors, legacyKeys: (vis.drum.legacy?.keys ?? null) as Record<string, unknown> | null }
    } finally {
      await s.close()
    }
  }

  // 每个组件的门都不满足：没有 taikobigcircle、taiko-bar-right、taiko-bar-left、spinner-circle、taiko-slider、taiko-glow；组件内部的零件与 sliderscorepoint 之外的图（官方无门）都放进去。
  const ungated = buildOsk({
    'approachcircle.png': solid(128, 128, [0, 255, 0]),
    'taiko-drum-outer.png': solid(60, 50, [0, 255, 255]),
    'taiko-drum-inner.png': solid(40, 30, [255, 0, 255]),
    'taiko-bar-right-glow.png': solid(64, 64, [255, 255, 0]),
    'taiko-slider-fail.png': solid(64, 32, [255, 0, 0]),
    'spinner-warning.png': solid(80, 80, [255, 0, 255]),
    'spinner-approachcircle.png': ring(200, 0.92, [0, 255, 255]),
    'spinner-osu.png': solid(100, 100, [255, 255, 0]),
  })
  const partial = buildOsk({ 'taikobigcircle.png': solid(100, 100, [0, 0, 255]), 'taiko-bar-left.png': solid(180, 200, [200, 100, 0]), 'taiko-drum-inner.png': solid(40, 30, [255, 0, 255]) })

  const builtin = await sample(null)
  const gated = await sample(ungated)
  const part = await sample(partial)
  const L = layoutOf(builtin.box.width, builtin.box.height)

  let differing = 0
  const top = Math.floor(L.barTop - 12)
  const bottom = Math.ceil(L.barTop + L.barHeight + 12)
  for (let y = top; y <= bottom; y++) {
    for (let x = 0; x < builtin.box.width; x++) {
      const a = pixelAt(builtin.img, builtin.box, x, y)
      const b = pixelAt(gated.img, gated.box, x, y)
      if (!closeTo(a, b, 3)) differing++
    }
  }
  expect(differing, `门都不满足时播放场带（y ${top}–${bottom}）应与内置外观逐像素一致，实际有 ${differing} 个像素不同`).toBe(0)

  // 缺 drum-outer：外圈环带（距鼓面中心 65 px，内盘半径 53、外圈半径 76）与内盘区（距中心 24 px）都是内置的外圈底色（Gray 51，整圆铺在下面）——外圈回落成内置的咔；
  // 内置内盘（Gray 64）不画（旧版内盘键在，没按下时 α = 0）。对照内置鼓面：环带像素相同，内盘区是内盘底色。
  expect(part.legacyKeys, '缺 drum-outer：旧版鼓面仍在场').toBeTruthy()
  expect(part.legacyKeys!.rimLeft, '缺 drum-outer：没有外圈键精灵').toBeUndefined()
  expect(part.legacyKeys!.centreLeft, '内盘键精灵在').toBeTruthy()
  const ringX = L.barHeight * 0.45 - 65
  const ringBuiltin = pixelAt(builtin.img, builtin.box, ringX, L.laneY)
  const ringPartial = pixelAt(part.img, part.box, ringX, L.laneY)
  expect(closeTo(ringPartial, ringBuiltin, 3), `缺 drum-outer：外圈环带像素应与内置鼓面一致 ${ringBuiltin}，实际 ${ringPartial}`).toBe(true)
  expect(closeTo(ringPartial, [200, 100, 0], 20), `外圈环带不应是旧版底图的橙色，实际 ${ringPartial}`).toBe(false)
  const centreX = L.barHeight * 0.45 - 24
  const centrePartial = pixelAt(part.img, part.box, centreX, L.laneY)
  const centreBuiltin = pixelAt(builtin.img, builtin.box, centreX, L.laneY)
  expect(closeTo(centrePartial, ringPartial, 3), `内盘区应只剩外圈底色 ${ringPartial}（内置内盘不画），实际 ${centrePartial}`).toBe(true)
  expect(closeTo(centreBuiltin, ringBuiltin, 3), `对照：内置鼓面的内盘区是内盘底色，不是外圈底色，实际 ${centreBuiltin} vs ${ringBuiltin}`).toBe(false)

  expect(builtin.errors).toEqual([])
  expect(gated.errors).toEqual([])
  expect(part.errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 摇铃 LegacySwell
// ---------------------------------------------------------------------------------------------------------------------------------

test('39j 摇铃：warning 在摇铃中心起、200 ms 移到 (250, 100) 放大淡出；主体在 (250, 100)，圆盘 0.8、靶环 1.488 倍、剩余次数数字取自皮肤字形', async ({ browser }) => {
  test.setTimeout(120_000)
  const s = await newSession(browser)
  try {
    await importSkin(s.page, buildOsk(SWELL_FILES()))
    await startGame(s.page, buildMapOsz({ setId: -39005, od: 0, swells: [{ start: 2000, end: 5000 }], hits: [{ t: 9000 }] }))
    await pause(s.page)
    const box = await stageBox(s.page)
    const L = layoutOf(box.width, box.height)
    const swellOf = (v: TaikoVis) => v.objects.find((o) => o.kind === 'swell')?.taikoSwell?.legacy
    const required = (await readSwells(s.page))[0]!.requiredHits // OD 0：floor(3 s × 4.95 /s) = 14
    expect(required).toBe(14)

    // StartTime 当刻：warning 在摇铃中心（像素读真实画布）。
    await seekPaused(s.page, 2000)
    let vis = await readVis(s.page)
    let sw = swellOf(vis)
    expect(sw, '摇铃应在场且是旧版摇铃（有 spinner-circle）').toBeTruthy()
    let p = Math.min(1, Math.max(0, (vis.trackTimeMs - 2000) / 200))
    expect(sw!.warning, 'spinner-warning 在场').toBeTruthy()
    expect(Math.abs(sw!.warning!.x - 250 * p) + Math.abs(sw!.warning!.y - 100 * p), `warning 位置 (${sw!.warning!.x}, ${sw!.warning!.y})，应为 (250, 100) × ${p}`).toBeLessThan(0.5)
    const lane = vis.objects.find((o) => o.kind === 'swell')!
    const warnPx = pixelAt(await shot(s.page), box, lane.x, lane.y)
    expect(closeTo(warnPx, [255, 0, 255], 14), `StartTime 当刻摇铃中心应是 warning 的品红，实际 ${warnPx}`).toBe(true)

    // 100 ms：位置线性 125 / 50，缩放 1 + 2 × Out(0.5)、淡出 0.5。
    await seekPaused(s.page, 2100)
    vis = await readVis(s.page)
    sw = swellOf(vis)!
    p = (vis.trackTimeMs - 2000) / 200
    expect(Math.abs(sw.warning!.x - 250 * p), `warning.x ${sw.warning!.x}，应为 ${250 * p}`).toBeLessThan(0.5)
    expect(Math.abs(sw.warning!.y - 100 * p)).toBeLessThan(0.5)
    expect(Math.abs(sw.warning!.width - 80 * (1 + 2 * outEase(p))), `warning 宽 ${sw.warning!.width}，应为 80 × (1 + 2 × Out(${p})) = ${80 * (1 + 2 * outEase(p))}`).toBeLessThan(0.5)
    expect(Math.abs(sw.warning!.alpha - (1 - p))).toBeLessThan(0.01)

    // 300 ms：主体淡入完；圆盘 120 × 0.8 = 96 单位；靶环 `ResizeTo(0.08, 3000)` 再乘 1.86 × 0.8；数字 = 所需次数，缩放 1.6 − 0.6 × 14 / 14 = 1，位置 (0, 130)。
    await seekPaused(s.page, 2300)
    vis = await readVis(s.page)
    sw = swellOf(vis)!
    const tau = vis.trackTimeMs - 2000
    expect(sw.bodyAlpha, '主体 200 ms 淡入完').toBe(1)
    expect(Math.abs(sw.offset.x - 250) + Math.abs(sw.offset.y - 100), `主体偏移 (${sw.offset.x}, ${sw.offset.y})，应为 (250, 100)`).toBeLessThan(0.01)
    expect(Math.abs(sw.circle.width - 96), `圆盘宽 ${sw.circle.width}，应为 120 × 0.8 = 96`).toBeLessThan(0.1)
    const approachWant = (200 + (0.08 - 200) * (tau / 3000)) * 1.86 * 0.8
    expect(Math.abs(sw.approach!.width - approachWant), `靶环宽 ${sw.approach!.width}，应为 ${approachWant}`).toBeLessThan(0.2)
    expect(sw.approach!.alpha).toBeCloseTo(0.8, 5)
    expect(sw.digits?.text, '剩余次数').toBe('14')
    expect(sw.digits!.x).toBe(0)
    expect(sw.digits!.y).toBe(130)
    expect(Math.abs(sw.digits!.scale - 1), `数字缩放 ${sw.digits!.scale}`).toBeLessThan(0.01)

    const img = await shot(s.page)
    const cx = lane.x + 250 * L.unit
    const cy = lane.y + 100 * L.unit
    const circlePx = pixelAt(img, box, cx, cy)
    expect(closeTo(circlePx, [255, 128, 0], 12), `主体中心 (${cx.toFixed(1)}, ${cy.toFixed(1)}) 应是 spinner-circle 的橙色，实际 ${circlePx}`).toBe(true)
    // 每个字形的中心像素 = 皮肤里那个数字字形的纯色（不是内置字体、不是别的数字）。
    expect(sw.digits!.glyphs.length).toBe(2)
    sw.digits!.glyphs.forEach((g, i) => {
      const digit = Number(g.textureName.slice(-1))
      expect(digit, `第 ${i} 个字形应是 "14"[${i}] 对应的 score-N`).toBe(Number('14'[i]))
      const gx = cx + (g.x + g.width / 2) * sw.digits!.scale * L.unit
      const gy = cy + 130 * L.unit
      const px = pixelAt(img, box, gx, gy)
      expect(closeTo(px, DIGIT_RGB[digit]!, 12), `字形 ${g.textureName} 中心 (${gx.toFixed(1)}, ${gy.toFixed(1)}) 应是 ${DIGIT_RGB[digit]}，实际 ${px}`).toBe(true)
    })
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})

test('39j 摇铃：打摇铃时数字随每次命中递减、缩放逼近 1.6 − 0.6 × 剩余 / 所需；完成图按官方时间线放；清除音按名字 spinner-osu 取、不带 taiko 前缀', async ({ browser }) => {
  test.setTimeout(150_000)
  const s = await newSession(browser)
  try {
    await importSkin(s.page, buildOsk(SWELL_FILES()))
    await startGame(s.page, buildMapOsz({ setId: -39006, od: 0, swells: [{ start: 2000, end: 5000 }], hits: [{ t: 9000 }] }))
    const box = await stageBox(s.page)
    const L = layoutOf(box.width, box.height)
    const required = (await readSwells(s.page))[0]!.requiredHits
    expect(required).toBe(14)
    const digitsOf = async () => (await readVis(s.page)).objects.find((o) => o.kind === 'swell')?.taikoSwell?.legacy?.digits

    await waitTrackPrecise(s.page, 2050)
    for (let k = 1; k <= required; k++) {
      await s.page.keyboard.press(k % 2 === 1 ? 'f' : 'd') // centre / rim 必须交替
      await s.page.waitForTimeout(10)
      await s.page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
      const d = await digitsOf()
      expect(d?.text, `第 ${k} 次命中之后剩余次数应是 ${required - k}`).toBe(String(required - k))
      if (k === 7) {
        await s.page.waitForTimeout(350) // 阻尼半衰期 17.5 ms：350 ms 早已到位
        const mid = await digitsOf()
        const want = 1.6 - 0.6 * (7 / 14)
        expect(Math.abs(mid!.scale - want), `剩余 7 / 14 时数字缩放 ${mid!.scale}，应逼近 ${want}`).toBeLessThan(0.02)
      }
    }
    await s.page.waitForTimeout(250)
    const done = await digitsOf()
    expect(done?.text, '完成后剩余 0').toBe('0')
    expect(Math.abs(done!.scale - 1.6), `完成后数字缩放 ${done!.scale}，应逼近 1.6`).toBeLessThan(0.02)

    const swell = (await readSwells(s.page))[0]!
    expect(swell.judged && swell.hitsSoFar === required, '摇铃应已完成').toBe(true)
    const judgedAt = swell.pressLog[swell.pressLog.length - 1]!.timeMs

    // 清除音：普通 SampleInfo("spinner-osu")，不是 HitSampleInfo，所以不加 taiko 前缀（`LegacySwell.cs:109`、`TaikoLegacySkinTransformer.cs:241-246`）。
    const log = await hitSoundLog(s.page)
    const oneshots = log.filter((e) => e.kind === 'oneshot')
    expect(oneshots.some((e) => e.sampleNames.includes('spinner-osu')), `应有名为 spinner-osu 的清除音，实际 oneshot：${JSON.stringify(oneshots)}`).toBe(true)
    expect(log.some((e) => e.sampleNames.some((n) => /taiko.*spinner|spinner.*taiko/.test(n))), '清除音不带 taiko 前缀').toBe(false)

    // 完成图时间线：暂停后在判定时刻 + τ 取样（起点 Y = −40；240 ms Out 上移 144 到 −184、缩放 0.4 → 1；360 ms 后 300 ms 淡出；判定后 660 ms 摇铃撤掉）。
    await pause(s.page)
    for (const want of [20, 120, 240, 340, 510, 700]) {
      await seekPaused(s.page, judgedAt + want)
      const vis = await readVis(s.page)
      const t = vis.trackTimeMs - judgedAt
      const lane = vis.objects.find((o) => o.kind === 'swell')
      const sw = lane?.taikoSwell?.legacy
      // 摇铃的寿命 = max(结束 + 300, 判定 + 660)：本夹具里结束 + 300 更晚，摇铃留着但已完全透明（主体与完成图 α 都是 0）。
      if (t >= 660) {
        expect(lane === undefined || (lane.taikoSwell!.legacy!.bodyAlpha === 0 && lane.taikoSwell!.legacy!.clear!.alpha === 0), `判定后 ${t.toFixed(0)} ms（≥ 660）摇铃应已看不见`).toBe(true)
        continue
      }
      expect(sw?.clear, `判定后 ${t.toFixed(0)} ms 应有完成图读数`).toBeTruthy()
      const move = outEase(Math.min(1, t / 240))
      const wantY = -40 - 144 * move
      const wantScale = 0.4 + 0.6 * move
      const wantAlpha = t < 360 ? 1 : 1 - Math.min(1, (t - 360) / 300)
      expect(Math.abs(sw!.clear!.y - wantY), `τ = ${t.toFixed(1)}：完成图 Y ${sw!.clear!.y}，应为 ${wantY}`).toBeLessThan(0.5)
      expect(Math.abs(sw!.clear!.width - 100 * wantScale), `τ = ${t.toFixed(1)}：完成图宽 ${sw!.clear!.width}，应为 100 × ${wantScale}`).toBeLessThan(0.5)
      expect(Math.abs(sw!.clear!.alpha - wantAlpha), `τ = ${t.toFixed(1)}：完成图透明度 ${sw!.clear!.alpha}，应为 ${wantAlpha}`).toBeLessThan(0.01)
      // 主体 300 ms OutQuad 淡出：alpha = (1 − τ / 300)²（淡入早已完成）。
      const wantBody = t < 300 ? (1 - t / 300) ** 2 : 0
      expect(Math.abs(sw!.bodyAlpha - wantBody), `τ = ${t.toFixed(1)}：主体透明度 ${sw!.bodyAlpha}，应为 ${wantBody}`).toBeLessThan(0.01)
      if (wantAlpha === 1) {
        const px = pixelAt(await shot(s.page), box, lane!.x + 250 * L.unit, lane!.y + (100 + wantY) * L.unit)
        expect(closeTo(px, [255, 255, 0], 12), `τ = ${t.toFixed(1)}：完成图中心应是 spinner-osu 的黄色，实际 ${px}`).toBe(true)
      }
    }
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})

test('39j 摇铃回落：只有 spinner-osu（门 spinner-circle 不满足）⇒ 整个画内置摇铃；有 spinner-circle 而缺别的图 ⇒ 缺的那件不画（内置里没有对应零件），圆盘照画', async ({ browser }) => {
  test.setTimeout(150_000)
  const map = { setId: -39007, od: 0, swells: [{ start: 2000, end: 5000 }], hits: [{ t: 9000 }] }
  const read = async (files: Record<string, Buffer>) => {
    const s = await newSession(browser)
    try {
      await importSkin(s.page, buildOsk(files))
      await startGame(s.page, buildMapOsz(map))
      await pause(s.page)
      await seekPaused(s.page, 2300)
      const vis = await readVis(s.page)
      const swell = vis.objects.find((o) => o.kind === 'swell')
      return { swell, errors: s.errors }
    } finally {
      await s.close()
    }
  }
  const osuOnly = await read({ 'spinner-osu.png': solid(100, 100, [255, 255, 0]) })
  expect(osuOnly.swell?.taikoSwell, '内置摇铃应在场').toBeTruthy()
  expect(osuOnly.swell!.taikoSwell!.legacy, '门不满足：没有旧版摇铃').toBeUndefined()
  expect(osuOnly.swell!.taikoSwell!.iconDiameter, '内置摇铃的图标').toBeGreaterThan(0)

  const circleOnly = await read({ 'spinner-circle.png': solid(120, 120, [255, 128, 0]) })
  const legacy = circleOnly.swell?.taikoSwell?.legacy
  expect(legacy, '门满足：旧版摇铃').toBeTruthy()
  expect(legacy!.circle.width).toBeCloseTo(96, 1)
  expect(legacy!.warning, '缺 spinner-warning：不画').toBeNull()
  expect(legacy!.approach, '缺 spinner-approachcircle：不画').toBeNull()
  expect(legacy!.clear, '缺 spinner-osu：不画').toBeNull()
  expect(legacy!.digits, '缺分数字体：不画数字（已知偏离，官方此时取 classic 层的 score-N）').toBeNull()

  expect(osuOnly.errors).toEqual([])
  expect(circleOnly.errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 卷轴 LegacyTaikoScroller
// ---------------------------------------------------------------------------------------------------------------------------------

test('39j 卷轴：图案铺满、随游玩时钟每帧左移 0.1 px/ms（seek 同样计入）；暂停不动，继续后恢复', async ({ browser }) => {
  test.setTimeout(150_000)
  const s = await newSession(browser)
  try {
    await importSkin(s.page, buildOsk(SLIDER_FILES()))
    await startGame(s.page, buildMapOsz({ setId: -39008, hits: [{ t: 6000 }, { t: 12000 }] }))
    await pause(s.page)
    const box = await stageBox(s.page)
    const L = layoutOf(box.width, box.height)
    const band = L.barTop + L.barHeight / 20
    const tile = band * 2 // 64 × 32 的图：高 = 带高，宽 = 2 × 带高

    const sample = async (t: number) => {
      await seekPaused(s.page, t)
      const vis = await readVis(s.page)
      const sc = vis.scroller
      expect(sc, '门满足（taiko-slider）、没有故事板：卷轴应挂着').toBeTruthy()
      return { vis, sc: sc!, img: await shot(s.page) }
    }
    const a = await sample(1200)
    expect(Math.abs(a.sc.bandHeight - band), `带高 ${a.sc.bandHeight}，应为 播放场顶边 + 播放场高 / 20 = ${band}`).toBeLessThan(0.5)
    expect(Math.abs(a.sc.tileWidth - tile)).toBeLessThan(1)
    expect(a.sc.tileCount * a.sc.tileWidth, '拼接宽度至少是带宽的两倍').toBeGreaterThanOrEqual(2 * box.width)
    expect(a.sc.passAlpha).toBe(1)
    expect(a.sc.failAlpha).toBe(0)
    const b = await sample(1700)
    const want = wrap(a.sc.offset - 0.1 * (b.vis.trackTimeMs - a.vis.trackTimeMs), a.sc.tileWidth)
    expect(wrapDistance(b.sc.offset, want, a.sc.tileWidth), `偏移 ${a.sc.offset} → ${b.sc.offset}，推进 ${(b.vis.trackTimeMs - a.vis.trackTimeMs).toFixed(1)} ms 应是 ${want}`).toBeLessThan(0.5)

    // 截图里的图案与读数一致：每条完整的品红竖条（图案左 1/4）的左缘 = 偏移 + n × 瓦片宽，宽 = 瓦片宽 / 4。
    for (const [name, r] of [['1200', a], ['1700', b]] as const) {
      const runs = runsOnRow(r.img, box, 150, isMagenta).filter((run) => run.start > 0 && run.end < box.width - 1)
      expect(runs.length, `${name} ms：第 150 行应有至少 2 条完整的品红竖条`).toBeGreaterThanOrEqual(2)
      for (const run of runs) {
        expect(wrapDistance(run.start, r.sc.offset, r.sc.tileWidth), `${name} ms：竖条左缘 ${run.start} 应是 偏移 ${r.sc.offset} + n × ${r.sc.tileWidth}`).toBeLessThan(3)
        expect(Math.abs(run.end - run.start + 1 - r.sc.tileWidth / 4), `${name} ms：竖条宽 ${run.end - run.start + 1}，应为 ${r.sc.tileWidth / 4}`).toBeLessThan(4)
      }
    }

    // 暂停期间不动。
    await s.page.waitForTimeout(400)
    const frozen = await readVis(s.page)
    expect(frozen.trackTimeMs).toBe(b.vis.trackTimeMs)
    expect(frozen.scroller!.offset, '暂停期间图案不位移').toBe(b.sc.offset)

    // 继续后恢复：推进量 = 0.1 × 游玩时钟的推进。
    await resume(s.page)
    const r1 = await readVis(s.page)
    await s.page.waitForTimeout(500)
    const r2 = await readVis(s.page)
    const dt = r2.trackTimeMs - r1.trackTimeMs
    expect(dt, '继续后游玩时钟在走').toBeGreaterThan(200)
    const wantResume = wrap(r1.scroller!.offset - 0.1 * dt, r1.scroller!.tileWidth)
    expect(wrapDistance(r2.scroller!.offset, wantResume, r1.scroller!.tileWidth), `继续后偏移 ${r1.scroller!.offset} → ${r2.scroller!.offset}，推进 ${dt.toFixed(1)} ms 应是 ${wantResume}`).toBeLessThan(0.5)
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})

test('39j 卷轴：故意漏一个音符后画面换成 taiko-slider-fail（失败图 200 ms 淡入，通过图延迟 200 ms 后消失）', async ({ browser }) => {
  test.setTimeout(150_000)
  const s = await newSession(browser)
  try {
    await importSkin(s.page, buildOsk(SLIDER_FILES()))
    await startGame(s.page, buildMapOsz({ setId: -39009, hits: [{ t: 3000 }, { t: 12000 }] }))
    const box = await stageBox(s.page)
    // 起局后头一段时间卷轴还没铺到画面上（门禁读到第 150 行全是底色），用例原来在 startGame 之后立刻截图。等读数与画面都到位再往下：
    // 通过图的 alpha 为 1（读数），且第 150 行上有品红竖条（画面）；不靠固定的等待。通过图在 3000 ms 的音符漏掉之后才消失，所以这一等不会等到漏音之后去。
    await expect
      .poll(
        async () => {
          if ((await readVis(s.page)).scroller?.passAlpha !== 1) return 0
          return runsOnRow(await shot(s.page), box, 150, isMagenta).length
        },
        { message: '起局后卷轴应铺到画面上：通过图 alpha 为 1 且第 150 行有品红竖条', timeout: 10_000 },
      )
      .toBeGreaterThan(0)
    const before = await readVis(s.page)
    expect(before.scroller!.passAlpha).toBe(1)
    expect(before.scroller!.failAlpha).toBe(0)
    expect(runsOnRow(await shot(s.page), box, 150, isMagenta).length, '漏之前画的是通过图（品红竖条）').toBeGreaterThan(0)

    await waitTrackPrecise(s.page, 3900) // 3000 ms 的音符不按键：判定窗之后 Miss，再过 200 ms 淡入 + 200 ms 延迟都已走完
    await s.page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    const after = await readVis(s.page)
    expect(after.scroller!.failAlpha, '漏了一个音符：失败图淡入完').toBe(1)
    expect(after.scroller!.passAlpha, '通过图延迟 200 ms 后消失').toBe(0)
    const img = await shot(s.page)
    expect(runsOnRow(img, box, 150, isCyan).length, '漏了之后画的是失败图（青色竖条）').toBeGreaterThan(0)
    expect(runsOnRow(img, box, 150, isMagenta).length, '通过图不再画').toBe(0)
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})

test('39j 卷轴挂载条件：故事板非 Overlay 层 9 个不同贴图路径时挂，10 个时不挂（不画）', async ({ browser }) => {
  test.setTimeout(150_000)
  const mounted = async (sprites: number) => {
    const s = await newSession(browser)
    try {
      await importSkin(s.page, buildOsk(SLIDER_FILES()))
      await startGame(s.page, buildMapOsz({ setId: -39010 - sprites, hits: [{ t: 6000 }], storyboardSprites: sprites }))
      const box = await stageBox(s.page)
      const vis = await readVis(s.page)
      const img = await shot(s.page)
      return { scroller: vis.scroller, magenta: runsOnRow(img, box, 150, isMagenta).length, errors: s.errors }
    } finally {
      await s.close()
    }
  }
  const nine = await mounted(9)
  expect(nine.scroller, '9 个精灵：挂载').toBeTruthy()
  expect(nine.magenta, '9 个精灵：画面里有卷轴的图案').toBeGreaterThan(0)
  const ten = await mounted(10)
  expect(ten.scroller, '10 个精灵：不挂载').toBeNull()
  expect(ten.magenta, '10 个精灵：画面里没有卷轴的图案').toBe(0)
  expect(nine.errors).toEqual([])
  expect(ten.errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// kiai
// ---------------------------------------------------------------------------------------------------------------------------------

test('39j kiai：右条光 ±|dt|/200、taiko-glow 淡入 |dt|/100 / 淡出 |dt|/600、kiai 中命中放大 0.95 再 80 ms 收回、旧版音符圈在 kiai 拍上闪（逐帧录像）', async ({ browser }) => {
  test.setTimeout(150_000)
  const s = await newSession(browser)
  try {
    await importSkin(
      s.page,
      buildOsk({
        'taikohitcircle.png': solid(128, 128, [255, 255, 255]),
        'taiko-bar-right.png': solid(64, 64, [60, 60, 60]),
        'taiko-bar-right-glow.png': solid(64, 64, [255, 255, 0]),
        'taiko-glow.png': solid(200, 100, [255, 255, 255]),
      }),
    )
    // kiai 1000–3000（拍点 0、500、1000 …）；2200 的音符按下（kiai 中的命中）。
    await startGame(s.page, buildMapOsz({ setId: -39020, kiai: { from: 1000, to: 3000 }, hits: [{ t: 2200 }, { t: 9000 }] }))
    const box = await stageBox(s.page)
    const L = layoutOf(box.width, box.height)

    await s.page.evaluate(() => {
      const w = window as unknown as {
        __owTaikoEffects: () => {
          trackTimeMs: number
          legacyKiai: { barGlowAlpha: number | null; glow: { alpha: number; widthPx: number; scaleHitMs: number | null } | null }
          hits: { legacyKiaiAlpha: number | null; judgedAtMs: number | null }[]
        }
        __rec: unknown[]
        __recStop: boolean
      }
      w.__rec = []
      w.__recStop = false
      const loop = (): void => {
        const fx = w.__owTaikoEffects()
        w.__rec.push({
          t: fx.trackTimeMs,
          bar: fx.legacyKiai.barGlowAlpha,
          glow: fx.legacyKiai.glow?.alpha ?? null,
          width: fx.legacyKiai.glow?.widthPx ?? null,
          glowHit: fx.legacyKiai.glow?.scaleHitMs ?? null,
          flash: fx.hits[0]?.legacyKiaiAlpha ?? null,
          judged: fx.hits[0]?.judgedAtMs ?? null,
        })
        if (!w.__recStop) requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    await waitTrackPrecise(s.page, 2200)
    await s.page.keyboard.press('f')
    await waitTrackPrecise(s.page, 3900)
    interface Frame {
      t: number
      bar: number | null
      glow: number | null
      width: number | null
      glowHit: number | null
      flash: number | null
      judged: number | null
    }
    const frames = (await s.page.evaluate(() => {
      const w = window as unknown as { __rec: unknown[]; __recStop: boolean }
      w.__recStop = true
      return w.__rec
    })) as Frame[]
    expect(frames.length, '录到足够多的帧').toBeGreaterThan(30)

    // kiai 状态按拍采样（拍点 500 ms 一格，kiai 从 1000 拍起、到 3000 拍止）：每帧 alpha 的步进用这一帧的游玩时间增量。
    const kiaiOn = (t: number): boolean => t >= 1000 && t < 3000
    let barRising = 0
    let barFalling = 0
    let glowRising = 0
    let glowFalling = 0
    for (let i = 1; i < frames.length; i++) {
      const prev = frames[i - 1]!
      const f = frames[i]!
      const dt = Math.abs(f.t - prev.t)
      const on = kiaiOn(f.t)
      const wantBar = on ? Math.min(1, prev.bar! + dt / 200) : Math.max(0, prev.bar! - dt / 200)
      const wantGlow = on ? Math.min(1, prev.glow! + dt / 100) : Math.max(0, prev.glow! - dt / 600)
      expect(Math.abs(f.bar! - wantBar), `t = ${f.t.toFixed(1)}：右条光 ${f.bar}，应为 ${wantBar}（上一帧 ${prev.bar}，dt ${dt.toFixed(1)}）`).toBeLessThan(0.01)
      expect(Math.abs(f.glow! - wantGlow), `t = ${f.t.toFixed(1)}：taiko-glow ${f.glow}，应为 ${wantGlow}（上一帧 ${prev.glow}，dt ${dt.toFixed(1)}）`).toBeLessThan(0.01)
      if (f.bar! > prev.bar! && f.bar! < 1) barRising++
      if (f.bar! < prev.bar! && f.bar! > 0) barFalling++
      if (f.glow! > prev.glow! && f.glow! < 1) glowRising++
      if (f.glow! < prev.glow! && f.glow! > 0) glowFalling++
    }
    expect(Math.max(...frames.map((f) => f.bar!)), '右条光淡入到 1').toBe(1)
    expect(Math.max(...frames.map((f) => f.glow!)), 'taiko-glow 淡入到 1').toBe(1)
    expect(frames[frames.length - 1]!.bar, '出 kiai 200 ms 后右条光淡完').toBe(0)
    expect(frames[frames.length - 1]!.glow, '出 kiai 600 ms 后 taiko-glow 淡完').toBe(0)
    expect(barRising, '右条光是线性渐变，不是跳变（淡入）').toBeGreaterThan(0)
    expect(barFalling, '右条光是线性渐变，不是跳变（淡出）').toBeGreaterThan(0)
    expect(glowRising).toBeGreaterThan(0)
    expect(glowFalling).toBeGreaterThan(0)

    // kiai 中命中：判定那一刻放大到 0.95，80 ms OutQuad 收回到 0.8（`taiko-glow` 200 px 原生 × 缩放 × 单位）。
    // 47m：一条读数里 `t` 与 `width` 出自最近一次 render，`judged` 却是 ruleset 的实况状态（渲染器自挂的按键监听同步判定，判定时刻取按键事件的时刻）。
    // 按键落在一次 render 之后、读数之前时，这一条会把新判定和那次 render 的静止宽度凑在一起。所以宽度只按「这次 render 实际用来算缩放的命中时刻」比
    // （钩子 `legacyKiai.glow.scaleHitMs`，录成 `glowHit`），期望值仍由这里手写的官方曲线给出。
    // 产品延迟另由下面一条约束：判定第一次出现在读数里之后，从第二条录到的帧起（τ < 80 ms 时）render 必须已经按这次判定放大，晚超过一帧就红。
    const firstJudged = frames.findIndex((f) => f.judged !== null)
    expect(firstJudged, '2200 的音符应被命中判定').toBeGreaterThanOrEqual(0)
    const judged = frames[firstJudged]!.judged!
    const first = frames[firstJudged]!
    test.info().annotations.push({ type: '47m 判定首帧', description: JSON.stringify({ tau: +(first.t - judged).toFixed(2), renderSawHit: first.glowHit === judged, width: first.width }) })
    let pulsed = 0
    frames.forEach((f, i) => {
      const tau = f.t - judged
      // kiai 中只有这一个命中：render 用到的命中时刻要么没有，要么就是它，且不会早于读数里出现这次判定。
      if (i < firstJudged) expect(f.glowHit, `t = ${f.t.toFixed(1)}：判定还没出现在读数里，render 不应已有 kiai 命中（读到 ${f.glowHit}）`).toBeNull()
      else expect(f.glowHit === null || f.glowHit === judged, `t = ${f.t.toFixed(1)}：render 用来算缩放的命中时刻 ${f.glowHit}，应为 null 或判定时刻 ${judged}`).toBe(true)
      if (i > firstJudged && tau >= 0 && tau < 80) {
        expect(f.glowHit, `t = ${f.t.toFixed(1)}（判定后 ${tau.toFixed(1)} ms，判定出现在读数里之后第 ${i - firstJudged + 1} 条帧）：render 还没按这次判定放大，晚了超过一帧`).toBe(judged)
      }
      const hitTau = f.glowHit === null ? null : f.t - f.glowHit
      const scale = hitTau !== null && hitTau >= 0 && hitTau < 80 ? 0.8 + 0.15 * (1 - outQuad(hitTau / 80)) : 0.8
      expect(Math.abs(f.width! - 200 * scale * L.unit), `t = ${f.t.toFixed(1)}（判定后 ${tau.toFixed(1)} ms，render 用的命中 ${f.glowHit}）：taiko-glow 宽 ${f.width}，应为 ${200 * scale * L.unit}`).toBeLessThan(1.5)
      if (scale > 0.8) pulsed++
    })
    expect(pulsed, '命中后的 80 ms 内至少录到一帧放大').toBeGreaterThan(0)

    // 旧版音符圈的 kiai 闪：kiai 拍（提前量 0）上 0.3，接 `FadeOut(max(80, 拍长 − 80) = 420 ms, OutSine)`；非 kiai 的拍不闪。
    let flashing = 0
    for (const f of frames) {
      if (f.judged !== null || f.flash === null) continue
      const beat = Math.floor(f.t / 500) * 500
      const tau = f.t - beat
      const want = kiaiOn(beat) && tau < 420 ? 0.3 * (1 - Math.sin((tau / 420) * (Math.PI / 2))) : 0
      expect(Math.abs(f.flash - want), `t = ${f.t.toFixed(1)}（拍 ${beat} 之后 ${tau.toFixed(1)} ms）：音符圈 kiai 闪 ${f.flash}，应为 ${want}`).toBeLessThan(0.02)
      if (want > 0.05) flashing++
    }
    expect(flashing, '录到至少一帧音符圈在闪').toBeGreaterThan(0)
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Version 语义（D313、D339）
// ---------------------------------------------------------------------------------------------------------------------------------

test('39j Version：没有 skin.ini 的 .osk 取 2.7（鼓面走 ≥ 2.1 那一支）；skin.ini 没写 Version 取 1.0（旧的一支）；谱面自带的 skin.ini 不改玩家皮肤的版本（D313、D339）', async ({ browser }) => {
  test.setTimeout(180_000)
  const drumFiles = (): Record<string, Buffer> => ({
    'taiko-bar-left.png': solid(180, 200, [200, 100, 0]),
    'taiko-drum-outer.png': solid(60, 50, [0, 255, 255]),
    'taiko-drum-inner.png': solid(40, 30, [255, 0, 255]),
  })
  let setId = -39030
  /** 返回左半 Centre 键的锚点 y 相对播放场顶边的偏移（单位）。 */
  const centreOffsetUnits = async (ini: string | null, embeddedSkinIni?: string): Promise<number> => {
    const s = await newSession(browser)
    try {
      await importSkin(s.page, buildOsk(drumFiles(), ini))
      await startGame(s.page, buildMapOsz({ setId: setId--, hits: [{ t: 9000 }], embeddedSkinIni }))
      const box = await stageBox(s.page)
      const L = layoutOf(box.width, box.height)
      const vis = await readVis(s.page)
      const key = vis.drum.legacy?.keys.centreLeft
      expect(key, '旧版鼓面应在场').toBeTruthy()
      expect(s.errors).toEqual([])
      return (key!.y - L.barTop) / L.unit
    } finally {
      await s.close()
    }
  }
  // 位置表（`LegacyInputDrum.cs:69-81`）：≥ 2.1 ⇒ 左 Centre y = 0；否则 y = 31 × 1.6 = 49.6。
  expect(await centreOffsetUnits(null), '没有 skin.ini：Version 取 2.7').toBeCloseTo(0, 1)
  expect(await centreOffsetUnits('[General]\nName: 39j no version\n'), 'skin.ini 没写 Version：1.0').toBeCloseTo(49.6, 1)
  expect(await centreOffsetUnits(null, '[General]\nName: beatmap skin\nVersion: 2.0\n'), '谱面自带 skin.ini 写 Version: 2.0：不盖掉玩家皮肤的版本').toBeCloseTo(0, 1)
  expect(await centreOffsetUnits('[General]\nName: 39j v27\nVersion: 2.7\n', '[General]\nName: beatmap skin\n'), '谱面自带 skin.ini 没写 Version（解成 1.0）：不盖掉玩家皮肤的版本').toBeCloseTo(0, 1)
})

test('39j Version：没有 skin.ini 的 .osk 里同时有 fruit-ryuuta 与 fruit-catcher-idle 时，catch 取新形接盘手（D313）', async ({ browser }) => {
  test.setTimeout(120_000)
  const s = await newSession(browser)
  try {
    await importSkin(s.page, buildOsk({ 'fruit-ryuuta.png': solid(64, 32, [255, 0, 0]), 'fruit-catcher-idle.png': solid(64, 32, [0, 255, 0]) }, null))
    await startGame(s.page, buildMapOsz({ setId: -39040, mode: 2, hits: [{ t: 9000 }] }))
    await pause(s.page)
    const box = await stageBox(s.page)
    const snap = await s.page.evaluate(() => (window as unknown as { __owCatchObjects?: () => { tints: { catcher: number } } }).__owCatchObjects?.() ?? null)
    expect(snap, 'catch 钩子应存在').not.toBeNull()
    const tint = snap!.tints.catcher
    const tr = (tint >> 16) & 255
    const tg = (tint >> 8) & 255
    expect(Math.min(tr, tg), `接盘手的着色 ${tint.toString(16)} 的红 / 绿分量要够大才能区分两张图`).toBeGreaterThan(100)
    const img = await shot(s.page)
    let idle = 0
    let ryuuta = 0
    for (let y = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++) {
        const p = pixelAt(img, box, x, y)
        if (closeTo(p, [0, tg, 0], 16)) idle++
        else if (closeTo(p, [tr, 0, 0], 16)) ryuuta++
      }
    }
    expect(idle, '新形接盘手（fruit-catcher-idle，绿）应画出来').toBeGreaterThan(200)
    expect(ryuuta, '旧形接盘手（fruit-ryuuta，红）不应画出来').toBeLessThan(20)
  } finally {
    await s.close()
  }
  expect(s.errors).toEqual([])
})
