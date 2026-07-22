<script lang="ts">
  // osu!catch object-placement tool (阶段8 编辑器). Catch objects only have a meaningful X
  // position + time (modes/catch/convert.ts never reads y — a HitCircle becomes one Fruit at
  // its x, a Slider becomes a "juice stream" whose x-over-time comes from sampling the path),
  // so — like editor/taiko/TaikoEditorTimeline.svelte — this replaces the full 2D playfield a
  // mode like osu!standard needs (editor/osu/OsuEditorCanvas.svelte) with a simplified
  // "1D position + time" strip: horizontal axis = time (same VIEW_WIDTH=1000 convention as
  // editor/Timeline.svelte / TaikoEditorTimeline.svelte), vertical axis = catch X position
  // (0..512 osu!px, mapped 1:1 to view units so no extra scale factor is needed). It replaces
  // the generic bottom Timeline for this mode (see EditorScreen.svelte) for the same reason
  // taiko's does: both would otherwise fight over clicks on the same strip.
  //
  // Gestures:
  //   - click empty space -> place a Fruit (HitCircle) at the clicked time + X
  //   - drag empty space  -> place a juice stream (Slider, linear, 2 control points at the drag's
  //                          start/end X) spanning the dragged time range — the control points'
  //                          X values are real/meaningful (unlike taiko's fixed placeholder), but
  //                          the declared `length` is solved backwards from the desired duration
  //                          via the beatmap's slider velocity at the start time (same technique
  //                          TaikoEditorTimeline.svelte's lengthForDuration uses for drumrolls),
  //                          not from the raw pixel distance between the two X values — this is
  //                          normal for osu! sliders (length is authoritative over raw geometry).
  //   - click existing object -> select it (Delete key removes the selection)
  // Every mutation goes through `dispatch` as an EditorCommand — this component never touches
  // EditorState fields directly (same rule every other placement tool in this codebase follows).
  import { onDestroy, onMount } from 'svelte'
  import { PLAYFIELD_WIDTH } from '../../engine/PixiApp'
  import { buildSliderPath, positionAtSlide } from '../../beatmap/sliderPath'
  import type { HitObject, HitSample, HitSoundFlags, Slider, SliderControlPoint } from '../../beatmap/types'
  import type { EditorCommand, EditorContext, EditorObjectId, EditorState } from '../EditorDocument'
  import { AddObjectsCommand, RemoveObjectsCommand, SelectCommand } from '../osu/commands'

  interface Props {
    editorState: EditorState
    context: EditorContext
    dispatch: (command: EditorCommand) => void
    /** Current playhead position, ms — same role as editor/Timeline.svelte's prop of the same name. */
    currentTimeMs: number
    durationMs: number
    onSeek: (timeMs: number) => void
  }
  let { editorState, context, dispatch, currentTimeMs, durationMs, onSeek }: Props = $props()

  const VIEW_WIDTH = 1000
  // Catch X is genuinely 0..PLAYFIELD_WIDTH osu!px — using that directly as the view's vertical
  // extent means catchXToViewY/viewYToCatchX need no extra scale factor, just a clamp.
  const VIEW_HEIGHT = PLAYFIELD_WIDTH
  const MAX_BEAT_LINES = 4000
  const HIT_TOLERANCE_VIEW_X = 6
  const HIT_TOLERANCE_VIEW_Y = 14
  const DRAG_THRESHOLD_VIEW_UNITS = 4
  const SLIDER_PATH_SAMPLES = 24

  // Catch never reads y (modes/catch/convert.ts) — 192 (playfield vertical centre) is a
  // conventional placeholder, matching TaikoEditorTimeline.svelte's CANONICAL_Y for the same reason.
  const FIXED_Y = 192
  const DEFAULT_SAMPLE: HitSample = { normalSet: 'None', additionSet: 'None', index: 0, volume: 0, filename: '' }
  const DEFAULT_HIT_SOUND: HitSoundFlags = { normal: true, whistle: false, finish: false, clap: false }

  let trackEl = $state<SVGSVGElement | undefined>(undefined)
  let dragViewX = $state<number | null>(null)
  let dragViewY = $state<number | null>(null)

  const effectiveDurationMs = $derived(Math.max(1000, durationMs))

  function timeToViewX(timeMs: number): number {
    return (timeMs / effectiveDurationMs) * VIEW_WIDTH
  }
  function viewXToTime(vx: number): number {
    return Math.max(0, Math.min(effectiveDurationMs, (vx / VIEW_WIDTH) * effectiveDurationMs))
  }
  function catchXToViewY(x: number): number {
    return Math.max(0, Math.min(VIEW_HEIGHT, x))
  }
  function viewYToCatchX(vy: number): number {
    return Math.max(0, Math.min(PLAYFIELD_WIDTH, vy))
  }

  // ---- beat grid (same approach as editor/Timeline.svelte) ----
  interface BeatLine { x: number; major: boolean }
  function computeBeatLines(doc: EditorState, spanMs: number): BeatLine[] {
    const uninherited = doc.timingPoints.filter((p) => p.uninherited && p.beatLength > 0).sort((a, b) => a.time - b.time)
    if (uninherited.length === 0) return []
    const lines: BeatLine[] = []
    const divisor = Math.max(1, doc.beatDivisor)
    for (let i = 0; i < uninherited.length; i++) {
      const tp = uninherited[i]
      if (tp.time >= spanMs) break
      const segmentEnd = i + 1 < uninherited.length ? Math.min(uninherited[i + 1].time, spanMs) : spanMs
      const step = tp.beatLength / divisor
      let beatIndex = 0
      for (let t = tp.time; t < segmentEnd; t += step) {
        if (t >= 0) lines.push({ x: timeToViewX(t), major: beatIndex % divisor === 0 })
        beatIndex++
        if (lines.length >= MAX_BEAT_LINES) return lines
      }
    }
    return lines
  }
  const beatLines = $derived(computeBeatLines(editorState, effectiveDurationMs))

  // ---- slider velocity math (mirrors modes/catch/convert.ts's private sliderSpanTiming, and
  // TaikoEditorTimeline.svelte's lengthForDuration — neither is exported, so re-derived here from
  // the same public formula: docs/FORMATS.md §1.2, pixelsPerBeat = SliderMultiplier*100*SV,
  // velocity = pixelsPerBeat/beatLength) ----
  function velocityAt(timeMs: number): number {
    let beatLength = 500
    let sv = 1
    for (const tp of editorState.timingPoints) {
      if (tp.time > timeMs) break
      if (tp.uninherited) { beatLength = tp.beatLength; sv = 1 } else sv = tp.sliderVelocityMultiplier
    }
    const pixelsPerBeat = editorState.beatmap.difficulty.sliderMultiplier * 100 * sv
    return beatLength > 0 ? pixelsPerBeat / beatLength : 0 // osu!px/ms
  }

  function lengthForDuration(startTimeMs: number, durationSpanMs: number): number {
    const velocity = velocityAt(startTimeMs)
    return velocity > 0 ? Math.max(1, velocity * durationSpanMs) : Math.max(1, durationSpanMs)
  }

  /** Inverse of lengthForDuration: how long (ms) this slider's whole traversal (all `slides` spans) takes. */
  function sliderDurationMs(slider: Slider): number {
    const velocity = velocityAt(slider.time)
    if (velocity <= 0) return 0
    const timePerSpan = slider.length / velocity
    return timePerSpan * Math.max(1, slider.slides)
  }

  // ---- hit-testing (time + catch-X proximity) ----
  function hitTest(viewX: number, viewY: number): EditorObjectId | null {
    let best: EditorObjectId | null = null
    let bestDist = Infinity
    for (const entry of editorState.objects) {
      const ovx = timeToViewX(entry.object.time)
      const ovy = catchXToViewY(entry.object.x)
      const dx = (ovx - viewX) / HIT_TOLERANCE_VIEW_X
      const dy = (ovy - viewY) / HIT_TOLERANCE_VIEW_Y
      const dist = dx * dx + dy * dy
      if (dist <= 1 && dist < bestDist) { bestDist = dist; best = entry.id }
    }
    return best
  }

  interface PressState { startViewX: number; startViewY: number; startTimeMs: number; startCatchX: number }
  let press = $state<PressState | null>(null)

  function clientToView(clientX: number, clientY: number): { vx: number; vy: number } | null {
    if (!trackEl) return null
    const rect = trackEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      vx: ((clientX - rect.left) / rect.width) * VIEW_WIDTH,
      vy: ((clientY - rect.top) / rect.height) * VIEW_HEIGHT,
    }
  }

  function handlePointerDown(e: PointerEvent): void {
    const v = clientToView(e.clientX, e.clientY)
    if (!v) return
    ;(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId)

    const existingId = hitTest(v.vx, v.vy)
    if (existingId !== null) {
      if (!(editorState.selectedIds.size === 1 && editorState.selectedIds.has(existingId))) {
        dispatch(new SelectCommand(new Set([existingId])))
      }
      press = null
      dragViewX = null
      dragViewY = null
      return
    }

    if (editorState.selectedIds.size > 0) dispatch(new SelectCommand(new Set()))
    const startTimeMs = viewXToTime(v.vx)
    onSeek(startTimeMs)
    press = { startViewX: v.vx, startViewY: v.vy, startTimeMs, startCatchX: viewYToCatchX(v.vy) }
    dragViewX = v.vx
    dragViewY = v.vy
  }

  function handlePointerMove(e: PointerEvent): void {
    if (!press) return
    const v = clientToView(e.clientX, e.clientY)
    if (!v) return
    dragViewX = v.vx
    dragViewY = v.vy
  }

  function handlePointerUp(): void {
    if (!press || dragViewX === null || dragViewY === null) {
      press = null
      dragViewX = null
      dragViewY = null
      return
    }

    const dxv = dragViewX - press.startViewX
    const dyv = dragViewY - press.startViewY
    const movedViewUnits = Math.hypot(dxv, dyv)

    if (movedViewUnits >= DRAG_THRESHOLD_VIEW_UNITS) {
      placeJuiceStream(press.startTimeMs, press.startCatchX, viewXToTime(dragViewX), viewYToCatchX(dragViewY))
    } else {
      placeFruit(press.startTimeMs, press.startCatchX)
    }

    press = null
    dragViewX = null
    dragViewY = null
  }

  function placeFruit(timeMs: number, x: number): void {
    const circle: HitObject = {
      kind: 'circle', x: Math.round(x), y: FIXED_Y, time: Math.round(timeMs),
      newCombo: false, comboColourSkip: 0, hitSound: { ...DEFAULT_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
    }
    dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: circle }]))
  }

  function placeJuiceStream(timeA: number, xA: number, timeB: number, xB: number): void {
    const [headTime, headX, tailTime, tailX] = timeA <= timeB ? [timeA, xA, timeB, xB] : [timeB, xB, timeA, xA]
    const durationSpan = Math.max(30, tailTime - headTime)
    const controlPoints: SliderControlPoint[] = [
      { x: Math.round(headX), y: FIXED_Y },
      { x: Math.round(tailX), y: FIXED_Y },
    ]
    const slider: Slider = {
      kind: 'slider', x: controlPoints[0].x, y: FIXED_Y, time: Math.round(headTime),
      newCombo: false, comboColourSkip: 0, hitSound: { ...DEFAULT_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
      curveType: 'linear', controlPoints, slides: 1, length: lengthForDuration(headTime, durationSpan),
      edgeSounds: [{ ...DEFAULT_HIT_SOUND }, { ...DEFAULT_HIT_SOUND }],
      edgeSamples: [{ normalSet: 'None', additionSet: 'None' }, { normalSet: 'None', additionSet: 'None' }],
    }
    dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: slider }]))
  }

  function handleKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Delete') return
    const tag = (document.activeElement?.tagName ?? '').toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return
    if (editorState.selectedIds.size === 0) return
    dispatch(new RemoveObjectsCommand(new Set(editorState.selectedIds)))
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  })
  onDestroy(() => window.removeEventListener('keydown', handleKeyDown))

  /** (viewX, viewY) polyline points tracing a slider's X-over-time (progress->time is linear
   *  within a span, matching modes/catch/convert.ts's own model exactly). */
  function juiceStreamPolyline(slider: Slider): string {
    const path = buildSliderPath(slider.curveType, slider.controlPoints, slider.length)
    if (path.points.length < 2) return ''
    const duration = sliderDurationMs(slider)
    const pts: string[] = []
    for (let i = 0; i <= SLIDER_PATH_SAMPLES; i++) {
      const progress = i / SLIDER_PATH_SAMPLES
      const pos = positionAtSlide(path, slider.slides, progress)
      const t = slider.time + progress * duration
      pts.push(`${timeToViewX(t)},${catchXToViewY(pos.x)}`)
    }
    return pts.join(' ')
  }

  const FALLBACK_COMBO_COLOURS = [
    { r: 255, g: 192, b: 64 }, { r: 64, g: 192, b: 255 }, { r: 255, g: 96, b: 160 }, { r: 128, g: 255, b: 128 },
  ]
  function colourFor(index: number): string {
    const palette = editorState.beatmap.comboColours.length > 0 ? editorState.beatmap.comboColours : FALLBACK_COMBO_COLOURS
    const c = palette[index % palette.length]
    return `rgb(${c.r}, ${c.g}, ${c.b})`
  }
