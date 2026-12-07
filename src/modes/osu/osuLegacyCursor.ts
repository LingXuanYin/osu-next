// 39g：osu 导入旧版皮肤时，光标与拖尾用到的部件（`cursor`、`cursormiddle`、`cursortrail`）与皮肤声明的光标行为（`CursorExpand` / `CursorRotate` / `CursorCentre` / `CursorTrailRotate`）。
// 渲染器构造时装一次（`loadLegacyCursorSkin`），光标层逐帧只读。出处 `pinned-b11b274d`。
//
// 皮肤链上的逐层语义（同 `osuLegacySkin.ts` 头注释）：光标与拖尾各问各的，取第一个有 `cursor` / `cursortrail` 的那一层（`OsuLegacySkinTransformer.cs:209-218`），
// 部件的图与 `CursorCentre` / `CursorRotate` / `CursorTrailRotate` 都取那一层自己的（`LegacyCursor(this)`、`LegacyCursorTrail(this)` 里的 `skin` 是该层的变换器，只读这一层；没声明为 true）。
// 唯一走整条皮肤链的是 `CursorExpand`（`OsuCursor.cs:116-119` 读 `ISkinSource`）。
//
// 分离拖尾（`LegacyCursorTrail.cs:44-45`）：找「第一个有 `cursor` 的层」，它没有 `cursormiddle`（或根本没有哪一层有 `cursor`）时，拖尾是分离的。
//
// 没有哪一层有 `cursor` / `cursortrail` 时对应字段为 null，光标层画内置（Argon）光标 / 拖尾（官方此时落到默认皮肤的那一支，本仓的默认皮肤是 Argon，Q38）。

