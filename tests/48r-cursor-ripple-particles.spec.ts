// 48r：旧版皮肤的 `cursor-ripple` 与 `star2`（光标粒子）经真实入口的端到端：首页 → 设置页导入自造 `.osk` → 选歌页导入自造 `.osz` → 开始 → 游玩。
//
// 断言读两类东西，都不是公式副本：
//   - 钩子 `__owOsuCursorLayer`（渲染器这一帧真正写进 Pixi 节点的值）：涟漪的来源与纹理像素宽、粒子的颜色 / 朝向 / 精灵数；
//   - 真实画布截图的像素（`page.screenshot()` 解码）：青色圆环（涟漪）与橙色粒子（`StarBreakAdditive` × 白色星）确实画在按下 / 光标处。
// 期望值只来自本文件写的官方公式（出处注在旁边，`pinned-b11b274d`），不 import 产品里被测的曲线函数。
//
// 官方：涟漪 `OsuLegacySkinTransformer.cs:221-241`、`CursorRippleVisualiser.cs:72-90`（直径 = 图的显示尺寸 × 光标尺寸 × (0.1 + 0.9 × OutQuad(t / 700))，透明度 1 → 0）；
// 粒子 `:243-247`、`LegacyCursorParticles.cs:46-52`（`StarBreakAdditive`、`ScaleAdjust × 1.6`）、`:56`（break 路每秒 20 个）、`:72-73`（break 路绑 `IsBreakTime`）。
//
// 拔线：先红后绿由节点单测满足（`src/modes/osu/OsuPlayfieldRenderer.cursorRipple.test.mts`、`OsuPlayfieldRenderer.cursorParticles.test.mts`、`osuCursorParticles.test.mts`）；
// 这里的端到端只证明接线（设置页 → 导入皮肤 → 游玩）与像素。
// 截图：设了环境变量 `OW_48R_SHOTS` 时把 PNG 写进那个目录（视觉验证用）。

import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import type { OsuCursorReading } from '../src/modes/osu/osuCursorLayer.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { importSkinViaSettings, disableBreakLighten } from './helpers/catch19f-page'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { applySettings17c, playGeometry, readCursor, type Play17c } from './helpers/osu17c-fixtures'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { decodePng } from './helpers/skin39d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { RIPPLE_PX, STAR_BREAK_ADDITIVE, STAR_PX, buildSkinOsk39f, lateObjectOsz, rippleSkinFiles, starSkinFiles } from './helpers/skin48r'

test.setTimeout(120_000)

type Img = ReturnType<typeof decodePng>

const outQuad = (p: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 2)

async function startPlay(page: Page, osk: Buffer | null, name: string, ripple: boolean): Promise<Play17c> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page)
  // 涟漪默认关；自动尺寸关（光标尺寸取设置的 1，期望值少一个因子）。
  await applySettings17c(page, { ripple, autoSize: false })
  if (osk) await importSkinViaSettings(page, osk, `${name}.osk`)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: lateObjectOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(400)
  await waitForNextRenderFrame(page)
  return playGeometry(page)
}

