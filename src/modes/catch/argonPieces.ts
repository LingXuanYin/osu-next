// Argon 果实 / 水滴 / 香蕉的构成、随机量与时间函数（19f-b，裁定 7/8/C）——纯函数，不 import pixi。
//
// 官方出处（`osu.Game.Rulesets.Catch/Skinning/Argon/`，pinned-b11b274d）：
//   - `ArgonFruitPiece.cs:33-89` 构成：白 `Circle(20)`（**不染色**）、`layers` 容器三层 `CircularBlob`（加法混合，AccentColour 染色，
//     大层 `Size 1.1 / InnerRadius 0.5 / α0.15`，中层 `0.2 / α0.5`，小层 `0.05 / α1`）、`hyperBorderPiece`（`1.15 / 0.08`，
//     染 `DEFAULT_HYPER_DASH_COLOUR`，与大层**同一个 seed**）；`:96-100` 只有 `layers` 里的 sprite 被 `AccentColour` 染色；
//     `:102` `rotationRandomness = NextSingle(0.2, 1) * (NextBool() ? -1 : 1)`；`:105-119` 每帧 `layers[i].Rotation +=
//     (i*2) * ElapsedFrameTime * 0.02 * rotationRandomness * (i%2==1 ? 1 : -1)`。
//   - `ArgonDropletPiece.cs:31-86` 构成：白 `Circle(20)`、`layers`（`Scale 0.7`；大层 `0.5 / α0.15`，中层 `0.4 / α0.5 / Scale 0.7`）、
//     `hyperBorderPiece`（`Scale 0.7 / 0.5`，同大层 seed）；`:99` `rotationRandomness = NextSingle(0.2, 1)`；`:111-118`
//     `layers[i].Rotation -= ElapsedFrameTime * 0.4 * rotationRandomness * (i%2==1 ? 0.5 : 1)`。
//   - `ArgonBananaPiece.cs:19-122`：继承 fruit，另有 `fadeContent`（镜头光晕：椭圆、左右渐变线、`Glow + 描边` 光环），整体 alpha 按
//     `Interpolation.ValueAt(t, 1, 0, start+0.3·dur, start+0.8·dur, OutQuint)` 夹到 [0,1]；光晕容器反向旋转、X 缩放 `0.4 + 0.6/显示缩放`。
//   - `CatchHitObjectPiece.cs:41-45`：`HyperBorderPiece.Alpha = hyper ? 1 : 0`——所以水滴 hyper 光圈构造里写的 `Alpha = 0.15f`
//     实际**不生效**，开着 hyper 时恒 1（19f 裁定 C，`argonPartAlpha` 单测钉死）。`BorderPiece` 在 Argon 里未覆写（没有 500 ms 边框淡出）。
//
// 单位：**局部单位**（local）= 物件盒子的 1/128（`OBJECT_RADIUS * 2 = 128`，`DrawablePalpableCatchHitObject.cs:30`）；
// 屏幕像素 = local × 物件缩放（`csScaleNoFudge(CS)` × kindScaleFactor × 香蕉缩放） × 画布缩放 × DPR。
//
// **混合模式分层（裁定 7）**：每个容器（下落 / 盘上 / 掉落）里，所有 `normal` 部件进下层 sprite 池，所有 `add` 部件进上层池，
// draw call 数与物件数无关。与官方逐物件交错绘制（盘 → 加法 → 盘 → 加法…）的差别：半透明过程中的叠加顺序不同，
// 差值 = α·ΔC（`normal` 部件只有 α=1 的白点与香蕉 α0.1 的描边，故淡出阶段差 ≤ 0.1 个通道值量级；稳态不透明部分逐像素相同）。

import { nextInt, nextSingle } from './statelessRng.ts'
import { applyEasing } from '../../storyboard/easing.ts'

/** 物件盒子边长（局部单位）。 */
export const ARGON_BOX = 128
/** 每个 inner radius 的形状数（裁定 8）。 */
export const ARGON_BLOB_SEED_COUNT = 8

export type ArgonPieceKind = 'fruit' | 'droplet' | 'banana'
export type ArgonBlend = 'normal' | 'add'
export type ArgonTint = 'accent' | 'white' | 'hyper'
export type ArgonBlobSlot = 'large' | 'mid' | 'small' | 'hyper'

