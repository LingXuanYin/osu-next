// 07b 号票：产品 HUD 对齐官方 Argon 布局——端到端（真实入口：首页 → 选歌 → 游玩）。
//
// 期望值全部由官方常量独立手算（`ArgonSkin.cs`、`ArgonHealthDisplay.cs` 等，行号在
// `.scratch/rebuild/lane-reports-2026-10-01/07b-evidence/rules-table.md`），不从 `hudLayout.ts` 倒推：
//   官方 HUD 在 `DrawSizePreservingFillContainer`（参考画布 1024 × 768）里，一个官方单位 u = min(宽 / 1024, 高 / 768) 个屏幕像素，
//   容器填满屏幕，所以右、下锚点贴着真实的屏幕边。下面每个矩形都是「官方单位数 × u」。
//
// 判定误差条的线用确定性的命中喂（`__owRequestSeek` 同步跳到「圆圈时刻 + 偏移」，紧接着在同一段同步代码里派发点击，偏移误差远小于 1 ms）。
// 血量低红边读 `data-alpha`（FailingLayer 的真实渲染值）与暂停后冻结的血量（`hud-health` 的 `data-health`）。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { enableKeyCounter } from './helpers/input25e'
import { decodePng } from './helpers/pngTools'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { readHitErrorLines } from './helpers/hitErrorLines'

type Mode = 'osu' | 'taiko' | 'catch' | 'mania'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const TOLERANCE_PX = 1.5

/** 一个官方单位的屏幕像素。 */
function unit(page: Page): number {
  const v = page.viewportSize()!
  return Math.min(v.width / 1024, v.height / 768)
}

async function rectOf(page: Page, testid: string, nth = 0): Promise<Rect> {
  return page.evaluate(
    ([id, index]) => {
      const el = document.querySelectorAll(`[data-testid="${id}"]`)[index as number]
      if (!el) throw new Error(`找不到 ${id}[${index}]`)
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    },
    [testid, nth] as const,
  )
}

function expectRect(label: string, actual: Rect, expected: Rect): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(actual[key] - expected[key]), `${label}.${key}：期望 ${expected[key].toFixed(2)}，实测 ${actual[key].toFixed(2)}（容差 ${TOLERANCE_PX} px）`).toBeLessThan(TOLERANCE_PX)
  }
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

async function startDemo(page: Page, mode: Mode): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await waitHudSettled(page)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 自绘的夹具谱面（OD 0：命中窗 Great 79.5 / Ok 139.5 / Meh 199.5）
// ---------------------------------------------------------------------------------------------------------------------------------

function buildOsz(osuText: string, durationMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'map.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

function buildOsu(title: string, setId: number, hp: number, circles: readonly { x: number; y: number; timeMs: number }[]): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:07b ${title}
TitleUnicode:07b ${title}
Artist:07b-agent
ArtistUnicode:07b-agent
Creator:07b-agent
Version:${title}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:${hp}
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
}

async function startOsz(page: Page, osz: Buffer, name: string): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await waitHudSettled(page)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 1. 每个 HUD 部件的屏幕矩形 = 官方常量 × u（三档视口）
// ---------------------------------------------------------------------------------------------------------------------------------

