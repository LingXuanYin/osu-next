// 05c：游玩内 kiai 星幕喷泉与 `StarFountains` 设置的端到端。
//
// 逻辑本身（触发的边沿语义、发射参数、发射音规则、粒子运动学、层序、贴图来源）都在 `src/**/*.test.mts` 里用可控时钟与可注入随机数精确断言；
// 本文件只证明真实入口下的接线：设置页的开关与持久化、游玩画面里的层次（读真实合成后的截图像素）、皮肤粒子（游玩与主菜单）、发射音真的走到音频通道。
//
// 粒子是随机的，所以像素判据都是「多张截图累加」，并带一个对照区证明喷泉确实在那一带喷过（没喷过时「零」不说明任何事）。
// 像素一律读 `page.screenshot()`（Chromium 合成器的真实输出），不读 canvas、不读 CSS。
//
// 已知偏离（brief 明写）：没有 `star2` 时用自绘粒子（官方此时落到 classic 层或资源库里的同名贴图，不可抄）——本文件不把它当官方行为断言。
// letterbox：本仓目前没有 letterbox 层，「喷泉在 letterbox 之上」这一半层次无从测起（见票面回报）。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildSolidColorPng, toneWav } from './helpers/menu05b'
import { decodePng } from './helpers/pngTools'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { zipSync } from 'fflate'
import {
  KIAI_AT_MS,
  buildFountainOsz,
  buildStar2Osk,
  burstShots,
  closeSettings,
  countInDisc,
  countInRect,
  countShootStarts,
  importSkinViaSettings,
  installAudioSourceStartCapture,
  isGreen,
  isRed,
  isViolet,
  readSourceStarts,
  setCheckboxInSettings,
  saveShotsForReview,
  startOszFromSongSelect,
  sumOver,
  waitTrackAtLeast,
  type Decoded,
  type Rect,
} from './helpers/fountain05c'

declare global {
  interface Window {
    __owMenuSeekTrackMs?: (ms: number) => void
  }
}

const STAGE_W = 1280
const STAGE_H = 720
/** 官方 CS 0 的圆圈半径：`OBJECT_RADIUS(64) × (1 − 0.7 × (CS − 5) / 5) / 2` = 54.4（谱面像素）。 */
const CIRCLE_RADIUS_OSU_PX_CS0 = 64 * ((1 + 0.7) / 2)

const STAR_TOGGLE = 'settings-star-fountains-toggle'
/** 设置写回 IndexedDB 的防抖是 300 ms；刷新前要等它落盘。 */
const PERSIST_WAIT_MS = 800

/** 左座喷出的粒子在 kiai 起点后前 0.2 s 一带（x < 240，在播放场左缘 256 之外）；底边留出进度条之类的 HUD。 */
const LEFT_COLUMN: Rect = { x0: 20, y0: 460, x1: 240, y1: 690 }

interface Geometry {
  /** 画布里圆圈的圆心（谱面坐标 → 画布）。 */
  circleOsu: { x: number; y: number }
  circleCentre: { x: number; y: number }
  circleRadiusPx: number
}

/** 圆圈放在播放场左缘、屏幕高度约 300 处——左座粒子在 kiai 起点后约 0.38 s 经过这一带；镜像处（右座）当对照。 */
function geometry(): Geometry {
  const transform = createOsuPlayfieldTransform(STAGE_W, STAGE_H)
  const osuY = Math.round(transform.toOsuPixel(0, 300).y)
  const centre = transform.toCanvas(0, osuY)
  return { circleOsu: { x: 0, y: osuY }, circleCentre: centre, circleRadiusPx: CIRCLE_RADIUS_OSU_PX_CS0 * transform.scale }
}

