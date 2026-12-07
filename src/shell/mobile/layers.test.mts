// #192 层级约定：`layers.ts` 的数值满足公共约定的顺序，且与 `src/app.css` 里声明的同名 CSS 变量逐个相等。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LAYER, LAYER_CSS_VAR, OVERLAY_BAND, TOAST_BAND, type LayerName } from './layers.ts'

test('顺序：sheet 带 > 提示条 44 > 屏内 41；通知带 > sheet 带；弹层 > 通知带', () => {
  assert.equal(LAYER.modeFitBanner, 44)
  assert.equal(LAYER.screenDim, 45)
  assert.ok(LAYER.screenTop <= 41)
  assert.ok(LAYER.modeFitBanner > LAYER.screenTop)
  for (const name of ['panel', 'sheet'] as const) {
    assert.ok(LAYER[name] >= OVERLAY_BAND.min && LAYER[name] <= OVERLAY_BAND.max, `${name} 在 46–58 带里`)
    assert.ok(LAYER[name] > LAYER.screenDim && LAYER[name] > LAYER.modeFitBanner, `${name} 高于提示条与压暗层`)
  }
  assert.ok(LAYER.sheet > 51, 'sheet 高于工具栏（50/51），遮罩盖得住它')
  assert.ok(LAYER.toast >= TOAST_BAND.min && LAYER.toast <= TOAST_BAND.max)
  assert.ok(LAYER.toast > OVERLAY_BAND.max)
  assert.ok(LAYER.popup >= 75 && LAYER.popup > TOAST_BAND.max)
})

test('app.css 的 :root 声明了每个层级变量，数值与 LAYER 相同；没有多出来的 --layer-*', () => {
  const css = readFileSync(new URL('../../app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const declared = new Map<string, string>()
  for (const m of css.matchAll(/(--layer-[a-z0-9-]+)\s*:\s*([^;]+);/g)) declared.set(m[1]!, m[2]!.trim())
  const names = Object.keys(LAYER) as LayerName[]
  for (const name of names) {
    assert.equal(declared.get(LAYER_CSS_VAR[name]), String(LAYER[name]), `${LAYER_CSS_VAR[name]}`)
  }
  assert.deepEqual([...declared.keys()].sort(), names.map((n) => LAYER_CSS_VAR[n]).sort())
})
