// 三个镜像的适配器：请求地址怎么拼、响应怎么翻成卡片。夹具全是手写的合成数据（不是任何镜像的真实响应原文）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ADAPTERS, categoryStatuses, fallbackCoverUrl, nextCoverUrl, oszFileName } from './adapters.ts'
import { MirrorError, type ListingQuery } from './types.ts'

const isParseError = (e: unknown): boolean => e instanceof MirrorError && e.kind === 'parse'

const query = (over: Partial<ListingQuery> = {}): ListingQuery => ({ text: 'demo', ruleset: 'any', category: 'leaderboard', offset: 0, limit: 30, ...over })

test('官方 Leaderboard = ranked + approved + qualified + loved；Ranked 含 approved；Any 不限', () => {
  assert.deepEqual(categoryStatuses('leaderboard'), [1, 2, 3, 4])
  assert.deepEqual(categoryStatuses('ranked'), [1, 2])
  assert.deepEqual(categoryStatuses('pending'), [0])
  assert.deepEqual(categoryStatuses('wip'), [-1])
  assert.deepEqual(categoryStatuses('graveyard'), [-2])
  assert.deepEqual(categoryStatuses('any'), [])
})

test('Mino 搜索地址：q / limit / offset，status 与 mode 用重复参数，Any 的模式不发', () => {
  const url = new URL(ADAPTERS.mino.searchUrl(query({ ruleset: 'mania', offset: 60 })))
  assert.equal(url.origin + url.pathname, 'https://catboy.best/api/v2/search')
  assert.equal(url.searchParams.get('q'), 'demo')
  assert.equal(url.searchParams.get('limit'), '30')
  assert.equal(url.searchParams.get('offset'), '60')
  assert.deepEqual(url.searchParams.getAll('status'), ['1', '2', '3', '4'])
  assert.deepEqual(url.searchParams.getAll('mode'), ['3'])
  const any = new URL(ADAPTERS.mino.searchUrl(query({ category: 'any' })))
  assert.equal(any.searchParams.has('mode'), false)
  assert.equal(any.searchParams.has('status'), false)
})

test('osu.direct 搜索地址：query / amount / offset / mode，status 是逗号分隔的并集（重复参数只有最后一个生效）', () => {
  const url = new URL(ADAPTERS.osudirect.searchUrl(query({ ruleset: 'taiko' })))
  assert.equal(url.origin + url.pathname, 'https://osu.direct/api/v2/search')
  assert.equal(url.searchParams.get('query'), 'demo')
  assert.equal(url.searchParams.get('amount'), '30')
  assert.equal(url.searchParams.get('offset'), '0')
  assert.equal(url.searchParams.get('mode'), '1')
  assert.equal(url.searchParams.get('status'), '1,2,3,4')
})

test('SayoBot 搜索地址：位置参数，模式与状态是位掩码；没有关键字时按最新列出', () => {
  const url = new URL(ADAPTERS.sayobot.searchUrl(query({ ruleset: 'catch', category: 'leaderboard', offset: 30 })))
  assert.equal(url.origin + url.pathname, 'https://api.sayobot.cn/beatmaplist')
  assert.equal(url.searchParams.get('0'), '30') // limit
  assert.equal(url.searchParams.get('1'), '30') // offset
  assert.equal(url.searchParams.get('2'), '4') // 搜索
  assert.equal(url.searchParams.get('3'), 'demo')
  assert.equal(url.searchParams.get('5'), '4') // ctb
  assert.equal(url.searchParams.get('6'), '7') // ranked+approved | qualified | loved
  const empty = new URL(ADAPTERS.sayobot.searchUrl(query({ text: '  ', ruleset: 'any', category: 'loved' })))
  assert.equal(empty.searchParams.get('2'), '2') // 最新
  assert.equal(empty.searchParams.has('3'), false)
  assert.equal(empty.searchParams.has('5'), false)
  assert.equal(empty.searchParams.get('6'), '4')
})

