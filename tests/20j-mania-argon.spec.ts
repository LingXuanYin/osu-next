// 20j 段 C：mania 内置外观（没导入皮肤）= Argon 的端到端（票面「验收」）。
//
// 真实入口：选歌页导入 `.osz` → 开局；Up 方向走设置页「规则集 → osu!mania」；按键走真实键盘（d f j k）与种子回放。
// 读数：`window.__owManiaArgon()`（渲染器写进 Pixi 的几何、遮罩、层序、部件状态）。读数之外配两条像素证据：
//   ① 物件从裁切边滑入（同一时刻前后两张截图相减：裁切边以上不变、以下有物件）；② 按下键区后该列的键区像素变了。
//
// 期望值全部在本文件手写（官方出处写在用例里），不 import 生产模块的公式。1024×768 逻辑框架，gs = min(W/1024, H/768)：
//   舞台内容框 [30, 738]（`ManiaArgonSkinTransformer.cs` 上下各留 30），Down 判定线 768 − 30 − 110 = 628（`Stage.HIT_TARGET_POSITION = 110`），Up 判定线 30 + 110 = 140，滚动长度 598；
//   列宽 60（特殊列 ×2）、每列左右各留 1（列间隔 2），4K 舞台宽 4 × 62 = 248，左缘 388，第 c 列左缘 389 + 62c；
//   层序（`Stage.cs`、`Column.cs`）：列背景 → 小节线 → 判定条 → 音符 → 判定字 → 键区 → 爆点；
//   键区与列背景叠层：按下曲线 70 ms、松开 800 ms（墙钟，回放也一样，`ArgonKeyArea.cs`、`ArgonColumnBackground.cs`）。

import { test, expect, type Page } from '@playwright/test'
import type { ManiaArgonReading } from '../src/modes/mania/ManiaPlayfieldRenderer.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { decodePng } from './helpers/skin39c-mania'
import { mapOsz25e, startLive25e, startSeededReplay, waitTrack25e } from './helpers/input25e'
import { buildOsz20b, closeSettings, geometryOf, importOszAndStart, openSettings, setScrollDirection } from './helpers/maniaScroll20b'

test.setTimeout(180_000)

const close = (actual: number, expected: number, tol: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}：实际 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

async function readArgon(page: Page): Promise<ManiaArgonReading> {
  const reading = await page.evaluate(() => {
    const fn = (window as unknown as { __owManiaArgon?: () => unknown }).__owManiaArgon
    return fn ? fn() : null
  })
  expect(reading, '渲染器应当已经把 window.__owManiaArgon 装上').not.toBeNull()
  return reading as ManiaArgonReading
}

/** 舞台元素的截图（PNG 解码）与它的 CSS 尺寸、截图相对 CSS 的缩放。 */
async function shootStage(page: Page): Promise<{ png: ReturnType<typeof decodePng>; sx: number; sy: number }> {
  const stage = page.getByTestId('playfield-stage')
  const bytes = await stage.screenshot()
  const png = decodePng(bytes)
  const size = await stage.evaluate((el) => ({ width: (el as HTMLElement).clientWidth, height: (el as HTMLElement).clientHeight }))
  return { png, sx: png.width / size.width, sy: png.height / size.height }
}

/** 两张截图在给定 CSS 矩形内逐像素相减的最大通道差。 */
function maxDiff(a: Awaited<ReturnType<typeof shootStage>>, b: Awaited<ReturnType<typeof shootStage>>, left: number, top: number, right: number, bottom: number): number {
  let worst = 0
  for (let py = Math.round(top * a.sy); py < Math.round(bottom * a.sy); py++) {
    for (let px = Math.round(left * a.sx); px < Math.round(right * a.sx); px++) {
      const p = a.png.getPixel(px, py)
      const q = b.png.getPixel(px, py)
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(p[k]! - q[k]!))
    }
  }
  return worst
}

// ---- 几何、遮罩、层序 ----

