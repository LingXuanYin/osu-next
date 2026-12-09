// #87 漫游会话：一条只进不退的「流」。`list[0]` 是在播（on air）的卡，`list[1..]` 是接下来的；玩过、跳过的卡进 `consumed`，本会话不再出现。
// 会话的生命期只在内存里；快照只用来在用户再次打开漫游时把列表摆回来（`restore` 不发任何请求）。网络、库、信箱、存储、时钟、随机数都由调用方注入，
// 本文件不 import 任何 `.svelte`，不直接调 `fetch`。
//
// 流游标（#87 跟进）：唯一的修改入口是 `advance(card, outcome)`：把卡移出列表、记进 `consumed`、补位、存快照、通知。调用方：
//   · 结算（`onResults`）：任何一类局（实况、Autoplay）都算，只有看回放不算（`App.svelte` 的 `roamHookApplies`）；
//   · 跳过（舞台的「换一首」、结算页 Next 时预下载失败的那张）。
// 暂停菜单退出、失败后退出、过渡屏 Esc 不前进（`abandon`）：卡留在台上，标「试过」。`next()` 就是开 `list[0]`（前进已在结算时发生）。
// `playing` 是正在跑的那一局开自哪张卡；巡航记录的「再玩一次」不经引擎，`playing` 为空，游标不动。
//
// 移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · 两档候选与补位顺序（没给过的严格条件 -> 放宽 tag -> 库里已有的）← `MainWindow.xaml.cs:1840-1880`（`publishPoolAsync` 里的 fresh / spent 分档与补位）
//   · 只加不换：补进列表只从尾部加，已上屏的卡只在玩过 / 跳过时离开 ← `MainWindow.xaml.cs:1973-2012`（`fillPool`）
//   · 预下载的目标与优先级（正在玩 / 已预约的下一首优先；失败过一次不自动重试，免得失败即重试的死循环）← `Services/PoolDownloadPlanner.cs:15-60`
//   · 在途下载该不该取消，判据是「卡片是否还在列表里」而不是「待下载清单」← `Services/PoolDownloadPlanner.cs:44-53`（`ShouldCancel`）的教训（线上出现过每秒 2800 次取消的循环）
//   · 「开局时预下载下一首、出结算画面时导入」← 上游 README；本仓不用为此写代码，导入本来就被游玩闸门挡到结算页（`src/storage/importGate.ts`）。
// 偏离：一次只预下载 1 张（上游整池预下），无视频版优先由下载管理沿用 `listingNoVideo`；漫游下载的集合在历史里标 `viaRoam`。
// 有意偏离官方，见 #87：本会话玩过、跳过的集合永不再给（上游把给过的作为最后一档再给，`MainWindow.xaml.cs:1843-1880`）；池耗尽时显示空状态。
// #120（有意偏离官方，见 #87）：玩过、辅助、跳过之后异步重读画像（含漫游历史：口味、跨会话去重、跳过的负反馈，`profile.ts`），按新口味重排列表的尾部
// （`rerankTail`）：在播的卡、预下载的目标、在下的与已在漫游缓存里的卡原位不动，玩家听着的、下好的都不闪。上游只加不换（`MainWindow.xaml.cs:1973-2012`）。
// #216：画像有「主人」（`profileOwner`：没登录或仅本地来源是 offline，登录后是那位 osu! 用户），台上的卡按哪一位的画像挑的记在会话与快照里。
// 主人换了（登录、启动时恢复登录、退出、来源在仅本地与在线 / 混合之间切换；带着游客时期的快照进来）或登录浮层点了刷新，调用方（漫游台）先更新自动星级，
// 再 `reprofile()`：重读画像、池重新翻，台上不合新条件、新画像的旧卡撤下（在播的 `list[0]`、已经开局的、开局时预下载的不动），按新画像重排、补满。
// 有意偏离「只加不换」：登录前的卡是按没有官方成绩的画像挑的，留着它们，登录之后台上还是登录前的推荐。
// #218：调谐（探索度、星级、时长、tag、键数、长条、自动星级）改了，漫游台调 `retune()`：与 `reprofile()` 同一套撤卡、重排、补卡（`reseat`），不重读画像；
// 只钉在播的 `list[0]`、正在跑的局、开局时预下载的目标——被动预下载进漫游缓存的卡、在下的卡不钉（以前它们钉在原位，从探索度 100% 调回 0% 之后
// 「下一首」还是那几张「换换口味」）。离开列表的在途下载由预下载窗口取消（`prefetch.ts`：判据是卡还在不在列表里）。本仓自己的接线缺陷，不是偏离出处。

