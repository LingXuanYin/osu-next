// 05d 号票（DEBTS D97）第二段：主菜单曲名跑马灯（`menu-ticker`）的静态样式——读被测性质本身，不拿别的量反推。
//
// 为什么单开一份：`05d-main-menu-expand-delay.spec.ts` 是计时用例（逐帧 rAF 采样，对 CPU 争用敏感）；本文件只读计算样式与
// 盒几何，不看时间。两份同属 05d，互不共用状态。
//
// 官方出处（`osu.Game/Screens/Menu/SongTicker.cs`、`osu.Game/Graphics/Sprites/OsuSpriteText.cs`、框架 `SpriteText.cs`，
// 均 @ pinned-b11b274d / pinned-framework-2026.629.0；逐行引用与换算见 `src/screens/menu/MainMenu.svelte` 的 `.mm-ticker*` 注释）：
//   - 文字阴影：`OsuSpriteText.cs:17-21` 设 `Shadow = true`；框架缺省 `shadowColour = (0, 0, 0, 0.2)`、`shadowOffset = (0, 0.06)`
//     （`SpriteText.cs:194`、`:213`），偏移 = `shadowOffset × 字号`（`:508-509`），不模糊（`SpriteText.DrawNode.cs:66-78`），
//     alpha 再乘 `max(R, G, B)²`（`SpriteText.DrawNode.cs:55-61`）。
//   - 直体：`OsuFont.cs:96-101` 的 `getItalics()` 恒为 false。
//   - 字号 24 / 16（`SongTicker.cs:77`、`:83`）；`UseFullGlyphHeight` 缺省 true ⇒ 行盒高 = 字号（`TextBuilder.cs:191`）；
//     两行之间 `Spacing = (0, 3)`（`:70`）；宿主 `Margin.Right = 15`（`MainMenu.cs:183-187`）；`AutoSizeAxes = Both`、无 `MaxWidth`。
//
// 断言读的就是这些性质（样式部分用 `expect.soft`：一次运行把每一条红绿都报出来，拔线与 head 对照才看得清「哪几条红」）：计算出的 `text-shadow`（有无、颜色、偏移、模糊）、`font-style`、字号、盒高、两行盒之间的间距、
// 右缘到视口的距离、长标题时跑马灯宽度没有被截在 280 px。拔线（读数在 `.scratch/rebuild/lane-reports-2026-10-01/05d-evidence/seg2/` 的
// `runs/e2e-m3-noshadow.json` 与 `leader-recheck/mut-*.json`）：去掉 `text-shadow` ⇒ 两行各自的「恰好一层、可解析」红；
// 标题恢复 `font-style: italic` ⇒ 只有「标题应为直体」红；删掉 `line-height: 1`（退回继承的 1.5）⇒ 两条行盒高红，
// 行距那条不红（它量的是两个盒之间的 `gap`，盒变高不改变它）；恢复 `max-width: 280px` ⇒ 「不设 max-width」与
// 「宽度应远大于旧上限 280 px」红。
import { test, expect, type Locator } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { readScreenUnit } from './helpers/screenUnit117'

/** 160 个无空格字母：远超旧上限 280 px，也远超 1366 的视口宽（标题向左生长，被舞台 `overflow: hidden` 裁掉）。 */
const LONG_WORD = Array.from({ length: 160 }, (_, i) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i % 26]).join('')
const FIXTURE = { setId: 850401, title: `Ticker Style ${LONG_WORD}`, artist: 'Style Artist 05d' }

/** 官方 `Spacing = (0, 3)`（`SongTicker.cs:70`）。 */
const OFFICIAL_SPACING_PX = 3
/** 官方宿主 `Margin { Right = 15 }`（`MainMenu.cs:183-187`）。 */
const OFFICIAL_RIGHT_MARGIN_PX = 15
/** 框架缺省阴影（`SpriteText.cs:194`、`:213`）。 */
const OFFICIAL_SHADOW_ALPHA = 0.2
const OFFICIAL_SHADOW_OFFSET_EM = 0.06

