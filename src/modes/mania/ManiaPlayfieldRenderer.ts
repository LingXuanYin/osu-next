// mania playfield 的 Pixi 渲染器：把 `ManiaRuleset.columnObjects` 的只读快照画成下落音符/长条，
// 双舞台并排渲染（20 号票正文"双舞台渲染能力必做"），判定线收敛成官方的静态形态（不做归档那种
// 呼吸效果），叠加小节线与时值染色。**绿线 SV 完全在这里消费**——`ManiaRuleset` 从不 import
// `scrollAlgorithm.ts`（见该文件类头注释），本渲染器自己从 `ManiaRuleset.beatmap` 重新构造
// `ScrollPositioner`/`generateBarLines`，这是"画在哪"与"判几分/什么时候判"两条完全独立管线在
// 本仓库的落点。
//
// **可视对象一律池化复用，稳态每帧零新分配**（20 号票正文验收条件，逐条对齐 `OsuPlayfieldRenderer.ts`
// 头注释同一套不变量）：`acquireTap`/`acquireHold`/`acquireBarLine` 是仅有的会 `new` 出 Pixi 对象
// 的地方，且只在各自的池空时才发生；`release*` 把对象放回池前先做同步重置。销毁遵守"皮肤纹理
// 共享、自烘几何自毁"——这里全部是皮肤纹理 Sprite（无自烘 Graphics），`destroy()` 用默认参数。

