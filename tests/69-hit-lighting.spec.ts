// 69：设置「游玩 → 通用 → 命中光效」（官方 `GeneralSettings.cs:33-37`，`GraphicsSettingsStrings.HitLighting`「Hit lighting」，缺省开 `OsuConfigManager.cs:146`）端到端。
//
// 官方三个读点（`pinned-b11b274d`）：
//   - osu! 判定光 `DrawableOsuJudgement.cs:75-79`：关时 `Lighting.Alpha = 0`、不播过渡；
//   - Argon 命中圈 `ArgonMainCirclePiece.cs:214-229`：开 = 闪光 `FadeTo(1, 150, OutQuint)` 之后常亮、整圈 `FadeOut(800, OutQuad)`、发光半径 `OBJECT_RADIUS × 1.2`（`:271`）；
//     关 = 闪光 150 ms 淡入再 150 ms 淡出、整圈 `FadeOut(640, OutQuad)`、发光半径 `× 0.6`；
//   - catch 接盘 `Catcher.cs:223`：关时命中不 `addLighting`（打击发光），盘上堆叠不受影响（`:220-221` 在它之前、与它无关）。
// mania、taiko 不读这个设置。
//
// 读数走钩子：`__owOsuFeedback()` 的 `lightings`（判定光）与 `circles[].flashAlpha / flashWidthPx`（渲染器这一帧真正写进 Pixi 节点的值）、`__owCatchPlate()`（盘上堆叠与打击发光）。
// 期望值是官方公式手算（出处在旁边），不 import 被测的曲线函数：
//   Argon 闪光边长 / 圆直径 = 画布 218 / 128（开：2 × ceil(32 + 76.8)）、142 / 128（关：2 × ceil(32 + 38.4)）。
//   命中后 dt ≈ 300 ms：开 → 闪光 alpha 1；关 → 闪光已在 150 + 150 ms 内淡出（OutQuint，dt ≥ 260 时 < 0.01）。
//
// 拔线：先红后绿由节点单测满足（`OsuPlayfieldRenderer.judgementLighting.test.mts`、`OsuPlayfieldRenderer.feedback.test.mts`、`CatchPlayfieldRenderer.hitLighting.test.mts`、
// `schema.hitLighting.test.mts`）；这里的端到端证明接线：设置页的开关 → 存储 → 三个渲染器。去掉设置页开关 → 第一条红；判定层 / 命中圈 / 接盘任一处不读设置 → 对应「关」那条红。
//
// 运行：node tools/local/e2e.mjs c-set2 42710 --gpu tests/69-hit-lighting.spec.ts

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { disableBreakLighten, importOszAndStart, importSkinViaSettings, pauseOnce, seekPaused } from './helpers/catch19f-page'
import { buildFixtureCatch19eCsOsz, CS_MEASURED } from './helpers/catch19e-fixtures'
import { closeSettings, setCheckboxInSettings } from './helpers/fountain05c'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { pressKeyInPageAt, readFeedback, readFeedbackAt, type OsuFeedbackSnapshot } from './helpers/osu17b-fixtures'
import { playGeometry, type Play17c } from './helpers/osu17c-fixtures'
import { installTrackTimeCapture } from './helpers/trackTime'
import { pauseAndClearCursor } from './helpers/synesthesia22l'
import { HIT_MS, HIT_X, HIT_Y, buildSkinOsk39f, lightingOsz, lightingSkinFiles } from './helpers/skin48w'

test.setTimeout(150_000)

const TOGGLE = 'settings-hit-lighting-toggle'
const STAR_TOGGLE = 'settings-star-fountains-toggle'
const PERSIST_WAIT_MS = 800

