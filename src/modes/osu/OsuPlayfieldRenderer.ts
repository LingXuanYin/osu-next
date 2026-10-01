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

import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js'
import { OsuRuleset, type OsuCircleState, type OsuInputEvent, type OsuSliderState, type OsuSpinnerState } from './OsuRuleset.ts'
import { getSkinTexture, getSkinTextureSync, getSkinTextureScale } from './skinTextureBridge.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { positionAtProgress } from '../../beatmap/sliderPath.ts'
import { createOsuPlayfieldTransform, type PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { OBJECT_RADIUS } from '../../difficulty/difficultyRanges.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'

/** snaking in/out 开关（17 号票验收条件"snaking in/out 可开关"）——本仓目前没有一个全局设置
 *  store 可以挂（`src/settings` 不存在，`src/` 下现有的设置面都是别的票的范围），先落在渲染器
 *  自己的模块上，导出一个可变对象供调用方直接改字段。若后续有统一设置系统落地，这里应该改成
 *  读那份设置而不是维持一份独立状态——留给接线的 leader/后续票判断。 */
export const osuSliderSettings = { snakeIn: true, snakeOut: true }

/** 判定结果消失后继续可见的时长（毫秒）——纯观感缓冲，不影响判定分辨率（判定早已由
 *  `OsuRuleset` 定型），只是给命中/miss 反馈一个不那么突兀的收尾。 */
const FADE_OUT_MS = 200

function rgbToPixiTint(rgb: { r: number; g: number; b: number }): number {
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b
}

/** 39d 号票：命中圈 body/overlay 按官方 LegacyMainCirclePiece 规则算尺寸——贴图有从导入皮肤
 *  解析到（getSkinTextureScale 返回定义值）时按贴图自身显示尺寸（已在加载期裁到 256）乘
 *  (radius/OBJECT_RADIUS)*transform.scale；没有（走默认皮肤）时保留原有的纯几何公式
 *  （2*radius*transform.scale，两个维度相同）。 */
function legacyCircleElementSize(elementName: string, sprite: Sprite, radius: number, transformScale: number, fallbackDiameterPx: number): { width: number; height: number } {
  const scale = getSkinTextureScale(elementName)
  if (scale === undefined) return { width: fallbackDiameterPx, height: fallbackDiameterPx }
  const factor = (radius / OBJECT_RADIUS) * transformScale
  return { width: (sprite.texture.width / scale) * factor, height: (sprite.texture.height / scale) * factor }
}

/** 39d 修复轮 3：滑条头/尾的专属贴图是可选的（很多导入皮肤不提供，本仓默认皮肤完全没有）——
 *  用 `getSkinTexture()` 的必得路径会在解析不到时抛错，这里包一层 try/catch，解析不到就返回
 *  `null`（不是编码错误，是官方"这张图不存在，回落 hitcircle"的正常路径）。跟
 *  `TaikoPlayfieldRenderer.ts` 的同名函数是同一个模式，独立复制一份。 */
async function tryLoadOptionalTexture(elementName: string): Promise<Texture | null> {
  try {
    return await getSkinTexture(elementName)
  } catch {
    return null
  }
}

interface CircleVisual {
  readonly container: Container
  readonly approach: Sprite
  readonly body: Sprite
  readonly overlay: Sprite
  readonly number: Text
}

/** 滑条主体/tick 用各自独立的 `Graphics`（默认构造 = 拥有自己的 `GraphicsContext`）——
 *  17 号票正文点名的两个雷（先指空几何再销毁 / 共享程序被参数化销毁带崩别的滑条）都属于
 *  "多个可视对象共享一份底层资源、销毁时刀口没切干净"这一类；Pixi v8 的 `Graphics.destroy()`
 *  不传参数时只销毁**自己独占**的 context（`_ownedContext`），共享 context 才需要显式
 *  `{context:true}` 才会被连坐销毁——只要这里"每个滑条各自 `new Graphics()`、永不共享
 *  `GraphicsContext`、销毁时永远不传参数"，这类资源模型上就不存在被销毁指令误伤的另一个实例，
 *  是"从根上没有这个陷阱"的选择（17 号票正文建议的方向），不需要复刻归档那套"先置空后销毁"的
 *  特殊顺序。 */
interface SliderVisual {
  readonly body: Graphics
  readonly ticks: Graphics
  readonly ball: Sprite
  readonly follow: Sprite
  readonly arrow: Sprite
  readonly tail: Sprite
  readonly tailOverlay: Sprite
}

interface SpinnerVisual {
  readonly disc: Sprite
  readonly ring: Sprite
  readonly glow: Sprite
}

/** 官方没有专门的 tick 贴图（`OsuSkinComponents.SliderScorePoint` 默认皮肤是一个矢量圆环，
 *  见 `DrawableSliderTick.load()`），这里同样用矢量画（`Graphics` 画圆环）而不是新增一张纹理——
 *  不额外扩 `src/skin/` 的纹理总表（本票不拥有 `src/skin/`）。 */
const TICK_RADIUS_CANVAS_BASE = 8 // 官方 DEFAULT_TICK_SIZE=16 直径，这里取半径 8，按画布缩放绘制。

export class OsuPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  /** 39d 修复轮 3：滑条头/尾的可选纹理，`create()` 里预加载一次，渲染帧内同步读，判空。 */
  private readonly optionalTextures: Map<string, Texture | null>
  private readonly freePool: CircleVisual[] = []
  private readonly assigned = new Map<number, CircleVisual>() // circle.index -> visual（含滑条头）

  private readonly sliderFreePool: SliderVisual[] = []
  private readonly sliderAssigned = new Map<number, SliderVisual>() // slider.index -> visual

  private readonly spinnerFreePool: SpinnerVisual[] = []
  private readonly spinnerAssigned = new Map<number, SpinnerVisual>() // spinner.index -> visual

  private transform: PlayfieldTransform

  private constructor(stage: Container, initialWidth: number, initialHeight: number, optionalTextures: Map<string, Texture | null>) {
    this.stage = stage
    this.transform = createOsuPlayfieldTransform(initialWidth, initialHeight)
    this.optionalTextures = optionalTextures
  }

  /** 预加载全部会用到的皮肤纹理，全部就绪后才返回可用的渲染器实例——渲染循环开始之前必须
   *  await 这一步，不在渲染帧里现加载纹理。 */
  static async create(stage: Container, initialWidth: number, initialHeight: number): Promise<OsuPlayfieldRenderer> {
    await Promise.all([
      getSkinTexture('hitcircle'),
      getSkinTexture('hitcircleoverlay'),
      getSkinTexture('approachcircle'),
      getSkinTexture('sliderball'),
      getSkinTexture('sliderfollowcircle'),
      getSkinTexture('reversearrow'),
      getSkinTexture('spinnerdisc'),
      getSkinTexture('spinnerring'),
      getSkinTexture('spinnerglow'),
    ])
    const optionalNames = ['sliderstartcircle', 'sliderstartcircleoverlay', 'sliderendcircle', 'sliderendcircleoverlay']
    const optionalTextures = new Map<string, Texture | null>()
    await Promise.all(
      optionalNames.map(async (name) => {
        optionalTextures.set(name, await tryLoadOptionalTexture(name))
      }),
    )
    return new OsuPlayfieldRenderer(stage, initialWidth, initialHeight, optionalTextures)
  }

  /** 画布尺寸变化时调用——重新构造 `PlayfieldTransform`（唯一换算点，见该文件头注释），
   *  `toModelInput` 与 `render` 都读这同一份，不会各自持有过期的缩放系数。 */
  resize(width: number, height: number): void {
    this.transform = createOsuPlayfieldTransform(width, height)
  }

  /** 画布像素 + 已修正谱面时间 + 输入阶段 → `OsuRuleset.applyInput` 需要的 `OsuInputEvent`。
   *  `kind` 是 17 号票为滑条跟踪/转盘旋转留的扩展点，25b 号票把 `InputCapture.ts` 接上之后
   *  三种阶段全部有真实来源（'down'=按下/点击，'move'=光标移动，'up'=松开）。 */
  toModelInput(canvasX: number, canvasY: number, timeMs: number, kind: 'down' | 'move' | 'up' = 'down'): OsuInputEvent {
    const p = this.transform.toOsuPixel(canvasX, canvasY)
    return { kind, x: p.x, y: p.y, timeMs }
  }

  /** 每帧调用一次。`ruleset` 必须是与本渲染器同一次 `registry.ts` 调用配对构造出来的
   *  `OsuRuleset` 实例——`ModeRenderer` 接口本身认识的是 `ModeRuleset`，这里转型成本渲染器
   *  实际需要的具体子类型来读 `circleStates`。 */
  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const r = ruleset as OsuRuleset
    const circles = r.circleStates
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
        const tint = rgbToPixiTint(currentSkin.getComboColour(c.comboIndex))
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

    this.renderSliders(r.sliderStates, trackTimeMs, transform)
    this.renderSpinners(r.spinnerStates, trackTimeMs, transform)
  }

  // -----------------------------------------------------------------------------------------
  // 滑条
  // -----------------------------------------------------------------------------------------

  private renderSliders(sliders: readonly OsuSliderState[], trackTimeMs: number, transform: PlayfieldTransform): void {
    const stillVisible = new Set<number>()

    for (const s of sliders) {
      const appearAt = s.startTime - s.preemptMs
      const disappearAt = s.endTime + FADE_OUT_MS
      if (trackTimeMs < appearAt || trackTimeMs > disappearAt) continue
      stillVisible.add(s.index)

      let visual = this.sliderAssigned.get(s.index)
      if (!visual) {
        visual = this.acquireSlider()
        this.sliderAssigned.set(s.index, visual)
        // 39d 修复轮 3：滑条球/反向箭头不吃连击色（`LegacySliderBall.cs:91-95`、
        // `LegacyReverseArrow.cs:71`，本仓修复轮 2 曾经把"吃连击色"当预期锁进 spec，是错的）。
        // 滑条球只在皮肤声明 `AllowSliderBallTint: 1` 时才吃连击色，默认（含大多数导入皮肤）是
        // 皮肤自己的 `SliderBall:` 颜色，本仓未解析该颜色键，缺省按官方同款缺省值白色处理。
        // 反向箭头在导入皮肤路径下官方公式恒等于纯白（黑色分支只在贴图来自内置默认皮肤时可能触发，
        // 与本仓讨论的导入皮肤场景无关）。
        const allowSliderBallTint = currentSkin.getConfig<boolean>('AllowSliderBallTint') ?? false
        visual.ball.tint = allowSliderBallTint ? rgbToPixiTint(currentSkin.getComboColour(s.comboIndex)) : 0xffffff
        visual.arrow.tint = 0xffffff
      }

      this.updateSliderVisual(visual, s, trackTimeMs, transform)
    }

    for (const [index, visual] of this.sliderAssigned) {
      if (stillVisible.has(index)) continue
      this.sliderAssigned.delete(index)
      this.releaseSlider(visual)
    }
  }

  private updateSliderVisual(visual: SliderVisual, s: OsuSliderState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const fadeInProgress = clamp01((trackTimeMs - (s.startTime - s.preemptMs)) / Math.max(1, s.fadeInMs))
    const fadeOutProgress = clamp01((trackTimeMs - s.endTime) / FADE_OUT_MS)
    const bodyAlpha = trackTimeMs < s.startTime ? fadeInProgress : trackTimeMs > s.endTime ? 1 - fadeOutProgress : 1

    // snake-in：复用命中圈同款 fadeIn 曲线（没有官方 golden，纯观感近似，见 osuSliderSettings 头注释）。
    // snake-out：命中之后从尾端向头端收缩，而不是整体瞬间消失。
    const snakeInFraction = osuSliderSettings.snakeIn && trackTimeMs < s.startTime ? fadeInProgress : 1
    const snakeOutFraction = osuSliderSettings.snakeOut && trackTimeMs > s.endTime ? 1 - fadeOutProgress : 1
    const visibleFraction = clamp01(Math.min(snakeInFraction, snakeOutFraction))

    visual.body.clear()
    if (visibleFraction > 0 && s.pathPoints.length >= 2) {
      const visiblePointCount = Math.max(2, Math.round(s.pathPoints.length * visibleFraction))
      const strokeWidthCanvas = 2 * s.radius * transform.scale
      const tint = rgbToPixiTint(currentSkin.getComboColour(s.comboIndex))
      const first = transform.toCanvas(s.pathPoints[0]!.x, s.pathPoints[0]!.y)
      visual.body.moveTo(first.x, first.y)
      for (let i = 1; i < visiblePointCount; i++) {
        const p = transform.toCanvas(s.pathPoints[i]!.x, s.pathPoints[i]!.y)
        visual.body.lineTo(p.x, p.y)
      }
      visual.body.stroke({ width: strokeWidthCanvas, color: tint, alpha: 0.85 * bodyAlpha, cap: 'round', join: 'round' })
    }

    visual.ticks.clear()
    for (const n of s.nested) {
      if (n.judged) continue
      if (n.kind === 'tail') continue // 尾走独立的 tail 渲染分支（见下方），不进 tick 矢量圈循环
      const p = transform.toCanvas(n.x, n.y)
      const r = TICK_RADIUS_CANVAS_BASE * transform.scale * (s.radius / 32) // 半径随 CS 粗略缩放，非官方精确公式
      visual.ticks.circle(p.x, p.y, r).stroke({ width: Math.max(1, r / 4), color: 0xffffff, alpha: bodyAlpha })
    }

    // 39d 修复轮 3：滑条尾——静态显示/隐藏（未判定时显示、判定后隐藏），尺寸公式与命中圈同构
    // （复用 legacyCircleElementSize），贴图名 sliderendcircle 缺失时整体回落 hitcircle（耦合
    // 决策，同滑条头，见 updateVisual 头注释）。不做预判淡入/pop 缩放动画（`SliderNestedEvent`
    // 没有 preemptMs/fadeInMs，本轮范围收窄，回报里写明）。
    const tailEvent = s.nested.find((n) => n.kind === 'tail')
    if (tailEvent && !tailEvent.judged) {
      visual.tail.visible = true
      // 39d（D31）：尾 body 必须吃连击色，与头部对称。官方尾部是
      // `new LegacyMainCirclePiece("sliderendcircle", false)`（`OsuLegacySkinTransformer.cs:185-187`），
      // 与头部同一个类；该类 `LoadComplete()` 里 `accentColour.BindValueChanged` **只**给
      // `CircleSprite.Colour` 赋值（`LegacyMainCirclePiece.cs:146`，另有 `KiaiGlowColour`），
      // 全程没有任何 `OverlaySprite.Colour` ⇒ 官方规则是"body 染、overlay 不染"。
      // 本仓头部已是"body 染 overlay 不染"（`:176`），尾部此前一处 `.tint` 都没有 ⇒ 同一条
      // 滑条头尾不同色。这里逐帧设置（而不是放进 `acquireSlider()`）：`acquireSlider()` 拿不到
      // `s.comboIndex`，且池化复用会串色；每帧重设同一值无害。
      visual.tail.tint = rgbToPixiTint(currentSkin.getComboColour(s.comboIndex))
      const p = transform.toCanvas(tailEvent.x, tailEvent.y)
      visual.tail.position.set(p.x, p.y)
      visual.tailOverlay.position.set(p.x, p.y)
      const priorityTailTexture = this.optionalTextures.get('sliderendcircle') ?? null
      const tailBodyElementName = priorityTailTexture ? 'sliderendcircle' : 'hitcircle'
      const tailOverlayTexture = priorityTailTexture ? this.optionalTextures.get('sliderendcircleoverlay') ?? null : getSkinTextureSync('hitcircleoverlay')
      visual.tail.texture = priorityTailTexture ?? getSkinTextureSync('hitcircle')
      const diameterCanvasPx = 2 * s.radius * transform.scale
      const tailBodySize = legacyCircleElementSize(tailBodyElementName, visual.tail, s.radius, transform.scale, diameterCanvasPx)
      visual.tail.width = tailBodySize.width
      visual.tail.height = tailBodySize.height
      if (tailOverlayTexture) {
        visual.tailOverlay.visible = true
        visual.tailOverlay.texture = tailOverlayTexture
        const tailOverlayElementName = priorityTailTexture ? 'sliderendcircleoverlay' : 'hitcircleoverlay'
        const tailOverlaySize = legacyCircleElementSize(tailOverlayElementName, visual.tailOverlay, s.radius, transform.scale, diameterCanvasPx)
        visual.tailOverlay.width = tailOverlaySize.width
        visual.tailOverlay.height = tailOverlaySize.height
      } else {
        visual.tailOverlay.visible = false
      }
    } else {
      visual.tail.visible = false
      visual.tailOverlay.visible = false
    }

    const showBallAndFollow = trackTimeMs >= s.startTime && trackTimeMs <= s.endTime
    visual.ball.visible = showBallAndFollow
    visual.follow.visible = showBallAndFollow
    if (showBallAndFollow) {
      const ball = ballPositionForRender(s, trackTimeMs)
      const pos = transform.toCanvas(ball.x, ball.y)
      const diameterCanvasPx = 2 * s.radius * transform.scale
      const ballSize = legacyCircleElementSize('sliderball', visual.ball, s.radius, transform.scale, diameterCanvasPx)
      visual.ball.position.set(pos.x, pos.y)
      visual.ball.width = ballSize.width
      visual.ball.height = ballSize.height
      visual.follow.position.set(pos.x, pos.y)
      // 跟随圈跟踪时贴紧命中圈大小、未跟踪时放大到跟随区域大小（官方同款视觉提示：圈越大代表
      // 允许光标离开滑条球本体越远仍算跟踪）。
      const followDiameterCanvasPx = 2 * (s.tracking ? s.radius * 1.1 : s.followRadius) * transform.scale
      visual.follow.width = visual.follow.height = followDiameterCanvasPx
      visual.follow.alpha = s.tracking ? 0.9 : 0.4
    }

    // 反向箭头：只在还有未判定的折返/尾、且当前处于最后一段之外时显示在"下一个要去的端点"。
    const nextRepeat = s.nested.find((n) => !n.judged && n.kind === 'repeat')
    if (nextRepeat && trackTimeMs >= s.startTime && trackTimeMs <= s.endTime) {
      visual.arrow.visible = true
      const p = transform.toCanvas(nextRepeat.x, nextRepeat.y)
      visual.arrow.position.set(p.x, p.y)
      const diameterCanvasPx = 2 * s.radius * transform.scale
      const arrowSize = legacyCircleElementSize('reversearrow', visual.arrow, s.radius, transform.scale, diameterCanvasPx * 0.5)
      visual.arrow.width = arrowSize.width
      visual.arrow.height = arrowSize.height
      visual.arrow.rotation = arrowRotationAt(s, nextRepeat.x, nextRepeat.y)
    } else {
      visual.arrow.visible = false
    }
  }

  private acquireSlider(): SliderVisual {
    const pooled = this.sliderFreePool.pop()
    if (pooled) {
      pooled.ball.visible = true
      pooled.follow.visible = true
      return pooled
    }

    const body = new Graphics() // 独立 GraphicsContext（默认构造），见类头注释——永不共享。
    const ticks = new Graphics()
    const ball = new Sprite(getSkinTextureSync('sliderball'))
    const follow = new Sprite(getSkinTextureSync('sliderfollowcircle'))
    const arrow = new Sprite(getSkinTextureSync('reversearrow'))
    const tail = new Sprite(getSkinTextureSync('hitcircle')) // 占位纹理，updateSliderVisual 里按需替换
    const tailOverlay = new Sprite(getSkinTextureSync('hitcircleoverlay'))
    for (const s of [ball, follow, arrow, tail, tailOverlay]) s.anchor.set(0.5)
    this.stage.addChildAt(body, 0) // 主体恒排在最底层，不挡命中圈/球
    this.stage.addChild(ticks, tail, tailOverlay, ball, follow, arrow) // 尾排在球/跟随圈/箭头之下，跟命中圈层序一致
    return { body, ticks, ball, follow, arrow, tail, tailOverlay }
  }

  private releaseSlider(visual: SliderVisual): void {
    visual.body.clear()
    visual.ticks.clear()
    visual.ball.visible = false
    visual.follow.visible = false
    visual.arrow.visible = false
    visual.tail.visible = false
    visual.tailOverlay.visible = false
    this.sliderFreePool.push(visual)
  }

  // -----------------------------------------------------------------------------------------
  // 转盘
  // -----------------------------------------------------------------------------------------

  private renderSpinners(spinners: readonly OsuSpinnerState[], trackTimeMs: number, transform: PlayfieldTransform): void {
    const stillVisible = new Set<number>()

    for (const s of spinners) {
      const appearAt = s.startTime - s.preemptMs
      const disappearAt = s.endTime + FADE_OUT_MS
      if (trackTimeMs < appearAt || trackTimeMs > disappearAt) continue
      stillVisible.add(s.index)

      let visual = this.spinnerAssigned.get(s.index)
      if (!visual) {
        visual = this.acquireSpinner()
        this.spinnerAssigned.set(s.index, visual)
        visual.disc.tint = rgbToPixiTint(currentSkin.getComboColour(s.comboIndex))
      }

      this.updateSpinnerVisual(visual, s, trackTimeMs, transform)
    }

    for (const [index, visual] of this.spinnerAssigned) {
      if (stillVisible.has(index)) continue
      this.spinnerAssigned.delete(index)
      this.releaseSpinner(visual)
    }
  }

  private updateSpinnerVisual(visual: SpinnerVisual, s: OsuSpinnerState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const pos = transform.toCanvas(s.x, s.y)
    const fadeInProgress = clamp01((trackTimeMs - (s.startTime - s.preemptMs)) / Math.max(1, s.preemptMs))
    const fadeOutProgress = clamp01((trackTimeMs - s.endTime) / FADE_OUT_MS)
    const alpha = trackTimeMs < s.startTime ? fadeInProgress : trackTimeMs > s.endTime ? 1 - fadeOutProgress : 1

    const diameterCanvasPx = 300 * transform.scale // 转盘不随 CS 缩放（官方转盘半径固定，只随窗口缩放）
    for (const sprite of [visual.disc, visual.ring, visual.glow]) {
      sprite.position.set(pos.x, pos.y)
      sprite.width = sprite.height = diameterCanvasPx * (sprite === visual.disc ? 0.85 : sprite === visual.glow ? 0.7 : 1)
      sprite.alpha = alpha
    }
    // 旋转角度直接用累积旋转量（度）——纯观感，无判定意义（判定读的是 totalRotationDeg 本身）。
    visual.disc.rotation = (s.totalRotationDeg * Math.PI) / 180
  }

  private acquireSpinner(): SpinnerVisual {
    const pooled = this.spinnerFreePool.pop()
    if (pooled) {
      pooled.disc.visible = true
      pooled.ring.visible = true
      pooled.glow.visible = true
      return pooled
    }
    const glow = new Sprite(getSkinTextureSync('spinnerglow'))
    const ring = new Sprite(getSkinTextureSync('spinnerring'))
    const disc = new Sprite(getSkinTextureSync('spinnerdisc'))
    for (const s of [glow, ring, disc]) s.anchor.set(0.5)
    this.stage.addChild(glow, disc, ring)
    return { disc, ring, glow }
  }

  private releaseSpinner(visual: SpinnerVisual): void {
    visual.disc.visible = false
    visual.ring.visible = false
    visual.glow.visible = false
    this.spinnerFreePool.push(visual)
  }

  private updateVisual(visual: CircleVisual, c: OsuCircleState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const pos = transform.toCanvas(c.x, c.y)
    visual.container.position.set(pos.x, pos.y)

    // 39d 修复轮 3：滑条头（`c.sliderRef !== null`）优先用 sliderstartcircle/sliderstartcircleoverlay，
    // 缺失时整体回落 hitcircle/hitcircleoverlay（耦合决策，见 `OsuPlayfieldRenderer.ts` 顶部
    // `tryLoadOptionalTexture` 附近的头注释——body 用了回落名时 overlay 也必须用回落名的 overlay，
    // 不能各自独立回落）。普通圆圈（`sliderRef === null`）行为完全不变。
    const isSliderHead = c.sliderRef !== null
    const priorityHeadTexture = isSliderHead ? this.optionalTextures.get('sliderstartcircle') ?? null : null
    const bodyElementName = priorityHeadTexture ? 'sliderstartcircle' : 'hitcircle'
    const overlayElementName = priorityHeadTexture ? 'sliderstartcircleoverlay' : 'hitcircleoverlay'
    const overlayTexture = priorityHeadTexture ? this.optionalTextures.get('sliderstartcircleoverlay') ?? null : getSkinTextureSync('hitcircleoverlay')
    visual.body.texture = priorityHeadTexture ?? getSkinTextureSync('hitcircle')
    if (overlayTexture) {
      visual.overlay.texture = overlayTexture
      visual.overlay.visible = true
    } else {
      // 官方：body 用了 sliderstartcircle 但对应的 sliderstartcircleoverlay 不存在时，overlay
      // 干脆不显示（不是回落 hitcircleoverlay）——只有这一种组合会走到这个分支。
      visual.overlay.visible = false
    }

    const diameterCanvasPx = 2 * c.radius * transform.scale
    const bodySize = legacyCircleElementSize(bodyElementName, visual.body, c.radius, transform.scale, diameterCanvasPx)
    const overlaySize = legacyCircleElementSize(overlayElementName, visual.overlay, c.radius, transform.scale, diameterCanvasPx)
    visual.body.width = bodySize.width
    visual.body.height = bodySize.height
    visual.overlay.width = overlaySize.width
    visual.overlay.height = overlaySize.height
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
      visual.body.width = bodySize.width * popScale
      visual.body.height = bodySize.height * popScale
      visual.overlay.width = overlaySize.width * popScale
      visual.overlay.height = overlaySize.height * popScale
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
    visual.overlay.visible = true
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

    for (const visual of this.sliderAssigned.values()) this.releaseSlider(visual)
    this.sliderAssigned.clear()
    while (this.sliderFreePool.length > 0) {
      const visual = this.sliderFreePool.pop()!
      // `body`/`ticks` 各自默认构造、各自拥有独立 `GraphicsContext`——`destroy()` 不传参数只销毁
      // 自己独占的那份，不会连坐任何其它滑条（类头注释）。`ball`/`follow`/`arrow` 是皮肤纹理
      // Sprite，同上不传 `{texture:true}`，绝不销毁共享纹理本身。
      visual.body.destroy()
      visual.ticks.destroy()
      visual.ball.destroy()
      visual.follow.destroy()
      visual.arrow.destroy()
      visual.tail.destroy()
      visual.tailOverlay.destroy()
    }

    for (const visual of this.spinnerAssigned.values()) this.releaseSpinner(visual)
    this.spinnerAssigned.clear()
    while (this.spinnerFreePool.length > 0) {
      const visual = this.spinnerFreePool.pop()!
      visual.disc.destroy()
      visual.ring.destroy()
      visual.glow.destroy()
    }
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

/** 滑条球在给定谱面时间的绝对坐标——`OsuRuleset` 私有的 `ballPositionAt` 同款公式，渲染器
 *  只能读到公开状态（`s.geometry`/`s.head`/`s.spanDuration`/`s.spanCount`），独立算一遍
 *  （纯几何小函数，重复比引入一个跨层私有方法访问更简单）。 */
function ballPositionForRender(s: OsuSliderState, timeMs: number): { x: number; y: number } {
  const clampedT = Math.min(Math.max(timeMs, s.startTime), s.endTime)
  const elapsed = clampedT - s.startTime
  if (s.spanDuration <= 0) {
    const rel = positionAtProgress(s.geometry, 0)
    return { x: s.head.x + rel.x, y: s.head.y + rel.y }
  }
  const spanIndex = Math.min(s.spanCount - 1, Math.floor(elapsed / s.spanDuration))
  const spanStart = spanIndex * s.spanDuration
  const timeProgress = clamp01((elapsed - spanStart) / s.spanDuration)
  const reversed = spanIndex % 2 === 1
  const pathProgress = reversed ? 1 - timeProgress : timeProgress
  const rel = positionAtProgress(s.geometry, pathProgress)
  return { x: s.head.x + rel.x, y: s.head.y + rel.y }
}

/** 反向箭头的旋转角——贴图默认朝"上"（见 `osuTextures.ts` `reverseArrow` 注释），旋转到
 *  该端点处路径切线方向。用最近的相邻折线段近似方向，纯观感，无判定意义。 */
function arrowRotationAt(s: OsuSliderState, arrowX: number, arrowY: number): number {
  const pts = s.pathPoints
  if (pts.length < 2) return 0
  const distToStart = Math.hypot(arrowX - pts[0]!.x, arrowY - pts[0]!.y)
  const distToEnd = Math.hypot(arrowX - pts[pts.length - 1]!.x, arrowY - pts[pts.length - 1]!.y)
  let dx: number
  let dy: number
  if (distToStart <= distToEnd) {
    dx = pts[1]!.x - pts[0]!.x
    dy = pts[1]!.y - pts[0]!.y
  } else {
    const n = pts.length
    dx = pts[n - 1]!.x - pts[n - 2]!.x
    dy = pts[n - 1]!.y - pts[n - 2]!.y
  }
  return Math.atan2(dx, -dy)
}
