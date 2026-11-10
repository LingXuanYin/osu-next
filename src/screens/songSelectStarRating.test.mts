// 43i：跟随器的确定性单测。时钟与计算器都是注入的，所以每条用例都不依赖真实计时。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StarRatingCache, StarRatingFollower, formatStarRating, starRatingCacheKey, DIFFICULTY_CALCULATION_DEBOUNCE_MS } from './songSelectStarRating.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'

/** 手动时钟：只在你调用 `advance` 时推进，杜绝时序抖动。 */
function manualClock(): {
  schedule: (callback: () => void, delayMs: number) => unknown
  cancelScheduled: (handle: unknown) => void
  advance: () => Promise<void>
  readonly pendingDelays: number[]
  readonly pendingCount: () => number
} {
  let nextId = 1
  const handles = new Map<number, { callback: () => void; delayMs: number }>()
  return {
    schedule: (callback, delayMs) => {
      const id = nextId++
      handles.set(id, { callback, delayMs })
      return id
    },
    cancelScheduled: (handle) => {
      handles.delete(handle as number)
    },
    advance: async () => {
      // 快照当前排队的回调后全部执行——排队的回调里可能再排新的，调用方按需多次 advance。
      const due = [...handles.entries()]
      handles.clear()
      for (const [, entry] of due) entry.callback()
      await new Promise<void>((resolve) => setImmediate(resolve))
      await new Promise<void>((resolve) => setImmediate(resolve))
    },
    get pendingDelays() {
      return [...handles.values()].map((entry) => entry.delayMs)
    },
    pendingCount: () => handles.size,
  }
}

/** 假谱面——跟随器只把它当不透明对象转交给计算器。 */
const FAKE_BEATMAP = { general: { mode: 'osu' } } as unknown as Beatmap

interface Harness {
  readonly follower: StarRatingFollower
  readonly clock: ReturnType<typeof manualClock>
  readonly calls: { readonly beatmap: string; readonly mode: RulesetId; readonly mods: readonly string[] }[]
  readonly changes: { readonly id: string; readonly value: number }[]
  readonly events: string[]
}

function harness(options: {
  readonly values?: Readonly<Record<string, number>>
  readonly fail?: boolean
  readonly beatmapFor?: (contentHash: string, difficultyFilename: string) => Beatmap | null
} = {}): Harness {
  const clock = manualClock()
  const calls: Harness['calls'][number][] = []
  const changes: Harness['changes'][number][] = []
  const events: string[] = []
  const fail = options.fail ?? false
  const follower = new StarRatingFollower({
    debounceMs: DIFFICULTY_CALCULATION_DEBOUNCE_MS,
    schedule: clock.schedule,
    cancelScheduled: clock.cancelScheduled,
    loadBeatmap: async (contentHash, difficultyFilename) =>
      options.beatmapFor ? options.beatmapFor(contentHash, difficultyFilename) : FAKE_BEATMAP,
    calculate: async (_beatmap, mode, mods, settings) => {
      calls.push({ beatmap: 'fake', mode, mods: [...mods] })
      if (fail) throw new Error('calculator exploded')
      const value = options.values?.[mods.join(',') + (settings === undefined || Object.keys(settings).length === 0 ? '' : JSON.stringify(settings))] ?? 5
      return value
    },
    onChange: (id, value) => changes.push({ id, value }),
    onEvent: (event) => events.push(event.type),
  })
  return { follower, clock, calls, changes, events }
}

test('没有缓存时：先等 150 ms（官方 DIFFICULTY_CALCULATION_DEBOUNCE），延迟前不调用计算器', async () => {
  const h = harness({ values: { '': 6.5 } })
  h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 4 })
  assert.deepEqual(h.clock.pendingDelays, [150], '排队的延迟必须是官方那 150 ms')
  assert.equal(h.calls.length, 0, '延迟之前不得开始计算')
  await h.clock.advance()
  assert.equal(h.calls.length, 1)
  assert.deepEqual(h.calls[0]!.mods, [])
})

