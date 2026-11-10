// 39j：导入皮肤的旧版 taiko 组件的 Pixi 场景图（判定圈、鼓面、右条）。数值（位置表、缩放、透明度曲线、右条几何）全在 `legacyPlayfield.ts`，这里只把它们摆进场景图；
// 不读皮肤、不读时钟（调用方把贴图与时间传进来），`TaikoPlayfieldRenderer` 在门满足（皮肤里有那张图）时才构造它们，门不满足时一个节点都不建。
//
// 单位：播放场局部单位 1 = `barHeight / 200` 像素（官方 `TaikoPlayfield` 高 200 单位，`taikoPreempt.ts` 的 `TAIKO_PLAYFIELD_BASE_HEIGHT`）。旧版精灵不设 Size，
// 显示尺寸 = 贴图显示尺寸（原生像素 / `ScaleAdjust`）× 缩放，所以容器按 `unit` 缩放、精灵直接用单位尺寸。

import { Container, Graphics, Sprite, type Texture } from 'pixi.js'
import { drumKeyAlphaAt, drumPositionsFor, hitTargetLayers, INPUT_DRUM_WIDTH, KEY_HOLD_MS, KEY_UP_MS, rightBarRect, type DrumHalfPositions, type RectLike } from './legacyPlayfield.ts'
import { TAIKO_PLAYFIELD_BASE_HEIGHT } from './taikoPreempt.ts'
import type { TaikoAction } from './TaikoRuleset.ts'

/** 一张导入的贴图与它的 `ScaleAdjust`（`@2x` 为 2，否则 1，`getSkinTextureScale`）。 */
export interface LegacyTexture {
  readonly texture: Texture
  readonly scale: number
}

/** 显示尺寸（单位）：原生像素 / `ScaleAdjust`（`Texture.DisplayWidth` / `DisplayHeight`）。 */
function displaySize(tex: LegacyTexture): { width: number; height: number } {
  return { width: tex.texture.width / tex.scale, height: tex.texture.height / tex.scale }
}

/** 精灵按「显示尺寸 × 缩放」摆：`flipX` 时水平镜像（官方 `Scale = (-1, 1)`）。 */
function sizeSprite(sprite: Sprite, tex: LegacyTexture, scale: number, flipX: boolean): void {
  const { width, height } = displaySize(tex)
  sprite.texture = tex.texture
  sprite.scale.set((flipX ? -1 : 1) * ((width * scale) / tex.texture.width), (height * scale) / tex.texture.height)
}

// ── 鼓面 LegacyInputDrum ─────────────────────────────────────────────────────────────────────────

const DRUM_ACTIONS: readonly TaikoAction[] = ['rimLeft', 'centreLeft', 'centreRight', 'rimRight']

/** 每只键的淡入淡出不再有按下记录的时长：按下后 `KEY_HOLD_MS + KEY_UP_MS` 起 alpha 恒 0，之前的按下都不再影响后面的结果。 */
const KEY_EFFECT_MS = KEY_HOLD_MS + KEY_UP_MS

export class LegacyDrumVisual {
  readonly container = new Container()
  /** 每个动作对应的按键精灵（缺图的动作没有）；只读公开，给单测与钩子读真实状态。 */
  readonly sprites = {} as Record<TaikoAction, Sprite>
  private readonly pressTimes: Record<TaikoAction, number[]> = { rimLeft: [], centreLeft: [], centreRight: [], rimRight: [] }

  /**
   * 底图 `taiko-bar-left` 放在 (0,0)、不设尺寸（`LegacyInputDrum.cs:37-40`）；左右半鼓各 `Masking`（`:105-109`，范围 = 鼓面区域 180 × 200）；右半 `Origin = TopRight`、`Scale = (-1, 1)`（`:52-53`）。
   * Rim 的 `Scale = (-1, 1)`、`Origin` 左半 TopRight / 右半 TopLeft（`:111-112`）；Centre 的 `Origin` 左半 TopLeft / 右半 TopRight（`:118`）；位置表按 `Version` 分支（`drumPositionsFor`）。
   * `outer` / `inner` 缺图时对应的精灵不建（该张回落内置鼓面，由渲染器处理）。
   */
  constructor(textures: { readonly base: LegacyTexture; readonly outer: LegacyTexture | null; readonly inner: LegacyTexture | null }, version: number) {
    this.container.label = 'taiko-legacy-drum'
    const base = new Sprite(textures.base.texture)
    sizeSprite(base, textures.base, 1, false)
    this.container.addChild(base)
    const positions = drumPositionsFor(version)
    this.addHalf(false, positions.left, 'rimLeft', 'centreLeft', textures)
    this.addHalf(true, positions.right, 'rimRight', 'centreRight', textures)
  }

