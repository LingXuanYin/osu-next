// 17b S2b：osu 判定层（Argon，内置外观；导入皮肤下照样出 Argon 的字，S2 分段裁定 1）：判定文字、命中判定的环爆、滑条 tick miss 的圆点。
//
// 官方层序（`OsuPlayfield.cs:60-74`）：`FollowPoints`、`judgementLayer`、`HitObjectContainer`、`judgementAboveHitObjectLayer`、`approachCircles`。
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
// 池化：文字、环、圆点三个池，只增不减，`acquire` 先从池取；节点都经渲染器传进来的计数工厂建。判定记录（JS 对象）也池化。
// 颜色：构造时读一次（读法可注入，节点单测里没有 DOM）；随机源（环爆的方向与距离）可注入，节点单测用固定序列。

import type { Container, Sprite, Text } from 'pixi.js'
import { canvasFontFamily } from '../../design/canvasText.ts'
import { OBJECT_RADIUS } from '../../difficulty/difficultyRanges.ts'
import type { PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { judgementColourVar } from '../../screens/resultsBreakdown.ts'
import { hsl } from '../../skin/colours.ts'
import type { OsuRuleset } from './OsuRuleset.ts'
import {
  ARGON_RING_LARGE_SIZE,
  ARGON_RING_SMALL_SIZE,
  argonRingExplosionAlphaAt,
  argonRingExplosionSpec,
  argonRingPositionAt,
  argonTickMissAt,
  drawArgonRingExplosion,
  judgementTextAt,
  type ArgonRingDraw,
  type JudgementTextState,
} from './osuFeedbackCurves.ts'
import type { OsuNodeFactory } from './osuFeedbackStats.ts'
import { getSkinTextureSync } from './skinTextureBridge.ts'

/** 判定色表（0xRRGGBB）。`ignoreMiss` 是 `OsuColour.ForHitResult(IgnoreMiss)` 的灰（`OsuColour.cs:118-120`）。 */
export interface OsuJudgementColours {
  readonly great: number
  readonly ok: number
  readonly meh: number
  readonly miss: number
  readonly ignoreMiss: number
}

/** 灰没有 `--judgement-*` 令牌，取中性灰令牌。 */
const IGNORE_MISS_TOKEN = '--gray-500'

const WHITE = 0xffffff

/** 无 DOM（纯单测）时、或令牌读不出来时的兜底：白。 */
const FALLBACK_COLOURS: OsuJudgementColours = { great: WHITE, ok: WHITE, meh: WHITE, miss: WHITE, ignoreMiss: WHITE }

/** 把 `hsl(255 75% 68%)` 这种令牌值（空格或逗号分隔）换成 0xRRGGBB；认不出返回 `null`。 */
function parseHslToken(value: string): number | null {
  const m = /^hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/.exec(value.trim().toLowerCase())
  if (!m) return null
  const rgb = hsl(Number(m[1]), Number(m[2]), Number(m[3]))
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b
}

/**
 * 默认的颜色读法：`--judgement-*` 令牌（`src/app.css`，46a 定的，与结算页同一个出处；结果 → 令牌名复用 `judgementColourVar`）。
 * 渲染器构造时调一次。没有 DOM 回落到白；有 DOM 但某个令牌读不出来，记一条 `console.warn` 再回落到白（不静默）。
 */
export function readOsuJudgementColoursFromTokens(): OsuJudgementColours {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return FALLBACK_COLOURS
  const style = getComputedStyle(document.documentElement)
  const read = (token: string): number => {
    const raw = style.getPropertyValue(token)
    const parsed = parseHslToken(raw)
    if (parsed === null) {
      if (raw.trim() !== '') console.warn(`[osuJudgementLayer] 令牌 ${token} 的值认不出（${raw.trim()}），判定颜色回落到白`)
      return WHITE
    }
    return parsed
  }
  return {
    great: read(judgementColourVar(HitResult.Great)),
    ok: read(judgementColourVar(HitResult.Ok)),
    meh: read(judgementColourVar(HitResult.Meh)),
    miss: read(judgementColourVar(HitResult.Miss)),
    ignoreMiss: read(IGNORE_MISS_TOKEN),
  }
}

export interface OsuJudgementLayerOptions {
  /** 判定色表的读法；缺省读令牌。构造时调一次，之后每帧都不再调。 */
  readonly readJudgementColours?: () => OsuJudgementColours
  /** 环爆的随机源，返回 [0, 1)；缺省 `Math.random`。 */
  readonly random?: () => number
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

  private readonly active = new Map<number, JudgementRecord>()
  private readonly seen = new Set<number>()
  private readonly recordFree: JudgementRecord[] = []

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
  }

  /** 每帧一次：为 `[判定时刻, 判定时刻 + 寿命)` 里的判定摆好文字、环、圆点；寿命外的回池。 */
  render(r: OsuRuleset, trackTimeMs: number, transform: PlayfieldTransform): void {
    this.seen.clear()
    const k = transform.scale

    for (const c of r.circleStates) {
      const hitMs = c.judgedAtMs
      if (hitMs === null || c.result === null) continue
      const dt = trackTimeMs - hitMs
      if (dt < 0 || dt >= TEXT_LIFETIME_MS) continue
      const piece = judgementTextAt('argon', c.result, hitMs, trackTimeMs)
      if (piece === null) continue
      this.seen.add(c.index)
      const p = transform.toCanvas(c.x, c.y)
      this.updateText(c.index, c.result, hitMs, trackTimeMs, piece, p.x, p.y, c.radius / OBJECT_RADIUS, k)
    }

    for (const s of r.sliderStates) {
      if (trackTimeMs < s.startTime || trackTimeMs > s.endTime + DOT_LIFETIME_MS + 100) continue
      for (let i = 0; i < s.nested.length; i++) {
        const n = s.nested[i]!
        const hitMs = n.judgedAtMs
        if (hitMs === null || n.result === null) continue
        const dot = argonTickMissAt(n.result, hitMs, trackTimeMs)
        if (dot === null || trackTimeMs - hitMs >= DOT_LIFETIME_MS) continue
        const key = NESTED_KEY_BASE + s.index * NESTED_KEY_STRIDE + i
        this.seen.add(key)
        const p = transform.toCanvas(n.x, n.y)
        this.updateDot(key, n.result, dot.scale, dot.alpha, p.x, p.y, s.radius / OBJECT_RADIUS, k)
      }
    }

    // 转盘的判定在转盘结束时刻（`DrawableSpinner` 的结果时刻 = `EndTime`），位置取转盘中心，缩放取谱面的物件缩放（同一份 CS）。
    const objectScale = r.circleStates.length > 0 ? r.circleStates[0]!.radius / OBJECT_RADIUS : r.sliderStates.length > 0 ? r.sliderStates[0]!.radius / OBJECT_RADIUS : 0.5
    for (const s of r.spinnerStates) {
      if (!s.judged || s.result === null) continue
      const hitMs = s.endTime
      const dt = trackTimeMs - hitMs
      if (dt < 0 || dt >= TEXT_LIFETIME_MS) continue
      const piece = judgementTextAt('argon', s.result, hitMs, trackTimeMs)
      if (piece === null) continue
      const key = SPINNER_KEY_BASE + s.index
      this.seen.add(key)
      const p = transform.toCanvas(s.x, s.y)
      this.updateText(key, s.result, hitMs, trackTimeMs, piece, p.x, p.y, objectScale, k)
    }

    for (const [key, record] of this.active) {
      if (this.seen.has(key)) continue
      this.active.delete(key)
      this.release(record)
    }
  }

  /** 每个池的 live / free（给 `__owOsuFeedbackStats` 钩子）。 */
  pools(): { text: { live: number; free: number }; ring: { live: number; free: number }; dot: { live: number; free: number } } {
    return {
      text: { live: this.liveText, free: this.textFree.length },
      ring: { live: this.liveRing, free: this.ringSmallFree.length + this.ringLargeFree.length },
      dot: { live: this.liveDot, free: this.dotFree.length },
    }
  }

  dispose(): void {
    for (const record of this.active.values()) this.release(record)
    this.active.clear()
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

  private record(key: number): JudgementRecord | undefined {
    return this.active.get(key)
  }

  private newRecord(key: number): JudgementRecord {
    const record = this.recordFree.pop() ?? { text: null, rings: [], draws: [], smallCount: 0, dot: null, styleScale: -1 }
    this.active.set(key, record)
    return record
  }

  /** 出文字（与命中的环爆）。`piece` 是 `judgementTextAt` 在这一刻的状态。 */
  private updateText(key: number, result: HitResult, hitMs: number, tMs: number, piece: JudgementTextState, x: number, y: number, objectScale: number, canvasScale: number): void {
    let record = this.record(key)
    if (!record) {
      record = this.newRecord(key)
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
    for (let i = 0; i < record.rings.length; i++) {
      const ring = record.rings[i]!
      const draw = record.draws[i]!
      const p = argonRingPositionAt(draw.directionRad, draw.distance, hitMs, tMs)
      ring.width = ring.height = (i < record.smallCount ? ARGON_RING_SMALL_SIZE : ARGON_RING_LARGE_SIZE) * k
      ring.position.set(x + p.x * k, y + p.y * k)
      ring.alpha = ringAlpha
    }
  }

  /** 出 tick miss 的圆点。 */
  private updateDot(key: number, result: HitResult, scale: number, alpha: number, x: number, y: number, objectScale: number, canvasScale: number): void {
    let record = this.record(key)
    if (!record) {
      record = this.newRecord(key)
      const dot = this.acquireDot()
      dot.tint = this.colourOf(result)
      record.dot = dot
    }
    const dot = record.dot!
    dot.width = dot.height = DOT_SIZE * objectScale * canvasScale * scale
    dot.position.set(x, y)
    dot.alpha = alpha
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