for (const direction of ['down', 'up'] as const) {
  test(`内置外观 Argon（方向 ${direction}）：判定线、舞台内容框、列宽与列间隔、裁切 [30, 738]、层序；没有页面错误`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    if (direction === 'up') {
      await openSettings(page)
      await setScrollDirection(page, 'up')
      await closeSettings(page)
    }
    await importOszAndStart(page, buildOsz20b(`fixture-20j-geo-${direction}`))
    await pauseOnce(page)
    const g = await geometryOf(page)
    const width = await page.getByTestId('playfield-stage').evaluate((el) => (el as HTMLElement).clientWidth)
    const offsetX = (width - 1024 * g.gs) / 2
    await seekPaused(page, 1000)

    const a = await readArgon(page)
    expect(a.active, '没导入皮肤：Argon 路径启用').toBe(true)
    close(a.stageTopY, g.yOf(30), 0.01, '舞台内容框上沿')
    close(a.stageBottomY, g.yOf(738), 0.01, '舞台内容框下沿')
    close(a.hitLineY, g.yOf(direction === 'down' ? 628 : 140), 0.01, '判定线')
    close(a.scrollLength, 598 * g.gs, 0.01, '滚动长度')
    expect(a.noteClip, '音符内容层挂着真实遮罩').not.toBeNull()
    close(a.noteClip!.top, g.yOf(30), 0.01, '物件裁切上沿')
    close(a.noteClip!.bottom, g.yOf(738), 0.01, '物件裁切下沿')
    close(a.barClip!.top, g.yOf(30), 0.01, '小节线裁切上沿')
    close(a.barClip!.bottom, g.yOf(738), 0.01, '小节线裁切下沿')

    const cols = a.stage!.columns
    expect(cols).toHaveLength(4)
    for (let c = 0; c < 4; c++) {
      close(cols[c]!.width, 60 * g.gs, 0.01, `列 ${c} 宽`)
      close(cols[c]!.x, offsetX + (419 + 62 * c) * g.gs, 0.01, `列 ${c} 中心 x`)
    }

    const at = (label: string): number => {
      const i = a.layers.indexOf(label)
      expect(i, `${label} 应当存在：${a.layers.join(',')}`).toBeGreaterThanOrEqual(0)
      return i
    }
    expect(at('mania-argon-columns')).toBeLessThan(at('mania-bar-lines'))
    expect(at('mania-bar-lines')).toBeLessThan(at('mania-argon-hit-target'))
    expect(at('mania-argon-hit-target')).toBeLessThan(at('mania-notes'))
    expect(at('mania-notes')).toBeLessThan(at('mania-judgements-stage-0'))
    expect(at('mania-judgements-stage-0')).toBeLessThan(at('mania-argon-keys'))
    expect(at('mania-argon-keys')).toBeLessThan(at('mania-argon-explosions'))
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---- 竖屏单舞台（D397）----

test('竖直窗口（宽高比 < 1）且单舞台：目标高 = (768 / 1.25) × max(舞台宽 / 宽高比 / ((768 / 1.25) × 0.9), 1)，缩放取 Maximum；判定线、舞台上下沿、列宽照这个缩放', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 600, height: 900 })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildOsz20b('fixture-20j-portrait'))
  await pauseOnce(page)
  await seekPaused(page, 1000)
  const box = await page.getByTestId('playfield-stage').evaluate((el) => ({ width: (el as HTMLElement).clientWidth, height: (el as HTMLElement).clientHeight }))
  expect(box.width / box.height, '舞台元素是竖的').toBeLessThan(1)
  // 官方 `ManiaPlayfieldAdjustmentContainer.Update`（D397）手算：4K 的舞台宽 248；(768 / 1.25) = 614.4；竖屏时取 Maximum 缩放。
  const aspect = box.width / box.height
  const targetHeight = 614.4 * Math.max(248 / aspect / (614.4 * 0.9), 1)
  const gs = Math.max(box.width / 1024, box.height / targetHeight)
  const offsetY = (box.height - targetHeight * gs) / 2
  const a = await readArgon(page)
  close(a.stageTopY, offsetY + 30 * gs, 0.01, '舞台内容框上沿')
  close(a.stageBottomY, offsetY + (targetHeight - 30) * gs, 0.01, '舞台内容框下沿')
  close(a.hitLineY, offsetY + (targetHeight - 30 - 110) * gs, 0.01, '判定线')
  close(a.stage!.columns[0]!.width, 60 * gs, 0.01, '列宽')
  close((a.stage!.columns[0]!.x + a.stage!.columns[3]!.x) / 2, box.width / 2, 0.01, '舞台水平居中')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 物件从裁切边滑入（像素） ----

