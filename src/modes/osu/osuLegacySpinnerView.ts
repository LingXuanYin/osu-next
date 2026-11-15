// 39f：导入皮肤的旧版转盘（官方 `LegacyNewStyleSpinner` / `LegacyOldStyleSpinner`，`pinned-b11b274d`）的 Pixi 节点与逐帧绘制。
// 选择、几何与时间线的数学在 `osuLegacySpinner.ts`（纯函数，出处与手算在那里）；这里只做映射。
//
// 单位：`root` 里一律是官方 640×480 窗口坐标（`LegacySpinner.cs:24-25`）；`root.position` 是窗口原点在画布上的位置，`root.scale` 是画布缩放
// （1 个窗口单位 = 1 个 osu!px，`windowToPlayfield` 是纯平移），所以官方的数字可以原样写。
// 层序照官方：新式 = glow、bottom、top、middle2、middle，之后是 approach circle；旧式 = background、circle、metre、approach circle；
// 两式的读数层（bonus、SPM 底图与数字、spin、clear）都在最上面（`LegacySpinner.cs:50-52` 的容器 `Depth = float.MinValue`）。
// 池化：节点只在 `new LegacySpinnerView` 时建（经 `OsuNodeFactory`），之后每帧只改属性。
//
// 已知偏离（票面裁定 4、5）：皮肤缺零件（新式没有 spinner-middle、旧式没有 spinner-metre 等）时官方从 classic 默认皮肤取，classic 的贴图不是 MIT，本仓不画那一层；
// 皮肤没有分数字体（score-0）时官方也由 classic 答，本仓不画 bonus 与 SPM 数字（SPM 底图照画）。

import { Container, Graphics, Sprite, Texture } from 'pixi.js'
import { skinTexturesFor, type OsuSkinTextures } from './skinTextureBridge.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { loadLegacyFontKit, type LegacyFontKit } from '../../skin/legacyFontKit.ts'
import { LegacyGlyphRow, type LegacyGlyphRowReading } from '../../skin/legacyGlyphRow.ts'
import { loadImageTexture } from '../../skin/loadImageTexture.ts'
import { argonBonusScore } from './osuArgonSpinner.ts'
import { spinnerRpmText } from './osuFeedbackCurves.ts'
import type { OsuNodeFactory } from './osuFeedbackStats.ts'
import {
  LEGACY_SPINNER_LAYOUT,
  LEGACY_SPINNER_SPRITE_SCALE,
  LEGACY_SPINNER_TOP_OFFSET,
  approachCircleScale,
  bonusCounterAt,
  clearSpriteAt,
  legacyFixedMiddleTint,
  legacyGroupAlpha,
  metreBarCount,
  metreWindow,
  newStyleGlowAlpha,
  newStyleGlowHitFade,
  newStyleGlowTint,
  newStyleRotations,
  newStyleScale,
  spinSpriteAlpha,
  spmOffsetY,
} from './osuLegacySpinner.ts'

const DEG = Math.PI / 180
const WHITE = 0xffffff
/** `LegacyOldStyleSpinner.cs:44`：皮肤没声明 `SpinnerBackground` 时背景的着色。 */
const OLD_STYLE_DEFAULT_BACKGROUND_TINT = 0x646464

/** 一张皮肤贴图与它的 `@2x` 折算（官方 `Texture.ScaleAdjust`）：显示尺寸 = 原生像素 / `scaleAdjust`。 */
export interface LegacySpinnerPart {
  readonly texture: Texture
  readonly scaleAdjust: number
}

/** 皮肤里这个转盘用到的东西，渲染器 `create()` 里装一次（渲染帧里不 await）。 */
export interface LegacySpinnerAssets {
  readonly style: 'new' | 'old'
  /** 按官方文件名（`spinner-top` 等）索引；皮肤链上没有的名字不在表里。 */
  readonly parts: ReadonlyMap<string, LegacySpinnerPart>
  /** 分数字体（bonus 与 SPM 数字，`LegacySpriteText(LegacyFont.Score)`）；皮肤链上没有 `score-0` 时为 null。 */
  readonly scoreFont: LegacyFontKit | null
  /** 旧式背景着色：`[Colours] SpinnerBackground`，没声明 (100, 100, 100)。 */
  readonly backgroundTint: number
  /** `LegacyOldStyleSpinner.cs:35`：`SpinnerNoBlink` 不是真就闪烁（没声明也闪烁）。 */
  readonly blink: boolean
}

