// 漫游的查询与解析：URL 形状、镜像计划、响应解析、按镜像各存一份的游标。响应夹具是手写的合成 JSON，不含真实条目。
import test from 'node:test'
import assert from 'node:assert/strict'
import type { SearchWithOutcome, SearchWithRequest } from '../mirror/mirrorClient.ts'
import type { SessionPick } from '../mirror/policy.ts'
import { AllMirrorsFailedError, MirrorError, type MirrorId, type MirrorSetting } from '../mirror/types.ts'
import { createRoamSearcher, creatorTerm, parseRoamOfficial, parseRoamSearch, planRoamSearch, roamMapperPath, roamOfficialPath, roamPageUrl, ROAM_OFFICIAL_SORTS, ROAM_SORTS } from './query.ts'
import { checkApiQuery } from '../online/osuRelayProtocol.ts'
import { filters } from './fixtures.mts'

const params = (url: string) => new URL(url).searchParams

// ---- URL ----

test('osu.direct：q 是 Meilisearch 过滤表达式（星级与时长的闭区间），带 sort、amount、offset、mode、status；上限不限时省掉上限条件', () => {
  const f = filters({ mode: 'osu', stars: [3, 5], lengthSec: [45, 360] })
  const url = roamPageUrl('osudirect', f, { rotation: 0, offset: 100 }, 50)
  const u = new URL(url)
  assert.equal(u.origin + u.pathname, 'https://osu.direct/api/v2/search')
  assert.equal(
    u.searchParams.get('q'),
    '[beatmaps.mode_int = 0 AND beatmaps.difficulty_rating >= 3 AND beatmaps.difficulty_rating <= 5 AND beatmaps.total_length >= 45 AND beatmaps.total_length <= 360]',
  )
  assert.equal(u.searchParams.get('amount'), '50')
  assert.equal(u.searchParams.get('offset'), '100')
  assert.equal(u.searchParams.get('mode'), '0')
  assert.equal(u.searchParams.get('status'), '1,2,3,4')
  assert.equal(u.searchParams.get('sort'), ROAM_SORTS[0])
  assert.ok(!url.includes('+'), '空格编码成 %20，不是 +')
  const open = params(roamPageUrl('osudirect', filters({ stars: [3, null], lengthSec: [45, null] }), { rotation: 0, offset: 0 }, 50)).get('q')!
  assert.ok(!open.includes('<='))
  assert.ok(open.includes('difficulty_rating >= 3') && open.includes('total_length >= 45'))
})

test('osu.direct：mania 加键数条件；排序随 rotation 轮换（只用确认过能排序的字段）', () => {
  const f = filters({ mode: 'mania', maniaKeys: 4 })
  const q = params(roamPageUrl('osudirect', f, { rotation: 0, offset: 0 }, 50)).get('q')!
  assert.ok(q.includes('beatmaps.mode_int = 3') && q.includes('beatmaps.cs = 4'))
  assert.ok(!params(roamPageUrl('osudirect', filters({ mode: 'mania', maniaKeys: null }), { rotation: 0, offset: 0 }, 50)).get('q')!.includes('beatmaps.cs'))
  const sorts = ROAM_SORTS.map((_, i) => params(roamPageUrl('osudirect', f, { rotation: i, offset: 0 }, 50)).get('sort'))
  assert.deepEqual(sorts, [...ROAM_SORTS])
  assert.ok(ROAM_SORTS.length >= 3 && new Set(ROAM_SORTS).size === ROAM_SORTS.length)
  assert.equal(params(roamPageUrl('osudirect', f, { rotation: ROAM_SORTS.length, offset: 0 }, 50)).get('sort'), ROAM_SORTS[0], '轮换回绕')
})

test('Mino：只有 q（空）、limit、offset、mode、重复的 status；没有 sort，没有语法没确认过的星级 / 时长条件', () => {
  const f = filters({ mode: 'taiko', category: 'ranked', stars: [3, 5] })
  const u = new URL(roamPageUrl('mino', f, { rotation: 2, offset: 150 }, 50))
  assert.equal(u.origin + u.pathname, 'https://catboy.best/api/v2/search')
  assert.deepEqual([...u.searchParams.keys()].sort(), ['limit', 'mode', 'offset', 'q', 'status', 'status'])
  assert.equal(u.searchParams.get('q'), '')
  assert.equal(u.searchParams.get('limit'), '50')
  assert.equal(u.searchParams.get('offset'), '150')
  assert.equal(u.searchParams.get('mode'), '1')
  assert.deepEqual(u.searchParams.getAll('status'), ['1', '2'])
})

