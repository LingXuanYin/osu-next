// 漫游会话：列表、current、预下载、Next。网络（下载、搜索）、库、信箱、存储、时钟都是假的。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoamHistory } from './history.ts'
import type { WaterResult } from './pool.ts'
import { buildProfile, EMPTY_PROFILE, type RoamProfile } from './profile.ts'
import { createRoamSession, listingCardOf, type RoamDownloads, type RoamDownloadView, type RoamSessionSnapshot } from './session.ts'
import { diff, fakeClock, filters, memoryKv, set } from './fixtures.mts'
import type { RoamFilters, RoamSet } from './types.ts'
import { roamHookApplies, stageCardsOf } from '../screens/roam/roamStageModel.ts'

const mk = (id: number, stars = 4): RoamSet => set({ setId: id, title: `T${id}`, difficulties: [diff({ beatmapId: id * 10, stars, md5: `md5-${id * 10}` })] })
const tick = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await new Promise<void>((r) => setImmediate(r))
}

function world(over: {
  listSize?: number
  sets?: RoamSet[]
  library?: number[]
  hold?: boolean
  filters?: RoamFilters
  status?: WaterResult
  snapshots?: ReturnType<typeof memoryKv<RoamSessionSnapshot>>
  history?: ReturnType<typeof memoryKv<import('./history.ts').RoamHistoryEntry>>
  mayPrefetch?: (setId: number) => boolean
  /** #120：缺省是空画像；`history` = 用真的 `buildProfile` 读这份历史（没有成绩）。 */
  profile?: 'empty' | 'history'
  keepInPlace?: (setId: number) => boolean
  sourceAllows?: (card: import('./types.ts').RoamCard) => boolean
  /** #216：画像的主人（缺省不传，会话按 offline 算）。 */
  profileOwner?: () => string
  /** #216：换掉画像的读法（缺省见 `profile`）。 */
  loadProfile?: () => Promise<RoamProfile>
} = {}) {
  const clock = fakeClock()
  const w = {
    sets: over.sets ?? [1, 2, 3, 4, 5, 6].map((i) => mk(i)),
    library: new Set<number>(over.library ?? []),
    hold: over.hold ?? false,
    downloadOk: true,
    status: over.status ?? ('full' as WaterResult),
    grow: null as null | (() => void),
    waterCalls: 0,
    requests: [] as { setId: number; source: string }[],
    cancels: [] as number[],
    advances: [] as [number, string][],
    profileLoads: 0,
    rearms: 0,
    presents: [] as [string, { beatmapId: number; md5: string; start: true }][],
    views: new Map<number, RoamDownloadView>(),
    inflight: new Map<number, { promise: Promise<void>; settle: (how?: 'cancel') => void }>(),
    listeners: new Set<(setId: number, view: RoamDownloadView | null) => void>(),
    filters: over.filters ?? filters({ stars: [3, 5], listSize: over.listSize ?? 3, exploration: 0 }),
    snapshots: over.snapshots ?? memoryKv<RoamSessionSnapshot>(),
    history: over.history ?? memoryKv<import('./history.ts').RoamHistoryEntry>(),
    release(setId: number): void {
      this.inflight.get(setId)?.settle()
    },
    /** 玩家在通知卡上取消（同 `downloadManager.ts` 的 abort 分支：状态清回空闲，不进库）。 */
    userCancel(setId: number): void {
      this.inflight.get(setId)?.settle('cancel')
    },
  }
  const downloads: RoamDownloads = {
    request(card, source) {
      w.requests.push({ setId: card.setId, source })
      const existing = w.inflight.get(card.setId)
      if (existing) return existing.promise
      let settle = (_how?: 'cancel'): void => {}
      const promise = new Promise<void>((resolve) => {
        settle = (how) => {
          // 同下载管理：成功进库；失败时状态停在 failed；取消时状态清回空闲。
          if (how === 'cancel') w.views.delete(card.setId)
          else if (w.downloadOk) w.library.add(card.setId)
          else w.views.set(card.setId, { phase: 'failed', progress: null })
          w.inflight.delete(card.setId)
          resolve()
        }
      })
      w.inflight.set(card.setId, { promise, settle })
      if (!w.hold) settle()
      return promise
    },
    cancel: (setId) => void w.cancels.push(setId),
    viewOf: (setId) => w.views.get(setId) ?? null,
    subscribe(l) {
      w.listeners.add(l)
      return () => w.listeners.delete(l)
    },
  }
  const session = createRoamSession({
    pool: {
      sets: () => w.sets,
      ensureWater: async () => {
        w.waterCalls += 1
        w.grow?.()
        return w.status
      },
      rearm: () => void (w.rearms += 1),
    },
    loadProfile: async (): Promise<RoamProfile> => {
      w.profileLoads += 1
      if (over.loadProfile) return over.loadProfile()
      return over.profile === 'history' ? buildProfile([], [], 'osu', null, await createRoamHistory(w.history).list()) : EMPTY_PROFILE
    },
    filters: () => w.filters,
    random: () => 0.5,
    downloads,
    localSetIds: () => w.library,
    findSet: async (id) => (w.library.has(id) ? `lib-${id}` : null),
    onAdvance: (card, outcome) => void w.advances.push([card.set.setId, outcome]),
    ...(over.mayPrefetch ? { mayPrefetch: over.mayPrefetch } : {}),
    ...(over.keepInPlace ? { keepInPlace: over.keepInPlace } : {}),
    ...(over.sourceAllows ? { sourceAllows: over.sourceAllows } : {}),
    ...(over.profileOwner ? { profileOwner: over.profileOwner } : {}),
    present: (id, o) => void w.presents.push([id, o]),
    snapshots: w.snapshots,
    history: createRoamHistory(w.history),
    now: clock.now,
  })
  return { w, session }
}
const ids = (s: { list(): readonly { set: RoamSet }[] }): number[] => s.list().map((c) => c.set.setId)