</script>

<svg
  bind:this={trackEl}
  class="catch-editor-canvas"
  viewBox="0 0 {VIEW_WIDTH} {VIEW_HEIGHT}"
  preserveAspectRatio="none"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerUp}
  role="slider"
  tabindex="0"
  aria-label="catch 谱面编辑视图（点击放置水果，拖拽放置果汁流）"
  aria-valuemin="0"
  aria-valuemax={effectiveDurationMs}
  aria-valuenow={currentTimeMs}
>
  <rect x="0" y="0" width={VIEW_WIDTH} height={VIEW_HEIGHT} class="track-bg" />

  {#each beatLines as line, i (i)}
    <line x1={line.x} y1="0" x2={line.x} y2={VIEW_HEIGHT} class="beat-line" class:major={line.major} />
  {/each}

  {#if press && dragViewX !== null && dragViewY !== null && Math.hypot(dragViewX - press.startViewX, dragViewY - press.startViewY) >= DRAG_THRESHOLD_VIEW_UNITS}
    <line x1={press.startViewX} y1={press.startViewY} x2={dragViewX} y2={dragViewY} class="drag-preview" />
  {/if}

  {#each editorState.objects as entry, index (entry.id)}
    {#if entry.object.kind === 'slider'}
      <polyline points={juiceStreamPolyline(entry.object)} class="juice-stream" stroke={colourFor(index)} />
    {/if}
    <circle
      cx={timeToViewX(entry.object.time)}
      cy={catchXToViewY(entry.object.x)}
      r="7"
      class="object-dot"
      class:selected={editorState.selectedIds.has(entry.id)}
      fill={colourFor(index)}
    />
  {/each}

  <line x1={timeToViewX(currentTimeMs)} y1="0" x2={timeToViewX(currentTimeMs)} y2={VIEW_HEIGHT} class="playhead" />
</svg>

<style>
  .catch-editor-canvas {
    width: 100%;
    height: 100%;
    min-height: 240px;
    display: block;
    cursor: crosshair;
    touch-action: none;
    background: var(--bg);
  }

  .track-bg {
    fill: var(--panel);
  }

  .beat-line {
    stroke: color-mix(in srgb, var(--text) 15%, transparent);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .beat-line.major {
    stroke: color-mix(in srgb, var(--text) 38%, transparent);
    stroke-width: 1.5;
  }

  .object-dot {
    stroke: rgba(0, 0, 0, 0.6);
    stroke-width: 0.5;
    vector-effect: non-scaling-stroke;
  }

  .object-dot.selected {
    stroke: #fff;
    stroke-width: 2;
  }

  .juice-stream {
    fill: none;
    stroke-width: 3;
    opacity: 0.5;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }

  .drag-preview {
    stroke: rgba(255, 255, 255, 0.5);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }

  .playhead {
    stroke: var(--accent);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
</style>
