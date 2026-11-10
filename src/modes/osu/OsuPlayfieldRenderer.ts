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
import { canvasFontFamily, loadCanvasTextFonts } from '../../design/canvasText.ts'
import { OsuRuleset, type OsuCircleState, type OsuInputEvent, type OsuSliderState, type OsuSpinnerState } from './OsuRuleset.ts'
import { getSkinTexture, getSkinTextureSync, getSkinTextureScale } from './skinTextureBridge.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { positionAtProgress } from '../../beatmap/sliderPath.ts'
import { createOsuPlayfieldTransform, type PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { OBJECT_RADIUS } from '../../difficulty/difficultyRanges.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'
import { OSU_HD_FADE_IN_MULTIPLIER, OSU_HD_FADE_OUT_MULTIPLIER, flashlightShapeOf, flashlightSmoothness, osuHdCircleAlpha, osuHdHidesApproachCircle, osuHdSliderBodyAlpha, osuHdSpinnerAlpha, osuHdTickAlpha, visibilityIsBreakTime, type VisibilityConfig } from '../../mods/visibility.ts'
import { FlashlightField } from '../shared/flashlightField.ts'
import { FlashlightSizeDriver } from '../shared/flashlightDriver.ts'
import { installVisibilityHook, type VisibilityObjectReading, type VisibilitySnapshot } from '../shared/visibilityHook.ts'
import { FAIL_DROP_OFFSET_Y, FailDropBook, applyFailDropAbout, applyFailDropAtCentre, failDropPose, resetFailDropTarget } from '../shared/failDrop.ts'
import { installFailDropHook, readFailDropContainer, type FailDropContainerReading, type FailDropObjectReading, type FailDropSnapshot } from '../shared/failDropHook.ts'
import { NO_VISIBILITY, type RendererOptions } from '../shared/visibilityWiring.ts'
import { OsuFlashlightDimPicker, OsuFlashlightFollower, osuFlashlightCentreCanvas, osuFlashlightElapsedFrameMs, osuFlashlightSliderDim } from './osuFlashlight.ts'
import { loadLegacyFontKit, type LegacyFontKit } from '../../skin/legacyFontKit.ts'
import { LegacyGlyphRow } from '../../skin/legacyGlyphRow.ts'
import { loadImageTexture } from '../../skin/loadImageTexture.ts'
import { installLegacyGlyphHook, type LegacyGlyphReading, type LegacyGlyphSnapshot } from '../../skin/legacyGlyphHook.ts'
import { osuSliderTickEntranceAlpha, osuSliderTickPreemptMs } from './osuHdTick.ts'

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
  /** 内置外观的命中圈数字（画布文字）。皮肤带命中圈数字字体时不显示（`glyphRow` 接管）。 */
  readonly number: Text
  /** 39e：皮肤自带的命中圈数字字形行；只在皮肤带命中圈数字字体时有（`create()` 里按皮肤链判定一次），内置外观路径上整个渲染器都没有它。 */
  readonly glyphRow: LegacyGlyphRow | null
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
  /** 21e 1b-A2：只放主体 `body`，在物件层最底（顶替原来 `addChildAt(body, 0)` 的位置）。逐物件的容器，失败掉落时整条滑条绕滑条头转（`FailAnimationContainer.cs:221-229`）。池化复用，回池不销毁。 */
  readonly bodyContainer: Container
  /** 21e 1b-A2：放其余部件（ticks、tail、tailOverlay、ball、follow、arrow，相对顺序不变），追加在物件层最上面（顶替原来那一行 `addChild(...)`）。与 `bodyContainer` 同一个枢轴、同一组姿态。 */
  readonly partsContainer: Container
  readonly body: Graphics
  readonly ticks: Graphics
  readonly ball: Sprite
  readonly follow: Sprite
  readonly arrow: Sprite
  readonly tail: Sprite
  readonly tailOverlay: Sprite
  /** 22h-2：本帧写进主体描边的 alpha（`Graphics` 的描边 alpha 不是 `body.alpha`，测试钩子读这个）。 */
  lastBodyAlpha: number
  /** 22h-2：本帧写进 tick 描边的各 alpha（原地复用，每帧 `length = 0` 重填，不分配新数组）。 */
  readonly lastTickAlphas: number[]
}

interface SpinnerVisual {
  /** 21e 1b-A2：放 glow、disc、ring（相对顺序不变）。逐物件的容器，失败掉落时绕转盘中心转。 */
  readonly container: Container
  readonly disc: Sprite
  readonly ring: Sprite
  readonly glow: Sprite
}

/** 官方没有专门的 tick 贴图（`OsuSkinComponents.SliderScorePoint` 默认皮肤是一个矢量圆环，
 *  见 `DrawableSliderTick.load()`），这里同样用矢量画（`Graphics` 画圆环）而不是新增一张纹理——
 *  不额外扩 `src/skin/` 的纹理总表（本票不拥有 `src/skin/`）。 */
const TICK_RADIUS_CANVAS_BASE = 8 // 官方 DEFAULT_TICK_SIZE=16 直径，这里取半径 8，按画布缩放绘制。

/** 命中圈皮肤字形的整体缩放：stable 对命中圈字体一律乘 0.8（`OsuLegacySkinTransformer.cs:259` `hitcircle_text_scale`）。单字显示上限 320 = 256 / 0.8 见 `legacyFontMaxDisplaySize`。 */
const HITCIRCLE_TEXT_SCALE = 0.8

