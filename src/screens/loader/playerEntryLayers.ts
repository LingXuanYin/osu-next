// 16b S2：Player 入场动画的 Pixi 层（数值见 `playerEntry.ts`，层级论证见它的文件头）。
//
// 做三件事，全部只在过渡屏流程里发生（`Gameplay.svelte` 收到 `startGate` 才会建这个对象；不传时一个字节都不变）：
//   1. **入场层**：把故事板垫层、玩法根、故事板覆盖层（`GameplayScene` 里背景之后的三个子节点，顺序不变）重新挂到一个
//      `Container` 下面，整体缩放（绕画布中心）与淡入。背景不进这一层，所以不缩放、不跟着淡入。
//   2. **背景压暗层**：背景之上的一块黑色 `Sprite`，`alpha = 1 - 亮度`。它与 `Backdrop` 自己的 dim 是相乘的两层
//      （`(1 - dim) × 亮度`），对应官方 `FadeColour(Gray(0.8))` 与 `UserDimContainer` 的灰阶是两个独立的颜色乘数。
//   3. 每帧 `apply(tMs)`：`tMs < 0` = 还在加载页后面等放行（整屏不可见、背景压暗）；`tMs >= 0` 起按 `playerEntryFrameAt` 走。
//
// 销毁：入场层的子节点由 `GameplayScene.dispose()` 销毁（销毁子节点会把它从父节点摘掉），所以本对象的 `dispose()` 必须在
// `scene.dispose()` **之后**调用，只销毁自己建的两个节点（先摘空再销毁，见项目记忆 feedback-pixi-resource-cleanup-order）。

import { Container, Sprite, Texture } from 'pixi.js'
import type { GameplayScene } from '../../engine/storyboardStage/GameplayScene.ts'
import { playerEntryFrameAt } from './playerEntry.ts'
import { loaderBackgroundDimAlpha } from '../background/backgroundVisuals.ts'

export class PlayerEntryLayers {
  readonly #layer = new Container({ label: 'player-entry' })
  readonly #dim = new Sprite(Texture.WHITE)
  #width: number
  #height: number
  #done = false
  #disposed = false

  /**
   * @param stage `pixiApp.app.stage`：`backdrop.root` 已经是它的第一个子节点。
   * @param scene 已经建好的场景；它的 `under.root` / `playfieldRoot` / `over.root` 被重新挂到入场层下面。
   */
  constructor(stage: Container, scene: GameplayScene, width: number, height: number) {
    this.#width = width
    this.#height = height
    this.#dim.label = 'loader-background-dim'
    this.#dim.tint = 0x000000
    stage.addChild(this.#dim)
    stage.addChild(this.#layer)
    // 与 `GameplayScene` 构造时的顺序一致：故事板垫层 → 玩法根 → 故事板覆盖层。
    if (scene.under) this.#layer.addChild(scene.under.root)
    this.#layer.addChild(scene.playfieldRoot)
    if (scene.over) this.#layer.addChild(scene.over.root)
    this.resize(width, height)
    this.apply(-1)
  }

  get done(): boolean {
    return this.#done
  }

  resize(width: number, height: number): void {
    if (this.#disposed) return
    this.#width = width
    this.#height = height
    this.#dim.width = width
    this.#dim.height = height
    this.#layer.pivot.set(width / 2, height / 2)
    this.#layer.position.set(width / 2, height / 2)
  }

  /** 写这一帧的入场量。返回 `HUD`（DOM）要用的缩放与 alpha。走完之后入场层回到恒等变换。 */
  apply(tMs: number): { scale: number; alpha: number; done: boolean } {
    const frame = playerEntryFrameAt(tMs)
    if (this.#disposed) return { scale: frame.scale, alpha: frame.alpha, done: frame.done }
    this.#dim.alpha = loaderBackgroundDimAlpha(frame.backgroundBrightness)
    this.#dim.visible = this.#dim.alpha > 0
    if (frame.done) {
      this.#layer.scale.set(1)
      this.#layer.alpha = 1
      this.#done = true
    } else {
      this.#layer.scale.set(frame.scale)
      this.#layer.alpha = frame.alpha
    }
    return { scale: frame.scale, alpha: frame.alpha, done: frame.done }
  }

  /** 在 `scene.dispose()` 之后调用。 */
  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#layer.removeChildren()
    this.#layer.destroy()
    this.#dim.destroy()
  }
}
