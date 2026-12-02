// 菜单光标箭头的几何：自画的圆角箭头（官方 `Cursor/menu-cursor` 贴图属于 `ppy.osu.Game.Resources`，不可抄；形状取常见指针的结构自己画）。
//
// 朝向照官方的旋转偏移：`MenuCursorContainer.cs:160` 在拖动目标角上加 24.3°，意思是静止（旋转 0）时箭头的左缘竖直、轴线（尖到尾的中线）偏离竖直 24.3° 朝右，
// 拖动时再把轴线转到指向拖动方向。所以这里先在「轴线朝下」的坐标系里画一个左右对称的箭头（翼尖到轴线的夹角 = 24.3°），再整体转 −24.3° 让左缘竖直。
//
// 圆角：路径本身是内缩的多边形，渲染时用同色、宽 2 × MENU_CURSOR_JOIN_RADIUS 的圆头描边把每个拐角磨圆；整体平移 r，让描边外沿的左上角正好在 (0, 0)，
// 光标位置（箭头尖）就是盒子左上角。单位是盒子边长的 1/100。

/** 官方旋转偏移（`MenuCursorContainer.cs:160`）：静止时轴线偏离竖直的角度。 */
export const MENU_CURSOR_AXIS_TILT_DEGREES = 24.3
/** 画布边长（单位）。 */
export const MENU_CURSOR_BOX = 100
/** 拐角圆角半径 = 描边半径（单位）。 */
export const MENU_CURSOR_JOIN_RADIUS = 4

/** 翼缘长度（尖到翼尖，沿翼缘）、凹口在轴线上的深度比、尾部半宽、尾端在轴线上的深度（单位，轴线坐标系，内缩多边形）。 */
const WING_LENGTH = 70
const NOTCH_DEPTH_RATIO = 0.66
const TAIL_HALF_WIDTH = 6.5
const TAIL_END_DEPTH = 92

export interface MenuCursorPoint {
  readonly x: number
  readonly y: number
}

/**
 * 轮廓的 7 个顶点，顺序：尖、左翼尖、左凹口、左尾端、右尾端、右凹口、右翼尖（左右按静止朝向，左缘竖直）。
 * 已平移，使描边外沿的左上角在 (0, 0)。
 */
export function menuCursorOutline(): readonly MenuCursorPoint[] {
  const phi = (MENU_CURSOR_AXIS_TILT_DEGREES * Math.PI) / 180
  const wingX = WING_LENGTH * Math.sin(phi)
  const wingY = WING_LENGTH * Math.cos(phi)
  const notchY = wingY * NOTCH_DEPTH_RATIO
  // 轴线坐标系（x 向右、y 向下，尖在原点，对称于 x = 0）。
  const axisFrame: readonly MenuCursorPoint[] = [
    { x: 0, y: 0 },
    { x: -wingX, y: wingY },
    { x: -TAIL_HALF_WIDTH, y: notchY },
    { x: -TAIL_HALF_WIDTH, y: TAIL_END_DEPTH },
    { x: TAIL_HALF_WIDTH, y: TAIL_END_DEPTH },
    { x: TAIL_HALF_WIDTH, y: notchY },
    { x: wingX, y: wingY },
  ]
  // 转 −φ（屏幕坐标，y 向下）：左缘方向 (−sinφ, cosφ) 变成竖直 (0, 1)，轴线 (0, 1) 变成 (sinφ, cosφ)。
  const r = MENU_CURSOR_JOIN_RADIUS
  return axisFrame.map((p) => ({
    x: p.x * Math.cos(phi) + p.y * Math.sin(phi) + r,
    y: -p.x * Math.sin(phi) + p.y * Math.cos(phi) + r,
  }))
}

/** SVG 路径（闭合，纯 ASCII，坐标保留两位小数）。 */
export function menuCursorPath(): string {
  const pts = menuCursorOutline().map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
  return `M${pts.join(' L')} Z`
}