test('类别 any：不带 status', () => {
  assert.equal(params(roamPageUrl('osudirect', filters({ category: 'any' }), { rotation: 0, offset: 0 }, 50)).has('status'), false)
  assert.equal(params(roamPageUrl('mino', filters({ category: 'any' }), { rotation: 0, offset: 0 }, 50)).has('status'), false)
})

test('包含 tag 只有一个时当全文关键字（两家都带）；多个时不发（全文大概是「且」，会把「至少一个」搜窄），交给客户端判', () => {
  const one = filters({ includeTags: ['stream'] })
  assert.equal(params(roamPageUrl('mino', one, { rotation: 0, offset: 0 }, 50)).get('q'), 'stream')
  assert.ok(params(roamPageUrl('osudirect', one, { rotation: 0, offset: 0 }, 50)).get('q')!.endsWith('] stream'))
  const two = filters({ includeTags: ['stream', 'jump'] })
  assert.equal(params(roamPageUrl('mino', two, { rotation: 0, offset: 0 }, 50)).get('q'), '')
  assert.ok(params(roamPageUrl('osudirect', two, { rotation: 0, offset: 0 }, 50)).get('q')!.endsWith(']'))
})

// ---- 镜像计划 ----

const pickOf = (m: 'mino' | 'osudirect'): SessionPick => ({ current: () => m, succeeded: () => {} })

test('镜像计划：自动 = [首选, 另一家]，永远没有 SayoBot；锁定只试锁定的那一家', () => {
  assert.deepEqual(planRoamSearch('auto', pickOf('mino')), ['mino', 'osudirect'])
  assert.deepEqual(planRoamSearch('auto', pickOf('osudirect')), ['osudirect', 'mino'])
  assert.deepEqual(planRoamSearch('mino', pickOf('osudirect')), ['mino'])
  assert.deepEqual(planRoamSearch('osudirect', pickOf('mino')), ['osudirect'])
})

// ---- 解析 ----

const rawSet = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 500,
  title: 'T',
  title_unicode: 'TU',
  artist: 'A',
  artist_unicode: 'AU',
  creator: 'Mapper',
  ranked: 1,
  video: true,
  tags: 'stream_practice  jump Tech',
  ranked_date: '2020-05-01T00:00:00Z',
  submitted_date: '2019-01-01T00:00:00Z',
  covers: { card: 'https://assets.ppy.sh/beatmaps/500/covers/card.jpg' },
  preview_url: 'https://b.ppy.sh/preview/500.mp3',
  beatmaps: [
    { id: 9001, mode_int: 3, version: '4K Hard', difficulty_rating: 3.4, total_length: 150, bpm: 170, cs: 4, count_circles: 300, count_sliders: 100, checksum: 'abc123' },
    { id: 9002, mode_int: 0, version: 'Insane', difficulty_rating: 5.1, total_length: 151, bpm: 171.5, cs: 4, count_circles: 200, count_sliders: 50, checksum: 'def456' },
  ],
  ...over,
})

test('解析（Mino 与 osu.direct 同形）：集合与难度字段；年份取 ranked_date ?? submitted_date；tag 按空白切开且下划线当空白；mania 键数 round(cs)，其余 0', () => {
  for (const mirror of ['mino', 'osudirect'] as const) {
    const [s] = parseRoamSearch(mirror, [rawSet()])
    assert.ok(s)
    assert.equal(s.setId, 500)
    assert.equal(s.titleUnicode, 'TU')
    assert.equal(s.creator, 'Mapper')
    assert.equal(s.status, 'ranked')
    assert.equal(s.year, 2020)
    assert.deepEqual(s.tags, ['stream', 'practice', 'jump', 'Tech'])
    assert.equal(s.hasVideo, true)
    assert.equal(s.coverUrl, 'https://assets.ppy.sh/beatmaps/500/covers/card.jpg')
    assert.deepEqual(s.difficulties[0], { beatmapId: 9001, mode: 'mania', version: '4K Hard', stars: 3.4, lengthSec: 150, bpm: 170, keys: 4, circles: 300, sliders: 100, md5: 'abc123' })
    assert.equal(s.difficulties[1]!.mode, 'osu')
    assert.equal(s.difficulties[1]!.keys, 0)
    assert.equal(s.difficulties[1]!.bpm, 171.5)
  }
})

