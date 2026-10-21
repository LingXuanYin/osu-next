// 16b S4：过渡屏的星级——初值是库里存的无 mod 值、之后跟随 mods；与选歌页共用同一份结果缓存。
// 期望值全部手写（3.18 / 3.45 / 7 等是随手取的区分用数字，不 import 被测常量）；时钟与计算器都是注入的，不依赖真实计时。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { displayedLoaderStars, followLoaderStars } from './loaderStars.ts'
import { StarRatingCache, StarRatingFollower } from '../songSelectStarRating.ts'
import type { Beatmap, RulesetId } from '../../beatmap/types.ts'

/** 手动时钟：只在 `advance()` 时把排着的回调全部执行一遍，杜绝时序抖动。 */
function manualClock(): {
  schedule: (callback: () => void, delayMs: number) => unknown
  cancelScheduled: (handle: unknown) => void
  advance: () => Promise<void>
} {
  let nextId = 1
  const handles = new Map<number, () => void>()
  return {
    schedule: (callback) => {
      const id = nextId++
      handles.set(id, callback)
      return id
    },
    cancelScheduled: (handle) => {
      handles.delete(handle as number)
    },
    advance: async () => {
      const due = [...handles.values()]
      handles.clear()
      for (const callback of due) callback()
      await new Promise<void>((resolve) => setImmediate(resolve))
      await new Promise<void>((resolve) => setImmediate(resolve))
    },
  }
}

/** 等定时器 0 ms 的订阅跑完、再等它后面那串 promise 落地（15 ms 的定时器一定排在 1 ms 的之后）。 */
const settle = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 15))

/** 过渡屏只读 `general.mode` 与（私有缓存时）`metadata.version`。 */
function fakeBeatmap(name: string): Beatmap {
  return { general: { mode: 'osu' }, metadata: { version: name } } as unknown as Beatmap
}

/** 计算器：按「谱面名|mods」查表，记录每次调用。表里没有的键直接抛（测试写错时立刻红）。 */
function calculator(table: Readonly<Record<string, number>>): {
  calls: string[]
  calculate: (beatmap: Beatmap, mode: RulesetId, mods: readonly string[]) => Promise<number>
} {
  const calls: string[] = []
  return {
    calls,
    calculate: async (beatmap, _mode, mods) => {
      const key = `${beatmap.metadata.version}|${[...mods].sort().join(',')}`
      calls.push(key)
      const value = table[key]
      if (value === undefined) throw new Error(`计算器里没有 ${key}`)
      return value
    },
  }
}

test('displayedLoaderStars：跟随值优先；没有就用库里存的无 mod 值；都没有是 null，不拿 0 冒充', () => {
  assert.equal(displayedLoaderStars(null, 3.18), 3.18)
  assert.equal(displayedLoaderStars(3.45, 3.18), 3.45)
  assert.equal(displayedLoaderStars(null, null), null)
  assert.equal(displayedLoaderStars(null, undefined), null)
  assert.equal(displayedLoaderStars(null, 0), null)
  assert.equal(displayedLoaderStars(null, -1), null)
})

test('初值：计算还没回来时，过渡屏显示的是库里存的无 mod 值（3.18），不是 0 也不是空；算出 HR 的值（3.45）后才覆盖', async () => {
  let release!: (value: number) => void
  const values: number[] = []
  const handle = followLoaderStars({
    cache: new StarRatingCache(),
    calculate: () => new Promise<number>((resolve) => (release = resolve)),
    beatmap: fakeBeatmap('Insane'),
    identity: { contentHash: 'setA', difficultyFilename: 'a.osu' },
    mods: ['HR'],
    storedStars: 3.18,
    onValue: (value) => values.push(value),
  })
  // 计算挂起：没有任何跟随值写回，订阅自己的当前值是库里存的那个。
  await settle()
  assert.deepEqual(values, [], '计算没回来之前不得有跟随值')
  assert.equal(handle.valueOf(), 3.18)
  assert.equal(displayedLoaderStars(values.at(-1) ?? null, 3.18), 3.18, '胶囊此刻显示库里存的值')

  release(3.45)
  await settle()
  assert.deepEqual(values, [3.45])
  assert.equal(handle.valueOf(), 3.45)
  assert.equal(displayedLoaderStars(values.at(-1) ?? null, 3.18), 3.45, '算出来之后跟随值覆盖初值')
})

test('库里没有存值（storedStars 为 null）：订阅的起点是 0，但 onValue 不会被 0 触发；胶囊不显示', async () => {
  const values: number[] = []
  const { calculate } = calculator({ 'Insane|': 5.5 })
  const handle = followLoaderStars({
    cache: new StarRatingCache(),
    calculate,
    beatmap: fakeBeatmap('Insane'),
    identity: { contentHash: 'setA', difficultyFilename: 'a.osu' },
    mods: [],
    storedStars: null,
    onValue: (value) => values.push(value),
  })
  assert.equal(handle.valueOf(), 0)
  assert.deepEqual(values, [])
  assert.equal(displayedLoaderStars(null, null), null)
  await settle()
  assert.deepEqual(values, [5.5])
})