async function openSettingsFromMenu(page: Page): Promise<void> {
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

test('设置：星幕喷泉在 游玩 → 通用 小节、默认开；关掉后刷新仍关；设置搜索能搜到', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await openSettingsFromMenu(page)

  const toggle = page.getByTestId(STAR_TOGGLE)
  await toggle.scrollIntoViewIfNeeded()
  await expect(toggle, '默认开').toBeChecked()
  await expect(page.getByTestId('settings-subsection-gameplay-general').getByTestId(STAR_TOGGLE), '在 游玩 → 通用 小节里').toHaveCount(1)

  await page.getByTestId('settings-search').fill('星幕')
  await expect(toggle, '搜「星幕」时开关仍可见').toBeVisible()
  await page.getByTestId('settings-search').fill('')

  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await closeSettings(page)
  await page.waitForTimeout(PERSIST_WAIT_MS) // 设置写回有 300 ms 防抖（store.ts bindPersistence）

  await page.reload()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await openSettingsFromMenu(page)
  const afterReload = page.getByTestId(STAR_TOGGLE)
  await afterReload.scrollIntoViewIfNeeded()
  await expect(afterReload, '刷新之后仍是关').not.toBeChecked()

  expect(errors).toEqual([])
})

test('游玩内喷泉（默认开）：粒子在 Overlay 以外的故事板之上、播放场与故事板 Overlay 层之下；发射音触发一次', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installAudioSourceStartCapture(page)
  const g = geometry()
  const osz = buildFountainOsz({
    title: '05c layering',
    underlay: true,
    // Overlay 层的深灰矩形：左上角在故事板 (440, 260)，页面坐标 (820, 390)（故事板 4:3 区域 960 x 720 居中，缩放 1.5，左边留 160）；
    // 向右下铺到 4:3 区域的右缘 x = 1120 与屏底，盖住右座喷泉前 0.3 s 的飞行带。左座在它的镜像位置（x <= 460）没有 Overlay，当对照。
    overlayRectFrom: { x: 440, y: 260 },
    circles: { x: g.circleOsu.x, y: g.circleOsu.y, times: [KIAI_AT_MS + 300, KIAI_AT_MS + 500, KIAI_AT_MS + 700] },
  })
  await gotoSongSelect(page)
  await startOszFromSongSelect(page, osz, 'layering.osz')

  const stage = await page.getByTestId('playfield-stage').boundingBox()
  expect(stage, '舞台是整个视口（圆圈与区域的坐标按它算）').toMatchObject({ x: 0, y: 0, width: STAGE_W, height: STAGE_H })

  // 基线：kiai 之前，这些区域里没有紫色（HUD、圆圈、光标都不是紫的）。
  // 左座的 CONTROL_RECT 与右座被 Overlay 盖住的 COVERED_RECT 左右镜像（以屏中线为轴），喷泉前 0.3 s 的飞行带落在里面。
  const COVERED_RECT: Rect = { x0: STAGE_W - 255, y0: 400, x1: STAGE_W - 165, y1: 700 }
  const CONTROL_RECT: Rect = { x0: 165, y0: 400, x1: 255, y1: 700 }
  // 圆圈：只看圆环带（避开正中心的连击数与判定字），只取圆圈还挂在屏上的那些张（kiai 起点后 1 s 内；之后三个圆圈相继消失）。
  const R = g.circleRadiusPx
  const circleRing = (png: Decoded) => countInDisc(png, g.circleCentre.x, g.circleCentre.y, R * 0.6, isViolet, R * 0.3)
  const controlRing = (png: Decoded) => countInDisc(png, STAGE_W - g.circleCentre.x, g.circleCentre.y, R * 0.6, isViolet, R * 0.3)
  await waitTrackAtLeast(page, KIAI_AT_MS - 600)
  const baseline = await burstShots(page, KIAI_AT_MS - 600, KIAI_AT_MS - 100, 2)
  expect(baseline.length).toBeGreaterThan(0)
  expect(
    sumOver(baseline, (p) => countInRect(p, LEFT_COLUMN, isViolet) + countInRect(p, COVERED_RECT, isViolet) + countInRect(p, CONTROL_RECT, isViolet) + circleRing(p) + controlRing(p)),
    'kiai 之前这些区域里没有紫色',
  ).toBe(0)

  const shots = await burstShots(page, KIAI_AT_MS + 60, KIAI_AT_MS + 1500, 24)
  test.info().annotations.push({ type: 'shots', description: `${shots.length} 张，谱面时间 ${shots.map((s) => Math.round(s.trackMs)).join(',')}` })
  saveShotsForReview(shots, 'layering')
  expect(shots.length).toBeGreaterThanOrEqual(3)
  console.log(`[05c] layering 截图 ${shots.length} 张：谱面时间 ${shots.map((s) => Math.round(s.trackMs)).join(',')}`)
  const early = shots.filter((s) => s.trackMs <= KIAI_AT_MS + 1000)

  const overUnderlay = sumOver(shots, (p) => countInRect(p, LEFT_COLUMN, isViolet))
  const control = sumOver(shots, (p) => countInRect(p, CONTROL_RECT, isViolet))
  const underOverlay = sumOver(shots, (p) => countInRect(p, COVERED_RECT, isViolet))
  const controlOnRight = sumOver(early, controlRing)
  const overCircle = sumOver(early, circleRing)
  console.log(`[05c] layering 像素数：左座一带 ${overUnderlay}，对照区 ${control}，Overlay 矩形 ${underOverlay}，右座同高度对照环带 ${controlOnRight}，圆圈环带 ${overCircle}`)

  // ① 喷泉在 Overlay 以外的故事板之上：左座一带（被整屏深灰的 Foreground 层垫着）读到紫色粒子。
  expect(overUnderlay, `左座一带的紫色像素数（${shots.length} 张累加）`).toBeGreaterThanOrEqual(150)

  // ② 故事板 Overlay 层画在喷泉之上：右座被 Overlay 盖住的飞行带里一个紫色像素也没有；对照：左座镜像位置（没有 Overlay）读得到粒子。
  expect(control, `对照区（左座镜像位置，没有 Overlay）的紫色像素数（${shots.length} 张累加）`).toBeGreaterThanOrEqual(150)
  expect(underOverlay, `Overlay 矩形内的紫色像素数（${shots.length} 张累加）`).toBe(0)

  // ③ 播放场画在喷泉之上：圆圈（实心、不透明）盖住了经过它的粒子——对照：镜像位置（右座同一高度，没有圆圈）读得到粒子。
  expect(controlOnRight, `对照区（右座同高度）的紫色像素数（${early.length} 张累加）`).toBeGreaterThanOrEqual(25)
  expect(overCircle, `圆圈环带内的紫色像素数（${early.length} 张累加）`).toBe(0)

  // 发射音：kiai 起点那一次发射触发了一次发射音（一次性、不循环、合成时长吻合）。
  expect(countShootStarts(await readSourceStarts(page))).toBe(1)

  expect(errors).toEqual([])
})

