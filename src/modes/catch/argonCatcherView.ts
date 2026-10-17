// Argon 接盘 / 残影的 Pixi 节点（19f-a）。几何本身（五块形状、单位换算）在 `argonCatcher.ts`（纯函数）；
// 这里只做「持久几何 + 每帧只改 position / scale / tint / alpha」的 Pixi 侧封装。
//
// **持久几何**：`ArgonCatcherGeometry` 在渲染器构造时一次建好五份 `GraphicsContext`（板条、左右 bumper、
// 左右长线），之后所有接盘节点（接盘本体 1 个 + 残影池里每条 1 个）都 `new Graphics(context)` 共用它们——
// 每帧**不** `clear()`、不重新三角化（19g/D68 的对照实验里也列了「Graphics 改为持久几何」这一条）。
// 几何按 `BUILD_SCALE`（4）倍的本地单位烘进去、显示时缩回 1/4：圆角在最终像素尺寸下的细分数由
// `buildScale × pxPerUnit` 决定，不会在 1 个本地单位 ≈ 1 像素时被 Pixi 取得太粗。
//
// 官方出处与单位见 `argonCatcher.ts` 头注释；残影 `CatcherTrail.cs:23-29` 是同一个 `SkinnableCatcher`
// 加法混合，所以残影节点用同一份几何、`blendMode = 'add'`。

import { Container, Graphics, GraphicsContext } from 'pixi.js'
import { argonCatcherShapes, type ArgonCatcherShape } from './argonCatcher.ts'

/** 几何放大倍数：形状按本地单位 × 4 建，显示时缩放 `pxPerUnit / 4`。 */
export const ARGON_CATCHER_BUILD_SCALE = 4

/** 五份共享的绘制上下文（板条、左线、左 bumper、右线、右 bumper，顺序 = `argonCatcherShapes` 顺序）。 */
export class ArgonCatcherGeometry {
  readonly shapes: readonly ArgonCatcherShape[]
  readonly contexts: readonly GraphicsContext[]

  constructor() {
    this.shapes = argonCatcherShapes()
    this.contexts = this.shapes.map((s) => {
      const k = ARGON_CATCHER_BUILD_SCALE
      const context = new GraphicsContext()
      if (s.radius > 0) context.roundRect(s.x * k, s.y * k, s.width * k, s.height * k, s.radius * k)
      else context.rect(s.x * k, s.y * k, s.width * k, s.height * k)
      // 全白：颜色（hyperdash 染色、残影色）完全由节点的 tint 给；长线的 0.25 是形状自带的不透明度。
      context.fill({ color: 0xffffff, alpha: s.alpha })
      return context
    })
  }

  destroy(): void {
    for (const context of this.contexts) context.destroy()
  }
}

/** 一个接盘节点：容器 + 五个共用几何的 `Graphics`。`graphics` 的顺序同 `ArgonCatcherGeometry.shapes`。 */
export interface ArgonCatcherNode {
  readonly container: Container
  readonly graphics: readonly Graphics[]
}

export function createArgonCatcherNode(geometry: ArgonCatcherGeometry, additive: boolean): ArgonCatcherNode {
  const container = new Container()
  const graphics = geometry.contexts.map((context) => {
    const g = new Graphics(context)
    if (additive) g.blendMode = 'add'
    container.addChild(g)
    return g
  })
  container.visible = false
  return { container, graphics }
}

/** 每帧唯一的更新入口：只改 position / scale（含朝向镜像）/ tint / alpha，不碰几何。
 *  `pxPerUnit` = `argonCatcherPxPerUnit(CS, transform.scale)`（残影再乘缩放倍数）；`direction` = ±1（板条左右对称，镜像无可见效果，
 *  但与贴图路径保持同一条纪律）。 */
export function placeArgonCatcherNode(node: ArgonCatcherNode, x: number, y: number, pxPerUnit: number, direction: number, tint: number, alpha: number): void {
  const s = pxPerUnit / ARGON_CATCHER_BUILD_SCALE
  node.container.position.set(x, y)
  node.container.scale.set(s * direction, s)
  node.container.alpha = alpha
  for (const g of node.graphics) g.tint = tint
  node.container.visible = true
}

export function destroyArgonCatcherNode(node: ArgonCatcherNode): void {
  // 共享的 context 不归节点所有（`Graphics` 用外部 context 构造时 `destroy()` 不销毁它），这里只销毁节点自己。
  node.container.destroy({ children: true })
}
