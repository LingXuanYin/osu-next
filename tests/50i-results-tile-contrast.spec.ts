// 50i：结算页统计小牌上，判定色文字压在小牌底（--stat-title-bg）上的对比度不低于 4.5:1（WCAG AA 小字，46a 定的标准）。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/50i-results-tile-contrast.spec.ts
//
// 官方结构：`StatisticDisplay.cs:56-66`，判定结果色的标题文字压在 #222 胶囊上；判定色 127 起取官方值（Miss 一档放宽到 3:1，见 MIN_CONTRAST_MISS），`--stat-title-bg` 仍是自选色。
// 46a 当时只按结算页底 #0e0e11 给 Miss 调过明度（4.86:1），没有按小牌底算：Miss 在小牌上是 4.17:1。
//
// 读数全部来自渲染后的计算色（`getComputedStyle` 的 `color` 与 `background-color`），WCAG 公式在本文件里独立写一份，不 import 产品代码。
// 用有 Miss 的成绩进结算页（什么也不按：谱面的头、tick、尾都判 Miss），Miss 计数大于 0，同一页上列出的每一张判定小牌都要达标。
//
// 拔线（50i 当时，先红后绿由本文件满足）：`--judgement-miss` 明度改回 52% ⇒ miss 一条红；`--judgement-great` 明度改回 68% ⇒ great / tick / slider end 三条红。
// 127 之后各档是官方值（Miss 一档的下限放宽到 3:1），上面两条拔线不再适用；本文件改守「小牌文字压在小牌底上看得清」这个现象。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz, playSliderRound } from './helpers/results46'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const ROUND_TIMEOUT_MS = 180_000
const MIN_CONTRAST = 4.5
// 127：判定色改用官方 `OsuColour.ForHitResult`（所有者 2026-11-16 裁定）。官方 Miss 是 Red #ed1121，压在 --stat-title-bg 上约 3.7:1（官方的 #222 胶囊上更低），
// 色值不能再为对比度调：Miss 一档只守 WCAG 的 3:1 下限（大字 / 非文字），其余各档仍 4.5。
const MIN_CONTRAST_MISS = 3

type Rgb = [number, number, number]

function parseRgba(css: string): { rgb: Rgb; alpha: number } {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?/.exec(css)
  if (!m) throw new Error(`解析不了颜色：${css}`)
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4])
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: a }
}

/** WCAG 2.x 相对亮度与对比度（独立于产品实现）。 */
function luminance([r, g, b]: Rgb): number {
  const lin = (c: number): number => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** 从真实入口进结算页：选歌页导入谱面，点第一个难度开局（与 46e / 46h 同一条路径）。 */
async function importAndStart(page: Page, name: string, osz: Buffer): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
}

test('50i 结算页判定小牌：每一张小牌的文字色压在小牌底上都不低于 4.5:1（含 Miss）', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '50i-miss.osz', buildOsz(950901))
  await playSliderRound(page, 'none')

  await expect(page.getByTestId('results-breakdown-row-miss'), 'Miss 小牌可见').toBeVisible()
  const missCount = Number(await page.getByTestId('results-breakdown-count-miss').innerText())
  expect(missCount, '前提：这一局有 Miss').toBeGreaterThan(0)

  const tiles = await page.locator('[data-testid^="results-breakdown-row-"] .stat-header').evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el)
      return {
        slug: (el.parentElement?.getAttribute('data-testid') ?? '').replace('results-breakdown-row-', ''),
        text: el.textContent ?? '',
        colour: style.color,
        background: style.backgroundColor,
      }
    }),
  )
  expect(tiles.length, '前提：列出了判定小牌（含 Miss）').toBeGreaterThanOrEqual(4)
  expect(tiles.map((t) => t.slug), '前提：Miss 小牌在列').toContain('miss')

  const readings = tiles.map((t) => {
    const fg = parseRgba(t.colour)
    const bg = parseRgba(t.background)
    expect(bg.alpha, `${t.slug} 的小牌底是不透明的（否则要先和它后面的颜色合成才能算对比度）`).toBe(1)
    return { slug: t.slug, text: t.text, ratio: contrast(fg.rgb, bg.rgb), fg: t.colour, bg: t.background }
  })
  const table = readings.map((r) => `${r.slug.padEnd(16)} ${r.text.padEnd(12)} ${r.ratio.toFixed(3)}  ${r.fg} on ${r.bg}`).join('\n')

  const soft = expect.configure({ soft: true })
  for (const r of readings) {
    const min = r.slug === 'miss' ? MIN_CONTRAST_MISS : MIN_CONTRAST
    soft(r.ratio, `${r.slug}（${r.text}）文字色对小牌底的对比度应不低于 ${min}，实际 ${r.ratio.toFixed(3)}\n${table}`).toBeGreaterThanOrEqual(min)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
