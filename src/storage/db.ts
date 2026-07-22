// IndexedDB-backed local storage for the beatmap library, scores, replays, and
// user settings. Everything stays on-device — SPEC.md #0 (no backend, no upload).

import { get, set, del, keys, createStore } from 'idb-keyval'
import type { UseStore } from 'idb-keyval'

/**
 * Local-primary-key ID generator. `crypto.randomUUID()` only exists in secure contexts
 * (HTTPS or localhost) and is `undefined` on plain-HTTP origins (e.g. LAN testing over
 * `http://192.168.x.x:port`) — `crypto.getRandomValues()` has no such restriction, so build a
 * UUID v4 from it manually as the portable path. These IDs never leave the device, so this only
 * needs to be locally unique, not cryptographically unguessable.
 */
export function generateId(): string {
  if (typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID()
    } catch {
      // Some browsers expose the function but still throw outside a secure context — fall through.
    }
  }
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40 // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // variant 10xx
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const libraryStore: UseStore = createStore('osu-web-library', 'beatmapsets')
const scoreStore: UseStore = createStore('osu-web-scores', 'scores')
const replayStore: UseStore = createStore('osu-web-replays', 'replays')
const settingsStore: UseStore = createStore('osu-web-settings', 'kv')
const skinStore: UseStore = createStore('osu-web-skins', 'skins')

export interface StoredBeatmapSet {
  id: string
  addedAt: number
  filename: string
  /** Raw .osz bytes, re-parsed on load rather than persisting derived state. */
  data: ArrayBuffer
}

export interface StoredScore {
  id: string
  beatmapSetId: string
  difficultyFilename: string
  mode: string
  score: number
  accuracy: number
  maxCombo: number
  playedAt: number
  replayId: string | null
}

export const library = {
  put: (entry: StoredBeatmapSet) => set(entry.id, entry, libraryStore),
  get: (id: string) => get<StoredBeatmapSet>(id, libraryStore),
  remove: (id: string) => del(id, libraryStore),
  listIds: () => keys(libraryStore) as Promise<string[]>,
}

export const scores = {
  put: (entry: StoredScore) => set(entry.id, entry, scoreStore),
  get: (id: string) => get<StoredScore>(id, scoreStore),
  remove: (id: string) => del(id, scoreStore),
  listIds: () => keys(scoreStore) as Promise<string[]>,
}

export const replays = {
  put: (id: string, data: Uint8Array) => set(id, data, replayStore),
  get: (id: string) => get<Uint8Array>(id, replayStore),
  remove: (id: string) => del(id, replayStore),
}

export interface StoredSkin {
  id: string
  addedAt: number
  filename: string
  /** skin.ini's [General] Name if present, else `filename` — see skin/loadSkinArchive.ts. */
  name: string
  data: ArrayBuffer
}

export const skins = {
  put: (entry: StoredSkin) => set(entry.id, entry, skinStore),
  get: (id: string) => get<StoredSkin>(id, skinStore),
  remove: (id: string) => del(id, skinStore),
  listIds: () => keys(skinStore) as Promise<string[]>,
}

export const settings = {
  get: <T>(key: string, fallback: T) => get<T>(key, settingsStore).then((v) => v ?? fallback),
  set: <T>(key: string, value: T) => set(key, value, settingsStore),
}