import { appendOnly, favoriteMappers, rankCandidates, rerankTail, seededRandom, type RankContext } from './rank.ts'
import { eligible } from './filter.ts'
import type { ListingCard } from '../mirror/types.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { RoamHistory, RoamHistoryEntry, RoamHistoryInput } from './history.ts'
import type { CandidatePool, WaterResult } from './pool.ts'
import { EMPTY_PROFILE, type RoamProfile } from './profile.ts'
import type { RoamAssistStats, RoamCard, RoamFilters, RoamPlayInfo, RoamSet } from './types.ts'

export type NextPhase = 'none' | 'preparing' | 'ready' | 'failed'
/** `cancelled`（#87 PR-C）：下载中被玩家取消（通知卡的关闭钮走 `downloadManager.cancel`），不是失败：界面回到空闲，不报「下载失败」。 */
export type PlayResult = 'started' | 'failed' | 'cancelled' | 'ignored'
/** 卡离开流的原因。`listened`：漫游电台把它整首放完了（`radio.ts`）。`assisted` / `auto`：电台自动接过手的一局（混合 / 一个物件都没手打，`roam/humanSegmentStats.ts`）。 */
export type ConsumeOutcome = 'played' | 'skipped' | 'listened' | 'assisted' | 'auto'

/** 下载管理（`DownloadManager`）里漫游用得到的那一部分。`source` 让 PR-B 把漫游下载和谱面列表的 `presentAfterDownload` 隔开。 */
export interface RoamDownloads {
  /** 返回的 promise 在这一次结束（成功、失败、取消）时完成，不抛错；对同一集合重复请求返回同一次下载。成败看「可用」里有没有，不看它。 */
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

/** 快照（第 2 版）：在播与接下来的卡、本会话消费过的集合、试过的集合、漫游请求过下载的集合。 */
export interface RoamSessionSnapshot {
  readonly version: 2
  readonly list: readonly RoamCard[]
  readonly consumedSetIds: readonly number[]
  readonly triedSetIds: readonly number[]
  readonly downloadedSetIds: readonly number[]
  /** #216：台上的卡是按哪一位的画像挑的（`profileOwner`）。修复前的快照没有这一项，按 offline 算。 */
  readonly profileOwner?: string
}

/** #216：没登录、或来源是仅本地（读不到官方 Best）时画像的主人。 */
export const OFFLINE_PROFILE_OWNER = 'offline'

/** 第 1 版快照（游标改写之前）：`played` 与 `skipped` 合进 `consumed`，`current` 丢掉（刷新后没有在跑的局）。 */
interface LegacySnapshot {
  readonly list: readonly RoamCard[]
  readonly current: RoamCard | null
  readonly skippedSetIds: readonly number[]
  readonly playedSetIds: readonly number[]
  readonly downloadedSetIds: readonly number[]
}

export interface RoamSession {
  /** `list[0]` 是在播的卡。 */
  list(): readonly RoamCard[]
  /** 正在跑的那一局开自哪张卡；没有在跑的漫游局时为 `null`。 */
  playing(): RoamCard | null
  /** 本会话玩过、跳过的集合（永不再给）。 */
  consumedSetIds(): ReadonlySet<number>
  /** 开过局、但没打到结算就退出的集合（卡留在台上，标「试过」）。 */
  triedSetIds(): ReadonlySet<number>
  /** 此刻要留在漫游缓存里的集合：在播的卡、正在跑的局、开局时预下载的下一张（缓存的 LRU 不淘汰它们）。 */
  holdSetIds(): number[]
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
   *  其余条件仍是只加不换。不向池要水，调用方随后 `fill()`。#199：谱面来源同样是频道：换了来源档，列表里这一档不收的卡一起撤下（`sourceAllows`）。 */
  retainMode(): void
  /** 把快照里的列表摆回来；不发任何请求。 */
  restore(): Promise<void>
  /** #216：台上的卡是按另一位主人的画像挑的（登录、退出、来源换档之后，或摆回了游客时期的快照）。 */
  profileOutdated(): boolean
  /** #216：重读画像（调用方先把自动星级写进过滤条件）、池重新翻；台上不合新条件、新画像的卡撤下（在播的 `list[0]`、开局的、预下载的不动），
   *  按新画像重排，再用池里已有的补。不向池要水，调用方随后 `fill()`。
   *  #217 `keepOnAir: false`：`list[0]` 此刻并没有在响（刷新页面后摆回的旧快照，或那首已经停了、换了），它不合新画像也撤；缺省 `true`。 */
  reprofile(options?: { readonly keepOnAir?: boolean }): Promise<void>
  /** #218：调谐改了（调用方已把新条件写进设置）：台上不合新条件的卡撤下，`list[1..]` 按新条件重排（只钉在播的 `list[0]`、开局的、开局时预下载的；
   *  被动预下载进缓存的不钉），再用池里已有的补；池重新翻（清放弃冷却）。不重读画像、不向池要水，调用方随后 `fill()`。 */
  retune(): void
  /** #218：此刻画像里的常打谱师（按谱师捞候选用，`query.ts`），最多 `limit` 位。 */
  favoriteMappers(limit: number): string[]
  /** ▶：不可用（库里、缓存里都没有）就先下载（来源 roam），好了再 present `{ beatmapId, start: true }`。 */
  play(beatmapId: number): Promise<PlayResult>
  skip(beatmapId: number): Promise<void>
  /** #87 电台：在播的这张整首放完了，按「听过」前进一格。有一局正开在它上面时不动（那张正要开局）。 */
  listen(beatmapId: number): Promise<void>
  /** #87 预下载窗口（`prefetch.ts`）替会话下了这一集：历史里照样标「漫游下载的」。 */
  noteDownload(onlineSetId: number): void
  /** 在跑的那一局没到结算就离开（暂停菜单退出、失败后退出、过渡屏 Esc）：不前进，卡留在台上标「试过」。 */
  abandon(): void
  /** 开局：命中 playing 就预下载下一张。 */
  onGameplayStarted(info: RoamPlayInfo): void
  /** 结算：命中 playing 就前进（`played`）、写历史（`untracked` 的街机局只前进）。 */
  onResults(info: RoamPlayInfo): Promise<void>
  /** 结算页的 Next：开 `list[0]`。它是预下载失败的那张就先跳过它；还在下载就等。 */
  next(): Promise<PlayResult>
  listHistory(): Promise<RoamHistoryEntry[]>
  subscribe(listener: () => void): () => void
  dispose(): void
}

export interface RoamSessionDeps {
  /** 只用到补水与取总池。 */
  pool: Pick<CandidatePool, 'ensureWater' | 'sets'> & Partial<Pick<CandidatePool, 'rearm'>>
  /** 本地成绩 ⋈ 库 meta（#120 再加漫游历史）的画像（调用方自己读 IndexedDB，再 `buildProfile`）。 */
  loadProfile(): Promise<RoamProfile>
  /** #120：这一集已经下好放在漫游缓存里（预下载窗口下的）：重排时原位不动。缺省都不算。 */
  keepInPlace?(onlineSetId: number): boolean
  /** 每次现读。 */
  filters(): RoamFilters
  /** 只在创建时抽一个种子；排序用从它派生的序列。 */
  random(): number
  downloads: RoamDownloads
  /** 谱面库里已有的在线集合号（排序时算 spent，垫底）。 */
  localSetIds(): ReadonlySet<number>
  /** 在线集合号 → 能开局的那一份的 id（库 id 或缓存 id，`src/storage/setSource.ts` 两边都认）；都没有为 `null`（要下载）。 */
  findSet(onlineSetId: number): Promise<string | null>
  /** 写「呈现谱面」信箱。 */
  present(setId: string, options: { beatmapId: number; md5: string; start: true }): void
  /** 流前进了一格（本趟的「第 N 首」据此计数）。 */
  onAdvance?(card: RoamCard, outcome: ConsumeOutcome): void
  /** #87：开局时能不能预下载这一集（预下载窗口的预算，`prefetch.ts`）。缺省都能。缓存上限 1 时窗口只有在播的那张，开局时不再下下一张。 */
  mayPrefetch?(onlineSetId: number): boolean
  /** #199：这张卡此刻的谱面来源档收不收（仅本地只收库里有的，`localSource.ts` 的 `cardFitsSource`）。缺省都收。 */
  sourceAllows?(card: RoamCard): boolean
  /** #216：此刻画像的主人（每次现读）。缺省 `OFFLINE_PROFILE_OWNER`。 */
  profileOwner?(): string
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
    typeof s === 'object' && s !== null && s.version === 2 && Array.isArray(s.list) && s.list.every(isCard) &&
    isNumArray(s.consumedSetIds) && isNumArray(s.triedSetIds) && isNumArray(s.downloadedSetIds)
  )
}
function isLegacySnapshot(v: unknown): v is LegacySnapshot {
  const s = v as LegacySnapshot | null
  return (
    typeof s === 'object' && s !== null && Array.isArray(s.list) && s.list.every(isCard) && (s.current === null || isCard(s.current)) &&
    isNumArray(s.skippedSetIds) && isNumArray(s.playedSetIds) && isNumArray(s.downloadedSetIds)
  )
}

