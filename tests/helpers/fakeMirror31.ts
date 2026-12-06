// #31 谱面列表的假镜像：用 `page.route` 在浏览器层面拦下所有对第三方镜像站与官方封面 / 试听域名的请求，返回自造的合成数据。
// 测试里没有任何真实网络请求；夹具里的谱面、封面、试听都是现造的（`.osz` 由 `menu05b.ts` 的构造器生成，封面是一块纯色 SVG，试听是一段正弦波）。
//
// 三家的形状照 `src/mirror/adapters.ts` 头注释的端点：
//   · Mino        `https://catboy.best/api/v2/search?q&limit&offset&status*&mode*`、`/d/<id>` 与 `/d/<id>n`；
//   · osu.direct  `https://osu.direct/api/v2/search?query&amount&offset&mode&status`、`/api/d/<id>`；
//   · SayoBot     `https://api.sayobot.cn/beatmaplist?...`（200 + `status`）、`https://dl.sayobot.cn/beatmaps/download/{full|novideo}/<id>`。
// 失败模式照真实镜像：错误响应**没有** CORS 头，浏览器里表现为 `TypeError: Failed to fetch`；成功响应带 `access-control-allow-origin: *`。
// #122 另有带 CORS 头的 503 / 429（页面读得到状态码），与 osu.direct 按集合号给的背景图（`/api/media/background/set/<id>`，封面回退地址）。
//
// 兜底路由：任何不是本站、也不是上面几家的外部请求一律中止并记下，测试断言它为空（「没有真实网络」）。
import type { Page, Request, Route } from '@playwright/test'
import { createHash } from 'node:crypto'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './menu05b'

export interface FakeSet {
  readonly id: number
  readonly title: string
  readonly artist: string
  readonly creator: string
  /** osu! API 的 `ranked`：-2 graveyard … 1 ranked … 4 loved。 */
  readonly ranked: number
  readonly video: boolean
  /** 每个难度：`mode_int` 与星级。 */
  readonly difficulties: readonly { readonly version: string; readonly mode: number; readonly stars: number }[]
  /** #87 漫游要的元数据（时长、上架年份；难度号 = `id * 10`，`.osz` 里写同一个 `BeatmapID`，checksum = 那份 `.osu` 的 md5）。只给单难度的集合用。 */
  readonly roam?: { readonly lengthSec: number; readonly year: number; readonly stats?: FakeRoamStats }
  /** 换掉 `.osz` 里那一份 `.osu` 的全文（#87 电台自动的各模式夹具）。checksum 跟着它算。 */
  readonly osu?: string
  /** `.osz` 里音频的秒数（缺省 = 卡上的时长）。卡上的时长要过漫游的时长过滤，音频本身可以短（结算页的音轨早点放完）。 */
  readonly audioSec?: number
}

/** #87 PR-C：镜像 v2 `beatmaps[]` 里的难度数值（Mino / osu.direct 通常带：`cs`、`ar`、`accuracy` = OD、`drain` = HP）与物件计数。缺的项不发。 */
export interface FakeRoamStats {
  readonly cs?: number
  readonly ar?: number
  readonly accuracy?: number
  readonly drain?: number
  readonly bpm?: number
  readonly circles?: number
  readonly sliders?: number
}

export const FAKE_HOSTS = ['catboy.best', 'osu.direct', 'api.sayobot.cn', 'dl.sayobot.cn'] as const
const COVER_HOSTS = ['assets.ppy.sh', 'b.ppy.sh'] as const

/** `http503` / `http429`（#122）带 CORS 头与 `retry-after`：页面读得到状态码，走 HTTP 失败而不是网络失败。 */
export type Failure = 'http500' | 'http503' | 'http429' | 'abort'

export interface FakeRequestRecord {
  readonly url: string
  readonly host: string
  readonly method: string
  /** 浏览器实际发出的请求头名（小写）。 */
  readonly headerNames: readonly string[]
  readonly referer: string | null
}

