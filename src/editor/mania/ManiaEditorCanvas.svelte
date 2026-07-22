<script lang="ts">
  // osu!mania object-placement tool (阶段8 编辑器): a standard "piano roll" — N vertical key
  // lanes (N = csToColumnCount(circleSize), modes/mania/columns.ts) side by side, time flowing
  // top (0ms) to bottom (durationMs). Like editor/catch/CatchEditorCanvas.svelte and
  // editor/taiko/TaikoEditorTimeline.svelte, this replaces the generic bottom Timeline for this
  // mode (see EditorScreen.svelte) rather than composing alongside it.
  //
  // Gestures:
  //   - click a lane           -> place a tap note (HitCircle) at the clicked time, x snapped to
  //                                that lane's centre via columnCenterX
  //   - press-drag within a lane (vertical movement only matters; horizontal wandering during the
  //     drag stays anchored to the lane the press started in — a real hold can't change column
  //     mid-drag) -> place a long note (ManiaHold) spanning the dragged time range
  //   - click an existing object -> select it (Delete key removes the selection)
  // Every mutation goes through `dispatch` as an EditorCommand — this component never touches
  // EditorState fields directly (same rule every other placement tool in this codebase follows).
  import { onDestroy, onMount } from 'svelte'
  import { csToColumnCount, xToColumn, columnCenterX } from '../../modes/mania/columns'
  import type { HitObject, HitSample, HitSoundFlags } from '../../beatmap/types'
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

  const LANE_WIDTH = 80
  const VIEW_HEIGHT = 1000
  const MAX_BEAT_LINES = 4000
  const HIT_TOLERANCE_VIEW_Y = 10
  const DRAG_THRESHOLD_VIEW_Y = 4

  // Mania notes' y is meaningless (modes/mania/columns.ts's doc note — same rule as catch's x/y).
  const FIXED_Y = 192
  const DEFAULT_SAMPLE: HitSample = { normalSet: 'None', additionSet: 'None', index: 0, volume: 0, filename: '' }
  const DEFAULT_HIT_SOUND: HitSoundFlags = { normal: true, whistle: false, finish: false, clap: false }

  const columnCount = $derived(csToColumnCount(editorState.beatmap.difficulty.circleSize))
  const viewWidth = $derived(columnCount * LANE_WIDTH)

  let trackEl = $state<SVGSVGElement | undefined>(undefined)
  let dragViewY = $state<number | null>(null)

  const effectiveDurationMs = $derived(Math.max(1000, durationMs))

  function timeToViewY(timeMs: number): number {
    return (timeMs / effectiveDurationMs) * VIEW_HEIGHT
  }
  function viewYToTime(vy: number): number {
    return Math.max(0, Math.min(effectiveDurationMs, (vy / VIEW_HEIGHT) * effectiveDurationMs))
  }
  function laneCentreViewX(column: number): number {
    return column * LANE_WIDTH + LANE_WIDTH / 2
  }

  // ---- beat grid (same approach as editor/Timeline.svelte, rotated: lines are horizontal here) ----
  interface BeatLine { y: number; major: boolean }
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
        if (t >= 0) lines.push({ y: timeToViewY(t), major: beatIndex % divisor === 0 })
        beatIndex++
        if (lines.length >= MAX_BEAT_LINES) return lines
      }
    }
    return lines
  }
  const beatLines = $derived(computeBeatLines(editorState, effectiveDurationMs))

  function objectColumn(obj: HitObject): number {
    return xToColumn(obj.x, columnCount)
  }

  function objectEndTime(obj: HitObject): number {
    return obj.kind === 'maniaHold' ? obj.endTime : obj.time
  }

  // ---- hit-testing: same lane + within time-tolerance of a tap, or inside a hold's [time,endTime] ----
  function hitTest(column: number, timeMs: number): EditorObjectId | null {
    for (let i = editorState.objects.length - 1; i >= 0; i--) {
      const entry = editorState.objects[i]
      const obj = entry.object
      if (objectColumn(obj) !== column) continue
      if (obj.kind === 'maniaHold') {
        const tolMs = (HIT_TOLERANCE_VIEW_Y / VIEW_HEIGHT) * effectiveDurationMs
        if (timeMs >= obj.time - tolMs && timeMs <= obj.endTime + tolMs) return entry.id
      } else {
        const dViewY = Math.abs(timeToViewY(obj.time) - timeToViewY(timeMs))
        if (dViewY <= HIT_TOLERANCE_VIEW_Y) return entry.id
      }
    }
    return null
  }

  interface PressState { column: number; startViewY: number; startTimeMs: number }
  let press = $state<PressState | null>(null)

  function clientToView(clientX: number, clientY: number): { vx: number; vy: number } | null {
    if (!trackEl) return null
    const rect = trackEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      vx: ((clientX - rect.left) / rect.width) * viewWidth,
      vy: ((clientY - rect.top) / rect.height) * VIEW_HEIGHT,
    }
  }

  function handlePointerDown(e: PointerEvent): void {
    const v = clientToView(e.clientX, e.clientY)
    if (!v) return
    ;(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId)

    const column = Math.min(columnCount - 1, Math.max(0, Math.floor(v.vx / LANE_WIDTH)))
    const startTimeMs = viewYToTime(v.vy)

    const existingId = hitTest(column, startTimeMs)
    if (existingId !== null) {
      if (!(editorState.selectedIds.size === 1 && editorState.selectedIds.has(existingId))) {
        dispatch(new SelectCommand(new Set([existingId])))
      }
      press = null
      dragViewY = null
      return
    }

    if (editorState.selectedIds.size > 0) dispatch(new SelectCommand(new Set()))
    onSeek(startTimeMs)
    press = { column, startViewY: v.vy, startTimeMs }
    dragViewY = v.vy
  }

  function handlePointerMove(e: PointerEvent): void {
    if (!press) return
    const v = clientToView(e.clientX, e.clientY)
    if (!v) return
    dragViewY = v.vy
  }

  function handlePointerUp(): void {
    if (!press || dragViewY === null) {
      press = null
      dragViewY = null
      return
    }

    const movedViewY = Math.abs(dragViewY - press.startViewY)
    if (movedViewY >= DRAG_THRESHOLD_VIEW_Y) {
      const endTimeMs = viewYToTime(dragViewY)
      placeHold(press.column, Math.min(press.startTimeMs, endTimeMs), Math.max(press.startTimeMs, endTimeMs))
    } else {
      placeTap(press.column, press.startTimeMs)
    }

    press = null
    dragViewY = null
  }

  function placeTap(column: number, timeMs: number): void {
    const circle: HitObject = {
      kind: 'circle', x: Math.round(columnCenterX(column, columnCount)), y: FIXED_Y, time: Math.round(timeMs),
      newCombo: false, comboColourSkip: 0, hitSound: { ...DEFAULT_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
    }
    dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: circle }]))
  }

  function placeHold(column: number, startTimeMs: number, endTimeMs: number): void {
    const hold: HitObject = {
      kind: 'maniaHold', x: Math.round(columnCenterX(column, columnCount)), y: FIXED_Y, time: Math.round(startTimeMs),
      endTime: Math.round(Math.max(startTimeMs + 30, endTimeMs)),
      newCombo: false, comboColourSkip: 0, hitSound: { ...DEFAULT_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
    }
    dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: hold }]))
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

  const LANE_COLOURS = ['#66aaff', '#ff66aa', '#ffd93d', '#7ee787', '#c792ea', '#ff9e64', '#4dd0e1']
  function laneColour(column: number): string {
    return LANE_COLOURS[column % LANE_COLOURS.length]
  }
