// framework `EdgeEffect` Glow 的 alpha 场与烘焙（19f，从 `CatchPlayfieldRenderer.ts:568-629` **逐字抽出**，不 import pixi）。
// 19e 的打击爆炸用它；19f 的香蕉镜头光晕里那个 `Glow`（`ArgonBananaPiece.cs:77-83`：圆 153.6、R50、白 α0.1）复用同一份
// ——不另写第二份。`ARGON_TALL_GLOW` / `ARGON_LARGE_FAINT_GLOW` 两个爆炸专用常量留在渲染器里。
// 2b 接线时渲染器改成 import 并 re-export（19e 测试从渲染器取这三个函数）。

/** framework EdgeEffect Glow 在其遮罩容器本地空间 (x, y)（相对盒心）处的 alpha 系数——逐行复刻
 *  `CompositeDrawable.DrawNode.cs:118-164`（效果矩形 = 盒外扩 R `:123`；着色器圆角 = 容器圆角 + R + Roundness
 *  `:130`；`BlendRange = R` `:134`；`AlphaExponent = 2` `:135`）与 `sh_Masking.h`（`distanceFromRoundedRect`
 *  `:15-38`、`getRoundedColor` `:93-111`，`CornerExponent = 2`）。`Hollow = false` 路径。
 *  校准：100×100 方盒、R=10、圆角 0 ⇒ 盒内/边界 1、外 5 处 0.25、外 10 处 0（与
 *  `EdgeEffectParameters.cs:39-42`「Radius = 距边界多远处完全不可见」一致；独立核实方逐格复算吻合）。 */
export function edgeGlowFactor(x: number, y: number, boxW: number, boxH: number, cornerRadius: number, radius: number, roundness: number): number {
  const rc = cornerRadius + radius + roundness
  const dxs = Math.abs(x) + rc - (boxW / 2 + radius)
  const dys = Math.abs(y) + rc - (boxH / 2 + radius)
  const maxD = Math.max(dxs, dys)
  const dist = maxD <= 0 ? maxD : Math.hypot(Math.max(0, dxs), Math.max(0, dys))
  const correction = rc <= 0 ? radius : Math.max(0, radius - rc)
  const fadeStart = (rc + correction) / radius
  const a = Math.min(fadeStart - dist / radius, 1)
  return a <= 0 ? 0 : a * a
}

/** 一层 Glow 的可见半宽 / 半高（系数恰好归零处），本地单位——对 `edgeGlowFactor` 沿轴二分。
 *  tall：15.580 / 21.533；largeFaint：60 / 60（与独立核实方表格一致）。 */
export function edgeGlowExtent(glow: { boxW: number; boxH: number; cornerRadius: number; radius: number; roundness: number }, axis: 'x' | 'y'): number {
  const f = (d: number) => (axis === 'x' ? edgeGlowFactor(d, 0, glow.boxW, glow.boxH, glow.cornerRadius, glow.radius, glow.roundness) : edgeGlowFactor(0, d, glow.boxW, glow.boxH, glow.cornerRadius, glow.radius, glow.roundness))
  let lo = 0
  let hi = (axis === 'x' ? glow.boxW : glow.boxH) / 2 + glow.radius + glow.roundness + 1
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (f(mid) > 0) lo = mid
    else hi = mid
  }
  return lo
}

/** 把一层 Glow 的 alpha 场烘成一张**无彩色**纹理（白色、premultiplied：RGB = A = 系数）——运行期生成，
 *  不含任何官方资源名（CLAUDE.md 素材边界）。纹理恰好覆盖 [−半宽, 半宽] × [−半高, 半高]（本地单位，
 *  边界处系数已为 0），按纹素中心采样 `edgeGlowFactor`。渲染时 sprite 以 anchor 0.5 拉到
 *  `2·半宽·k·sx × 2·半高·k·sy` 像素——因为官方距离在缩放前的本地空间里量，拉伸即等价。
 *  颜色由 sprite `tint` 给、时间包络由容器 `alpha` 给：premultiplied 纹理 × tint × alpha 再走 Pixi `add`
 *  （`ONE, ONE`）⇒ 目标 += 颜色·系数·包络，与官方 `SrcAlpha, One`（颜色 alpha 为 1）同式——**这一等价性
 *  在云端用已知颜色/包络的单个 glow 实测校准**（19e 验收），不在此假定成立。 */
export function bakeGlowAlpha(glow: { boxW: number; boxH: number; cornerRadius: number; radius: number; roundness: number }, texW: number, texH: number): Uint8Array {
  const halfW = edgeGlowExtent(glow, 'x')
  const halfH = edgeGlowExtent(glow, 'y')
  const data = new Uint8Array(texW * texH * 4)
  for (let j = 0; j < texH; j++) {
    const y = -halfH + ((j + 0.5) / texH) * 2 * halfH
    for (let i = 0; i < texW; i++) {
      const x = -halfW + ((i + 0.5) / texW) * 2 * halfW
      const a = Math.round(255 * edgeGlowFactor(x, y, glow.boxW, glow.boxH, glow.cornerRadius, glow.radius, glow.roundness))
      const o = (j * texW + i) * 4
      data[o] = a
      data[o + 1] = a
      data[o + 2] = a
      data[o + 3] = a
    }
  }
  return data
}
