import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit, redis} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  type BoardEntry,
  type BoardScope,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  PROXY_HOSTS,
  type ScoreSubmission,
} from '../shared/api.ts'

const POST_TITLE = 'su!webo: rhythm game in your browser'

/** Devvit caps a server fetch response at 10 MB; anything larger fails anyway, so say so up front. */
const MAX_PROXY_BYTES = 10 * 1024 * 1024
/** Per-key budget for the player's saved stores (settings, scores, favourites...). */
const MAX_KV_BYTES = 1024 * 1024
/** Keep each leaderboard compact: only the best this many entries stay in Redis. */
const BOARD_KEEP = 500
const BOARD_TOP = 10

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    const msg = `server error; ${err instanceof Error ? err.stack : err}`
    console.error(msg)
    writeJson<ErrorRsp>(500, {error: 'server error', status: 500}, rspMsg)
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const url = new URL(reqMsg.url ?? '/', 'http://localhost')
  const path = url.pathname

  if (path === '/api/proxy' && reqMsg.method === 'GET') {
    await routeProxy(url.searchParams.get('u') ?? '', rspMsg)
    return
  }
  if (path.startsWith('/api/kv/')) {
    await routeKv(
      decodeURIComponent(path.slice('/api/kv/'.length)),
      reqMsg,
      rspMsg,
    )
    return
  }
  if (path === '/api/score' && reqMsg.method === 'POST') {
    await routeScore(reqMsg, rspMsg)
    return
  }
  if (path === '/api/leaderboard' && reqMsg.method === 'GET') {
    await routeLeaderboard(url.searchParams.get('scope'), rspMsg)
    return
  }

  const endpoint = path.slice(1) as Endpoint
  const method = EndpointMethod[endpoint]
  let rsp: UiResponse | TriggerResponse | ErrorRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.OnMenuNewPost:
        rsp = await routeMenuNewPost()
        break
      case Endpoint.OnAppInstall:
        rsp = await routeAppInstall()
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }
  writeJson<PartialJsonValue>('status' in rsp ? rsp.status : 200, rsp, rspMsg)
}

// ---- Beatmap mirror proxy ----------------------------------------------------
// The webview may only call its own /api/ endpoints, so the game's mirror search,
// .osz download, cover and preview requests come here and are fetched from the
// exact hosts listed in devvit.json `permissions.http.domains` (README "Fetch Domains").

async function routeProxy(raw: string, rsp: ServerResponse): Promise<void> {
  let target: URL
  try {
    target = new URL(raw)
  } catch {
    writeJson<ErrorRsp>(400, {error: 'bad url', status: 400}, rsp)
    return
  }
  if (
    target.protocol !== 'https:' ||
    target.port !== '' ||
    target.username !== '' ||
    target.password !== '' ||
    !PROXY_HOSTS.includes(target.hostname)
  ) {
    writeJson<ErrorRsp>(403, {error: 'host not allowed', status: 403}, rsp)
    return
  }

  let upstream: Response
  try {
    upstream = await fetch(target, {redirect: 'follow'})
  } catch (err) {
    console.warn(`proxy fetch failed; ${target.hostname}; ${err}`)
    writeJson<ErrorRsp>(502, {error: 'upstream unreachable', status: 502}, rsp)
    return
  }
  const declared = Number(upstream.headers.get('content-length') ?? '0')
  if (declared > MAX_PROXY_BYTES) {
    writeJson<ErrorRsp>(413, {error: 'too large', status: 413}, rsp)
    return
  }
  const body = Buffer.from(await upstream.arrayBuffer())
  if (body.byteLength > MAX_PROXY_BYTES) {
    writeJson<ErrorRsp>(413, {error: 'too large', status: 413}, rsp)
    return
  }
  const headers: Record<string, string | number> = {
    'Content-Length': body.byteLength,
    'Content-Type':
      upstream.headers.get('content-type') ?? 'application/octet-stream',
    'Cache-Control': upstream.ok ? 'public, max-age=3600' : 'no-store',
  }
  const disposition = upstream.headers.get('content-disposition')
  if (disposition) headers['Content-Disposition'] = disposition
  rsp.writeHead(upstream.status, headers)
  rsp.end(body)
}

// ---- Per-user saved stores ----------------------------------------------------
// localStorage and IndexedDB live on the webview origin, which changes with every
// app version; the small stores (settings, scores, favourites) are kept here instead.
// One Redis hash per Reddit user; logged-out viewers get 401 and stay on localStorage.

const KV_KEY = /^[\w:./-]{1,128}$/

async function routeKv(
  key: string,
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  const userId = context.userId
  if (!userId) {
    writeJson<ErrorRsp>(401, {error: 'not logged in', status: 401}, rsp)
    return
  }
  if (!KV_KEY.test(key)) {
    writeJson<ErrorRsp>(400, {error: 'bad key', status: 400}, rsp)
    return
  }
  const hash = `kv:${userId}`
  if (req.method === 'GET') {
    const data = (await redis.hGet(hash, key)) ?? null
    writeJson(200, {data}, rsp)
    return
  }
  if (req.method === 'PUT') {
    const text = await readBody(req, MAX_KV_BYTES + 1024)
    const parsed = text === null ? null : safeJson(text)
    const data =
      parsed && typeof parsed === 'object' && 'data' in parsed
        ? (parsed as {data: unknown}).data
        : undefined
    if (typeof data !== 'string' || data.length > MAX_KV_BYTES) {
      writeJson<ErrorRsp>(400, {error: 'bad body', status: 400}, rsp)
      return
    }
    await redis.hSet(hash, {[key]: data})
    writeJson(200, {ok: true}, rsp)
    return
  }
  writeJson<ErrorRsp>(404, {error: 'not found', status: 404}, rsp)
}