import { currentSkin } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import type { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import type { OwnedTextureScope } from '../shared/textureSetRetirement.ts'
import { skinTexturesFor } from './skinTextureBridge.ts'
import type { RgbColour } from '../../skin/types.ts'
import type { LegacyFrame } from './osuLegacySkin.ts'
import { STAR_BREAK_ADDITIVE_DEFAULT } from './osuCursorParticles.ts'
import { legacyCursorCentre, legacyCursorExpand, legacyCursorRotate, legacyCursorTrailRotate } from './cursorVisuals.ts'

export interface LegacyCursorSkin {
  /** `cursor` 图：按下放大与旋转的对象（官方 `ExpandTarget`，`LegacyCursor.cs:39-44`）。 */
  readonly cursor: LegacyFrame
  /** `cursormiddle` 图：不放大不旋转（`:45-50`）；这一层没有为 null。 */
  readonly middle: LegacyFrame | null
  /** `CursorCentre`（`:34`）：两张图以中心（true）还是左上角为原点。 */
  readonly centre: boolean
  /** `CursorRotate`（`:35`）：`cursor` 图是否每 10 秒顺时针转一圈。 */
  readonly spin: boolean
}

export interface LegacyCursorTrailSkin {
  readonly texture: LegacyFrame
  /** `CursorTrailRotate`（`LegacyCursorTrail.cs:37`）：片是否随光标图的当前转角转。 */
  readonly rotate: boolean
  /** 分离拖尾（见头注释）：每 1000 / 60 ms 在当前位置落一片、不插值、寿命 150 ms、不加色；否则沿路径插片、寿命 500 ms、加色。 */
  readonly disjoint: boolean
  /** `CursorCentre`（`:49`，只在分离拖尾里用）。 */
  readonly centre: boolean
}

export interface LegacyCursorSkins {
  /** `CursorExpand`（`OsuCursor.cs:118`，整条皮肤链，没声明为 true）：false 时按下不放大（内置光标也一样）。 */
  readonly expand: boolean
  readonly cursor: LegacyCursorSkin | null
  readonly trail: LegacyCursorTrailSkin | null
  /** 48r：`cursor-ripple` 图（`OsuLegacySkinTransformer.cs:221-241`，单张、不动画）；这一层没有为 null，涟漪画内置的环。 */
  readonly ripple: LegacyFrame | null
  /** 48r：光标粒子（`OsuLegacySkinTransformer.cs:243-247`，门是 `star2`）；没有为 null，光标层不建粒子节点。 */
  readonly particles: LegacyCursorParticleSkin | null
}

export interface LegacyCursorParticleSkin {
  /** `star2` 图；官方 `ScaleAdjust *= 1.6`（`LegacyCursorParticles.cs:51`）由光标层按显示尺寸折算。 */
  readonly texture: LegacyFrame
  /** `[Colours] StarBreakAdditive`（`:46`，皮肤链上第一个答的）；没声明为 (255, 182, 193)。 */
  readonly colour: RgbColour
}

/** 空的皮肤：没有任何旧版光标部件（节点单测、未导入皮肤时的形状）。 */
export const NO_LEGACY_CURSOR_SKIN: LegacyCursorSkins = { expand: true, cursor: null, trail: null, ripple: null, particles: null }

async function loadFrameOf(scope: OwnedTextureScope, layer: LegacySkinLayer, name: string): Promise<LegacyFrame | null> {
  const url = layer.getTextureUrl(name)
  if (url === null) return null
  return { texture: await scope.loadImage(url), scale: layer.getTextureScale(name) ?? 1 }
}

/** 179：归这一套纹理（`skinTexturesFor(skin)`），同一套里只解一次，解出的纹理随这一套退役。 */
export function loadLegacyCursorSkin(skin: ComposedSkin = currentSkin): Promise<LegacyCursorSkins> {
  return skinTexturesFor(skin).lazy('legacyCursor', (scope) => decodeLegacyCursorSkin(scope, skin))
}

/** 按皮肤链（谱面层、玩家层）把光标与拖尾的旧版部件与行为开关解出来。渲染器构造时按 `currentSkin` `await` 一次；48u：游玩中换层时按目标开关下的快照再解一份。 */
async function decodeLegacyCursorSkin(scope: OwnedTextureScope, skin: ComposedSkin): Promise<LegacyCursorSkins> {
  const expand = legacyCursorExpand(skin)
  const layers = skin.legacyLayers()
  const cursorLayer = layers.find((l) => l.getTextureUrl('cursor') !== null)
  const trailLayer = layers.find((l) => l.getTextureUrl('cursortrail') !== null)
  let cursor: LegacyCursorSkin | null = null
  if (cursorLayer !== undefined) {
    const [image, middle] = await Promise.all([loadFrameOf(scope, cursorLayer, 'cursor'), loadFrameOf(scope, cursorLayer, 'cursormiddle')])
    cursor = {
      cursor: image!,
      middle,
      centre: legacyCursorCentre(cursorLayer),
      spin: legacyCursorRotate(cursorLayer),
    }
  }
  let trail: LegacyCursorTrailSkin | null = null
  if (trailLayer !== undefined) {
    trail = {
      texture: (await loadFrameOf(scope, trailLayer, 'cursortrail'))!,
      rotate: legacyCursorTrailRotate(trailLayer),
      disjoint: cursor === null || cursor.middle === null,
      centre: legacyCursorCentre(trailLayer),
    }
  }
  // 48r：涟漪同样各问各的，取第一个有 `cursor-ripple` 的层（`OsuLegacySkinTransformer.cs:222`），图取那一层自己的。
  const rippleLayer = layers.find((l) => l.getTextureUrl('cursor-ripple') !== null)
  const ripple = rippleLayer === undefined ? null : await loadFrameOf(scope, rippleLayer, 'cursor-ripple')
  // 48r：粒子的门是 `star2`（`OsuLegacySkinTransformer.cs:244`，逐层问）；部件里 `skin.GetTexture("star2")` 与 `GetConfig(StarBreakAdditive)` 读的是整条皮肤链（`ISkinSource`），
  // 图取链上第一个有它的层，颜色取链上第一个答的（没声明为 (255, 182, 193)）。
  const particleLayer = layers.find((l) => l.getTextureUrl('star2') !== null)
  let particles: LegacyCursorParticleSkin | null = null
  if (particleLayer !== undefined) {
    particles = {
      texture: (await loadFrameOf(scope, particleLayer, 'star2'))!,
      colour: skin.getConfig<RgbColour>('StarBreakAdditive') ?? STAR_BREAK_ADDITIVE_DEFAULT,
    }
  }
  return { expand, cursor, trail, ripple, particles }
}