test('fill：按排名补满列表（并列保持池里的顺序），向池要水一次，返回补给结果', async () => {
  const { w, session } = world()
  assert.equal(await session.fill(), 'full')
  assert.deepEqual(ids(session), [1, 2, 3])
  assert.equal(w.waterCalls, 1)
  assert.equal(session.playing(), null)
})

test('只加不换：池长出新的候选，已上屏的卡对象与顺序都不变，只从尾部补', async () => {
  const { w, session } = world({ sets: [mk(1), mk(2)] })
  w.grow = () => void w.sets.push(mk(3), mk(4))
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3])
  const before = [...session.list()]
  w.sets.unshift(mk(9, 4)) // 更靠前的新候选
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3])
  assert.deepEqual(session.list(), before)
  session.list().forEach((c, i) => assert.equal(c, before[i]))
})

test('两档候选：库里已有的集合垫底；补给没有放弃（full）时不用它，放弃了（exhausted）才补位', async () => {
  const strict = world({ sets: [mk(1), mk(2), mk(3)], library: [1] })
  await strict.session.fill()
  assert.deepEqual(ids(strict.session), [2, 3])
  const settled = world({ sets: [mk(1), mk(2), mk(3)], library: [1], status: 'exhausted' })
  await settled.session.fill()
  assert.deepEqual(ids(settled.session), [2, 3, 1])
  assert.equal(settled.session.list()[2]!.tier, 'spent')
})

test('补位：放弃后先放宽「包含 tag」，卡片标 relaxed', async () => {
  const f = filters({ stars: [3, 5], listSize: 3, exploration: 0, includeTags: ['x'] })
  const { session } = world({ sets: [set({ ...mk(1), tags: ['x'] }), mk(2)], filters: f, status: 'exhausted' })
  await session.fill()
  assert.deepEqual(session.list().map((c) => [c.set.setId, c.relaxed]), [[1, false], [2, true]])
})

test('▶ 没下载过：先 request（来源 roam），导入完才 present，且带 { beatmapId, start: true }', async () => {
  const { w, session } = world({ hold: true })
  await session.fill()
  const p = session.play(20)
  await tick()
  assert.deepEqual(w.requests, [{ setId: 2, source: 'roam' }])
  assert.deepEqual(w.presents, [], '下载没结束，不能开局')
  assert.equal(session.playing()!.diff.beatmapId, 20)
  w.release(2)
  assert.equal(await p, 'started')
  assert.deepEqual(w.presents, [['lib-2', { beatmapId: 20, md5: 'md5-20', start: true }]])
})

test('▶ 库里已有：不下载，直接 present', async () => {
  const { w, session } = world({ sets: [mk(1), mk(2), mk(3)], library: [1, 2, 3], status: 'exhausted' })
  await session.fill()
  assert.equal(await session.play(10), 'started')
  assert.deepEqual(w.requests, [])
  assert.deepEqual(w.presents, [['lib-1', { beatmapId: 10, md5: 'md5-10', start: true }]])
})

test('▶ 列表里没有的难度号 -> ignored；下载失败（库里仍然没有）-> failed，不 present', async () => {
  const { w, session } = world()
  await session.fill()
  assert.equal(await session.play(999), 'ignored')
  w.downloadOk = false
  assert.equal(await session.play(10), 'failed')
  assert.deepEqual(w.presents, [])
})

test('#87 PR-C ▶ 下载中被玩家取消（通知卡的关闭钮）：返回 cancelled，不当成下载失败、不 present；真失败（下载状态停在 failed）仍是 failed', async () => {
  const cancelled = world({ hold: true })
  await cancelled.session.fill()
  const p1 = cancelled.session.play(10)
  await tick()
  cancelled.w.userCancel(1)
  assert.equal(await p1, 'cancelled')
  assert.equal(cancelled.w.presents.length, 0)

  const failed = world({ hold: true })
  await failed.session.fill()
  const p2 = failed.session.play(10)
  await tick()
  failed.w.downloadOk = false
  failed.w.release(1)
  assert.equal(await p2, 'failed')
})

test('▶ 等下载时又点了别的（后一个顶掉前一个）：前一个到点也不开局', async () => {
  const { w, session } = world({ hold: true })
  await session.fill()
  const first = session.play(10)
  await tick()
  const second = session.play(20)
  await tick()
  w.release(1)
  w.release(2)
  assert.equal(await first, 'ignored')
  assert.equal(await second, 'started')
  assert.deepEqual(w.presents.map((p) => p[0]), ['lib-2'])
})

test('开局命中 current（按 md5）：预下载下一张（current 之后的第一张），来源 roam；没命中的不下', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  w.requests.length = 0
  session.onGameplayStarted({ md5: 'some-other-map', mods: [] })
  await tick()
  assert.deepEqual(w.requests, [])
  assert.equal(session.nextPhase().phase, 'none')
  session.onGameplayStarted({ md5: 'md5-10', mods: ['HD'] })
  await tick()
  assert.deepEqual(w.requests, [{ setId: 2, source: 'roam' }])
  assert.deepEqual(session.activeMods(), ['HD'])
})

test('开局命中 current 也可以按在线难度号（镜像 checksum 与本地 md5 对不上时）', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  w.requests.length = 0
  session.onGameplayStarted({ md5: 'local-md5-differs', beatmapId: 10, mods: [] })
  await tick()
  assert.deepEqual(w.requests, [{ setId: 2, source: 'roam' }])
})

test('nextPhase：preparing（带下载进度）-> ready；下载失败 -> failed', async () => {
  const { w, session } = world({ hold: true })
  w.hold = false
  await session.fill()
  await session.play(10)
  w.hold = true
  assert.deepEqual(session.nextPhase(), { phase: 'none', progress: null })
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  w.views.set(2, { phase: 'downloading', progress: 0.4 })
  assert.deepEqual(session.nextPhase(), { phase: 'preparing', progress: 0.4 })
  w.release(2)
  await tick()
  assert.deepEqual(session.nextPhase(), { phase: 'ready', progress: null })

  const bad = world({ hold: true })
  bad.w.hold = false
  await bad.session.fill()
  await bad.session.play(10)
  bad.w.hold = true
  bad.w.downloadOk = false
  bad.session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  bad.w.release(2)
  await tick()
  assert.equal(bad.session.nextPhase().phase, 'failed')
})