test('#87 PR-C 解析：难度上的 cs / ar / accuracy / drain 读成可选的 CS / AR / OD / HP；缺的不写、不编；mania 的 cs 是键数，不当 CS', () => {
  const [s] = parseRoamSearch('mino', [
    rawSet({
      beatmaps: [
        { id: 1, mode_int: 0, cs: 4.2, ar: 9.3, accuracy: 8.5, drain: 6 },
        { id: 2, mode_int: 0, cs: 4, ar: null, accuracy: 'x', drain: -1 },
        { id: 3, mode_int: 3, cs: 4, accuracy: 8, drain: 7.5 },
      ],
    }),
  ])
  const [full, partial, mania] = s!.difficulties
  assert.deepEqual([full!.cs, full!.ar, full!.od, full!.hp], [4.2, 9.3, 8.5, 6])
  assert.equal(partial!.cs, 4)
  assert.ok(!('ar' in partial!) && !('od' in partial!) && !('hp' in partial!), '缺的、坏的、负的都不写这一项')
  assert.ok(!('cs' in mania!), 'mania 的 cs 是键数')
  assert.equal(mania!.keys, 4)
  assert.deepEqual([mania!.od, mania!.hp], [8, 7.5])
})

test('解析：没有 ranked_date 用 submitted_date；都没有或不是日期 -> year null；cs 小数四舍五入（上游 Math.Round）', () => {
  assert.equal(parseRoamSearch('mino', [rawSet({ ranked_date: null })])[0]!.year, 2019)
  assert.equal(parseRoamSearch('mino', [rawSet({ ranked_date: null, submitted_date: undefined })])[0]!.year, null)
  assert.equal(parseRoamSearch('mino', [rawSet({ ranked_date: 'garbage', submitted_date: 'x' })])[0]!.year, null)
  const m = rawSet({ beatmaps: [{ id: 1, mode_int: 3, cs: 6.6 }] })
  assert.equal(parseRoamSearch('mino', [m])[0]!.difficulties[0]!.keys, 7)
})

test('解析：缺字段给安全缺省；没有在线号的难度和集合丢掉；非官方域名的封面回退到按 id 拼的官方地址；video 不是布尔 -> null', () => {
  const sets = parseRoamSearch('osudirect', [
    rawSet({ id: 'x' }),
    rawSet({
      id: 7,
      covers: { card: 'https://evil.example/a.jpg' },
      video: undefined,
      beatmaps: [{ id: 0, mode_int: 0 }, { mode_int: 0 }, { id: 5, mode_int: 0 }, { id: 6, mode_int: 9 }, 'junk'],
    }),
  ])
  assert.equal(sets.length, 1)
  const s = sets[0]!
  assert.equal(s.coverUrl, 'https://assets.ppy.sh/beatmaps/7/covers/card.jpg')
  assert.equal(s.hasVideo, null)
  assert.deepEqual(s.difficulties.map((d) => d.beatmapId), [5])
  assert.deepEqual([s.difficulties[0]!.stars, s.difficulties[0]!.lengthSec, s.difficulties[0]!.md5, s.difficulties[0]!.circles], [0, 0, '', 0])
})

test('解析：响应不是数组抛 MirrorError(parse)；SayoBot 的搜索没有难度，漫游不用它，也抛', () => {
  assert.throws(() => parseRoamSearch('mino', { error: 1 }), (e: unknown) => e instanceof MirrorError && e.kind === 'parse' && e.mirror === 'mino')
  assert.throws(() => parseRoamSearch('sayobot', []), (e: unknown) => e instanceof MirrorError && e.kind === 'parse')
})

// ---- 搜索器：游标按镜像各存一份 ----

/** 假的 searchWith：按计划依次试，`failing` 里的镜像抛网络错误；记录每次对 urlOf 的调用。 */
function fakeClient(failing: ReadonlySet<string> = new Set(), total = 1e9) {
  const urls: string[] = []
  const remembered: boolean[] = []
  const searchWith = async <T,>(request: SearchWithRequest<T>): Promise<SearchWithOutcome<T>> => {
    remembered.push(request.rememberPreferred)
    const failures: MirrorError[] = []
    for (const mirror of request.mirrors({ current: () => 'mino', succeeded: () => {} })) {
      const url = request.urlOf(mirror)
      urls.push(`${mirror} ${new URL(url).searchParams.get('offset')} ${new URL(url).searchParams.get('sort') ?? '-'}`)
      if (failing.has(mirror)) {
        failures.push(new MirrorError(mirror, 'network', 'down'))
        continue
      }
      // `total`：这个查询一共命中多少集合；偏移越过它就是空页（服务端过滤很窄时，随机起点会落在命中数之外）。
      const offset = Number(new URL(url).searchParams.get('offset'))
      const body = Array.from({ length: Math.max(0, Math.min(50, total - offset)) }, (_, i) => rawSet({ id: offset + i + 1 }))
      return { result: request.parse(mirror, body), mirror, failures }
    }
    throw new AllMirrorsFailedError(failures)
  }
  return { searchWith, urls, remembered }
}

