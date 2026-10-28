// 渲染像素的文字对比度（21b-1 第二阶段 b2，按钮文字的判据）。
//
// 量法（`measureBrightTextOnBlock`）：
//   1. 等元素的盒子静止（`settledBox`），截它的盒子。截图是合成器输出，所以叠在上面的伪元素、光晕、阴影都算进去；
//   2. 字色取区域里最亮的像素（白字的笔画芯是满白；光晕比白暗，所以取亮度和最大的那个，不取「最接近白」的）；
//   3. 底色取区域里出现最多的颜色。前提是字只占区域的一小部分像素：字的盒子紧贴字（如按钮的 `.label`）时这个前提不成立，
//      白字会成为出现最多的颜色，读数必为 1:1。这时调用方要传底色取样区（`bgSample`），只在色块里取；
//   4. 对比度按 WCAG 2.x 的相对亮度公式：(L1 + 0.05) / (L2 + 0.05)，L1 为较亮一方。
// 判据（WCAG 1.4.3）：正文 ≥ 4.5:1；大字（≥ 14 pt 粗体，约 18.7 px）≥ 3:1。按钮字是 28 号粗体，属于大字。
// DPR 由调用方的 `test.use({ deviceScaleFactor })` 决定（46a 与 21b-1 都用 3）。
//
// 从 `tests/46a-a11y.spec.ts` 搬来：原名 `measureRankLetter`（46a 里已没有调用处）。搬来时函数体与原文逐字相同、只改了名字；
// 之后加了可选的底色取样区参数 `bgSample`，不传时行为与原文相同。

import type { Locator, Page } from '@playwright/test'
import { decodePng } from './pngTools'

export type Rgb = [number, number, number]

export const lin = (v: number): number => {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export const luminance = (c: Rgb): number => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])

export function contrastOf(a: Rgb, b: Rgb): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** 等元素的盒子在两次相隔 120 ms 的读数里完全一致（列表的滚动居中、面板的位移过渡都走完），再返回它。截图前必须先等：盒子在动，clip 与环就对不上。 */
export async function settledBox(target: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let prev: { x: number; y: number; width: number; height: number } | null = null
  for (let i = 0; i < 60; i++) {
    const box = await target.boundingBox()
    if (!box) throw new Error('元素没有盒子')
    if (prev && prev.x === box.x && prev.y === box.y && prev.width === box.width && prev.height === box.height) return box
    prev = box
    await target.page().waitForTimeout(120)
  }
  throw new Error('元素的盒子 7 秒内没有静止')
}

/**
 * 白字压在色块上的渲染对比度（量法见文件头）。字色取 `target` 盒子里最亮的像素。
 * 底色：不传 `bgSample` 时取 `target` 盒子里出现最多的颜色；传了，就只在 `bgSample` 的盒子里取。
 * `bgSample` 的取样区是它的静止盒子的横向中间 50%（25%–75%），纵向满高：全落在色块里面。字的盒子紧贴字形时（如按钮的 `.label`）必须这样传。
 */
export async function measureBrightTextOnBlock(page: Page, target: Locator, bgSample?: Locator): Promise<{ fg: Rgb; bg: Rgb; ratio: number }> {
  const box = await settledBox(target)
  const text = scan(decodePng(await page.screenshot({ clip: box, animations: 'disabled' })))
  let bgCounts = text.counts
  if (bgSample !== undefined) {
    const s = await settledBox(bgSample)
    const clip = { x: s.x + s.width * 0.25, y: s.y, width: s.width * 0.5, height: s.height }
    bgCounts = scan(decodePng(await page.screenshot({ clip, animations: 'disabled' }))).counts
  }
  let bgKey = -1
  let bgCount = 0
  for (const [key, n] of bgCounts) if (n > bgCount) [bgKey, bgCount] = [key, n]
  const fg = asRgb(text.brightest)
  const bg = asRgb(bgKey)
  return { fg, bg, ratio: contrastOf(fg, bg) }
}

/** 一张截图的两个统计：亮度和最大的像素（字色），以及每种颜色的像素数（底色）。 */
function scan(img: { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] }): {
  brightest: number
  counts: Map<number, number>
} {
  const counts = new Map<number, number>()
  let brightest = 0
  let brightSum = -1
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const [r, g, b] = img.getPixel(x, y)
      const key = (r << 16) | (g << 8) | b
      counts.set(key, (counts.get(key) ?? 0) + 1)
      if (r + g + b > brightSum) [brightest, brightSum] = [key, r + g + b]
    }
  }
  return { brightest, counts }
}

function asRgb(key: number): Rgb {
  return [(key >> 16) & 255, (key >> 8) & 255, key & 255]
}

