// 菜单光标飞镖的几何（menuCursorShape.ts）的单测。
//
// 为什么测这几条：官方拖动旋转在目标角上加固定的 24.3°（`MenuCursorContainer.cs:160`），那是官方贴图的朝向——静止（旋转 0）时光标的左缘是竖直的，
// 轴线（尖到底边中点的中线）偏离竖直 24.3°。我们自画的飞镖必须有同样的朝向，不然拖动时「轴线指向拖动方向」就偏了。
// 期望值都是在实现之外手算的（设计参数：翼缘长 L = 80、凹弧顶点深度比 a = 0.8、圆角半径 r = 4；φ = 24.3°，
// sinφ = 0.411514，cosφ = 0.911403，sin2φ = 0.750111，cos2φ = 0.661312）：
//   · 尖在 (r, r) = (4, 4)：整体平移 r，让描边外沿的左上角落在 (0, 0)，光标位置（尖）就是盒子左上角；
//   · 左缘竖直：左翼尖在 (4, 4 + 80) = (4, 84)；
//   · 右翼尖 = (r + L sin2φ, r + L cos2φ) = (64.009, 56.905)；
//   · 凹弧顶点在轴线上、离尖 a·L·cosφ = 58.330：(4 + 58.330 sinφ, 4 + 58.330 cosφ) = (28.004, 57.162)；两翼尖弦的中点离尖 L cosφ = 72.912，在 (34.004, 70.452)；
//   · 凹弧半径：弦半长 L sinφ = 32.921，拱高 0.2 · 72.912 = 14.582，R = (32.921² + 14.582²) / (2 · 14.582) = 44.452；圆心在轴线上离尖 58.330 + 44.452 处 = (46.296, 97.676)；
//   · 包围盒（含描边 r）：最右是右翼尖 64.009 + 4 = 68.01，最下是左翼尖 84 + 4 = 88，落在 100 的画布里；
//   · 路径只含 ASCII（`svgDataUri` 用 `btoa()`，CLAUDE.md「素材版权边界」）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MENU_CURSOR_AXIS_TILT_DEGREES, MENU_CURSOR_BOX, MENU_CURSOR_JOIN_RADIUS, menuCursorGeometry, menuCursorPath } from './menuCursorShape.ts'

interface P {
  readonly x: number
  readonly y: number
}

const near = (a: number, b: number, eps: number, msg: string): void => assert.ok(Math.abs(a - b) <= eps, `${msg}：${a} vs ${b}`)
const tiltFromVertical = (from: P, to: P): number => (Math.atan2(to.x - from.x, to.y - from.y) * 180) / Math.PI
const dist = (a: P, b: P): number => Math.hypot(a.x - b.x, a.y - b.y)

test('倾角常数就是官方旋转偏移 24.3°（MenuCursorContainer.cs:160）', () => {
  assert.equal(MENU_CURSOR_AXIS_TILT_DEGREES, 24.3)
})

test('尖在 (4, 4)、左翼尖在 (4, 84)：左缘竖直，描边外沿的左上角正好在 (0, 0)', () => {
  const g = menuCursorGeometry()
  assert.equal(MENU_CURSOR_JOIN_RADIUS, 4)
  near(g.tip.x, 4, 1e-9, '尖 x')
  near(g.tip.y, 4, 1e-9, '尖 y')
  near(g.wingLeft.x, 4, 1e-9, '左翼尖 x（左缘竖直）')
  near(g.wingLeft.y, 84, 1e-9, '左翼尖 y（翼缘长 80）')
  near(g.wingRight.x, 64.009, 0.001, '右翼尖 x')
  near(g.wingRight.y, 56.905, 0.001, '右翼尖 y')
})

test('静止朝向：轴线偏离竖直 24.3° 朝右（尖→凹弧顶点、尖→两翼尖弦中点各验一次）', () => {
  const g = menuCursorGeometry()
  const chordMid = { x: (g.wingLeft.x + g.wingRight.x) / 2, y: (g.wingLeft.y + g.wingRight.y) / 2 }
  near(tiltFromVertical(g.tip, g.notch), 24.3, 1e-6, '尖→凹弧顶点与竖直的夹角（度）')
  near(tiltFromVertical(g.tip, chordMid), 24.3, 1e-6, '尖→弦中点与竖直的夹角（度）')
  near(chordMid.x, 34.004, 0.001, '弦中点 x')
  near(chordMid.y, 70.452, 0.001, '弦中点 y')
})

