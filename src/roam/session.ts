// #87 漫游会话：推荐列表（只加不换）、current、开局时预下载下一张、结算页的 Next。会话的生命期只在内存里；快照只用来在用户再次打开漫游时把列表摆回来
// （`restore` 不发任何请求）。网络、库、信箱、存储、时钟、随机数都由调用方注入，本文件不 import 任何 `.svelte`，不直接调 `fetch`。
//
// 移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · 两档候选与补位顺序（没给过的严格条件 -> 放宽 tag -> 给过的）← `MainWindow.xaml.cs:1840-1880`（`publishPoolAsync` 里的 fresh / spent 分档与补位）
//   · 只加不换：补进列表只从尾部加，已上屏的卡只在玩过 / 跳过 / Next 时离开 ← `MainWindow.xaml.cs:1973-2012`（`fillPool`）
//   · 预下载的目标与优先级（正在玩 / 已预约的下一首优先；失败过一次不自动重试，免得失败即重试的死循环）← `Services/PoolDownloadPlanner.cs:15-60`
//   · 在途下载该不该取消，判据是「卡片是否还在列表里」而不是「待下载清单」← `Services/PoolDownloadPlanner.cs:44-53`（`ShouldCancel`）的教训（线上出现过每秒 2800 次取消的循环）
//   · 「开局时预下载下一首、出结算画面时导入」← 上游 README；本仓不用为此写代码，导入本来就被游玩闸门挡到结算页（`src/storage/importGate.ts`）。
// 偏离：一次只预下载 1 张（上游整池预下），无视频版优先由下载管理沿用 `listingNoVideo`；漫游下载的集合在历史里标 `viaRoam`（只标记，不自动删）。

import { appendOnly, rankCandidates, seededRandom, type RankContext } from './rank.ts'
import type { ListingCard } from '../mirror/types.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { RoamHistory, RoamHistoryEntry, RoamHistoryInput } from './history.ts'
import type { CandidatePool, WaterResult } from './pool.ts'
import { EMPTY_PROFILE, type RoamProfile } from './profile.ts'
import type { RoamCard, RoamFilters, RoamPlayInfo, RoamSet } from './types.ts'

export type NextPhase = 'none' | 'preparing' | 'ready' | 'failed'
/** `cancelled`（#87 PR-C）：下载中被玩家取消（通知卡的关闭钮走 `downloadManager.cancel`），不是失败：界面回到空闲，不报「下载失败」。 */
export type PlayResult = 'started' | 'failed' | 'cancelled' | 'ignored'

/** 下载管理（`DownloadManager`）里漫游用得到的那一部分。`source` 让 PR-B 把漫游下载和谱面列表的 `presentAfterDownload` 隔开。 */
export interface RoamDownloads {
  /** 返回的 promise 在这一次结束（成功、失败、取消）时完成，不抛错；对同一集合重复请求返回同一次下载。成败看库里有没有，不看它。 */
  request(card: ListingCard, source: 'roam'): Promise<void>
  cancel(setId: number): void
  viewOf(setId: number): RoamDownloadView | null
  subscribe(listener: (setId: number, view: RoamDownloadView | null) => void): () => void
}

export interface RoamDownloadView {
  readonly phase: 'queued' | 'downloading' | 'importing' | 'failed'
  /** 0..1；不知道总大小时为 `null`。 */
  readonly progress: number | null
}

export interface RoamSessionSnapshot {
  readonly list: readonly RoamCard[]
  readonly current: RoamCard | null
  readonly skippedSetIds: readonly number[]
  readonly playedSetIds: readonly number[]
  readonly downloadedSetIds: readonly number[]
}

export interface RoamSession {
  list(): readonly RoamCard[]
  current(): RoamCard | null
  /** 结算页 Next 的状态：`preparing` 时带下载进度（0..1，未知为 `null`）。 */
  nextPhase(): { phase: NextPhase; progress: number | null }
  /** 最近一次开局的 mod 缩写（漫游浮层与结算页显示用）；引擎只原样保存。 */
  activeMods(): readonly string[]
  /** 还没给过玩家的达标候选数（候选池的水位判据）。 */
  freshQualified(): number
  /** 向池要水，再把列表补满（只加不换）。 */
  fill(signal?: AbortSignal): Promise<WaterResult>
  /** #87：只用池里已有的、没给过的严格达标候选补列表（不放宽、不动用垫底档，那两档要等补给放弃之后）；不向池要水。池每落一页调一次。 */
  topUp(): void
  /** #87 PR-C：漫游台切了模式（工具栏的模式图标）：列表里别的模式的卡撤下，指向它们的预下载取消。模式是漫游台的「频道」，不是一项偏好；
   *  其余条件仍是只加不换。不向池要水，调用方随后 `fill()`。 */
  retainMode(): void
  /** 把快照里的列表摆回来；不发任何请求。 */
  restore(): Promise<void>
  /** ▶：没下载就先下载（来源 roam），导入完再 present `{ beatmapId, start: true }`。 */
  play(beatmapId: number): Promise<PlayResult>
  skip(beatmapId: number): Promise<void>
  /** 开局：命中 current 就预下载下一张。 */
  onGameplayStarted(info: RoamPlayInfo): void
  /** 结算：命中 current 就标已玩、写历史、移出列表。 */
  onResults(info: RoamPlayInfo): Promise<void>
  /** 结算页的 Next：预下载的那张好了就直接开；还在下载就等；失败就跳过换下一张。 */
  next(): Promise<PlayResult>
  listHistory(): Promise<RoamHistoryEntry[]>
  subscribe(listener: () => void): () => void
  dispose(): void
}