/** 读回来的快照（任一版本）→ 第 2 版；形状不对为 `null`。旧版的「玩过」「跳过」合进 `consumed`，列表里已被消费的卡撤掉（旧版会把玩过的集合再补回列表）。 */
export function normalizeSnapshot(raw: unknown): RoamSessionSnapshot | null {
  if (isSnapshot(raw)) return raw
  if (!isLegacySnapshot(raw)) return null
  const consumed = [...new Set([...raw.playedSetIds, ...raw.skippedSetIds])]
  const gone = new Set(consumed)
  return { version: 2, list: raw.list.filter((c) => !gone.has(c.set.setId)), consumedSetIds: consumed, triedSetIds: [], downloadedSetIds: [...raw.downloadedSetIds] }
}

export function createRoamSession(deps: RoamSessionDeps): RoamSession {
  let list: RoamCard[] = []
  let playing: RoamCard | null = null
  const consumed = new Set<number>()
  const tried = new Set<number>()
  /** 漫游请求过下载的集合（含预下载）：历史里标 `viaRoam`。 */
  const downloaded = new Set<number>()
  let profile: RoamProfile = EMPTY_PROFILE
  let profileStale = true
  let lastWater: WaterResult = 'full'
  let mods: readonly string[] = []
  /** 开局时预下载的那张（`playing` 之后的第一张；结算前进之后它就是 `list[0]`）。 */
  let target: RoamCard | null = null
  let phase: NextPhase = 'none'
  let prefetchToken = 0
  let playToken = 0
  const seed = Math.floor(deps.random() * 2 ** 31)
  const listeners = new Set<() => void>()
  /** #87：作废之后（设置里删全部）不再写快照、历史，也不再开局：在途的操作落地时不把刚清掉的库写回去。 */
  let disposed = false
  const ownerNow = (): string => deps.profileOwner?.() ?? OFFLINE_PROFILE_OWNER
  /** #216：台上的卡是按哪一位主人的画像挑的。空列表按此刻的主人算。 */
  let listOwner = ownerNow()

  const notify = (): void => {
    for (const l of [...listeners]) l()
  }
  const unsubscribeDownloads = deps.downloads.subscribe((setId) => {
    if (target?.set.setId === setId) notify()
  })

  const persist = (): void => {
    if (disposed) return
    const snapshot: RoamSessionSnapshot = { version: 2, list, consumedSetIds: [...consumed], triedSetIds: [...tried], downloadedSetIds: [...downloaded], profileOwner: listOwner }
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
  const cardOf = (beatmapId: number): RoamCard | null => list.find((c) => c.diff.beatmapId === beatmapId) ?? null
  const matches = (info: RoamPlayInfo, card: RoamCard): boolean =>
    (info.md5 !== '' && info.md5 === card.diff.md5) || (info.beatmapId !== undefined && info.beatmapId === card.diff.beatmapId)

  /** `listed`：排除的列表里的卡（缺省整张列表；重排时只排除钉住的）。 */
  function rankContext(relaxTags: boolean, listed: readonly RoamCard[] = list): RankContext {
    return {
      filters: deps.filters(),
      profile,
      excludeSetIds: new Set([...listed.map((c) => c.set.setId), ...(playing ? [playing.set.setId] : []), ...consumed]),
      spentSetIds: deps.localSetIds(),
      random: seededRandom(seed),
      relaxTags,
    }
  }

  /** 补位顺序（上游）：没给过的严格条件 -> 放宽 tag -> 库里已有的严格 -> 库里已有的放宽。只有补给放弃之后才动用后三档。 */
  function rankedForList(allowFallback: boolean, listed: readonly RoamCard[] = list): RoamCard[] {
    const pool = deps.pool.sets()
    const strict = rankCandidates(pool, rankContext(false, listed))
    let ordered = strict.filter((c) => c.tier === 'fresh')
    if (allowFallback) {
      const relaxed = rankCandidates(pool, rankContext(true, listed))
      ordered = [...ordered, ...relaxed.filter((c) => c.tier === 'fresh'), ...strict.filter((c) => c.tier === 'spent'), ...relaxed.filter((c) => c.tier === 'spent')]
    }
    return ordered
  }

  function refill(allowFallback: boolean): void {
    const next = appendOnly(list, rankedForList(allowFallback), deps.filters().listSize)
    if (next.length !== list.length) {
      list = next
      changed()
    }
  }

  /** #120：重排时原位不动的卡：在播的（`list[0]`）、正在开局的、预下载的目标、下载管理里有状态的（排队、在下、导入、失败过）、已在漫游缓存里的。 */
  function pinnedInPlace(card: RoamCard, index: number): boolean {
    return (
      index === 0 ||
      (playing !== null && sameCard(playing, card)) ||
      (target !== null && sameCard(target, card)) ||
      deps.downloads.viewOf(card.set.setId) !== null ||
      deps.keepInPlace?.(card.set.setId) === true
    )
  }

  /** #120：按此刻的画像重排列表的尾部（钉住的原位不动；#218 `retune` 只钉 `held`）。 */
  function rerank(isPinned: (card: RoamCard, index: number) => boolean = pinnedInPlace): void {
    if (list.length <= 1) return
    const pinned = list.filter((c, i) => isPinned(c, i))
    const next = rerankTail(list, rankedForList(lastWater !== 'full', pinned), isPinned)
    if (next.length === list.length && next.every((c, i) => c === list[i])) return
    list = next
    changed()
  }

  /** #216 / #218：在播的（`keepOnAir` 时）、已经开局的、开局时预下载的那张。 */
  const heldBy = (keepOnAir: boolean) => (c: RoamCard, i: number): boolean =>
    (keepOnAir && i === 0) || (playing !== null && sameCard(playing, c)) || (target !== null && sameCard(target, c))

  /**
   * #216 / #218：池重新翻；台上不合此刻条件与画像的卡撤下（`held` 的不动），尾部按此刻的条件重排（`pinned` 的原位不动），再用池里已有的补。
   * `reprofile` 与 `retune` 共用。
   */
  function reseat(held: (c: RoamCard, i: number) => boolean, pinned: (c: RoamCard, i: number) => boolean): void {
    deps.pool.rearm?.()
    const f = deps.filters()
    const spentNow = (c: RoamCard): boolean => profile.avoidSetIds.has(c.set.setId) || (c.diff.md5 !== '' && profile.playedMd5.has(c.diff.md5))
    const fits = (c: RoamCard): boolean =>
      eligible(c.set, c.diff, f, { relaxIncludeTags: c.relaxed }) && deps.sourceAllows?.(c) !== false && (c.tier === 'spent' || !spentNow(c))
    list = list.filter((c, i) => held(c, i) || fits(c))
    rerank(pinned)
    refill(false)
    changed()
  }

  /** #120：前进之后重读画像（读的是存储，不挡前进），落地时还是同一份才重排；更晚的一次重读顶掉早的。 */
  let tasteToken = 0
  async function retaste(): Promise<void> {
    const my = ++tasteToken
    let next: RoamProfile
    try {
      next = await deps.loadProfile()
    } catch (error) {
      // 画像只影响顺序：读不出来就沿用旧的（存储失败已由存储边界上报）。
      console.error('[roam] reloading the taste profile failed', error)
      return
    }
    if (my !== tasteToken || disposed) return
    profile = next
    profileStale = false
    rerank()
  }

  async function recordHistory(card: RoamCard, outcome: RoamHistoryInput['outcome'], extra: { viaRoam: boolean; mods?: readonly string[]; assist?: RoamAssistStats; endedUnderAuto?: boolean }): Promise<void> {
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
      creator: card.set.creator,
      lengthSec: card.diff.lengthSec,
      keys: card.diff.keys,
      ...(extra.mods === undefined ? {} : { mods: extra.mods }),
      ...(extra.assist === undefined ? {} : { assist: extra.assist }),
      ...(extra.endedUnderAuto === true ? { endedUnderAuto: true as const } : {}),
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

  /** 唯一的修改入口：卡离开流（玩过 / 跳过），本会话不再出现。`untracked`（#160 S3 街机局）：只离开流，不写历史、不重读口味。 */
  async function advance(card: RoamCard, outcome: ConsumeOutcome, historyMods?: readonly string[], assist?: RoamAssistStats, endedUnderAuto?: boolean, untracked = false): Promise<void> {
    const setId = card.set.setId
    list = list.filter((c) => !sameCard(c, card))
    consumed.add(setId)
    tried.delete(setId)
    if (outcome === 'played' && !untracked) profileStale = true
    refill(lastWater !== 'full')
    changed()
    deps.onAdvance?.(card, outcome)
    if (untracked) return
    await recordHistory(card, outcome, { viaRoam: downloaded.has(setId), ...(historyMods === undefined ? {} : { mods: historyMods }), ...(assist === undefined ? {} : { assist }), endedUnderAuto })
    // #120：人做了选择（玩过、辅助、跳过）才重读口味、重排尾部；电台放完（听过）与纯自动的一局不是口味信号。不等它：前进不被存储读挡住。
    if (outcome === 'played' || outcome === 'assisted' || outcome === 'skipped') void retaste()
  }

  /** 预下载 playing 之后的第一张（一次只一张）。 */
  function prefetch(): void {
    if (playing === null) return
    const from = playing
    const next = list.find((c) => c.set.setId !== from.set.setId)
    if (next === undefined) {
      clearTarget()
      notify()
      return
    }
    // 同一张已经在备或备好或失败过：不重来（失败一次不自动重试，免得失败即重试的死循环）。
    if (target !== null && sameCard(target, next)) return
    if (target !== null && phase === 'preparing' && target.set.setId !== next.set.setId) deps.downloads.cancel(target.set.setId)
    clearTarget()
    if (deps.mayPrefetch?.(next.set.setId) === false) {
      // 预算不够（缓存上限太小）：不预下载，结算页 Next 时现下。
      notify()
      return
    }
    target = next
    phase = 'preparing'
    notify()
    const token = prefetchToken
    void deps
      .findSet(next.set.setId)
      .then(async (existing) => {
        if (token !== prefetchToken) return
        if (existing !== null) {
          // 库里或缓存里已经有：不下载。
          phase = 'ready'
          notify()
          return
        }
        downloaded.add(next.set.setId)
        changed()
        await deps.downloads.request(listingCardOf(next.set), 'roam')
        const setId = await deps.findSet(next.set.setId)
        if (token !== prefetchToken) return
        phase = setId === null ? 'failed' : 'ready'
        notify()
        // 下好了就记一笔：玩家可能不玩它（直接退出），「漫游下载的」标记不能漏。
        if (setId !== null) await recordHistory(next, 'recommended', { viaRoam: true })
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
    playing: () => playing,
    consumedSetIds: () => consumed,
    triedSetIds: () => tried,
    holdSetIds: () => [...new Set([...(list[0] ? [list[0].set.setId] : []), ...(playing ? [playing.set.setId] : []), ...(target ? [target.set.setId] : [])])],
    nextPhase: () => {
      const live = target !== null && list.some((c) => sameCard(c, target!))
      if (!live) return { phase: 'none', progress: null }
      return { phase, progress: phase === 'preparing' ? (deps.downloads.viewOf(target!.set.setId)?.progress ?? null) : null }
    },
    activeMods: () => mods,

    freshQualified: () => rankCandidates(deps.pool.sets(), rankContext(false)).filter((c) => c.tier === 'fresh').length,

    async fill(signal) {
      if (profileStale) {
        const owner = ownerNow()
        profile = await deps.loadProfile()
        profileStale = false
        // #216：列表还空着，接下来补的卡就是按这一位的画像挑的。
        if (list.length === 0) listOwner = owner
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
      const fits = (c: RoamCard): boolean => c.diff.mode === mode && deps.sourceAllows?.(c) !== false
      const kept = list.filter(fits)
      if (kept.length === list.length) return
      list = kept
      if (target !== null && !fits(target)) {
        if (phase === 'preparing') deps.downloads.cancel(target.set.setId)
        clearTarget()
      }
      changed()
    },

    async restore() {
      const snapshot = normalizeSnapshot(await deps.snapshots.get(SNAPSHOT_KEY))
      if (snapshot === null || list.length > 0 || consumed.size > 0 || playing !== null) return
      list = [...snapshot.list]
      listOwner = snapshot.profileOwner ?? OFFLINE_PROFILE_OWNER
      for (const id of snapshot.consumedSetIds) consumed.add(id)
      for (const id of snapshot.triedSetIds) tried.add(id)
      for (const id of snapshot.downloadedSetIds) downloaded.add(id)
      notify()
    },

    profileOutdated: () => listOwner !== ownerNow(),

    async reprofile(options = {}) {
      const keepOnAir = options.keepOnAir !== false
      const owner = ownerNow()
      const my = ++tasteToken
      let next: RoamProfile
      try {
        next = await deps.loadProfile()
      } catch (error) {
        // 同 `retaste`：画像读不出来就沿用旧的、台上的卡不动（存储失败已由存储边界上报）；主人不记成新的，下次进漫游台再试。
        console.error('[roam] reloading the taste profile after the account changed failed', error)
        return
      }
      if (my !== tasteToken || disposed) return
      profile = next
      profileStale = false
      listOwner = owner
      reseat(heldBy(keepOnAir), pinnedInPlace)
    },

    retune() {
      if (disposed) return
      const held = heldBy(true)
      reseat(held, held)
    },

    favoriteMappers: (limit) => favoriteMappers(profile, limit),

    async play(beatmapId) {
      const card = cardOf(beatmapId)
      if (card === null) return 'ignored'
      const token = ++playToken
      playing = card
      const setId = card.set.setId
      // 玩的就是预下载的那张：目标被消费，但它的下载不取消。
      if (target !== null && target.set.setId === setId) clearTarget()
      changed()
      let found = await deps.findSet(setId)
      if (token !== playToken || disposed) return 'ignored'
      const needsDownload = found === null
      if (needsDownload) {
        downloaded.add(setId)
        persist()
      }
      await recordHistory(card, 'recommended', { viaRoam: downloaded.has(setId) })
      if (needsDownload) {
        await deps.downloads.request(listingCardOf(card.set), 'roam')
        if (token !== playToken) return 'ignored'
        found = await deps.findSet(setId)
        if (token !== playToken || disposed) return 'ignored'
      }
      if (found === null) {
        // 下载管理的取消分支把状态清回空闲（`setView(setId, null)`），失败分支停在 `failed`：哪里都没有它、状态又是空闲，就是玩家取消的。
        return deps.downloads.viewOf(setId) === null ? 'cancelled' : 'failed'
      }
      deps.present(found, { beatmapId, md5: card.diff.md5, start: true })
      return 'started'
    },

    async skip(beatmapId) {
      const card = cardOf(beatmapId)
      if (card === null) return
      const setId = card.set.setId
      if (playing !== null && sameCard(playing, card)) {
        playing = null
        playToken += 1
        if (deps.downloads.viewOf(setId) !== null) deps.downloads.cancel(setId)
      }
      if (target !== null && target.set.setId === setId) {
        if (phase === 'preparing') deps.downloads.cancel(setId)
        clearTarget()
      }
      await advance(card, 'skipped')
    },

    async listen(beatmapId) {
      const card = cardOf(beatmapId)
      if (card === null) return
      if (playing !== null && sameCard(playing, card)) return
      await advance(card, 'listened')
    },

    noteDownload(onlineSetId) {
      if (downloaded.has(onlineSetId)) return
      downloaded.add(onlineSetId)
      persist()
    },

    abandon() {
      if (playing === null) return
      tried.add(playing.set.setId)
      playing = null
      changed()
    },

    onGameplayStarted(info) {
      mods = info.mods
      notify()
      if (playing !== null && matches(info, playing)) prefetch()
    },

    async onResults(info) {
      if (playing === null || !matches(info, playing)) return
      const card = playing
      playing = null
      // #87 D5：电台自动接过手的一局记 `assisted`（带手打段）或 `auto`；本趟「第 N 首」照样前进（Q9）。
      const outcome = info.outcome ?? 'played'
      // #160 S3：街机局只让卡离开流（Next、在播照常前进），漫游的画像与历史只读官方局。
      if (info.untracked === true) return advance(card, outcome, undefined, undefined, undefined, true)
      await advance(card, outcome, info.mods, outcome === 'assisted' ? info.assist : undefined, info.endedUnderAuto === true)
    },

    async next() {
      // 结算已经前进过：在播的就是下一首。`playing` 没清（这一局没对上结算）时绕开它，免得重开同一张。
      const onAir = (): RoamCard | null => list.find((c) => playing === null || !sameCard(c, playing)) ?? null
      let chosen = onAir()
      if (chosen !== null && target !== null && sameCard(chosen, target) && phase === 'failed') {
        await session.skip(chosen.diff.beatmapId)
        chosen = onAir()
      }
      if (chosen === null) {
        await session.fill()
        chosen = onAir()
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
      tasteToken += 1
      unsubscribeDownloads()
      listeners.clear()
      clearTarget()
    },
  }
  return session
}