export type ArgonPartTile =
  | { readonly kind: 'blob'; readonly innerRadius: number; readonly slot: ArgonBlobSlot }
  | { readonly kind: 'disc' }
  | { readonly kind: 'haloGlow' }
  | { readonly kind: 'haloRing' }
  | { readonly kind: 'flareLine'; readonly mirror: boolean }

export interface ArgonPart {
  readonly id: string
  readonly tile: ArgonPartTile
  readonly blend: ArgonBlend
  /** 局部单位，物件盒子内（**已含**容器缩放，例如水滴 `layers.Scale = 0.7`）。 */
  readonly width: number
  readonly height: number
  /** 相对盒心的偏移（局部单位，Y 向下）。 */
  readonly offsetX: number
  readonly offsetY: number
  /** 精灵自身 alpha（不含判定淡出 / 光晕窗口）。 */
  readonly alpha: number
  readonly tint: ArgonTint
  /** `layers` 容器里的下标；非 `layers` 成员为 -1（不随层转速旋转）。 */
  readonly layerIndex: number
  /** 只在 hyperdash 物件上出现。 */
  readonly hyperOnly: boolean
  /** 香蕉光晕组（整体乘光晕窗口 alpha）。 */
  readonly flare: boolean
  /** 在 `stabilisedPieceContainer` 里（反向旋转 + X 缩放）。 */
  readonly stabilised: boolean
}

function part(p: Partial<ArgonPart> & Pick<ArgonPart, 'id' | 'tile' | 'blend' | 'width' | 'height' | 'alpha' | 'tint'>): ArgonPart {
  return { offsetX: 0, offsetY: 0, layerIndex: -1, hyperOnly: false, flare: false, stabilised: false, ...p }
}

const CENTRE_DISC = part({ id: 'centre', tile: { kind: 'disc' }, blend: 'normal', width: 20, height: 20, alpha: 1, tint: 'white' })

/** 香蕉光晕常量（`ArgonBananaPiece.cs:40-90`，局部单位）。 */
export const ARGON_FLARE_ELLIPSE_WIDTH = 200 // Circle 8 × 8，Scale (25, 1)
export const ARGON_FLARE_ELLIPSE_HEIGHT = 8
export const ARGON_FLARE_ELLIPSE_ALPHA = 0.4
export const ARGON_FLARE_LINE_WIDTH = 1.6 * ARGON_BOX // Width 1.6（相对）
export const ARGON_FLARE_LINE_HEIGHT = 2
/** `flareLine` tile 在线高之外上下各留的羽化范围（局部单位，见 `argonAtlas.ts` 的 `flareLineAlphaAt`）。 */
export const ARGON_FLARE_LINE_FEATHER = 0.5
/** 渐变线精灵的显示高度 = tile 覆盖的纵向范围 `2 · (线高/2 + 羽化)`：tile 的 12 行纹素铺满这个高度，所以线本体恰好是官方的 2 个局部单位厚。
 *  （19f-b 修：早先把精灵高度写成线高 2，tile 被压进 2 个单位，线只剩 1.33 个单位厚——像素测量里光晕线亮度只有预测的 0.87。） */
export const ARGON_FLARE_LINE_SPRITE_HEIGHT = ARGON_FLARE_LINE_HEIGHT + 2 * ARGON_FLARE_LINE_FEATHER
export const ARGON_FLARE_LINE_PEAK_ALPHA = 0.8
export const ARGON_HALO_DIAMETER = 1.2 * ARGON_BOX // Size 1.2（相对）
export const ARGON_HALO_GLOW_RADIUS = 50
export const ARGON_HALO_GLOW_ALPHA = 0.1
export const ARGON_HALO_BORDER_THICKNESS = 3
export const ARGON_HALO_BORDER_ALPHA = 0.1

