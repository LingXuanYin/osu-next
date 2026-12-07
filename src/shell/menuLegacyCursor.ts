// #198「对齐 stable」：菜单光标换成导入皮肤的 `cursor` / `cursormiddle` / `cursortrail`（纯函数与模型，不碰 DOM、不读时钟）。
//
// 官方 lazer 的菜单光标不读旧皮肤（`MenuCursorContainer.cs` 用的是自己的贴图）；stable 在菜单里用的就是皮肤的游玩光标。
// 行为照游玩里的旧版光标，常量与 skin.ini 的读法与游玩共用（`modes/osu/cursorVisuals.ts`）：
//   - `cursor` 按下放大到 1.3 倍、100 ms、`Easing.Out`，松开同样回 1（`LegacyCursor.cs:62-69`），`CursorExpand` 关时不放大（`OsuCursor.cs:118`）；
//   - `CursorRotate` 开时 `cursor` 每 10 秒顺时针转一圈（`LegacyCursor.cs:14`、`:57`），`cursormiddle` 不放大不转；
//   - `CursorCentre` 开时两张图以中心对准指针，关时以左上角对准（`LegacyCursor.cs:34`、`:41-50`）；
//   - 拖尾：皮肤有 `cursormiddle` 时沿路径插片、寿命 500 ms、加色；没有时是分离拖尾，每 1000/60 ms 在当前位置落一片、寿命 150 ms、不加色，
//     原点按 `CursorCentre`（`LegacyCursorTrail.cs:43-72`）；`CursorTrailRotate` 开时片随 `cursor` 当前的转角转。
// 尺寸：游玩里旧版光标与拖尾的贴图都乘了 1.6 的 `ScaleAdjust`（`NonPlayfieldSprite.cs:22`、`LegacyCursorTrail.cs:62`），正好抵掉 osu! playfield
// 相对 1024×768 画布的 1.6 倍，所以在屏幕单位里显示尺寸 = 像素 / @2x 倍率。菜单光标在最外层，单位取 min(宽/1024, 高/768)，再乘「菜单光标大小」。

import type { LegacySkinLayer } from '../skin/import/LegacySkinLayer.ts'
import { CursorTrailModel } from '../modes/osu/cursorTrailModel.ts'
import {
  LEGACY_DISJOINT_TRAIL_INTERVAL_MS,
  legacyCursorCentre,
  legacyCursorContractScaleAt,
  legacyCursorExpand,
  legacyCursorExpandScaleAt,
  legacyCursorRotate,
  legacyCursorRotationAt,
  legacyCursorTrailRotate,
  legacyTrailIntervalMultiplier,
  legacyTrailLifetimeMs,
  legacyTrailPartAlpha,
} from '../modes/osu/cursorVisuals.ts'

export interface MenuLegacyImage {
  readonly url: string
  /** @2x 倍率（`@2x` 文件为 2，否则 1）。 */
  readonly scale: number
}

export interface MenuLegacyCursorParts {
  readonly cursor: MenuLegacyImage
  readonly middle: MenuLegacyImage | null
  readonly trail: MenuLegacyImage | null
  readonly centre: boolean
  readonly spin: boolean
  readonly expand: boolean
  readonly trailRotate: boolean
  /** 皮肤没有 `cursormiddle` 时为 true（`LegacyCursorTrail.cs:43-45`）。 */
  readonly disjointTrail: boolean
}

function imageOf(layer: LegacySkinLayer, name: string): MenuLegacyImage | null {
  const url = layer.getTextureUrl(name)
  return url === null ? null : { url, scale: layer.getTextureScale(name) ?? 1 }
}

/** 从玩家导入的那一层取菜单光标要的部件；没有 `cursor` 返回 `null`（菜单光标保持本仓原生的）。 */
export function menuLegacyCursorParts(layer: LegacySkinLayer): MenuLegacyCursorParts | null {
  const cursor = imageOf(layer, 'cursor')
  if (cursor === null) return null
  const middle = imageOf(layer, 'cursormiddle')
  return {
    cursor,
    middle,
    trail: imageOf(layer, 'cursortrail'),
    centre: legacyCursorCentre(layer),
    spin: legacyCursorRotate(layer),
    expand: legacyCursorExpand(layer),
    trailRotate: legacyCursorTrailRotate(layer),
    disjointTrail: middle === null,
  }
}