test('预下载的目标（结算后在播的那张）已经可用：直接 ready，不请求', async () => {
  const { w, session } = world({ sets: [mk(1), mk(2), mk(3)], library: [1, 2, 3], status: 'exhausted' })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3])
  await session.play(10)
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  assert.deepEqual(w.requests, [])
  assert.equal(session.nextPhase().phase, 'ready')
  assert.deepEqual(session.holdSetIds(), [1, 2], '在播 / 正在跑的 1 与预下载的 2 都要留在缓存里')
})

test('整条路径：▶ -> 开局预下载 -> 结算（标已玩、写历史、列表补新卡）-> Next 直接开下一张，不再多下载', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  session.onGameplayStarted({ md5: 'md5-10', mods: ['HD', 'DT'] })
  await tick()
  await session.onResults({ md5: 'md5-10', mods: ['HD', 'DT'] })
  assert.equal(session.playing(), null)
  assert.deepEqual(ids(session), [2, 3, 4], '玩过的离开，尾部补一张新的')
  const played = (await session.listHistory()).find((e) => e.beatmapId === 10)!
  assert.equal(played.outcome, 'played')
  assert.deepEqual(played.mods, ['HD', 'DT'])
  w.presents.length = 0
  assert.equal(await session.next(), 'started')
  assert.deepEqual(w.presents, [['lib-2', { beatmapId: 20, md5: 'md5-20', start: true }]])
  assert.deepEqual(w.requests.map((r) => r.setId), [1, 2], '一共只下了两张')
  assert.equal(session.playing()!.set.setId, 2)
  assert.equal(session.nextPhase().phase, 'none', '预下载的目标已经消费')
})

test('Next 时预下载还在进行：等它好了再开，不另起一次下载', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  w.hold = true
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  await session.onResults({ md5: 'md5-10', mods: [] })
  w.presents.length = 0
  const n = session.next()
  await tick()
  assert.deepEqual(w.presents, [])
  w.release(2)
  assert.equal(await n, 'started')
  assert.deepEqual(w.presents, [['lib-2', { beatmapId: 20, md5: 'md5-20', start: true }]])
  assert.equal(w.requests.filter((r) => r.setId === 2).length, 2, 'request 两次，管理器对同一集合返回同一次下载')
})

test('Next 时预下载失败：跳过这一张（写历史）、换列表里的下一张开', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  w.hold = true
  w.downloadOk = false
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  w.release(2)
  await tick()
  assert.equal(session.nextPhase().phase, 'failed')
  await session.onResults({ md5: 'md5-10', mods: [] })
  w.hold = false
  w.downloadOk = true
  w.presents.length = 0
  assert.equal(await session.next(), 'started')
  assert.deepEqual(w.presents.map((p) => p[0]), ['lib-3'])
  assert.equal((await session.listHistory()).find((e) => e.beatmapId === 20)!.outcome, 'skipped')
  assert.ok(!ids(session).includes(2))
})

test('结算不是 current 的那一局：不写历史，不动列表', async () => {
  const { session } = world()
  await session.fill()
  await session.play(10)
  const before = [...session.list()]
  await session.onResults({ md5: 'unrelated', mods: [] })
  assert.deepEqual(session.list(), before)
  assert.deepEqual((await session.listHistory()).map((e) => e.outcome), ['recommended'])
})

test('跳过：离开列表、写历史、之后无论怎么补都不再出现；尾部补新卡', async () => {
  const { session } = world()
  await session.fill()
  await session.skip(20)
  assert.deepEqual(ids(session), [1, 3, 4])
  await session.fill()
  assert.deepEqual(ids(session), [1, 3, 4])
  assert.equal((await session.listHistory()).find((e) => e.beatmapId === 20)!.outcome, 'skipped')
})

test('跳过正在预下载的那一张：取消在途下载，预下载状态回到 none', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  w.hold = true
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  assert.equal(session.nextPhase().phase, 'preparing')
  await session.skip(20)
  assert.deepEqual(w.cancels, [2])
  assert.equal(session.nextPhase().phase, 'none')
})

test('历史：下载进库的集合标 viaRoam（预下载进库的也算），本来就在库里的不标', async () => {
  const { w, session } = world({ sets: [mk(1), mk(2), mk(3)], library: [3], status: 'exhausted' })
  await session.fill() // [1, 2, 3(spent 垫底)]
  await session.play(10)
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  await session.onResults({ md5: 'md5-10', mods: [] })
  await session.next() // 第 2 张是预下载进库的
  await session.onResults({ md5: 'md5-20', mods: [] })
  const h = await session.listHistory()
  assert.equal(h.find((e) => e.beatmapId === 10)!.viaRoam, true)
  assert.equal(h.find((e) => e.beatmapId === 20)!.viaRoam, true)
  await session.play(30)
  assert.equal((await session.listHistory()).find((e) => e.beatmapId === 30)!.viaRoam, false)
  assert.ok(w.library.has(3))
})

test('快照往返：列表、已消费、试过都能恢复（在跑的局不跨刷新）；恢复不发任何请求（不搜索、不下载）', async () => {
  const snapshots = memoryKv<RoamSessionSnapshot>()
  const a = world({ snapshots })
  await a.session.fill()
  await a.session.skip(20)
  await a.session.play(10)
  a.session.abandon()
  const b = world({ snapshots })
  await b.session.restore()
  assert.deepEqual(ids(b.session), ids(a.session))
  assert.equal(b.session.playing(), null)
  assert.deepEqual([...b.session.consumedSetIds()], [2])
  assert.deepEqual([...b.session.triedSetIds()], [1])
  assert.equal(b.w.waterCalls, 0)
  assert.deepEqual(b.w.requests, [])
  assert.deepEqual(b.w.presents, [])
  await b.session.fill()
  assert.ok(!ids(b.session).includes(2), '跳过的集合恢复后仍然不会再来')
})

