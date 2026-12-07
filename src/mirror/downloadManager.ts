// #31 下载管理：一次只下一个（SayoBot 的文档要求单图不要多线程，多图也别并行；Mino 一次下载扣 20 点配额），其余排队；
// 下载完把 `File` 交给现有的导入入口（`appImportFlow.importPickedFiles`，由外面注入），导入完刷新「库里已有」。
//
// 卡片上的状态（官方 `DownloadState`：NotDownloaded → Downloading → Importing → LocallyAvailable，`DownloadButton.cs:47-90`）：
// 这里只管前三段里的 queued / downloading / importing / failed，「库里已有」由调用方按 `localSetIds` 算。

import { t } from '../i18n/index.ts'
import { ListingStrings } from '../i18n/strings/listing.ts'
import { sourceLabel } from './adapters.ts'
import { DEFAULT_RETRY_DELAYS_MS, abortableSleep, isTransientFailure } from './downloadRetry.ts'
import type { AttemptEvent, DownloadOptions, DownloadOutcome } from './mirrorClient.ts'
import type { DownloadNote } from './policy.ts'
import { AllMirrorsFailedError, type ListingCard, type MirrorSetting, type SearchSourceId } from './types.ts'

export type DownloadPhase = 'queued' | 'downloading' | 'importing' | 'failed'

export interface DownloadView {
  readonly phase: DownloadPhase
  /** 0..1；不知道总大小时为 `null`。 */
  readonly progress: number | null
  /** 完整的说明：换了镜像、含视频更大、很慢、失败原因（悬停说明与通知卡用）。 */
  readonly message: string | null
  /** 卡片上那一行小字放得下的短版（卡片高度固定，只有一行）：换镜像时「X 失败，正在试 Y」，否则第一条说明，失败时「X、Y 都没有响应」。 */
  readonly summary: string | null
  /** #199：正在等下一轮自动重试时有值（`phase` 仍是 `downloading`，进度为 `null`）：第几轮、共几轮、这一轮前等多久（毫秒）。没在重试时没有这一项。 */
  readonly retry?: { readonly attempt: number; readonly of: number; readonly delayMs: number }
}

/** 通知通道的最小接口（实现接 `shell/notifications.ts`）。进度卡的 id 是 `download-<集合号>`。 */
export interface DownloadNotifier {
  progress(id: string, message: string, progress: { current: number; total: number }, onCancel: () => void): void
  /** 下载结束、导入接手：把下载进度卡收掉（导入自己会出一张卡）。 */
  dismiss(id: string): void
  cancelled(id: string): void
  error(message: string): void
}

export interface DownloadManagerDeps {
  download(card: ListingCard, options: DownloadOptions): Promise<DownloadOutcome>
  /** #87：带上请求的来源（导入时现读：漫游的请求被谱面列表再点一次就升级成 `listing`）与镜像给的在线集合号。
   *  漫游来源的进漫游缓存、不进谱面库（`appMirror.ts`），缓存按这个集合号建索引。 */
  importFile(file: File, source: DownloadSource, setId: number): Promise<void>
  /** 导入结束后调用（刷新「库里已有」）；它先于「回到空闲」，卡片不会在两个状态之间闪回「下载」。 */
  afterImport(): Promise<void>
  /** 每次请求时现读。 */
  getPrefs(): { setting: MirrorSetting; noVideo: boolean }
  /** #199 瞬时失败（`downloadRetry.ts`）的自动重试。缺省：退避 2 s、5 s、10 s，真实计时器；单测换假的。`delaysMs` 为空 = 不重试。 */
  retry?: { readonly delaysMs?: readonly number[]; readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void> }
  notify: DownloadNotifier
}

/** #87：谁要的这次下载。`listing` = 用户在谱面列表里点的；`roam` = 漫游（▶ 与预下载）。只有 `listing` 计入批事件（下完自动跳转）。 */
export type DownloadSource = 'listing' | 'roam'

