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

import { Container, Graphics, RenderLayer, Sprite, Text, Texture } from 'pixi.js'
import type { SmoothPathView } from '../../engine/smoothPathView.ts'
import { smoothPathSubPath } from '../../engine/smoothPath.ts'
import { sliderBodyHitFadeAlpha, sliderSnakeRangeInto, type SliderSnakeRange } from './osuSliderSnake.ts'
import type { SmoothShapes } from '../../engine/smoothShapesView.ts'
import { canvasFontFamily, loadCanvasTextFonts } from '../../design/canvasText.ts'
import { OsuRuleset, type OsuCircleState, type OsuInputEvent, type OsuSliderNestedState, type OsuSliderState, type OsuSpinnerState } from './OsuRuleset.ts'
import { getSkinTextureSync, getSkinTextureScale, skinTexturesFor, type OsuSkinTextures } from './skinTextureBridge.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import type { RgbColour } from '../../skin/types.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import { positionAtProgress } from '../../beatmap/sliderPath.ts'
import { createOsuPlayfieldTransform, type PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { OBJECT_RADIUS, preemptToFadeInMs } from '../../difficulty/difficultyRanges.ts'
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
import type { LegacyFontKit } from '../../skin/legacyFontKit.ts'
import { LegacyGlyphRow } from '../../skin/legacyGlyphRow.ts'
import { loadOwnedFontKit } from '../shared/ownedFontKit.ts'
import { installLegacyGlyphHook, type LegacyGlyphReading, type LegacyGlyphSnapshot } from '../../skin/legacyGlyphHook.ts'
import { osuSliderTickPreemptMs } from './osuHdTick.ts'
import {
  ARGON_CIRCLE_SIZE,
  SHAKE_DURATION_MS,
  SHAKE_MAGNITUDE_PX,
  argonBorderSizeAt,
  compileFollowCircle,
  followCircleInto,
  followCircleTimelineMatches,
  followPointStateAt,
  followPointsBetween,
  kiaiFlashAlphaAt,
  lerpColourViaLinearRgb,
  hitAnimationsOffFadeAlpha,
  missAlphaAt,
  shakeOffsetAt,
  spinnerRpmAlpha,
  spinnerRpmText,
  splitVerticalAlphaInto,
  writeArgonBorderColour,
  writeArgonHitCircle,
  multiplyRgb,
  osuDimTintAt,
  osuNestedDimStartMs,
  type FollowCircleEventKind,
  type FollowCircleStateOut,
  type FollowCircleTimeline,
  type FollowPoint,
  type FollowPointEnd,
  type FollowPointStart,
  type MutableArgonHitCircleState,
} from './osuFeedbackCurves.ts'
import { APPROACH_CIRCLE_CANVAS, ARGON_BORDER_BANK_COUNT, ARGON_BORDER_CANVAS, ARGON_GRADIENT_THICKNESS, ARGON_OUTER_GRADIENT_SIZE, argonBorderBankIndex, argonBorderBankName } from '../../skin/svg/osuTextures.ts'
import {
  OsuNodeFactory,
  installOsuFeedbackHook,
  installOsuFeedbackStatsHook,
  type OsuCircleReading,
  type OsuFeedbackSnapshot,
  type OsuFeedbackStatsSnapshot,
  type OsuFollowPointReading,
  type OsuSliderReading,
  type OsuSliderTickReading,
  type OsuSpinnerReading,
} from './osuFeedbackStats.ts'
import { OsuJudgementLayer, type OsuJudgementLayerOptions } from './osuJudgementLayer.ts'
import { accentOf } from './osuAccent.ts'
import { ArgonSpinnerView, readArgonSpinnerColoursFromTokens, type ArgonSpinnerColours } from './osuArgonSpinnerView.ts'
import { LegacySpinnerView, loadLegacySpinnerAssets, type LegacySpinnerAssets } from './osuLegacySpinnerView.ts'
import { LEGACY_FADE_OUT_MS, legacySpinnerKindOfSkin, windowToPlayfield } from './osuLegacySpinner.ts'
import {
  ARGON_BALL_FADE_OUT_MS,
  SLIDER_TICK_JUDGED_MS,
  argonBallAlphaAt,
  argonBallAngleDeg,
  argonBallArrowScaleAt,
  argonSliderPathColourAt,
  repeatArrowAngleRad,
  repeatArrowPoseInto,
  sliderEndCircleAppearMs,
  sliderTailPieceAlpha,
  sliderTickAppearMs,
  sliderTickPoseInto,
  type RepeatArrowPose,
  type RepeatArrowTimeline,
  type SliderTailPieceTimeline,
  type SliderTickPose,
} from './osuSliderParts.ts'
import { ARGON_ARROW_SLOTS, ArgonBallView, ArrowSlot } from './osuSliderPartsView.ts'
import { CURSOR_TEXTURE_NAMES, OsuCursorLayer, type OsuCursorLayerOptions, type OsuCursorSettings } from './osuCursorLayer.ts'
import { cursorParticleKiaiActive } from './osuCursorParticles.ts'
import { isBreakTimeFor } from '../../screens/localPlayingState.ts'
import { OsuReplayAnalysisLayer, type OsuReplayAnalysisSettings } from './replayAnalysisLayer.ts'
import type { AnalysisFrameSource } from './replayAnalysis.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { getSetting } from '../../settings/store.ts'
import type { RulesetInputEvent } from '../types.ts'
import {
  LEGACY_HIT_FADE_MS,
  compileLegacyFollowCircle,
  legacyAnimationFrameIndex,
  legacyFollowCircleTimelineMatches,
  legacyKiaiFlashAlphaAt,
  legacyKiaiFlashColour,
  legacySliderBallFrameLengthMs,
  writeLegacyHitCircle,
  type LegacyFollowCircleEventKind,
  type LegacyFollowCircleTimeline,
  type LegacyHitCircleState,
} from './osuLegacyFeedbackCurves.ts'
import { loadLegacyCursorSkin, type LegacyCursorSkins } from './osuLegacyCursor.ts'
import { loadLegacyFeedbackSkin, type LegacyFeedbackSkin } from './osuLegacySkin.ts'
import { legacySliderPathColourAt } from './osuLegacySliderBody.ts'

/** 判定结果消失后继续可见的时长（毫秒）——纯观感缓冲，不影响判定分辨率（判定早已由
 *  `OsuRuleset` 定型），只是给命中/miss 反馈一个不那么突兀的收尾。 */
const FADE_OUT_MS = 200

/** 17b S2b：滑条整体的淡出时长（`DrawableSlider.cs:351`、`:355` 的 `FadeOut(240)`，线性；也是 `missAlphaAt('sliderBody')` 的时长）。身体、tick、尾、折返都在它里面。 */
const SLIDER_FADE_OUT_MS = 240

/** 17f：内置转盘盘的结束动画时长（`ArgonSpinnerDisc.cs:253`、`:258` 的 320）。 */
const ARGON_SPINNER_END_MS = 320

/** 17b S2b：内置命中圈命中后整个圈的最长寿命（`ArgonMainCirclePiece.cs:166` `fade_out_time = 800`；`DrawableHitCircle.cs:200` 的 `Delay(800).FadeOut()` 与之对应）。 */
const ARGON_HIT_LIFETIME_MS = 800

/** 17b S2b：圆 miss 的淡出时长（`DrawableHitCircle.cs:220-222`；`missAlphaAt('circle')` 同值），可见窗口要延到这之后。 */
const CIRCLE_MISS_FADE_MS = 100

/** 326：approach circle 在物件开始时刻起的淡出时长（官方 `DrawableHitCircle.cs:195-201` 的 `ApproachCircle.FadeOut(50)`，在 `UpdateStartTimeStateTransforms` 里）。 */
const APPROACH_START_FADE_MS = 50

/** 17f：导入皮肤的滑条尾圆片命中后留在场上的时长（`DrawableSliderTail.cs:108-110` 的 `Delay(800).FadeOut()`）。 */
const SLIDER_TAIL_HIT_LIFETIME_MS = 800

/** 17b S2b：跟随圈在滑条结束之后还要走完的收尾（`ArgonFollowCircle.cs:81-87`：300 ms 缩回 1 并 150 ms 淡出）。 */
const FOLLOW_CIRCLE_END_MS = 300

/** 17b S2b：内置那一路用到的纹理名（`catalogue.ts`），`create()` 里全部预加载。 */
const ARGON_TEXTURE_NAMES: readonly string[] = [
  'argon-circle-outerfill',
  'argon-circle-outergradient',
  'argon-circle-inner',
  'argon-circle-kiai',
  'argon-circle-border',
  'argon-circle-borderfade',
  'argon-circle-flash',
  'argon-circle-flash-dim',
  'argon-followcircle',
  'argon-judgement-ring-small',
  'argon-judgement-ring-large',
  'argon-judgement-dot',
  // 17f：内置转盘（Argon）的填充圆与刻度。
  'argon-spinner-fill',
  'argon-spinner-tick',
  // 17f：内置滑条球与折返箭头。
  'argon-sliderball-fill',
  'argon-sliderball-border',
  'argon-sliderball-arrow',
  'argon-reversearrow-capsule',
  'argon-reversearrow-icon',
  'argon-reversearrow-edge',
]

/** 17b S2b-F1：边框与它的竖向 alpha 渐变层的厚度档纹理名（第 0 档即上面的原名；档的含义见 `osuTextures.ts`）。名字在模块加载时拼好，逐帧只按下标取，不拼字符串。 */
/** #123：Argon 边框精灵边长 / 环的外径（贴图画布 134 = 外径 128 + 两侧透明边，`osuTextures.ts` 的 `ARGON_BORDER_CANVAS`）。 */
const BORDER_SPRITE_RATIO = ARGON_BORDER_CANVAS / 128
const BORDER_BANK_NAMES: readonly string[] = Array.from({ length: ARGON_BORDER_BANK_COUNT }, (_, i) => argonBorderBankName('argon-circle-border', i))
const BORDER_FADE_BANK_NAMES: readonly string[] = Array.from({ length: ARGON_BORDER_BANK_COUNT }, (_, i) => argonBorderBankName('argon-circle-borderfade', i))

/** 17b S2b：`create()` 的可选第五个参数。节点单测注入判定色表的读法与环爆的随机源（单测里没有 DOM、也要可复现）；产品里不传。 */
export interface OsuFeedbackOptions {
  readonly judgement?: OsuJudgementLayerOptions
  /** 17c：光标层的墙钟与颜色读法（节点单测注入；产品里不传）。 */
  readonly cursor?: OsuCursorLayerOptions
}

/** 闪光图的画布边长（osu!px）：`argonCircleFlash`（设置「命中光效」开）的 218 = 2 × ceil(圆半径 32 + 发光半径 76.8)；`argonCircleFlashDim`（关）的 142 = 2 × ceil(32 + 38.4)。 */
const ARGON_FLASH_CANVAS = 218
const ARGON_FLASH_CANVAS_DIM = 142

function rgbToPixiTint(rgb: { r: number; g: number; b: number }): number {
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b
}

/** 22l：内置折返箭头的图标色 = 强调色 `Darken(4)`（`ArgonReverseArrow.cs:77`；`Darken(4)` 是各分量除以 5）。 */
function arrowIconTint(rgb: RgbColour): number {
  return (Math.round(rgb.r / 5) << 16) | (Math.round(rgb.g / 5) << 8) | Math.round(rgb.b / 5)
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
async function tryLoadOptionalTexture(textures: OsuSkinTextures, elementName: string): Promise<Texture | null> {
  try {
    return await textures.get(elementName)
  } catch {
    return null
  }
}

/** 渲染帧里同步取的皮肤纹理：开局（`create`）与游玩中换层（`prepareSkinSwap`）都先把它们全部解码好。 */
function requiredTextureNames(): string[] {
  return [
    'hitcircle',
    'hitcircleoverlay',
    'approachcircle',
    'sliderball',
    'sliderfollowcircle',
    'reversearrow',
    'followpoint',
    // 17b S2b：内置那一路（Argon）的分层纹理、跟随圈、判定的环与圆点。
    ...ARGON_TEXTURE_NAMES,
    // 17c：光标、拖尾、涟漪的内置纹理。
    ...CURSOR_TEXTURE_NAMES,
    // 17b S2b-F1：边框的厚度档（第 0 档已在上面）。
    ...BORDER_BANK_NAMES.slice(1),
    ...BORDER_FADE_BANK_NAMES.slice(1),
  ]
}

/** 按皮肤链装好的旧版部件与可选贴图（见 `loadOsuSkinParts`）。 */
export interface OsuSkinParts {
  readonly optionalTextures: Map<string, Texture | null>
  readonly hitCircleFont: LegacyFontKit | null
  readonly legacySpinner: LegacySpinnerAssets | null
  readonly legacy: LegacyFeedbackSkin
  readonly legacyCursor: LegacyCursorSkins
}

/** 按一份合成皮肤（开局是 `currentSkin`；48u 游玩中换层是目标开关下的快照）把渲染器的皮肤部件全部装好：必需纹理解码、可选贴图、命中圈数字字体、旧版转盘、旧版反馈部件、旧版光标。 导出只为单测（179：换皮肤后旧套纹理销毁）。 */
export async function loadOsuSkinParts(skin: ComposedSkin): Promise<OsuSkinParts> {
  const textures = skinTexturesFor(skin)
  await Promise.all(requiredTextureNames().map((name) => textures.get(name)))
  const optionalNames = ['sliderstartcircle', 'sliderstartcircleoverlay', 'sliderendcircle', 'sliderendcircleoverlay']
  const optionalTextures = new Map<string, Texture | null>()
  await Promise.all(
    optionalNames.map(async (name) => {
      optionalTextures.set(name, await tryLoadOptionalTexture(textures, name))
    }),
  )
  // 39e：皮肤带命中圈数字字体（`{HitCirclePrefix}-0` 存在，逐层判断的官方 HasFont）时装字形表；整套缺 `-0` 时为 null，画内置数字（已知偏离，见 `ComposedSkin.providesLegacyFont`）。
  // 179：字形纹理归这一套（`textures`），同一套里只解一次，随它退役。
  const hitCircleFont = await loadOwnedFontKit(textures, skin, 'hitCircle')
  // 39f：转盘按官方选新式 / 旧式（`OsuLegacySkinTransformer.cs:267-275`，逐层判 `spinner-background` / `spinner-top`）；两张都没有时画内置转盘。
  const spinnerStyle = legacySpinnerKindOfSkin(skin)
  const legacySpinner = spinnerStyle === null ? null : await loadLegacySpinnerAssets(spinnerStyle, skin)
  // 39m：旧版判定贴图、跟随点帧、跟随圈帧、`Version`（逐层取第一个答的，没带的部件为空，画内置外观）。
  const legacy = await loadLegacyFeedbackSkin(skin)
  // 39g：旧版光标、拖尾（`cursor` / `cursormiddle` / `cursortrail`）与 `CursorExpand` / `CursorRotate` / `CursorCentre` / `CursorTrailRotate`。
  const legacyCursor = await loadLegacyCursorSkin(skin)
  return { optionalTextures, hitCircleFont, legacySpinner, legacy, legacyCursor }
}

/** 圆（含滑条头）的两种可视对象：`legacy` = 导入皮肤那一路（`hitcircle` 贴图存在于导入皮肤里，行为同 17b 之前）；`argon` = 内置那一路（17b S2b，Argon 分层）。
 *  判法同 39d：`getSkinTextureScale('hitcircle') === undefined` 即内置。两种各有自己的池，取出时按当时的皮肤选。 */
interface CircleVisualBase {
  readonly container: Container
  /** 17b S2a 摇晃：approach 与圈体放在这一层里，摇晃只改它的 `position.x`（物件容器的位置留给失败掉落）。 */
  readonly shakeBox: Container
  readonly approach: Sprite
  /** 内置外观的命中圈数字（画布文字）。皮肤带命中圈数字字体时不显示（`glyphRow` 接管）。 */
  readonly number: Text
  /** 39e：皮肤自带的命中圈数字字形行；只在皮肤带命中圈数字字体时有（`create()` 里按皮肤链判定一次），内置外观路径上整个渲染器都没有它。 */
  readonly glyphRow: LegacyGlyphRow | null
}

interface LegacyCircleVisual extends CircleVisualBase {
  readonly kind: 'legacy'
  readonly body: Sprite
  readonly overlay: Sprite
  /** 39m：kiai 闪（`LegacyKiaiFlashingDrawable.FlashingDrawable`）：圆图的加色副本，画在 overlay 与数字之上（`LegacyMainCirclePiece.cs:104` 的代理排在 `OverlayLayer` 之后）。 */
  readonly flash: Sprite
  /** #123：这个圈的强调色与 kiai 闪的颜色（0xRRGGBB，取出时写一次）。圆体、闪光的 tint 每帧 = 它 × 压暗（`applyDim`），所以原色存在这里。 */
  accent: number
  flashColour: number
}

/** 17b S2b：内置命中圈，层序照 `ArgonMainCirclePiece.cs:62-111`（官方源码的顺序：kiai、数字、闪光、边框；外填充、外渐变、内层在更下）。
 *  `piece` 是官方 `ArgonMainCirclePiece` 本身（approach 是它的兄弟，不在里面）：命中后整个圈的淡出（`:219`、`:228` 的 `this.FadeOut`）写在 `piece.alpha` 上，
 *  乘上物件自己的淡入、HD、miss 淡出。各层自己的透明度在各层的 `alpha` 上。 */
interface ArgonCircleVisual extends CircleVisualBase {
  readonly kind: 'argon'
  readonly piece: Container
  readonly outerFill: Sprite
  readonly outerGradient: Sprite
  readonly inner: Sprite
  readonly kiai: Sprite
  readonly flash: Sprite
  /** 边框的两层同色精灵（命中后边框是竖向 alpha 渐变，一张精灵画不出来，见 `splitVerticalAlpha`）。 */
  readonly border: Sprite
  readonly borderFade: Sprite
  /** 这个圈的强调色（0xRRGGBB，取出时按连击色写一次；外渐变与边框的 tint 每帧由它算）。 */
  accent: number
  /** 69：设置「命中光效」在这个圈**命中那一刻**的值（官方 `ArgonMainCirclePiece.updateStateTransforms` 在 Hit 状态里读一次，`:214`）；没命中（或回池）时为 `null`，下一次命中重读。 */
  hitLighting: boolean | null
}

type CircleVisual = LegacyCircleVisual | ArgonCircleVisual

/** 滑条主体/tick 用各自独立的 `Graphics`（默认构造 = 拥有自己的 `GraphicsContext`）——
 *  17 号票正文点名的两个雷（先指空几何再销毁 / 共享程序被参数化销毁带崩别的滑条）都属于
 *  "多个可视对象共享一份底层资源、销毁时刀口没切干净"这一类；Pixi v8 的 `Graphics.destroy()`
 *  不传参数时只销毁**自己独占**的 context（`_ownedContext`），共享 context 才需要显式
 *  `{context:true}` 才会被连坐销毁——只要这里"每个滑条各自 `new Graphics()`、永不共享
 *  `GraphicsContext`、销毁时永远不传参数"，这类资源模型上就不存在被销毁指令误伤的另一个实例，
 *  是"从根上没有这个陷阱"的选择（17 号票正文建议的方向），不需要复刻归档那套"先置空后销毁"的
 *  特殊顺序。 */
interface SliderVisual {
  /** 21e 1b-A2：组内最底的容器：主体 `body`，以及尾、tick、折返（在 `bodyShake` / `partsShake` 两个内层里）。逐物件的容器，失败掉落时整条滑条绕滑条头转（`FailAnimationContainer.cs:221-229`）。池化复用，回池不销毁。
   *  326：`zIndex` 在分配处按滑条的谱面顺序写（`objectLayerZ`），整条滑条按开始时刻排。 */
  readonly bodyContainer: Container
  /** 21e 1b-A2：组内最上的容器：滑条球与跟随圈，与 `bodyContainer` 同一个枢轴、同一组姿态。在 `partsShake` 外面（官方 `Ball` 在 `shakeContainer` 外，`DrawableSlider.cs:103-122`），所以头被挡回时它们不摇。 */
  readonly partsContainer: Container
  /** 17b S2a 摇晃：主体所在的内层容器（只改 `position.x`）。 */
  readonly bodyShake: Container
  /** 17b S2a 摇晃：身体之外的、会摇的部件（ticks、tail、tailOverlay、arrow、missArrow）所在的内层容器（同一个位移，见 `updateSliderVisual`）。 */
  readonly partsShake: Container
  /** 173：滑条体是官方的平滑路径（`engine/smoothPathView.ts`）：路径画进离屏、按路径纹理着色、整体乘 `bodyAlpha`（官方整块体画成一张图再整体乘 alpha，17f）。
   *  坐标是 osu!px，`body.root` 按画布比例缩放。边缘平滑来自路径纹理最外 2% 的 alpha 渐变，不靠 MSAA。 */
  readonly body: SmoothPathView
  /** 173：tick 圈画成带抗锯齿的环（`engine/smoothShapesView.ts`；官方 `ArgonSliderScorePoint` 是带边框的 `CircularContainer`，遮罩着色器抹边）。 */
  readonly ticks: SmoothShapes
  /** 导入皮肤的滑条球（一张精灵）。内置外观画 `ballArgon`。 */
  readonly ball: Sprite
  /** 17f：内置滑条球（Argon：填充、方向箭头、边框）；与 `ball` 同在部件容器里，每帧按皮肤切显隐。 */
  readonly ballArgon: ArgonBallView
  /** 17f：上一次的球朝向（度）；两点距离太近时保持它（`DrawableSliderBall.cs:71-72`）。 */
  ballAngleDeg: number
  readonly follow: Sprite
  /** 17f：折返箭头的槽（每个折返物件一个，按序号取模分槽；`ARGON_ARROW_SLOTS` 个）。17b 的「未判定 / miss 各一个」换成逐折返各占一槽，判定后的淡出在槽里走完。 */
  readonly arrows: readonly ArrowSlot[]
  readonly tail: Sprite
  readonly tailOverlay: Sprite
  /** 39m：尾圆片的 kiai 闪（同命中圈，`LegacyMainCirclePiece("sliderendcircle", false)` 也是 `LegacyKiaiFlashingDrawable`）；与本帧写进尾圆片的命中后缩放（未命中 1，给测试钩子读）。 */
  readonly tailFlash: Sprite
  tailScale: number
  /** #123：本帧尾自己的颜色（0xRRGGBB，乘压暗之前；测试钩子 `tailTint` 读这个）。尾不显示时是上一次的值。 */
  tailColour: number
  /** 22h-2：本帧写进主体描边的 alpha（`Graphics` 的描边 alpha 不是 `body.alpha`，测试钩子读这个）。 */
  lastBodyAlpha: number
  /** 22l：本帧写进主体的强调色 0xRRGGBB（描边颜色在 `Graphics` 里读不回来，测试钩子读这个）。旧版滑条体是 `SliderTrackOverride ?? 连击色`。 */
  lastBodyTint: number
  /** 39g：本帧写进旧版滑条体的边框色（`SliderBorder`）；内置外观没有，保持缺省白。 */
  lastBodyBorderTint: number
  /** 325：本帧滑条身画的路径进度段（读数用；身体不画时是上一次的值）。 */
  snakeStart: number
  snakeEnd: number
  /** 173 / 325：上一次建的路径几何的键（蛇形的可见段 [pathStart, pathEnd]，路径进度；半径，osu!px）；变了才重建。`pathStart` 为 −1 表示没有（或要重建）。 */
  pathStart: number
  pathEnd: number
  pathRadius: number
  /** 173：上一次建的路径纹理的键（外观 0 内置 / 1 旧版 / −1 没建、边框色、主体色、半径）；变了才重建。 */
  pathColourKind: number
  pathColourBorder: number
  pathColourAccent: number
  pathColourRadius: number
  /** 22h-2：本帧写进 tick 描边的各 alpha（原地复用，每帧 `length = 0` 重填，不分配新数组）。 */
  readonly lastTickAlphas: number[]
  /** 17f：本帧每个 tick 圈的读数（对象只增不减，`tickReadCount` 为本帧有效个数；测试钩子读）。 */
  readonly tickReads: OsuSliderTickReading[]
  tickReadCount: number
  /** 17b S2b：跟随圈事件的复用缓冲（对象只增不减，视图数组每帧 `length = 0` 重填）。 */
  readonly followEventStore: MutableFollowEvent[]
  readonly followEvents: MutableFollowEvent[]
  /** 17b S2b-F1：跟随圈的编译结果与逐帧读数的复用输出。时间线只由事件列表（种类、时刻，按顺序）决定，所以回池后留着也不会读错：下一个滑条的事件列表和它逐项相同就直接用（比如同一张谱面重玩），不同就重编。 */
  followTimeline: FollowCircleTimeline | null
  readonly followOut: FollowCircleStateOut
  /** 39m：旧版跟随圈的事件缓冲与编译结果（同上，复用对象；旧版有 `break` 与按下的剩余时间，所以与 Argon 的分开）。 */
  readonly legacyFollowEventStore: MutableLegacyFollowEvent[]
  readonly legacyFollowEvents: MutableLegacyFollowEvent[]
  legacyFollowTimeline: LegacyFollowCircleTimeline | null
}

interface MutableFollowEvent {
  kind: FollowCircleEventKind
  timeMs: number
}

interface MutableLegacyFollowEvent {
  kind: LegacyFollowCircleEventKind
  timeMs: number
  remainingMs: number
}

interface SpinnerVisual {
  /** 21e 1b-A2：逐物件的容器，失败掉落时绕转盘中心转。17b S2a：RPM 读数的两段文字也在这里，排在最上面。
   *  17f：内置外观（没导入皮肤的转盘）画 `argon`（盘、环弧、进度弧、刻度、中心环、bonus 读数）。
   *  39f：导入皮肤带 `spinner-top` / `spinner-background` 时画 `legacy`（官方新式 / 旧式转盘，含 bonus 与 SPM 读数），此时 `argon` 与 RPM 读数隐藏；
   *  两张都没有时 `legacy` 为 null（整个渲染器的皮肤是固定的，`create()` 里判一次）。 */
  readonly container: Container
  readonly argon: ArgonSpinnerView
  readonly legacy: LegacySpinnerView | null
  /** 这一帧写给整个转盘的透明度（出现 / 结束淡入淡出），钩子读数用。 */
  lastAlpha: number
  /** 17b S2a：RPM 数字（Argon `spmCounter`，28 SemiBold，顶端居中，中心下方 60）。 */
  readonly rpmNumber: Text
  /** 17b S2a：「SPINS PER MINUTE」（Argon，16 SemiBold，在数字下方 30）。 */
  readonly rpmLabel: Text
}

/** 官方没有专门的 tick 贴图（`OsuSkinComponents.SliderScorePoint` 默认皮肤是一个矢量圆环，
 *  见 `DrawableSliderTick.load()`），这里同样用矢量画（`Graphics` 画圆环）而不是新增一张纹理——
 *  不额外扩 `src/skin/` 的纹理总表（本票不拥有 `src/skin/`）。 */
const TICK_RADIUS_CANVAS_BASE = 8 // 官方 DEFAULT_TICK_SIZE=16 直径，这里取半径 8，按画布缩放绘制。

/** 17f：内置 tick（`ArgonSliderScorePoint.cs:19-32`）：外径 12、边框 3（画在内侧），单位是物件 osu!px（随 `HitObject.Scale`）。 */
const ARGON_TICK_SIZE = 12
const ARGON_TICK_BORDER = 3

/** 17b S2a 内置跟随点（Argon）的显示尺寸，osu 单位：两个 8 的箭头，第二个在 X = 4，`AutoSizeAxes` 的包围盒 12 × 8（`ArgonFollowPoint.cs:13-38`）。 */
const ARGON_FOLLOW_POINT_WIDTH_OSU = 12
const ARGON_FOLLOW_POINT_HEIGHT_OSU = 8

/** 命中圈皮肤字形的整体缩放：stable 对命中圈字体一律乘 0.8（`OsuLegacySkinTransformer.cs:259` `hitcircle_text_scale`）。单字显示上限 320 = 256 / 0.8 见 `legacyFontMaxDisplaySize`。 */
const HITCIRCLE_TEXT_SCALE = 0.8

export class OsuPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  /** 17b S2a：所有 Pixi 节点经这一个工厂建（按种类计数，供 `__owOsuFeedbackStats` 钩子与节点单测用）。 */
  private readonly nodes = new OsuNodeFactory()
  /** 17c：光标层（游玩区边框、光标、拖尾、涟漪）。边框在舞台最底，光标容器在判定层与 FL 之间。48u：游玩中换层时整个重建（`applySkinParts`）。 */
  private cursorLayer: OsuCursorLayer
  /** 判定层与光标层的构造选项（单测注入），48u 换层重建两层时沿用。 */
  private readonly feedback: OsuFeedbackOptions | undefined
  /** 17c：光标层每帧读的设置，复用同一个对象（`render()` 开头改写）。 */
  private readonly cursorSettings: OsuCursorSettings = { trail: true, ripple: false, borderStyle: 'none', cursorSize: 1, autoCursorSize: false }
  /** 25d：回放分析叠层。只有观看（回放 / autoplay）时 `setReplayAnalysis()` 才建它；实况里恒为 null，叠层的节点与钩子都不存在。 */
  private replayAnalysis: OsuReplayAnalysisLayer | null = null
  /** 25d：叠层每帧读的设置，复用同一个对象（`render()` 里改写）。 */
  private readonly replayAnalysisSettings: OsuReplayAnalysisSettings = { clickMarkers: false, frameMarkers: false, cursorPath: false, displayLengthMs: 800 }
  /** 17c D362：滑条 snaking 开关，`render()` 开头从设置读一次。 */
  private snakeIn = true
  private snakeOut = true
  /** 设置「打击动画」本帧的值（#10 A4）；关时圆圈 / 滑条尾被打后 60 ms 淡出。 */
  private hitAnimations = true
  /** 325：蛇形的可见段（路径进度），每帧由 `snakeRangeInto` 写入；滑条体用它切子路径。 */
  private readonly snakeRange: SliderSnakeRange = { start: 0, end: 1 }
  /** 325：折返箭头在命中时刻的蛇形段（命中之后不再跟着蛇形走，官方 `DrawableSliderRepeat.UpdateSnakingPosition` 的 `IsHit` 分支）。 */
  private readonly snakeArrowRange: SliderSnakeRange = { start: 0, end: 1 }
  /** 325：蛇形子路径的复用缓冲：身体的 `setPath` 拷走之后，同一滑条的折返箭头还要读它（端点与朝向）。 */
  private readonly snakeBodyPoints: { x: number; y: number }[] = []
  /** 325：折返箭头在命中时刻的子路径（与 `snakeBodyPoints` 分开，免得互相覆盖）。 */
  private readonly snakeArrowPoints: { x: number; y: number }[] = []
  /** 330：转盘层，在边框之上、跟随点层之下（官方 `OsuPlayfield.cs:60-74` 的 `spinnerProxies`）。转盘的逐物件容器挂在这一层，不在物件层里；
   *  失败淡出照物件层走（`render` 与 `setFailDrop(null)` 里同步 alpha）。 */
  private readonly spinnerLayer: Container
  /** 17b S2a：跟随点层，在物件层之下（官方 `OsuPlayfield.cs:69` 的层序：`FollowPoints` 在 `HitObjectContainer` 前面）。 */
  private readonly followLayer: Container
  /** 17b S2b：判定层的两个容器。官方层序（`OsuPlayfield.cs:60-74`）：`FollowPoints`、`judgementLayer`、`HitObjectContainer`、`judgementAboveHitObjectLayer`、`approachCircles`；
   *  Argon 判定的环爆在 `judgementLayer`（物件层之下），文字与圆点代理到 `judgementAboveHitObjectLayer`（物件层之上）。 */
  private readonly judgementBelow: Container
  private readonly judgementAbove: Container
  private judgement: OsuJudgementLayer
  /** 22h-2：池化的圆与滑条挂在这一层，FL 层是它的兄弟、在其上（裁定第 8 条）。转盘在 `spinnerLayer`（330）。 */
  private readonly objectsLayer: Container
  /** 326：approach circle 的单独一层（官方 `OsuPlayfield.cs:60-74` 的 `approachCircles` 代理层，在物件层与判定层之上）。
   *  圆里的 approach 只在这一层画（官方 `Drawable.CreateProxy` 让原件不再渲染，`osu.Framework/Graphics/Drawable.cs:1557-1561`）；
   *  位置、缩放、摇晃、失败掉落仍经圆的逻辑父链（`RenderLayer` 只改绘制顺序，不改变换）。 */
  private readonly approachLayer: RenderLayer
  /** 326：approach 层的排序键（谱面顺序，后出现的在上），`approachLayer` 的 `sortFunction` 读它。
   *  不用 zIndex：给 approach 设 zIndex 会让它的父容器（圆的 `shakeBox`）变成可排序（Pixi 的 `Container.zIndex` setter 设 `parent.sortableChildren`），
   *  `shakeBox` 的子节点顺序就被改了（闪光要在最后，`39m` 断言）。 */
  private readonly approachOrder = new WeakMap<Container, number>()
  /** 39d 修复轮 3：滑条头/尾的可选纹理，`create()` 里预加载一次，渲染帧内同步读，判空。48u：游玩中换层时整份替换。 */
  private optionalTextures: Map<string, Texture | null>
  /** 39e：皮肤自带的命中圈数字字体（`create()` 里装一次）；没有哪一层提供时为 null，画内置数字。 */
  private hitCircleFont: LegacyFontKit | null
  /** 圆的池：导入皮肤那一路（legacy）与内置那一路（argon）各一个，取出时按当时的皮肤选。 */
  private readonly freePool: LegacyCircleVisual[] = []
  private readonly argonFreePool: ArgonCircleVisual[] = []
  private readonly assigned = new Map<number, CircleVisual>() // circle.index -> visual（含滑条头）
  /** 17b S2b：本帧的 kiai 闪光 alpha（`render()` 开头算一次，所有内置圈共用；官方 `KiaiFlash` 是每个圈各一个，但它们读同一条时间线）。 */
  private frameKiaiAlpha = 0
  /** 39m：本帧旧版 kiai 闪的 alpha（`LegacyKiaiFlashingDrawable`：拍点瞬时 0.3，OutSine 淡出；所有旧版圈共用）。 */
  private frameLegacyKiaiAlpha = 0
  /**
   * #123：本帧 approach 精灵边长 / (命中圈直径 × approach 缩放)。内置贴图画在 `APPROACH_CIRCLE_CANVAS`（138）单位的画布里、1 单位 = 命中圈直径 / 128，
   * 环的内缘半径 64（`osuTextures.ts`），所以比值 = 138 / 128：approach 缩放收到 1 时环的内缘正好落在命中圈外缘（官方 `DefaultApproachCircle.cs:24-26` 的目的）。
   * 导入皮肤的 approachcircle 为 1（不动）。
   */
  private frameApproachCanvasRatio = 1
  /** 39m：导入皮肤解出来的旧版反馈部件（判定贴图、跟随点帧、跟随圈帧、`Version`）；构造时装一次，没有导入皮肤时为空。48u：游玩中换层时整份替换。 */
  private legacy: LegacyFeedbackSkin
  /** 39m：旧版命中圈命中后各层状态的逐帧复用输出。 */
  private readonly legacyHit: LegacyHitCircleState = { bodyAlpha: 1, bodyScale: 1, numberAlpha: 1, numberScale: 1 }
  /** 17b S2b-F1：命中圈各层状态与边框颜色的逐帧复用输出（`write*` 写进去，不建新对象）。 */
  private readonly hitState: MutableArgonHitCircleState = {
    numberAlpha: 1,
    fillAlpha: 1,
    borderSizeRatio: 1,
    kiaiSizeRatio: 1,
    kiaiAlpha: 1,
    outerGradientSizeRatio: 1,
    outerGradientWhite: 0,
    outerGradientAlpha: 1,
    flashAlpha: 0,
    wholeAlpha: 1,
  }
  private readonly borderColour = { colourMix: 0, topAlpha: 1, bottomAlpha: 1 }
  private readonly borderSplit = { flat: 1, gradient: 0 }
  /** 17b S2b-F1：跟随圈时间线累计编译次数（`__owOsuFeedbackStats().followCircleBuilds`）：只在事件列表变了时加一。 */
  private followCircleBuilds = 0

  /** 17f：滑条逐帧的复用输出 / 输入（tick 的姿态、折返箭头的时间线与姿态、尾圆片的时间线），不在逐帧路径上建对象。 */
  private readonly tickPose: SliderTickPose = { alpha: 0, scale: 1 }
  private readonly arrowPose: RepeatArrowPose = { alpha: 0, scale: 1, mainScale: 1, edgeX: 0 }
  private readonly arrowTimeline: RepeatArrowTimeline = { appearMs: 0, repeatIndex: 0, spanDurationMs: 0, sliderPreemptMs: 0, snakingIn: false, judgedAtMs: null, hit: false }
  private readonly tailTimeline: SliderTailPieceTimeline = { appearMs: 0, fadeInMs: 0, delayMs: 0, judgedAtMs: null, hit: false, hitAnimations: true }

  private readonly sliderFreePool: SliderVisual[] = []
  private readonly sliderAssigned = new Map<number, SliderVisual>() // slider.index -> visual

  private readonly spinnerFreePool: SpinnerVisual[] = []
  private readonly spinnerAssigned = new Map<number, SpinnerVisual>() // spinner.index -> visual

  /** 17b S2a：跟随点的池（精灵）与分配表（点在 `followPoints` 里的下标 → 精灵）。 */
  private readonly followFreePool: Sprite[] = []
  private readonly followAssigned = new Map<number, Sprite>()
  /** 17b S2a：本谱面的全部跟随点（静态，按 `ensureFollowPoints` 在谱面换了时重建）与它对应的 ruleset 数组（判身份）。 */
  private followPoints: FollowPoint[] = []
  private followSource: { circles: readonly OsuCircleState[]; sliders: readonly OsuSliderState[]; spinners: readonly OsuSpinnerState[] } | null = null

  /** 17b S2a 摇晃：本帧被挡回的按下，按圆（含滑条头）的 `index` 分组，`render()` 开头重建（只读 ruleset 的只追加历史）。 */
  private readonly rejectedPressesByCircle = new Map<number, number[]>()

  /** D208：每帧复用的「本帧仍可见」集合（`render*()` 开头 `.clear()`），不再每帧 `new Set`。 */
  private readonly stillVisibleCircles = new Set<number>()
  private readonly stillVisibleSliders = new Set<number>()
  private readonly stillVisibleSpinners = new Set<number>()
  private readonly stillVisibleFollow = new Set<number>()

  private transform: PlayfieldTransform

  /** 22h-2：可见性配置（HD / FL）；没有可见性类 mod 时是 `NO_VISIBILITY`，渲染行为与 22h-2 之前逐字一致。 */
  private readonly visibility: VisibilityConfig
  private readonly flField: FlashlightField | null
  private readonly flDriver: FlashlightSizeDriver | null
  private readonly flFollower = new OsuFlashlightFollower()
  /** 22h-4、#10 A8：存活滑条里谁决定 FL 的 dim（只认跟踪中的「活动滑条」，见 `osuFlashlight.ts` 的类注释）。 */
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
  /** 17b S2a：`window.__owOsuFeedbackStats` 钩子的卸载函数（`dispose()` 调）。 */
  private readonly removeFeedbackStatsHook: () => void
  /** 17b S3：`window.__owOsuFeedback` 读数钩子的卸载函数（`dispose()` 调）。 */
  private readonly removeFeedbackHook: () => void
  private readonly removeLegacyGlyphHook: () => void
  /** 17f：内置转盘的颜色（设计令牌），构造时读一次。 */
  private readonly spinnerColours: ArgonSpinnerColours
  /** 39f：导入皮肤的旧版转盘（新式 / 旧式）用到的贴图与开关，`create()` 里按皮肤链装一次；两张主图（top / background）都没有时为 null，画内置转盘。48u：游玩中换层时整份替换。 */
  private legacySpinner: LegacySpinnerAssets | null

  private constructor(
    stage: Container,
    initialWidth: number,
    initialHeight: number,
    optionalTextures: Map<string, Texture | null>,
    hitCircleFont: LegacyFontKit | null,
    legacySpinner: LegacySpinnerAssets | null,
    legacy: LegacyFeedbackSkin,
    legacyCursor: LegacyCursorSkins,
    visibility: VisibilityConfig = NO_VISIBILITY,
    feedback?: OsuFeedbackOptions,
  ) {
    this.stage = stage
    this.legacy = legacy
    this.feedback = feedback
    this.transform = createOsuPlayfieldTransform(initialWidth, initialHeight)
    this.optionalTextures = optionalTextures
    this.hitCircleFont = hitCircleFont
    this.legacySpinner = legacySpinner
    this.visibility = visibility
    this.spinnerColours = readArgonSpinnerColoursFromTokens()
    // 17c：边框是游玩区的第一个子节点（官方 `OsuPlayfield.cs:62-65`），所以先于所有层加进舞台。
    this.cursorLayer = new OsuCursorLayer(this.nodes, { ...feedback?.cursor, legacy: legacyCursor })
    this.stage.addChild(this.cursorLayer.border)
    // 330：转盘层在跟随点层之下（官方 `spinnerProxies`，`OsuPlayfield.cs:60-74`；本仓没有 Smoke 层，所以紧跟边框）。
    // 不走 `nodes`：只有一个，不计入圈的节点数（同 approach 层）。
    this.spinnerLayer = new Container()
    this.spinnerLayer.label = 'osu-spinner-layer'
    this.stage.addChild(this.spinnerLayer)
    this.followLayer = this.nodes.container()
    this.followLayer.label = 'osu-follow-points'
    this.stage.addChild(this.followLayer)
    this.judgementBelow = this.nodes.container()
    this.judgementBelow.label = 'osu-judgement-below'
    this.stage.addChild(this.judgementBelow)
    this.objectsLayer = this.nodes.container()
    this.objectsLayer.label = 'osu-objects'
    this.objectsLayer.sortableChildren = true // 326：物件层按 zIndex 排（见 `objectLayerZ`），早的在上。
    this.stage.addChild(this.objectsLayer)
    this.judgementAbove = this.nodes.container()
    this.judgementAbove.label = 'osu-judgement-above'
    this.stage.addChild(this.judgementAbove)
    // 326：approach 层不走 `nodes`（只有一个，不计入圈的节点数）；按谱面顺序排，后出现的在上（排序键见 `approachOrder`）。
    this.approachLayer = new RenderLayer({
      sortableChildren: true,
      sortFunction: (a, b) => (this.approachOrder.get(a) ?? 0) - (this.approachOrder.get(b) ?? 0),
    })
    this.approachLayer.label = 'osu-approach'
    this.stage.addChild(this.approachLayer)
    // 17b S2b：判定色在这里读一次（读法可注入，见 `OsuJudgementLayerOptions`）。
    this.judgement = new OsuJudgementLayer(this.nodes, this.judgementBelow, this.judgementAbove, { ...feedback?.judgement, legacy })
    // 17c：光标容器在物件与判定之上（官方 `Playfield.cs:146`），在 FL 之下（FL 在 Overlays 里，`DrawableRuleset.cs:184-188`）——FL 层在下面构造时才加进舞台。
    this.stage.addChild(this.cursorLayer.root)
    const fl = visibility.flashlight
    if (fl) {
      this.flField = new FlashlightField(this.stage, flashlightShapeOf('osu'), flashlightSmoothness('osu'), initialWidth, initialHeight)
      this.flDriver = new FlashlightSizeDriver('osu', fl)
    } else {
      this.flField = null
      this.flDriver = null
    }
    this.removeVisibilityHook = __OW_TEST_HOOKS__ ? installVisibilityHook(() => this.visibilitySnapshot()) : () => undefined
    this.removeFailDropHook = __OW_TEST_HOOKS__ ? installFailDropHook(() => this.failDropSnapshot()) : () => undefined
    this.removeFeedbackStatsHook = __OW_TEST_HOOKS__ ? installOsuFeedbackStatsHook(() => this.feedbackStatsSnapshot()) : () => undefined
    this.removeFeedbackHook = __OW_TEST_HOOKS__ ? installOsuFeedbackHook(() => this.feedbackSnapshot()) : () => undefined
    this.removeLegacyGlyphHook = __OW_TEST_HOOKS__ ? installLegacyGlyphHook(() => this.legacyGlyphSnapshot()) : () => undefined
  }

  /** 预加载全部会用到的皮肤纹理，全部就绪后才返回可用的渲染器实例——渲染循环开始之前必须
   *  await 这一步，不在渲染帧里现加载纹理。 */
  static async create(stage: Container, initialWidth: number, initialHeight: number, options?: RendererOptions, feedback?: OsuFeedbackOptions): Promise<OsuPlayfieldRenderer> {
    const [, parts] = await Promise.all([
      // 46d 2b（D249）：命中圈数字是画布文字，栅格化前等字体加载完成（见 design/canvasText.ts）。39e：连击内序号不回绕，会出现多位数，含 0。
      loadCanvasTextFonts('0123456789'),
      loadOsuSkinParts(currentSkin),
    ])
    return new OsuPlayfieldRenderer(stage, initialWidth, initialHeight, parts.optionalTextures, parts.hitCircleFont, parts.legacySpinner, parts.legacy, parts.legacyCursor, options?.visibility, feedback)
  }

  /**
   * 48u：游玩中改「谱面皮肤」「谱面颜色」（`ModeRenderer.prepareSkinSwap`）。按目标开关下的快照装好一整份皮肤部件，返回的函数在换层提交的那个同步块里换上：
   * 部件字段整份替换；池里与在场的物件可视对象全部收掉（它们的贴图与连击色是取出时写的，下一帧按新皮肤重新取出）；判定层与光标层按新部件重建，
   * 光标层接着旧的运行状态（`OsuCursorLayer.continueFrom`）。物件状态全部来自 ruleset 与游玩时间，所以重新取出的可视对象与换层前同一帧位置、透明度一致。
   */
  async prepareSkinSwap(skin: ComposedSkin): Promise<() => void> {
    const parts = await loadOsuSkinParts(skin)
    return () => this.applySkinParts(parts)
  }

  private applySkinParts(parts: OsuSkinParts): void {
    this.releaseObjectVisuals()
    this.optionalTextures = parts.optionalTextures
    this.hitCircleFont = parts.hitCircleFont
    this.legacySpinner = parts.legacySpinner
    this.legacy = parts.legacy
    this.judgement.dispose()
    this.judgement = new OsuJudgementLayer(this.nodes, this.judgementBelow, this.judgementAbove, { ...this.feedback?.judgement, legacy: parts.legacy })
    // 光标层的两个节点（边框在舞台最底、光标容器在判定层与 FL 之间）插在旧节点原来的位置上，再销毁旧的。
    const prev = this.cursorLayer
    const next = new OsuCursorLayer(this.nodes, { ...this.feedback?.cursor, legacy: parts.legacyCursor })
    this.stage.addChildAt(next.border, this.stage.getChildIndex(prev.border))
    this.stage.addChildAt(next.root, this.stage.getChildIndex(prev.root))
    next.continueFrom(prev)
    prev.dispose()
    this.cursorLayer = next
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
    this.snakeIn = getSetting(SETTINGS_SCHEMA.sliderSnakingIn)
    this.snakeOut = getSetting(SETTINGS_SCHEMA.sliderSnakingOut)
    this.hitAnimations = getSetting(SETTINGS_SCHEMA.osuHitAnimations)
    const circles = r.circleStates
    const transform = this.transform
    const stillVisible = this.stillVisibleCircles
    stillVisible.clear()
    this.indexRejectedPresses(r)
    this.renderFollowPoints(r, trackTimeMs, transform)
    // 17b S2b：kiai 闪光这一帧的值，所有内置圈共用（没有控制点的谱面为 0）。
    const controlPoints = r.controlPoints
    this.frameKiaiAlpha = controlPoints ? kiaiFlashAlphaAt(controlPoints, trackTimeMs) : 0
    const argonCircles = getSkinTextureScale('hitcircle') === undefined
    // #123：内置 approach 贴图按自己的几何定尺寸（见 `frameApproachCanvasRatio`）；导入皮肤的 approachcircle 照旧。
    this.frameApproachCanvasRatio = getSkinTextureScale('approachcircle') === undefined ? APPROACH_CIRCLE_CANVAS / ARGON_CIRCLE_SIZE : 1
    this.frameLegacyKiaiAlpha = controlPoints && !argonCircles ? legacyKiaiFlashAlphaAt(controlPoints, trackTimeMs) : 0

    for (const c of circles) {
      const appearAt = c.time - c.preemptMs
      const disappearAt = circleDisappearAt(c, argonCircles)
      if (trackTimeMs < appearAt || trackTimeMs > disappearAt) continue
      stillVisible.add(c.index)

      let visual = this.assigned.get(c.index)
      if (!visual) {
        visual = this.acquire(argonCircles)
        this.assigned.set(c.index, visual)
        visual.container.zIndex = objectLayerZ(c.beatmapOrder, 1) // 326：滑条头圈与它的滑条同一个谱面顺序，头圈排在组内中间（1）
        // 326：approach 层按谱面顺序，后出现的在上。官方 `approachCircles` 的代理按 `DrawableHitCircle` 池实例首次加载的顺序加入，不是谱面顺序；
        // 这里取谱面顺序，是确定性的近似。排序键在取出时重设（池里的容器会被反复取用），不用 zIndex，见 `approachOrder`。
        this.approachOrder.set(visual.approach, c.beatmapOrder)
        const accent = accentOf(c.accent, c)
        const tint = rgbToPixiTint(accent)
        visual.approach.tint = tint
        // 39e（D375）：数字 = 连击内序号 + 1（`LegacyMainCirclePiece.cs:151`），同一连击从 1 数起、超过 9 不回绕；内置外观与皮肤字形两条路径同一个数。
        const numberText = String(c.indexInCurrentCombo + 1)
        visual.number.text = numberText
        visual.glyphRow?.setText(numberText)
        if (visual.kind === 'legacy') {
          // 圆体与闪光的 tint 每帧由 `updateVisual` 乘上压暗写进去。
          visual.accent = tint
          // 39m：kiai 闪的屏上颜色 = 连击色 × kiai 色（子层继承父层 `CircleSprite.Colour`，相乘）。
          visual.flashColour = rgbToPixiTint(legacyKiaiFlashColour(accent))
        } else {
          // 外填充、内层、kiai、闪光的颜色就是强调色（纹理已按官方的灰度系数画成无彩色，`osuTextures.ts`）；外渐变与边框的 tint 每帧由 `updateArgonCircle` 写。
          visual.accent = tint
          visual.outerFill.tint = tint
          visual.inner.tint = tint
          visual.kiai.tint = tint
          visual.flash.tint = tint
        }
      }

      if (visual.kind === 'legacy') this.updateVisual(visual, c, trackTimeMs, transform)
      else this.updateArgonCircle(visual, c, trackTimeMs, transform)
      // 21e 1b-A2：物件自己的画面（含判定状态变化后的放大、淡出）更新完之后再套掉落——官方「判定状态变化后重套同一组变换」（`FailAnimationContainer.cs:213-215`）
      // 在本仓就是每帧都这样做，状态变化不会把掉落冲掉。
      if (this.failBook.active) this.applyCircleFailDrop(visual, c, trackTimeMs, transform)
    }

    for (const [index, visual] of this.assigned) {
      if (stillVisible.has(index)) continue
      this.assigned.delete(index)
      this.release(visual)
    }

    this.renderSliders(r.sliderStates, trackTimeMs, transform, argonCircles)
    this.renderSpinners(r.spinnerStates, trackTimeMs, transform)
    // 326：这一帧的分配都做完了，把物件层排一次（Pixi 渲染收集时也会排；这里让场景图的下标与绘制顺序一致，读数钩子与单测照下标读）。
    this.objectsLayer.sortChildren()
    this.approachLayer.sortRenderLayerChildren() // 326：approach 层同理（`renderLayerChildren` 的顺序即绘制顺序；Pixi 渲染时也会排）。
    // 17b S2b：判定文字、环爆、tick miss 圆点（与皮肤无关，导入皮肤下也出 Argon 的）。
    this.judgement.render(r, trackTimeMs, transform)
    // 21e 1b-A2：物件层（官方 `HitObjectContainer`）的淡出，游戏时钟 1250 ms 线性（`FailAnimationContainer.cs:133`）；这一层里只有圆与滑条。
    // 330：转盘原先在物件层里、随它淡出；现在在转盘层，所以同样乘上物件层的 alpha（与 `setFailDrop(null)` 里的复原成对）。
    if (this.failBook.active) this.objectsLayer.alpha = this.failBook.layerAlpha(trackTimeMs)
    this.spinnerLayer.alpha = this.objectsLayer.alpha
    // 17c：光标层（边框、光标、拖尾、涟漪）。位置读 `cursorPositionInto`，与 FL、AP、回放同源。
    const cursorSettings = this.cursorSettings
    cursorSettings.trail = getSetting(SETTINGS_SCHEMA.cursorTrailEnabled)
    cursorSettings.ripple = getSetting(SETTINGS_SCHEMA.cursorRippleEnabled)
    cursorSettings.borderStyle = getSetting(SETTINGS_SCHEMA.playfieldBorderStyle)
    cursorSettings.cursorSize = getSetting(SETTINGS_SCHEMA.gameplayCursorSize)
    cursorSettings.autoCursorSize = getSetting(SETTINGS_SCHEMA.autoCursorSize)
    if (this.cursorLayer.hasParticles) {
      // 48r：旧版光标粒子的两路激活条件。break 路读官方 `Player.IsBreakTime`（`BreakTracker.cs:54-68` 三支：间奏内、开局之前、计分完成之后，`isBreakTimeFor`，同 `Gameplay.svelte` 的 `isBreakNow`）；
      // kiai 路读当前时刻在 kiai 内且有 kiai 中的滑条在跟随 / 转盘在被转（`LegacyCursorParticles.cs:76-103`）。
      cursorSettings.breakTime = isBreakTimeFor(this.visibility.breaks, trackTimeMs, { gameplayStartMs: this.visibility.gameplayStartTimeMs ?? 0, scoreCompleted: r.isComplete() })
      cursorSettings.kiaiTracking = controlPoints ? cursorParticleKiaiActive(controlPoints, trackTimeMs, r.sliderStates, r.spinnerStates, r.isCursorDownAt(trackTimeMs)) : false
    }
    this.cursorLayer.update(r, trackTimeMs, transform, cursorSettings)
    this.updateFlashlight(r, trackTimeMs)
    // 25d：回放分析叠层画在最上面（官方代理深度负无穷，`DrawableOsuRuleset.cs:49`）；隐藏游玩光标只在挂着叠层（= 观看）时生效（`:45-56`）。
    const analysis = this.replayAnalysis
    if (analysis) {
      const analysisSettings = this.replayAnalysisSettings
      analysisSettings.clickMarkers = getSetting(SETTINGS_SCHEMA.replayClickMarkersEnabled)
      analysisSettings.frameMarkers = getSetting(SETTINGS_SCHEMA.replayFrameMarkersEnabled)
      analysisSettings.cursorPath = getSetting(SETTINGS_SCHEMA.replayCursorPathEnabled)
      analysisSettings.displayLengthMs = getSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength)
      analysis.update(trackTimeMs, transform, analysisSettings)
      this.cursorLayer.setHidden(getSetting(SETTINGS_SCHEMA.replayCursorHideEnabled))
    }
  }

  /** 25d：挂上回放分析叠层（`ModeRenderer.setReplayAnalysis`）。游玩屏只在观看时调，传整份回放帧；叠层是舞台最后一个子节点，在光标层与 FL 之上。 */
  setReplayAnalysis(frames: readonly AnalysisFrameSource[]): void {
    this.replayAnalysis?.dispose()
    this.replayAnalysis = new OsuReplayAnalysisLayer(this.nodes, frames)
    this.stage.addChild(this.replayAnalysis.root)
  }

  /** 17c：ruleset 的按下 / 松开通知（`ModeRenderer.onRulesetInput`，游玩屏转发；真实输入、回放与自动游玩同一个入口）。光标的按下放大与涟漪读它。 */
  onRulesetInput(event: RulesetInputEvent): void {
    this.cursorLayer.onRulesetInput(event)
  }

  /** 66：ruleset 时间线被搬到落点（`ModeRenderer.onSeek`）。光标层当场按落点重置，之后到达的按下按自己的时刻生效；闪红跟着游玩时间走，seek 不清掉落点之前开始的闪红。 */
  onSeek(ruleset: ModeRuleset, landingMs: number): void {
    this.cursorLayer.onSeek(ruleset as OsuRuleset, landingMs)
  }

  /** 17e：osu! 的玩法区提供用户光标（官方 `Playfield.Cursor` 是 `OsuCursorContainer`，`OsuPlayfield.cs:49`）；悬停区是整块舞台（`DrawableOsuRuleset.cs:62`），所以不实现 `cursorProviderContains`。 */
  readonly providesCursor = true

  /** 17c：游玩光标现在显不显示——指针悬停在游玩区上且不是被叠层盖住时传 true，否则传 false（回放总传 true）；游玩光标随之淡入 / 淡出缩小（官方 `OsuCursorContainer.PopIn` / `PopOut`）。游玩屏每帧传一次。 */
  setCursorVisible(visible: boolean): void {
    this.cursorLayer.setVisible(visible)
  }

  /** 128：恢复确认门期间游玩光标跟着真实指针走（官方 `OsuResumeOverlay.cs:82-83` 的门内光标）。传舞台内的画布像素坐标；传 `null` = 门放行，光标留在指针处直到 ruleset 收到下一个真实样本。 */
  setLiveCursorPosition(canvasX: number | null, canvasY = 0): void {
    this.cursorLayer.setLivePosition(canvasX, canvasY)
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

  private renderSliders(sliders: readonly OsuSliderState[], trackTimeMs: number, transform: PlayfieldTransform, argonCircles: boolean): void {
    const stillVisible = this.stillVisibleSliders
    stillVisible.clear()
    // 22h-2：FL 的 dim——存活滑条各给一个值。#10 A8（ppy/osu 19bbcff `OsuModFlashlight.cs:59-86`）：只认「活动滑条」（开始跟踪的那条），
    // 已判定还在淡出的前一条不再压掉后一条（`flDimPicker`，见 `osuFlashlight.ts` 的类注释）；没有跟踪中的滑条为 0。
    const dimPicker = this.flDimPicker
    dimPicker.reset()

    for (const s of sliders) {
      const appearAt = s.startTime - s.preemptMs
      const disappearAt = sliderDisappearAt(s, argonCircles)
      if (trackTimeMs < appearAt || trackTimeMs > disappearAt) continue
      stillVisible.add(s.index)

      let visual = this.sliderAssigned.get(s.index)
      if (!visual) {
        visual = this.acquireSlider()
        this.sliderAssigned.set(s.index, visual)
        // 326：整条滑条按它的开始时刻排（体与部件同一个谱面顺序，它的头圈在上面的圆分支里取同一个键）。
        visual.bodyContainer.zIndex = objectLayerZ(s.beatmapOrder, 0)
        visual.partsContainer.zIndex = objectLayerZ(s.beatmapOrder, 2)
        // 39d 修复轮 3：滑条球/反向箭头不吃连击色（`LegacySliderBall.cs:91-95`、
        // `LegacyReverseArrow.cs:71`，本仓修复轮 2 曾经把"吃连击色"当预期锁进 spec，是错的）。
        // 滑条球只在皮肤声明 `AllowSliderBallTint: 1` 时才吃连击色，否则是皮肤自己的 `[Colours] SliderBall`，没声明为白（`LegacySliderBall.cs:47`，
        // 39g 起读这个键；两个值都取自答出这个球的那一层，见 `osuLegacySkin.ts` 的 `LegacySliderBallSkin`）。
        // 反向箭头在导入皮肤路径下官方公式恒等于纯白（黑色分支只在贴图来自内置默认皮肤时可能触发，
        // 与本仓讨论的导入皮肤场景无关）。
        const ballSkin = this.legacy.sliderBall
        visual.ball.tint = ballSkin === null ? 0xffffff : ballSkin.allowTint ? rgbToPixiTint(accentOf(s.head.accent, s)) : rgbToPixiTint(ballSkin.colour)
      }

      this.updateSliderVisual(visual, s, trackTimeMs, transform, argonCircles)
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

  /** 325：`timeMs` 时刻的蛇形可见段（出现 / 收回的设置照读，时长与程数取滑条自己的）。 */
  private snakeRangeInto(out: SliderSnakeRange, s: OsuSliderState, timeMs: number, headHit: boolean): void {
    sliderSnakeRangeInto(out, { timeMs, startTime: s.startTime, endTime: s.endTime, preemptMs: s.preemptMs, spanCount: s.spanCount, headHit, snakingIn: this.snakeIn, snakingOut: this.snakeOut })
  }

  private updateSliderVisual(visual: SliderVisual, s: OsuSliderState, trackTimeMs: number, transform: PlayfieldTransform, argonCircles: boolean): void {
    const k = transform.scale
    /** 物件缩放（`HitObject.Scale`）× 画布比例：Argon 部件的尺寸都按「物件 osu!px」写，乘它得画布像素。 */
    const unitPx = (s.radius / OBJECT_RADIUS) * k
    const fadeInProgress = clamp01((trackTimeMs - (s.startTime - s.preemptMs)) / Math.max(1, s.fadeInMs))
    // 22h-2：HD 下滑条本体、tick、尾、repeat 的圆片用官方曲线（`visibility.ts`）；`only_fade_approach_circles` 时它们都不淡出，
    // 走原有路径（`OsuModHidden.cs:87-88` 在 switch 之前 return）。滑条本体保留默认淡入（`:44-46`）。
    const hdSlider = this.visibility.hidden && !this.visibility.onlyFadeApproachCircles
    // 17b S2b：结束后的淡出取 `missAlphaAt('sliderBody')`（线性 240 ms，`DrawableSlider.cs:351-355`；命中、miss 一样，官方两种状态都 `FadeOut(240)`）。
    // 325：蛇形出现 / 收回照官方（`SnakingSliderBody.UpdateProgress`）：头没打中就不收回，所以头的状态是输入。
    const headHit = s.head.judged && s.head.result !== null && isHit(s.head.result)
    this.snakeRangeInto(this.snakeRange, s, trackTimeMs, headHit)
    const bodyAlpha = hdSlider
      ? osuHdSliderBodyAlpha(trackTimeMs, s.startTime, s.preemptMs, s.fadeInMs, s.endTime)
      : trackTimeMs < s.startTime
        ? fadeInProgress
        : trackTimeMs > s.endTime
          ? missAlphaAt('sliderBody', s.endTime, trackTimeMs) * sliderBodyHitFadeAlpha(trackTimeMs, s.endTime, headHit, this.snakeOut)
          : 1
    visual.lastBodyAlpha = bodyAlpha

    // 17b S2a 摇晃：被挡回的是滑条头时，滑条身体一起摇（官方 `DrawableSliderHead.cs:75-79` 的 `Shake()` 同时调 `DrawableSlider.Shake()`，
    // 即 `DrawableSlider.cs:103-120` 的 `shakeContainer.Shake()`，默认振幅 8。这个容器直接挂在 `DrawableSlider` 下，没有缩放容器，所以振幅不乘 Scale）。
    // 主体与其余部件的内层用同一个位移。
    const sliderShake = this.shakeOffsetCanvas(s.head.index, SHAKE_MAGNITUDE_PX, trackTimeMs, transform)
    visual.bodyShake.position.x = sliderShake
    visual.partsShake.position.x = sliderShake

    // #123：出场压暗（`DrawableOsuHitObject.cs:116-120`）。`DrawableSlider.cs:44-50` 的 `DimmablePieces` 是 TailCircle、repeatContainer、Body：
    // 身体在滑条自己的序列里压暗（起点 = 出场）；尾与折返是 DHO，判定那一刻再压暗一次、到滑条判定为止（`osuNestedDimStartMs`）。tick、球、跟随圈不压暗；头自己压暗（`updateArgonCircle` / `updateVisual`）。
    // 滑条判定时刻：尾已判且到了 EndTime（`DrawableSlider.CheckForResult`）；尾未判时滑条也没判。
    const sliderStartSeqMs = s.startTime - s.preemptMs
    visual.bodyShake.tint = osuDimTintAt(trackTimeMs, sliderStartSeqMs, s.preemptMs)
    const tailState = tailOf(s)
    const sliderJudgedAtMs = tailState && tailState.judged && tailState.judgedAtMs !== null ? Math.max(s.endTime, tailState.judgedAtMs) : Infinity

    // 22l：滑条身、球、跟随圈取滑条自己的强调色（官方 `DrawableSlider.AccentColour`，开 SY 时是开始时刻的时值色，也就是头的）；
    // tick、折返、尾各取自己的（下面分别读 `n.accent`、`tailEvent.accent`）。
    const comboColour = accentOf(s.head.accent, s)
    const comboTint = rgbToPixiTint(comboColour)
    // 39g：旧版滑条体（导入皮肤带 `hitcircle`）的主体色是 `SliderTrackOverride ?? 连击色`、边框色是 `SliderBorder`（`LegacySliderBody.cs:19-23`），见 `osuLegacySliderBody.ts`。
    const legacyBody = !argonCircles
    const bodyColour = legacyBody ? (this.legacy.sliderTrackOverride ?? comboColour) : comboColour
    const bodyTint = legacyBody ? rgbToPixiTint(bodyColour) : comboTint
    visual.lastBodyTint = bodyTint
    if (legacyBody) visual.lastBodyBorderTint = rgbToPixiTint(this.legacy.sliderBorder)
    const drawsBody = bodyAlpha > 0 && s.pathPoints.length >= 2
    // 325：可见段的子路径（官方 `SliderPath.GetPathToProgress`）。折返箭头的端点与朝向也取自它。
    const snake = this.snakeRange
    visual.snakeStart = snake.start
    visual.snakeEnd = snake.end
    const bodyCount = s.pathPoints.length >= 2 ? smoothPathSubPath(s.pathPoints, s.geometry.cumulativeLength, s.geometry.distance, snake.start, snake.end, this.snakeBodyPoints) : 0
    // 173：滑条体照官方画成平滑路径（`engine/smoothPathView.ts`）。路径半径（osu!px）：内置 `OUTER_GRADIENT_SIZE / 2 × Scale`（`ArgonSliderBody.cs:19-24`），
    // 旧版 `OBJECT_RADIUS × Scale`（`PlaySliderBody.cs:34`）。取色：内置边框连击色 + `Darken(4)` 内部、0.98（`osuSliderParts.ts`）；旧版阴影 / SliderBorder / 渐变主体（`osuLegacySliderBody.ts`）。
    // 几何只在可见段（蛇形的起止）或半径变了时重建，路径纹理只在颜色或半径变了时重建；整体透明度每帧写进着色趟。
    visual.bodyShake.visible = drawsBody
    if (drawsBody) {
      const pathRadius = legacyBody ? s.radius : (ARGON_OUTER_GRADIENT_SIZE / 2) * (s.radius / OBJECT_RADIUS)
      if (visual.pathStart !== snake.start || visual.pathEnd !== snake.end || visual.pathRadius !== pathRadius) {
        visual.body.setPath(this.snakeBodyPoints, bodyCount, pathRadius)
        visual.pathStart = snake.start
        visual.pathEnd = snake.end
        visual.pathRadius = pathRadius
      }
      const colourKind = legacyBody ? 1 : 0
      const borderTint = legacyBody ? visual.lastBodyBorderTint : 0
      if (visual.pathColourKind !== colourKind || visual.pathColourBorder !== borderTint || visual.pathColourAccent !== bodyTint || visual.pathColourRadius !== pathRadius) {
        visual.body.setColours(pathRadius, legacyBody ? legacySliderPathColourAt(this.legacy.sliderBorder, bodyColour) : argonSliderPathColourAt(comboColour))
        visual.pathColourKind = colourKind
        visual.pathColourBorder = borderTint
        visual.pathColourAccent = bodyTint
        visual.pathColourRadius = pathRadius
      }
      const origin = transform.toCanvas(0, 0)
      visual.body.root.position.set(origin.x, origin.y)
      visual.body.root.scale.set(k)
      visual.body.alpha = bodyAlpha
    }

    // 17f：tick、折返（箭头）按它们各自的出现时刻与命中 / 漏接过渡画（官方 `DrawableSliderTick`、`DrawableSliderRepeat`，对所有皮肤共用）。
    // 外观：内置（没导入皮肤的命中圈）画 Argon 的 tick 环与折返箭头；导入皮肤那一路 tick 仍是白色细环、折返仍是旧版贴图箭头（朝向按官方规则改正）。
    visual.ticks.clear()
    const tickAlphas = visual.lastTickAlphas
    tickAlphas.length = 0
    visual.tickReadCount = 0
    for (const slot of visual.arrows) slot.used = false
    const argonArrow = getSkinTextureScale('reversearrow') === undefined
    const iconTint = argonArrow ? arrowIconTint(comboColour) : 0xffffff
    const tickPose = this.tickPose
    const arrowPose = this.arrowPose
    const arrowTimeline = this.arrowTimeline
    arrowTimeline.sliderPreemptMs = s.preemptMs
    arrowTimeline.spanDurationMs = s.spanDuration
    arrowTimeline.snakingIn = this.snakeIn
    let repeatIndex = 0
    for (let i = 0; i < s.nested.length; i++) {
      const n = s.nested[i]!
      if (n.kind === 'tail') continue // 尾走独立的 tail 渲染分支（见下方）
      // 判了但没有判定时刻：不画（与改前一致）。
      if (n.judged && n.judgedAtMs === null) {
        if (n.kind === 'repeat') repeatIndex++
        continue
      }
      const judgedAt = n.judged ? n.judgedAtMs : null
      const hit = n.judged && n.result !== null && isHit(n.result)
      if (n.kind === 'tick') {
        // 出现时刻 = `StartTime − 该 tick 自己的 TimePreempt`；判定后 150 ms 内淡出（命中同时放大），之后不画。
        const appear = sliderTickAppearMs(n.time, s.startTime, s.spanDuration, s.spanCount, s.preemptMs)
        if (judgedAt !== null && trackTimeMs >= judgedAt + SLIDER_TICK_JUDGED_MS) continue
        sliderTickPoseInto(tickPose, trackTimeMs, appear, judgedAt, hit)
        // 22h-2：HD 下 tick 再乘自己的淡出曲线（进场已在 `tickPose.alpha` 里，两段不重叠，见 `osuHdTick.ts`）。
        const alpha = hdSlider ? tickPose.alpha * osuHdTickAlpha(trackTimeMs, n.time, osuSliderTickPreemptMs(n.time, s.startTime, s.spanDuration, s.spanCount, s.preemptMs)) : tickPose.alpha
        tickAlphas.push(alpha)
        if (alpha > 0) this.drawTick(visual, n, s, transform, argonCircles, unitPx, n.accent === null ? comboTint : rgbToPixiTint(n.accent), tickPose.scale, alpha)
        continue
      }
      const index = repeatIndex++
      const fadeOutMs = Math.min(300, s.spanDuration)
      if (judgedAt !== null && trackTimeMs >= judgedAt + fadeOutMs) continue
      arrowTimeline.appearMs = sliderEndCircleAppearMs(index, n.time, s.startTime, s.preemptMs, s.spanDuration)
      arrowTimeline.repeatIndex = index
      arrowTimeline.judgedAtMs = judgedAt
      arrowTimeline.hit = hit
      repeatArrowPoseInto(arrowPose, trackTimeMs, arrowTimeline)
      if (trackTimeMs < arrowTimeline.appearMs || arrowPose.alpha <= 0) continue
      // 325：折返箭头跟着蛇形的端点走（`DrawableSliderRepeat.UpdateSnakingPosition`）：偶数号在尾端，奇数号在头端。命中之后不再动（官方 `if (IsHit) return`），
      // 停在判定那一刻的蛇形上。位置与朝向都取自子路径，它的两端正是蛇形的两端。
      let arrowPts: { x: number; y: number }[] = this.snakeBodyPoints
      let arrowCount = bodyCount
      if (hit && judgedAt !== null && judgedAt !== trackTimeMs) {
        this.snakeRangeInto(this.snakeArrowRange, s, judgedAt, headHit)
        arrowCount = smoothPathSubPath(s.pathPoints, s.geometry.cumulativeLength, s.geometry.distance, this.snakeArrowRange.start, this.snakeArrowRange.end, this.snakeArrowPoints)
        arrowPts = this.snakeArrowPoints
      }
      const endpoint = arrowCount < 1 ? n : index % 2 === 0 ? arrowPts[arrowCount - 1]! : arrowPts[0]!
      const p = transform.toCanvas(endpoint.x, endpoint.y)
      const repeatDim = osuDimTintAt(trackTimeMs, osuNestedDimStartMs(trackTimeMs, s.startTime, s.preemptMs, judgedAt, sliderJudgedAtMs), s.preemptMs)
      // 导入皮肤那一路没有「折返圆片」贴图，旧版画一个白色细环顶替；它与箭头同一条出现 / 淡出时间线（HD 下乘滑条头的曲线）。
      if (!argonCircles) {
        const ringAlpha = (hdSlider ? osuHdCircleAlpha(trackTimeMs, s.startTime, s.preemptMs) : 1) * arrowPose.alpha
        tickAlphas.push(ringAlpha)
        const r = TICK_RADIUS_CANVAS_BASE * k * (s.radius / 32)
        visual.ticks.ring(p.x, p.y, r, Math.max(1, r / 4), { color: repeatDim, alpha: ringAlpha })
      }
      const angle = repeatArrowAngleRad(arrowPts, index, arrowCount) ?? 0
      const slot = visual.arrows[index % ARGON_ARROW_SLOTS]!
      if (argonArrow) {
        slot.updateArgon(index, p.x, p.y, angle, unitPx, arrowPose.alpha, arrowPose.scale, arrowPose.mainScale, arrowPose.edgeX, n.accent === null ? iconTint : arrowIconTint(n.accent), repeatDim)
      } else {
        const size = legacyCircleElementSize('reversearrow', slot.legacy, s.radius, k, 2 * s.radius * k * 0.5)
        slot.updateLegacy(index, p.x, p.y, angle, size.width, size.height, arrowPose.alpha, repeatDim)
      }
      slot.used = true
    }
    for (const slot of visual.arrows) if (!slot.used) slot.hide()

    // 39d 修复轮 3：滑条尾——显示/隐藏，尺寸公式与命中圈同构（复用 legacyCircleElementSize），贴图名 sliderendcircle 缺失时整体回落 hitcircle（耦合决策，同滑条头，见 updateVisual 头注释）。
    // 17b S2b-F1：只有导入皮肤那一路才画尾的圆。内置（Argon）下官方尾什么也不画：`DrawableSliderTail.cs:65` 的 `CreateSkinnableDrawable` 给的是
    // `new SkinnableDrawable(new OsuSkinComponentLookup(OsuSkinComponents.SliderTailHitCircle), _ => Empty())`，`OsuArgonSkinTransformer.cs` 没有 `SliderTailHitCircle` 的分支，
    // 所以落回 `Empty()`；导入皮肤有 hitcircle 时才由 `OsuLegacySkinTransformer.cs:185-187` 给出旧版的尾。折返箭头不受影响（上面单独画）。
    // 17f：尾的出现时刻与淡入照官方（`SliderEndCircle.ApplyDefaultsToSelf`、`ApplyRepeatFadeIn`），命中 800 ms 后消失、漏接 100 ms 线性淡出（`DrawableSliderTail.cs:100-111`）。
    const tailEvent = argonCircles ? null : tailOf(s)
    let tailAlpha = 0
    if (tailEvent && !(tailEvent.judged && tailEvent.judgedAtMs === null)) {
      const tailIndex = s.spanCount - 1
      const timeline = this.tailTimeline
      timeline.appearMs = sliderEndCircleAppearMs(tailIndex, tailEvent.time, s.startTime, s.preemptMs, s.spanDuration)
      timeline.fadeInMs = tailIndex > 0 ? 0 : s.fadeInMs
      timeline.delayMs = this.snakeIn && tailIndex === 0 ? s.preemptMs / 3 : 0
      timeline.judgedAtMs = tailEvent.judged ? tailEvent.judgedAtMs : null
      timeline.hit = tailEvent.judged && tailEvent.result !== null && isHit(tailEvent.result)
      timeline.hitAnimations = this.hitAnimations
      // 22h-2：HD 下尾与滑条头同一条曲线（`OsuModHidden.cs:148-151`）；非 HD 恒 1。
      tailAlpha = sliderTailPieceAlpha(trackTimeMs, timeline) * (hdSlider ? osuHdCircleAlpha(trackTimeMs, s.startTime, s.preemptMs) : 1)
    }
    if (tailEvent && tailAlpha > 0) {
      // 39m：尾圆片也是 `LegacyMainCirclePiece`（没有数字），命中后同样 240 ms 淡出并放大到 1.4，从尾自己的判定时刻起（`FollowCircle.cs:76-80` 的注释：尾的 `HitStateUpdateTime` 比滑条结束早约 36 ms）；
      // 在已有的 800 ms 寿命时间线（`tailAlpha`）之上相乘。漏接不变换。
      let tailHitAlpha = 1
      let tailScale = 1
      if (tailEvent.judged && tailEvent.judgedAtMs !== null && tailEvent.result !== null && isHit(tailEvent.result)) {
        const st = this.legacyHit
        writeLegacyHitCircle(st, tailEvent.judgedAtMs, this.legacy.version, trackTimeMs, this.hitAnimations)
        tailHitAlpha = st.bodyAlpha
        tailScale = st.bodyScale
      }
      visual.tailScale = tailScale
      tailAlpha *= tailHitAlpha
      visual.tail.visible = true
      // 39d（D31）：尾 body 必须吃连击色，与头部对称。官方尾部是
      // `new LegacyMainCirclePiece("sliderendcircle", false)`（`OsuLegacySkinTransformer.cs:185-187`），
      // 与头部同一个类；该类 `LoadComplete()` 里 `accentColour.BindValueChanged` **只**给
      // `CircleSprite.Colour` 赋值（`LegacyMainCirclePiece.cs:146`，另有 `KiaiGlowColour`），
      // 全程没有任何 `OverlaySprite.Colour` ⇒ 官方规则是"body 染、overlay 不染"。
      // 本仓头部已是"body 染 overlay 不染"（`:176`），尾部此前一处 `.tint` 都没有 ⇒ 同一条
      // 滑条头尾不同色。这里逐帧设置（而不是放进 `acquireSlider()`）：`acquireSlider()` 拿不到
      // `s.comboIndex`，且池化复用会串色；每帧重设同一值无害。
      // 22l：尾自己的强调色——开 SY 取滑条结束时刻的时值色（`OsuModSynesthesia.cs:41-43`，与头的色不同）；不开 SY 时头与尾都是连击色，`accent` 为 null 回落到它。
      const tailColour = tailEvent.accent ?? comboColour
      // #123：尾整体压暗（`DrawableSlider.cs:44-50` 的 TailCircle），圆片 = 尾色 × 压暗，overlay 与 kiai 闪同乘。
      const tailDim = osuDimTintAt(trackTimeMs, osuNestedDimStartMs(trackTimeMs, s.startTime, s.preemptMs, tailEvent.judged ? tailEvent.judgedAtMs : null, sliderJudgedAtMs), s.preemptMs)
      visual.tailColour = rgbToPixiTint(tailColour)
      visual.tail.tint = multiplyRgb(visual.tailColour, tailDim)
      visual.tailOverlay.tint = tailDim
      visual.tail.alpha = tailAlpha
      visual.tailOverlay.alpha = tailAlpha
      const p = transform.toCanvas(tailEvent.x, tailEvent.y)
      visual.tail.position.set(p.x, p.y)
      visual.tailOverlay.position.set(p.x, p.y)
      const priorityTailTexture = this.optionalTextures.get('sliderendcircle') ?? null
      const tailBodyElementName = priorityTailTexture ? 'sliderendcircle' : 'hitcircle'
      const tailOverlayTexture = priorityTailTexture ? this.optionalTextures.get('sliderendcircleoverlay') ?? null : getSkinTextureSync('hitcircleoverlay')
      visual.tail.texture = priorityTailTexture ?? getSkinTextureSync('hitcircle')
      const diameterCanvasPx = 2 * s.radius * k
      const tailBodySize = legacyCircleElementSize(tailBodyElementName, visual.tail, s.radius, k, diameterCanvasPx)
      visual.tail.width = tailBodySize.width * tailScale
      visual.tail.height = tailBodySize.height * tailScale
      if (tailOverlayTexture) {
        visual.tailOverlay.visible = true
        visual.tailOverlay.texture = tailOverlayTexture
        const tailOverlayElementName = priorityTailTexture ? 'sliderendcircleoverlay' : 'hitcircleoverlay'
        const tailOverlaySize = legacyCircleElementSize(tailOverlayElementName, visual.tailOverlay, s.radius, k, diameterCanvasPx)
        visual.tailOverlay.width = tailOverlaySize.width * tailScale
        visual.tailOverlay.height = tailOverlaySize.height * tailScale
      } else {
        visual.tailOverlay.visible = false
      }
      const tailFlashAlpha = this.frameLegacyKiaiAlpha * tailAlpha
      visual.tailFlash.visible = tailFlashAlpha > 0
      if (tailFlashAlpha > 0) {
        setTextureIfChanged(visual.tailFlash, visual.tail.texture)
        visual.tailFlash.tint = multiplyRgb(rgbToPixiTint(legacyKiaiFlashColour(tailColour)), tailDim)
        visual.tailFlash.position.set(p.x, p.y)
        visual.tailFlash.width = visual.tail.width
        visual.tailFlash.height = visual.tail.height
        visual.tailFlash.alpha = tailFlashAlpha
      }
    } else {
      visual.tail.visible = false
      visual.tailOverlay.visible = false
      visual.tailFlash.visible = false
      visual.tailScale = 1
    }

    // 滑条球。内置（`sliderball` 不是导入皮肤的）画 Argon 球：开始时刻起 200 ms 淡入、结束判定后 50 ms 淡出，所以显示窗口比旧的多 50 ms；导入皮肤那一路不变。
    const showBall = trackTimeMs >= s.startTime && trackTimeMs <= s.endTime
    const legacyBall = this.legacy.sliderBall
    const argonBall = legacyBall === null
    const showArgonBall = argonBall && trackTimeMs >= s.startTime && trackTimeMs <= s.endTime + ARGON_BALL_FADE_OUT_MS
    // 17b S2b：跟随圈。内置那一路照 Argon 的四态（`followCircleAt`：按下、松开、tick 脉冲、结束），滑条结束之后还要走完 300 ms 的收尾。
    // 39m：导入皮肤带 `sliderfollowcircle`（单张或 `-0` 起的帧序列，`create()` 里逐层取第一个答的）时画旧版跟随圈（`LegacyFollowCircle.cs:31-57` 的四态，与 Argon 不同，
    // 曲线在 `osuLegacyFeedbackCurves.ts`）；不带时画内置的 Argon（已知偏离：官方此时由 classic 默认皮肤层答出旧版跟随圈，classic 贴图不是 MIT、不可抄）。
    // 旧版在场窗口：滑条开始到滑条整体淡出结束（`DrawableSlider` 的 240 ms 淡出，跟随圈是它的孩子，一起淡）。
    const legacyFollow = this.legacy.followCircle
    const builtInFollow = legacyFollow === null
    const showFollow = builtInFollow ? trackTimeMs >= s.startTime && trackTimeMs <= s.endTime + FOLLOW_CIRCLE_END_MS : trackTimeMs >= s.startTime && trackTimeMs <= s.endTime + SLIDER_FADE_OUT_MS
    visual.ball.visible = showBall && !argonBall
    visual.follow.visible = showFollow
    if (showArgonBall) {
      // 方向：取进度点往后、往前各 0.1 osu!px 的两点（`DrawableSliderBall.cs:62-75`；`checkDistance = 0.1 / Path.Distance` 按整条滑条的进度算，多段时官方也是这个式子）。
      const duration = s.endTime - s.startTime
      const progress = duration > 0 ? clamp01((trackTimeMs - s.startTime) / duration) : 0
      const check = s.geometry.distance > 0 ? 0.1 / s.geometry.distance : 0
      const front = ballPositionAtCompletion(s, Math.min(1, progress + check))
      const back = ballPositionAtCompletion(s, Math.min(1 - check, progress))
      visual.ballAngleDeg = argonBallAngleDeg(front.x, front.y, back.x, back.y, visual.ballAngleDeg)
    }
    if (showBall || showFollow || showArgonBall) {
      const ball = ballPositionForRender(s, trackTimeMs)
      const pos = transform.toCanvas(ball.x, ball.y)
      const diameterCanvasPx = 2 * s.radius * k
      if (showArgonBall) {
        visual.ballArgon.update(pos.x, pos.y, unitPx, argonBallAlphaAt(trackTimeMs, s.startTime, s.endTime), argonBallArrowScaleAt(trackTimeMs, s.startTime, s.endTime), visual.ballAngleDeg, comboTint)
      } else {
        visual.ballArgon.hide()
      }
      if (showBall && legacyBall !== null) {
        // 39g：逐帧（`LegacySliderBall.cs:118-127`）：帧长按这条滑条的速度算（osu 像素 / ms = 路径长 / 一程时长），动画起点同其它跟着物件的动画（`DrawableHitObject.cs:472-474`：开始时刻 − 提前量），循环。
        const velocity = s.spanDuration > 0 ? s.geometry.distance / s.spanDuration : 0
        const frame = legacyBall.frames[legacyAnimationFrameIndex(trackTimeMs, s.startTime - s.preemptMs, legacyBall.frames.length, legacySliderBallFrameLengthMs(velocity), true)]!
        setTextureIfChanged(visual.ball, frame.texture)
        const factor = (s.radius / OBJECT_RADIUS) * k
        visual.ball.position.set(pos.x, pos.y)
        visual.ball.width = (frame.texture.width / frame.scale) * factor
        visual.ball.height = (frame.texture.height / frame.scale) * factor
      }
      if (showFollow) {
        visual.follow.position.set(pos.x, pos.y)
        if (legacyFollow === null) {
          // 直径 = 128 × HitObject.Scale × 当前缩放（`DrawableSliderBall.cs:20,26` 的 `OBJECT_DIMENSIONS` 与 `ScaleTo(FOLLOW_AREA)`），即 2·radius·scale·缩放。
          // 17b S2b-F1：事件列表（从 ruleset 状态读进复用缓冲，不分配）和上次编译的输入逐项比，相同就只读时间线；变了才重编（`followCircleBuilds` 计一次）。
          const events = followEventsOf(visual, s)
          let timeline = visual.followTimeline
          if (timeline === null || !followCircleTimelineMatches(timeline, events)) {
            timeline = compileFollowCircle(events)
            visual.followTimeline = timeline
            this.followCircleBuilds += 1
          }
          followCircleInto(timeline, trackTimeMs, visual.followOut)
          const fc = visual.followOut
          setTextureIfChanged(visual.follow, getSkinTextureSync('argon-followcircle'))
          visual.follow.blendMode = 'add' // `ArgonFollowCircle.cs:32` Blending = Additive
          visual.follow.tint = comboTint
          visual.follow.width = visual.follow.height = diameterCanvasPx * fc.scale
          // 325：跟随圈是滑条的孩子，乘滑条整体的淡出（`ArgonFollowCircle.cs:62-97`；与旧版分支 `:1162` 同式）。
          visual.follow.alpha = fc.alpha * (trackTimeMs > s.endTime ? missAlphaAt('sliderBody', s.endTime, trackTimeMs) : 1)
        } else {
          // 事件列表与上次编译的输入逐项比，相同就只读时间线（同 Argon 那一路）。
          const events = legacyFollowEventsOf(visual, s)
          let timeline = visual.legacyFollowTimeline
          if (timeline === null || !legacyFollowCircleTimelineMatches(timeline, events)) {
            timeline = compileLegacyFollowCircle(events)
            visual.legacyFollowTimeline = timeline
            this.followCircleBuilds += 1
          }
          followCircleInto(timeline, trackTimeMs, visual.followOut)
          const fc = visual.followOut
          // 帧动画（`GetAnimation(…, looping: true, applyConfigFrameRate: true)`）：从物件的动画起点（`StartTime − TimePreempt`）起循环。
          const frame = legacyFollow.frames[legacyAnimationFrameIndex(trackTimeMs, s.startTime - s.preemptMs, legacyFollow.frames.length, legacyFollow.frameLengthMs, true)]!
          setTextureIfChanged(visual.follow, frame.texture)
          visual.follow.blendMode = 'normal'
          visual.follow.tint = 0xffffff
          // 尺寸：显示尺寸 × 0.5（`LegacyFollowCircle.cs:15`：旧版跟随圈是命中圈分辨率的两倍）× 当前缩放（1 → 2）× 物件缩放 × 画布比例。
          visual.follow.width = (frame.texture.width / frame.scale) * 0.5 * fc.scale * unitPx
          visual.follow.height = (frame.texture.height / frame.scale) * 0.5 * fc.scale * unitPx
          visual.follow.alpha = fc.alpha * (trackTimeMs > s.endTime ? missAlphaAt('sliderBody', s.endTime, trackTimeMs) : 1)
        }
      }
    } else {
      visual.ballArgon.hide()
    }
  }

  /** 把滑条路径的前 `count` 个点描成当前 Graphics 的折线（画布坐标）。 */
  private traceSliderPath(g: Graphics, s: OsuSliderState, count: number, transform: PlayfieldTransform): void {
    const first = transform.toCanvas(s.pathPoints[0]!.x, s.pathPoints[0]!.y)
    g.moveTo(first.x, first.y)
    for (let i = 1; i < count; i++) {
      const p = transform.toCanvas(s.pathPoints[i]!.x, s.pathPoints[i]!.y)
      g.lineTo(p.x, p.y)
    }
  }

  /** 画一个 tick 圈并记读数。内置：外径 12 × 物件缩放、边框 3（画在内侧）、连击色、里面透明（`ArgonSliderScorePoint.cs:19-32`）；导入皮肤：旧的白色细环。`popScale` 是弹出 / 命中放大的缩放。 */
  private drawTick(visual: SliderVisual, n: OsuSliderNestedState, s: OsuSliderState, transform: PlayfieldTransform, argon: boolean, unitPx: number, tint: number, popScale: number, alpha: number): void {
    const p = transform.toCanvas(n.x, n.y)
    let outerDiameterPx: number
    let borderPx: number
    if (argon) {
      const scale = unitPx * popScale
      outerDiameterPx = ARGON_TICK_SIZE * scale
      borderPx = ARGON_TICK_BORDER * scale
      visual.ticks.ring(p.x, p.y, outerDiameterPx / 2 - borderPx / 2, borderPx, { color: tint, alpha })
    } else {
      const r = TICK_RADIUS_CANVAS_BASE * transform.scale * (s.radius / 32) * popScale // 半径随 CS 粗略缩放，非官方精确公式
      borderPx = Math.max(1, r / 4)
      outerDiameterPx = 2 * r + borderPx
      visual.ticks.ring(p.x, p.y, r, borderPx, { color: 0xffffff, alpha })
    }
    let read = visual.tickReads[visual.tickReadCount]
    if (!read) {
      read = { kind: 'argon', x: 0, y: 0, alpha: 0, scale: 1, outerDiameterPx: 0, borderPx: 0, tint: 0xffffff }
      visual.tickReads.push(read)
    }
    visual.tickReadCount += 1
    read.kind = argon ? 'argon' : 'legacy'
    read.x = p.x
    read.y = p.y
    read.alpha = alpha
    read.scale = popScale
    read.outerDiameterPx = outerDiameterPx
    read.borderPx = borderPx
    read.tint = argon ? tint : 0xffffff
  }

  private acquireSlider(): SliderVisual {
    const pooled = this.sliderFreePool.pop()
    if (pooled) {
      pooled.ball.visible = true
      pooled.follow.visible = true
      pooled.ballAngleDeg = 0
      return pooled
    }

    const body = this.nodes.smoothPath() // 173：每个滑条各自一套几何与路径纹理，永不共享。
    const ticks = this.nodes.smoothShapes()
    const ball = this.nodes.sprite(getSkinTextureSync('sliderball'))
    const follow = this.nodes.sprite(getSkinTextureSync('sliderfollowcircle'))
    const tail = this.nodes.sprite(getSkinTextureSync('hitcircle')) // 占位纹理，updateSliderVisual 里按需替换
    const tailOverlay = this.nodes.sprite(getSkinTextureSync('hitcircleoverlay'))
    const tailFlash = this.nodes.sprite(getSkinTextureSync('hitcircle'))
    tailFlash.blendMode = 'add' // 同命中圈的 kiai 闪，`LegacyKiaiFlashingDrawable.cs:36`
    tailFlash.visible = false
    for (const s of [ball, follow, tail, tailOverlay, tailFlash]) s.anchor.set(0.5)
    const ballArgon = new ArgonBallView(this.nodes)
    const arrows: ArrowSlot[] = []
    for (let i = 0; i < ARGON_ARROW_SLOTS; i++) arrows.push(new ArrowSlot(this.nodes))
    // 21e 1b-A2：滑条的逐物件容器（只在这里新建一次，回池不销毁）。
    //   组内层序（官方 `DrawableSlider.cs:100-128`：体 < 尾 < tick < 折返 < 头 < 球，球之上是跟随圈）：bodyContainer（体、尾、tick、折返）< 头圈（物件层里独立的圆）< partsContainer（球、跟随圈）。
    //   326：整条滑条按它的开始时刻排在物件层里（`objectLayerZ`），三个容器与它的头圈是同一个谱面顺序，所以是一组；不再靠插入位置压到最底或最上。
    //   球与跟随圈在摇晃内层之外（官方 `Ball` 在 `shakeContainer` 外，`DrawableSlider.cs:103-122`），所以头被挡回时它们不摇。
    // 容器本身 alpha 1、无滤镜、无混合模式，不改变任何绘制结果。
    const bodyContainer = this.nodes.container()
    const partsContainer = this.nodes.container()
    // 17b S2a 摇晃：两个内层（`bodyShake`、`partsShake`）只改 X，同一个位移。
    const bodyShake = this.nodes.container()
    const partsShake = this.nodes.container()
    bodyContainer.label = 'osu-slider-body'
    partsContainer.label = 'osu-slider-parts'
    bodyShake.addChild(body.root) // 主体在组内最底（bodyContainer 里，它的 zIndex 在分配处写）
    partsShake.addChild(tail, tailOverlay, tailFlash, ticks) // 尾（kiai 闪在 overlay 之上）< tick < 折返
    for (const slot of arrows) partsShake.addChild(slot.root, slot.legacy)
    bodyContainer.addChild(bodyShake, partsShake)
    partsContainer.addChild(ball, ballArgon.root, follow) // follow 在球之上，同改前
    this.objectsLayer.addChild(bodyContainer)
    this.objectsLayer.addChild(partsContainer)
    return { bodyContainer, partsContainer, bodyShake, partsShake, body, ticks, ball, ballArgon, ballAngleDeg: 0, follow, arrows, tail, tailOverlay, tailFlash, tailScale: 1, tailColour: 0xffffff, lastBodyAlpha: 1, lastBodyTint: 0xffffff, lastBodyBorderTint: 0xffffff, snakeStart: 0, snakeEnd: 1, pathStart: -1, pathEnd: -1, pathRadius: 0, pathColourKind: -1, pathColourBorder: 0, pathColourAccent: 0, pathColourRadius: 0, lastTickAlphas: [], tickReads: [], tickReadCount: 0, followEventStore: [], followEvents: [], followTimeline: null, followOut: { scale: 1, alpha: 0 }, legacyFollowEventStore: [], legacyFollowEvents: [], legacyFollowTimeline: null }
  }

  private releaseSlider(visual: SliderVisual): void {
    visual.bodyShake.visible = false
    visual.pathStart = -1 // 下次取出时按新滑条重建几何与路径纹理
    visual.pathColourKind = -1
    visual.ticks.clear()
    visual.ball.visible = false
    visual.ballArgon.hide()
    visual.follow.visible = false
    for (const slot of visual.arrows) slot.hide()
    visual.follow.alpha = 1
    visual.tail.visible = false
    visual.tailOverlay.visible = false
    visual.tailFlash.visible = false
    visual.tailScale = 1
    visual.tail.alpha = 1
    visual.tailOverlay.alpha = 1
    visual.lastBodyAlpha = 1
    visual.lastTickAlphas.length = 0
    visual.tickReadCount = 0
    // 21e 1b-A2：失败掉落写在逐物件容器上，回池时复原成恒等；不清纹理、几何引用（回池不等于销毁）。
    resetFailDropTarget(visual.bodyContainer)
    resetFailDropTarget(visual.partsContainer)
    visual.bodyShake.position.x = 0 // 17b S2a：回池时摇晃复原成 0。
    visual.partsShake.position.x = 0
    this.sliderFreePool.push(visual)
  }

  // -----------------------------------------------------------------------------------------
  // 转盘
  // -----------------------------------------------------------------------------------------

  private renderSpinners(spinners: readonly OsuSpinnerState[], trackTimeMs: number, transform: PlayfieldTransform): void {
    const stillVisible = this.stillVisibleSpinners
    stillVisible.clear()
    const hdSpinner = this.visibility.hidden && !this.visibility.onlyFadeApproachCircles
    // 17b S2a 转盘读数的门：画的是内置转盘（Argon）才显示它的 RPM 读数。39f：门改成「画的是不是内置转盘」——选了新式或旧式（导入皮肤带 spinner-top / spinner-background）
    // 就不显示（旧版转盘有自己的 SPM 读数），两张都没有、画内置外观时显示。
    const showReadout = this.legacySpinner === null

    for (const s of spinners) {
      const appearAt = s.startTime - s.preemptMs
      // 22h-2：HD 下转盘淡出 0.3P（`OsuModHidden.cs:179-180`），可能长于默认的 200 ms，可见窗口随之延长。
      // 17f：内置外观的盘在判定后还有 320 ms 的结束动画（Hit 放大、Miss 缩小，`ArgonSpinnerDisc.cs:250-259`），比 200 ms 的淡出长，可见窗口要延到它播完。
      // 39f：旧版转盘整组 240 ms 淡出（`DrawableSpinner.cs:71`、`:190`），比 200 ms 长一点。
      const baseFadeOutMs = showReadout ? FADE_OUT_MS : LEGACY_FADE_OUT_MS
      const fadeOutMs = hdSpinner ? Math.max(baseFadeOutMs, OSU_HD_FADE_OUT_MULTIPLIER * s.preemptMs) : baseFadeOutMs
      const disappearAt = s.endTime + (showReadout ? Math.max(fadeOutMs, ARGON_SPINNER_END_MS) : fadeOutMs)
      if (trackTimeMs < appearAt || trackTimeMs > disappearAt) continue
      stillVisible.add(s.index)

      let visual = this.spinnerAssigned.get(s.index)
      if (!visual) {
        visual = this.acquireSpinner()
        this.spinnerAssigned.set(s.index, visual)
        visual.argon.reset(appearAt)
      }

      this.updateSpinnerVisual(visual, s, trackTimeMs, transform, hdSpinner, showReadout)
      if (this.failBook.active) this.applySpinnerFailDrop(visual, s, trackTimeMs, transform)
    }

    for (const [index, visual] of this.spinnerAssigned) {
      if (stillVisible.has(index)) continue
      this.spinnerAssigned.delete(index)
      this.releaseSpinner(visual)
    }
  }

  private updateSpinnerVisual(visual: SpinnerVisual, s: OsuSpinnerState, trackTimeMs: number, transform: PlayfieldTransform, hdSpinner: boolean, showReadout: boolean): void {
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

    visual.lastAlpha = alpha
    const legacy = visual.legacy
    if (legacy) {
      // 39f：导入皮肤的旧版转盘（官方 `LegacyNewStyleSpinner` / `LegacyOldStyleSpinner`）。整组透明度由它自己按官方时间线算（HD 结束后的淡出取代默认的 240 ms）。
      visual.argon.hide()
      const f = legacy.frame
      const origin = windowToPlayfield(0, 0) // 官方 640×480 窗口的左上角在游玩区坐标里的位置
      const originCanvas = transform.toCanvas(origin.x, origin.y)
      f.nowMs = trackTimeMs
      f.startMs = s.startTime
      f.endMs = s.endTime
      f.preemptMs = s.preemptMs
      f.fadeInMs = preemptToFadeInMs(s.preemptMs)
      f.hitStateMs = s.judged ? s.endTime : null
      f.hit = s.judged && s.result !== null && isHit(s.result)
      f.progress = s.spinsRequired === 0 ? 1 : clamp01(s.totalRotationDeg / 360 / s.spinsRequired)
      f.rotationDeg = s.dampedRotationDeg
      f.completedAtMs = s.completedAtMs
      f.completedFullSpins = s.completedFullSpins
      f.spinsRequired = s.spinsRequired
      f.maximumBonusSpins = s.maximumBonusSpins
      f.fullSpinTimesMs = s.fullSpinTimesMs
      f.ticks = s.ticks
      f.rpm = s.rpm
      f.originX = originCanvas.x
      f.originY = originCanvas.y
      f.canvasScale = transform.scale
      f.groupAlphaAfterEnd = hdSpinner && trackTimeMs > s.endTime ? osuHdSpinnerAlpha(trackTimeMs, s.endTime, s.preemptMs) : null
      legacy.update()
      visual.lastAlpha = legacy.root.alpha
    } else {
      // 17f：内置外观（没有导入皮肤的转盘）画 Argon 的结构。
      const f = visual.argon.frame
      f.nowMs = trackTimeMs
      f.times.startMs = s.startTime
      f.times.endMs = s.endTime
      f.times.preemptMs = s.preemptMs
      f.end = !s.judged ? 'idle' : s.result !== null && isHit(s.result) ? 'hit' : 'miss'
      // `DrawableSpinner.Progress`（`spinsRequired = 0` 的短转盘算已完成）。
      f.progress = s.spinsRequired === 0 ? 1 : clamp01(s.totalRotationDeg / 360 / s.spinsRequired)
      // `RotationTracker.Tracking` = `IsSpinnableTime && !Result.HasResult && 按着键`（`DrawableSpinner.cs:280`）。
      f.tracking = trackTimeMs >= s.startTime && trackTimeMs < s.endTime && !s.judged && (this.lastRuleset?.isCursorDownAt(trackTimeMs) ?? false)
      f.complete = s.completedAtMs !== null && trackTimeMs >= s.completedAtMs
      f.wholeRotations = Math.trunc(s.totalRotationDeg / 360)
      f.x = pos.x
      f.y = pos.y
      f.canvasScale = transform.scale
      f.alpha = alpha
      f.trackerRotationDeg = s.dampedRotationDeg
      f.completedFullSpins = s.completedFullSpins
      f.spinsRequired = s.spinsRequired
      f.maximumBonusSpins = s.maximumBonusSpins
      f.lastFullSpinChangeMs = s.lastFullSpinChangeMs
      visual.argon.update()
    }

    // 17b S2a RPM 读数（Argon `ArgonSpinner.cs:51-75`、`:108-128`）：数字顶端在转盘中心下方 60 个 osu 单位，标签在数字下方 30 个。
    // 数字取整（`Math.Truncate`，`:111`）；淡入按 `Result.TimeStarted` 起的 `HitObject.TimeFadeIn`（`:122-128`），再乘转盘自己的淡出。
    visual.rpmNumber.visible = showReadout
    visual.rpmLabel.visible = showReadout
    if (showReadout) {
      const readoutAlpha = spinnerRpmAlpha(s.timeStartedMs, trackTimeMs, preemptToFadeInMs(s.preemptMs)) * alpha
      visual.rpmNumber.text = spinnerRpmText(s.rpm)
      visual.rpmNumber.style.fontSize = 28 * transform.scale
      visual.rpmLabel.style.fontSize = 16 * transform.scale
      const readoutY = pos.y + 60 * transform.scale
      visual.rpmNumber.position.set(pos.x, readoutY)
      visual.rpmLabel.position.set(pos.x, readoutY + 30 * transform.scale)
      visual.rpmNumber.alpha = readoutAlpha
      visual.rpmLabel.alpha = readoutAlpha
    }
  }

  private acquireSpinner(): SpinnerVisual {
    const pooled = this.spinnerFreePool.pop()
    if (pooled) return pooled
    // 17b S2a RPM 读数（字号、字重照 Argon：28 与 16，SemiBold → 600；颜色默认白）。位置与字号每帧由 `updateSpinnerVisual` 写。
    const rpmNumber = this.nodes.text({ text: '0', style: { fill: 0xffffff, fontFamily: canvasFontFamily(), fontWeight: '600', fontSize: 28 } })
    const rpmLabel = this.nodes.text({ text: 'SPINS PER MINUTE', style: { fill: 0xffffff, fontFamily: canvasFontFamily(), fontWeight: '600', fontSize: 16 } })
    rpmNumber.anchor.set(0.5, 0)
    rpmLabel.anchor.set(0.5, 0)
    // 21e 1b-A2：转盘的逐物件容器（只在这里新建一次，回池不销毁）。
    const container = this.nodes.container()
    container.label = 'osu-spinner'
    // 17f：内置外观的 Argon 转盘；39f：导入皮肤的旧版转盘（两者只会有一个在画，`legacy` 为 null 时整个渲染器都是内置的）；RPM 读数在它们之上。
    const argon = new ArgonSpinnerView(this.nodes, this.spinnerColours)
    const legacy = this.legacySpinner ? new LegacySpinnerView(this.nodes, this.legacySpinner) : null
    container.addChild(argon.root)
    if (legacy) container.addChild(legacy.root)
    container.addChild(rpmNumber, rpmLabel)
    this.spinnerLayer.addChild(container)
    return { container, argon, legacy, lastAlpha: 0, rpmNumber, rpmLabel }
  }

  private releaseSpinner(visual: SpinnerVisual): void {
    visual.argon.hide()
    visual.legacy?.hide()
    visual.rpmNumber.visible = false
    visual.rpmLabel.visible = false
    resetFailDropTarget(visual.container) // 21e 1b-A2：同 `releaseSlider`
    this.spinnerFreePool.push(visual)
  }

  // -----------------------------------------------------------------------------------------
  // 17b S2a：摇晃（被挡回的按下）、跟随点、计数钩子
  // -----------------------------------------------------------------------------------------

  /** 本帧被挡回的按下按圆（含滑条头）分组。`rejectedPresses` 是只追加的历史（seek 时被截断），每帧从头重建；列表对象复用。 */
  private indexRejectedPresses(r: OsuRuleset): void {
    for (const list of this.rejectedPressesByCircle.values()) list.length = 0
    for (const p of r.rejectedPresses) {
      let list = this.rejectedPressesByCircle.get(p.circleIndex)
      if (!list) {
        list = []
        this.rejectedPressesByCircle.set(p.circleIndex, list)
      }
      list.push(p.timeMs)
    }
  }

  /** 摇晃位移，canvas 像素：`shakeOffsetAt` 给的是容器局部坐标（osu 单位），乘画布比例。没有被挡回的按下时为 0。 */
  private shakeOffsetCanvas(circleIndex: number, magnitudeOsuPx: number, trackTimeMs: number, transform: PlayfieldTransform): number {
    const presses = this.rejectedPressesByCircle.get(circleIndex)
    if (!presses || presses.length === 0) return 0
    return shakeOffsetAt(presses, trackTimeMs, SHAKE_DURATION_MS, magnitudeOsuPx) * transform.scale
  }

  /** 17b S2a 跟随点：每帧把 `followPointStateAt` 有值的点分配给精灵（池化），没有值的回池。 */
  private renderFollowPoints(r: OsuRuleset, trackTimeMs: number, transform: PlayfieldTransform): void {
    this.ensureFollowPoints(r)
    const points = this.followPoints
    const stillVisible = this.stillVisibleFollow
    stillVisible.clear()
    // 39m：导入皮肤带 `followpoint`（单张或 `-0` 起的帧序列，`create()` 里逐层取第一个答的）时画旧版跟随点：按每帧自己的显示尺寸（已按官方上限 128 × 64（`OBJECT_RADIUS` × 2、× 1）裁过）、帧动画从这个点自己的出现时刻起循环
    // （`GetAnimation("followpoint", …, startAtCurrentTime: false)`），帧长取皮肤的 `AnimationFramerate`；没带就是内置的 Argon 箭头（12 × 8，加色混合；已知偏离：官方此时由 classic 默认层答出旧版跟随点）。
    const legacyPoint = this.legacy.followPoint
    const builtinTexture = getSkinTextureSync('followpoint')
    const blend = legacyPoint === null ? 'add' : 'normal'
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!
      const state = followPointStateAt(p, trackTimeMs)
      if (!state) continue
      stillVisible.add(i)
      let sprite = this.followAssigned.get(i)
      if (!sprite) {
        sprite = this.acquireFollow()
        this.followAssigned.set(i, sprite)
      }
      const pos = transform.toCanvas(state.x, state.y)
      let widthOsuPx = ARGON_FOLLOW_POINT_WIDTH_OSU
      let heightOsuPx = ARGON_FOLLOW_POINT_HEIGHT_OSU
      if (legacyPoint === null) {
        setTextureIfChanged(sprite, builtinTexture)
      } else {
        const frame = legacyPoint.frames[legacyAnimationFrameIndex(trackTimeMs, p.fadeInMs, legacyPoint.frames.length, legacyPoint.frameLengthMs, true)]!
        setTextureIfChanged(sprite, frame.texture)
        widthOsuPx = frame.texture.width / frame.scale
        heightOsuPx = frame.texture.height / frame.scale
      }
      sprite.position.set(pos.x, pos.y)
      sprite.rotation = (p.rotationDeg * Math.PI) / 180
      sprite.width = widthOsuPx * state.scale * transform.scale
      sprite.height = heightOsuPx * state.scale * transform.scale
      sprite.alpha = state.alpha
      sprite.blendMode = blend
    }
    for (const [index, sprite] of this.followAssigned) {
      if (stillVisible.has(index)) continue
      this.followAssigned.delete(index)
      this.releaseFollow(sprite)
    }
  }

  /** 谱面换了（ruleset 的三个数组换了身份）时重建跟随点；旧的分配先全部回池，不让旧下标的精灵留到新连线上。 */
  private ensureFollowPoints(r: OsuRuleset): void {
    const src = this.followSource
    if (src && src.circles === r.circleStates && src.sliders === r.sliderStates && src.spinners === r.spinnerStates) return
    for (const [index, sprite] of this.followAssigned) {
      this.followAssigned.delete(index)
      this.releaseFollow(sprite)
    }
    this.followPoints = followPointsOf(r.circleStates, r.sliderStates, r.spinnerStates)
    this.followSource = { circles: r.circleStates, sliders: r.sliderStates, spinners: r.spinnerStates }
  }

  private acquireFollow(): Sprite {
    const pooled = this.followFreePool.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const sprite = this.nodes.sprite(getSkinTextureSync('followpoint'))
    sprite.anchor.set(0.5)
    this.followLayer.addChild(sprite)
    return sprite
  }

  private releaseFollow(sprite: Sprite): void {
    sprite.visible = false
    this.followFreePool.push(sprite)
  }

  /** 17b S2a 测试钩子 `window.__owOsuFeedbackStats()` 的读数：工厂的累计新建数，与每个池的 live / free。调用时才分配。 */
  private feedbackStatsSnapshot(): OsuFeedbackStatsSnapshot {
    const judgement = this.judgement.pools()
    return {
      created: this.nodes.created(),
      followCircleBuilds: this.followCircleBuilds,
      pools: {
        circle: { live: this.assigned.size, free: this.freePool.length + this.argonFreePool.length },
        slider: { live: this.sliderAssigned.size, free: this.sliderFreePool.length },
        spinner: { live: this.spinnerAssigned.size, free: this.spinnerFreePool.length },
        follow: { live: this.followAssigned.size, free: this.followFreePool.length },
        judgementText: judgement.text,
        judgementRing: judgement.ring,
        judgementDot: judgement.dot,
        judgementLighting: judgement.lighting,
      },
    }
  }

  /**
   * 17b S3 测试钩子 `window.__owOsuFeedback()` 的读数：在场的圆、滑条、转盘、跟随点、判定的当前 Pixi 状态（画布像素）。
   * 取值全部来自节点本身（`position`、`alpha`、`width` 等），不重算曲线；调用时才分配，渲染的逐帧路径不碰它。
   */
  private feedbackSnapshot(): OsuFeedbackSnapshot {
    const r = this.lastRuleset
    const k = this.transform.scale
    const circles: OsuCircleReading[] = []
    const sliders: OsuSliderReading[] = []
    const spinners: OsuSpinnerReading[] = []
    const followPoints: OsuFollowPointReading[] = []
    if (r) {
      for (const [index, v] of this.assigned) {
        const c = r.circleStates[index]
        if (!c) continue
        const base = {
          index,
          sliderHead: c.sliderRef !== null,
          accentTint: v.accent,
          dimTint: v.kind === 'argon' ? (v.piece.tint as number) : (v.overlay.tint as number),
          approachTint: v.approach.tint as number,
          approachAlpha: v.approach.alpha,
          x: v.container.position.x,
          y: v.container.position.y,
          shakeX: v.shakeBox.position.x,
          diameterPx: 2 * c.radius * k,
          numberAlpha: v.number.alpha,
          approachVisible: v.approach.visible,
          approachWidthPx: v.approach.width,
          rotation: v.container.rotation + v.shakeBox.rotation + (v.kind === 'argon' ? v.piece.rotation : 0),
          scaleX: v.container.scale.x * v.shakeBox.scale.x * (v.kind === 'argon' ? v.piece.scale.x : 1),
        }
        if (v.kind === 'legacy') {
          circles.push({
            ...base,
            kind: 'legacy',
            alpha: v.body.alpha,
            kiaiAlpha: 0,
            borderWidthPx: 0,
            borderBank: -1,
            borderTint: 0,
            borderAlpha: 0,
            outerFillVisible: false,
            outerFillAlpha: 0,
            outerGradientWidthPx: 0,
            outerGradientAlpha: 0,
            outerGradientTint: 0,
            flashAlpha: 0,
            flashWidthPx: 0,
            legacy: {
              bodyWidthPx: v.body.width,
              bodyTint: v.body.tint as number,
              numberTint: (v.glyphRow ? v.glyphRow.container.tint : v.number.tint) as number,
              overlayAlpha: v.overlay.alpha,
              overlayWidthPx: v.overlay.width,
              numberScale: v.glyphRow ? v.glyphRow.container.scale.x / (HITCIRCLE_TEXT_SCALE * (c.radius / OBJECT_RADIUS) * k) : v.number.scale.x,
              overlayChildIndex: v.shakeBox.children.indexOf(v.overlay),
              numberChildIndex: v.shakeBox.children.indexOf(v.glyphRow ? v.glyphRow.container : v.number),
              flash: {
                visible: v.flash.visible,
                alpha: v.flash.alpha,
                tint: v.flash.tint as number,
                blend: String(v.flash.blendMode),
                widthPx: v.flash.width,
                childIndex: v.shakeBox.children.indexOf(v.flash),
                siblingCount: v.shakeBox.children.length,
              },
            },
          })
        } else {
          circles.push({
            ...base,
            kind: 'argon',
            alpha: v.piece.alpha,
            kiaiAlpha: v.kiai.alpha,
            borderWidthPx: v.border.width / BORDER_SPRITE_RATIO,
            borderBank: BORDER_BANK_NAMES.findIndex((name) => getSkinTextureSync(name) === v.border.texture),
            borderTint: v.border.tint as number,
            borderAlpha: v.border.alpha,
            outerFillVisible: v.outerFill.visible,
            outerFillAlpha: v.outerFill.alpha,
            outerGradientWidthPx: v.outerGradient.width,
            outerGradientAlpha: v.outerGradient.alpha,
            outerGradientTint: v.outerGradient.tint as number,
            flashAlpha: v.flash.visible ? v.flash.alpha : 0,
            flashWidthPx: v.flash.width,
            legacy: null,
          })
        }
      }
      for (const [index, v] of this.sliderAssigned) {
        const s = r.sliderStates[index]
        if (!s) continue
        const unit = 2 * s.radius * k
        sliders.push({
          index,
          bodyShakeX: v.bodyShake.position.x,
          partsShakeX: v.partsShake.position.x,
          bodyAlpha: v.lastBodyAlpha,
          snakeStart: v.snakeStart,
          snakeEnd: v.snakeEnd,
          bodyTint: v.lastBodyTint,
          bodyBorderTint: v.lastBodyBorderTint,
          tailTint: v.tailColour,
          tailDimTint: v.tailOverlay.tint as number,
          bodyDimTint: v.bodyShake.tint as number,
          bodyFadeFilterAlpha: v.bodyShake.visible ? v.body.alpha : null,
          ballVisible: v.ballArgon.root.visible || v.ball.visible,
          ballX: v.ballArgon.root.visible ? v.ballArgon.root.position.x : v.ball.position.x,
          ballY: v.ballArgon.root.visible ? v.ballArgon.root.position.y : v.ball.position.y,
          ballWidthPx: v.ball.width,
          ballTint: v.ball.tint as number,
          ballFrame: this.legacy.sliderBall && v.ball.visible ? this.legacy.sliderBall.frames.findIndex((f) => f.texture === v.ball.texture) : -1,
          followVisible: v.follow.visible,
          followScale: v.follow.width / unit,
          followAlpha: v.follow.alpha,
          followBlend: String(v.follow.blendMode),
          tailVisible: v.tail.visible,
          tailAlpha: v.tail.alpha,
          followFrame: this.legacy.followCircle && v.follow.visible ? this.legacy.followCircle.frames.findIndex((f) => f.texture === v.follow.texture) : -1,
          tailScale: v.tailScale,
          tailFlashAlpha: v.tailFlash.visible ? v.tailFlash.alpha : 0,
          argonBall: v.ballArgon.root.visible ? { ...v.ballArgon.reading } : null,
          arrows: v.arrows.filter((slot) => slot.used).map((slot) => ({ ...slot.reading })),
          ticks: v.tickReads.slice(0, v.tickReadCount).map((t) => ({ ...t })),
        })
      }
      for (const [index, v] of this.spinnerAssigned) {
        if (!r.spinnerStates[index]) continue
        spinners.push({
          index,
          rpmText: v.rpmNumber.text,
          labelText: v.rpmLabel.text,
          rpmVisible: v.rpmNumber.visible,
          rpmAlpha: v.rpmNumber.alpha,
          alpha: v.lastAlpha,
          argon: v.argon.root.visible ? { ...v.argon.reading } : null,
          legacy: v.legacy && v.legacy.root.visible ? v.legacy.read() : null,
        })
      }
      for (const sprite of this.followAssigned.values()) {
        followPoints.push({
          x: sprite.position.x,
          y: sprite.position.y,
          alpha: sprite.alpha,
          rotationDeg: (sprite.rotation * 180) / Math.PI,
          widthPx: sprite.width,
          heightPx: sprite.height,
          blend: String(sprite.blendMode),
          frame: this.legacy.followPoint ? this.legacy.followPoint.frames.findIndex((f) => f.texture === sprite.texture) : -1,
        })
      }
    }
    return {
      trackTimeMs: this.lastTrackTimeMs,
      canvasScale: k,
      circles,
      sliders,
      spinners,
      followPoints,
      judgements: this.judgement.readings(),
      lightings: this.judgement.lightingReadings(),
    }
  }

  /** 导入皮肤那一路的命中圈（17b 之前的写法）。17b S2b 只改了一处：miss 的淡出取 `missAlphaAt('circle')`（线性 100 ms、原地、不放大、不旋转，`DrawableHitCircle.cs:220-222`，与皮肤无关）。 */
  private updateVisual(visual: LegacyCircleVisual, c: OsuCircleState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const pos = transform.toCanvas(c.x, c.y)
    visual.container.position.set(pos.x, pos.y)
    // 17b S2a 摇晃（官方 `DrawableHitCircle.cs:154-155` 调 `Shake()`，`:72-75` 的 `ShakeContainer` 在 `scaleContainer` 里面，所以振幅 8 乘圆的 Scale）。
    // 只写内层 shakeBox 的 X；物件容器的位置是 21e 失败掉落写的地方，这里不碰。
    visual.shakeBox.position.x = this.shakeOffsetCanvas(c.index, SHAKE_MAGNITUDE_PX * (c.radius / OBJECT_RADIUS), trackTimeMs, transform)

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
    // 39m：命中后数字的缩放（版本 ≤ 1.0 与圆一起放大到 1.4，其余 1）；下面命中那一支写，其余情况恒 1。
    let numberScale = 1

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
    // #123：`CirclePiece.FadeInFromZero(TimeFadeIn)`（`DrawableHitCircle.cs:188`）作用在 CirclePiece 上，判定后的淡出作用在别处（miss：DrawableHitCircle 本身 `:221`；
    // 命中：`LegacyMainCirclePiece` 里的精灵），所以判定后淡入照样往下走，屏上 alpha = 淡入（或 HD 曲线）× 判定后的淡出。
    // 滑条头是滑条的孩子，再乘滑条结束后的 240 ms 淡出（`DrawableSlider.cs:365`，同 `updateArgonCircle`）。
    const fadeInProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.fadeInMs))
    const baseAlpha = (hd ? hdBodyAlpha : fadeInProgress) * (c.sliderRef !== null ? missAlphaAt('sliderBody', c.sliderRef.endTime, trackTimeMs) : 1)
    // #123：出场压暗（`DrawableOsuHitObject.cs:116-120`，作用在 CirclePiece：圆、overlay、数字、kiai 闪；approach 圈不在里面，`DrawableHitCircle.cs:36`）。
    const dim = osuDimTintAt(trackTimeMs, c.time - c.preemptMs, c.preemptMs)
    visual.body.tint = multiplyRgb(visual.accent, dim)
    visual.overlay.tint = dim
    visual.number.tint = dim
    if (visual.glyphRow) visual.glyphRow.container.tint = dim
    visual.flash.tint = multiplyRgb(visual.flashColour, dim)

    if (!c.judged) {
      const fadeInMs = hd ? hdFadeInMs : c.fadeInMs
      const approachProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.preemptMs))
      const bodyAlpha = baseAlpha

      visual.body.alpha = bodyAlpha
      visual.overlay.alpha = bodyAlpha
      visual.number.alpha = bodyAlpha
      if (visual.glyphRow) visual.glyphRow.container.alpha = bodyAlpha
      this.writeLegacyFlash(visual, bodySize.width, bodySize.height, 1, bodyAlpha)

      if (hd && osuHdHidesApproachCircle(increasedVisibility)) {
        visual.approach.visible = false
      } else {
        visual.approach.visible = true
        visual.approach.alpha = 0.9 * clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, Math.min(2 * fadeInMs, c.preemptMs))) * approachStartFadeAt(trackTimeMs, c.time)
        const approachScale = 4 - 3 * approachProgress // 官方 ApproachCircle: Scale 4 → 1，线性
        visual.approach.width = visual.approach.height = diameterCanvasPx * approachScale * this.frameApproachCanvasRatio
      }
    } else {
      // 判定已定型：approach circle 立即隐藏（官方 `ApproachCircle.Expire(true)`），
      // 本体按结果做一次短促的淡出反馈；miss 额外做一次轻微放大，与命中区分开。
      // 22h-2：HD 下本体 alpha = HD 曲线 × 判定淡出（嵌套 alpha 的结构类比；HD 曲线在 `S−0.3P` 已到 0，判定时刻通常已不可见）。
      visual.approach.visible = false
      const isMiss = c.result === HitResult.Miss
      if (isMiss) {
        // 17b S2b：miss = 原地线性淡出 100 ms，不放大（此前的 `1 + 0.15 × p` 放大官方没有），也不旋转。`judgedAtMs` 是判定时刻（官方 `HitStateUpdateTime`）。
        const missAlpha = missAlphaAt('circle', c.judgedAtMs ?? c.time, trackTimeMs) * baseAlpha
        visual.body.alpha = missAlpha
        visual.overlay.alpha = missAlpha
        visual.number.alpha = missAlpha
        if (visual.glyphRow) visual.glyphRow.container.alpha = missAlpha
        this.writeLegacyFlash(visual, bodySize.width, bodySize.height, 1, missAlpha)
      } else {
        // 39m：命中后的变换照官方 `LegacyMainCirclePiece.updateStateTransforms`（`:160-193`），从判定时刻（`HitStateUpdateTime`）起：圆与 overlay 240 ms 线性淡出、
        // 放大到 1.4（Out）；数字按皮肤 `Version` 走（大于 1.0 只淡出 60 ms 不放大，否则与圆同步）。再乘 HD 的曲线。kiai 闪是圆的子层，跟着圆淡出与放大。
        const st = this.legacyHit
        const hitMs = c.judgedAtMs ?? c.time
        writeLegacyHitCircle(st, hitMs, this.legacy.version, trackTimeMs, this.hitAnimations)
        // #10 A4：「打击动画」关时整个圆圈（含数字）再乘 60 ms Out 淡出（`DrawableHitCircle.cs:221-222`）；开时恒 1。
        const wholeAlpha = this.hitAnimations ? 1 : hitAnimationsOffFadeAlpha(hitMs, trackTimeMs)
        const bodyAlpha = st.bodyAlpha * baseAlpha * wholeAlpha
        visual.body.alpha = bodyAlpha
        visual.overlay.alpha = bodyAlpha
        visual.number.alpha = st.numberAlpha * baseAlpha * wholeAlpha
        if (visual.glyphRow) visual.glyphRow.container.alpha = st.numberAlpha * baseAlpha * wholeAlpha
        visual.body.width = bodySize.width * st.bodyScale
        visual.body.height = bodySize.height * st.bodyScale
        visual.overlay.width = overlaySize.width * st.bodyScale
        visual.overlay.height = overlaySize.height * st.bodyScale
        numberScale = st.numberScale
        this.writeLegacyFlash(visual, bodySize.width, bodySize.height, st.bodyScale, bodyAlpha)
      }
    }
    visual.number.scale.set(numberScale)
    if (visual.glyphRow) {
      // 39e：皮肤字形整体乘 0.8（`OsuLegacySkinTransformer.cs:259`，stable 对命中圈字体一律乘 0.8），再乘圈身缩放（父层的 CS 缩放 = 半径 / OBJECT_RADIUS）与画布缩放；
      // 字形行自己只给局部尺寸（单字上限 320 在装字形表时已裁，乘 0.8 后 256 = 2 倍圈直径）。39m：命中后版本 ≤ 1.0 的数字再乘 `numberScale`。
      visual.glyphRow.container.scale.set(HITCIRCLE_TEXT_SCALE * (c.radius / OBJECT_RADIUS) * transform.scale * numberScale)
      visual.number.visible = false
    }
  }

  /** 39m：旧版命中圈的 kiai 闪。圆图的加色副本（同圆的纹理与尺寸，随圆一起缩放与淡出，`LegacyKiaiFlashingDrawable` 是 `CircleSprite` 的子层），alpha = 本帧闪光值 × 圆的 alpha。 */
  private writeLegacyFlash(visual: LegacyCircleVisual, width: number, height: number, scale: number, bodyAlpha: number): void {
    const flash = visual.flash
    const alpha = this.frameLegacyKiaiAlpha * bodyAlpha
    flash.visible = alpha > 0
    flash.alpha = alpha
    if (alpha <= 0) return
    setTextureIfChanged(flash, visual.body.texture)
    flash.width = width * scale
    flash.height = height * scale
    flash.alpha = alpha
  }

  /**
   * 内置那一路的命中圈（17b S2b，Argon，`ArgonMainCirclePiece.cs`）。每帧把所有层的位置、尺寸、透明度、颜色都写一遍（不留上一次使用的残留，池化对象取出就是干净的）。
   *
   * 尺寸：各层的纹理都画在官方的 128 × 128 画布里（`argonCircle*`，闪光是 218），所以一层的尺寸 = 它在官方里的直径 × `unit`（画布像素 / 官方单位）。
   * 命中后的各层变换全部取 `writeArgonHitCircle`（设置「命中光效」（69）在命中那一刻读：开 = 闪光常亮、发光半径 1.2 倍、整圈 800 ms 淡出；关 = 闪光 150 ms 后再 150 ms 淡出、发光半径 0.6 倍、整圈 640 ms 淡出，`:214-229`、`:271`），边框尺寸与颜色取 `argonBorderSizeAt`、`argonBorderColourAt`。
   * 整个圈的淡出（`:219` 的 `this.FadeOut(800, OutQuad)`）写在 `piece.alpha`，乘上物件自己的淡入 / HD / miss 淡出 / 所属滑条的淡出。
   * 滑条头不画外填充（`OsuArgonSkinTransformer.cs:49,52`：`ArgonMainCirclePiece(false)`）。
   * 已知的近似：(1) 边框的粗细：官方 `RingPiece` 的边宽固定、`ResizeTo` 只改外径（`ArgonMainCirclePiece.cs:195`），Pixi 的精灵整体缩放会让环变细，所以边框做成 `ARGON_BORDER_BANK_COUNT` 档厚度不同的纹理，
   * 缩放时按当前外径比换档（见 `osuTextures.ts` 的厚度档说明），屏上边宽与 `BORDER_THICKNESS × 缩放` 的偏差不超过 2.35%（半个档距 0.019 / 最小档的外径比 0.81；不分档时最大偏差 −19.1%），每帧不分配、不重建几何；
   * (2) 外渐变变白用整张图乘一个 tint，下端那 9% 的灰度差（`Darken(0.1)`）在变白后仍在，官方是四角都过渡到纯白（80 ms 窗口，之后 150 ms 淡出，且被加色闪光盖住）。S3 浏览器段看。
   */
  private updateArgonCircle(v: ArgonCircleVisual, c: OsuCircleState, trackTimeMs: number, transform: PlayfieldTransform): void {
    const pos = transform.toCanvas(c.x, c.y)
    v.container.position.set(pos.x, pos.y)
    v.shakeBox.position.x = this.shakeOffsetCanvas(c.index, SHAKE_MAGNITUDE_PX * (c.radius / OBJECT_RADIUS), trackTimeMs, transform)

    const diameterCanvasPx = 2 * c.radius * transform.scale
    const unit = diameterCanvasPx / ARGON_CIRCLE_SIZE
    const accent = v.accent

    // 22h-2：HD，同 `updateVisual`。
    const hd = this.visibility.hidden
    const increasedVisibility = hd && this.visibility.increaseFirstObjectVisibility && c.index === 0
    const hdFadeInMs = OSU_HD_FADE_IN_MULTIPLIER * c.preemptMs
    const hdBodyAlpha = !hd
      ? 1
      : this.visibility.onlyFadeApproachCircles
        ? clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, hdFadeInMs))
        : osuHdCircleAlpha(trackTimeMs, c.time, c.preemptMs)

    // #123：淡入（`DrawableHitCircle.cs:188`，作用在 CirclePiece）判定后照样往下走：miss 的 `this.FadeOut(100)`（`:221`）作用在 DrawableHitCircle，
    // 命中的 `this.FadeOut(...)`（`ArgonMainCirclePiece.cs:219,228`）作用在 CirclePiece 里面的 ArgonMainCirclePiece，都不是同一个 Drawable 的 alpha。
    // 每层的 alpha 沿树相乘，所以屏上 = 淡入（或 HD 曲线）× 判定后的淡出；「新的淡出从它开始那一刻的当前值起算」在这里就是这个乘积。
    const fadeInProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.fadeInMs))
    const baseAlpha = hd ? hdBodyAlpha : fadeInProgress
    let objectAlpha: number
    let hitMs = 0
    let hit = false
    if (!c.judged) {
      const fadeInMs = hd ? hdFadeInMs : c.fadeInMs
      const approachProgress = clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, c.preemptMs))
      objectAlpha = baseAlpha
      if (hd && osuHdHidesApproachCircle(increasedVisibility)) {
        v.approach.visible = false
      } else {
        v.approach.visible = true
        v.approach.alpha = 0.9 * clamp01((trackTimeMs - (c.time - c.preemptMs)) / Math.max(1, Math.min(2 * fadeInMs, c.preemptMs))) * approachStartFadeAt(trackTimeMs, c.time)
        const approachScale = 4 - 3 * approachProgress // 官方 ApproachCircle: Scale 4 → 1，线性
        v.approach.width = v.approach.height = diameterCanvasPx * approachScale * this.frameApproachCanvasRatio
      }
    } else {
      // 判定已定型：approach circle 立即隐藏（官方 `ApproachCircle.Expire(true)`）。
      v.approach.visible = false
      const judgedAtMs = c.judgedAtMs ?? c.time
      if (c.result === HitResult.Miss) {
        // miss：只有物件整体 100 ms 线性淡出（`DrawableHitCircle.cs:220-222`），圈里的各层不动（`ArgonMainCirclePiece.cs:158` 的 switch 只有 Hit 一支）。
        objectAlpha = missAlphaAt('circle', judgedAtMs, trackTimeMs) * baseAlpha
      } else {
        hit = true
        hitMs = judgedAtMs
        objectAlpha = baseAlpha
      }
    }
    // 滑条头是滑条的孩子，滑条结束后整体 240 ms 淡出（`DrawableSlider.cs:351-355`），头圈跟着。
    if (c.sliderRef !== null) objectAlpha *= missAlphaAt('sliderBody', c.sliderRef.endTime, trackTimeMs)

    let st: MutableArgonHitCircleState | null = null
    if (hit) {
      // 69：设置「命中光效」在命中那一刻读（官方 `:214` 的 `configHitLighting.Value`），之后改设置不影响这个圈；换了判定（seek 撤销后重判）会重读。
      if (v.hitLighting === null) v.hitLighting = getSetting(SETTINGS_SCHEMA.hitLighting)
      st = this.hitState
      writeArgonHitCircle(st, hitMs, v.hitLighting, trackTimeMs)
    } else {
      v.hitLighting = null
    }
    // #10 A4：「打击动画」关时整个物件再乘 60 ms Out 淡出（`DrawableHitCircle.cs:221-222`，作用在 DrawableHitCircle 上，与圈内 800 / 640 ms 的淡出沿树相乘）。
    const hitOffFade = hit && !this.hitAnimations ? hitAnimationsOffFadeAlpha(hitMs, trackTimeMs) : 1
    v.piece.alpha = objectAlpha * (st ? st.wholeAlpha : 1) * hitOffFade
    // #123：出场压暗（`DrawableOsuHitObject.cs:116-120`）作用在 CirclePiece（`DrawableHitCircle.cs:36`）：整个 ArgonMainCirclePiece 的颜色乘它（容器 tint 沿树相乘）；approach 是 piece 的兄弟，不压暗。
    v.piece.tint = osuDimTintAt(trackTimeMs, c.time - c.preemptMs, c.preemptMs)

    // 外填充（滑条头没有，`:65-72`、`OsuArgonSkinTransformer.cs:49,52`）与内层（内渐变 + 内填充，一起 150 ms 淡出）。
    v.outerFill.visible = c.sliderRef === null
    v.outerFill.alpha = st ? st.fillAlpha : 1
    v.outerFill.width = v.outerFill.height = diameterCanvasPx
    v.inner.alpha = st ? st.fillAlpha : 1
    v.inner.width = v.inner.height = diameterCanvasPx

    // 外渐变：延迟 12.5 ms 后缩到 0.8、变白、再淡出（`:204-211`）。变白在线性 RGB 里插值（`Interpolation.cs:224-281`）。
    v.outerGradient.alpha = st ? st.outerGradientAlpha : 1
    v.outerGradient.width = v.outerGradient.height = diameterCanvasPx * (st ? st.outerGradientSizeRatio : 1)
    v.outerGradient.tint = st ? lerpColourViaLinearRgb(accent, 0xffffff, st.outerGradientWhite) : accent

    // kiai 光：加色、峰值 0.25 取 `kiaiFlashAlphaAt`（`KiaiFlash.cs`）；命中后随整体缩小并 150 ms 淡出（`:199-200`）。
    v.kiai.alpha = this.frameKiaiAlpha * (st ? st.kiaiAlpha : 1)
    v.kiai.width = v.kiai.height = diameterCanvasPx * (st ? st.kiaiSizeRatio : 1)

    // 数字：Bold 52，Y = −2（`:92-98`）；命中后 75 ms 淡出（`:174`）。
    v.number.alpha = st ? st.numberAlpha : 1
    const numberFontSize = 52 * unit
    if (v.number.style.fontSize !== numberFontSize) v.number.style.fontSize = numberFontSize
    v.number.position.set(0, -2 * unit)
    if (v.glyphRow) {
      // 39e：皮肤带命中圈数字字体时字形行取代内置数字（缩放同 `updateVisual`；alpha 同内置数字，命中后 75 ms 淡出）。
      v.glyphRow.container.alpha = st ? st.numberAlpha : 1
      v.glyphRow.container.scale.set(HITCIRCLE_TEXT_SCALE * (c.radius / OBJECT_RADIUS) * transform.scale)
      v.number.visible = false
    }

    // 闪光：加色，命中后 150 ms 淡入（`:214-229`）；设置「命中光效」开：发光图画布 218（圆 64 + 发光 76.8 两侧）、之后一直亮到整圈淡出；
    // 关：发光半径 0.6 倍（画布 142）、150 ms 后再 150 ms 淡出（`:221-229`、`:271`）。
    const flashAlpha = st ? st.flashAlpha : 0
    v.flash.visible = flashAlpha > 0
    v.flash.alpha = flashAlpha
    if (v.hitLighting === false) {
      setTextureIfChanged(v.flash, getSkinTextureSync('argon-circle-flash-dim'))
      v.flash.width = v.flash.height = ARGON_FLASH_CANVAS_DIM * unit
    } else {
      setTextureIfChanged(v.flash, getSkinTextureSync('argon-circle-flash'))
      v.flash.width = v.flash.height = ARGON_FLASH_CANVAS * unit
    }

    // 边框：命中后缩到 0.8 × 128 + 边厚（`:195`），颜色从白过渡到强调色、竖向 alpha 渐变 0.5 → 0（`:186-191`，拆成两层，见 `splitVerticalAlpha`）。
    // 粗细不随外径变（`RingPiece` 的边宽固定）：按当前外径比选厚度档的纹理（`osuTextures.ts` 的厚度档说明），两层用同一档。
    if (hit) {
      const b = this.borderColour
      writeArgonBorderColour(b, hitMs, trackTimeMs)
      const split = this.borderSplit
      splitVerticalAlphaInto(split, b.topAlpha, b.bottomAlpha)
      const colour = lerpColourViaLinearRgb(0xffffff, accent, b.colourMix)
      const sizeOsu = argonBorderSizeAt(hitMs, trackTimeMs)
      const size = sizeOsu * unit
      const bank = argonBorderBankIndex(sizeOsu / ARGON_CIRCLE_SIZE)
      setTextureIfChanged(v.border, getSkinTextureSync(BORDER_BANK_NAMES[bank]!))
      setTextureIfChanged(v.borderFade, getSkinTextureSync(BORDER_FADE_BANK_NAMES[bank]!))
      // #123：边框贴图四周留了透明边（`ARGON_BORDER_CANVAS` = 外径 128 + 2 × 3），精灵按画布边长放大，屏上外径仍是 `size`。
      const spriteSize = size * BORDER_SPRITE_RATIO
      v.border.width = v.border.height = spriteSize
      v.border.tint = colour
      v.border.alpha = split.flat
      v.borderFade.visible = split.gradient > 0
      v.borderFade.width = v.borderFade.height = spriteSize
      v.borderFade.tint = colour
      v.borderFade.alpha = split.gradient
    } else {
      setTextureIfChanged(v.border, getSkinTextureSync(BORDER_BANK_NAMES[0]!))
      setTextureIfChanged(v.borderFade, getSkinTextureSync(BORDER_FADE_BANK_NAMES[0]!))
      v.border.width = v.border.height = diameterCanvasPx * BORDER_SPRITE_RATIO
      v.border.tint = 0xffffff
      v.border.alpha = 1
      v.borderFade.visible = false
    }
  }

  private acquire(argon: boolean): CircleVisual {
    if (argon) {
      const pooled = this.argonFreePool.pop()
      if (pooled) {
        pooled.container.visible = true // release() 里把它藏起来了，重新派上用场时要显式翻回来
        return pooled
      }
      return this.createArgonCircle()
    }
    const pooled = this.freePool.pop()
    if (pooled) {
      pooled.container.visible = true // release() 里把它藏起来了，重新派上用场时要显式翻回来
      return pooled
    }

    const container = this.nodes.container()
    // 17b S2a 摇晃：内层 shakeBox，四个叶子（approach、body、overlay、number）的绘制顺序与改前一致。
    const shakeBox = this.nodes.container()
    const approach = this.nodes.sprite(getSkinTextureSync('approachcircle'))
    const body = this.nodes.sprite(getSkinTextureSync('hitcircle'))
    const overlay = this.nodes.sprite(getSkinTextureSync('hitcircleoverlay'))
    const number = this.nodes.text({ text: '', style: { fill: 0xffffff, fontFamily: canvasFontFamily(), fontWeight: 'bold' } })
    for (const s of [approach, body, overlay, number]) {
      s.anchor.set(0.5)
    }
    // 39g：`HitCircleOverlayAboveNumber`（`LegacyMainCirclePiece.cs:119-122`，缺省 true）：overlay 画在数字之上；声明 0 时数字在 overlay 之上。
    if (this.legacy.overlayAboveNumber) shakeBox.addChild(approach, body, number)
    else shakeBox.addChild(approach, body, overlay, number)
    // 39e：皮肤字形行紧跟在内置数字之后（同一层级位置）；皮肤没带命中圈数字字体时不建它（`hitCircleFont` 为 null），圈的结构与 39e 之前相同。
    const glyphRow = this.createHitCircleGlyphRow(shakeBox)
    if (this.legacy.overlayAboveNumber) shakeBox.addChild(overlay)
    // 39m：kiai 闪排在最后，盖在 overlay 与数字（含字形行）之上。
    const flash = this.nodes.sprite(getSkinTextureSync('hitcircle'))
    flash.anchor.set(0.5)
    flash.blendMode = 'add' // `LegacyKiaiFlashingDrawable.cs:36` Blending = Additive
    flash.visible = false
    shakeBox.addChild(flash)
    container.addChild(shakeBox)
    this.objectsLayer.addChild(container)
    this.approachLayer.attach(approach) // 326：同内置那一路。
    return { kind: 'legacy', container, shakeBox, approach, body, overlay, number, glyphRow, flash, accent: 0xffffff, flashColour: 0xffffff }
  }

  /** 39e：命中圈数字的皮肤字形行（皮肤没带字体时为 null）。命中圈数字不定宽（只有分数、准确率定宽，`LegacySpriteText` 的 FixedWidth 由调用方给）。 */
  private createHitCircleGlyphRow(parent: Container): LegacyGlyphRow | null {
    if (!this.hitCircleFont) return null
    const glyphRow = new LegacyGlyphRow(this.hitCircleFont, false)
    parent.addChild(glyphRow.container)
    return glyphRow
  }

  /** 内置命中圈的节点结构：`container > shakeBox > [approach, piece > [outerFill, outerGradient, inner, kiai, number, (glyphRow), flash, border, borderFade]]`（层序见 `ArgonCircleVisual`）。 */
  private createArgonCircle(): ArgonCircleVisual {
    const container = this.nodes.container()
    const shakeBox = this.nodes.container()
    const piece = this.nodes.container()
    const approach = this.nodes.sprite(getSkinTextureSync('approachcircle'))
    const outerFill = this.nodes.sprite(getSkinTextureSync('argon-circle-outerfill'))
    const outerGradient = this.nodes.sprite(getSkinTextureSync('argon-circle-outergradient'))
    const inner = this.nodes.sprite(getSkinTextureSync('argon-circle-inner'))
    const kiai = this.nodes.sprite(getSkinTextureSync('argon-circle-kiai'))
    const number = this.nodes.text({ text: '', style: { fill: 0xffffff, fontFamily: canvasFontFamily(), fontWeight: 'bold' } })
    const flash = this.nodes.sprite(getSkinTextureSync('argon-circle-flash'))
    const border = this.nodes.sprite(getSkinTextureSync('argon-circle-border'))
    const borderFade = this.nodes.sprite(getSkinTextureSync('argon-circle-borderfade'))
    for (const s of [approach, outerFill, outerGradient, inner, kiai, number, flash, border, borderFade]) s.anchor.set(0.5)
    kiai.blendMode = 'add' // `KiaiFlash.cs:21` Blending = Additive
    flash.blendMode = 'add' // `ArgonMainCirclePiece.cs:250` FlashPiece Blending = Additive
    piece.addChild(outerFill, outerGradient, inner, kiai, number)
    // 39e：皮肤带命中圈数字字体时，字形行取代内置数字（同一层级位置，闪光与边框仍在它之上）。
    const glyphRow = this.createHitCircleGlyphRow(piece)
    piece.addChild(flash, border, borderFade)
    shakeBox.addChild(approach, piece)
    container.addChild(shakeBox)
    this.objectsLayer.addChild(container)
    this.approachLayer.attach(approach) // 326：approach 只在 approach 层画，见 `approachLayer` 的注释。
    return { kind: 'argon', container, shakeBox, approach, number, glyphRow, piece, outerFill, outerGradient, inner, kiai, flash, border, borderFade, accent: 0xffffff, hitLighting: null }
  }

  private release(visual: CircleVisual): void {
    // 先同步重置再入队（16 号票正文验收条件）：下次 acquire() 拿到手时不会带着上一次使用的
    // 可见性/透明度残留。容器本身必须隐藏——它不会被从 stage 移除（见 acquire()，addChild 只
    // 发生一次），停在池里的这段时间如果还 visible=true，会在画面上留下一个悬空的、位置/透明度
    // 都停在"最后一次使用时那一刻"的残影命中圈，直到它被下一次 acquire() 复用并重新定位为止。
    visual.container.visible = false
    visual.approach.alpha = 1
    visual.approach.visible = true
    visual.number.alpha = 1
    if (visual.glyphRow) visual.glyphRow.container.alpha = 1
    visual.shakeBox.position.x = 0 // 17b S2a：回池时摇晃复原成 0（同下面的掉落复原，不清纹理）。
    if (visual.kind === 'legacy') {
      visual.body.alpha = 1
      visual.overlay.alpha = 1
      visual.overlay.visible = true
      visual.flash.visible = false
      visual.number.scale.set(1)
    } else {
      // 17b S2b：内置那一路的各层每帧都由 `updateArgonCircle` 全写一遍，这里只复原会影响下次取出时第一帧之前状态的整体量。
      visual.piece.alpha = 1
      visual.hitLighting = null
      visual.outerFill.visible = true
      visual.flash.visible = true
      visual.borderFade.visible = true
    }
    // 21e 1b-A2：失败掉落写在这个容器上（pivot / position / rotation / scale），回池时复原成恒等；不清纹理、几何引用（回池不等于销毁）。
    // position 下一次 `acquire()` 之后由 `updateVisual` 重写，rotation / scale / pivot 只有这里和 `setFailDrop(null)` 会复原。
    resetFailDropTarget(visual.container)
    if (visual.kind === 'legacy') this.freePool.push(visual)
    else this.argonFreePool.push(visual)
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
      this.spinnerLayer.alpha = 1 // 330：同物件层（转盘层乘的是物件层的 alpha）。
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

  /** 全部销毁：物件可视对象先全部收掉（`releaseObjectVisuals`），再销毁判定层、钩子、光标层与各层容器。 */
  dispose(): void {
    this.releaseObjectVisuals()

    // 17b S2b：判定层的节点（文字、环、圆点）先销毁，再销毁它们所在的容器。
    this.judgement.dispose()

    // 22h-2：钩子成对卸载；FL 层先销毁；物件层此时已空（上面逐个销毁的子节点销毁时已从它摘下）。
    this.removeVisibilityHook()
    this.removeFailDropHook()
    this.removeFeedbackStatsHook()
    this.removeFeedbackHook()
    this.removeLegacyGlyphHook()
    this.flField?.dispose()
    this.replayAnalysis?.dispose()
    this.replayAnalysis = null
    this.cursorLayer.dispose()
    this.spinnerLayer.destroy({ children: false })
    this.followLayer.destroy({ children: false })
    this.judgementBelow.destroy({ children: false })
    this.objectsLayer.destroy({ children: false })
    this.judgementAbove.destroy({ children: false })
    this.approachLayer.destroy({ children: false }) // 326：approach 已在 `releaseObjectVisuals` 里逐个销毁（先于这里），层本身最后摘掉。
  }

  /** 物件可视对象（圆、滑条、转盘、跟随点）全部收掉：正在显示的先并入池，再排空整个池——排空条件是"池里还有东西"（`pool.length`），
   *  不是固定次数（`acquire()` 在池空时会静默新建，用固定次数排空会变成边排空边造）。`dispose` 与 48u 换层（`applySkinParts`：贴图与连击色是取出时写的）共用。 */
  private releaseObjectVisuals(): void {
    for (const visual of this.assigned.values()) this.release(visual)
    this.assigned.clear()

    while (this.freePool.length > 0) {
      const visual = this.freePool.pop()!
      // 皮肤纹理是共享缓存，`destroy()` 默认参数（texture:false）不会连坐销毁它；`container`
      // 自己不持有纹理，`destroy({children:false})` 只是把它从场景图摘掉，孩子逐个显式销毁。
      visual.container.destroy({ children: false })
      visual.shakeBox.destroy({ children: false })
      visual.body.destroy()
      visual.overlay.destroy()
      visual.flash.destroy()
      visual.approach.destroy()
      visual.number.destroy()
      visual.glyphRow?.destroy() // 只销毁字形精灵，不销毁共享的字形纹理
    }
    // 17b S2b：内置那一路的圈，同样先子后父逐个销毁。
    while (this.argonFreePool.length > 0) {
      const visual = this.argonFreePool.pop()!
      visual.outerFill.destroy()
      visual.outerGradient.destroy()
      visual.inner.destroy()
      visual.kiai.destroy()
      visual.number.destroy()
      visual.flash.destroy()
      visual.border.destroy()
      visual.borderFade.destroy()
      visual.approach.destroy()
      visual.piece.destroy({ children: false })
      visual.shakeBox.destroy({ children: false })
      visual.container.destroy({ children: false })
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
      visual.ballArgon.destroy()
      visual.follow.destroy()
      for (const slot of visual.arrows) slot.destroy()
      visual.tail.destroy()
      visual.tailOverlay.destroy()
      visual.tailFlash.destroy()
      // 21e 1b-A2：孩子都已单独销毁（从容器上摘下），再销毁逐物件容器本身（先子后父）。
      visual.bodyShake.destroy({ children: false })
      visual.partsShake.destroy({ children: false })
      visual.bodyContainer.destroy({ children: false })
      visual.partsContainer.destroy({ children: false })
    }

    for (const visual of this.spinnerAssigned.values()) this.releaseSpinner(visual)
    this.spinnerAssigned.clear()
    while (this.spinnerFreePool.length > 0) {
      const visual = this.spinnerFreePool.pop()!
      visual.legacy?.destroy()
      visual.rpmNumber.destroy()
      visual.rpmLabel.destroy()
      visual.container.destroy({ children: false })
    }

    // 17b S2a：跟随点的精灵共用同一张皮肤纹理，`destroy()` 不传参数不销毁纹理。
    for (const sprite of this.followAssigned.values()) this.releaseFollow(sprite)
    this.followAssigned.clear()
    while (this.followFreePool.length > 0) this.followFreePool.pop()!.destroy()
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
          alpha: v.kind === 'legacy' ? v.body.alpha : v.piece.alpha,
          visible: v.container.visible,
          x: v.container.position.x,
          y: v.container.position.y,
          approachVisible: v.approach.visible,
          approachAlpha: v.approach.alpha,
          drawIndex: this.objectsLayer.getChildIndex(v.container),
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
        const centre = this.transform.toCanvas(s.x, s.y)
        objects.push({ kind: 'spinner', index, time: s.startTime, alpha: v.lastAlpha, visible: v.container.visible, x: centre.x, y: centre.y })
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

/** 17b S2a 跟随点的连线端点（谱面里的一个物件，起点时间排序后相邻两个配成一条线）。滑条头圈不单独算（它就是滑条）。 */
interface FollowItem {
  readonly time: number
  /** 同一时刻的先后：谱面顺序（`beatmapOrder`，17b S2b）。官方按加入顺序（`FollowPointRenderer.cs:61-73`），也就是谱面里的顺序。 */
  readonly order: number
  readonly circle?: OsuCircleState
  readonly slider?: OsuSliderState
  readonly spinner?: OsuSpinnerState
}

/** 17b S2a：谱面全部跟随点。按（起点时间、谱面顺序）排序，相邻两个物件连一条线（`FollowPointRenderer.cs` 的 `addEntry`：`End` 取下一个物件的 `Start`）；
 *  连线的跳过与几何在 `followPointsBetween`（`FollowPointLifetimeEntry.cs:82`、`FollowPointConnection.cs:58-122`）。 */
function followPointsOf(circles: readonly OsuCircleState[], sliders: readonly OsuSliderState[], spinners: readonly OsuSpinnerState[]): FollowPoint[] {
  const items: FollowItem[] = []
  for (const c of circles) if (c.sliderRef === null) items.push({ time: c.time, order: c.beatmapOrder, circle: c })
  for (const s of sliders) items.push({ time: s.startTime, order: s.beatmapOrder, slider: s })
  for (const sp of spinners) items.push({ time: sp.startTime, order: sp.beatmapOrder, spinner: sp })
  items.sort((a, b) => a.time - b.time || a.order - b.order)
  const points: FollowPoint[] = []
  for (let i = 1; i < items.length; i++) {
    for (const p of followPointsBetween(followStartOf(items[i - 1]!), followEndOf(items[i]!))) points.push(p)
  }
  return points
}

/** 连线的起点：物件的结束时刻与结束位置（滑条取尾，`StackedEndPosition`）。 */
function followStartOf(item: FollowItem): FollowPointStart {
  if (item.circle) {
    const c = item.circle
    return { kind: 'circle', endTimeMs: c.time, endX: c.x, endY: c.y, timePreemptMs: c.preemptMs }
  }
  if (item.slider) {
    const s = item.slider
    // 滑条一定有尾；找不到时退回头（只在状态不完整时出现）。
    const tail = s.nested.find((n) => n.kind === 'tail') ?? { x: s.head.x, y: s.head.y }
    return { kind: 'slider', endTimeMs: s.endTime, endX: tail.x, endY: tail.y, timePreemptMs: s.preemptMs }
  }
  const sp = item.spinner!
  return { kind: 'spinner', endTimeMs: sp.endTime, endX: sp.x, endY: sp.y, timePreemptMs: sp.preemptMs }
}

/** 连线的终点：物件的开始时刻与位置（`StackedPosition`），淡入时长与缩放即 `OsuHitObject.TimeFadeIn`、`HitObject.Scale`（Scale = 半径 / OBJECT_RADIUS）。 */
function followEndOf(item: FollowItem): FollowPointEnd {
  if (item.circle) {
    const c = item.circle
    return { kind: 'circle', startTimeMs: c.time, x: c.x, y: c.y, timeFadeInMs: c.fadeInMs, scale: c.radius / OBJECT_RADIUS, newCombo: c.newCombo }
  }
  if (item.slider) {
    const s = item.slider
    return { kind: 'slider', startTimeMs: s.startTime, x: s.head.x, y: s.head.y, timeFadeInMs: s.fadeInMs, scale: s.radius / OBJECT_RADIUS, newCombo: s.newCombo }
  }
  const sp = item.spinner!
  // 转盘两端都不连（`followPointLinkSkipped`），这里的淡入与缩放不会被用到。
  return { kind: 'spinner', startTimeMs: sp.startTime, x: sp.x, y: sp.y, timeFadeInMs: preemptToFadeInMs(sp.preemptMs), scale: 1, newCombo: sp.newCombo }
}

/** 17b S2b：一个圆（含滑条头）最晚显示到什么时候。基线是 `c.time + FADE_OUT_MS`（17b 之前的窗口）；在此之上：
 *   - miss（两种皮肤）：判定时刻 + 100 ms，把原地淡出播完（被动 miss 的判定时刻可以晚到 `time + 窗口`，淡出会越过基线）；
 *   - 命中且是内置那一路：判定时刻 + 800 ms，把命中变换播完（`ArgonMainCirclePiece.cs:166` 的 fade_out_time），滑条头再被滑条的整体淡出截断（滑条结束 + 240 ms）。
 *   - 命中且是导入皮肤那一路（39m）：判定时刻 + 240 ms，把旧版命中变换播完（`LegacyMainCirclePiece.cs:162` 的 `legacy_fade_duration`）。 */
function circleDisappearAt(c: OsuCircleState, argon: boolean): number {
  let end = c.time + FADE_OUT_MS
  if (c.judged) {
    const judgedAtMs = c.judgedAtMs ?? c.time
    if (c.result === HitResult.Miss) {
      end = Math.max(end, judgedAtMs + CIRCLE_MISS_FADE_MS)
    } else {
      end = Math.max(end, judgedAtMs + (argon ? ARGON_HIT_LIFETIME_MS : LEGACY_HIT_FADE_MS))
    }
  }
  if (c.sliderRef !== null) end = Math.min(end, Math.max(c.time + FADE_OUT_MS, c.sliderRef.endTime + SLIDER_FADE_OUT_MS))
  return end
}

/**
 * 滑条在场的最后时刻：身体的淡出（结束后 240 ms）之外，导入皮肤那一路的尾圆片命中后要留到 800 ms（`DrawableSliderTail.cs:108-110` 的 `Delay(800).FadeOut()`，
 * 滑条自己的寿命包含嵌套物件的变换），漏接则 100 ms 线性淡出（已在 240 之内）。内置外观不画尾圆片。
 */
function sliderDisappearAt(s: OsuSliderState, argonCircles: boolean): number {
  const bodyEnd = s.endTime + SLIDER_FADE_OUT_MS
  if (argonCircles) return bodyEnd
  const tail = tailOf(s)
  if (tail && tail.judged && tail.judgedAtMs !== null && tail.result !== null && isHit(tail.result)) return Math.max(bodyEnd, tail.judgedAtMs + SLIDER_TAIL_HIT_LIFETIME_MS)
  return bodyEnd
}

/** 往 `visual` 的跟随圈事件缓冲里追加一条（复用对象，不分配）。 */
function pushFollowEvent(visual: SliderVisual, kind: FollowCircleEventKind, timeMs: number): void {
  const index = visual.followEvents.length
  let event = visual.followEventStore[index]
  if (!event) {
    event = { kind, timeMs }
    visual.followEventStore.push(event)
  } else {
    event.kind = kind
    event.timeMs = timeMs
  }
  visual.followEvents.push(event)
}

/**
 * 滑条的跟随圈事件，全部从 ruleset 的状态读（seek 后自然正确）：
 *   - `trackingTransitions` 的每条：追踪 → press，脱手 → release，时刻取 `max(切换时刻, StartTime)`（`FollowCircle.cs:34-46`）；
 *   - 命中的 tick / 折返：tick，时刻是它们的判定时刻（`FollowCircle.cs:91-95`，`HitStateUpdateTime`）；
 *   - 命中的尾：end，时刻取滑条自己的结束时刻（`FollowCircle.cs:83-88`，`DrawableObject.HitStateUpdateTime` 约等于滑条结束，不是尾的提前判定时刻）。
 * miss 的 tick / 折返 / 尾什么都不触发（`ArgonFollowCircle.cs:99-101` 的 `OnSliderBreak` 是空的）。
 */
function followEventsOf(visual: SliderVisual, s: OsuSliderState): readonly { readonly kind: FollowCircleEventKind; readonly timeMs: number }[] {
  visual.followEvents.length = 0
  for (const tr of s.trackingTransitions) pushFollowEvent(visual, tr.tracking ? 'press' : 'release', Math.max(tr.timeMs, s.startTime))
  for (const n of s.nested) {
    if (!n.judged || n.result === null || !isHit(n.result) || n.judgedAtMs === null) continue
    if (n.kind === 'tail') pushFollowEvent(visual, 'end', s.endTime)
    else pushFollowEvent(visual, 'tick', n.judgedAtMs)
  }
  return visual.followEvents
}

/** 往 `visual` 的旧版跟随圈事件缓冲里追加一条（复用对象，不分配）。 */
function pushLegacyFollowEvent(visual: SliderVisual, kind: LegacyFollowCircleEventKind, timeMs: number, remainingMs: number): void {
  const index = visual.legacyFollowEvents.length
  let event = visual.legacyFollowEventStore[index]
  if (!event) {
    event = { kind, timeMs, remainingMs }
    visual.legacyFollowEventStore.push(event)
  } else {
    event.kind = kind
    event.timeMs = timeMs
    event.remainingMs = remainingMs
  }
  visual.legacyFollowEvents.push(event)
}

/**
 * 旧版跟随圈的事件（39m），同样全部从 ruleset 的状态读：
 *   - 追踪切换：追踪 → press，脱手 → release，时刻取 `max(切换时刻, StartTime)`；press 带剩余时间 `max(0, 滑条结束 − 按下时刻)`（`LegacyFollowCircle.cs:25`，`HitStateUpdateTime` 此时是滑条结束时刻）；
 *   - 命中的 tick / 折返：tick（判定时刻）；命中的尾：end（滑条自己的结束时刻，见 `followEventsOf`）；
 *   - 漏接的 tick / 折返 / 尾：break，时刻是它们各自的判定时刻（`FollowCircle.cs:100-112`，stable 在尾漏接时立刻播中断动画，不等滑条结束）。
 */
function legacyFollowEventsOf(visual: SliderVisual, s: OsuSliderState): readonly { readonly kind: LegacyFollowCircleEventKind; readonly timeMs: number; readonly remainingMs: number }[] {
  visual.legacyFollowEvents.length = 0
  for (const tr of s.trackingTransitions) {
    const timeMs = Math.max(tr.timeMs, s.startTime)
    pushLegacyFollowEvent(visual, tr.tracking ? 'press' : 'release', timeMs, Math.max(0, s.endTime - tr.timeMs))
  }
  for (const n of s.nested) {
    if (!n.judged || n.result === null || n.judgedAtMs === null) continue
    if (!isHit(n.result)) pushLegacyFollowEvent(visual, 'break', n.judgedAtMs, 0)
    else if (n.kind === 'tail') pushLegacyFollowEvent(visual, 'end', s.endTime, 0)
    else pushLegacyFollowEvent(visual, 'tick', n.judgedAtMs, 0)
  }
  return visual.legacyFollowEvents
}

/** 精灵的纹理没变就不赋值（每帧调用）。 */
function setTextureIfChanged(sprite: Sprite, texture: Texture): void {
  if (sprite.texture !== texture) sprite.texture = texture
}

/** 滑条的尾（嵌套物件里 kind 为 tail 的那个）；循环找，不建闭包。 */
function tailOf(s: OsuSliderState): OsuSliderNestedState | null {
  for (let i = 0; i < s.nested.length; i++) {
    const n = s.nested[i]!
    if (n.kind === 'tail') return n
  }
  return null
}

/** 滑条里第一个还没判定的折返；没有返回 null。循环找，不建闭包。 */
function nextUnjudgedRepeatOf(s: OsuSliderState): OsuSliderNestedState | null {
  for (let i = 0; i < s.nested.length; i++) {
    const n = s.nested[i]!
    if (!n.judged && n.kind === 'repeat') return n
  }
  return null
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

/** 326：approach circle 的开始时刻淡出系数。`t < S` 为 1，`t ≥ S` 起 `APPROACH_START_FADE_MS` 内线性到 0；乘在淡入之后的 alpha 上（官方从当前 alpha 淡出）。 */
function approachStartFadeAt(trackTimeMs: number, startTimeMs: number): number {
  return 1 - clamp01((trackTimeMs - startTimeMs) / APPROACH_START_FADE_MS)
}

/** 326：物件层的层序键（`zIndex`，大的在上）。官方 `HitObjectContainer.Compare`（`:184-186`）：开始时刻早的在上，同一时刻按加入顺序（`ChildID`）先加入的在上。
 *  谱面顺序 `beatmapOrder` 就是加入顺序，解析器已按时间排好（`parser.ts` 的稳定排序），所以只看它就够：越早的越大。
 *  滑条的头与滑条是同一个物件，同一个 `beatmapOrder`；`sub` 在组内排开：体 0 < 头圈 1 < 部件与球 2（官方 `DrawableSlider.cs:100-128` 的子层序）。
 *  `-4 × beatmapOrder` 与 `sub ∈ {0,1,2}` 保证相邻两个物件的键不会交错。 */
function objectLayerZ(beatmapOrder: number, sub: 0 | 1 | 2): number {
  return -4 * beatmapOrder + sub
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

/** 滑条球在整条滑条进度 `progress`（0..1，含全部折返）处的绝对坐标：官方 `Slider.CurvePositionAt(progress)`，用来取方向的前后两点。 */
function ballPositionAtCompletion(s: OsuSliderState, progress: number): { x: number; y: number } {
  return ballPositionForRender(s, s.startTime + progress * s.spanDuration * s.spanCount)
}