test('restore：没有快照、快照形状不对都不抛，列表保持为空', async () => {
  const snapshots = memoryKv<RoamSessionSnapshot>()
  const a = world({ snapshots })
  await a.session.restore()
  assert.deepEqual(a.session.list(), [])
  snapshots.map.set('current', { list: 'junk' } as unknown as RoamSessionSnapshot)
  const b = world({ snapshots })
  await b.session.restore()
  assert.deepEqual(b.session.list(), [])
})

test('subscribe：状态变化时通知，退订后不再通知', async () => {
  const { session } = world()
  let n = 0
  const off = session.subscribe(() => void (n += 1))
  await session.fill()
  assert.ok(n > 0)
  off()
  const seen = n
  await session.skip(10)
  assert.equal(n, seen)
})

test('listingCardOf：把漫游集合映射成下载管理要的 ListingCard', () => {
  const s = set({ setId: 42, title: 'T', titleUnicode: 'TU', artist: 'A', artistUnicode: 'AU', creator: 'C', status: 'loved', hasVideo: true, difficulties: [diff({ mode: 'mania', version: '4K', stars: 3.3 })] })
  assert.deepEqual(listingCardOf(s), {
    setId: 42, title: 'T', titleUnicode: 'TU', artist: 'A', artistUnicode: 'AU', creator: 'C', status: 'loved', hasVideo: true,
    difficulties: [{ mode: 'mania', version: '4K', stars: 3.3 }], coverUrl: '', previewUrl: '',
  })
})

test('预下载进库的集合就算玩家没玩也进历史（recommended，viaRoam），好让「漫游下载的」标记不漏；本来就在库里的不写', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  const entry = (await session.listHistory()).find((e) => e.beatmapId === 20)
  assert.deepEqual(entry && [entry.outcome, entry.viaRoam], ['recommended', true])

  const local = world({ sets: [mk(1), mk(2), mk(3)], library: [1, 2], status: 'exhausted' })
  await local.session.fill()
  await local.session.play(10)
  local.session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  assert.equal((await local.session.listHistory()).find((e) => e.beatmapId === 20), undefined)
  assert.ok(w.library.has(2))
})

test('预下载失败的集合不进历史（库里没有它）', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  w.downloadOk = false
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  assert.equal(session.nextPhase().phase, 'failed')
  assert.equal((await session.listHistory()).find((e) => e.beatmapId === 20), undefined)
})

test('#87 topUp：只用池里已有的、没给过的严格达标候选补列表（不放宽、不动用垫底档），不向池要水', async () => {
  const { w, session } = world({ library: [1] })
  session.topUp()
  assert.deepEqual(session.list().map((c) => c.set.setId), [2, 3, 4])
  assert.equal(w.waterCalls, 0)
})

test('#87 PR-C retainMode：切了模式，别的模式的卡撤下（不向池要水）；随后 fill 补上新模式的卡；模式没变时什么都不动', async () => {
  const maniaSet = (id: number): RoamSet => set({ setId: id, title: `M${id}`, difficulties: [diff({ beatmapId: id * 10, stars: 4, md5: `md5-${id * 10}`, mode: 'mania' })] })
  const { w, session } = world({ sets: [mk(1), mk(2), maniaSet(7), maniaSet(8)] })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2])
  const before = session.list()
  session.retainMode()
  assert.equal(session.list(), before, '模式没变：列表原样')
  w.filters = { ...w.filters, mode: 'mania' }
  const calls = w.waterCalls
  session.retainMode()
  assert.deepEqual(ids(session), [])
  assert.equal(w.waterCalls, calls)
  await session.fill()
  assert.deepEqual(ids(session), [7, 8])
})

test('#199 retainMode：换了谱面来源档，这一档不收的卡撤下（预下载的目标若被撤也取消），模式没变也照撤；随后 fill 补上', async () => {
  let allowed = (id: number): boolean => id !== 0
  const { w, session } = world({ sets: [mk(1), mk(2), mk(3), mk(4)], hold: true, sourceAllows: (c) => allowed(c.set.setId) })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3])
  void session.play(10)
  await tick()
  session.onGameplayStarted({ md5: 'md5-10', beatmapId: 10, mods: [] })
  await tick()
  assert.equal(session.nextPhase().phase, 'preparing', '前提：在预下载第二张')
  allowed = (id) => id === 1 || id === 3 || id === 4 // 换成「仅本地」：库里只有 1、3、4
  session.retainMode()
  assert.deepEqual(ids(session), [1, 3])
  assert.deepEqual(w.cancels, [2], '指向被撤的卡的预下载取消')
  w.sets = [mk(1), mk(3), mk(4)] // 池按来源档给（`appRoam.ts` 的 `combineRoamSources`）
  await session.fill()
  assert.deepEqual(ids(session), [1, 3, 4])
})

test('#87 dispose 之后（设置里删全部）：在途的 ▶、跳过都不再写快照与历史，免得把刚清掉的库又写回去', async () => {
  const { w, session } = world({ hold: true })
  await session.fill()
  const playing = session.play(10)
  await tick()
  const writesBefore = (await w.snapshots.keys()).length
  session.dispose()
  for (const k of await w.snapshots.keys()) await w.snapshots.del(k)
  for (const k of await w.history.keys()) await w.history.del(k)
  w.release(1)
  await playing
  await session.skip(20)
  await tick()
  assert.ok(writesBefore > 0, '前提：dispose 之前写过快照')
  assert.deepEqual(await w.snapshots.keys(), [])
  assert.deepEqual(await w.history.keys(), [])
  assert.equal(w.presents.length, 0, 'dispose 之后在途的 ▶ 也不再开局')
})

