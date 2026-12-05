// #133 官方谱面搜索：请求路径怎么拼（照 `SearchBeatmapSetsRequest.cs`）、响应怎么翻成卡片与游标（照 `SearchBeatmapSetsResponse.cs` / `APIBeatmapSet.cs`）。
// 夹具是手写的合成 JSON（名字全是编的），字段名照 MIT 客户端树。中转的白名单校验（`checkApiQuery`）在这里也跑一遍：拼出来的路径必须过得了中转。
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkApiQuery } from '../online/osuRelayProtocol.ts'
import { listingSearchPath, officialFailure, officialSearchPath, officialSortFor, parseOfficialCursor, parseOfficialListing } from './officialSearch.ts'
import { MirrorError, type ListingQuery } from './types.ts'

const query = (over: Partial<ListingQuery> = {}): ListingQuery => ({ text: '', ruleset: 'any', category: 'leaderboard', offset: 0, limit: 30, ...over })

const split = (path: string): { route: string; params: URLSearchParams } => {
  const [route, search = ''] = path.split('?') as [string, string?]
  return { route, params: new URLSearchParams(search) }
}

/** 拼出来的路径要过得了中转的白名单（中转收到的是同一串）。 */
function assertRelayAccepts(path: string): void {
  const { route, params } = split(path)
  assert.equal(checkApiQuery(route, params).kind, 'ok', path)
}

test('缺省排序照官方 `BeatmapListingSortTabControl.Reset`：有关键字 relevance，否则 Pending / WIP / Graveyard 用 updated，其余 ranked，都是降序', () => {
  assert.equal(officialSortFor('leaderboard', false), 'ranked_desc')
  assert.equal(officialSortFor('any', false), 'ranked_desc')
  assert.equal(officialSortFor('loved', false), 'ranked_desc')
  assert.equal(officialSortFor('pending', false), 'updated_desc')
  assert.equal(officialSortFor('wip', false), 'updated_desc')
  assert.equal(officialSortFor('graveyard', false), 'updated_desc')
  assert.equal(officialSortFor('ranked', true), 'relevance_desc')
})

test('列表的查询 → beatmapsets/search：q 总带（空文本框是 q=）、m 只在选了模式时带、s 是官方分类名、sort、nsfw=false；第一页没有游标', () => {
  const path = listingSearchPath(query({ text: 'Synthetic Words', ruleset: 'mania', category: 'qualified' }))
  const { route, params } = split(path)
  assert.equal(route, 'beatmapsets/search')
  assert.deepEqual([...params.entries()], [
    ['q', 'Synthetic Words'],
    ['m', '3'],
    ['s', 'qualified'],
    ['sort', 'relevance_desc'],
    ['nsfw', 'false'],
  ])
  assertRelayAccepts(path)
  const any = split(listingSearchPath(query()))
  assert.equal(any.params.get('q'), '')
  assert.equal(any.params.has('m'), false)
  assert.equal(any.params.get('s'), 'leaderboard')
  assert.equal(any.params.get('sort'), 'ranked_desc')
  assertRelayAccepts(listingSearchPath(query()))
})

test('列表每个分类都映射到官方同名分类（没有映射不了的）', () => {
  for (const c of ['any', 'leaderboard', 'ranked', 'qualified', 'loved', 'pending', 'wip', 'graveyard'] as const) {
    const path = listingSearchPath(query({ category: c }))
    assert.equal(split(path).params.get('s'), c)
    assertRelayAccepts(path)
  }
})

test('翻页靠游标：`cursor[<键>]=<值>`（`WebRequestExtensions.cs:21`），不带 offset / limit', () => {
  const path = listingSearchPath(query({ offset: 30, officialCursor: { approved_date: '1700000000000', id: '42' } }))
  const { params } = split(path)
  assert.equal(params.get('cursor[approved_date]'), '1700000000000')
  assert.equal(params.get('cursor[id]'), '42')
  assert.equal(params.has('offset'), false)
  assert.equal(params.has('limit'), false)
  assertRelayAccepts(path)
})

test('过长的关键字截到中转的上限（不让整次搜索变成 400）', () => {
  const path = officialSearchPath({ q: 'x'.repeat(500), mode: 'any', category: 'any', sort: 'ranked_desc', cursor: null })
  assert.equal(split(path).params.get('q')!.length, 200)
  assertRelayAccepts(path)
})

