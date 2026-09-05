// Shared "time-budget" yield gate for the difficulty calculators' outer per-object driving loops
// (osu/taiko/mania/catch — see each calculator's own `calculate()` for where `createChunkGate()`
// is used). `DifficultyCalculator.calculate()` used to be fully synchronous per mode, and a single
// dense real beatmap (thousands of hit objects x several skills/evaluators) could block the main
// thread for anywhere from tens of milliseconds to multiple seconds on a slow device — freezing
// the UI on import/browse (see `docs/`'s import-freeze investigation). The fix is NOT a second
// "chunked" implementation living alongside the original: every outer loop gets exactly one
// `await gate.tick()` call inserted into its existing iteration, with the loop body itself
// untouched — so there is only ever one code path computing these numbers, and a yield can only
// ever occur BETWEEN two full iterations (never mid-iteration), which is what keeps "inserting
// awaits cannot change the numeric result" true by construction rather than by discipline.
//
// Granularity: a fixed per-object interval (e.g. "yield every 500 objects") was considered and
// rejected. This project's own `unzipChunked` (src/beatmap/osz.ts) already hit the same lesson the
// other way — budgeting by *declared* size instead of by what was actually measured caused a real
// OOM/freeze regression (see that file's 2026-07 follow-up comment) — and the skills/evaluators
// driven through this gate have wildly different per-object costs (osu Reading's per-object work
// is several array reads + multiple Math.pow/norm calls; osu Speed's is one EMA update). A
// wall-clock time budget adapts to both "which skill/evaluator is running right now" and "how fast
// this device is" automatically; a fixed object count can't adapt to either.
//
// `checkIntervalIterations` bounds how often `performance.now()` itself gets read (that call has a
// real, non-trivial cost at the iteration counts these loops run — reading it on every single
// iteration would make the gate itself a measurable overhead on cheap loops like Speed). Only every
// Nth `tick()` call actually consults the clock; `budgetMs` is how much wall-clock time is allowed
// to elapse since the last yield before the next clock check triggers an actual yield.
const DEFAULT_CHECK_INTERVAL_ITERATIONS = 128
const DEFAULT_BUDGET_MS = 8

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
}

/** Deliberately duplicated from `beatmap/osz.ts`'s own `yieldToEventLoop` (rather than imported)
 *  to keep `difficulty/` free of a dependency edge into `beatmap/osz.ts` — which itself imports
 *  `difficulty/registry.ts` (for `buildDifficultyMeta`'s no-mod star-rating precompute), so
 *  importing the other way round here would close a cycle across the two module trees for the
 *  sake of a 4-line function. Behaviour is identical to the original: prefer one
 *  `requestAnimationFrame` tick (lines up with the browser's own paint cadence) and fall back to a
 *  macrotask where no DOM exists (every calculator here is also exercised directly from Node by
 *  this project's difficulty test suites, no browser). */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
    else setTimeout(resolve, 0)
  })
}

export interface ChunkGate {
  /** Call once per outer-loop iteration, right at the top or bottom of the loop body (never in the
   *  middle of computing one object's value — see module doc). Resolves synchronously-fast almost
   *  every time it's called; only actually yields to the event loop once `budgetMs` of wall-clock
   *  time has elapsed since the last yield (and even then, only checks that on every
   *  `checkIntervalIterations`th call, not every call). */
  tick(): Promise<void>
}

/** Creates a fresh gate — each outer loop that uses one should create its own (a gate carries
 *  mutable "iterations since last clock check" / "time of last yield" state, and different loops
 *  within the same `calculate()` call run at different real speeds). */
export function createChunkGate(checkIntervalIterations = DEFAULT_CHECK_INTERVAL_ITERATIONS, budgetMs = DEFAULT_BUDGET_MS): ChunkGate {
  let sinceCheck = 0
  let lastYield = now()
  return {
    async tick(): Promise<void> {
      sinceCheck++
      if (sinceCheck < checkIntervalIterations) return
      sinceCheck = 0
      if (now() - lastYield >= budgetMs) {
        await yieldToEventLoop()
        lastYield = now()
      }
    },
  }
}
