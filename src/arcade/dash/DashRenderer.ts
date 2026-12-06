// #160 Dash renderer: holds both presentations for the whole session and shows one of them. `resize()` picks by the
// aspect ratio `h / w`: above `PORTRAIT_ENTER` the depth runway, below `LANDSCAPE_ENTER` the side scroller, in between
// the current one stays (hysteresis, so a window dragged around square does not flicker). Switching only changes the two
// containers' visibility; the ruleset (judgement, score) never knows. `actionAt` asks the visible view: left / right half
// in portrait, upper / lower half in landscape.

import { Container } from 'pixi.js'
import type { ModeRuleset } from '../../modes/types.ts'
import { failObjectLayerAlpha } from '../../modes/shared/failDrop.ts'
import type { ArcadeRenderer } from '../core/types.ts'
import { DashDepthView } from './DashDepthView.ts'
import type { DashRuleset } from './DashRuleset.ts'
import { DashSideView } from './DashSideView.ts'
import { snapshotOf, type DashView } from './dashVisuals.ts'
import { installDashTrackHook, type DashTrackSnapshot } from './trackHook.ts'

export type DashPresentation = 'depth' | 'side'

/** `h / w` above this switches to the depth runway. */
export const PORTRAIT_ENTER = 1.1
/** `h / w` below this switches to the side scroller. */
export const LANDSCAPE_ENTER = 0.9

/** Presentation for a new size given the current one (`null` before the first layout: the nearer side of square). */
export function choosePresentation(width: number, height: number, current: DashPresentation | null): DashPresentation {
  const ratio = height / Math.max(1, width)
  if (ratio > PORTRAIT_ENTER) return 'depth'
  if (ratio < LANDSCAPE_ENTER) return 'side'
  return current ?? (ratio >= 1 ? 'depth' : 'side')
}

export class DashRenderer implements ArcadeRenderer {
  private readonly root = new Container({ label: 'arcade-dash' })
  private readonly depth = new DashDepthView()
  private readonly side = new DashSideView()
  private current: DashPresentation | null = null
  private failDrop: { failStartTrackMs: number; terminal: boolean } | null = null
  private width = 0
  private height = 0
  private lastTrackTimeMs = 0
  private lastRuleset: DashRuleset | null = null
  private readonly removeTrackHook: () => void

  private constructor(playfieldRoot: Container, width: number, height: number) {
    this.root.addChild(this.depth.root, this.side.root)
    playfieldRoot.addChild(this.root)
    this.resize(width, height)
    if (__OW_TEST_HOOKS__) {
      this.depth.trackEnabled = true
      this.side.trackEnabled = true
    }
    this.removeTrackHook = __OW_TEST_HOOKS__ ? installDashTrackHook(() => this.trackSnapshot()) : () => undefined
  }

  static async create(playfieldRoot: Container, initialWidth: number, initialHeight: number): Promise<DashRenderer> {
    return new DashRenderer(playfieldRoot, initialWidth, initialHeight)
  }

  /** The visible presentation. */
  get presentation(): DashPresentation {
    return this.current ?? 'depth'
  }

  toModelInput(): null {
    return null
  }

  actionAt(canvasX: number, canvasY: number): string | null {
    return this.view().actionAt(canvasX, canvasY)
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    this.current = choosePresentation(width, height, this.current)
    this.depth.root.visible = this.current === 'depth'
    this.side.root.visible = this.current === 'side'
    this.depth.layout(width, height)
    this.side.layout(width, height)
    this.root.label = `arcade-dash:${this.current}`
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const view = this.view()
    const drop = this.failDrop
    view.setObjectAlpha(drop === null ? 1 : failObjectLayerAlpha(trackTimeMs, drop.failStartTrackMs, drop.terminal))
    view.draw(snapshotOf(ruleset as DashRuleset, trackTimeMs), trackTimeMs)
    this.lastTrackTimeMs = trackTimeMs
    this.lastRuleset = ruleset as DashRuleset
  }

  setFailDrop(state: { failStartTrackMs: number; terminal: boolean } | null): void {
    this.failDrop = state
  }

  dispose(): void {
    this.removeTrackHook()
    this.lastRuleset = null
    this.root.parent?.removeChild(this.root)
    this.depth.dispose()
    this.side.dispose()
    this.root.destroy({ children: true })
  }

  /** `__owDashTrack` reading (test hooks only). */
  private trackSnapshot(): DashTrackSnapshot {
    const view = this.view()
    const runner = view.runnerSprite.getGlobalPosition()
    const objects = view.trackItems.map((item) => {
      const p = item.sprite.getGlobalPosition()
      return { kind: item.kind, lane: item.lane, time: item.time, x: p.x, y: p.y, scale: Math.hypot(item.sprite.worldTransform.a, item.sprite.worldTransform.b) }
    })
    return {
      presentation: this.presentation,
      canvas: { width: this.width, height: this.height },
      runner: { lane: this.lastRuleset?.runner().lane ?? 0, x: runner.x, y: runner.y },
      judge: view.judgePoints(),
      objects,
      trackTimeMs: this.lastTrackTimeMs,
    }
  }

  private view(): DashView {
    return this.current === 'side' ? this.side : this.depth
  }
}
