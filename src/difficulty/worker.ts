// Web Worker entry point for difficulty calculation. Mirrors osu!lazer's own architecture: star
// rating / pp-attribute computation runs on a background thread there, so even a pathological
// beatmap (e.g. tens of thousands of hit objects inside a sub-second window) only makes that
// background computation slow — it never blocks anything the user can see. `chunkYield.ts`'s
// cooperative-yield gate made the same computation *interruptible* on the main thread, but a single
// outer-loop iteration can itself be arbitrarily expensive (see e.g. osu!current's
// `getConstantAngleNerfFactor`, an unbounded windowed scan) — no yield frequency fixes that. Moving
// the whole calculation off the main thread is the actual fix; nothing in `difficulty/`'s own
// algorithm code changes.
//
// This file must only ever be reached via `new Worker(new URL('./worker.ts', import.meta.url), ...)`
// (see `workerClient.ts`) — it is never imported directly by app code.

import type { RulesetId } from '../beatmap/types'
import type { Beatmap } from '../beatmap/types'
import type { DifficultyAttributes, DifficultyCalculatorVersion } from './types'
import { getDifficultyCalculator } from './registry'

export interface DifficultyWorkerRequest {
  id: number
  mode: RulesetId
  version: DifficultyCalculatorVersion
  beatmap: Beatmap
  mods: string[]
}

export interface DifficultyWorkerSuccessResponse {
  id: number
  result: DifficultyAttributes
}

export interface DifficultyWorkerErrorResponse {
  id: number
  error: string
}

export type DifficultyWorkerResponse = DifficultyWorkerSuccessResponse | DifficultyWorkerErrorResponse

self.addEventListener('message', (event: MessageEvent<DifficultyWorkerRequest>) => {
  const { id, mode, version, beatmap, mods } = event.data
  getDifficultyCalculator(mode, version).calculate(beatmap, mods).then((result) => {
    const response: DifficultyWorkerSuccessResponse = { id, result }
    ;(self as unknown as Worker).postMessage(response)
  }).catch((err) => {
    // Errors (in particular real `Error` instances) don't structured-clone reliably across every
    // browser/worker implementation — stringify defensively instead of posting the object as-is.
    const response: DifficultyWorkerErrorResponse = { id, error: String(err) }
    ;(self as unknown as Worker).postMessage(response)
  })
})
