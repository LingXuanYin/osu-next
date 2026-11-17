// 39m：osu 导入旧版皮肤时，打击反馈用到的部件（判定贴图、粒子、tick / 尾命中图、跟随点帧、跟随圈帧）的解析与解码。渲染器构造时装一次（`loadLegacyFeedbackSkin`），
// 之后逐帧同步读，不在渲染帧里现解码。
//
// 官方是逐层问的（`osuLegacyJudgementPlan.ts` 头注释）：每一层的转换器对同一个组件查找各答各的，先答的赢。跟随点、跟随圈同样：取皮肤链上**第一个**有 `名-0` 或 `名` 的那一层
// （`LegacySkinExtensions.GetTextures` 的 `FindProvider`，`:66-81`），帧、`@2x`、`AnimationFramerate` 都取那一层自己的。没有哪一层答时对应字段为 null，渲染器画内置外观
// （已知偏离：官方此时由 classic 默认层答出旧版部件；classic 的贴图不是 MIT、不可抄，内置外观是它的替身）。
//
// 贴图缓存：按 data URI + 裁切上限，归所属皮肤的那一套纹理（179：`skinTexturesFor(skin)` 的 `lazy`，随这一套过帧后退役；以前是模块级缓存、换皮肤只清表不销毁）。

import type { Texture } from 'pixi.js'
import { skinTexturesFor } from './skinTextureBridge.ts'
import type { LazyTextureSet } from '../shared/textureSetRetirement.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import type { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { cropTextureToMaxDisplaySize } from '../../skin/legacyTextureSize.ts'
import { OBJECT_RADIUS } from '../../difficulty/difficultyRanges.ts'
import type { HitResult } from '../../scoring/hitResult.ts'
import type { RgbColour } from '../../skin/types.ts'
import { LEGACY_SIXTY_FRAME_MS, legacyFrameLengthMs } from './osuLegacyFeedbackCurves.ts'
import { LEGACY_JUDGEMENT_RESULTS, planLegacyJudgement, type LegacyJudgementPlan, type LegacyLayerView } from './osuLegacyJudgementPlan.ts'

/** 一帧：纹理与它命中的 `@2x` 倍率（显示尺寸 = 原生像素 / 倍率，官方 `Texture.DisplayWidth`）。 */
export interface LegacyFrame {
  readonly texture: Texture
  readonly scale: number
}

export interface LegacyAnimation {
  readonly frames: readonly LegacyFrame[]
  /** 帧长（ms）：跟随点、跟随圈读 `skin.ini` 的 `AnimationFramerate`（`applyConfigFrameRate = true`），判定贴图固定 1000 / 60（`false`）。单帧时无意义。 */
  readonly frameLengthMs: number
}

/** 一种判定结果由旧版皮肤画：`piece` 的主体动画 + 可选粒子（有粒子是新式）；`tickHit` 的单张图；`none` 压掉。 */
export type LegacyJudgementSkin =
  | { readonly kind: 'piece'; readonly animation: LegacyAnimation; readonly particle: LegacyFrame | null }
  | { readonly kind: 'tickHit'; readonly frame: LegacyFrame }
  | { readonly kind: 'none' }

