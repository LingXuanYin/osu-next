import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertAscii, circle, svgDataUri } from './primitives.ts'

test('svgDataUri 产出的字符串本身是纯 ASCII（data URI 外壳 + base64 字母表都是 ASCII）', () => {
  const uri = svgDataUri(10, 10, circle(5, 5, 4, { fill: 'hsl(0, 0%, 50%)' }))
  assert.match(uri, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/)
  for (let i = 0; i < uri.length; i++) {
    assert.ok(uri.charCodeAt(i) <= 0x7f, `位置 ${i} 出现非 ASCII 字符`)
  }
})

test('svgDataUri 编码前的 SVG 标记本身也是纯 ASCII（解码 base64 复原后校验）', () => {
  const uri = svgDataUri(10, 10, circle(5, 5, 4, { fill: 'hsl(0, 0%, 50%)' }))
  const base64 = uri.slice('data:image/svg+xml;base64,'.length)
  const decoded = atob(base64)
  for (let i = 0; i < decoded.length; i++) {
    assert.ok(decoded.charCodeAt(i) <= 0x7f, `解码后位置 ${i} 出现非 ASCII 字符`)
  }
  assert.match(decoded, /^<svg /)
})

test('assertAscii 对纯 ASCII 文本原样放行', () => {
  assert.equal(assertAscii('<svg width="10"/>'), '<svg width="10"/>')
})

test('assertAscii 对含中文的文本抛错（防止有人往 SVG 里加中文注释/标签）', () => {
  assert.throws(() => assertAscii('<svg><!-- 圆形 --></svg>'), /non-ASCII character/)
})

test('assertAscii 对 Latin-1 补充区字符也抛错（btoa 本身不会拒绝这些字节，但写进 data URI 后不是合法 UTF-8）', () => {
  // U+00E9 = é，属于 btoa() 会接受、但违反本项目"纯 ASCII"约束的区间。
  assert.throws(() => assertAscii('café'), /non-ASCII character/)
})

test('svgDataUri 的输出尺寸按 RASTER_SCALE 放大，但不改变 viewBox（形状数学保持不变）', () => {
  const uri = svgDataUri(10, 20, '')
  const decoded = atob(uri.slice('data:image/svg+xml;base64,'.length))
  assert.match(decoded, /viewBox="0 0 10 20"/)
  // 具体倍数不作为公开契约断言（避免测试和实现耦合在同一个魔法数字上），只断言"确实放大了"。
  const widthMatch = /width="(\d+)"/.exec(decoded)
  assert.ok(widthMatch && Number(widthMatch[1]) > 10)
})
