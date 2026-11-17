// 17c：osu 光标层（光标 / 拖尾 / 涟漪 / 游玩区边框）端到端。
//
// 运行：node tools/local/e2e.mjs 17c 42128 --gpu tests/17c-osu-cursor-layer.spec.ts
//
// 入口：首页 → 选歌页（经设置页的真实控件改设置）→ 导入合成 .osz → 点开始 → 游玩（`helpers/osu17c-fixtures.ts` 的 `startPlay17c`）。
// 读数：钩子 `window.__owOsuCursorLayer()`（渲染器这一帧真正写进 Pixi 节点的值，画布像素）+ 系统指针的 computed `cursor`。
// 预测值只用官方常数与公式（出处写在各处，`pinned-b11b274d`），不 import 产品里的曲线函数；边框的几何是手算常数（出处与算式写在用例里）。
//
// 拔线（先红后绿满足；在 `OsuCursorLayer.update` / `Gameplay.svelte` 里就地注释掉那一行，红了再还原，不另建副本）：
//   u0 `app.css` 的 `cursor: none !important`（17e 起全站隐藏系统指针，取代原来 `Gameplay.svelte` 的 `style:cursor`）⇒ 系统箭头还在 ⇒ E1a、R1 红（其余用例不读系统箭头，仍绿）；
//   u1 `osuCursorLayer.ts` 的 `this.updateCursorSprite(k)` ⇒ 光标精灵不画 ⇒ E1b、E5、R1 红；
//   u2 `this.updateTrail(…)` ⇒ E2 红。
//   u3 `this.updateRipples(…)` ⇒ E3、P1 红。
//   u4 `this.updateBorder(…)` ⇒ E4a、E4b、P1 红。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { startSeededReplay, mapOsz25e, type ReplayFrame25e } from './helpers/input25e'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import {
  CURSOR_SIZE_OSU,
  RIPPLE_MS,
  RIPPLE_SIZE_OSU,
  TRAIL_PART_WIDTH_OSU,
  TRAIL_SPACING_OSU,
  expectCursorAt,
  mapOsz17c,
  moveMouseToOsu,
  playGeometry,
  readCreatedNodes,
  readCursor,
  readMenuCursor,
  readSystemCursor,
  startCursorSampler,
  startPlay17c,
  stopCursorSampler,
  type OsuCursorReading,
} from './helpers/osu17c-fixtures'

/** 官方 `Easing.Out`（= OutQuad，`DefaultEasingFunction.cs`）。 */
const outQuad = (p: number): number => 1 - (1 - p) * (1 - p)

