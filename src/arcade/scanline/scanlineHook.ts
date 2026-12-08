// #160 Scanline: test hook `window.__owArcadeScanline()`. The playfield box, the line, the tracked position, the chart
// with canvas coordinates and judge states, and the presses the renderer was told about. Installed by the renderer only
// when `__OW_TEST_HOOKS__` is true (the release build strips it); the snapshot is built only when called.

export interface ScanlineHookObject {
  readonly kind: 'click' | 'hold' | 'drag'
  readonly time: number
  readonly endTime: number
  /** Head position in canvas pixels. */
  readonly x: number
  readonly y: number
  /** `HitResult` numbers, `null` while pending. `tail` is the hold tail (null for clicks and drags). */
  readonly head: number | null
  readonly tail: number | null
  /** Drag nodes: `[time, canvas x, canvas y, result]`. */
  readonly nodes: readonly (readonly [number, number, number, number | null])[]
}

export interface ScanlineHookSnapshot {
  readonly canvas: { readonly width: number; readonly height: number }
  /** The 2:1 playfield box in canvas pixels. */
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  /** Track time of the last `render()`. */
  readonly trackTimeMs: number
  /** Line x in canvas pixels as drawn (scene graph), its direction and the sweep count at the last frame. */
  readonly line: { readonly x: number; readonly direction: 1 | -1; readonly sweep: number }
  readonly held: boolean
  /** The tracked position in canvas pixels at the last frame. */
  readonly position: { readonly x: number; readonly y: number }
  /** Heads drawn in the last frame (pending objects): chart index and canvas position from the scene graph. */
  readonly drawn: readonly { readonly index: number; readonly x: number; readonly y: number; readonly alpha: number }[]
  /** Track times of presses the renderer received (`onRulesetInput`), oldest first, at most the last 256. */
  readonly presses: readonly number[]
  readonly objects: readonly ScanlineHookObject[]
}

type HookWindow = { __owArcadeScanline?: () => ScanlineHookSnapshot }

/** Installs the hook; returns the matching uninstall (removes it only if it is still this one). No-op outside a browser. */
export function installScanlineHook(read: () => ScanlineHookSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owArcadeScanline = read
  return () => {
    if (w.__owArcadeScanline === read) delete w.__owArcadeScanline
  }
}
