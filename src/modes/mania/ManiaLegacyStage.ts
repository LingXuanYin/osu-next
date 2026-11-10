// 39k 段 B1：旧版皮肤的舞台组件（Pixi 对象），由 `ManiaPlayfieldRenderer` 在「旧版组件启用」时每帧驱动。
// 组件与官方一一对应（`osu.Game.Rulesets.Mania/Skinning/Legacy/`，`pinned-b11b274d`），几何与时序在 `legacyStageLayout.ts`、`legacyLights.ts`、`legacyPress.ts`
// 里是纯函数（有单测），这里只负责把它们的结果写进 Pixi 对象，并把「写进去的真实值」交给只读钩子。
//
// 层序（自下而上，官方 `Stage.cs:79-130` 与 `Column.cs:91-101`；层本身由渲染器按这个顺序建在舞台里）：
//   edges（舞台边，`LegacyStageBackground` 的前两个子件）→ 列背景（渲染器的 columnLayer）→ hitTarget（判定线，`LegacyStageBackground` 里夹在列背景与列光之间）
//   → lights（列光，`LegacyColumnBackground`）→ 小节线与音符（渲染器）→ foreground（舞台前景）→ 判定字 → explosions（打击光与长条光，`Column.TopLevelContainer`）。
//
// 时钟：列背景、键位区挂游戏全局时钟（`Column.cs:113-114`），列光的淡出与键位区的复原用墙钟；打击光、长条光、舞台前景走游玩时刻（谱面时间）。