test('初值是导入时存下的无 mod 星级（近似值）——不会先显示 0 或空', () => {
  const h = harness()
  const { id } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 4.37 })
  assert.equal(h.follower.valueOf(id), 4.37)
})

test('缓存命中：不再等延迟、不再调计算器；关掉再打开同一个 mod 集合走命中', async () => {
  const h = harness({ values: { '': 6.5, HR: 8.1 } })
  const { id } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 4 })
  await h.clock.advance()
  assert.deepEqual(h.changes, [{ id, value: 6.5 }], '无 mod 的值算出来并写回')

  h.follower.setMods(['HR'])
  await h.clock.advance()
  assert.equal(h.calls.length, 2)
  assert.equal(h.follower.valueOf(id), 8.1)

  const callsBefore = h.calls.length
  h.follower.setMods([])
  // 命中缓存：**同步**就写回，排队的延迟里没有任何一条。
  assert.equal(h.clock.pendingCount(), 0, '缓存命中不该在队列里留下延迟')
  assert.equal(h.calls.length, callsBefore, '缓存命中不该再调计算器')
  assert.equal(h.follower.valueOf(id), 6.5)
  assert.equal(h.follower.cacheHitCount.value, 1)
})

test('缓存键忽略 mod 顺序（官方按缩写排序，BDC :371-401）', async () => {
  // 16b S4：原值 `starRatingCacheKey('h', 'osu', [...])` → 新值 `starRatingCacheKey('h', 'a.osu', 'osu', [...])`（键里加了难度文件名，见下面「同一集合的两个难度」那条）；断言的性质（与 mods 书写顺序无关）不变。
  assert.equal(starRatingCacheKey('h', 'a.osu', 'osu', ['DT', 'HR']), starRatingCacheKey('h', 'a.osu', 'osu', ['HR', 'DT']))
  const h = harness({ values: { 'DT,HR': 9.9 } })
  const { id } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  await h.clock.advance()
  h.follower.setMods(['DT', 'HR'])
  await h.clock.advance()
  assert.equal(h.follower.valueOf(id), 9.9)
  const callsAfterFirst = h.calls.length
  // 同一份集合、换个书写顺序：`setMods` 本身就不认成变化（与顺序无关），而且缓存键也把顺序归一了。
  h.follower.setMods(['HR', 'DT'])
  assert.equal(h.calls.length, callsAfterFirst, '换个顺序不该再算一次')
  assert.equal(h.follower.valueOf(id), 9.9)
})

test('缓存命中：关掉又打开刚算过的那个 mod 集合，同步拿到旧值、不排队、不再算', async () => {
  const h = harness({ values: { '': 6.5, DT: 9.4 } })
  const { id } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  await h.clock.advance()
  h.follower.setMods(['DT'])
  await h.clock.advance()
  assert.equal(h.follower.valueOf(id), 9.4)
  const callsWithDt = h.calls.length

  h.follower.setMods([])
  assert.equal(h.clock.pendingCount(), 0, '命中缓存不该在队列里留下延迟')
  assert.equal(h.calls.length, callsWithDt, '命中缓存不该再调计算器')
  assert.equal(h.follower.valueOf(id), 6.5)
  assert.equal(h.follower.cacheHitCount.value, 1)
})

