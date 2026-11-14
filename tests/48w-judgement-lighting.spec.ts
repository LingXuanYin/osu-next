// 48w：osu! 判定光（旧版皮肤的 `lighting`）经真实入口的端到端：首页 → 设置页导入自造 `.osk` → 选歌页导入自造 `.osz`、点 Mods 芯片 → 开始 → 游玩 → 页内到点按 Z 命中 → 暂停定格。
//
// 断言读两类东西，都不是公式副本：
//   - 钩子 `__owOsuFeedback().lightings`（渲染器这一帧真正写进 Pixi 节点的值）：位置、尺寸、透明度、着色、混合、所在层；
//   - 真实画布截图的像素（`page.screenshot()` 解码）：光斑那一帧（A）与光过期之后（B，暂停态 seek 到命中后 2600 ms）逐像素相减，
//     差值（= 光加色的增量）应是「强调色 × 一个公共系数」——光的颜色确实是强调色。
// 期望值只来自本文件写的官方公式（出处注在旁边，`pinned-b11b274d`），不 import 产品里被测的曲线函数。
//
// 官方：`DrawableOsuJudgement.cs:73-87`（缩放 0.8 → 1.2 用 600 ms Easing.Out，透明度 FadeIn(200)、停 200、FadeOut(1000)）、`:59`（缩放乘物件 Scale）、`:46`、`SkinnableLighting.cs:46`（命中且非 tick：强调色）；
// SY 时值色：`OsuModSynesthesia.cs:41-53`，色板 1/4 = 蓝 0x4d8cff（22l 的字面量，`beatDivisorColour.ts` 的表，这里不 import）。
//
// 拔线：先红后绿由节点单测满足（`src/modes/osu/OsuPlayfieldRenderer.judgementLighting.test.mts`、`osuJudgementLighting.test.mts`）；这里的端到端只证明接线（设置页 → 导入皮肤 → 游玩）与像素。
// 截图：设了环境变量 `OW_48W_SHOTS` 时把 PNG 写进那个目录（视觉验证用）。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import type { OsuFeedbackStatsSnapshot } from '../src/modes/osu/osuFeedbackStats.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { disableBreakLighten, importSkinViaSettings, seekPaused } from './helpers/catch19f-page'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { hitObjectScale, outQuad, pressKeyInPageAt, readFeedback, readFeedbackAt, type OsuFeedbackSnapshot } from './helpers/osu17b-fixtures'
import { playGeometry, type Play17c } from './helpers/osu17c-fixtures'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { decodePng } from './helpers/skin39d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { pauseAndClearCursor } from './helpers/synesthesia22l'
import { HIT_MS, HIT_X, HIT_Y, LIGHTING_PX, buildSkinOsk39f, lightingOsz, lightingSkinFiles, noLightingSkinFiles } from './helpers/skin48w'

test.setTimeout(120_000)

type Img = ReturnType<typeof decodePng>

/** SY 时值色板 1/4 的蓝（22l 字面量）。 */
const SY_BLUE = 0x4d8cff
const WHITE = 0xffffff

async function startPlay(page: Page, files: Record<string, Buffer>, name: string, chips: readonly string[]): Promise<Play17c> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page) // 开场之前算间奏，背景会提亮；关掉，前后两张截图的背景才一样
  await importSkinViaSettings(page, buildSkinOsk39f(files), `${name}.osk`)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: lightingOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await openSongSelectMods(page)
  for (const chip of chips) {
    const el = page.getByTestId(`mod-chip-${chip}`)
    await el.click()
    await expect(el).toHaveClass(/active/)
  }
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  return playGeometry(page)
}

