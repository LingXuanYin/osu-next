// mania playfield 的 Pixi 渲染器：把 `ManiaRuleset.columnObjects` 的只读快照画成下落音符/长条，
// 双舞台渲染（20 号票正文"双舞台渲染能力必做"；48i 起照官方把内容框宽两等分、各自居中），判定线收敛成官方的静态形态（不做归档那种
// 呼吸效果），叠加小节线与时值染色（20b：设置里的「时值染色」打开时才上色，默认关）。
// **20b B 段：滚动速度、滚动方向、时值染色三项设置**由渲染器自己订阅（构造时读一次，之后订阅；游玩中 F3/F4 改速度即时生效）：
// 时间跨度按 `scrollSpeed.ts` 的官方换算每帧写给定位器；方向决定判定线（键条）、音符、长条、小节线的纵向位置与旧版贴图的翻转；
// 内置路径的长条按住时叠一层 Argon 形状的呼吸高光（`argonHoldHighlight.ts`）。**绿线 SV 完全在这里消费**——`ManiaRuleset` 从不 import
// `scrollAlgorithm.ts`（见该文件类头注释），本渲染器自己从 `ManiaRuleset.beatmap` 重新构造
// `ScrollPositioner`/`generateBarLines`，这是"画在哪"与"判几分/什么时候判"两条完全独立管线在
// 本仓库的落点。
//
// **可视对象一律池化复用，稳态每帧零新分配**（20 号票正文验收条件，逐条对齐 `OsuPlayfieldRenderer.ts`
// 头注释同一套不变量）：`acquireTap`/`acquireHold`/`acquireBarLine` 是仅有的会 `new` 出 Pixi 对象
// 的地方，且只在各自的池空时才发生；`release*` 把对象放回池前先做同步重置。销毁遵守"皮肤纹理
// 共享、自烘几何自毁"——音符、长条、按键、小节线全部是皮肤纹理 Sprite，`destroy()` 用默认参数。列背景层的
// `Graphics` 是自烘几何（底色与列线的矩形、颜色由渲染器自己写进去），随列背景层 `columnLayer.destroy({ children: true })`
// 一起销毁（39h 修复轮 1）。列背景与列线只在数值签名变了才重画，稳态每帧不新建 `Graphics`、`Sprite`；逐列贴图的挑选结果
// 按 `[全局列][元素序号]` 数组缓存（`planFor`），稳态下不再挑选，也不为每次绘制新建结果对象（`paintColumnTexture` 直接写进 Sprite）。
// 列背景层（39h 修复轮 1 R3）的范围：稳态下它不新建 Pixi 对象、不挑选、不拼字符串，每列的舞台盒与左右边界内联计算，不新建 JS 结果对象；
// 逐音符与按键的既有几何（`renderObjects`、`renderKeyStrips` 里的 `stageBoxFor` 与 `toCanvas`）仍沿用改动前的写法，本轮不动。