const NEW_STYLE_NAMES = ['spinner-glow', 'spinner-bottom', 'spinner-top', 'spinner-middle2', 'spinner-middle', 'spinner-approachcircle'] as const
const OLD_STYLE_NAMES = ['spinner-background', 'spinner-circle', 'spinner-metre', 'spinner-approachcircle'] as const
const COMMON_NAMES = ['spinner-rpm', 'spinner-spin', 'spinner-clear'] as const

async function tryLoadPart(textures: OsuSkinTextures, name: string): Promise<LegacySpinnerPart | null> {
  try {
    const texture = await textures.get(name)
    return { texture, scaleAdjust: textures.scale(name) ?? 1 }
  } catch {
    return null // 皮肤链上没有这张图：官方从 classic 取，本仓不画这一层（已知偏离）
  }
}

/** 装一次：按选出的样式取各层贴图（缺的跳过）、分数字体、背景色与闪烁开关。皮肤缺省为 `currentSkin`；48u：游玩中换层时传目标开关下的快照。 */
export async function loadLegacySpinnerAssets(style: 'new' | 'old', skin: ComposedSkin = currentSkin): Promise<LegacySpinnerAssets> {
  const textures = skinTexturesFor(skin)
  const names = [...(style === 'new' ? NEW_STYLE_NAMES : OLD_STYLE_NAMES), ...COMMON_NAMES]
  const loaded = await Promise.all(names.map(async (name) => [name, await tryLoadPart(textures, name)] as const))
  const parts = new Map<string, LegacySpinnerPart>()
  for (const [name, part] of loaded) if (part) parts.set(name, part)
  const scoreFont = await loadLegacyFontKit(skin, 'score', { loadTexture: loadImageTexture })
  const background = skin.getConfig<{ r: number; g: number; b: number }>('SpinnerBackground')
  const backgroundTint = background ? (background.r << 16) | (background.g << 8) | background.b : OLD_STYLE_DEFAULT_BACKGROUND_TINT
  return { style, parts, scoreFont, backgroundTint, blink: skin.getConfig<boolean>('SpinnerNoBlink') !== true }
}

/** 每帧的输入。渲染器每帧往 `view.frame` 里写字段再调 `update()`（复用对象）。 */
export interface LegacySpinnerFrame {
  nowMs: number
  startMs: number
  endMs: number
  preemptMs: number
  fadeInMs: number
  /** 结果已出：`HitStateUpdateTime`（本仓取转盘结束时刻）；还没有结果为 null。 */
  hitStateMs: number | null
  /** 结果是 Hit（Great / Ok / Meh）；Miss 与没有结果为假。 */
  hit: boolean
  /** `DrawableSpinner.Progress`。 */
  progress: number
  /** `RotationTracker.Rotation`（度，阻尼后的视觉旋转量）。 */
  rotationDeg: number
  /** `Result.TimeCompleted`；还没转够为 null。 */
  completedAtMs: number | null
  completedFullSpins: number
  spinsRequired: number
  maximumBonusSpins: number
  /** 每个整圈完成的时刻（`OsuSpinnerState.fullSpinTimesMs`），与转盘的 tick（第 i 圈命中第 i 个 tick，种类与是否已判定）。 */
  fullSpinTimesMs: readonly number[]
  ticks: readonly { readonly kind: string; readonly judged: boolean }[]
  /** `SpinnerSpmCalculator` 的转/分钟。 */
  rpm: number
  /** 窗口原点（640×480 的左上角）在画布上的位置与画布缩放。 */
  originX: number
  originY: number
  canvasScale: number
  /** 非 null 时取代官方的整组淡出（HD 的转盘淡出替换默认的 240 ms）。 */
  groupAlphaAfterEnd: number | null
}

/** 钩子 `window.__owOsuFeedback().spinners[].legacy` 读到的：这一帧真正写进节点的值（位置 / 尺寸是画布像素，居中锚点的层给中心，左上锚点的层给左上角）。 */
export interface LegacySpinnerLayerReading {
  readonly name: string
  readonly visible: boolean
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly alpha: number
  readonly rotationDeg: number
  readonly tint: number
}