import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js'
import type { LegacyManiaSkinConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'
import type { LegacyColour } from '../../skin/ini/legacyIniShared.ts'
import { judgementHintSpec, judgementLineSpec, stageEdgeSpec, stageForegroundSpec } from './legacyStageLayout.ts'
import { legacyColumnLightFrameLengthMs, legacyLightFrameIndex } from './legacyLights.ts'
import { LegacyPressTracker, type ColumnLightReading } from './legacyPress.ts'
import {
  COLUMN_LIGHT_PLACEHOLDER,
  bakeColumnLightPlaceholder,
  type PlaceholderSpec,
} from './legacyPlaceholders.ts'
import { columnScreenXWithMargins, type ColumnMarginLogical } from './columns.ts'
import { ensureSkinFrameVisual, ensureSkinTexture, getSkinTextureScale, hasSkinTexture, tryGetSkinFrameVisualSync, tryGetSkinTextureSync, type SkinFrameVisual } from './skinTextureBridge.ts'
import type { ScrollDirection } from './scrollDirection.ts'

/** 渲染器建好并按层序挂进舞台的几个容器；本类往里放精灵，销毁时一并销毁。 */
export interface LegacyStageLayers {
  readonly edges: Container
  readonly hitTarget: Container
  readonly lights: Container
  readonly foreground: Container
  readonly explosions: Container
}

/** 一个舞台的几何（逻辑单位，与渲染器的 `StageBox` 同形）。 */
export interface LegacyStageBox {
  readonly leftLogical: number
  readonly widthLogical: number
  readonly columnWidthsLogical: readonly number[]
  readonly columnMarginsLogical: readonly ColumnMarginLogical[]
}

/** 渲染器的 `Layout` 里本类用到的部分（结构兼容，渲染器直接传自己的布局）。 */
export interface LegacyStageGeometry {
  readonly gameScale: number
  readonly gameOffsetX: number
  readonly gameOffsetY: number
  readonly direction: ScrollDirection
  readonly stageTopLogical: number
  readonly stageBottomLogical: number
  readonly hitLineYLogical: number
  readonly stages: readonly LegacyStageBox[]
}

/** 每帧的输入。渲染器复用同一个对象（原地改字段），所以字段不是 readonly。 */
export interface LegacyStageFrame {
  geometry: LegacyStageGeometry
  config: LegacyManiaSkinConfig
  stageCount: 1 | 2
  /** 总列数与每个舞台的列数（列号 `c` 属于舞台 `c < perStageColumns ? 0 : 1`）。 */
  totalColumns: number
  perStageColumns: number
  /** 游玩时刻（谱面时间，毫秒）：舞台前景、打击光、长条光的时钟。 */
  trackMs: number
  /** 墙钟（毫秒）：列光、键位区的时钟，不随暂停与变速。 */
  wallMs: number
}

export interface LegacyEdgeReading {
  readonly stage: number
  readonly side: 'left' | 'right'
  readonly visible: boolean
  /** 画布像素：左上角、宽、高。 */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface LegacyForegroundReading {
  readonly stage: number
  readonly visible: boolean
  /** 锚点的画布坐标（图水平居中于舞台；下行锚点在图的下缘、贴舞台底，上行在图的上缘、贴舞台顶）。 */
  readonly x: number
  readonly y: number
  readonly anchorY: number
  /** 宽高（正数，含缩放 1.6）与竖向缩放的符号；`frame` 是当前显示的帧号（读自精灵真实的纹理）。 */
  readonly width: number
  readonly height: number
  readonly scaleSign: 1 | -1
  readonly frame: number
}

export interface LegacyColumnLightReading {
  readonly column: number
  readonly visible: boolean
  /** 画布坐标：x 是列中心，y 是图的底边（锚点；上行时图往下伸）。宽高为正数，`height` 含收起的缩放。 */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly alpha: number
  readonly tint: number
  readonly scaleSign: 1 | -1
  /** 当前显示的帧号（读自精灵真实的纹理）；替身只有一帧。 */
  readonly frame: number
  readonly placeholder: boolean
}

export interface LegacyHitTargetReading {
  readonly stage: number
  /** hint 图：中心的画布坐标、宽高（正数）与竖向缩放的符号（上行为 -1）。 */
  readonly hint: { readonly visible: boolean; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly scaleSign: 1 | -1 }
  /** 判定线：左上角的画布坐标、宽高、透明度与颜色（`0xRRGGBB`）。 */
  readonly line: { readonly visible: boolean; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly alpha: number; readonly tint: number }
}

/** 钩子读数：全部取自 Pixi 对象当前的状态。 */
export interface LegacyStageReading {
  readonly edges: readonly LegacyEdgeReading[]
  readonly hitTarget: readonly LegacyHitTargetReading[]
  readonly foreground: readonly LegacyForegroundReading[]
  readonly columnLights: readonly LegacyColumnLightReading[]
}

/** 官方 `LegacyColourCompatibility.DisallowZeroAlpha`：透明度为 0 的皮肤颜色按不透明处理。 */
function disallowZeroAlpha(colour: LegacyColour): LegacyColour {
  return colour.a === 0 ? { r: colour.r, g: colour.g, b: colour.b, a: 255 } : colour
}

function packRgb(colour: LegacyColour): number {
  return (colour.r << 16) | (colour.g << 8) | colour.b
}

const WHITE: LegacyColour = { r: 255, g: 255, b: 255, a: 255 }

const SIDES = ['left', 'right'] as const
/** 按下状态跟踪器的列数上限（mania 最多 18 列，留足余量）。 */
const MAX_COLUMNS = 32

export class ManiaLegacyStage {
  private readonly layers: LegacyStageLayers
  /** [舞台][0 左 / 1 右]。 */
  private readonly edgeSprites: Sprite[][] = [[], []]
  /** 每个舞台的判定线 hint 图与线。 */
  private readonly hintSprites: Sprite[] = []
  private readonly lineSprites: Sprite[] = []
  /** 每个舞台的舞台前景，以及它最近一次用的帧组（读数据此换算帧号）。 */
  private readonly foregroundSprites: Sprite[] = []
  private readonly foregroundFrames: Array<readonly Texture[] | null> = [null, null]
  /** 第一次 `update` 时的游玩时刻：动画「从加载时刻起循环」的起点（官方 `startAtCurrentTime`）。 */
  private epochTrackMs = Number.NaN
  /** 第一次 `update` 时的墙钟：列光动画的起点。 */
  private epochWallMs = Number.NaN
  /** 列的按下状态（键位区的按下图、列光）。 */
  private readonly press = new LegacyPressTracker(MAX_COLUMNS)
  private readonly lightSprites: Sprite[] = []
  private lightFrames: readonly Texture[] | null = null
  private readonly lightScratch: ColumnLightReading = { alpha: 0, scaleY: 0 }
  /** 缺图替身的纹理（用到才建，销毁时一并销毁）。 */
  private columnLightPlaceholder: Texture | null = null
  /** 每帧写入：这一列的中心 x 与宽（画布像素），免得每列新建对象。 */
  private colCentrePx = 0
  private colWidthPx = 0

  constructor(layers: LegacyStageLayers) {
    this.layers = layers
  }

  /** 旧版组件启用：每帧一次。 */
  update(frame: LegacyStageFrame): void {
    this.setLayersVisible(true)
    if (Number.isNaN(this.epochTrackMs) || frame.trackMs < this.epochTrackMs) this.epochTrackMs = frame.trackMs
    if (Number.isNaN(this.epochWallMs) || frame.wallMs < this.epochWallMs) this.epochWallMs = frame.wallMs
    this.updateEdges(frame)
    this.updateHitTarget(frame)
    this.updateLights(frame)
    this.updateForeground(frame)
  }

  /** 这一列按下（墙钟毫秒）。通知来自 `ModeRenderer.onRulesetInput`；越界的列忽略。 */
  pressColumn(column: number, wallMs: number): void {
    this.press.press(column, wallMs)
  }

  /** 这一列松开（墙钟毫秒）。没有按住的松开忽略。 */
  releaseColumn(column: number, wallMs: number): void {
    this.press.release(column, wallMs)
  }

  /** 键位区此刻该显示按下图吗：按住，或松开不满 80 ms（再按下会取消复原）。 */
  keyDown(column: number, wallMs: number): boolean {
    return this.press.keyDown(column, wallMs)
  }

  /** 旧版组件没启用：整套藏起来（内置外观不受影响）。 */
  hide(): void {
    this.setLayersVisible(false)
  }

  snapshot(): LegacyStageReading {
    const edges: LegacyEdgeReading[] = []
    for (let stage = 0; stage < 2; stage++) {
      for (let s = 0; s < 2; s++) {
        const sprite = this.edgeSprites[stage]![s]
        if (!sprite) continue
        edges.push({ stage, side: SIDES[s]!, visible: sprite.visible, x: sprite.position.x, y: sprite.position.y, width: sprite.width, height: sprite.height })
      }
    }
    const hitTarget: LegacyHitTargetReading[] = []
    for (let stage = 0; stage < this.hintSprites.length; stage++) {
      const hint = this.hintSprites[stage]!
      const line = this.lineSprites[stage]!
      hitTarget.push({
        stage,
        hint: { visible: hint.visible, x: hint.position.x, y: hint.position.y, width: hint.width, height: hint.height, scaleSign: hint.scale.y < 0 ? -1 : 1 },
        line: { visible: line.visible, x: line.position.x, y: line.position.y, width: line.width, height: line.height, alpha: line.alpha, tint: line.tint },
      })
    }
    const foreground: LegacyForegroundReading[] = []
    for (let stage = 0; stage < this.foregroundSprites.length; stage++) {
      const sprite = this.foregroundSprites[stage]!
      const frames = this.foregroundFrames[stage]
      foreground.push({
        stage,
        visible: sprite.visible,
        x: sprite.position.x,
        y: sprite.position.y,
        anchorY: sprite.anchor.y,
        width: sprite.width,
        height: sprite.height,
        scaleSign: sprite.scale.y < 0 ? -1 : 1,
        frame: frames === null ? -1 : frames.indexOf(sprite.texture),
      })
    }
    const columnLights: LegacyColumnLightReading[] = []
    for (let column = 0; column < this.lightSprites.length; column++) {
      const sprite = this.lightSprites[column]
      if (sprite === undefined) continue
      columnLights.push({
        column,
        visible: sprite.visible,
        x: sprite.position.x,
        y: sprite.position.y,
        width: sprite.width,
        height: sprite.height,
        alpha: sprite.alpha,
        tint: sprite.tint,
        scaleSign: sprite.scale.y < 0 ? -1 : 1,
        frame: this.lightFrames === null ? -1 : this.lightFrames.indexOf(sprite.texture),
        placeholder: sprite.texture === this.columnLightPlaceholder,
      })
    }
    return { edges, hitTarget, foreground, columnLights }
  }

  dispose(): void {
    this.columnLightPlaceholder?.destroy(true)
    this.columnLightPlaceholder = null
    this.layers.edges.destroy({ children: true })
    this.layers.hitTarget.destroy({ children: true })
    this.layers.lights.destroy({ children: true })
    this.layers.foreground.destroy({ children: true })
    this.layers.explosions.destroy({ children: true })
  }

  private setLayersVisible(visible: boolean): void {
    this.layers.edges.visible = visible
    this.layers.hitTarget.visible = visible
    this.layers.lights.visible = visible
    this.layers.foreground.visible = visible
    this.layers.explosions.visible = visible
  }

  /** 缺图替身的纹理：运行期生成的预乘白（`legacyPlaceholders.ts`），用到才建。 */
  private placeholderTexture(spec: PlaceholderSpec, bake: (out: Uint8Array) => void): Texture {
    const data = new Uint8Array(spec.width * spec.height * 4)
    bake(data)
    const source = new BufferImageSource({ resource: data, width: spec.width, height: spec.height, alphaMode: 'premultiplied-alpha' })
    return new Texture({ source })
  }

  /** 全局列 `column` 的中心 x 与宽（画布像素），写进 `colCentrePx`、`colWidthPx`。 */
  private locateColumn(frame: LegacyStageFrame, column: number): void {
    const g = frame.geometry
    const stageIndex = column < frame.perStageColumns ? 0 : 1
    const local = stageIndex === 0 ? column : column - frame.perStageColumns
    const box = g.stages[stageIndex] ?? g.stages[0]!
    this.colCentrePx = g.gameOffsetX + (box.leftLogical + columnScreenXWithMargins(local, box.columnWidthsLogical, box.columnMarginsLogical)) * g.gameScale
    this.colWidthPx = (box.columnWidthsLogical[local] ?? 0) * g.gameScale
  }

  /**
   * 列光（`LegacyColumnBackground.cs:30-104`）：每列一张 `StageLight`（缺省 `mania-stage-light`，动画循环，帧长 `1000 / LightFramePerSecond`），颜色 `ColourLight{N}`（N = 全局列号 + 1，缺省白，
   * 透明度 0 按不透明），宽铺满列宽、高取图高，底边离舞台底 `LightPosition`；按下立即亮，松开后 250 ms 线性淡出并纵向收向底边（透明度与纵向缩放同值，`legacyPress.ts`）。
   * 上行整块绕舞台顶翻转：底边在舞台顶下方 `LightPosition`，图往下伸。缺图画自绘替身（已知偏离：官方此时取 classic 的 `mania-stage-light`，不可抄）。
   */
  private updateLights(frame: LegacyStageFrame): void {
    const g = frame.geometry
    const gs = g.gameScale
    const config = frame.config
    const group = this.frameGroup(config.imageLookups['StageLight'] ?? 'mania-stage-light')
    let frames: readonly Texture[]
    let textureScale: number
    if (group === undefined) {
      this.hideLights(0)
      return
    }
    if (group === null || group.frames.length === 0) {
      this.columnLightPlaceholder ??= this.placeholderTexture(COLUMN_LIGHT_PLACEHOLDER, bakeColumnLightPlaceholder)
      frames = [this.columnLightPlaceholder]
      textureScale = COLUMN_LIGHT_PLACEHOLDER.scale
    } else {
      frames = group.frames
      textureScale = group.scale
    }
    this.lightFrames = frames
    const index =
      frames.length > 1
        ? legacyLightFrameIndex({ elapsedMs: frame.wallMs - this.epochWallMs, frameCount: frames.length, frameLengthMs: legacyColumnLightFrameLengthMs(config.lightFramePerSecond), looping: true })
        : 0
    const up = g.direction === 'up'
    const baseY = g.gameOffsetY + (up ? g.stageTopLogical + config.lightPosition : g.stageBottomLogical - config.lightPosition) * gs
    const reading = this.lightScratch
    for (let column = 0; column < frame.totalColumns; column++) {
      const sprite = this.lightSprite(column)
      this.press.columnLight(column, frame.wallMs, reading)
      if (reading.alpha <= 0) {
        sprite.visible = false
        continue
      }
      this.locateColumn(frame, column)
      const colour = disallowZeroAlpha(config.customColours[`ColourLight${column + 1}`] ?? WHITE)
      const texture = frames[index]!
      sprite.texture = texture
      sprite.visible = true
      sprite.tint = packRgb(colour)
      sprite.alpha = reading.alpha * (colour.a / 255)
      sprite.anchor.set(0.5, 1)
      sprite.position.set(this.colCentrePx, baseY)
      sprite.width = this.colWidthPx
      sprite.height = (texture.height / textureScale) * gs * reading.scaleY
      sprite.scale.y = Math.abs(sprite.scale.y) * (up ? -1 : 1)
    }
    this.hideLights(frame.totalColumns)
  }

  private hideLights(from: number): void {
    for (let column = from; column < this.lightSprites.length; column++) {
      const sprite = this.lightSprites[column]
      if (sprite !== undefined) sprite.visible = false
    }
  }

  private lightSprite(column: number): Sprite {
    let sprite = this.lightSprites[column]
    if (sprite === undefined) {
      sprite = new Sprite()
      sprite.label = `mania-column-light-${column}`
      this.layers.lights.addChild(sprite)
      this.lightSprites[column] = sprite
    }
    return sprite
  }

  /** 动画：一组帧（`-0`、`-1`…，没有就是单张图）。`undefined` 还在解码，`null` 皮肤里没有这一档的图。 */
  private frameGroup(name: string): SkinFrameVisual | null | undefined {
    ensureSkinFrameVisual(name)
    return tryGetSkinFrameVisualSync(name)
  }

  /** 静态图：已解码的纹理，没有（缺图或还在解码）为 null；缺图时不去催解码（避免每帧新建失败的 Promise）。 */
  private staticTexture(name: string): Texture | null {
    const texture = tryGetSkinTextureSync(name)
    if (texture !== null) return texture
    if (hasSkinTexture(name)) ensureSkinTexture(name)
    return null
  }

  /**
   * 舞台边（`LegacyStageBackground.cs:33-50`、`:66-75`）：左右各一张，图名取 `StageLeft` / `StageRight`，缺省 `mania-stage-left` / `mania-stage-right`；
   * 横向按图的显示宽度、纵向拉满舞台高。缺图不画（已知偏离：官方此时取 classic 默认皮肤的舞台边，不可抄）。
   */
  private updateEdges(frame: LegacyStageFrame): void {
    const g = frame.geometry
    const gs = g.gameScale
    const stageHeightLogical = g.stageBottomLogical - g.stageTopLogical
    for (let stage = 0; stage < 2; stage++) {
      const box = stage < frame.stageCount ? g.stages[stage] : undefined
      for (let s = 0; s < 2; s++) {
        const sprite = this.edgeSprite(stage, s)
        if (box === undefined) {
          sprite.visible = false
          continue
        }
        const name = frame.config.imageLookups[s === 0 ? 'StageLeft' : 'StageRight'] ?? (s === 0 ? 'mania-stage-left' : 'mania-stage-right')
        const texture = this.staticTexture(name)
        if (texture === null || texture.height <= 0) {
          sprite.visible = false
          continue
        }
        const textureScale = getSkinTextureScale(name) ?? 1
        const displayW = texture.width / textureScale
        const displayH = texture.height / textureScale
        const spec = stageEdgeSpec({
          side: SIDES[s]!,
          stageLeftX: box.leftLogical,
          stageRightX: box.leftLogical + box.widthLogical,
          stageTopY: g.stageTopLogical,
          stageHeightPx: stageHeightLogical,
          textureWidthPx: displayW,
          textureHeightPx: displayH,
        })
        sprite.texture = texture
        sprite.visible = true
        sprite.position.set(g.gameOffsetX + spec.x * gs, g.gameOffsetY + spec.y * gs)
        sprite.width = displayW * gs
        sprite.height = displayH * spec.scaleY * gs
      }
    }
  }

  /**
   * 判定线（`LegacyHitTarget.cs:24-78`）：hint 图（`StageHint`，缺省 `mania-stage-hint`）横向铺满舞台宽、纵向缩放 `0.9 × 1.6025`、中心在判定线上；
   * 再加一条高 1 的线（`ColourJudgementLine`，缺省白；透明度 `JudgementLine` 为 1 时 0.9）。上行时整体绕判定线翻转。
   * 线永远画；hint 图只在皮肤里有这张图时画（已知偏离：官方缺图时取 classic 的 `mania-stage-hint`，不可抄；内置目录里同名的图是本仓自己的内置外观，不能顶替）。
   */
  private updateHitTarget(frame: LegacyStageFrame): void {
    const g = frame.geometry
    const gs = g.gameScale
    const config = frame.config
    const hintName = config.imageLookups['StageHint'] ?? 'mania-stage-hint'
    const hintTexture = this.staticTexture(hintName)
    const hintScale = getSkinTextureScale(hintName)
    const lineColour = disallowZeroAlpha(config.customColours['ColourJudgementLine'] ?? WHITE)
    const lineSpec = judgementLineSpec({ direction: g.direction, hitLineY: g.hitLineYLogical, show: config.showJudgementLine })
    const hintSpec = judgementHintSpec({ direction: g.direction, hitLineY: g.hitLineYLogical })
    for (let stage = 0; stage < 2; stage++) {
      const hint = this.hintSprite(stage)
      const line = this.lineSprite(stage)
      const box = stage < frame.stageCount ? g.stages[stage] : undefined
      if (box === undefined) {
        hint.visible = false
        line.visible = false
        continue
      }
      const widthPx = box.widthLogical * gs
      // 官方 `Sprite.Texture = skin.GetTexture(...)`：皮肤里没有就是空。`hintScale` 只在导入的皮肤层答出这张图时有值。
      if (hintTexture === null || hintScale === undefined || hintTexture.height <= 0) {
        hint.visible = false
      } else {
        hint.texture = hintTexture
        hint.visible = true
        hint.position.set(g.gameOffsetX + (box.leftLogical + box.widthLogical / 2) * gs, g.gameOffsetY + hintSpec.centreY * gs)
        hint.width = widthPx
        hint.height = (hintTexture.height / hintScale) * Math.abs(hintSpec.scaleY) * gs
        hint.scale.y = Math.abs(hint.scale.y) * (hintSpec.scaleY < 0 ? -1 : 1)
      }
      line.visible = true
      line.position.set(g.gameOffsetX + box.leftLogical * gs, g.gameOffsetY + lineSpec.topY * gs)
      line.width = widthPx
      line.height = lineSpec.heightPx * gs
      line.tint = packRgb(lineColour)
      line.alpha = lineSpec.alpha * (lineColour.a / 255)
    }
  }

  /**
   * 舞台前景（`LegacyStageForeground.cs:24-52`）：`mania-stage-bottom`（`StageBottom` 声明），动画循环，缩放 1.6；下行锚在舞台底，上行锚在舞台顶，不翻转。
   * 多帧时帧长 `1000 / 帧数`（`LegacySkinExtensions.GetAnimation` 不给 frameLength 时的缺省），从第一次画起随游玩时刻循环。缺图不画（与官方一致）。
   */
  private updateForeground(frame: LegacyStageFrame): void {
    const g = frame.geometry
    const gs = g.gameScale
    const name = frame.config.imageLookups['StageBottom'] ?? 'mania-stage-bottom'
    const group = this.frameGroup(name)
    const spec = stageForegroundSpec({ direction: g.direction, stageTopY: g.stageTopLogical, stageBottomY: g.stageBottomLogical })
    for (let stage = 0; stage < 2; stage++) {
      const box = stage < frame.stageCount ? g.stages[stage] : undefined
      if (box === undefined && this.foregroundSprites[stage] === undefined) continue
      const sprite = this.foregroundSprite(stage)
      if (box === undefined || group === undefined || group === null || group.frames.length === 0) {
        sprite.visible = false
        continue
      }
      const frames = group.frames
      const count = frames.length
      const index = count > 1 ? legacyLightFrameIndex({ elapsedMs: frame.trackMs - this.epochTrackMs, frameCount: count, frameLengthMs: 1000 / count, looping: true }) : 0
      sprite.texture = frames[index]!
      this.foregroundFrames[stage] = frames
      sprite.visible = true
      sprite.anchor.set(0.5, spec.anchorY)
      sprite.position.set(g.gameOffsetX + (box.leftLogical + box.widthLogical / 2) * gs, g.gameOffsetY + spec.y * gs)
      const scale = (spec.scale * gs) / group.scale
      sprite.scale.set(scale, scale)
    }
  }

  private foregroundSprite(stage: number): Sprite {
    let sprite = this.foregroundSprites[stage]
    if (sprite === undefined) {
      sprite = new Sprite()
      sprite.label = `mania-stage-foreground-${stage}`
      this.layers.foreground.addChild(sprite)
      this.foregroundSprites[stage] = sprite
    }
    return sprite
  }

  private hintSprite(stage: number): Sprite {
    let sprite = this.hintSprites[stage]
    if (sprite === undefined) {
      sprite = new Sprite()
      sprite.label = `mania-hit-target-hint-${stage}`
      sprite.anchor.set(0.5)
      this.layers.hitTarget.addChild(sprite)
      this.hintSprites[stage] = sprite
    }
    return sprite
  }

  private lineSprite(stage: number): Sprite {
    let sprite = this.lineSprites[stage]
    if (sprite === undefined) {
      sprite = new Sprite(Texture.WHITE)
      sprite.label = `mania-hit-target-line-${stage}`
      this.layers.hitTarget.addChild(sprite)
      this.lineSprites[stage] = sprite
    }
    return sprite
  }

  private edgeSprite(stage: number, side: number): Sprite {
    let sprite = this.edgeSprites[stage]![side]
    if (sprite === undefined) {
      sprite = new Sprite()
      sprite.label = `mania-stage-edge-${stage}-${SIDES[side]}`
      this.layers.edges.addChild(sprite)
      this.edgeSprites[stage]![side] = sprite
    }
    return sprite
  }
}
