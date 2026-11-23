// 17b S2b：osu 判定层（Argon，内置外观；导入皮肤下照样出 Argon 的字，S2 分段裁定 1）：判定文字、命中判定的环爆、滑条 tick miss 的圆点。
//
// 官方层序（`OsuPlayfield.cs:60-74`）：`spinnerProxies`（转盘，不在本层，330）、`FollowPoints`、`judgementLayer`、`HitObjectContainer`、`judgementAboveHitObjectLayer`、`approachCircles`。
// Argon 判定（`ArgonJudgementPiece`）的各部分分在两层：环爆（`RingExplosion`）留在 `judgementLayer`（物件层之下），文字经 `GetAboveHitObjectsProxiedContent`
// 代理到 `judgementAboveHitObjectLayer`（物件层之上，`OsuPlayfield.cs:204-206`）；tick miss 圆点同样把圆点代理到物件层之上（`ArgonJudgementPieceSliderTickMiss.cs:49`）。
// 所以渲染器给本层两个容器：`below`（环爆）与 `above`（文字、圆点）。
//
// 出什么：只有 `OsuPlayfield.cs:78-87` 建了池的 8 种判定会出东西（Great、Ok、Meh、Miss、LargeTickHit、SliderTailHit、LargeTickMiss、IgnoreMiss），
// 其中 Argon 下 LargeTickHit、SliderTailHit 不出（`OsuArgonSkinTransformer.cs:32-34`），LargeTickMiss、IgnoreMiss 出圆点（`:36-38`），其余四种出文字（含命中的环爆）。
// 谁产生判定：圆与滑条头（`DrawableHitCircle`，位置取圆心）、滑条的 tick / 折返 / 尾（各自的位置，`DrawableOsuJudgement.cs:54-55`）、转盘（位置取转盘中心）。
// 滑条自身的判定不显示：`DrawableSlider.DisplayResult => HitObject.ClassicSliderBehaviour`（`DrawableSlider.cs:58`），本仓不做 Classic（决策地图 Q6），
// 所以 `DrawableOsuJudgement.cs:51-52` 的「滑条取尾」在这里只体现为：尾自己的判定（IgnoreMiss 的圆点）画在尾的位置。
//
// 48w：皮肤链带 `lighting` 时，命中且非 tick 类的判定（圆、滑条头、转盘）另有一张判定光，画在 `below` 最前，与判定画的是哪一路（Argon / 旧版贴图）无关，细节见 `osuJudgementLightingView.ts`。
// 池化：文字、环、圆点三个池，只增不减，`acquire` 先从池取；节点都经渲染器传进来的计数工厂建。判定记录（JS 对象）也池化。
// 逐帧不分配（17b S2b-F1）：曲线读数用 `write*` 写进本层的复用对象，画布坐标用 `PlayfieldTransform` 的线性式（原点按 transform 的身份缓存），循环用下标，
// 「本帧还看见谁」用帧号戳而不是 Set，回收遍历一个数组。读已有判定的逐帧路径上不新建数组或对象；一个判定「出生」那一帧（取记录、抽环爆的方向与距离）是一次性的，不在逐帧路径上。
// 颜色：构造时读一次（读法可注入，节点单测里没有 DOM）；随机源（环爆的方向与距离）可注入，节点单测用固定序列。

