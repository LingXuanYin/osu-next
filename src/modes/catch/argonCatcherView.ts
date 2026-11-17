// Argon 接盘 / 残影的 Pixi 节点（19f-a）。几何本身（五块形状、单位换算）在 `argonCatcher.ts`（纯函数）；
// 这里只做「持久几何 + 每帧只改 position / scale / tint / alpha」的 Pixi 侧封装。
//
// **持久几何**：`ArgonCatcherGeometry` 在渲染器构造时一次建好五份几何（板条、左右 bumper、左右长线），
// 之后所有接盘节点（接盘本体 1 个 + 残影池里每条 1 个）都 `new SmoothShapeMesh(geometry)` 共用它们——
// 每帧**不**重画、不重新上传（19g/D68 的对照实验里也列了「Graphics 改为持久几何」这一条）。
// 173：形状是带抗锯齿的圆角矩形（`engine/smoothShapesView.ts`，圆角由着色器按距离算，不再细分；画布不开 MSAA）。
// 几何仍按 `BUILD_SCALE`（4）倍的本地单位建、显示时缩回 1/4（覆盖率坡度按屏上像素算，与建几何的倍数无关）。
//
// 官方出处与单位见 `argonCatcher.ts` 头注释；残影 `CatcherTrail.cs:23-29` 是同一个 `SkinnableCatcher`
// 加法混合，所以残影节点用同一份几何、`blendMode = 'add'`。

import { Container, type Geometry } from 'pixi.js'
import { SmoothShapeMesh, staticSmoothShapeGeometry } from '../../engine/smoothShapesView.ts'
import { argonCatcherShapes, type ArgonCatcherShape } from './argonCatcher.ts'

/** 几何放大倍数：形状按本地单位 × 4 建，显示时缩放 `pxPerUnit / 4`。 */
export const ARGON_CATCHER_BUILD_SCALE = 4

/** 五份共享的几何（板条、左线、左 bumper、右线、右 bumper，顺序 = `argonCatcherShapes` 顺序）。
 *  173：画成带抗锯齿的圆角矩形（`engine/smoothShapesView.ts`；官方各块是 `Masking` + `CornerRadius` 的容器，遮罩着色器抹边），不再靠 MSAA。 */
export class ArgonCatcherGeometry {
  readonly shapes: readonly ArgonCatcherShape[]
  readonly geometries: readonly Geometry[]

  constructor() {
    this.shapes = argonCatcherShapes()
    this.geometries = this.shapes.map((s) => {
      const k = ARGON_CATCHER_BUILD_SCALE
      // 全白：颜色（hyperdash 染色、残影色）完全由节点的 tint 给；长线的 0.25 是形状自带的不透明度。
      return staticSmoothShapeGeometry((b) => b.roundRect(s.x * k, s.y * k, s.width * k, s.height * k, s.radius * k, { color: 0xffffff, alpha: s.alpha }))
    })
  }

  private destroyed = false

  /** 幂等（渲染器的 dispose 可能被调两次）。 */
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    for (const geometry of this.geometries) geometry.destroy(true)
  }
}

/** 一个接盘节点：容器 + 五个共用几何的网格。`graphics` 的顺序同 `ArgonCatcherGeometry.shapes`。 */
export interface ArgonCatcherNode {
  readonly container: Container
  readonly graphics: readonly SmoothShapeMesh[]
}

export function createArgonCatcherNode(geometry: ArgonCatcherGeometry, additive: boolean): ArgonCatcherNode {
  const container = new Container()
  const graphics = geometry.geometries.map((shared) => {
    const g = new SmoothShapeMesh(shared)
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
  // 共享的几何不归节点所有（`Mesh.destroy()` 不销毁几何），这里只销毁节点自己。
  node.container.destroy({ children: true })
}
