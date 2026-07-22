<script lang="ts">
  // Horizontal "Hit Objects Timeline": time ruler + beat grid + object markers + kiai bands +
  // playhead + click/drag-to-seek. Renders as an SVG so the layers stay simple declarative
  // {#each} blocks rather than a per-frame canvas redraw — this widget doesn't need pooled
  // rendering (SPEC.md §3's pooling requirement is about gameplay's per-frame hit-object churn,
  // not a mostly-static editor widget with a handful of DOM-level updates per pointer move).
  //
  // The viewBox is sized to the element's measured pixel width (rather than a fixed 1000-unit box
  // stretched with preserveAspectRatio="none") so nothing is non-uniformly squashed: circles stay
  // circular and the shear on the object markers keeps the design system's angle.
  //
  // Waveform rendering is intentionally NOT implemented (nice-to-have, explicitly deprioritized
  // for this pass) — the track background is a flat gradient.
  import type { EditorState } from './EditorDocument'
  import { EDITOR_COMBO_HEX, WINDOW_AHEAD_MS, WINDOW_BEHIND_MS, comboIndices } from './composeWindow'

  interface Props {
    // Named `editorState`, not `state` — a local binding literally named `state` collides with
    // the `$state` rune's `$`-prefixed store-auto-subscription syntax (svelte-check flags it).
    editorState: EditorState
    /** Current playhead position, ms. */
    currentTimeMs: number
    /** Total span the timeline covers, ms (EditorScreen passes the decoded audio duration, or a
     *  past-the-last-object fallback when there's no track yet). */
    durationMs: number
    onSeek: (timeMs: number) => void
  }
  let { editorState, currentTimeMs, durationMs, onSeek }: Props = $props()

  const HEIGHT = 66
  const RULER_H = 15 // time labels live above this line
  const OBJ_Y = 34 // object marker band centre
  const KIAI_TOP = 56
  // Guards against a pathological beatLength/duration combination (e.g. a near-zero beatLength)
  // spinning this into an effectively unbounded loop.
  const MAX_BEAT_LINES = 3000

  let trackEl = $state<SVGSVGElement | undefined>(undefined)
  let measuredWidth = $state(1000)
  let dragging = false

  const width = $derived(Math.max(320, measuredWidth))
  const effectiveDurationMs = $derived(Math.max(1000, durationMs))

  function timeToX(timeMs: number): number {
    return (timeMs / effectiveDurationMs) * width
  }

  function xToTime(x: number): number {
    return Math.max(0, Math.min(effectiveDurationMs, (x / width) * effectiveDurationMs))
  }

  interface BeatLine {
    x: number
    /** 0 = downbeat (start of a measure), 1 = whole beat, 2 = sub-division. */
    rank: 0 | 1 | 2
  }

  /** Walks each uninherited (tempo-defining) timing point in turn, drawing beatDivisor-spaced
   *  lines across its active span (up to the next uninherited point, or the end of the timeline).
   *  Sub-divisions are ranked so downbeat / beat / snap ticks can be weighted differently — a
   *  uniform grey grid reads as an empty box, which is exactly how this looked before. */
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
      const meter = Math.max(1, tp.meter)
      let tickIndex = 0
      for (let t = tp.time; t < segmentEnd; t += step) {
        if (t >= 0) {
          const onBeat = tickIndex % divisor === 0
          const beatNumber = tickIndex / divisor
          const rank: 0 | 1 | 2 = onBeat ? (beatNumber % meter === 0 ? 0 : 1) : 2
          lines.push({ x: timeToX(t), rank })
        }
        tickIndex++
        if (lines.length >= MAX_BEAT_LINES) return lines
      }
    }
    return lines
  }

  const beatLines = $derived(computeBeatLines(editorState, effectiveDurationMs))

  /** Ruler ticks at a "nice" interval — whichever of these keeps labels at least ~110px apart. */
  const NICE_STEPS_MS = [1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000]

  const rulerTicks = $derived.by(() => {
    const step = NICE_STEPS_MS.find((s) => (s / effectiveDurationMs) * width >= 110) ?? NICE_STEPS_MS.at(-1)!
    const out: Array<{ x: number; label: string }> = []
    for (let t = 0; t <= effectiveDurationMs; t += step) {
      const totalSeconds = Math.round(t / 1000)
      out.push({
        x: timeToX(t),
        label: `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`,
      })
      if (out.length > 60) break
    }
    return out
  })

  /** Kiai stretches, drawn as a warm band along the bottom edge — the one place in this screen
   *  where a non-blue hue carries real meaning (the map's own hype sections). */
  const kiaiSpans = $derived.by(() => {
    const spans: Array<{ x: number; w: number }> = []
    let openAt: number | null = null
    for (const p of editorState.timingPoints) {
      if (p.kiai && openAt === null) openAt = p.time
      else if (!p.kiai && openAt !== null) {
        spans.push({ x: timeToX(openAt), w: Math.max(1, timeToX(p.time) - timeToX(openAt)) })
        openAt = null
      }
    }
    if (openAt !== null) spans.push({ x: timeToX(openAt), w: Math.max(1, width - timeToX(openAt)) })
    return spans
  })

  const combos = $derived(comboIndices(editorState.objects))

  /** The slice of song the Compose canvas is currently showing, mirrored here as a lit band so the
   *  two views visibly refer to the same moment. */
  const windowBand = $derived.by(() => {
    const from = timeToX(Math.max(0, currentTimeMs - WINDOW_BEHIND_MS))
    const to = timeToX(Math.min(effectiveDurationMs, currentTimeMs + WINDOW_AHEAD_MS))
    return { x: from, w: Math.max(2, to - from) }
  })

  const playheadX = $derived(timeToX(currentTimeMs))

  function seekFromClientX(clientX: number): void {
    if (!trackEl) return
    const rect = trackEl.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = (clientX - rect.left) / rect.width
    onSeek(xToTime(ratio * width))
  }

  function handlePointerDown(e: PointerEvent): void {
    dragging = true
    ;(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId)
    seekFromClientX(e.clientX)
  }

  function handlePointerMove(e: PointerEvent): void {
    if (!dragging) return
    seekFromClientX(e.clientX)
  }

  function handlePointerUp(e: PointerEvent): void {
    dragging = false
    if ((e.currentTarget as SVGSVGElement).hasPointerCapture(e.pointerId)) {
      ;(e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId)
    }
  }