const searcherOf = (client: ReturnType<typeof fakeClient>, over: Partial<Parameters<typeof createRoamSearcher>[0]> = {}) =>
  createRoamSearcher({ searchWith: client.searchWith, filters: () => filters(), setting: () => 'auto', random: () => 0.5, pageSize: 50, ...over })

test('搜索器：起点偏移在前 8 页里随机（random 0.5 -> 第 4 页 = 200），之后每成功一页推进一页', async () => {
  const client = fakeClient()
  const s = searcherOf(client)
  await s.search(0)
  await s.search(0)
  await s.search(0)
  assert.deepEqual(client.urls, ['mino 200 -', 'mino 250 -', 'mino 300 -'])
})

test('搜索器：回退时第二家用自己的起点与排序，不吃第一家的偏移；第一家的游标不推进；换回来仍从它自己的位置继续', async () => {
  const down = new Set<MirrorId>(['mino'])
  const client = fakeClient(down)
  let r = 0
  const s = searcherOf(client, { random: () => [0.5, 0.0, 0.25][r++ % 3]! })
  const first = await s.search(1)
  assert.equal(first.mirror, 'osudirect')
  // mino 先抽到起点 4 页（200），失败；osu.direct 抽到起点 0 页，带 rotation 1 的排序
  assert.deepEqual(client.urls, ['mino 200 -', `osudirect 0 ${ROAM_SORTS[1]}`])
  down.clear()
  client.urls.length = 0
  await s.search(1)
  assert.deepEqual(client.urls, ['mino 200 -'], 'mino 没成功过，游标还停在起点')
  await s.search(1)
  assert.deepEqual(client.urls, ['mino 200 -', 'mino 250 -'])
})

test('搜索器：rotation 变了，所有镜像的偏移与排序一起重置（重新抽起点）', async () => {
  const client = fakeClient(new Set<MirrorId>(['mino']))
  let r = 0
  const s = searcherOf(client, { random: () => [0.0, 0.0, 0.5, 0.5][r++ % 4]! })
  await s.search(0)
  await s.search(0)
  await s.search(1)
  assert.deepEqual(client.urls, ['mino 0 -', `osudirect 0 ${ROAM_SORTS[0]}`, 'mino 0 -', `osudirect 50 ${ROAM_SORTS[0]}`, 'mino 200 -', `osudirect 200 ${ROAM_SORTS[1]}`])
})

test('搜索器：过滤条件变了也重置游标（偏移是跟查询绑定的）', async () => {
  const client = fakeClient()
  let current = filters({ stars: [3, 5] })
  const s = searcherOf(client, { filters: () => current })
  await s.search(0)
  await s.search(0)
  current = filters({ stars: [6, 7] })
  await s.search(0)
  assert.deepEqual(client.urls, ['mino 200 -', 'mino 250 -', 'mino 200 -'])
})

test('搜索器：自动时成功的镜像成为会话首选，用户锁定了镜像时不记；两家都失败把 AllMirrorsFailedError 抛出去', async () => {
  const client = fakeClient()
  await searcherOf(client).search(0)
  await searcherOf(client, { setting: () => 'osudirect' }).search(0)
  assert.deepEqual(client.remembered, [true, false])
  assert.deepEqual(client.urls[1]!.split(' ')[0], 'osudirect')
  await assert.rejects(searcherOf(fakeClient(new Set<MirrorId>(['mino', 'osudirect']))).search(0), (e: unknown) => e instanceof AllMirrorsFailedError)
})

test('搜索器：随机起点落在命中数之外（首页是空的）就回到 0 重来一次，不把一次落空算成「没有新东西」', async () => {
  const client = fakeClient(new Set(), 20) // 只命中 20 个集合；random 0.5 -> 起点 200，越界
  const s = searcherOf(client)
  const first = await s.search(0)
  assert.equal(first.sets.length, 20)
  assert.deepEqual(client.urls, ['mino 200 -', 'mino 0 -'])
  const second = await s.search(0)
  assert.deepEqual(client.urls.at(-1), 'mino 50 -', '重来之后起点就是 0，接着往后翻')
  assert.equal(second.sets.length, 0, '翻过命中数才是真的空页')
})