// ───────────────────────────────────────────────────────────────────────────────────────────
// E1a 系统箭头：全站不可见（读 computed cursor），游玩中与暂停后都一样；暂停后游玩光标收起、菜单光标接手
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E1a 系统箭头：游玩中与暂停后，舞台与画布的 computed cursor 都是 none（17e 起全站隐藏）；暂停后游玩光标收起、菜单光标显示', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay17c(page, mapOsz17c(5, 917209, '17c E1a'), '17c-e1a')

  // 游玩中、不是回放，舞台与画布的 computed cursor 都是 none（`GlobalCursorDisplay.cs:60-92`、`DrawableRuleset.cs:384-390`）。
  const sys = await readSystemCursor(page)
  expect(sys.stage, '舞台的 computed cursor').toBe('none')
  expect(sys.canvas, '画布的 computed cursor').toBe('none')

  // 暂停：叠层盖住游玩区。17c 的做法是系统箭头回来；17e 起系统指针全站隐藏，由菜单光标接手（`GlobalCursorDisplay.cs:76-91`）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  expect(await readSystemCursor(page), '暂停后系统箭头仍不可见').toEqual({ stage: 'none', canvas: 'none' })
  // Esc 是键盘输入：游玩屏幕里菜单光标要等鼠标一动才出现（`Player.HideMenuCursorOnNonMouseInput`）。
  await page.mouse.move(640, 360)
  await expect.poll(async () => (await readMenuCursor(page)).alpha, { timeout: 5000, message: '暂停后菜单光标显示' }).toBeGreaterThan(0.99)
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '暂停后游玩光标收起' }).toBeLessThan(0.06)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E1b 光标精灵跟着鼠标；按下放大、松开收回；暂停后淡出
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E1b 光标：一个精灵跟着鼠标走（外环 28、内环、中心点）；按下放大到 1.2、松开收回；暂停后光标淡出', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(5, 917201, '17c E1b'), '17c-e1b')

  for (const [x, y] of [
    [100, 100],
    [400, 300],
    [256, 192],
  ] as const) {
    await moveMouseToOsu(page, play, x, y)
    await expectCursorAt(page, play, x, y)
    const r = await readCursor(page)
    expect(r.cursor.visible, '有位置样本就画光标').toBe(true)
    expect(r.canvasScale, '钩子的画布缩放与产品换算点一致').toBeCloseTo(play.scale, 5)
    // 官方：外环直径 28（`OsuCursor.cs:25`），默认光标尺寸 1、没按、没有叠层缩放；中心点直径 5.6 → 画布取 6（见 `cursorTextures.ts`），内环与外环同尺寸。
    expect(r.cursor.ringWidthPx, '外环直径').toBeCloseTo(CURSOR_SIZE_OSU * play.scale, 1)
    expect(r.cursor.innerRingWidthPx, '内环与外环同尺寸').toBeCloseTo(CURSOR_SIZE_OSU * play.scale, 1)
    expect(r.cursor.alpha, '游玩中光标不透明').toBeCloseTo(1, 5)
  }
  // 默认设置：涟漪关（`OsuRulesetConfigManager.cs:23`）、边框无。
  const idle = await readCursor(page)
  expect(idle.ripples.length, '默认不出涟漪').toBe(0)
  expect(idle.border.visible, '默认无边框').toBe(false)

  // 按下放大（`OsuCursorContainer.cs:129-139`，400 ms OutElasticHalf 到 1.2）：按住 600 ms 后稳在 1.2；之后没有涟漪（设置关着）。
  await page.keyboard.down('z')
  await expect.poll(async () => (await readCursor(page)).cursor.ringWidthPx, { timeout: 5000, message: '按住后外环放大到 1.2 倍' }).toBeCloseTo(CURSOR_SIZE_OSU * 1.2 * play.scale, 1)
  expect((await readCursor(page)).ripples.length, '设置关着：按下不出涟漪').toBe(0)
  await page.keyboard.up('z')
  await expect.poll(async () => (await readCursor(page)).cursor.ringWidthPx, { timeout: 5000, message: '松开后外环收回 1 倍' }).toBeCloseTo(CURSOR_SIZE_OSU * play.scale, 1)

  // 暂停：叠层盖住游玩区，光标淡出到 0.05（`OsuCursorContainer.cs:129-139` 的 PopOut）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '暂停后光标淡出到 0.05' }).toBeLessThan(0.06)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E2 拖尾：快速移动出现；片距、片宽、透明度照官方；停下后 300 ms 内全部消失
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E2 拖尾：快速移动时沿路径出现；片距 6.144 osu px、片宽 38.4、alpha = 0.8 × (1 − 片龄 / 300)^4；停下 300 ms 后全部消失', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(5, 917202, '17c E2'), '17c-e2')

  await moveMouseToOsu(page, play, 60, 100)
  await page.waitForTimeout(500) // 让进场时可能有的片老化掉
  expect((await readCursor(page)).trail.parts.length, '没动时没有拖尾').toBe(0)

  await startCursorSampler(page)
  const a = play.toClient(60, 100)
  const b = play.toClient(460, 100)
  await page.mouse.move(b.x, b.y, { steps: 12 })
  await page.waitForTimeout(200)
  const samples = await stopCursorSampler(page)
  const best = samples.reduce<OsuCursorReading | null>((m, s) => (m === null || s.trail.parts.length > m.trail.parts.length ? s : m), null)!
  const parts = best.trail.parts
  // 路径长 400 osu px，片距 6.144 ⇒ 全部在场至多 ⌊400 / 6.144⌋ = 65 片。Playwright 的 12 步移动每步一次 CDP 往返，整段要走 200 ms 以上，
  // 最早出生的片在走完之前就过了 300 ms 寿命，所以「同一帧全在场」不成立：取读数里片数最多的那一帧，至少要有 40 片（≥ 245 osu px 的路径同时在场；没有拖尾是 0）。
  expect(parts.length, `片数：${parts.length}`).toBeGreaterThanOrEqual(40)
  expect(parts.length).toBeLessThanOrEqual(Math.floor(400 / TRAIL_SPACING_OSU) + 1)
  const yWant = a.y - play.box.top
  for (const p of parts) {
    expect(Math.abs(p.y - yWant), '片都在这条水平路径上').toBeLessThan(1.5)
    expect(p.widthPx, '片宽 = 48 × 0.8').toBeCloseTo(TRAIL_PART_WIDTH_OSU * play.scale, 1)
    // 官方 `CursorTrail.cs:129`：FadeDuration 300 ms；`:132` 的指数 4；起始 alpha 0.8。
    expect(p.alpha, `片龄 ${p.ageMs.toFixed(0)} ms 的 alpha`).toBeCloseTo(0.8 * Math.pow(Math.max(0, 1 - p.ageMs / 300), 4), 3)
  }
  for (let i = 1; i < parts.length; i++) {
    expect(parts[i]!.x - parts[i - 1]!.x, `第 ${i} 片与上一片的间距`).toBeCloseTo(TRAIL_SPACING_OSU * play.scale, 1)
  }

  // 停下之后 300 ms 内（再留 150 ms 余量）全部消失。
  await expect.poll(async () => (await readCursor(page)).trail.parts.length, { timeout: 3000, message: '停下后拖尾消失' }).toBe(0)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E3 涟漪：设置打开后每次按下一圈；膨胀过程取样；700 ms 后消失
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E3 涟漪：设置打开后按下出一圈，在按下处；直径 128 ×（0.1 + 0.9 × OutQuad(t / 700)），alpha 0.1 线性到 0；700 ms 后消失', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(5, 917203, '17c E3'), '17c-e3', { ripple: true })
  await moveMouseToOsu(page, play, 150, 120)
  const at = play.toCanvas(150, 120)

  await startCursorSampler(page)
  await page.keyboard.down('z')
  await page.waitForTimeout(900)
  await page.keyboard.up('z')
  const samples = await stopCursorSampler(page)
  const withRipple = samples.filter((s) => s.ripples.length > 0)
  expect(withRipple.length, '膨胀期间应采到足够多的帧').toBeGreaterThan(8)
  for (const s of withRipple) {
    expect(s.ripples.length, '一次按下一圈').toBe(1)
    const r = s.ripples[0]!
    expect(Math.hypot(r.x - at.x, r.y - at.y), '涟漪在按下处').toBeLessThan(1.5)
    const t = Math.min(1, Math.max(0, r.elapsedMs / RIPPLE_MS))
    expect(r.widthPx, `已过 ${r.elapsedMs.toFixed(0)} ms 的直径`).toBeCloseTo(RIPPLE_SIZE_OSU * (0.1 + 0.9 * outQuad(t)) * play.scale, 1)
    expect(r.alpha, `已过 ${r.elapsedMs.toFixed(0)} ms 的 alpha`).toBeCloseTo(0.1 * (1 - t), 3)
  }
  // 直径随时间单调变大；采到过膨胀的早期与后期。
  for (let i = 1; i < withRipple.length; i++) {
    expect(withRipple[i]!.ripples[0]!.widthPx, `第 ${i} 帧的涟漪不应比上一帧小`).toBeGreaterThanOrEqual(withRipple[i - 1]!.ripples[0]!.widthPx - 1e-6)
  }
  expect(Math.min(...withRipple.map((s) => s.ripples[0]!.elapsedMs)), '采到早期').toBeLessThan(150)
  expect(Math.max(...withRipple.map((s) => s.ripples[0]!.elapsedMs)), '采到后期').toBeGreaterThan(500)
  expect((await readCursor(page)).ripples.length, '700 ms 之后消失').toBe(0)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E4 游玩区边框：三种样式，几何与手算常数一致（随 CS 变）
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 一条线的期望（osu 坐标）：x、y、宽、高。 */
type OsuRect = readonly [number, number, number, number]