export interface RoamSessionDeps {
  /** 只用到补水与取总池。 */
  pool: Pick<CandidatePool, 'ensureWater' | 'sets'> & Partial<Pick<CandidatePool, 'rearm'>>
  /** 本地成绩 ⋈ 库 meta 的画像（调用方自己读 IndexedDB，再 `buildProfile`）。 */
  loadProfile(): Promise<RoamProfile>
  /** 每次现读。 */
  filters(): RoamFilters
  /** 只在创建时抽一个种子；排序用从它派生的序列。 */
  random(): number
  downloads: RoamDownloads
  /** 库里已有的在线集合号。 */
  localSetIds(): ReadonlySet<number>
  findLibrarySetId(onlineSetId: number): Promise<string | null>
  /** 写「呈现谱面」信箱。 */
  present(librarySetId: string, options: { beatmapId: number; md5: string; start: true }): void
  snapshots: KvStore<RoamSessionSnapshot>
  history: RoamHistory
  now(): number
}

const SNAPSHOT_KEY = 'current'

/** 漫游集合 -> 下载管理要的 `ListingCard`。 */
export function listingCardOf(set: RoamSet): ListingCard {
  return {
    setId: set.setId,
    title: set.title,
    titleUnicode: set.titleUnicode,
    artist: set.artist,
    artistUnicode: set.artistUnicode,
    creator: set.creator,
    status: set.status,
    hasVideo: set.hasVideo,
    difficulties: set.difficulties.map((d) => ({ mode: d.mode, version: d.version, stars: d.stars })),
    coverUrl: set.coverUrl,
    previewUrl: set.previewUrl,
  }
}

const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number')
const isCard = (v: unknown): v is RoamCard => {
  const c = v as RoamCard | null
  return typeof c === 'object' && c !== null && typeof c.set?.setId === 'number' && typeof c.diff?.beatmapId === 'number'
}
function isSnapshot(v: unknown): v is RoamSessionSnapshot {
  const s = v as RoamSessionSnapshot | null
  return (
    typeof s === 'object' && s !== null && Array.isArray(s.list) && s.list.every(isCard) && (s.current === null || isCard(s.current)) &&
    isNumArray(s.skippedSetIds) && isNumArray(s.playedSetIds) && isNumArray(s.downloadedSetIds)
  )
}

