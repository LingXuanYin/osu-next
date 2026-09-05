// Front door for UI code that needs a difficulty calculation. Wraps `worker.ts` behind a plain
// async function so call sites don't need to know a Worker is involved at all — same call shape as
// the old direct `getDifficultyCalculator(mode, version).calculate(beatmap, mods)`, just routed
// through a background thread (see `worker.ts`'s header comment for why).
//
// In Node (this project's test suites call `loadOsz()` → `buildDifficultyMeta()` directly, no
// browser) there is no global `Worker` at all — `typeof Worker === 'undefined'` is true there, so
// this falls back to calling the calculator directly on the calling "thread", exactly like before
// this change. That fallback is not a toy/dev-only path: it's the same runtime guard pattern
// `chunkYield.ts` already uses for `requestAnimationFrame` vs `setTimeout`.

import type { Beatmap, RulesetId } from '../beatmap/types'
import type { DifficultyAttributes, DifficultyCalculatorVersion } from './types'
import { getDifficultyCalculator } from './registry'
import type { DifficultyWorkerRequest, DifficultyWorkerResponse } from './worker'

interface PendingRequest {
  resolve: (result: DifficultyAttributes) => void
  reject: (err: unknown) => void
}

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, PendingRequest>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'difficulty-worker' })
  worker.addEventListener('message', (event: MessageEvent<DifficultyWorkerResponse>) => {
    const data = event.data
    const req = pending.get(data.id)
    if (!req) return
    pending.delete(data.id)
    if ('error' in data) req.reject(new Error(data.error))
    else req.resolve(data.result)
  })
  worker.addEventListener('error', (event: ErrorEvent) => {
    // A worker-level error (e.g. the script itself failing to load/parse) doesn't carry a request
    // id to route to a single caller — fail every request currently in flight rather than leaving
    // them hanging forever.
    const err = event.error ?? new Error(event.message || 'difficulty worker error')
    for (const req of pending.values()) req.reject(err)
    pending.clear()
  })
  return worker
}

/** Same contract as `DifficultyCalculator.calculate()`, just dispatched to a background Worker
 *  (falling back to an in-place call where no `Worker` global exists — see module doc). */
export function calculateDifficulty(
  beatmap: Beatmap,
  mode: RulesetId,
  version: DifficultyCalculatorVersion,
  mods: string[] = [],
): Promise<DifficultyAttributes> {
  if (typeof Worker === 'undefined') return getDifficultyCalculator(mode, version).calculate(beatmap, mods)

  return new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    const request: DifficultyWorkerRequest = { id, mode, version, beatmap, mods }
    getWorker().postMessage(request)
  })
}