export interface FakeMirror {
  /** 全部发往镜像站的请求（按顺序）。 */
  readonly mirrorRequests: FakeRequestRecord[]
  /** 被兜底路由拦下的、不属于本站也不属于假镜像的外部请求。 */
  readonly strayRequests: string[]
  /** 让某个主机的所有响应失败；`'http500'` 是没有 CORS 头的 500，`'abort'` 是连接被中止。传 `null` 恢复。 */
  fail(host: string, how: Failure | null): void
  /** 只让这个主机失败一次，然后恢复。 */
  failOnce(host: string, how: Failure): void
  /** 「第一个被联系的镜像失败」：对搜索与下载，第一个收到请求的主机（Mino / osu.direct）按 `how` 失败，之后它保持失败，另一个正常。 */
  failFirstContacted(how: Failure | null): void
  /** 暂停下载响应，直到调用返回的 `release()`（用来在「下载中」状态停一下）。 */
  holdDownloads(): { release: () => void }
  /** 下载响应不带 `Content-Length`（进度未知）。 */
  withoutContentLength(on: boolean): void
  /** 发往官方封面 / 试听域名的请求地址（按顺序）。 */
  readonly ppyRequests: string[]
  /** #122 发往封面回退地址（osu.direct 的集合背景图）的请求地址（按顺序）。不算进 `mirrorRequests`。 */
  readonly fallbackCoverRequests: string[]
  /** #122 官方封面（`assets.ppy.sh`）一律 404；#170 传正则时只让路径命中它的那些 404（例如只让 `fullsize.jpg` 失败）。 */
  failOfficialCovers(on: boolean | RegExp): void
  /** #122 封面回退地址一律 404。 */
  failFallbackCovers(on: boolean): void
  /** #122 暂停封面回退地址的响应，直到调用返回的 `release()`。 */
  holdFallbackCovers(): { release: () => void }
  /** 当前挂起的下载请求数。 */
  pendingDownloads(): number
  /** 某个主机收到过的搜索 / 下载请求。 */
  hostsOf(kind: 'search' | 'download'): string[]
}

const CORS = { 'access-control-allow-origin': '*' }

/** 一块纯色封面（SVG，纯 ASCII）。 */
function coverSvg(id: number): string {
  const hue = (id * 47) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" fill="hsl(${hue} 55% 38%)"/><circle cx="80" cy="80" r="42" fill="hsl(${hue} 70% 62%)"/></svg>`
}

/** 一份合成 `.osz`：一个难度，`BeatmapSetID` = 集合号，标题写进谱面里（入库后选歌页显示的就是它）。 */
export function fakeOsz(set: FakeSet): Buffer {
  // #87：漫游集合的音频按卡上的时长（电台放整首；2 s 的话电台每 2 s 就放完换台）。
  return buildMenuTestOsz({ [`${set.id}.osu`]: fakeOsu(set) }, toneWav(set.audioSec ?? (set.roam ? set.roam.lengthSec : 2)))
}

/** `.osz` 里那一份 `.osu`。漫游集合用自己的难度名与 `BeatmapID`（= `id * 10`，同 `v2Set` 的难度号）。 */
function fakeOsu(set: FakeSet): string {
  if (set.osu !== undefined) return set.osu
  return set.roam
    ? buildMenuTestOsu({ setId: set.id, version: set.difficulties[0]!.version, title: set.title, previewTimeMs: 0, lastObjectTimeMs: 1500, beatmapId: set.id * 10 })
    : buildMenuTestOsu({ setId: set.id, version: 'Fixture', title: set.title, previewTimeMs: 0, lastObjectTimeMs: 1500 })
}

function v2Set(set: FakeSet): Record<string, unknown> {
  return {
    id: set.id,
    title: set.title,
    title_unicode: set.title,
    artist: set.artist,
    artist_unicode: set.artist,
    creator: set.creator,
    status: ['graveyard', 'wip', 'pending', 'ranked', 'approved', 'qualified', 'loved'][set.ranked + 2] ?? 'pending',
    ranked: set.ranked,
    video: set.video,
    covers: { card: `https://assets.ppy.sh/beatmaps/${set.id}/covers/card.jpg` },
    preview_url: `https://b.ppy.sh/preview/${set.id}.mp3`,
    beatmaps: set.difficulties.map((d, i) => ({
      id: set.id * 10 + i,
      version: d.version,
      mode_int: d.mode,
      difficulty_rating: d.stars,
      ...(set.roam ? { total_length: set.roam.lengthSec, ...roamStatsJson(set.roam.stats), checksum: createHash('md5').update(fakeOsu(set)).digest('hex') } : {}),
    })),
    ...(set.roam ? { ranked_date: `${set.roam.year}-06-01T00:00:00Z`, tags: 'fixture roam' } : {}),
  }
}