test('物件滑入（Down）：长条头在裁切边以上时，裁切边以上的像素与没有物件时一样，裁切边以下有长条身', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildOsz20b('fixture-20j-slide'))
  await pauseOnce(page)
  const g = await geometryOf(page)
  await seekPaused(page, 1000)
  const empty = await shootStage(page) // 1000 ms：列 0 的上半截没有物件
  // 列 0 的长条头在 3250：时间跨度 11485 / 8 × 658 / 643.2 = 1468.6586 ms；t = 1830 时头的相对位置 (3250 − 1830) / 1468.6586 = 0.9669，
  // 头底边 y = 628 − 598 × 0.9669 = 49.7；头高 42，头的上半截在裁切边（y = 30）以上；长条身在头的中线以上，整条在裁切边以外 → 看不见头以上的东西。
  await seekPaused(page, 1830)
  const slid = await shootStage(page)
  const width = await page.getByTestId('playfield-stage').evaluate((el) => (el as HTMLElement).clientWidth)
  const offsetX = (width - 1024 * g.gs) / 2
  const left = offsetX + 389 * g.gs
  const right = left + 60 * g.gs
  const clipTop = g.yOf(30)
  expect(maxDiff(empty, slid, left, 0, right, clipTop - 2), '裁切边以上（舞台顶到裁切上沿）不应有物件').toBeLessThanOrEqual(2)
  expect(maxDiff(empty, slid, left + 4, clipTop + 2, right - 4, clipTop + 16 * g.gs), '裁切边以下的头应该画出来').toBeGreaterThan(24)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 键区按下反馈：真实键盘（读数 + 像素） ----

// 79：这条用例的像素对照（键区按下前后的截图相减）只在「取样时段里没有任何东西经过键区」时才只量键区自己。经过键区的东西有两种，都要算：
//   · 音符：夹具里唯一的物件在 9000。
//   · 小节线：官方 `BarLineGenerator.cs:51` 每小节一条（小节长 = 拍长 × 拍号），`DrawableBarLine.cs:54`（`UpdateStartTimeStateTransforms => FadeOut(150)`）让它过判定线后再下行 150 ms 才淡完；
//     Argon 的小节线层遮罩是整个舞台内容框（`Stage.cs:97-106`），键区背景静止时透明（`ArgonKeyArea.cs:68`，Alpha = 0）、键区高 = 110 + 2 × 3.4（`ArgonKeyArea.cs:57`）——所以小节线下行扫过键区时，
//     键区那一块里每一列都有一条线。共用夹具的缺省计时点是拍长 500、一小节 2000 ms（小节线 0、2000、4000…），谱面时刻约 1983–2150 之间键区里有一条线，截图落进去「第 3 列键区不应变化」就假红
//     （本机接在长串 spec 之后跑，差 33、24）；同一条线还会让「第 0 列键区像素应变化」在键区根本没亮时照样通过。
//   本用例的夹具把拍长换成 3000（小节线 0、12000）：取样从谱面时刻 800 起（0 处那条在 150 ms 时已淡完），到 12000 处的小节线进入键区、9000 处的音符进入键区之前结束。取样结束后读一次谱面时刻核实这个前提。
const MANIA_20J_KEY_BEAT_MS = 3000 // 夹具计时点的拍长；小节长 = 拍长 × 4（4/4），小节线在 0、12000
const MANIA_20J_KEY_NOTE_MS = 9000 // 夹具里唯一的物件（第 3 列）
/** 默认滚动速度下判定线到舞台内容框上沿（滚动长度 598）的时间跨度，手算同 `:150`：11485 / 8 × 658 / 643.2。 */
const MANIA_20J_SCROLL_SPAN_MS = 1468.6586