export interface LegacyFeedbackSkin {
  /** 皮肤链答的 `Version`（`currentSkin.getConfig('Version')`）；不答为 `undefined`。命中圈数字与旧式 miss 判定的位移按它走。 */
  readonly version: number | undefined
  /** 跟随点动画（官方 `GetAnimation("followpoint", true, true, true, startAtCurrentTime: false, maxSize: (2R, R))`）；没有哪一层答为 null。 */
  readonly followPoint: LegacyAnimation | null
  /** 跟随圈动画（`GetAnimation("sliderfollowcircle", true, true, true, maxSize: 3 × 128)`）；没有哪一层答为 null。 */
  readonly followCircle: LegacyAnimation | null
  /** 旧版皮肤画的判定，键是 `HitResult`；不在表里的结果由内置的 Argon 判定画。 */
  readonly judgements: ReadonlyMap<HitResult, LegacyJudgementSkin>
  /** 39g：`HitCircleOverlayAboveNumber`（`LegacyMainCirclePiece.cs:119`：皮肤链上第一个答的，没声明为 true；拼写错误的 `…Numer` 由解码器并进同一个字段）：旧版命中圈的 overlay 画在数字之上。 */
  readonly overlayAboveNumber: boolean
  /** 39g：旧版滑条球（`LegacySliderBall`，门 `sliderb` 或 `sliderb0`，`OsuLegacySkinTransformer.cs:173-177`）；没有哪一层答为 null，渲染器画内置的 Argon 球。 */
  readonly sliderBall: LegacySliderBallSkin | null
  /** 39g：旧版滑条体的边框色（`LegacySliderBody.GetBorderColour`，`ISkinSource` 皮肤链上第一个答 `[Colours] SliderBorder` 的；没声明为白，`LegacySliderBody.cs:19`）。 */
  readonly sliderBorder: RgbColour
  /** 39g：旧版滑条体的主体色覆盖（`SliderTrackOverride`，`LegacySliderBody.cs:23`；没声明为 null，用连击色）。 */
  readonly sliderTrackOverride: RgbColour | null
  /** 48w：判定光（`SkinnableLighting`，`SkinnableSprite("lighting")`）：皮肤链上第一个有 `lighting` 图的层答，单张图、`@2x` 取该层自己的；没有哪一层答为 null，渲染器不建判定光节点
   *  （已知偏离：官方此时落到 classic 层或资源库的同名贴图，那些不是 MIT、不可抄；内置外观以命中闪光代替）。 */
  readonly lighting: LegacyFrame | null
}

/** 旧版滑条球，取自答出它的那一层自己（官方 `LegacySliderBall(this)` 的 `skin` 是该层的变换器，只读这一层）。 */
export interface LegacySliderBallSkin {
  /** `sliderb0`、`sliderb1`……（没有分隔符）连续取到第一个缺的为止，没有帧名时是单张 `sliderb`；每帧显示尺寸上限 384（`MAX_FOLLOW_CIRCLE_AREA_SIZE`）。帧长不在这里：按每条滑条的速度算（`legacySliderBallFrameLengthMs`）。 */
  readonly frames: readonly LegacyFrame[]
  /** `[Colours] SliderBall`，没声明为白（`LegacySliderBall.cs:47`）。 */
  readonly colour: RgbColour
  /** `AllowSliderBallTint == true`（`:91`）：球改吃滑条的连击色，覆盖上面的颜色。 */
  readonly allowTint: boolean
}

/** 官方 `MAX_FOLLOW_CIRCLE_AREA_SIZE = OBJECT_DIMENSIONS × 3`（`OsuLegacySkinTransformer.cs:38`），`OBJECT_DIMENSIONS = 128`。 */
const FOLLOW_CIRCLE_MAX = 384

/** 空的皮肤：没有任何旧版部件（节点单测、未导入皮肤时的形状）。 */
export const NO_LEGACY_FEEDBACK_SKIN: LegacyFeedbackSkin = { version: undefined, followPoint: null, followCircle: null, judgements: new Map(), overlayAboveNumber: true, sliderBall: null, sliderBorder: { r: 255, g: 255, b: 255 }, sliderTrackOverride: null, lighting: null }

/** 179：同一套里，同一张图按同一个裁切上限只解一次；纹理（含裁出来的那份）登记在这一套名下。 */
function loadCropped(textures: LazyTextureSet, url: string, scale: number, maxWidth: number, maxHeight: number): Promise<Texture> {
  return textures.lazy(`frame:${maxWidth}x${maxHeight}@${scale}|${url}`, async (scope) => {
    const raw = await scope.loadImage(url)
    return Number.isFinite(maxWidth) ? scope.trackCrop(cropTextureToMaxDisplaySize(raw, scale, maxWidth, maxHeight)) : raw
  })
}

