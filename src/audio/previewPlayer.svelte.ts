// Cross-screen "jukebox" audio-preview store (SPEC.md §0's "预览播放跟随聚焦谱面" jukebox
// behaviour, previously implemented as SongSelect.svelte-local state — see that file's git
// history/comments before this extraction). This module owns the single shared
// HTMLAudioElement used for beatmap-preview playback so any screen (SongSelect's carousel, a
// future main-menu "currently playing" panel, a future playlist screen, …) can read the same
// live state and drive the same transport controls instead of each screen re-inventing its own
// preview player or — worse — the non-SongSelect screens being stuck with static placeholder UI
// because there's no real data source to bind to.
//
// Deliberately not engine/AudioClock.ts: AudioClock is reserved for judgement-driving gameplay
// playback (SPEC.md §3); this is a decorative browse-time preview with no judgement tied to it,
// same as it was when it lived inside SongSelect.svelte.
//
// ---------------------------------------------------------------------------------------------
// 音频路由（docs/AUDIO.md 阶段 A）：这条路径**不再游离在音量体系之外**
// ---------------------------------------------------------------------------------------------
// 此前这里是一个裸的 HTMLAudioElement，`el.volume` 硬编码 0.5，直连系统输出 —— 全 app 的音量
// 设置对它一个字都管不着。现在它接进了共享音频图：
//
//     HTMLAudioElement → MediaElementAudioSourceNode → #gain → audioManager.musicGain
//                                                                    → masterGain → destination
//
// 于是 Music / Master 两档音量对点唱机实时生效，与游玩曲目走的是同一条总线（GainNode 串联
// 天然相乘，等价于官方 AggregateBindable 的乘法链，见 docs/AUDIO.md §1.2）。
//
// 为什么保留 HTMLAudioElement 作为解码/推流端，而不是 decodeAudioData 成 AudioBuffer +
// AudioBufferSourceNode（两条路都算"迁到 Web Audio"，音量目标一样达成）：
//   1. **内存**。点唱机是浏览时的东西，用户会一路翻过整个曲库。AudioBuffer 是完整解码后的
//      float PCM —— 一首 3 分钟 44.1kHz 立体声约 63MB。翻 10 首就是 600MB+。媒体元素是流式
//      解码的，常驻内存与曲长基本无关。游玩用的 AudioClock 走 AudioBuffer 是对的（那里需要
//      样点级的 seek 与精确起播时刻），浏览预览不需要，代价却是它的几十倍。
//   2. **回归面**。timeupdate / durationchange / loop / seek 这一整套语义原地不动，
//      跨屏常驻、队列、随机、上一首/下一首、进度条、跑马灯的行为完全不变 —— 迁移的收益全拿到，
//      却不用把这些已经稳定的功能重写一遍。
//   3. 顺带：ui/beatSync.svelte.ts 对 `currentTime` 的 4Hz 外推逻辑（它自己文件里有实测记录）
//      因此继续成立，不需要改一个不属于本次改动范围的文件。
//
// `.svelte.ts` extension: this module needs $state/$derived runes outside a component (there is
// exactly one shared preview player for the whole app), which requires this file extension per
// Svelte 5. Implemented as a singleton *class* with private (`#`) state fields and public
// getters/methods rather than bare exported `let`s: Svelte explicitly disallows exporting a
// reassigned module-level state variable (svelte.dev/e/state_invalid_export) since an ES import
// binding can't be reassigned from outside its declaring module — a class instance sidesteps
// that entirely (the exported *instance* is a `const`, never reassigned; only its private fields
// are, from inside its own methods) and additionally keeps every mutation funnelled through the
// methods below, so this file stays the single source of truth for preview playback.

import { getArchiveFile } from '../beatmap/osz'
import type { Beatmap, BeatmapArchive, DifficultyMeta, RulesetId } from '../beatmap/types'
import { audioManager } from './AudioManager'

/** One "track" in the jukebox: a specific difficulty's audio, plus enough denormalized metadata
 *  (title/artist/etc.) that consumers — a main-menu marquee, a playlist panel — never need to
 *  reach back into `beatmap.metadata` themselves. `entryId` is the owning library entry's
 *  storage id (storage/db.ts StoredBeatmapSet.id); `filename` is the archive-relative .osu
 *  filename for the specific difficulty this track's audio/previewTime came from. Queue
 *  position/"now playing" matching is done by `entryId` alone (a queue entry is one *song*, i.e.
 *  one beatmapset — several difficulties of the same set share the same audio), while `filename`
 *  is kept so the exact previewTime/audio bytes used stay traceable. */