const FRUIT_PARTS: readonly ArgonPart[] = [
  CENTRE_DISC,
  part({ id: 'large', tile: { kind: 'blob', innerRadius: 0.5, slot: 'large' }, blend: 'add', width: 1.1 * ARGON_BOX, height: 1.1 * ARGON_BOX, alpha: 0.15, tint: 'accent', layerIndex: 0 }),
  part({ id: 'mid', tile: { kind: 'blob', innerRadius: 0.2, slot: 'mid' }, blend: 'add', width: ARGON_BOX, height: ARGON_BOX, alpha: 0.5, tint: 'accent', layerIndex: 1 }),
  part({ id: 'small', tile: { kind: 'blob', innerRadius: 0.05, slot: 'small' }, blend: 'add', width: ARGON_BOX, height: ARGON_BOX, alpha: 1, tint: 'accent', layerIndex: 2 }),
  part({ id: 'hyper', tile: { kind: 'blob', innerRadius: 0.08, slot: 'hyper' }, blend: 'add', width: 1.15 * ARGON_BOX, height: 1.15 * ARGON_BOX, alpha: 1, tint: 'hyper', hyperOnly: true }),
]

const DROPLET_LAYER_SCALE = 0.7
const DROPLET_PARTS: readonly ArgonPart[] = [
  CENTRE_DISC,
  part({ id: 'large', tile: { kind: 'blob', innerRadius: 0.5, slot: 'large' }, blend: 'add', width: ARGON_BOX * DROPLET_LAYER_SCALE, height: ARGON_BOX * DROPLET_LAYER_SCALE, alpha: 0.15, tint: 'accent', layerIndex: 0 }),
  part({ id: 'mid', tile: { kind: 'blob', innerRadius: 0.4, slot: 'mid' }, blend: 'add', width: ARGON_BOX * DROPLET_LAYER_SCALE * 0.7, height: ARGON_BOX * DROPLET_LAYER_SCALE * 0.7, alpha: 0.5, tint: 'accent', layerIndex: 1 }),
  // 裁定 C：官方构造里的 `Alpha = 0.15f` 被 `CatchHitObjectPiece.cs:44` 覆盖，hyper 时恒 1。
  part({ id: 'hyper', tile: { kind: 'blob', innerRadius: 0.5, slot: 'hyper' }, blend: 'add', width: ARGON_BOX * DROPLET_LAYER_SCALE, height: ARGON_BOX * DROPLET_LAYER_SCALE, alpha: 1, tint: 'hyper', hyperOnly: true }),
]

const BANANA_FLARE_PARTS: readonly ArgonPart[] = [
  part({ id: 'flare-ellipse', tile: { kind: 'disc' }, blend: 'add', width: ARGON_FLARE_ELLIPSE_WIDTH, height: ARGON_FLARE_ELLIPSE_HEIGHT, alpha: ARGON_FLARE_ELLIPSE_ALPHA, tint: 'white', flare: true, stabilised: true }),
  // 左：`Box`，Origin CentreRight，渐变 α0 → 0.8（左→右）；右：`Circle`，Origin CentreLeft，渐变 α0.8 → 0。两半关于盒心镜像。
  part({ id: 'flare-line-left', tile: { kind: 'flareLine', mirror: true }, blend: 'add', width: ARGON_FLARE_LINE_WIDTH, height: ARGON_FLARE_LINE_SPRITE_HEIGHT, offsetX: -ARGON_FLARE_LINE_WIDTH / 2, alpha: 1, tint: 'white', flare: true, stabilised: true }),
  part({ id: 'flare-line-right', tile: { kind: 'flareLine', mirror: false }, blend: 'add', width: ARGON_FLARE_LINE_WIDTH, height: ARGON_FLARE_LINE_SPRITE_HEIGHT, offsetX: ARGON_FLARE_LINE_WIDTH / 2, alpha: 1, tint: 'white', flare: true, stabilised: true }),
  // 光环（`Circle` 1.2，`EdgeEffect` Glow R50 α0.1 + `BorderThickness 3` α0.1）。两件事混合模式不同：
  // framework `CompositeDrawable.DrawNode.cs:142` 的 Glow 边缘效果用 **Additive**；描边走容器自己的混合（无参数 ⇒ 普通）。
  // 不在 stabilised 容器里（圆，旋转无所谓）。
  part({ id: 'halo-glow', tile: { kind: 'haloGlow' }, blend: 'add', width: ARGON_HALO_DIAMETER + 2 * ARGON_HALO_GLOW_RADIUS, height: ARGON_HALO_DIAMETER + 2 * ARGON_HALO_GLOW_RADIUS, alpha: ARGON_HALO_GLOW_ALPHA, tint: 'white', flare: true }),
  part({ id: 'halo-ring', tile: { kind: 'haloRing' }, blend: 'normal', width: ARGON_HALO_DIAMETER, height: ARGON_HALO_DIAMETER, alpha: ARGON_HALO_BORDER_ALPHA, tint: 'white', flare: true }),
]

