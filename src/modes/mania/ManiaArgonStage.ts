// 20j 段 B：mania 内置外观（Argon）的舞台部件（Pixi 对象），由 `ManiaPlayfieldRenderer` 在没导入皮肤时每帧驱动。
// 部件与官方一一对应（`osu.Game.Rulesets.Mania/Skinning/Argon/`，`pinned-b11b274d`）：列背景（`ArgonColumnBackground`，按列数配槽位色）、判定条（`ArgonHitTarget`）、
// 键区（`ArgonKeyArea`：键区背景、灰线、上图标、下图标与三处光晕）、打击爆点（`ArgonHitExplosion`）。舞台背景（`ArgonStageBackground`）官方什么也不画，这里同样没有。
// 几何在 `argonLayout.ts`、曲线在 `argonCurves.ts` / `argonKeyState.ts`、颜色运算在 `argonColour.ts`、烘焙在 `argonBake.ts`（都是纯函数，有单测）；这里只把它们的结果写进 Pixi 对象，
// 并把「写进去的真实值」交给只读钩子（`snapshot()`）。
//
// 层序（自下而上；层本身由渲染器按这个顺序建在舞台里，官方 `Stage.cs:79-130`、`Column.cs:91-101`）：
//   columns（列背景与按下叠层）→ 小节线（渲染器）→ hitTarget（判定条）→ 音符（渲染器）→ 判定字（渲染器）→ keys（键区，官方代理进 TopLevelContainer）→ explosions（爆点）。
//
// 时钟：列背景的按下叠层、键区挂游戏全局时钟（`Column.cs:113-114`），用墙钟；爆点走游玩时钟（谱面时间）。
//
// **已知偏离**（写在这里，不另登记）：
//   - 三处光晕（`EdgeEffect` Glow）烘成预乘的径向图（`catch/catchGlow.ts` 的 `edgeGlowFactor` 场，19e 起的同一份）：灰线与上图标的光晕半径按松开值（25 / 20）烘一次，
//     官方按下时是 20、松开时是 25，只差在外延的 5 个单位，不随时间缩放；下图标三个圆的光晕半径 60 → 30 变化大，用整图等比缩放近似（缩放比 = (圆半径 + R) / (圆半径 + 60)）。
//   - 列背景的按下叠层与判定条不做圆角裁切（官方在 Masking 的圆角容器里）；差别只在盒四角 3.4 个单位以内的叠层。
//   - 下图标三个圆的位置：官方 AutoSize 容器里的锚点推导（笔记 01b 第 12.2 节，推断）取三点以容器中心对称：一个在上 (0, −4.2)、两个在下 (±7, +4.2)。

import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js'
import { bakeGlowAlpha, edgeGlowExtent } from '../catch/catchGlow.ts'
import { argonColumnSlot, type ArgonSlot } from './argonPalette.ts'
import { ARGON_LIGHTING_MIX, explosionAlpha } from './argonCurves.ts'
import { argonDarken, argonLighten, argonMixLinear } from './argonColour.ts'
import { ArgonKeyState, newArgonKeyValues, type ArgonKeyValues } from './argonKeyState.ts'
import { ARGON_CORNER_RADIUS, ARGON_KEY_AREA_HEIGHT, ARGON_KEY_LINE_HEIGHT, argonKeyAreaLayout, type ArgonKeyAreaLayout } from './argonLayout.ts'
import { ARGON_NOTE_ACCENT_RATIO, ARGON_NOTE_HEIGHT } from './argonStage.ts'
import {
  bakeDisc,
  bakeHorizontalRamp,
  bakeNoteBody,
  bakeNoteCap,
  bakeNoteTail,
  bakeRing,
  bakeRoundedBox,
  bakeVerticalRamp,
  type ArgonBitmap,
} from './argonBake.ts'
import { columnScreenXWithMargins, type ColumnMarginLogical } from './columns.ts'
import type { ScrollDirection } from './scrollDirection.ts'
import { cssColourToPixi } from '../../design/cssColour.ts'

// ---------------------------------------------------------------------------
// 配色（站内设计令牌，`app.css` 的 `--mania-argon-*`；官方 hex 不照抄）
// ---------------------------------------------------------------------------

export interface ArgonPalette {
  readonly slots: Readonly<Record<ArgonSlot, number>>
  /** 键区灰线的静止色（官方 `Gray(196 / 255)`）。 */
  readonly line: number
}

/** 令牌读不到时（Node 单测、没有样式表）的回落；与 `app.css` 里的令牌同值（`hsl()` 换成的 hex）。 */
export const DEFAULT_ARGON_PALETTE: ArgonPalette = {
  slots: { S: 0xc5beda, Y: 0xe6bd37, O: 0xef7f34, P: 0xe05ca9, Pu: 0xa573de, C: 0x3abfd9, G: 0x3dc280 },
  line: 0xc2c0c9,
}