/**
 * #133：同一个假集合在 osu! 官方 `beatmapsets/search` 响应里的样子（字段照 `APIBeatmapSet.cs` / `APIBeatmap.cs`）：`status` 只有名字（没有镜像那个数字 `ranked`），
 * `preview_url` 是官方的协议相对地址，封面地址带时间戳查询串。卡片、难度、漫游字段与镜像同一份（同一个集合号，下载仍由假镜像供）。
 */
export function officialApiSet(set: FakeSet): Record<string, unknown> {
  const { ranked: _ranked, ...rest } = v2Set(set)
  return { ...rest, preview_url: `//b.ppy.sh/preview/${set.id}.mp3`, covers: { card: `https://assets.ppy.sh/beatmaps/${set.id}/covers/card.jpg?1700000000` } }
}

function roamStatsJson(stats: FakeRoamStats | undefined): Record<string, number> {
  const s = stats ?? {}
  const out: Record<string, number> = { bpm: s.bpm ?? 60, cs: s.cs ?? 4, count_circles: s.circles ?? 1, count_sliders: s.sliders ?? 0 }
  if (s.ar !== undefined) out.ar = s.ar
  if (s.accuracy !== undefined) out.accuracy = s.accuracy
  if (s.drain !== undefined) out.drain = s.drain
  return out
}

function matches(set: FakeSet, text: string, statuses: readonly number[], mode: number | null): boolean {
  const hay = `${set.title} ${set.artist} ${set.creator}`.toLowerCase()
  if (text !== '' && !hay.includes(text.toLowerCase())) return false
  if (statuses.length > 0 && !statuses.includes(set.ranked)) return false
  if (mode !== null && !set.difficulties.some((d) => d.mode === mode)) return false
  return true
}

