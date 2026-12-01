// 20j 段 C：mania 内置外观（没导入皮肤）= Argon 的端到端（票面「验收」）。
//
// 真实入口：选歌页导入 `.osz` → 开局；Up 方向走设置页「规则集 → osu!mania」；按键走真实键盘（d f j k）与种子回放。
// 读数：`window.__owManiaArgon()`（渲染器写进 Pixi 的几何、遮罩、层序、部件状态）。读数之外配一条像素证据：
//   按下键区后该列的键区像素变了。
//
// 期望值全部在本文件手写（官方出处写在用例里），不 import 生产模块的公式。1024×768 逻辑框架，gs = min(W/1024, H/768)：
//   舞台内容框 [30, 738]（`ManiaArgonSkinTransformer.cs` 上下各留 30），Down 判定线 768 − 30 − 110 = 628（`Stage.HIT_TARGET_POSITION = 110`），滚动长度 598；
//   列宽 60（特殊列 ×2）、每列左右各留 1（列间隔 2），4K 舞台宽 4 × 62 = 248，左缘 388，第 c 列左缘 389 + 62c；
//   层序（`Stage.cs`、`Column.cs`）：列背景 → 小节线 → 判定条 → 音符 → 判定字 → 键区 → 爆点；
//   键区与列背景叠层：按下曲线 70 ms、松开 800 ms（墙钟，回放也一样，`ArgonKeyArea.cs`、`ArgonColumnBackground.cs`）。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import type { ManiaArgonReading } from '../src/modes/mania/ManiaPlayfieldRenderer.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { decodePng } from './helpers/skin39c-mania'
import { mapOsz25e, startLive25e, waitTrack25e } from './helpers/input25e'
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

for (const direction of ['down'] as ('down' | 'up')[]) {
  test(`内置外观 Argon（方向 ${direction}）：判定线、舞台内容框、列宽与列间隔、裁切 [30, 738]、层序；没有页面错误`, { tag: '@gpu' }, async ({ page }) => {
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

test('键区与列背景叠层：真实按键每次按下都亮（70 ms 起、松开 800 ms 淡回），键区像素变了、远处的列不变；松开后读数回到静止', { tag: '@gpu' }, async ({ page }) => {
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
