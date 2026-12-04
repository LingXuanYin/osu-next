// #87 漫游电台：漫游台上在播的那张，经工具栏的点唱机放完整首。会话的游标（`session.ts` 的 `list[0]`）是唯一的真相，点唱机只负责放与显示：
//   · 在播的卡已经在库或漫游缓存里：点唱机放完整首（`jukebox.playRadio`）；
//   · 还没有：用官方试听（`b.ppy.sh`）顶着，循环（Q8），漫游台与点唱机都显示「缓冲中 x%」；下好就接上完整曲目，从试听此刻的位置接着放；
//     下载失败：显示失败，3 s 后自动跳过（连续两张都失败就停下，等玩家自己按，免得镜像全挂时一路跳着烧配额）；
//   · 曲目放完：会话按「听过」前进一格（`listened`），换上下一张；点唱机的「下一首」= 跳过在播的卡；「上一首」= 从头放（Q7，点唱机自己做）。
// 生命期：进漫游台 `enter()`；开局时漫游台卸载（`setStage(false)`），游玩中点唱机照常在过渡屏放行时让位；从结算页回到漫游台重新对台（`setStage(true)`）；
// 离开漫游（回主菜单、去选歌页）`exit()`：主菜单让在响的那首放完再接库里的下一首，选歌页马上换回库（Q6，点唱机的 `exitRadio`）。
// 游玩与结算期间不跟会话：结算推进了游标，但结算页在放这一局的音轨，回到漫游台才换台。例外是结算页上点唱机的「下一首」：换到在播的那张（`playInBackground`）。
//
// 纯逻辑：会话、点唱机、谱面来源、下载、试听、计时器都由调用方注入（装配在 `appRadio.ts`），单测在旁边（`radio.test.mts`）。
// 有意偏离官方，见 #87：官方 `MusicController` 的队列是整座库（`MusicController.cs:459-464`），这里在漫游台上换成会话的流。

import type { JukeboxRadioBuffering, JukeboxRadioPort, JukeboxTrack } from '../shell/jukebox.ts'
import type { RoamCard } from './types.ts'

export type RadioPhase = 'off' | 'idle' | 'buffering' | 'playing' | 'failed'

export interface RadioState {
  readonly phase: RadioPhase
  /** 对着的卡（在线难度号）；没有为 `null`。 */
  readonly beatmapId: number | null
  /** 缓冲进度 0..1（只在 `buffering`；不知道为 `null`）。 */
  readonly progress: number | null
}

export interface RadioSession {
  list(): readonly RoamCard[]
  subscribe(listener: () => void): () => void
  skip(beatmapId: number): Promise<void>
  listen(beatmapId: number): Promise<void>
}

export interface RadioJukebox {
  enterRadio(port: JukeboxRadioPort): void
  exitRadio(options: { readonly keepSounding: boolean }): void
  showRadio(track: JukeboxTrack, buffering: JukeboxRadioBuffering): void
  playRadio(track: JukeboxTrack, startAtMs: number | (() => number)): Promise<boolean>
  /** 系统让位（不是用户暂停）。 */
  pause(requestedByUser?: boolean): void
  /** 回到漫游台、还是同一张：没被用户暂停过就接着放（过渡屏放行时让过位）。 */
  ensurePlaying(): void
}

/** 缓冲时顶着的官方试听（`appMirror.ts` 的 `previews`，循环放）。 */
export interface RadioFiller {
  start(card: RoamCard): void
  stop(): void
  pause(): void
  resume(): void
  /** 此刻在响。 */
  sounding(): boolean
  /** 这一张的试听放到哪了（毫秒）；没在放它为 `null`。 */
  positionMs(card: RoamCard): number | null
  subscribe(listener: () => void): () => void
}

export interface RadioDownloadView {
  readonly phase: 'queued' | 'downloading' | 'importing' | 'failed'
  readonly progress: number | null
}

