// 39i 号票：旧版皮肤替换 HUD 组件与位图布局——端到端（真实入口：设置里导入 .osk → 选歌页导入谱面 → 游玩）。
// 合同见 `.scratch/rebuild/issues/39i-legacy-hud-skin.md`，官方规则表见 `.scratch/rebuild/lane-reports-2026-10-01/39i-evidence/rules-table.md`。
//
// 夹具自造（`tests/helpers/skin39i.ts`）：每个素材是互不相同的纯色位图，所以「屏幕上这个位置是不是皮肤的那张图」读整页截图的像素就分得清，
// 位置与尺寸读真实 DOM 的屏幕矩形。期望值全部由官方常量独立手算，不从实现倒推：
//   一个官方单位 u = min(宽 / 1024, 高 / 768) 个屏幕像素（HUD 在 `DrawSizePreservingFillContainer` 里，07b 规则表）；
//   分数 `LegacyScoreCounter.cs:20-24`（右上、缩放 0.96、水平边距 10）、准确率 `LegacyAccuracyCounter.cs:17-21`（缩放 0.6 × 0.96、边距竖 9 / 横 17，
//   Y = 分数绘制盒下沿 `LegacySkin.cs:431-434`）、连击 `LegacyDefaultComboCounter.cs:52-57`（左下、缩放 1.28、边距 10）、
//   血条 `LegacyHealthDisplay.cs:187`（旧式填充条在 (3, 10) × 1.6）、按键计数器 `OsuLegacySkinTransformer.cs:65-73`、`LegacyKeyCounterDisplay.cs:31-47`、`LegacyKeyCounter.cs:90`。
// 定宽格宽 = 字形 '5' 的宽（`TextBuilder.cs:333`），`,` `.` `%` `x` 保持自然宽（`LegacySpriteText.cs:31`）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { seekToTrackTime, waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { enableKeyCounter } from './helpers/input25e'
import { decodePng } from './helpers/pngTools'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { COLOUR, DIGIT_RGB, DIGIT_RGB_ALT, OSU_CIRCLES, SIZE, buildOsk, catchMap, fullHudFiles, fullSkin, healthOnlySkin, layoutJson, maniaMap, osuMap, solidPng, taikoMap, type Rgb } from './helpers/skin39i'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const TOLERANCE_PX = 1.5

function unit(page: Page): number {
  const v = page.viewportSize()!
  return Math.min(v.width / 1024, v.height / 768)
}

async function rectOf(page: Page, selector: string, nth = 0): Promise<Rect> {
  return page.evaluate(
    ([sel, index]) => {
      const el = document.querySelectorAll(sel as string)[index as number]
      if (!el) throw new Error(`找不到 ${sel}[${index}]`)
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    },
    [selector, nth] as const,
  )
}

const byId = (id: string): string => `[data-testid="${id}"]`

function expectRect(label: string, actual: Rect, expected: Rect): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(actual[key] - expected[key]), `${label}.${key}：期望 ${expected[key].toFixed(2)}，实测 ${actual[key].toFixed(2)}（容差 ${TOLERANCE_PX} px）`).toBeLessThan(TOLERANCE_PX)
  }
}

interface SpriteReading {
  /** 皮肤里那张图（`<img>` 的 `src`；着色的取 `data-src`）。 */
  src: string | null
  tinted: boolean
  rect: Rect
}

/** 某个节点里的全部皮肤位图，按文档顺序。 */
async function spritesIn(page: Page, selector: string): Promise<SpriteReading[]> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel)
    if (!root) throw new Error(`找不到 ${sel}`)
    return Array.from(root.querySelectorAll('.sprite')).map((el) => {
      const r = el.getBoundingClientRect()
      const isImg = el instanceof HTMLImageElement
      return { src: isImg ? el.src : el.getAttribute('data-src'), tinted: !isImg, rect: { x: r.x, y: r.y, width: r.width, height: r.height } }
    })
  }, selector)
}

type Png = ReturnType<typeof decodePng>

async function shot(page: Page): Promise<Png> {
  const png = decodePng(await page.screenshot())
  const v = page.viewportSize()!
  expect(png.width, '截图宽度应等于视口（读数非零的前提）').toBe(v.width)
  return png
}

function centreOf(r: Rect): [number, number] {
  return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]
}

