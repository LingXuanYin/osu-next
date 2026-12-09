// #50 D2：osu! API 的缓存与限速层（`osuApi.ts`）。账号的已认证请求、时钟、存储全部注入，不碰真实的 osu!。
import test from 'node:test'
import assert from 'node:assert/strict'
import { BEST_TTL_MS, BOARD_TTL_MS, RATE_LIMIT_PER_MINUTE, OsuApi, createRateLimiter, type OsuApiDeps } from './osuApi.ts'
import { AccountApiError, SignedOutError } from './osuAccount.ts'
import type { KvStore } from '../storage/kvStore.ts'

function memoryStore(): KvStore<unknown> & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>()
  return {
    map,
    get: async (k) => structuredClone(map.get(k)),
    set: async (k, v) => void map.set(k, structuredClone(v)),
    del: async (k) => void map.delete(k),
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

function score(id: number, over: Record<string, unknown> = {}) {
  return {
    id,
    user_id: 7,
    ruleset_id: 0,
    passed: true,
    total_score: 1_000_000 - id,
    accuracy: 0.95,
    max_combo: 100,
    rank: 'A',
    mods: [],
    statistics: { great: 90 },
    ended_at: '2026-11-30T00:00:00Z',
    user: { id: 7, username: 'StubPlayer' },
    beatmap: { id: 75, checksum: `md5-${id}`, mode_int: 0, difficulty_rating: 5, total_length: 100, cs: 4 },
    beatmapset: { creator: 'M' },
    ...over,
  }
}

type Reply = unknown | (() => unknown)

function setup(replies: Record<string, Reply> = {}, opts: { userId?: number | null } = {}) {
  let now = 1_000_000
  const calls: string[] = []
  const store = memoryStore()
  const pending: Array<() => void> = []
  let hold = false
  let userId: number | null = opts.userId === undefined ? 7 : opts.userId
  const deps: OsuApiDeps = {
    get: async (path) => {
      calls.push(path)
      if (hold) await new Promise<void>((resolve) => pending.push(resolve))
      const key = Object.keys(replies).find((k) => path.startsWith(k))
      if (key === undefined) throw new AccountApiError(404)
      const reply = replies[key]
      const value = typeof reply === 'function' ? (reply as () => unknown)() : reply
      return value
    },
    userId: () => userId,
    now: () => now,
    store,
  }
  const api = new OsuApi(deps)
  return {
    api,
    calls,
    store,
    replies,
    advance: (ms: number) => void (now += ms),
    setUser: (id: number | null) => void (userId = id),
    hold: (on: boolean) => {
      hold = on
      if (!on) for (const r of pending.splice(0)) r()
    },
  }
}

const BEST_PATH = 'users/7/scores/best?mode=osu&limit=100'

test('Best：按模式拉一次（limit=100），24 小时内不再拉；过期后再拉', async () => {
  const t = setup({ 'users/7/scores/best': [score(1), score(2)] })
  const first = await t.api.bestScores('osu')
  assert.equal(first.ok, true)
  assert.deepEqual(first.ok && first.value.scores.map((s) => s.id), [1, 2])
  assert.deepEqual(t.calls, [BEST_PATH])
  t.advance(BEST_TTL_MS - 1)
  await t.api.bestScores('osu')
  assert.equal(t.calls.length, 1)
  t.advance(2)
  await t.api.bestScores('osu')
  assert.equal(t.calls.length, 2)
})

test('Best：存 IndexedDB（新实例读得到，不再请求）；模式之间各算各的', async () => {
  const t = setup({ 'users/7/scores/best': [score(1)] })
  await t.api.bestScores('osu')
  const again = new OsuApi({ get: async (p) => { t.calls.push(p); return [] }, userId: () => 7, now: () => 1_000_000, store: t.store })
  const res = await again.bestScores('osu')
  assert.deepEqual(res.ok && res.value.scores.map((s) => s.id), [1])
  assert.equal(t.calls.length, 1)
  await again.bestScores('mania')
  assert.deepEqual(t.calls, [BEST_PATH, 'users/7/scores/best?mode=mania&limit=100'])
})

test('Best：同一模式并发只发一次', async () => {
  const t = setup({ 'users/7/scores/best': [score(1)] })
  t.hold(true)
  const a = t.api.bestScores('osu')
  const b = t.api.bestScores('osu')
  await new Promise((r) => setTimeout(r, 0))
  t.hold(false)
  await Promise.all([a, b])
  assert.equal(t.calls.length, 1)
})

test('Best：手动刷新无视 24 小时，只刷当前用户已经缓存过的模式', async () => {
  const t = setup({ 'users/7/scores/best': [score(1)] })
  await t.api.bestScores('osu')
  await t.api.bestScores('taiko')
  t.advance(1000)
  await t.api.refresh()
  assert.deepEqual(t.calls.slice(2).sort(), ['users/7/scores/best?mode=osu&limit=100', 'users/7/scores/best?mode=taiko&limit=100'])
})

test('Best：失败不自动重试（本会话内同一模式不再自动拉），有旧缓存时退回旧缓存', async () => {
  let status = 503
  const t = setup({ 'users/7/scores/best': () => { throw new AccountApiError(status) } })
  const r1 = await t.api.bestScores('osu')
  assert.deepEqual(r1, { ok: false, reason: 'unavailable' })
  await t.api.bestScores('osu')
  assert.equal(t.calls.length, 1, '不自动重试')
  // 有旧缓存：过期后再拉失败，用旧的。
  const u = setup({ 'users/7/scores/best': [score(5)] })
  await u.api.bestScores('osu')
  u.advance(BEST_TTL_MS + 1)
  u.replies['users/7/scores/best'] = () => { throw new AccountApiError(429) }
  const stale = await u.api.bestScores('osu')
  assert.deepEqual(stale.ok && stale.value.scores.map((s) => s.id), [5])
  status = 500
})

test('Best：没登录（没有用户 id 或会话被清）→ signedOut，不请求', async () => {
  const t = setup({}, { userId: null })
  assert.deepEqual(await t.api.bestScores('osu'), { ok: false, reason: 'signedOut' })
  assert.equal(t.calls.length, 0)
  const u = setup({ 'users/7/scores/best': () => { throw new SignedOutError() } })
  assert.deepEqual(await u.api.bestScores('osu'), { ok: false, reason: 'signedOut' })
})

test('Best：换了用户不读上一个用户的缓存；clear() 清掉全部 Best / Recent 与内存缓存', async () => {
  const t = setup({ 'users/7/scores/best': [score(1)], 'users/8/scores/best': [score(2)], 'beatmaps/75/scores': { scores: [score(3)] } })
  await t.api.bestScores('osu')
  await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: null })
  t.setUser(8)
  const other = await t.api.bestScores('osu')
  assert.deepEqual(other.ok && other.value.scores.map((s) => s.id), [2])
  await t.store.set('unrelated', 1)
  await t.api.clear()
  assert.deepEqual(await t.store.keys(), ['unrelated'])
  const before = t.calls.length
  await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: null })
  assert.equal(t.calls.length, before + 1, '谱面榜的内存缓存也清了')
})