export class OsuPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  /** 22h-2：所有池化物件（命中圈、滑条、转盘）挂在这一层，FL 层是它的兄弟、在其上（裁定第 8 条）。 */
  private readonly objectsLayer: Container
  /** 39d 修复轮 3：滑条头/尾的可选纹理，`create()` 里预加载一次，渲染帧内同步读，判空。 */
  private readonly optionalTextures: Map<string, Texture | null>
  /** 39e：皮肤自带的命中圈数字字体（`create()` 里装一次）；没有哪一层提供时为 null，画内置数字。 */
  private readonly hitCircleFont: LegacyFontKit | null
  private readonly freePool: CircleVisual[] = []
  private readonly assigned = new Map<number, CircleVisual>() // circle.index -> visual（含滑条头）

  private readonly sliderFreePool: SliderVisual[] = []
  private readonly sliderAssigned = new Map<number, SliderVisual>() // slider.index -> visual

  private readonly spinnerFreePool: SpinnerVisual[] = []
  private readonly spinnerAssigned = new Map<number, SpinnerVisual>() // spinner.index -> visual

  /** D208：每帧复用的「本帧仍可见」集合（`render*()` 开头 `.clear()`），不再每帧 `new Set`。 */
  private readonly stillVisibleCircles = new Set<number>()
  private readonly stillVisibleSliders = new Set<number>()
  private readonly stillVisibleSpinners = new Set<number>()

  private transform: PlayfieldTransform

  /** 22h-2：可见性配置（HD / FL）；没有可见性类 mod 时是 `NO_VISIBILITY`，渲染行为与 22h-2 之前逐字一致。 */
  private readonly visibility: VisibilityConfig
  private readonly flField: FlashlightField | null
  private readonly flDriver: FlashlightSizeDriver | null
  private readonly flFollower = new OsuFlashlightFollower()
  /** 22h-4：存活滑条里谁决定 FL 的 dim（官方由开始最早的那条最后写入，见 `osuFlashlight.ts` 的类注释）。 */
  private readonly flDimPicker = new OsuFlashlightDimPicker()
  /** 上一帧的游玩时间（`trackTimeMs`）；FL 跟随的帧间增量取自它（官方 FL 读到的 `ElapsedFrameTime` 是游玩时间的增量，见 `osuFlashlight.ts` 头注释）。 */
  private flLastTrackTimeMs: number | null = null
  /** 官方初值 (0,0)（覆盖层左上角）换算进 osu!pixel 的位置；第一个光标样本到来的那一帧才刷新，作为第一步的起点。 */
  private flOriginX = 0
  private flOriginY = 0
  /** 本帧由存活滑条给出的 FL dim（`renderSliders` 里算）。 */
  private flDim = 0
  private lastRuleset: OsuRuleset | null = null
  private lastTrackTimeMs = 0
  private readonly removeVisibilityHook: () => void
  /** 21e 1b-A2：失败掉落的状态簿（起点、是否终态、每个顶层物件的 θ 与起点）。`setFailDrop` 写，`render()` 读。 */
  private readonly failBook = new FailDropBook()
  /** 21e 1b-A2：每个顶层物件最近一次渲染用的枢轴（画布像素），只供 `__owFailObjects` 钩子回报；对象按键复用，失败期间才写。 */
  private readonly failPivots = new Map<string, { x: number; y: number }>()
  private readonly removeFailDropHook: () => void
  private readonly removeLegacyGlyphHook: () => void

  private constructor(
    stage: Container,
    initialWidth: number,
    initialHeight: number,
    optionalTextures: Map<string, Texture | null>,
    hitCircleFont: LegacyFontKit | null,
    visibility: VisibilityConfig = NO_VISIBILITY,
  ) {
    this.stage = stage
    this.transform = createOsuPlayfieldTransform(initialWidth, initialHeight)
    this.optionalTextures = optionalTextures
    this.hitCircleFont = hitCircleFont
    this.visibility = visibility
    this.objectsLayer = new Container()
    this.objectsLayer.label = 'osu-objects'
    this.stage.addChild(this.objectsLayer)
    const fl = visibility.flashlight
    if (fl) {
      this.flField = new FlashlightField(this.stage, flashlightShapeOf('osu'), flashlightSmoothness('osu'), initialWidth, initialHeight)
      this.flDriver = new FlashlightSizeDriver('osu', fl)
    } else {
      this.flField = null
      this.flDriver = null
    }
    this.removeVisibilityHook = installVisibilityHook(() => this.visibilitySnapshot())
    this.removeFailDropHook = installFailDropHook(() => this.failDropSnapshot())
    this.removeLegacyGlyphHook = installLegacyGlyphHook(() => this.legacyGlyphSnapshot())
  }

  /** 预加载全部会用到的皮肤纹理，全部就绪后才返回可用的渲染器实例——渲染循环开始之前必须
   *  await 这一步，不在渲染帧里现加载纹理。 */
  static async create(stage: Container, initialWidth: number, initialHeight: number, options?: RendererOptions): Promise<OsuPlayfieldRenderer> {
    await Promise.all([
      // 46d 2b（D249）：命中圈数字是画布文字，栅格化前等字体加载完成（见 design/canvasText.ts）。39e：连击内序号不回绕，会出现多位数，含 0。
      loadCanvasTextFonts('0123456789'),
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
    // 39e：皮肤带命中圈数字字体（`{HitCirclePrefix}-0` 存在，逐层判断的官方 HasFont）时装字形表；整套缺 `-0` 时为 null，画内置数字（已知偏离，见 `ComposedSkin.providesLegacyFont`）。
    const hitCircleFont = await loadLegacyFontKit(currentSkin, 'hitCircle', { loadTexture: loadImageTexture })
    return new OsuPlayfieldRenderer(stage, initialWidth, initialHeight, optionalTextures, hitCircleFont, options?.visibility)
  }

  /** 画布尺寸变化时调用——重新构造 `PlayfieldTransform`（唯一换算点，见该文件头注释），
   *  `toModelInput` 与 `render` 都读这同一份，不会各自持有过期的缩放系数。 */
  resize(width: number, height: number): void {
    this.transform = createOsuPlayfieldTransform(width, height)
    this.flField?.resize(width, height)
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
    this.lastRuleset = r
    this.lastTrackTimeMs = trackTimeMs
    const circles = r.circleStates
    const transform = this.transform
    const stillVisible = this.stillVisibleCircles
    stillVisible.clear()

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
        // 39e（D375）：数字 = 连击内序号 + 1（`LegacyMainCirclePiece.cs:151`），同一连击从 1 数起、超过 9 不回绕；内置外观与皮肤字形两条路径同一个数。
        const numberText = String(c.indexInCurrentCombo + 1)
        visual.number.text = numberText
        visual.glyphRow?.setText(numberText)
      }

      this.updateVisual(visual, c, trackTimeMs, transform)
      // 21e 1b-A2：物件自己的画面（含判定状态变化后的放大、淡出）更新完之后再套掉落——官方「判定状态变化后重套同一组变换」（`FailAnimationContainer.cs:213-215`）
      // 在本仓就是每帧都这样做，状态变化不会把掉落冲掉。
      if (this.failBook.active) this.applyCircleFailDrop(visual, c, trackTimeMs, transform)
    }

    for (const [index, visual] of this.assigned) {
      if (stillVisible.has(index)) continue
      this.assigned.delete(index)
      this.release(visual)
    }

    this.renderSliders(r.sliderStates, trackTimeMs, transform)
    this.renderSpinners(r.spinnerStates, trackTimeMs, transform)
    // 21e 1b-A2：物件层（官方 `HitObjectContainer`）的淡出，游戏时钟 1250 ms 线性（`FailAnimationContainer.cs:133`）；这一层里只有物件（圆、滑条、转盘），没有别的东西。
    if (this.failBook.active) this.objectsLayer.alpha = this.failBook.layerAlpha(trackTimeMs)
    this.updateFlashlight(r, trackTimeMs)
  }

  /** 22h-2：FL 层每帧一次。中心跟随光标（`OsuRuleset.cursorPositionAt`，步进用游玩时间的帧间增量），尺寸由 `FlashlightSizeDriver` 给，
   *  dim 由存活滑条的跟踪状态给（`renderSliders` 已算好）。没有 FL 时整段不执行。 */
  private updateFlashlight(r: OsuRuleset, trackTimeMs: number): void {
    const field = this.flField
    const driver = this.flDriver
    const cfg = this.visibility.flashlight
    if (!field || !driver || !cfg) return

    // 22h-4 第一段审查：帧间增量取游玩时间，不取墙钟——暂停时 `trackTimeMs` 不前进，增量为 0，洞心不动；倍速时随之缩放（官方 FL 在 `FrameStabilityContainer` 的时钟下）。
    const elapsedFrameMs = osuFlashlightElapsedFrameMs(this.flLastTrackTimeMs, trackTimeMs)
    this.flLastTrackTimeMs = trackTimeMs
    const cursor = r.cursorPositionAt(trackTimeMs)
    // 第一个样本到来的这一帧：官方第一次 `OnMouseMove` 从初值 (0,0)（覆盖层左上角）起步走第一步，不直接落在光标上。
    if (cursor && !this.flFollower.hasPosition) {
      const origin = this.transform.toOsuPixel(0, 0)
      this.flOriginX = origin.x
      this.flOriginY = origin.y
    }
    this.flFollower.step(cursor ? cursor.x : null, cursor ? cursor.y : null, elapsedFrameMs, cfg.followDelayMs, this.flOriginX, this.flOriginY)

    const isBreak = visibilityIsBreakTime(this.visibility.breaks, trackTimeMs, this.visibility.gameplayStartTimeMs, r.isComplete())
    const sizeUnits = driver.update(trackTimeMs, r.currentCombo, isBreak)
    // 22h-4 回源改正：一次指针事件都还没有时，官方洞心在覆盖层左上角（`ModFlashlight.cs:184` 字段初值 (0,0)，见 `osuFlashlight.ts`）。
    const centre = osuFlashlightCentreCanvas(this.flFollower, (x, y) => this.transform.toCanvas(x, y))
    field.place(centre.x, centre.y, sizeUnits * this.transform.scale, this.flDim)
  }

  // -----------------------------------------------------------------------------------------
  // 滑条
  // -----------------------------------------------------------------------------------------

  private renderSliders(sliders: readonly OsuSliderState[], trackTimeMs: number, transform: PlayfieldTransform): void {
    const stillVisible = this.stillVisibleSliders
    stillVisible.clear()
    // 22h-2：FL 的 dim——存活滑条各给一个值（`OsuModFlashlight.cs:51-52,68-72`）。22h-4 回源改正：官方由**开始最早**的存活滑条最后写入，
    // 所以它说了算（`flDimPicker`，见 `osuFlashlight.ts` 的类注释）；没有存活滑条为 0。
    const dimPicker = this.flDimPicker
    dimPicker.reset()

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
      if (this.failBook.active) this.applySliderFailDrop(visual, s, trackTimeMs, transform)
      if (this.flField) dimPicker.offer(s.startTime, osuFlashlightSliderDim(trackTimeMs, s.startTime, s.tracking))
    }

    for (const [index, visual] of this.sliderAssigned) {
      if (stillVisible.has(index)) continue
      this.sliderAssigned.delete(index)
      this.releaseSlider(visual)
    }
    this.flDim = dimPicker.current
  }

  private updateSliderVisual(visual: SliderVisual, s: OsuSliderState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const fadeInProgress = clamp01((trackTimeMs - (s.startTime - s.preemptMs)) / Math.max(1, s.fadeInMs))
    const fadeOutProgress = clamp01((trackTimeMs - s.endTime) / FADE_OUT_MS)
    // 22h-2：HD 下滑条本体、tick、尾、repeat 的圆片用官方曲线（`visibility.ts`）；`only_fade_approach_circles` 时它们都不淡出，
    // 走原有路径（`OsuModHidden.cs:87-88` 在 switch 之前 return）。滑条本体保留默认淡入（`:44-46`）。
    const hdSlider = this.visibility.hidden && !this.visibility.onlyFadeApproachCircles
    const bodyAlpha = hdSlider
      ? osuHdSliderBodyAlpha(trackTimeMs, s.startTime, s.preemptMs, s.fadeInMs, s.endTime)
      : trackTimeMs < s.startTime
        ? fadeInProgress
        : trackTimeMs > s.endTime
          ? 1 - fadeOutProgress
          : 1
    visual.lastBodyAlpha = bodyAlpha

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
    const tickAlphas = visual.lastTickAlphas
    tickAlphas.length = 0
    for (const n of s.nested) {
      if (n.judged) continue
      if (n.kind === 'tail') continue // 尾走独立的 tail 渲染分支（见下方），不进 tick 矢量圈循环
      // 22h-2：HD 下 tick 走自己的曲线（进场 × 淡出，用 tick 自己的 `TimePreempt`，`osuHdTick.ts`）；repeat 的圆片与滑条头同一条曲线。
      // 非 HD 与此前一致（`bodyAlpha`）。
      let ringAlpha = bodyAlpha
      if (hdSlider) {
        if (n.kind === 'tick') {
          const tickPreempt = osuSliderTickPreemptMs(n.time, s.startTime, s.spanDuration, s.spanCount, s.preemptMs)
          ringAlpha = osuHdTickAlpha(trackTimeMs, n.time, tickPreempt) * osuSliderTickEntranceAlpha(trackTimeMs, n.time, tickPreempt)
        } else {
          ringAlpha = osuHdCircleAlpha(trackTimeMs, s.startTime, s.preemptMs)
        }
      }
      tickAlphas.push(ringAlpha)
      const p = transform.toCanvas(n.x, n.y)
      const r = TICK_RADIUS_CANVAS_BASE * transform.scale * (s.radius / 32) // 半径随 CS 粗略缩放，非官方精确公式
      visual.ticks.circle(p.x, p.y, r).stroke({ width: Math.max(1, r / 4), color: 0xffffff, alpha: ringAlpha })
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
      // 22h-2：HD 下尾与滑条头同一条曲线（`OsuModHidden.cs:148-151`）；非 HD 恒 1（此前从不写 alpha）。
      const tailAlpha = hdSlider ? osuHdCircleAlpha(trackTimeMs, s.startTime, s.preemptMs) : 1
      visual.tail.alpha = tailAlpha
      visual.tailOverlay.alpha = tailAlpha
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
    // 21e 1b-A2：滑条的逐物件容器（只在这里新建一次，回池不销毁）。叶子的绘制顺序与改前一致：
    //   改前：物件层 [ body@0, …其它物件…, ticks, tail, tailOverlay, ball, follow, arrow ]（后六个一次 `addChild` 连续追加）。
    //   改后：物件层 [ bodyContainer(body)@0, …其它物件…, partsContainer(ticks, tail, tailOverlay, ball, follow, arrow) ]。
    // 每个容器占的正是原来那一段连续叶子的位置、里面顺序不变，容器本身 alpha 1、无滤镜、无混合模式，不改变任何绘制结果。
    const bodyContainer = new Container()
    const partsContainer = new Container()
    bodyContainer.label = 'osu-slider-body'
    partsContainer.label = 'osu-slider-parts'
    bodyContainer.addChild(body) // 主体恒排在最底层（物件层内的最底），不挡命中圈/球
    partsContainer.addChild(ticks, tail, tailOverlay, ball, follow, arrow) // 尾排在球/跟随圈/箭头之下，跟命中圈层序一致
    this.objectsLayer.addChildAt(bodyContainer, 0)
    this.objectsLayer.addChild(partsContainer)
    return { bodyContainer, partsContainer, body, ticks, ball, follow, arrow, tail, tailOverlay, lastBodyAlpha: 1, lastTickAlphas: [] }
  }

  private releaseSlider(visual: SliderVisual): void {
    visual.body.clear()
    visual.ticks.clear()
    visual.ball.visible = false
    visual.follow.visible = false
    visual.arrow.visible = false
    visual.tail.visible = false
    visual.tailOverlay.visible = false
    visual.tail.alpha = 1
    visual.tailOverlay.alpha = 1
    visual.lastBodyAlpha = 1
    visual.lastTickAlphas.length = 0
    // 21e 1b-A2：失败掉落写在逐物件容器上，回池时复原成恒等；不清纹理、几何引用（回池不等于销毁）。
    resetFailDropTarget(visual.bodyContainer)
    resetFailDropTarget(visual.partsContainer)
    this.sliderFreePool.push(visual)
  }

  // -----------------------------------------------------------------------------------------
  // 转盘
  // -----------------------------------------------------------------------------------------

  private renderSpinners(spinners: readonly OsuSpinnerState[], trackTimeMs: number, transform: PlayfieldTransform): void {
    const stillVisible = this.stillVisibleSpinners
    stillVisible.clear()
    const hdSpinner = this.visibility.hidden && !this.visibility.onlyFadeApproachCircles

    for (const s of spinners) {
      const appearAt = s.startTime - s.preemptMs
      // 22h-2：HD 下转盘淡出 0.3P（`OsuModHidden.cs:179-180`），可能长于默认的 200 ms，可见窗口随之延长。
      const disappearAt = s.endTime + (hdSpinner ? Math.max(FADE_OUT_MS, OSU_HD_FADE_OUT_MULTIPLIER * s.preemptMs) : FADE_OUT_MS)
      if (trackTimeMs < appearAt || trackTimeMs > disappearAt) continue
      stillVisible.add(s.index)

      let visual = this.spinnerAssigned.get(s.index)
      if (!visual) {
        visual = this.acquireSpinner()
        this.spinnerAssigned.set(s.index, visual)
        visual.disc.tint = rgbToPixiTint(currentSkin.getComboColour(s.comboIndex))
      }

      this.updateSpinnerVisual(visual, s, trackTimeMs, transform, hdSpinner)
      if (this.failBook.active) this.applySpinnerFailDrop(visual, s, trackTimeMs, transform)
    }

    for (const [index, visual] of this.spinnerAssigned) {
      if (stillVisible.has(index)) continue
      this.spinnerAssigned.delete(index)
      this.releaseSpinner(visual)
    }
  }

  private updateSpinnerVisual(visual: SpinnerVisual, s: OsuSpinnerState, trackTimeMs: number, transform: PlayfieldTransform, hdSpinner: boolean): void {
    const pos = transform.toCanvas(s.x, s.y)
    const fadeInProgress = clamp01((trackTimeMs - (s.startTime - s.preemptMs)) / Math.max(1, s.preemptMs))
    const fadeOutProgress = clamp01((trackTimeMs - s.endTime) / FADE_OUT_MS)
    const alpha =
      trackTimeMs < s.startTime
        ? fadeInProgress
        : trackTimeMs > s.endTime
          ? hdSpinner
            ? osuHdSpinnerAlpha(trackTimeMs, s.endTime, s.preemptMs)
            : 1 - fadeOutProgress
          : 1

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
    // 21e 1b-A2：转盘的逐物件容器（只在这里新建一次，回池不销毁）；占原来 `addChild(glow, disc, ring)` 那一段连续叶子的位置，里面顺序不变。
    const container = new Container()
    container.label = 'osu-spinner'
    container.addChild(glow, disc, ring)
    this.objectsLayer.addChild(container)
    return { container, disc, ring, glow }
  }

  private releaseSpinner(visual: SpinnerVisual): void {
    visual.disc.visible = false
    visual.ring.visible = false
    visual.glow.visible = false
    resetFailDropTarget(visual.container) // 21e 1b-A2：同 `releaseSlider`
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
    if (visual.glyphRow) {
      // 39e：皮肤字形整体乘 0.8（`OsuLegacySkinTransformer.cs:259`，stable 对命中圈字体一律乘 0.8），再乘圈身缩放（父层的 CS 缩放 = 半径 / OBJECT_RADIUS）与画布缩放；
      // 字形行自己只给局部尺寸（单字上限 320 在装字形表时已裁，乘 0.8 后 256 = 2 倍圈直径）。
      visual.glyphRow.container.scale.set(HITCIRCLE_TEXT_SCALE * (c.radius / OBJECT_RADIUS) * transform.scale)
      visual.number.visible = false
    }

    // 22h-2：HD。圆圈（含滑条头）的 alpha 已含 0.4P 淡入（`osuHdCircleAlpha`）；`only_fade_approach_circles` 时只保留淡入、不淡出
    // （`OsuModHidden.cs:87-88`，淡入时长仍被改成 0.4P，`:45-46`）。首个物件（第一个非转盘物件，`circles[0]`，滑条时就是它的头）在
    // 「增强可见」下保留 approach circle、只淡出圆片本身（`:73,111-115`）。非 HD 完全走原有路径。
    const hd = this.visibility.hidden
    const increasedVisibility = hd && this.visibility.increaseFirstObjectVisibility && c.index === 0
    const hdFadeInMs = OSU_HD_FADE_IN_MULTIPLIER * c.preemptMs
    const hdBodyAlpha = !hd
      ? 1
      : this.visibility.onlyFadeApproachCircles
        ? clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, hdFadeInMs))
        : osuHdCircleAlpha(trackTimeMs, c.time, c.preemptMs)

    if (!c.judged) {
      const fadeInMs = hd ? hdFadeInMs : c.fadeInMs
      const fadeInProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.fadeInMs))
      const approachProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.preemptMs))
      const bodyAlpha = hd ? hdBodyAlpha : fadeInProgress

      visual.body.alpha = bodyAlpha
      visual.overlay.alpha = bodyAlpha
      visual.number.alpha = bodyAlpha
      if (visual.glyphRow) visual.glyphRow.container.alpha = bodyAlpha

      if (hd && osuHdHidesApproachCircle(increasedVisibility)) {
        visual.approach.visible = false
      } else {
        visual.approach.visible = true
        visual.approach.alpha = 0.9 * clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, Math.min(2 * fadeInMs, c.preemptMs)))
        const approachScale = 4 - 3 * approachProgress // 官方 ApproachCircle: Scale 4 → 1，线性
        visual.approach.width = visual.approach.height = diameterCanvasPx * approachScale
      }
    } else {
      // 判定已定型：approach circle 立即隐藏（官方 `ApproachCircle.Expire(true)`），
      // 本体按结果做一次短促的淡出反馈；miss 额外做一次轻微放大，与命中区分开。
      // 22h-2：HD 下本体 alpha = HD 曲线 × 判定淡出（嵌套 alpha 的结构类比；HD 曲线在 `S−0.3P` 已到 0，判定时刻通常已不可见）。
      visual.approach.visible = false
      const fadeOutProgress = clamp01((trackTimeMs - c.time) / FADE_OUT_MS)
      const isMiss = c.result === HitResult.Miss
      const judgedAlpha = (1 - fadeOutProgress) * hdBodyAlpha
      visual.body.alpha = judgedAlpha
      visual.overlay.alpha = judgedAlpha
      visual.number.alpha = judgedAlpha
      if (visual.glyphRow) visual.glyphRow.container.alpha = judgedAlpha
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
    const number = new Text({ text: '', style: { fill: 0xffffff, fontFamily: canvasFontFamily(), fontWeight: 'bold' } })
    for (const s of [approach, body, overlay, number]) {
      s.anchor.set(0.5)
    }
    container.addChild(approach, body, overlay, number)
    // 39e：皮肤字形行紧跟在内置数字之后（同一层级位置）；内置外观路径上不建它，圈容器的结构与 39e 之前逐字相同。
    let glyphRow: LegacyGlyphRow | null = null
    if (this.hitCircleFont) {
      glyphRow = new LegacyGlyphRow(this.hitCircleFont, false) // 命中圈数字不定宽（只有分数、准确率定宽，LegacySpriteText 的 FixedWidth 由调用方给）
      container.addChild(glyphRow.container)
    }
    this.objectsLayer.addChild(container)
    return { container, approach, body, overlay, number, glyphRow }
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
    if (visual.glyphRow) visual.glyphRow.container.alpha = 1
    // 21e 1b-A2：失败掉落写在这个容器上（pivot / position / rotation / scale），回池时复原成恒等；不清纹理、几何引用（回池不等于销毁）。
    // position 下一次 `acquire()` 之后由 `updateVisual` 重写，rotation / scale / pivot 只有这里和 `setFailDrop(null)` 会复原。
    resetFailDropTarget(visual.container)
    this.freePool.push(visual)
  }

  // -----------------------------------------------------------------------------------------
  // 21e 1b-A2：实况失败时的物件掉落与物件层淡出（官方 `FailAnimationContainer.cs:133`、`:194-229`，规则与出处见 `shared/failDrop.ts`）
  // -----------------------------------------------------------------------------------------
  //
  // 顶层物件 = 圆、滑条（含它的头圈、tick、尾、折返箭头、球，嵌套物件跟着父物件走，`:194-219`）、转盘。枢轴（旋转、缩放绕的点）：
  //   - 圆：圆心（`DrawableHitCircle.cs:56` `Origin = Anchor.Centre`）；
  //   - 滑条：滑条头（`DrawableSlider.cs:273-274` `OriginPosition = SliderBody.PathOffset`）。头圈在圆池里，用所属滑条的 θ 与起点，绕自己的中心转，
  //     头的中心就是枢轴，所以与滑条的两个容器同一个点；
  //   - 转盘：转盘中心（`DrawableSpinner.cs:86-87` `Origin = Anchor.Centre`，`:123` 位置是转盘位置）。
  // 下移 400 是父坐标系的单位，osu 的物件容器不滚动，照常生效（`FailAnimationContainer.cs:226`）；换算成画布像素乘 `PlayfieldTransform.scale`
  // （osu pixel → 画布像素的比例，渲染器与输入共用的那一份）。

  /**
   * 失败开始 / 返回键终态 / 复原。`state` 的含义见 `ModeRenderer.setFailDrop`。第一次传非 null 时，失败那一刻已在场的顶层物件各记一条（起点就是失败那一刻），
   * 之后才进场的物件在它第一次被渲染的那一帧记下起点。
   */
  setFailDrop(state: { failStartTrackMs: number; terminal: boolean } | null): void {
    if (state === null) {
      this.failBook.set(null)
      this.failPivots.clear()
      this.objectsLayer.alpha = 1
      // 在场物件的容器当场复原：圆的 position 还原成本帧圆心（不留一帧停在原点），滑条与转盘的容器回恒等。
      const circles = this.lastRuleset?.circleStates
      for (const [index, visual] of this.assigned) {
        resetFailDropTarget(visual.container)
        const c = circles?.[index]
        if (c) {
          const pos = this.transform.toCanvas(c.x, c.y)
          visual.container.position.set(pos.x, pos.y)
        }
      }
      for (const visual of this.sliderAssigned.values()) {
        resetFailDropTarget(visual.bodyContainer)
        resetFailDropTarget(visual.partsContainer)
      }
      for (const visual of this.spinnerAssigned.values()) resetFailDropTarget(visual.container)
      return
    }
    this.failBook.set(state, this.failBook.active ? undefined : this.presentFailKeys())
  }

  /** 失败开始那一刻已经在场（最近一次渲染里分配到视觉）的顶层物件的键。滑条头圈并入它所属滑条的键。 */
  private presentFailKeys(): string[] {
    const keys: string[] = []
    const circles = this.lastRuleset?.circleStates
    for (const index of this.assigned.keys()) {
      const c = circles?.[index]
      if (c) keys.push(c.sliderRef ? sliderFailKey(c.sliderRef.index) : circleFailKey(c.index))
    }
    for (const index of this.sliderAssigned.keys()) keys.push(sliderFailKey(index))
    for (const index of this.spinnerAssigned.keys()) keys.push(spinnerFailKey(index))
    return keys
  }

  private recordFailPivot(key: string, x: number, y: number): void {
    const pivot = this.failPivots.get(key)
    if (pivot) {
      pivot.x = x
      pivot.y = y
    } else {
      this.failPivots.set(key, { x, y })
    }
  }

  /** 圆（含滑条头圈）：容器本来就摆在圆心，pivot 保持 0，只改 position（加下移量）、rotation、scale。 */
  private applyCircleFailDrop(visual: CircleVisual, c: OsuCircleState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const slider = c.sliderRef
    const key = slider ? sliderFailKey(slider.index) : circleFailKey(c.index)
    const record = this.failBook.recordFor(key, trackTimeMs)
    const pose = failDropPose(this.failBook.progressOf(record, trackTimeMs), record.thetaDeg, FAIL_DROP_OFFSET_Y * transform.scale)
    // `updateVisual` 这一帧刚把容器放在圆心（未下移），先取出来再套。
    const centreX = visual.container.position.x
    const centreY = visual.container.position.y
    applyFailDropAtCentre(visual.container, centreX, centreY, pose)
    if (!slider) this.recordFailPivot(key, centreX, centreY) // 滑条头圈的枢轴由滑条自己记（同一个点）
  }

  /** 滑条：两个逐物件容器套同一组值，枢轴是滑条头在画布上的位置。 */
  private applySliderFailDrop(visual: SliderVisual, s: OsuSliderState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const key = sliderFailKey(s.index)
    const record = this.failBook.recordFor(key, trackTimeMs)
    const pose = failDropPose(this.failBook.progressOf(record, trackTimeMs), record.thetaDeg, FAIL_DROP_OFFSET_Y * transform.scale)
    const head = transform.toCanvas(s.head.x, s.head.y)
    applyFailDropAbout(visual.bodyContainer, head.x, head.y, pose)
    applyFailDropAbout(visual.partsContainer, head.x, head.y, pose)
    this.recordFailPivot(key, head.x, head.y)
  }

  /** 转盘：容器的 pivot 与 position 在转盘中心。 */
  private applySpinnerFailDrop(visual: SpinnerVisual, s: OsuSpinnerState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const key = spinnerFailKey(s.index)
    const record = this.failBook.recordFor(key, trackTimeMs)
    const pose = failDropPose(this.failBook.progressOf(record, trackTimeMs), record.thetaDeg, FAIL_DROP_OFFSET_Y * transform.scale)
    const centre = transform.toCanvas(s.x, s.y)
    applyFailDropAbout(visual.container, centre.x, centre.y, pose)
    this.recordFailPivot(key, centre.x, centre.y)
  }

  /** 测试钩子 `window.__owLegacyGlyphs()` 的读数（见 `skin/legacyGlyphHook.ts`）：每个在场的圈一条，读自真实的 Pixi 对象（字形行的精灵，或内置外观的 Text）。 */
  private legacyGlyphSnapshot(): LegacyGlyphSnapshot {
    const entries: LegacyGlyphReading[] = []
    for (const c of this.lastRuleset?.circleStates ?? []) {
      const v = this.assigned.get(c.index)
      if (!v) continue
      const key = String(c.index)
      if (v.glyphRow) {
        const r = v.glyphRow.read()
        entries.push({ mount: 'hitCircle', key, kind: 'glyphs', text: r.text, alpha: r.alpha, scale: r.scale, glyphs: r.glyphs, bounds: r.bounds })
      } else {
        // 内置外观的包围盒要让画布文字量一次字（`Text.getBounds()`），读数只要文字本身，不量。
        entries.push({ mount: 'hitCircle', key, kind: 'builtin', text: v.number.text, alpha: v.number.alpha, scale: v.number.scale.x, glyphs: [], bounds: null })
      }
    }
    return { mode: 'osu', entries }
  }

  /** 测试钩子 `window.__owFailObjects()` 的读数（见 `failDropHook.ts`）：每个有记录的顶层物件一条；Pixi 读数读真实容器，回池的物件只有记录。 */
  private failDropSnapshot(): FailDropSnapshot {
    const book = this.failBook
    const r = this.lastRuleset
    const objects: FailDropObjectReading[] = []
    for (const [key, record] of book.entries()) {
      const [kind, indexText] = key.split(':') as [string, string]
      const index = Number(indexText)
      let live = false
      const containers: FailDropContainerReading[] = []
      if (kind === 'circle') {
        const v = this.assigned.get(index)
        if (v) {
          live = true
          containers.push(readFailDropContainer('circle', v.container))
        }
      } else if (kind === 'slider') {
        const v = this.sliderAssigned.get(index)
        if (v) {
          live = true
          containers.push(readFailDropContainer('body', v.bodyContainer), readFailDropContainer('parts', v.partsContainer))
          const slider = r?.sliderStates[index]
          const head = slider ? this.assigned.get(slider.head.index) : undefined
          if (head) containers.push(readFailDropContainer('head', head.container))
        }
      } else {
        const v = this.spinnerAssigned.get(index)
        if (v) {
          live = true
          containers.push(readFailDropContainer('spinner', v.container))
        }
      }
      const pivot = this.failPivots.get(key)
      objects.push({
        key,
        kind,
        thetaDeg: record.thetaDeg,
        dropStartTrackMs: record.dropStartTrackMs,
        progress: book.progressOf(record, this.lastTrackTimeMs),
        pivot: pivot ? { x: pivot.x, y: pivot.y } : null,
        // osu 的物件容器不随滚动：枢轴锚定的位置就是枢轴本身。
        pivotFrozen: pivot ? { x: pivot.x, y: pivot.y } : null,
        live,
        containers,
        parts: [],
      })
    }
    return {
      mode: 'osu',
      trackTimeMs: this.lastTrackTimeMs,
      failStartTrackMs: book.failStartTrackMs,
      terminal: book.terminal,
      layerAlpha: this.objectsLayer.alpha,
      canvasScale: this.transform.scale,
      objects,
    }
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
      visual.glyphRow?.destroy() // 只销毁字形精灵，不销毁共享的字形纹理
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
      // 21e 1b-A2：孩子都已单独销毁（从容器上摘下），再销毁逐物件容器本身（先子后父）。
      visual.bodyContainer.destroy({ children: false })
      visual.partsContainer.destroy({ children: false })
    }

    for (const visual of this.spinnerAssigned.values()) this.releaseSpinner(visual)
    this.spinnerAssigned.clear()
    while (this.spinnerFreePool.length > 0) {
      const visual = this.spinnerFreePool.pop()!
      visual.disc.destroy()
      visual.ring.destroy()
      visual.glow.destroy()
      visual.container.destroy({ children: false })
    }

    // 22h-2：钩子成对卸载；FL 层先销毁；物件层此时已空（上面逐个销毁的子节点销毁时已从它摘下）。
    this.removeVisibilityHook()
    this.removeFailDropHook()
    this.removeLegacyGlyphHook()
    this.flField?.dispose()
    this.objectsLayer.destroy({ children: false })
  }

  /** 22h-2 测试钩子 `window.__owVisibility()` 的读数（见 `visibilityHook.ts`）：真实 Pixi 状态，调用时才分配。 */
  private visibilitySnapshot(): VisibilitySnapshot {
    const r = this.lastRuleset
    const objects: VisibilityObjectReading[] = []
    if (r) {
      const circles = r.circleStates
      for (const [index, v] of this.assigned) {
        const c = circles[index]
        if (!c) continue
        objects.push({
          kind: c.sliderRef ? 'sliderHead' : 'circle',
          index,
          time: c.time,
          alpha: v.body.alpha,
          visible: v.container.visible,
          x: v.container.position.x,
          y: v.container.position.y,
          approachVisible: v.approach.visible,
          approachAlpha: v.approach.alpha,
        })
      }
      const sliders = r.sliderStates
      for (const [index, v] of this.sliderAssigned) {
        const s = sliders[index]
        if (!s) continue
        const head = this.assigned.get(s.head.index)
        objects.push({
          kind: 'slider',
          index,
          time: s.startTime,
          alpha: v.lastBodyAlpha,
          visible: true,
          x: head ? head.container.position.x : 0,
          y: head ? head.container.position.y : 0,
          tickAlphas: [...v.lastTickAlphas],
        })
      }
      const spinners = r.spinnerStates
      for (const [index, v] of this.spinnerAssigned) {
        const s = spinners[index]
        if (!s) continue
        objects.push({ kind: 'spinner', index, time: s.startTime, alpha: v.disc.alpha, visible: v.disc.visible, x: v.disc.position.x, y: v.disc.position.y })
      }
    }
    return {
      mode: 'osu',
      trackTimeMs: this.lastTrackTimeMs,
      hidden: this.visibility.hidden,
      objects,
      flashlight: this.flField && this.flDriver ? { ...this.flField.snapshot(), targetSizeUnits: this.flDriver.target } : null,
      cover: null,
    }
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

/** 21e 1b-A2：顶层物件在失败掉落状态簿里的键。滑条头圈用所属滑条的键（嵌套物件跟着父物件走）。 */
function circleFailKey(index: number): string {
  return `circle:${index}`
}
function sliderFailKey(index: number): string {
  return `slider:${index}`
}
function spinnerFailKey(index: number): string {
  return `spinner:${index}`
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
