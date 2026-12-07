// #87 漫游电台：漫游台上在播的那张，经工具栏的点唱机放完整首。会话的游标（`session.ts` 的 `list[0]`）是唯一的真相，点唱机只负责放与显示：
//   · 在播的卡已经在库或漫游缓存里：点唱机放完整首（`jukebox.playRadio`）；
//   · 还没有：用官方试听（`b.ppy.sh`）顶着，循环（Q8），漫游台与点唱机都显示「缓冲中 x%」；下好就接上完整曲目，从试听此刻的位置接着放；
//     #120：接的那一刻不断音：等完整曲目真的放起来，再交叉淡化（试听淡出后停，完整曲目从 0 淡入，`RADIO_CROSSFADE_MS`）；
//     下载失败：显示失败，3 s 后自动跳过（连续两张都失败就停下，等玩家自己按，免得镜像全挂时一路跳着烧配额）；
//   · 曲目放完：会话按「听过」前进一格（`listened`），换上下一张；点唱机的「下一首」= 跳过在播的卡；「上一首」= 从头放（Q7，点唱机自己做）。
// 生命期：进漫游台 `enter()`；开局时漫游台卸载（`setStage(false)`），游玩中点唱机照常在过渡屏放行时让位；从结算页回到漫游台重新对台（`setStage(true)`）；
// 离开漫游（回主菜单、去选歌页）`exit()`：#199 起两处都让在响的那首接着放（点唱机的 `exitRadio`），玩家选了别的谱面才换。
// #199 进电台时：点唱机正放着这张卡的这一首（上一趟留下的，或库里同一首）就接过去（`adoptRadio`），不重放；正放着别的就不先停，
// 这张卡的整曲就绪时交叉淡化过去（`playRadio` 的 `crossfadeMs`），要缓冲也不用试听顶（`carrying`）。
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
  /** #199：`crossfadeMs`：此刻在响的那首等这一首起播时交叉淡化，不先停。 */
  playRadio(track: JukeboxTrack, startAtMs: number | (() => number), options?: { readonly crossfadeMs?: number }): Promise<boolean>
  /** #199：这一首此刻就在点唱机的元素里（离开漫游时留下的，或库里正放着的同一首）：接过去接着放，不重放。认不上为 `false`。 */
  adoptRadio(track: JukeboxTrack): boolean
  /** #199：点唱机此刻在响或正要响。 */
  sounding(): boolean
  /** #120：试听占着音频时建好的这一首现在就起播，音量在 `ms` 内从 0 淡入；兑现为真 = 真的放起来了（`play()` 兑现），假 = 起播被拒或元素已换掉。 */
  fadeInRadio(ms: number): Promise<boolean>
  /** 系统让位（不是用户暂停）。 */
  pause(requestedByUser?: boolean): void
  /** 回到漫游台、还是同一张：没被用户暂停过就接着放（过渡屏放行时让过位）。 */
  ensurePlaying(): void
}