test('下载地址', () => {
  assert.equal(ADAPTERS.mino.downloadUrl(123, false), 'https://catboy.best/d/123')
  assert.equal(ADAPTERS.mino.downloadUrl(123, true), 'https://catboy.best/d/123n')
  assert.equal(ADAPTERS.osudirect.downloadUrl(123, false), 'https://osu.direct/api/d/123')
  assert.equal(ADAPTERS.osudirect.downloadUrl(123, true), 'https://osu.direct/api/d/123') // 没有无视频版
  assert.equal(ADAPTERS.sayobot.downloadUrl(123, true), 'https://dl.sayobot.cn/beatmaps/download/novideo/123')
  assert.equal(ADAPTERS.sayobot.downloadUrl(123, false), 'https://dl.sayobot.cn/beatmaps/download/full/123')
})

test('能力：只有 Mino 与 SayoBot 有无视频版；只有 SayoBot 的搜索不带难度', () => {
  assert.equal(ADAPTERS.mino.capabilities.noVideoVariant, true)
  assert.equal(ADAPTERS.osudirect.capabilities.noVideoVariant, false)
  assert.equal(ADAPTERS.sayobot.capabilities.noVideoVariant, true)
  assert.equal(ADAPTERS.sayobot.capabilities.searchDifficulties, false)
  assert.equal(ADAPTERS.mino.capabilities.searchDifficulties, true)
})

const v2Set = {
  id: 9001,
  title: 'Demo Song',
  title_unicode: 'Demo Song U',
  artist: 'Demo Artist',
  artist_unicode: 'Demo Artist U',
  creator: 'demo_mapper',
  status: 'ranked',
  ranked: 1,
  video: true,
  covers: { card: 'https://assets.ppy.sh/beatmaps/9001/covers/card.jpg?1' },
  preview_url: 'https://b.ppy.sh/preview/9001.mp3',
  beatmaps: [
    { version: 'Easy', mode_int: 0, difficulty_rating: 1.5 },
    { version: '4K Hard', mode_int: 3, mode: 'mania', difficulty_rating: 3.2 },
    { version: 'Catch', mode: 'fruits', difficulty_rating: 4 },
    { version: 'Broken', mode_int: 9, difficulty_rating: 1 },
  ],
}

test('v2 形状（Mino 与 osu.direct 共用）：字段映射、难度的模式从 mode_int 或 mode 名读，认不出的丢掉', () => {
  const [card] = ADAPTERS.osudirect.parseSearch([v2Set])
  assert.deepEqual(card, {
    setId: 9001,
    title: 'Demo Song',
    titleUnicode: 'Demo Song U',
    artist: 'Demo Artist',
    artistUnicode: 'Demo Artist U',
    creator: 'demo_mapper',
    status: 'ranked',
    hasVideo: true,
    difficulties: [
      { mode: 'osu', version: 'Easy', stars: 1.5 },
      { mode: 'mania', version: '4K Hard', stars: 3.2 },
      { mode: 'catch', version: 'Catch', stars: 4 },
    ],
    coverUrl: 'https://assets.ppy.sh/beatmaps/9001/covers/card.jpg?1',
    previewUrl: 'https://b.ppy.sh/preview/9001.mp3',
  })
  assert.deepEqual(ADAPTERS.mino.parseSearch([v2Set]), ADAPTERS.osudirect.parseSearch([v2Set]))
})

test('v2 形状：缺字段时回退（没有 unicode 名、没有封面与试听地址时按集合号拼官方地址；没有 id 的条目丢掉）', () => {
  const cards = ADAPTERS.mino.parseSearch([{ id: 5, title: 'T', artist: 'A', creator: 'C', ranked: 4, status: 'loved', video: false, beatmaps: [] }, { title: 'no id' }, null, 7])
  assert.equal(cards.length, 1)
  const c = cards[0]!
  assert.equal(c.titleUnicode, 'T')
  assert.equal(c.artistUnicode, 'A')
  assert.equal(c.status, 'loved')
  assert.equal(c.hasVideo, false)
  assert.deepEqual(c.difficulties, [])
  assert.equal(c.coverUrl, 'https://assets.ppy.sh/beatmaps/5/covers/card.jpg')
  assert.equal(c.previewUrl, 'https://b.ppy.sh/preview/5.mp3')
})