// ---- #87 流游标：在播的卡只随结算、跳过前进 -----------------------------------------------------------------------------------
// 舞台显示 `list[0]`（`RoamStage.svelte` -> `stageCardsOf(list)`）。下面两条是 #87 跟进里复现的两条回退路径（改写之前都是红的）。
const onAir = (s: { list(): readonly { set: RoamSet }[] }): number | undefined => stageCardsOf(s.list() as never).current?.set.setId

test('#87 流游标（复现 A）：Autoplay 局也前进；回到漫游台在第 5 张，Next 依次开 1、2、3、4', async () => {
  const { session } = world({ sets: [1, 2, 3, 4, 5, 6].map((i) => mk(i)), listSize: 5 })
  await session.fill()
  assert.equal(onAir(session), 1)
  // App 的钩子：这一局是 AT（`kind: 'autoplay'`），由 `roamHookApplies` 决定接不接引擎。
  const finishAutoplayRun = async (): Promise<void> => {
    const p = session.playing()!
    if (roamHookApplies('autoplay')) session.onGameplayStarted({ md5: p.diff.md5, mods: ['AT'] })
    await tick()
    if (roamHookApplies('autoplay')) await session.onResults({ md5: p.diff.md5, mods: ['AT'] })
  }
  assert.equal(await session.play(10), 'started')
  const order: number[] = [session.playing()!.set.setId]
  await finishAutoplayRun()
  for (let i = 0; i < 3; i += 1) {
    assert.equal(await session.next(), 'started')
    order.push(session.playing()!.set.setId)
    await finishAutoplayRun()
  }
  assert.deepEqual(order, [1, 2, 3, 4])
  assert.equal(onAir(session), 5, '回到漫游台：在播的是第 5 张，不是第一张')
  assert.equal(roamHookApplies('watch'), false, '看回放不接引擎')
})

test('#87 流游标（复现 B）：补给放弃之后，本会话玩过的集合也不再补回列表；池耗尽时列表为空（空状态），不重复', async () => {
  const { session } = world({ sets: [1, 2, 3, 4].map((i) => mk(i)), status: 'exhausted' })
  await session.fill()
  const seen: number[] = []
  for (let i = 0; i < 4; i += 1) {
    const id = onAir(session)!
    seen.push(id)
    await session.play(id * 10)
    session.onGameplayStarted({ md5: `md5-${id * 10}`, mods: [] })
    await session.onResults({ md5: `md5-${id * 10}`, mods: [] })
  }
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4])
  assert.equal(onAir(session), undefined, `stage shows ${onAir(session)} after ${seen.join(',')}`)
  await session.fill()
  assert.deepEqual(ids(session), [])
})

test('#87 流游标：暂停菜单退出 / 失败后退出（abandon）不前进，卡留在台上标「试过」；之后结算对不上不再动列表', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  session.abandon()
  assert.equal(onAir(session), 1)
  assert.equal(session.playing(), null)
  assert.deepEqual([...session.triedSetIds()], [1])
  assert.deepEqual([...session.consumedSetIds()], [])
  assert.deepEqual(w.advances, [])
  // 巡航记录的「再玩一次」不经引擎（`playing` 为空）：它的结算不动游标。
  await session.onResults({ md5: 'md5-10', mods: [] })
  assert.deepEqual(ids(session), [1, 2, 3])
  // 再开一次打到结算：前进，「试过」随之去掉。
  await session.play(10)
  await session.onResults({ md5: 'md5-10', mods: [] })
  assert.equal(onAir(session), 2)
  assert.deepEqual([...session.triedSetIds()], [])
  assert.deepEqual(w.advances, [[1, 'played']])
})

test('#87 流游标：跳过与结算各前进一格（`onAdvance` 报 skipped / played，本趟「第 N 首」据此计数）；重试同一张的结算不再前进', async () => {
  const { w, session } = world()
  await session.fill()
  await session.skip(10)
  await session.play(20)
  await session.onResults({ md5: 'md5-20', mods: [] })
  await session.onResults({ md5: 'md5-20', mods: [] })
  assert.deepEqual(w.advances, [[1, 'skipped'], [2, 'played']])
  assert.equal(onAir(session), 3)
})

test('#87 D5：电台自动接过手的一局按 assisted（带手打段）/ auto 前进、写历史；本趟照样计数', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  await session.onResults({ md5: 'md5-10', mods: [], outcome: 'assisted', assist: { humanJudged: 3, total: 13, humanAccuracy: 0.5 } })
  await session.play(20)
  await session.onResults({ md5: 'md5-20', mods: [], outcome: 'auto', assist: { humanJudged: 0, total: 13, humanAccuracy: 1 } })
  assert.deepEqual(w.advances, [[1, 'assisted'], [2, 'auto']])
  assert.equal(onAir(session), 3)
  const entries = await createRoamHistory(w.history).list()
  const assisted = entries.find((e) => e.setId === 1)!
  assert.equal(assisted.outcome, 'assisted')
  assert.deepEqual(assisted.assist, { humanJudged: 3, total: 13, humanAccuracy: 0.5 })
  const auto = entries.find((e) => e.setId === 2)!
  assert.equal(auto.outcome, 'auto')
  assert.equal(auto.assist, undefined, '纯自动的一局不带手打段')
})

test('#120 结算时自动在手（endedUnderAuto）：历史里记下这一笔（巡航记录据此不列它）；人打完的不带这一项', async () => {
  const { w, session } = world()
  await session.fill()
  await session.play(10)
  await session.onResults({ md5: 'md5-10', mods: [], outcome: 'assisted', endedUnderAuto: true, assist: { humanJudged: 3, total: 13, humanAccuracy: 0.5 } })
  await session.play(20)
  await session.onResults({ md5: 'md5-20', mods: [], outcome: 'assisted', assist: { humanJudged: 9, total: 13, humanAccuracy: 0.9 } })
  await session.play(30)
  await session.onResults({ md5: 'md5-30', mods: [] })
  const entries = await createRoamHistory(w.history).list()
  assert.equal(entries.find((e) => e.setId === 1)!.endedUnderAuto, true)
  assert.equal(entries.find((e) => e.setId === 2)!.endedUnderAuto, undefined)
  assert.equal(entries.find((e) => e.setId === 3)!.endedUnderAuto, undefined)
})