function expectPixel(png: Png, label: string, rect: Rect, rgb: Rgb, tolerance = 8): void {
  const [x, y] = centreOf(rect)
  const p = png.getPixel(x, y)
  const ok = Math.abs(p[0] - rgb[0]) <= tolerance && Math.abs(p[1] - rgb[1]) <= tolerance && Math.abs(p[2] - rgb[2]) <= tolerance
  expect(ok, `${label}：(${x}, ${y}) 的像素 ${JSON.stringify(p)}，期望 ${JSON.stringify(rgb)}`).toBe(true)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 驱动
// ---------------------------------------------------------------------------------------------------------------------------------

async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39i.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10_000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

/** HUD 入场动画（缩放 0.7 → 1、淡入）走完：`.hud` 的 transform 回到 none、不透明度 1。 */
async function waitHudSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const hud = document.querySelector('[data-testid="hud"]') as HTMLElement | null
          if (!hud) return false
          const style = getComputedStyle(hud)
          return style.transform === 'none' && Number(style.opacity) === 1
        }),
      { timeout: 15_000 },
    )
    .toBe(true)
  await waitForNextRenderFrame(page)
}

async function startOsz(page: Page, osz: Buffer): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39i.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  // 57：首个圆在 3000 ⇒ 开场时刻 1000，之前是 break，通知闸还开着——导入皮肤留下的通知卡还挂在右上角、盖住分数字形（官方 `BreakTracker.cs:66`、`Player.cs:559`）。
  // 先 seek 进判定区间（开场之后），进判定的这一刻闸关上、卡片收走，再取像素。
  await seekToTrackTime(page, 1100)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
  await waitHudSettled(page)
}

/** 新页面 → （可选）导入皮肤 → （可选）开按键计数器 → 导入谱面并开局。 */
async function startWith(page: Page, options: { skin?: Buffer; keyCounter?: boolean; osz: Buffer }): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  if (options.skin) await importSkinViaSettings(page, options.skin)
  if (options.keyCounter) await enableKeyCounter(page)
  await startOsz(page, options.osz)
  const v = page.viewportSize()!
  await page.mouse.move(v.width / 2, v.height * 0.45) // 光标挪到画面中央（没有 HUD 件在那里）
}