/** 槽位（与键区灰线）对应的令牌名。 */
export const ARGON_PALETTE_TOKENS: Readonly<Record<ArgonSlot | 'line', string>> = {
  S: '--mania-argon-special',
  Y: '--mania-argon-yellow',
  O: '--mania-argon-orange',
  P: '--mania-argon-pink',
  Pu: '--mania-argon-purple',
  C: '--mania-argon-cyan',
  G: '--mania-argon-green',
  line: '--mania-argon-line',
}

/** 从样式表读令牌（`create()` 里调一次）。读不出（没有 DOM、令牌缺失）的槽位回落 `DEFAULT_ARGON_PALETTE`；写法读不出的非空令牌记一条。 */
export function readArgonPalette(): ArgonPalette {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function' || document.documentElement === undefined) return DEFAULT_ARGON_PALETTE
  const style = getComputedStyle(document.documentElement)
  const pick = (name: string, fallback: number): number => {
    const value = style.getPropertyValue(name)
    if (value.trim() === '') return fallback
    const pixi = cssColourToPixi(value)
    if (pixi === null) console.warn(`Argon token ${name} has no readable colour ("${value}"), falling back to the default`)
    return pixi ?? fallback
  }
  const slots = {} as Record<ArgonSlot, number>
  for (const slot of Object.keys(ARGON_PALETTE_TOKENS) as Array<ArgonSlot | 'line'>) {
    if (slot === 'line') continue
    slots[slot] = pick(ARGON_PALETTE_TOKENS[slot], DEFAULT_ARGON_PALETTE.slots[slot])
  }
  return { slots, line: pick(ARGON_PALETTE_TOKENS.line, DEFAULT_ARGON_PALETTE.line) }
}

// ---------------------------------------------------------------------------
// 纹理
// ---------------------------------------------------------------------------

/** 音符与键区小件的超采样倍数（显示时缩回逻辑尺寸）。 */
const SS = 3
/** 大面积的平盒（列背景、键区背景）的超采样倍数：只有四个圆角有细节。 */
const SS_BOX = 2
/** 列背景的基准高（逻辑单位，1024×768 框内的舞台内容框高）；实际高度不同（竖屏单舞台、比 4:3 高的画布）时由精灵拉伸。 */
const COLUMN_BG_BASE_HEIGHT = 708
/** 列背景叠层的最大 alpha 与渐变行数（`ArgonColumnBackground.cs:66` 的 `accent.Opacity(0.6)`）。 */
const OVERLAY_ALPHA = 0.6
const RAMP_ROWS = 64
/** 光晕图的取样密度（每逻辑单位的纹素数）：光晕是平滑场，半分辨率足够。 */
const GLOW_TEXELS_PER_UNIT = 0.5

export interface NoteTextures {
  /** 音符身：灰度，竖直明度渐变，圆角 3.4（tint = 槽位色 × 1.1，时值着色时再乘节拍色）。 */
  readonly body: Texture
  /** 音符帽：底边白条与 V 形图标，全白（tint = 节拍色）。 */
  readonly tapCap: Texture
  /** 长条头的帽：底边白条与 20 × 5 的圆头横条。 */
  readonly headCap: Texture
  /** 长条尾：灰度（tint = 槽位色，时值着色时再乘节拍色）。 */
  readonly tail: Texture
}

interface GlowTexture {
  readonly texture: Texture
  /** 图覆盖的半宽、半高（逻辑单位）。 */
  readonly halfW: number
  readonly halfH: number
}

interface ColumnTextures {
  readonly background: Texture
  readonly keyBox: Texture
  readonly line: Texture
  readonly hitTarget: Texture
  readonly lineGlow: GlowTexture
  readonly explosionGlow: GlowTexture
}

interface SharedTextures {
  readonly ring: Texture
  readonly disc: Texture
  readonly ringGlow: GlowTexture
  readonly discGlow: GlowTexture
  readonly overlay: Texture
}

function textureOf(bitmap: ArgonBitmap): Texture {
  const source = new BufferImageSource({
    resource: bitmap.data,
    width: bitmap.width,
    height: bitmap.height,
    format: 'rgba8unorm',
    // 烘焙数据已经是预乘的（RGB = 明度 × 覆盖率），上传时不要再乘一次。
    alphaMode: 'premultiplied-alpha',
    scaleMode: 'linear',
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
    autoGenerateMipmaps: true,
    addressMode: 'clamp-to-edge',
  })
  return new Texture({ source })
}

