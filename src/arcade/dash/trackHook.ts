// #160 Dash: test hook `window.__owDashTrack()`: which presentation is shown, where the runner is, and the canvas positions
// of the objects drawn in the last frame (read from the Pixi scene graph's world transforms, not a copy of the projection
// formulas). Installed by `DashRenderer` only when `__OW_TEST_HOOKS__` is true; the snapshot is built when called.

import type { DashLane, DashObjectKind } from './convert.ts'

export interface DashTrackObject {
  readonly kind: DashObjectKind
  readonly lane: DashLane
  readonly time: number
  /** Canvas position of the drawn shape's anchor (gem centre, barrier base / side). */
  readonly x: number
  readonly y: number
  /** World scale of the shape (the depth runway shrinks distant objects). */
  readonly scale: number
}

export interface DashTrackSnapshot {
  readonly presentation: 'depth' | 'side'
  /** Canvas size the renderer was last resized to (CSS pixels). */
  readonly canvas: { readonly width: number; readonly height: number }
  /** The runner's lane (judgement state) and the glider's canvas position. */
  readonly runner: { readonly lane: DashLane; readonly x: number; readonly y: number }
  /** Canvas position where each lane's objects are judged (pad / receptor centre). */
  readonly judge: readonly [{ readonly x: number; readonly y: number }, { readonly x: number; readonly y: number }]
  /** Objects drawn in the last frame that are not judged yet (taps, hold heads, obstacles). */
  readonly objects: readonly DashTrackObject[]
  /** Track time of the last `render()`. */
  readonly trackTimeMs: number
}

type HookWindow = { __owDashTrack?: () => DashTrackSnapshot }

/** Installs the hook; returns the matching uninstall (removes it only if it is still ours). No-op outside a browser. */
export function installDashTrackHook(read: () => DashTrackSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owDashTrack = read
  return () => {
    if (w.__owDashTrack === read) delete w.__owDashTrack
  }
}