test('#87 旧版快照（played / skipped / current）恢复：玩过、跳过的合进 consumed，列表里被消费过的卡撤掉，之后不再补回', async () => {
  const snapshots = memoryKv<RoamSessionSnapshot>()
  const legacy = { list: [1, 2, 3].map((i) => ({ set: mk(i), diff: mk(i).difficulties[0]!, reason: 'stars', tier: 'fresh', relaxed: false })), current: null, skippedSetIds: [4], playedSetIds: [1], downloadedSetIds: [1] }
  snapshots.map.set('current', legacy as unknown as RoamSessionSnapshot)
  const { session } = world({ snapshots, status: 'exhausted' })
  await session.restore()
  assert.deepEqual(ids(session), [2, 3])
  assert.deepEqual([...session.consumedSetIds()].sort(), [1, 4])
  await session.fill()
  assert.ok(!ids(session).includes(1) && !ids(session).includes(4))
})

test('#87 电台 listen：在播的卡整首放完 = 听过，前进一格（`onAdvance` 报 listened，历史记 listened）；有一局开在它上面时不动', async () => {
  const { w, session } = world()
  await session.fill()
  await session.listen(10)
  assert.deepEqual(w.advances, [[1, 'listened']])
  assert.equal(onAir(session), 2)
  const entries = await createRoamHistory(w.history).list()
  assert.ok(entries.some((e) => e.setId === 1 && e.outcome === 'listened'))
  await session.play(20)
  await session.listen(20)
  assert.equal(onAir(session), 2, '正要开局的那张不被电台推走')
})

test('#87 mayPrefetch：预下载窗口的预算不放行时，开局不预下载下一张（结算页 Next 时现下）', async () => {
  const { w, session } = world({ mayPrefetch: () => false })
  await session.fill()
  await session.play(10)
  w.requests.length = 0
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  assert.deepEqual(w.requests, [])
  assert.equal(session.nextPhase().phase, 'none')
})

// ---- #120：推荐跟着本会话与历史走 ------------------------------------------------------------------------------------------------

const by = (id: number, creator: string, stars = 4): RoamSet => set({ setId: id, title: `T${id}`, creator, difficulties: [diff({ beatmapId: id * 10, stars, md5: `md5-${id * 10}`, lengthSec: 100 + id })] })
/** 两位谱师各四张，星级一样（分数并列，按池里的顺序：先 A 再 B）。 */
const tasteSets = (): RoamSet[] => [1, 2, 3, 4].map((i) => by(i, 'A')).concat([5, 6, 7, 8].map((i) => by(i, 'B')))

test('#120 历史记下推荐口味要的字段：谱师、时长、键数', async () => {
  const { w, session } = world({ sets: tasteSets() })
  await session.fill()
  await session.skip(10)
  const e = (await createRoamHistory(w.history).list()).find((x) => x.setId === 1)!
  assert.equal(e.creator, 'A')
  assert.equal(e.lengthSec, 101)
  assert.equal(e.keys, 0)
})

test('#120 跳过之后：异步重读画像、按新口味重排尾部；在播的与已在缓存 / 在下的卡原位不动，其余换成没被跳过的那位谱师', async () => {
  const { w, session } = world({ sets: tasteSets(), listSize: 5, profile: 'history', keepInPlace: (id) => id === 3 })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3, 4, 5])
  const loadsBefore = w.profileLoads
  await session.skip(10)
  await tick()
  assert.ok(w.profileLoads > loadsBefore, '前进之后重读了画像')
  // 2 在播（list[0]）、3 在缓存里（钉住）：原位；其余位置换成 B 的牌（A 跳过一次，扣分）。
  assert.deepEqual(ids(session), [2, 3, 5, 6, 7])
  // 被挤出列表的 4 没被消费：之后还能回来。
  assert.equal(session.consumedSetIds().has(4), false)
})

test('#120 在下载中的卡（下载管理里有它的状态）同样钉住；没有新口味时（空画像）重排不改顺序', async () => {
  const pinned = world({ sets: tasteSets(), listSize: 5, profile: 'history' })
  await pinned.session.fill()
  pinned.w.views.set(4, { phase: 'downloading', progress: 0.3 })
  await pinned.session.skip(10)
  await tick()
  assert.deepEqual(ids(pinned.session), [2, 5, 4, 6, 7], '4 在下：留在原来的位置（第 3 张）')

  const plain = world({ sets: tasteSets(), listSize: 5 })
  await plain.session.fill()
  await plain.session.skip(10)
  await tick()
  assert.deepEqual(ids(plain.session), [2, 3, 4, 5, 6])
})

test('#120 人打完一局也重排；听过（电台放完）与纯自动的一局不重排', async () => {
  const played = world({ sets: tasteSets(), listSize: 3 })
  await played.session.fill()
  await played.session.play(10)
  const loads = played.w.profileLoads
  await played.session.onResults({ md5: 'md5-10', mods: [] })
  await tick()
  assert.ok(played.w.profileLoads > loads)

  const listened = world({ sets: tasteSets(), listSize: 3 })
  await listened.session.fill()
  const before = listened.w.profileLoads
  await listened.session.listen(10)
  await tick()
  assert.equal(listened.w.profileLoads, before)
})