export function createRoamSession(deps: RoamSessionDeps): RoamSession {
  let list: RoamCard[] = []
  let cur: RoamCard | null = null
  const skipped = new Set<number>()
  const played = new Set<number>()
  /** 漫游请求过下载的集合（含预下载）：历史里标 `viaRoam`。 */
  const downloaded = new Set<number>()
  let profile: RoamProfile = EMPTY_PROFILE
  let profileStale = true
  let lastWater: WaterResult = 'full'
  let mods: readonly string[] = []
  let target: RoamCard | null = null
  let phase: NextPhase = 'none'
  let prefetchToken = 0
  let playToken = 0
  const seed = Math.floor(deps.random() * 2 ** 31)
  const listeners = new Set<() => void>()
  /** #87：作废之后（设置里删全部）不再写快照、历史，也不再开局：在途的操作落地时不把刚清掉的库写回去。 */
  let disposed = false

  const notify = (): void => {
    for (const l of [...listeners]) l()
  }
  const unsubscribeDownloads = deps.downloads.subscribe((setId) => {
    if (target?.set.setId === setId) notify()
  })

  const persist = (): void => {
    if (disposed) return
    const snapshot: RoamSessionSnapshot = { list, current: cur, skippedSetIds: [...skipped], playedSetIds: [...played], downloadedSetIds: [...downloaded] }
    // 写失败已由存储边界上报（出卡片）；快照只是方便，丢了不影响会话，这里只接住拒绝。
    void deps.snapshots.set(SNAPSHOT_KEY, snapshot).catch(() => {})
  }
  const changed = (): void => {
    persist()
    notify()
  }

  /** `retainMode` 上一次见到的模式（换了才让池重新翻）。 */
  let lastMode = deps.filters().mode
  const sameCard = (a: RoamCard, b: RoamCard): boolean => a.diff.beatmapId === b.diff.beatmapId
  const cardOf = (beatmapId: number): RoamCard | null => list.find((c) => c.diff.beatmapId === beatmapId) ?? (cur?.diff.beatmapId === beatmapId ? cur : null)
  const matches = (info: RoamPlayInfo, card: RoamCard): boolean =>
    (info.md5 !== '' && info.md5 === card.diff.md5) || (info.beatmapId !== undefined && info.beatmapId === card.diff.beatmapId)

  function rankContext(relaxTags: boolean): RankContext {
    return {
      filters: deps.filters(),
      profile,
      excludeSetIds: new Set([...list.map((c) => c.set.setId), ...(cur ? [cur.set.setId] : []), ...skipped]),
      spentSetIds: new Set([...deps.localSetIds(), ...played]),
      random: seededRandom(seed),
      relaxTags,
    }
  }

  /** 补位顺序（上游）：没给过的严格条件 -> 放宽 tag -> 给过的严格 -> 给过的放宽。只有补给放弃之后才动用后三档。 */
  function refill(allowFallback: boolean): void {
    const pool = deps.pool.sets()
    const strict = rankCandidates(pool, rankContext(false))
    let ordered = strict.filter((c) => c.tier === 'fresh')
    if (allowFallback) {
      const relaxed = rankCandidates(pool, rankContext(true))
      ordered = [...ordered, ...relaxed.filter((c) => c.tier === 'fresh'), ...strict.filter((c) => c.tier === 'spent'), ...relaxed.filter((c) => c.tier === 'spent')]
    }
    const next = appendOnly(list, ordered, deps.filters().listSize)
    if (next.length !== list.length) {
      list = next
      changed()
    }
  }

  async function recordHistory(card: RoamCard, outcome: RoamHistoryInput['outcome'], extra: { viaRoam: boolean; mods?: readonly string[] }): Promise<void> {
    const entry: RoamHistoryInput = {
      beatmapId: card.diff.beatmapId,
      setId: card.set.setId,
      md5: card.diff.md5,
      title: card.set.title,
      artist: card.set.artist,
      version: card.diff.version,
      stars: card.diff.stars,
      mode: card.diff.mode,
      at: deps.now(),
      outcome,
      viaRoam: extra.viaRoam,
      ...(extra.mods === undefined ? {} : { mods: extra.mods }),
    }
    if (disposed) return
    try {
      await deps.history.record(entry)
    } catch (error) {
      // 历史只是记录：写不进去（存储失败已由存储边界上报）不该拦住开局。
      console.error('[roam] could not write the history entry', error)
    }
  }

  function clearTarget(): void {
    target = null
    phase = 'none'
    prefetchToken += 1
  }

  /** 预下载 current 之后的第一张（一次只一张）。 */
  function prefetch(): void {
    if (cur === null) return
    const playing = cur
    const index = list.findIndex((c) => sameCard(c, playing))
    const after = index >= 0 ? list.slice(index + 1) : list
    const next = after.find((c) => c.set.setId !== playing.set.setId) ?? list.find((c) => c.set.setId !== playing.set.setId)
    if (next === undefined) {
      clearTarget()
      notify()
      return
    }
    // 同一张已经在备或备好或失败过：不重来（失败一次不自动重试，免得失败即重试的死循环）。
    if (target !== null && sameCard(target, next)) return
    if (target !== null && phase === 'preparing' && target.set.setId !== next.set.setId) deps.downloads.cancel(target.set.setId)
    clearTarget()
    target = next
    if (deps.localSetIds().has(next.set.setId)) {
      phase = 'ready'
      notify()
      return
    }
    phase = 'preparing'
    downloaded.add(next.set.setId)
    changed()
    const token = prefetchToken
    void deps.downloads
      .request(listingCardOf(next.set), 'roam')
      .then(() => deps.findLibrarySetId(next.set.setId))
      .then(async (libraryId) => {
        if (token !== prefetchToken) return
        phase = libraryId === null ? 'failed' : 'ready'
        notify()
        // 进了库就记一笔：玩家可能不玩它（直接退出），「漫游下载的」标记不能漏。
        if (libraryId !== null) await recordHistory(next, 'recommended', { viaRoam: true })
      })
      .catch((error: unknown) => {
        console.error('[roam] preparing the next map failed', error)
        if (token !== prefetchToken) return
        phase = 'failed'
        notify()
      })
  }

  const session: RoamSession = {
    list: () => list,
    current: () => cur,
    nextPhase: () => ({ phase, progress: phase === 'preparing' && target !== null ? (deps.downloads.viewOf(target.set.setId)?.progress ?? null) : null }),
    activeMods: () => mods,

    freshQualified: () => rankCandidates(deps.pool.sets(), rankContext(false)).filter((c) => c.tier === 'fresh').length,

    async fill(signal) {
      if (profileStale) {
        profile = await deps.loadProfile()
        profileStale = false
      }
      refill(false)
      const status = await deps.pool.ensureWater(signal)
      lastWater = status
      refill(status !== 'full')
      return status
    },

    topUp() {
      refill(false)
    },

    retainMode() {
      const mode = deps.filters().mode
      if (mode !== lastMode) deps.pool.rearm?.()
      lastMode = mode
      const kept = list.filter((c) => c.diff.mode === mode)
      if (kept.length === list.length) return
      list = kept
      if (target !== null && target.diff.mode !== mode) {
        if (phase === 'preparing') deps.downloads.cancel(target.set.setId)
        clearTarget()
      }
      changed()
    },

    async restore() {
      const snapshot = await deps.snapshots.get(SNAPSHOT_KEY)
      if (!isSnapshot(snapshot) || list.length > 0 || cur !== null) return
      list = [...snapshot.list]
      cur = snapshot.current
      for (const id of snapshot.skippedSetIds) skipped.add(id)
      for (const id of snapshot.playedSetIds) played.add(id)
      for (const id of snapshot.downloadedSetIds) downloaded.add(id)
      notify()
    },

    async play(beatmapId) {
      const card = cardOf(beatmapId)
      if (card === null) return 'ignored'
      const token = ++playToken
      cur = card
      const setId = card.set.setId
      const local = deps.localSetIds().has(setId)
      // 玩的就是预下载的那张：目标被消费，但它的下载不取消。
      if (target !== null && target.set.setId === setId) clearTarget()
      if (!local) downloaded.add(setId)
      changed()
      await recordHistory(card, 'recommended', { viaRoam: downloaded.has(setId) })
      if (!local) {
        await deps.downloads.request(listingCardOf(card.set), 'roam')
        if (token !== playToken) return 'ignored'
      }
      const libraryId = await deps.findLibrarySetId(setId)
      if (token !== playToken) return 'ignored'
      if (libraryId === null) {
        // 下载管理的取消分支把状态清回空闲（`setView(setId, null)`），失败分支停在 `failed`：库里没有它、状态又是空闲，就是玩家取消的。
        return !local && deps.downloads.viewOf(setId) === null && !deps.localSetIds().has(setId) ? 'cancelled' : 'failed'
      }
      deps.present(libraryId, { beatmapId, md5: card.diff.md5, start: true })
      return 'started'
    },

    async skip(beatmapId) {
      const card = cardOf(beatmapId)
      if (card === null) return
      const setId = card.set.setId
      list = list.filter((c) => !sameCard(c, card))
      skipped.add(setId)
      if (cur !== null && sameCard(cur, card)) {
        cur = null
        playToken += 1
        if (deps.downloads.viewOf(setId) !== null) deps.downloads.cancel(setId)
      }
      if (target !== null && target.set.setId === setId) {
        if (phase === 'preparing') deps.downloads.cancel(setId)
        clearTarget()
      }
      refill(lastWater !== 'full')
      changed()
      await recordHistory(card, 'skipped', { viaRoam: downloaded.has(setId) })
    },

    onGameplayStarted(info) {
      mods = info.mods
      notify()
      if (cur !== null && matches(info, cur)) prefetch()
    },

    async onResults(info) {
      if (cur === null || !matches(info, cur)) return
      const card = cur
      cur = null
      list = list.filter((c) => !sameCard(c, card))
      played.add(card.set.setId)
      profileStale = true
      refill(lastWater !== 'full')
      changed()
      await recordHistory(card, 'played', { viaRoam: downloaded.has(card.set.setId), mods: info.mods })
    },

    async next() {
      const firstPlayable = (): RoamCard | null => list.find((c) => cur === null || !sameCard(c, cur)) ?? null
      let chosen: RoamCard | null = target !== null && list.some((c) => sameCard(c, target!)) ? target : null
      if (chosen !== null && phase === 'failed') {
        await session.skip(chosen.diff.beatmapId)
        chosen = null
      }
      chosen ??= firstPlayable()
      if (chosen === null) {
        await session.fill()
        chosen = firstPlayable()
      }
      if (chosen === null) return 'ignored'
      const result = await session.play(chosen.diff.beatmapId)
      if (result === 'started') await session.fill()
      return result
    },

    listHistory: () => deps.history.list(),

    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    dispose() {
      disposed = true
      playToken += 1
      unsubscribeDownloads()
      listeners.clear()
      clearTarget()
    },
  }
  return session
}
