// osuTK.Vector2（官方物件坐标/位移用的向量类型）是 **32 位 float** 分量，不是 double——本仓库的
// `src/beatmap/` 坐标模型统一用 JS number（双精度），所以难度计算这条链路上，凡是官方用
// `Vector2` 参与的运算（物件坐标、跳跃距离、Lazy 轨迹位置等）都必须在每一步基础运算之后
// `Math.fround` 一次，才能复现 float32 的舍入行为——这不是可选的性能优化，是 16 号票《追加》一节
// 已经证实的同一类问题（数据模型精度）在向量层面的延伸：两个刚好卡在 .5 附近的 float32 舍入差异
// 经过 SmallCircleBonus / 距离比较之类的非线性函数放大后，足以让星级偏出 1e-5 容差。
//
// 只对"官方类型确实是 float"的量做这个处理：Aim/Speed/... skill 内部的 strain 累加、evaluator
// 里的绝大多数中间量在官方就是 `double` 局部变量，不需要也不应该 fround（那样反而引入了官方没有
// 的精度损失）。

export interface Vec2f {
  readonly x: number
  readonly y: number
}

export function vec2f(x: number, y: number): Vec2f {
  return { x: Math.fround(x), y: Math.fround(y) }
}

export const ZERO: Vec2f = { x: 0, y: 0 }

export function addF(a: Vec2f, b: Vec2f): Vec2f {
  return vec2f(a.x + b.x, a.y + b.y)
}

export function subF(a: Vec2f, b: Vec2f): Vec2f {
  return vec2f(a.x - b.x, a.y - b.y)
}

/** `Vector2.Multiply(Vector2, float)`：标量必须先按 float 处理，乘积逐分量 fround。 */
export function mulF(a: Vec2f, scalar: number): Vec2f {
  const s = Math.fround(scalar)
  return vec2f(a.x * s, a.y * s)
}

/** osuTK `Vector2.Length`：sqrt(X*X+Y*Y)，X*X/Y*Y/求和都在 float 精度下发生，sqrt 之后再转回 float。 */
export function lengthF(a: Vec2f): number {
  const sumSquares = Math.fround(Math.fround(a.x * a.x) + Math.fround(a.y * a.y))
  return Math.fround(Math.sqrt(sumSquares))
}

/** `Vector2.Distance(a, b)` == `(a - b).Length`。 */
export function distanceF(a: Vec2f, b: Vec2f): number {
  return lengthF(subF(a, b))
}

/** `Vector2.Dot`：分量积按 float 舍入后相加，同样按 float 舍入。 */
export function dotF(a: Vec2f, b: Vec2f): number {
  return Math.fround(Math.fround(a.x * b.x) + Math.fround(a.y * b.y))
}

/** 二维叉积（行列式）：`v1.X*v2.Y - v1.Y*v2.X`，对齐 `calculateAngle` 里手写的 float `det`。 */
export function detF(a: Vec2f, b: Vec2f): number {
  return Math.fround(Math.fround(a.x * b.y) - Math.fround(a.y * b.x))
}