test('键区与列背景叠层：真实按键每次按下都亮（70 ms 起、松开 800 ms 淡回），键区像素变了、远处的列不变；松开后读数回到静止', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startLive25e(page, {
    osz: mapOsz25e({ mode: 3, setId: -20201, objects: [`448,192,${MANIA_20J_KEY_NOTE_MS},1,0,0:0:0:0:`], audioMs: 12_000, beatLengthMs: MANIA_20J_KEY_BEAT_MS }),
  })
  const g = await geometryOf(page)
  const width = await page.getByTestId('playfield-stage').evaluate((el) => (el as HTMLElement).clientWidth)
  const offsetX = (width - 1024 * g.gs) / 2
  await waitTrack25e(page, 800)
  const idleReading = await readArgon(page)
  const idle = idleReading.stage!.columns[0]!
  expect(idle.overlay.visible, '没按过：叠层不显示').toBe(false)
  const area = idle.keyBox
  const left0 = offsetX + 389 * g.gs
  // 对照列取第 3 列（离第 0 列三列远）：按下时第 0 列的光晕（官方 EdgeEffect，向四周扩散）会溢进相邻的第 1 列，那是官方外观，不算「别的列变了」。
  const left1 = left0 + 3 * 62 * g.gs
  const baseA = await shootStage(page)
  await page.waitForTimeout(400)
  const baseB = await shootStage(page)
  // 底噪：同一静止画面隔 400 ms 的两张截图在第 3 列键区里的最大差。
  const noise = maxDiff(baseA, baseB, left1, area.top + 2, left1 + 60 * g.gs, area.bottom - 2)
  await page.keyboard.down('d')
  await expect.poll(async () => (await readArgon(page)).stage!.pressed[0], '按下 d：第 0 列键区进入按下态').toBe(true)
  // 键区背景：按下 70 ms 到 1，按住 200 ms 内不变，之后 500 ms 线性降到 0.8 并保持（`ArgonKeyArea.cs`）——按住期间一直 ≥ 0.8，不会被轮询错过；叠层 50 ms 到 1 再降到 0.5，按下后一直显示。
  await expect.poll(async () => (await readArgon(page)).stage!.columns[0]!.keyBox.alpha, { message: '按下之后键区背景亮起（≥ 0.8）' }).toBeGreaterThanOrEqual(0.8)
  expect((await readArgon(page)).stage!.columns[0]!.overlay.visible, '按下之后叠层显示').toBe(true)
  const down = await shootStage(page)
  // 前提核实（79，说明见本用例上方）：三张截图都已拍完，此刻的谱面时刻就是取样时段的上界；它必须早于下一条小节线、唯一那个音符进入键区的时刻。
  // 进入键区的时刻 = 它们到达判定线的时刻 − 键区上沿高出判定线的那一段所花的时间（键区 [621.2, 738]、判定线 628：6.8 / 598 × 1468.66 ≈ 16.7 ms）。不满足就在这里失败，不让像素断言替它红。
  const lastShotTrack = await page.evaluate(() => (window as unknown as { __owVisibility?: () => { trackTimeMs: number } | null }).__owVisibility?.()?.trackTimeMs ?? Number.NaN)
  const keyTopLeadMs = ((idleReading.hitLineY - area.top) / idleReading.scrollLength) * MANIA_20J_SCROLL_SPAN_MS
  for (const next of [
    { label: '小节线', arrivesMs: MANIA_20J_KEY_BEAT_MS * 4 },
    { label: '音符', arrivesMs: MANIA_20J_KEY_NOTE_MS },
  ]) {
    const entersMs = next.arrivesMs - keyTopLeadMs
    expect(lastShotTrack < entersMs, `前提不成立：谱面时刻 ${lastShotTrack.toFixed(1)} 已到${next.label}（${next.arrivesMs} 到达判定线）进入键区的时刻 ${entersMs.toFixed(1)}`).toBe(true)
  }
  expect(maxDiff(baseB, down, left0, area.top + 2, left0 + 60 * g.gs, area.bottom - 2), '按下时第 0 列键区的像素应变化').toBeGreaterThan(12)
  expect(maxDiff(baseB, down, left1, area.top + 2, left1 + 60 * g.gs, area.bottom - 2), '第 3 列键区不应变化').toBeLessThanOrEqual(noise + 2)
  await page.keyboard.up('d')
  await expect.poll(async () => (await readArgon(page)).stage!.pressed[0], '松开 d').toBe(false)
  // 800 ms 的松开曲线：松开后叠层不透明度走到 0（叠层不显示）。
  await expect.poll(async () => (await readArgon(page)).stage!.columns[0]!.overlay.visible, { timeout: 5000, message: '松开 800 ms 之后叠层淡完' }).toBe(false)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 回放：键区同样亮，打击爆点走游玩时钟 ----

test('回放：回放里的按下一样点亮键区与叠层，命中后该列出爆点（爆点 200 ms 内淡完）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const hitMs = 2000
  await startSeededReplay(page, {
    osz: mapOsz25e({ mode: 3, setId: -20202, objects: [`64,192,${hitMs},1,0,0:0:0:0:`, '448,192,9000,1,0,0:0:0:0:'], audioMs: 12000 }),
    mode: 'mania',
    frames: [
      { timeMs: hitMs, action: { column: 0, action: 'press', timeMs: hitMs } },
      { timeMs: hitMs + 60, action: { column: 0, action: 'release', timeMs: hitMs + 60 } },
    ],
  })
  // 页面里每个 rAF 记一条：谱面时刻、第 0 列叠层 alpha 与键区按下态、爆点读数。
  await page.evaluate(() => {
    const w = window as unknown as {
      __j20?: Array<{ track: number; overlay: number; pressed: boolean; explosion: number | null }>
      __j20On?: boolean
      __owManiaArgon?: () => ManiaArgonReading
      __owVisibility?: () => { trackTimeMs: number } | null
    }
    w.__j20 = []
    w.__j20On = true
    const tick = (): void => {
      if (!w.__j20On) return
      const a = w.__owManiaArgon?.()
      const v = w.__owVisibility?.()
      if (a?.stage && v) {
        const e = a.stage.explosions.find((x) => x.column === 0)
        w.__j20!.push({ track: v.trackTimeMs, overlay: a.stage.columns[0]!.overlay.alpha, pressed: a.stage.pressed[0]!, explosion: e ? e.alpha : null })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await waitTrack25e(page, hitMs + 1500)
  const samples = await page.evaluate(() => {
    const w = window as unknown as { __j20?: Array<{ track: number; overlay: number; pressed: boolean; explosion: number | null }>; __j20On?: boolean }
    w.__j20On = false
    return w.__j20 ?? []
  })
  expect(samples.length, '采到了帧').toBeGreaterThan(10)
  const beforePress = samples.filter((s) => s.track < hitMs - 100)
  expect(beforePress.every((s) => !s.pressed && s.overlay === 0), '按下之前：键区静止、叠层不亮').toBe(true)
  expect(samples.some((s) => s.pressed), '回放里的按下点亮了键区').toBe(true)
  // 叠层 50 ms 内升到 1、再 250 ms 降到 0.5；按下后 120 ms 内的任何一帧都 > 0.6（本机 rAF 约 31 ms 一帧，至少采到 3 帧）。
  expect(Math.max(...samples.map((s) => s.overlay)), '叠层在按下之后亮起').toBeGreaterThan(0.6)
  const lit = samples.filter((s) => s.explosion !== null && s.explosion > 0)
  expect(lit.length, '命中后第 0 列出了爆点').toBeGreaterThan(0)
  // 爆点 alpha = 1 − Out(t / 200)：命中后 90 ms 内的任何一帧都 > 0.3。
  expect(Math.max(...lit.map((s) => s.explosion!)), '爆点起自 1、随游玩时间淡出').toBeGreaterThan(0.3)
  const tail = samples.filter((s) => s.track > hitMs + 400)
  expect(tail.every((s) => s.explosion === null || s.explosion === 0), '命中 400 ms 之后爆点淡完').toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