interface GlowSpec {
  readonly boxW: number
  readonly boxH: number
  readonly cornerRadius: number
  readonly radius: number
  readonly roundness: number
}

/** 光晕图的纹素数取奇数（正中那个纹素的中心恰在盒心，峰值烘成满值）。 */
function oddTexels(units: number): number {
  const n = Math.max(3, Math.ceil(units * GLOW_TEXELS_PER_UNIT))
  return n % 2 === 1 ? n : n + 1
}

/** 本类用到的全部纹理，按需烘焙、按宽度缓存；`dispose()` 销毁。渲染器持有一份，音符与舞台部件共用。 */
export class ArgonTextures {
  private readonly all: Texture[] = []
  private readonly notes = new Map<number, NoteTextures>()
  private readonly columns = new Map<number, ColumnTextures>()
  private sharedSet: SharedTextures | null = null

  private make(bitmap: ArgonBitmap): Texture {
    const texture = textureOf(bitmap)
    this.all.push(texture)
    return texture
  }

  private makeGlow(glow: GlowSpec): GlowTexture {
    const halfW = edgeGlowExtent(glow, 'x')
    const halfH = edgeGlowExtent(glow, 'y')
    const w = oddTexels(halfW * 2)
    const h = oddTexels(halfH * 2)
    const texture = textureOf({ width: w, height: h, data: bakeGlowAlpha(glow, w, h) })
    this.all.push(texture)
    return { texture, halfW, halfH }
  }

  note(width: number): NoteTextures {
    let set = this.notes.get(width)
    if (set === undefined) {
      set = {
        body: this.make(bakeNoteBody(width, SS)),
        tapCap: this.make(bakeNoteCap(width, SS, 'tap')),
        headCap: this.make(bakeNoteCap(width, SS, 'head')),
        tail: this.make(bakeNoteTail(width, SS)),
      }
      this.notes.set(width, set)
    }
    return set
  }

  column(width: number): ColumnTextures {
    let set = this.columns.get(width)
    if (set === undefined) {
      const faint = ARGON_NOTE_HEIGHT * ARGON_NOTE_ACCENT_RATIO
      set = {
        background: this.make(bakeRoundedBox(width, COLUMN_BG_BASE_HEIGHT, ARGON_CORNER_RADIUS, SS_BOX)),
        keyBox: this.make(bakeRoundedBox(width, ARGON_KEY_AREA_HEIGHT, ARGON_CORNER_RADIUS, SS_BOX)),
        line: this.make(bakeRoundedBox(width, ARGON_KEY_LINE_HEIGHT, ARGON_CORNER_RADIUS, SS)),
        hitTarget: this.make(bakeRoundedBox(width, faint, ARGON_CORNER_RADIUS, SS)),
        // 灰线的光晕：盒 = 灰线（宽 × 6.8，圆角 3.4），半径取松开值 25。
        lineGlow: this.makeGlow({ boxW: width, boxH: ARGON_KEY_LINE_HEIGHT, cornerRadius: ARGON_CORNER_RADIUS, radius: 25, roundness: 0 }),
        // 爆点的光晕（`ArgonHitExplosion.cs:67-73`）：盒 = largeFaint（宽 × 34.44，圆角 3.4），Roundness 40、Radius 60。
        explosionGlow: this.makeGlow({ boxW: width, boxH: faint, cornerRadius: ARGON_CORNER_RADIUS, radius: 60, roundness: 40 }),
      }
      this.columns.set(width, set)
    }
    return set
  }

  shared(): SharedTextures {
    if (this.sharedSet === null) {
      this.sharedSet = {
        ring: this.make(bakeRing(22, 14, 4, SS)),
        disc: this.make(bakeDisc(8, SS)),
        // 上图标的光晕（`ArgonKeyArea.cs:126-135`）：盒 22 × 14，圆角取半高 7，半径 20。
        ringGlow: this.makeGlow({ boxW: 22, boxH: 14, cornerRadius: 7, radius: 20, roundness: 0 }),
        // 下图标每个圆的光晕：盒 8 × 8，圆角 4，半径按最大值 60 烘，小半径时等比缩小。
        discGlow: this.makeGlow({ boxW: 8, boxH: 8, cornerRadius: 4, radius: 60, roundness: 0 }),
        overlay: this.make(bakeVerticalRamp(OVERLAY_ALPHA, RAMP_ROWS)),
      }
    }
    return this.sharedSet
  }

  /** 小节线两端的锚条用的横向渐变图（透明 → 白，左到右）。 */
  barAnchor(): Texture {
    if (this.barAnchorTexture === null) this.barAnchorTexture = this.make(bakeHorizontalRamp(RAMP_ROWS))
    return this.barAnchorTexture
  }

