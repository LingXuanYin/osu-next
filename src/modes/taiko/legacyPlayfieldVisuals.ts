// 39j：导入皮肤的旧版 taiko 组件的 Pixi 场景图（判定圈、鼓面、右条）。数值（位置表、缩放、透明度曲线、右条几何）全在 `legacyPlayfield.ts`，这里只把它们摆进场景图；
// 不读皮肤、不读时钟（调用方把贴图与时间传进来），`TaikoPlayfieldRenderer` 在门满足（皮肤里有那张图）时才构造它们，门不满足时一个节点都不建。
//
// 单位：播放场局部单位 1 = `barHeight / 200` 像素（官方 `TaikoPlayfield` 高 200 单位，`taikoPreempt.ts` 的 `TAIKO_PLAYFIELD_BASE_HEIGHT`）。旧版精灵不设 Size，
// 显示尺寸 = 贴图显示尺寸（原生像素 / `ScaleAdjust`）× 缩放，所以容器按 `unit` 缩放、精灵直接用单位尺寸。

import { Container, Graphics, Sprite, type Texture } from 'pixi.js'
import type { TaikoDrumReading, TaikoLegacyScrollerReading, TaikoLegacySwellReading } from '../shared/visibilityHook.ts'
import { layoutLegacyText } from '../../skin/legacyFont.ts'
import type { LegacyGlyphTexture } from '../../skin/legacyGlyphTexture.ts'
import { drumKeyAlphaAt, drumPositionsFor, hitTargetLayers, INPUT_DRUM_WIDTH, kiaiGlowAlphaAfterFrame, KEY_HOLD_MS, KEY_UP_MS, rightBarRect, type DrumHalfPositions, type RectLike } from './legacyPlayfield.ts'
import { KIAI_GLOW_COLOUR, KIAI_GLOW_SCALE, kiaiGlowScaleAt, kiaiGlowSpriteAlphaAfterFrame } from './legacyKiai.ts'
import { approachSizeAt, bodyAlphaAt, clearPoseAt, LegacySwellMotion, remainingText, SWELL_APPROACH_ALPHA, SWELL_APPROACH_SCALE, SWELL_CLEAR_START_Y, SWELL_DISPLAY_POSITION, SWELL_TEXT_POSITION, warningPoseAt } from './legacySwell.ts'
import { advanceScrollerOffset, ScrollerPassState, scrollerTileCount } from './legacyScroller.ts'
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

  /** 钩子读数：每张按键精灵当前的透明度与位置（锚点）的画布坐标，真实节点状态。 */
  reading(): NonNullable<TaikoDrumReading['legacy']> {
    const keys: { -readonly [A in TaikoAction]?: { alpha: number; x: number; y: number } } = {}
    for (const action of DRUM_ACTIONS) {
      const sprite = this.sprites[action]
      if (sprite === undefined) continue
      const p = sprite.getGlobalPosition()
      keys[action] = { alpha: sprite.visible ? sprite.alpha : 0, x: p.x, y: p.y }
    }
    return { keys }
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
  /** `taiko-bar-right-glow` kiai 光（`TaikoLegacyPlayfieldBackgroundRight.cs:35-40`）；皮肤里没有时为 null（内置里没有对应零件，不画）。 */
  readonly glow: Sprite | null
  private glowAlpha = 0

  constructor(pattern: Texture, glow: Texture | null) {
    this.container.label = 'taiko-legacy-bar'
    this.pattern = new Sprite(pattern)
    this.glow = glow === null ? null : new Sprite(glow)
    if (this.glow) this.glow.alpha = 0
    this.container.addChild(this.pattern, ...(this.glow ? [this.glow] : []))
  }

  /** 铺满整个播放场（`rightBarRect`：`RelativeSizeAxes = Both`、`Size = One`，`TaikoLegacyPlayfieldBackgroundRight.cs:29-34`），贴图只决定图案。像素坐标，不按单位缩放。 */
  layout(playfield: RectLike): void {
    const rect = rightBarRect(playfield)
    for (const sprite of [this.pattern, ...(this.glow ? [this.glow] : [])]) {
      sprite.position.set(rect.x, rect.y)
      sprite.width = rect.width
      sprite.height = rect.height
    }
  }

  /** 每帧：kiai 中 alpha + |dt| / 200，否则 − |dt| / 200（`kiaiGlowAlphaAfterFrame`）。`dtMs` 是游玩时间的帧间增量。 */
  update(kiaiActive: boolean, dtMs: number): void {
    this.glowAlpha = kiaiGlowAlphaAfterFrame(this.glowAlpha, kiaiActive, dtMs)
    if (this.glow) this.glow.alpha = this.glowAlpha
  }
}