export interface LegacySpinnerReading {
  readonly style: 'new' | 'old'
  readonly groupAlpha: number
  readonly layers: readonly LegacySpinnerLayerReading[]
  /** 旧式 metre：这一帧的格数与可见区（画布像素，y 方向；x 方向从精灵左边到右边）。 */
  readonly metre: { readonly bars: number; readonly clipTopPx: number; readonly clipBottomPx: number } | null
  readonly bonus: LegacyGlyphRowReading | null
  readonly spm: LegacyGlyphRowReading | null
  readonly bonusScale: number
  readonly bonusAlpha: number
}

interface PlacedSprite {
  readonly name: string
  readonly sprite: Sprite
  readonly part: LegacySpinnerPart
  /** 精灵的锚点是中心（true）还是左上（false）。 */
  readonly centred: boolean
  /** 这一层的父容器（读数换算画布位置用）：`root` 或新式的缩放容器。 */
  readonly parent: Container
}

export class LegacySpinnerView {
  readonly root: Container
  readonly frame: LegacySpinnerFrame = {
    nowMs: 0,
    startMs: 0,
    endMs: 0,
    preemptMs: 0,
    fadeInMs: 0,
    hitStateMs: null,
    hit: false,
    progress: 0,
    rotationDeg: 0,
    completedAtMs: null,
    completedFullSpins: 0,
    spinsRequired: 1,
    maximumBonusSpins: 0,
    fullSpinTimesMs: [],
    ticks: [],
    rpm: 0,
    originX: 0,
    originY: 0,
    canvasScale: 1,
    groupAlphaAfterEnd: null,
  }
  /** 旧式 metre 的随机源（官方 `RNG.NextBool`）；节点单测注入确定的。 */
  random: () => number = () => Math.random()

  private readonly assets: LegacySpinnerAssets
  private readonly placed: PlacedSprite[] = []
  private readonly byName = new Map<string, PlacedSprite>()
  /** 新式：glow … middle 所在的缩放容器（`LegacyNewStyleSpinner.cs:37-43` 的 `scaleContainer`）。 */
  private readonly scaleBox: Container | null
  private readonly metreMask: Graphics | null
  private readonly bonusRow: LegacyGlyphRow | null
  private readonly spmRow: LegacyGlyphRow | null
  private lastMetreBars = 0
  private lastGroupAlpha = 0
  private lastBonus = { scale: LEGACY_SPINNER_SPRITE_SCALE, alpha: 0 }

  constructor(nodes: OsuNodeFactory, assets: LegacySpinnerAssets) {
    this.assets = assets
    this.root = nodes.container()
    this.root.label = 'osu-legacy-spinner'
    const root = this.root

    const add = (name: string, parent: Container, centred: boolean): PlacedSprite | null => {
      const part = assets.parts.get(name)
      if (!part) return null
      const sprite = nodes.sprite(part.texture)
      if (centred) sprite.anchor.set(0.5)
      parent.addChild(sprite)
      const entry: PlacedSprite = { name, sprite, part, centred, parent }
      this.placed.push(entry)
      this.byName.set(name, entry)
      return entry
    }

    if (assets.style === 'new') {
      const box = nodes.container()
      box.position.set(LEGACY_SPINNER_LAYOUT.centre.x, LEGACY_SPINNER_LAYOUT.centre.y)
      root.addChild(box)
      this.scaleBox = box
      this.metreMask = null
      const glow = add('spinner-glow', box, true)
      if (glow) glow.sprite.blendMode = 'add' // `LegacyNewStyleSpinner.cs:51` Blending = Additive
      add('spinner-bottom', box, true)
      add('spinner-top', box, true)
      add('spinner-middle2', box, true)
      add('spinner-middle', box, true)
      add('spinner-approachcircle', root, true)
    } else {
      this.scaleBox = null
      const background = add('spinner-background', root, true)
      if (background) background.sprite.tint = assets.backgroundTint
      add('spinner-circle', root, true)
      const metre = add('spinner-metre', root, false)
      if (metre) {
        // 官方 `metre` 容器 `Masking = true`（`LegacyOldStyleSpinner.cs:61`）：可见区是 [容器顶, 精灵底]，每帧由 `metreWindow` 给。矩形遮罩建成单位方块、靠缩放摆位，逐帧不重画。
        const mask = nodes.graphics()
        mask.rect(0, 0, 1, 1).fill({ color: WHITE })
        root.addChild(mask)
        metre.sprite.mask = mask
        this.metreMask = mask
      } else {
        this.metreMask = null
      }
      add('spinner-approachcircle', root, true)
    }

    // 读数层（最上面）：SPM 底图、spin、clear 是精灵，bonus 与 SPM 数字是皮肤分数字体的字形行。
    add('spinner-rpm', root, false)
    add('spinner-spin', root, true)
    add('spinner-clear', root, true)
    if (assets.scoreFont) {
      this.bonusRow = new LegacyGlyphRow(assets.scoreFont, false)
      this.spmRow = new LegacyGlyphRow(assets.scoreFont, false)
      root.addChild(this.bonusRow.container, this.spmRow.container)
    } else {
      this.bonusRow = null
      this.spmRow = null
    }
    root.visible = false
  }