test('v2 形状：状态按数字 ranked 字段优先，其次状态字符串，认不出的当 pending', () => {
  const pick = (extra: object) => ADAPTERS.mino.parseSearch([{ id: 1, title: '', artist: '', creator: '', beatmaps: [], ...extra }])[0]!.status
  assert.equal(pick({ ranked: -2 }), 'graveyard')
  assert.equal(pick({ ranked: -1 }), 'wip')
  assert.equal(pick({ ranked: 2 }), 'approved')
  assert.equal(pick({ ranked: 3 }), 'qualified')
  assert.equal(pick({ status: 'graveyard' }), 'graveyard')
  assert.equal(pick({ status: 'weird' }), 'pending')
})

test('v2 形状：星级异常（负数、非数）按 0，不丢难度', () => {
  const [c] = ADAPTERS.mino.parseSearch([{ ...v2Set, beatmaps: [{ version: 'X', mode_int: 0, difficulty_rating: -3 }, { version: 'Y', mode_int: 1, difficulty_rating: 'x' }] }])
  assert.deepEqual(
    c!.difficulties!.map((d) => d.stars),
    [0, 0],
  )
})

test('v2 形状：根不是数组就是解析失败', () => {
  assert.throws(() => ADAPTERS.mino.parseSearch({ error: 'x' }), isParseError)
})

test('SayoBot 搜索响应：{data,status}，没有难度与视频标记；HTTP 200 里的 status 非 0 是失败', () => {
  const cards = ADAPTERS.sayobot.parseSearch({
    status: 0,
    endid: 30,
    data: [
      { sid: 77, title: 'S', titleU: '', artist: 'Ar', artistU: '', creator: 'Cr', approved: 1 },
      { sid: 78, title: 'S2', titleU: 'S2 U', artist: 'Ar2', artistU: 'Ar2 U', creator: 'Cr2', approved: -2 },
      { title: 'no sid' },
    ],
  })
  assert.equal(cards.length, 2)
  assert.deepEqual(cards[0], {
    setId: 77,
    title: 'S',
    titleUnicode: 'S',
    artist: 'Ar',
    artistUnicode: 'Ar',
    creator: 'Cr',
    status: 'ranked',
    hasVideo: null,
    difficulties: null,
    coverUrl: 'https://assets.ppy.sh/beatmaps/77/covers/card.jpg',
    previewUrl: 'https://b.ppy.sh/preview/77.mp3',
  })
  assert.equal(cards[1]!.titleUnicode, 'S2 U')
  assert.equal(cards[1]!.status, 'graveyard')
  assert.throws(() => ADAPTERS.sayobot.parseSearch({ status: -1 }), isParseError)
  assert.throws(() => ADAPTERS.sayobot.parseSearch({ status: 0 }), isParseError)
})

test('下载文件名：集合号 + 艺术家 - 标题，去掉路径与保留字符，不超长', () => {
  const card = ADAPTERS.mino.parseSearch([{ ...v2Set, title: 'A/B:C*"?<>|', artist: 'X\\Y' }])[0]!
  assert.equal(oszFileName(card), '9001 X_Y - A_B_C______.osz')
  const long = { ...card, title: 'T'.repeat(300) }
  assert.ok(oszFileName(long).length <= 120)
  assert.ok(oszFileName(long).endsWith('.osz'))
  assert.equal(oszFileName({ ...card, title: '', artist: '' }), '9001.osz')
})

