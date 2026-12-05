// #50 D2：选歌页官方排行榜的状态机（`onlineLeaderboard.ts`）：范围、登录、谱面 id、supporter 门槛、停留 500 ms 才请求、结果对得上当前选中才落地。
import test from 'node:test'
import assert from 'node:assert/strict'
import { BOARD_DWELL_MS, boardGate, boardModsOf, createBoardController, type BoardInput, type BoardState } from './onlineLeaderboard.ts'
import type { BoardScores, OnlineResult } from './osuApi.ts'

const LIST: BoardScores = { scores: [], userScore: null, scoreCount: 0 }

function input(over: Partial<BoardInput> = {}): BoardInput {
  return { phase: 'signedIn', supporter: false, beatmapId: 75, mode: 'osu', mods: null, ...over }
}

test('boardGate：中转未启用 / 未探测 → hidden；未登录 → notLoggedIn；没有 beatmapId → beatmapUnavailable；mods 过滤要 supporter → notSupporter；其余 → fetch', () => {
  assert.deepEqual(boardGate(input({ phase: 'disabled' })), { kind: 'hidden' })
  assert.deepEqual(boardGate(input({ phase: 'unknown' })), { kind: 'hidden' })
  assert.deepEqual(boardGate(input({ phase: 'signedOut' })), { kind: 'notLoggedIn' })
  assert.deepEqual(boardGate(input({ phase: 'connecting' })), { kind: 'retrieving' })
  for (const id of [0, -1, Number.NaN, 1.5]) assert.deepEqual(boardGate(input({ beatmapId: id })), { kind: 'beatmapUnavailable' }, String(id))
  assert.deepEqual(boardGate(input({ mods: ['HD'] })), { kind: 'notSupporter' })
  assert.deepEqual(boardGate(input({ mods: [] })), { kind: 'notSupporter' })
  assert.deepEqual(boardGate(input({ mods: ['HD'], supporter: true })), { kind: 'fetch', query: { beatmapId: 75, mode: 'osu', mods: ['HD'] } })
  assert.deepEqual(boardGate(input({ mode: 'catch' })), { kind: 'fetch', query: { beatmapId: 75, mode: 'fruits', mods: null } })
  // 官方 `LeaderboardManager.cs:89-108`：未登录先于谱面检查。
  assert.deepEqual(boardGate(input({ phase: 'signedOut', beatmapId: 0 })), { kind: 'notLoggedIn' })
})

test('boardModsOf：Selected Mods 关着 → null（不带 mods）；开着 → 当前 mods（官方 `LeaderboardManager.cs:115-124`，空集由请求层换成 NM）', () => {
  assert.equal(boardModsOf(false, ['HD']), null)
  assert.deepEqual(boardModsOf(true, ['HD', 'DT']), ['HD', 'DT'])
  assert.deepEqual(boardModsOf(true, []), [])
})

function harness(fetchImpl: (q: unknown) => Promise<OnlineResult<BoardScores>>, peek: (q: unknown) => BoardScores | null = () => null) {
  const timers = new Map<number, { at: number; fn: () => void }>()
  let now = 0
  let nextId = 1
  const states: BoardState[] = []
  const fetched: unknown[] = []
  const controller = createBoardController({
    fetch: (q) => {
      fetched.push(q)
      return fetchImpl(q)
    },
    peek,
    setTimeout: (fn, ms) => {
      const id = nextId++
      timers.set(id, { at: now + ms, fn })
      return id
    },
    clearTimeout: (id) => void timers.delete(id as number),
    onState: (s) => states.push(s),
  })
  const tick = async (ms: number) => {
    now += ms
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id)
        timer.fn()
      }
    }
    await new Promise((r) => setTimeout(r, 0))
  }
  return { controller, states, fetched, tick, last: () => states.at(-1) }
}

test('控制器：选中后停留满 500 ms 才发请求；快速翻 5 张只发最后停下的那一张', async () => {
  const h = harness(async () => ({ ok: true, value: LIST }))
  for (let i = 1; i <= 5; i++) {
    h.controller.update(input({ beatmapId: i }))
    assert.deepEqual(h.last(), { kind: 'retrieving' })
    await h.tick(BOARD_DWELL_MS - 100)
  }
  assert.equal(h.fetched.length, 0)
  await h.tick(100)
  assert.deepEqual(h.fetched, [{ beatmapId: 5, mode: 'osu', mods: null }])
  assert.deepEqual(h.last(), { kind: 'list', scores: [], userScore: null, scoreCount: 0 })
})