  /** 回池：隐藏，不销毁。 */
  hide(): void {
    this.root.visible = false
  }

  update(): void {
    const f = this.frame
    const t = f.nowMs
    const root = this.root
    const duration = f.endMs - f.startMs

    // 整组：官方的整组淡入（`FadeOut()` 在 start − preempt、`FadeInFromZero` 从 start − fadeIn）与结束后的 240 ms 淡出（`DrawableSpinner.cs:186-201`）。
    let groupAlpha = legacyGroupAlpha(t, { start: f.startMs, end: f.endMs, preempt: f.preemptMs, fadeIn: f.fadeInMs, hitStateMs: f.hitStateMs ?? f.endMs })
    if (f.groupAlphaAfterEnd !== null && t > f.endMs) groupAlpha = f.groupAlphaAfterEnd
    this.lastGroupAlpha = groupAlpha
    root.visible = true
    root.position.set(f.originX, f.originY)
    root.scale.set(f.canvasScale)
    root.alpha = groupAlpha

    if (this.assets.style === 'new') this.updateNewStyle()
    else this.updateOldStyle()

    // approach circle（两式共用，`LegacySpinner.cs:197-198`）：start 起 `ScaleTo(SPRITE × 0.1, Duration)`，起点 SPRITE × 1.86。
    const approach = this.byName.get('spinner-approachcircle')
    if (approach) {
      const s = approachCircleScale(t, f.startMs, duration)
      approach.sprite.position.set(LEGACY_SPINNER_LAYOUT.centre.x, LEGACY_SPINNER_LAYOUT.centre.y)
      approach.sprite.scale.set(s / approach.part.scaleAdjust)
    }

    this.updateReadouts()
  }

  private updateNewStyle(): void {
    const f = this.frame
    const t = f.nowMs
    const box = this.scaleBox!
    box.scale.set(newStyleScale(f.progress))
    const place = (name: string): PlacedSprite | undefined => this.byName.get(name)
    const middle2 = place('spinner-middle2')
    const rotations = newStyleRotations(f.rotationDeg, middle2 !== undefined)
    for (const entry of this.placed) {
      if (entry.parent !== box) continue
      entry.sprite.scale.set(1 / entry.part.scaleAdjust)
    }
    const bottom = place('spinner-bottom')
    if (bottom) bottom.sprite.rotation = rotations.discBottom * DEG
    const top = place('spinner-top')
    if (top) top.sprite.rotation = rotations.discTop * DEG
    if (middle2) middle2.sprite.rotation = rotations.spinningMiddle * DEG

    // glow：alpha = 进度（`:145`），Hit 后 300 ms 淡出（`:119-123`）；着色是基色，加成 tick 命中时闪白（`:127-129`）。
    const glow = place('spinner-glow')
    if (glow) {
      glow.sprite.alpha = newStyleGlowAlpha(f.progress) * newStyleGlowHitFade(t, f.hit ? f.hitStateMs : null)
      const [r, g, b] = newStyleGlowTint(t, this.lastBonusTickHitMs())
      glow.sprite.tint = (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255)
    }
    // fixedMiddle：start − preempt 瞬时白，start 起 `Duration` 内线性到红（`:113-116`）。
    const middle = place('spinner-middle')
    if (middle) {
      const [r, g, b] = legacyFixedMiddleTint(t, { start: f.startMs, duration: f.endMs - f.startMs })
      middle.sprite.tint = (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255)
    }
  }