export interface DownloadManager {
  /** 请求下载一个集合；同一集合已在排队 / 下载 / 导入时返回那一次的 promise（漫游先要、列表再点的，来源升为 `listing`）。
   *  返回的 promise 在这一次结束（成功、失败、取消）时完成，不抛错。
   *  `quiet`（#87 漫游台的后台预下载）：不出下载进度卡与失败通知（状态照常经 `viewOf` / `subscribe` 给漫游台）；同一集合之后有不带 `quiet` 的请求（玩家按了开始游玩、列表里点了它）就转回出卡。 */
  request(card: ListingCard, source: DownloadSource, options?: { readonly quiet?: boolean }): Promise<void>
  cancel(setId: number): void
  /** #87：取消这个来源的全部下载（排队的与在跑的）。离开漫游时 `cancelSource('roam')`：非漫游的游玩零请求。被谱面列表升级成 `listing` 的不取消。 */
  cancelSource(source: DownloadSource): void
  /** 这个集合在排 / 在跑的那次下载的来源；没有为 `null`。 */
  sourceOf(setId: number): DownloadSource | null
  viewOf(setId: number): DownloadView | null
  subscribe(listener: (setId: number, view: DownloadView | null) => void): () => void
  /** 73a：一批下载全部结束（队列空：最后一个无论成功、失败还是取消）时通知一次，参数是这一批里最后导入成功的集合号；这一批一个都没成功就不通知。
   *  #87：只算来源是 `listing` 的下载——「队列空」指没有列表来源的下载还在排或在跑，「最后导入成功」只记列表来源的；漫游的下载永远不触发它。 */
  subscribeBatchImported(listener: (lastImportedSetId: number) => void): () => void
}

const cardId = (setId: number): string => `download-${setId}`
const label = (mirror: SearchSourceId): string => sourceLabel(mirror)

function noteText(mirror: SearchSourceId, note: DownloadNote): string {
  switch (note) {
    case 'includesVideo':
      return t(ListingStrings.noteIncludesVideo, { mirror: label(mirror) })
    case 'verySlow':
      return t(ListingStrings.noteVerySlow, { mirror: label(mirror) })
    case 'noVideoUnavailable':
      return t(ListingStrings.noteNoVideoUnavailable, { mirror: label(mirror) })
  }
}

/** 一次尝试开始前要告诉用户的话：上一个失败了、现在试下一个，加上这个镜像的说明。没有可说的返回 `null`。 */
export function attemptMessage(event: AttemptEvent): string | null {
  const parts: string[] = []
  const last = event.failures.at(-1)
  if (last) parts.push(t(ListingStrings.switching, { failed: label(last.mirror), next: label(event.mirror) }))
  for (const note of event.notes) parts.push(noteText(event.mirror, note))
  return parts.length > 0 ? parts.join(' ') : null
}

/** 卡片上那一行的短版。 */
export function attemptSummary(event: AttemptEvent): string | null {
  const last = event.failures.at(-1)
  if (last) return t(ListingStrings.switching, { failed: label(last.mirror), next: label(event.mirror) })
  const first = event.notes[0]
  return first === undefined ? null : noteText(event.mirror, first)
}

const displayName = (card: ListingCard): string => `${card.artist} - ${card.title}`