</script>

<!--
  This is the "Hit Objects Timeline" (per the official wiki's Beatmap editor timelines article) —
  a distinct widget from the transport in EditorScreen.svelte's deck, not fused into it. Layers,
  bottom to top: a flat track, kiai bands, the beat-snap grid (weighted downbeat / beat / snap),
  the lit Compose window, object markers coloured by combo, a time ruler, and the playhead.
-->
<div class="timeline-shell" bind:clientWidth={measuredWidth}>
  <svg
    bind:this={trackEl}
    class="timeline"
    viewBox="0 0 {width} {HEIGHT}"
    width={width}
    height={HEIGHT}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    role="slider"
    tabindex="0"
    aria-label="谱面时间轴"
    aria-valuemin="0"
    aria-valuemax={effectiveDurationMs}
    aria-valuenow={currentTimeMs}
  >
    <rect x="0" y="0" width={width} height={HEIGHT} class="track-bg" />

    {#each kiaiSpans as span, i (i)}
      <rect x={span.x} y={KIAI_TOP} width={span.w} height={HEIGHT - KIAI_TOP} class="kiai-band" />
    {/each}

    <rect x={windowBand.x} y={RULER_H} width={windowBand.w} height={HEIGHT - RULER_H} class="window-band" />

    {#each beatLines as line, i (i)}
      <line
        x1={line.x}
        y1={line.rank === 0 ? RULER_H : line.rank === 1 ? RULER_H + 6 : RULER_H + 14}
        x2={line.x}
        y2={KIAI_TOP}
        class="beat-line rank-{line.rank}"
      />
    {/each}

    <line x1="0" y1={RULER_H} x2={width} y2={RULER_H} class="band-divider" />

    {#each rulerTicks as tick, i (i)}
      <line x1={tick.x} y1="9" x2={tick.x} y2={RULER_H} class="ruler-tick" />
      <text x={tick.x + 4} y="10" class="ruler-label">{tick.label}</text>
    {/each}

    {#each editorState.objects as obj, i (obj.id)}
      {@const x = timeToX(obj.object.time)}
      {@const colour = EDITOR_COMBO_HEX[combos[i] % EDITOR_COMBO_HEX.length]}
      {@const near = Math.abs(obj.object.time - currentTimeMs) <= WINDOW_AHEAD_MS}
      <g class="obj-mark" class:near class:selected={editorState.selectedIds.has(obj.id)}>
        {#if obj.object.kind === 'slider'}
          <rect x={x} y={OBJ_Y - 2} width="9" height="4" rx="2" fill={colour} class="obj-tail" />
        {/if}
        <circle cx={x} cy={OBJ_Y} r={obj.object.kind === 'spinner' ? 5.4 : 4.2} class="object-dot" fill={colour} />
      </g>
    {/each}

    <g class="playhead">
      <line x1={playheadX} y1={RULER_H} x2={playheadX} y2={HEIGHT} class="playhead-glow" />
      <line x1={playheadX} y1={RULER_H} x2={playheadX} y2={HEIGHT} class="playhead-line" />
      <path d="M{playheadX - 5} {RULER_H} L{playheadX + 5} {RULER_H} L{playheadX} {RULER_H + 7} Z" class="playhead-head" />
    </g>
  </svg>
</div>

<style>
  .timeline-shell {
    width: 100%;
    min-width: 0;
    border-radius: var(--r2);
    border: 1px solid var(--line);
    overflow: hidden;
    background: linear-gradient(180deg, rgba(7, 10, 18, 0.9), rgba(17, 24, 39, 0.75));
    transition: border-color var(--t-base) var(--ease-out), box-shadow var(--t-base) var(--ease-out);
  }

  .timeline-shell:hover {
    border-color: var(--line-accent);
    box-shadow: var(--glow-soft);
  }

  .timeline {
    display: block;
    width: 100%;
    height: 66px;
    cursor: pointer;
    touch-action: none;
  }

  .track-bg { fill: transparent; }

  .band-divider {
    stroke: var(--line-strong);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .ruler-tick {
    stroke: var(--faint);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .ruler-label {
    fill: var(--faint);
    font-size: 8.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    font-variant-numeric: tabular-nums;
  }

  .beat-line {
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  /* Downbeat / beat / snap-subdivision weighting: without this the grid was a uniform grey mesh
     carrying no information at all. */
  .beat-line.rank-0 { stroke: rgba(234, 240, 250, 0.34); stroke-width: 1.4; }
  .beat-line.rank-1 { stroke: rgba(234, 240, 250, 0.15); }
  .beat-line.rank-2 { stroke: rgba(234, 240, 250, 0.06); }

  .kiai-band { fill: rgba(245, 181, 68, 0.45); }

  .window-band {
    fill: rgba(61, 157, 255, 0.16);
    stroke: rgba(111, 192, 255, 0.55);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .object-dot {
    stroke: rgba(7, 10, 18, 0.85);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
    opacity: 0.34;
    transition: opacity var(--t-base) var(--ease-out), r var(--t-fast) var(--ease-out);
  }

  .obj-tail { opacity: 0.3; transition: opacity var(--t-base) var(--ease-out); }

  .obj-mark.near .object-dot {
    opacity: 1;
    stroke: rgba(234, 240, 250, 0.5);
  }
  .obj-mark.near .obj-tail { opacity: 0.9; }

  .obj-mark.selected .object-dot {
    stroke: var(--text);
    stroke-width: 2;
    opacity: 1;
  }

  .playhead { pointer-events: none; }

  .playhead-glow {
    stroke: var(--accent);
    stroke-width: calc(3px + var(--pulse, 0) * 5px);
    opacity: calc(0.25 + var(--pulse, 0) * 0.45);
    vector-effect: non-scaling-stroke;
  }

  .playhead-line {
    stroke: var(--accent-bright);
    stroke-width: 1.6;
    vector-effect: non-scaling-stroke;
  }

  .playhead-head { fill: var(--accent-bright); }
</style>