/** 一张图在菜单里的显示边长（CSS px）：像素 / @2x 倍率 × 单位 × 菜单光标大小（见文件头）。 */
export function menuLegacyDisplayPx(naturalPx: number, textureScale: number, unitPx: number, sizeSetting: number): number {
  return (naturalPx / textureScale) * unitPx * sizeSetting
}

/** `cursor` 的放大与转动（见文件头）。时间由调用方传入（毫秒，同一时基）。 */
export class MenuLegacyCursorMotion {
  readonly #spin: boolean
  readonly #expand: boolean
  readonly #spinStartMs: number
  /** 0：静止（1 倍）；1：按下放大中；2：松开收回中。 */
  #phase: 0 | 1 | 2 = 0
  #phaseStartMs = 0
  #contractFrom = 1

  constructor(options: { readonly spin: boolean; readonly expand: boolean }, startMs: number) {
    this.#spin = options.spin
    this.#expand = options.expand
    this.#spinStartMs = startMs
  }

  press(nowMs: number): void {
    if (!this.#expand) return
    this.#phase = 1
    this.#phaseStartMs = nowMs
  }

  release(nowMs: number): void {
    if (!this.#expand || this.#phase !== 1) return
    this.#contractFrom = this.scale(nowMs)
    this.#phase = 2
    this.#phaseStartMs = nowMs
  }

  scale(nowMs: number): number {
    if (this.#phase === 1) return legacyCursorExpandScaleAt(nowMs - this.#phaseStartMs)
    if (this.#phase === 2) return legacyCursorContractScaleAt(nowMs - this.#phaseStartMs, this.#contractFrom)
    return 1
  }

  /** 顺时针为正（度，CSS `rotate` 同向）。 */
  rotationDeg(nowMs: number): number {
    if (!this.#spin) return 0
    return (legacyCursorRotationAt(nowMs - this.#spinStartMs) * 180) / Math.PI
  }
}

/** 拖尾一片的回调：位置（CSS px）、透明度、出生时的放大倍数。 */
export type MenuTrailVisitor = (x: number, y: number, alpha: number, scale: number) => void

/** 拖尾的片（坐标是视口 CSS px）。分离与否、寿命、间距见文件头；环形缓冲与插片照游玩的 `CursorTrailModel`。 */
export class MenuLegacyTrail {
  readonly #model: CursorTrailModel
  readonly #disjoint: boolean
  readonly #lifetimeMs: number
  #lastDisjointMs = Number.NEGATIVE_INFINITY
  #lastX = Number.NaN
  #lastY = Number.NaN

  constructor(options: { readonly disjoint: boolean; readonly displayWidthPx: number }) {
    this.#disjoint = options.disjoint
    this.#lifetimeMs = legacyTrailLifetimeMs(options.disjoint)
    this.#model = new CursorTrailModel({
      textureDisplayWidthPx: options.displayWidthPx,
      lifetimeMs: this.#lifetimeMs,
      interpolate: !options.disjoint,
      avoidDrawingNearCursor: !options.disjoint,
      intervalMultiplier: 1,
    })
  }

  /**
   * 每帧一次。`visible` 为假（光标收起：触屏、窗口失焦）时不落新片，旧片照常淡出。
   * `expandScale` 是新片的缩放（`cursor` 此刻的放大倍数，`OsuCursorContainer` 的 `CurrentExpandedScale`）；`sizeSetting` 是菜单光标大小（间距乘数用它）。
   */
  update(nowMs: number, x: number, y: number, visible: boolean, expandScale: number, sizeSetting: number): void {
    if (!visible) return
    if (this.#disjoint) {
      if (nowMs - this.#lastDisjointMs < LEGACY_DISJOINT_TRAIL_INTERVAL_MS) return
      this.#lastDisjointMs = nowMs
      this.#model.addPosition(x, y, nowMs, expandScale, expandScale)
      return
    }
    if (x === this.#lastX && y === this.#lastY) return
    this.#lastX = x
    this.#lastY = y
    this.#model.setIntervalMultiplier(legacyTrailIntervalMultiplier(sizeSetting))
    this.#model.addPosition(x, y, nowMs, expandScale, expandScale)
  }

  forEachPart(nowMs: number, visit: MenuTrailVisitor): void {
    this.#model.forEachLivePart(nowMs, (x, y, ageMs, scaleX) => visit(x, y, legacyTrailPartAlpha(ageMs, this.#lifetimeMs), scaleX))
  }
}
