// 16b S4：全局星级缓存——选歌页与过渡屏用的是同一份实例；计算入口读 43i 的测试覆盖钩子并留下诊断记录。
// 期望值全部手写。这个模块是进程级单例，所以每条用例用各自独一的谱面集身份，互不干扰。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { beatmapDifficultyCache, calculateStarRatingForDisplay, starCacheSnapshot } from './beatmapDifficultyCache.ts'
import { followLoaderStars } from '../screens/loader/loaderStars.ts'
import { StarRatingCache, StarRatingFollower } from '../screens/songSelectStarRating.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'

const settle = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 15))

function fakeBeatmap(name: string): Beatmap {
  return { general: { mode: 'osu' }, metadata: { version: name } } as unknown as Beatmap
}

type Override = (beatmap: Beatmap, mode: RulesetId, mods: readonly string[]) => Promise<number>

function withOverride<T>(override: Override, body: () => Promise<T>): Promise<T> {
  const g = globalThis as { __ow43iCalculateStarRating?: Override }
  const previous = g.__ow43iCalculateStarRating
  g.__ow43iCalculateStarRating = override
  return body().finally(() => {
    if (previous === undefined) delete g.__ow43iCalculateStarRating
    else g.__ow43iCalculateStarRating = previous
  })
}

test('beatmapDifficultyCache 是 StarRatingCache 的一个模块级实例，重复导入拿到同一个', async () => {
  assert.ok(beatmapDifficultyCache instanceof StarRatingCache)
  const again = await import('./beatmapDifficultyCache.ts')
  assert.equal(again.beatmapDifficultyCache, beatmapDifficultyCache)
})

test('计算入口读 43i 的覆盖钩子（每次调用时读，不是构造时捕获），并把「模式|按缩写排序的 mods」记进诊断记录', async () => {
  const before = starCacheSnapshot().calculations.length
  const seen: string[] = []
  const value = await withOverride(
    async (_beatmap, mode, mods) => {
      seen.push(`${mode}:${mods.join(',')}`)
      return 4.25
    },
    () => calculateStarRatingForDisplay(fakeBeatmap('Normal'), 'osu', ['HR', 'DT']),
  )
  assert.equal(value, 4.25, '返回的是覆盖钩子给的值')
  assert.deepEqual(seen, ['osu:HR,DT'], '钩子收到的 mods 原样（不排序）')
  const calculations = starCacheSnapshot().calculations
  assert.equal(calculations.length, before + 1)
  assert.equal(calculations.at(-1), 'osu|DT,HR', '诊断记录里的 mods 按缩写排序')
})

test('诊断钩子 __ow16bStarCache.snapshot() 与模块自己的快照一致，且是拷贝（改它不影响缓存）', () => {
  const hook = (globalThis as { __ow16bStarCache?: { snapshot: () => ReturnType<typeof starCacheSnapshot> } }).__ow16bStarCache
  assert.ok(hook, '钩子已挂上')
  const viaHook = hook.snapshot()
  assert.deepEqual(viaHook, starCacheSnapshot())
  viaHook.keys.push('伪造')
  viaHook.calculations.push('伪造')
  assert.ok(!starCacheSnapshot().keys.includes('伪造'))
  assert.ok(!starCacheSnapshot().calculations.includes('伪造'))
})

test('两屏共用：选歌页形态的跟随器算过 (难度, HR) 之后，过渡屏订阅同一个键命中全局缓存——整条链上计算器只被调用一次', async () => {
  const before = starCacheSnapshot()
  const calls: string[] = []
  await withOverride(
    async (beatmap, _mode, mods) => {
      calls.push(`${beatmap.metadata.version}|${mods.join(',')}`)
      return mods.includes('HR') ? 3.45 : 3.18
    },
    async () => {
      // 选歌页：全局缓存 + 共用的计算入口（与 `SongSelect.svelte` 同样的接法；防抖归零让用例不等 150 ms）。
      const select = new StarRatingFollower({
        cache: beatmapDifficultyCache,
        calculate: calculateStarRatingForDisplay,
        loadBeatmap: async () => fakeBeatmap('Hard'),
        debounceMs: 0,
      })
      select.setMods(['HR'])
      const row = select.subscribe({ contentHash: 'unit-16b-s4-set-1', difficultyFilename: 'hard.osu', mode: 'osu', initialValue: 3.18 })
      await settle()
      assert.equal(select.valueOf(row.id), 3.45)

      // 过渡屏：同一个全局缓存。
      const values: number[] = []
      followLoaderStars({
        cache: beatmapDifficultyCache,
        calculate: calculateStarRatingForDisplay,
        beatmap: fakeBeatmap('Hard'),
        identity: { contentHash: 'unit-16b-s4-set-1', difficultyFilename: 'hard.osu' },
        mods: ['HR'],
        storedStars: 3.18,
        onValue: (value) => values.push(value),
      })
      assert.deepEqual(values, [3.45], '同步命中')
      await settle()
    },
  )
  assert.deepEqual(calls, ['Hard|HR'], '计算器只被调用一次')
  const after = starCacheSnapshot()
  assert.equal(after.calculations.length - before.calculations.length, 1, '诊断记录也只多一条')
  assert.equal(after.calculations.at(-1), 'osu|HR')
  assert.equal(after.writes - before.writes, 1)
  assert.equal(after.hits - before.hits, 1, '过渡屏那一次是命中')
  assert.ok(after.keys.includes('unit-16b-s4-set-1|hard.osu|osu|HR'))
})
