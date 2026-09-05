<script lang="ts">
  // Judgement error bar (PARITY #8) — port of official osu!lazer's `BarHitErrorMeter`
  // (osu.Game/Screens/Play/HUD/HitErrorMeters/BarHitErrorMeter.cs). A horizontal strip at the
  // bottom-centre of the screen, centred on "perfectly on time" — matching official's default Argon
  // placement, early to the LEFT and late to the RIGHT. Every timing-bearing judgement draws a
  // short-lived line at its offset, scaled to how wide this play's loosest scorable hit window is,
  // plus a slower-moving arrow (below the strip, pointing up) tracking the exponential moving average
  // of recent offsets. Purely a reader of `ScoreState.hitEvents`/`hitWindowsMs`
  // (modes/shared/Ruleset.ts) — it never touches judgement itself.
  //
  // (Was previously a *vertical* left-margin strip — reoriented to horizontal bottom-centre to match
  // official's actual layout, which is the whole point of a BarHitErrorMeter port.)
  //
  // Colours/geometry are this project's own (electric-blue skin, docs/SPEC.md §0.3 版权边界) — no
  // official texture/typeface is used. The `.j-{result}` tier->colour mapping is the same one
  // GameplayScreen.svelte's judge-rail and Results.svelte's own judgement list already use;
  // Svelte's scoped styles don't share across components, so this is that convention's third,
  // consistent (if non-DRY) copy rather than a new palette.
  import type { HitEvent, JudgementResult } from '../modes/shared/Ruleset'

  interface Props {
    hitEvents: readonly HitEvent[]
    hitWindowsMs: Partial<Record<JudgementResult, number>>
    /** AudioClock time (ms) — the same clock GameplayScreen already drives judgement and its own
     *  HUD off (SPEC.md #3); never a separate wall-clock timer. */
    playbackTimeMs: number
  }
  let { hitEvents, hitWindowsMs, playbackTimeMs }: Props = $props()

  // ---- Constants, all traced to BarHitErrorMeter's own (verified against ppy/osu) values -------
  const BAR_HEIGHT_PX = 200
  const BAR_WIDTH_PX = 2 // the colour strip itself
  const JUDGEMENT_LINE_COLUMN_PX = 14 // width the tick lines span
  const CHEVRON_SIZE_PX = 8
  /** `createColourBars`' `gradient_start` — the loosest tier's band stays solid out to 80% of its
   *  own half-extent, then fades to transparent over the outer 20%. */
  const GRADIENT_START = 0.8
  const FADE_IN_MS = 100
  const FADE_OUT_MS = 5000
  const TOTAL_LIFETIME_MS = FADE_IN_MS + FADE_OUT_MS
  /** `JudgementLine`'s pool cap and the fast fade a line gets force-evicted into once past it. */
  const MAX_CONCURRENT = 50
  const QUICK_FADE_MS = 100
  /** `floatingAverage = floatingAverage * 0.9 + judgement.TimeOffset * 0.1`. */
  const EMA_RETAIN = 0.9
  const ARROW_TRANSITION_MS = 800

  function easeOutQuint(t: number): number {
    return 1 - (1 - t) ** 5
  }
  function easeInQuint(t: number): number {
    return t ** 5
  }

  /** `BarHitErrorMeter.getRelativeJudgementPosition` — 0 = earliest edge, 1 = latest edge, 0.5 =
   *  perfectly on time. Exported at module scope (rather than folded into a `$derived`) so it's a
   *  plain, hand-checkable function: `relativePosition(0, W) === 0.5`,
   *  `relativePosition(-W, W) === 0`, `relativePosition(W, W) === 1`, and anything past ±W clamps. */
  function relativePosition(offsetMs: number, maxWindowMs: number): number {
    const v = (offsetMs / maxWindowMs + 1) / 2
    return Math.max(0, Math.min(1, v))
  }

  /** `Math.Max(1, hitWindows.First().length)` — the widest tier defines the bar's full extent; `1`
   *  is only a divide-by-zero guard for catch, whose `hitWindowsMs` is always `{}` (see that
   *  ruleset's own doc) and which therefore never actually renders a tick to divide anything for. */
  const maxHitWindowMs = $derived.by(() => {
    let max = 0
    for (const key in hitWindowsMs) {
      const v = hitWindowsMs[key as JudgementResult]
      if (v !== undefined && v > max) max = v
    }
    return Math.max(1, max)
  })

  /** Loosest tier first — `HitWindows.GetAllAvailableWindows()` enumerates Miss→Perfect ascending,
   *  i.e. tightest-value-last; filtering Miss out and reversing is "loosest first". Sorting by
   *  window width directly (rather than replicating the enum order) is equivalent here since every
   *  ruleset's tiers nest strictly by width, and is mode-agnostic besides. */
  const orderedTiers = $derived(
    (Object.entries(hitWindowsMs) as Array<[JudgementResult, number | undefined]>)
      .filter((entry): entry is [JudgementResult, number] => entry[1] !== undefined)
      .sort((a, b) => b[1] - a[1]),
  )

  const GRADIENT_FADE_PCT = ((1 - GRADIENT_START) / 2) * 100 // = 10

  const colourBands = $derived(
    orderedTiers.map(([tier, width], i) => ({
      tier,
      // Own height as a fraction of the full BAR_HEIGHT_PX — the loosest tier's is exactly 1 by
      // construction (its width IS maxHitWindowMs), every tighter one nests inside it.
      heightFraction: Math.min(1, width / maxHitWindowMs),
      isOutermost: i === 0,
    })),
  )

  // ---- Live judgement lines -----------------------------------------------------------------

  interface LiveTick {
    id: number
    atMs: number
    offsetMs: number
    result: JudgementResult
    /** Non-null once this line has been force-evicted by the MAX_CONCURRENT cap: the
     *  `playbackTimeMs` at which its shortened QUICK_FADE_MS fade-out began, replacing whatever
     *  remained of its normal 5000ms one. */
    quickFadeFrom: number | null
  }

  let liveTicks = $state<LiveTick[]>([])
  let emaOffsetMs = $state<number | null>(null)
  let nextTickId = 0
  // Not $state: purely a same-effect bookkeeping cursor, never read by a template or another effect.
  let trackedEvents: readonly HitEvent[] | null = null
  let processedCount = 0

  // Single per-frame effect, keyed on `playbackTimeMs` (which GameplayScreen's tick() reassigns
  // every rAF frame during play — see this component's header doc) rather than on `hitEvents`
  // itself: the ruleset grows that array via push() *in place*, so its reference is stable for the
  // whole play and would never re-trigger an effect that only read it. Driving off the clock
  // instead means every frame both (1) ingests whatever new events landed since last frame and (2)
  // ages/prunes/evicts the currently-live lines — mirroring how `JudgementLine.PrepareForUse`'s
  // whole timeline plus `BarHitErrorMeter.OnNewJudgement`'s ingestion are both just consequences of
  // time passing in the real implementation too.
  $effect(() => {
    const now = playbackTimeMs
    const events = hitEvents
    let ticks = liveTicks

    // `HitErrorMeter.load`'s `gameplayClockContainer.OnSeek += Clear`: a restart/seek hands
    // GameplayScreen a *new* hitEvents array (OsuRuleset/TaikoRuleset/ManiaRuleset all reassign
    // `this.hitEvents = []` in loadBeatmap) — wipe this bar rather than replay the resimulated
    // history as a flood of lines.
    if (events !== trackedEvents) {
      trackedEvents = events
      processedCount = events.length
      ticks = []
      emaOffsetMs = null
    } else if (events.length > processedCount) {
      const fresh: LiveTick[] = []
      for (let i = processedCount; i < events.length; i++) {
        const ev = events[i]
        // BarHitErrorMeter.OnNewJudgement's first guard: `!judgement.IsHit` — Miss never draws a
        // line and never feeds the moving average.
        if (ev.result === 'miss') continue
        emaOffsetMs = emaOffsetMs === null ? ev.offsetMs : emaOffsetMs * EMA_RETAIN + ev.offsetMs * (1 - EMA_RETAIN)
        fresh.push({ id: nextTickId++, atMs: ev.atMs, offsetMs: ev.offsetMs, result: ev.result, quickFadeFrom: null })
      }
      processedCount = events.length
      if (fresh.length > 0) ticks = [...ticks, ...fresh]
    }

    // Age out anything past its lifetime (normal 5100ms, or a shortened 100ms quick-fade).
    const survivors = ticks.filter((t) => {
      const started = t.quickFadeFrom ?? t.atMs
      const cap = t.quickFadeFrom !== null ? QUICK_FADE_MS : TOTAL_LIFETIME_MS
      return now - started < cap
    })
    let next = survivors.length === ticks.length ? ticks : survivors

    // Force-evict the oldest survivors once there are more than MAX_CONCURRENT alive
    // (JudgementLine's pool cap + quick_fade_time).
    if (next.length > MAX_CONCURRENT) {
      const overflow = next.length - MAX_CONCURRENT
      const oldestIds = [...next]
        .sort((a, b) => a.atMs - b.atMs)
        .filter((t) => t.quickFadeFrom === null)
        .slice(0, overflow)
        .map((t) => t.id)
      if (oldestIds.length > 0) {
        const evict = new Set(oldestIds)
        next = next.map((t) => (evict.has(t.id) ? { ...t, quickFadeFrom: now } : t))
      }
    }

    if (next !== liveTicks) liveTicks = next
  })

  /** `JudgementLine.PrepareForUse`'s timeline: fade in (alpha 0→0.6, width 0→1, OutQuint) over the
   *  first 100ms, `.Then()` fade out (alpha→0 linear, width→0 InQuint) over the next 5000ms — or,
   *  once force-evicted, a flat linear fade of whatever alpha/width it already had down to 0 over
   *  QUICK_FADE_MS. */
  function tickVisual(t: LiveTick, now: number): { alpha: number; scaleX: number } {
    if (t.quickFadeFrom !== null) {
      const k = Math.max(0, 1 - (now - t.quickFadeFrom) / QUICK_FADE_MS)
      return { alpha: 0.6 * k, scaleX: k }
    }
    const age = now - t.atMs
    if (age <= FADE_IN_MS) {
      const eased = easeOutQuint(Math.max(0, age) / FADE_IN_MS)
      return { alpha: 0.6 * eased, scaleX: eased }
    }
    const p = Math.min(1, (age - FADE_IN_MS) / FADE_OUT_MS)
    return { alpha: 0.6 * (1 - p), scaleX: 1 - easeInQuint(p) }
  }

  const displayTicks = $derived(
    liveTicks.map((t) => {
      const visual = tickVisual(t, playbackTimeMs)
      return { id: t.id, result: t.result, pos: relativePosition(t.offsetMs, maxHitWindowMs), ...visual }
    }),
  )

  const arrowPos = $derived(emaOffsetMs === null ? null : relativePosition(emaOffsetMs, maxHitWindowMs))