import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js'
import { SmoothShapes } from '../../engine/smoothShapesView.ts'
import { ManiaRuleset, type ManiaColumnObject, type ManiaInputEvent } from './ManiaRuleset.ts'
import { animatedSkinTextureName, getSkinTexture, getSkinTextureSync, getSkinTextureScale, hasSkinTexture, tryGetSkinTextureSync, ensureSkinTexture, skinTextureGeneration, ensureSkinFrameVisual, tryGetSkinFrameVisualSync } from './skinTextureBridge.ts'
import { columnMarginsFromSpacing, columnScreenXWithMargins, sliceStageColumnWidths, stageAndLocalColumn, stageWidthWithMargins, type ColumnMarginLogical } from './columns.ts'
import { maniaColumnKind, pickManiaColumnTexture, type ManiaColumnElement, type ManiaColumnKind, type ManiaColumnPick } from './maniaColumnTextures.ts'
import { resolveManiaSkinConfig } from './maniaSkinConfig.ts'
import { resolveManiaLegacySource, type ManiaLegacySource } from './maniaLegacySource.ts'
import { BAR_LINE_FADE_MS, LEGACY_STAGE_PADDING, barLineAlphaAt, barLineSpec, keyImageSpec } from './legacyStageLayout.ts'
import { ManiaLegacyStage, type LegacyStageFrame, type LegacyStageReading } from './ManiaLegacyStage.ts'
import { EXPLOSION_DURATION_MS } from './legacyLights.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import type { LegacyHitKey, LegacyManiaSkinConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'
import type { LegacyColour } from '../../skin/ini/legacyIniShared.ts'
import { createScrollPositioner, type ScrollPositioner } from './scrollAlgorithm.ts'
import { hitLineYFor, legacyVerticalScaleSign, type LegacyFlipPart, type ScrollDirection, type StageBand } from './scrollDirection.ts'
import { ARGON_COLUMN_WIDTHS, ARGON_HIT_POSITION, ARGON_NOTE_ACCENT_RATIO, ARGON_NOTE_HEIGHT, ARGON_STAGE_PADDING, argonStageGeometry } from './argonStage.ts'
import { argonColumnSlot } from './argonPalette.ts'
import { argonDarken, argonLighten, argonMultiplyTint } from './argonColour.ts'
import { ArgonTextures, DEFAULT_ARGON_PALETTE, ManiaArgonStage, readArgonPalette, type ArgonPalette, type ArgonStageFrame, type ArgonStageReading } from './ManiaArgonStage.ts'
import { maniaPlayfieldFit } from './playfieldFit.ts'
import { portraitTouchColumnWidths } from './touchLayout.ts'
import { actualTimeRangeMs, adjustScrollSpeed as adjustedScrollSpeed } from './scrollSpeed.ts'
import { ARGON_HOLD_HIT_COLOUR_ALPHA, argonHoldHitAlpha, lightenAccent } from './argonHoldHighlight.ts'
import { getSetting, setSetting, subscribeSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import { holdNoteSpan } from './holdNoteSpan.ts'
import { maniaHitAlpha } from './maniaHitState.ts'
import { judgementProcessedTimeMs } from '../../scoring/judgementResult.ts'
import { holdDimFactorAt, multiplyTint } from './holdMissingDim.ts'
import type { JudgementStackEntry } from '../judgementStack.ts'
import { judgementCentreY, judgementFrameInto, judgementLifetimeMs, judgementRings, judgementText, legacyFrameIndex, type JudgementFamily, type JudgementFrameOut, type JudgementRing } from './judgementDisplay.ts'
import { canvasFontFamily, loadCanvasTextFonts } from '../../design/canvasText.ts'
import { readJudgementTints, WHITE_JUDGEMENT_TINT, type JudgementTint } from '../shared/judgementTints.ts'
import { defaultBarLineSpec, generateBarLines, type BarLine, type DefaultBarLineSpec } from './barLines.ts'
import { beatDivisorTintAt } from '../shared/beatDivisorColour.ts'
import { beatSnapTimeFor, type NotePart } from './beatSnapPart.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset, RulesetInputEvent } from '../types.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { flashlightShapeOf, flashlightSmoothness, maniaCoverFilledFraction, maniaHdCoverage, maniaHdFilledFraction, visibilityIsBreakTime, type VisibilityConfig } from '../../mods/visibility.ts'
import { FlashlightField } from '../shared/flashlightField.ts'
import { FlashlightSizeDriver } from '../shared/flashlightDriver.ts'
import { CoverMask } from '../shared/coverMask.ts'
import { installVisibilityHook, type VisibilityObjectReading, type VisibilitySnapshot } from '../shared/visibilityHook.ts'
import { NO_VISIBILITY, type RendererOptions } from '../shared/visibilityWiring.ts'
import { FAIL_DROP_OFFSET_Y, FailDropBook, applyFailDropAbout, failDropPose, resetFailDropTarget } from '../shared/failDrop.ts'
import { installFailDropHook, readFailDropContainer, type FailDropObjectReading, type FailDropSnapshot } from '../shared/failDropHook.ts'

/** 逻辑单位：与 `PlayfieldTransform.ts` 的 `GAME_AREA_SIZE`（1024x768）同一套虚拟坐标系，
 *  但 mania 自己的舞台盒子——这是本模块"从零写"的版式（`columns.ts` 头注释同一条理由：
 *  07 号票的 HUD 稿显式把 playfield 列布局排除在外）。 */
const LOGICAL_COLUMN_WIDTH = 90
const STAGE_TOP_MARGIN = 60
const STAGE_BOTTOM_MARGIN = 60
/** 39k B2（D412）：官方 `Stage.cs:97-105` 的 Barlines mask 宽度（每个舞台一张、以舞台为中心；只在竖直方向裁，所以比舞台宽得多）。 */
const NOTE_CLIP_WIDTH = 1366
/** 导入皮肤但旧版组件不启用时（逐元素回落）的小节线高度（画布像素，本仓自己的设计，见 `acquireBarLine`）。内置外观走官方默认小节线（`barLines.ts` 的 `defaultBarLineSpec`）。 */
const BAR_LINE_BUILTIN_HEIGHT = 2
/** 判定线距舞台底部的距离（逻辑单位）——静态位置，不做呼吸效果（20 号票正文"判定线收敛回官方
 *  的静态形态，归档自创的呼吸效果不保留"）。导入皮肤但没有 `[Mania]` 配置的残余路径用；内置外观走 Argon 的 110。 */
const HIT_LINE_FROM_BOTTOM = 90
const TAP_HEIGHT = 22
const HOLD_MIN_HEIGHT = 6
const KEY_STRIP_HEIGHT = 36
/** 内置外观（Argon）：物件在内容框上沿之上多远（逻辑单位）创建（`ScrollingHitObjectContainer.cs` 的 `offset = 100`，推导见 20j 第一阶段笔记 C1）。 */
const ARGON_APPEAR_MARGIN = 100

interface StageBox {
  readonly leftLogical: number
  readonly widthLogical: number
  readonly columns: number
  readonly stageIndex: 0 | 1
  /** 该舞台每一列的逻辑宽度，长度 == `columns`。来自皮肤 `[Mania]` 段时长度必然等于 `columns`
   *  （`sliceStageColumnWidths` 长度对不上会返回 `null` 并整体回落），否则是 `columns` 份
   *  `LOGICAL_COLUMN_WIDTH`（20 号票默认等宽版式）。 */
  readonly columnWidthsLogical: readonly number[]
  /** 该舞台每一列两侧的逻辑间距（官方 `ColumnFlow.cs:135` 的 `Margin`，见 `columns.ts` 「皮肤声明列距」一节）。
   *  没有导入皮肤时全零，版式与改动前逐字相同。 */
  readonly columnMarginsLogical: readonly ColumnMarginLogical[]
}

/** 颜色（0..255 的 RGBA），与 `LegacyColour` 同形。 */
export type ManiaColourValue = { readonly r: number; readonly g: number; readonly b: number; readonly a: number }

/** 渲染器写进列背景 `Graphics` 的一条列线的读数（39h 修复轮 1 R2）。 */
interface LineRecord {
  visible: boolean
  x: number
  width: number
  colour: ManiaColourValue
  alpha: number
}

/** 渲染器自己记下的列读数：预先建好、每帧原地改（39h 修复轮 1 R3），供测试钩子读。 */
interface ColumnReadingRecord {
  stage: 0 | 1
  localColumn: number
  kind: ManiaColumnKind
  x: number
  width: number
  background: ManiaColourValue | null
  backgroundAlpha: number
  lineBottomY: number
  lineTopY: number
  /** 25e：本帧键位区画的是不是按下态（`renderKeyStrips` 写）。 */
  keyPressed: boolean
  readonly left: LineRecord
  readonly right: LineRecord
}

function newLineRecord(): LineRecord {
  return { visible: false, x: 0, width: 0, colour: WHITE_LINE, alpha: 0 }
}

function newColumnRecord(): ColumnReadingRecord {
  return { stage: 0, localColumn: 0, kind: '1', x: 0, width: 0, background: null, backgroundAlpha: 0, lineBottomY: 0, lineTopY: 0, keyPressed: false, left: newLineRecord(), right: newLineRecord() }
}

/** 颜色打包成 `0xRRGGBB`（Pixi `fill` 的 `color`），不分配。 */
function packRgb(colour: ManiaColourValue): number {
  return (colour.r << 16) | (colour.g << 8) | colour.b
}

/** 钩子读数：把记录里的一条列线拷成只读对象（只在钩子被调用时分配）。 */
function lineReadingOf(line: LineRecord): ManiaColumnLineReading {
  return { visible: line.visible, x: line.x, width: line.width, colour: line.colour, alpha: line.alpha }
}

/** 音符与长条三段是 `GetAnimation(…, animatable: true)`，认帧序列；按键是 `GetTexture`，只认单张（见 `animatedSkinTextureName`）。 */
function isAnimatedColumnElement(element: ManiaColumnElement): boolean {
  return element !== 'key' && element !== 'keyDown'
}

function hasAnimatedSkinTexture(name: string): boolean {
  return animatedSkinTextureName(name) !== null
}

/**
 * 内置图（`TEXTURE_CATALOGUE` 里的逻辑名）：导入皮肤缺某个文件、或官方画空以外的情形回落到这里。
 * 音符一律用 `mania-note-normal`，包括中间特殊列：改动前渲染器对每个音符都取这一张
 * （`git show HEAD:src/modes/mania/ManiaPlayfieldRenderer.ts`，`mania-note-special` 只在预加载里出现），
 * 没导入皮肤时贴图必须与之不变。
 */
function builtinNameOf(element: ManiaColumnElement): string {
  switch (element) {
    case 'note':
      return 'mania-note-normal'
    case 'head':
      return 'mania-note-head'
    case 'tail':
      return 'mania-note-tail'
    case 'body':
      return 'mania-note-body'
    case 'key':
      return 'mania-key'
    case 'keyDown':
      return 'mania-key-pressed'
  }
}

/** 官方 `LegacyStageBackground.cs:104` 的列背景色缺省 `Color4.Black`（查询本身见 `LegacySkin.cs:177-179`）。 */
const BLACK_COLUMN: ManiaColourValue = { r: 0, g: 0, b: 0, a: 255 }
/** 官方 `LegacyStageBackground.cs:103` 的列线色缺省 `Color4.White`（查询见 `LegacySkin.cs:171-172`）。 */
const WHITE_LINE: ManiaColourValue = { r: 255, g: 255, b: 255, a: 255 }
/** 官方 `LegacyStageBackground.cs:121`、`:134` 的横向缩放 `Scale.X = 0.740`；线宽本身不乘解码器的 1.6（`LegacyManiaSkinDecoder.cs:77-78`）。 */
const COLUMN_LINE_SCALE_X = 0.74
/** 官方 `LegacyStageBackground.cs:130`：最后一列的右线左移 0.16（逻辑单位，`X = -0.16f`）。 */
const LAST_COLUMN_RIGHT_LINE_SHIFT = -0.16
/** 官方 `LegacyStageBackground.cs:101`：右线在 `Version >= 2.4` 时才画（最后一列总画）。 */
const RIGHT_LINE_MIN_VERSION = 2.4
/** `planFor` 的 `[全局列][元素序号]` 数组缓存里元素的序号。 */
const COLUMN_ELEMENT_INDEX: Readonly<Record<ManiaColumnElement, number>> = { note: 0, head: 1, tail: 2, body: 3, key: 4, keyDown: 5 }
/** `renderColumnBackgrounds` 的数值签名字段：每列一段 `PAINT_FIELDS` 个 `Float64`，比较时逐个比数值，不拼字符串。 */
const PAINT = { HAS_BG: 0, X: 1, TOP: 2, WIDTH: 3, HEIGHT: 4, BG_RGB: 5, BG_ALPHA: 6, LEFT_ON: 7, LEFT_W: 8, RIGHT_ON: 9, RIGHT_X: 10, RIGHT_W: 11, LINE_RGB: 12, LINE_ALPHA: 13, LINE_HEIGHT: 14, LINE_TOP: 15 } as const
const PAINT_FIELDS = 16
/** 官方 `hasKeyTexture` 的缺省按键图名（`ManiaLegacySkinTransformer.cs:78`）。 */
const DEFAULT_KEY_IMAGE = 'mania-key1'
const BUILTIN_LEGACY_SOURCE: ManiaLegacySource = { source: 'builtin', config: null, versionOverride: null, components: false }
/** 逐列贴图挑选的次数（`planFor` 缓存未命中才加一）。只给单测读：渲染路径本身不用它。 */
let columnPlanPicks = 0
export function columnPlanPickCount(): number {
  return columnPlanPicks
}

/** 一条列线的读数（39h 修复轮 1 R2）：渲染器写进列背景 `Graphics` 的矩形（画布像素）与颜色。 */
export interface ManiaColumnLineReading {
  /** 这条线画不画（官方 `Alpha = hasLeftLine ? 1 : 0` 与 `hasRightLine`，`LegacyStageBackground.cs:122`、`:135`）。 */
  readonly visible: boolean
  /** 左缘（画布像素）与宽（画布像素，已含 0.74 横向缩放）。 */
  readonly x: number
  readonly width: number
  /** 线色（0..255）与 Pixi alpha（官方 `ApplyWithDoubledAlpha`，即 `a²`，`LegacyColourCompatibility.cs:38-44`）。 */
  readonly colour: ManiaColourValue
  readonly alpha: number
}


/** 测试钩子 `window.__owManiaColumns` 每一列的读数（全部是渲染器实际写进 Pixi 的值，不是另算的）。 */
export interface ManiaColumnReading {
  /** 全局列下标（0 起，跨舞台）。 */
  readonly column: number
  readonly stage: 0 | 1
  /** 舞台内局部下标（官方 `ColumnFlow` 与 `LegacyStageBackground` 用的下标）。 */
  readonly localColumn: number
  readonly kind: 'S' | '1' | '2'
  /** 列背景左边缘与宽度（画布像素），即渲染器写进列背景 `Graphics` 的矩形。 */
  readonly x: number
  readonly width: number
  /** 列背景色（0..255），没有列背景（未导入皮肤、或导入但缺导入层的键位数）时为 `null`。 */
  readonly background: { readonly r: number; readonly g: number; readonly b: number; readonly a: number } | null
  /** 列背景实际的 Pixi `alpha`（官方 `ApplyWithDoubledAlpha`，即 `a²`）；没有列背景时为 0。 */
  readonly backgroundAlpha: number
  /** 左列线（官方 `ColumnBackground` 的 `leftLineWidth`，`LegacyStageBackground.cs:97`、`:100`）与右列线（`:98`、`:101`、`:130`）。没有列背景时两条都不画。 */
  readonly leftLine: ManiaColumnLineReading
  readonly rightLine: ManiaColumnLineReading
  /** 两条列线的下端 y（画布像素）。Down：判定线处（官方 `HitTargetInsetContainer` 的底部内边距 = `HitPosition`，`HitTargetInsetContainer.cs:41-43`）；
   *  Up（20b）：画布下沿（内边距换到顶部，线从判定线画到下沿）。 */
  readonly lineBottomY: number
  /** 两条列线的上端 y（画布像素）。Down：画布上沿；Up：判定线处。 */
  readonly lineTopY: number
  readonly note: string | null
  readonly holdHead: string | null
  readonly holdBody: string | null
  readonly holdTail: string | null
  readonly keyUp: string | null
  readonly keyDown: string | null
  /** 25e：本帧这一列的键位区画的是不是按下态（渲染器写进键位精灵的状态，`keyDown` 贴图是否在用）。 */
  readonly keyPressed: boolean
}

interface Layout {
  readonly gameScale: number
  readonly gameOffsetX: number
  readonly gameOffsetY: number
  /** 内容框的宽、高（逻辑单位）= 画布 / 缩放（`playfieldFit.ts`；Minimum 时至少 1024×768，竖屏单舞台 D397 是 Maximum）。 */
  readonly frameWidth: number
  readonly frameHeight: number
  /** 内置外观（Argon）：没导入皮肤。 */
  readonly argon: boolean
  readonly stages: readonly StageBox[]
  /** 滚动方向（20b）。Down：物件从上往下落，判定线在下；Up：从下往上升，判定线在上。 */
  readonly direction: ScrollDirection
  /** 判定线的纵坐标（逻辑单位）：Down = 内容框高 − 判定线位置（内置外观从舞台下沿算）；Up = 它关于舞台中线的镜像（`scrollDirection.ts` 的 `hitLineYFor`）。 */
  readonly hitLineYLogical: number
  /** 判定线位置本身（距内容框下沿，官方 `HitPosition`，皮肤给或缺省 150）。时间跨度换算与 HD 遮罩用它，与方向无关。 */
  readonly hitPositionLogical: number
  readonly scrollLengthLogical: number
  /** 舞台上沿（逻辑单位）：音符路径的远端、HD/FL 遮罩的顶；旧版组件启用时 0，内置外观 30，否则 `STAGE_TOP_MARGIN`。 */
  readonly stageTopLogical: number
  /** 舞台下沿（逻辑单位）：按键区贴它向上画；旧版组件启用时 = 内容框高，内置外观 = 内容框高 − 30，否则 `内容框高 − STAGE_BOTTOM_MARGIN`。 */
  readonly stageBottomLogical: number
  /** Down 为 +1、Up 为 −1：物件 y = 判定线 y − scrollSign × 相对位置 × 滚动长度（相对位置 > 0 表示还没到判定线）。 */
  readonly scrollSign: 1 | -1
  /** 官方 `WidthForNoteHeightScale`（`LegacyNotePiece.cs` 的 `widthForNoteHeightScale`）——
   *  皮肤没有声明这个键时解码器填 0（哨兵值，见 `legacyManiaSkinDecoder.ts` 头注释同类字段的
   *  惯例），这里统一成 `null` 表示"未设置"，消费方回落列宽（对齐官方 `?? DrawWidth`）。
   *  单位是逻辑单位（跟 `columnWidthsLogical` 同一套坐标系），乘 `gameScale` 才是画布像素。 */
  readonly noteHeightScaleOverrideLogical: number | null
}

/**
 * `skinManiaConfig` 非空时消费它的 `columnWidth`/`hitPosition`（已经是 x768 逻辑空间，见
 * `columns.ts` 「皮肤声明列宽/判定线」一节头注释——与本文件 `GAME_AREA_SIZE` 的 1024×768
 * 数值重合，不需要二次缩放）；为 `null`（没有导入皮肤——导入了旧版皮肤但缺当前键位数的 `[Mania]` 段时，
 * `LegacySkinLayer.getConfig` 会现造官方旧版默认配置，不会是 `null`）时完全复现改动前的默认等宽版式，像素级不变。
 */
function createLayout(
  canvasWidth: number,
  canvasHeight: number,
  perStageColumns: number,
  stageCount: 1 | 2,
  skinManiaConfig: LegacyManiaSkinConfig | null,
  direction: ScrollDirection,
  legacyStage: boolean,
  argon: boolean,
  touchLayout = false,
): Layout {
  const defaultColumnWidths = (): number[] => new Array(perStageColumns).fill(LOGICAL_COLUMN_WIDTH) as number[]
  // 20j：内置外观（Argon）的列宽 60（特殊列 120）与列距（左右各 1）取 `argonStage.ts`（官方 `ManiaArgonSkinTransformer.cs:142-155`）。
  const argonGeometry = argon ? argonStageGeometry({ columns: perStageColumns, direction }) : null
  let stage0Widths = argonGeometry
    ? [...argonGeometry.columnWidths]
    : skinManiaConfig
      ? (sliceStageColumnWidths(skinManiaConfig.columnWidth, 0, perStageColumns) ?? defaultColumnWidths())
      : defaultColumnWidths()
  const stage1Widths = argonGeometry
    ? [...argonGeometry.columnWidths]
    : skinManiaConfig
      ? (sliceStageColumnWidths(skinManiaConfig.columnWidth, 1, perStageColumns) ?? defaultColumnWidths())
      : defaultColumnWidths()
  // 列距（39h 第一阶段）：官方 `ColumnFlow` 两个舞台各自按舞台局部下标查同一份 `ColumnSpacing`，所以两个舞台
  // 用同一份切片规则。没有皮肤时数组为空、全零，宽度与起点与改动前逐字相同。
  const stageMargins: ColumnMarginLogical[] = argonGeometry
    ? stage0Widths.map(() => ({ left: argonGeometry.columnSpacing, right: argonGeometry.columnSpacing }))
    : skinManiaConfig
      ? columnMarginsFromSpacing(skinManiaConfig.columnSpacing, perStageColumns)
      : columnMarginsFromSpacing([], perStageColumns)

  let stage0WidthLogical = stageWidthWithMargins(stage0Widths, stageMargins)
  const stage1WidthLogical = stageWidthWithMargins(stage1Widths, stageMargins)
  // 内容框（`playfieldFit.ts`）：竖屏单舞台照官方用 Maximum（D397），其它情形 Minimum；两支都填满画布（48i）。
  const fit = maniaPlayfieldFit({ canvasWidth, canvasHeight, stageCount, stageWidth: stage0WidthLogical })
  // #159：挂了触屏层的竖屏单舞台，缩放仍按上面官方那一支，列宽改成内容框宽等分，舞台铺满屏宽、与等分的触摸格对齐（`touchLayout.ts` 头注释）。
  const touchWidths = portraitTouchColumnWidths({ touchLayout, canvasWidth, canvasHeight, stageCount, frameWidth: fit.frameWidth, margins: stageMargins })
  if (touchWidths !== null) {
    stage0Widths = touchWidths
    stage0WidthLogical = stageWidthWithMargins(stage0Widths, stageMargins)
  }
  const gameScale = fit.scale
  const gameOffsetX = fit.offsetX
  const gameOffsetY = fit.offsetY
  // 48i：官方 `ManiaPlayfield.cs:63-80` 用一行的 GridContainer 把内容框宽等分成舞台数那么多格，每个 `Stage` 在自己那格里居中
  // （`Stage.cs:70-73`：Anchor = Origin = Centre，宽度自适应）。第 i 个舞台的中心 = (i + 0.5) × 内容框宽 / 舞台数。
  const cellWidthLogical = fit.frameWidth / stageCount
  const stageLeftLogical = (index: 0 | 1, widthLogical: number): number => (index + 0.5) * cellWidthLogical - widthLogical / 2

  const stages: StageBox[] = [
    {
      leftLogical: stageLeftLogical(0, stage0WidthLogical),
      widthLogical: stage0WidthLogical,
      columns: perStageColumns,
      stageIndex: 0,
      columnWidthsLogical: stage0Widths,
      columnMarginsLogical: stageMargins,
    },
  ]
  if (stageCount === 2) {
    stages.push({
      leftLogical: stageLeftLogical(1, stage1WidthLogical),
      widthLogical: stage1WidthLogical,
      columns: perStageColumns,
      stageIndex: 1,
      columnWidthsLogical: stage1Widths,
      columnMarginsLogical: stageMargins,
    })
  }

  // `HitPosition`：官方 `HitPositionPaddedContainer.UpdateHitPosition()` 把它当
  // "距 1024×768 画布底边的距离"（`columns.ts` 同一节头注释）。没有皮肤声明时用改动前的默认值
  // （`STAGE_BOTTOM_MARGIN + HIT_LINE_FROM_BOTTOM`），像素级不变。
  // 内置外观（Argon）：判定线回落官方的 `Stage.HIT_TARGET_POSITION = 110`，距舞台内容框的下沿（舞台上下各留 30）算：768 − 30 − 110 = 628（`argonStage.ts`）。
  // 48i：舞台竖向跟着内容框走（内容框高 = 画布高 / 缩放，比 4:3 高的画布上大于 768），上下内边距与判定线位置不变。
  const frameHeight = fit.frameHeight
  const band: StageBand = argonGeometry
    ? { top: ARGON_STAGE_PADDING, bottom: frameHeight - ARGON_STAGE_PADDING }
    : legacyStage
      ? { top: LEGACY_STAGE_PADDING.top, bottom: frameHeight - LEGACY_STAGE_PADDING.bottom }
      : { top: STAGE_TOP_MARGIN, bottom: frameHeight - STAGE_BOTTOM_MARGIN }
  const hitPositionLogical = argonGeometry ? ARGON_HIT_POSITION : (skinManiaConfig?.hitPosition ?? STAGE_BOTTOM_MARGIN + HIT_LINE_FROM_BOTTOM)
  const downHitLineYLogical = argonGeometry ? band.bottom - hitPositionLogical : frameHeight - hitPositionLogical
  const scrollLengthLogical = downHitLineYLogical - band.top
  // 20b：Up 时判定线取 Down 的镜像（官方 `HitPositionPaddedContainer.cs:39-41` 把 Padding 从 Bottom 换成 Top），滚动长度两个方向相同。
  const hitLineYLogical = hitLineYFor(direction, downHitLineYLogical, band)

  // 39d 修复轮 2：官方 `WidthForNoteHeightScale` 的真实回落链在 `LegacySkin.cs:147-150`
  // （`GetConfig` 对这个 lookup 的分支）——`width = existing.WidthForNoteHeightScale; if (width <= 0)
  // width = existing.MinimumColumnWidth;`——只要皮肤配置存在（即已导入皮肤，`skinManiaConfig`
  // 非 null），这个查询就永远不会是"未声明"，没声明时回落的是全体列宽的最小值
  // （`MinimumColumnWidth => ColumnWidth.Min()`），不是当前这一列自己的列宽。`LegacyNotePiece.cs`
  // 的 `?? DrawWidth` 只在完全没有导入皮肤（`skin.GetConfig` 返回 null，对应本仓 `skinManiaConfig
  // === null`）时才触发，这正是本仓自己的默认几何分支（`getSkinTextureScale===undefined`），跟本
  // 字段互不相交。等宽列夹具下 `minimumColumnWidth === columnWidthLogical` 数值上不可区分，
  // 但公式必须钉在官方这条链上，不能靠巧合的数值相等偷懒。
  const noteHeightScaleOverrideLogical = skinManiaConfig
    ? skinManiaConfig.widthForNoteHeightScale > 0
      ? skinManiaConfig.widthForNoteHeightScale
      : skinManiaConfig.minimumColumnWidth
    : null

  return {
    gameScale,
    gameOffsetX,
    gameOffsetY,
    frameWidth: fit.frameWidth,
    frameHeight,
    argon: argonGeometry !== null,
    stages,
    direction,
    hitLineYLogical,
    hitPositionLogical,
    scrollLengthLogical,
    stageTopLogical: band.top,
    stageBottomLogical: band.bottom,
    scrollSign: direction === 'down' ? 1 : -1,
    noteHeightScaleOverrideLogical,
  }
}

/**
 * 竖直缩放的符号。`imported`：这一部件画的是导入皮肤的贴图（`paintColumnTexture` 返回了缩放）。
 * 导入的旧版贴图按官方的部件规则（`scrollDirection.ts` 的 `legacyVerticalScaleSign`：音符 `LegacyNotePiece.cs:68-78`、
 * 长条尾 `LegacyHoldNoteTailPiece.cs:47-53`、长条身 `LegacyBodyPiece.cs:189-216`）；内置图没有官方对应物（Argon 的内置外观归 20j），整体镜像。
 */
function verticalSignFor(part: LegacyFlipPart, imported: boolean, direction: ScrollDirection): 1 | -1 {
  if (imported) return legacyVerticalScaleSign(part, direction)
  return direction === 'up' && part !== 'holdBody' ? -1 : 1
}

/** 相对位置（`ScrollPositioner.positionAt` 的返回，> 0 = 还没到判定线）→ 逻辑 y。Down 与改动前 `hitLineY − relative × L` 逐值相同；Up 镜像。 */
function scrollYLogical(layout: Layout, relative: number): number {
  return layout.hitLineYLogical - layout.scrollSign * relative * layout.scrollLengthLogical
}

function toCanvas(layout: Layout, xLogical: number, yLogical: number): { x: number; y: number } {
  return { x: layout.gameOffsetX + xLogical * layout.gameScale, y: layout.gameOffsetY + yLogical * layout.gameScale }
}

interface TapVisual {
  readonly sprite: Sprite
  /** 内置外观（Argon）的音符帽（底边白条与图标）：与 `sprite` 同一变换、同尺寸的另一张白图，tint = 节拍色；导入皮肤的路径上藏着。 */
  readonly cap: Sprite
  /** 最近一帧写下的节拍色（时值着色关时恒白；读数钩子读它）。 */
  beatTint: number
}
/**
 * 长条按住高光的状态（20b，Argon 形状：`ArgonHoldNoteHittingLayer.cs:20-55`，公式在 `argonHoldHighlight.ts`）。
 * 官方 `IsHitting` 的变化沿由每帧读 `isHolding` 推出：按下沿记下游玩时刻与当时的层 alpha（新建的层为 0），松手沿记下松手时刻与当时的层 alpha。
 */
interface HoldHighlightState {
  /** 当前这段按住的开始时刻；还没按过为 `null`。 */
  pressTime: number | null
  pressAlpha: number
  /** 松手时刻；仍按住或没按过为 `null`。 */
  releaseTime: number | null
  releaseAlpha: number
  /** 最近一帧算出的层 alpha（不含颜色的 0.3 系数）。 */
  alpha: number
  /** 最近一帧写在精灵上的 tint 与 alpha（读数钩子用）。 */
  tint: number
}
interface HoldVisual {
  readonly container: Container
  readonly head: Sprite
  readonly body: Sprite
  readonly tail: Sprite
  /** 内置路径按住时盖在长条身上的高光：白色纹理，Additive，颜色 = 列槽位色 `Lighten(0.2)`，不透明度 = 0.3 × 层 alpha。 */
  readonly highlight: Sprite
  readonly hl: HoldHighlightState
  /** 内置外观（Argon）：头的帽（底边白条与圆头横条）和尾的按住高光（`ArgonHoldNoteTailPiece` 里的 hittingLayer，与身体的高光同相位）。导入皮肤的路径上藏着。 */
  readonly headCap: Sprite
  readonly tailLight: Sprite
  /** 最近一帧写下的头、尾的节拍色（读数钩子读它）。 */
  headBeatTint: number
  tailBeatTint: number
}

function resetHoldHighlight(hl: HoldHighlightState): void {
  hl.pressTime = null
  hl.pressAlpha = 0
  hl.releaseTime = null
  hl.releaseAlpha = 0
  hl.alpha = 0
  hl.tint = 0xffffff
}

/** 0xRRGGBB → [0,1] 三元组，再 Lighten(0.2) 回 0xRRGGBB（Color4Extensions.cs:106、:120-126；通道四舍五入到 8 位）。 */
function lightenedTint(rgb: number): number {
  const lit = lightenAccent([((rgb >> 16) & 255) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255])
  return (Math.round(lit[0] * 255) << 16) | (Math.round(lit[1] * 255) << 8) | Math.round(lit[2] * 255)
}
interface BarLineVisual {
  readonly sprite: Sprite
  /** 21e 1b-B2：这个精灵当前分配给的小节线（`barLines` 的下标）与舞台。分配时写；回池不清，`assignedBarLines` 的键由它们算出。 */
  lineIndex: number
  stageIndex: number
  /** 39k B2：这个精灵现在是不是白色纹理的外观（旧版：皮肤的颜色与高度；内置：官方默认小节线）；与本帧的外观不同时重设贴图与高度。 */
  legacyLook: boolean
  /** 内置外观（D408）：大节线两端的锚条（精灵的子件，加色混合的横向渐变）；第一次画内置外观的大节线时才建。小节线与别的外观藏着。 */
  leftAnchor: Sprite | null
  rightAnchor: Sprite | null
}

/** 21e 1b-B2：套过掉落的物件的枢轴与复原用的数。`frozenX/Y` 是套用那一帧绘制出的底边中点（画布像素），之后不变（官方 `originalPosition`，`FailAnimationContainer.cs:209`）。
 *  `x/y` 是这一帧不失败时的枢轴，`baseScaleX/Y` 是套用那一帧的基础缩放（宽高换算出来的），`parts` 只给长条：头、身、尾在套用那一帧的位置与缩放。 */
interface FailDropPivot {
  readonly kind: 'note' | 'hold' | 'barLine'
  /** 套过掉落时的显示对象（精灵，或长条容器）；同一个键换了对象（池里回收的另一件）时重新冻结。 */
  target: Sprite | Container
  frozenX: number
  frozenY: number
  /** 精灵中心到枢轴边的竖向距离（画布像素，套用那一帧冻结）：Down 是 +半高（底边），Up 是 −半高（顶边，D396）；长条为 0。 */
  edgeOffsetY: number
  baseScaleX: number
  baseScaleY: number
  parts: FailHoldParts | null
  x: number
  y: number
}

interface FailHoldPart {
  readonly x: number
  readonly y: number
  readonly scaleX: number
  readonly scaleY: number
}

interface FailHoldParts {
  readonly head: FailHoldPart
  readonly body: FailHoldPart
  readonly tail: FailHoldPart
  readonly headCap: FailHoldPart
  readonly highlight: FailHoldPart
  readonly tailLight: FailHoldPart
}

/** 小节线在失败掉落里的键（`FailDropBook` 与快照读数用）：`barLine:<行下标>:<舞台>`。 */
function barLineFailKey(line: number, stage: number): string {
  return `barLine:${line}:${stage}`
}

function snapshotPart(sprite: Sprite): FailHoldPart {
  return { x: sprite.position.x, y: sprite.position.y, scaleX: sprite.scale.x, scaleY: sprite.scale.y }
}

function restorePart(sprite: Sprite, part: FailHoldPart): void {
  sprite.position.set(part.x, part.y)
  sprite.scale.set(part.scaleX, part.scaleY)
}

// ---------------------------------------------------------------------------
// 判定字（20h 段 3）。公式、时长与缓动在 `judgementDisplay.ts`（纯函数，逐条注官方 file:line）；这里只管 Pixi 对象与写入。
// 层级（票面「订正（20j 第一阶段审查）」）：判定层在音符与遮罩（cover）之上、FL 之下；20j 段 B 的 Argon 键区与爆点、39k 的旧版爆点
// 要插在判定层之上（见构造函数里建层的注释）。
// 失败演出（21e）：判定层不进 `notesLayer`，不进 `failPivots`，失败时不掉落、不淡出。
// ---------------------------------------------------------------------------

/** Argon 文字的字号（逻辑单位，`ArgonJudgementPiece.cs:69` 的 `size: 28`）。旧版缺图时的自绘文字沿用它（本仓选择，段 4 视觉循环复核）。 */
const JUDGEMENT_FONT_LOGICAL = 28
/** Argon 文字的字距（逻辑单位，`ArgonJudgementPiece.cs:66` 的 `Spacing = new Vector2(10, 0)`）。 */
const JUDGEMENT_SPACING_LOGICAL = 10
/** 旧版 Miss 的随机转角区间（度，`LegacyManiaJudgementPiece.cs:86` 的 `RNG.NextSingle(-5.73f, 5.73f)`）。 */
const LEGACY_MISS_ROTATION_HALF_DEG = 5.73


/** 旧版判定贴图的 `skin.ini` 键与官方默认文件名（`ManiaLegacySkinTransformer.cs:31-55` 的两张表；Miss 是 `mania-hit0`）。 */
function legacyHitOf(result: HitResult): { readonly key: LegacyHitKey; readonly fileName: string } {
  switch (result) {
    case HitResult.Perfect:
      return { key: 'Hit300g', fileName: 'mania-hit300g' }
    case HitResult.Great:
      return { key: 'Hit300', fileName: 'mania-hit300' }
    case HitResult.Good:
      return { key: 'Hit200', fileName: 'mania-hit200' }
    case HitResult.Ok:
      return { key: 'Hit100', fileName: 'mania-hit100' }
    case HitResult.Meh:
      return { key: 'Hit50', fileName: 'mania-hit50' }
    default:
      return { key: 'Hit0', fileName: 'mania-hit0' }
  }
}

const JUDGEMENT_RESULTS: readonly HitResult[] = [HitResult.Perfect, HitResult.Great, HitResult.Good, HitResult.Ok, HitResult.Meh, HitResult.Miss]

/** 一个判定字的视觉（池化，每舞台一组池）：件（位置、件 scale、件 alpha、旋转）→ 子件（文字或旧版帧图，子件 scale）；Argon 的环挂在件上，盖在子件之上。 */
interface JudgementVisual {
  readonly piece: Container
  readonly holder: Container
  readonly text: Text
  readonly sprite: Sprite
  /** 173：环画成带抗锯齿的图元（`engine/smoothShapesView.ts`；官方 RingPiece 是 Masking 的圆，遮罩着色器抹边）。 */
  readonly rings: SmoothShapes[]
  stage: number
  entry: JudgementStackEntry | null
  result: HitResult
  family: JudgementFamily
  processedMs: number
  tint: number
  missRotationDeg: number
  ringSpecs: readonly JudgementRing[]
  ringsActive: number
  frames: readonly Texture[]
  frameScale: number
  shownFrame: number
  /** 上一次按 gameScale 写进 Pixi 的样式/尺寸（NaN = 还没写过）。 */
  appliedScale: number
  /** 本视觉的当前帧（每帧由 `judgementFrameInto` 原地写入，不分配；每个视觉持有一个）。 */
  readonly frame: JudgementFrameOut
}

/** 读数钩子 `window.__owManiaJudgements` 的一条（段 4 的 E2E 读它）；每舞台所有可见的判定件各一条。数值取渲染器实际写进 Pixi 的值：位置是画布像素，旋转另给弧度与度数。 */
export interface ManiaJudgementReading {
  readonly stage: number
  readonly result: HitResult
  readonly text: string
  readonly family: JudgementFamily
  readonly artwork: 'text' | 'frames'
  /** 旧版帧图的当前帧下标（文字时为 -1）。 */
  readonly frame: number
  readonly visible: boolean
  readonly x: number
  readonly y: number
  /** 件的 scale（Argon Miss 从 1.6 缩到 1）。 */
  readonly scale: number
  /** 子件的 scale（Argon 文字 1 → 1.4；旧版动画）。 */
  readonly childScale: number
  readonly alpha: number
  readonly rotationRad: number
  readonly rotationDeg: number
  readonly tint: number
  readonly ageMs: number
  readonly lifetimeMs: number
  readonly rings: ReadonlyArray<{ readonly x: number; readonly y: number; readonly alpha: number }>
}

/** 内置外观音符帽 / 长条头帽的读数（48i (a)）：`flipX` = 帽的 x 缩放与底下那张音符身反号；矩形是帽精灵的世界包围盒（画布像素）。 */
export interface ManiaCapReading {
  readonly flipX: boolean
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  /** 帽精灵写进 Pixi 的不透明度（77：与音符身 / 头身同值）。 */
  readonly alpha: number
}

function capReading(cap: Sprite, body: Sprite): ManiaCapReading {
  const b = cap.getBounds()
  return { flipX: Math.sign(cap.scale.x) !== Math.sign(body.scale.x), left: b.minX, top: b.minY, right: b.maxX, bottom: b.maxY, alpha: cap.alpha }
}

/** 测试钩子 `window.__owManiaScroll` 的读数（20b）：渲染器此刻用的滚动速度、方向、时值染色、时间跨度与写进 Pixi 的位置、符号、颜色。全部是实际写进 Pixi 的值。 */
export interface ManiaScrollReading {
  readonly speed: number
  readonly direction: ScrollDirection
  readonly timingColouring: boolean
  /** 最近一帧渲染的游玩时刻（毫秒）：读数里的时间都对着它，不是读数那一刻的时钟。 */
  readonly trackTimeMs: number
  /** 写给定位器的时间跨度（毫秒），即官方 `TimeRange` 的当前值。 */
  readonly timeRangeMs: number
  /** 判定线的画布 y（像素）：键条的锚点 y。 */
  readonly hitLineY: number
  /** 每列键条：锚点 y 与竖直缩放的符号（−1 = 翻转）。 */
  readonly keyStrips: ReadonlyArray<{ readonly y: number; readonly scaleSign: 1 | -1; readonly visible: boolean }>
  /** 当前在场的小节线：画布 y。 */
  readonly barLines: ReadonlyArray<{
    readonly line: number
    readonly stage: number
    readonly y: number
    /** 精灵的不透明度（含 150 ms 淡出，D409）、画布像素高度与颜色。 */
    readonly alpha: number
    readonly height: number
    readonly tint: number
    /** 大节线两端的锚条（内置外观）：画出来时的有效不透明度（含主线的）与画布像素宽；没有时 `visible` 为 false。 */
    readonly anchors: { readonly visible: boolean; readonly alpha: number; readonly width: number }
  }>
  /**
   * `y`：内置外观是音符的底边（上行是顶边，即时刻所在的那条边），导入皮肤的路径是音符中心。
   * `tint`：时值着色的节拍色（关时恒白；内置外观是帽的颜色，整个音符都乘它），`bodyTint`：内置外观音符身的颜色（槽位色 × 1.1 再乘节拍色）；导入皮肤的路径两者同值。
   */
  readonly taps: ReadonlyArray<{
    readonly index: number
    readonly y: number
    readonly scaleSign: 1 | -1
    readonly tint: number
    readonly bodyTint: number
    /** 精灵中心 x、显示宽高（画布像素）。 */
    readonly x: number
    readonly width: number
    readonly height: number
    /** 77：精灵写进 Pixi 的不透明度（判定之后的淡出，`maniaHitState.ts`）。 */
    readonly alpha: number
    /** 内置外观的帽（48i (a)）：x 缩放是否与音符身反号，与它占的矩形（画布像素，精灵的世界包围盒）；导入皮肤的路径没有帽，为 `null`。 */
    readonly cap: ManiaCapReading | null
  }>
  readonly holds: ReadonlyArray<{
    readonly index: number
    /** 头件中心 x、宽、头与尾的显示高（画布像素）。 */
    readonly x: number
    readonly width: number
    readonly headHeight: number
    readonly tailHeight: number
    /** 头、尾的锚点 y（画布像素）与各自的竖直缩放符号、颜色。 */
    readonly headY: number
    readonly tailY: number
    readonly headScaleSign: 1 | -1
    readonly tailScaleSign: 1 | -1
    readonly headTint: number
    readonly tailTint: number
    /** 内置外观：头身、尾的精灵颜色（槽位色经 Lighten / 原色，再乘各自的节拍色）；导入皮肤的路径与 `headTint` / `tailTint` 同值。 */
    readonly headBodyTint: number
    readonly tailBodyTint: number
    /** 48h：渲染器这一帧钉住 / 放开长条头所依据的状态——头是否已命中，与开始之后第一次结束按住的时刻（`ManiaHoldState.droppedHoldAtMs`，没有为 `null`）。 */
    readonly headHit: boolean
    /** 内置外观的头帽（同 `taps[].cap`，相对头身）；导入皮肤的路径为 `null`。 */
    readonly headCap: ManiaCapReading | null
    readonly droppedAtMs: number | null
    /** 长条身：顶边 y、高度（画布像素）、竖直缩放符号、颜色。 */
    readonly bodyTopY: number
    readonly bodyHeight: number
    readonly bodyScaleSign: 1 | -1
    readonly bodyTint: number
    /** 77：头、身、尾精灵写进 Pixi 的不透明度（判定之后整条一起淡出，`maniaHitState.ts`；三者同值）。 */
    readonly headAlpha: number
    readonly bodyAlpha: number
    readonly tailAlpha: number
    /** 按住高光：写在精灵上的不透明度（= 0.3 × 层 alpha × 长条自己的不透明度）、颜色、可见性。 */
    readonly highlight: {
      readonly alpha: number
      readonly layerAlpha: number
      readonly tint: number
      readonly visible: boolean
      /** 当前这段按住的开始时刻与松手时刻（游玩时刻，毫秒）；没按过 / 仍按住时为 `null`。 */
      readonly pressTime: number | null
      readonly releaseTime: number | null
    }
  }>
}

/**
 * 测试钩子 `window.__owManiaArgon` 的读数（20j 段 B）：内置外观（Argon）的几何与各部件写进 Pixi 的状态（画布像素；全部是渲染器实际写进 Pixi 的值，不是另算的）。
 * 不是 Argon 路径（导入了皮肤）时 `active` 为 false，其余字段仍是当前布局的值。
 */
export interface ManiaArgonReading {
  readonly active: boolean
  /** 舞台内容框的上、下沿（官方 `Stage` 的 Padding 之内，上下各留 30）、判定线与滚动长度（判定线到内容框另一边）。 */
  readonly stageTopY: number
  readonly stageBottomY: number
  readonly hitLineY: number
  readonly scrollLength: number
  /** 物件的竖直裁切（画布像素，读自挂在音符内容层上的真实遮罩矩形）与小节线层的裁切；不是 Argon 路径时为 `null`。 */
  readonly noteClip: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null
  readonly barClip: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null
  /** 层序（舞台子节点的标签，自下而上）；供层序断言用。 */
  readonly layers: readonly string[]
  /** 舞台部件（列背景、判定条、键区、爆点）写进 Pixi 的状态；不是 Argon 路径时为 `null`。 */
  readonly stage: ArgonStageReading | null
}

/**
 * 测试钩子 `window.__owManiaLegacy` 的读数（39k）：旧版舞台组件的来源与门，以及各组件写进 Pixi 的状态（画布像素；全部是渲染器实际写进 Pixi 的值，不是另算的）。
 * 组件的读数随 B 段逐步加进来。
 */
export interface ManiaLegacyReading {
  /** 旧版组件的来源（用户 `.osk`、谱面、内置，见 `maniaLegacySource.ts`）。 */
  readonly source: 'user' | 'beatmap' | 'builtin'
  /** 整套旧版舞台组件是否启用（官方的门 `isLegacySkin && hasKeyTexture`）。 */
  readonly components: boolean
  /** 渲染器此刻用的旧版 `Version`；没有答案为 `null`。 */
  readonly version: number | null
  /** 物件的竖直裁切（D412，画布像素，读自挂在音符内容层上的真实遮罩矩形）；没有旧版组件时为 `null`。 */
  readonly noteClip: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null
  /** 旧版舞台组件（舞台边、判定线、舞台前景、列光、键位区、打击光、长条光）写进 Pixi 的状态；没有旧版组件时为 `null`。 */
  readonly stage: LegacyStageReading | null
  /**
   * 键位区（`LegacyKeyArea`）：每列一张键图的画布状态，以及它们相对音符层的层序（读自子节点的真实顺序）。没有旧版组件时为 `null`。
   * `x` 是列中心，`y` 是锚点（图的下缘；上行时图翻转、锚点在图的上缘位置）；宽高为正数。
   */
  readonly keyArea: {
    readonly layer: 'above' | 'under'
    readonly strips: ReadonlyArray<{
      readonly column: number
      readonly visible: boolean
      readonly x: number
      readonly y: number
      readonly anchorY: number
      readonly width: number
      readonly height: number
      readonly scaleSign: 1 | -1
    }>
  } | null
}

export class ManiaPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  /** 22h-2：所有音符（tap、hold）挂在这一层；HD / FI / CO 的遮罩只作用在它上面（官方遮罩只包每列的 HitObjectContainer，
   *  `ManiaModWithPlayfieldCover.cs:35-46`）。小节线、key strip、判定线留在它外面；FL 层是它的兄弟、在其上（裁定第 8 条）。 */
  private readonly notesLayer: Container
  /** 39k B2（D412）：音符的真正父层（在 `notesLayer` 里面）。旧版组件启用时它挂一张矩形遮罩把物件裁到舞台的竖直范围；
   *  遮罩不放在 `notesLayer` 上，因为那里已经是 HD / CO 的覆盖遮罩（一个容器只有一张遮罩）。 */
  private readonly notesContent: Container
  private noteClip: Graphics | null = null
  /** 小节线的层（在音符层之下、判定条之下）：内置外观时挂一张竖直遮罩（`barClip`），物件和音符一样从舞台内容框的上沿滑入。 */
  private readonly barLineLayer: Container
  private barClip: Graphics | null = null
  /** 20j 段 B：内置外观（Argon）的舞台部件、纹理与配色。纹理按需烘焙，渲染器销毁时一并销毁。 */
  private readonly argonStage: ManiaArgonStage
  private readonly argonTextures = new ArgonTextures()
  private argonPalette: ArgonPalette = DEFAULT_ARGON_PALETTE
  private argonFrame: ArgonStageFrame | null = null
  /** 39k B1：旧版舞台组件（见 `ManiaLegacyStage.ts`）；没有旧版组件时整套藏起来。 */
  private readonly legacyStage: ManiaLegacyStage
  private legacyFrame: LegacyStageFrame | null = null
  /** 墙钟（毫秒）：列光与键位区的时钟（官方挂游戏全局时钟，不随暂停与变速）。单测用 `setWallClockSource` 换成可控的。 */
  private wallClock: () => number = () => performance.now()
  private layout: Layout
  /** #159：游玩屏挂了触屏层（竖屏单舞台时列宽改成铺满屏宽，见 `touchLayout.ts`）。缺省关：桌面版式不变。 */
  private touchLayout = false

  private readonly tapPool: TapVisual[] = []
  private readonly assignedTaps = new Map<number, TapVisual>() // object.index -> visual
  private readonly holdPool: HoldVisual[] = []
  private readonly assignedHolds = new Map<number, HoldVisual>()
  private readonly barLinePool: BarLineVisual[] = []
  /** 21e 1b-B2：小节线按（行下标 × 2 + 舞台）稳定分配，失败掉落的枢轴要跨帧认得住同一条线。 */
  private readonly assignedBarLines = new Map<number, BarLineVisual>()
  private readonly stillBarLineKeys = new Set<number>()
  private readonly keyStrips: Sprite[] = []
  /** 键图当前挂在哪一层：音符之上（旧版键位区的缺省）还是音符之下（`KeysUnderNotes`，以及内置键条）。 */
  private keyStripLayer: 'above' | 'under' = 'under'
  /** 舞台前景层：旧版键位区在音符之上时挂在它的正前面（官方键位区在列里，舞台前景在列之上）。 */
  private readonly foregroundLayer: Container

  /** 39h 第一阶段：逐列贴图的挑选结果，按 `[全局列][元素序号]` 数组缓存（39h 修复轮 1 R3：不再拼字符串当键）。皮肤切换
   *  （`skinTextureGeneration`）、皮肤配置对象本身或舞台拆分变化时整张表作废。 */
  private columnPlanGeneration = -1
  private columnPlanConfig: LegacyManiaSkinConfig | null = null
  private columnPlanPerStage = -1
  private readonly columnPlan: (ManiaColumnPick | undefined)[][] = []
  /** 列背景图层（官方 `LegacyStageBackground` 的 `ColumnBackground`）：每列一个 `Graphics`，画在音符与按键之下。 */
  private readonly columnLayer: Container
  private readonly columnGraphics: Graphics[] = []
  /** 每列上一次画进 `Graphics` 的数值（`PAINT` 下标），与本帧算出的值逐个比，不同才重画（不拼字符串）。 */
  private paintDrawn = new Float64Array(0)
  private readonly paintScratch = new Float64Array(PAINT_FIELDS)
  private readonly columnReadings: ColumnReadingRecord[] = []
  /** 本帧有效的列数（键位数）；`columnReadings` 可能比它长（键位数缩减后保留记录，不再读它们）。 */
  private activeColumns = 0
  private lastPerStageColumns = 4

  private scrollPositioner: ScrollPositioner | null = null
  private barLines: readonly BarLine[] = []
  private lastBeatmap: unknown = null
  private lastConstantSpeed = false

  /** D208：每帧复用的集合（`.clear()`），不再每帧 `new Set`。 */
  private readonly stillTaps = new Set<number>()
  private readonly stillHolds = new Set<number>()
  /** 25e：每一列按下那一刻的游玩时间（`onRulesetInput` 写）；`null` = 抬起。键位区的按下态由它来，不再看长条是否按住。 */
  private readonly pressedSinceMs: (number | null)[] = []

  /** 22h-2：可见性配置（HD / FI / CO / FL）；没有可见性类 mod 时是 `NO_VISIBILITY`，渲染行为与 22h-2 之前逐字一致。 */
  private readonly visibility: VisibilityConfig
  private readonly cover: CoverMask | null
  private readonly flField: FlashlightField | null
  private readonly flDriver: FlashlightSizeDriver | null
  private lastRuleset: ManiaRuleset | null = null
  private lastTrackTimeMs = 0
  private readonly removeVisibilityHook: () => void
  /** 21e 1b-B2：失败掉落的状态簿（起点、终态、每个顶层物件的 θ 与起点）。见 `shared/failDrop.ts`。 */
  private readonly failBook = new FailDropBook()
  /** 21e 1b-B2：套过掉落的物件的枢轴与复原数，键同 `failBook`（`note:<序号>`、`hold:<序号>`、`barLine:<行下标>:<舞台>`）。 */
  private readonly failPivots = new Map<string, FailDropPivot>()
  private readonly removeFailDropHook: () => void
  /** 20h 段 3：判定层，每个舞台一个（`label` 写清）。判定字的视觉按舞台各一组池；`judgementShown` 是每舞台当前持有的那一个。 */
  private readonly judgementLayers: Container[]
  private readonly judgementPools: JudgementVisual[][] = [[], []]
  private readonly judgementShown: Array<JudgementVisual | null> = [null, null]
  /** 每舞台所有还没回池的判定件（含正在淡出的）。读数钩子从这里列出可见的，所以旧件没释放、叠在一起时它看得见（段 4 修复轮 F2）。 */
  private readonly judgementLive: JudgementVisual[][] = [[], []]
  /** 每帧派生的暂存（每舞台一条），不分配。 */
  private readonly judgementPick: Array<JudgementStackEntry | null> = [null, null]
  /** 环的角度/距离与旧版 Miss 转角的随机源（裁定 9）。生产用 `Math.random`；单测用 `setJudgementRandomSource` 给固定序列。 */
  private judgementRandom: () => number = Math.random
  /** 判定字的令牌色（裁定 1），`create()` 读一次；读法与 osu、taiko 共用 `shared/judgementTints.ts`（51 R1 / T2-25）。 */
  private judgementTint: JudgementTint = WHITE_JUDGEMENT_TINT
  /** 上一次为它催过判定贴图解码的导入皮肤配置（同一份配置只催一次）。 */
  private judgementFramesFor: LegacyManiaSkinConfig | null = null
  /** 20b：三项 mania 设置的当前值（构造时从设置读一次，之后由下面的订阅更新；`dispose()` 取消订阅）。判定字的方向读 `scrollDirection`，不另存一份（D410）。 */
  private scrollSpeed: number = getSetting(SETTINGS_SCHEMA.maniaScrollSpeed)
  private scrollDirection: ScrollDirection = getSetting(SETTINGS_SCHEMA.maniaScrollDirection)
  private timingColouring: boolean = getSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring)
  private readonly unsubscribeSettings: Array<() => void> = []
  /** 最近一次写给定位器的时间跨度（毫秒），读数钩子读它。 */
  private timeRangeMs = 0
  /** 件中心 y 的参数：每帧原地写它再交给 `judgementCentreY`（不分配；与 `judgementPick`、`judgementFrameInto` 的 out 同理）。 */
  private readonly judgementCentreArgs: { direction: ScrollDirection; family: JudgementFamily; hitLineY: number; scorePosition: number; frameHeight: number; hitPosition: number } = {
    direction: 'down',
    family: 'argon',
    hitLineY: 0,
    scorePosition: 0,
    frameHeight: 768,
    hitPosition: 0,
  }

  private constructor(stage: Container, initialWidth: number, initialHeight: number, visibility: VisibilityConfig = NO_VISIBILITY) {
    this.stage = stage
    this.visibility = visibility
    // 39k B1：旧版舞台组件的层，按官方的层序夹在已有的层之间（见 `ManiaLegacyStage.ts` 文件头）。舞台边在列背景之下，判定线与列光在列背景之上、音符之下。
    const legacyLayer = (label: string): Container => {
      const layer = new Container()
      layer.label = label
      return layer
    }
    const edgesLayer = legacyLayer('mania-stage-edges')
    this.stage.addChild(edgesLayer)
    this.columnLayer = new Container()
    this.columnLayer.label = 'mania-column-backgrounds'
    this.stage.addChild(this.columnLayer)
    // 20j 段 B：内置外观（Argon）的层。官方顺序（`Stage.cs:79-130`、`Column.cs:91-101`、`ColumnHitObjectArea.cs:31-35`）：列背景 → 小节线 → 判定条 → 音符 → 判定字 → 键区 → 爆点；
    // 导入皮肤的路径这几层藏着、是空的，旧版的层序不变（旧版的键图在小节线之下，所以 `placeKeyStrip` 以小节线层为界）。
    const argonColumnsLayer = legacyLayer('mania-argon-columns')
    this.stage.addChild(argonColumnsLayer)
    const hitTargetLayer = legacyLayer('mania-hit-target')
    const lightsLayer = legacyLayer('mania-column-lights')
    this.stage.addChild(hitTargetLayer, lightsLayer)
    this.barLineLayer = legacyLayer('mania-bar-lines')
    const argonHitTargetLayer = legacyLayer('mania-argon-hit-target')
    this.stage.addChild(this.barLineLayer, argonHitTargetLayer)
    this.notesLayer = new Container()
    this.notesLayer.label = 'mania-notes'
    this.stage.addChild(this.notesLayer)
    this.notesContent = new Container()
    this.notesContent.label = 'mania-notes-content'
    this.notesLayer.addChild(this.notesContent)
    // HD、FI、CO 三者共用同一张遮罩（互斥，同一时刻至多一个；见 `visibility.ts` 的 `buildVisibilityConfig`）。
    this.cover = visibility.hidden || visibility.cover ? new CoverMask(this.notesLayer, this.stage) : null
    // 20h 段 3：判定层，每个舞台一个（label 写清）。层序：音符 → 遮罩（cover）→ 判定层 → FL（下面的 flField 在它之上建）。
    // 20j 段 B 的 Argon 键区与爆点要插在判定层之上（官方 ArgonKeyArea 代理进 column.TopLevelContainer，Stage.cs:123-131）；
    // 那之前 Argon 键区还在音符层之下（keyStrips 用 addChildAt 放在 notesLayer 前面），段 B 挪上来时照这里的层序。
    // 39k 的旧版爆点同样要插在判定层之上（旧版键区留在判定层之下：LegacyKeyArea 代理进 Column.UnderlayElements，LegacyKeyArea.cs:73）。
    const foregroundLayer = legacyLayer('mania-stage-foreground')
    this.foregroundLayer = foregroundLayer
    this.stage.addChild(foregroundLayer)
    this.judgementLayers = [0, 1].map((stage) => {
      const layer = new Container()
      layer.label = `mania-judgements-stage-${stage}`
      this.stage.addChild(layer)
      return layer
    })
    const argonKeysLayer = legacyLayer('mania-argon-keys')
    const explosionsLayer = legacyLayer('mania-explosions')
    const argonExplosionsLayer = legacyLayer('mania-argon-explosions')
    this.stage.addChild(argonKeysLayer, explosionsLayer, argonExplosionsLayer)
    this.legacyStage = new ManiaLegacyStage({ edges: edgesLayer, hitTarget: hitTargetLayer, lights: lightsLayer, foreground: foregroundLayer, explosions: explosionsLayer })
    this.argonStage = new ManiaArgonStage({ columns: argonColumnsLayer, hitTarget: argonHitTargetLayer, keys: argonKeysLayer, explosions: argonExplosionsLayer }, this.argonTextures, this.argonPalette)
    const fl = visibility.flashlight
    if (fl) {
      this.flField = new FlashlightField(this.stage, flashlightShapeOf('mania'), flashlightSmoothness('mania'), initialWidth, initialHeight)
      this.flDriver = new FlashlightSizeDriver('mania', fl)
    } else {
      this.flField = null
      this.flDriver = null
    }
    this.unsubscribeSettings.push(
      subscribeSetting(SETTINGS_SCHEMA.maniaScrollSpeed, (value) => {
        this.scrollSpeed = value
      }),
      subscribeSetting(SETTINGS_SCHEMA.maniaScrollDirection, (value) => {
        this.scrollDirection = value
      }),
      subscribeSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring, (value) => {
        this.timingColouring = value
      }),
    )
    this.removeVisibilityHook = __OW_TEST_HOOKS__ ? installVisibilityHook(() => this.visibilitySnapshot()) : () => undefined
    // 21e 1b-B2：失败掉落的测试钩子 `window.__owFailObjects()`，成对的卸载在 `dispose()` 里。
    this.removeFailDropHook = __OW_TEST_HOOKS__ ? installFailDropHook(() => this.failDropSnapshot()) : () => undefined
    // 39h 第一阶段：mania 专用的只读测试钩子，写法照 `CatchPlayfieldRenderer.ts` 的 `__owCatchTrails`：构造时挂，`dispose()` 里删。
    // 返回的是每次调用时现拼的快照（每列的矩形、背景色、贴图名），调用方改它不影响渲染。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(window as unknown as { __owManiaColumns?: () => readonly ManiaColumnReading[] }).__owManiaColumns = () => this.readColumns()
    }
    // 20b：滚动速度、方向、时值染色与长条高光的测试钩子 `window.__owManiaScroll`，写法同上：构造时挂，`dispose()` 里删，每次调用现拼快照。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(window as unknown as { __owManiaScroll?: () => ManiaScrollReading }).__owManiaScroll = () => this.readScroll()
    }
    // 20j：内置外观（Argon）的测试钩子 `window.__owManiaArgon`，写法同上。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(window as unknown as { __owManiaArgon?: () => ManiaArgonReading }).__owManiaArgon = () => this.readArgon()
    }
    // 39k：旧版舞台组件的测试钩子 `window.__owManiaLegacy`，写法同上。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(window as unknown as { __owManiaLegacy?: () => ManiaLegacyReading }).__owManiaLegacy = () => this.readLegacy()
    }
    // 20h 段 3：判定字的测试钩子 `window.__owManiaJudgements`，写法照 `__owManiaColumns`：构造时挂，`dispose()` 里删。每次调用现拼快照。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(window as unknown as { __owManiaJudgements?: () => readonly ManiaJudgementReading[] }).__owManiaJudgements = () => this.readJudgements()
    }
    this.layout = createLayout(initialWidth, initialHeight, 4, 1, null, this.scrollDirection, false, true)
    // 36c 2b：`render()` 每帧用 `layoutCanvasSize` 重建布局，而它的字段初值是 960×540，只有 `resize()` 会更新。
    // 此前新建渲染器之后全靠调用方随后补一次 `resize()`：首局是 `ResizeObserver.observe()` 的首次回调碰巧补上，
    // 重开（`requestRestart`）重建渲染器时没有人补，于是按读码推断重开后的 mania 一直用 960×540 的布局
    // （2b 把 `ResizeObserver` 提前后，连首局也丢了这次补调，回归里 9 条 mania 用例翻红）。
    // 别的三个模式的构造函数拿 `initialWidth/Height` 就是布局尺寸，这里与它们对齐：尺寸来自构造参数，不依赖调用方补调。
    this.rememberCanvasSize(initialWidth, initialHeight)
  }

  static async create(stage: Container, initialWidth: number, initialHeight: number, options?: RendererOptions): Promise<ManiaPlayfieldRenderer> {
    await Promise.all([
      getSkinTexture('mania-note-normal'),
      getSkinTexture('mania-note-head'),
      getSkinTexture('mania-note-body'),
      getSkinTexture('mania-note-tail'),
      getSkinTexture('mania-note-special'),
      getSkinTexture('mania-key'),
      getSkinTexture('mania-key-pressed'),
      getSkinTexture('mania-stage-hint'),
      // 20h 段 3：判定词与其数字是画布文字，栅格化前等字体加载完成（见 design/canvasText.ts，与 taiko 同一句样本）。字重 Regular = 400（订正 1，与 `Text` 的 fontWeight 'normal' 一致）。
      loadCanvasTextFonts('PERFECT GREAT GOOD OK MEH MISS 0123456789', 400),

    ])
    const renderer = new ManiaPlayfieldRenderer(stage, initialWidth, initialHeight, options?.visibility)
    // 裁定 1：判定色在 create() 里从令牌读出（之后的每个判定字只用这份数值）。
    renderer.judgementTint = readJudgementTints()
    // 20j：Argon 的列色槽位同样在 create() 里从令牌读一次。
    renderer.argonPalette = readArgonPalette()
    renderer.argonStage.setPalette(renderer.argonPalette)
    // 350：内置外观的纹理在装配期烘完（放行之前），开局第一帧不再现烘（原先约 16 ms）。导入皮肤时这批纹理不会被用到，
    // 但代价只是装配链上的一次主线程计算，不在帧里；这里不去判断皮肤（皮肤要等谱面的键数才能解析，`create()` 时还没有）。
    renderer.argonTextures.prewarm(ARGON_COLUMN_WIDTHS)
    return renderer
  }

  /** #159：`ModeRenderer.setTouchLayout`。下一次 `render()` 起按新值重建布局。 */
  setTouchLayout(enabled: boolean): void {
    this.touchLayout = enabled
  }

  resize(width: number, height: number): void {
    this.rememberCanvasSize(width, height)
    this.flField?.resize(width, height)
    const ruleset = this.currentRulesetForLayout
    const split = ruleset?.stageSplit
    // 这里也会解析一次皮肤配置（与 `render()` 用同一个 `resolveManiaSkinConfig`）——`split` 在谱面
    // 还没加载时是 `undefined`，这种情况下只能给出不依赖皮肤/键位数的过渡布局（`createLayout` 的
    // `perStageColumns ?? 4`/`stageCount ?? 1` 缺省分支）。`render()` 每帧都会用当时已知的真实
    // `split` 与皮肤重算一次布局，所以这里给出的过渡布局哪怕暂时不准确也不会被用户观察到。
    const skinConfig = split ? this.refreshLegacySource(split.effectiveTotalColumns).config : null
    if (!split) this.legacySource = BUILTIN_LEGACY_SOURCE
    this.currentSkinConfig = skinConfig
    this.layout = createLayout(width, height, split?.perStageColumns ?? 4, split?.stageCount ?? 1, skinConfig, this.scrollDirection, this.legacySource.components, this.legacySource.source === 'builtin', this.touchLayout)
  }

  private currentRulesetForLayout: ManiaRuleset | null = null
  /** 39h 第一阶段：最近一次布局用的皮肤 `[Mania]` 段（`null` = 没有导入皮肤），逐列贴图与列背景色从它取。39k 段 C 起它等于 `legacySource.config`。 */
  private currentSkinConfig: LegacyManiaSkinConfig | null = null
  /** 39k 段 C：旧版组件的来源（见 `refreshLegacySource`）。 */
  private legacySource: ManiaLegacySource = BUILTIN_LEGACY_SOURCE
  private legacySourceGeneration = -1
  private legacySourceKeys = -1

  /** **恒返回 `null`——25c 号票第 2 条收口**：这里曾经是"鼠标点击→猜光标所在列"的降级后备
   *  （25b 号票正文第 5 条），但核实官方 `osu.Game.Rulesets.Mania/UI/ManiaTouchInputArea.cs`
   *  （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/UI/ManiaTouchInputArea.cs` 只读核对）
   *  发现：桌面键鼠玩家在官方实现里完全没有这回事——
   *    1. `ColumnInputReceptor` 只覆写 `OnTouchDown`/`OnTouchUp`（真实触屏事件），不覆写任何鼠标
   *       事件处理函数；`OnKeyDown` 反而是"按了键盘就把这层覆盖藏起来"（`Hide()`）。
   *    2. 这层覆盖本身默认不挂载：`DrawableManiaRuleset.updateMobileLayout()` 只在
   *       `ManiaRulesetSetting.TouchOverlay` 为真时才 `Add(touchInputArea)`，而
   *       `ManiaRulesetConfigManager.InitialiseDefaults()` 把它的默认值设成 `false`
   *       （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Configuration/ManiaRulesetConfigManager.cs`
   *       核对；唯一会把它置真的路径是迁移一个已废弃的 `LandscapeWithOverlay` 布局设置，
   *       不是"检测到桌面平台就打开"）。
   *  本仓不做官方没有的行为：光标停在某一列上按 osu! 键位的 Z/X（`InputCapture.ts` 的降级后备
   *  会对任何模式都产出一次 `'down'`，见该文件头注释）不应该判中 mania 的任何一列，之前的实现会
   *  误判——真实键盘输入走 `modes/mania/input.ts` 的 `attachManiaInput`
   *  （经 `registry.ts` 的 `attachModeSpecificInput` 挂载），才是 mania 唯一的输入源。 */
  toModelInput(_canvasX: number, _canvasY: number, _timeMs: number, _kind: 'down' | 'move' | 'up'): ManiaInputEvent | null {
    return null
  }

  render(modeRuleset: ModeRuleset, trackTimeMs: number): void {
    const ruleset = modeRuleset as ManiaRuleset
    this.currentRulesetForLayout = ruleset
    this.lastRuleset = ruleset
    this.lastTrackTimeMs = trackTimeMs
    const split = ruleset.stageSplit
    // 舞台数/每舞台列数只在谱面切换时变化，但布局重算便宜，直接每帧核对一次，
    // 避免"resize 之后忘了重建" 这类状态陈旧问题（对齐 `OsuPlayfieldRenderer` 每帧读同一份
    // transform 的写法，只是这里的 transform 还依赖谱面本身）。
    const skinConfig = this.refreshLegacySource(split.effectiveTotalColumns).config
    this.currentSkinConfig = skinConfig
    this.layout = createLayout(this.layoutCanvasSize.width, this.layoutCanvasSize.height, split.perStageColumns, split.stageCount, skinConfig, this.scrollDirection, this.legacySource.components, this.legacySource.source === 'builtin', this.touchLayout)

    const beatmap = ruleset.beatmap
    // 20b：时间跨度每帧按设置换算（官方 `DrawableManiaRuleset.updateTimeRange`，每帧 `Update()` 里算一次）：
    // 速度来自设置，倍速取 ruleset 当前生效的速率（官方 `AggregateTempo × AggregateFrequency`），判定线位置取本帧布局的值。
    const timeRange = actualTimeRangeMs({ speed: this.scrollSpeed, rate: ruleset.getGameplayRate(), hitPosition: this.layout.hitPositionLogical })
    this.timeRangeMs = timeRange
    if (beatmap !== this.lastBeatmap || ruleset.constantSpeed !== this.lastConstantSpeed) {
      this.lastBeatmap = beatmap
      this.lastConstantSpeed = ruleset.constantSpeed
      // 22k：Constant Speed 选恒速算法（官方 `ManiaModConstantSpeed.cs:27-31`）；小节线的时刻与算法无关，位置经同一个定位器。
      this.scrollPositioner = beatmap ? createScrollPositioner(beatmap, timeRange, { constant: ruleset.constantSpeed }) : null
      this.barLines = beatmap ? generateBarLines(beatmap) : []
    }
    this.scrollPositioner?.setTimeRange(timeRange)

    this.applyNoteClip()
    this.updateLegacyStage(split.stageCount, split.effectiveTotalColumns, split.perStageColumns)
    this.ensureKeyStrips(split.effectiveTotalColumns, this.legacySource.components && skinConfig !== null && !skinConfig.keysUnderNotes ? 'above' : 'under')
    this.lastPerStageColumns = split.perStageColumns
    this.renderColumnBackgrounds(split.effectiveTotalColumns, split.perStageColumns)
    this.renderBarLines(trackTimeMs, split.perStageColumns, split.stageCount)
    this.renderObjects(ruleset, trackTimeMs, beatmap, split.perStageColumns)
    this.updateLegacyEffects(ruleset, trackTimeMs)
    this.updateArgonStage(ruleset, trackTimeMs, split.effectiveTotalColumns, split.perStageColumns)
    // 20h 段 3：判定字在音符之后派生（每帧从判定栈现取，见 renderJudgements）。
    this.ensureJudgementFrames(skinConfig)
    this.renderJudgements(ruleset, trackTimeMs, split.perStageColumns, split.stageCount)
    this.updateCover(ruleset, trackTimeMs)
    this.updateFlashlight(ruleset, trackTimeMs)
  }

  /**
   * 22h-2：HD / FI / CO 的遮罩，每帧一次（`PlayfieldCoveringWrapper.updateCoverSize`，见 `coverMask.ts`）。
   *  - 目标覆盖量：HD / FI 是 `maniaHdCoverage(combo, 休息)`（`ManiaModHidden.cs:60-65`），CO 是设置值；
   *  - 阻尼后的覆盖量换成占滚动长度的比例：HD / FI 走 `GetHeight` 的换算（`:94-103`，`hitPosition` 取本帧布局的值），CO 恒等；
   *  - 区域是本仓的音符路径 `[舞台上沿, 判定线]`（官方 HitObjectContainer 的对应物，不是像素等价，报告 §3.6）。
   */
  private updateCover(ruleset: ManiaRuleset, trackTimeMs: number): void {
    const cover = this.cover
    if (!cover) return
    const cfg = this.visibility
    const coverCfg = cfg.cover
    let direction: 'along' | 'against'
    let target: number
    if (coverCfg) {
      direction = coverCfg.direction
      target = coverCfg.coverage
    } else {
      direction = cfg.fadeIn ? 'along' : 'against'
      const isBreak = visibilityIsBreakTime(cfg.breaks, trackTimeMs, cfg.gameplayStartTimeMs, ruleset.isComplete())
      target = maniaHdCoverage(ruleset.currentCombo, isBreak)
    }
    cover.state.step(target, trackTimeMs)
    const layout = this.layout
    const fraction = coverCfg ? maniaCoverFilledFraction(cover.state.coverage) : maniaHdFilledFraction(cover.state.coverage, layout.hitPositionLogical)
    // 20b：Up 时音符路径是 [判定线, 判定线 + 滚动长度]，贴判定线的一侧在上；摆放几何只认「贴下沿 / 贴上沿」，所以区域换成这一段、方向对调（along ↔ against）。
    const up = layout.direction === 'up'
    const topPx = layout.gameOffsetY + (up ? layout.hitLineYLogical : layout.stageTopLogical) * layout.gameScale
    const placedDirection = up ? (direction === 'along' ? 'against' : 'along') : direction
    cover.apply(placedDirection, fraction, topPx, layout.scrollLengthLogical * layout.gameScale, this.layoutCanvasSize.width)
  }

  /** 22h-2：FL 层每帧一次。带形：全宽、中心在画布垂直中心（`ManiaModFlashlight.cs:51`，覆盖层中心，**不是**判定线），总高 = size × `gameScale`（报告 §2.4）。 */
  private updateFlashlight(ruleset: ManiaRuleset, trackTimeMs: number): void {
    const field = this.flField
    const driver = this.flDriver
    if (!field || !driver) return
    const isBreak = visibilityIsBreakTime(this.visibility.breaks, trackTimeMs, this.visibility.gameplayStartTimeMs, ruleset.isComplete())
    const sizeUnits = driver.update(trackTimeMs, ruleset.currentCombo, isBreak)
    const { width, height } = this.layoutCanvasSize
    field.place(width / 2, height / 2, sizeUnits * this.layout.gameScale, 0)
  }

  private layoutCanvasSize = { width: 960, height: 540 }

  /** 39k B1：旧版舞台组件每帧一次；没有旧版组件时整套藏起来。 */
  private updateLegacyStage(stageCount: 1 | 2, totalColumns: number, perStageColumns: number): void {
    const config = this.legacySource.components ? this.legacySource.config : null
    if (config === null) {
      this.legacyStage.hide()
      return
    }
    let frame = this.legacyFrame
    if (frame === null) {
      frame = {
        geometry: this.layout,
        config,
        stageCount,
        totalColumns: this.activeColumns,
        perStageColumns: this.lastPerStageColumns,
        trackMs: this.lastTrackTimeMs,
        wallMs: this.wallClock(),
        version: 1,
        explosions: [],
        explosionCount: 0,
        holdLights: [],
        holdLightCount: 0,
      }
      this.legacyFrame = frame
    }
    frame.geometry = this.layout
    frame.config = config
    frame.stageCount = stageCount
    frame.totalColumns = totalColumns
    frame.perStageColumns = perStageColumns
    frame.trackMs = this.lastTrackTimeMs
    frame.wallMs = this.wallClock()
    // 官方模板对象的 `LegacyVersion` 缺省 1.0（`LegacySkinDecoder.cs:66-72`）；层没有答案时按它。
    frame.version = this.legacyVersion() ?? 1
    this.legacyStage.update(frame)
  }

  /**
   * 39k B1：打击光（与后面的长条光）的输入，每帧一次，在音符之后。
   * 打击光：判定栈里「命中且要出判定字」的结果（Perfect 到 Meh；Miss 与长条本身、身体的判定不算，`Column.cs:181`）各一次，从判定的处理时刻起 200 ms。
   * 判定栈按真实发生顺序入栈、`judgedAtMs` 不减，处理时刻不晚于它，所以从栈顶往下扫到 `judgedAtMs` 早于窗口起点就停。
   */
  private updateLegacyEffects(ruleset: ManiaRuleset, trackTimeMs: number): void {
    const frame = this.legacyFrame
    if (frame === null || !this.legacySource.components) return
    frame.explosionCount = this.collectExplosions(ruleset, trackTimeMs, frame.explosions)
    // 长条光：在场的长条（有视觉的）此刻是否按住；离场的长条光由舞台收走。
    let holds = 0
    const objects = ruleset.columnObjects
    for (const index of this.assignedHolds.keys()) {
      const o = objects[index]
      if (o === undefined || o.kind !== 'hold') continue
      holds = this.writeHoldLightSlot(frame, holds, index, o.column, o.isHolding)
    }
    // 77：长条判定之后整条当即离场（命中）或 150 ms 内淡出（Miss），但长条光不是长条的子件——官方挂在列的顶层容器上，自己 `FadeOut(120)`
    // 再移除（`LegacyBodyPiece.cs:132-137`）。已离场、光还没淡完的长条继续喂它的按住状态（判定落定时已结束按住，所以是「松开」沿），让光走完这 120 ms。
    for (const index of this.legacyStage.holdLightIndices()) {
      if (this.assignedHolds.has(index)) continue
      const o = objects[index]
      if (o === undefined || o.kind !== 'hold') continue
      holds = this.writeHoldLightSlot(frame, holds, index, o.column, o.isHolding)
    }
    frame.holdLightCount = holds
    this.legacyStage.updateEffects(frame)
  }

  /** 把一条长条的按住状态写进 `frame.holdLights[slotIndex]`（原地复用），返回下一个空位。 */
  private writeHoldLightSlot(frame: LegacyStageFrame, slotIndex: number, index: number, column: number, holding: boolean): number {
    let slot = frame.holdLights[slotIndex]
    if (slot === undefined) {
      slot = { index: 0, column: 0, holding: false }
      frame.holdLights[slotIndex] = slot
    }
    slot.index = index
    slot.column = column
    slot.holding = holding
    return slotIndex + 1
  }

  /**
   * 打击爆点的输入（旧版打击光与 Argon 爆点共用）：判定栈里「命中且要出判定字」的结果（Perfect 到 Meh；Miss 与长条本身、身体的判定不算，`Column.cs:176-185`）各一次，
   * 从判定的处理时刻起 200 ms（`PoolableHitExplosion.cs:16`）。写进 `into`（原地复用），返回条数。
   * 判定栈按真实发生顺序入栈、`judgedAtMs` 不减，处理时刻不晚于它，所以从栈顶往下扫到 `judgedAtMs` 早于窗口起点就停。
   */
  private collectExplosions(ruleset: ManiaRuleset, trackTimeMs: number, into: Array<{ column: number; startMs: number }>): number {
    const windowStart = trackTimeMs - EXPLOSION_DURATION_MS
    let count = 0
    for (let i = ruleset.judgementCount - 1; i >= 0; i--) {
      const entry = ruleset.judgementAt(i)
      if (entry === undefined) continue
      if (entry.judgedAtMs < windowStart) break
      const type = entry.result.type
      if (entry.column === undefined || type === HitResult.Miss || judgementText(type) === null) continue
      const startMs = judgementProcessedTimeMs(entry.result)
      if (startMs > trackTimeMs) continue
      let slot = into[count]
      if (slot === undefined) {
        slot = { column: 0, startMs: 0 }
        into[count] = slot
      }
      slot.column = entry.column
      slot.startMs = startMs
      count++
    }
    return count
  }

  /** 20j 段 B：内置外观（Argon）的舞台部件每帧一次：列背景与按下叠层、判定条、键区、爆点。导入皮肤时整套藏起来。 */
  private updateArgonStage(ruleset: ManiaRuleset, trackTimeMs: number, totalColumns: number, perStageColumns: number): void {
    if (!this.layout.argon) {
      this.argonStage.hide()
      return
    }
    let frame = this.argonFrame
    if (frame === null) {
      frame = { geometry: this.layout, totalColumns, perStageColumns, wallMs: 0, trackMs: 0, explosions: [], explosionCount: 0 }
      this.argonFrame = frame
    }
    frame.geometry = this.layout
    frame.totalColumns = totalColumns
    frame.perStageColumns = perStageColumns
    frame.wallMs = this.wallClock()
    frame.trackMs = trackTimeMs
    frame.explosionCount = this.collectExplosions(ruleset, trackTimeMs, frame.explosions)
    this.argonStage.update(frame)
  }

  /**
   * 39k B2（D412）：旧版组件启用时，把物件竖直裁到舞台（官方 `Stage.cs:97-105`：HitObjectContainer 在 `Masking = true` 的容器里，宽 1366、高 = 舞台高）。
   * 遮罩是一张 1×1 的白色矩形，每帧只改位置与缩放；没有旧版组件时不挂（内置外观保持原样）。
   */
  private applyNoteClip(): void {
    const layout = this.layout
    // 20j：内置外观（Argon）同样裁到舞台内容框（`ColumnFlow.cs:51` 的 Masking），物件从上沿滑入；小节线层也裁（`Stage.cs:97-105`）。
    if (!this.legacySource.components && !layout.argon) {
      const old = this.noteClip
      if (old !== null) {
        this.notesContent.mask = null
        old.destroy()
        this.noteClip = null
      }
    } else {
      let clip = this.noteClip
      if (clip === null) {
        clip = new Graphics().rect(0, 0, 1, 1).fill(0xffffff)
        clip.label = 'mania-note-clip'
        this.notesContent.addChildAt(clip, 0)
        this.notesContent.setMask({ mask: clip })
        this.noteClip = clip
      }
      this.placeClip(clip)
    }
    if (!layout.argon) {
      const old = this.barClip
      if (old !== null) {
        this.barLineLayer.mask = null
        old.destroy()
        this.barClip = null
      }
      return
    }
    let barClip = this.barClip
    if (barClip === null) {
      barClip = new Graphics().rect(0, 0, 1, 1).fill(0xffffff)
      barClip.label = 'mania-bar-clip'
      this.barLineLayer.addChildAt(barClip, 0)
      this.barLineLayer.setMask({ mask: barClip })
      this.barClip = barClip
    }
    this.placeClip(barClip)
  }

  /**
   * 遮罩矩形（一张 1×1 的白色矩形，每帧只改位置与缩放）：纵向 = 舞台内容框；横向是各舞台遮罩的并集。
   * 官方每个舞台各有一张宽 1366、以舞台为中心的遮罩（`Stage.cs:97-105`）。物件只画在舞台的列里，所以从第一个舞台中心 − 683
   * 到最后一个舞台中心 + 683 的一张矩形与官方逐像素等效（两张遮罩之间若有空隙，那里本来就没有物件）。48i 起双舞台各在内容框的半格里居中，
   * 宽屏时两舞台相距可以超过 1366，所以不能再用一张以内容框中心为中心的矩形。
   */
  private placeClip(clip: Graphics): void {
    const layout = this.layout
    const gs = layout.gameScale
    const first = layout.stages[0]!
    const last = layout.stages[layout.stages.length - 1]!
    const left = first.leftLogical + first.widthLogical / 2 - NOTE_CLIP_WIDTH / 2
    const right = last.leftLogical + last.widthLogical / 2 + NOTE_CLIP_WIDTH / 2
    clip.position.set(layout.gameOffsetX + left * gs, layout.gameOffsetY + layout.stageTopLogical * gs)
    clip.scale.set((right - left) * gs, (layout.stageBottomLogical - layout.stageTopLogical) * gs)
  }

  /** `render()` 没有独立的"画布尺寸变化"回调（`resize()` 是唯一入口，但它在谱面加载前可能拿不到
   *  正确的列数），这里记一份最近一次已知的画布尺寸，供 `render()` 内部按当前谱面重建布局。 */
  private rememberCanvasSize(width: number, height: number): void {
    this.layoutCanvasSize = { width, height }
  }

  /**
   * 键图（每列一张）的创建与层序。`layer`：旧版键位区默认在音符之上、舞台前景之下，`KeysUnderNotes` 为真时在音符之下
   * （`LegacyKeyArea.cs:72-73`、`Column.cs:91-101`），都在判定字之下；内置键条在音符之下（22h-2）。层变了才重新挂，稳态不动子节点顺序。
   */
  private ensureKeyStrips(totalColumns: number, layer: 'above' | 'under'): void {
    const relocate = layer !== this.keyStripLayer
    this.keyStripLayer = layer
    if (relocate) for (const sprite of this.keyStrips) this.placeKeyStrip(sprite)
    while (this.keyStrips.length < totalColumns) {
      const sprite = new Sprite(getSkinTextureSync('mania-key'))
      sprite.label = 'mania-key-strip'
      sprite.anchor.set(0.5, 0)
      this.placeKeyStrip(sprite)
      this.keyStrips.push(sprite)
    }
    // 内置外观（Argon）的键区是 `ManiaArgonStage` 的部件，旧的键图藏着。
    const stripsOn = !this.layout.argon
    for (let i = 0; i < this.keyStrips.length; i++) this.keyStrips[i]!.visible = stripsOn && i < totalColumns
  }

  private placeKeyStrip(sprite: Sprite): void {
    const before = this.keyStripLayer === 'above' ? this.foregroundLayer : this.barLineLayer
    sprite.parent?.removeChild(sprite)
    this.stage.addChildAt(sprite, this.stage.getChildIndex(before))
  }

  private stageBoxFor(column: number, perStageColumns: number): { box: StageBox; local: number } {
    const { stage, localColumn } = stageAndLocalColumn(column, perStageColumns)
    const box = this.layout.stages[stage] ?? this.layout.stages[0]!
    return { box, local: localColumn }
  }

  private renderBarLines(trackTimeMs: number, perStageColumns: number, stageCount: 1 | 2): void {
    const positioner = this.scrollPositioner
    const stillKeys = this.stillBarLineKeys
    stillKeys.clear()
    const legacy = this.legacySource.components ? this.legacySource.config : null
    const argon = this.layout.argon
    if (positioner) {
      const failing = this.failBook.active
      for (let line = 0; line < this.barLines.length; line++) {
        const barLine = this.barLines[line]!
        const relative = positioner.positionAt(barLine.time, trackTimeMs)
        // 每个舞台各一份：多舞台时整体复制视觉对象（池只按"当前占用数量"界定，与改动前一致）。
        for (let stage = 0; stage < stageCount; stage++) {
          // 21e 1b-B2：失败掉落中的小节线不按滚动位置剔除（与音符、长条同一条理由，见 `renderObjects`）。
          const dropping = failing && this.failPivots.has(barLineFailKey(line, stage))
          // D409：到判定线之后 150 ms 内还画（淡出，`DrawableBarLine.cs:54`），所以下限不是相对位置 0，而是起始时刻之后 150 ms。
          const sinceStartMs = trackTimeMs - barLine.time
          if (!dropping && (relative > 1 || sinceStartMs >= BAR_LINE_FADE_MS)) continue
          const key = line * 2 + stage
          let visual = this.assignedBarLines.get(key)
          if (!visual) {
            visual = this.acquireBarLine()
            visual.lineIndex = line
            visual.stageIndex = stage
            this.assignedBarLines.set(key, visual)
          }
          const box = this.layout.stages[stage]!
          const fade = barLineAlphaAt(sinceStartMs)
          const argonSpec = argon ? defaultBarLineSpec(barLine.major) : null
          if (argonSpec !== null) {
            // 内置外观（D408）：官方默认小节线（`DefaultBarLine.cs`）：白色主线，大节线高 1.7、不透明度 0.5，小节线 1.2、0.2；大节线两端各一段加色的横向渐隐锚条，不透明度是主线的 0.3。
            if (!visual.legacyLook) {
              visual.sprite.texture = Texture.WHITE
              visual.legacyLook = true
            }
            visual.sprite.tint = 0xffffff
            visual.sprite.height = argonSpec.height * this.layout.gameScale
            visual.sprite.alpha = argonSpec.mainAlpha * fade
          } else if (legacy !== null) {
            // 旧版外观（`LegacyBarLine.cs:19-35`）：高 `BarLineHeight`、颜色 `ColourBarline`，大小节同样式；线居中在 1 像素高的物件里，物件的原点在 Down 时是底边、Up 时是顶边，
            // 所以线心在时刻位置上方（Down）/ 下方（Up）0.5 个逻辑单位。
            if (!visual.legacyLook) {
              visual.sprite.texture = Texture.WHITE
              visual.legacyLook = true
            }
            const colour = legacy.customColours['ColourBarline']
            visual.sprite.tint = colour === undefined ? 0xffffff : (colour.r << 16) | (colour.g << 8) | colour.b
            visual.sprite.height = legacy.barLineHeight * this.layout.gameScale
            visual.sprite.alpha = barLineSpec({ heightPx: legacy.barLineHeight }).alpha * (colour === undefined ? 1 : colour.a / 255) * fade
          } else {
            if (visual.legacyLook) {
              visual.sprite.texture = getSkinTextureSync('mania-stage-hint')
              visual.sprite.tint = 0xffffff
              visual.sprite.height = BAR_LINE_BUILTIN_HEIGHT
              visual.legacyLook = false
            }
            visual.sprite.alpha = (barLine.major ? 0.5 : 0.22) * fade
          }
          const yLogical = scrollYLogical(this.layout, relative) - (argonSpec !== null ? this.layout.scrollSign * argonSpec.centreOffset : legacy !== null ? this.layout.scrollSign * 0.5 : 0)
          const pos = toCanvas(this.layout, box.leftLogical + box.widthLogical / 2, yLogical)
          visual.sprite.position.set(pos.x, pos.y)
          visual.sprite.width = box.widthLogical * this.layout.gameScale
          this.placeBarAnchors(visual, argonSpec)
          stillKeys.add(key)
          if (failing) this.applyFailDropSprite('barLine', barLineFailKey(line, stage), visual.sprite, trackTimeMs)
        }
      }
    }
    for (const [key, visual] of this.assignedBarLines) {
      if (!stillKeys.has(key)) {
        this.assignedBarLines.delete(key)
        this.releaseBarLine(visual)
      }
    }
  }

  /**
   * 大节线两端的锚条（`DefaultBarLine.cs:47-64`）：宽 10、高与主线同、加色混合，左端「透明 → 白」、右端「白 → 透明」，紧贴主线的两端向外伸；不透明度是主线的 0.3（`:81`）。
   * 锚条是主线精灵的子件（所以失败掉落时跟着主线转、缩、下移），本地坐标以主线的纹素为单位：父精灵用 1×1 的白图拉成宽 × 高，子件的缩放因此要除以父的缩放。
   */
  private placeBarAnchors(visual: BarLineVisual, spec: DefaultBarLineSpec | null): void {
    if (spec === null || spec.anchorAlpha <= 0) {
      if (visual.leftAnchor !== null) visual.leftAnchor.visible = false
      if (visual.rightAnchor !== null) visual.rightAnchor.visible = false
      return
    }
    let left = visual.leftAnchor
    let right = visual.rightAnchor
    if (left === null || right === null) {
      const make = (label: string): Sprite => {
        const s = new Sprite(this.argonTextures.barAnchor())
        s.label = label
        s.anchor.set(1, 0.5)
        s.blendMode = 'add'
        visual.sprite.addChild(s)
        return s
      }
      left = visual.leftAnchor = make('mania-bar-anchor-left')
      right = visual.rightAnchor = make('mania-bar-anchor-right')
    }
    const parentScaleX = Math.abs(visual.sprite.scale.x)
    const s = parentScaleX === 0 ? 0 : (spec.anchorWidth * this.layout.gameScale) / (left.texture.width * parentScaleX)
    left.scale.set(s, 1)
    right.scale.set(-s, 1)
    left.position.set(-0.5, 0)
    right.position.set(0.5, 0)
    left.alpha = right.alpha = spec.anchorAlpha / spec.mainAlpha
    left.visible = right.visible = true
  }

  /**
   * 20b：`ModeRenderer.adjustScrollSpeed`（F3 降、F4 升）。官方 mania 覆写 `AdjustScrollSpeed` 为 `configScrollSpeed.Value += amount`（`DrawableManiaRuleset.cs:139`）：
   * 写回设置（所以会持久化、提示条跟着出），夹取与落到 0.1 的精度走设置的 setter（`scrollSpeed.ts` 的 `adjustScrollSpeed`）；
   * 没有 200 ms 的过渡（基类的 `TransformBindableTo` 被它整个换掉了），下一帧就是新值。
   */
  adjustScrollSpeed(amount: 1 | -1): void {
    setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, adjustedScrollSpeed(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed), amount))
  }

  /** 21e 1b-B2：`ModeRenderer.setFailDrop`。第一次传非 null 时，失败那一刻在场的顶层物件（音符、长条、小节线）各记一条；之后才进场的，在它第一次被画出来那一帧记。
   *  返回键（`terminal`）只更新终态。`null` 时清掉记下的枢轴，套过掉落的对象当场复原（回池时的复原见 `releaseTap` 等）。
   *  **不淡出**：`notesLayer` 与小节线的 alpha 不动（不调用 `failObjectLayerAlpha`）。官方 `FailAnimationContainer.cs:133` 的 `FadeOut` 只作用在顶层
   *  `ManiaPlayfield.HitObjectContainer` 上（`Playfield.cs:258-260` 在 `LoadComplete` 里把它补进子元素）；mania 的物件都交给了 stage
   *  （`ManiaPlayfield.cs:89` 的 `Add(HitObject)`、`:97` 的小节线），那个容器是空的，所以音符、长条、小节线都不淡出，只掉落。 */
  setFailDrop(state: { failStartTrackMs: number; terminal: boolean } | null): void {
    if (state === null) {
      this.failBook.set(null)
      for (const [key, pivot] of this.failPivots) {
        if (this.liveTargetOf(key) !== pivot.target) continue
        resetFailDropTarget(pivot.target)
      }
      this.failPivots.clear()
      return
    }
    this.failBook.set(state, this.failBook.active ? undefined : this.presentFailKeys())
  }

  /** 失败开始那一刻要记下的顶层物件：最近一次渲染里分配到显示对象的（即在场的）。 */
  private presentFailKeys(): string[] {
    const keys: string[] = []
    for (const index of this.assignedTaps.keys()) keys.push(`note:${index}`)
    for (const index of this.assignedHolds.keys()) keys.push(`hold:${index}`)
    for (const key of this.assignedBarLines.keys()) keys.push(barLineFailKey(key >> 1, key & 1))
    return keys
  }

  /** 按掉落键找它现在分配着的显示对象（音符精灵、长条容器、小节线精灵）；回池或没在场时为 null。 */
  private liveTargetOf(key: string): Sprite | Container | null {
    const parts = key.split(':')
    if (parts[0] === 'note') return this.assignedTaps.get(Number(parts[1]))?.sprite ?? null
    if (parts[0] === 'hold') return this.assignedHolds.get(Number(parts[1]))?.container ?? null
    return this.assignedBarLines.get(Number(parts[1]) * 2 + Number(parts[2]))?.sprite ?? null
  }

  /**
   * 21e 1b-B2：失败进行中给一个精灵（音符或小节线）套掉落，官方 `FailAnimationContainer.cs:208-227`。调用方在它自己的画面写完之后调，所以每帧都在
   * 自然值之上重写，判定状态变化后的重新套用天然满足（官方 `:213-214`）。
   *
   * 枢轴：向下滚动时是物件底边中点（`DrawableManiaHitObject.cs:68-70`，`BottomCentre`；小节线同一个基类，`DrawableBarLine.cs:16`）。本仓精灵锚在中心，
   * 所以它的底边中点在局部坐标 `(0, 半高 ÷ 基础缩放y)`，画布上是 `(x, y + 半高)`。向上滚动时（D396）物件的 Anchor 与 Origin 是 `TopCentre`
   * （`DrawableManiaHitObject.cs:73-76`），枢轴翻到顶边中点：局部 `(0, −半高 ÷ 基础缩放y)`，画布 `(x, y − 半高)`。套用那一帧记下画布枢轴并冻结（`:209` 的 `originalPosition`），之后：
   * `pivot` 设成那个局部点，`position` 设成冻结枢轴加下移，`rotation` 与 `scale` 按进度写；绕枢轴转、缩放，枢轴不跟滚动走。
   * 基础缩放在套用那一帧冻结：小节线的高度只在建的时候设一次，每帧的自然写入不会把它重写回去。
   */
  private applyFailDropSprite(kind: 'note' | 'barLine', key: string, sprite: Sprite, trackTimeMs: number, originAtEdge = false): void {
    const record = this.failBook.recordFor(key, trackTimeMs)
    let pivot = this.failPivots.get(key)
    if (pivot === undefined || pivot.target !== sprite) {
      // 第一次套用（或同一个键换了精灵）：这一帧的画面就是不失败时的画面（回池时 `resetFailDropTarget` 已复原）。
      // 内置外观（Argon）的音符精灵的锚点已经在时刻所在的那条边上（Down 是底边、Up 是顶边，也就是官方的 Anchor / Origin），枢轴就是精灵位置本身。
      const edgeOffsetY = originAtEdge ? 0 : this.layout.direction === 'down' ? sprite.height / 2 : -sprite.height / 2
      pivot = {
        kind,
        target: sprite,
        frozenX: sprite.position.x,
        frozenY: sprite.position.y + edgeOffsetY,
        edgeOffsetY,
        baseScaleX: sprite.scale.x,
        baseScaleY: sprite.scale.y,
        parts: null,
        x: sprite.position.x,
        y: sprite.position.y + edgeOffsetY,
      }
      this.failPivots.set(key, pivot)
    }
    pivot.x = sprite.position.x
    pivot.y = sprite.position.y + pivot.edgeOffsetY
    const pose = failDropPose(this.failBook.progressOf(record, trackTimeMs), record.thetaDeg, FAIL_DROP_OFFSET_Y * this.layout.gameScale)
    const localPivotY = pivot.baseScaleY === 0 ? 0 : pivot.edgeOffsetY / pivot.baseScaleY
    sprite.pivot.set(0, localPivotY)
    sprite.position.set(pivot.frozenX, pivot.frozenY + pose.offsetY)
    sprite.rotation = pose.rotationRad
    sprite.scale.set(pivot.baseScaleX * pose.scaleFactor, pivot.baseScaleY * pose.scaleFactor)
  }

  /**
   * 21e 1b-B2：失败进行中给一个长条套掉落。枢轴是头那一端的底边中点（向下滚动时头在最下面，`DrawableHoldNote.cs:187-199` 只调内部部件、整体仍是
   * `BottomCentre`，`DrawableManiaHitObject.cs:68-70`）：本仓的头帽锚在顶边、向下画，所以它的底边中点是 `(头 x, 头 y + 头高)`。向上滚动时（D396）整体是
   * `TopCentre`，头帽往上画，枢轴是它的顶边中点 `(头 x, 头 y − 头高)`。
   * 长条是一个容器，子件用画布坐标；容器原点不在枢轴上，用 `applyFailDropAbout` 绕冻结的枢轴套，不挪原点。头、身、尾跟着长条一起转、缩、下移，
   * 不单独套（官方 `FailAnimationContainer.cs:202-205`）：子件的位置与缩放在套用那一帧快照，之后每帧自然写入之后先恢复快照，再写容器的变换。
   */
  private applyFailDropHold(key: string, visual: HoldVisual, trackTimeMs: number): void {
    const record = this.failBook.recordFor(key, trackTimeMs)
    const x = visual.head.position.x
    // 内置外观（Argon）的头锚在时刻所在的那条边上（Down 底边、Up 顶边），那就是枢轴；导入皮肤的头帽锚在顶边、往下画，枢轴要加一个头高。
    const y = this.layout.argon ? visual.head.position.y : visual.head.position.y + (this.layout.direction === 'down' ? visual.head.height : -visual.head.height)
    let pivot = this.failPivots.get(key)
    if (pivot === undefined || pivot.target !== visual.container) {
      pivot = {
        kind: 'hold',
        target: visual.container,
        frozenX: x,
        frozenY: y,
        edgeOffsetY: 0,
        baseScaleX: 1,
        baseScaleY: 1,
        parts: {
          head: snapshotPart(visual.head),
          body: snapshotPart(visual.body),
          tail: snapshotPart(visual.tail),
          headCap: snapshotPart(visual.headCap),
          highlight: snapshotPart(visual.highlight),
          tailLight: snapshotPart(visual.tailLight),
        },
        x,
        y,
      }
      this.failPivots.set(key, pivot)
    } else if (pivot.parts) {
      restorePart(visual.head, pivot.parts.head)
      restorePart(visual.body, pivot.parts.body)
      restorePart(visual.tail, pivot.parts.tail)
      restorePart(visual.headCap, pivot.parts.headCap)
      restorePart(visual.highlight, pivot.parts.highlight)
      restorePart(visual.tailLight, pivot.parts.tailLight)
    }
    pivot.x = x
    pivot.y = y
    const pose = failDropPose(this.failBook.progressOf(record, trackTimeMs), record.thetaDeg, FAIL_DROP_OFFSET_Y * this.layout.gameScale)
    applyFailDropAbout(visual.container, pivot.frozenX, pivot.frozenY, pose)
  }

  /** 21e 1b-B2 测试钩子 `window.__owFailObjects()` 的读数（见 `failDropHook.ts`）：每个有记录的顶层物件一条；`containers` 读真实的 Pixi 对象。 */
  private failDropSnapshot(): FailDropSnapshot {
    const book = this.failBook
    const objects: FailDropObjectReading[] = []
    for (const [key, record] of book.entries()) {
      const pivot = this.failPivots.get(key)
      const live = pivot !== undefined && this.liveTargetOf(key) === pivot.target
      const kind = key.slice(0, key.indexOf(':')) as FailDropObjectReading['kind']
      objects.push({
        key,
        kind,
        thetaDeg: record.thetaDeg,
        dropStartTrackMs: record.dropStartTrackMs,
        progress: book.progressOf(record, this.lastTrackTimeMs),
        pivot: pivot ? { x: pivot.x, y: pivot.y } : null,
        pivotFrozen: pivot ? { x: pivot.frozenX, y: pivot.frozenY } : null,
        live,
        // 21e 1b-B2 修复轮：在场与「套上了掉落」分开。`live` 要求有枢轴记录，掉落没套上的物件它为假，检查会跳过它；`onStage` 只看有没有分配显示对象。
        onStage: this.liveTargetOf(key) !== null,
        containers: live && pivot ? [readFailDropContainer(kind, pivot.target)] : [],
        parts: [],
        baseScaleX: pivot ? pivot.baseScaleX : undefined,
        baseScaleY: pivot ? pivot.baseScaleY : undefined,
      })
    }
    return {
      mode: 'mania',
      trackTimeMs: this.lastTrackTimeMs,
      failStartTrackMs: book.failStartTrackMs,
      terminal: book.terminal,
      layerAlpha: this.notesLayer.alpha,
      canvasScale: this.layout.gameScale,
      objects,
    }
  }


  /**
   * 是否启用逐列的列贴图与列背景：旧版来源不是内置（用户 `.osk` 或谱面皮肤，判据见 `refreshLegacySource`；39h 修复轮 1 R1 去掉了 `mania-key1` 的单独一道门）。
   * 官方的皮肤源依次是用户皮肤、classic 默认皮肤、Triangles（`osu.Game/Skinning/SkinManager.cs:329-345`），每一个都包一层
   * ruleset 的转换器（`osu.Game/Skinning/RulesetSkinProvidingContainer.cs:79-111`）。旧版组件的门是 `isLegacySkin && hasKeyTexture`
   * （`ManiaLegacySkinTransformer.cs:142-143`），`hasKeyTexture` 查 `KeyImage0`，缺省 `mania-key1`（`:76-80`）。
   * 用户皮肤缺 `mania-key1` 时，官方整套交给 classic 层的转换器；本仓没有 classic 层（官方 classic 的图不是 MIT，不可抄），
   * 所以这种情况保持逐元素回落：缺的文件用本仓自己的内置图（版权边界，见 `maniaColumnTextures.ts` 头注释）。
   * 组件内部的配置与贴图查询照样先问用户皮肤（列色 `LegacySkin.cs:177-179`，列距与列线 `:263-283`，逐列贴图）。
   * 版式（列宽、列距、判定线）不受它影响：官方 `ColumnFlow` 与 `HitPositionPaddedContainer` 直接读皮肤配置。
   */
  private legacyColumnsActive(): boolean {
    return this.legacySource.source !== 'builtin'
  }

  /**
   * 39k 段 C（D312）：旧版组件的来源（用户 `.osk`、谱面、内置），按 `skinTextureGeneration()` 与键数缓存（皮肤、谱面层、开关变了代数都会变），
   * 稳态每帧不重新解析。判据在 `maniaLegacySource.ts`（官方 `ManiaLegacySkinTransformer.cs:142-143` 的门、`BeatmapSkinProvidingContainer.cs:51-65` 的 classic 回落）。
   * 用户层的 hasKeyTexture：`[Mania]` 段声明了 `KeyImage0` 看它所指的图，没声明看 `mania-key1`（`ManiaLegacySkinTransformer.cs:76-80`）；谱面层的配置查找被关
   * （`LegacyBeatmapSkin.cs:21`），取不到 `KeyImage0`，门只剩缺省名。
   */
  private refreshLegacySource(keys: number): ManiaLegacySource {
    const generation = skinTextureGeneration()
    if (this.legacySourceGeneration === generation && this.legacySourceKeys === keys) return this.legacySource
    const userConfig = resolveManiaSkinConfig(keys)
    const userKeyImage = userConfig?.imageLookups['KeyImage0'] ?? DEFAULT_KEY_IMAGE
    this.legacySource = resolveManiaLegacySource({
      keys,
      userConfig,
      userHasKeyTexture: userConfig !== null && currentSkin.layerHasAnimation('user', userKeyImage),
      beatmapHasKeyTexture: currentSkin.layerHasAnimation('beatmap', DEFAULT_KEY_IMAGE),
      beatmapSkinEnabled: currentSkin.getSwitches().beatmapSkins,
    })
    this.legacySourceGeneration = generation
    this.legacySourceKeys = keys
    return this.legacySource
  }

  /** 旧版皮肤的 `Version`：谱面来源取 classic 层的 2.7（谱面层不答 Version），其余读当前皮肤链（用户层；没有答案为 `undefined`）。 */
  private legacyVersion(): number | undefined {
    const override = this.legacySource.versionOverride
    if (override !== null) return override
    const version = currentSkin.getConfig<number>('Version')
    return typeof version === 'number' ? version : undefined
  }


  /** 缓存失效：皮肤代数、配置对象或舞台拆分变了，整张挑选表作废。 */
  private ensureColumnPlanFresh(perStageColumns: number): void {
    const generation = skinTextureGeneration()
    const config = this.currentSkinConfig
    if (this.columnPlanGeneration === generation && this.columnPlanConfig === config && this.columnPlanPerStage === perStageColumns) return
    this.columnPlan.length = 0
    this.columnPlanGeneration = generation
    this.columnPlanConfig = config
    this.columnPlanPerStage = perStageColumns
  }

  /** 某列某元素的挑选结果：缓存未命中才挑，缓存是 `[全局列][元素序号]` 的数组（不拼字符串当键，稳态不挑选）。 */
  private planFor(globalColumn: number, perStageColumns: number, element: ManiaColumnElement): ManiaColumnPick {
    this.ensureColumnPlanFresh(perStageColumns)
    let row = this.columnPlan[globalColumn]
    if (row === undefined) {
      row = []
      this.columnPlan[globalColumn] = row
    }
    const index = COLUMN_ELEMENT_INDEX[element]
    const cached = row[index]
    if (cached !== undefined) return cached
    columnPlanPicks += 1
    const { localColumn } = stageAndLocalColumn(globalColumn, perStageColumns)
    const kind = maniaColumnKind(localColumn, perStageColumns)
    const config = this.currentSkinConfig
    // 官方 `GetColumnSkinConfig` 用的是全局列下标（`Column.Index`），所以逐列的 `NoteImageN` / `KeyImageN` 按全局下标查。
    const animated = isAnimatedColumnElement(element)
    let pick: ManiaColumnPick =
      config !== null && this.legacyColumnsActive()
        ? pickManiaColumnTexture(element, globalColumn, kind, config.imageLookups, animated ? hasAnimatedSkinTexture : hasSkinTexture)
        : { kind: 'builtin' }
    // 认帧序列的元素：挑中的名字换成实际要画的那一张（有帧序列时是第 0 帧 `name-0`）。
    if (pick.kind === 'texture' && animated) pick = { kind: 'texture', name: animatedSkinTextureName(pick.name) ?? pick.name }
    // 挑出导入的文件就立刻催加载：不等到第一个音符出现才加载，所以渲染与钩子读数都不依赖"哪次绘制先碰到它"。
    if (pick.kind === 'texture') ensureSkinTexture(pick.name)
    row[index] = pick
    return pick
  }

  /**
   * 绘制用：把此刻要画的纹理直接写进调用方的 `sprite`（`texture`、`visible`），返回缩放（`undefined` 表示没有导入的缩放，
   * 走默认几何）。导入的文件已解码则用它；未解码先顶内置图并催加载；声明了却缺文件则为官方的空（`Texture.EMPTY`、不可见）。
   * 纹理与可见性直接写进 Sprite、只返回一个数，不为每次调用新建结果对象（39h 修复轮 1 R3）。
   */
  private paintColumnTexture(sprite: Sprite, globalColumn: number, perStageColumns: number, element: ManiaColumnElement): number | undefined {
    const pick = this.planFor(globalColumn, perStageColumns, element)
    if (pick.kind === 'hidden') {
      sprite.texture = Texture.EMPTY
      sprite.visible = false
      return undefined
    }
    if (pick.kind === 'texture') {
      const texture = tryGetSkinTextureSync(pick.name)
      if (texture) {
        sprite.texture = texture
        sprite.visible = true
        return getSkinTextureScale(pick.name)
      }
      ensureSkinTexture(pick.name)
    }
    sprite.texture = getSkinTextureSync(builtinNameOf(element))
    sprite.visible = true
    return undefined
  }

  /**
   * 测试钩子用：与 `paintColumnTexture` 同一套判定，不写任何绘制状态（Sprite、Graphics 都不碰）。
   * 缓存未命中时 `planFor` 会催加载，与绘制走的是同一条路，不是这里多出来的副作用。
   */
  private columnNameOf(globalColumn: number, perStageColumns: number, element: ManiaColumnElement): string | null {
    const pick = this.planFor(globalColumn, perStageColumns, element)
    if (pick.kind === 'hidden') return null
    if (pick.kind === 'texture' && tryGetSkinTextureSync(pick.name)) return pick.name
    return builtinNameOf(element)
  }


  /**
   * 列背景色（官方 `LegacyStageBackground.cs:104`）：`Colour{N}` 按舞台局部下标查（`N = 局部下标 + 1`），
   * 缺省 `Color4.Black`（同文件 `:104` 的 `?? Color4.Black`）。只在旧版组件启用时有。
   */
  private columnBackgroundOf(localColumn: number): { readonly r: number; readonly g: number; readonly b: number; readonly a: number } | null {
    if (!this.legacyColumnsActive()) return null
    const config = this.currentSkinConfig
    const declared: LegacyColour | undefined = config?.customColours[`Colour${localColumn + 1}`]
    return declared ?? BLACK_COLUMN
  }

  private columnGraphicsAt(globalColumn: number): Graphics {
    while (this.columnGraphics.length <= globalColumn) {
      const g = new Graphics()
      this.columnLayer.addChild(g)
      this.columnGraphics.push(g)
    }
    return this.columnGraphics[globalColumn]!
  }

  /** 按键位数扩大读数记录与数值签名（只在键位数变大时分配；稳态每帧不分配）。 */
  private ensureColumnRecords(keys: number): void {
    while (this.columnReadings.length < keys) this.columnReadings.push(newColumnRecord())
    if (this.paintDrawn.length < keys * PAINT_FIELDS) {
      const grown = new Float64Array(keys * PAINT_FIELDS)
      grown.set(this.paintDrawn)
      this.paintDrawn = grown
    }
  }

  /**
   * 列背景与列线（官方 `LegacyStageBackground.ColumnBackground`，`LegacyStageBackground.cs:81-153`）：`Box` 铺满列宽、整舞台高，
   * `ApplyWithDoubledAlpha`（`:108-111`）；再加左右两条列线（`:113-139`），线从舞台顶画到判定线为止（`HitTargetInsetContainer.cs:41-43`）。
   * 只把矩形与颜色写进 Pixi 的 `Graphics`：每列的数值与上一次画进去的逐个比，不同才重画（不拼字符串、不新建对象）。
   * 读数记录预先建好，每帧原地改。
   */
  private renderColumnBackgrounds(keys: number, perStageColumns: number): void {
    const layout = this.layout
    const top = layout.gameOffsetY + 0 * layout.gameScale
    const height = layout.gameOffsetY + layout.frameHeight * layout.gameScale - top
    // 列线画在判定线「前方」那一段（物件来的一侧）：Down 是画布上沿到判定线，Up 是判定线到画布下沿（`HitTargetInsetContainer.cs:41-43` 的内边距随方向换边）。
    const hitY = layout.gameOffsetY + layout.hitLineYLogical * layout.gameScale
    const lineUp = layout.direction === 'up'
    const lineTopY = lineUp ? hitY : top
    const lineBottomY = lineUp ? top + height : hitY
    const lineHeight = lineBottomY - lineTopY
    const scale = layout.gameScale
    // 官方 `LegacyStageBackground.cs:101` 的 `Version >= 2.4`（`LegacySkinLayer.getConfig('Version')`，缺省 1.0 即没写 `[General] Version` 时）。整帧读一次。
    const legacyVersion = this.legacyVersion()
    const rightLinesFromVersion = typeof legacyVersion === 'number' && legacyVersion >= RIGHT_LINE_MIN_VERSION
    const config = this.currentSkinConfig
    this.ensureColumnRecords(keys)
    const s = this.paintScratch
    for (let c = 0; c < keys; c++) {
      // 不新建对象（R3）：舞台与舞台内列下标在这里内联（与 `columns.ts` 的 `stageAndLocalColumn` 同一算式），
      // 列的左右边界取列中心与半宽（与 `columnSpanWithMargins` 同一算式，逐位一致），画布换算内联（与 `toCanvas` 同一算式）。
      const stageIndex: 0 | 1 = c < perStageColumns ? 0 : 1
      const local = stageIndex === 0 ? c : c - perStageColumns
      const box = layout.stages[stageIndex] ?? layout.stages[0]!
      const centre = columnScreenXWithMargins(local, box.columnWidthsLogical, box.columnMarginsLogical)
      const half = (box.columnWidthsLogical[local] ?? 0) / 2
      const spanLeft = centre - half
      const spanRight = centre + half
      const x = layout.gameOffsetX + (box.leftLogical + spanLeft) * scale
      const width = layout.gameOffsetX + (box.leftLogical + spanRight) * scale - x
      const background = this.columnBackgroundOf(local)
      const alpha = background ? (background.a / 255) ** 2 : 0
      // 线宽：官方 `LegacySkin.cs:279` 取 `ColumnLineWidth[i]`、`:283` 取 `[i + 1]`，`i` 是舞台内局部下标；解码时不乘 1.6
      // （`LegacyManiaSkinDecoder.cs:77-78`）。`?? 1` 与 `LegacyStageBackground.cs:97-98` 一致（解码器总会填满，正常走不到）。
      const leftRaw = config?.columnLineWidth[local] ?? 1
      const rightRaw = config?.columnLineWidth[local + 1] ?? 1
      const isLast = local === box.columns - 1
      // 官方 `:100`：左线 `宽 > 0`；`:101`：右线 `宽 > 0 且 Version >= 2.4`，或最后一列总画。
      const leftOn = background !== null && leftRaw > 0
      const rightOn = background !== null && ((rightRaw > 0 && rightLinesFromVersion) || isLast)
      // 线色：官方 `LegacySkin.cs:171-172` 取 `ColourColumnLine`，缺省白（`LegacyStageBackground.cs:103`）；透明度平方同底色。
      const lineColour = config?.customColours['ColourColumnLine'] ?? WHITE_LINE
      const lineAlpha = (lineColour.a / 255) ** 2
      const leftW = leftRaw * COLUMN_LINE_SCALE_X * scale
      // 右线从列的右缘起，最后一列左移 0.16（`:130`）。
      const rightX = layout.gameOffsetX + (box.leftLogical + spanRight + (isLast ? LAST_COLUMN_RIGHT_LINE_SHIFT : 0)) * scale
      const rightW = rightRaw * COLUMN_LINE_SCALE_X * scale

      s[PAINT.HAS_BG] = background ? 1 : 0
      s[PAINT.X] = x
      s[PAINT.TOP] = top
      s[PAINT.WIDTH] = width
      s[PAINT.HEIGHT] = height
      s[PAINT.BG_RGB] = background ? packRgb(background) : 0
      s[PAINT.BG_ALPHA] = alpha
      s[PAINT.LEFT_ON] = leftOn ? 1 : 0
      s[PAINT.LEFT_W] = leftW
      s[PAINT.RIGHT_ON] = rightOn ? 1 : 0
      s[PAINT.RIGHT_X] = rightX
      s[PAINT.RIGHT_W] = rightW
      s[PAINT.LINE_RGB] = packRgb(lineColour)
      s[PAINT.LINE_ALPHA] = lineAlpha
      s[PAINT.LINE_HEIGHT] = lineHeight
      s[PAINT.LINE_TOP] = lineTopY

      const g = this.columnGraphicsAt(c)
      const base = c * PAINT_FIELDS
      let changed = false
      for (let f = 0; f < PAINT_FIELDS; f++) {
        if (this.paintDrawn[base + f] !== s[f]) {
          changed = true
          break
        }
      }
      if (changed) {
        for (let f = 0; f < PAINT_FIELDS; f++) this.paintDrawn[base + f] = s[f]
        g.clear()
        if (background) {
          g.rect(x, top, width, height).fill({ color: packRgb(background), alpha })
          if (leftOn && leftW > 0) g.rect(x, lineTopY, leftW, lineHeight).fill({ color: packRgb(lineColour), alpha: lineAlpha })
          if (rightOn && rightW > 0) g.rect(rightX, lineTopY, rightW, lineHeight).fill({ color: packRgb(lineColour), alpha: lineAlpha })
        }
      }
      // 可见性每帧都核：键位数缩减时超出部分被藏起来，之后键位数变回来而数值没变，不能留在隐藏状态。
      g.visible = background !== null

      const rec = this.columnReadings[c]!
      rec.stage = box.stageIndex
      rec.localColumn = local
      rec.kind = maniaColumnKind(local, perStageColumns)
      rec.x = x
      rec.width = width
      rec.background = background
      rec.backgroundAlpha = alpha
      rec.lineBottomY = lineBottomY
      rec.lineTopY = lineTopY
      rec.left.visible = leftOn
      rec.left.x = x
      rec.left.width = leftW
      rec.left.colour = lineColour
      rec.left.alpha = lineAlpha
      rec.right.visible = rightOn
      rec.right.x = rightX
      rec.right.width = rightW
      rec.right.colour = lineColour
      rec.right.alpha = lineAlpha
    }
    this.activeColumns = keys
    for (let c = keys; c < this.columnGraphics.length; c++) this.columnGraphics[c]!.visible = false
  }


  /** 测试钩子 `window.__owManiaColumns` 的读数：列背景的矩形与颜色取渲染器写进 Pixi 的记录，贴图名取同一套判定。 */
  private readColumns(): readonly ManiaColumnReading[] {
    const out: ManiaColumnReading[] = []
    const perStage = this.lastPerStageColumns
    for (let c = 0; c < this.activeColumns; c++) {
      const r = this.columnReadings[c]!
      out.push({
        column: c,
        stage: r.stage,
        localColumn: r.localColumn,
        kind: r.kind,
        x: r.x,
        width: r.width,
        background: r.background,
        backgroundAlpha: r.backgroundAlpha,
        leftLine: lineReadingOf(r.left),
        rightLine: lineReadingOf(r.right),
        lineBottomY: r.lineBottomY,
        lineTopY: r.lineTopY,
        note: this.columnNameOf(c, perStage, 'note'),
        holdHead: this.columnNameOf(c, perStage, 'head'),
        holdBody: this.columnNameOf(c, perStage, 'body'),
        holdTail: this.columnNameOf(c, perStage, 'tail'),
        keyUp: this.columnNameOf(c, perStage, 'key'),
        keyDown: this.columnNameOf(c, perStage, 'keyDown'),
        keyPressed: r.keyPressed,
      })
    }
    return out
  }

  private renderObjects(ruleset: ManiaRuleset, trackTimeMs: number, beatmap: Beatmap | null, perStageColumns: number): void {
    const positioner = this.scrollPositioner
    const failing = this.failBook.active
    const stillTaps = this.stillTaps
    const stillHolds = this.stillHolds
    stillTaps.clear()
    stillHolds.clear()
    // 出场与离场的相对位置。内置外观（Argon）：物件在内容框上沿之上 100 个单位处创建（`ScrollingHitObjectContainer`，滚动长度 L 时系数 1 + 100 / L），但被裁切框挡着，
    // 底边越过上沿（相对位置 1）才露出来，也就是从上沿滑进来；下端等整个音符都出了裁切框才离场。导入皮肤的路径沿用原来的 1 与 −0.15。
    const argon = this.layout.argon
    const appearRel = argon ? 1 + ARGON_APPEAR_MARGIN / this.layout.scrollLengthLogical : 1
    const belowRel = argon ? (this.layout.hitPositionLogical + ARGON_NOTE_HEIGHT) / this.layout.scrollLengthLogical : 0.15

    for (const o of ruleset.columnObjects) {
      const { box, local } = this.stageBoxFor(o.column, perStageColumns)
      const centreXLogical = box.leftLogical + columnScreenXWithMargins(local, box.columnWidthsLogical, box.columnMarginsLogical)
      const columnWidthLogical = box.columnWidthsLogical[local] ?? 0
      const direction = this.layout.direction

      if (o.kind === 'tap') {
        if (!positioner) continue
        const relative = positioner.positionAt(o.time, trackTimeMs)
        // 77：判定之后照官方处理——命中从判定时刻起不再画，Miss 在判定时刻起 150 ms 内按 Easing.In 淡出（`maniaHitState.ts`）。
        const hitAlpha = maniaHitAlpha(o.resultTimeMs, o.result !== null && isHit(o.result), trackTimeMs)
        const disappear = hitAlpha <= 0
        // 21e 1b-B2：失败掉落中已经套过掉落的音符不按滚动位置剔除。它已冻在套用那一帧的位置上、在下落；按滚动剔除会在半路把它拿掉
        // （失败进行中滚动仍在走，1250 ms 游戏时间里滚过 465 px）。`disappear` 是游戏时间上的生命期，照旧。
        const dropping = failing && this.failPivots.has(`note:${o.index}`)
        // 77：Miss 淡出期间位置照常随滚动走，不按下端位置剔除（官方生命期由变换结束定，`DrawableHitObject.cs:487-488`；
        // 导入皮肤的剔除线 −0.15 在 Miss 判下来（Meh 窗之后）约 80 ms 就到，会在不透明度还有七成时把音符拿掉）。
        const fadingAfterJudged = o.resultTimeMs !== null
        if (disappear || (!dropping && (relative > appearRel || (relative < -belowRel && !fadingAfterJudged)))) continue
        stillTaps.add(o.index)
        let visual = this.assignedTaps.get(o.index)
        if (!visual) {
          visual = this.acquireTap()
          this.assignedTaps.set(o.index, visual)
        }
        if (argon) {
          this.placeArgonTap(visual, o, centreXLogical, columnWidthLogical, relative, beatmap, perStageColumns)
          visual.sprite.alpha = hitAlpha
          if (failing) this.applyFailDropSprite('note', `note:${o.index}`, visual.sprite, trackTimeMs, true)
          this.syncTapCap(visual)
          continue
        }
        visual.cap.visible = false
        const yLogical = scrollYLogical(this.layout, relative)
        const pos = toCanvas(this.layout, centreXLogical, yLogical)
        visual.sprite.position.set(pos.x, pos.y)
        visual.sprite.anchor.set(0.5)
        const tapScale = this.paintColumnTexture(visual.sprite, o.column, perStageColumns, 'note')
        const tapTexture = visual.sprite.texture
        // 39d 修复轮 2：导入 legacy 皮肤时官方 note 宽度恒等于列宽（`LegacyNotePiece.cs` 的
        // `DrawWidth`，见本文件 createLayout() 附近头注释），本仓的 0.9 系数没有官方出处，只在
        // "没有导入皮肤"（tapScale undefined，走原有默认几何）时保留，避免改变默认皮肤观感。
        const tapWidth = tapScale === undefined ? columnWidthLogical * this.layout.gameScale * 0.9 : columnWidthLogical * this.layout.gameScale
        visual.sprite.width = tapWidth
        if (tapScale === undefined || tapTexture.width === 0) {
          visual.sprite.height = TAP_HEIGHT * this.layout.gameScale
        } else {
          const noteHeightBasisLogical = this.layout.noteHeightScaleOverrideLogical ?? columnWidthLogical
          visual.sprite.height = noteHeightBasisLogical * this.layout.gameScale * (tapTexture.height / tapTexture.width)
        }
        // 20b：旧版贴图按官方方向翻转（`LegacyNotePiece.cs:68-78`），内置图整体镜像；单点的锚点在中心，只改缩放的符号。
        visual.sprite.scale.y = Math.abs(visual.sprite.scale.y) * verticalSignFor('note', tapScale !== undefined, direction)
        visual.sprite.tint = this.partTint(beatmap, 'tap', o)
        visual.sprite.alpha = hitAlpha
        if (failing) this.applyFailDropSprite('note', `note:${o.index}`, visual.sprite, trackTimeMs)
      } else {
        if (!positioner) continue
        // 77：整条跟长条本身的结果走（`DrawableHoldNote.cs:278-293`：尾命中则长条命中，否则强制 Miss）：命中从判定时刻起整条不再画，
        // Miss 整条在判定时刻起 150 ms 内按 Easing.In 淡出；判定之前恒为 1，与是否按住无关（官方长条判定前没有任何不透明度变化）。
        const holdAlpha = maniaHitAlpha(o.resultTimeMs, o.tailResult !== null && isHit(o.tailResult), trackTimeMs)
        const disappear = holdAlpha <= 0
        const relativeHead = positioner.positionAt(o.headTime, trackTimeMs)
        const relativeTail = positioner.positionAt(o.tailTime, trackTimeMs)
        // 剔除判据必须按"整个物件都在屏幕外"界定，不是任一端点：head 的 relative 值恒小于等于
        // tail（head 更早到判定线，此刻离判定线更近），所以整个长条仍在屏幕内当且仅当
        // head 还没跑到顶部之外（relativeHead <= 1）且 tail 还没跑到底部裁切线之外
        // （relativeTail >= -0.15）——跟 60 行前 tap 的剔除写法（`relative > appearAt ||
        // relative < -0.15`）必须是同一套约定，此前这里的两端写反了会导致长条要么在头已经
        // 越过判定线很久后才刚出现在画面顶端，要么在尾还在被按住时就提前从画面消失。
        // 21e 1b-B2：同音符，失败掉落中已套过掉落的长条不按滚动位置剔除（理由见上面的 tap 分支）。
        const dropping = failing && this.failPivots.has(`hold:${o.index}`)
        // 77：Miss 淡出期间位置照常随滚动走，不按下端位置剔除（理由同上面的单点）。
        const fadingAfterJudged = o.resultTimeMs !== null
        if (disappear || (!dropping && (relativeHead > appearRel || (relativeTail < -belowRel && !fadingAfterJudged)))) continue
        stillHolds.add(o.index)
        let visual = this.assignedHolds.get(o.index)
        if (!visual) {
          visual = this.acquireHold()
          this.assignedHolds.set(o.index, visual)
        }
        // 48h：头只在「头已命中、开始之后没松过手」时停在判定线，否则随长条滚过判定线（`holdNoteSpan.ts`，两条绘制路径共用）。
        const span = holdNoteSpan({
          positioner,
          headTimeMs: o.headTime,
          tailTimeMs: o.tailTime,
          nowMs: trackTimeMs,
          headHit: o.headResult !== null && isHit(o.headResult),
          droppedAtMs: o.droppedHoldAtMs,
        })
        if (argon) {
          this.placeArgonHold(visual, o, centreXLogical, columnWidthLogical, span.head, span.tail, trackTimeMs, holdAlpha, beatmap, perStageColumns)
          if (failing) this.applyFailDropHold(`hold:${o.index}`, visual, trackTimeMs)
          continue
        }
        visual.headCap.visible = false
        visual.tailLight.visible = false
        const headYLogical = scrollYLogical(this.layout, span.head)
        const tailYLogical = scrollYLogical(this.layout, span.tail)
        const headPos = toCanvas(this.layout, centreXLogical, headYLogical)
        const tailPos = toCanvas(this.layout, centreXLogical, tailYLogical)
        const bodyHeight = Math.max(HOLD_MIN_HEIGHT, Math.abs(headPos.y - tailPos.y))

        const headScale = this.paintColumnTexture(visual.head, o.column, perStageColumns, 'head')
        const headTexture = visual.head.texture
        const headWidth = headScale === undefined ? columnWidthLogical * this.layout.gameScale * 0.9 : columnWidthLogical * this.layout.gameScale
        visual.head.position.set(headPos.x, headPos.y)
        visual.head.width = headWidth
        if (headScale === undefined || headTexture.width === 0) {
          visual.head.height = TAP_HEIGHT * this.layout.gameScale
        } else {
          const headHeightBasisLogical = this.layout.noteHeightScaleOverrideLogical ?? columnWidthLogical
          visual.head.height = headHeightBasisLogical * this.layout.gameScale * (headTexture.height / headTexture.width)
        }
        // 头帽从头的位置往判定线那一侧的反方向伸（Down 往下、Up 往上），尾帽相反；贴图符号按路径取（旧版按官方，内置整体镜像）。
        this.orientVertical(visual.head, verticalSignFor('note', headScale !== undefined, direction), direction === 'down')
        const tailScale = this.paintColumnTexture(visual.tail, o.column, perStageColumns, 'tail')
        const tailTexture = visual.tail.texture
        const tailWidth = tailScale === undefined ? columnWidthLogical * this.layout.gameScale * 0.9 : columnWidthLogical * this.layout.gameScale
        visual.tail.position.set(tailPos.x, tailPos.y)
        visual.tail.width = tailWidth
        if (tailScale === undefined || tailTexture.width === 0) {
          visual.tail.height = TAP_HEIGHT * this.layout.gameScale
        } else {
          const tailHeightBasisLogical = this.layout.noteHeightScaleOverrideLogical ?? columnWidthLogical
          visual.tail.height = tailHeightBasisLogical * this.layout.gameScale * (tailTexture.height / tailTexture.width)
        }
        this.orientVertical(visual.tail, verticalSignFor('holdTail', tailScale !== undefined, direction), direction === 'up')
        visual.body.position.set(headPos.x, Math.min(headPos.y, tailPos.y))
        // 39d 修复轮 3：导入皮肤时按整列宽画（无 0.8 折扣，`LegacyBodyPiece.cs:90-92` +
        // `DrawableHoldNote.cs:106-112`），默认皮肤保留既有的 ×0.8（本仓自己的默认几何设计）。
        const bodyScale = this.paintColumnTexture(visual.body, o.column, perStageColumns, 'body')
        visual.body.width = bodyScale === undefined ? columnWidthLogical * this.layout.gameScale * 0.8 : columnWidthLogical * this.layout.gameScale
        visual.body.height = bodyHeight
        // 长条身总是从上端往下铺（`min(headY, tailY)` 起），翻转只改贴图朝向；锚点随符号换，免得翻转把它翻到上端外面。
        this.orientVertical(visual.body, verticalSignFor('holdBody', bodyScale !== undefined, direction), true)
        // 20b：时值染色只作用于头与尾，长条身不上色（`DrawableHoldNoteBody` 没有染色代码），尾按尾自己的时刻查色（`HoldNote.cs:37`、`:52`）。
        const headTint = this.partTint(beatmap, 'holdHead', o)
        // 81：头 / 身 / 尾出问题之后变暗（`LegacyBodyPiece.cs:173-179`、`LegacyHoldNoteHeadPiece.cs:31-44`、`LegacyHoldNoteTailPiece.cs:32-45`）：只对导入的贴图，
        // 乘在各件原有的着色上；内置外观与 Argon 官方没有这一支。高光吃的是未变暗的节拍色（官方高光是长条自己的子件，不在这三件之内）。
        const dim = holdDimFactorAt(o, trackTimeMs)
        visual.head.tint = headScale === undefined ? headTint : multiplyTint(headTint, dim)
        visual.tail.tint = multiplyTint(this.partTint(beatmap, 'holdTail', o), tailScale === undefined ? 1 : dim)
        visual.body.tint = bodyScale === undefined ? 0xffffff : multiplyTint(0xffffff, dim)
        visual.head.alpha = visual.body.alpha = visual.tail.alpha = holdAlpha
        this.updateHoldHighlight(visual, o.isHolding, trackTimeMs, headPos.x, Math.min(headPos.y, tailPos.y), visual.body.width, bodyHeight, headTint, holdAlpha)
        if (failing) this.applyFailDropHold(`hold:${o.index}`, visual, trackTimeMs)
      }
    }

    for (const [index, visual] of this.assignedTaps) {
      if (!stillTaps.has(index)) {
        this.assignedTaps.delete(index)
        this.releaseTap(visual)
      }
    }
    for (const [index, visual] of this.assignedHolds) {
      if (!stillHolds.has(index)) {
        this.assignedHolds.delete(index)
        this.releaseHold(visual)
      }
    }

    this.renderKeyStrips(ruleset, perStageColumns)
  }

  /**
   * 长条按住高光（20b，Argon 形状，只在内置路径画；导入旧版皮肤的 lightingL 归 39k，D349）。
   * 每帧读 `isHolding` 的沿：按下沿起一段新的循环（起点等到游玩时刻的下一个 160 ms 倍数，之后 OutSine 升到 1、InSine 降到 0.5，每段 80 ms），
   * 松手沿起 80 ms 的线性淡出（`ArgonHoldNoteHittingLayer.cs:35-54`）。时刻是渲染这一帧的游玩时刻，与官方读 `Time.Current` 同一回事。
   * 颜色取列的槽位色 Lighten(0.2)，不随时值着色变（官方 hittingLayer 绑的是 holdNote.AccentColour）。
   * 游玩时刻回退（seek）时把状态清掉重来。
   */
  private updateHoldHighlight(visual: HoldVisual, holding: boolean, trackTimeMs: number, x: number, top: number, width: number, height: number, accent: number, holdAlpha: number): void {
    const hl = visual.hl
    const sprite = visual.highlight
    if (!this.layout.argon) {
      sprite.visible = false
      visual.tailLight.visible = false
      resetHoldHighlight(hl)
      return
    }
    if (hl.pressTime !== null && trackTimeMs < hl.pressTime) resetHoldHighlight(hl)
    if (holding) {
      if (hl.pressTime === null || hl.releaseTime !== null) {
        hl.pressAlpha = hl.alpha
        hl.pressTime = trackTimeMs
        hl.releaseTime = null
      }
    } else if (hl.pressTime !== null && hl.releaseTime === null) {
      hl.releaseTime = trackTimeMs
      hl.releaseAlpha = hl.alpha
    }
    const layerAlpha =
      hl.pressTime === null
        ? 0
        : argonHoldHitAlpha({ playTime: trackTimeMs, pressTime: hl.pressTime, releaseTime: hl.releaseTime, pressAlpha: hl.pressAlpha, releaseAlpha: hl.releaseAlpha })
    hl.alpha = layerAlpha
    hl.tint = lightenedTint(accent)
    sprite.tint = hl.tint
    // 77：高光与尾灯是长条的子件（`ArgonHoldBodyPiece`、`ArgonHoldNoteTailPiece`），长条判定之后的淡出乘在它们上面；层 alpha（`hl.alpha`）仍是层自己的。
    sprite.alpha = ARGON_HOLD_HIT_COLOUR_ALPHA * layerAlpha * holdAlpha
    sprite.visible = layerAlpha > 0
    sprite.position.set(x, top)
    sprite.width = width
    sprite.height = height
    // 尾件里还有一层同样的高光（`ArgonHoldNoteTailPiece.cs:67、:102-106`，与身体同相位）；位置与大小由 `placeArgonHold` 写。
    const tailLight = visual.tailLight
    tailLight.tint = hl.tint
    tailLight.alpha = sprite.alpha
    tailLight.visible = sprite.visible
  }

  /** 列的槽位色（令牌色，`argonPalette`）：双舞台各按自己的列数配色（`ManiaArgonSkinTransformer.cs:170`），所以取舞台内的序号。 */
  private argonAccentOf(column: number, perStageColumns: number): number {
    const local = column < perStageColumns ? column : column - perStageColumns
    return this.argonPalette.slots[argonColumnSlot(perStageColumns, local)]
  }

  /**
   * 内置外观（Argon）的单点（`ArgonNotePiece.cs`）：高 42、列宽、底边（上行是顶边）在时刻位置上，上行时整块上下翻（`:97-104` 的 `Scale = (1, −1)`）。
   * 两张同尺寸的图叠在一起：音符身（灰度，tint = 槽位色 `Lighten(0.1)`，再乘节拍色）和音符帽（白，tint = 节拍色）。时值着色开着时节拍色乘在整个音符上（`DrawableNote.cs:132`），
   * 所以槽位色 × 节拍色的乘法就是官方的乘法。
   */
  private placeArgonTap(visual: TapVisual, o: ManiaColumnObject, centreXLogical: number, widthLogical: number, relative: number, beatmap: Beatmap | null, perStageColumns: number): void {
    const layout = this.layout
    const gs = layout.gameScale
    const textures = this.argonTextures.note(widthLogical)
    const pos = toCanvas(layout, centreXLogical, scrollYLogical(layout, relative))
    const beat = this.partTint(beatmap, 'tap', o)
    const sprite = visual.sprite
    sprite.texture = textures.body
    sprite.anchor.set(0.5, 1)
    sprite.position.set(pos.x, pos.y)
    sprite.width = widthLogical * gs
    sprite.height = ARGON_NOTE_HEIGHT * gs
    sprite.scale.y = Math.abs(sprite.scale.y) * (layout.direction === 'up' ? -1 : 1)
    sprite.tint = argonMultiplyTint(argonLighten(this.argonAccentOf(o.column, perStageColumns), 0.1), beat)
    visual.cap.texture = textures.tapCap
    visual.cap.tint = beat
    visual.cap.visible = true
    visual.beatTint = beat
  }

  /**
   * 帽与身体用同一个变换（位置、锚点、枢轴、旋转、缩放、不透明度）：失败掉落只动 `sprite`，帽每帧照抄。
   * 只有一处不同：帽水平镜像（x 缩放与枢轴 x 取反）。帽图左右对称，画面不变；两张四边形的三角剖分对角线由重合变成交叉——
   * 重合时，600×900、DPR 2 下帽在那条对角线上丢掉约 1/4 的采样点，露出一条音符身颜色的细线（48i (a)）。
   */
  private syncTapCap(visual: TapVisual): void {
    const s = visual.sprite
    const c = visual.cap
    c.anchor.copyFrom(s.anchor)
    c.position.copyFrom(s.position)
    c.pivot.set(-s.pivot.x, s.pivot.y)
    c.rotation = s.rotation
    c.scale.set(-s.scale.x, s.scale.y)
    c.alpha = s.alpha
  }

  /**
   * 内置外观（Argon）的长条（`ArgonHoldNoteHeadPiece.cs`、`ArgonHoldBodyPiece.cs`、`ArgonHoldNoteTailPiece.cs`；几何见笔记 01b 第 12.3 节，从代码推出）：
   * 头与尾都是高 42、底边（上行是顶边）在各自时刻位置上的音符件；身体从头件的中线一直铺到尾件的中线（`DrawableHoldNote.cs:252-253`），被头、尾盖住两端。
   * 头件和单点同一套（身 + 帽，帽上的图标是圆头横条）；尾件是另一张图（阴影 + 暗底 + 渐变，全部烘在一张图里）；身体是一块纯色矩形（槽位色 `Darken(0.6)`），不乘节拍色（官方身体没有时值着色，`ArgonHoldBodyPiece.cs`）。
   * 按住高光画在身体上与尾件里（同相位）。头、尾各自按自己的时刻查节拍色。
   * `relativeHead` / `relativeTail` 是这一帧要画的位置（`holdNoteSpan` 已处理头钉在判定线与松手后放开，48h），这里不再钳位。
   * `alpha` 是长条判定之后的不透明度（77，`maniaHitState.ts`），头、头帽、身、尾与按住高光、尾灯一起乘上。
   */
  private placeArgonHold(
    visual: HoldVisual,
    o: Extract<ManiaColumnObject, { kind: 'hold' }>,
    centreXLogical: number,
    widthLogical: number,
    relativeHead: number,
    relativeTail: number,
    trackTimeMs: number,
    alpha: number,
    beatmap: Beatmap | null,
    perStageColumns: number,
  ): void {
    const layout = this.layout
    const gs = layout.gameScale
    const up = layout.direction === 'up'
    const sign = up ? -1 : 1
    const textures = this.argonTextures.note(widthLogical)
    const accent = this.argonAccentOf(o.column, perStageColumns)
    const headPos = toCanvas(layout, centreXLogical, scrollYLogical(layout, relativeHead))
    const tailPos = toCanvas(layout, centreXLogical, scrollYLogical(layout, relativeTail))
    const w = widthLogical * gs
    const noteH = ARGON_NOTE_HEIGHT * gs
    const headBeat = this.partTint(beatmap, 'holdHead', o)
    const tailBeat = this.partTint(beatmap, 'holdTail', o)

    const head = visual.head
    head.texture = textures.body
    head.anchor.set(0.5, 1)
    head.position.set(headPos.x, headPos.y)
    head.width = w
    head.height = noteH
    head.scale.y = Math.abs(head.scale.y) * sign
    head.tint = argonMultiplyTint(argonLighten(accent, 0.1), headBeat)
    const headCap = visual.headCap
    headCap.texture = textures.headCap
    headCap.anchor.set(0.5, 1)
    headCap.position.set(headPos.x, headPos.y)
    headCap.width = w
    headCap.height = noteH
    headCap.scale.y = Math.abs(headCap.scale.y) * sign
    // 头帽同单点的帽一样水平镜像（图左右对称，画面不变；与头身的三角剖分对角线交叉，48i (a)，见 `syncTapCap`）。
    headCap.scale.x = -Math.abs(headCap.scale.x)
    headCap.tint = headBeat
    headCap.visible = true

    const tail = visual.tail
    tail.texture = textures.tail
    tail.anchor.set(0.5, 1)
    tail.position.set(tailPos.x, tailPos.y)
    tail.width = w
    tail.height = noteH
    tail.scale.y = Math.abs(tail.scale.y) * sign
    tail.tint = argonMultiplyTint(accent, tailBeat)
    const tailLight = visual.tailLight
    tailLight.anchor.set(0.5, 1)
    tailLight.position.set(tailPos.x, tailPos.y)
    tailLight.width = w
    tailLight.height = noteH * ARGON_NOTE_ACCENT_RATIO
    tailLight.scale.y = Math.abs(tailLight.scale.y) * sign

    // 身体两端都收在件的中线：官方 bodyPiece 的高 = 长条高 − Head.Height / 2 + Tail.Height / 2、贴着头的中线起（`DrawableHoldNote.cs:252-253`），
    // 所以远端落在尾件的中线上；尾件远端那 7.56（阴影区，几乎透明）露出的是列背景，不是身体。
    const bodyTop = up ? headPos.y + noteH / 2 : tailPos.y - noteH / 2
    const bodyBottom = up ? tailPos.y + noteH / 2 : headPos.y - noteH / 2
    const bodyHeight = Math.max(0, bodyBottom - bodyTop)
    const body = visual.body
    body.texture = Texture.WHITE
    body.anchor.set(0.5, 0)
    body.position.set(headPos.x, bodyTop)
    body.width = w
    body.height = bodyHeight
    body.scale.y = Math.abs(body.scale.y)
    body.tint = argonDarken(accent, 0.6)

    head.alpha = headCap.alpha = body.alpha = tail.alpha = alpha
    visual.headBeatTint = headBeat
    visual.tailBeatTint = tailBeat
    this.updateHoldHighlight(visual, o.isHolding, trackTimeMs, headPos.x, bodyTop, w, bodyHeight, accent, alpha)
  }

  /**
   * 时值染色的颜色（`0xRRGGBB`，Pixi `tint`）：设置「时值染色」关（官方默认，`ManiaRulesetConfigManager.cs:26`）时恒白；
   * 开时按这个部件的时刻在当前生效计时点下的节拍分数查色。`beatSnapTimeFor` 给出部件用哪个时刻（长条身为 `null`，不上色）。
   */
  private partTint(beatmap: Beatmap | null, part: NotePart, o: ManiaColumnObject): number {
    if (!this.timingColouring || beatmap === null) return 0xffffff
    const time = beatSnapTimeFor(part, o)
    if (time === null) return 0xffffff
    return beatDivisorTintAt(beatmap.controlPoints, time)
  }

  /** 竖直翻转与锚点：先定缩放的符号，再让精灵朝 `extendsDown` 的方向伸（锚点 0 = 顶边，1 = 底边；符号为负时画面绕锚点翻到另一侧，所以锚点跟着换）。 */
  private orientVertical(sprite: Sprite, sign: 1 | -1, extendsDown: boolean): void {
    sprite.scale.y = Math.abs(sprite.scale.y) * sign
    sprite.anchor.y = extendsDown === sign > 0 ? 0 : 1
  }

  /**
   * 25e：ruleset 的输入通知（`ModeRenderer.onRulesetInput`）。按下记下这一列按下的游玩时间，松开清掉；键位区的按下态由它来
   * （官方每次按下键位区都换成按下态、松开复原：`LegacyKeyArea.cs:92-108`、`ArgonKeyArea.cs:184-230`）。点按音符、空按、长条按住一视同仁——
   * 渲染器只看「这一列的动作按下了没有」。列号超出当前列数的通知忽略（ruleset 自己也在越界时早退不发，这里是第二道）。
   */
  onRulesetInput(event: RulesetInputEvent<number>): void {
    const column = event.action
    if (!Number.isInteger(column) || column < 0) return
    this.pressedSinceMs[column] = event.type === 'press' ? event.timeMs : null
    // 39k：旧版列光与键位区的按下态另走墙钟（官方列背景与键位区挂游戏全局时钟，`Column.cs:113-114`；`LegacyColumnBackground.cs:80-101`、`LegacyKeyArea.cs:92-110`）。
    if (event.type === 'press') this.legacyStage.pressColumn(column, this.wallClock())
    else this.legacyStage.releaseColumn(column, this.wallClock())
    // 20j：内置外观（Argon）的键区与列背景叠层同样挂游戏全局时钟（`Column.cs:113-114`），每次按下、松开都触发，不看长条是否按住，回放也一样。
    if (event.type === 'press') this.argonStage.pressColumn(column, this.wallClock())
    else this.argonStage.releaseColumn(column, this.wallClock())
  }

  private renderKeyStrips(ruleset: ManiaRuleset, perStageColumns: number): void {
    const trackTimeMs = this.lastTrackTimeMs
    for (let column = 0; column < ruleset.stageSplit.effectiveTotalColumns; column++) {
      const sprite = this.keyStrips[column]
      if (!sprite) continue
      // 倒回到按下之前（seek 回去）：这次按下属于未来，丢弃（同 taiko 鼓面 `updateDrumFlash`）；那一帧由回放重新喂。
      let since = this.pressedSinceMs[column] ?? null
      if (since !== null && trackTimeMs < since) {
        this.pressedSinceMs[column] = null
        since = null
        this.legacyStage.releaseColumn(column, this.wallClock())
        this.argonStage.resetColumn(column)
      }
      if (this.layout.argon) {
        // 内置外观：键区是 `ManiaArgonStage` 的部件，旧的键图藏着；读数里「按下」仍是这一列的动作按下了没有。
        const record = this.columnReadings[column]
        if (record) record.keyPressed = since !== null
        continue
      }
      const { box, local } = this.stageBoxFor(column, perStageColumns)
      const centreXLogical = box.leftLogical + columnScreenXWithMargins(local, box.columnWidthsLogical, box.columnMarginsLogical)
      const legacyKeys = this.legacySource.components
      // 按下图不等第一次按下才挑选与催加载，否则第一次按下会闪一帧内置图。
      if (legacyKeys) this.planFor(column, perStageColumns, 'keyDown')
      // 旧版键位区在「这一列按下了」之外还带着松开后 80 ms 的复原延迟、80 ms 内再按下取消复原（`LegacyKeyArea.cs:92-110`，墙钟，`legacyPress.ts`）；
      // 内置键条按下就是按下、松开就复原。
      const pressed = since !== null || (legacyKeys && this.legacyStage.keyDown(column, this.wallClock()))
      const record = this.columnReadings[column]
      if (record) record.keyPressed = pressed
      const keyScale = this.paintColumnTexture(sprite, column, perStageColumns, pressed ? 'keyDown' : 'key')
      const keyColumnWidthLogical = box.columnWidthsLogical[local] ?? 0
      if (legacyKeys) {
        // D394（`LegacyKeyArea.cs:34-112`）：宽铺满列宽、高取图高，底边对齐列底往上画（上行贴列顶、翻转）；不再贴判定线往下画。
        const imageHeightLogical = keyScale === undefined ? KEY_STRIP_HEIGHT : sprite.texture.height / keyScale
        const spec = keyImageSpec({
          direction: this.layout.direction,
          columnTopY: this.layout.stageTopLogical,
          columnBottomY: this.layout.stageBottomLogical,
          columnWidthPx: keyColumnWidthLogical,
          textureHeightPx: imageHeightLogical,
        })
        const anchor = toCanvas(this.layout, centreXLogical, spec.y)
        sprite.anchor.set(0.5, spec.anchorY)
        sprite.position.set(anchor.x, anchor.y)
        sprite.width = spec.widthPx * this.layout.gameScale
        sprite.height = spec.heightPx * this.layout.gameScale
        sprite.scale.y = Math.abs(sprite.scale.y) * spec.scaleY
        continue
      }
      const pos = toCanvas(this.layout, centreXLogical, this.layout.hitLineYLogical)
      sprite.anchor.set(0.5, 0)
      sprite.position.set(pos.x, pos.y)
      // 39d 修复轮 3：导入皮肤时按整列宽画（无 0.9 折扣，`LegacyKeyArea.cs:55-56`），默认皮肤
      // 保留既有的 ×0.9（本仓自己的默认几何设计，非官方数字）。
      sprite.width = keyScale === undefined ? keyColumnWidthLogical * this.layout.gameScale * 0.9 : keyColumnWidthLogical * this.layout.gameScale
      sprite.height = keyScale === undefined ? KEY_STRIP_HEIGHT * this.layout.gameScale : (sprite.texture.height / keyScale) * this.layout.gameScale
      // 20b：键条（判定线的载体）在 Up 时整体翻转、往判定线的上方伸（旧版键区 `LegacyKeyArea.cs:76-88`，内置图同样镜像）。
      sprite.scale.y = Math.abs(sprite.scale.y) * (this.layout.direction === 'up' ? -1 : 1)
    }
  }

  private acquireTap(): TapVisual {
    const pooled = this.tapPool.pop()
    if (pooled) {
      pooled.sprite.visible = true
      return pooled
    }
    const sprite = new Sprite(getSkinTextureSync('mania-note-normal'))
    sprite.anchor.set(0.5)
    const cap = new Sprite(Texture.WHITE)
    cap.label = 'mania-note-cap'
    cap.anchor.set(0.5, 1)
    cap.visible = false
    this.notesContent.addChild(sprite, cap)
    return { sprite, cap, beatTint: 0xffffff }
  }

  private releaseTap(visual: TapVisual): void {
    visual.sprite.visible = false
    visual.sprite.alpha = 1
    visual.sprite.tint = 0xffffff
    visual.cap.visible = false
    visual.cap.alpha = 1
    visual.cap.tint = 0xffffff
    visual.beatTint = 0xffffff
    // 21e 1b-B2：失败掉落写在精灵上的枢轴、位置、旋转、缩放回恒等（不清纹理：回池不等于销毁）。
    resetFailDropTarget(visual.sprite)
    resetFailDropTarget(visual.cap)
    this.tapPool.push(visual)
  }

  private acquireHold(): HoldVisual {
    const pooled = this.holdPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const head = new Sprite(getSkinTextureSync('mania-note-head'))
    const body = new Sprite(getSkinTextureSync('mania-note-body'))
    const tail = new Sprite(getSkinTextureSync('mania-note-tail'))
    const highlight = new Sprite(Texture.WHITE)
    head.anchor.set(0.5, 0)
    tail.anchor.set(0.5, 1)
    body.anchor.set(0.5, 0)
    highlight.anchor.set(0.5, 0)
    highlight.blendMode = 'add'
    highlight.visible = false
    // 内置外观（Argon）：头的帽，和尾件里的高光（加色的白块，位置与大小跟尾件的强调区）。
    const headCap = new Sprite(Texture.WHITE)
    headCap.anchor.set(0.5, 1)
    headCap.visible = false
    const tailLight = new Sprite(Texture.WHITE)
    tailLight.anchor.set(0.5, 1)
    tailLight.blendMode = 'add'
    tailLight.visible = false
    // 高光在长条身之上、头尾之下（官方 `ArgonHoldBodyPiece` 把 hittingLayer 放在身体里，头尾是另外的部件）；尾件的高光在尾件之上。
    container.addChild(body, highlight, tail, tailLight, head, headCap)
    this.notesContent.addChild(container)
    return {
      container,
      head,
      body,
      tail,
      highlight,
      hl: { pressTime: null, pressAlpha: 0, releaseTime: null, releaseAlpha: 0, alpha: 0, tint: 0xffffff },
      headCap,
      tailLight,
      headBeatTint: 0xffffff,
      tailBeatTint: 0xffffff,
    }
  }

  private releaseHold(visual: HoldVisual): void {
    visual.container.visible = false
    visual.head.alpha = visual.body.alpha = visual.tail.alpha = visual.headCap.alpha = 1
    visual.head.tint = visual.body.tint = visual.tail.tint = visual.headCap.tint = 0xffffff
    visual.highlight.visible = false
    visual.headCap.visible = false
    visual.tailLight.visible = false
    visual.headBeatTint = visual.tailBeatTint = 0xffffff
    resetHoldHighlight(visual.hl)
    resetFailDropTarget(visual.container)
    this.holdPool.push(visual)
  }

  private acquireBarLine(): BarLineVisual {
    const pooled = this.barLinePool.pop()
    if (pooled) {
      pooled.sprite.visible = true
      return pooled
    }
    const sprite = new Sprite(getSkinTextureSync('mania-stage-hint'))
    sprite.anchor.set(0.5)
    sprite.height = BAR_LINE_BUILTIN_HEIGHT
    this.barLineLayer.addChild(sprite) // 22h-2：小节线在音符层之下（不被 HD / CO 遮罩，对应官方 barLineContainer 在 HOC 之外）
    return { sprite, lineIndex: -1, stageIndex: 0, legacyLook: false, leftAnchor: null, rightAnchor: null }
  }

  private releaseBarLine(visual: BarLineVisual): void {
    visual.sprite.visible = false
    visual.sprite.alpha = 1
    if (visual.leftAnchor !== null) visual.leftAnchor.visible = false
    if (visual.rightAnchor !== null) visual.rightAnchor.visible = false
    // 21e 1b-B2：复原掉落写的枢轴、位置、旋转、缩放。小节线的高度只在建的时候设一次（`height = 2`），而 `resetFailDropTarget` 会把缩放置 1，所以这里补回来。
    resetFailDropTarget(visual.sprite)
    if (visual.legacyLook) {
      visual.sprite.texture = getSkinTextureSync('mania-stage-hint')
      visual.sprite.tint = 0xffffff
      visual.legacyLook = false
    }
    visual.sprite.height = BAR_LINE_BUILTIN_HEIGHT
    this.barLinePool.push(visual)
  }

  dispose(): void {
    for (const v of this.assignedTaps.values()) this.releaseTap(v)
    this.assignedTaps.clear()
    while (this.tapPool.length > 0) {
      const v = this.tapPool.pop()!
      v.sprite.destroy()
      v.cap.destroy()
    }

    for (const v of this.assignedHolds.values()) this.releaseHold(v)
    this.assignedHolds.clear()
    while (this.holdPool.length > 0) {
      const v = this.holdPool.pop()!
      v.container.destroy({ children: false })
      v.head.destroy()
      v.body.destroy()
      v.tail.destroy()
      v.highlight.destroy()
      v.headCap.destroy()
      v.tailLight.destroy()
    }

    // 218：在场的小节线不走 `releaseBarLine`——它为复用而还原默认纹理，要同步取「在用的」皮肤纹理；销毁时精灵马上没了，用不着还原，
    // 而销毁发生在退出之后的空闲时段（213），那时谱面层 / 皮肤可能已经换了、新一套没预载，取就抛 `not preloaded`。销毁路径不读皮肤。
    for (const v of this.assignedBarLines.values()) v.sprite.destroy({ children: true })
    this.assignedBarLines.clear()
    while (this.barLinePool.length > 0) {
      const v = this.barLinePool.pop()!
      v.sprite.destroy({ children: true })
    }
    this.barLineLayer.mask = null
    this.barClip?.destroy()
    this.barClip = null
    this.barLineLayer.destroy({ children: false })

    for (const sprite of this.keyStrips) sprite.destroy()
    this.keyStrips.length = 0

    // 22h-2：钩子成对卸载；遮罩与 FL 先销毁；音符层此时已空（上面逐个销毁的子节点销毁时已从它摘下）。
    for (const unsubscribe of this.unsubscribeSettings) unsubscribe()
    this.unsubscribeSettings.length = 0
    this.removeVisibilityHook()
    this.removeFailDropHook()
    this.failPivots.clear()
    this.cover?.dispose()
    this.flField?.dispose()
    this.noteClip?.destroy()
    this.noteClip = null
    this.legacyStage.dispose()
    this.argonStage.dispose()
    this.argonTextures.dispose()
    this.notesContent.destroy({ children: false })
    this.notesLayer.destroy({ children: false })
    // 20h 段 3：判定层与它的池。池里的视觉随层销毁（children: true）；被持有的那些先放回池，层销毁时一并销毁。
    for (let stage = 0; stage < 2; stage++) {
      this.judgementShown[stage] = null
      this.judgementLive[stage]!.length = 0
      this.judgementPool(stage).length = 0
    }
    for (const layer of this.judgementLayers) layer.destroy({ children: true })
    // 39h 第一阶段：列背景层与测试钩子成对拆（钩子在构造函数里挂）。
    this.columnLayer.destroy({ children: true })
    this.columnGraphics.length = 0
    this.paintDrawn = new Float64Array(0)
    this.columnReadings.length = 0
    this.activeColumns = 0
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      delete (window as unknown as { __owManiaColumns?: unknown }).__owManiaColumns
      delete (window as unknown as { __owManiaScroll?: unknown }).__owManiaScroll
      delete (window as unknown as { __owManiaJudgements?: unknown }).__owManiaJudgements
      delete (window as unknown as { __owManiaLegacy?: unknown }).__owManiaLegacy
      delete (window as unknown as { __owManiaArgon?: unknown }).__owManiaArgon
    }
  }

  /** 单测用：换掉墙钟（缺省 `performance.now`）。 */
  setWallClockSource(source: () => number): void {
    this.wallClock = source
  }

  /** 测试用只读访问：渲染器挂舞台的那个 Container（只给单测数 Pixi 对象用，渲染路径不读它）。 */
  stageForTest(): Container {
    return this.stage
  }

  // ---- 20h 段 3：判定字 ----

  /** 判定字的池（按舞台各一条）。 */
  private judgementPool(stage: number): JudgementVisual[] {
    return this.judgementPools[stage]!
  }

  /** 旧版判定贴图的文件名：导入的 `skin.ini` 里写了 `Hit*` 自定义名就用它，没写用官方默认名（`ManiaLegacySkinTransformer.cs:195-196`）。 */
  private legacyFileNameOf(result: HitResult): string {
    const { key, fileName } = legacyHitOf(result)
    return this.currentSkinConfig?.hitFilenames?.[key] ?? fileName
  }

  /** 导入的皮肤配置变了，就催一下六档判定贴图的解码：之后第一次判定时它们已经在内存里，不会先画成自绘文字。 */
  private ensureJudgementFrames(skinConfig: LegacyManiaSkinConfig | null): void {
    if (skinConfig === null || skinConfig === this.judgementFramesFor) return
    this.judgementFramesFor = skinConfig
    for (const result of JUDGEMENT_RESULTS) ensureSkinFrameVisual(this.legacyFileNameOf(result))
  }

  /** 环与旧版 Miss 转角的随机源（裁定 9）。生产用 `Math.random`（官方是 FW 的全局 RNG，不可复现）；单测用固定序列。 */
  setJudgementRandomSource(next: () => number): void {
    this.judgementRandom = next
  }

  /**
   * 20h 段 3：判定字的每帧派生（render 里在音符之后调）。
   * 每个舞台：从判定栈栈顶往下，取第一条「处理时刻 ≤ 当前时刻、列属于该舞台、出字」的条目——即官方 `Stage.OnNewResult` 的
   * `Clear(false)` 之后剩下的那一条（最新的、且已经发生的）。不缓存、不做事件驱动：seek 之后栈已经撤回，派生结果自然跟着变。
   * 分配：扫描只按下标读引用，不建对象；每帧的帧值由 `judgementFrameInto` 原地写进本视觉的 `frame`，件中心的参数由 `judgementCentreArgs` 原地写（都不建对象）。换条目时的环数组与旧版转角是那一次的新值（不是每帧）。
   * 唯一仍每帧分配的是 `toCanvas` 返回的坐标对象（既有写法，本段没动）。
   */
  private renderJudgements(ruleset: ManiaRuleset, trackTimeMs: number, perStageColumns: number, stageCount: 1 | 2): void {
    const pick = this.judgementPick
    pick[0] = null
    pick[1] = null
    let open = stageCount
    for (let i = ruleset.judgementCount - 1; i >= 0 && open > 0; i--) {
      const entry = ruleset.judgementAt(i)
      if (entry === undefined || entry.column === undefined) continue
      // 与 columns.ts 的 stageAndLocalColumn 同一条规则（列号小于每舞台列数的属于舞台 0）；内联，免得每个条目新建结果对象。
      const stage = entry.column < perStageColumns ? 0 : 1
      if (stage >= stageCount || pick[stage] !== null) continue
      // 订正 3：长条本身与身体的判定（IgnoreHit / IgnoreMiss / ComboBreak）不出字，也不清掉上一条。
      if (judgementText(entry.result.type) === null) continue
      // 订正 4：起点是处理时刻（judgementProcessedTimeMs，即官方 JudgementResult.TimeAbsolute），不是 judgedAtMs。
      if (judgementProcessedTimeMs(entry.result) > trackTimeMs) continue
      pick[stage] = entry
      open--
    }
    for (let stage = 0; stage < 2; stage++) this.updateJudgementStage(stage, pick[stage] ?? null, trackTimeMs)
  }

  /** 一个舞台的判定字：条目变了就换视觉（旧的回池，新的从池里取并配置），然后按当前时刻定位。 */
  private updateJudgementStage(stage: number, entry: JudgementStackEntry | null, trackTimeMs: number): void {
    const held = this.judgementShown[stage] ?? null
    if (entry === null) {
      if (held !== null) {
        this.releaseJudgementVisual(held)
        this.judgementShown[stage] = null
      }
      return
    }
    let visual = held
    if (visual === null || visual.entry !== entry) {
      if (visual !== null) this.releaseJudgementVisual(visual)
      visual = this.acquireJudgementVisual(stage)
      this.configureJudgementVisual(visual, entry, stage)
      this.judgementShown[stage] = visual
    }
    this.placeJudgementVisual(visual, trackTimeMs)
  }

  /** 池里有就取，没有才新建（稳态下不新建）。件挂在本舞台的判定层上。 */
  private acquireJudgementVisual(stage: number): JudgementVisual {
    const pooled = this.judgementPool(stage).pop()
    if (pooled !== undefined) {
      pooled.piece.visible = true
      this.judgementLive[stage]!.push(pooled)
      return pooled
    }
    const piece = new Container()
    piece.label = `mania-judgement-stage-${stage}`
    const holder = new Container()
    holder.label = 'mania-judgement-child'
    const text = new Text({ text: '', style: { fill: 0xffffff, fontFamily: canvasFontFamily(), fontWeight: 'normal', fontSize: JUDGEMENT_FONT_LOGICAL } })
    text.anchor.set(0.5)
    const sprite = new Sprite()
    sprite.anchor.set(0.5)
    sprite.visible = false
    holder.addChild(text, sprite)
    piece.addChild(holder)
    this.judgementLayers[stage]!.addChild(piece)
    const visual: JudgementVisual = {
      piece,
      holder,
      text,
      sprite,
      rings: [],
      stage,
      entry: null,
      result: HitResult.Miss,
      family: 'argon',
      processedMs: 0,
      tint: 0xffffff,
      missRotationDeg: 0,
      ringSpecs: [],
      ringsActive: 0,
      frames: [],
      frameScale: 1,
      shownFrame: -1,
      appliedScale: Number.NaN,
      frame: { scale: 1, childScale: 1, alpha: 0, offsetY: 0, rotationDeg: 0, ringAlpha: 0, ringTravelFraction: 0 },
    }
    this.judgementLive[stage]!.push(visual)
    return visual
  }

  /** 回池前复位 alpha、scale、rotation（件与子件），隐藏环与文字，丢掉对条目的引用（回池不等于销毁：纹理与 Pixi 对象留着）。 */
  private releaseJudgementVisual(v: JudgementVisual): void {
    const live = this.judgementLive[v.stage]!
    const at = live.indexOf(v)
    if (at >= 0) live.splice(at, 1)
    v.piece.visible = false
    v.piece.alpha = 1
    v.piece.scale.set(1)
    v.piece.rotation = 0
    v.holder.scale.set(1)
    v.sprite.visible = false
    for (const ring of v.rings) ring.visible = false
    v.ringsActive = 0
    v.entry = null
    v.frames = []
    v.shownFrame = -1
    v.appliedScale = Number.NaN
    this.judgementPool(v.stage).push(v)
  }

  /** 条目换了：按它的结果与当前皮肤写定外观（family、颜色、文字或帧图、环的几何与随机值）。每条只做一次，不在每帧做。 */
  private configureJudgementVisual(v: JudgementVisual, entry: JudgementStackEntry, stage: number): void {
    const result = entry.result.type
    // 外观支（20j 票面 L12）：内置还是导入只用 `legacyColumnsActive()` 这一个谓词判；39k 段 C 只改那一处。
    const family: JudgementFamily = this.legacyColumnsActive() ? 'legacy' : 'argon'
    v.entry = entry
    v.stage = stage
    v.result = result
    v.family = family
    v.processedMs = judgementProcessedTimeMs(entry.result)
    v.tint = this.judgementTint(result)
    v.piece.visible = true
    // 旧版 Miss 的转角：每条一次，区间 ±5.73 度（LegacyManiaJudgementPiece.cs:86，RNG.NextSingle(-5.73f, 5.73f)）。
    v.missRotationDeg = family === 'legacy' && result === HitResult.Miss ? -LEGACY_MISS_ROTATION_HALF_DEG + 2 * LEGACY_MISS_ROTATION_HALF_DEG * this.judgementRandom() : 0
    // Argon 的环（ArgonJudgementPiece.cs:127-151）：每个环先取角度、再取距离（judgementRings 内部的顺序照官方）。
    v.ringSpecs = family === 'argon' ? judgementRings({ result, randomUnit: () => this.judgementRandom() }) : []
    this.drawJudgementRings(v)
    if (family === 'argon') {
      v.frames = []
      v.sprite.visible = false
      this.showJudgementText(v, judgementText(result) ?? '')
      return
    }
    // 旧版：导入的皮肤有这一档的图就用帧图（位置、动画照旧版件）；没有就换成本仓自绘的文字，仍是旧版件的位置与动画（裁定 4，版权边界：不用 classic 的贴图）。
    const name = this.legacyFileNameOf(result)
    const visual = tryGetSkinFrameVisualSync(name)
    if (visual === undefined) ensureSkinFrameVisual(name)
    if (visual) {
      v.frames = visual.frames
      v.frameScale = visual.scale
      v.shownFrame = -1
      v.sprite.visible = true
      v.text.visible = false
    } else {
      v.frames = []
      v.frameScale = 1
      v.sprite.visible = false
      this.showJudgementText(v, judgementText(result) ?? '')
    }
  }

  /** 文字：Argon 是 Additive（`ArgonJudgementPiece.cs:67`），旧版自绘文字是 Normal；颜色都走令牌（无彩色再 tint，见 `create()`）。 */
  private showJudgementText(v: JudgementVisual, text: string): void {
    v.text.visible = true
    v.text.text = text
    v.text.tint = v.tint
    v.text.blendMode = v.family === 'argon' ? 'add' : 'normal'
  }

  /** 环：画成描边圆（几何在逻辑单位里，gameScale 在 restyle 里乘）。RingPiece 是 Masking 的圆、BorderThickness 从外缘向内
   *  （`ArgonJudgementPiece.cs:176-196`），即外半径 size/2、宽 thickness 的一圈；描边中心半径取 外半径 − thickness/2。 */
  private drawJudgementRings(v: JudgementVisual): void {
    v.ringsActive = v.ringSpecs.length
    for (let r = 0; r < v.ringsActive; r++) {
      let ring = v.rings[r]
      if (ring === undefined) {
        ring = new SmoothShapes()
        ring.blendMode = 'add'
        v.piece.addChild(ring)
        v.rings.push(ring)
      }
      const spec = v.ringSpecs[r]!
      ring.clear()
      ring.ring(0, 0, spec.size / 2 - spec.thickness / 2, spec.thickness, { color: 0xffffff })
      ring.tint = v.tint
      ring.visible = true
    }
  }

  /** 按 gameScale 写进 Pixi 的尺寸：字号 28 × gameScale、字距 10 × gameScale（Argon）、帧图除以它的 @2x 倍率、环乘 gameScale。
   *  只在条目换了或画布尺寸变了时做（`appliedScale` 对比），不在每帧做。 */
  private restyleJudgementVisual(v: JudgementVisual, gs: number): void {
    v.appliedScale = gs
    v.text.style.fontSize = JUDGEMENT_FONT_LOGICAL * gs
    v.text.style.letterSpacing = v.family === 'argon' ? JUDGEMENT_SPACING_LOGICAL * gs : 0
    v.sprite.scale.set(gs / v.frameScale)
    for (const ring of v.rings) ring.scale.set(gs)
  }

  /**
   * 按当前时刻定位与设值（每帧）。年龄不在 [0, 寿命) 的隐藏（`piece.visible`）。
   * 件：位置（`judgementCentreY` + 漂移）、scale、alpha、旋转；子件：scale；旧版帧图按 50 ms 换帧；环：角度 × 距离 × 飞出比例。
   * 方向读设置「滚动方向」（Up 时判定线与件中心都镜像；Miss 的竖直漂移不随方向翻转，官方不翻）。
   */
  private placeJudgementVisual(v: JudgementVisual, trackTimeMs: number): void {
    const layout = this.layout
    const gs = layout.gameScale
    const ageMs = trackTimeMs - v.processedMs
    const alive = ageMs >= 0 && ageMs < judgementLifetimeMs(v.family)
    v.piece.visible = alive
    if (!alive) return
    if (v.appliedScale !== gs) this.restyleJudgementVisual(v, gs)
    const f = v.frame
    judgementFrameInto(f, { result: v.result, family: v.family, ageMs, legacyMissRotationDeg: v.missRotationDeg })
    const box = layout.stages[v.stage] ?? layout.stages[0]!
    const xLogical = box.leftLogical + box.widthLogical / 2
    // 判定线已随方向取过镜像（`createLayout`）；判定字与音符读同一个方向（设置「滚动方向」，D410）。
    const centreArgs = this.judgementCentreArgs
    centreArgs.direction = layout.direction
    centreArgs.family = v.family
    centreArgs.hitLineY = layout.hitLineYLogical
    centreArgs.scorePosition = this.currentSkinConfig?.scorePosition ?? 0
    // 48i：旧版判定字的锚点跟着内容框走（内容框照官方填满画布，高度可以不是 768，见 `judgementCentreY`）。
    centreArgs.frameHeight = layout.frameHeight
    centreArgs.hitPosition = this.currentSkinConfig?.hitPosition ?? 0
    const centreY = judgementCentreY(centreArgs)
    const pos = toCanvas(layout, xLogical, centreY + f.offsetY)
    v.piece.position.set(pos.x, pos.y)
    v.piece.scale.set(f.scale)
    v.piece.alpha = f.alpha
    v.piece.rotation = (f.rotationDeg * Math.PI) / 180
    v.holder.scale.set(f.childScale)
    if (v.frames.length > 0) {
      const index = legacyFrameIndex(ageMs, v.frames.length)
      if (index !== v.shownFrame) {
        v.sprite.texture = v.frames[index]!
        v.shownFrame = index
      }
    }
    for (let r = 0; r < v.rings.length; r++) {
      const ring = v.rings[r]!
      if (r >= v.ringsActive) {
        ring.visible = false
        continue
      }
      const spec = v.ringSpecs[r]!
      const distance = spec.distance * f.ringTravelFraction
      ring.position.set(Math.cos(spec.angleRad) * distance * gs, Math.sin(spec.angleRad) * distance * gs)
      ring.alpha = f.ringAlpha
      ring.visible = true
    }
  }

  /** 读数钩子 `window.__owManiaArgon` 的实现（调用时才分配）。 */
  private readArgon(): ManiaArgonReading {
    const layout = this.layout
    const gs = layout.gameScale
    const y = (logical: number): number => layout.gameOffsetY + logical * gs
    const clipOf = (clip: Graphics | null, owner: Container): ManiaArgonReading['noteClip'] =>
      clip !== null && owner.mask === clip
        ? { left: clip.position.x, top: clip.position.y, right: clip.position.x + clip.scale.x, bottom: clip.position.y + clip.scale.y }
        : null
    return {
      active: layout.argon,
      stageTopY: y(layout.stageTopLogical),
      stageBottomY: y(layout.stageBottomLogical),
      hitLineY: y(layout.hitLineYLogical),
      scrollLength: layout.scrollLengthLogical * gs,
      noteClip: clipOf(this.noteClip, this.notesContent),
      barClip: clipOf(this.barClip, this.barLineLayer),
      layers: this.stage.children.map((c) => c.label ?? ''),
      stage: layout.argon ? this.argonStage.snapshot() : null,
    }
  }

  /** 读数钩子 `window.__owManiaLegacy` 的实现（调用时才分配）。 */
  private readLegacy(): ManiaLegacyReading {
    const version = this.legacyVersion()
    const clip = this.noteClip
    const noteClip =
      clip !== null && this.legacySource.components && this.notesContent.mask === clip
        ? { left: clip.position.x, top: clip.position.y, right: clip.position.x + clip.scale.x, bottom: clip.position.y + clip.scale.y }
        : null
    const keyArea = this.legacySource.components
      ? {
          layer: (this.keyStrips.length > 0 && this.stage.getChildIndex(this.keyStrips[0]!) > this.stage.getChildIndex(this.notesLayer) ? 'above' : 'under') as 'above' | 'under',
          strips: this.keyStrips.map((sprite, column) => ({
            column,
            visible: sprite.visible,
            x: sprite.position.x,
            y: sprite.position.y,
            anchorY: sprite.anchor.y,
            width: sprite.width,
            height: sprite.height,
            scaleSign: (sprite.scale.y < 0 ? -1 : 1) as 1 | -1,
          })),
        }
      : null
    return {
      source: this.legacySource.source,
      components: this.legacySource.components,
      version: version ?? null,
      noteClip,
      stage: this.legacySource.components ? this.legacyStage.snapshot() : null,
      keyArea,
    }
  }

  /** 读数钩子 `window.__owManiaScroll` 的实现（调用时才分配）。 */
  private readScroll(): ManiaScrollReading {
    const layout = this.layout
    const sign = (sprite: Sprite): 1 | -1 => (sprite.scale.y < 0 ? -1 : 1)
    const hitLineY = layout.gameOffsetY + layout.hitLineYLogical * layout.gameScale
    // 内置外观（Argon）的键区是舞台部件：灰线的外缘就是判定线，上行时整块翻转（`ArgonKeyArea.cs:170-180`）；这里给出它的锚点 y 与翻转符号，旧的键图藏着。
    const argon = layout.argon
    const keyStrips = this.keyStrips.map((sprite, column) =>
      argon ? { y: hitLineY, scaleSign: (layout.direction === 'up' ? -1 : 1) as 1 | -1, visible: column < this.activeColumns } : { y: sprite.position.y, scaleSign: sign(sprite), visible: sprite.visible },
    )
    const barLines: Array<ManiaScrollReading['barLines'][number]> = []
    for (const visual of this.assignedBarLines.values()) {
      const sprite = visual.sprite
      const anchor = visual.leftAnchor
      const anchorsOn = anchor !== null && anchor.visible
      barLines.push({
        line: visual.lineIndex,
        stage: visual.stageIndex,
        y: sprite.position.y,
        alpha: sprite.alpha,
        height: sprite.height,
        tint: sprite.tint,
        anchors: { visible: anchorsOn, alpha: anchorsOn ? anchor.alpha * sprite.alpha : 0, width: anchorsOn ? anchor.texture.width * anchor.scale.x * Math.abs(sprite.scale.x) : 0 },
      })
    }
    const all = this.lastRuleset ? this.lastRuleset.columnObjects : []
    const taps: Array<ManiaScrollReading['taps'][number]> = []
    for (const [index, v] of this.assignedTaps) {
      taps.push({
        index,
        y: v.sprite.position.y,
        scaleSign: sign(v.sprite),
        tint: argon ? v.beatTint : v.sprite.tint,
        bodyTint: v.sprite.tint,
        x: v.sprite.position.x,
        width: v.sprite.width,
        height: v.sprite.height,
        alpha: v.sprite.alpha,
        cap: argon && v.cap.visible ? capReading(v.cap, v.sprite) : null,
      })
    }
    const holds: Array<ManiaScrollReading['holds'][number]> = []
    for (const [index, v] of this.assignedHolds) {
      const o = all[index]
      if (o?.kind !== 'hold') continue
      holds.push({
        index,
        x: v.head.position.x,
        width: v.head.width,
        headHeight: v.head.height,
        tailHeight: v.tail.height,
        headY: v.head.position.y,
        tailY: v.tail.position.y,
        headScaleSign: sign(v.head),
        tailScaleSign: sign(v.tail),
        headTint: argon ? v.headBeatTint : v.head.tint,
        tailTint: argon ? v.tailBeatTint : v.tail.tint,
        headBodyTint: v.head.tint,
        tailBodyTint: v.tail.tint,
        headHit: o.headResult !== null && isHit(o.headResult),
        droppedAtMs: o.droppedHoldAtMs,
        headCap: argon && v.headCap.visible ? capReading(v.headCap, v.head) : null,
        bodyTopY: v.body.position.y,
        bodyHeight: v.body.height,
        bodyScaleSign: sign(v.body),
        bodyTint: v.body.tint,
        headAlpha: v.head.alpha,
        bodyAlpha: v.body.alpha,
        tailAlpha: v.tail.alpha,
        highlight: { alpha: v.highlight.alpha, layerAlpha: v.hl.alpha, tint: v.highlight.tint, visible: v.highlight.visible, pressTime: v.hl.pressTime, releaseTime: v.hl.releaseTime },
      })
    }
    return {
      speed: this.scrollSpeed,
      direction: layout.direction,
      timingColouring: this.timingColouring,
      trackTimeMs: this.lastTrackTimeMs,
      timeRangeMs: this.timeRangeMs,
      hitLineY,
      keyStrips,
      barLines,
      taps,
      holds,
    }
  }

  /** 读数钩子 `window.__owManiaJudgements` 的实现：每个舞台所有可见的判定件（在判定层里、`visible` 且 `alpha > 0`）。
   *  正常情况下每舞台至多一条：新判定进来时旧件已回池。旧件没释放、叠在一起时这里会列出多条，「同一舞台连判」的断言靠它抓住。 */
  private readJudgements(): ManiaJudgementReading[] {
    const out: ManiaJudgementReading[] = []
    for (let stage = 0; stage < 2; stage++) {
      for (const v of this.judgementLive[stage]!) {
        if (v.entry === null || v.piece.parent !== this.judgementLayers[stage] || !v.piece.visible || v.piece.alpha <= 0) continue
        const framed = v.frames.length > 0
        out.push({
          stage,
          result: v.result,
          text: judgementText(v.result) ?? '',
          family: v.family,
          artwork: framed ? 'frames' : 'text',
          frame: framed ? v.shownFrame : -1,
          visible: v.piece.visible,
          x: v.piece.position.x,
          y: v.piece.position.y,
          scale: v.piece.scale.x,
          childScale: v.holder.scale.x,
          alpha: v.piece.alpha,
          rotationRad: v.piece.rotation,
          rotationDeg: (v.piece.rotation * 180) / Math.PI,
          tint: framed ? v.sprite.tint : v.text.tint,
          ageMs: this.lastTrackTimeMs - v.processedMs,
          lifetimeMs: judgementLifetimeMs(v.family),
          rings: v.rings.slice(0, v.ringsActive).map((ring) => ({ x: ring.position.x, y: ring.position.y, alpha: ring.alpha })),
        })
      }
    }
    return out
  }

  /** 22h-2 测试钩子 `window.__owVisibility()` 的读数（见 `visibilityHook.ts`）：真实 Pixi 状态，调用时才分配。 */
  private visibilitySnapshot(): VisibilitySnapshot {
    const objects: VisibilityObjectReading[] = []
    const all = this.lastRuleset ? this.lastRuleset.columnObjects : []
    for (const [index, v] of this.assignedTaps) {
      const o = all[index]
      if (!o || o.kind !== 'tap') continue
      objects.push({ kind: 'tap', index, time: o.time, alpha: v.sprite.alpha, visible: v.sprite.visible, x: v.sprite.position.x, y: v.sprite.position.y, column: o.column })
    }
    for (const [index, v] of this.assignedHolds) {
      const o = all[index]
      if (!o || o.kind !== 'hold') continue
      objects.push({ kind: 'hold', index, time: o.headTime, alpha: v.head.alpha, visible: v.container.visible, x: v.head.position.x, y: v.head.position.y, column: o.column })
    }
    return {
      mode: 'mania',
      trackTimeMs: this.lastTrackTimeMs,
      hidden: this.visibility.hidden,
      objects,
      flashlight: this.flField && this.flDriver ? { ...this.flField.snapshot(), targetSizeUnits: this.flDriver.target } : null,
      cover: this.cover ? this.cover.snapshot() : null,
    }
  }
}