async function expectBorderLines(page: Parameters<typeof readCursor>[0], play: Awaited<ReturnType<typeof startPlay17c>>, want: readonly OsuRect[], label: string): Promise<void> {
  await expect.poll(async () => (await readCursor(page)).border.alpha, { timeout: 5000, message: `${label}：边框过渡（500 ms）走完` }).toBeGreaterThan(0.999)
  const border = (await readCursor(page)).border
  expect(border.visible, `${label}：可见`).toBe(true)
  expect(border.lines.length, `${label}：八条线`).toBe(8)
  want.forEach(([ox, oy, ow, oh], i) => {
    const o = play.toCanvas(ox, oy)
    const got = border.lines[i]!
    expect(got.x, `${label}：线 ${i} 的 x`).toBeCloseTo(o.x, 1)
    expect(got.y, `${label}：线 ${i} 的 y`).toBeCloseTo(o.y, 1)
    expect(got.width, `${label}：线 ${i} 的宽`).toBeCloseTo(ow * play.scale, 1)
    expect(got.height, `${label}：线 ${i} 的高`).toBeCloseTo(oh * play.scale, 1)
  })
}

test('E4a 边框·角落（CS 5）：边框 = 游玩区外扩 64 × 0.500205 = 32.01312；每个角横竖两臂，臂长 = 0.05 × 边长，线宽 2', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(5, 917204, '17c E4a'), '17c-e4a', { border: 'corners' })
  await moveMouseToOsu(page, play, 256, 192)
  // 手算（`OsuPlayfield.cs:170-172`、`LegacyRulesetExtensions.cs:46-58`，`PlayfieldBorder.cs`：corner_length 0.05、thickness 2）：
  //   r = 64 × (1 − 0.7 × 0 / 5) / 2 × 1.00041 = 32.01312；边框 [−32.01312, 544.01312] × [−32.01312, 416.01312]，宽 576.02624、高 448.02624；
  //   横臂 0.05 × 576.02624 = 28.801312，竖臂 0.05 × 448.02624 = 22.401312；右 / 下的线贴着外沿（线宽 2 在内侧）。
  await expectBorderLines(
    page,
    play,
    [
      [-32.01312, -32.01312, 28.801312, 2],
      [515.211808, -32.01312, 28.801312, 2],
      [-32.01312, 414.01312, 28.801312, 2],
      [515.211808, 414.01312, 28.801312, 2],
      [-32.01312, -32.01312, 2, 22.401312],
      [542.01312, -32.01312, 2, 22.401312],
      [-32.01312, 393.611808, 2, 22.401312],
      [542.01312, 393.611808, 2, 22.401312],
    ],
    'CS 5 角落',
  )
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E4b 边框·完整（CS 4）：外扩量随 CS 变（64 × 0.57 × 1.00041 = 36.4949568）；臂长 = 0.5 × 边长，四条边两两相接在中线', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(4, 917205, '17c E4b'), '17c-e4b', { border: 'full' })
  await moveMouseToOsu(page, play, 256, 192)
  // 手算：r = 64 × (1 − 0.7 × (4 − 5) / 5) / 2 × 1.00041 = 64 × 0.57 × 1.00041 = 36.4949568；边框 [−36.4949568, 548.4949568] × [−36.4949568, 420.4949568]，
  //   宽 584.9899136、高 456.9899136；臂长 0.5 × 宽 = 292.4949568、0.5 × 高 = 228.4949568；右半 / 下半从中线 256、192 起。
  await expectBorderLines(
    page,
    play,
    [
      [-36.4949568, -36.4949568, 292.4949568, 2],
      [256, -36.4949568, 292.4949568, 2],
      [-36.4949568, 418.4949568, 292.4949568, 2],
      [256, 418.4949568, 292.4949568, 2],
      [-36.4949568, -36.4949568, 2, 228.4949568],
      [546.4949568, -36.4949568, 2, 228.4949568],
      [-36.4949568, 192, 2, 228.4949568],
      [546.4949568, 192, 2, 228.4949568],
    ],
    'CS 4 完整',
  )
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
// 第三种样式「无」：E1 里读默认设置（边框样式默认无）时 `border.visible === false`。