test('搜索器：起点本来就是 0 的空页不重试（真的没有结果）', async () => {
  const client = fakeClient(new Set(), 0)
  const s = searcherOf(client, { random: () => 0 })
  assert.equal((await s.search(0)).sets.length, 0)
  assert.deepEqual(client.urls, ['mino 0 -'])
})

test('镜像锁成 SayoBot（它的搜索没有难度，漫游不用）：回落成自动的计划，只含 Mino 与 osu.direct；搜索器走得通并像自动一样记首选', async () => {
  assert.deepEqual(planRoamSearch('sayobot' as MirrorSetting, pickOf('mino')), ['mino', 'osudirect'])
  assert.deepEqual(planRoamSearch('sayobot' as MirrorSetting, pickOf('osudirect')), ['osudirect', 'mino'])
  const client = fakeClient()
  const out = await searcherOf(client, { setting: () => 'sayobot' as MirrorSetting }).search(0)
  assert.equal(out.mirror, 'mino')
  assert.equal(out.sets.length, 50, '响应能解析（没有走到 parseRoamSearch 的 sayobot 分支）')
  assert.deepEqual(client.remembered, [true])
})

// ---- #133：已登录时漫游从官方 `beatmapsets/search` 拿候选 ----

const officialParams = (path: string): URLSearchParams => new URLSearchParams(path.split('?')[1] ?? '')

test('#133 漫游的镜像计划：自动且已登录先官方（失败再 Mino / osu.direct，不含 SayoBot）；锁定官方只试官方；锁定镜像不受登录影响', () => {
  assert.deepEqual(planRoamSearch('auto', pickOf('mino'), true), ['official', 'mino', 'osudirect'])
  assert.deepEqual(planRoamSearch('auto', pickOf('osudirect'), false), ['osudirect', 'mino'])
  assert.deepEqual(planRoamSearch('official', pickOf('mino'), true), ['official'])
  assert.deepEqual(planRoamSearch('official', pickOf('mino'), false), ['official'])
  assert.deepEqual(planRoamSearch('osudirect', pickOf('mino'), true), ['osudirect'])
})

test('#133 官方查询：星级、时长、键数写进 q（官方客户端过滤语法 `stars>= length<= keys=`，时长单位秒），模式 m、分类 s、轮换排序；过得了中转白名单', () => {
  const f = filters({ mode: 'mania', maniaKeys: 7, stars: [3.25, 5], lengthSec: [45, 360], category: 'loved' })
  const path = roamOfficialPath(f, 0, null)
  const p = officialParams(path)
  assert.ok(path.startsWith('beatmapsets/search?'))
  assert.equal(p.get('q'), 'stars>=3.25 stars<=5 length>=45 length<=360 keys=7')
  assert.equal(p.get('m'), '3')
  assert.equal(p.get('s'), 'loved')
  assert.equal(p.get('sort'), ROAM_OFFICIAL_SORTS[0])
  assert.equal(p.get('nsfw'), 'false')
  assert.equal(checkApiQuery('beatmapsets/search', p).kind, 'ok')
  // 上限不限时省掉上限条件；非 mania 不带键数；单个包含 tag 接在后面当关键字
  const open = officialParams(roamOfficialPath(filters({ mode: 'osu', stars: [2, null], lengthSec: [0, null], includeTags: ['stream'] }), 0, null)).get('q')
  assert.equal(open, 'stars>=2 stream', '下限为 0 的条件不写')
  // 排序轮换（回绕），都是官方 `SortCriteria` 的合法值
  const sorts = ROAM_OFFICIAL_SORTS.map((_, i) => officialParams(roamOfficialPath(f, i, null)).get('sort'))
  assert.deepEqual(sorts, [...ROAM_OFFICIAL_SORTS])
  assert.equal(officialParams(roamOfficialPath(f, ROAM_OFFICIAL_SORTS.length, null)).get('sort'), ROAM_OFFICIAL_SORTS[0])
  for (const sort of ROAM_OFFICIAL_SORTS) assert.equal(checkApiQuery('beatmapsets/search', new URLSearchParams({ sort })).kind, 'ok', sort)
  // 游标照发
  const next = officialParams(roamOfficialPath(f, 0, { ranked_date: '1700000000000', id: '9' }))
  assert.equal(next.get('cursor[ranked_date]'), '1700000000000')
  assert.equal(next.get('cursor[id]'), '9')
})