test('游标解析：对象里的字符串与有限数字转成字符串；null / 缺失 = 没有下一页；键或值不合中转字符集的整个丢掉（当没有下一页）', () => {
  assert.deepEqual(parseOfficialCursor({ approved_date: 1700000000000, id: 42 }), { approved_date: '1700000000000', id: '42' })
  assert.deepEqual(parseOfficialCursor({ _score: 12.5, id: '7' }), { _score: '12.5', id: '7' })
  assert.equal(parseOfficialCursor(null), null)
  assert.equal(parseOfficialCursor(undefined), null)
  assert.equal(parseOfficialCursor({}), null)
  assert.equal(parseOfficialCursor([1, 2]), null)
  assert.equal(parseOfficialCursor({ 'title.raw': 'has space' }), null)
  assert.equal(parseOfficialCursor({ id: true }), null)
  assert.equal(parseOfficialCursor({ a: 1, b: 2, c: 3, d: 4, e: 5 }), null)
})

/** 一个官方谱面集（字段照 `APIBeatmapSet.cs` / `APIBeatmap.cs`；`status` 是名字，`preview_url` 是官方给的协议相对地址）。 */
const apiSet = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  title: `Synthetic Title ${id}`,
  title_unicode: `合成标题 ${id}`,
  artist: 'Synthetic Artist',
  artist_unicode: '',
  creator: 'SyntheticMapper',
  status: 'loved',
  video: true,
  preview_url: `//b.ppy.sh/preview/${id}.mp3`,
  covers: { card: `https://assets.ppy.sh/beatmaps/${id}/covers/card.jpg?1700000000` },
  beatmaps: [
    { id: id * 10, mode: 'osu', mode_int: 0, version: 'Easy', difficulty_rating: 1.5, total_length: 90, checksum: 'abc' },
    { id: id * 10 + 1, mode: 'mania', mode_int: 3, version: '4K Hard', difficulty_rating: 3.25, cs: 4 },
  ],
  ...over,
})

test('响应 → 卡片：字段与镜像同形的卡片对齐；status 读名字；协议相对的试听地址换成按集合号拼的官方地址；封面只认官方域名', () => {
  const page = parseOfficialListing({ beatmapsets: [apiSet(5001), apiSet(5002, { status: 'graveyard', video: false, covers: { card: 'https://elsewhere.example/x.jpg' } })], cursor: { id: 5002 }, total: 1234 })
  assert.equal(page.total, 1234)
  assert.deepEqual(page.cursor, { id: '5002' })
  const [a, b] = page.items
  assert.equal(a!.setId, 5001)
  assert.equal(a!.title, 'Synthetic Title 5001')
  assert.equal(a!.titleUnicode, '合成标题 5001')
  assert.equal(a!.artistUnicode, 'Synthetic Artist')
  assert.equal(a!.creator, 'SyntheticMapper')
  assert.equal(a!.status, 'loved')
  assert.equal(a!.hasVideo, true)
  assert.deepEqual(a!.difficulties, [
    { mode: 'osu', version: 'Easy', stars: 1.5 },
    { mode: 'mania', version: '4K Hard', stars: 3.25 },
  ])
  assert.equal(a!.coverUrl, 'https://assets.ppy.sh/beatmaps/5001/covers/card.jpg?1700000000')
  assert.equal(a!.previewUrl, 'https://b.ppy.sh/preview/5001.mp3')
  assert.equal(b!.status, 'graveyard')
  assert.equal(b!.hasVideo, false)
  assert.equal(b!.coverUrl, 'https://assets.ppy.sh/beatmaps/5002/covers/card.jpg')
})

test('响应：没有游标 = 最后一页；坏条目跳过；不是对象或没有 beatmapsets 数组 → parse 失败（算官方失败，换镜像）', () => {
  const last = parseOfficialListing({ beatmapsets: [apiSet(1), { id: 'x' }, null], cursor: null })
  assert.equal(last.cursor, null)
  assert.equal(last.total, null)
  assert.deepEqual(last.items.map((c) => c.setId), [1])
  for (const bad of [[apiSet(1)], null, 'x', { beatmapsets: {} }, { cursor: null }]) {
    assert.throws(
      () => parseOfficialListing(bad),
      (e: unknown) => e instanceof MirrorError && e.mirror === 'official' && e.kind === 'parse',
    )
  }
})

test('API 层的失败 → 官方源的失败种类：未登录、限流、其余都算 http', () => {
  const kinds = (['signedOut', 'throttled', 'unavailable', 'notFound'] as const).map((r) => officialFailure(r))
  assert.ok(kinds.every((e) => e instanceof MirrorError && e.mirror === 'official'))
  assert.deepEqual(
    kinds.map((e) => e.kind),
    ['signedOut', 'throttled', 'http', 'http'],
  )
})