// ───────────────────────────────────────────────────────────────────────────────────────────
// E5 设置页到游玩：光标大小、按谱面调整、拖尾开关
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E5 设置页到游玩：光标大小 1.5 × 按谱面调整（CS 7 → 0.58）= 0.87，外环直径 28 × 0.87；拖尾关掉后快速移动也不显示', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(7, 917206, '17c E5'), '17c-e5', { cursorSize: 1.5, autoSize: true, trail: false })
  await moveMouseToOsu(page, play, 100, 100)
  await expectCursorAt(page, play, 100, 100)
  const r = await readCursor(page)
  // 官方 `OsuCursorContainer.cs:88-96`：CursorScale = 用户尺寸 × (自动：1 − 0.7 × (1 + CS − 5) / 5)；CS 7 ⇒ 1 − 0.7 × 3 / 5 = 0.58；× 1.5 = 0.87。
  expect(r.cursor.cursorScale, '光标缩放').toBeCloseTo(0.87, 5)
  expect(r.cursor.ringWidthPx, '外环直径').toBeCloseTo(CURSOR_SIZE_OSU * 0.87 * play.scale, 1)

  const b = play.toClient(460, 300)
  await page.mouse.move(b.x, b.y, { steps: 12 })
  await page.waitForTimeout(300)
  const after = await readCursor(page)
  expect(after.trail.alpha, '拖尾关掉后整块的透明度是 0（200 ms 线性淡出）').toBeCloseTo(0, 5)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// P1 池化：同一段操作做第二遍，光标层不新建任何 Pixi 节点