test('底边是朝尖内凹的圆弧：顶点 (28.004, 57.162) 比弦中点离尖近，半径 44.452，三点同在一个圆上', () => {
  const g = menuCursorGeometry()
  near(g.notch.x, 28.004, 0.001, '凹弧顶点 x')
  near(g.notch.y, 57.162, 0.001, '凹弧顶点 y')
  near(dist(g.tip, g.notch), 58.33, 0.001, '尖到凹弧顶点')
  assert.ok(dist(g.tip, g.notch) < 72.912 - 10, '凹弧顶点要明显比弦中点（离尖 72.912）更靠近尖')
  near(g.arcRadius, 44.452, 0.001, '凹弧半径')
  const centre = { x: 46.296, y: 97.676 }
  for (const [name, p] of [['左翼尖', g.wingLeft], ['右翼尖', g.wingRight], ['凹弧顶点', g.notch]] as const) near(dist(centre, p), 44.452, 0.002, `${name}到圆心`)
})

test('路径字符串：M、L、一段小弧 A（顺时针）、闭合；纯 ASCII；弧的圆心按 SVG 弧参数化落在手算圆心上', () => {
  const d = menuCursorPath()
  assert.match(d, /^[\x20-\x7e]+$/)
  const m = /^M(\S+) (\S+) L(\S+) (\S+) A(\S+) (\S+) 0 0 1 (\S+) (\S+) Z$/.exec(d)
  assert.ok(m, `路径形状不对：${d}`)
  // 坐标保留两位小数：取整误差 ≤ 0.005，再加手算值本身的 0.0005，容差取 0.006。
  const [x0, y0, x1, y1, rx, ry, x2, y2] = m.slice(1).map(Number) as [number, number, number, number, number, number, number, number]
  near(x0, 4, 0.006, 'M x')
  near(y0, 4, 0.006, 'M y')
  near(x1, 4, 0.006, 'L x')
  near(y1, 84, 0.006, 'L y')
  near(rx, 44.452, 0.006, '弧半径 rx')
  assert.equal(rx, ry)
  near(x2, 64.009, 0.006, '弧终点 x')
  near(y2, 56.905, 0.006, '弧终点 y')
  // SVG 1.1 附录 F.6.5：rx = ry = R、无旋转、large-arc 0、sweep 1 时，圆心 = 弦中点 + coef · (y1', −x1')，coef = +sqrt((R² − d²) / d²)（两个旗标不同取正）。
  const hx = (x1 - x2) / 2
  const hy = (y1 - y2) / 2
  const d2 = hx * hx + hy * hy
  const coef = Math.sqrt((rx * rx - d2) / d2)
  near(coef * hy + (x1 + x2) / 2, 46.296, 0.01, 'SVG 弧圆心 x')
  near(-coef * hx + (y1 + y2) / 2, 97.676, 0.01, 'SVG 弧圆心 y')
})

test('包围盒（含描边）手算：宽 68.01、高 88，凹弧上的点都在盒内与翼缘之间，整体落在 100 的画布里', () => {
  const g = menuCursorGeometry()
  const r = 4
  const xs = [g.tip.x, g.wingLeft.x, g.wingRight.x]
  const ys = [g.tip.y, g.wingLeft.y, g.wingRight.y]
  near(Math.min(...xs) - r, 0, 1e-9, '最左')
  near(Math.min(...ys) - r, 0, 1e-9, '最上')
  near(Math.max(...xs) + r, 68.01, 0.005, '最右')
  near(Math.max(...ys) + r, 88, 1e-9, '最下')
  assert.ok(88 <= MENU_CURSOR_BOX && 68.01 <= MENU_CURSOR_BOX)
  // 凹弧（从左翼尖经顶点到右翼尖的小弧）逐点采样：不出盒子，也不越过左缘 x = 4。
  const centre = { x: 46.296, y: 97.676 }
  const angle = (p: P): number => Math.atan2(p.y - centre.y, p.x - centre.x)
  const a0 = angle(g.wingLeft)
  const a1 = angle(g.wingRight)
  for (let i = 0; i <= 64; i++) {
    const t = a0 + ((a1 - a0) * i) / 64
    const p = { x: centre.x + 44.452 * Math.cos(t), y: centre.y + 44.452 * Math.sin(t) }
    assert.ok(p.x >= 4 - 0.01 && p.x <= 64.01 && p.y >= 4 && p.y <= 84 + 0.01, `凹弧采样点 ${i} 出界：(${p.x}, ${p.y})`)
  }
  // 采样的那一段确实经过凹弧顶点（不是另一半圆）。
  near(angle(g.notch), (a0 + a1) / 2, 1e-3, '凹弧顶点在两翼尖之间的弧中点')
})