test('#133 官方响应 → 漫游集合（同一套难度字段）与游标；没有 beatmapsets 抛 MirrorError(official, parse)', () => {
  const page = parseRoamOfficial({ beatmapsets: [rawSet({ id: 31, ranked: undefined, status: 'loved', preview_url: '//b.ppy.sh/preview/31.mp3' })], cursor: { id: 31 }, total: 1 })
  assert.equal(page.items.length, 1)
  assert.equal(page.items[0]!.setId, 31)
  assert.equal(page.items[0]!.status, 'loved')
  assert.equal(page.items[0]!.previewUrl, 'https://b.ppy.sh/preview/31.mp3')
  assert.equal(page.items[0]!.difficulties[0]!.keys, 4)
  assert.deepEqual(page.cursor, { id: '31' })
  assert.throws(() => parseRoamOfficial([]), (e: unknown) => e instanceof MirrorError && e.mirror === 'official' && e.kind === 'parse')
})

/** 假的 searchWith（官方版）：`official` 按游标翻页，一共 `officialPages` 页、每页 2 个；`failing` 里的源抛网络错误。 */
function fakeOfficialClient(officialPages: number, failing: ReadonlySet<string> = new Set()) {
  const log: string[] = []
  const searchWith = async <T,>(request: SearchWithRequest<T>): Promise<SearchWithOutcome<T>> => {
    const failures: MirrorError[] = []
    for (const source of request.mirrors({ current: () => 'mino', succeeded: () => {} })) {
      const url = request.urlOf(source)
      if (source === 'official') {
        const p = officialParams(url)
        const page = Number(p.get('cursor[page]') ?? 0)
        log.push(`official ${page} ${p.get('sort')}`)
        if (failing.has(source)) {
          failures.push(new MirrorError(source, 'http', 'down'))
          continue
        }
        const body = { beatmapsets: [rawSet({ id: 1000 + page * 2 }), rawSet({ id: 1001 + page * 2 })], cursor: page + 1 < officialPages ? { page: page + 1 } : null }
        return { result: request.parse(source, body), mirror: source, failures }
      }
      log.push(`${source} ${new URL(url).searchParams.get('offset')}`)
      return { result: request.parse(source, [rawSet({ id: 1 })]), mirror: source, failures }
    }
    throw new AllMirrorsFailedError(failures)
  }
  return { searchWith, log }
}

test('#133 搜索器（已登录自动）：从官方拿候选，按游标翻页；官方说没有下一页后，同一轮不再请求、给空页（池子据此换下一轮排序）', async () => {
  const client = fakeOfficialClient(2)
  const s = createRoamSearcher({ searchWith: client.searchWith, filters: () => filters(), setting: () => 'auto', signedIn: () => true, random: () => 0.5, pageSize: 50 })
  const a = await s.search(0)
  assert.equal(a.mirror, 'official')
  assert.deepEqual(a.sets.map((x) => x.setId), [1000, 1001])
  const b = await s.search(0)
  assert.deepEqual(b.sets.map((x) => x.setId), [1002, 1003])
  const c = await s.search(0)
  assert.deepEqual(c, { sets: [], mirror: 'official' })
  // 换一轮：游标清零、换排序
  await s.search(1)
  assert.deepEqual(client.log, [`official 0 ${ROAM_OFFICIAL_SORTS[0]}`, `official 1 ${ROAM_OFFICIAL_SORTS[0]}`, `official 0 ${ROAM_OFFICIAL_SORTS[1]}`])
})

test('#133 搜索器：官方失败回退镜像（镜像用自己的偏移游标）；未登录不发官方请求；锁定官方未登录也只试官方（不偷偷走镜像）', async () => {
  const down = fakeOfficialClient(5, new Set(['official']))
  const s = createRoamSearcher({ searchWith: down.searchWith, filters: () => filters(), setting: () => 'auto', signedIn: () => true, random: () => 0, pageSize: 50 })
  assert.equal((await s.search(0)).mirror, 'mino')
  assert.deepEqual(down.log, [`official 0 ${ROAM_OFFICIAL_SORTS[0]}`, 'mino 0'])

  const out = fakeOfficialClient(5)
  await createRoamSearcher({ searchWith: out.searchWith, filters: () => filters(), setting: () => 'auto', signedIn: () => false, random: () => 0, pageSize: 50 }).search(0)
  assert.deepEqual(out.log, ['mino 0'])

  const locked = fakeOfficialClient(5, new Set(['official']))
  await assert.rejects(createRoamSearcher({ searchWith: locked.searchWith, filters: () => filters(), setting: () => 'official', signedIn: () => false, random: () => 0, pageSize: 50 }).search(0), (e: unknown) => e instanceof AllMirrorsFailedError)
  assert.deepEqual(locked.log, [`official 0 ${ROAM_OFFICIAL_SORTS[0]}`])
})