/** 一种 piece 的全部部件（官方绘制顺序）。tinyDroplet 用 droplet 的 piece（`DrawableTinyDroplet` 只改 `ScaleFactor`）。 */
export function argonPieceParts(kind: ArgonPieceKind): readonly ArgonPart[] {
  switch (kind) {
    case 'fruit':
      return FRUIT_PARTS
    case 'droplet':
      return DROPLET_PARTS
    case 'banana':
      return [...FRUIT_PARTS, ...BANANA_FLARE_PARTS]
  }
}

/** 裁定 7：下层（普通混合）与上层（加法）各自按官方顺序。 */
export function argonSplitByBlend(parts: readonly ArgonPart[]): { normal: readonly ArgonPart[]; add: readonly ArgonPart[] } {
  return { normal: parts.filter((p) => p.blend === 'normal'), add: parts.filter((p) => p.blend === 'add') }
}

/** 一个 piece 实例的随机量，全部由 `RandomSeed`（= `trunc(StartTime)`）经 `statelessRng` 确定性派生（裁定 8）。
 *  series 16..20 只给这里用（官方 `RandomSingle` 占 1/2/3，`getBananaColour` 占 0）。 */
export interface ArgonPieceRandom {
  /** 大层与 hyper 光圈共用的形状下标 `[0, ARGON_BLOB_SEED_COUNT)`。 */
  readonly largeSeed: number
  readonly midSeed: number
  /** 只有 fruit/banana 有小层。 */
  readonly smallSeed: number
  /** 官方 `rotationRandomness`：fruit/banana 带正负号、|x| ∈ [0.2, 1)；droplet 恒正。 */
  readonly rotationRandomness: number
}

export const ARGON_SERIES_LARGE = 16
export const ARGON_SERIES_MID = 17
export const ARGON_SERIES_SMALL = 18
export const ARGON_SERIES_ROTATION = 19
export const ARGON_SERIES_ROTATION_SIGN = 20

export function argonPieceRandom(kind: ArgonPieceKind, randomSeed: number): ArgonPieceRandom {
  const magnitude = 0.2 + (1 - 0.2) * nextSingle(randomSeed, ARGON_SERIES_ROTATION)
  const negative = nextSingle(randomSeed, ARGON_SERIES_ROTATION_SIGN) < 0.5
  return {
    largeSeed: nextInt(ARGON_BLOB_SEED_COUNT, randomSeed, ARGON_SERIES_LARGE),
    midSeed: nextInt(ARGON_BLOB_SEED_COUNT, randomSeed, ARGON_SERIES_MID),
    smallSeed: nextInt(ARGON_BLOB_SEED_COUNT, randomSeed, ARGON_SERIES_SMALL),
    rotationRandomness: kind === 'droplet' ? magnitude : negative ? -magnitude : magnitude,
  }
}

/** 部件用哪个形状下标（hyper 光圈共用大层的）。非 blob 部件返回 -1。 */
export function argonPartSeedIndex(p: ArgonPart, r: ArgonPieceRandom): number {
  if (p.tile.kind !== 'blob') return -1
  switch (p.tile.slot) {
    case 'large':
    case 'hyper':
      return r.largeSeed
    case 'mid':
      return r.midSeed
    case 'small':
      return r.smallSeed
  }
}

/** 层转速（度/毫秒）：fruit/banana `(i*2) * 0.02 * rr * (i%2==1 ? 1 : -1)`；droplet `-0.4 * rr * (i%2==1 ? 0.5 : 1)`。 */
export function argonLayerRateDegPerMs(kind: ArgonPieceKind, layerIndex: number, rotationRandomness: number): number {
  if (kind === 'droplet') return -0.4 * rotationRandomness * (layerIndex % 2 === 1 ? 0.5 : 1)
  return layerIndex * 2 * 0.02 * rotationRandomness * (layerIndex % 2 === 1 ? 1 : -1)
}