  private barAnchorTexture: Texture | null = null

  /**
   * 350：装配期一次把内置外观要用的纹理全部烘完（共享部件、小节线锚条，以及每个列宽的列纹理与音符纹理）。原先都在第一次 `render` 时才烘，
   * 开局第一帧约 16 ms。烘焙是同步的主线程计算，所以放在 `create()`（装配链上、放行之前），不放进 `render`。
   */
  prewarm(columnWidths: readonly number[]): void {
    this.shared()
    this.barAnchor()
    for (const width of columnWidths) {
      this.column(width)
      this.note(width)
    }
  }

  dispose(): void {
    for (const texture of this.all) texture.destroy(true)
    this.all.length = 0
    this.notes.clear()
    this.columns.clear()
    this.sharedSet = null
    this.barAnchorTexture = null
  }
}

// ---------------------------------------------------------------------------
// 舞台部件
// ---------------------------------------------------------------------------

/** 渲染器建好并按层序挂进舞台的几个容器；本类往里放精灵，销毁时一并销毁。 */
export interface ArgonStageLayers {
  readonly columns: Container
  readonly hitTarget: Container
  readonly keys: Container
  readonly explosions: Container
}

export interface ArgonStageBox {
  readonly leftLogical: number
  readonly columnWidthsLogical: readonly number[]
  readonly columnMarginsLogical: readonly ColumnMarginLogical[]
}

/** 渲染器的 `Layout` 里本类用到的部分（结构兼容，渲染器直接传自己的布局）。 */
export interface ArgonStageGeometry {
  readonly gameScale: number
  readonly gameOffsetX: number
  readonly gameOffsetY: number
  readonly direction: ScrollDirection
  readonly stageTopLogical: number
  readonly stageBottomLogical: number
  readonly hitPositionLogical: number
  readonly stages: readonly ArgonStageBox[]
}

/** 一次打击爆点：哪一列、从游玩时刻的哪一刻起（判定的处理时刻）。 */
export interface ArgonExplosionInput {
  column: number
  startMs: number
}

export interface ArgonStageFrame {
  geometry: ArgonStageGeometry
  totalColumns: number
  perStageColumns: number
  /** 墙钟（毫秒）：列背景叠层与键区的时钟。 */
  wallMs: number
  /** 游玩时刻（毫秒）：爆点的时钟。 */
  trackMs: number
  explosions: ArgonExplosionInput[]
  explosionCount: number
}

interface Span {
  top: number
  bottom: number
}

interface ColumnView {
  width: number
  background: Sprite
  overlay: Sprite
  hitTarget: Sprite
  keyBox: Sprite
  line: Sprite
  lineGlow: Sprite
  ring: Sprite
  ringGlow: Sprite
  discs: Sprite[]
  discGlows: Sprite[]
  /** 本帧用的槽位色、上图标缩放与下图标光晕缩放（读数钩子读它）。 */
  accent: number
  topScale: number
  glowScale: number
}

interface ExplosionView {
  glow: Sprite
  faint: Sprite
  column: number
  alpha: number
}

/** 下图标三个圆相对图标中心的偏移（Down，y 向下；Up 时 y 取反）。 */
const DISC_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, -4.2],
  [-7, 4.2],
  [7, 4.2],
]
const DISC_RADIUS = 4
const DISC_GLOW_BAKED_RADIUS = 60

export interface ArgonColumnReading {
  readonly column: number
  /** 列中心 x 与列宽（画布像素）。 */
  readonly x: number
  readonly width: number
  readonly accent: number
  readonly background: { readonly top: number; readonly bottom: number; readonly tint: number; readonly alpha: number }
  readonly overlay: { readonly top: number; readonly bottom: number; readonly tint: number; readonly alpha: number; readonly visible: boolean; readonly scaleSign: 1 | -1 }
  readonly hitTarget: { readonly top: number; readonly bottom: number; readonly alpha: number; readonly additive: boolean }
  readonly keyBox: { readonly top: number; readonly bottom: number; readonly tint: number; readonly alpha: number }
  readonly line: { readonly top: number; readonly bottom: number; readonly tint: number }
  readonly lineGlow: { readonly tint: number; readonly alpha: number }
  readonly topIcon: { readonly y: number; readonly scale: number; readonly glowAlpha: number }
  readonly bottomIcon: { readonly y: number; readonly tint: number; readonly glowAlpha: number; readonly glowScale: number; readonly discs: ReadonlyArray<{ readonly x: number; readonly y: number }> }
}

export interface ArgonExplosionReading {
  readonly column: number
  readonly alpha: number
  readonly tint: number
  readonly glowTint: number
  readonly top: number
  readonly bottom: number
}

