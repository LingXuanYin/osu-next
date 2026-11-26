// 56：成绩详情页的星级——谱面还在库时按成绩的 mods 与设置值现算（官方 `ExpandedPanelMiddleContent.cs:67-72`：先取库里存的无 mod 星级当初值，
// 谱面在库就向全局难度缓存要这组 mods 下的星级，算不出才留着初值）。
//
// 测的是外部行为：给缓存、计算器和这条成绩的来历，交出详情页第一帧要显示的星级。计算器用假的、可控的；期望值手写。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../beatmap/types.ts'
import { resolveDetailStarRating, type DetailStarRatingDeps, type DetailStarRatingInput } from './detailStarRating.ts'

/** 计算器只当不透明对象用，不读谱面内容。 */
const BEATMAP = { general: { mode: 'osu' } } as unknown as Beatmap

class FakeCache {
  readonly entries = new Map<string, number>()
  gets = 0
  get(key: string): number | undefined {
    this.gets += 1
    return this.entries.get(key)
  }
  set(key: string, value: number): void {
    this.entries.set(key, value)
  }
}

function harness(calculate?: DetailStarRatingDeps['calculate']) {
  const cache = new FakeCache()
  const calls: Array<{ mode: string; mods: readonly string[]; settings: unknown }> = []
  const deps: DetailStarRatingDeps = {
    cache,
    calculate:
      calculate ??
      (async (_beatmap, mode, mods, settings) => {
        calls.push({ mode, mods, settings })
        return 6.5
      }),
  }
  return { cache, calls, deps }
}

function input(overrides: Partial<DetailStarRatingInput> = {}): DetailStarRatingInput {
  return {
    library: { contentHash: 'hash', difficultyFilename: 'a.osu', starRating: 4.2 },
    beatmap: BEATMAP,
    mode: 'osu',
    mods: ['DT'],
    modSettings: {},
    ...overrides,
  }
}

test('缓存里有这组 mods 的星级：直接用，不重算', async () => {
  const { cache, calls, deps } = harness()
  cache.entries.set('hash|a.osu|osu|DT', 7.1)
  assert.equal(await resolveDetailStarRating(deps, input()), 7.1)
  assert.equal(calls.length, 0)
})

test('缓存里没有：按成绩的 mods 与设置值算一次，结果写进缓存（同一把键），之后同一组不再重算', async () => {
  const { cache, calls, deps } = harness()
  assert.equal(await resolveDetailStarRating(deps, input({ mods: ['HD', 'DT'], modSettings: {} })), 6.5)
  assert.deepEqual(calls.map((c) => [c.mode, [...c.mods]]), [['osu', ['HD', 'DT']]])
  assert.deepEqual([...cache.entries], [['hash|a.osu|osu|DT,HD', 6.5]], '键按缩写排序，与选歌页同一把键')
  assert.equal(await resolveDetailStarRating(deps, input({ mods: ['DT', 'HD'] })), 6.5)
  assert.equal(calls.length, 1, '第二次命中缓存')
})

test('无 mod 的成绩缓存没命中：同样现算并写缓存（与带 mod 同一条路）', async () => {
  const { cache, calls, deps } = harness()
  assert.equal(await resolveDetailStarRating(deps, input({ mods: [] })), 6.5)
  assert.equal(calls.length, 1)
  assert.deepEqual([...cache.entries.keys()], ['hash|a.osu|osu|'])
})

test('计算抛错：退回库里存的无 mod 星级，不写缓存', async () => {
  const { cache, deps } = harness(async () => {
    throw new Error('worker down')
  })
  assert.equal(await resolveDetailStarRating(deps, input()), 4.2)
  assert.equal(cache.entries.size, 0, '失败不进缓存')
})

test('计算抛错且库里没有可用的无 mod 星级（0）：没有值', async () => {
  const { deps } = harness(async () => {
    throw new Error('worker down')
  })
  assert.equal(await resolveDetailStarRating(deps, input({ library: { contentHash: 'hash', difficultyFilename: 'a.osu', starRating: 0 } })), null)
})

test('谱面读不到（库里有这条难度、但拿不到谱面）：没法算，同样退回无 mod 星级', async () => {
  const { calls, deps } = harness()
  assert.equal(await resolveDetailStarRating(deps, input({ beatmap: null })), 4.2)
  assert.equal(calls.length, 0)
})

test('谱面不在库（没有库里的条目）：没有值', async () => {
  const { calls, deps } = harness()
  assert.equal(await resolveDetailStarRating(deps, input({ library: null })), null)
  assert.equal(calls.length, 0)
})