async function shot(page: Page, name: string): Promise<Img> {
  const png = await page.screenshot()
  const dir = process.env.OW_48R_SHOTS
  if (dir) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${name}.png`), png)
  }
  return decodePng(png)
}

function note(label: string, value: string): void {
  test.info().annotations.push({ type: label, description: value })
}

/** 窗口里满足谓词的像素数与外接框。 */
function scan(img: Img, cx: number, cy: number, half: number, pred: (p: readonly number[]) => boolean): { count: number; minX: number; maxX: number; minY: number; maxY: number } {
  let count = 0
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let y = Math.max(0, Math.floor(cy - half)); y <= Math.min(img.height - 1, Math.ceil(cy + half)); y++) {
    for (let x = Math.max(0, Math.floor(cx - half)); x <= Math.min(img.width - 1, Math.ceil(cx + half)); x++) {
      if (!pred(img.getPixel(x, y))) continue
      count++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return { count, minX, maxX, minY, maxY }
}

/** 青色圆环加色叠在深色背景上：绿、蓝通道明显高于红。 */
const isCyan = (p: readonly number[]): boolean => p[1]! > 90 && p[2]! > 90 && p[0]! < 0.6 * Math.min(p[1]!, p[2]!)
/** 橙色粒子（255, 128, 0）按透明度叠在深色背景上：红通道明显高于蓝。 */
const isOrange = (p: readonly number[]): boolean => p[0]! > 120 && p[0]! > p[2]! + 80 && p[1]! > p[2]! + 20

test('cursor-ripple：皮肤带这张图时，开涟漪后按下，读到皮肤的涟漪（纹理 96 px、直径随 OutQuad），画布上出现青色圆环', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay(page, buildSkinOsk39f(rippleSkinFiles()), '48r-ripple', true)
  const at = play.toClient(150, 120)
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(500) // 光标到位
  await page.keyboard.down('z')
  await page.waitForTimeout(150)
  const img = await shot(page, 'ripple-skin')
  const reading = await readCursor(page)
  await page.keyboard.up('z')

  expect(reading.ripples.length, '一次按下一圈').toBe(1)
  const ripple = reading.ripples[0]!
  expect(ripple.source, '涟漪的纹理来自皮肤').toBe('skin')
  expect(ripple.textureWidthPx, '精灵挂的就是皮肤的那张 96 px 的图').toBe(RIPPLE_PX)
  // 官方：直径 = 图的显示尺寸 96 × 光标尺寸 1 ×（0.1 + 0.9 × OutQuad(t / 700)），透明度 1 → 0 线性（`CursorRippleVisualiser.cs:84-89`）。
  const t = ripple.elapsedMs / 700
  expect(ripple.widthPx, `已过 ${ripple.elapsedMs.toFixed(0)} ms 的宽`).toBeCloseTo(RIPPLE_PX * (0.1 + 0.9 * outQuad(t)) * play.scale, 1)
  expect(ripple.alpha, `已过 ${ripple.elapsedMs.toFixed(0)} ms 的 alpha`).toBeCloseTo(1 - t, 2)
  note('ripple', `elapsed ${ripple.elapsedMs.toFixed(0)} ms，宽 ${ripple.widthPx.toFixed(1)} px，alpha ${ripple.alpha.toFixed(2)}`)

  // 像素：按下处周围找得到青色圆环（截图与读数相差几十毫秒，只量「有、且大小量级对」）。
  const box = scan(img, at.x, at.y, RIPPLE_PX * play.scale, isCyan)
  expect(box.count, '截图里按下处有青色圆环').toBeGreaterThan(40)
  const measured = box.maxX - box.minX + 1
  expect(measured, `圆环外径 ${measured}px 与读数宽 ${ripple.widthPx.toFixed(0)}px 同量级`).toBeGreaterThan(ripple.widthPx * 0.5)
  expect(measured).toBeLessThan(ripple.widthPx * 1.8)
  // 皮肤带图时没有画成内置的细环：内置环是 128 的细线，皮肤环是 96 px 里 8 px 宽，线宽粗得多。
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('cursor-ripple：「光标涟漪」设置关着时，皮肤带图也不出涟漪', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay(page, buildSkinOsk39f(rippleSkinFiles()), '48r-ripple-off', false)
  const at = play.toClient(150, 120)
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(300)
  await page.keyboard.down('z')
  await page.waitForTimeout(150)
  expect((await readCursor(page)).ripples.length).toBe(0)
  await page.keyboard.up('z')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('没有 cursor-ripple 与 star2 的皮肤：涟漪是内置的环，光标层没有粒子节点；break 里动光标也没有粒子', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay(page, buildSkinOsk39f({}), '48r-neither', true)
  const at = play.toClient(150, 120)
  await page.mouse.move(at.x - 120, at.y - 60)
  await page.mouse.move(at.x, at.y, { steps: 12 })
  await page.keyboard.down('z')
  await page.waitForTimeout(120)
  const reading = await readCursor(page)
  await page.keyboard.up('z')
  expect(reading.ripples.length).toBe(1)
  expect(reading.ripples[0]!.source, '没带 cursor-ripple：内置环').toBe('builtin')
  expect(reading.particles.nodeCount, '没带 star2：没有粒子节点').toBe(0)
  expect(reading.particles.parts.length).toBe(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('star2：皮肤带这张图时，开局之前（break）动光标出粒子：80 个预建精灵、颜色 = StarBreakAdditive、加色、只有 break 路；画布上出现橙色粒子', async ({ page }) => {
  const errors = collectPageErrors(page)
  const osk = buildSkinOsk39f(starSkinFiles(), { colours: { StarBreakAdditive: STAR_BREAK_ADDITIVE.join(',') } })
  const play = await startPlay(page, osk, '48r-star', false)
  const centre = play.toClient(256, 192)
  const nodeCount = (await readCursor(page)).particles.nodeCount
  expect(nodeCount, '预建的粒子精灵：break 路 20 + kiai 路 60').toBe(80)

  // 在游玩区中央画圈：光标一直在动，粒子从光标当前位置出生。
  let best: OsuCursorReading | null = null
  const t0 = Date.now()
  let img: Img | null = null
  let step = 0
  while (Date.now() - t0 < 1500) {
    const a = (step++ / 12) * Math.PI * 2
    await page.mouse.move(centre.x + 90 * Math.cos(a), centre.y + 60 * Math.sin(a))
    // 每一步（移动 + 读钩子）的往返几十毫秒，按步数定时刻不可靠；过了 700 ms 截一次（此时光标已动了一阵，break 路的粒子在场）。
    if (img === null && Date.now() - t0 > 700) img = await shot(page, 'particles-break')
    const r = await readCursor(page)
    if (best === null || r.particles.parts.length > best.particles.parts.length) best = r
  }
  expect(best, '采到过读数').not.toBeNull()
  const particles = best!.particles
  expect(particles.breakActive, '开局之前是 break').toBe(true)
  expect(particles.kiaiActive, '谱面没有 kiai').toBe(false)
  expect(particles.parts.length, '动光标时 break 路有粒子在场').toBeGreaterThan(3)
  expect(particles.parts.length, 'break 路最多 20 个').toBeLessThanOrEqual(20)
  expect(particles.tint, 'StarBreakAdditive (255, 128, 0)').toBe(0xff8000)
  for (const p of particles.parts) {
    expect(p.spewer).toBe('break')
    expect(p.blend, '加色').toBe('add')
    expect(p.textureWidthPx, '精灵挂的是皮肤的 40 px 星').toBe(STAR_PX)
    // 官方：显示尺寸 = 像素 40 / 1.6 = 25 osu px，乘粒子自己的缩放 [0, 2) 与画布缩放（`LegacyCursorParticles.cs:51`、`ParticleSpewer.cs:189-190`）。
    expect(p.widthPx, '粒子宽 ≤ 25 × 2 × 画布缩放').toBeLessThanOrEqual(25 * 2 * play.scale + 1e-6)
    expect(p.alpha).toBeGreaterThan(0)
    expect(p.alpha).toBeLessThanOrEqual(1)
  }
  note('particles', `${particles.parts.length} 个在场（break 路），最大宽 ${Math.max(...particles.parts.map((p) => p.widthPx)).toFixed(1)} px`)

  expect(img, '截了图').not.toBeNull()
  const orange = scan(img!, centre.x, centre.y, 220 * (play.scale / 1.5), isOrange)
  expect(orange.count, '截图里光标周围有橙色粒子').toBeGreaterThan(20)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