function buildTickerOsu(f: { setId: number; title: string; artist: string }): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 500
Mode: 0

[Metadata]
Title:${f.title}
TitleUnicode:${f.title}
Artist:${f.artist}
ArtistUnicode:${f.artist}
Creator:05d-agent
Version:Ticker
Tags:
BeatmapID:0
BeatmapSetID:${f.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,2,0,50,1,0

[HitObjects]
100,100,6000,5,0,0:0:0:0:
`
}

interface LineStyle {
  readonly fontStyle: string
  readonly fontSizePx: number
  readonly color: string
  readonly textShadow: string
  readonly top: number
  readonly bottom: number
  readonly height: number
}

interface ShadowParts {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly alpha: number
  readonly xPx: number
  readonly yPx: number
  readonly blurPx: number
}

async function lineStyle(el: Locator): Promise<LineStyle> {
  return el.evaluate((node): LineStyle => {
    const cs = getComputedStyle(node)
    const r = node.getBoundingClientRect()
    return {
      fontStyle: cs.fontStyle,
      fontSizePx: Number.parseFloat(cs.fontSize),
      color: cs.color,
      textShadow: cs.textShadow,
      top: r.top,
      bottom: r.bottom,
      height: r.height,
    }
  })
}

/** 把 Chromium 的计算值 `color(srgb 0 0 0 / 0.187648) 0px 1.44px 0px`（或 `rgba(0, 0, 0, 0.19) 0px 1.44px 0px`）拆开。
 *  只接受「恰好一层阴影」；多层、`none`、解析不出都返回 `undefined`，由断言以可读的消息报红。 */
function parseShadow(value: string): ShadowParts | undefined {
  if (value === 'none') return undefined
  const lengths = [...value.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]))
  if (lengths.length !== 3) return undefined
  const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/.exec(value)
  if (srgb) {
    return {
      r: Number(srgb[1]) * 255,
      g: Number(srgb[2]) * 255,
      b: Number(srgb[3]) * 255,
      alpha: srgb[4] === undefined ? 1 : Number(srgb[4]),
      xPx: lengths[0]!,
      yPx: lengths[1]!,
      blurPx: lengths[2]!,
    }
  }
  const rgba = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(value)
  if (!rgba) return undefined
  return {
    r: Number(rgba[1]),
    g: Number(rgba[2]),
    b: Number(rgba[3]),
    alpha: rgba[4] === undefined ? 1 : Number(rgba[4]),
    xPx: lengths[0]!,
    yPx: lengths[1]!,
    blurPx: lengths[2]!,
  }
}

/** `rgb(243, 242, 247)` / `rgba(…)` 的最大通道（0..1）。 */
function maxChannel01(color: string): number {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(color)
  if (!m) throw new Error(`05d 样式：认不出文字颜色 ${color}`)
  return Math.max(Number(m[1]), Number(m[2]), Number(m[3])) / 255
}

function note(name: string, value: unknown): void {
  test.info().annotations.push({ type: `05d-${name}`, description: JSON.stringify(value) })
}

test('主菜单跑马灯的样式：两行都有官方文字阴影、标题直体、字号 24/16、行距 3、右缘 15、宽度不设上限', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([
    {
      name: `ticker-${FIXTURE.setId}.osz`,
      mimeType: 'application/octet-stream',
      buffer: buildMenuTestOsz({ 'ticker.osu': buildTickerOsu(FIXTURE) }, toneWav(8)),
    },
  ])
  const rows = page.getByTestId('beatmap-set')
  await expect(rows).toHaveCount(1, { timeout: 10000 })
  await rows.first().click() // `selectRow()` → `jukebox.ensurePlaying()`：让主菜单跑马灯有内容
  await globalSettled(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  const ticker = page.getByTestId('menu-ticker')
  const title = ticker.locator('.mm-ticker-title')
  const artist = ticker.locator('.mm-ticker-artist')
  await expect(title).toHaveText(FIXTURE.title)
  await expect(artist).toHaveText(FIXTURE.artist)

  const t = await lineStyle(title)
  const a = await lineStyle(artist)
  const tickerRect = await ticker.evaluate((n) => {
    const r = n.getBoundingClientRect()
    const cs = getComputedStyle(n)
    return { left: r.left, right: r.right, width: r.width, maxWidth: cs.maxWidth, whiteSpace: cs.whiteSpace, viewportW: window.innerWidth }
  })
  note('ticker-style', { title: t, artist: a, ticker: tickerRect })

  // 1. 两行都带框架缺省阴影：偏移 (0, 0.06 × 字号)、不模糊、黑色、alpha = 0.2 × max(R,G,B)²（取文字自己的颜色）。
  for (const [name, line] of [
    ['标题', t],
    ['艺术家', a],
  ] as const) {
    const s = parseShadow(line.textShadow)
    expect.soft(s, `${name}的 text-shadow 应当恰好一层、可解析（官方 OsuSpriteText.Shadow = true），实际 ${line.textShadow}`).toBeDefined()
    if (!s) continue // 没有阴影时下面几项没有对象可读；上面那条已经红了
    expect.soft(s.xPx, `${name}阴影的水平偏移`).toBeCloseTo(0, 2)
    expect.soft(s.yPx, `${name}阴影的垂直偏移应为 0.06 × 字号 ${line.fontSizePx}px`).toBeCloseTo(OFFICIAL_SHADOW_OFFSET_EM * line.fontSizePx, 2)
    expect.soft(s.blurPx, `${name}阴影不模糊（官方把字形原样再画一遍，SpriteText.DrawNode.cs:66-78）`).toBe(0)
    expect.soft([s.r, s.g, s.b], `${name}阴影是黑色（官方 shadowColour = (0,0,0,0.2)）`).toEqual([0, 0, 0])
    const expectedAlpha = OFFICIAL_SHADOW_ALPHA * maxChannel01(line.color) ** 2
    expect.soft(s.alpha, `${name}阴影 alpha 应为 0.2 × max(R,G,B)² = ${expectedAlpha.toFixed(4)}（文字色 ${line.color}）`).toBeCloseTo(expectedAlpha, 2)
  }

  // 117（A-01）：以下长度都是官方屏幕单位，屏幕上乘 u（1280×720 时 0.888671875）。字号经浏览器量化到 1/64 px 左右，容差 0.05。
  const u = await readScreenUnit(page)
  // 2. 直体（官方 getItalics() 恒为 false）与字号 24 / 16，行盒高 = 字号（UseFullGlyphHeight）。
  expect.soft(t.fontStyle, '标题应为直体').toBe('normal')
  expect.soft(a.fontStyle, '艺术家应为直体').toBe('normal')
  expect.soft(t.fontSizePx).toBeCloseTo(24 * u, 1)
  expect.soft(a.fontSizePx).toBeCloseTo(16 * u, 1)
  expect.soft(t.height, '标题行盒高 = 字号（单行、line-height 1）').toBeCloseTo(t.fontSizePx, 1)
  expect.soft(a.height, '艺术家行盒高 = 字号').toBeCloseTo(a.fontSizePx, 1)

  // 3. 两行盒之间恰好是 Spacing = (0, 3)。
  expect.soft(a.top - t.bottom, '标题盒下沿到艺术家盒上沿').toBeCloseTo(OFFICIAL_SPACING_PX * u, 1)

  // 4. 右缘距视口 15（宿主 Margin.Right）。
  expect.soft(tickerRect.viewportW - tickerRect.right, '跑马灯右缘到视口右缘').toBeCloseTo(OFFICIAL_RIGHT_MARGIN_PX * u, 1)

  // 5. 宽度不设上限：160 字母的标题把跑马灯撑到远大于旧上限 280 px，且不折行（标题盒仍是单行高 24，上面已断言）。
  expect.soft(tickerRect.maxWidth, '不设 max-width').toBe('none')
  expect.soft(tickerRect.whiteSpace).toBe('nowrap')
  expect.soft(tickerRect.width, '长标题时跑马灯宽度应远大于旧上限 280 px').toBeGreaterThan(1000)

  expect(errors).toEqual([])
})
