// #160: the provisional arcade mode. Every rhythm event becomes one single-action tap (`tap`), drawn by a minimal vertical
// falling renderer. It exists for three reasons: it is the subject of the arcade core contract tests, the stand-in the
// shell wiring is verified with end to end, and the placeholder of modes that have not shipped their own converter yet.
//
// `holdSpans` (off by default) turns spans and spins into holds, so the hold rules of the lane judge can be exercised on
// the same seam.
//
// The renderer draws with Pixi `Graphics` only (no skin textures). Geometry is built once: every note shares one unit
// `GraphicsContext`, and a frame only changes position, scale, alpha and tint of pooled notes.

import { Container, Graphics, GraphicsContext } from 'pixi.js'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { ArcadeRulesetBase, type ArcadeJudge, type ArcadeJudgementSink } from './ArcadeRulesetBase.ts'
import { framesFromTargets } from './autoplayFrames.ts'
import { arcadeMeterWindows, type ArcadeHitWindows } from './hitWindows.ts'
import { LANE_RESULT_KINDS, LaneJudge, type LaneObjectState, type LaneTarget } from './laneJudge.ts'
import { extractRhythm } from './rhythm.ts'
import type { HitSample } from '../../beatmap/types.ts'
import type { ArcadeChart, ArcadeConvertInput, ArcadeModeDef, ArcadeModeId, ArcadeRenderer } from './types.ts'

export const PROVISIONAL_CONVERTER_VERSION = 1
export const PROVISIONAL_ACTION = 'tap'

export interface ProvisionalObject {
  readonly time: number
  readonly endTime: number
  readonly hold: boolean
  readonly x: number
  readonly y: number
  readonly samples: readonly HitSample[]
}

export interface ProvisionalOptions {
  readonly available: boolean
  readonly holdSpans?: boolean
}

export function provisionalConvert(id: ArcadeModeId, input: ArcadeConvertInput, holdSpans = false): ArcadeChart<ProvisionalObject> {
  const objects = extractRhythm(input.beatmap).map((e): ProvisionalObject => {
    const hold = holdSpans && e.kind !== 'tap' && e.endTime > e.time
    return { time: e.time, endTime: hold ? e.endTime : e.time, hold, x: e.x, y: e.y, samples: e.samples }
  })
  return { mode: id, converterVersion: PROVISIONAL_CONVERTER_VERSION, objects, breaks: input.beatmap.breaks }
}

export class ProvisionalRuleset extends ArcadeRulesetBase<ProvisionalObject> {
  private laneJudge: LaneJudge | null = null

  protected createJudge(chart: ArcadeChart<ProvisionalObject>, windows: ArcadeHitWindows, sink: ArcadeJudgementSink): ArcadeJudge {
    const targets: LaneTarget[] = chart.objects.map((o) => ({
      time: o.time,
      endTime: o.endTime,
      action: PROVISIONAL_ACTION,
      hold: o.hold,
      samples: o.samples,
      pan: Math.min(1, Math.max(0, o.x / 512)),
    }))
    this.laneJudge = new LaneJudge(targets, windows, sink)
    return this.laneJudge
  }

  /** Judge states in time order (renderer, autoplay). */
  get laneObjects(): readonly LaneObjectState[] {
    return this.laneJudge?.objects ?? []
  }

  override dispose(): void {
    super.dispose()
    this.laneJudge = null
  }
}

// ---- renderer ------------------------------------------------------------------------------------------------------

/** How long a note is on screen before it reaches the judgement line. */
const PREEMPT_MS = 1200
/** Fade-out after the head (or the tail of a hold) is judged. */
const FADE_OUT_MS = 160
const JUDGE_LINE_RATIO = 0.85
/** Width / height of the playable column at most (portrait 9:16). */
const COLUMN_ASPECT = 9 / 16
const NOTE_HEIGHT_RATIO = 0.025

const COLOUR_FIELD = 0x101018
const COLOUR_LINE = 0xffffff
const COLOUR_NOTE = 0xffffff
const TINT_IDLE = 0x8fd3ff
const TINT_HIT = 0xffe08a
const TINT_MISS = 0xff6b6b

export class ProvisionalRenderer implements ArcadeRenderer {
  private readonly root = new Container()
  private readonly field = new Graphics()
  private readonly judgeLine = new Graphics()
  private readonly noteLayer = new Container()
  private readonly unitRect = new GraphicsContext().rect(0, 0, 1, 1).fill(COLOUR_NOTE)
  private readonly pool: Graphics[] = []
  private width = 0
  private height = 0
  private columnX = 0
  private columnWidth = 0
  private judgeY = 0
  private noteHeight = 0
  private lastObjects: readonly LaneObjectState[] | null = null
  private lastTrackTimeMs = Number.NEGATIVE_INFINITY
  private firstLive = 0

  private constructor(playfieldRoot: Container, width: number, height: number) {
    this.root.label = 'arcade-provisional'
    this.root.addChild(this.field, this.noteLayer, this.judgeLine)
    playfieldRoot.addChild(this.root)
    this.resize(width, height)
  }