export interface ArgonStageReading {
  readonly columns: readonly ArgonColumnReading[]
  readonly explosions: readonly ArgonExplosionReading[]
  /** 键区在 `pressColumn` / `releaseColumn` 之后是不是处在按下态（逐列）。 */
  readonly pressed: readonly boolean[]
}

export class ManiaArgonStage {
  private readonly layers: ArgonStageLayers
  private readonly textures: ArgonTextures
  private palette: ArgonPalette
  private readonly states: ArgonKeyState[] = []
  private readonly views: ColumnView[] = []
  private activeColumns = 0
  private readonly values: ArgonKeyValues = newArgonKeyValues()
  private readonly explosionViews: ExplosionView[] = []
  private explosionsActive = 0
  /** 键区纵向布局的缓存：参数不变时不重算。 */
  private areaLayout: ArgonKeyAreaLayout | null = null
  private areaKey = ''
  private visible = true

  constructor(layers: ArgonStageLayers, textures: ArgonTextures, palette: ArgonPalette) {
    this.layers = layers
    this.textures = textures
    this.palette = palette
  }

  setPalette(palette: ArgonPalette): void {
    this.palette = palette
  }

  // ---- 输入 ----

  private stateOf(column: number): ArgonKeyState {
    let state = this.states[column]
    if (state === undefined) {
      state = new ArgonKeyState()
      this.states[column] = state
    }
    return state
  }

  /** 这一列的动作按下（墙钟毫秒）。 */
  pressColumn(column: number, wallMs: number): void {
    this.stateOf(column).press(wallMs)
  }

  releaseColumn(column: number, wallMs: number): void {
    this.stateOf(column).release(wallMs)
  }

  /** 丢掉这一列的动画状态（seek 回到按下之前）。 */
  resetColumn(column: number): void {
    this.states[column]?.reset()
  }

  isPressed(column: number): boolean {
    return this.states[column]?.isPressed() ?? false
  }

  // ---- 每帧 ----

  hide(): void {
    if (!this.visible) return
    this.visible = false
    this.setLayersVisible(false)
  }