export interface PreviewTrack {
  entryId: string
  filename: string
  /** Audio file (archive-relative) and preview start offset (ms) — denormalized so the player can
   *  decide sameAudio()/start position without holding the parsed beatmap or archive (A2). */
  audioFilename: string
  previewTime: number
  title: string
  artist: string
  creator: string
  version: string
  mode: RulesetId
  thumbnail: string | null
  /** Eagerly-supplied archive, when the producer already has it in memory (menu queue / an
   *  already-loaded set). Optional: lazy tracks leave this null and provide `resolveArchive`. */
  archive?: BeatmapArchive | null
  /** Lazily fetches this track's archive the moment it's actually played (A2). Keeps the jukebox
   *  queue from holding every set's decompressed archive resident just to list them; the heavy
   *  `library.get(id)` + decompress happens once, on play, for the one track that plays. */
  resolveArchive?: () => Promise<BeatmapArchive | null>
  /** @deprecated Kept only so existing `track.beatmap` reads (none remain in-tree) don't crash;
   *  not populated by lazy tracks. Prefer `audioFilename`/`previewTime`. */
  beatmap?: Beatmap
}

/** Builds a PreviewTrack from a beatmap/archive pair the producer already holds in memory — the
 *  one place that decides which metadata fields get denormalized onto the track. The archive is
 *  attached eagerly (and also handed back by `resolveArchive`), so this stays the right builder
 *  for callers that have already decompressed the set (e.g. audio/menuQueue.ts). Song-select's
 *  browse queue uses `lazyTrackFor` instead so it never holds every archive resident. */
export function trackFor(
  entryId: string,
  filename: string,
  beatmap: Beatmap,
  archive: BeatmapArchive,
  thumbnail: string | null,
): PreviewTrack {
  return {
    entryId,
    filename,
    audioFilename: beatmap.general.audioFilename,
    previewTime: beatmap.general.previewTime,
    beatmap,
    archive,
    resolveArchive: () => Promise.resolve(archive),
    title: beatmap.metadata.titleUnicode || beatmap.metadata.title,
    artist: beatmap.metadata.artistUnicode || beatmap.metadata.artist,
    creator: beatmap.metadata.creator,
    version: beatmap.metadata.version,
    mode: beatmap.general.mode,
    thumbnail,
  }
}

/** Same as `trackFor` above, but from a difficulty's cheap `DifficultyMeta` (beatmap/types.ts)
 *  instead of a fully-parsed `Beatmap` — for a producer that already holds the archive (so no
 *  `resolveArchive` needed) but deliberately never wants to `.load()` a difficulty just to list it
 *  in the jukebox (2026-07 OOM fix; see audio/menuQueue.ts's own use of this). */
export function trackForMeta(
  entryId: string,
  filename: string,
  meta: DifficultyMeta,
  archive: BeatmapArchive,
  thumbnail: string | null,
): PreviewTrack {
  return {
    entryId,
    filename,
    audioFilename: meta.audioFilename,
    previewTime: meta.previewTime,
    archive,
    resolveArchive: () => Promise.resolve(archive),
    title: meta.titleUnicode || meta.title,
    artist: meta.artistUnicode || meta.artist,
    creator: meta.creator,
    version: meta.version,
    mode: meta.mode,
    thumbnail,
  }
}

/** Builds a PreviewTrack whose archive is resolved lazily, only when the track is played (A2). All
 *  display/identity fields come from light metadata; `resolveArchive` is called once by
 *  `#startPlayback` to fetch the audio bytes. */
export function lazyTrackFor(fields: {
  entryId: string
  filename: string
  audioFilename: string
  previewTime: number
  title: string
  artist: string
  creator: string
  version: string
  mode: RulesetId
  thumbnail: string | null
  resolveArchive: () => Promise<BeatmapArchive | null>
}): PreviewTrack {
  return { ...fields, archive: null }
}

function sameDifficulty(a: PreviewTrack | null, b: PreviewTrack | null): boolean {
  return !!a && !!b && a.entryId === b.entryId && a.filename === b.filename
}

/** Same underlying *audio* — same set (entryId) + same audioFilename — even if it's a different
 *  difficulty (.osu file) within that set. Switching difficulties of one song must not restart the
 *  preview from 0:00; only genuinely changing song should. */