// #216：Best 条目不带嵌套 user（`SoloScoreInfo.cs:98-99` 可空）；读不出来的非空响应不能被当成空结果缓存 24 小时。
const bestNoUser = (id: number): Record<string, unknown> => {
  const raw: Record<string, unknown> = score(id)
  delete raw.user
  return raw
}

test('#216 Best：条目没有 user 照样读出来、写进缓存', async () => {
  const t = setup({ 'users/7/scores/best': [bestNoUser(1), bestNoUser(2)] })
  const res = await t.api.bestScores('osu')
  assert.deepEqual(res.ok && res.value.scores.map((s) => s.beatmap.checksum), ['md5-1', 'md5-2'])
  const again = new OsuApi({ get: async (p) => { t.calls.push(p); return [] }, userId: () => 7, now: () => 1_000_000, store: t.store })
  const cached = await again.bestScores('osu')
  assert.deepEqual(cached.ok && cached.value.scores.map((s) => s.beatmap.checksum), ['md5-1', 'md5-2'])
  assert.equal(t.calls.length, 1)
})

test('#216 Best：非空数组一条都读不出来 → unavailable，不写缓存（下一个会话照常再拉）', async () => {
  const t = setup({ 'users/7/scores/best': [{ bogus: true }, { id: 3 }] })
  assert.deepEqual(await t.api.bestScores('osu'), { ok: false, reason: 'unavailable' })
  assert.deepEqual(await t.store.keys(), [])
  const next = new OsuApi({ get: async (p) => { t.calls.push(p); return [bestNoUser(4)] }, userId: () => 7, now: () => 1_000_000, store: t.store })
  const res = await next.bestScores('osu')
  assert.deepEqual(res.ok && res.value.scores.map((s) => s.id), [4])
})

