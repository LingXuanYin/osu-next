// 菜单光标箭头的几何（menuCursorShape.ts）的单测。
//
// 为什么测这几条：官方拖动旋转在目标角上加固定的 24.3°（`MenuCursorContainer.cs:160`），那是官方贴图的朝向——静止（旋转 0）时箭头的左缘是竖直的，
// 轴线（尖到尾的中线）偏离竖直 24.3°。我们自画的箭头必须有同样的朝向，不然拖动时「轴线指向拖动方向」就偏了。期望值手算：
//   · 尖在 (0, 0)（光标位置就是尖，缩放与旋转都绕它）；
//   · 左缘竖直：尖与左翼尖的 x 相同；
//   · 轴线 = 尖 → 尾端中点，与竖直的夹角 24.3°，朝右；
//   · 所有点落在 0..100 的画布里；路径只含 ASCII（`svgDataUri` 用 `btoa()`，CLAUDE.md「素材版权边界」）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MENU_CURSOR_AXIS_TILT_DEGREES, MENU_CURSOR_BOX, MENU_CURSOR_JOIN_RADIUS, menuCursorOutline, menuCursorPath } from './menuCursorShape.ts'

const near = (a: number, b: number, eps: number, msg: string): void => assert.ok(Math.abs(a - b) <= eps, `${msg}：${a} vs ${b}`)

test('倾角常数就是官方旋转偏移 24.3°（MenuCursorContainer.cs:160）', () => {
  assert.equal(MENU_CURSOR_AXIS_TILT_DEGREES, 24.3)
})

test('尖在画布左上角：描边外沿的最小 x、最小 y 都是 0（描边半径 = 圆角半径）', () => {
  const pts = menuCursorOutline()
  const r = MENU_CURSOR_JOIN_RADIUS
  near(Math.min(...pts.map((p) => p.x)) - r, 0, 1e-9, '最左')
  near(Math.min(...pts.map((p) => p.y)) - r, 0, 1e-9, '最上')
})

test('静止朝向：左缘竖直，轴线偏离竖直 24.3° 朝右', () => {
  const [tip, wingLeft, , tailLeft, tailRight] = menuCursorOutline() as [P, P, P, P, P, P, P]
  near(wingLeft.x, tip.x, 1e-9, '左翼尖与尖同一个 x（左缘竖直）')
  assert.ok(wingLeft.y > tip.y)
  const tailMid = { x: (tailLeft.x + tailRight.x) / 2, y: (tailLeft.y + tailRight.y) / 2 }
  const tilt = (Math.atan2(tailMid.x - tip.x, tailMid.y - tip.y) * 180) / Math.PI
  near(tilt, 24.3, 1e-6, '轴线与竖直的夹角（度）')
})

test('整个箭头（含描边半径）落在 0..MENU_CURSOR_BOX 的画布里，且高度占到画布的八成以上', () => {
  const pts = menuCursorOutline()
  const r = MENU_CURSOR_JOIN_RADIUS
  const maxX = Math.max(...pts.map((p) => p.x)) + r
  const maxY = Math.max(...pts.map((p) => p.y)) + r
  assert.ok(maxX <= MENU_CURSOR_BOX && maxY <= MENU_CURSOR_BOX, `右下角 (${maxX}, ${maxY})`)
  assert.ok(maxY >= MENU_CURSOR_BOX * 0.8, `高度 ${maxY}`)
})

test('路径字符串：M 开头、闭合、纯 ASCII、点数与轮廓一致', () => {
  const d = menuCursorPath()
  assert.match(d, /^M/)
  assert.match(d, /Z$/)
  assert.match(d, /^[\x20-\x7e]+$/)
  assert.equal((d.match(/[ML]/g) ?? []).length, menuCursorOutline().length)
})

interface P {
  x: number
  y: number
}