  update(frame: ArgonStageFrame): void {
    if (!this.visible) {
      this.visible = true
      this.setLayersVisible(true)
    }
    const g = frame.geometry
    const layout = this.layoutFor(g)
    const gs = g.gameScale
    const y = (logical: number): number => g.gameOffsetY + logical * gs
    const down = g.direction === 'down'
    const stageTop = y(g.stageTopLogical)
    const stageBottom = y(g.stageBottomLogical)
    const stageHeight = stageBottom - stageTop
    const shared = this.textures.shared()
    const v = this.values
    const gray = this.palette.line

    for (let c = 0; c < frame.totalColumns; c++) {
      const stageIndex = c < frame.perStageColumns ? 0 : 1
      const local = stageIndex === 0 ? c : c - frame.perStageColumns
      const box = g.stages[stageIndex] ?? g.stages[0]!
      const widthLogical = box.columnWidthsLogical[local] ?? 0
      const centreX = g.gameOffsetX + (box.leftLogical + columnScreenXWithMargins(local, box.columnWidthsLogical, box.columnMarginsLogical)) * gs
      const view = this.viewFor(c, widthLogical)
      const accent = this.palette.slots[argonColumnSlot(frame.perStageColumns, local)]
      view.accent = accent
      this.stateOf(c).valuesAt(frame.wallMs, v)
      const w = widthLogical * gs

      // 列背景：整列一个圆角盒，accent.Darken(3) 不透明度 0.8（`ArgonColumnBackground.cs:65`）；叠层是列高一半的加色渐变，亮端在判定线一侧（`:74-86`）。
      place(view.background, centreX, (stageTop + stageBottom) / 2, w, stageHeight)
      view.background.tint = argonDarken(accent, 3)
      view.background.alpha = 0.8
      const half = stageHeight / 2
      view.overlay.position.set(centreX, down ? stageBottom - half / 2 : stageTop + half / 2)
      view.overlay.width = w
      view.overlay.height = half
      view.overlay.scale.y = Math.abs(view.overlay.scale.y) * (down ? 1 : -1)
      view.overlay.tint = accent
      view.overlay.alpha = v.overlayAlpha
      view.overlay.visible = v.overlayAlpha > 0

      // 判定条：高 34.44、加色白、不透明度 0.3，外缘贴判定线（`ArgonHitTarget.cs:21-35`）。
      spanSprite(view.hitTarget, centreX, w, layout.hitTarget, g)
      view.hitTarget.alpha = 0.3

      // 键区背景：accent.Darken(0.2) 为底，按下闪 accent.Lighten(0.8)（`ArgonKeyArea.cs:157、:191-195`）。
      spanSprite(view.keyBox, centreX, w, layout.keyBox, g)
      view.keyBox.tint = argonMixLinear(argonDarken(accent, 0.2), argonLighten(accent, 0.8), v.flashWeight)
      view.keyBox.alpha = v.keyAlpha
      view.keyBox.visible = v.keyAlpha > 0

      // 灰线与它的光晕。
      spanSprite(view.line, centreX, w, layout.line, g)
      view.line.tint = argonMixLinear(gray, 0xffffff, v.lineWhite)
      const lighting = argonMixLinear(accent, 0xffffff, ARGON_LIGHTING_MIX)
      const lineGlowTex = this.textures.column(widthLogical).lineGlow
      view.lineGlow.position.set(centreX, y((layout.line.top + layout.line.bottom) / 2))
      view.lineGlow.width = lineGlowTex.halfW * 2 * gs
      view.lineGlow.height = lineGlowTex.halfH * 2 * gs
      view.lineGlow.tint = lighting
      view.lineGlow.alpha = v.lineGlowAlpha
      view.lineGlow.visible = v.lineGlowAlpha > 0

      // 上图标：22 × 14 的白环，按下缩到 0.9（`:205-211`），光晕在它后面。
      const topY = y(layout.topIconCentreY)
      view.ring.position.set(centreX, topY)
      view.topScale = v.topIconScale
      view.ring.width = 22 * gs * v.topIconScale
      view.ring.height = 14 * gs * v.topIconScale
      view.ringGlow.position.set(centreX, topY)
      view.ringGlow.width = shared.ringGlow.halfW * 2 * gs
      view.ringGlow.height = shared.ringGlow.halfH * 2 * gs
      view.ringGlow.tint = lighting
      view.ringGlow.alpha = v.topGlowAlpha
      view.ringGlow.visible = v.topGlowAlpha > 0

      // 下图标：三个 8 × 8 的圆，加色，颜色 accent → 白（`:90-123、:213-223`）；光晕半径 60 → 30。
      const bottomY = layout.bottomIconCentreY
      const discTint = argonMixLinear(accent, 0xffffff, v.bottomWhite)
      const glowScale = (DISC_RADIUS + v.bottomGlowRadius) / (DISC_RADIUS + DISC_GLOW_BAKED_RADIUS)
      view.glowScale = glowScale
      for (let i = 0; i < 3; i++) {
        const offset = DISC_OFFSETS[i]!
        const dx = offset[0] * gs
        const dy = offset[1] * layout.flip * gs
        const disc = view.discs[i]!
        disc.position.set(centreX + dx, y(bottomY) + dy)
        disc.width = 8 * gs
        disc.height = 8 * gs
        disc.tint = discTint
        const glow = view.discGlows[i]!
        glow.position.set(centreX + dx, y(bottomY) + dy)
        glow.width = shared.discGlow.halfW * 2 * gs * glowScale
        glow.height = shared.discGlow.halfH * 2 * gs * glowScale
        glow.tint = lighting
        glow.alpha = v.bottomGlowAlpha
        glow.visible = v.bottomGlowAlpha > 0
      }
      view.background.visible = true
      view.hitTarget.visible = true
      view.line.visible = true
      view.ring.visible = true
      for (let i = 0; i < 3; i++) view.discs[i]!.visible = true
    }
    for (let c = frame.totalColumns; c < this.views.length; c++) this.setColumnVisible(this.views[c]!, false)
    this.activeColumns = frame.totalColumns

    this.updateExplosions(frame, layout)
  }