// ---- #218 按谱师捞候选 ----

test('#218 谱师条件：照官方客户端语法写成 creator="<名字>"，放在 q 的最前面（截断也不丢），其余条件同常规页；过得了中转白名单；带引号、控制字符、空名字不搜', () => {
  assert.equal(creatorTerm('fav mapper'), 'creator="fav mapper"')
  assert.equal(creatorTerm('  a  '), 'creator="a"')
  assert.equal(creatorTerm('bad"name'), null)
  assert.equal(creatorTerm(`x${String.fromCharCode(7)}`), null)
  assert.equal(creatorTerm(' '), null)
  const f = filters({ mode: 'osu', stars: [4.15, 5.05], lengthSec: [0, null] })
  const p = officialParams(roamMapperPath(f, 'fav mapper', null)!)
  assert.equal(p.get('q'), 'creator="fav mapper" stars>=4.15 stars<=5.05')
  assert.equal(p.get('sort'), ROAM_OFFICIAL_SORTS[0])
  assert.equal(checkApiQuery('beatmapsets/search', p).kind, 'ok')
  assert.equal(officialParams(roamMapperPath(f, 'fav', { page: '1' })!).get('cursor[page]'), '1')
  assert.equal(roamMapperPath(f, 'bad"name', null), null)
})

/** 假的 searchWith（谱师版）：记 `<源> <q>`；`creator=` 的查询交给 `mapperPage`，常规官方页每页 2 个新集合；`failMapper` 时谱师查询抛错。 */
function fakeMapperClient(mapperPage: (q: string, cursor: string | null) => { ids: number[]; next: boolean } | 'fail') {
  const log: string[] = []
  let generic = 5000
  const searchWith = async <T,>(request: SearchWithRequest<T>): Promise<SearchWithOutcome<T>> => {
    const failures: MirrorError[] = []
    for (const source of request.mirrors({ current: () => 'mino', succeeded: () => {} })) {
      const url = request.urlOf(source)
      if (source !== 'official') {
        log.push(`${source}`)
        return { result: request.parse(source, [rawSet({ id: generic++ })]), mirror: source, failures }
      }
      const p = officialParams(url)
      const q = p.get('q') ?? ''
      log.push(`official ${q}${p.has('cursor[page]') ? ` @${p.get('cursor[page]')}` : ''}`)
      if (q.startsWith('creator=')) {
        const out = mapperPage(q, p.get('cursor[page]'))
        if (out === 'fail') {
          failures.push(new MirrorError(source, 'http', 'down'))
          continue
        }
        const body = { beatmapsets: out.ids.map((id) => rawSet({ id })), cursor: out.next ? { page: String(Number(p.get('cursor[page]') ?? 0) + 1) } : null }
        return { result: request.parse(source, body), mirror: source, failures }
      }
      const body = { beatmapsets: [rawSet({ id: generic++ }), rawSet({ id: generic++ })], cursor: { page: '9' } }
      return { result: request.parse(source, body), mirror: source, failures }
    }
    throw new AllMirrorsFailedError(failures)
  }
  return { searchWith, log }
}

const mapperSearcher = (client: ReturnType<typeof fakeMapperClient>, over: Partial<Parameters<typeof createRoamSearcher>[0]> = {}) =>
  createRoamSearcher({
    searchWith: client.searchWith,
    filters: () => filters({ stars: [4, 5], lengthSec: [0, null], exploration: 0 }),
    setting: () => 'auto',
    signedIn: () => true,
    favoriteMappers: () => ['alpha', 'bravo', 'charlie', 'delta'],
    random: () => 0,
    pageSize: 50,
    ...over,
  })