function sameAudio(a: PreviewTrack | null, b: PreviewTrack | null): boolean {
  return !!a && !!b && a.entryId === b.entryId && a.audioFilename === b.audioFilename
}

function shuffledIndicesFor(length: number): number[] {
  const order = Array.from({ length }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

class PreviewPlayerStore {
  // --- reactive state (private: all external reads go through the getters below, all writes
  // happen only from inside this class's own methods) ---
  #queue = $state<PreviewTrack[]>([])
  /** Playback order used by next()/prev() when shuffled — a permutation of indices into
   *  `#queue`, regenerated whenever shuffle is turned on and whenever the queue changes while
   *  shuffle is already on. */
  #shuffleOrder = $state<number[]>([])
  #isShuffled = $state(false)
  #current = $state<PreviewTrack | null>(null)
  #isPlaying = $state(false)
  #currentTime = $state(0)
  #duration = $state(0)

  /** The full ordered queue for whichever library is currently backing the jukebox — populated
   *  by `setQueue()`, normally called by SongSelect (or, later, any other screen that owns the
   *  authoritative beatmap-library read) whenever its loaded library entries change. Never
   *  invented here: this module has no IndexedDB access of its own, on purpose, so there is
   *  exactly one place library rows get turned into tracks. Treat as read-only — mutate via
   *  `setQueue()`, not by pushing/splicing this array directly. */
  get queue(): PreviewTrack[] { return this.#queue }
  get isShuffled(): boolean { return this.#isShuffled }
  get current(): PreviewTrack | null { return this.#current }
  get isPlaying(): boolean { return this.#isPlaying }
  get currentTime(): number { return this.#currentTime }
  get duration(): number { return this.#duration }
  /** 0..1 (or 0 while duration is unknown/zero) — convenience for progress-bar widths so
   *  consumers don't all have to reimplement the same guard against duration being 0/NaN before
   *  decode. */
  get progress(): number {
    return this.#duration > 0 ? Math.min(1, Math.max(0, this.#currentTime / this.#duration)) : 0
  }
  /** Index of `current` within `queue` (by song, i.e. entryId), or -1 if the currently-playing
   *  track isn't part of the active queue (e.g. queue hasn't loaded it yet) or nothing is
   *  playing. For "now playing" highlighting in a playlist panel. */
  get currentIndex(): number {
    const current = this.#current
    return current ? this.#queue.findIndex((t) => t.entryId === current.entryId) : -1
  }
  get hasQueue(): boolean { return this.#queue.length > 0 }

  /** 只读频谱分析出口，供 ui/MusicVisualizer.svelte 一类的可视化组件读取当前点唱机播放的实时
   *  频谱——不是 `$state`（analyser 节点本身的身份在整个 app 生命周期里只会创建一次，见
   *  #ensureAnalyser，节点"身份"不变就没有必要驱动响应式更新；节点内部的频谱数据本来就只能靠
   *  逐帧调用 getByteFrequencyData 主动拉取，不是能被动订阅的响应式值）。懒创建：第一次被访问时
   *  才真正接入共享音频图，因此在从未播放过任何 track 时调用也是安全的——返回一个已经合法可用、
   *  只是暂时收不到信号（还没有 #mediaSource 连进来）的节点，而不是 null。只有真正拿不到
   *  AudioContext 时（理论上不会发生，`audioManager.context` 是不会失败的懒创建 getter，这里仍
   *  做防御性兜底，与本文件其余"宁可静默降级也不抛错"的风格一致）才返回 null。 */
  get analyser(): AnalyserNode | null {
    try {
      return this.#ensureAnalyser()
    } catch {
      return null
    }
  }

  // --- internal plumbing (a fresh Audio() + object URL per track + a monotonic token guarding
  // against a slow-loading track winning a race against a newer one — the exact lifecycle this
  // module already had). Plain (non-$state) private fields — implementation details, not reactive
  // UI state; #currentTime/#duration/#isPlaying above are what's reactive.
  //
  // One element per track, NOT one reusable element — i.e. the lifecycle stays exactly as it was
  // before this module joined the audio graph. A reusable element was tried first (it looks
  // tidier, since `createMediaElementSource()` may be called at most once per element) and
  // reverted: reuse means swapping `src` on a live element and calling `load()` to abort the
  // outgoing load, which is strictly more moving parts than dropping the element outright, for no
  // measured benefit. Keeping the proven lifecycle costs one extra MediaElementAudioSourceNode
  // per track, which is disconnected on detach and collected with its element.
  //
  // (An intermediate version of this comment blamed the reusable element for a
  // `blob:… net::ERR_FILE_NOT_FOUND` seen during verification. That was **wrong** and is recorded
  // here so nobody re-derives it: the failing request was measured to be `type=image`, a cover-art
  // thumbnail referenced by .bg-cover/.now-playing-art/.jb-art, and it persisted unchanged after
  // this revert. Root cause is SongSelect.svelte's onDestroy revoking every `entry.thumbnail`
  // object URL while the cross-screen jukebox still hands those same URLs to other screens —
  // nothing to do with audio.)
  #audioEl: HTMLAudioElement | null = null
  #mediaSource: MediaElementAudioSourceNode | null = null
  /** Persistent jukebox output stage. Lives across tracks (only the element and its source node
   *  are per-track), so there is exactly one connection into the shared music bus. */
  #gain: GainNode | null = null
  /** Persistent 频谱分析旁路（供 ui/MusicVisualizer.svelte 一类的可视化组件读取，见下方
   *  `get analyser()`）。与 #gain 同级：跨 track 常驻，只有 #mediaSource 是每 track 一个——
   *  每次换 track 都要把新的 #mediaSource 重新接到这同一个 analyser 上（见 #startPlayback）。 */
  #analyser: AnalyserNode | null = null
  #objectUrl: string | null = null
  #token = 0

  #onTimeUpdate = (): void => { if (this.#audioEl) this.#currentTime = this.#audioEl.currentTime }
  #onDurationChange = (): void => {
    this.#duration = this.#audioEl && Number.isFinite(this.#audioEl.duration) ? this.#audioEl.duration : 0
  }
  #onPlay = (): void => { this.#isPlaying = true }
  #onPause = (): void => { this.#isPlaying = false }
  #onEnded = (): void => { this.#isPlaying = false } // loop=true means this normally won't fire

  /** The jukebox's own output stage, created once and left connected to the shared music bus.
   *  Deliberately lazy: touching it constructs the shared AudioContext, and this module is
   *  imported by screens that may never play a note. */
  #ensureGain(): GainNode {
    const existing = this.#gain
    if (existing) return existing
    const gain = audioManager.context.createGain()
    gain.gain.value = 1 // per-jukebox trim; reserved for the duck/crossfade work of docs/AUDIO.md §1.6
    gain.connect(audioManager.musicGain)
    this.#gain = gain
    return gain
  }

  /** 频谱分析旁路，懒创建、跨 track 常驻——`get analyser()`（供 ui/MusicVisualizer.svelte 一类的
   *  可视化组件读取）与 #startPlayback（把每个新 track 的 #mediaSource 接进来）共用同一个实例。
   *  接在 `#mediaSource → analyser → #gain → musicGain` 这条链路的中间：analyser 是纯粹的旁路
   *  分接（不消耗信号、不改变电平），所以这一步不改变原有输出的音量/静音语义，只是多了一个
   *  可读的分析节点。fftSize/smoothingTimeConstant 在这里给一个面向可视化调好的默认值——具体
   *  消费方（MusicVisualizer）如果需要不同的取值可以自行覆盖，这里只保证"接进去就能用"。 */
  #ensureAnalyser(): AnalyserNode {
    const existing = this.#analyser
    if (existing) return existing
    const analyser = audioManager.context.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.82
    analyser.connect(this.#ensureGain())
    this.#analyser = analyser
    return analyser
  }

  #detachAudio(): void {
    const el = this.#audioEl
    if (!el) return
    el.pause()
    el.removeEventListener('timeupdate', this.#onTimeUpdate)
    el.removeEventListener('durationchange', this.#onDurationChange)
    el.removeEventListener('play', this.#onPlay)
    el.removeEventListener('pause', this.#onPause)
    el.removeEventListener('ended', this.#onEnded)
    el.src = ''
    this.#audioEl = null
    // Unhook this track's source node from the graph; without this the node (and, through it,
    // the element it wraps) stays referenced by the still-live context forever.
    this.#mediaSource?.disconnect()
    this.#mediaSource = null
  }

  #releaseObjectUrl(): void {
    if (this.#objectUrl) {
      URL.revokeObjectURL(this.#objectUrl)
      this.#objectUrl = null
    }
  }

  /** Fully tears down playback: stops audio, releases the blob URL, resets time/duration.
   *  Exported for callers that need a hard stop with no "current track" left playing at all
   *  (SongSelect calls this right before handing off to gameplay, and on unmount) — as opposed
   *  to `pause()`, which keeps `current` and position intact for `resume()`.
   *  The shared audio graph (and the AudioContext behind it) deliberately survives this: it is
   *  owned by AudioManager and reused by gameplay/hit sounds. */
  stop(): void {
    this.#token++
    this.#detachAudio()
    this.#releaseObjectUrl()
    this.#isPlaying = false
    this.#currentTime = 0
    this.#duration = 0
  }

  async #startPlayback(track: PreviewTrack): Promise<void> {
    const myToken = ++this.#token
    this.#detachAudio()
    this.#releaseObjectUrl()
    this.#currentTime = 0
    this.#duration = 0

    const filename = track.audioFilename
    if (!filename) return
    // Resolve the archive lazily (A2): a lazy browse-queue track has no archive resident until this
    // moment. `resolveArchive` does the one-time library.get()+decompress; an eager track just hands
    // back the archive it already holds. Guard the token across the await — a newer play() may have
    // superseded us while the archive was loading.
    const archive = track.archive ?? (track.resolveArchive ? await track.resolveArchive() : null)
    if (myToken !== this.#token) return
    if (!archive) return
    // Beat-sync (beatSync.svelte.ts) reads `current.beatmap.timingPoints`. A lazy browse-queue
    // track (A2) carries no parsed beatmap so the queue never holds every set's beatmap resident;
    // but the ONE track that actually plays has its archive resolved right here, and that archive
    // already carries the parsed difficulties — so attach the playing difficulty's beatmap now.
    // This keeps the audible preview beat-synced without resurrecting the eager-hold-everything
    // memory cost. Eager tracks (trackFor) already set `beatmap`, so don't clobber them.
    if (!track.beatmap) {
      const handle = archive.difficulties.get(track.filename) ?? archive.difficulties.values().next().value
      // handle.load() re-parses just this ONE difficulty from the archive's already-resident raw
      // bytes (see beatmap/types.ts DifficultyHandle) — cheap relative to the unzip/audio-decode
      // work this method already does, and keeps every OTHER difficulty of this archive un-parsed.
      track.beatmap = await handle?.load()
      if (myToken !== this.#token) return
    }
    const bytes = getArchiveFile(archive, filename)
    if (!bytes) return
    // Copy into a fresh ArrayBuffer-backed view: fflate's output type is technically
    // ArrayBufferLike, which Blob's constructor type doesn't accept directly.
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
    if (myToken !== this.#token) { URL.revokeObjectURL(url); return }
    this.#objectUrl = url

    const startSec = track.previewTime >= 0 ? track.previewTime / 1000 : 0
    const el = new Audio(url)
    // Left at 1: loudness is the volume system's job now (this element's output feeds #gain →
    // musicGain → masterGain), not a magic constant buried here. The old hard-coded 0.5 was
    // exactly the "sound path outside the volume system" this migration exists to remove.
    el.volume = 1
    el.loop = true
    el.addEventListener('loadedmetadata', () => {
      if (myToken !== this.#token) return
      try { el.currentTime = startSec } catch { /* clamp/seek quirks are cosmetic only */ }
    }, { once: true })
    el.addEventListener('timeupdate', this.#onTimeUpdate)
    el.addEventListener('durationchange', this.#onDurationChange)
    el.addEventListener('play', this.#onPlay)
    el.addEventListener('pause', this.#onPause)
    el.addEventListener('ended', this.#onEnded)
    this.#audioEl = el
    // Route this element's output into the shared graph. From this call on, the element no longer
    // reaches the speakers directly — everything it produces flows through analyser → musicGain ×
    // masterGain. Going through #ensureAnalyser() rather than #ensureGain() directly inserts the
    // (silent, non-consuming) spectrum tap described on that method — every track's audio becomes
    // observable to `get analyser()` below without this connection needing to know or care whether
    // anything is actually reading it.
    this.#mediaSource = audioManager.context.createMediaElementSource(el)
    this.#mediaSource.connect(this.#ensureAnalyser())
    // A media element wired into a suspended AudioContext does not just play silently — it
    // stalls, because the graph drives it. Resume first so the jukebox actually advances.
    // If the browser refuses (no user gesture yet), AudioManager's own one-shot gesture hook
    // resumes on the next click/keypress and playback picks up from there.
    // Guarded rather than unconditional: `resume()` is async even when it has nothing to do, and
    // an extra microtask here delays this whole method one turn relative to the caller's own
    // effect teardown — enough to perturb unrelated render-ordering races. Nothing to resume,
    // nothing to await.
    if (!audioManager.isRunning) {
      await audioManager.resume()
      if (myToken !== this.#token) return
    }
    try {
      await el.play()
    } catch {
      // Autoplay-policy rejection (no user gesture yet) is fine to swallow — the preview is a
      // nice-to-have, not a required interaction. #onPause / the initial isPlaying=false default
      // already reflect reality in this case since play() never fired the 'play' event.
    }
  }

  // --- public transport controls ---

  /** Plays `track`. If it's already the current *difficulty* (same entryId+filename) and audio
   *  is already loaded, this is a no-op — matches the previous SongSelect behaviour where
   *  re-focusing the same beatmap didn't restart its audio. Anything else (a different track, or
   *  the same track but not currently loaded) starts fresh playback from that track's
   *  PreviewTime. */
  play(track: PreviewTrack): void {
    if (sameDifficulty(this.#current, track) && this.#audioEl) return
    // Same *audio* (another difficulty of the same song) that's already playing: adopt the new
    // difficulty for display but keep the track playing — don't tear it down and restart from 0:00.
    // This is the "同一首歌切难度就从头重放" the user hit while browsing difficulties within one set.
    if (sameAudio(this.#current, track) && this.#audioEl && this.#isPlaying) {
      this.#current = track
      return
    }
    this.#current = track
    void this.#startPlayback(track)
  }

  /** Pauses in place — position is preserved for `resume()`. Does not clear `current` or the
   *  loaded audio, unlike `stop()`. */
  pause(): void {
    this.#audioEl?.pause()
  }

  /** Resumes from a `pause()`. If playback was fully torn down (`stop()`, or nothing has ever
   *  played), falls back to restarting `current` from scratch — a harmless no-op if there's no
   *  current track either. */
  resume(): void {
    const el = this.#audioEl
    if (el) {
      // Same reason as #startPlayback: the element is slaved to the shared context, so it can
      // only advance once that context is running.
      void audioManager.resume().then(() => el.play()).catch(() => { /* autoplay-policy rejection is fine to swallow */ })
    } else if (this.#current) {
      void this.#startPlayback(this.#current)
    }
  }

  togglePlayPause(): void {
    if (this.#isPlaying) this.pause()
    else this.resume()
  }

  #orderedIndices(): number[] {
    return this.#isShuffled ? this.#shuffleOrder : this.#queue.map((_, i) => i)
  }

  #step(direction: 1 | -1): void {
    if (this.#queue.length === 0) return
    const order = this.#orderedIndices()
    const pos = this.#current ? order.indexOf(this.currentIndex) : -1
    const nextPos = pos === -1 ? 0 : (pos + direction + order.length) % order.length
    const nextQueueIndex = order[nextPos]
    const track = this.#queue[nextQueueIndex]
    if (track) this.play(track)
  }

  /** Advances to the next track per the current queue order (sequential, or shuffled when
   *  `isShuffled`), wrapping around at the end. No-op on an empty queue. */
  next(): void {
    this.#step(1)
  }

  /** Same as `next()` but backwards. */
  prev(): void {
    this.#step(-1)
  }

  /** Flips shuffle mode. Turning shuffle on rebuilds the internal traversal order as a fresh
   *  random permutation of the queue; turning it off simply reverts `next()`/`prev()` to
   *  sequential queue order — `queue` itself (and therefore any playlist-panel rendering of it)
   *  is never reordered by this, only the traversal order `next()`/`prev()` use. */
  toggleShuffle(): void {
    this.#isShuffled = !this.#isShuffled
    if (this.#isShuffled) this.#shuffleOrder = shuffledIndicesFor(this.#queue.length)
  }

  /** Replaces the active queue — the intended call site is whatever screen owns the
   *  authoritative read of the beatmap library (currently SongSelect) re-deriving its track list
   *  from real library data (storage/db.ts) whenever that data changes. Does not touch
   *  `current`/playback: the track already playing (if any) keeps playing even if it's no longer
   *  present in the new queue, it just won't have a valid `currentIndex` until it (or its song)
   *  reappears. */
  setQueue(tracks: PreviewTrack[]): void {
    this.#queue = tracks
    if (this.#isShuffled) this.#shuffleOrder = shuffledIndicesFor(tracks.length)
  }
}

/** The single shared preview-player instance for the whole app. */
export const previewPlayer = new PreviewPlayerStore()