  static async create(playfieldRoot: Container, initialWidth: number, initialHeight: number): Promise<ProvisionalRenderer> {
    return new ProvisionalRenderer(playfieldRoot, initialWidth, initialHeight)
  }

  toModelInput(): null {
    return null
  }

  actionAt(canvasX: number, canvasY: number): string | null {
    if (canvasX < 0 || canvasY < 0 || canvasX > this.width || canvasY > this.height) return null
    return PROVISIONAL_ACTION
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    this.columnWidth = Math.min(width, height * COLUMN_ASPECT)
    this.columnX = (width - this.columnWidth) / 2
    this.judgeY = height * JUDGE_LINE_RATIO
    this.noteHeight = Math.max(4, height * NOTE_HEIGHT_RATIO)
    this.field.clear().rect(this.columnX, 0, this.columnWidth, height).fill({ color: COLOUR_FIELD, alpha: 0.85 })
    this.judgeLine.clear().rect(this.columnX, this.judgeY - 1.5, this.columnWidth, 3).fill(COLOUR_LINE)
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const objects = (ruleset as ProvisionalRuleset).laneObjects
    // Skip the finished prefix; start over when the object list changes or time goes back (seek, restart).
    if (objects !== this.lastObjects || trackTimeMs < this.lastTrackTimeMs) this.firstLive = 0
    this.lastObjects = objects
    this.lastTrackTimeMs = trackTimeMs
    while (this.firstLive < objects.length && isFinished(objects[this.firstLive]!, trackTimeMs)) this.firstLive++
    const pxPerMs = this.judgeY / PREEMPT_MS
    let used = 0
    for (let i = this.firstLive; i < objects.length; i++) {
      const o = objects[i]!
      const t = o.target
      if (t.time - trackTimeMs > PREEMPT_MS) break
      if (isFinished(o, trackTimeMs)) continue
      const doneMs = t.hold ? o.tailResultMs : o.headResultMs
      const headY = this.judgeY - (t.time - trackTimeMs) * pxPerMs
      const tailY = this.judgeY - (t.endTime - trackTimeMs) * pxPerMs
      const top = Math.min(tailY, headY) - this.noteHeight / 2
      const bottom = headY + this.noteHeight / 2
      if (bottom < 0 || top > this.height) continue
      const g = this.acquire(used++)
      g.position.set(this.columnX + this.columnWidth * 0.1, top)
      g.scale.set(this.columnWidth * 0.8, bottom - top)
      g.tint = tintOf(t.hold ? o.tailResult : o.headResult)
      g.alpha = doneMs === null ? 1 : Math.max(0, 1 - (trackTimeMs - doneMs) / FADE_OUT_MS)
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i]!.visible = false
  }

  dispose(): void {
    this.root.parent?.removeChild(this.root)
    for (const g of this.pool) g.destroy()
    this.pool.length = 0
    this.root.destroy({ children: true })
    this.unitRect.destroy()
  }

  private acquire(index: number): Graphics {
    let g = this.pool[index]
    if (g === undefined) {
      g = new Graphics(this.unitRect)
      this.pool.push(g)
      this.noteLayer.addChild(g)
    }
    g.visible = true
    return g
  }
}

function isFinished(o: LaneObjectState, trackTimeMs: number): boolean {
  const doneMs = o.target.hold ? o.tailResultMs : o.headResultMs
  return doneMs !== null && trackTimeMs - doneMs > FADE_OUT_MS
}

function tintOf(result: HitResult | null): number {
  if (result === null) return TINT_IDLE
  return isHit(result) ? TINT_HIT : TINT_MISS
}

// ---- mode definition ------------------------------------------------------------------------------------------------

const PROVISIONAL_KEYS = ['space', 'z', 'x', 'c', 'v', 'b', 'n', 'm']

export function provisionalMode(id: ArcadeModeId, options: ProvisionalOptions): ArcadeModeDef<ProvisionalObject> {
  const holdSpans = options.holdSpans === true
  const windowScale = 1
  const convert = (input: ArcadeConvertInput): ArcadeChart<ProvisionalObject> => provisionalConvert(id, input, holdSpans)
  return {
    id,
    available: options.available,
    converterVersion: PROVISIONAL_CONVERTER_VERSION,
    convert,
    createRuleset: () => new ProvisionalRuleset({ id, convert, windowScale }),
    createRenderer: (playfieldRoot, initialWidth, initialHeight) => ProvisionalRenderer.create(playfieldRoot, initialWidth, initialHeight),
    autoplay: (ruleset) => framesFromTargets((ruleset as ProvisionalRuleset).laneObjects.map((o) => o.target)),
    keyBindings: { [PROVISIONAL_ACTION]: PROVISIONAL_KEYS },
    keyCounterActions: [PROVISIONAL_ACTION],
    meterWindows: (overallDifficulty) => arcadeMeterWindows(overallDifficulty, windowScale),
    resultKinds: holdSpans ? LANE_RESULT_KINDS : [HitResult.Great, HitResult.Ok, HitResult.Miss],
    windowScale,
  }
}