test('控制器：结果回来时选中已经换了 → 丢掉；空榜 → empty；失败 → unavailable / beatmapUnavailable / notLoggedIn', async () => {
  let resolveFirst: (r: OnlineResult<BoardScores>) => void = () => {}
  const h = harness((q) => ((q as { beatmapId: number }).beatmapId === 1 ? new Promise((r) => (resolveFirst = r)) : Promise.resolve({ ok: true, value: LIST })))
  h.controller.update(input({ beatmapId: 1 }))
  await h.tick(BOARD_DWELL_MS)
  h.controller.update(input({ beatmapId: 2 }))
  resolveFirst({ ok: true, value: { scores: [{ id: 1 } as never], userScore: null, scoreCount: 1 } })
  await h.tick(0)
  assert.deepEqual(h.last(), { kind: 'retrieving' }, '迟到的旧结果不落地')
  await h.tick(BOARD_DWELL_MS)
  assert.equal(h.last()?.kind, 'list')

  for (const [reason, kind] of [['unavailable', 'unavailable'], ['throttled', 'unavailable'], ['notFound', 'beatmapUnavailable'], ['signedOut', 'notLoggedIn']] as const) {
    const f = harness(async () => ({ ok: false, reason }))
    f.controller.update(input())
    await f.tick(BOARD_DWELL_MS)
    assert.equal(f.last()?.kind, kind, reason)
    assert.equal(f.fetched.length, 1, `${reason}：不自动重试`)
    await f.tick(60_000)
    assert.equal(f.fetched.length, 1, `${reason}：之后也不重试`)
  }
})

test('控制器：缓存里已经有的 key 立即落地、不等 500 ms；同样的输入重复 update 不重启计时', async () => {
  const cached: BoardScores = { scores: [], userScore: null, scoreCount: 5 }
  const h = harness(async () => ({ ok: true, value: LIST }), (q) => ((q as { beatmapId: number }).beatmapId === 9 ? cached : null))
  h.controller.update(input({ beatmapId: 9 }))
  assert.deepEqual(h.last(), { kind: 'list', ...cached })
  assert.equal(h.fetched.length, 0)
  h.controller.update(input({ beatmapId: 3 }))
  await h.tick(300)
  h.controller.update(input({ beatmapId: 3 }))
  await h.tick(200)
  assert.equal(h.fetched.length, 1)
})

test('控制器：切到不需要请求的状态（未登录、本地范围 = dispose）时取消计时，不发请求', async () => {
  const h = harness(async () => ({ ok: true, value: LIST }))
  h.controller.update(input())
  await h.tick(200)
  h.controller.update(input({ phase: 'signedOut' }))
  assert.deepEqual(h.last(), { kind: 'notLoggedIn' })
  await h.tick(BOARD_DWELL_MS)
  assert.equal(h.fetched.length, 0)
  h.controller.update(input())
  await h.tick(200)
  h.controller.dispose()
  await h.tick(BOARD_DWELL_MS)
  assert.equal(h.fetched.length, 0)
})

test('onlineRecordOf：官方成绩 → 排行榜卡片用的记录（id 带 online: 前缀、谱面身份取选中难度、判定计数照搬、位置与「自己」标记）', async () => {
  const { onlineRecordOf, isOnlineRecord } = await import('./onlineLeaderboard.ts')
  const diff = { beatmapMd5: 'md5-sel', mode: 'osu' as const, title: 'T', titleUnicode: 'TU', artist: 'A', artistUnicode: 'AU', version: 'Insane' }
  const score = {
    id: 4001, userId: 7, username: 'StubPlayer', avatarUrl: 'https://a.ppy.sh/7', totalScore: 987654.4, legacyTotalScore: null, accuracy: 0.98, maxCombo: 512,
    rank: 4, mods: ['HD'], endedAt: 1_700_000_000_000, passed: true, rulesetId: 0, statistics: { Great: 5 }, maximumStatistics: { Great: 6 }, beatmap: null,
  } as const
  const r = onlineRecordOf({ ...score, mods: [...score.mods], statistics: { ...score.statistics }, maximumStatistics: { ...score.maximumStatistics } }, diff, { position: 3, own: true })
  assert.equal(r.id, 'online:4001')
  assert.equal(r.beatmapMd5, 'md5-sel')
  assert.equal(r.mode, 'osu')
  assert.equal(r.title, 'T')
  assert.equal(r.titleUnicode, 'TU')
  assert.equal(r.version, 'Insane')
  assert.equal(r.totalScore, 987654.4)
  assert.equal(r.accuracy, 0.98)
  assert.equal(r.highestCombo, 512)
  assert.equal(r.rank, 4)
  assert.deepEqual(r.mods, ['HD'])
  assert.equal(r.playedAt, 1_700_000_000_000)
  assert.deepEqual(r.statistics, { Great: 5 })
  assert.deepEqual(r.maximumStatistics, { Great: 6 })
  assert.deepEqual(r.online, { scoreId: 4001, username: 'StubPlayer', avatarUrl: 'https://a.ppy.sh/7', position: 3, own: true })
  assert.equal(isOnlineRecord(r), true)
  assert.equal(isOnlineRecord({ ...r, online: undefined }), false)
})