/** 皮肤层 → 规则表要问的三件事（`LegacyLayerView`）。 */
export function legacyLayerView(layer: LegacySkinLayer): LegacyLayerView {
  return {
    hasAnimation: (name) => layer.getAnimationFrameUrls(name).length > 0 || layer.getTextureUrl(name) !== null,
    hasTexture: (name) => layer.getTextureUrl(name) !== null,
    version: () => layer.getConfig<number>('Version'),
  }
}

async function loadFrame(textures: LazyTextureSet, layer: LegacySkinLayer, url: string, textureName: string, maxWidth: number, maxHeight: number): Promise<LegacyFrame> {
  const scale = layer.getTextureScale(textureName) ?? 1
  return { texture: await loadCropped(textures, url, scale, maxWidth, maxHeight), scale }
}

/** 取这一层答的动画：有 `名-0` 起的帧序列用帧序列（连续取到第一个缺的为止），否则单张 `名`；两者都没有为 null。`maxWidth/maxHeight` 是每帧的显示尺寸上限（`WithMaximumSize`）。
 *  48e：taiko 的旧版命中爆炸也用它（`TaikoPlayfieldRenderer.ts`，普通图与强击图取自同一层）。 */
export async function loadLayerAnimation(textures: LazyTextureSet, layer: LegacySkinLayer, name: string, maxWidth: number, maxHeight: number, readFrameRate: boolean, separator = '-'): Promise<LegacyAnimation | null> {
  const urls = layer.getAnimationFrameUrls(name, separator)
  let frames: LegacyFrame[]
  if (urls.length > 0) {
    frames = await Promise.all(urls.map((url, i) => loadFrame(textures, layer, url, `${name}${separator}${i}`, maxWidth, maxHeight)))
  } else {
    const url = layer.getTextureUrl(name)
    if (url === null) return null
    frames = [await loadFrame(textures, layer, url, name, maxWidth, maxHeight)]
  }
  const frameLengthMs = readFrameRate ? legacyFrameLengthMs(frames.length, layer.getConfig<string>('AnimationFramerate')) : LEGACY_SIXTY_FRAME_MS
  return { frames, frameLengthMs }
}

/** 皮肤链上第一个答出这个动画的层的动画。 */
async function loadChainAnimation(textures: LazyTextureSet, layers: readonly LegacySkinLayer[], name: string, maxWidth: number, maxHeight: number): Promise<LegacyAnimation | null> {
  for (const layer of layers) {
    const animation = await loadLayerAnimation(textures, layer, name, maxWidth, maxHeight, true)
    if (animation !== null) return animation
  }
  return null
}

/** 皮肤链上第一个有 `sliderb` / `sliderb0` 的层的滑条球（`OsuLegacySkinTransformer.cs:173-177` 的门，逐层问）。帧的取法是 `GetTextures("sliderb", …, animatable: true, separator: "")`（`LegacySliderBall.cs:48`）。 */
async function loadSliderBall(textures: LazyTextureSet, layers: readonly LegacySkinLayer[]): Promise<LegacySliderBallSkin | null> {
  const layer = layers.find((l) => l.getTextureUrl('sliderball') !== null)
  if (layer === undefined) return null
  const animation = await loadLayerAnimation(textures, layer, 'sliderb', FOLLOW_CIRCLE_MAX, FOLLOW_CIRCLE_MAX, false, '')
  if (animation === null) return null
  return {
    frames: animation.frames,
    colour: layer.getConfig<RgbColour>('SliderBall') ?? { r: 255, g: 255, b: 255 },
    allowTint: layer.getConfig<boolean>('AllowSliderBallTint') === true,
  }
}

