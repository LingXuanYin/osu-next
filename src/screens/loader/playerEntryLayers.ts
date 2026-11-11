// 16b S2：Player 入场动画的 Pixi 层（数值见 `playerEntry.ts`，层级论证见它的文件头）。
//
// 做三件事，全部只在过渡屏流程里发生（`Gameplay.svelte` 收到 `startGate` 才会建这个对象；不传时一个字节都不变）：
//   1. **入场层**：把 `GameplayScene` 的内容层（`contentRoot`，21e：故事板垫层 + 玩法根 + 故事板覆盖层 + 失败演出的黑块与遮罩）
//      整个挂到一个 `Container` 下面，整体缩放（绕画布中心）与淡入。背景不进这一层，所以不缩放、不跟着淡入。
//      官方结构：`PlayerLoader` 移动的是整个 `Player`，`Player` 里才有 `FailAnimationContainer`（失败内容层），所以入场层在外、内容层在内。
//   2. **背景压暗层**：背景之上的一块黑色 `Sprite`，`alpha = 1 - 亮度`。它与 `Backdrop` 自己的 dim 是相乘的两层
//      （`(1 - dim) × 亮度`），对应官方 `FadeColour(Gray(0.8))` 与 `UserDimContainer` 的灰阶是两个独立的颜色乘数。
//   3. 每帧 `apply(tMs)`：`tMs < 0` = 还在加载页后面等放行（整屏不可见、背景压暗）；`tMs >= 0` 起按 `playerEntryFrameAt` 走。
//
// 层序（stage 上）：`[backdrop.root, loader-background-dim, player-entry[contentRoot]]`。`GameplayScene` 先把 `contentRoot` 加到
// stage 上，本对象随后 `addChild(dim)`、`addChild(layer)`，再把 `contentRoot` 挪进 `layer`（Pixi 的 `addChild` 会先从原父节点摘掉）。
//
// 坐标：`layer` 的 pivot 与 position 都在画布中心，保留——它把入场缩放绕中心做。`contentRoot` 自己也绕中心做失败缩放与旋转，
// 两层都把屏幕中心映到屏幕中心，合起来是 `c + Ls·Cs·R·(p − c)`（c = 画布中心），不是两次偏移。去掉 `layer` 的 pivot / position，
// 入场缩放就会绕左上角。
//
// 销毁：内容层的销毁由 `GameplayScene.dispose()` 负责（销毁它时会把它从 `layer` 上摘掉），所以本对象的 `dispose()` 必须在
// `scene.dispose()` **之后**调用，只销毁自己建的两个节点（先摘空再销毁，见项目记忆 feedback-pixi-resource-cleanup-order）。

import { Container, Sprite, Texture } from 'pixi.js'
import type { GameplayScene } from '../../engine/storyboardStage/GameplayScene.ts'
import { playerEntryFrameAt } from './playerEntry.ts'
import { BACKGROUND_DIM_BRIGHTNESS } from './loaderTimeline.ts'
import { loaderBackgroundDimAlpha } from '../background/backgroundVisuals.ts'

export class PlayerEntryLayers {
  readonly #layer = new Container({ label: 'player-entry' })
  readonly #dim = new Sprite(Texture.WHITE)
  #width: number
  #height: number
  #done = false
  #disposed = false
  /** 放行前背景的亮度乘数：加载页是 0.8，悬停视觉组预览时撤掉压暗是 1（16e，`PlayerLoader.cs:516-525`）。过渡屏逐帧写入，放行后从最后一个值起回到 1。 */
  #preBrightness: number
  #released = false

  /**
   * @param stage `pixiApp.app.stage`：`backdrop.root` 已经是它的第一个子节点，`scene.contentRoot` 是第二个（本对象会把它挪进入场层）。
   * @param scene 已经建好的场景；它的内容层 `contentRoot`（故事板垫层、玩法根、故事板覆盖层）被挂到入场层下面，入场层只挂这一个子节点。
   * @param preBrightness 放行前背景亮度的初值（缺省 0.8；快速重开一开始就是预览，传 1）。
   */
  constructor(stage: Container, scene: GameplayScene, width: number, height: number, preBrightness: number = BACKGROUND_DIM_BRIGHTNESS) {
    this.#preBrightness = preBrightness
    this.#width = width
    this.#height = height
    this.#dim.label = 'loader-background-dim'
    this.#dim.tint = 0x000000
    stage.addChild(this.#dim)
    stage.addChild(this.#layer)
    this.#layer.addChild(scene.contentRoot)
    this.resize(width, height)
    this.apply(-1)
  }

  get done(): boolean {
    return this.#done
  }

  /** 背景压暗层此刻的不透明度（`1 − 亮度`）。测试钩子读它。 */
  get dimAlpha(): number {
    return this.#disposed ? 0 : this.#dim.alpha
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

  /** 放行前逐帧写背景亮度（过渡屏的亮度跟随器给的值）。值变了返回 true，调用方要补渲染一帧。 */
  setPreReleaseBrightness(brightness: number): boolean {
    if (this.#disposed || brightness === this.#preBrightness) return false
    this.#preBrightness = brightness
    if (!this.#released) {
      this.#dim.alpha = loaderBackgroundDimAlpha(brightness)
      this.#dim.visible = this.#dim.alpha > 0
    }
    return true
  }

  /** 写这一帧的入场量。返回 `HUD`（DOM）要用的缩放与 alpha。走完之后入场层回到恒等变换。 */
  apply(tMs: number): { scale: number; alpha: number; done: boolean } {
    const frame = playerEntryFrameAt(tMs, this.#preBrightness)
    if (tMs >= 0) this.#released = true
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