test('mods 变化取消一切在途、并对所有跟随方重新请求；被取消的结果永不写回（BDC :270）', async () => {
  let release = null as ((value: number) => void) | null
  const clock = manualClock()
  const written: { readonly id: string; readonly value: number }[] = []
  const follower = new StarRatingFollower({
    debounceMs: 150,
    schedule: clock.schedule,
    cancelScheduled: clock.cancelScheduled,
    loadBeatmap: async () => FAKE_BEATMAP,
    calculate: (_b, _m, mods) =>
      mods.length === 0
        ? new Promise<number>((resolve) => {
            release = resolve
          })
        : Promise.resolve(99),
    onChange: (id, value) => written.push({ id, value }),
  })
  const a = follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 2 })
  const b = follower.subscribe({ contentHash: 'h2', difficultyFilename: 'b.osu', mode: 'osu', initialValue: 3 })
  // 每个跟随方各排一条自己的延迟；`maxConcurrent = 1` 保证同时在算的只有一条。
  assert.equal(clock.pendingCount(), 2)
  await clock.advance()
  assert.equal(follower.startedCount.value, 1, '在飞上限 1：只跑一条，另一条在等待槽里排队')
  assert.ok(release, '无 mod 的那一次已经进入计算器并挂起')

  // 第一条还在飞（promise 未决）：换 mods。两个跟随方都要按新 mods 重新请求；等待槽清空。
  follower.setMods(['HR'])
  assert.equal(clock.pendingCount(), 2, '被取消的排队条目直接摘掉，两个跟随方各排一条新的')
  await clock.advance()
  // 在飞上限 1：那条无 mod 的旧计算仍占着唯一的槽（worker 里无法中止），两条 HR 请求因此都还在
  // 等待槽里——这一条断言正是"顺序被显式管理、不排队等待"的判别点。
  assert.equal(follower.startedCount.value, 1, '旧的那条仍占着唯一的在飞槽')
  assert.equal(follower.valueOf(a.id), 2, '还没轮到 a，值仍是近似值')
  // 放行旧的（它的结果必须被丢弃），腾出槽，两条 HR 请求依次跑完。
  release!(123)
  await clock.advance()
  await clock.advance()
  assert.equal(follower.valueOf(a.id), 99, 'HR 的结果写回 a')
  assert.equal(follower.valueOf(b.id), 99, 'HR 的结果写回 b（在飞上限 1，两条先后跑）')

  // 旧计算在上面 `release!(123)` 时已经返回了——它必须**从头到尾**没有写回过任何值。
  // 只看终值不够：它若先写了 123，随后被两条 HR 的 99 覆盖，终值仍是 99（变异 m2「isCurrent 不看
  // generation」就是这样在第一版里漏过去的）。所以断言**整条写入历史**：恰好是两次 99，没有 123。
  await new Promise<void>((resolve) => setImmediate(resolve))
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.ok(!written.some((entry) => entry.value === 123), `被取代的结果不得写回过（写入历史：${JSON.stringify(written)}）`)
  assert.deepEqual(written.map((entry) => entry.value), [99, 99], '写入历史恰好是两条 HR 的结果')
  assert.notEqual(follower.valueOf(a.id), 123)
  assert.notEqual(follower.valueOf(b.id), 123)
})

test('计算失败：保留原值、不写缓存、下一次请求仍然真的重算', async () => {
  const h = harness({ fail: true })
  const { id } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 4.37 })
  await h.clock.advance()
  assert.equal(h.calls.length, 1)
  assert.equal(h.follower.valueOf(id), 4.37, '失败保留原值（BDC :274-275）')
  assert.equal(h.follower.cacheSize, 0, '失败不进缓存（BDC :196 CacheNullValues => false）')
  assert.ok(h.events.includes('failed'))

  h.follower.setMods(['HR'])
  await h.clock.advance()
  assert.equal(h.calls.length, 2, '失败的结果没有被当成缓存命中')
})

test('取消订阅：还没开始的排队请求直接从队列摘掉，永不开始（droppedQueuedCount）', async () => {
  const h = harness()
  const { unsubscribe } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 4 })
  assert.equal(h.clock.pendingCount(), 1)
  unsubscribe()
  assert.equal(h.clock.pendingCount(), 0)
  assert.equal(h.follower.droppedQueuedCount.value, 1)
  await h.clock.advance()
  assert.equal(h.calls.length, 0, '取消后不得开始计算')
})

test('行离开可见范围：取消不影响别的跟随方，回来后按缓存命中直接显示', async () => {
  const h = harness({ values: { '': 6.5 } })
  const row = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  const wedge = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  await h.clock.advance()
  row.unsubscribe()
  assert.equal(h.follower.valueOf(wedge.id), 6.5)

  // 重新进入可见范围：同一身份重新订阅，缓存命中，同步拿到 6.5。
  const again = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  assert.equal(h.follower.valueOf(again.id), 6.5)
})