// ── kiai 光圈 LegacyKiaiGlow ─────────────────────────────────────────────────────────────────────

export class LegacyKiaiGlowVisual {
  readonly container = new Container()
  private readonly sprite: Sprite
  private readonly tex: LegacyTexture
  private alpha = 0
  /** 47m：最近一次 `update()` 用来算缩放的「kiai 中最近一次命中」时刻（只供钩子读：宽度与它同出一次 render）。 */
  private scaleHitMs: number | null = null

  constructor(tex: LegacyTexture) {
    this.tex = tex
    this.container.label = 'taiko-legacy-kiai-glow'
    this.sprite = new Sprite(tex.texture)
    this.sprite.anchor.set(0.5)
    this.sprite.tint = KIAI_GLOW_COLOUR
    this.sprite.alpha = 0
    scaleSprite(this.sprite, tex, KIAI_GLOW_SCALE)
    this.container.addChild(this.sprite)
  }

  /** 圆心与判定圈同点（两者都在「Elements behind hit objects」里居中，`TaikoPlayfield.cs:98-117`），1 单位 = `unit` 像素。 */
  layout(hitTargetX: number, centreY: number, unit: number): void {
    this.container.position.set(hitTargetX, centreY)
    this.container.scale.set(unit)
  }

  /** 每帧：透明度 100 ms 淡入 / 600 ms 淡出，缩放跟 kiai 中最近一次命中（`latestKiaiHitMs`）。 */
  update(kiaiActive: boolean, dtMs: number, nowMs: number, latestKiaiHitMs: number | null): void {
    this.alpha = kiaiGlowSpriteAlphaAfterFrame(this.alpha, kiaiActive, dtMs)
    this.sprite.alpha = this.alpha
    this.scaleHitMs = latestKiaiHitMs
    scaleSprite(this.sprite, this.tex, kiaiGlowScaleAt(nowMs, latestKiaiHitMs))
  }