test('关掉 starFountains：同一份谱面、同一批区域里一个粒子也没有，也没有发射音', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installAudioSourceStartCapture(page)
  const g = geometry()
  const osz = buildFountainOsz({
    title: '05c switched off',
    underlay: true,
    circles: { x: g.circleOsu.x, y: g.circleOsu.y, times: [KIAI_AT_MS + 300, KIAI_AT_MS + 500, KIAI_AT_MS + 700] },
  })
  await gotoSongSelect(page)
  await setCheckboxInSettings(page, STAR_TOGGLE, false)
  await startOszFromSongSelect(page, osz, 'off.osz')

  const shots = await burstShots(page, KIAI_AT_MS + 60, KIAI_AT_MS + 1500, 14)
  expect(shots.length).toBeGreaterThanOrEqual(4)
  const right: Rect = { x0: STAGE_W - 240, y0: 460, x1: STAGE_W - 20, y1: 690 }
  const anywhere = sumOver(shots, (p) => countInRect(p, LEFT_COLUMN, isViolet) + countInRect(p, right, isViolet))
  expect(anywhere, '左右座前半段飞行的区域里没有紫色').toBe(0)
  expect(countShootStarts(await readSourceStarts(page)), '没有发射就没有发射音').toBe(0)

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------
// 皮肤粒子（`star2`）：导入的 .osk 与谱面自带层
// ---------------------------------------------------------------------------

const GREEN: readonly [number, number, number] = [0, 255, 0]
const RED: readonly [number, number, number] = [255, 0, 0]

async function runSkinParticleCase(
  page: Page,
  options: { title: string; beatmapStar2: boolean; beatmapSkinsSwitch: boolean },
): Promise<{ green: number; red: number; violet: number; shots: number }> {
  await installTrackTimeCapture(page)
  const osz = buildFountainOsz({
    title: options.title,
    underlay: true,
    files: options.beatmapStar2 ? { 'star2.png': buildSolidColorPng(16, 16, RED) } : {},
  })
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildStar2Osk(GREEN))
  if (!options.beatmapSkinsSwitch) await setCheckboxInSettings(page, 'settings-beatmap-skins-toggle', false)
  await startOszFromSongSelect(page, osz, `${options.title}.osz`)
  const shots = await burstShots(page, KIAI_AT_MS + 60, KIAI_AT_MS + 1500, 14)
  expect(shots.length).toBeGreaterThanOrEqual(4)
  saveShotsForReview(shots, options.title.replace(/\s+/g, '-'), 3)
  return {
    green: sumOver(shots, (p) => countInRect(p, LEFT_COLUMN, isGreen)),
    red: sumOver(shots, (p) => countInRect(p, LEFT_COLUMN, isRed)),
    violet: sumOver(shots, (p) => countInRect(p, LEFT_COLUMN, isViolet)),
    shots: shots.length,
  }
}

