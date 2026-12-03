// 菜单光标的几何：自画的无尾飞镖（官方 `Cursor/menu-cursor` 贴图属于 `ppy.osu.Game.Resources`，不可抄；形状原创）。
//
// 朝向照官方的旋转偏移：`MenuCursorContainer.cs:160` 在拖动目标角上加 24.3°，意思是静止（旋转 0）时光标的左缘竖直、轴线（尖到底边中点的中线）偏离竖直 24.3° 朝右，
// 拖动时再把轴线转到指向拖动方向。所以这里先在「轴线朝下」的坐标系里画一个左右对称的飞镖（翼缘到轴线的夹角 = 24.3°），再整体转 −24.3° 让左缘竖直。
//
// 形状：尖、左右两个翼尖三个角，两条直翼缘，底边是一段朝尖内凹的圆弧（SVG `A`），没有尾巴。
// 圆角：路径本身是内缩的轮廓，渲染时用同色、宽 2 × MENU_CURSOR_JOIN_RADIUS 的圆头描边把三个角磨圆；整体平移 r，让描边外沿的左上角正好在 (0, 0)，
// 光标位置（尖）就是盒子左上角。单位是盒子边长的 1/100。

/** 官方旋转偏移（`MenuCursorContainer.cs:160`）：静止时轴线偏离竖直的角度。 */
export const MENU_CURSOR_AXIS_TILT_DEGREES = 24.3
/** 画布边长（单位）。 */
export const MENU_CURSOR_BOX = 100
/** 拐角圆角半径 = 描边半径（单位）。 */
export const MENU_CURSOR_JOIN_RADIUS = 4

/** 翼缘长度（尖到翼尖，沿翼缘，内缩轮廓；单位）。 */
const WING_LENGTH = 80
/** 底边凹弧的顶点在轴线上的深度，占翼尖弦在轴线上深度的比例：1 是平底三角形，越小凹得越深。 */
const NOTCH_DEPTH_RATIO = 0.8

export interface MenuCursorPoint {
  readonly x: number
  readonly y: number
}

export interface MenuCursorGeometry {
  readonly tip: MenuCursorPoint
  /** 左翼尖（静止朝向下左缘的下端）。 */
  readonly wingLeft: MenuCursorPoint
  readonly wingRight: MenuCursorPoint
  /** 底边凹弧的顶点（在轴线上，离尖最近的底边点）。 */
  readonly notch: MenuCursorPoint
  /** 底边圆弧的半径（单位）。 */
  readonly arcRadius: number
}

/** 内缩轮廓的关键点（静止朝向，已平移，使描边外沿的左上角在 (0, 0)）。 */
export function menuCursorGeometry(): MenuCursorGeometry {
  const phi = (MENU_CURSOR_AXIS_TILT_DEGREES * Math.PI) / 180
  const wingX = WING_LENGTH * Math.sin(phi)
  const wingY = WING_LENGTH * Math.cos(phi)
  const notchY = wingY * NOTCH_DEPTH_RATIO
  // 过两翼尖与凹弧顶点的圆：弦半长 wingX、拱高 s，半径 (wingX² + s²) / 2s。
  const sagitta = wingY - notchY
  const arcRadius = (wingX * wingX + sagitta * sagitta) / (2 * sagitta)
  // 轴线坐标系（x 向右、y 向下，尖在原点，对称于 x = 0）转 −φ（屏幕坐标，y 向下）：左缘方向 (−sinφ, cosφ) 变成竖直 (0, 1)，轴线 (0, 1) 变成 (sinφ, cosφ)。
  const r = MENU_CURSOR_JOIN_RADIUS
  const place = (x: number, y: number): MenuCursorPoint => ({
    x: x * Math.cos(phi) + y * Math.sin(phi) + r,
    y: -x * Math.sin(phi) + y * Math.cos(phi) + r,
  })
  return {
    tip: place(0, 0),
    wingLeft: place(-wingX, wingY),
    wingRight: place(wingX, wingY),
    notch: place(0, notchY),
    arcRadius,
  }
}

/**
 * SVG 路径（闭合，纯 ASCII，坐标保留两位小数）：尖 → 左翼尖 → 凹弧 → 右翼尖 → 回尖。
 * 凹弧取小弧（large-arc 0），从左翼尖到右翼尖朝尖一侧拱起，屏幕上是顺时针（sweep 1）。
 */
export function menuCursorPath(): string {
  const g = menuCursorGeometry()
  const f = (n: number): string => n.toFixed(2)
  const pt = (p: MenuCursorPoint): string => `${f(p.x)} ${f(p.y)}`
  const r = f(g.arcRadius)
  return `M${pt(g.tip)} L${pt(g.wingLeft)} A${r} ${r} 0 0 1 ${pt(g.wingRight)} Z`
}