for (const viewport of [
  { width: 1024, height: 768 }, // 4:3，u = 1，容器恰好是参考画布
  { width: 1280, height: 720 }, // 16:9，u = 0.9375，容器 1365.33 × 768
  { width: 1000, height: 1000 }, // 1:1，u = 0.9766，容器 1024 × 1024
]) {
  test(`HUD 矩形：osu! 各部件在官方位置（视口 ${viewport.width} × ${viewport.height}）`, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize(viewport)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await enableKeyCounter(page)
    await startDemo(page, 'osu')

    const u = unit(page)
    const W = viewport.width
    const H = viewport.height

    // 两块斜切底板（`ArgonSkin.cs:252-260`、`:187`）：Size (380, 72)，Position (0,0) / (4,5) 再各 + (−50, 15)；Shear 0.8 ⇒ 下边相对上边向左偏 0.8 × 72 = 57.6。
    expectRect('底板 0', await rectOf(page, 'hud-wedge', 0), { x: (-50 - 57.6) * u, y: 15 * u, width: (380 + 57.6) * u, height: 72 * u })
    expectRect('底板 1', await rectOf(page, 'hud-wedge', 1), { x: (4 - 50 - 57.6) * u, y: 20 * u, width: (380 + 57.6) * u, height: 72 * u })

    // 血条（`ArgonSkin.cs:171-176`）：TopLeft、Position (50, 20)、宽 300；内容盒高 = BarHeight 30 + 2 × 半径 10 = 50（`ArgonHealthDisplay.cs:61`、`:239`）。
    expectRect('血条', await rectOf(page, 'hud-health'), { x: 50 * u, y: 20 * u, width: 300 * u, height: 50 * u })
    // 血条线（`:178-184`）：45 × 3，原点 CentreLeft、Y = 血条 Y + 半径 10 = 30 ⇒ 上边 = 30 − 1.5。
    expectRect('血条线', await rectOf(page, 'hud-health-line'), { x: 0, y: 28.5 * u, width: 45 * u, height: 3 * u })

    // 分数（`:191-192`）：Origin TopRight、Position (250, 50)；6 位线框 × 16 = 96 宽、字形高 26。
    expectRect('分数', await rectOf(page, 'hud-score-box'), { x: (250 - 96) * u, y: 50 * u, width: 96 * u, height: 26 * u })

    // 准确率（`:198-200`）：TopRight / TopRight、Position (−20, 20)；标签 12 + 数字行 26；数字行 = 整数 `###`（48）+ 小数 `.##` × 0.5（4 + 16）+ `#`（16）= 84。
    expectRect('准确率', await rectOf(page, 'hud-accuracy-box'), { x: W - 20 * u - 84 * u, y: 20 * u, width: 84 * u, height: 38 * u })

    // 连击（osu!，`:121-125`、`:140-145`）：BottomLeft / BottomLeft、Position (36, −66)、Scale 1.3；未缩放盒 = 标签 12 + 数字行 26 = 38 高、`0x` 线框 2 格 = 32 宽。
    expectRect('连击', await rectOf(page, 'hud-combo-box'), { x: 36 * u, y: H - 66 * u - 38 * 1.3 * u, width: 32 * 1.3 * u, height: 38 * 1.3 * u })

    // 判定误差条（`:214-226`）：26 × 204（自动尺寸，见 `BarHitErrorMeter.cs:86-106`）；左边那份 CentreLeft，右边那份 CentreRight 且镜像 ⇒ 贴右边。
    expectRect('误差条（左）', await rectOf(page, 'hud-hit-error-left'), { x: 0, y: H / 2 - 102 * u, width: 26 * u, height: 204 * u })
    expectRect('误差条（右）', await rectOf(page, 'hud-hit-error-right'), { x: W - 26 * u, y: H / 2 - 102 * u, width: 26 * u, height: 204 * u })

    // 按键计数器（`:239-241`）：BottomRight / BottomRight、Position (−(误差条宽 26 + 10), −(10 × 2 + (36 + 10)))；两个键各 52.5 × 45、间距 2。
    expectRect('按键计数器', await rectOf(page, 'key-counter'), { x: W - 36 * u - 107 * u, y: H - 66 * u - 45 * u, width: 107 * u, height: 45 * u })

    // 歌曲进度（`ArgonSongProgress.cs:47-48`、`ArgonSkin.cs:234-235`）：BottomCentre、Position (0, −10)、Scale (0.9, 1)；高 = 时间行 + 间隙 10 + 条 10；
    // 时间行高 = 字号 = 18 × (1 + (u − 1) / 2) 像素（`UprightAspectMaintainingContainer`，ScalingFactor 0.5）。
    const infoHeight = 18 + 9 * (u - 1)
    const progressHeight = infoHeight + 20 * u
    expectRect('歌曲进度', await rectOf(page, 'hud-song-progress'), { x: W * 0.05, y: H - 10 * u - progressHeight, width: W * 0.9, height: progressHeight })

    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 2. 数字是自绘字形，不是普通字体
// ---------------------------------------------------------------------------------------------------------------------------------

test('数字字形：分数 / 连击 / 准确率由自绘 SVG 字形格渲染，线框层 α 0.25，没有可见的字体文字', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startDemo(page, 'osu')

  const read = await page.evaluate(() => {
    const out: Record<string, unknown> = {}
    for (const id of ['hud-score', 'hud-combo', 'hud-accuracy']) {
      const root = document.querySelector(`[data-testid="${id}"]`) as HTMLElement
      const cells = Array.from(root.querySelectorAll('svg.cell'))
      // 可见文字：不在 `.sr`（视觉隐藏、1 × 1）里的文本节点。
      const visibleText: string[] = []
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = (n.textContent ?? '').trim()
        if (text !== '' && !(n.parentElement?.classList.contains('sr') ?? false)) visibleText.push(text)
      }
      const wire = root.querySelector('path.wire') as SVGPathElement | null
      const lit = root.querySelector('path.lit') as SVGPathElement | null
      out[id] = {
        cells: cells.length,
        wired: cells.filter((c) => c.getAttribute('data-wire')).length,
        chars: cells.map((c) => c.getAttribute('data-char')),
        visibleText,
        wireOpacity: wire ? Number(getComputedStyle(wire).opacity) : null,
        litFill: lit ? getComputedStyle(lit).fill : null,
        text: root.textContent,
      }
    }
    return out as Record<string, { cells: number; wired: number; chars: string[]; visibleText: string[]; wireOpacity: number | null; litFill: string | null; text: string }>
  })

  // 分数：6 位线框（标准化计分，`GameplayScoreCounter.cs:30`），开局为 0 ⇒ 最右一格是亮的「0」，其余 5 格只有线框。
  expect(read['hud-score']!.cells).toBe(6)
  expect(read['hud-score']!.wired).toBe(6)
  expect(read['hud-score']!.chars.slice(-1)).toEqual(['0'])
  // 连击：线框 2 格（`0x`，`ArgonComboCounter.cs:81-86`）。
  expect(read['hud-combo']!.cells).toBe(2)
  expect(read['hud-combo']!.chars).toEqual(['0', 'x'])
  // 准确率：`###` + `.##` + `#` = 3 + 3 + 1 = 7 格，文字 100.00%。
  expect(read['hud-accuracy']!.cells).toBe(7)
  expect(read['hud-accuracy']!.text).toBe('100.00%')
  for (const id of ['hud-score', 'hud-combo', 'hud-accuracy']) {
    const r = read[id]!
    expect(r.visibleText, `${id} 不应有可见的字体文字（只有视觉隐藏的读屏文字）`).toEqual([])
    expect(r.wireOpacity, `${id} 线框层透明度（官方 WireframeOpacity 0.25）`).toBeCloseTo(0.25, 3)
    expect(r.litFill, `${id} 亮字形取文字颜色（白）`).toBe('rgb(255, 255, 255)')
  }

  // 像素：分数那一行里，最右那格（亮 0）的平均亮度 > 左边只有线框的格 > 行外背景。
  const scoreBox = await rectOf(page, 'hud-score')
  const cellRects = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="hud-score"] svg.cell')).map((c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }))
  await waitForNextRenderFrame(page)
  const png = decodePng(await page.screenshot({ clip: { x: Math.max(scoreBox.x - 40, 0), y: scoreBox.y, width: scoreBox.width + 40, height: scoreBox.height } }))
  const luminance = (rect: Rect, originX: number): number => {
    let sum = 0
    let count = 0
    // 截图尺寸是 clip 取整后的像素数，矩形的小数边会越界一行 / 一列：取整后再夹进图内。
    for (let y = Math.max(Math.floor(rect.y - scoreBox.y), 0); y < Math.min(Math.ceil(rect.y - scoreBox.y + rect.height), png.height); y++) {
      for (let x = Math.max(Math.floor(rect.x - originX), 0); x < Math.min(Math.ceil(rect.x - originX + rect.width), png.width); x++) {
        const [r, g, b] = png.getPixel(x, y)
        sum += (r + g + b) / 3
        count++
      }
    }
    return sum / count
  }
  const originX = Math.max(scoreBox.x - 40, 0)
  const litLum = luminance(cellRects.at(-1)!, originX)
  const wireLum = luminance(cellRects[0]!, originX)
  const gapLum = luminance({ x: originX, y: scoreBox.y, width: Math.max(scoreBox.x - originX - 4, 4), height: scoreBox.height }, originX)
  expect(litLum, `亮格亮度 ${litLum.toFixed(1)} 应大于线框格 ${wireLum.toFixed(1)}`).toBeGreaterThan(wireLum + 8)
  expect(wireLum, `线框格亮度 ${wireLum.toFixed(1)} 应大于行外背景 ${gapLum.toFixed(1)}`).toBeGreaterThan(gapLum + 2)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 2b. 按键计数器：按下 / 松开
// ---------------------------------------------------------------------------------------------------------------------------------

test('按键计数器：按下时该键亮起（指示条下移 4 个官方单位、数字 +1），松开后回位', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await enableKeyCounter(page)
  await startOsz(page, buildOsz(buildOsu('keys', 870003, 5, [{ x: 256, y: 192, timeMs: 8000 }]), 12_000), 'keys.osz')

  const row = page.locator('[data-testid="key-counter-row"][data-action="leftButton"]')
  const indicator = row.locator('.indicator')
  await expect(row).toHaveAttribute('data-held', 'false')
  const u = unit(page)
  const indicatorShift = (): Promise<number> => indicator.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform).f)
  const indicatorAlpha = (): Promise<number> => indicator.evaluate((el) => Number(getComputedStyle(el).opacity))
  expect(await indicatorShift()).toBeCloseTo(0, 1)
  expect(await indicatorAlpha()).toBeCloseTo(0.5, 2)

  await page.keyboard.down('z')
  await expect(row).toHaveAttribute('data-held', 'true')
  await expect(row.locator('.count')).toHaveText('1')
  await page.waitForTimeout(300) // 10 ms 变满、60 ms OutQuint 下移
  expect(await indicatorShift(), '按下：指示条下移 4 u').toBeCloseTo(4 * u, 1)
  expect(await indicatorAlpha(), '按下：指示条满不透明').toBeCloseTo(1, 2)

  await page.keyboard.up('z')
  await expect(row).toHaveAttribute('data-held', 'false')
  await page.waitForTimeout(600) // 250 ms OutQuart 回位
  expect(await indicatorShift(), '松开：指示条回位').toBeCloseTo(0, 1)
  expect(await indicatorAlpha(), '松开：回到 0.5').toBeCloseTo(0.5, 2)
  await expect(row.locator('.count')).toHaveText('1') // 松开不改计数
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 3. 判定误差条：打出命中之后显示对应刻度
// ---------------------------------------------------------------------------------------------------------------------------------