async function shot(page: Page, name: string): Promise<Img> {
  const png = await page.screenshot()
  const dir = process.env.OW_48W_SHOTS
  if (dir) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${name}.png`), png)
  }
  return decodePng(png)
}

async function readStats(page: Page): Promise<OsuFeedbackStatsSnapshot> {
  const stats = await page.evaluate(() => (window as unknown as { __owOsuFeedbackStats?: () => unknown }).__owOsuFeedbackStats?.() ?? null)
  expect(stats, '钩子 __owOsuFeedbackStats 应存在（osu 渲染器已构造）').not.toBeNull()
  return stats as OsuFeedbackStatsSnapshot
}

function note(label: string, value: string): void {
  test.info().annotations.push({ type: label, description: value })
}

/** `DrawableOsuJudgement.cs:82-83`：光缩放 0.8 → 1.2 用 600 ms Out（OutQuad）；透明度 [0,200] 0 → 1、[200,400] 保持、[400,1400] 1 → 0。 */
const lightScaleAt = (dt: number): number => 0.8 + 0.4 * outQuad(dt / 600)
const lightAlphaAt = (dt: number): number => (dt < 200 ? dt / 200 : dt < 400 ? 1 : Math.max(0, 1 - (dt - 400) / 1000))

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/** 以 (cx, cy) 为心、半径 `radius` 的圆周上 8 个方向各取 3 × 3 的均值，A 减 B，每个通道取 8 个方向的中位数（环爆的粒子、文字偶尔落在个别方向，中位数不受影响）。 */
function ringDelta(a: Img, b: Img, cx: number, cy: number, radius: number): [number, number, number] {
  const perChannel: number[][] = [[], [], []]
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4
    const px = Math.round(cx + radius * Math.cos(angle))
    const py = Math.round(cy + radius * Math.sin(angle))
    for (let c = 0; c < 3; c++) {
      let sum = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += a.getPixel(px + dx, py + dy)[c]! - b.getPixel(px + dx, py + dy)[c]!
      perChannel[c]!.push(sum / 9)
    }
  }
  return [median(perChannel[0]!), median(perChannel[1]!), median(perChannel[2]!)]
}

/**
 * 真实按键命中一次（光标放在圆心，页内到点按 Z，同 39m 的命中变换用例；Autoplay 局里 Esc 是退出游玩而不是暂停，所以不用 Autoplay）、定格在命中后不久：
 * 返回命中前读到的圆的强调色、定格那一帧的读数、光那一帧（A）与光过期之后（B）两张截图。
 */
async function hitAndFreeze(page: Page, info: TestInfo, play: Play17c, name: string): Promise<{ circleTint: number; snap: OsuFeedbackSnapshot; a: Img; b: Img }> {
  const at = play.toClient(HIT_X, HIT_Y)
  await page.mouse.move(at.x, at.y)
  await waitUntilTrackTime(page, HIT_MS - 250)
  const before = await readFeedback(page)
  const circle = before.circles.find((c) => c.index === 0)
  expect(circle, '命中前圆在场').toBeDefined()
  await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: HIT_MS, maxOvershootMs: 40, maxRetries: 6 })
  await pauseAndClearCursor(page)
  // 暂停那一刻画布停在「最后一次渲染」的帧，可能就是命中之前或命中后十几毫秒（首轮：光的透明度 ≈ 0.05、截图里看不见光，或命中还没画出来）。
  // 所以暂停之后拨到命中后 150 ms 重画一帧（暂停态 seek，ruleset 保留命中、只撤销之后的判定），读数与截图都取这一帧。
  const snap = await readFeedbackAt(page, (ms) => seekPaused(page, ms), HIT_MS + 150)
  const a = await shot(page, `${name}-light`)
  await seekPaused(page, HIT_MS + 900) // 淡出途中（透明度 [400,1400] 1 → 0，缩放已近 1.2）：只留 PNG 给视觉验证看，不断言
  await shot(page, `${name}-fade`)
  await seekPaused(page, HIT_MS + 2600) // 光的寿命 1400 ms，这时早已过期
  const b = await shot(page, `${name}-after`)
  expect(play.box.width).toBeGreaterThan(0)
  return { circleTint: circle!.accentTint, snap, a, b }
}

async function expectLightingMatchesReading(page: Page, play: Play17c, snap: OsuFeedbackSnapshot, a: Img, b: Img, wantTint: number): Promise<void> {
  expect(snap.lightings.length, '命中一次，一个判定光').toBe(1)
  const light = snap.lightings[0]!
  const dt = snap.trackTimeMs - light.hitMs
  note('light', `dt ${dt.toFixed(0)} ms，宽 ${light.widthPx.toFixed(1)} px，alpha ${light.alpha.toFixed(2)}，tint ${light.tint.toString(16)}`)
  expect(dt, '定格在命中之后不久').toBeGreaterThan(0)
  expect(dt).toBeLessThan(1000)
  expect(Math.abs(light.hitMs - HIT_MS), '按键落在圆的时刻上').toBeLessThanOrEqual(40)
  expect(light.result).toBe(HitResult.Great)

  const centre = play.toCanvas(HIT_X, HIT_Y)
  expect(Math.abs(light.x - centre.x), '光在圆心').toBeLessThanOrEqual(0.5)
  expect(Math.abs(light.y - centre.y)).toBeLessThanOrEqual(0.5)
  expect(light.blend, '加色').toBe('add')
  expect(light.layer, '光留在物件层之下（只有判定文字代理到物件层之上）').toBe('below')
  // 官方 `:59`、`:82`：尺寸 = 图的显示尺寸 256 × 物件缩放 × 画布缩放 × 光自己的缩放。
  const wantWidth = LIGHTING_PX * hitObjectScale(5) * play.scale * lightScaleAt(dt)
  expect(Math.abs(light.widthPx - wantWidth), `宽 ${light.widthPx} 应为 ${wantWidth}`).toBeLessThanOrEqual(0.5 + 0.003 * wantWidth)
  expect(Math.abs(light.heightPx - wantWidth)).toBeLessThanOrEqual(0.5 + 0.003 * wantWidth)
  expect(Math.abs(light.alpha - lightAlphaAt(dt)), `alpha ${light.alpha} 应为 ${lightAlphaAt(dt)}`).toBeLessThanOrEqual(0.01)
  expect(light.tint, '着色 = 物件的强调色').toBe(wantTint)

  // 像素：光斑那一帧减去光过期之后，圆周上（圆已在命中后淡完或还很小的外圈）的差值是「强调色 × 公共系数」。
  const origin = play.toClient(HIT_X, HIT_Y)
  const delta = ringDelta(a, b, origin.x, origin.y, 0.42 * light.widthPx)
  const tint = [(light.tint >> 16) & 255, (light.tint >> 8) & 255, light.tint & 255]
  const dominant = tint.indexOf(Math.max(...tint))
  const k = delta[dominant]! / tint[dominant]!
  note('pixel', `delta ${delta.map((v) => v.toFixed(1)).join(',')}，系数 ${k.toFixed(3)}`)
  expect(delta[dominant]!, `强调色最强的通道在光斑处亮出来（差值 ${delta.map((v) => v.toFixed(1)).join(',')}）`).toBeGreaterThan(18)
  for (let c = 0; c < 3; c++) {
    expect(Math.abs(delta[c]! - k * tint[c]!), `通道 ${c}：差值 ${delta[c]!.toFixed(1)} 应是 ${k.toFixed(3)} × ${tint[c]}`).toBeLessThanOrEqual(16)
  }
  expect(page.isClosed()).toBe(false)
}

test('判定光：皮肤带 lighting，命中后在圆心出光——读数（位置、尺寸、透明度、加色、物件层之下）符合官方曲线，着色 = 圆自己的强调色（连击色），画布像素亮出这个颜色', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const play = await startPlay(page, lightingSkinFiles(), '48w-combo', [])
  const { circleTint, snap, a, b } = await hitAndFreeze(page, info, play, 'combo')
  expect(circleTint, '前提：连击色不是白（否则分不出「取了强调色」与「没着色」）').not.toBe(WHITE)
  expect(circleTint, '前提：连击色不是 SY 的蓝').not.toBe(SY_BLUE)
  await expectLightingMatchesReading(page, play, snap, a, b, circleTint)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('判定光（开 SY）：着色是该圆的时值色（3250 = 1/4 拍，蓝 0x4d8cff），不是连击色', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const play = await startPlay(page, lightingSkinFiles(), '48w-sy', ['sy'])
  const { circleTint, snap, a, b } = await hitAndFreeze(page, info, play, 'sy')
  expect(circleTint, '圆自己读到的强调色就是时值色').toBe(SY_BLUE)
  await expectLightingMatchesReading(page, play, snap, a, b, SY_BLUE)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('皮肤没带 lighting：命中照常（出了判定文字），但渲染器里没有判定光节点', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const play = await startPlay(page, noLightingSkinFiles(), '48w-none', [])
  const { snap, a } = await hitAndFreeze(page, info, play, 'none')
  expect(a.width).toBeGreaterThan(0)
  expect(snap.judgements.some((j) => j.result === HitResult.Great), '前提：真的命中过').toBe(true)
  expect(snap.lightings).toEqual([])
  expect((await readStats(page)).pools.judgementLighting).toEqual({ live: 0, free: 0 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