test('皮肤粒子：.osk 带 star2（纯绿）时游玩内喷泉的粒子像素来自它，不是自绘的紫色星形', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const r = await runSkinParticleCase(page, { title: '05c star2 osk', beatmapStar2: false, beatmapSkinsSwitch: true })
  expect(r.green, `绿色像素数（${r.shots} 张累加）`).toBeGreaterThanOrEqual(150)
  expect(r.violet, '自绘的紫色粒子不再出现').toBe(0)
  expect(r.red).toBe(0)
  expect(errors).toEqual([])
})

test('皮肤粒子：谱面自带 star2（纯红）、「谱面皮肤」开关开着时用谱面的（谱面与 .osk 都有时谱面优先）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const r = await runSkinParticleCase(page, { title: '05c star2 beatmap on', beatmapStar2: true, beatmapSkinsSwitch: true })
  expect(r.red, `红色像素数（${r.shots} 张累加）`).toBeGreaterThanOrEqual(150)
  expect(r.green, '.osk 的绿色粒子被谱面的盖掉').toBe(0)
  expect(r.violet).toBe(0)
  expect(errors).toEqual([])
})

test('皮肤粒子：关掉「谱面皮肤」开关后，游玩内喷泉回到 .osk 的 star2（纯绿）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const r = await runSkinParticleCase(page, { title: '05c star2 beatmap off', beatmapStar2: true, beatmapSkinsSwitch: false })
  expect(r.green, `绿色像素数（${r.shots} 张累加）`).toBeGreaterThanOrEqual(150)
  expect(r.red, '谱面自带的红色粒子不再出现').toBe(0)
  expect(r.violet).toBe(0)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------
// 主菜单喷泉：皮肤粒子只看 .osk；发射音（页面在前台才出声）；不受 starFountains 影响
// ---------------------------------------------------------------------------

/** 一份 60 BPM、kiai 从 8000 ms 起的菜单谱面；`extraFiles` 放进谱面归档（主菜单不看谱面层，用来证明它不看）。 */
function buildMenuKiaiOsz(title: string, setId: number, extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const osuText = buildMenuTestOsu({ setId, version: 'Fountain05c', title, previewTimeMs: 500, lastObjectTimeMs: 15000, kiaiPoints: [[8000, true]] })
  return Buffer.from(zipSync({ 'fixture.osu': new TextEncoder().encode(osuText), 'audio.wav': toneWav(16), ...extraFiles }))
}

/** 选歌页导入并选中，回主菜单，把播放位置 seek 到 kiai 起点前 400 ms（之后真实播放越过效果点，触发发射）。 */
async function enterMenuAtKiai(page: Page, osz: Buffer): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'menu05c.osz', mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await page.evaluate(() => window.__owMenuSeekTrackMs?.(7600))
}