// ───────────────────────────────────────────────────────────────────────────────────────────
test('P1 池化：拖尾、涟漪、边框、光标都开着，同一段操作做两遍，第二遍不新建任何 Pixi 节点', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(5, 917207, '17c P1'), '17c-p1', { ripple: true, border: 'full' })
  await moveMouseToOsu(page, play, 60, 100)
  const round = async (fromX: number, toX: number): Promise<void> => {
    await moveMouseToOsu(page, play, fromX, 100)
    const to = play.toClient(toX, 250)
    await page.mouse.move(to.x, to.y, { steps: 12 })
    for (let i = 0; i < 3; i++) {
      await page.keyboard.down('z')
      await page.waitForTimeout(60)
      await page.keyboard.up('z')
      await page.waitForTimeout(60)
    }
    await page.waitForTimeout(900) // 涟漪与拖尾都老化掉
  }
  await round(60, 460)
  const first = await readCreatedNodes(page)
  await round(460, 60)
  const second = await readCreatedNodes(page)
  expect(second, '第二遍：没有新建节点').toEqual(first)
  expect((await readCursor(page)).ripples.length, '涟漪都已消失').toBe(0)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// R1 回放：光标按回放的坐标走、按回放的按下放大；系统箭头照样不可见，用户自己的指针由菜单光标表示（17e）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('R1 回放：光标精灵走回放里的坐标、按回放的按下放大到 1.2；系统箭头不可见、菜单光标显示（回放时用户的指针由菜单光标表示）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const frames: ReplayFrame25e[] = []
  // 一条直线：(100, 100) → (400, 250)，每 100 ms 一帧、共 6000 ms（1000 起）；3000 按下、5000 松开。
  const posAt = (t: number): { x: number; y: number } => ({ x: 100 + ((t - 1000) / 6000) * 300, y: 100 + ((t - 1000) / 6000) * 150 })
  for (let t = 1000; t <= 7000; t += 100) {
    const p = posAt(t)
    if (t === 3000) frames.push({ timeMs: t, action: { kind: 'down', x: p.x, y: p.y, timeMs: t } })
    else if (t === 5000) frames.push({ timeMs: t, action: { kind: 'up', x: p.x, y: p.y, timeMs: t } })
    else frames.push({ timeMs: t, action: { kind: 'move', x: p.x, y: p.y, timeMs: t } })
  }
  await startSeededReplay(page, {
    osz: mapOsz25e({ mode: 0, setId: 917208, objects: ['256,192,20000,5,0,0:0:0:0:'], audioMs: 40000, cs: 5 }),
    mode: 'osu',
    frames,
  })
  const play = await playGeometry(page)
  await startCursorSampler(page)
  await waitUntilTrackTime(page, 6500)
  const samples = await stopCursorSampler(page)

  // 系统箭头：回放时也不可见（17c 时是「回放时不藏」，17e 起全站隐藏）；用户的指针由菜单光标表示（`DrawableRuleset.cs:390`）。
  expect((await readSystemCursor(page)).stage, '回放时舞台的系统箭头').toBe('none')
  await page.mouse.move(40, 40)
  await expect.poll(async () => (await readMenuCursor(page)).alpha, { timeout: 5000, message: '回放时菜单光标显示' }).toBeGreaterThan(0.99)

  const moving = samples.filter((s) => s.trackTimeMs >= 1500 && s.trackTimeMs <= 6400)
  expect(moving.length, '回放中应采到足够多的帧').toBeGreaterThan(20)
  let maxExpand = 0
  for (const s of moving) {
    expect(s.cursor.visible, `t=${s.trackTimeMs.toFixed(0)} 回放里光标总显示`).toBe(true)
    expect(s.cursor.alpha, '回放里光标不淡出').toBeCloseTo(1, 5)
    // 回放帧每 100 ms 一帧；172 起渲染时刻落在两帧之间时光标在前后两帧之间线性插值（官方 `OsuFramedReplayInputHandler.cs:24`
    // `Interpolation.ValueAt(CurrentTime, StartFrame.Position, EndFrame.Position, …)`），帧在一条直线上匀速，所以插值就是 posAt(t)。
    // 容差 1.5 osu px：停在较早那一帧上（172 之前）的误差在 0–5.6 px 之间均匀分布，几十个采样里必有超过它的。
    const want = play.toCanvas(posAt(s.trackTimeMs).x, posAt(s.trackTimeMs).y)
    expect(Math.hypot(s.cursor.x - want.x, s.cursor.y - want.y), `t=${s.trackTimeMs.toFixed(0)} 光标位置`).toBeLessThan(1.5 * play.scale)
    maxExpand = Math.max(maxExpand, s.cursor.expandScale)
  }
  // 3000 按下、5000 松开：按住期间稳在 1.2（`OsuCursorContainer.cs:129-139`）。
  const held = samples.filter((s) => s.trackTimeMs >= 3600 && s.trackTimeMs <= 4900)
  expect(held.length, '按住期间应采到帧').toBeGreaterThan(5)
  for (const s of held) expect(s.cursor.expandScale, `t=${s.trackTimeMs.toFixed(0)} 回放按住时外环放大`).toBeCloseTo(1.2, 3)
  const released = samples.filter((s) => s.trackTimeMs >= 5500 && s.trackTimeMs <= 6400)
  expect(released.length, '松开之后应采到帧').toBeGreaterThan(5)
  for (const s of released) expect(s.cursor.expandScale, `t=${s.trackTimeMs.toFixed(0)} 松开 400 ms 后回到 1`).toBeCloseTo(1, 3)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