test('#216 Best：修复前写进缓存的空结果（旧版缓存）不再算数，24 小时之内也重新拉', async () => {
  const t = setup({ 'users/7/scores/best': [bestNoUser(1)] })
  await t.store.set('best:7:osu', { userId: 7, mode: 'osu', fetchedAt: 1_000_000, scores: [] })
  const res = await t.api.bestScores('osu')
  assert.deepEqual(res.ok && res.value.scores.map((s) => s.id), [1])
  assert.deepEqual(t.calls, [BEST_PATH])
})

test('#216 Best：登录浮层的「刷新」完成后通知订阅方（漫游据此重读画像）；退订后不再通知', async () => {
  const t = setup({ 'users/7/scores/best': [bestNoUser(1)] })
  await t.api.bestScores('osu')
  let heard = 0
  const off = t.api.subscribeRefreshed(() => void (heard += 1))
  await t.api.refresh()
  assert.equal(heard, 1)
  off()
  await t.api.refresh()
  assert.equal(heard, 1)
})

test('#217 Best：首次拉失败、存储里也没有这个模式时，「刷新」之后自动拉不再被本会话的失败记录拦住', async () => {
  let fail = true
  const t = setup({ 'users/7/scores/best': () => { if (fail) throw new AccountApiError(503); return [bestNoUser(1)] } })
  assert.deepEqual(await t.api.bestScores('osu'), { ok: false, reason: 'unavailable' })
  assert.deepEqual(await t.store.keys(), [], '前提：存储里没有这个模式，「刷新」不会替它重拉')
  fail = false
  await t.api.refresh()
  const res = await t.api.bestScores('osu')
  assert.deepEqual(res.ok && res.value.scores.map((s) => s.id), [1])
  assert.equal(t.calls.length, 2)
})

test('谱面榜：请求路径（type=global、mode、mods[]）；3 分钟内存缓存，key = 谱面 + 模式 + mods', async () => {
  const t = setup({ 'beatmaps/75/scores': { scores: [score(1)], score_count: 1, user_score: null } })
  const r = await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: null })
  assert.equal(r.ok, true)
  assert.deepEqual(t.calls, ['beatmaps/75/scores?type=global&mode=osu'])
  await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: null })
  assert.equal(t.calls.length, 1)
  await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: ['HD', 'DT'] })
  await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: ['DT', 'HD'] })
  await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: [] })
  await t.api.beatmapScores({ beatmapId: 75, mode: 'mania', mods: null })
  assert.deepEqual(t.calls.slice(1), [
    'beatmaps/75/scores?type=global&mode=osu&mods%5B%5D=DT&mods%5B%5D=HD',
    'beatmaps/75/scores?type=global&mode=osu&mods%5B%5D=NM',
    'beatmaps/75/scores?type=global&mode=mania',
  ])
  assert.ok(t.api.peekBeatmapScores({ beatmapId: 75, mode: 'osu', mods: null }) !== null)
  t.advance(BOARD_TTL_MS + 1)
  assert.equal(t.api.peekBeatmapScores({ beatmapId: 75, mode: 'osu', mods: null }), null)
  await t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: null })
  assert.equal(t.calls.length, 5)
})

