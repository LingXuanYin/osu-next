import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PANEL_UNITS } from './songSelectLayout.ts'

// 选歌页右列面板的斜切（design-system「斜切」）：面板是左缘 /-形倾斜的平行四边形，用 clip-path 只裁底、文字不转。
// 顶边内缩量 `--ss-sh` = 面板高 × `--shear-factor`（0.2 = 官方 `OsuGame.SHEAR`），CSS 里按「单位 × 高」写死，面板高来自 `PANEL_UNITS`。
// 这里把两边钉在一起：改了面板高而没改 `--ss-sh`，斜缘就不再贴着色条与白条，测试红。

const css = readFileSync(new URL('./SongSelect.svelte', import.meta.url), 'utf8')

/** 规则里 `--ss-sh: calc(var(--ss-u) * N * var(--shear-factor))` 的 N。`selector` 是写在 `\n  ` 之后、` {` 之前的选择器全文。 */
function shearUnits(selector: string): number {
  const at = css.indexOf(`\n  ${selector} {`)
  assert.ok(at >= 0, `找不到规则 ${selector}`)
  const body = css.slice(css.indexOf('{', at), css.indexOf('}', at))
  const m = /--ss-sh:\s*calc\(var\(--ss-u\)\s*\*\s*([\d.]+)\s*\*\s*var\(--shear-factor\)\)/.exec(body)
  assert.ok(m, `规则 ${selector} 没有按 单位 × 高 × --shear-factor 写 --ss-sh`)
  return Number(m[1])
}

test('每种面板的 --ss-sh 用的高就是 PANEL_UNITS 里它的面板高', () => {
  assert.equal(shearUnits('.ss-group-header'), PANEL_UNITS.group)
  assert.equal(shearUnits('.ss-set'), PANEL_UNITS.set)
  assert.equal(shearUnits('.ss-row'), PANEL_UNITS.standalone)
  assert.equal(shearUnits('.ss-row.ss-row-in-set'), PANEL_UNITS.beatmap)
})

test('三种面板共用同一条斜切裁剪：顶边内缩 --ss-sh、其余三角贴满', () => {
  assert.match(css, /\.ss-group-header, \.ss-set, \.ss-row \{[^}]*clip-path: polygon\(var\(--ss-sh\) 0, 100% 0, 100% 100%, 0 100%\)/)
})

test('斜切因子 0.2 与角度 11.31 度互相对得上（atan 0.2）', () => {
  const degrees = (Math.atan(0.2) * 180) / Math.PI
  assert.ok(Math.abs(degrees - 11.31) < 0.005, `atan(0.2) = ${degrees}`)
})