export async function installFakeMirror(page: Page, sets: readonly FakeSet[], pageOrigin: string): Promise<FakeMirror> {
  const mirrorRequests: FakeRequestRecord[] = []
  const strayRequests: string[] = []
  const ppyRequests: string[] = []
  let noLength = false
  const failing = new Map<string, Failure>()
  const failOnceHosts = new Map<string, Failure>()
  let failFirst: Failure | null = null
  const firstContactFailed = new Set<string>()
  const kinds: { host: string; kind: 'search' | 'download' }[] = []
  let hold: Promise<void> | null = null
  let pending = 0
  const fallbackCoverRequests: string[] = []
  let officialCoversFail: boolean | RegExp = false
  let fallbackCoversFail = false
  let fallbackHold: Promise<void> | null = null

  // 兜底：先登记（后登记的路由先匹配），本站、data:、blob: 之外的请求都落到这里。
  await page.route(
    (url) => url.origin !== pageOrigin && url.protocol !== 'data:' && url.protocol !== 'blob:',
    async (route) => {
      strayRequests.push(route.request().url())
      await route.abort()
    },
  )

  const record = async (request: Request): Promise<FakeRequestRecord> => {
    const headers = await request.allHeaders()
    const rec = { url: request.url(), host: new URL(request.url()).host, method: request.method(), headerNames: Object.keys(headers).sort(), referer: headers['referer'] ?? null }
    mirrorRequests.push(rec)
    return rec
  }

  const failureFor = (host: string): Failure | null => {
    const once = failOnceHosts.get(host)
    if (once) {
      failOnceHosts.delete(host)
      return once
    }
    const set = failing.get(host)
    if (set) return set
    if (failFirst !== null && (host === 'catboy.best' || host === 'osu.direct')) {
      if (firstContactFailed.size === 0) firstContactFailed.add(host)
      if (firstContactFailed.has(host)) return failFirst
    }
    return null
  }

  const respondFailure = async (route: Route, how: Failure): Promise<void> => {
    // 真实镜像的错误响应没有 CORS 头：浏览器侧看到的是 `TypeError`，分不出原因。
    if (how === 'abort') await route.abort('connectionreset')
    else if (how === 'http503' || how === 'http429') await route.fulfill({ status: how === 'http503' ? 503 : 429, headers: { ...CORS, 'retry-after': '30' }, contentType: 'text/plain', body: 'busy' })
    else await route.fulfill({ status: 500, contentType: 'text/plain', body: 'error' })
  }

  const handleSearch = async (route: Route, host: string, text: string, statuses: number[], mode: number | null, offset: number, limit: number, sayo: boolean): Promise<void> => {
    await record(route.request())
    kinds.push({ host, kind: 'search' })
    const failure = failureFor(host)
    if (failure) return respondFailure(route, failure)
    const found = sets.filter((s) => matches(s, text, statuses, mode)).slice(offset, offset + limit)
    if (sayo) {
      await route.fulfill({
        status: 200,
        headers: CORS,
        contentType: 'text/html; charset=utf-8',
        body: JSON.stringify({ status: 0, endid: offset + found.length, data: found.map((s) => ({ sid: s.id, title: s.title, titleU: '', artist: s.artist, artistU: '', creator: s.creator, approved: s.ranked })) }),
      })
      return
    }
    await route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(found.map(v2Set)) })
  }

  const handleDownload = async (route: Route, host: string, setId: number): Promise<void> => {
    await record(route.request())
    kinds.push({ host, kind: 'download' })
    const failure = failureFor(host)
    if (failure) return respondFailure(route, failure)
    const set = sets.find((s) => s.id === setId)
    if (!set) return respondFailure(route, 'http500')
    pending++
    try {
      if (hold) await hold
    } finally {
      pending--
    }
    const body = fakeOsz(set)
    await route.fulfill({ status: 200, headers: noLength ? { ...CORS } : { ...CORS, 'content-length': String(body.length) }, contentType: 'application/octet-stream', body })
  }

  await page.route('https://catboy.best/**', async (route) => {
    const url = new URL(route.request().url())
    const dl = /^\/d\/(\d+)n?$/.exec(url.pathname)
    if (dl) return handleDownload(route, url.host, Number(dl[1]))
    if (url.pathname === '/api/v2/search') {
      const p = url.searchParams
      const mode = p.getAll('mode')[0]
      return handleSearch(route, url.host, p.get('q') ?? '', p.getAll('status').map(Number), mode === undefined ? null : Number(mode), Number(p.get('offset') ?? 0), Number(p.get('limit') ?? 30), false)
    }
    await route.fulfill({ status: 404, body: 'not found' })
  })
  await page.route('https://osu.direct/**', async (route) => {
    const url = new URL(route.request().url())
    const dl = /^\/api\/d\/(\d+)$/.exec(url.pathname)
    if (dl) return handleDownload(route, url.host, Number(dl[1]))
    const background = /^\/api\/media\/background\/set\/(\d+)$/.exec(url.pathname)
    if (background) {
      fallbackCoverRequests.push(url.toString())
      if (fallbackHold) await fallbackHold
      if (fallbackCoversFail) return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{"code":404}' })
      return route.fulfill({ status: 200, headers: CORS, contentType: 'image/svg+xml', body: coverSvg(Number(background[1]) + 7) })
    }
    if (url.pathname === '/api/v2/search') {
      const p = url.searchParams
      const status = p.get('status')
      const mode = p.get('mode')
      return handleSearch(route, url.host, p.get('query') ?? '', status ? status.split(',').map(Number) : [], mode === null ? null : Number(mode), Number(p.get('offset') ?? 0), Number(p.get('amount') ?? 30), false)
    }
    await route.fulfill({ status: 404, body: 'not found' })
  })
  await page.route('https://api.sayobot.cn/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.searchParams
    const classMask = Number(p.get('6') ?? 0)
    const statuses = [...(classMask & 1 ? [1, 2] : []), ...(classMask & 2 ? [3] : []), ...(classMask & 4 ? [4] : []), ...(classMask & 8 ? [0, -1] : []), ...(classMask & 16 ? [-2] : [])]
    const modeMask = Number(p.get('5') ?? 0)
    const mode = modeMask === 0 ? null : Math.log2(modeMask)
    return handleSearch(route, url.host, p.get('3') ?? '', statuses, mode, Number(p.get('1') ?? 0), Number(p.get('0') ?? 30), true)
  })
  await page.route('https://dl.sayobot.cn/**', async (route) => {
    const url = new URL(route.request().url())
    const dl = /^\/beatmaps\/download\/(?:full|novideo)\/(\d+)$/.exec(url.pathname)
    if (dl) return handleDownload(route, url.host, Number(dl[1]))
    await route.fulfill({ status: 404, body: 'not found' })
  })
  for (const host of COVER_HOSTS) {
    await page.route(`https://${host}/**`, async (route) => {
      const url = new URL(route.request().url())
      ppyRequests.push(url.toString())
      if (host === 'b.ppy.sh') {
        await route.fulfill({ status: 200, contentType: 'audio/wav', body: Buffer.from(toneWav(30)) }) // 官方预览是 30 s；够长，测试里试听不会自己放完
        return
      }
      if (officialCoversFail === true || (officialCoversFail instanceof RegExp && officialCoversFail.test(url.pathname))) {
        await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' })
        return
      }
      const id = Number(/\/beatmaps\/(\d+)\//.exec(url.pathname)?.[1] ?? 0)
      await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: coverSvg(id) })
    })
  }

  return {
    mirrorRequests,
    strayRequests,
    ppyRequests,
    withoutContentLength: (on) => void (noLength = on),
    fail: (host, how) => {
      if (how === null) failing.delete(host)
      else failing.set(host, how)
    },
    failOnce: (host, how) => void failOnceHosts.set(host, how),
    failFirstContacted: (how) => {
      failFirst = how
      firstContactFailed.clear()
    },
    holdDownloads: () => {
      let release!: () => void
      hold = new Promise<void>((resolve) => (release = resolve))
      return {
        release: () => {
          release()
          hold = null
        },
      }
    },
    fallbackCoverRequests,
    failOfficialCovers: (on) => void (officialCoversFail = on),
    failFallbackCovers: (on) => void (fallbackCoversFail = on),
    holdFallbackCovers: () => {
      let release!: () => void
      fallbackHold = new Promise<void>((resolve) => (release = resolve))
      return {
        release: () => {
          release()
          fallbackHold = null
        },
      }
    },
    pendingDownloads: () => pending,
    hostsOf: (kind) => kinds.filter((k) => k.kind === kind).map((k) => k.host),
  }
}