test('主菜单喷泉：粒子来自 .osk 的 star2（纯绿），谱面自带的 star2（纯红）不影响主菜单', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildStar2Osk(GREEN))
  await enterMenuAtKiai(page, buildMenuKiaiOsz('05c menu skin particle', 820511, { 'star2.png': buildSolidColorPng(16, 16, RED) }))

  const skinParticle = page.locator('[data-testid="main-menu"] .star-fountain-particle[data-skin-particle="true"]').first()
  await expect(skinParticle, '喷泉粒子换成了皮肤贴图').toBeVisible({ timeout: 8000 })
  const expectedUri = `data:image/png;base64,${Buffer.from(buildSolidColorPng(16, 16, GREEN)).toString('base64')}`
  expect(await skinParticle.evaluate((el) => getComputedStyle(el).backgroundImage), '背景图是 .osk 里那份 PNG 的原字节').toContain(expectedUri)

  // 喷泉的活动范围：屏幕下 60%（右上角的通知角标是红色的，不能算进来）。
  const whole: Rect = { x0: 0, y0: 300, x1: 1280, y1: 720 }
  let green = 0
  let red = 0
  for (let i = 0; i < 6; i++) {
    const png = decodePng(await page.screenshot())
    green += countInRect(png, whole, isGreen)
    red += countInRect(png, whole, isRed)
  }
  expect(green, '主菜单里读到绿色粒子像素').toBeGreaterThanOrEqual(60)
  expect(red, '谱面自带的红色 star2 不进主菜单').toBe(0)

  expect(errors).toEqual([])
})

test('主菜单喷泉：starFountains 关闭时照常喷发、照常出发射音（不受该设置影响）', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await installAudioSourceStartCapture(page)
  await gotoSongSelect(page)
  await setCheckboxInSettings(page, STAR_TOGGLE, false)
  await enterMenuAtKiai(page, buildMenuKiaiOsz('05c menu switched off', 820512))

  await expect(page.locator('[data-testid="main-menu"] .star-fountain-particle').first(), '喷泉照常喷').toBeVisible({ timeout: 8000 })
  await expect.poll(async () => countShootStarts(await readSourceStarts(page)), { timeout: 8000, message: '发射音照常出' }).toBeGreaterThanOrEqual(1)

  expect(errors).toEqual([])
})

test('主菜单喷泉：页面不在前台（document.hasFocus() 为假）时照常喷发，但不出发射音', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await installAudioSourceStartCapture(page)
  await page.addInitScript(() => {
    Document.prototype.hasFocus = () => false
  })
  await gotoSongSelect(page)
  await enterMenuAtKiai(page, buildMenuKiaiOsz('05c menu in background', 820513))

  await expect(page.locator('[data-testid="main-menu"] .star-fountain-particle').first(), '喷泉照常喷').toBeVisible({ timeout: 8000 })
  // 粒子出来之后再等一阵（粒子寿命 ≤ 1 s，发射音若要出，在发射那一帧就出了）。
  await page.waitForTimeout(2000)
  expect(countShootStarts(await readSourceStarts(page)), '后台时没有发射音').toBe(0)

  expect(errors).toEqual([])
})