import type { Container, Sprite, Text } from 'pixi.js'
import { canvasFontFamily } from '../../design/canvasText.ts'
import type { PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { judgementColourVar } from '../../screens/resultsBreakdown.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { getSetting } from '../../settings/store.ts'
import { readColourToken } from '../shared/judgementTints.ts'
import type { OsuRuleset } from './OsuRuleset.ts'
import {
  ARGON_RING_LARGE_SIZE,
  ARGON_RING_SMALL_SIZE,
  argonRingExplosionAlphaAt,
  argonRingExplosionSpec,
  drawArgonRingExplosion,
  writeArgonRingPosition,
  writeArgonTickMiss,
  writeJudgementText,
  type ArgonRingDraw,
  type JudgementTextState,
  type MutableJudgementTextState,
} from './osuFeedbackCurves.ts'
import { OBJECT_RADIUS } from '../../difficulty/difficultyRanges.ts'
import type { OsuJudgementLightingReading, OsuJudgementReading, OsuJudgementRingReading, OsuNodeFactory } from './osuFeedbackStats.ts'
import { getSkinTextureSync } from './skinTextureBridge.ts'
import { JUDGEMENT_LIGHTING_LIFETIME_MS, LEGACY_JUDGEMENT_LIFETIME_MS, judgementLightingLit } from './osuLegacyFeedbackCurves.ts'
import { OsuLegacyJudgementView, legacyJudgementLifetimeMs } from './osuLegacyJudgementView.ts'
import { OsuJudgementLightingView } from './osuJudgementLightingView.ts'
import { NO_LEGACY_FEEDBACK_SKIN, type LegacyFeedbackSkin } from './osuLegacySkin.ts'

/** 判定色表（0xRRGGBB）。`ignoreMiss` 是 `OsuColour.ForHitResult(IgnoreMiss)` 的灰（`OsuColour.cs:118-120`）。 */
export interface OsuJudgementColours {
  readonly great: number
  readonly ok: number
  readonly meh: number
  readonly miss: number
  readonly ignoreMiss: number
}

/** 灰（`Color4.Gray`）：127 起有自己的 `--judgement-ignore-miss` 令牌（`judgementColourVar(IgnoreMiss)`），不再借中性灰令牌。 */
const IGNORE_MISS_TOKEN = judgementColourVar(HitResult.IgnoreMiss)

const WHITE = 0xffffff

/**
 * 默认的颜色读法：`--judgement-*` 令牌（`src/app.css`，46a 定的，与结算页同一个出处；结果 → 令牌名复用 `judgementColourVar`）。
 * 渲染器构造时调一次。读法（画布归一化、没有 DOM 或读不出回落白、非空读不出记 warn）与 mania、taiko 共用 `shared/judgementTints.ts`（51 R1 / T2-25）。
 */
export function readOsuJudgementColoursFromTokens(): OsuJudgementColours {
  return {
    great: readColourToken(judgementColourVar(HitResult.Great)),
    ok: readColourToken(judgementColourVar(HitResult.Ok)),
    meh: readColourToken(judgementColourVar(HitResult.Meh)),
    miss: readColourToken(judgementColourVar(HitResult.Miss)),
    ignoreMiss: readColourToken(IGNORE_MISS_TOKEN),
  }
}

export interface OsuJudgementLayerOptions {
  /** 判定色表的读法；缺省读令牌。构造时调一次，之后每帧都不再调。 */
  readonly readJudgementColours?: () => OsuJudgementColours
  /** 环爆（与 39m 旧版判定的粒子、miss 旋转）的随机源，返回 [0, 1)；缺省 `Math.random`。 */
  readonly random?: () => number
  /** 39m：导入皮肤解出来的旧版判定部件；缺省没有（全部画内置的 Argon 判定）。 */
  readonly legacy?: LegacyFeedbackSkin
}

/** 判定文字的字号、字距（`ArgonJudgementPiece.cs:52-53`：Bold 20，Spacing (5, 0)）。 */
const TEXT_SIZE = 20
const TEXT_SPACING = 5
/** 判定文字最大放大 1.6（miss 的起始缩放，`:77`），文字按这个倍数栅格化、之后只缩小，避免放大发糊。 */
const TEXT_SUPERSAMPLE = 1.6
/** 判定本体 `FadeOutFromOne(800)`（`:75`、`:88`）：文字与环爆都在这之后不可见。 */
const TEXT_LIFETIME_MS = 800
/** tick miss 圆点 `FadeOutFromOne(600)`（`ArgonJudgementPieceSliderTickMiss.cs:46`）。 */
const DOT_LIFETIME_MS = 600
/** 圆点的直径（osu!px），`ArgonSliderScorePoint.SIZE`。 */
const DOT_SIZE = 12

/** 判定记录的键：圆（含滑条头）用 `circle.index`；滑条的嵌套物件与转盘各占一段不会与它撞的区间。 */
const NESTED_KEY_BASE = 1e9
const NESTED_KEY_STRIDE = 65536
const SPINNER_KEY_BASE = 2e9

interface JudgementRecord {
  /** 在 `active` 里的键（回收时用它从 Map 里删）。 */
  key: number
  /** 最近一次被 `render` 看见的帧号（`OsuJudgementLayer.frame`）；不是本帧的就回池。 */
  seenFrame: number
  /** 17b S3：出生时记下的判定结果与判定时刻，只给 `readings()`（测试钩子）读，逐帧路径不碰。 */
  result: HitResult
  hitMs: number
  text: Text | null
  /** 已分配的环（先小后大）。 */
  readonly rings: Sprite[]
  /** 每个环的方向与距离（出生时抽一次）。 */
  readonly draws: ArgonRingDraw[]
  smallCount: number
  dot: Sprite | null
  /** 文字当前的栅格化比例（`objectScale × canvasScale`），变了才重设样式。 */
  styleScale: number
}

export class OsuJudgementLayer {
  private readonly nodes: OsuNodeFactory
  private readonly below: Container
  private readonly above: Container
  private readonly colours: OsuJudgementColours
  private readonly random: () => number
  /** 39m：导入皮肤的旧版判定。表里有的结果由 `legacyView` 画（`none` 压掉），没有的走下面的 Argon 路径。 */
  private readonly legacy: LegacyFeedbackSkin
  private readonly legacyView: OsuLegacyJudgementView
  /** 48w：判定光。只有皮肤链带 `lighting` 才建（没有就是 null，渲染器里没有光的节点）。设置「命中光效」每帧读一次（69），在每条判定出生时生效，见 `OsuJudgementLightingView.update`。 */
  private readonly lighting: OsuJudgementLightingView | null

  private readonly active = new Map<number, JudgementRecord>()
  /** 与 `active` 同一批记录，回收时按下标遍历（不建迭代器）。 */
  private readonly activeList: JudgementRecord[] = []
  private readonly recordFree: JudgementRecord[] = []
  /** 帧号：每次 `render` 加一，记录被看见时把自己的 `seenFrame` 设成它。 */
  private frame = 0

  /** 曲线读数的复用输出（`write*` 写进这里，不建新对象）。 */
  private readonly piece: MutableJudgementTextState = { text: '', pieceAlpha: 0, pieceScale: 1, pieceOffsetY: 0, pieceRotationDeg: 0, textAlpha: 1, textScaleX: 1, textScaleY: 1 }
  private readonly dotState = { scale: 1, alpha: 1 }
  private readonly ringPos = { x: 0, y: 0 }

  /** 画布原点（osu!px (0,0) 的画布坐标）与缩放，按 transform 的身份缓存：`PlayfieldTransform` 是线性的（`toCanvas(x, y) = origin + (x, y) × scale`，见该文件头），
   *  只在 transform 换了（画布 resize）时用 `toCanvas(0, 0)` 重算一次。 */
  private originFor: PlayfieldTransform | null = null
  private originX = 0
  private originY = 0

  private readonly textFree: Text[] = []
  private readonly ringSmallFree: Sprite[] = []
  private readonly ringLargeFree: Sprite[] = []
  private readonly dotFree: Sprite[] = []
  private liveText = 0
  private liveRing = 0
  private liveDot = 0

  constructor(nodes: OsuNodeFactory, below: Container, above: Container, options?: OsuJudgementLayerOptions) {
    this.nodes = nodes
    this.below = below
    this.above = above
    // 颜色只在这里读一次。
    this.colours = (options?.readJudgementColours ?? readOsuJudgementColoursFromTokens)()
    this.random = options?.random ?? Math.random
    this.legacy = options?.legacy ?? NO_LEGACY_FEEDBACK_SKIN
    this.legacyView = new OsuLegacyJudgementView(nodes, below, above, this.random)
    const lightingFrame = this.legacy.lighting
    this.lighting = lightingFrame !== null ? new OsuJudgementLightingView(nodes, below, lightingFrame) : null
  }

  /** 每帧一次：为 `[判定时刻, 判定时刻 + 寿命)` 里的判定摆好文字、环、圆点；寿命外的回池。 */
  render(r: OsuRuleset, trackTimeMs: number, transform: PlayfieldTransform): void {
    this.frame += 1
    const frame = this.frame
    const k = transform.scale
    if (this.originFor !== transform) {
      const origin = transform.toCanvas(0, 0)
      this.originFor = transform
      this.originX = origin.x
      this.originY = origin.y
    }
    const ox = this.originX
    const oy = this.originY
    const piece = this.piece

    const legacy = this.legacy.judgements
    const legacyView = this.legacyView
    legacyView.beginFrame()
    const version = this.legacy.version
    // 48w：判定光与判定本身无关（不论判定画的是旧版贴图还是 Argon），所以在各条 `continue` 之前摆。
    const lighting = this.lighting
    if (lighting !== null) lighting.beginFrame()
    // 69：设置「命中光效」（官方 `DrawableOsuJudgement.cs:75`，缺省开）每帧读一次，只在判定出生时被采用（`OsuJudgementLightingView.update`）。
    const hitLightingOn = lighting !== null && getSetting(SETTINGS_SCHEMA.hitLighting)

    const circles = r.circleStates
    for (let ci = 0; ci < circles.length; ci++) {
      const c = circles[ci]!
      const hitMs = c.judgedAtMs
      if (hitMs === null || c.result === null) continue
      const dt = trackTimeMs - hitMs
      if (dt < 0) continue
      // 滑条头也在这里（取头的位置）；滑条自己的判定不显示（非 Classic），滑条的 tick 与尾是 tick 类，光透明，所以滑条下面的嵌套物件不出光。
      if (lighting !== null && dt < JUDGEMENT_LIGHTING_LIFETIME_MS && judgementLightingLit(c.result)) {
        lighting.update(c.index, c.result, hitMs, trackTimeMs, ox + c.x * k, oy + c.y * k, c.radius / OBJECT_RADIUS, k, c.accent, c, hitLightingOn)
      }
      const legacySkin = legacy.size > 0 ? legacy.get(c.result) : undefined
      if (legacySkin !== undefined) {
        if (legacySkin.kind !== 'none' && dt < legacyJudgementLifetimeMs(legacySkin)) legacyView.update(legacySkin, c.index, c.result, hitMs, trackTimeMs, ox + c.x * k, oy + c.y * k, c.radius / OBJECT_RADIUS, k, version)
        continue
      }
      if (dt >= TEXT_LIFETIME_MS) continue
      if (!writeJudgementText(piece, 'argon', c.result, hitMs, trackTimeMs)) continue
      const record = this.updateText(c.index, frame, c.result, hitMs, trackTimeMs, piece, ox + c.x * k, oy + c.y * k, c.radius / OBJECT_RADIUS, k)
      record.seenFrame = frame
    }

    const sliders = r.sliderStates
    // 39m：旧版判定的寿命比圆点长（1100 ms），滑条嵌套物件的在场窗口随之放宽。
    const nestedLifetimeMs = legacy.size > 0 ? LEGACY_JUDGEMENT_LIFETIME_MS : DOT_LIFETIME_MS
    const dotState = this.dotState
    for (let si = 0; si < sliders.length; si++) {
      const s = sliders[si]!
      if (trackTimeMs < s.startTime || trackTimeMs > s.endTime + nestedLifetimeMs + 100) continue
      for (let i = 0; i < s.nested.length; i++) {
        const n = s.nested[i]!
        const hitMs = n.judgedAtMs
        if (hitMs === null || n.result === null) continue
        const legacySkin = legacy.size > 0 ? legacy.get(n.result) : undefined
        if (legacySkin !== undefined) {
          if (legacySkin.kind !== 'none' && trackTimeMs >= hitMs && trackTimeMs - hitMs < legacyJudgementLifetimeMs(legacySkin)) {
            legacyView.update(legacySkin, NESTED_KEY_BASE + s.index * NESTED_KEY_STRIDE + i, n.result, hitMs, trackTimeMs, ox + n.x * k, oy + n.y * k, s.radius / OBJECT_RADIUS, k, version)
          }
          continue
        }
        if (!writeArgonTickMiss(dotState, n.result, hitMs, trackTimeMs) || trackTimeMs - hitMs >= DOT_LIFETIME_MS) continue
        const key = NESTED_KEY_BASE + s.index * NESTED_KEY_STRIDE + i
        const record = this.updateDot(key, frame, n.result, hitMs, dotState.scale, dotState.alpha, ox + n.x * k, oy + n.y * k, s.radius / OBJECT_RADIUS, k)
        record.seenFrame = frame
      }
    }

    // 转盘的判定在转盘结束时刻（`DrawableSpinner` 的结果时刻 = `EndTime`），位置取转盘中心，缩放取转盘自己的 `HitObject.Scale`（谱面 CS 算的，`DrawableOsuJudgement.cs:59`）。
    const spinners = r.spinnerStates
    for (let pi = 0; pi < spinners.length; pi++) {
      const s = spinners[pi]!
      if (!s.judged || s.result === null) continue
      const hitMs = s.endTime
      const dt = trackTimeMs - hitMs
      if (dt < 0) continue
      if (lighting !== null && dt < JUDGEMENT_LIGHTING_LIFETIME_MS && judgementLightingLit(s.result)) {
        lighting.update(SPINNER_KEY_BASE + s.index, s.result, hitMs, trackTimeMs, ox + s.x * k, oy + s.y * k, s.scale, k, s.accent, s, hitLightingOn)
      }
      const legacySkin = legacy.size > 0 ? legacy.get(s.result) : undefined
      if (legacySkin !== undefined) {
        if (legacySkin.kind !== 'none' && dt < legacyJudgementLifetimeMs(legacySkin)) legacyView.update(legacySkin, SPINNER_KEY_BASE + s.index, s.result, hitMs, trackTimeMs, ox + s.x * k, oy + s.y * k, s.scale, k, version)
        continue
      }
      if (dt >= TEXT_LIFETIME_MS) continue
      if (!writeJudgementText(piece, 'argon', s.result, hitMs, trackTimeMs)) continue
      const record = this.updateText(SPINNER_KEY_BASE + s.index, frame, s.result, hitMs, trackTimeMs, piece, ox + s.x * k, oy + s.y * k, s.scale, k)
      record.seenFrame = frame
    }

    legacyView.endFrame()
    if (lighting !== null) lighting.endFrame()

    // 这一帧没被看见的回池（从后往前，换尾删除，不建迭代器）。
    const list = this.activeList
    for (let i = list.length - 1; i >= 0; i--) {
      const record = list[i]!
      if (record.seenFrame === frame) continue
      list[i] = list[list.length - 1]!
      list.pop()
      this.active.delete(record.key)
      this.release(record)
    }
  }

  /** 每个池的 live / free（给 `__owOsuFeedbackStats` 钩子）。`lighting` 在没有判定光时是空池。 */
  pools(): { text: { live: number; free: number }; ring: { live: number; free: number }; dot: { live: number; free: number }; lighting: { live: number; free: number } } {
    return {
      text: { live: this.liveText, free: this.textFree.length },
      ring: { live: this.liveRing, free: this.ringSmallFree.length + this.ringLargeFree.length },
      dot: { live: this.liveDot, free: this.dotFree.length },
      lighting: this.lighting !== null ? this.lighting.pools() : { live: 0, free: 0 },
    }
  }

  /** 48w 测试钩子 `__owOsuFeedback().lightings`：在场的每条判定光当前写进 Pixi 的值（没有判定光时为空）。调用时才分配。 */
  lightingReadings(): OsuJudgementLightingReading[] {
    return this.lighting !== null ? this.lighting.readings() : []
  }

  /** 17b S3 测试钩子 `__owOsuFeedback().judgements`：在场的每条判定当前写进 Pixi 的值。调用时才分配，渲染的逐帧路径不碰。 */
  readings(): OsuJudgementReading[] {
    const out: OsuJudgementReading[] = []
    for (const record of this.activeList) {
      const text = record.text
      const dot = record.dot
      const rings: OsuJudgementRingReading[] = record.rings.map((ring) => ({ x: ring.position.x, y: ring.position.y, alpha: ring.alpha, widthPx: ring.width }))
      if (text) {
        out.push({
          kind: 'text',
          result: record.result,
          hitMs: record.hitMs,
          text: text.text,
          x: text.position.x,
          y: text.position.y,
          scale: text.scale.x,
          alpha: text.alpha,
          rotation: text.rotation,
          sizePx: (text.style.fontSize as number) * text.scale.x,
          tint: text.tint,
          rings,
        })
      } else if (dot) {
        out.push({ kind: 'dot', result: record.result, hitMs: record.hitMs, text: '', x: dot.position.x, y: dot.position.y, scale: 1, alpha: dot.alpha, rotation: 0, sizePx: dot.width, tint: dot.tint, rings })
      }
    }
    for (const reading of this.legacyView.readings()) out.push(reading)
    return out
  }

  dispose(): void {
    this.legacyView.dispose()
    this.lighting?.dispose()
    for (const record of this.active.values()) this.release(record)
    this.active.clear()
    this.activeList.length = 0
    for (const t of this.textFree) t.destroy()
    for (const s of this.ringSmallFree) s.destroy()
    for (const s of this.ringLargeFree) s.destroy()
    for (const s of this.dotFree) s.destroy()
    this.textFree.length = 0
    this.ringSmallFree.length = 0
    this.ringLargeFree.length = 0
    this.dotFree.length = 0
  }

  // ---------------------------------------------------------------------------------------------

  private colourOf(result: HitResult): number {
    switch (result) {
      case HitResult.Great:
      case HitResult.Perfect:
        return this.colours.great
      case HitResult.Ok:
      case HitResult.Good:
        return this.colours.ok
      case HitResult.Meh:
        return this.colours.meh
      case HitResult.IgnoreMiss:
      case HitResult.SmallTickMiss:
        return this.colours.ignoreMiss
      default:
        // Miss、LargeTickMiss、ComboBreak：官方都是红（`OsuColour.cs:122-125`）
        return this.colours.miss
    }
  }

  private newRecord(key: number, frame: number): JudgementRecord {
    const record = this.recordFree.pop() ?? { key, seenFrame: frame, result: HitResult.None, hitMs: 0, text: null, rings: [], draws: [], smallCount: 0, dot: null, styleScale: -1 }
    record.key = key
    record.seenFrame = frame
    this.active.set(key, record)
    this.activeList.push(record)
    return record
  }

  /** 出文字（与命中的环爆）。`piece` 是 `writeJudgementText` 在这一刻写好的状态。返回这条记录（调用方把 `seenFrame` 设成本帧）。 */
  private updateText(key: number, frame: number, result: HitResult, hitMs: number, tMs: number, piece: JudgementTextState, x: number, y: number, objectScale: number, canvasScale: number): JudgementRecord {
    let record = this.active.get(key)
    if (!record) {
      record = this.newRecord(key, frame)
      record.result = result
      record.hitMs = hitMs
      const text = this.acquireText()
      text.text = piece.text
      text.tint = this.colourOf(result)
      record.text = text
      const spec = argonRingExplosionSpec(result)
      if (spec !== null) {
        drawArgonRingExplosion(spec, this.random, record.draws)
        record.smallCount = spec.smallCount
        const colour = this.colourOf(result)
        for (let i = 0; i < record.draws.length; i++) {
          const ring = this.acquireRing(i < spec.smallCount)
          ring.tint = colour
          record.rings.push(ring)
        }
      }
    }
    const k = objectScale * canvasScale
    const text = record.text!
    if (record.styleScale !== k) {
      record.styleScale = k
      text.style.fontSize = TEXT_SIZE * TEXT_SUPERSAMPLE * k
      text.style.letterSpacing = TEXT_SPACING * TEXT_SUPERSAMPLE * k
    }
    text.alpha = piece.pieceAlpha * piece.textAlpha
    text.scale.set((piece.pieceScale * piece.textScaleX) / TEXT_SUPERSAMPLE, (piece.pieceScale * piece.textScaleY) / TEXT_SUPERSAMPLE)
    text.rotation = (piece.pieceRotationDeg * Math.PI) / 180
    text.position.set(x, y + piece.pieceOffsetY * k)

    // 环爆：整体 1000 ms OutQuint 淡出，再乘判定本体的淡出（800 ms 线性）。
    const ringAlpha = argonRingExplosionAlphaAt(hitMs, tMs) * piece.pieceAlpha
    const p = this.ringPos
    for (let i = 0; i < record.rings.length; i++) {
      const ring = record.rings[i]!
      const draw = record.draws[i]!
      writeArgonRingPosition(p, draw.directionRad, draw.distance, hitMs, tMs)
      ring.width = ring.height = (i < record.smallCount ? ARGON_RING_SMALL_SIZE : ARGON_RING_LARGE_SIZE) * k
      ring.position.set(x + p.x * k, y + p.y * k)
      ring.alpha = ringAlpha
    }
    return record
  }

  /** 出 tick miss 的圆点。返回这条记录（调用方把 `seenFrame` 设成本帧）。 */
  private updateDot(key: number, frame: number, result: HitResult, hitMs: number, scale: number, alpha: number, x: number, y: number, objectScale: number, canvasScale: number): JudgementRecord {
    let record = this.active.get(key)
    if (!record) {
      record = this.newRecord(key, frame)
      record.result = result
      record.hitMs = hitMs
      const dot = this.acquireDot()
      dot.tint = this.colourOf(result)
      record.dot = dot
    }
    const dot = record.dot!
    dot.width = dot.height = DOT_SIZE * objectScale * canvasScale * scale
    dot.position.set(x, y)
    dot.alpha = alpha
    return record
  }

  private release(record: JudgementRecord): void {
    if (record.text) {
      record.text.visible = false
      record.text.alpha = 1
      record.text.scale.set(1)
      record.text.rotation = 0
      this.textFree.push(record.text)
      this.liveText -= 1
      record.text = null
    }
    for (let i = 0; i < record.rings.length; i++) {
      const ring = record.rings[i]!
      ring.visible = false
      ring.alpha = 1
      ;(i < record.smallCount ? this.ringSmallFree : this.ringLargeFree).push(ring)
      this.liveRing -= 1
    }
    record.rings.length = 0
    record.draws.length = 0
    record.smallCount = 0
    if (record.dot) {
      record.dot.visible = false
      record.dot.alpha = 1
      this.dotFree.push(record.dot)
      this.liveDot -= 1
      record.dot = null
    }
    record.styleScale = -1
    this.recordFree.push(record)
  }

  private acquireText(): Text {
    this.liveText += 1
    const pooled = this.textFree.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const text = this.nodes.text({ text: '', style: { fill: WHITE, fontFamily: canvasFontFamily(), fontWeight: 'bold', fontSize: TEXT_SIZE, letterSpacing: TEXT_SPACING } })
    text.anchor.set(0.5)
    text.blendMode = 'add' // `ArgonJudgementPiece.cs:51` Blending = Additive
    this.above.addChild(text)
    return text
  }

  private acquireRing(small: boolean): Sprite {
    this.liveRing += 1
    const pool = small ? this.ringSmallFree : this.ringLargeFree
    const pooled = pool.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const ring = this.nodes.sprite(getSkinTextureSync(small ? 'argon-judgement-ring-small' : 'argon-judgement-ring-large'))
    ring.anchor.set(0.5)
    ring.blendMode = 'add' // `ArgonJudgementPiece.cs:115` Blending = Additive
    this.below.addChild(ring)
    return ring
  }

  private acquireDot(): Sprite {
    this.liveDot += 1
    const pooled = this.dotFree.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const dot = this.nodes.sprite(getSkinTextureSync('argon-judgement-dot'))
    dot.anchor.set(0.5)
    dot.blendMode = 'add' // `ArgonJudgementPieceSliderTickMiss.cs:35` Blending = Additive
    this.above.addChild(dot)
    return dot
  }
}