  /** 爆点（`ArgonHitExplosion.cs`）：largeFaint 是列宽 × 34.44 的加色盒，颜色 accent 向白 80%；光晕半径 60、Roundness 40，颜色 accent；alpha 200 ms 内 `1 − Out(t)`，游玩时钟。 */
  private updateExplosions(frame: ArgonStageFrame, layout: ArgonKeyAreaLayout): void {
    const g = frame.geometry
    const gs = g.gameScale
    const y = (logical: number): number => g.gameOffsetY + logical * gs
    let shown = 0
    for (let i = 0; i < frame.explosionCount; i++) {
      const input = frame.explosions[i]!
      const alpha = explosionAlpha(frame.trackMs - input.startMs)
      if (alpha <= 0 || input.column >= frame.totalColumns) continue
      const stageIndex = input.column < frame.perStageColumns ? 0 : 1
      const local = stageIndex === 0 ? input.column : input.column - frame.perStageColumns
      const box = g.stages[stageIndex] ?? g.stages[0]!
      const widthLogical = box.columnWidthsLogical[local] ?? 0
      const centreX = g.gameOffsetX + (box.leftLogical + columnScreenXWithMargins(local, box.columnWidthsLogical, box.columnMarginsLogical)) * gs
      const accent = this.palette.slots[argonColumnSlot(frame.perStageColumns, local)]
      const colTex = this.textures.column(widthLogical)
      const view = this.explosionViewAt(shown)
      shown++
      view.column = input.column
      view.alpha = alpha
      const span = layout.explosionFaint
      const centreY = y((span.top + span.bottom) / 2)
      view.faint.texture = colTex.hitTarget
      view.faint.position.set(centreX, centreY)
      view.faint.width = widthLogical * gs
      view.faint.height = (span.bottom - span.top) * gs
      view.faint.tint = argonMixLinear(accent, 0xffffff, 0.8)
      view.faint.alpha = alpha
      view.faint.visible = true
      view.glow.texture = colTex.explosionGlow.texture
      view.glow.position.set(centreX, centreY)
      view.glow.width = colTex.explosionGlow.halfW * 2 * gs
      view.glow.height = colTex.explosionGlow.halfH * 2 * gs
      view.glow.tint = accent
      view.glow.alpha = alpha
      view.glow.visible = true
    }
    for (let i = shown; i < this.explosionViews.length; i++) {
      const view = this.explosionViews[i]!
      view.faint.visible = false
      view.glow.visible = false
      view.alpha = 0
    }
    this.explosionsActive = shown
  }

  // ---- 内部 ----

  private layoutFor(g: ArgonStageGeometry): ArgonKeyAreaLayout {
    const key = `${g.direction}|${g.stageTopLogical}|${g.stageBottomLogical}|${g.hitPositionLogical}`
    if (this.areaLayout === null || key !== this.areaKey) {
      this.areaLayout = argonKeyAreaLayout({ direction: g.direction, stageTop: g.stageTopLogical, stageBottom: g.stageBottomLogical, hitPosition: g.hitPositionLogical })
      this.areaKey = key
    }
    return this.areaLayout
  }

  private viewFor(column: number, width: number): ColumnView {
    let view = this.views[column]
    if (view === undefined) {
      view = this.createView(column, width)
      this.views[column] = view
    } else if (view.width !== width) {
      this.applyWidthTextures(view, width)
    }
    return view
  }

  private createView(column: number, width: number): ColumnView {
    const shared = this.textures.shared()
    const sprite = (parent: Container, texture: Texture, label: string, additive = false): Sprite => {
      const s = new Sprite(texture)
      s.anchor.set(0.5)
      s.label = `${label}-${column}`
      if (additive) s.blendMode = 'add'
      parent.addChild(s)
      return s
    }
    const set = this.textures.column(width)
    const background = sprite(this.layers.columns, set.background, 'mania-argon-column')
    const overlay = sprite(this.layers.columns, shared.overlay, 'mania-argon-column-press', true)
    const hitTarget = sprite(this.layers.hitTarget, set.hitTarget, 'mania-argon-hit-target', true)
    const keyBox = sprite(this.layers.keys, set.keyBox, 'mania-argon-key-box')
    const lineGlow = sprite(this.layers.keys, set.lineGlow.texture, 'mania-argon-line-glow', true)
    const line = sprite(this.layers.keys, set.line, 'mania-argon-key-line')
    const ringGlow = sprite(this.layers.keys, shared.ringGlow.texture, 'mania-argon-top-glow', true)
    const ring = sprite(this.layers.keys, shared.ring, 'mania-argon-top-icon')
    const discGlows: Sprite[] = []
    const discs: Sprite[] = []
    for (let i = 0; i < 3; i++) discGlows.push(sprite(this.layers.keys, shared.discGlow.texture, 'mania-argon-bottom-glow', true))
    for (let i = 0; i < 3; i++) discs.push(sprite(this.layers.keys, shared.disc, 'mania-argon-bottom-icon', true))
    keyBox.visible = false
    lineGlow.visible = false
    ringGlow.visible = false
    overlay.visible = false
    for (const g of discGlows) g.visible = false
    return { width, background, overlay, hitTarget, keyBox, line, lineGlow, ring, ringGlow, discs, discGlows, accent: 0xffffff, topScale: 1, glowScale: 0 }
  }

  private applyWidthTextures(view: ColumnView, width: number): void {
    const set = this.textures.column(width)
    view.width = width
    view.background.texture = set.background
    view.hitTarget.texture = set.hitTarget
    view.keyBox.texture = set.keyBox
    view.line.texture = set.line
    view.lineGlow.texture = set.lineGlow.texture
  }