/** 浏览器自己会发的请求头（跨域 GET，页面带默认 `strict-origin-when-cross-origin`）。这之外的头名都算「自定义头」：它们会触发 CORS 预检。 */
export const BROWSER_DEFAULT_HEADERS: ReadonlySet<string> = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'connection',
  'host',
  'origin',
  'pragma',
  'priority',
  'referer',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'user-agent',
])

/** #87 漫游的假候选：缺省过滤（osu!、3–5 星、45–360 秒、2007 年起、有排行榜）全都达标；单难度，`.osz` 里只有一个圆（开局后几秒就进结算页）。
 *  另列一组，不并进 `DEFAULT_FAKE_SETS`：谱面列表的用例按那三个集合数卡片。 */
export const ROAM_FAKE_SETS: readonly FakeSet[] = [1, 2, 3, 4, 5, 6].map((i) => ({
  id: 910000 + i,
  title: `Roam Fixture ${String.fromCharCode(64 + i)}`,
  artist: 'Roam Artist',
  creator: `roam_mapper_${i}`,
  ranked: 1,
  video: false,
  difficulties: [{ version: `Roam ${i}`, mode: 0, stars: 3.5 + i * 0.2 }],
  roam: { lengthSec: 90, year: 2020, stats: { ar: 8 + i * 0.2, accuracy: 7, drain: 5 } },
}))

/** #87 电台自动的漫游候选：每个模式一张（集合号 `940000 + 模式号`），零输入就会失败——HP 10、OD 2（判定窗宽，按键时机不苛刻），
 *  从 1500 ms 起每 500 ms 一个物件，到 7500 ms（13 个）：osu! 圆圈（同一点）、taiko 咚、catch 水果（正中，接盘不用动）、mania 4K 第 1 列单键。
 *  音频 12 s（卡上写 60 s 过时长过滤）：结算页接手的音轨几秒就放完。 */
export const ROAM_AUTO_OBJECT_TIMES: readonly number[] = Array.from({ length: 13 }, (_, i) => 1500 + i * 500)