</script>

<svg
  bind:this={trackEl}
  class="mania-editor-canvas"
  viewBox="0 0 {viewWidth} {VIEW_HEIGHT}"
  preserveAspectRatio="none"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerUp}
  role="slider"
  tabindex="0"
  aria-label="mania 谱面编辑视图（点击放置音符，拖拽放置长条）"
  aria-valuemin="0"
  aria-valuemax={effectiveDurationMs}
  aria-valuenow={currentTimeMs}
>
  <rect x="0" y="0" width={viewWidth} height={VIEW_HEIGHT} class="track-bg" />

  {#each { length: columnCount - 1 } as _, i (i)}
    <line x1={(i + 1) * LANE_WIDTH} y1="0" x2={(i + 1) * LANE_WIDTH} y2={VIEW_HEIGHT} class="lane-divider" />
  {/each}

  {#each beatLines as line, i (i)}
    <line x1="0" y1={line.y} x2={viewWidth} y2={line.y} class="beat-line" class:major={line.major} />
  {/each}

  {#if press && dragViewY !== null && Math.abs(dragViewY - press.startViewY) >= DRAG_THRESHOLD_VIEW_Y}
    <rect
      x={laneCentreViewX(press.column) - LANE_WIDTH * 0.35}
      y={Math.min(press.startViewY, dragViewY)}
      width={LANE_WIDTH * 0.7}
      height={Math.abs(dragViewY - press.startViewY)}
      class="drag-preview"
    />
  {/if}

  {#each editorState.objects as entry (entry.id)}
    {@const obj = entry.object}
    {@const column = objectColumn(obj)}
    {@const colour = laneColour(column)}
    {#if obj.kind === 'maniaHold'}
      <rect
        x={laneCentreViewX(column) - LANE_WIDTH * 0.32}
        y={timeToViewY(obj.time)}
        width={LANE_WIDTH * 0.64}
        height={Math.max(2, timeToViewY(objectEndTime(obj)) - timeToViewY(obj.time))}
        class="hold-bar"
        class:selected={editorState.selectedIds.has(entry.id)}
        fill={colour}
      />
    {/if}
    <circle
      cx={laneCentreViewX(column)}
      cy={timeToViewY(obj.time)}
      r={LANE_WIDTH * 0.3}
      class="object-dot"
      class:selected={editorState.selectedIds.has(entry.id)}
      fill={colour}
    />
  {/each}

  <line x1="0" y1={timeToViewY(currentTimeMs)} x2={viewWidth} y2={timeToViewY(currentTimeMs)} class="playhead" />
</svg>

<style>
  .mania-editor-canvas {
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

  .lane-divider {
    stroke: color-mix(in srgb, var(--text) 20%, transparent);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .beat-line {
    stroke: color-mix(in srgb, var(--text) 12%, transparent);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .beat-line.major {
    stroke: color-mix(in srgb, var(--text) 32%, transparent);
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

  .hold-bar {
    opacity: 0.55;
  }

  .hold-bar.selected {
    opacity: 0.8;
    stroke: #fff;
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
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
