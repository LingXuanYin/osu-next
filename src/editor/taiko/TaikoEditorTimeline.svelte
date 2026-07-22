<script lang="ts">
  // osu!taiko object-placement timeline (阶段8 编辑器). Reuses the same beat-grid/object-dot/
  // playhead SVG rendering approach as the read-only editor/Timeline.svelte, but adds placement
  // gestures on top: taiko notes have no meaningful x/y (modes/taiko/convert.ts never reads them —
  // don/kat comes from hitSound bits, not position), so this replaces the 2D playfield a mode like
  // osu!standard needs (see editor/osu/OsuEditorCanvas.svelte) with a purely time-axis tool. It
  // replaces editor/Timeline.svelte entirely for taiko mode in EditorScreen.svelte (rather than
  // composing alongside it) since both would otherwise fight over clicks on the same strip.
  //
  // Gestures (task brief):
  //   - click empty space            -> insert a don HitCircle at the clicked time
  //   - shift+click empty space      -> insert a kat HitCircle (hitSound.whistle set) at that time
  //   - drag across empty space      -> insert a drumroll (Slider) spanning the dragged time range
  //   - press-and-hold (no movement) -> insert a spinner spanning the held wall-clock duration
  //   - click an existing object     -> select it (Delete key removes the selection)
  // Every mutation goes through `dispatch` as an EditorCommand — this component never touches
  // EditorState fields directly (same rule OsuEditorCanvas.svelte follows). AddObjectsCommand/
  // RemoveObjectsCommand/SelectCommand are mode-agnostic (no osu-specific fields), so they're
  // reused directly from editor/osu/commands.ts rather than duplicated here.
  import { onDestroy, onMount } from 'svelte'
  import type { EditorCommand, EditorContext, EditorObjectId, EditorState } from '../EditorDocument'
  import type { HitObject, HitSample, HitSoundFlags, Slider, SliderControlPoint } from '../../beatmap/types'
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
  const VIEW_HEIGHT = 80
  const MAX_BEAT_LINES = 4000
  const HIT_TOLERANCE_VIEW_UNITS = 6
  const DRAG_THRESHOLD_VIEW_UNITS = 4
  const LONG_PRESS_MS = 350

  // taiko!'s hit objects carry no meaningful position (modes/taiko/convert.ts never reads x/y) —
  // 256,192 (playfield centre) is the conventional value real osu!taiko maps use for this.
  const CANONICAL_X = 256
  const CANONICAL_Y = 192
  const DEFAULT_SAMPLE: HitSample = { normalSet: 'None', additionSet: 'None', index: 0, volume: 0, filename: '' }
  const NEUTRAL_HIT_SOUND: HitSoundFlags = { normal: true, whistle: false, finish: false, clap: false }

  /** Mirrors modes/taiko/convert.ts's classifyHitType exactly (in reverse: type -> flags rather
   *  than flags -> type) — kat is Whistle-or-Clap, this always sets Whistle. */
  function hitSoundFor(hitType: 'don' | 'kat'): HitSoundFlags {
    return { normal: true, whistle: hitType === 'kat', finish: false, clap: false }
  }

  let trackEl = $state<SVGSVGElement | undefined>(undefined)
  let dragViewX = $state<number | null>(null) // live drag/preview end position

  const effectiveDurationMs = $derived(Math.max(1000, durationMs))

  function timeToX(timeMs: number): number {
    return (timeMs / effectiveDurationMs) * VIEW_WIDTH
  }
  function xToTime(x: number): number {
    return Math.max(0, Math.min(effectiveDurationMs, (x / VIEW_WIDTH) * effectiveDurationMs))
  }

  // ---- beat grid (same approach as editor/Timeline.svelte) ----
  interface BeatLine {
    x: number
    major: boolean
  }
  function computeBeatLines(doc: EditorState, spanMs: number): BeatLine[] {
    const uninherited = doc.timingPoints
      .filter((p) => p.uninherited && p.beatLength > 0)
      .sort((a, b) => a.time - b.time)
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
        if (t >= 0) lines.push({ x: timeToX(t), major: beatIndex % divisor === 0 })
        beatIndex++
        if (lines.length >= MAX_BEAT_LINES) return lines
      }
    }
    return lines
  }
  const beatLines = $derived(computeBeatLines(editorState, effectiveDurationMs))

  // ---- velocity math for drumroll length ----
  // modes/taiko/convert.ts's beatLengthAt/sliderVelocityMultiplierAt/sliderDurationMs aren't
  // exported (they're that module's private helpers), so this re-derives the same public formula
  // from docs/FORMATS.md §1.2 (pixelsPerBeat = SliderMultiplier*100*SV, velocity =
  // pixelsPerBeat/beatLength) in reverse: given a desired duration, solve for the Slider.length
  // that produces it, so a dragged drumroll's on-screen span matches its actual played duration.
  function beatLengthAt(timeMs: number): number {
    let beatLength = 500
    for (const tp of editorState.timingPoints) {
      if (!tp.uninherited) continue
      if (tp.time > timeMs) break
      beatLength = tp.beatLength
    }
    return beatLength > 0 ? beatLength : 500
  }
  function sliderVelocityMultiplierAt(timeMs: number): number {
    let sv = 1
    for (const tp of editorState.timingPoints) {
      if (tp.time > timeMs) break
      sv = tp.sliderVelocityMultiplier
    }
    return sv
  }
  function velocityAt(timeMs: number): number {
    const beatLength = beatLengthAt(timeMs)
    const sv = sliderVelocityMultiplierAt(timeMs)
    return (editorState.beatmap.difficulty.sliderMultiplier * 100 * sv) / beatLength // osu!px/ms
  }
  function lengthForDuration(startTimeMs: number, durationSpanMs: number): number {
    return Math.max(1, velocityAt(startTimeMs) * durationSpanMs)
  }
  /** Sliders (drumrolls) carry no endTime field — their duration is derived from length/velocity,
   *  same formula as modes/taiko/convert.ts's sliderDurationMs, inverted by lengthForDuration above. */
  function sliderEndTime(slider: Slider): number {
    const velocity = velocityAt(slider.time)
    if (velocity <= 0) return slider.time
    return slider.time + (slider.length / velocity) * slider.slides
  }
  function objectEndTime(obj: HitObject): number {
    if (obj.kind === 'spinner' || obj.kind === 'maniaHold') return obj.endTime
    if (obj.kind === 'slider') return sliderEndTime(obj)
    return obj.time
  }

  // ---- hit-testing existing objects (time-proximity only — taiko has no 2D position) ----
  function hitTest(clickViewX: number): EditorObjectId | null {
    let best: EditorObjectId | null = null
    let bestDist = Infinity
    for (const entry of editorState.objects) {
      const dist = Math.abs(timeToX(entry.object.time) - clickViewX)
      if (dist <= HIT_TOLERANCE_VIEW_UNITS && dist < bestDist) {
        bestDist = dist
        best = entry.id
      }
    }
    return best
  }

  // ---- gesture state ----
  interface PressState {
    startViewX: number
    startTimeMs: number
    startPerfMs: number
    shiftKey: boolean
  }
  let press = $state<PressState | null>(null)

  function clientXToViewX(clientX: number): number | null {
    if (!trackEl) return null
    const rect = trackEl.getBoundingClientRect()
    if (rect.width <= 0) return null
    return ((clientX - rect.left) / rect.width) * VIEW_WIDTH
  }

  function handlePointerDown(e: PointerEvent): void {
    const viewX = clientXToViewX(e.clientX)
    if (viewX === null) return
    ;(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId)

    const existingId = hitTest(viewX)
    if (existingId !== null) {
      if (!(editorState.selectedIds.size === 1 && editorState.selectedIds.has(existingId))) {
        dispatch(new SelectCommand(new Set([existingId])))
      }
      press = null
      dragViewX = null
      return
    }

    if (editorState.selectedIds.size > 0) dispatch(new SelectCommand(new Set()))
    const startTimeMs = xToTime(viewX)
    onSeek(startTimeMs)
    press = { startViewX: viewX, startTimeMs, startPerfMs: performance.now(), shiftKey: e.shiftKey }
    dragViewX = viewX
  }

  function handlePointerMove(e: PointerEvent): void {
    if (!press) return
    const viewX = clientXToViewX(e.clientX)
    if (viewX === null) return
    dragViewX = viewX
  }

  function handlePointerUp(): void {
    if (!press || dragViewX === null) {
      press = null
      dragViewX = null
      return
    }

    const movedViewUnits = Math.abs(dragViewX - press.startViewX)
    const elapsedWallMs = performance.now() - press.startPerfMs

    if (movedViewUnits >= DRAG_THRESHOLD_VIEW_UNITS) {
      placeDrumroll(press.startTimeMs, xToTime(dragViewX))
    } else if (elapsedWallMs >= LONG_PRESS_MS) {
      placeSpinner(press.startTimeMs, press.startTimeMs + elapsedWallMs)
    } else {
      placeCircle(press.startTimeMs, press.shiftKey ? 'kat' : 'don')
    }

    press = null
    dragViewX = null
  }

  function placeCircle(time: number, hitType: 'don' | 'kat'): void {
    const circle: HitObject = {
      kind: 'circle', x: CANONICAL_X, y: CANONICAL_Y, time: Math.round(time),
      newCombo: false, comboColourSkip: 0, hitSound: hitSoundFor(hitType), samples: { ...DEFAULT_SAMPLE },
    }
    dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: circle }]))
  }

  /** Drumrolls have no don/kat identity (modes/taiko/convert.ts converts every Slider to a
   *  drumroll regardless of hitSound content) — hitSound here is a neutral placeholder. */
  function placeDrumroll(startTime: number, endTime: number): void {
    const t0 = Math.min(startTime, endTime)
    const t1 = Math.max(startTime, endTime)
    const durationSpan = Math.max(30, t1 - t0)
    const controlPoints: SliderControlPoint[] = [
      { x: CANONICAL_X, y: CANONICAL_Y },
      { x: CANONICAL_X, y: CANONICAL_Y },
    ]
    const slider: Slider = {
      kind: 'slider', x: CANONICAL_X, y: CANONICAL_Y, time: Math.round(t0),
      newCombo: false, comboColourSkip: 0, hitSound: { ...NEUTRAL_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
      curveType: 'linear', controlPoints, slides: 1, length: lengthForDuration(t0, durationSpan),
      edgeSounds: [{ ...NEUTRAL_HIT_SOUND }, { ...NEUTRAL_HIT_SOUND }],
      edgeSamples: [{ normalSet: 'None', additionSet: 'None' }, { normalSet: 'None', additionSet: 'None' }],
    }
    dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: slider }]))
  }

  function placeSpinner(startTime: number, endTime: number): void {
    const spinner: HitObject = {
      kind: 'spinner', x: CANONICAL_X, y: CANONICAL_Y, time: Math.round(startTime),
      endTime: Math.round(Math.max(startTime + 30, endTime)),
      newCombo: false, comboColourSkip: 0, hitSound: { ...NEUTRAL_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
    }
    dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: spinner }]))
  }

  function handleKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Delete') return
    const tag = (document.activeElement?.tagName ?? '').toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return // don't eat Delete while editing a panel field
    if (editorState.selectedIds.size === 0) return
    dispatch(new RemoveObjectsCommand(new Set(editorState.selectedIds)))
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  })
  onDestroy(() => window.removeEventListener('keydown', handleKeyDown))

  function dotColour(obj: HitObject): string {
    if (obj.kind === 'circle') return obj.hitSound.whistle || obj.hitSound.clap ? '#4f7fd9' : '#d94f4f'
    if (obj.kind === 'slider') return '#d98a4f'
    if (obj.kind === 'spinner') return '#ffe066'
    return '#7ee787'
  }