test('archives 缺失（loadBeatmap 返回 null）：保留近似值，不抛错、不进缓存', async () => {
  const h = harness({ beatmapFor: () => null })
  const { id } = h.follower.subscribe({ contentHash: 'gone', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 3.5 })
  await h.clock.advance()
  assert.equal(h.follower.valueOf(id), 3.5)
  assert.equal(h.calls.length, 0, '取不到谱面就不该开始算')
  assert.ok(h.events.includes('failed'))
})

test('mode 是缓存键的一部分：同一内容身份下 osu 与 catch 各算一次', async () => {
  const h = harness()
  const osu = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  await h.clock.advance()
  const catchSub = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'catch', initialValue: 1 })
  await h.clock.advance()
  assert.equal(h.calls.length, 2)
  assert.deepEqual(h.calls.map((call) => call.mode).sort(), ['catch', 'osu'])
  assert.ok(h.follower.valueOf(osu.id) !== undefined && h.follower.valueOf(catchSub.id) !== undefined)
})

test('setMods 传同一份 mod 集合（顺序不同）不触发重算', async () => {
  const h = harness()
  h.follower.setMods(['HR', 'DT'])
  const { id } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  await h.clock.advance()
  const callsBefore = h.calls.length
  h.follower.setMods(['DT', 'HR'])
  assert.equal(h.calls.length, callsBefore)
  assert.equal(h.follower.valueOf(id), 5)
})

test('formatStarRating 照官方 FloorToDecimalDigits(2)：向下取整到两位，永不进位', () => {
  // 官方 `FormatUtils.cs:46-53` 的注释原话：6.9999★ 不该显示成 7.00★。
  assert.equal(formatStarRating(6.9999), '6.99')
  assert.equal(formatStarRating(6.524323005451469), '6.52')
  assert.equal(formatStarRating(2.0), '2.00')
  assert.equal(formatStarRating(0), '0.00')
  // 6.98 * 100 在双精度里恰好是 698（已用 node 核实），这条不靠容差。
  assert.equal(formatStarRating(6.98), '6.98')
  // 原值 → 新值：'1.13' → '1.12'。1.13 * 100 = 112.99999999999999，旧版靠 1e-9 容差才显示 1.13；
  // 官方的 Math.Floor 在同一个 double 上得到 112，所以官方显示 1.12，本站改为与官方逐位一致。
  assert.equal(formatStarRating(1.13), '1.12')
})

test('formatStarRating 43t：官方的浮点尾巴照原样保留、不加容差（与 FloorToDecimalDigits 在同一个 double 上逐位一致）', () => {
  assert.equal(formatStarRating(4.35), '4.34')
  assert.equal(formatStarRating(0.57), '0.56')
  assert.equal(formatStarRating(6.9999), '6.99')
  assert.equal(formatStarRating(7), '7.00')
})

// ---------------------------------------------------------------------------------------------
// 16b S4：键里有难度文件名；结果缓存可以由多个跟随器共用（选歌页与过渡屏）
// ---------------------------------------------------------------------------------------------

test('缓存键的四个组成部分手写核对：谱面集内容身份 | 难度文件名 | 模式 | 按缩写排序的 mods', () => {
  assert.equal(starRatingCacheKey('setX', 'hard.osu', 'osu', []), 'setX|hard.osu|osu|')
  assert.equal(starRatingCacheKey('setX', 'hard.osu', 'osu', ['HR']), 'setX|hard.osu|osu|HR')
  assert.equal(starRatingCacheKey('setX', 'hard.osu', 'taiko', ['HR', 'DT']), 'setX|hard.osu|taiko|DT,HR')
  assert.notEqual(starRatingCacheKey('setX', 'hard.osu', 'osu', []), starRatingCacheKey('setX', 'easy.osu', 'osu', []), '同一集合的两个难度是两个键')
  assert.notEqual(starRatingCacheKey('setX', 'hard.osu', 'osu', []), starRatingCacheKey('setY', 'hard.osu', 'osu', []), '重新导入（内容身份变了）是新键')
})