</script>

<div class="hit-error-bar" aria-hidden="true" style="--bar-len:{BAR_HEIGHT_PX}px; --row-h:{JUDGEMENT_LINE_COLUMN_PX}px">
  <span class="edge-label early">EARLY</span>

  <div class="row">
    <div class="bands" style="height:{BAR_WIDTH_PX}px">
      {#each colourBands as band (band.tier)}
        <div
          class="band j-{band.tier}"
          class:outermost={band.isOutermost}
          style="width:{band.heightFraction * 100}%; --fade-pct:{GRADIENT_FADE_PCT}%"
        ></div>
      {/each}
    </div>

    <div class="centre-line" aria-hidden="true"></div>

    {#each displayTicks as t (t.id)}
      <div
        class="tick j-{t.result}"
        style="left:{t.pos * 100}%; opacity:{t.alpha}; transform:translateX(-50%) scaleY({t.scaleX})"
      ></div>
    {/each}

    {#if arrowPos !== null}
      <div class="arrow" style="left:{arrowPos * 100}%; transition-duration:{ARROW_TRANSITION_MS}ms">
        <div class="chevron" style="border-width:{CHEVRON_SIZE_PX / 2}px"></div>
      </div>
    {/if}
  </div>

  <span class="edge-label late">LATE</span>
</div>

<style>
  /* Bottom-centre HUD element — the horizontal port of official BarHitErrorMeter's default Argon
     placement (a wide strip centred under the playfield, early on the left, late on the right).
     Everything below reads global app.css tokens only — no locally-invented palette. */
  .hit-error-bar {
    position: absolute;
    left: 50%;
    bottom: 52px;
    transform: translateX(-50%);
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 10px;
    pointer-events: none;
  }

  .edge-label {
    font-size: 0.56rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    color: var(--text-soft);
    opacity: 0.55;
  }

  .row {
    position: relative;
    width: var(--bar-len);
    height: var(--row-h);
  }

  .bands {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 100%;
  }

  .band {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    background: var(--j-colour);
    border-radius: 1px;
  }

  /* Only the loosest (outermost) band feathers its own extremities — every tighter tier stacked
     on top of it stays a flat, fully-opaque block (BarHitErrorMeter.createColourBars).
     P1 去渐变复核：这一处**刻意保留**为渐变。它不是装饰性的明暗过渡，而是官方 createColourBars
     的 `gradient_start` 本身（判定窗口最外圈的语义羽化），换成硬边会偏离 parity；实际渲染宽度只有
     JUDGEMENT_LINE_COLUMN_PX=14px，视觉上也读不出"渐变感"。 */
  .band.outermost {
    background: linear-gradient(
      to right,
      transparent 0%,
      var(--j-colour) var(--fade-pct),
      var(--j-colour) calc(100% - var(--fade-pct)),
      transparent 100%
    );
  }

  .centre-line {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 1px;
    background: var(--line-strong);
  }

  .tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--j-colour);
    box-shadow: 0 0 6px var(--j-colour);
    transform-origin: center;
  }

  .arrow {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    transition-property: left;
    transition-timing-function: var(--ease-out);
  }

  /* Sheared triangle, matching the project's parallelogram motif elsewhere rather than an
     official-looking chevron glyph. Sits just below the strip pointing UP at the moving-average
     position — `border-color`'s shorthand order is top/right/bottom/left, so colouring only *bottom*
     tapers the shape to a point at the top. */
  .chevron {
    position: absolute;
    top: calc(100% + 3px);
    left: 0;
    transform: translateX(-50%) skewX(var(--shear));
    width: 0;
    height: 0;
    border-style: solid;
    border-color: transparent transparent var(--accent-bright) transparent;
  }

  /* Tier -> colour mapping. Same values as GameplayScreen.svelte's `.judge-rail` and
     Results.svelte's judgement list (see this file's header doc) — kept as its own copy since
     Svelte scoped styles don't share across components. */
  .j-great, .j-perfect { --j-colour: var(--accent); }
  .j-perfect { --j-colour: var(--accent-bright); }
  .j-good, .j-ok { --j-colour: var(--mint); }
  .j-meh { --j-colour: var(--amber); }
  .j-miss { --j-colour: var(--rose); }
</style>