async function openSettingsFromMenu(page: Page): Promise<void> {
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

test('设置：命中光效在 游玩 → 通用 小节、排在星幕喷泉之前、默认开；设置搜索搜得到；关掉后刷新仍关', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await openSettingsFromMenu(page)

  const toggle = page.getByTestId(TOGGLE)
  await toggle.scrollIntoViewIfNeeded()
  await expect(toggle, '默认开').toBeChecked()
  await expect(page.getByTestId('settings-subsection-gameplay-general').getByTestId(TOGGLE), '在 游玩 → 通用 小节里').toHaveCount(1)
  const hitBox = (await toggle.boundingBox())!
  const starBox = (await page.getByTestId(STAR_TOGGLE).boundingBox())!
  expect(hitBox.y, '命中光效排在星幕喷泉之前（官方 GeneralSettings.cs:33-42）').toBeLessThan(starBox.y)

  await page.getByTestId('settings-search').fill('命中光效')
  await expect(toggle, '搜「命中光效」时开关可见').toBeVisible()
  await expect(page.getByTestId(STAR_TOGGLE), '搜「命中光效」时星幕喷泉隐藏').toBeHidden()
  await page.getByTestId('settings-search').fill('hit lighting')
  await expect(toggle, '按英文原文「Hit lighting」也搜得到').toBeVisible()
  await page.getByTestId('settings-search').fill('')

  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await closeSettings(page)
  await page.waitForTimeout(PERSIST_WAIT_MS) // 设置写回有 300 ms 防抖（store.ts bindPersistence）

  await page.reload()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await openSettingsFromMenu(page)
  const afterReload = page.getByTestId(TOGGLE)
  await afterReload.scrollIntoViewIfNeeded()
  await expect(afterReload, '刷新之后仍是关').not.toBeChecked()

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------
// osu!：判定光（皮肤带 lighting）与 Argon 命中圈闪光（皮肤没带 hitcircle，走内置 Argon）
// ---------------------------------------------------------------------------

/** Argon 闪光边长 / 圆直径：开 218 / 128、关 142 / 128（见文件头）。 */
const FLASH_RATIO_ON = 218 / 128
const FLASH_RATIO_OFF = 142 / 128

async function startOsuPlay(page: Page, hitLighting: boolean): Promise<Play17c> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page) // 开场之前算间奏，背景会提亮；与 48w 同款，画面前后一致
  await setCheckboxInSettings(page, TOGGLE, hitLighting) // 真实入口：设置页的复选框
  // 皮肤只带 `lighting`、不带 hitcircle：判定光出得来，而圆走内置 Argon（Argon 闪光是被测的另一支；带 hitcircle 的皮肤会让圆走旧版，没有 Argon 闪光）。
  await importSkinViaSettings(page, buildSkinOsk39f({ 'lighting.png': lightingSkinFiles()['lighting.png']! }), '69-osu.osk')
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: '69-osu.osz', mimeType: 'application/octet-stream', buffer: lightingOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  return playGeometry(page)
}

/** 真实按键命中一次（光标放在圆心，页内到点按 Z），暂停并拨到命中后 300 ms，读那一帧的反馈钩子。 */
async function hitAndReadAt300(page: Page, info: TestInfo, play: Play17c): Promise<OsuFeedbackSnapshot> {
  const at = play.toClient(HIT_X, HIT_Y)
  await page.mouse.move(at.x, at.y)
  await waitUntilTrackTime(page, HIT_MS - 250)
  const before = await readFeedback(page)
  expect(before.circles.find((c) => c.index === 0)?.kind, '前提：圆走内置 Argon（皮肤只带 lighting）').toBe('argon')
  await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: HIT_MS, maxOvershootMs: 40, maxRetries: 6 })
  await pauseAndClearCursor(page)
  return readFeedbackAt(page, (ms) => seekPaused(page, ms), HIT_MS + 300)
}

async function readPoolStats(page: Page): Promise<{ judgementLighting: { live: number; free: number } }> {
  const stats = await page.evaluate(() => (window as unknown as { __owOsuFeedbackStats?: () => { pools: unknown } }).__owOsuFeedbackStats?.().pools ?? null)
  expect(stats, '钩子 __owOsuFeedbackStats 应存在').not.toBeNull()
  return stats as { judgementLighting: { live: number; free: number } }
}

