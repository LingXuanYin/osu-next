// #160 Pair 2 prerequisite: test fixtures of position input (not shipped).
//
//   - A test-only position mode ("catcher"): every rhythm event is a target x the position must be within
//     `CATCHER_HALF_WIDTH` of at the event time. It is the subject of the seek and replay contract tests of the core,
//     the same way the provisional mode is for buttons. Its judge is also the minimal example of a position judge:
//     it reads the base's `positions` track and judges `POSITION_SETTLE_MS` after the target time.
//   - A fake DOM (target element, `window`, pointer / key events, audio clock) for driving `attachArcadeInput` in node.

import type { Beatmap } from '../../beatmap/types.ts'
import type { AudioClock } from '../../engine/AudioClock.ts'
import type { DrainPeriodObject } from '../../scoring/healthProcessor.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { JudgementDescriptor } from '../../scoring/judgementResult.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ArcadeRulesetBase, type ArcadeJudge, type ArcadeJudgementSink, type ArcadePassiveEvent } from './ArcadeRulesetBase.ts'
import { POSITION_SETTLE_MS, type ReadonlyPositionTrack } from './position.ts'
import { extractRhythm } from './rhythm.ts'
import type { ArcadeChart, ArcadeConvertInput, ArcadeInput, ArcadeRenderer } from './types.ts'

// ---- the catcher test mode ----------------------------------------------------------------------------------------

export const CATCHER_HALF_WIDTH = 0.08

export interface CatcherTarget {
  readonly time: number
  readonly x: number
}

export interface CatcherObjectState {
  readonly target: CatcherTarget
  result: HitResult | null
}

export function catcherConvert(input: ArcadeConvertInput): ArcadeChart<CatcherTarget> {
  const objects = extractRhythm(input.beatmap).map((e) => ({ time: e.time, x: Math.round((e.x / 512) * 1e4) / 1e4 }))
  return { mode: 'bounce', converterVersion: 1, objects, breaks: input.beatmap.breaks }
}

class CatcherJudge implements ArcadeJudge {
  readonly objects: CatcherObjectState[]
  readonly descriptors: readonly JudgementDescriptor[]
  readonly drainObjects: readonly DrainPeriodObject[]
  private readonly track: ReadonlyPositionTrack
  private readonly sink: ArcadeJudgementSink
  private cursor = 0

  constructor(targets: readonly CatcherTarget[], track: ReadonlyPositionTrack, sink: ArcadeJudgementSink) {
    this.objects = targets.map((target) => ({ target, result: null }))
    this.descriptors = targets.map((t) => ({ maxResult: HitResult.Great, endTimeMs: t.time, hasHitWindows: false }))
    this.drainObjects = targets.map((t) => ({ startTimeMs: t.time, endTimeMs: t.time }))
    this.track = track
    this.sink = sink
  }

  applyInput(input: ArcadeInput): boolean {
    // Position inputs are accepted (so the base tracks and logs them); this mode has no buttons.
    return input.kind === 'position'
  }

  passiveUntil(trackTimeMs: number): readonly ArcadePassiveEvent[] {
    while (this.cursor < this.objects.length && this.objects[this.cursor]!.result !== null) this.cursor++
    const events: ArcadePassiveEvent[] = []
    for (let i = this.cursor; i < this.objects.length; i++) {
      const o = this.objects[i]!
      const at = o.target.time + POSITION_SETTLE_MS
      if (at >= trackTimeMs) break
      events.push({ atMs: at, run: () => this.judge(o, trackTimeMs) })
    }
    return events
  }

  resync(): void {
    this.cursor = 0
  }

  private judge(o: CatcherObjectState, detectedAtMs: number): void {
    if (o.result !== null) return
    const p = this.track.at(o.target.time)
    const result = Math.abs(p.x - o.target.x) <= CATCHER_HALF_WIDTH ? HitResult.Great : HitResult.Miss
    this.sink.commit(
      {
        type: result,
        maxResult: HitResult.Great,
        objectTimeMs: o.target.time,
        timeOffsetMs: POSITION_SETTLE_MS,
        maxJudgementOffsetMs: POSITION_SETTLE_MS,
        passiveThresholdMs: POSITION_SETTLE_MS,
        hasHitWindows: false,
        detectedAtMs,
        hitObject: o,
        samples: [],
        pan: o.target.x,
      },
      () => {
        o.result = null
      },
    )
    o.result = result
  }
}