/** 层角度（度）= 转速 × (当前时间 − piece 实例创建时间)。官方是逐帧累加 `ElapsedFrameTime`，暂停时不动、倍速时跟着走，
 *  与「谱面时间的线性函数」等价；**盘上 / 掉落物件是新建的 piece 实例（`CaughtObject` 重新 `SkinnableDrawable`），
 *  起点 = 接住时刻**，由调用方传 `originMs`。 */
export function argonLayerRotationDeg(kind: ArgonPieceKind, layerIndex: number, rotationRandomness: number, trackTimeMs: number, originMs: number): number {
  return argonLayerRateDegPerMs(kind, layerIndex, rotationRandomness) * (trackTimeMs - originMs)
}

export interface ArgonPartAlphaState {
  readonly hyper: boolean
  /** `catchHitState.hitStateAlpha`。 */
  readonly hitAlpha: number
  /** `bananaFlareAlpha`（非香蕉传 1）。 */
  readonly flareAlpha: number
}

/** 部件最终 alpha：`hyperOnly` 且非 hyper → 0；否则 `part.alpha × hitAlpha × (flare ? flareAlpha : 1)`。 */
export function argonPartAlpha(p: ArgonPart, s: ArgonPartAlphaState): number {
  if (p.hyperOnly && !s.hyper) return 0
  return p.alpha * s.hitAlpha * (p.flare ? s.flareAlpha : 1)
}

/** 官方 `Interpolation.ValueAt(time, v1, v2, t1, t2, easing)`（double 版，`Interpolation.cs:334-349`）：
 *  `v1 == v2 → v1`；`current == 0 → v1`；`duration == 0 → v2`；缓动输入**不夹**。 */
export function interpolationValueAt(time: number, v1: number, v2: number, t1: number, t2: number, easing: number): number {
  if (v1 === v2) return v1
  const current = time - t1
  const duration = t2 - t1
  if (current === 0) return v1
  if (duration === 0) return v2
  return v1 + applyEasing(easing, current / duration) * (v2 - v1)
}

/** `ArgonBananaPiece.cs:103-104`：光晕窗口在「在屏时间」的 30% – 80%。 */
export const BANANA_FLARE_START = 0.3
export const BANANA_FLARE_END = 0.8
/** `Easing.OutQuint` 的序号（`storyboard/easing.ts`）。 */
const EASING_OUT_QUINT = 13

/** 香蕉光晕整体 alpha（`ArgonBananaPiece.cs:112-120`）。`lifetimeLeadMs` = 官方 `StartTime − DisplayStartTime`，而 `DisplayStartTime` 是存活起点
 *  （`DrawablePalpableCatchHitObject.cs:20`），所以传 `catchFallModel(AR).lifetimeLeadMs`（L = T + 100·T/440，见 `catchFall.ts`），不是 T 也不是 P（19h 裁定 3）。 */
export function bananaFlareAlpha(objectTimeMs: number, trackTimeMs: number, lifetimeLeadMs: number): number {
  const start = objectTimeMs - lifetimeLeadMs
  const v = interpolationValueAt(trackTimeMs, 1, 0, start + lifetimeLeadMs * BANANA_FLARE_START, start + lifetimeLeadMs * BANANA_FLARE_END, EASING_OUT_QUINT)
  return Math.min(1, Math.max(0, v))
}

/** `ArgonBananaPiece.cs:100,107`：`parent_scale_application = 0.4`；X 缩放 = `0.4 + 0.6 / 显示缩放`，
 *  显示缩放 = `DisplaySize.X / 128` = `ScalingContainer.Scale`（含 `HitObject.Scale` 与香蕉缩放）。
 *  注意：香蕉漏接继续外推时缩放会穿过 0（起始缩放 2.2 时在进度 1.375 处），此刻光晕 alpha 早已为 0，调用方不要在 alpha = 0 时用它。 */
export const BANANA_FLARE_PARENT_SCALE_APPLICATION = 0.4
export function bananaFlareScaleX(displayScale: number): number {
  return BANANA_FLARE_PARENT_SCALE_APPLICATION + (1 - BANANA_FLARE_PARENT_SCALE_APPLICATION) * (1 / displayScale)
}