// ---- Leaderboards (this post, this subreddit) ---------------------------------
// Scores are reported by the client after each play (they are not verified server-side).
// Each player keeps their best score per difficulty and ruleset on each board.

function boardKeys(scope: BoardScope): {zset: string; meta: string} | null {
  const id = scope === 'post' ? context.postId : context.subredditName
  if (!id) return null
  return {zset: `lb:${scope}:${id}`, meta: `lbm:${scope}:${id}`}
}

async function routeScore(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  const userId = context.userId
  if (!userId) {
    writeJson<ErrorRsp>(401, {error: 'not logged in', status: 401}, rsp)
    return
  }
  const text = await readBody(req, 16 * 1024)
  const sub = text === null ? null : parseSubmission(safeJson(text))
  if (!sub) {
    writeJson<ErrorRsp>(400, {error: 'bad score', status: 400}, rsp)
    return
  }
  const username =
    context.username ?? (await reddit.getCurrentUsername()) ?? 'unknown'
  const member = `${userId}:${sub.beatmapMd5}:${sub.mode}`
  const entry: BoardEntry = {...sub, username}
  for (const scope of ['post', 'sub'] as const) {
    const keys = boardKeys(scope)
    if (!keys) continue
    const best = await redis.zScore(keys.zset, member)
    if (best !== undefined && best !== null && best >= sub.totalScore) continue
    await redis.zAdd(keys.zset, {member, score: sub.totalScore})
    await redis.hSet(keys.meta, {[member]: JSON.stringify(entry)})
    const size = await redis.zCard(keys.zset)
    if (size > BOARD_KEEP) {
      const dropped = await redis.zRange(keys.zset, 0, size - BOARD_KEEP - 1, {
        by: 'rank',
      })
      await redis.zRemRangeByRank(keys.zset, 0, size - BOARD_KEEP - 1)
      if (dropped.length > 0)
        await redis.hDel(
          keys.meta,
          dropped.map(d => d.member),
        )
    }
  }
  writeJson(200, {ok: true}, rsp)
}

async function routeLeaderboard(
  scope: string | null,
  rsp: ServerResponse,
): Promise<void> {
  if (scope !== 'post' && scope !== 'sub') {
    writeJson<ErrorRsp>(400, {error: 'bad scope', status: 400}, rsp)
    return
  }
  const keys = boardKeys(scope)
  if (!keys) {
    writeJson(200, {entries: []}, rsp)
    return
  }
  const top = await redis.zRange(keys.zset, 0, BOARD_TOP - 1, {
    by: 'rank',
    reverse: true,
  })
  const entries: BoardEntry[] = []
  for (const {member} of top) {
    const raw = await redis.hGet(keys.meta, member)
    const parsed = raw ? safeJson(raw) : null
    if (parsed) entries.push(parsed as BoardEntry)
  }
  writeJson(200, {entries} as unknown as PartialJsonValue, rsp)
}

const MODES = new Set(['osu', 'taiko', 'catch', 'mania'])
const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length <= max ? v : null
const num = (v: unknown, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null

function parseSubmission(raw: unknown): ScoreSubmission | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const beatmapMd5 = str(r.beatmapMd5, 64)
  const mode = str(r.mode, 8)
  const title = str(r.title, 200)
  const artist = str(r.artist, 200)
  const version = str(r.version, 200)
  const rank = str(r.rank, 4)
  const totalScore = num(r.totalScore, 1e10)
  const accuracy = num(r.accuracy, 1)
  const highestCombo = num(r.highestCombo, 1e6)
  const mods =
    Array.isArray(r.mods) &&
    r.mods.length <= 40 &&
    r.mods.every(m => typeof m === 'string' && m.length <= 8)
      ? (r.mods as string[])
      : null
  if (
    !beatmapMd5 ||
    !/^[0-9a-f]{32}$/.test(beatmapMd5) ||
    !mode ||
    !MODES.has(mode) ||
    title === null ||
    artist === null ||
    version === null ||
    rank === null ||
    totalScore === null ||
    accuracy === null ||
    highestCombo === null ||
    mods === null
  )
    return null
  return {
    beatmapMd5,
    mode: mode as ScoreSubmission['mode'],
    title,
    artist,
    version,
    rank,
    totalScore,
    accuracy,
    highestCombo,
    mods,
  }
}

// ---- Posts -------------------------------------------------------------------

async function routeMenuNewPost(): Promise<UiResponse> {
  const post = await reddit.submitCustomPost({title: POST_TITLE})
  return {
    showToast: {text: `Post ${post.id} created.`, appearance: 'success'},
    navigateTo: post.url,
  }
}

async function routeAppInstall(): Promise<TriggerResponse> {
  await reddit.submitCustomPost({title: POST_TITLE})
  return {}
}

// ---- Helpers -------------------------------------------------------------------

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Reads a request body as text; null when it is larger than `limit` bytes. */
async function readBody(
  req: IncomingMessage,
  limit: number,
): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buf.byteLength
    if (size > limit) return null
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  const len = Buffer.byteLength(body)
  rsp.writeHead(status, {
    'Content-Length': len,
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}