test('#120 跨会话去重：历史里玩过、跳过的集合在新会话（没有快照）里排在没给过的之后；补给没放弃时根本不上', async () => {
  const history = memoryKv<import('./history.ts').RoamHistoryEntry>()
  const old = world({ sets: tasteSets(), listSize: 3, history })
  await old.session.fill()
  await old.session.skip(10)
  await old.session.play(20)
  await old.session.onResults({ md5: 'md5-20', mods: [] })

  const fresh = world({ sets: [1, 2, 3, 4, 5].map((i) => by(i, 'C')), listSize: 5, history, profile: 'history' })
  await fresh.session.fill()
  assert.deepEqual(ids(fresh.session), [3, 4, 5], '补给没放弃（full）：只用没给过的')
  const exhausted = world({ sets: [1, 2, 3, 4, 5].map((i) => by(i, 'C')), listSize: 5, history, profile: 'history', status: 'exhausted' })
  await exhausted.session.fill()
  assert.deepEqual(ids(exhausted.session).slice(0, 3), [3, 4, 5], '补给放弃了：玩过 / 跳过的垫底')
  assert.deepEqual(ids(exhausted.session).slice(3).sort(), [1, 2])
})

test('#160 S3 结算交接 `untracked`（街机局）：卡照样离开流、在播换下一张、本趟前进，但历史不写玩过、画像不重读', async () => {
  const { w, session } = world({ sets: tasteSets(), listSize: 3, profile: 'history' })
  await session.fill()
  await session.play(10)
  session.onGameplayStarted({ md5: 'md5-10', mods: ['NF'] })
  await tick()
  const loads = w.profileLoads
  await session.onResults({ md5: 'md5-10', mods: ['NF'], untracked: true })
  await tick()
  assert.equal(session.playing(), null)
  assert.ok(!ids(session).includes(1), '玩过的离开列表')
  assert.deepEqual(w.advances, [[1, 'played']], '流前进一格（本趟「第 N 首」照算）')
  assert.deepEqual((await session.listHistory()).filter((e) => e.beatmapId === 10).map((e) => e.outcome), ['recommended'], '这一张只有开局时的「推荐过」，没有玩过')
  assert.ok((await session.listHistory()).every((e) => e.outcome === 'recommended'), '历史里没有任何结局')
  assert.equal(w.profileLoads, loads, '不是口味信号，不重读画像')
  w.presents.length = 0
  assert.equal(await session.next(), 'started')
  assert.notEqual(w.presents[0]![1].beatmapId, 10, 'Next 不回到这一张')
})

// ---- #216：登录、恢复登录、来源切回在线、登录浮层刷新之后，会话重读画像、撤掉台上按旧画像挑的卡 ----

test('#216 画像的主人换了（登录）：profileOutdated 变真；reprofile 重读画像、池重新翻、撤掉不合新星级的旧卡（在播的 list[0] 不动），再从池补；快照记下新主人', async () => {
  let owner = 'offline'
  const snapshots = memoryKv<RoamSessionSnapshot>()
  const { w, session } = world({ listSize: 4, snapshots, profileOwner: () => owner })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3, 4])
  assert.equal(session.profileOutdated(), false)
  owner = 'osu:7'
  assert.equal(session.profileOutdated(), true)
  // 登录后的建议星级（自动星级）换成 5.5–6.5；池里新翻到的候选是 6★。
  w.filters = { ...w.filters, stars: [5.5, 6.5] }
  w.sets.push(mk(7, 6), mk(8, 6), mk(9, 6))
  const loads = w.profileLoads
  await session.reprofile()
  assert.equal(w.profileLoads, loads + 1, '重读了画像')
  assert.equal(w.rearms, 1, '池清掉放弃冷却、按新条件从头翻')
  assert.deepEqual(ids(session), [1, 7, 8, 9])
  assert.equal(session.profileOutdated(), false)
  await tick()
  assert.equal(snapshots.map.get('current')?.profileOwner, 'osu:7')
})

test('#216 reprofile：星级没变时，新画像里「玩过」的卡（官方 Best 里的谱面）撤下，其余旧卡留着', async () => {
  let owner = 'offline'
  let profile: RoamProfile = EMPTY_PROFILE
  const { session } = world({ listSize: 3, profileOwner: () => owner, loadProfile: async () => profile })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3])
  owner = 'osu:7'
  profile = { ...EMPTY_PROFILE, playedMd5: new Set(['md5-20']) }
  await session.reprofile()
  assert.deepEqual(ids(session), [1, 3, 4])
})

test('#216 reprofile：已经开局（在下载、在跑）的那张不动，哪怕它不合新条件', async () => {
  let owner = 'offline'
  const { w, session } = world({ listSize: 3, hold: true, profileOwner: () => owner })
  await session.fill()
  void session.play(20)
  await tick()
  assert.equal(session.playing()?.set.setId, 2)
  owner = 'osu:7'
  w.filters = { ...w.filters, stars: [5.5, 6.5] }
  w.sets.push(mk(7, 6), mk(8, 6))
  await session.reprofile()
  assert.deepEqual(ids(session), [1, 2, 7])
  assert.deepEqual(w.cancels, [], '在跑的那一局的下载不取消')
})

test('#216 快照记着主人：游客时期的快照（含旧版没有主人的）在登录后恢复出来算过期；同一位主人的快照不算', async () => {
  const snapshots = memoryKv<RoamSessionSnapshot>()
  const guest = world({ snapshots })
  await guest.session.fill()
  await tick()
  assert.equal(snapshots.map.get('current')?.profileOwner, 'offline')
  const signedIn = world({ snapshots, profileOwner: () => 'osu:7' })
  assert.equal(signedIn.session.profileOutdated(), false, '还没摆回快照：空列表不算过期')
  await signedIn.session.restore()
  assert.deepEqual(ids(signedIn.session), [1, 2, 3])
  assert.equal(signedIn.session.profileOutdated(), true)
  const legacy = { ...snapshots.map.get('current')! }
  delete (legacy as { profileOwner?: string }).profileOwner
  snapshots.map.set('current', legacy)
  const fromLegacy = world({ snapshots, profileOwner: () => 'osu:7' })
  await fromLegacy.session.restore()
  assert.equal(fromLegacy.session.profileOutdated(), true, '修复前的快照没有主人，按游客算')
  await signedIn.session.reprofile()
  await tick()
  const again = world({ snapshots, profileOwner: () => 'osu:7' })
  await again.session.restore()
  assert.equal(again.session.profileOutdated(), false)
})