  private updateOldStyle(): void {
    const f = this.frame
    const k = LEGACY_SPINNER_SPRITE_SCALE
    const centre = LEGACY_SPINNER_LAYOUT.centre
    for (const name of ['spinner-background', 'spinner-circle'] as const) {
      const entry = this.byName.get(name)
      if (!entry) continue
      entry.sprite.position.set(centre.x, centre.y)
      entry.sprite.scale.set(k / entry.part.scaleAdjust)
    }
    const circle = this.byName.get('spinner-circle')
    if (circle) circle.sprite.rotation = f.rotationDeg * DEG

    const metre = this.byName.get('spinner-metre')
    if (metre && this.metreMask) {
      // `LegacyOldStyleSpinner.cs:104-112`：每帧只取一次随机（闪烁时）；精灵绝对位置恒在 (0, 29)，可见区是容器的 [顶, 精灵底]。
      const bars = metreBarCount(f.progress, this.assets.blink, this.random)
      this.lastMetreBars = bars
      const displayHeight = metre.part.texture.height / metre.part.scaleAdjust
      const displayWidth = metre.part.texture.width / metre.part.scaleAdjust
      const win = metreWindow(bars, displayHeight)
      metre.sprite.position.set(0, LEGACY_SPINNER_TOP_OFFSET)
      metre.sprite.scale.set(k / metre.part.scaleAdjust)
      // 0 格不藏精灵，由高 0 的遮罩裁空：官方 metre 容器恒在、`Masking = true`，每帧只挪 Y（`LegacyOldStyleSpinner.cs:56-71`、`:99-113`）。
      // 精灵藏起来的帧里遮罩不进指令集，Pixi 却照样在父节点变化（整组淡入改 alpha）时对它调 `updateRenderable`，把它「几何待建」的标记清掉而几何从没建过；
      // 之后精灵再显示，遮罩一个三角形都不画，metre 整条被裁掉（实况里转盘都要淡入，0 格起步的 metre 因此一格都不显示）。
      this.metreMask.position.set(0, win.top)
      this.metreMask.scale.set(displayWidth * k, win.height)
    }
  }

  /** 最近一次加成 tick 命中的时刻（glow 闪白用）：最新整圈对应的 tick 是加成 tick、且已判定才算。 */
  private lastBonusTickHitMs(): number | null {
    const f = this.frame
    const n = Math.min(f.fullSpinTimesMs.length, f.ticks.length)
    if (n === 0) return null
    const tick = f.ticks[n - 1]!
    return tick.kind === 'bonus' && tick.judged ? f.fullSpinTimesMs[n - 1]! : null
  }