test('osu!（命中光效关）：命中后判定层没有光节点；Argon 命中圈的闪光在 150 + 150 ms 内淡出、发光半径 0.6 倍（边长 142/128 × 直径）', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const play = await startOsuPlay(page, false)
  const snap = await hitAndReadAt300(page, info, play)
  const dt = snap.trackTimeMs - HIT_MS
  expect(dt, '定格在命中后约 300 ms').toBeGreaterThan(250)
  expect(snap.judgements.length, '前提：真的命中过、出了判定').toBeGreaterThan(0)
  expect(snap.lightings, '关：判定层没有光').toEqual([])
  expect((await readPoolStats(page)).judgementLighting, '关：连光的精灵都没建').toEqual({ live: 0, free: 0 })
  const circle = snap.circles.find((c) => c.index === 0)!
  expect(circle.flashAlpha, `关：闪光在 150 ms 淡入、再 150 ms 淡出，dt = ${dt.toFixed(0)} 时已灭（官方 ArgonMainCirclePiece.cs:224-226）`).toBeLessThan(0.01)
  expect(circle.flashWidthPx / circle.diameterPx, '关：发光半径 0.6 倍 → 边长 142 / 128 × 直径（:271）').toBeCloseTo(FLASH_RATIO_OFF, 3)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('osu!（命中光效开，缺省）：同一次命中出一个判定光；Argon 闪光停在 1、发光半径 1.2 倍（边长 218/128 × 直径）——与关的那条成对', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const play = await startOsuPlay(page, true)
  const snap = await hitAndReadAt300(page, info, play)
  expect(snap.lightings.length, '开：命中一次，一个判定光').toBe(1)
  const circle = snap.circles.find((c) => c.index === 0)!
  expect(circle.flashAlpha, '开：闪光 150 ms 淡入后常亮（ArgonMainCirclePiece.cs:216-217）').toBeCloseTo(1, 6)
  expect(circle.flashWidthPx / circle.diameterPx, '开：发光半径 1.2 倍 → 边长 218 / 128 × 直径').toBeCloseTo(FLASH_RATIO_ON, 3)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------
// catch：接盘的打击发光
// ---------------------------------------------------------------------------

interface CatchPlateReading {
  plate: readonly unknown[]
  hitLighting: readonly { kind: string; startTimeMs: number }[]
}

/** 接盘全程不动（x = 256 的果实必接住，夹具见 `catch19e-fixtures.ts`）；暂停、拨到被测果实判定后 20 ms，读盘上堆叠与打击发光。 */
async function catchOneFruit(page: Page, hitLighting: boolean): Promise<CatchPlateReading> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await setCheckboxInSettings(page, TOGGLE, hitLighting)
  await importOszAndStart(page, buildFixtureCatch19eCsOsz(-6901, 5), 'fixture-69-catch')
  await pauseOnce(page)
  await seekPaused(page, CS_MEASURED.timeMs + 20)
  const read = await page.evaluate(() => (window as unknown as { __owCatchPlate?: () => unknown }).__owCatchPlate?.() ?? null)
  expect(read, '钩子 __owCatchPlate 应存在（catch 渲染器已构造）').not.toBeNull()
  return read as CatchPlateReading
}

test('catch（命中光效关）：接住果实不生成打击发光，果实照样放上盘', async ({ page }) => {
  const errors = collectPageErrors(page)
  const read = await catchOneFruit(page, false)
  expect(read.plate.length, '前提：果实接住、放上了盘（Catcher.cs:220-221 与光效设置无关）').toBeGreaterThan(0)
  expect(read.hitLighting, '关：没有打击发光（Catcher.cs:223）').toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('catch（命中光效开，缺省）：接住同一个果实生成一条打击发光——与关的那条成对', async ({ page }) => {
  const errors = collectPageErrors(page)
  const read = await catchOneFruit(page, true)
  expect(read.plate.length).toBeGreaterThan(0)
  expect(read.hitLighting.length, '开：一条打击发光').toBe(1)
  expect(read.hitLighting[0]!.kind).toBe('fruit')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
