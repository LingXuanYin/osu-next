import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { comboColourAt, DEFAULT_COMBO_COLOURS, hsl, TINT_BASE } from './colours.ts'

// `TINT_BASE` 必须与 `src/app.css` 的 `--tint-base-0..5` 逐值同步（见 colours.ts 顶部注释）。
// 只读 app.css，不属于本票文件所有权，改动方向永远是"这边配平那边"。
const appCssPath = fileURLToPath(new URL('../app.css', import.meta.url))
const appCss = readFileSync(appCssPath, 'utf8')

test('TINT_BASE 与 src/app.css 的 --tint-base-0..5 逐值一致', () => {
  for (let level = 0; level <= 5; level++) {
    const re = new RegExp(`--tint-base-${level}:\\s*([^;]+);`)
    const match = re.exec(appCss)
    assert.ok(match, `app.css 里找不到 --tint-base-${level}`)
    const cssValue = match![1].trim()
    const oursValue = TINT_BASE[level as keyof typeof TINT_BASE]
    // app.css 写的是 `hsl(0 0% 100%)`（空格分隔），本文件写的是 `hsl(0, 0%, 100%)`（逗号分隔）——
    // 两种语法在 CSS/SVG 里都合法且等价，比对前统一剥掉逗号与多余空白再比较数值本身。
    const normalize = (s: string) => s.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
    assert.equal(normalize(oursValue), normalize(cssValue), `--tint-base-${level} 数值不一致`)
  }
})

test('hsl() 纯函数往返：已知色的手算结果', () => {
  assert.deepEqual(hsl(0, 100, 50), { r: 255, g: 0, b: 0 })
  assert.deepEqual(hsl(120, 100, 50), { r: 0, g: 255, b: 0 })
  assert.deepEqual(hsl(240, 100, 50), { r: 0, g: 0, b: 255 })
  assert.deepEqual(hsl(0, 0, 100), { r: 255, g: 255, b: 255 })
  assert.deepEqual(hsl(0, 0, 0), { r: 0, g: 0, b: 0 })
})

test('DEFAULT_COMBO_COLOURS 恰好 8 色，每个通道都在 0..255 范围内', () => {
  assert.equal(DEFAULT_COMBO_COLOURS.length, 8)
  for (const c of DEFAULT_COMBO_COLOURS) {
    for (const ch of [c.r, c.g, c.b]) {
      assert.ok(Number.isInteger(ch) && ch >= 0 && ch <= 255)
    }
  }
})

test('comboColourAt 按 8 色循环取色，负数/超范围索引都能取到定义好的颜色', () => {
  assert.deepEqual(comboColourAt(0), DEFAULT_COMBO_COLOURS[0])
  assert.deepEqual(comboColourAt(8), DEFAULT_COMBO_COLOURS[0])
  assert.deepEqual(comboColourAt(9), DEFAULT_COMBO_COLOURS[1])
  assert.deepEqual(comboColourAt(-1), DEFAULT_COMBO_COLOURS[7])
})