export class CatcherRuleset extends ArcadeRulesetBase<CatcherTarget> {
  private catcherJudge: CatcherJudge | null = null

  constructor() {
    super({ id: 'bounce', convert: catcherConvert, windowScale: 1 })
  }

  protected createJudge(chart: ArcadeChart<CatcherTarget>, _windows: unknown, sink: ArcadeJudgementSink): ArcadeJudge {
    this.catcherJudge = new CatcherJudge(chart.objects, this.positions, sink)
    return this.catcherJudge
  }

  get catcherObjects(): readonly CatcherObjectState[] {
    return this.catcherJudge?.objects ?? []
  }
}

/** A synthetic osu! beatmap with circles at `(x, time)`; 120 BPM. */
export function catcherBeatmap(circles: ReadonlyArray<readonly [x: number, time: number]>): Beatmap {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'Mode: 0',
    '',
    '[Difficulty]',
    'HPDrainRate:6',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,0,100,1,0',
    '',
    '[HitObjects]',
    ...circles.map(([x, time]) => `${x},192,${time},1,0`),
    '',
  ].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

// ---- fake DOM ------------------------------------------------------------------------------------------------------

type Listener = (event: unknown) => void

export class FakeEventTarget {
  private readonly listeners = new Map<string, Set<Listener>>()

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type)
    if (set === undefined) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }

  fire(type: string, event: object): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ type, ...event })
  }

  listenerCount(): number {
    let n = 0
    for (const set of this.listeners.values()) n += set.size
    return n
  }
}

export class FakeTarget extends FakeEventTarget {
  getBoundingClientRect(): { left: number; top: number } {
    return { left: 0, top: 0 }
  }
}

/** Installs a fake `window` (the input layer listens for moves, ups and keys there) and returns it with an uninstaller. */
export function installFakeWindow(): { readonly window: FakeEventTarget; uninstall(): void } {
  const holder = globalThis as { window?: unknown }
  const previous = holder.window
  const fake = new FakeEventTarget()
  holder.window = fake
  return {
    window: fake,
    uninstall(): void {
      if (previous === undefined) delete holder.window
      else holder.window = previous
    },
  }
}

/** An audio clock whose time the test sets. Event timestamps lie in the future, so the queue delay correction is 0 and
 *  every input's `timeMs` is exactly `nowMs`. */
export class FakeClock {
  nowMs = 0
  readonly currentRate = 1
  getCurrentTimeMs(): number {
    return this.nowMs
  }
  asAudioClock(): AudioClock {
    return this as unknown as AudioClock
  }
}

export const FUTURE_TIMESTAMP = Number.MAX_SAFE_INTEGER

export interface PointerInit {
  readonly pointerId: number
  readonly clientX: number
  readonly clientY: number
  readonly pointerType?: 'mouse' | 'touch' | 'pen'
  readonly buttons?: number
}

export function pointerEvent(init: PointerInit): object {
  return { pointerType: 'touch', buttons: 1, ...init, timeStamp: FUTURE_TIMESTAMP }
}

export function keyEvent(code: string, repeat = false): object {
  return { code, repeat, timeStamp: FUTURE_TIMESTAMP }
}

/** A renderer on a 1000 x 500 canvas: `positionAt` maps to [0, 1] x [0, 1] and returns `null` outside;
 *  `actionAt` returns `action` (default `null`: a pure position mode). */
export function fakeRenderer(options: { action?: string | null; position?: boolean } = {}): ArcadeRenderer {
  const action = options.action ?? null
  const renderer: ArcadeRenderer = {
    toModelInput: () => null,
    resize: () => {},
    render: () => {},
    dispose: () => {},
    actionAt: (x, y) => (x < 0 || y < 0 || x > 1000 || y > 500 ? null : action),
  }
  if (options.position !== false) {
    renderer.positionAt = (x, y) => (x < 0 || y < 0 || x > 1000 || y > 500 ? null : { x: x / 1000, y: y / 500 })
  }
  return renderer
}