test('封面与试听地址：只接受 assets.ppy.sh / b.ppy.sh 的 https 地址，其余一律改用按集合号拼的官方地址', () => {
  const make = (covers: unknown, preview: unknown) => ADAPTERS.mino.parseSearch([{ id: 8, title: 'T', artist: 'A', creator: 'C', ranked: 1, video: false, beatmaps: [], covers, preview_url: preview }])[0]!
  const officialCover = 'https://assets.ppy.sh/beatmaps/8/covers/card.jpg'
  const officialPreview = 'https://b.ppy.sh/preview/8.mp3'
  // 官方域名：原样保留（含查询串）。
  const ok = make({ card: 'https://assets.ppy.sh/beatmaps/8/covers/card.jpg?99' }, 'https://b.ppy.sh/preview/8.mp3')
  assert.equal(ok.coverUrl, 'https://assets.ppy.sh/beatmaps/8/covers/card.jpg?99')
  assert.equal(ok.previewUrl, 'https://b.ppy.sh/preview/8.mp3')
  const bad = [
    'http://assets.ppy.sh/beatmaps/8/covers/card.jpg', // 不是 https
    'https://evil.example/beatmaps/8/covers/card.jpg', // 别的域名
    'https://assets.ppy.sh.evil.example/x.jpg', // 前缀骗局
    'https://user:pw@assets.ppy.sh/x.jpg', // 带账号密码
    'https://assets.ppy.sh:8443/x.jpg', // 带端口
    'javascript:alert(1)',
    'data:text/html;base64,AAAA',
    '//assets.ppy.sh/x.jpg', // 相对协议（解析不了）
    '',
    42,
    null,
  ]
  for (const url of bad) {
    assert.equal(make({ card: url }, undefined).coverUrl, officialCover, String(url))
    assert.equal(make({}, url).previewUrl, officialPreview, String(url))
  }
  // 封面地址放在试听字段（或反过来）也不行：各认各的域名。
  assert.equal(make({ card: 'https://b.ppy.sh/preview/8.mp3' }, 'https://assets.ppy.sh/x.jpg').coverUrl, officialCover)
  assert.equal(make({ card: 'https://b.ppy.sh/preview/8.mp3' }, 'https://assets.ppy.sh/x.jpg').previewUrl, officialPreview)
})

test('封面回退：官方地址先试；它失败了换镜像按集合号给的背景图，地址形状固定', () => {
  const card = { setId: 763403, coverUrl: 'https://assets.ppy.sh/beatmaps/763403/covers/card.jpg?1' }
  assert.equal(fallbackCoverUrl(763403), 'https://osu.direct/api/media/background/set/763403')
  assert.equal(nextCoverUrl(card, new Set()), card.coverUrl)
  assert.equal(nextCoverUrl(card, new Set([card.coverUrl])), 'https://osu.direct/api/media/background/set/763403')
})

test('封面回退：两个都失败返回 null（显示无封面的样子），每个封面最多两个地址、不循环', () => {
  const card = { setId: 5, coverUrl: 'https://assets.ppy.sh/beatmaps/5/covers/card.jpg' }
  const failed = new Set<string>()
  const tried: string[] = []
  for (let url = nextCoverUrl(card, failed); url !== null; url = nextCoverUrl(card, failed)) {
    tried.push(url)
    failed.add(url)
    assert.ok(tried.length <= 2, 'more than two addresses')
  }
  assert.deepEqual(tried, [card.coverUrl, fallbackCoverUrl(5)])
  // 别的集合的失败不影响这一张。
  assert.equal(nextCoverUrl({ setId: 6, coverUrl: 'https://assets.ppy.sh/beatmaps/6/covers/card.jpg' }, failed), 'https://assets.ppy.sh/beatmaps/6/covers/card.jpg')
})

test('封面回退：卡片没有封面地址（空串）时直接用回退地址', () => {
  assert.equal(nextCoverUrl({ setId: 9, coverUrl: '' }, new Set()), fallbackCoverUrl(9))
  assert.equal(nextCoverUrl({ setId: 9, coverUrl: '' }, new Set([fallbackCoverUrl(9)])), null)
})
