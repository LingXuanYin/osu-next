// #160 Trace: test hook `window.__owArcadeTrace()`. The frame, the strike bar, the spark and the nodes on screen as the last
// frame drew them (canvas pixels), the presses the renderer was told about, and the judge state. Installed by the renderer
// only when `__OW_TEST_HOOKS__` is true (the release build strips it); the snapshot is allocated only when called.

export interface TraceHookSnapshot {
  readonly canvas: { readonly width: number; readonly height: number }
  readonly frame: { readonly x: number; readonly width: number; readonly barY: number }
  /** Track time of the last `render()`. */
  readonly trackTimeMs: number
  readonly spark: { readonly x: number; readonly y: number }
  /** Nodes drawn in the last frame (waiting, riding the bar while held, or fading after a miss). */
  readonly nodes: readonly { readonly index: number; readonly time: number; readonly x: number; readonly y: number; readonly alpha: number }[]
  /** Track times of the presses the renderer received (`onRulesetInput`), oldest first, at most the last 256. */
  readonly presses: readonly number[]
  /** Per object, in time order: `[time, endTime, headResult, tailResult]` (`HitResult` numbers, `null` while pending). */
  readonly objects: readonly (readonly [number, number, number | null, number | null])[]
}

type HookWindow = { __owArcadeTrace?: () => TraceHookSnapshot }

/** Installs the hook; returns the matching uninstall (removes it only if it is still this one). No-op outside a browser. */
export function installTraceHook(read: () => TraceHookSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owArcadeTrace = read
  return () => {
    if (w.__owArcadeTrace === read) delete w.__owArcadeTrace
  }
}