test('同一集合的两个难度不共用缓存条目：a.osu 算出 3，b.osu 订阅时不得命中 a 的 3（真值 7）；换 mods 再换回来也各回各的值', async () => {
  // 修复前的缺陷：键只有集合身份，b.osu 在 a.osu 算完之后订阅会命中 a 的结果。单难度集合看不出来。
  const h = harness({ values: { '': 3, HR: 4 } })
  const calls: string[] = []
  const follower = new StarRatingFollower({
    debounceMs: 0,
    schedule: h.clock.schedule,
    cancelScheduled: h.clock.cancelScheduled,
    loadBeatmap: async (_hash, difficultyFilename) => ({ general: { mode: 'osu' }, name: difficultyFilename }) as unknown as Beatmap,
    calculate: async (beatmap, _mode, mods) => {
      const name = (beatmap as unknown as { name: string }).name
      calls.push(`${name}|${mods.join(',')}`)
      const table: Record<string, number> = { 'a.osu|': 3, 'b.osu|': 7, 'a.osu|HR': 4, 'b.osu|HR': 9 }
      return table[`${name}|${mods.join(',')}`]!
    },
  })
  const a = follower.subscribe({ contentHash: 'H', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  await h.clock.advance()
  const b = follower.subscribe({ contentHash: 'H', difficultyFilename: 'b.osu', mode: 'osu', initialValue: 1 })
  await h.clock.advance()
  assert.equal(follower.valueOf(a.id), 3)
  assert.equal(follower.valueOf(b.id), 7, 'b.osu 的值是自己的 7，不是 a.osu 的 3')
  assert.deepEqual(calls, ['a.osu|', 'b.osu|'])

  follower.setMods(['HR'])
  await h.clock.advance()
  await h.clock.advance()
  assert.equal(follower.valueOf(a.id), 4)
  assert.equal(follower.valueOf(b.id), 9)

  // 全部换回无 mod：两个难度都命中缓存，各拿各的；修复前这里会是最后写进去的那一个值给所有难度。
  follower.setMods([])
  assert.equal(follower.valueOf(a.id), 3)
  assert.equal(follower.valueOf(b.id), 7)
  assert.equal(calls.length, 4, '回到无 mod 是两次缓存命中，不进计算器')
})

test('两个跟随器共用一份 StarRatingCache：甲算出的值，乙在同一个 (难度, 模式, mods) 上同步命中、不进自己的计算器；乙换 mods 才重算', async () => {
  const shared = new StarRatingCache()
  const clockA = manualClock()
  const clockB = manualClock()
  const callsA: string[] = []
  const callsB: string[] = []
  const make = (calls: string[], clock: ReturnType<typeof manualClock>): StarRatingFollower =>
    new StarRatingFollower({
      cache: shared,
      debounceMs: 0,
      schedule: clock.schedule,
      cancelScheduled: clock.cancelScheduled,
      loadBeatmap: async () => FAKE_BEATMAP,
      calculate: async (_beatmap, _mode, mods) => {
        calls.push(mods.join(','))
        return mods.includes('HR') ? 8.5 : 6.5
      },
    })
  const a = make(callsA, clockA)
  const b = make(callsB, clockB)
  a.setMods(['HR'])
  const ra = a.subscribe({ contentHash: 'h', difficultyFilename: 'x.osu', mode: 'osu', initialValue: 4 })
  await clockA.advance()
  assert.equal(a.valueOf(ra.id), 8.5)
  assert.deepEqual(callsA, ['HR'])
  assert.equal(shared.size, 1)
  assert.equal(shared.writes, 1)

  b.setMods(['HR'])
  const rb = b.subscribe({ contentHash: 'h', difficultyFilename: 'x.osu', mode: 'osu', initialValue: 4 })
  assert.equal(b.valueOf(rb.id), 8.5, '乙订阅的瞬间就拿到甲算出的值')
  assert.deepEqual(callsB, [])
  assert.equal(b.cacheHitCount.value, 1)
  assert.equal(shared.hits, 1)

  b.setMods([])
  await clockB.advance()
  assert.equal(b.valueOf(rb.id), 6.5, '乙换 mods 后取到新值')
  assert.deepEqual(callsB, [''], '无 mod 这个键还没人算过，乙算一次')
  assert.equal(shared.size, 2)

  // 甲再换回无 mod：命中乙刚写进去的那一份，不再算。
  a.setMods([])
  assert.equal(a.valueOf(ra.id), 6.5)
  assert.deepEqual(callsA, ['HR'])
})

test('StarRatingCache 计数：命中 / 未命中 / 写入各算各的；keys() 只给键', () => {
  const cache = new StarRatingCache()
  assert.equal(cache.get('k'), undefined)
  cache.set('k', 2.5)
  assert.equal(cache.get('k'), 2.5)
  assert.equal(cache.get('k'), 2.5)
  assert.equal(cache.size, 1)
  assert.equal(cache.hits, 2)
  assert.equal(cache.misses, 1)
  assert.equal(cache.writes, 1)
  assert.deepEqual(cache.keys(), ['k'])
})

test('StarRatingCache.forget：只作废这个谱面集内容身份下的条目（官方 Invalidate），别的身份与前缀相近的身份不受影响', () => {
  const cache = new StarRatingCache()
  cache.set(starRatingCacheKey('setA', 'a.osu', 'osu', []), 1)
  cache.set(starRatingCacheKey('setA', 'b.osu', 'osu', ['HR']), 2)
  cache.set(starRatingCacheKey('setAB', 'a.osu', 'osu', []), 3)
  cache.set(starRatingCacheKey('setB', 'a.osu', 'osu', []), 4)
  assert.equal(cache.forget('setA'), 2, '删掉 setA 下的两条')
  assert.deepEqual(cache.keys().sort(), ['setAB|a.osu|osu|', 'setB|a.osu|osu|'], 'setAB 虽以 setA 开头，但是另一个身份，不受影响')
  assert.equal(cache.forget('setA'), 0, '再删一次什么都没有')
  assert.equal(cache.forget('nothing'), 0)
})

// 22i：mod 设置值也是缓存键与「mods 变化」的一部分（官方 `DifficultyCacheLookup` 比较的是带设置的 mod 实例，BDC :371-401；
// 设置变化经 `ModSettingChangeTracker` 触发重算，BDC :90-97）。全默认时键与没有设置时相同。
test('22i：缓存键带上非默认的设置值；全默认时与不带设置的键相同', () => {
  assert.equal(starRatingCacheKey('setX', 'hard.osu', 'osu', ['DT'], { DT: { speed_change: 1.2, adjust_pitch: false } }), 'setX|hard.osu|osu|DT|{"DT":{"speed_change":1.2}}')
  assert.equal(starRatingCacheKey('setX', 'hard.osu', 'osu', ['DT'], { DT: { speed_change: 1.5, adjust_pitch: false } }), 'setX|hard.osu|osu|DT')
  assert.equal(starRatingCacheKey('setX', 'hard.osu', 'osu', ['DT'], {}), 'setX|hard.osu|osu|DT')
})

test('22i：只改设置值（mod 集合不变）也重新请求，计算器收到设置值；改回默认走缓存命中', async () => {
  const h = harness({ values: { DT: 9.4, 'DT{"DT":{"speed_change":1.2,"adjust_pitch":false}}': 7.3 } })
  const { id } = h.follower.subscribe({ contentHash: 'h1', difficultyFilename: 'a.osu', mode: 'osu', initialValue: 1 })
  h.follower.setMods(['DT'])
  await h.clock.advance()
  assert.equal(h.follower.valueOf(id), 9.4)
  h.follower.setMods(['DT'], { DT: { speed_change: 1.2, adjust_pitch: false } })
  await h.clock.advance()
  assert.equal(h.follower.valueOf(id), 7.3)
  const calls = h.calls.length
  h.follower.setMods(['DT'], { DT: { speed_change: 1.5, adjust_pitch: false } })
  assert.equal(h.calls.length, calls, '改回默认：键与不带设置相同，命中缓存不再算')
  assert.equal(h.follower.valueOf(id), 9.4)
})
