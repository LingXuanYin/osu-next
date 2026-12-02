// 菜单光标箭头的几何（menuCursorShape.ts）的单测。
//
// 为什么测这几条：官方拖动旋转在目标角上加固定的 24.3°（`MenuCursorContainer.cs:160`），那是官方贴图的朝向——静止（旋转 0）时箭头的左缘是竖直的，
// 轴线（尖到尾的中线）偏离竖直 24.3°。我们自画的箭头必须有同样的朝向，不然拖动时「轴线指向拖动方向」就偏了。
// 期望值都是在实现之外手算的（设计参数：翼缘长 70、尾半宽 6.5、尾端深 92、圆角半径 4；φ = 24.3°，cosφ = 0.9114，sinφ = 0.4115）：
//   · 尖在 (r, r) = (4, 4)：整体平移 r，让描边外沿的左上角落在 (0, 0)，光标位置（箭头尖）就是盒子左上角；
//   · 左缘竖直：左翼尖在 (4, 4 + 70) = (4, 74)；
//   · 轴线 = 尖 → 尾端中点，与竖直的夹角 24.3°，朝右；
//   · 包围盒：最右是右翼尖 x = 70 sinφ cosφ + 70 cosφ sinφ = 52.51 → 平移 4、描边 4 后 60.51；最下是左尾端 y = 6.5 sinφ + 92 cosφ = 86.52 → 94.52；
//   · 路径只含 ASCII（`svgDataUri` 用 `btoa()`，CLAUDE.md「素材版权边界」）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MENU_CURSOR_AXIS_TILT_DEGREES, MENU_CURSOR_BOX, MENU_CURSOR_JOIN_RADIUS, menuCursorOutline, menuCursorPath } from './menuCursorShape.ts'

interface P {
  x: number
  y: number
}

const near = (a: number, b: number, eps: number, msg: string): void => assert.ok(Math.abs(a - b) <= eps, `${msg}：${a} vs ${b}`)

test('倾角常数就是官方旋转偏移 24.3°（MenuCursorContainer.cs:160）', () => {
  assert.equal(MENU_CURSOR_AXIS_TILT_DEGREES, 24.3)
})

test('尖在 (4, 4)、左翼尖在 (4, 74)：左缘竖直，描边外沿的左上角正好在 (0, 0)', () => {
  const [tip, wingLeft] = menuCursorOutline() as [P, P, P, P, P, P, P]
  assert.equal(MENU_CURSOR_JOIN_RADIUS, 4)
  near(tip.x, 4, 1e-9, '尖 x')
  near(tip.y, 4, 1e-9, '尖 y')
  near(wingLeft.x, 4, 1e-9, '左翼尖 x（左缘竖直）')
  near(wingLeft.y, 74, 1e-9, '左翼尖 y（翼缘长 70）')
})

test('静止朝向：轴线偏离竖直 24.3° 朝右', () => {
  const [tip, , , tailLeft, tailRight] = menuCursorOutline() as [P, P, P, P, P, P, P]
  const tailMid = { x: (tailLeft.x + tailRight.x) / 2, y: (tailLeft.y + tailRight.y) / 2 }
  const tilt = (Math.atan2(tailMid.x - tip.x, tailMid.y - tip.y) * 180) / Math.PI
  near(tilt, 24.3, 1e-6, '轴线与竖直的夹角（度）')
})

test('包围盒（含描边）手算：宽 60.51、高 94.52，落在 100 的画布里', () => {
  const pts = menuCursorOutline()
  const r = 4
  near(Math.min(...pts.map((p) => p.x)) - r, 0, 1e-9, '最左')
  near(Math.min(...pts.map((p) => p.y)) - r, 0, 1e-9, '最上')
  near(Math.max(...pts.map((p) => p.x)) + r, 60.51, 0.02, '最右')
  near(Math.max(...pts.map((p) => p.y)) + r, 94.52, 0.02, '最下')
  assert.ok(94.52 <= MENU_CURSOR_BOX)
})

test('路径字符串：M 开头、闭合、纯 ASCII、点数与轮廓一致', () => {
  const d = menuCursorPath()
  assert.match(d, /^M/)
  assert.match(d, /Z$/)
  assert.match(d, /^[\x20-\x7e]+$/)
  assert.equal((d.match(/[ML]/g) ?? []).length, menuCursorOutline().length)
})