  private addHalf(flipped: boolean, positions: DrumHalfPositions, rimAction: TaikoAction, centreAction: TaikoAction, textures: { readonly outer: LegacyTexture | null; readonly inner: LegacyTexture | null }): void {
    const half = new Container()
    if (flipped) {
      // 官方右半：`Origin = TopRight`、`Scale = (-1, 1)`，局部 x ↦ 宽 − x（`mirrorDrumX`）：pivot.x = 宽、scale.x = −1。
      half.pivot.set(INPUT_DRUM_WIDTH, 0)
      half.scale.x = -1
    }
    const mask = new Graphics().rect(0, 0, INPUT_DRUM_WIDTH, TAIKO_PLAYFIELD_BASE_HEIGHT).fill(0xffffff)
    half.addChild(mask)
    half.mask = mask
    if (textures.outer) {
      const rim = new Sprite(textures.outer.texture)
      rim.anchor.set(flipped ? 0 : 1, 0)
      sizeSprite(rim, textures.outer, 1, true)
      rim.position.set(positions.rim.x, positions.rim.y)
      this.registerKeySprite(half, rim, rimAction)
    }
    if (textures.inner) {
      const centre = new Sprite(textures.inner.texture)
      centre.anchor.set(flipped ? 1 : 0, 0)
      sizeSprite(centre, textures.inner, 1, false)
      centre.position.set(positions.centre.x, positions.centre.y)
      this.registerKeySprite(half, centre, centreAction)
    }
    this.container.addChild(half)
  }

  private registerKeySprite(half: Container, sprite: Sprite, action: TaikoAction): void {
    sprite.alpha = 0
    sprite.visible = false
    half.addChild(sprite)
    this.sprites[action] = sprite
  }

  /** 官方 `LegacyInputDrum` 的左上角 = 播放场左上角（`TaikoPlayfield.cs:60-66`）；`top` 是播放场顶边（像素），1 单位 = `unit` 像素。 */
  layout(top: number, unit: number): void {
    this.container.position.set(0, top)
    this.container.scale.set(unit)
  }

  /** 一次按键（`TaikoHalfDrum.OnPressed`，`LegacyInputDrum.cs:130-150`）。不论判定结果、不论来源（键盘、回放、自动游玩）——调用方只管把按下时刻传进来。 */
  press(action: TaikoAction, timeMs: number): void {
    if (this.sprites[action] === undefined) return
    this.pressTimes[action].push(timeMs)
  }

  /** 这一帧每张精灵的透明度（`drumKeyAlphaAt`）。时间回退到某次按下之前时，丢掉比现在晚的按下。 */
  update(timeMs: number): void {
    for (const action of DRUM_ACTIONS) {
      const sprite = this.sprites[action]
      if (sprite === undefined) continue
      const presses = this.pressTimes[action]
      while (presses.length > 0 && presses[presses.length - 1]! > timeMs) presses.pop()
      let alpha = 0
      if (presses.length > 0) {
        alpha = drumKeyAlphaAt(presses, timeMs)
        // 最后一次按下的效果结束后，更早的按下也都结束了（淡入起点只取决于更早按下时刻的值，而它们之后都归 0），可以清掉。
        if (timeMs - presses[presses.length - 1]! >= KEY_EFFECT_MS) presses.length = 0
      }
      sprite.alpha = alpha
      sprite.visible = alpha > 0
    }
  }
}

// ── 右条 TaikoLegacyPlayfieldBackgroundRight ─────────────────────────────────────────────────────

export class LegacyBarVisual {
  readonly container = new Container()
  readonly pattern: Sprite

  constructor(pattern: Texture) {
    this.container.label = 'taiko-legacy-bar'
    this.pattern = new Sprite(pattern)
    this.container.addChild(this.pattern)
  }

  /** 铺满整个播放场（`rightBarRect`：`RelativeSizeAxes = Both`、`Size = One`，`TaikoLegacyPlayfieldBackgroundRight.cs:29-34`），贴图只决定图案。像素坐标，不按单位缩放。 */
  layout(playfield: RectLike): void {
    const rect = rightBarRect(playfield)
    this.pattern.position.set(rect.x, rect.y)
    this.pattern.width = rect.width
    this.pattern.height = rect.height
  }
}

// ── 判定圈 TaikoLegacyHitTarget ──────────────────────────────────────────────────────────────────

export class LegacyHitTargetVisual {
  readonly container = new Container()
  /** `approachcircle` 那一张；皮肤里没有时为 null（该张回落内置外圈，不在这里画）。 */
  readonly approach: Sprite | null
  readonly target: Sprite

  constructor(textures: { readonly approach: LegacyTexture | null; readonly target: LegacyTexture }) {
    this.container.label = 'taiko-legacy-hit-target'
    const [approachLayer, targetLayer] = hitTargetLayers()
    this.approach = textures.approach === null ? null : this.addLayer(textures.approach, approachLayer!.scale, approachLayer!.alpha)
    this.target = this.addLayer(textures.target, targetLayer!.scale, targetLayer!.alpha)
  }

  private addLayer(tex: LegacyTexture, scale: number, alpha: number): Sprite {
    const sprite = new Sprite(tex.texture)
    sprite.anchor.set(0.5)
    sizeSprite(sprite, tex, scale, false)
    sprite.alpha = alpha
    this.container.addChild(sprite)
    return sprite
  }

  /** 中心在判定线 × 轨道中线（`TaikoPlayfield.cs:98-119`），1 单位 = `unit` 像素。 */
  layout(hitTargetX: number, centreY: number, unit: number): void {
    this.container.position.set(hitTargetX, centreY)
    this.container.scale.set(unit)
  }
}