test('同键只算一次：选歌页（带 150 ms 防抖的跟随器）算过 (a.osu, HR) 之后，过渡屏订阅同一个键是同步命中，计算器不再被调用', async () => {
  const shared = new StarRatingCache()
  const clock = manualClock()
  const { calls, calculate } = calculator({ 'Insane|HR': 3.45, 'Insane|': 3.18 })
  // 选歌页那一边：与 `SongSelect.svelte` 同样的构造（共享缓存、150 ms 防抖），用手动时钟推进。
  const select = new StarRatingFollower({
    cache: shared,
    calculate,
    loadBeatmap: async () => fakeBeatmap('Insane'),
    schedule: clock.schedule,
    cancelScheduled: clock.cancelScheduled,
  })
  select.setMods(['HR'])
  const row = select.subscribe({ contentHash: 'setA', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 3.18 })
  await clock.advance()
  assert.deepEqual(calls, ['Insane|HR'], '选歌页算了一次 HR')
  assert.equal(select.valueOf(row.id), 3.45)
  assert.equal(shared.size, 1)
  assert.deepEqual(shared.keys(), ['setA|a.osu|osu|HR'], '键 = 谱面集内容身份 | 难度文件名 | 模式 | mods')

  // 过渡屏：同一个键 → 在 followLoaderStars 返回之前就已经拿到值。
  const values: number[] = []
  followLoaderStars({
    cache: shared,
    calculate,
    beatmap: fakeBeatmap('Insane'),
    identity: { contentHash: 'setA', difficultyFilename: 'a.osu' },
    mods: ['HR'],
    storedStars: 3.18,
    onValue: (value) => values.push(value),
  })
  assert.deepEqual(values, [3.45], '同步命中')
  await clock.advance()
  assert.deepEqual(calls, ['Insane|HR'], '计算器仍然只被调用过一次')
  assert.equal(shared.hits, 1)
  assert.equal(shared.writes, 1)
})

test('缓存键含 mods：同一个难度换一组 mods 要重新算；换回已经算过的一组命中；mods 的书写顺序不影响', async () => {
  const shared = new StarRatingCache()
  const { calls, calculate } = calculator({ 'Insane|': 3.18, 'Insane|HR': 3.45, 'Insane|DT,HR': 6.1 })
  const identity = { contentHash: 'setA', difficultyFilename: 'a.osu' }
  const follow = async (mods: readonly string[]): Promise<number[]> => {
    const values: number[] = []
    followLoaderStars({ cache: shared, calculate, beatmap: fakeBeatmap('Insane'), identity, mods, storedStars: 3.18, onValue: (value) => values.push(value) })
    await settle()
    return values
  }
  assert.deepEqual(await follow([]), [3.18])
  assert.deepEqual(await follow(['HR']), [3.45], '换 mods 后取到新值')
  assert.deepEqual(await follow(['HR', 'DT']), [6.1])
  assert.deepEqual(calls, ['Insane|', 'Insane|HR', 'Insane|DT,HR'], '三组 mods 各算一次')
  // 全部已缓存：换回去、换个书写顺序，都命中，不再算。
  assert.deepEqual(await follow(['HR']), [3.45])
  assert.deepEqual(await follow(['DT', 'HR']), [6.1])
  assert.deepEqual(await follow([]), [3.18])
  assert.equal(calls.length, 3, '命中的三次不进计算器')
  assert.deepEqual(shared.keys().sort(), ['setA|a.osu|osu|', 'setA|a.osu|osu|DT,HR', 'setA|a.osu|osu|HR'])
})

test('同一谱面集的两个难度不共用缓存条目（官方键里是一个难度，不是一个集合）', async () => {
  const shared = new StarRatingCache()
  const { calls, calculate } = calculator({ 'Easy|': 2, 'Insane|': 7 })
  const values: Record<string, number[]> = { a: [], b: [] }
  followLoaderStars({
    cache: shared,
    calculate,
    beatmap: fakeBeatmap('Easy'),
    identity: { contentHash: 'setA', difficultyFilename: 'a.osu' },
    mods: [],
    storedStars: 1,
    onValue: (value) => values.a!.push(value),
  })
  await settle()
  followLoaderStars({
    cache: shared,
    calculate,
    beatmap: fakeBeatmap('Insane'),
    identity: { contentHash: 'setA', difficultyFilename: 'b.osu' },
    mods: [],
    storedStars: 1,
    onValue: (value) => values.b!.push(value),
  })
  await settle()
  assert.deepEqual(values, { a: [2], b: [7] }, 'b.osu 拿到的是自己的 7，不是 a.osu 的 2')
  assert.deepEqual(calls, ['Easy|', 'Insane|'])
})

test('拿不到谱面库身份（identity 为 null）：不碰共享缓存，用私有缓存自己跟随 mods，仍然能算出值', async () => {
  const shared = new StarRatingCache()
  const { calls, calculate } = calculator({ 'Insane|HR': 3.45 })
  const values: number[] = []
  followLoaderStars({
    cache: shared,
    calculate,
    beatmap: fakeBeatmap('Insane'),
    identity: null,
    mods: ['HR'],
    storedStars: 3.18,
    onValue: (value) => values.push(value),
  })
  await settle()
  assert.deepEqual(values, [3.45])
  assert.equal(shared.size, 0, '没有可靠的键就不往全局缓存里写')
  assert.deepEqual(calls, ['Insane|HR'])
})

test('取消订阅：还没开始的计算不再发生（离开过渡屏时不留后台活）', async () => {
  const clock = manualClock()
  const { calls, calculate } = calculator({ 'Insane|HR': 3.45 })
  const values: number[] = []
  const handle = followLoaderStars({
    cache: new StarRatingCache(),
    calculate,
    beatmap: fakeBeatmap('Insane'),
    identity: { contentHash: 'setA', difficultyFilename: 'a.osu' },
    mods: ['HR'],
    storedStars: 3.18,
    onValue: (value) => values.push(value),
    schedule: clock.schedule,
    cancelScheduled: clock.cancelScheduled,
  })
  handle.unsubscribe()
  await clock.advance()
  assert.deepEqual(calls, [])
  assert.deepEqual(values, [])
})