test('#218 搜索器：已登录、探索度低时谱师页与常规页交替，第一页先给谱师页；在前 3 位之间轮流、不连着搜同一位；每位最多 2 页', async () => {
  const client = fakeMapperClient((q) => ({ ids: [q.length * 100 + (q.includes('alpha') ? 1 : q.includes('bravo') ? 2 : 3)], next: true }))
  const s = mapperSearcher(client)
  const mirrors: string[] = []
  for (let i = 0; i < 14; i++) mirrors.push((await s.search(0)).mirror)
  assert.ok(mirrors.every((m) => m === 'official'))
  const mapperOf = (line: string): string | null => /creator="([^"]+)"/.exec(line)?.[1] ?? null
  const seq = client.log.map(mapperOf)
  assert.deepEqual(seq, ['alpha', null, 'bravo', null, 'charlie', null, 'alpha', null, 'bravo', null, 'charlie', null, null, null], '轮流、交替；第 4 位不搜；每位 2 页之后只剩常规页')
  assert.ok(client.log[6]!.endsWith('@1'), '同一位的第 2 页带着游标')
  assert.equal(client.log.length, 14, '一次调用一个请求：没有多发')
})

test('#218 搜索器：谱师页落空或失败，同一次调用回到常规页（池不会当成挖空了）；这一位不再搜；中止照样抛出', async () => {
  const errors: unknown[] = []
  const original = console.error
  console.error = (...args: unknown[]) => void errors.push(args)
  try {
    const client = fakeMapperClient((q) => (q.includes('alpha') ? { ids: [], next: false } : q.includes('bravo') ? 'fail' : { ids: [77], next: false }))
    const s = mapperSearcher(client, { favoriteMappers: () => ['alpha', 'bravo', 'charlie'] })
    const drain = (): string[] => client.log.splice(0).map((line) => line.replace(/ @\d+$/, ''))
    const a = await s.search(0)
    assert.equal(a.sets.length, 2, 'alpha 空页：同一次调用拿到常规页')
    assert.deepEqual(drain(), ['official creator="alpha" stars>=4 stars<=5', 'official stars>=4 stars<=5'])
    await s.search(0) // 常规页
    client.log.length = 0
    const c = await s.search(0)
    assert.equal(c.sets.length, 2, 'bravo 失败：回到常规页（官方常规页照常）')
    assert.deepEqual(drain(), ['official creator="bravo" stars>=4 stars<=5', 'official stars>=4 stars<=5'])
    assert.equal(errors.length, 1, '失败带上下文报出来')
    await s.search(0)
    client.log.length = 0
    assert.deepEqual((await s.search(0)).sets.map((x) => x.setId), [77], 'charlie')
    await s.search(0)
    client.log.length = 0
    await s.search(0)
    assert.deepEqual(drain(), ['official stars>=4 stars<=5'], '三位都搜完了：只剩常规页，不再回头搜 alpha、bravo')
  } finally {
    console.error = original
  }
  const aborted = new AbortController()
  const hang = createRoamSearcher({
    searchWith: async () => {
      aborted.abort()
      throw new DOMException('Aborted', 'AbortError')
    },
    filters: () => filters({ exploration: 0 }),
    setting: () => 'auto',
    signedIn: () => true,
    favoriteMappers: () => ['alpha'],
    random: () => 0,
  })
  await assert.rejects(hang.search(0, aborted.signal), (e: unknown) => e instanceof DOMException && e.name === 'AbortError')
})

test('#218 搜索器：没登录、锁定了镜像、有包含 tag、探索度 > 0.6、来源仅本地、画像里没有常打谱师时都不搜谱师页', async () => {
  const cases: [string, Partial<Parameters<typeof createRoamSearcher>[0]>][] = [
    ['signed out', { signedIn: () => false }],
    ['locked mirror', { setting: () => 'osudirect' }],
    ['include tags', { filters: () => filters({ includeTags: ['stream'], exploration: 0 }) }],
    ['high exploration', { filters: () => filters({ exploration: 0.65 }) }],
    ['local source', { filters: () => filters({ exploration: 0, source: 'local' }) }],
    ['no mappers', { favoriteMappers: () => [] }],
  ]
  for (const [name, over] of cases) {
    const client = fakeMapperClient(() => ({ ids: [1], next: false }))
    const s = mapperSearcher(client, over)
    await s.search(0)
    await s.search(0)
    assert.ok(client.log.every((line) => !line.includes('creator=')), `${name}: ${client.log.join(' | ')}`)
  }
  const edge = fakeMapperClient(() => ({ ids: [1], next: false }))
  await mapperSearcher(edge, { filters: () => filters({ exploration: 0.6 }) }).search(0)
  assert.ok(edge.log[0]!.includes('creator="alpha"'), '探索度 0.6 还算中低')
})