</script>

<svg
  bind:this={trackEl}
  class="taiko-timeline"
  viewBox="0 0 {VIEW_WIDTH} {VIEW_HEIGHT}"
  preserveAspectRatio="none"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerUp}
  role="slider"
  tabindex="0"
  aria-label="taiko 谱面时间轴（点击放置 don，Shift+点击放置 kat，拖拽放置鼓卷，长按放置转盘）"
  aria-valuemin="0"
  aria-valuemax={effectiveDurationMs}
  aria-valuenow={currentTimeMs}
>
  <rect x="0" y="0" width={VIEW_WIDTH} height={VIEW_HEIGHT} class="track-bg" />

  {#each beatLines as line, i (i)}
    <line x1={line.x} y1="0" x2={line.x} y2={VIEW_HEIGHT} class="beat-line" class:major={line.major} />
  {/each}

  {#if press && dragViewX !== null && Math.abs(dragViewX - press.startViewX) >= DRAG_THRESHOLD_VIEW_UNITS}
    <rect
      x={Math.min(press.startViewX, dragViewX)}
      y="8"
      width={Math.abs(dragViewX - press.startViewX)}
      height={VIEW_HEIGHT - 16}
      class="drag-preview"
    />
  {/if}

  {#each editorState.objects as entry (entry.id)}
    <circle
      cx={timeToX(entry.object.time)}
      cy={VIEW_HEIGHT / 2}
      r={entry.object.kind === 'circle' ? 5 : 4}
      class="object-dot"
      class:selected={editorState.selectedIds.has(entry.id)}
      fill={dotColour(entry.object)}
    />
    {#if entry.object.kind === 'slider' || entry.object.kind === 'spinner'}
      {@const endTime = objectEndTime(entry.object)}
      <line
        x1={timeToX(entry.object.time)}
        y1={VIEW_HEIGHT / 2}
        x2={timeToX(endTime)}
        y2={VIEW_HEIGHT / 2}
        class="duration-bar"
        stroke={dotColour(entry.object)}
      />
    {/if}
  {/each}

  <line x1={timeToX(currentTimeMs)} y1="0" x2={timeToX(currentTimeMs)} y2={VIEW_HEIGHT} class="playhead" />
</svg>

<style>
  .taiko-timeline {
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
    stroke-width: 1.5;
  }

  .duration-bar {
    stroke-width: 3;
    opacity: 0.45;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }

  .drag-preview {
    fill: rgba(255, 255, 255, 0.15);
    stroke: rgba(255, 255, 255, 0.4);
    stroke-width: 1;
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