import { Container, Sprite } from 'pixi.js'
import { ManiaRuleset, type ManiaColumnObject, type ManiaInputEvent } from './ManiaRuleset.ts'
import { getSkinTexture, getSkinTextureSync, getSkinTextureScale } from './skinTextureBridge.ts'
import { columnScreenXFromWidths, sliceStageColumnWidths, stageAndLocalColumn, stageWidthFromColumnWidths } from './columns.ts'
import { resolveManiaSkinConfig } from './maniaSkinConfig.ts'
import type { LegacyManiaSkinConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'
import { createScrollPositioner, type ScrollPositioner } from './scrollAlgorithm.ts'
import { generateBarLines, type BarLine } from './barLines.ts'
import { closestBeatDivisor, divisorTint } from './beatSnapColour.ts'
import { GAME_AREA_SIZE } from '../../engine/PlayfieldTransform.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'
import type { Beatmap } from '../../beatmap/types.ts'

/** 逻辑单位：与 `PlayfieldTransform.ts` 的 `GAME_AREA_SIZE`（1024x768）同一套虚拟坐标系，
 *  但 mania 自己的舞台盒子——这是本模块"从零写"的版式（`columns.ts` 头注释同一条理由：
 *  07 号票的 HUD 稿显式把 playfield 列布局排除在外）。 */
const LOGICAL_COLUMN_WIDTH = 90
const STAGE_GAP = 60
const STAGE_TOP_MARGIN = 60
const STAGE_BOTTOM_MARGIN = 60
/** 判定线距舞台底部的距离（逻辑单位）——静态位置，不做呼吸效果（20 号票正文"判定线收敛回官方
 *  的静态形态，归档自创的呼吸效果不保留"）。 */
const HIT_LINE_FROM_BOTTOM = 90
const TAP_HEIGHT = 22
const HOLD_MIN_HEIGHT = 6
const KEY_STRIP_HEIGHT = 36
/** 判定结果消失后继续可见的时长——纯观感缓冲，对齐 `OsuPlayfieldRenderer.FADE_OUT_MS` 同一条理由。 */
const FADE_OUT_MS = 200

interface StageBox {
  readonly leftLogical: number
  readonly widthLogical: number
  readonly columns: number
  readonly stageIndex: 0 | 1
  /** 该舞台每一列的逻辑宽度，长度 == `columns`。来自皮肤 `[Mania]` 段时长度必然等于 `columns`
   *  （`sliceStageColumnWidths` 长度对不上会返回 `null` 并整体回落），否则是 `columns` 份
   *  `LOGICAL_COLUMN_WIDTH`（20 号票默认等宽版式）。 */
  readonly columnWidthsLogical: readonly number[]
}

interface Layout {
  readonly gameScale: number
  readonly gameOffsetX: number
  readonly gameOffsetY: number
  readonly stages: readonly StageBox[]
  readonly hitLineYLogical: number
  readonly scrollLengthLogical: number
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
): Layout {
  const gameScale = Math.min(canvasWidth / GAME_AREA_SIZE.width, canvasHeight / GAME_AREA_SIZE.height)
  const gameOffsetX = (canvasWidth - GAME_AREA_SIZE.width * gameScale) / 2
  const gameOffsetY = (canvasHeight - GAME_AREA_SIZE.height * gameScale) / 2

  const defaultColumnWidths = (): number[] => new Array(perStageColumns).fill(LOGICAL_COLUMN_WIDTH) as number[]
  const stage0Widths = skinManiaConfig
    ? (sliceStageColumnWidths(skinManiaConfig.columnWidth, 0, perStageColumns) ?? defaultColumnWidths())
    : defaultColumnWidths()
  const stage1Widths = skinManiaConfig
    ? (sliceStageColumnWidths(skinManiaConfig.columnWidth, 1, perStageColumns) ?? defaultColumnWidths())
    : defaultColumnWidths()

  const stage0WidthLogical = stageWidthFromColumnWidths(stage0Widths)
  const stage1WidthLogical = stageWidthFromColumnWidths(stage1Widths)
  const totalWidthLogical = stageCount === 2 ? stage0WidthLogical + stage1WidthLogical + STAGE_GAP : stage0WidthLogical
  const startXLogical = (GAME_AREA_SIZE.width - totalWidthLogical) / 2

  const stages: StageBox[] = [
    { leftLogical: startXLogical, widthLogical: stage0WidthLogical, columns: perStageColumns, stageIndex: 0, columnWidthsLogical: stage0Widths },
  ]
  if (stageCount === 2) {
    stages.push({
      leftLogical: startXLogical + stage0WidthLogical + STAGE_GAP,
      widthLogical: stage1WidthLogical,
      columns: perStageColumns,
      stageIndex: 1,
      columnWidthsLogical: stage1Widths,
    })
  }

  // `HitPosition`：官方 `HitPositionPaddedContainer.UpdateHitPosition()` 把它当
  // "距 1024×768 画布底边的距离"（`columns.ts` 同一节头注释）。没有皮肤声明时用改动前的默认值
  // （`STAGE_BOTTOM_MARGIN + HIT_LINE_FROM_BOTTOM`），像素级不变。
  const hitPositionLogical = skinManiaConfig?.hitPosition ?? STAGE_BOTTOM_MARGIN + HIT_LINE_FROM_BOTTOM
  const hitLineYLogical = GAME_AREA_SIZE.height - hitPositionLogical
  const scrollLengthLogical = hitLineYLogical - STAGE_TOP_MARGIN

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

  return { gameScale, gameOffsetX, gameOffsetY, stages, hitLineYLogical, scrollLengthLogical, noteHeightScaleOverrideLogical }
}

function toCanvas(layout: Layout, xLogical: number, yLogical: number): { x: number; y: number } {
  return { x: layout.gameOffsetX + xLogical * layout.gameScale, y: layout.gameOffsetY + yLogical * layout.gameScale }
}

interface TapVisual {
  readonly sprite: Sprite
}
interface HoldVisual {
  readonly container: Container
  readonly head: Sprite
  readonly body: Sprite
  readonly tail: Sprite
}
interface BarLineVisual {
  readonly sprite: Sprite
}

export class ManiaPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  private layout: Layout

  private readonly tapPool: TapVisual[] = []
  private readonly assignedTaps = new Map<number, TapVisual>() // object.index -> visual
  private readonly holdPool: HoldVisual[] = []
  private readonly assignedHolds = new Map<number, HoldVisual>()
  private readonly barLinePool: BarLineVisual[] = []
  private assignedBarLines: BarLineVisual[] = []
  private readonly keyStrips: Sprite[] = []

  private scrollPositioner: ScrollPositioner | null = null
  private barLines: readonly BarLine[] = []
  private lastBeatmap: unknown = null

  private constructor(stage: Container, initialWidth: number, initialHeight: number) {
    this.stage = stage
    this.layout = createLayout(initialWidth, initialHeight, 4, 1, null)
    // 36c 2b：`render()` 每帧用 `layoutCanvasSize` 重建布局，而它的字段初值是 960×540，只有 `resize()` 会更新。
    // 此前新建渲染器之后全靠调用方随后补一次 `resize()`：首局是 `ResizeObserver.observe()` 的首次回调碰巧补上，
    // 重开（`requestRestart`）重建渲染器时没有人补，于是按读码推断重开后的 mania 一直用 960×540 的布局
    // （2b 把 `ResizeObserver` 提前后，连首局也丢了这次补调，回归里 9 条 mania 用例翻红）。
    // 别的三个模式的构造函数拿 `initialWidth/Height` 就是布局尺寸，这里与它们对齐：尺寸来自构造参数，不依赖调用方补调。
    this.rememberCanvasSize(initialWidth, initialHeight)
  }

  static async create(stage: Container, initialWidth: number, initialHeight: number): Promise<ManiaPlayfieldRenderer> {
    await Promise.all([
      getSkinTexture('mania-note-normal'),
      getSkinTexture('mania-note-head'),
      getSkinTexture('mania-note-body'),
      getSkinTexture('mania-note-tail'),
      getSkinTexture('mania-note-special'),
      getSkinTexture('mania-key'),
      getSkinTexture('mania-key-pressed'),
      getSkinTexture('mania-stage-hint'),
    ])
    return new ManiaPlayfieldRenderer(stage, initialWidth, initialHeight)
  }

  resize(width: number, height: number): void {
    this.rememberCanvasSize(width, height)
    const ruleset = this.currentRulesetForLayout
    const split = ruleset?.stageSplit
    // 这里也会解析一次皮肤配置（与 `render()` 用同一个 `resolveManiaSkinConfig`）——`split` 在谱面
    // 还没加载时是 `undefined`，这种情况下只能给出不依赖皮肤/键位数的过渡布局（`createLayout` 的
    // `perStageColumns ?? 4`/`stageCount ?? 1` 缺省分支）。`render()` 每帧都会用当时已知的真实
    // `split` 与皮肤重算一次布局，所以这里给出的过渡布局哪怕暂时不准确也不会被用户观察到。
    const skinConfig = split ? resolveManiaSkinConfig(split.effectiveTotalColumns) : null
    this.layout = createLayout(width, height, split?.perStageColumns ?? 4, split?.stageCount ?? 1, skinConfig)
  }

  private currentRulesetForLayout: ManiaRuleset | null = null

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
    const split = ruleset.stageSplit
    // 舞台数/每舞台列数只在谱面切换时变化，但布局重算便宜，直接每帧核对一次，
    // 避免"resize 之后忘了重建" 这类状态陈旧问题（对齐 `OsuPlayfieldRenderer` 每帧读同一份
    // transform 的写法，只是这里的 transform 还依赖谱面本身）。
    const skinConfig = resolveManiaSkinConfig(split.effectiveTotalColumns)
    this.layout = createLayout(this.layoutCanvasSize.width, this.layoutCanvasSize.height, split.perStageColumns, split.stageCount, skinConfig)

    const beatmap = ruleset.beatmap
    if (beatmap !== this.lastBeatmap) {
      this.lastBeatmap = beatmap
      this.scrollPositioner = beatmap ? createScrollPositioner(beatmap) : null
      this.barLines = beatmap ? generateBarLines(beatmap) : []
    }

    this.ensureKeyStrips(split.effectiveTotalColumns)
    this.renderBarLines(trackTimeMs, split.perStageColumns, split.stageCount)
    this.renderObjects(ruleset, trackTimeMs, beatmap, split.perStageColumns)
  }

  private layoutCanvasSize = { width: 960, height: 540 }

  /** `render()` 没有独立的"画布尺寸变化"回调（`resize()` 是唯一入口，但它在谱面加载前可能拿不到
   *  正确的列数），这里记一份最近一次已知的画布尺寸，供 `render()` 内部按当前谱面重建布局。 */
  private rememberCanvasSize(width: number, height: number): void {
    this.layoutCanvasSize = { width, height }
  }

  private ensureKeyStrips(totalColumns: number): void {
    while (this.keyStrips.length < totalColumns) {
      const sprite = new Sprite(getSkinTextureSync('mania-key'))
      sprite.anchor.set(0.5, 0)
      this.stage.addChild(sprite)
      this.keyStrips.push(sprite)
    }
    for (let i = 0; i < this.keyStrips.length; i++) this.keyStrips[i]!.visible = i < totalColumns
  }

  private stageBoxFor(column: number, perStageColumns: number): { box: StageBox; local: number } {
    const { stage, localColumn } = stageAndLocalColumn(column, perStageColumns)
    const box = this.layout.stages[stage] ?? this.layout.stages[0]!
    return { box, local: localColumn }
  }

  private renderBarLines(trackTimeMs: number, perStageColumns: number, stageCount: 1 | 2): void {
    const positioner = this.scrollPositioner
    const stillVisible: BarLineVisual[] = []
    if (positioner) {
      for (const line of this.barLines) {
        const relative = positioner.positionAt(line.time, trackTimeMs)
        if (relative < 0 || relative > 1) continue
        const visual = this.acquireBarLine()
        for (const box of this.layout.stages) {
          const yLogical = this.layout.hitLineYLogical - relative * this.layout.scrollLengthLogical
          const pos = toCanvas(this.layout, box.leftLogical + box.widthLogical / 2, yLogical)
          visual.sprite.position.set(pos.x, pos.y)
          visual.sprite.width = box.widthLogical * this.layout.gameScale
          visual.sprite.alpha = line.major ? 0.5 : 0.22
          break // 一条 BarLineVisual 只画一个舞台；多舞台在下面整体复制视觉对象，保持池化不变量简单。
        }
        stillVisible.push(visual)
      }
    }
    // 多舞台：为第二个舞台再画一份（复用同一份 pool 的语义不变——池只按"当前占用数量"界定）。
    if (stageCount === 2 && positioner) {
      for (const line of this.barLines) {
        const relative = positioner.positionAt(line.time, trackTimeMs)
        if (relative < 0 || relative > 1) continue
        const box = this.layout.stages[1]!
        const visual = this.acquireBarLine()
        const yLogical = this.layout.hitLineYLogical - relative * this.layout.scrollLengthLogical
        const pos = toCanvas(this.layout, box.leftLogical + box.widthLogical / 2, yLogical)
        visual.sprite.position.set(pos.x, pos.y)
        visual.sprite.width = box.widthLogical * this.layout.gameScale
        visual.sprite.alpha = line.major ? 0.5 : 0.22
        stillVisible.push(visual)
      }
    }
    for (const v of this.assignedBarLines) {
      if (!stillVisible.includes(v)) this.releaseBarLine(v)
    }
    this.assignedBarLines = stillVisible
  }

  private renderObjects(ruleset: ManiaRuleset, trackTimeMs: number, beatmap: Beatmap | null, perStageColumns: number): void {
    const positioner = this.scrollPositioner
    const stillTaps = new Set<number>()
    const stillHolds = new Set<number>()

    for (const o of ruleset.columnObjects) {
      const { box, local } = this.stageBoxFor(o.column, perStageColumns)
      const centreXLogical = box.leftLogical + columnScreenXFromWidths(local, box.columnWidthsLogical)
      const columnWidthLogical = box.columnWidthsLogical[local] ?? 0
      const tint = beatmap ? divisorTint(closestBeatDivisor(beatmap.controlPoints.timingPointAt(this.objectTime(o)), this.objectTime(o))) : 0xffffff

      if (o.kind === 'tap') {
        if (!positioner) continue
        const appearAt = 1
        const relative = positioner.positionAt(o.time, trackTimeMs)
        const disappear = o.judged && trackTimeMs > o.time + FADE_OUT_MS
        if (relative > appearAt || relative < -0.15 || disappear) continue
        stillTaps.add(o.index)
        let visual = this.assignedTaps.get(o.index)
        if (!visual) {
          visual = this.acquireTap()
          this.assignedTaps.set(o.index, visual)
        }
        const yLogical = this.layout.hitLineYLogical - relative * this.layout.scrollLengthLogical
        const pos = toCanvas(this.layout, centreXLogical, yLogical)
        visual.sprite.position.set(pos.x, pos.y)
        const tapScale = getSkinTextureScale('mania-note-normal')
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
        visual.sprite.tint = tint
        visual.sprite.alpha = o.judged ? Math.max(0, 1 - (trackTimeMs - o.time) / FADE_OUT_MS) : 1
      } else {
        if (!positioner) continue
        const disappear = o.tailJudged && trackTimeMs > o.tailTime + FADE_OUT_MS
        const relativeHead = positioner.positionAt(o.headTime, trackTimeMs)
        const relativeTail = positioner.positionAt(o.tailTime, trackTimeMs)
        // 剔除判据必须按"整个物件都在屏幕外"界定，不是任一端点：head 的 relative 值恒小于等于
        // tail（head 更早到判定线，此刻离判定线更近），所以整个长条仍在屏幕内当且仅当
        // head 还没跑到顶部之外（relativeHead <= 1）且 tail 还没跑到底部裁切线之外
        // （relativeTail >= -0.15）——跟 60 行前 tap 的剔除写法（`relative > appearAt ||
        // relative < -0.15`）必须是同一套约定，此前这里的两端写反了会导致长条要么在头已经
        // 越过判定线很久后才刚出现在画面顶端，要么在尾还在被按住时就提前从画面消失。
        if (relativeHead > 1 || relativeTail < -0.15 || disappear) continue
        stillHolds.add(o.index)
        let visual = this.assignedHolds.get(o.index)
        if (!visual) {
          visual = this.acquireHold()
          this.assignedHolds.set(o.index, visual)
        }
        const headYLogical = this.layout.hitLineYLogical - Math.max(0, relativeHead) * this.layout.scrollLengthLogical
        const tailYLogical = this.layout.hitLineYLogical - Math.max(0, relativeTail) * this.layout.scrollLengthLogical
        const headPos = toCanvas(this.layout, centreXLogical, headYLogical)
        const tailPos = toCanvas(this.layout, centreXLogical, tailYLogical)
        const bodyHeight = Math.max(HOLD_MIN_HEIGHT, Math.abs(headPos.y - tailPos.y))

        const headScale = getSkinTextureScale('mania-note-head')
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
        const tailScale = getSkinTextureScale('mania-note-tail')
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
        visual.body.position.set(headPos.x, Math.min(headPos.y, tailPos.y))
        // 39d 修复轮 3：导入皮肤时按整列宽画（无 0.8 折扣，`LegacyBodyPiece.cs:90-92` +
        // `DrawableHoldNote.cs:106-112`），默认皮肤保留既有的 ×0.8（本仓自己的默认几何设计）。
        const bodyScale = getSkinTextureScale('mania-note-body')
        visual.body.width = bodyScale === undefined ? columnWidthLogical * this.layout.gameScale * 0.8 : columnWidthLogical * this.layout.gameScale
        visual.body.height = bodyHeight
        const alpha = o.tailJudged ? Math.max(0, 1 - (trackTimeMs - o.tailTime) / FADE_OUT_MS) : o.isHolding ? 1 : 0.85
        visual.head.tint = tint
        visual.tail.tint = tint
        visual.body.tint = tint
        visual.head.alpha = visual.body.alpha = visual.tail.alpha = alpha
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

  private objectTime(o: ManiaColumnObject): number {
    return o.kind === 'tap' ? o.time : o.headTime
  }

  private renderKeyStrips(ruleset: ManiaRuleset, perStageColumns: number): void {
    const holding = new Set<number>()
    for (const o of ruleset.columnObjects) {
      if (o.kind === 'hold' && o.isHolding) holding.add(o.column)
    }
    for (let column = 0; column < ruleset.stageSplit.effectiveTotalColumns; column++) {
      const sprite = this.keyStrips[column]
      if (!sprite) continue
      const { box, local } = this.stageBoxFor(column, perStageColumns)
      const centreXLogical = box.leftLogical + columnScreenXFromWidths(local, box.columnWidthsLogical)
      const pos = toCanvas(this.layout, centreXLogical, this.layout.hitLineYLogical)
      sprite.position.set(pos.x, pos.y)
      const pressed = holding.has(column)
      const keyElementName = pressed ? 'mania-key-pressed' : 'mania-key'
      sprite.texture = getSkinTextureSync(keyElementName)
      const keyScale = getSkinTextureScale(keyElementName)
      const keyColumnWidthLogical = box.columnWidthsLogical[local] ?? 0
      // 39d 修复轮 3：导入皮肤时按整列宽画（无 0.9 折扣，`LegacyKeyArea.cs:55-56`），默认皮肤
      // 保留既有的 ×0.9（本仓自己的默认几何设计，非官方数字）。
      sprite.width = keyScale === undefined ? keyColumnWidthLogical * this.layout.gameScale * 0.9 : keyColumnWidthLogical * this.layout.gameScale
      sprite.height = keyScale === undefined ? KEY_STRIP_HEIGHT * this.layout.gameScale : (sprite.texture.height / keyScale) * this.layout.gameScale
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
    this.stage.addChild(sprite)
    return { sprite }
  }

  private releaseTap(visual: TapVisual): void {
    visual.sprite.visible = false
    visual.sprite.alpha = 1
    visual.sprite.tint = 0xffffff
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
    head.anchor.set(0.5, 0)
    tail.anchor.set(0.5, 1)
    body.anchor.set(0.5, 0)
    container.addChild(body, head, tail)
    this.stage.addChild(container)
    return { container, head, body, tail }
  }

  private releaseHold(visual: HoldVisual): void {
    visual.container.visible = false
    visual.head.alpha = visual.body.alpha = visual.tail.alpha = 1
    visual.head.tint = visual.body.tint = visual.tail.tint = 0xffffff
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
    sprite.height = 2
    this.stage.addChild(sprite)
    return { sprite }
  }

  private releaseBarLine(visual: BarLineVisual): void {
    visual.sprite.visible = false
    visual.sprite.alpha = 1
    this.barLinePool.push(visual)
  }

  dispose(): void {
    for (const v of this.assignedTaps.values()) this.releaseTap(v)
    this.assignedTaps.clear()
    while (this.tapPool.length > 0) {
      const v = this.tapPool.pop()!
      v.sprite.destroy()
    }

    for (const v of this.assignedHolds.values()) this.releaseHold(v)
    this.assignedHolds.clear()
    while (this.holdPool.length > 0) {
      const v = this.holdPool.pop()!
      v.container.destroy({ children: false })
      v.head.destroy()
      v.body.destroy()
      v.tail.destroy()
    }

    for (const v of this.assignedBarLines) this.releaseBarLine(v)
    this.assignedBarLines = []
    while (this.barLinePool.length > 0) {
      const v = this.barLinePool.pop()!
      v.sprite.destroy()
    }

    for (const sprite of this.keyStrips) sprite.destroy()
    this.keyStrips.length = 0
  }
}