/** 48w：皮肤链上第一个有 `lighting` 图的层的单张图（`SkinnableSprite` 的查找逐层问，先答的赢；不裁尺寸，`SkinnableLighting` 没有 `maxSize`）。 */
async function loadLighting(textures: LazyTextureSet, layers: readonly LegacySkinLayer[]): Promise<LegacyFrame | null> {
  for (const layer of layers) {
    const url = layer.getTextureUrl('lighting')
    if (url !== null) return loadFrame(textures, layer, url, 'lighting', Infinity, Infinity)
  }
  return null
}

async function loadJudgement(textures: LazyTextureSet, layers: readonly LegacySkinLayer[], plan: LegacyJudgementPlan): Promise<LegacyJudgementSkin> {
  if (plan.kind === 'none') return { kind: 'none' }
  const layer = layers[plan.layer]!
  if (plan.kind === 'tickHit') {
    const url = layer.getTextureUrl(plan.texture)!
    return { kind: 'tickHit', frame: await loadFrame(textures, layer, url, plan.texture, Infinity, Infinity) }
  }
  // 判定动画：`GetAnimation(名, true, false)`，没有 `maxSize`、帧长固定 1000 / 60、不循环。
  const animation = (await loadLayerAnimation(textures, layer, plan.animation, Infinity, Infinity, false))!
  let particle: LegacyFrame | null = null
  if (plan.particle !== null) particle = await loadFrame(textures, layer, layer.getTextureUrl(plan.particle)!, plan.particle, Infinity, Infinity)
  return { kind: 'piece', animation, particle }
}

/**
 * 按皮肤链（谱面层、玩家层）把打击反馈用到的旧版部件全部解出来。没有导入皮肤时返回的各字段都是空的（`judgements` 空表、跟随点与跟随圈为 null）。
 * 渲染器构造时按 `currentSkin` `await` 一次；48u：游玩中改「谱面皮肤」「谱面颜色」时按目标开关下的快照（`ComposedSkin.snapshot`）再解一份，渲染器换层时整份换上。
 */
export async function loadLegacyFeedbackSkin(skin: ComposedSkin = currentSkin): Promise<LegacyFeedbackSkin> {
  if (skin.legacyLayers().length === 0) return NO_LEGACY_FEEDBACK_SKIN
  // 179：归这一套纹理（`skinTexturesFor(skin)`）：同一套里只解一次，解出的纹理随这一套过帧后退役。
  const textures = skinTexturesFor(skin)
  return textures.lazy('legacyFeedback', () => decodeLegacyFeedbackSkin(textures, skin))
}

async function decodeLegacyFeedbackSkin(textures: LazyTextureSet, skin: ComposedSkin): Promise<LegacyFeedbackSkin> {
  const layers = skin.legacyLayers()
  const views = layers.map(legacyLayerView)
  const judgements = new Map<HitResult, LegacyJudgementSkin>()
  await Promise.all(
    LEGACY_JUDGEMENT_RESULTS.map(async (result) => {
      const plan = planLegacyJudgement(result, views)
      if (plan !== null) judgements.set(result, await loadJudgement(textures, layers, plan))
    }),
  )
  const [followPoint, followCircle, sliderBall, lighting] = await Promise.all([
    loadChainAnimation(textures, layers, 'followpoint', OBJECT_RADIUS * 2, OBJECT_RADIUS),
    loadChainAnimation(textures, layers, 'sliderfollowcircle', FOLLOW_CIRCLE_MAX, FOLLOW_CIRCLE_MAX),
    loadSliderBall(textures, layers),
    loadLighting(textures, layers),
  ])
  return {
    version: skin.getConfig<number>('Version'),
    followPoint,
    followCircle,
    judgements,
    overlayAboveNumber: skin.getConfig<boolean>('HitCircleOverlayAboveNumber') ?? true,
    sliderBall,
    sliderBorder: skin.getConfig<RgbColour>('SliderBorder') ?? { r: 255, g: 255, b: 255 },
    sliderTrackOverride: skin.getConfig<RgbColour>('SliderTrackOverride') ?? null,
    lighting,
  }
}