  private setColumnVisible(view: ColumnView, visible: boolean): void {
    view.background.visible = visible
    view.overlay.visible = visible
    view.hitTarget.visible = visible
    view.keyBox.visible = visible
    view.line.visible = visible
    view.lineGlow.visible = visible
    view.ring.visible = visible
    view.ringGlow.visible = visible
    for (const d of view.discs) d.visible = visible
    for (const d of view.discGlows) d.visible = visible
  }

  private explosionViewAt(index: number): ExplosionView {
    let view = this.explosionViews[index]
    if (view === undefined) {
      const make = (label: string): Sprite => {
        const s = new Sprite(Texture.WHITE)
        s.anchor.set(0.5)
        s.label = label
        s.blendMode = 'add'
        this.layers.explosions.addChild(s)
        return s
      }
      view = { glow: make('mania-argon-explosion-glow'), faint: make('mania-argon-explosion'), column: -1, alpha: 0 }
      this.explosionViews[index] = view
    }
    return view
  }

  private setLayersVisible(visible: boolean): void {
    this.layers.columns.visible = visible
    this.layers.hitTarget.visible = visible
    this.layers.keys.visible = visible
    this.layers.explosions.visible = visible
  }

  // ---- 读数与销毁 ----

  snapshot(): ArgonStageReading {
    const columns: ArgonColumnReading[] = []
    const pressed: boolean[] = []
    const span = (s: Sprite): Span => ({ top: s.position.y - s.height / 2, bottom: s.position.y + s.height / 2 })
    for (let c = 0; c < this.activeColumns; c++) {
      const view = this.views[c]!
      pressed.push(this.states[c]?.isPressed() ?? false)
      const bg = span(view.background)
      const ov = span(view.overlay)
      const ht = span(view.hitTarget)
      const kb = span(view.keyBox)
      const ln = span(view.line)
      columns.push({
        column: c,
        x: view.background.position.x,
        width: view.background.width,
        accent: view.accent,
        background: { top: bg.top, bottom: bg.bottom, tint: view.background.tint, alpha: view.background.alpha },
        overlay: { top: ov.top, bottom: ov.bottom, tint: view.overlay.tint, alpha: view.overlay.alpha, visible: view.overlay.visible, scaleSign: view.overlay.scale.y < 0 ? -1 : 1 },
        hitTarget: { top: ht.top, bottom: ht.bottom, alpha: view.hitTarget.alpha, additive: view.hitTarget.blendMode === 'add' },
        keyBox: { top: kb.top, bottom: kb.bottom, tint: view.keyBox.tint, alpha: view.keyBox.visible ? view.keyBox.alpha : 0 },
        line: { top: ln.top, bottom: ln.bottom, tint: view.line.tint },
        lineGlow: { tint: view.lineGlow.tint, alpha: view.lineGlow.visible ? view.lineGlow.alpha : 0 },
        topIcon: { y: view.ring.position.y, scale: view.topScale, glowAlpha: view.ringGlow.visible ? view.ringGlow.alpha : 0 },
        bottomIcon: {
          y: (view.discs[0]!.position.y + view.discs[1]!.position.y) / 2,
          tint: view.discs[0]!.tint,
          glowAlpha: view.discGlows[0]!.visible ? view.discGlows[0]!.alpha : 0,
          glowScale: view.glowScale,
          discs: view.discs.map((d) => ({ x: d.position.x, y: d.position.y })),
        },
      })
    }
    const explosions: ArgonExplosionReading[] = []
    for (let i = 0; i < this.explosionsActive; i++) {
      const e = this.explosionViews[i]!
      const s = span(e.faint)
      explosions.push({ column: e.column, alpha: e.faint.alpha, tint: e.faint.tint, glowTint: e.glow.tint, top: s.top, bottom: s.bottom })
    }
    return { columns, explosions, pressed }
  }

  dispose(): void {
    this.layers.columns.destroy({ children: true })
    this.layers.hitTarget.destroy({ children: true })
    this.layers.keys.destroy({ children: true })
    this.layers.explosions.destroy({ children: true })
    this.views.length = 0
    this.explosionViews.length = 0
  }
}

function place(s: Sprite, x: number, y: number, w: number, h: number): void {
  s.position.set(x, y)
  s.width = w
  s.height = h
}

/** 把精灵放到 `span`（逻辑 y 区间）上：中心在区间中点，高 = 区间高，宽 `w`（画布像素）。 */
function spanSprite(s: Sprite, centreX: number, w: number, span: { top: number; bottom: number }, g: ArgonStageGeometry): void {
  const gs = g.gameScale
  place(s, centreX, g.gameOffsetY + ((span.top + span.bottom) / 2) * gs, w, (span.bottom - span.top) * gs)
}