test('判定误差条：早 / 晚 / 准的命中画在对应刻度，两份都有，平均箭头随浮动平均移动', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const circles = [
    { x: 100, y: 100, timeMs: 1500 },
    { x: 400, y: 100, timeMs: 3500 },
    { x: 250, y: 300, timeMs: 5500 },
  ]
  await startOsz(page, buildOsz(buildOsu('meter', 870001, 5, circles), 12_000), 'meter.osz')

  const stage = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stage.width, stage.height)

  // 没有命中时：两份误差条都在，没有线；色条按判定窗堆叠（OD 0：Meh 199.5、Ok 139.5、Great 79.5 ⇒ 高度 1、0.699、0.398）。
  for (const side of ['left', 'right']) {
    await expect(page.getByTestId(`hud-hit-error-${side}`)).toBeVisible()
    expect(await readHitErrorLines(page, side), `${side} 份没有命中时不应有线`).toHaveLength(0)
  }
  const barHeights = await page.getByTestId('hud-hit-error-left-bars-early').locator('.bar').evaluateAll((els) => els.map((e) => parseFloat((e as HTMLElement).style.height)))
  expect(barHeights.length).toBe(3)
  expect(barHeights[0]).toBeCloseTo(100, 1)
  expect(barHeights[1]).toBeCloseTo((139.5 / 199.5) * 100, 1)
  expect(barHeights[2]).toBeCloseTo((79.5 / 199.5) * 100, 1)

  // 命中：跳到「圆圈时刻 + 偏移」，同一段同步代码里派发点击（偏移 = 点击那一刻的谱面时钟 − 圆圈时刻）。
  async function hit(circle: { x: number; y: number; timeMs: number }, offsetMs: number): Promise<void> {
    const canvas = transform.toCanvas(circle.x, circle.y)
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
  await hit(circles[0]!, -60)
  await hit(circles[1]!, 60)
  await hit(circles[2]!, 0)
  await waitForNextRenderFrame(page)

  // 期望位置从判定核心自己记下的偏移算（`hitEvents[i].timeOffsetMs`，与 HUD 无关的独立读数）：跳转本身要花几毫秒，点击那一刻的时钟比「圆圈时刻 + 偏移」略晚，
  // 所以不拿名义偏移当期望。名义偏移只作健全检查（±15 ms 内）。
  const offsets = await page.evaluate(() => (window as unknown as { __owGameplayRuleset: () => { getScoreState: () => { hitEvents: readonly { timeOffsetMs: number }[] } } }).__owGameplayRuleset().getScoreState().hitEvents.map((e) => e.timeOffsetMs))
  expect(offsets.length, '三次命中应各记一个命中事件').toBe(3)
  for (const [i, nominal] of [-60, 60, 0].entries()) expect(Math.abs(offsets[i]! - nominal), `第 ${i} 次命中的实际偏移 ${offsets[i]} ms 应在名义 ${nominal} ms 的 ±15 ms 内`).toBeLessThan(15)

  const maxWindow = 199.5 // OD 0 的 Meh 窗（`odToHitWindows`：199.5）
  const expectedY = (offset: number): number => Math.min(Math.max((offset / maxWindow + 1) / 2, 0), 1)
  for (const side of ['left', 'right']) {
    const lines = (await readHitErrorLines(page, side)).map((l) => ({ y: l.y, result: l.result }))
    expect(lines.length, `${side} 份应有 3 条线`).toBe(3)
    for (const [i, line] of lines.entries()) expect(Math.abs(line.y - expectedY(offsets[i]!)), `${side} 第 ${i} 条线 y=${line.y}，期望 ${expectedY(offsets[i]!).toFixed(4)}（偏移 ${offsets[i]} ms）`).toBeLessThan(0.001)
    expect(lines.every((l) => l.result === HitResult.Great), `${side}：三次命中都在 Great 窗内`).toBe(true)
    expect(lines[1]!.y - lines[0]!.y, `${side}：早的线在晚的线上面（y 更小）`).toBeGreaterThan(0.25)
  }

  // 屏幕上的位置：线的中心在盒子内层（上边距 2、高 200）里按相对偏差分布。
  // 色条列入场时从 scaleY 0 长到 1（800 ms OutQuint，官方 `BarHitErrorMeter.cs`）：等它长完再量，否则线的屏幕位置带着缩放的余量。
  // Svelte 给 `@keyframes` 名字加了作用域前缀，所以按后缀匹配。
  const grown = await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSAnimation && a.animationName.endsWith('meter-grow')).map((a) => a.finished)).then((all) => all.length))
  expect(grown, '色条列的入场动画应在页面上（左右两份）').toBeGreaterThan(0)
  const u = unit(page)
  const innerTop = (await rectOf(page, 'hud-hit-error-left')).y + 2 * u
  // 线画在画布上：画布的布局盒（顶在列顶上方 2 单位）加上渲染器量出的线中心（画布内的 CSS 像素）。
  const canvasBox = await rectOf(page, 'hud-hit-error-left-canvas')
  const drawn = await readHitErrorLines(page, 'left')
  for (const [i, line] of drawn.entries()) expect(Math.abs(canvasBox.y + line.centreYPx - (innerTop + expectedY(offsets[i]!) * 200 * u)), `第 ${i} 条线的屏幕位置`).toBeLessThan(0.75)

  // 浮动平均：avg × 0.9 + 偏差 × 0.1（`BarHitErrorMeter.cs:431`）逐次叠；箭头跟着它。
  const average = offsets.reduce((avg, o) => avg * 0.9 + o * 0.1, 0)
  expect(Math.abs(Number(await page.getByTestId('hud-hit-error-left').getAttribute('data-average')) - average), '浮动平均').toBeLessThan(0.01)
  expect(Math.abs(Number(await page.getByTestId('hud-hit-error-left-average').getAttribute('data-y')) - expectedY(average)), '箭头位置').toBeLessThan(0.001)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 4. 血量低红边（D318）
