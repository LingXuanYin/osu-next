// osu! playfield 的 Pixi 渲染器：把 `OsuRuleset.circleStates` 的只读快照画成命中圈/预判圈。
// 不认识判定逻辑本身（不读时间窗以外的任何东西来"决定"结果，只读 `judged`/`result` 展示反馈），
// 也不认识 pixi.js 之外的坐标系——所有位置都经 `PlayfieldTransform` 换算，这是全仓唯一算
// osu!pixel↔画布像素的地方（`src/engine/PlayfieldTransform.ts` 头注释）。
//
// **可视对象一律池化复用，稳态每帧零新分配**（16 号票正文验收条件）：`acquire()` 是全类唯一
// 会 `new` 出新 Pixi 对象的地方，且只在池空时才发生；`release()` 把对象放回池前先做同步重置。
// **销毁遵守"皮肤纹理共享、自烘几何自毁"**：这里全部是皮肤纹理 Sprite（无自烘 Graphics），
// `sprite.destroy()` 用默认参数（不传 `{texture:true}`），绝不销毁 `skinTextureBridge` 缓存的
// 共享 Texture。

import { Container, Sprite, Text } from 'pixi.js'
import { OsuRuleset, type OsuCircleState, type OsuInputEvent } from './OsuRuleset.ts'
import { getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { defaultSkin } from '../../skin/index.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { createOsuPlayfieldTransform, type PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'

/** 判定结果消失后继续可见的时长（毫秒）——纯观感缓冲，不影响判定分辨率（判定早已由
 *  `OsuRuleset` 定型），只是给命中/miss 反馈一个不那么突兀的收尾。 */
const FADE_OUT_MS = 200

function rgbToPixiTint(rgb: { r: number; g: number; b: number }): number {
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b
}

interface CircleVisual {
  readonly container: Container
  readonly approach: Sprite
  readonly body: Sprite
  readonly overlay: Sprite
  readonly number: Text
}

export class OsuPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  private readonly freePool: CircleVisual[] = []
  private readonly assigned = new Map<number, CircleVisual>() // circle.index -> visual
  private transform: PlayfieldTransform

  private constructor(stage: Container, initialWidth: number, initialHeight: number) {
    this.stage = stage
    this.transform = createOsuPlayfieldTransform(initialWidth, initialHeight)
  }

  /** 预加载三个皮肤纹理（命中圈本体/描边/预判圈），全部就绪后才返回可用的渲染器实例——
   *  渲染循环开始之前必须 await 这一步，不在渲染帧里现加载纹理。 */
  static async create(stage: Container, initialWidth: number, initialHeight: number): Promise<OsuPlayfieldRenderer> {
    await Promise.all([getSkinTexture('hitcircle'), getSkinTexture('hitcircleoverlay'), getSkinTexture('approachcircle')])
    return new OsuPlayfieldRenderer(stage, initialWidth, initialHeight)
  }

  /** 画布尺寸变化时调用——重新构造 `PlayfieldTransform`（唯一换算点，见该文件头注释），
   *  `toModelInput` 与 `render` 都读这同一份，不会各自持有过期的缩放系数。 */
  resize(width: number, height: number): void {
    this.transform = createOsuPlayfieldTransform(width, height)
  }

  /** 画布像素 + 已修正谱面时间 → `OsuRuleset.applyInput` 需要的 `OsuInputEvent`。 */
  toModelInput(canvasX: number, canvasY: number, timeMs: number): OsuInputEvent {
    const p = this.transform.toOsuPixel(canvasX, canvasY)
    return { x: p.x, y: p.y, timeMs }
  }

  /** 每帧调用一次。`ruleset` 必须是与本渲染器同一次 `registry.ts` 调用配对构造出来的
   *  `OsuRuleset` 实例——`ModeRenderer` 接口本身认识的是 `ModeRuleset`，这里转型成本渲染器
   *  实际需要的具体子类型来读 `circleStates`。 */
  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const circles = (ruleset as OsuRuleset).circleStates
    const transform = this.transform
    const stillVisible = new Set<number>()

    for (const c of circles) {
      const appearAt = c.time - c.preemptMs
      const disappearAt = c.time + FADE_OUT_MS
      if (trackTimeMs < appearAt || trackTimeMs > disappearAt) continue
      stillVisible.add(c.index)

      let visual = this.assigned.get(c.index)
      if (!visual) {
        visual = this.acquire()
        this.assigned.set(c.index, visual)
        const tint = rgbToPixiTint(defaultSkin.getComboColour(c.comboIndex))
        visual.body.tint = tint
        visual.approach.tint = tint
        visual.number.text = String((c.index % 9) + 1) // 简化：不按连击组重排编号，见类头注释
      }

      this.updateVisual(visual, c, trackTimeMs, transform)
    }

    for (const [index, visual] of this.assigned) {
      if (stillVisible.has(index)) continue
      this.assigned.delete(index)
      this.release(visual)
    }
  }

  private updateVisual(visual: CircleVisual, c: OsuCircleState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const pos = transform.toCanvas(c.x, c.y)
    visual.container.position.set(pos.x, pos.y)

    const diameterCanvasPx = 2 * c.radius * transform.scale
    visual.body.width = visual.body.height = diameterCanvasPx
    visual.overlay.width = visual.overlay.height = diameterCanvasPx
    visual.number.style.fontSize = diameterCanvasPx * 0.4

    if (!c.judged) {
      const fadeInProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.fadeInMs))
      const approachProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.preemptMs))

      visual.body.alpha = fadeInProgress
      visual.overlay.alpha = fadeInProgress
      visual.number.alpha = fadeInProgress

      visual.approach.visible = true
      visual.approach.alpha = 0.9 * clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, Math.min(2 * c.fadeInMs, c.preemptMs)))
      const approachScale = 4 - 3 * approachProgress // 官方 ApproachCircle: Scale 4 → 1，线性
      visual.approach.width = visual.approach.height = diameterCanvasPx * approachScale
    } else {
      // 判定已定型：approach circle 立即隐藏（官方 `ApproachCircle.Expire(true)`），
      // 本体按结果做一次短促的淡出反馈；miss 额外做一次轻微放大，与命中区分开。
      visual.approach.visible = false
      const fadeOutProgress = clamp01((trackTimeMs - c.time) / FADE_OUT_MS)
      const isMiss = c.result === HitResult.Miss
      visual.body.alpha = 1 - fadeOutProgress
      visual.overlay.alpha = 1 - fadeOutProgress
      visual.number.alpha = 1 - fadeOutProgress
      const popScale = isMiss ? 1 + 0.15 * fadeOutProgress : 1 + 0.08 * fadeOutProgress
      visual.body.width = visual.body.height = diameterCanvasPx * popScale
      visual.overlay.width = visual.overlay.height = diameterCanvasPx * popScale
    }
  }

  private acquire(): CircleVisual {
    const pooled = this.freePool.pop()
    if (pooled) {
      pooled.container.visible = true // release() 里把它藏起来了，重新派上用场时要显式翻回来
      return pooled
    }

    const container = new Container()
    const approach = new Sprite(getSkinTextureSync('approachcircle'))
    const body = new Sprite(getSkinTextureSync('hitcircle'))
    const overlay = new Sprite(getSkinTextureSync('hitcircleoverlay'))
    const number = new Text({ text: '', style: { fill: 0xffffff, fontFamily: 'sans-serif', fontWeight: 'bold' } })
    for (const s of [approach, body, overlay, number]) {
      s.anchor.set(0.5)
    }
    container.addChild(approach, body, overlay, number)
    this.stage.addChild(container)
    return { container, approach, body, overlay, number }
  }

  private release(visual: CircleVisual): void {
    // 先同步重置再入队（16 号票正文验收条件）：下次 acquire() 拿到手时不会带着上一次使用的
    // 可见性/透明度残留。容器本身必须隐藏——它不会被从 stage 移除（见 acquire()，addChild 只
    // 发生一次），停在池里的这段时间如果还 visible=true，会在画面上留下一个悬空的、位置/透明度
    // 都停在"最后一次使用时那一刻"的残影命中圈，直到它被下一次 acquire() 复用并重新定位为止。
    visual.container.visible = false
    visual.body.alpha = 1
    visual.overlay.alpha = 1
    visual.approach.alpha = 1
    visual.approach.visible = true
    visual.number.alpha = 1
    this.freePool.push(visual)
  }

  /** 全部销毁：正在显示的先并入池，再排空整个池——排空条件是"池里还有东西"（`pool.length`），
   *  不是固定次数（`acquire()` 在池空时会静默新建，用固定次数排空会变成边排空边造）。 */
  dispose(): void {
    for (const visual of this.assigned.values()) this.release(visual)
    this.assigned.clear()

    while (this.freePool.length > 0) {
      const visual = this.freePool.pop()!
      // 皮肤纹理是共享缓存，`destroy()` 默认参数（texture:false）不会连坐销毁它；`container`
      // 自己不持有纹理，`destroy({children:false})` 只是把它从场景图摘掉，孩子逐个显式销毁。
      visual.container.destroy({ children: false })
      visual.body.destroy()
      visual.overlay.destroy()
      visual.approach.destroy()
      visual.number.destroy()
    }
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}