/** 缓冲时顶着的官方试听（`appMirror.ts` 的 `previews`，循环放）。 */
export interface RadioFiller {
  start(card: RoamCard): void
  stop(): void
  /** #120：在 `ms` 内淡出到无声，然后停（同 `stop`）。 */
  fadeOut(ms: number): void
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

/** #120：试听与完整曲目交叉淡化的时长。 */
export const RADIO_CROSSFADE_MS = 280
/** #120：等完整曲目真的放起来的上限。没有真实音频输出（无头测试）时 `play()` 可能一直不兑现：过了这么久直接停试听，不挂住。 */
export const RADIO_CROSSFADE_WAIT_MS = 1500

/**
 * #120：试听片段的起点在完整曲目里的位置（毫秒）。官方试听是从谱面的预览点切出来的，所以就是预览点本身；谱面没设（-1）时按 0.4 × 长度
 * （同官方 `WorkingBeatmap.PrepareTrackForPreview` 的回退，`songSelectPreview.ts`）。不带选歌页预览那 30 ms 的提前量（`PREVIEW_START_OFFSET_MS`，
 * 那是选歌页淡入用的），也不按长度夹住（`lengthMs` 是谱面长度，不是音频长度，预览点可以落在它之后）。
 * 服务端切片对没设预览点的谱面具体从哪里切，没查到文档；按客户端同一条回退规则。
 */
export function previewPointMs(track: Pick<JukeboxTrack, 'previewTime' | 'lengthMs'>): number {
  return track.previewTime >= 0 ? track.previewTime : 0.4 * track.lengthMs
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
  /** #199：缓冲中不用试听顶：进电台时点唱机正响着别的（库里那首、上一趟留下的电台曲目），这一趟还没放过完整曲目，就让它接着响，等这张卡的整曲就绪再交叉淡化过去。 */
  let carrying = false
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
      if (carrying) {
        // #199：响着的是带过来的那首：暂停它（用户暂停），转正之后也不出声。
        carrying = false
        fillerPaused = true
        deps.jukebox.pause(true)
      } else if (deps.filler.sounding()) {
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
    deps.jukebox.showRadio(placeholderTrack(tuned), { progress, sounding: deps.filler.sounding() || carrying })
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
      // 回到漫游台、还在缓冲：离台时停掉的试听接着顶上（玩家暂停过的不动；带过来的那首还在响就不顶）。
      if (carrying && !deps.jukebox.sounding()) carrying = false
      if (phase === 'buffering' && !fillerPaused && !carrying && deps.filler.positionMs(tuned) === null) deps.filler.start(tuned)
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
    carrying = false
    progress = null
    clearSkip()
    setPin(card.set.setId)
    if (deps.available(card.set.setId)) {
      phase = 'playing'
      notify()
      const track = await deps.fullTrack(card)
      if (my !== token) return
      if (track !== null) {
        // #199：点唱机正放着这一首（离开漫游时留下的、或库里同一首）：接过去，从当前进度接着放。
        if (deps.jukebox.adoptRadio(track)) {
          settle(true)
          deps.filler.stop()
          return
        }
        // #199：此刻在响的那首（库里的、上一张电台）不先停，等这一首起播时交叉淡化。
        const ok = await deps.jukebox.playRadio(track, 0, { crossfadeMs: RADIO_CROSSFADE_MS })
        if (my !== token) return
        settle(ok)
        // 上一张还在缓冲时的试听：等新曲目放起来再交叉淡化（#120）；没在响就直接收掉。
        if (ok) await handOver(my)
        else deps.filler.stop()
        return
      }
    }
    // 要缓冲：上一首完整曲目先让位（不是用户暂停），试听占用时不会再被放回来。
    if (playedFull) deps.jukebox.pause()
    phase = 'buffering'
    // #199：这一趟还没放过完整曲目、点唱机正响着别的：让它接着响，不用试听顶（试听占用会把它停掉）。
    carrying = !playedFull && deps.jukebox.sounding()
    if (!carrying) deps.filler.start(card)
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
    // #199：带过来的那首放完了（或被停了）、这张还没下好：试听顶上。
    if (carrying && !deps.jukebox.sounding()) {
      carrying = false
      if (!fillerPaused) deps.filler.start(tuned)
    }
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

  /**
   * #120：试听 → 完整曲目，不断音。试听在响时，完整曲目已经建好、被试听压着没出声（`holdForPreview`）：叫它现在就起播并淡入，
   * 等它真的放起来（`play()` 兑现）再让试听淡出、停下，两边同时走 `RADIO_CROSSFADE_MS`。起播被拒、或过了 `RADIO_CROSSFADE_WAIT_MS` 还没兑现
   * （没有真实音频输出）：直接停试听，再要点唱机接着放（没放起来的话它会重试），不挂住。试听没在响（没有、或玩家暂停了）就直接收掉。
   */
  async function handOver(my: number): Promise<void> {
    if (!deps.filler.sounding()) {
      deps.filler.stop()
      return
    }
    let timer: unknown = null
    const started = await Promise.race([
      deps.jukebox.fadeInRadio(RADIO_CROSSFADE_MS),
      new Promise<false>((resolve) => {
        timer = deps.setTimeout(() => resolve(false), RADIO_CROSSFADE_WAIT_MS)
      }),
    ])
    deps.clearTimeout(timer)
    // 等的时候换了台：新的那一张自己处理试听（接着缓冲就换成它的试听，下好了就再交叉淡化一次）。
    if (my !== token) return
    if (started) {
      deps.filler.fadeOut(RADIO_CROSSFADE_MS)
      return
    }
    deps.filler.stop()
    deps.jukebox.ensurePlaying()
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
    // 起播位置在曲目建好那一刻才读：试听此刻放到哪，完整曲目就从预览点加上这一段接着放（#120：预览点本身，`previewPointMs`）。
    // #199：带着别的那首在响（没用试听顶）：这一首从头放，与它交叉淡化。
    const start = carrying ? 0 : () => previewPointMs(track) + (deps.filler.positionMs(card) ?? 0)
    const ok = await deps.jukebox.playRadio(track, start, { crossfadeMs: RADIO_CROSSFADE_MS })
    if (my !== token) return
    carrying = false
    if (!ok) {
      settle(false)
      upgrading = false
      return
    }
    // 先转正再动试听：试听停下会通知订阅者，那时还标着缓冲的话会把点唱机重新标回「缓冲中」。
    settle(true)
    if (fillerPaused) {
      // 缓冲中玩家暂停过：转正之后也停着，没有可淡的声音。
      deps.jukebox.pause(true)
      deps.filler.stop()
    } else {
      await handOver(my)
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
      carrying = false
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