test('#217 reprofile({ keepOnAir: false })：在播的 list[0] 不在响（刷新后摆回的旧快照）时它也按新画像撤换', async () => {
  let owner = 'offline'
  const { w, session } = world({ listSize: 3, profileOwner: () => owner })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3])
  owner = 'osu:7'
  w.filters = { ...w.filters, stars: [5.5, 6.5] }
  w.sets.push(mk(7, 6), mk(8, 6), mk(9, 6))
  await session.reprofile({ keepOnAir: false })
  assert.deepEqual(ids(session), [7, 8, 9])
})

// ---- #218：调谐改了，台上的接下来几张立即按新条件重排（被动预下载进缓存的不钉） ----

/** 陌生谱师的 8 张（3.1–4.5★，300 s）与常打谱师 fav 的 2 张（4★，120 s）。 */
const stranger = (id: number): RoamSet => set({ setId: id, creator: `s${id}`, title: `S${id}`, difficulties: [diff({ beatmapId: id * 10, stars: 3 + id * 0.1, lengthSec: 300, md5: `md5-${id * 10}` })] })
const favSet = (id: number): RoamSet => set({ setId: id, creator: 'Fav', title: `F${id}`, difficulties: [diff({ beatmapId: id * 10, stars: 4, lengthSec: 120, md5: `md5-${id * 10}` })] })
const tasteProfile: RoamProfile = { ...EMPTY_PROFILE, mapperFrequency: new Map([['fav', 5]]), preferredLengthSec: 120, tasteWeight: 1 }

test('#218 retune：探索度 100% 调回 0%，list[1..] 里被动预下载进缓存、在下的「换换口味」立即换成常打谱师的谱面；在播的 list[0] 不动；池重新翻', async () => {
  const cached = new Set<number>()
  const { w, session } = world({
    sets: [1, 2, 3, 4, 5, 6, 7, 8].map(stranger),
    listSize: 5,
    loadProfile: async () => tasteProfile,
    keepInPlace: (id) => cached.has(id),
    filters: filters({ stars: [3, 5], listSize: 5, exploration: 1 }),
  })
  await session.fill()
  const before = session.list()
  assert.equal(before.length, 5)
  assert.ok(before.slice(1).every((c) => c.reason === 'explore'), JSON.stringify(before.map((c) => c.reason)))
  // 预下载窗口把第 2、3 张下进了漫游缓存，第 4 张在下。
  cached.add(before[1]!.set.setId)
  cached.add(before[2]!.set.setId)
  w.views.set(before[3]!.set.setId, { phase: 'downloading', progress: 0.4 })
  // 按谱师捞到的候选落池；玩家把探索度拉回 0。
  w.sets.push(favSet(21), favSet(22))
  w.filters = { ...w.filters, exploration: 0 }
  const rearms = w.rearms
  session.retune()
  const after = session.list()
  assert.equal(after[0], before[0], '在播的那张不动')
  assert.deepEqual(after.slice(1, 3).map((c) => [c.set.setId, c.reason]), [[21, 'mapper'], [22, 'mapper']], '「下一首」是常打谱师的')
  assert.ok(after.slice(1).every((c) => c.reason !== 'explore'), JSON.stringify(after.map((c) => c.reason)))
  assert.equal(after.length, 5)
  assert.equal(w.rearms, rearms + 1, '池清掉放弃冷却、按新条件从头翻')
  await tick()
  assert.deepEqual(w.snapshots.map.get('current')?.list.map((c) => c.set.setId), after.map((c) => c.set.setId), '快照跟着写')
})

test('#218 retune：不合新条件的卡撤下、按池补满；开局的那张与开局时预下载的目标原位不动', async () => {
  const { w, session } = world({ listSize: 4, hold: true })
  await session.fill()
  assert.deepEqual(ids(session), [1, 2, 3, 4])
  void session.play(10)
  await tick()
  w.release(1)
  await tick()
  session.onGameplayStarted({ md5: 'md5-10', mods: [] })
  await tick()
  assert.equal(session.nextPhase().phase, 'preparing', '开局时预下载了 2')
  // 星级调到 5.5–6.5：台上的 3、4 不合，撤下；1（在跑）、2（预下载目标）不动。
  w.filters = { ...w.filters, stars: [5.5, 6.5] }
  w.sets.push(mk(7, 6), mk(8, 6))
  session.retune()
  assert.deepEqual(ids(session), [1, 2, 7, 8])
  assert.deepEqual(w.cancels, [], '在跑的、预下载的下载都不取消')
})

test('#218 retune 之前（只 topUp）列表已满时什么都不换：这就是缺陷本身', async () => {
  const { w, session } = world({ sets: [1, 2, 3, 4, 5, 6].map(stranger), listSize: 3, loadProfile: async () => tasteProfile, filters: filters({ stars: [3, 5], listSize: 3, exploration: 1 }) })
  await session.fill()
  const before = ids(session)
  w.sets.push(favSet(21))
  w.filters = { ...w.filters, exploration: 0 }
  session.topUp()
  assert.deepEqual(ids(session), before, 'topUp 只加不换')
  session.retune()
  assert.equal(session.list()[1]!.set.setId, 21)
})

test('#218 favoriteMappers：读此刻的画像', async () => {
  const { session } = world({ loadProfile: async () => ({ ...EMPTY_PROFILE, mapperFrequency: new Map([['fav', 5], ['b', 2], ['once', 1]]) }) })
  assert.deepEqual(session.favoriteMappers(3), [], '画像还没读')
  await session.fill()
  assert.deepEqual(session.favoriteMappers(3), ['fav', 'b'])
})