  private updateReadouts(): void {
    const f = this.frame
    const t = f.nowMs
    const k = LEGACY_SPINNER_SPRITE_SCALE
    const layout = LEGACY_SPINNER_LAYOUT
    const hitStateMs = f.hitStateMs ?? f.endMs

    // SPM 底图与数字：start − fadeIn 起 fadeIn 内 OutQuad 上移 50（`LegacySpinner.cs:188-192`）。
    const dy = spmOffsetY(t, f.startMs, f.fadeInMs)
    const rpm = this.byName.get('spinner-rpm')
    if (rpm) {
      rpm.sprite.position.set(layout.spmBackground.x, layout.spmBackground.y + dy)
      rpm.sprite.scale.set(k / rpm.part.scaleAdjust)
    }
    if (this.spmRow) {
      const layoutText = this.spmRow.setText(spinnerRpmText(f.rpm)) // `Math.Truncate(spm).ToString("#0")`（`:139-143`）
      const s = layout.spmCounterScale
      // 原点右上：行容器以字形行中心为原点，右上角落在 (x, y) 处。
      this.spmRow.container.scale.set(s)
      this.spmRow.container.position.set(layout.spmCounter.x - (layoutText.width * s) / 2, layout.spmCounter.y + dy + (layoutText.height * s) / 2)
      this.spmRow.container.visible = true
    }

    // spin 文字：升入、结束前淡出、每个 tick 命中后 300 ms 淡出（`:194-211`）；位置 (320, 364)。
    const spin = this.byName.get('spinner-spin')
    if (spin) {
      spin.sprite.position.set(layout.spin.x, layout.spin.y)
      spin.sprite.scale.set(k / spin.part.scaleAdjust)
      spin.sprite.alpha = spinSpriteAlpha(t, {
        start: f.startMs,
        end: hitStateMs,
        fadeIn: f.fadeInMs,
        tickHitsMs: f.fullSpinTimesMs,
        tickHitCount: f.ticks.length,
      })
    }

    // clear 文字：转够后升入，缩放 ×2 → ×0.8 → ×1，结束前 50 ms 淡出（`:145-175`）；位置 (320, 144)。
    const clear = this.byName.get('spinner-clear')
    if (clear) {
      const c = clearSpriteAt(t, { completedMs: f.completedAtMs ?? Infinity, hitStateMs })
      clear.sprite.position.set(layout.clear.x, layout.clear.y)
      clear.sprite.scale.set(c.scale / clear.part.scaleAdjust)
      clear.sprite.alpha = c.alpha
    }

    // bonus 读数：整圈数变化时刻起的两条时间线（`:119-137`）；位置 (320, 328)。
    if (this.bonusRow) {
      const { score, max } = argonBonusScore(f.completedFullSpins, f.spinsRequired, f.maximumBonusSpins)
      const changeMs = f.fullSpinTimesMs.length > 0 ? f.fullSpinTimesMs[f.fullSpinTimesMs.length - 1]! : Infinity
      const b = bonusCounterAt(t, { changeMs, bonusScore: score, maxBonusScore: max })
      this.lastBonus = { scale: b.scale, alpha: b.alpha }
      this.bonusRow.setText(b.text)
      this.bonusRow.container.position.set(layout.bonus.x, layout.bonus.y)
      this.bonusRow.container.scale.set(b.scale)
      this.bonusRow.container.alpha = b.alpha
      this.bonusRow.container.visible = b.alpha > 0
    }
  }

  /** 钩子读数：从真实节点读回这一帧的值，换算成画布像素（调用时才分配）。 */
  read(): LegacySpinnerReading {
    const root = this.root
    const k = root.scale.x
    const ox = root.position.x
    const oy = root.position.y
    const layers: LegacySpinnerLayerReading[] = []
    for (const entry of this.placed) {
      const { sprite, part, parent } = entry
      // 父容器相对 root 的位置与缩放（新式的 scaleBox 有缩放；其余层的父就是 root）。
      const pScale = parent === root ? 1 : parent.scale.x
      const pX = parent === root ? 0 : parent.position.x
      const pY = parent === root ? 0 : parent.position.y
      const localW = part.texture.width * sprite.scale.x
      const localH = part.texture.height * sprite.scale.y
      layers.push({
        name: entry.name,
        visible: sprite.visible,
        x: ox + k * (pX + pScale * sprite.position.x),
        y: oy + k * (pY + pScale * sprite.position.y),
        width: k * pScale * localW,
        height: k * pScale * localH,
        alpha: sprite.alpha,
        rotationDeg: (sprite.rotation * 180) / Math.PI,
        tint: sprite.tint as number,
      })
    }
    let metre: LegacySpinnerReading['metre'] = null
    if (this.metreMask) {
      const top = this.metreMask.position.y
      metre = { bars: this.lastMetreBars, clipTopPx: oy + k * top, clipBottomPx: oy + k * (top + this.metreMask.scale.y) }
    }
    return {
      style: this.assets.style,
      groupAlpha: this.lastGroupAlpha,
      layers,
      metre,
      bonus: this.bonusRow ? this.bonusRow.read() : null,
      spm: this.spmRow ? this.spmRow.read() : null,
      bonusScale: this.lastBonus.scale,
      bonusAlpha: this.lastBonus.alpha,
    }
  }

  /** 销毁（渲染器 `dispose()`）：节点连同字形行一起销毁，贴图是皮肤共享的不销毁。 */
  destroy(): void {
    this.root.destroy({ children: true })
  }
}
