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