// ---------------------------------------------------------------------------------------------------------------------------------

test('血量低红边：血量低于 0.2 时透明度随血量上升，高血量时为 0；不受 HUD 可见性影响；左右各 0.2 宽', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  // 一个会掉血的谱面：HP 10、十个圆间隔 1500 ms，一个都不点（每次失误之间有足够长的空档去暂停）。
  const circles = Array.from({ length: 10 }, (_, i) => ({ x: 256, y: 192, timeMs: 1500 + i * 1500 }))
  await startOsz(page, buildOsz(buildOsu('failing', 870002, 10, circles), 20_000), 'failing.osz')

  const layer = page.getByTestId('hud-failing-layer')
  await expect(layer).toHaveAttribute('data-shown', 'true')
  // 开局血量 1：目标 0，红边透明度为 0。
  expect(Number(await layer.getAttribute('data-alpha'))).toBeCloseTo(0, 2)

  // 在页内逐步跳到血量落在 (0.02, 0.18) 的时刻，并立刻暂停（冻结血量，让透明度收敛到确定的目标）。
  const found = await page.evaluate(() => {
    const w = window as unknown as { __owRequestSeek: (t: number) => void; __owGameplayRuleset: () => { getScoreState: () => { health: number; hasFailed: boolean } } }
    for (let t = 1500; t < 16_000; t += 25) {
      w.__owRequestSeek(t)
      const s = w.__owGameplayRuleset().getScoreState()
      if (s.hasFailed) return { t, health: s.health, failed: true }
      if (s.health > 0.02 && s.health < 0.18) return { t, health: s.health, failed: false }
    }
    return null
  })
  expect(found, '应该能找到血量落在 (0.02, 0.18) 的时刻').not.toBeNull()
  expect(found!.failed, `血量越过窗口前就失败了：${JSON.stringify(found)}`).toBe(false)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()

  const health = Number(await page.getByTestId('hud-health').getAttribute('data-health'))
  expect(health).toBeGreaterThan(0.01)
  expect(health).toBeLessThan(0.19)
  const target = Math.min(Math.max(0.4 * (1 - health / 0.2), 0), 0.4)
  await expect.poll(async () => Number(await layer.getAttribute('data-alpha')), { timeout: 8_000 }).toBeGreaterThan(target - 0.02)
  expect(Number(await layer.getAttribute('data-alpha')), `透明度应收敛到 ${target.toFixed(3)}（血量 ${health.toFixed(3)}）`).toBeLessThan(target + 0.02)

  // 几何：左右两条渐变各占 0.2 宽、盖满整屏高。
  const v = page.viewportSize()!
  const edges = await layer.locator('.edge').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }))
  expect(edges.length).toBe(2)
  expectRect('左红边', edges[0]!, { x: 0, y: 0, width: v.width * 0.2, height: v.height })
  expectRect('右红边', edges[1]!, { x: v.width * 0.8, y: 0, width: v.width * 0.2, height: v.height })
  // 渲染出来的实际不透明度（整层 × 渐变层）= 0.4 × (1 − 血量 / 0.2) 附近。
  const rendered = await layer.evaluate((el) => Number(getComputedStyle(el.querySelector('.boxes')!).opacity) * Number(getComputedStyle(el).opacity))
  expect(rendered).toBeGreaterThan(target - 0.02)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('血量低红边：HUD 可见性设为 never 时红边仍在（HUD 本身隐藏）；taiko 没有红边', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await selectOption(page.getByTestId('settings-hud-visibility-mode'), 'never')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  // 48j：HUD 隐藏是主件层的淡出（`.hud` 本身还在，皮肤的游玩区层不随 HUD 隐藏，`HUDOverlay.cs:178-183`）。
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')
  await expect(page.getByTestId('hud-main')).toBeHidden()
  const layer = page.getByTestId('hud-failing-layer')
  await expect(layer).toHaveAttribute('data-shown', 'true')
  expect(await layer.evaluate((el) => getComputedStyle(el).display)).not.toBe('none')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('血量低红边：taiko（累积式血量处理）不显示', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startDemo(page, 'taiko')
  await expect(page.getByTestId('hud-failing-layer')).toHaveAttribute('data-shown', 'false')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 5. 四个模式
// ---------------------------------------------------------------------------------------------------------------------------------

/** 各模式的误差条色条数（官方 `HitWindows.GetAllAvailableWindows().Where(IsHit)`）：osu 3、taiko 2、mania 5、catch 5（无判定窗的 `EmptyHitWindows` 五档窗 0）。 */
const METER_BARS: Record<Mode, number> = { osu: 3, taiko: 2, catch: 5, mania: 5 }
const FAILING_SHOWN: Record<Mode, boolean> = { osu: true, taiko: false, catch: true, mania: true }

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  test(`${mode}：HUD 部件齐全，连击在该模式的官方位置，误差条按该模式的判定窗画色条`, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await startDemo(page, mode)

    const v = page.viewportSize()!
    const u = unit(page)
    await expect(page.getByTestId('hud-root')).toHaveAttribute('data-mode', mode)
    for (const id of ['hud-health', 'hud-score', 'hud-accuracy', 'hud-combo', 'hud-song-progress', 'hud-hit-error-left', 'hud-hit-error-right']) {
      await expect(page.getByTestId(id), `${mode}：${id}`).toBeVisible()
    }
    expect(await page.getByTestId('hud-hit-error-left-bars-early').locator('.bar').count(), `${mode} 的色条数`).toBe(METER_BARS[mode])
    await expect(page.getByTestId('hud-failing-layer')).toHaveAttribute('data-shown', String(FAILING_SHOWN[mode]))

    const combo = await rectOf(page, 'hud-combo-box')
    if (mode === 'mania') {
      // `ManiaArgonSkinTransformer.cs:53-55`：TopCentre / Centre、Position (0, 200)；没有标签与 'x'（`ArgonManiaComboCounter.cs:15`）⇒ 盒子只有数字行，线框 1 格 = 16 × 26。
      expectRect('mania 连击', combo, { x: v.width / 2 - 8 * u, y: 200 * u - 13 * u, width: 16 * u, height: 26 * u })
      expect(await page.getByTestId('hud-combo-box').locator('.label').count(), 'mania 连击没有标签').toBe(0)
    } else {
      // osu / taiko / catch 同一处（`TaikoArgonSkinTransformer.cs:46`；catch 走默认）：BottomLeft、(36, −66)、× 1.3。
      expectRect(`${mode} 连击`, combo, { x: 36 * u, y: v.height - 66 * u - 38 * 1.3 * u, width: 32 * 1.3 * u, height: 38 * 1.3 * u })
    }
    expect(errors, `${mode} 页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