test('谱面榜：同一个 key 在途时复用；429 / 5xx / 断网 → unavailable、不缓存失败、不自动重试；404 → notFound', async () => {
  const t = setup({ 'beatmaps/75/scores': { scores: [] } })
  t.hold(true)
  const a = t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: null })
  const b = t.api.beatmapScores({ beatmapId: 75, mode: 'osu', mods: null })
  await new Promise((r) => setTimeout(r, 0))
  t.hold(false)
  await Promise.all([a, b])
  assert.equal(t.calls.length, 1)
  for (const status of [429, 500, 502, 0]) {
    const u = setup({ 'beatmaps/9/scores': () => { throw new AccountApiError(status) } })
    assert.deepEqual(await u.api.beatmapScores({ beatmapId: 9, mode: 'osu', mods: null }), { ok: false, reason: 'unavailable' }, String(status))
    assert.equal(u.calls.length, 1, `${status}：只发一次`)
  }
  const nf = setup({})
  assert.deepEqual(await nf.api.beatmapScores({ beatmapId: 9, mode: 'osu', mods: null }), { ok: false, reason: 'notFound' })
  const bad = setup({ 'beatmaps/9/scores': { nope: true } })
  assert.deepEqual(await bad.api.beatmapScores({ beatmapId: 9, mode: 'osu', mods: null }), { ok: false, reason: 'unavailable' })
})

test('限速：同一分钟里第 61 个请求不发，给 throttled；窗口滑过去后恢复', async () => {
  const t = setup({ 'beatmaps/': { scores: [] } })
  for (let i = 1; i <= RATE_LIMIT_PER_MINUTE; i++) {
    const r = await t.api.beatmapScores({ beatmapId: i, mode: 'osu', mods: null })
    assert.equal(r.ok, true, String(i))
  }
  assert.deepEqual(await t.api.beatmapScores({ beatmapId: 999, mode: 'osu', mods: null }), { ok: false, reason: 'throttled' })
  assert.equal(t.calls.length, RATE_LIMIT_PER_MINUTE)
  // 缓存命中不占名额。
  assert.equal((await t.api.beatmapScores({ beatmapId: 1, mode: 'osu', mods: null })).ok, true)
  t.advance(60_000)
  assert.equal((await t.api.beatmapScores({ beatmapId: 999, mode: 'osu', mods: null })).ok, true)
})

test('createRateLimiter：滑动窗口', () => {
  let now = 0
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => now })
  assert.equal(limiter.tryTake(), true)
  now = 500
  assert.equal(limiter.tryTake(), true)
  assert.equal(limiter.tryTake(), false)
  now = 1000
  assert.equal(limiter.tryTake(), true, '第一个在 0 的已滑出')
  assert.equal(limiter.tryTake(), false)
})

test('#133 谱面搜索：不缓存、每次都请求；与谱面榜共用每分钟 60 次的名额；没登录 → signedOut 不请求；失败照 failureOf 归类', async () => {
  const t = setup({ 'beatmapsets/search': { beatmapsets: [], cursor: null }, 'beatmaps/': { scores: [] } })
  const path = 'beatmapsets/search?q=&s=any&sort=ranked_desc&nsfw=false'
  assert.deepEqual(await t.api.searchBeatmapsets(path), { ok: true, value: { beatmapsets: [], cursor: null } })
  assert.deepEqual(await t.api.searchBeatmapsets(path), { ok: true, value: { beatmapsets: [], cursor: null } })
  assert.deepEqual(t.calls, [path, path])
  for (let i = 1; i <= RATE_LIMIT_PER_MINUTE - 2; i++) assert.equal((await t.api.beatmapScores({ beatmapId: i, mode: 'osu', mods: null })).ok, true)
  assert.deepEqual(await t.api.searchBeatmapsets(path), { ok: false, reason: 'throttled' })
  assert.equal(t.calls.length, RATE_LIMIT_PER_MINUTE)

  const out = setup({}, { userId: null })
  assert.deepEqual(await out.api.searchBeatmapsets(path), { ok: false, reason: 'signedOut' })
  assert.deepEqual(out.calls, [])

  const down = setup({ 'beatmapsets/search': () => { throw new AccountApiError(503) } })
  assert.deepEqual(await down.api.searchBeatmapsets(path), { ok: false, reason: 'unavailable' })
  const gone = setup({ 'beatmapsets/search': () => { throw new SignedOutError() } })
  assert.deepEqual(await gone.api.searchBeatmapsets(path), { ok: false, reason: 'signedOut' })
})