export function createDownloadManager(deps: DownloadManagerDeps): DownloadManager {
  const views = new Map<number, DownloadView>()
  /** 一次在排 / 在跑的下载。`wake`：在跑期间从 `quiet` 转回出卡时，立刻补出进度卡。 */
  type Entry = { promise: Promise<void>; controller: AbortController; source: DownloadSource; quiet: boolean; wake?: () => void }
  const running = new Map<number, Entry>()
  const listeners = new Set<(setId: number, view: DownloadView | null) => void>()
  const batchListeners = new Set<(lastImportedSetId: number) => void>()
  /** 当前这一批（从队列非空到变空）里最后导入成功的集合号。 */
  let batchLastImported: number | null = null
  let tail: Promise<void> = Promise.resolve()

  function setView(setId: number, view: DownloadView | null): void {
    if (view === null) views.delete(setId)
    else views.set(setId, view)
    for (const l of [...listeners]) l(setId, view)
  }

  /** 返回 `true` = 导入成功走完（失败、取消、导入抛错是 `false`）。 */
  async function run(card: ListingCard, controller: AbortController, entry: Entry): Promise<boolean> {
    const sourceNow = (): DownloadSource => entry.source
    const quietNow = (): boolean => entry.quiet
    const id = cardId(card.setId)
    const prefs = deps.getPrefs()
    const name = displayName(card)
    let extra: string | null = null
    let summary: string | null = null
    // 进度未知（还没收到响应头、或镜像没给 Content-Length）时是 null，界面画成不定进度，不停在 0%。
    let fraction: number | null = null
    const pushCard = (): void => {
      if (quietNow()) return
      const base = t(ListingStrings.notifyDownloading, { name })
      deps.notify.progress(id, extra === null ? base : `${base}. ${extra}`, { current: Math.round((fraction ?? 0) * 100), total: 100 }, () => manager.cancel(card.setId))
    }
    entry.wake = pushCard
    setView(card.setId, { phase: 'downloading', progress: null, message: null, summary: null })
    pushCard()
    const delaysMs = deps.retry?.delaysMs ?? DEFAULT_RETRY_DELAYS_MS
    const sleep = deps.retry?.sleep ?? abortableSleep
    const cancelled = (): false => {
      setView(card.setId, null)
      deps.notify.cancelled(id)
      return false
    }
    let outcome: DownloadOutcome | undefined
    // 一轮 = 把镜像链走一遍；瞬时失败的话退避、再来一轮，最多 `delaysMs.length` 次重试。
    for (let round = 0; outcome === undefined; round++) {
      try {
        outcome = await deps.download(card, {
          setting: prefs.setting,
          // #87 决策 1：漫游的下载（▶、预下载）一律优先无视频版（游玩中在后台下，越小越好）；谱面列表照玩家的偏好。
          noVideo: sourceNow() === 'roam' ? true : prefs.noVideo,
          signal: controller.signal,
          onAttempt: (event) => {
            extra = attemptMessage(event)
            summary = attemptSummary(event)
            fraction = null
            setView(card.setId, { phase: 'downloading', progress: null, message: extra, summary })
            pushCard()
          },
          onProgress: (received, total) => {
            fraction = total !== null ? Math.min(1, received / total) : null
            setView(card.setId, { phase: 'downloading', progress: fraction, message: extra, summary })
            pushCard()
          },
        })
      } catch (error) {
        if (controller.signal.aborted) return cancelled()
        const delayMs = delaysMs[round]
        if (delayMs === undefined || !isTransientFailure(error)) {
          const mirrors = error instanceof AllMirrorsFailedError ? [...new Set(error.failures.map((f) => label(f.mirror)))].join(', ') : ''
          const message = t(ListingStrings.downloadFailed, { name, mirrors })
          setView(card.setId, { phase: 'failed', progress: null, message, summary: t(ListingStrings.downloadFailedShort, { mirrors }) })
          deps.notify.dismiss(id)
          if (!quietNow()) deps.notify.error(message)
          return false
        }
        // 等下一轮：状态仍是「下载中」（不新增 phase，现有的卡片、漫游台都照下载中画），说明里写清是自动重试，进度不定。
        extra = t(ListingStrings.retrying, { seconds: Math.round(delayMs / 1000), attempt: round + 1, total: delaysMs.length })
        summary = extra
        fraction = null
        setView(card.setId, { phase: 'downloading', progress: null, message: extra, summary, retry: { attempt: round + 1, of: delaysMs.length, delayMs } })
        pushCard()
        try {
          await sleep(delayMs, controller.signal)
        } catch (sleepError) {
          if (!controller.signal.aborted) throw sleepError
          return cancelled()
        }
        // 新一轮开始：去掉「重试中」的标记与说明（镜像链第一次尝试的 `onAttempt` 会接着写新的）。
        extra = null
        summary = null
        setView(card.setId, { phase: 'downloading', progress: null, message: null, summary: null })
        pushCard()
      }
    }
    // 导入接手：下载卡收掉，导入流程自己出「正在导入」卡（点完成通知会跳到选歌页）。
    entry.wake = undefined
    deps.notify.dismiss(id)
    setView(card.setId, { phase: 'importing', progress: 1, message: null, summary: null })
    try {
      await deps.importFile(outcome.file, sourceNow(), card.setId)
    } catch (error) {
      console.error('[mirror] import after download failed', error)
      const message = error instanceof Error ? error.message : String(error)
      setView(card.setId, { phase: 'failed', progress: null, message, summary: message })
      deps.notify.error(message)
      return false
    }
    // 导入已经成功：刷新曲库失败只记录，卡片照常回到「已导入」（之后的刷新会让它变成「已在库里」）。
    try {
      await deps.afterImport()
    } catch (error) {
      console.error('[mirror] refreshing the library after import failed', error)
    }
    setView(card.setId, null)
    return true
  }

  const manager: DownloadManager = {
    request(card, source, options) {
      const quiet = options?.quiet === true
      const existing = running.get(card.setId)
      if (existing) {
        if (source === 'listing') existing.source = 'listing'
        if (!quiet && existing.quiet) {
          existing.quiet = false
          existing.wake?.()
        }
        return existing.promise
      }
      const controller = new AbortController()
      const entry: Entry = { promise: Promise.resolve(), controller, source, quiet }
      setView(card.setId, { phase: 'queued', progress: null, message: null, summary: null })
      const promise = tail.then(async () => {
        // 排队中被取消的也要走 finally 出队，否则它永远留在 `running` 里、队列再也不会「空」。
        try {
          if (controller.signal.aborted) setView(card.setId, null)
          else if ((await run(card, controller, entry)) && entry.source === 'listing') batchLastImported = card.setId
        } finally {
          running.delete(card.setId)
        }
        // 先出队再看：此刻 `running` 里剩下的就是还排着的。没有列表来源的还在排 = 这一批结束，有成功的就通知最后那个（#87：漫游的不算，见接口注释）。
        const listingPending = [...running.values()].some((r) => r.source === 'listing')
        if (!listingPending && batchLastImported !== null) {
          const last = batchLastImported
          batchLastImported = null
          for (const l of [...batchListeners]) l(last)
        }
      })
      tail = promise.catch(() => undefined)
      entry.promise = promise
      running.set(card.setId, entry)
      return promise
    },
    cancel(setId) {
      running.get(setId)?.controller.abort()
      // 还在排队的：立刻回到空闲，不等轮到它。
      if (views.get(setId)?.phase === 'queued') setView(setId, null)
    },
    cancelSource(source) {
      for (const [setId, entry] of [...running]) if (entry.source === source) manager.cancel(setId)
    },
    sourceOf: (setId) => running.get(setId)?.source ?? null,
    viewOf: (setId) => views.get(setId) ?? null,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    subscribeBatchImported(listener) {
      batchListeners.add(listener)
      return () => batchListeners.delete(listener)
    },
  }
  return manager
}

/** 库里已有的谱面集号：所有难度的 `beatmapSetId`（官方按在线 ID 判断本地是否已有，`import.ts` 的去重 / 替换用的也是它）；默认值（≤ 0，自制谱面）不算。 */
export function localSetIds(metas: readonly { readonly sets: readonly { readonly beatmapSetId: number }[] }[]): Set<number> {
  const ids = new Set<number>()
  for (const meta of metas) for (const d of meta.sets) if (d.beatmapSetId > 0) ids.add(d.beatmapSetId)
  return ids
}

/** 73a：在线集合号 → 谱面库里那一份的 id（`requestPresentBeatmapSet` 要的是库 id，不是在线号）。库里没有、或号 ≤ 0（自制谱面）返回 `null`。 */
export function librarySetIdOf(metas: readonly { readonly id: string; readonly sets: readonly { readonly beatmapSetId: number }[] }[], onlineSetId: number): string | null {
  if (onlineSetId <= 0) return null
  for (const meta of metas) if (meta.sets.some((d) => d.beatmapSetId === onlineSetId)) return meta.id
  return null
}