  reading(): { alpha: number; tint: number; widthPx: number; x: number; y: number; scaleHitMs: number | null } {
    const b = this.sprite.getBounds()
    return { alpha: this.sprite.alpha, tint: this.sprite.tint, widthPx: b.maxX - b.minX, x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, scaleHitMs: this.scaleHitMs }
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

// ── 摇铃 LegacySwell ─────────────────────────────────────────────────────────────────────────────

export interface LegacySwellTextures {
  /** `spinner-warning`；缺图时官方是缩放 0.18 的空贴图，什么也看不见，这里不建。 */
  readonly warning: LegacyTexture | null
  /** `spinner-circle`：摇铃的门，必有。 */
  readonly circle: LegacyTexture
  readonly approach: LegacyTexture | null
  /** `spinner-osu` 完成图。 */
  readonly clear: LegacyTexture | null
}

/** 皮肤的分数字体（剩余次数用 `LegacyFont.Score`，`LegacySwell.cs:90`）：前缀、字距与已加载的字形表。 */
export interface LegacySwellFont {
  readonly prefix: string
  readonly overlap: number
  readonly glyphs: ReadonlyMap<string, LegacyGlyphTexture | null>
}

export interface LegacySwellFrame {
  readonly timeMs: number
  readonly startMs: number
  readonly endMs: number
  /** 判定时刻；未判定为 null。 */
  readonly judgedAtMs: number | null
  /** 判定为命中（`ArmedState.Hit`）。 */
  readonly hit: boolean
  readonly requiredHits: number
  readonly numHits: number
  /** 游玩时间的帧间增量（可为负）。 */
  readonly dtMs: number
  /** 这个视觉刚被分配给这个摇铃：阻尼状态直接到目标。 */
  readonly fresh: boolean
}

/** 精灵显示尺寸 = 贴图显示尺寸 × `scaleX` / `scaleY`（单位）；缩放只改节点的 scale，不重设贴图。 */
function scaleSprite(sprite: Sprite, tex: LegacyTexture, scaleX: number, scaleY: number = scaleX): void {
  const { width, height } = displaySize(tex)
  sprite.scale.set((width * scaleX) / tex.texture.width, (height * scaleY) / tex.texture.height)
}

function centredSprite(tex: LegacyTexture): Sprite {
  const sprite = new Sprite(tex.texture)
  sprite.anchor.set(0.5)
  scaleSprite(sprite, tex, 1)
  return sprite
}

/**
 * 导入皮肤的摇铃（官方 `LegacySwell`，门 `spinner-circle`）。**容器原点 = 摇铃中心，单位 = 播放场局部单位**：渲染器把 `container` 摆到摇铃中心并按 `unit` 缩放；
 * 偏移容器（主体 + 完成图）中心在 (250, 100)，`warning` 在摇铃中心（`LegacySwell.cs:24`、`:52-64`）。时间线与阻尼全在 `legacySwell.ts`。
 */
export class LegacySwellVisual {
  readonly container = new Container()
  readonly motion = new LegacySwellMotion()
  private readonly textures: LegacySwellTextures
  private readonly font: LegacySwellFont | null
  private readonly warning: Sprite | null
  private readonly offset = new Container()
  private readonly body = new Container()
  private readonly circle: Sprite
  private readonly approach: Sprite | null
  private readonly digits = new Container()
  private readonly digitSprites: Sprite[] = []
  private readonly digitNames: string[] = []
  private readonly clear: Sprite | null
  private text = ''
  private glyphCount = 0

  constructor(textures: LegacySwellTextures, font: LegacySwellFont | null) {
    this.container.label = 'taiko-legacy-swell'
    this.textures = textures
    this.font = font
    this.warning = textures.warning === null ? null : centredSprite(textures.warning)
    this.offset.position.set(SWELL_DISPLAY_POSITION.x, SWELL_DISPLAY_POSITION.y)
    this.circle = centredSprite(textures.circle)
    this.approach = textures.approach === null ? null : centredSprite(textures.approach)
    this.digits.position.set(SWELL_TEXT_POSITION.x, SWELL_TEXT_POSITION.y)
    this.body.alpha = 0
    this.body.addChild(this.circle, ...(this.approach ? [this.approach] : []), this.digits)
    this.clear = textures.clear === null ? null : centredSprite(textures.clear)
    if (this.clear) {
      this.clear.position.set(0, SWELL_CLEAR_START_Y)
      this.clear.alpha = 0
      this.clear.visible = false
    }
    this.offset.addChild(this.body, ...(this.clear ? [this.clear] : []))
    this.container.addChild(...(this.warning ? [this.warning] : []), this.offset)
  }

  /** 回池前复位：下一个摇铃从头开始。 */
  reset(): void {
    this.motion.reset()
    this.text = ''
    this.glyphCount = 0
    for (const s of this.digitSprites) s.visible = false
  }

  update(f: LegacySwellFrame): void {
    const { warning, approach, clear } = this.textures
    if (this.warning !== null && warning !== null) {
      const pose = warningPoseAt(f.timeMs, f.startMs)
      this.warning.position.set(pose.x, pose.y)
      scaleSprite(this.warning, warning, pose.scale)
      this.warning.alpha = pose.alpha
    }
    this.body.alpha = bodyAlphaAt(f.timeMs, f.startMs, f.judgedAtMs)

    // 新出现、回退、命中数变少（seek）：阻尼状态直接到目标，再用 Δt = 0 把判定后的放大读出来；其余按帧间增量阻尼。
    const snap = f.fresh || f.dtMs < 0 || f.numHits < this.motion.hits
    if (snap) this.motion.snap(f.requiredHits, f.numHits)
    this.motion.step(snap ? 0 : f.dtMs, f.timeMs, f.requiredHits, f.numHits, f.judgedAtMs)
    scaleSprite(this.circle, this.textures.circle, this.motion.circleScale)
    this.circle.rotation = (this.motion.circleRotationDeg * Math.PI) / 180

    if (this.approach !== null && approach !== null) {
      const { width, height } = displaySize(approach)
      const duration = f.endMs - f.startMs
      const w = approachSizeAt(f.timeMs, f.startMs, duration, width)
      const h = approachSizeAt(f.timeMs, f.startMs, duration, height)
      scaleSprite(this.approach, approach, (w / width) * SWELL_APPROACH_SCALE, (h / height) * SWELL_APPROACH_SCALE)
      this.approach.alpha = SWELL_APPROACH_ALPHA
    }

    this.updateDigits(remainingText(f.requiredHits, f.numHits))
    this.digits.scale.set(this.motion.textScale)

    if (this.clear !== null && clear !== null) {
      const pose = clearPoseAt(f.timeMs, f.judgedAtMs, f.hit)
      this.clear.position.set(0, pose.y)
      scaleSprite(this.clear, clear, pose.scale)
      this.clear.alpha = pose.alpha
      this.clear.visible = pose.alpha > 0
    }
  }

  /** 文字变了才重排（字形精灵按需增长，多出来的藏起来）。排版与字形查找在 39e 的 `layoutLegacyText`；整行居中（官方 `Anchor = Origin = Centre`），顶对齐。 */
  private updateDigits(text: string): void {
    if (text === this.text) return
    this.text = text
    const font = this.font
    if (font === null) return
    const layout = layoutLegacyText(text, { prefix: font.prefix, overlap: font.overlap, fixedWidth: false, lookup: (name) => font.glyphs.get(name) ?? null })
    this.glyphCount = layout.glyphs.length
    layout.glyphs.forEach((glyph, i) => {
      const tex = font.glyphs.get(glyph.textureName)!
      let sprite = this.digitSprites[i]
      if (sprite === undefined) {
        sprite = new Sprite(tex.texture)
        this.digitSprites.push(sprite)
        this.digits.addChild(sprite)
      }
      sprite.texture = tex.texture
      sprite.scale.set(tex.width / tex.texture.width, tex.height / tex.texture.height)
      sprite.position.set(glyph.x - layout.width / 2, -layout.height / 2)
      sprite.visible = true
      this.digitNames[i] = glyph.textureName
    })
    for (let i = layout.glyphs.length; i < this.digitSprites.length; i++) this.digitSprites[i]!.visible = false
  }

  /** 钩子读数：真实节点状态（见 `TaikoLegacySwellReading`）。 */
  reading(): TaikoLegacySwellReading {
    const box = (s: Sprite): { width: number; height: number } => ({ width: s.width, height: s.height })
    return {
      offset: { x: this.offset.position.x, y: this.offset.position.y },
      warning: this.warning === null ? null : { x: this.warning.position.x, y: this.warning.position.y, ...box(this.warning), alpha: this.warning.alpha },
      bodyAlpha: this.body.alpha,
      circle: { ...box(this.circle), rotationDeg: (this.circle.rotation * 180) / Math.PI },
      approach: this.approach === null ? null : { ...box(this.approach), alpha: this.approach.alpha },
      digits:
        this.glyphCount === 0
          ? null
          : {
              text: this.text,
              scale: this.digits.scale.x,
              x: this.digits.position.x,
              y: this.digits.position.y,
              glyphs: this.digitSprites.slice(0, this.glyphCount).map((s, i) => ({ textureName: this.digitNames[i]!, x: s.position.x, width: s.width })),
            },
      clear: this.clear === null ? null : { y: this.clear.position.y, ...box(this.clear), alpha: this.clear.alpha },
    }
  }
}

// ── 卷轴 LegacyTaikoScroller ─────────────────────────────────────────────────────────────────────

/**
 * 导入皮肤的卷轴（官方 `LegacyTaikoScroller`，门 `taiko-slider`）：一串首尾相接的瓦片（每块 = 通过图 + 失败图叠在同一位置），横向滚动。像素坐标，原点在画布左上角。
 * 瓦片高 = 带高；每张图按「带高 / 自己的高」等比缩放（`ScrollerSprite.Update`），瓦片宽取两张里宽的那个（`AutoSizeAxes = X`）。滚动与通过 / 失败的数值在 `legacyScroller.ts`。
 * 缺 `taiko-slider-fail` 时不建失败图（内置里没有对应零件）。
 */
export class LegacyScrollerVisual {
  readonly container = new Container()
  private readonly passLayer = new Container()
  private readonly failLayer = new Container()
  private readonly passSprites: Sprite[] = []
  private readonly failSprites: Sprite[] = []
  private readonly state = new ScrollerPassState()
  private offset = 0
  private bandWidth = 0
  private bandHeight = 0
  private tileWidth = 0
  private readonly pass: LegacyTexture
  private readonly fail: LegacyTexture | null

  constructor(pass: LegacyTexture, fail: LegacyTexture | null) {
    this.pass = pass
    this.fail = fail
    this.container.label = 'taiko-legacy-scroller'
    this.container.addChild(this.passLayer, ...(fail === null ? [] : [this.failLayer]))
  }

  /** 画布宽与带高（像素）。带高 = 画布顶边到播放场顶边再往下 1/20 播放场高（`scrollerBandHeight`）。尺寸变了才重排。 */
  layout(bandWidth: number, bandHeight: number): void {
    if (bandWidth === this.bandWidth && bandHeight === this.bandHeight) return
    this.bandWidth = bandWidth
    this.bandHeight = bandHeight
    const aspect = (tex: LegacyTexture | null): number => (tex === null ? 0 : tex.texture.width / tex.texture.height)
    this.tileWidth = bandHeight * Math.max(aspect(this.pass), aspect(this.fail))
    const count = scrollerTileCount(this.tileWidth, bandWidth)
    this.fit(this.passSprites, this.passLayer, this.pass, count)
    if (this.fail !== null) this.fit(this.failSprites, this.failLayer, this.fail, count)
    this.offset = advanceScrollerOffset(this.offset, 0, this.tileWidth)
  }

  private fit(sprites: Sprite[], layer: Container, tex: LegacyTexture, count: number): void {
    while (sprites.length < count) {
      const sprite = new Sprite(tex.texture)
      sprites.push(sprite)
      layer.addChild(sprite)
    }
    while (sprites.length > count) sprites.pop()!.destroy()
    for (const sprite of sprites) {
      sprite.height = this.bandHeight
      sprite.width = this.bandHeight * (tex.texture.width / tex.texture.height)
    }
  }

  /** 推进一帧：`frameMs` 是游玩时间的帧间增量（暂停 0、倍速同比、回退为负），`passing` 是最近一次影响连击的判定的结果。 */
  update(frameMs: number, timeMs: number, passing: boolean): void {
    this.offset = advanceScrollerOffset(this.offset, frameMs, this.tileWidth)
    const alphas = this.state.update(passing, timeMs)
    this.passLayer.alpha = alphas.passAlpha
    this.failLayer.alpha = alphas.failAlpha
    for (let i = 0; i < this.passSprites.length; i++) this.passSprites[i]!.position.x = this.offset + i * this.tileWidth
    for (let i = 0; i < this.failSprites.length; i++) this.failSprites[i]!.position.x = this.offset + i * this.tileWidth
  }

  reading(): TaikoLegacyScrollerReading {
    return {
      bandHeight: this.passSprites[0]?.height ?? 0,
      tileWidth: this.tileWidth,
      tileCount: this.passSprites.length,
      offset: this.passSprites[0]?.position.x ?? 0,
      passAlpha: this.passLayer.alpha,
      failAlpha: this.fail === null ? null : this.failLayer.alpha,
    }
  }
}
