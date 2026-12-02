// 深石墨阶梯整体偏暗（`--gray-950`…`--gray-600` 的亮度都在 L11–19% 一带），直接引用 `var(--gray-N)` 的前景、轨道、徽章必须挑一档
// 能和底面分开的：非文字元素对底面的对比度 ≥ 3:1（WCAG 1.4.11）。这里钉住两处曾经分不开的地方，颜色一律从 `src/app.css` 的令牌里读。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

type Rgb = [number, number, number]

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8')
const volume = readFileSync(new URL('./VolumeOverlay.svelte', import.meta.url), 'utf8')
const listing = readFileSync(new URL('./BeatmapListingOverlay.svelte', import.meta.url), 'utf8')

function token(name: string): string {
  const m = new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm').exec(css)
  assert.ok(m, `app.css 里没有令牌 --${name}`)
  return m[1]!.trim()
}

function rgb(value: string): Rgb {
  const alias = /^var\(--([\w-]+)\)$/.exec(value.trim())
  if (alias) return rgb(token(alias[1]!))
  const mix = /^color-mix\(in srgb,\s*(var\(--[\w-]+\)),\s*black\s+([\d.]+)%\)$/.exec(value.trim())
  if (mix) return rgb(mix[1]!).map((c) => c * (1 - Number(mix[2]) / 100)) as Rgb
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())
  assert.ok(hex, `读不出 #rrggbb：${value}`)
  return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)) as Rgb
}

const lin = (v: number): number => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const lum = (c: Rgb): number => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

/** `<style>` 里 `\n  <selector> {` 这条规则里某个声明的值。 */
function declaration(source: string, selector: string, property: string): string {
  const at = source.indexOf(`\n  ${selector} {`)
  assert.ok(at >= 0, `找不到规则 ${selector}`)
  const open = source.indexOf('{', at)
  const body = source.slice(open + 1, source.indexOf('}', open))
  const m = new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`).exec(body)
  assert.ok(m, `规则 ${selector} 里没有 ${property}`)
  return m[1]!.trim()
}

test('音量环轨（--gray-N）对表盘底 ≥ 3:1', () => {
  const dial = rgb(declaration(volume, '.vm-dial', 'background'))
  const track = rgb(declaration(volume, '.vm-track', 'stroke'))
  const ratio = contrast(track, dial)
  assert.ok(ratio >= 3, `环轨对表盘 ${ratio.toFixed(2)}:1，低于 3:1`)
})

test('谱面列表 graveyard 徽章对卡片底 ≥ 3:1，徽章上的字 ≥ 4.5:1', () => {
  const card = rgb(declaration(listing, '.card-content', 'background'))
  const badge = rgb(declaration(listing, '.status-graveyard', 'background'))
  const ratio = contrast(badge, card)
  assert.ok(ratio >= 3, `graveyard 徽章对卡片底 ${ratio.toFixed(2)}:1，低于 3:1`)
  const text = rgb(declaration(listing, '.status-pill', 'color'))
  assert.ok(contrast(text, badge) >= 4.5, '徽章上的字对比度低于 4.5:1')
})