/** 跳到「圆圈时刻 + 偏移」并在同一段同步代码里点击（07b 的做法）。 */
async function hitCircle(page: Page, circle: { x: number; y: number; timeMs: number }, offsetMs = 0): Promise<void> {
  const stage = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const canvas = createOsuPlayfieldTransform(stage.width, stage.height).toCanvas(circle.x, circle.y)
  await page.evaluate(
    ({ at, clientX, clientY }) => {
      ;(window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(at)
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const init = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
    },
    { at: circle.timeMs + offsetMs, clientX: stage.left + canvas.x, clientY: stage.top + canvas.y },
  )
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 1. 默认 HUD：没有皮肤，五件都是内置（Argon）外观
// ---------------------------------------------------------------------------------------------------------------------------------

test('没有导入皮肤：五件都是内置外观，没有旧版件，两块底板与血条线都在', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startWith(page, { osz: osuMap(39001), keyCounter: true })

  await expect(page.locator('[data-family="legacy"]')).toHaveCount(0)
  await expect(page.getByTestId('hud-wedge')).toHaveCount(2)
  await expect(page.getByTestId('hud-health-line')).toHaveCount(1)
  for (const id of ['hud-health', 'hud-score-box', 'hud-accuracy-box', 'hud-combo-box', 'key-counter']) await expect(page.getByTestId(id), `${id} 应在`).toHaveCount(1)
  // 内置数字是自绘的七段字形（svg 格），不是皮肤位图
  expect(await page.locator('[data-testid="hud-score"] svg.cell').count()).toBeGreaterThan(0)
  expect(await page.locator('[data-testid="hud-root"] .sprite').count()).toBe(0)
  // 主 HUD 是 Argon 整套：进度是条（有时间行）、误差条左右两份；排行榜在 Argon 的位置
  await expect(page.getByTestId('hud-root')).toHaveAttribute('data-layout', 'argon')
  await expect(page.getByTestId('hud-song-progress-info')).toHaveCount(1)
  await expect(page.getByTestId('hud-song-progress')).not.toHaveAttribute('data-family', 'legacy')
  for (const side of ['left', 'right']) await expect(page.getByTestId(`hud-hit-error-${side}`)).toHaveCount(1)
  await expect(page.getByTestId('hud-hit-error-legacy')).toHaveCount(0)
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-layout', 'argon')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('没有导入皮肤：打中之后内置分数 / 连击的数字格滚到终值，不停在 0（读渲染出的数字格，不读读屏文字）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startWith(page, { osz: osuMap(39003) })
  const cells = (id: string): Promise<string> =>
    page.evaluate((testid) => Array.from(document.querySelectorAll(`[data-testid="${testid}"] svg.cell`)).map((c) => c.getAttribute('data-char') ?? '').join(''), id)

  await hitCircle(page, OSU_CIRCLES[0]!)
  await expect(page.getByTestId('hud-combo')).toHaveText('1x') // 读屏文字是终值：数值已经变了
  const finalScore = (await page.getByTestId('hud-score').textContent())!
  expect(finalScore, '打中之后分数大于 0').not.toBe('0')
  // 数字格是滚动动画逐帧画出来的；帧循环每帧换一份分数对象，动画不能被它重启（重启 = 永远不动）
  await expect.poll(() => cells('hud-score'), { timeout: 5_000, message: '分数数字格应滚到终值' }).toBe(finalScore)
  await expect.poll(() => cells('hud-combo'), { timeout: 5_000, message: '连击数字格应滚到 1x' }).toBe('1x')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 2. 完整皮肤（osu）：血条、分数、准确率、连击、按键计数器五件都换成皮肤位图
// ---------------------------------------------------------------------------------------------------------------------------------

test('完整皮肤（osu）：五件都换成皮肤位图，位置、缩放、字形与像素对得上官方公式', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await startWith(page, { skin: fullSkin(), keyCounter: true, osz: osuMap(39002) })
  const u = unit(page)
  const { width: W, height: H } = page.viewportSize()!

  await expect(page.locator('[data-family="legacy"]')).toHaveCount(6) // 血条、分数、准确率、连击、按键计数器、歌曲进度（圆圈）
  await expect(page.getByTestId('hud-wedge'), '衬底是 Argon 容器的一部分：组里有旧版件时不画').toHaveCount(0)
  await expect(page.getByTestId('hud-health-line')).toHaveCount(0)

  // ---- 分数：右上、0.96、边距 10；补零 6 位，字形 32 × 48，定宽格 32 ----
  const png0 = await shot(page)
  const scoreWidth = 6 * SIZE.scoreDigit.w + 20
  expectRect('分数盒', await rectOf(page, byId('hud-score-box')), { x: W - scoreWidth * 0.96 * u, y: 0, width: scoreWidth * 0.96 * u, height: SIZE.scoreDigit.h * 0.96 * u })
  const scoreGlyphs = await spritesIn(page, byId('hud-score'))
  expect(scoreGlyphs.length, '"000000" 六个字形').toBe(6)
  scoreGlyphs.forEach((g, i) => {
    expectRect(`分数字形 ${i}`, g.rect, { x: W - scoreWidth * 0.96 * u + (10 + i * SIZE.scoreDigit.w) * 0.96 * u, y: 0, width: SIZE.scoreDigit.w * 0.96 * u, height: SIZE.scoreDigit.h * 0.96 * u })
    expectPixel(png0, `分数字形 ${i}（数字 0）`, g.rect, DIGIT_RGB[0]!)
  })
  await expect(page.getByTestId('hud-score')).toHaveText('000000')

  // ---- 准确率："100.00%"：数字定宽 32，点 12、百分号 40；缩放 0.576，边距竖 9 / 横 17，Y = 分数盒下沿 46.08 ----
  const accWidth = 5 * SIZE.scoreDigit.w + SIZE.scoreDot.w + SIZE.scorePercent.w + 34
  expectRect('准确率盒', await rectOf(page, byId('hud-accuracy-box')), { x: W - accWidth * 0.576 * u, y: 46.08 * u, width: accWidth * 0.576 * u, height: (SIZE.scoreDigit.h + 18) * 0.576 * u })
  const accGlyphs = await spritesIn(page, byId('hud-accuracy'))
  expect(accGlyphs.length, '"100.00%" 七个字形').toBe(7)
  const accExpected: Rgb[] = [DIGIT_RGB[1]!, DIGIT_RGB[0]!, DIGIT_RGB[0]!, COLOUR.scoreDot, DIGIT_RGB[0]!, DIGIT_RGB[0]!, COLOUR.scorePercent]
  accGlyphs.forEach((g, i) => expectPixel(png0, `准确率字形 ${i}`, g.rect, accExpected[i]!))
  expect(accGlyphs[3]!.rect.width / (0.576 * u), '点保持自然宽 12').toBeCloseTo(SIZE.scoreDot.w, 0)
  expect(accGlyphs[6]!.rect.width / (0.576 * u), '百分号保持自然宽 40').toBeCloseTo(SIZE.scorePercent.w, 0)
  await expect(page.getByTestId('hud-accuracy')).toHaveText('100.00%')

  // ---- 连击：左下、1.28、边距 10；容器取加载时 "0x" 那一行（48 × 40）的尺寸，不随位数变 ----
  const comboBox = { x: 0, y: H - 60 * 1.28 * u, width: 68 * 1.28 * u, height: 60 * 1.28 * u }
  expectRect('连击盒', await rectOf(page, byId('hud-combo-box')), comboBox)
  await hitCircle(page, OSU_CIRCLES[0]!)
  await expect(page.getByTestId('hud-combo')).toHaveText('1x')
  await page.waitForTimeout(700) // 大弹出 300 ms、160 ms 后显示值加一并小弹出 100 ms
  const png1 = await shot(page)
  expectRect('连击盒（命中后不变）', await rectOf(page, byId('hud-combo-box')), comboBox)
  const comboGlyphs = await spritesIn(page, byId('hud-combo'))
  expect(comboGlyphs.length, '"1x" 两个字形').toBe(2)
  expectRect('连击字形 1', comboGlyphs[0]!.rect, { x: 12.8 * u, y: H - 64 * u, width: SIZE.comboDigit.w * 1.28 * u, height: SIZE.comboDigit.h * 1.28 * u })
  expectRect('连击字形 x', comboGlyphs[1]!.rect, { x: (10 + SIZE.comboDigit.w) * 1.28 * u, y: H - 64 * u, width: SIZE.comboX.w * 1.28 * u, height: SIZE.comboX.h * 1.28 * u })
  expectPixel(png1, '连击字形 1', comboGlyphs[0]!.rect, DIGIT_RGB_ALT[1]!)
  expectPixel(png1, '连击字形 x', comboGlyphs[1]!.rect, COLOUR.comboX)

  // ---- 分数滚动（1000 ms OutQuad）走完后：六个字形的颜色就是终值的六位数字（读渲染出的像素；读屏文字永远是终值，证明不了动画走到了） ----
  const finalScore = (await page.getByTestId('hud-score').textContent())!
  expect(finalScore, '打中之后分数大于 0').not.toBe('000000')
  await expect
    .poll(
      async () => {
        const png = await shot(page)
        const glyphs = await spritesIn(page, byId('hud-score'))
        return glyphs.map((g, i) => {
          const want = DIGIT_RGB[Number(finalScore[i])]!
          const p = png.getPixel(...centreOf(g.rect))
          return Math.abs(p[0] - want[0]) <= 8 && Math.abs(p[1] - want[1]) <= 8 && Math.abs(p[2] - want[2]) <= 8 ? 'ok' : `字形 ${i} 期望数字 ${finalScore[i]} 得到 ${JSON.stringify(p)}`
        })
      },
      { timeout: 8_000, message: `分数字形应滚到 ${finalScore}` },
    )
    .toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok'])

  // ---- 血条（旧式：有 ki，没有 marker）：背景在 (0, 0)，填充条在 (4.8, 16)，宽 = 血量 × 292（开局涨血走完、不再有被动掉血之外的变化后追上），标记贴在填充条右端的上边 ----
  // 游玩里血量会被动下降，所以不断言「满宽」，断言填充宽与同一刻读到的血量成正比。
  expectRect('血条盒', await rectOf(page, byId('hud-health')), { x: 0, y: 0, width: SIZE.healthBg.w * u, height: SIZE.healthBg.h * u })
  await expect
    .poll(
      async () => {
        const health = Number(await page.getByTestId('hud-health').getAttribute('data-health'))
        const width = (await rectOf(page, byId('hud-health-fill'))).width / u
        return Math.abs(width - health * SIZE.healthColour.w)
      },
      { timeout: 15_000, message: '开局涨血动画走完后，填充宽 = 血量 × 292' },
    )
    .toBeLessThan(3)
  await page.waitForTimeout(500) // 最后一步涨血的闪光副本（120 ms）走完
  const png2 = await shot(page)
  const fill = await rectOf(page, byId('hud-health-fill'))
  const health = Number(await page.getByTestId('hud-health').getAttribute('data-health'))
  expect(health, '没有失误，血量在 0.5 以上（标记用 ki）').toBeGreaterThan(0.5)
  expectRect('填充条', fill, { x: 4.8 * u, y: 16 * u, width: health * SIZE.healthColour.w * u, height: SIZE.healthColour.h * u })
  expectPixel(png2, '填充条', fill, COLOUR.healthColour)
  const marker = await rectOf(page, byId('hud-health-marker'))
  const [markerX, markerY] = [marker.x + marker.width / 2, marker.y + marker.height / 2]
  expect(Math.abs(markerX - (fill.x + fill.width)), '标记中心 x = 填充条右端').toBeLessThan(TOLERANCE_PX)
  expect(Math.abs(markerY - 16 * u), '旧式标记中心 y = 填充条上边').toBeLessThan(TOLERANCE_PX)
  expectPixel(png2, '标记（ki）', marker, COLOUR.markerKi)
  expectPixel(png2, '背景', { x: 150 * u, y: 4 * u, width: 2, height: 2 }, COLOUR.healthBg)

  // ---- 按键计数器：中右锚点、右上原点、(0, −64)；一列键，右缘内缩 1.5、上缘 7、间距 1.8，每键 46 × 46；背景图转 90° ----
  const top = H / 2 - 64 * u
  const keyOf = (i: number): Rect => ({ x: W - 47.5 * u, y: top + 7 * u + i * 47.8 * u, width: SIZE.key.w * u, height: SIZE.key.h * u })
  const rows = page.locator('[data-testid="key-counter-row"]')
  await expect(rows).toHaveCount(2)
  for (const i of [0, 1]) {
    const sprites = await spritesIn(page, `[data-testid="key-counter-row"]:nth-of-type(${i + 1})`)
    expectRect(`键 ${i}`, sprites[0]!.rect, keyOf(i))
    expect(sprites[0]!.tinted, '没按时键图不着色').toBe(false)
  }
  expectRect('键盘背景（转 90° 后的包围盒：横向 = 贴图高 36，纵向 = 贴图宽 100 × 1.05）', await rectOf(page, byId('key-counter-background')), { x: W - SIZE.keyBackground.h * u, y: top, width: SIZE.keyBackground.h * u, height: SIZE.keyBackground.w * 1.05 * u })

  await page.keyboard.down('z')
  const row0 = page.locator('[data-testid="key-counter-row"][data-action="leftButton"]')
  await expect(row0).toHaveAttribute('data-held', 'true')
  await page.waitForTimeout(500) // 160 ms OutQuad 缩到 0.75
  const png3 = await shot(page)
  const pressed = await spritesIn(page, '[data-testid="key-counter-row"][data-action="leftButton"]')
  expect(pressed[0]!.tinted, '按下时键图着色').toBe(true)
  expect(Math.abs(pressed[0]!.rect.width / (SIZE.key.w * u) - 0.75), '按下缩到 0.75').toBeLessThan(0.03)
  // 键图中心被计数数字盖着：着色读键图左上角内缩 3 px 处（数字 20 × 30 在 46 × 46 的键中央，碰不到那里）
  const keyRect = pressed[0]!.rect
  expectPixel(png3, '按下的键着 #ffde00（前两键）', { x: keyRect.x + 2, y: keyRect.y + 2, width: 2, height: 2 }, [255, 222, 0])
  // 前面命中圆的那次点击也算一次按键，所以计数是 2：读 DOM 里的真实计数，再核对数字字形的像素颜色
  const count = Number(await row0.locator('.sr').textContent())
  expect(count, '计数至少为 1（z 这一次）').toBeGreaterThanOrEqual(1)
  expect(count, '计数是个位数（夹具只有 0-9 的数字图）').toBeLessThan(10)
  expect(pressed.length, '键图 + 一个数字字形').toBe(2)
  expectPixel(png3, `计数 ${count}（scoreentry 字体，字色取 InputOverlayText 白）`, pressed[1]!.rect, DIGIT_RGB[count]!)
  await page.keyboard.up('z')
  await expect(row0).toHaveAttribute('data-held', 'false')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 3. 最小皮肤（只有血条）：逐件回落，没有空白
// ---------------------------------------------------------------------------------------------------------------------------------

test('只有血条的最小皮肤：血条换成皮肤的，其余四件回落内置外观，一件不缺', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startWith(page, { skin: healthOnlySkin(), keyCounter: true, osz: osuMap(39003) })
  const u = unit(page)

  await expect(page.locator('[data-family="legacy"]')).toHaveCount(2) // 血条、歌曲进度（圆圈；整套旧版布局里它不用位图）
  await expect(page.getByTestId('hud-health')).toHaveAttribute('data-family', 'legacy')
  expectRect('血条盒', await rectOf(page, byId('hud-health')), { x: 0, y: 0, width: SIZE.healthBg.w * u, height: SIZE.healthBg.h * u })
  // 旧版血条没有 ki 图（夹具只给了背景与填充条）：标记什么也不画（官方里那张贴图是空的），不是内置的
  await expect(page.getByTestId('hud-health-marker')).toHaveCount(0)
  // 其余四件：内置外观，在场、有尺寸、有内容
  for (const id of ['hud-score-box', 'hud-accuracy-box', 'hud-combo-box', 'key-counter']) {
    await expect(page.getByTestId(id), `${id} 应在`).toHaveCount(1)
    await expect(page.getByTestId(id)).not.toHaveAttribute('data-family', 'legacy')
    const r = await rectOf(page, byId(id))
    expect(r.width, `${id} 宽`).toBeGreaterThan(5)
    expect(r.height, `${id} 高`).toBeGreaterThan(5)
  }
  expect(await page.locator('[data-testid="hud-score"] svg.cell').count(), '内置分数数字在').toBeGreaterThan(0)
  await expect(page.getByTestId('hud-accuracy')).toHaveText('100.00%')
  await expect(page.getByTestId('hud-combo')).toHaveText('0x')
  expect(await page.locator('[data-testid="key-counter-row"] .indicator').count(), '内置按键计数器的指示条在').toBe(2)
  // Argon 的两块底板是血条 / 分数 / 准确率这一组的衬底：血条换了，底板与血条线不画
  await expect(page.getByTestId('hud-wedge')).toHaveCount(0)
  await expect(page.getByTestId('hud-health-line')).toHaveCount(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 4. 布局 JSON：位置取皮肤给的
// ---------------------------------------------------------------------------------------------------------------------------------

test('布局 JSON（MainHUDComponents.json）：分数换到 JSON 给的位置，没写的件仍用官方默认位置', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  // Anchor 9 = TopLeft（y0 | x0）；位置 (100, 300)，缩放 1
  const skin = fullSkin({ 'MainHUDComponents.json': layoutJson([{ type: 'LegacyScoreCounter', x: 100, y: 300, anchor: 9, origin: 9 }]) })
  await startWith(page, { skin, osz: osuMap(39004) })
  const u = unit(page)
  const { width: W } = page.viewportSize()!

  await expect(page.getByTestId('hud-score-box')).toHaveAttribute('data-family', 'legacy')
  const scoreWidth = 6 * SIZE.scoreDigit.w + 20
  expectRect('分数盒（JSON：左上锚点、(100, 300)、缩放 1）', await rectOf(page, byId('hud-score-box')), { x: 100 * u, y: 300 * u, width: scoreWidth * u, height: SIZE.scoreDigit.h * u })
  // 准确率没写：仍在默认位置（右上、Y = 46.08）
  const accWidth = 5 * SIZE.scoreDigit.w + SIZE.scoreDot.w + SIZE.scorePercent.w + 34
  expectRect('准确率盒（默认位置）', await rectOf(page, byId('hud-accuracy-box')), { x: W - accWidth * 0.576 * u, y: 46.08 * u, width: accWidth * 0.576 * u, height: (SIZE.scoreDigit.h + 18) * 0.576 * u })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 5. 其他玩法
// ---------------------------------------------------------------------------------------------------------------------------------

test('mania：旧版连击在顶部居中，Y = 皮肤 [Mania] 段的 ComboPosition × 1.6；分数 / 准确率 / 血条同样换成皮肤的', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  const ini = '[General]\nName: 39i mania\n\n[Fonts]\nComboPrefix: cmb\n\n[Mania]\nKeys: 4\nComboPosition: 200\n'
  await startWith(page, { skin: buildOsk(fullHudFiles(), ini), osz: maniaMap(39005) })
  const u = unit(page)
  const { width: W } = page.viewportSize()!

  await expect(page.getByTestId('hud-combo-box')).toHaveAttribute('data-family', 'legacy')
  await expect(page.getByTestId('hud-combo-box')).toHaveAttribute('data-mode', 'mania')
  // 容器随显示值的字宽变：连击 0 时是 "0"（28 × 40），顶部居中锚点、中心原点：中心 = (W / 2, 200 × 1.6 = 320 u)
  expectRect('mania 连击盒', await rectOf(page, byId('hud-combo-box')), { x: W / 2 - (SIZE.comboDigit.w / 2) * u, y: (320 - SIZE.comboDigit.h / 2) * u, width: SIZE.comboDigit.w * u, height: SIZE.comboDigit.h * u })
  await expect(page.getByTestId('hud-score-box')).toHaveAttribute('data-family', 'legacy')
  await expect(page.getByTestId('hud-health')).toHaveAttribute('data-family', 'legacy')
  // 排行榜（mania 旧版容器，`ManiaLegacySkinTransformer.cs:119-124`）：中左、X = 10，宽 277.6、高 300
  const { height: H } = page.viewportSize()!
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-layout', 'legacy')
  expectRect('mania 排行榜', await rectOf(page, byId('gameplay-leaderboard')), { x: 10 * u, y: H / 2 - 150 * u, width: 277.6 * u, height: 300 * u })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('taiko：有连击字体时主 HUD 的连击换成旧版连击数（左下、1.28）', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startWith(page, { skin: fullSkin(), osz: taikoMap(39006) })
  const u = unit(page)
  const { height: H } = page.viewportSize()!

  await expect(page.getByTestId('hud-combo-box')).toHaveAttribute('data-family', 'legacy')
  await expect(page.getByTestId('hud-combo-box')).toHaveAttribute('data-mode', 'default')
  expectRect('taiko 连击盒', await rectOf(page, byId('hud-combo-box')), { x: 0, y: H - 60 * 1.28 * u, width: 68 * 1.28 * u, height: 60 * 1.28 * u })
  // 排行榜（taiko 旧版容器，`TaikoLegacySkinTransformer.cs:58-74`）：BottomLeft，位置 (10, −(连击高 40 × 1.56 + 20) × 1.28)，高度改成 170
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-layout', 'legacy')
  expectRect('taiko 排行榜', await rectOf(page, byId('gameplay-leaderboard')), { x: 10 * u, y: H - 105.472 * u - 170 * u, width: 277.6 * u, height: 170 * u })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('catch：有连击字体时全局 HUD 不画连击（旧版 catch 的连击在接盘区）；分数仍换成皮肤的', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startWith(page, { skin: fullSkin(), osz: catchMap(39007) })

  await expect(page.getByTestId('hud-combo-box')).toHaveCount(0)
  await expect(page.getByTestId('hud-score-box')).toHaveAttribute('data-family', 'legacy')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 6. 整套旧版布局：旧版皮肤下主 HUD 是官方 LegacySkin 的默认容器，不与 Argon 件混摆（`LegacySkin.cs:382-470`）
// ---------------------------------------------------------------------------------------------------------------------------------

test('完整皮肤（osu）：歌曲进度是旧版圆圈、误差条一份旋转 −90°、排行榜在旧版位置；Argon 的进度条与左右两份误差条不出现', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await startWith(page, { skin: fullSkin(), keyCounter: true, osz: osuMap(39008) })
  const u = unit(page)
  const { width: W, height: H } = page.viewportSize()!

  await expect(page.getByTestId('hud-root')).toHaveAttribute('data-layout', 'legacy')
  // Argon 的件不出现：进度条（时间行、条）、左右两份误差条、两块底板
  await expect(page.getByTestId('hud-song-progress-info')).toHaveCount(0)
  await expect(page.getByTestId('hud-hit-error-left')).toHaveCount(0)
  await expect(page.getByTestId('hud-hit-error-right')).toHaveCount(0)
  await expect(page.getByTestId('hud-wedge')).toHaveCount(0)

  // 歌曲进度（`LegacySkin.cs:436-444`）：33 × 33 的圆；TopRight / CentreRight；X = −准确率绘制盒宽 − 18，Y = 盒上沿 + 盒高 / 2。
  // 准确率绘制盒（缩放 0.576 后、不含边距）：宽 (5 × 32 + 12 + 40) × 0.576 = 122.112，上沿 = 分数盒下沿 46.08 + 边距 9 × 0.576，高 48 × 0.576。
  await expect(page.getByTestId('hud-song-progress')).toHaveAttribute('data-family', 'legacy')
  const quadWidth = 212 * 0.576
  const quadTop = 46.08 + 9 * 0.576
  const quadHeight = 48 * 0.576
  expectRect('歌曲进度', await rectOf(page, byId('hud-song-progress')), { x: W - (quadWidth + 18 + 33) * u, y: (quadTop + quadHeight / 2 - 33 / 2) * u, width: 33 * u, height: 33 * u })
  await expect(page.getByTestId('hud-progress'), '「已判 / 总数」的读屏文字仍在').toHaveText(/^\d+ \/ 3$/)

  // 误差条（`:446-453`）：BottomCentre / CentreLeft / 旋转 −90°。盒 26 × 204，转后的外接矩形：横向 W/2 ± 102、纵向贴底 26。
  await expect(page.getByTestId('hud-hit-error-legacy')).toHaveCount(1)
  expectRect('误差条', await rectOf(page, byId('hud-hit-error-legacy')), { x: W / 2 - 102 * u, y: H - 26 * u, width: 204 * u, height: 26 * u })
  // 误差条的「早 / 晚」标签保持直立：它们的外接框仍是 14 × 14 的方块（转了 90° 的方块外接框不变，但朝向看 CSS 的抵消）
  const labelRotate = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="hud-hit-error-legacy"] .label.early')!).rotate)
  expect(labelRotate, '标签抵消 −90° 的旋转').toBe('90deg')

  // 排行榜（osu 旧版容器，`OsuLegacySkinTransformer.cs:75-107`）：BottomLeft，位置 (10, −(连击高 40 × 1.56 + 20) × 1.28 − 185)，宽 277.6、高 300
  const board = page.getByTestId('gameplay-leaderboard')
  await expect(board).toHaveAttribute('data-layout', 'legacy')
  expectRect('排行榜', await rectOf(page, byId('gameplay-leaderboard')), { x: 10 * u, y: H - (105.472 + 185 + 300) * u, width: 277.6 * u, height: 300 * u })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('只有血条的最小皮肤：主 HUD 同样是整套旧版布局（圆圈进度、一份旋转的误差条），圆圈量的是页面上实际显示的那件准确率', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startWith(page, { skin: healthOnlySkin(), osz: osuMap(39009) })
  const u = unit(page)
  const { width: W, height: H } = page.viewportSize()!

  await expect(page.getByTestId('hud-root')).toHaveAttribute('data-layout', 'legacy')
  await expect(page.getByTestId('hud-song-progress-info')).toHaveCount(0)
  await expect(page.getByTestId('hud-hit-error-left')).toHaveCount(0)
  await expect(page.getByTestId('hud-hit-error-right')).toHaveCount(0)
  await expect(page.getByTestId('hud-song-progress')).toHaveAttribute('data-family', 'legacy')
  // 准确率是内置的：官方公式照样取那一件的绘制盒（内置件的盒 = 渲染出来的整块）
  const quad = await rectOf(page, '[data-hud-quad="accuracy"]')
  expectRect('歌曲进度', await rectOf(page, byId('hud-song-progress')), { x: W - (quad.width / u + 18 + 33) * u, y: quad.y + quad.height / 2 - (33 / 2) * u, width: 33 * u, height: 33 * u })
  expectRect('误差条', await rectOf(page, byId('hud-hit-error-legacy')), { x: W / 2 - 102 * u, y: H - 26 * u, width: 204 * u, height: 26 * u })
  // 皮肤没有 combo 字体也没有 hitcircle：osu 的旧版容器没被提供（`OsuLegacySkinTransformer.cs:56-57`），旧版皮肤不给排行榜位置，留在 Argon 的
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-layout', 'argon')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 7. 另外两个容器的布局 JSON：`SongSelect.json`（选歌页）、`Playfield.json`（游玩场）有消费者
// ---------------------------------------------------------------------------------------------------------------------------------

test('SongSelect.json：选歌页容器按 JSON 的锚点、位置、缩放挂上皮肤里的图（SkinnableSprite），读渲染出来的位置与像素', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const skin = buildOsk({
    'fixture-banner.png': solidPng(64, 32, [255, 0, 0]),
    // Anchor 18 = Centre；位置 (−100, 50)、缩放 2
    'SongSelect.json': layoutJson([{ type: 'SkinnableSprite', x: -100, y: 50, scale: 2, anchor: 18, origin: 18, settings: { sprite_name: 'fixture-banner.png' } }]),
  })
  await importSkinViaSettings(page, skin)
  await expect(page.getByTestId('skin-sprite')).toBeVisible({ timeout: 10_000 })

  const main = await rectOf(page, byId('song-select'))
  const ssU = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-testid="song-select"]')!).getPropertyValue('--ss-u')))
  const expected = { x: main.x + main.width / 2 - 100 * ssU - 64 * ssU, y: main.y + main.height / 2 + 50 * ssU - 32 * ssU, width: 128 * ssU, height: 64 * ssU }
  const sprite = await rectOf(page, byId('skin-sprite'))
  expectRect('选歌页上的精灵', sprite, expected)
  expectPixel(await shot(page), '选歌页上的精灵（皮肤的红）', sprite, [255, 0, 0])

  await expect(page.getByTestId('skin-layer-SongSelect')).toHaveCount(1)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('Playfield.json：游玩场容器铺在 osu 的 playfield 矩形上，按 JSON 挂上皮肤里的图与本站已有的 HUD 件（分数计数器）', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  const skin = buildOsk({
    'fixture-banner.png': solidPng(64, 32, [255, 0, 0]),
    // 玩法键 osu：Centre / Centre、位置 (20, 30) 的图；TopLeft / TopLeft、位置 (10, 12) 的内置分数计数器
    'Playfield.json': layoutJson(
      [
        { type: 'SkinnableSprite', x: 20, y: 30, anchor: 18, origin: 18, settings: { sprite_name: 'fixture-banner.png' } },
        { type: 'ArgonScoreCounter', x: 10, y: 12, anchor: 9, origin: 9 },
      ],
      'osu',
    ),
  })
  await startWith(page, { skin, osz: osuMap(39013) })
  const u = unit(page)

  const stage = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stage.width, stage.height)
  const a = transform.toCanvas(0, 0)
  const b = transform.toCanvas(512, 384)
  const frame = { x: stage.left + a.x, y: stage.top + a.y, width: b.x - a.x, height: b.y - a.y }
  await expect.poll(async () => Math.abs((await rectOf(page, byId('skin-layer-Playfield'))).width - frame.width), { timeout: 10_000, message: 'Playfield 层的宽 = osu playfield 边框的宽' }).toBeLessThan(TOLERANCE_PX)
  expectRect('Playfield 层', await rectOf(page, byId('skin-layer-Playfield')), frame)

  const sprite = await rectOf(page, `${byId('skin-layer-Playfield')} ${byId('skin-sprite')}`)
  expectRect('Playfield 里的图', sprite, { x: frame.x + frame.width / 2 + 20 * u - 32 * u, y: frame.y + frame.height / 2 + 30 * u - 16 * u, width: 64 * u, height: 32 * u })
  expectPixel(await shot(page), 'Playfield 里的图（皮肤的红）', sprite, [255, 0, 0])
  const score = await rectOf(page, `${byId('skin-layer-Playfield')} ${byId('hud-score-box')}`)
  expect(Math.abs(score.x - (frame.x + 10 * u)), 'Playfield 里的分数计数器 x').toBeLessThan(TOLERANCE_PX)
  expect(Math.abs(score.y - (frame.y + 12 * u)), 'Playfield 里的分数计数器 y').toBeLessThan(TOLERANCE_PX)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
