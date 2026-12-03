// 漫游单测共用的手写合成夹具（不含任何真实谱面的数据）。
import { DEFAULT_ROAM_FILTERS, type RoamDifficulty, type RoamFilters, type RoamSet } from './types.ts'

export const diff = (over: Partial<RoamDifficulty> = {}): RoamDifficulty => ({
  beatmapId: 1001,
  mode: 'osu',
  version: 'Normal',
  stars: 4,
  lengthSec: 120,
  bpm: 180,
  keys: 0,
  circles: 100,
  sliders: 20,
  md5: 'md5-1001',
  ...over,
})

export const set = (over: Partial<RoamSet> = {}): RoamSet => ({
  setId: 500,
  title: 'Demo',
  titleUnicode: 'Demo',
  artist: 'Art',
  artistUnicode: 'Art',
  creator: 'Mapper',
  status: 'ranked',
  year: 2020,
  tags: [],
  hasVideo: false,
  coverUrl: '',
  previewUrl: '',
  difficulties: [diff()],
  ...over,
})

export const filters = (over: Partial<RoamFilters> = {}): RoamFilters => ({ ...DEFAULT_ROAM_FILTERS, ...over })

import type { KvStore } from '../storage/kvStore.ts'

/** 内存里的 KvStore（`kvStore.ts` 的接口约定：测试各自搭一个极小的假实现）。 */
export function memoryKv<T>(): KvStore<T> & { readonly map: Map<string, T> } {
  const map = new Map<string, T>()
  return {
    map,
    get: async (k) => map.get(k),
    set: async (k, v) => void map.set(k, structuredClone(v)),
    del: async (k) => void map.delete(k),
    keys: async () => [...map.keys()],
    values: async () => [...map.values()].map((v) => structuredClone(v)),
  }
}

/** 假时钟：`sleep` 推进时间并记录调用。 */
export function fakeClock(start = 1_000_000) {
  let t = start
  const sleeps: number[] = []
  return {
    now: () => t,
    advance: (ms: number): void => void (t += ms),
    sleeps,
    sleep: async (ms: number): Promise<void> => {
      sleeps.push(ms)
      t += ms
    },
  }
}