function roamAutoOsu(id: number, mode: 0 | 1 | 2 | 3, title: string, version: string): string {
  const objects = ROAM_AUTO_OBJECT_TIMES.map((t) => (mode === 3 ? `64,192,${t},1,0,0:0:0:0:` : `256,192,${t},1,0,0:0:0:0:`))
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: ${mode}

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:Roam Artist
ArtistUnicode:Roam Artist
Creator:roam_auto_mapper
Version:${version}
Tags:
BeatmapID:${id * 10}
BeatmapSetID:${id}

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:2
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${objects.join('\n')}
`
}

function roamAutoSet(id: number, mode: 0 | 1 | 2 | 3, title: string): FakeSet {
  const version = `Auto ${mode}`
  return {
    id,
    title,
    artist: 'Roam Artist',
    creator: 'roam_auto_mapper',
    ranked: 1,
    video: false,
    difficulties: [{ version, mode, stars: 3.8 }],
    roam: { lengthSec: 60, year: 2020, stats: { cs: 4, accuracy: 2, drain: 10, circles: 13 } },
    osu: roamAutoOsu(id, mode, title, version),
    audioSec: 12,
  }
}

export const ROAM_AUTO_SETS: readonly FakeSet[] = ([0, 1, 2, 3] as const).map((mode) => roamAutoSet(940000 + mode, mode, `Roam Auto Fixture ${['Osu', 'Taiko', 'Catch', 'Mania'][mode]}`))
/** 同一个 osu! 夹具的第二张（隐藏标签页里打完之后，电台放的「下一首」）。 */
export const ROAM_AUTO_OSU_NEXT: FakeSet = roamAutoSet(940010, 0, 'Roam Auto Fixture Osu Next')

/** #135 从电台当前位置接续的漫游候选（osu!，集合号 940100）：前段从 1500 ms 起每 500 ms 一个圆，到 22000 ms（42 个，接续点之前由电台自动打），
 *  后段只有 30 s、40 s、52 s 三个（接手之后真人空过也不至于失败：HP 2）。接续点在 22 s 之前时，离最后一个物件还剩 ≥ 30 s；在 22 s 之后不足。
 *  音频 70 s（电台放整首；卡上同样写 70 s）。 */
export const ROAM_RESUME_OBJECT_TIMES: readonly number[] = [...Array.from({ length: 42 }, (_, i) => 1500 + i * 500), 30_000, 40_000, 52_000]

function roamResumeOsu(id: number, title: string, version: string): string {
  const objects = ROAM_RESUME_OBJECT_TIMES.map((t) => `256,192,${t},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: 0

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:Roam Artist
ArtistUnicode:Roam Artist
Creator:roam_resume_mapper
Version:${version}
Tags:
BeatmapID:${id * 10}
BeatmapSetID:${id}

[Difficulty]
HPDrainRate:2
CircleSize:4
OverallDifficulty:2
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${objects.join('\n')}
`
}

export const ROAM_RESUME_SET: FakeSet = {
  id: 940100,
  title: 'Roam Resume Fixture',
  artist: 'Roam Artist',
  creator: 'roam_resume_mapper',
  ranked: 1,
  video: false,
  difficulties: [{ version: 'Resume', mode: 0, stars: 3.8 }],
  roam: { lengthSec: 70, year: 2020, stats: { cs: 4, accuracy: 2, drain: 2, circles: ROAM_RESUME_OBJECT_TIMES.length } },
  osu: roamResumeOsu(940100, 'Roam Resume Fixture', 'Resume'),
  audioSec: 70,
}

/** #87 PR-C：mania 的漫游候选（截图用；4K / 7K，有长条），缺省过滤切到 mania 后全都达标。 */
export const ROAM_FAKE_MANIA_SETS: readonly FakeSet[] = [1, 2, 3].map((i) => ({
  id: 920000 + i,
  title: `Roam Keys Fixture ${String.fromCharCode(64 + i)}`,
  artist: 'Roam Artist',
  creator: `roam_keys_mapper_${i}`,
  ranked: 1,
  video: false,
  difficulties: [{ version: `${i === 2 ? 7 : 4}K Roam ${i}`, mode: 3, stars: 3.6 + i * 0.3 }],
  roam: { lengthSec: 150, year: 2021, stats: { cs: i === 2 ? 7 : 4, accuracy: 8, drain: 7.5, bpm: 174, circles: 700, sliders: 300 } },
}))

export const DEFAULT_FAKE_SETS: readonly FakeSet[] = [
  {
    id: 900001,
    title: 'Listing Fixture Alpha',
    artist: 'Fixture Artist',
    creator: 'fixture_mapper',
    ranked: 1,
    video: false,
    difficulties: [
      { version: 'Easy', mode: 0, stars: 1.6 },
      { version: 'Hard', mode: 0, stars: 4.1 },
      { version: '4K', mode: 3, stars: 3.3 },
    ],
  },
  {
    id: 900002,
    title: 'Listing Fixture Bravo',
    artist: 'Fixture Artist',
    creator: 'fixture_mapper',
    ranked: 4,
    video: true,
    difficulties: [{ version: 'Normal', mode: 1, stars: 2.4 }],
  },
  {
    id: 900003,
    title: 'Listing Fixture Charlie',
    artist: 'Other Artist',
    creator: 'someone_else',
    ranked: -2,
    video: false,
    difficulties: [{ version: 'Insane', mode: 2, stars: 5.2 }],
  },
]