export interface RadioDeps {
  session: RadioSession
  jukebox: RadioJukebox
  filler: RadioFiller
  /** 谱面库或漫游缓存里已经有这个在线集合（同步读）。 */
  available(onlineSetId: number): boolean
  /** 这张卡能放的完整曲目（库或缓存里那份的这张难度）；读不到为 `null`。 */
  fullTrack(card: RoamCard): Promise<JukeboxTrack | null>
  /** 这张曲目的预览起点（毫秒；`songSelectPreview.previewStartMs`）：缓冲转正时从这里加上试听已放的时长接着放。 */
  previewStartMs(track: JukeboxTrack): number
  download(onlineSetId: number): RadioDownloadView | null
  /** 库、缓存、下载状态变了（任何一个）。 */
  subscribeSources(listener: () => void): () => void
  /** 电台在放的集合钉在漫游缓存里（LRU 不淘汰）。 */
  pin(onlineSetId: number): void
  unpin(onlineSetId: number): void
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface RoamRadio {
  /** 进漫游台：点唱机进电台模式，对上在播的那张。已经在电台里只重新对台。 */
  enter(): void
  /** 漫游台挂着（真）/ 卸载（假，开局或离开）。挂上时重新对台；卸载后不再跟会话（结算推进的游标等回来再换）。 */
  setStage(visible: boolean): void
  /** 不在漫游台上也放在播的那张（结算页上点唱机的「下一首」）。下一次开局前 `suspend()` 收回。 */
  playInBackground(): void
  /** 要开局了：不再在后台跟会话。 */
  suspend(): void
  /** 离开漫游。`keepSounding`：主菜单让在响的那首放完（Q6）。 */
  exit(keepSounding: boolean): void
  /** 此刻在电台里（`enter` 之后、`exit` 之前）。 */
  active(): boolean
  /** 电台此刻在放（或缓冲中顶着）的集合：缓存的钉子。 */
  pinnedSetId(): number | null
  state(): RadioState
  subscribe(listener: () => void): () => void
}

/** 缓冲失败多久之后自动跳过。 */
export const RADIO_FAILED_SKIP_MS = 3000
/** 连续几张缓冲失败之后不再自动跳过。 */
export const RADIO_MAX_AUTO_SKIPS = 2

/** 缓冲中点唱机显示的那一首：卡上的标题、艺术家、长度；没有可加载的音频（`load` 拒绝，电台不会调它）。 */
export function placeholderTrack(card: RoamCard): JukeboxTrack {
  return {
    id: radioTrackId(card.set.setId),
    title: card.set.title,
    titleUnicode: card.set.titleUnicode,
    artist: card.set.artist,
    artistUnicode: card.set.artistUnicode,
    previewTime: 0,
    lengthMs: card.diff.lengthSec * 1000,
    load: () => Promise.reject(new Error('roam radio: the full track is not downloaded yet')),
  }
}

/** 电台曲目的 id：`roam:<在线集合号>`（与库里的集合 id 不会撞）。 */
export function radioTrackId(onlineSetId: number): string {
  return `roam:${onlineSetId}`
}

export function createRoamRadio(deps: RadioDeps): RoamRadio {
  let active = false
  let onStage = false
  let background = false
  let tuned: RoamCard | null = null
  let phase: RadioPhase = 'off'
  let progress: number | null = null
  /** 每次换台加一：异步的取曲目、起播落地时据此判断是不是还对着同一张。 */
  let token = 0
  let upgrading = false
  /** 这一趟电台放过完整曲目（之后换到要缓冲的卡时，先让上一首让位，免得试听放完被放回来）。 */
  let playedFull = false
  /** 缓冲中玩家按了暂停（试听停在原处，转正之后也不出声）。 */
  let fillerPaused = false
  let pinned: number | null = null
  let skipTimer: unknown = null
  let failuresInARow = 0
  let offSession: (() => void) | null = null
  let offSources: (() => void) | null = null
  let offFiller: (() => void) | null = null
  const listeners = new Set<() => void>()

  const notify = (): void => {
    for (const l of [...listeners]) l()
  }

  function setPin(setId: number | null): void {
    if (pinned === setId) return
    if (pinned !== null) deps.unpin(pinned)
    pinned = setId
    if (setId !== null) deps.pin(setId)
  }

  function clearSkip(): void {
    if (skipTimer === null) return
    deps.clearTimeout(skipTimer)
    skipTimer = null
  }

  const following = (): boolean => active && (onStage || background)

  const port: JukeboxRadioPort = {
    onEnded() {
      // 放完 = 听过：会话前进一格。只在跟着会话时（漫游台上、或结算页上换过来的）；过渡屏期间放完的不动游标（那张正要开局）。
      if (!following() || tuned === null) return
      void deps.session.listen(tuned.diff.beatmapId).catch((error: unknown) => console.error('[roam] advancing after the radio track failed', error))
    },
    onNext() {
      if (!active) return
      if (onStage) {
        if (tuned !== null) void deps.session.skip(tuned.diff.beatmapId).catch((error: unknown) => console.error('[roam] skipping from the jukebox failed', error))
        return
      }
      // 结算页（游标已经推进过）：换到在播的那张。
      radio.playInBackground()
    },
    onBufferingToggle() {
      if (phase !== 'buffering' && phase !== 'failed') return
      if (deps.filler.sounding()) {
        deps.filler.pause()
        fillerPaused = true
      } else if (tuned !== null) {
        fillerPaused = false
        if (deps.filler.positionMs(tuned) === null) deps.filler.start(tuned)
        else deps.filler.resume()
      }
      showBuffering()
    },
  }

  function showBuffering(): void {
    if (tuned === null || upgrading) return
    deps.jukebox.showRadio(placeholderTrack(tuned), { progress, sounding: deps.filler.sounding() })
  }

  function retune(): void {
    if (!following()) return
    const card = deps.session.list()[0] ?? null
    if (card === null) {
      token += 1
      clearSkip()
      deps.filler.stop()
      tuned = null
      phase = 'idle'
      progress = null
      setPin(null)
      notify()
      return
    }
    if (tuned !== null && tuned.diff.beatmapId === card.diff.beatmapId) {
      // 回到漫游台、还在缓冲：离台时停掉的试听接着顶上（玩家暂停过的不动）。
      if (phase === 'buffering' && !fillerPaused && deps.filler.positionMs(tuned) === null) deps.filler.start(tuned)
      refresh()
      if (phase === 'playing') deps.jukebox.ensurePlaying()
      return
    }
    void tune(card)
  }

  async function tune(card: RoamCard): Promise<void> {
    const my = ++token
    tuned = card
    upgrading = false
    fillerPaused = false
    progress = null
    clearSkip()
    setPin(card.set.setId)
    if (deps.available(card.set.setId)) {
      phase = 'playing'
      notify()
      const track = await deps.fullTrack(card)
      if (my !== token) return
      if (track !== null) {
        const ok = await deps.jukebox.playRadio(track, 0)
        if (my !== token) return
        deps.filler.stop() // 上一张还在缓冲时的试听：等新曲目建好再停（停了才放回，中间没有空档）
        settle(ok)
        return
      }
    }
    // 要缓冲：上一首完整曲目先让位（不是用户暂停），试听占用时不会再被放回来。
    if (playedFull) deps.jukebox.pause()
    phase = 'buffering'
    deps.filler.start(card)
    readDownload()
    showBuffering()
    notify()
  }

  function settle(ok: boolean): void {
    if (ok) {
      phase = 'playing'
      playedFull = true
      failuresInARow = 0
    } else {
      fail()
    }
    notify()
  }

  function fail(): void {
    phase = 'failed'
    failuresInARow += 1
    clearSkip()
    const card = tuned
    if (card === null || failuresInARow > RADIO_MAX_AUTO_SKIPS) return
    skipTimer = deps.setTimeout(() => {
      skipTimer = null
      if (!active || !onStage || tuned === null || tuned.diff.beatmapId !== card.diff.beatmapId || phase !== 'failed') return
      void deps.session.skip(card.diff.beatmapId).catch((error: unknown) => console.error('[roam] skipping a failed radio track failed', error))
    }, RADIO_FAILED_SKIP_MS)
  }

  /** 缓冲中：读下载进度与失败。 */
  function readDownload(): void {
    if (tuned === null) return
    const view = deps.download(tuned.set.setId)
    progress = view === null ? null : view.phase === 'importing' ? 1 : view.progress
    if (view?.phase === 'failed' && phase === 'buffering') fail()
  }

  /** 库、缓存、下载、试听变了：缓冲中的那张下好了就转正，否则更新进度。 */
  function refresh(): void {
    // 不在漫游台上（开局、结算页）不转正：结算页上导入落地时不能在背后起播；回到漫游台 `setStage(true)` 会再走这里。
    if (!following() || tuned === null) return
    if (phase !== 'buffering' && phase !== 'failed') return
    if (deps.available(tuned.set.setId)) {
      void upgrade(tuned)
      return
    }
    // 失败之后又下起来了（玩家按了开始游玩重试）：回到缓冲。
    const view = deps.download(tuned.set.setId)
    if (phase === 'failed' && view !== null && view.phase !== 'failed') {
      phase = 'buffering'
      clearSkip()
    }
    if (phase === 'buffering') readDownload()
    if (phase === 'buffering') showBuffering()
    notify()
  }

  async function upgrade(card: RoamCard): Promise<void> {
    if (upgrading) return
    upgrading = true
    const my = token
    const track = await deps.fullTrack(card)
    if (my !== token) return
    if (track === null || !following()) {
      upgrading = false
      return
    }
    clearSkip()
    // 起播位置在曲目建好那一刻才读：试听此刻放到哪，完整曲目就从预览起点加上这一段接着放。
    const ok = await deps.jukebox.playRadio(track, () => deps.previewStartMs(track) + (deps.filler.positionMs(card) ?? 0))
    if (my !== token) return
    if (ok) {
      if (fillerPaused) deps.jukebox.pause(true) // 缓冲中玩家暂停过：转正之后也停着
      // 先转正再停试听：停试听会通知订阅者，那时还标着缓冲的话会把点唱机重新标回「缓冲中」。
      settle(true)
      deps.filler.stop()
    } else {
      settle(false)
    }
    upgrading = false
  }

  const radio: RoamRadio = {
    enter() {
      if (!active) {
        active = true
        phase = 'idle'
        playedFull = false
        failuresInARow = 0
        deps.jukebox.enterRadio(port)
        offSession = deps.session.subscribe(retune)
        offSources = deps.subscribeSources(refresh)
        offFiller = deps.filler.subscribe(() => {
          if (phase === 'buffering') showBuffering()
        })
      }
      onStage = true
      background = false
      retune()
    },
    setStage(visible) {
      if (!active) return
      onStage = visible
      if (visible) {
        background = false
        retune()
        return
      }
      clearSkip()
      // 离开漫游台（开局）：缓冲中顶着的试听停掉（开局那一路本来也会停）；点唱机自己的那首照常放到过渡屏放行。
      if (phase === 'buffering' || phase === 'failed') deps.filler.stop()
    },
    playInBackground() {
      if (!active) return
      background = true
      retune()
    },
    suspend() {
      background = false
      clearSkip()
    },
    exit(keepSounding) {
      if (!active) return
      active = false
      onStage = false
      background = false
      token += 1
      clearSkip()
      offSession?.()
      offSources?.()
      offFiller?.()
      offSession = offSources = offFiller = null
      deps.jukebox.exitRadio({ keepSounding })
      deps.filler.stop()
      tuned = null
      phase = 'off'
      progress = null
      setPin(null)
      notify()
    },
    active: () => active,
    pinnedSetId: () => pinned,
    state: () => ({ phase, beatmapId: tuned?.diff.beatmapId ?? null, progress }),
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  return radio
}
