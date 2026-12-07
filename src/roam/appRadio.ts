// #87 漫游电台与预下载窗口的装配（写法同 `appRoam.ts`：模块级单例）：把 `radio.ts`、`prefetch.ts` 的纯逻辑接上点唱机、官方试听、漫游缓存、谱面库与下载管理。
//
// 生命期（`App.svelte` 与 `RoamStage.svelte` 调用）：
//   · 进漫游台 `enterRoam()`：打开漫游的联网闸门，点唱机进电台模式，预下载窗口开始工作（上台立即下在播的那张，Q2）；
//   · 漫游台卸载（开局）`roamStageHidden()`；开局 `roamPlayStarting()`；从结算页回到漫游台再 `enterRoam()`（重新对台）；
//   · 离开漫游 `leaveRoam()`：电台退出（#199：回主菜单、去选歌页都让在响的那首接着放），预下载解除武装，漫游来源的在途下载整批取消，联网闸门关上。
//     离开之后到下次进漫游台之前，漫游不发任何请求：非漫游的游玩零请求（`tests/31-mirror-listing.spec.ts` 守着）。
// 模块加载时不建任何东西、不发请求；第一次进漫游台才建。

import { loadOszEntries } from '../beatmap/osz.ts'
import { currentLocalSetIds, downloads, previews, subscribeLocalSetIds } from '../mirror/appMirror.ts'
import { jukeboxTrackFor, loadArchiveUncached } from '../screens/jukeboxTrack.ts'
import { libraryDifficultyOf } from '../screens/roam/roamStageModel.ts'
import { jukebox, type JukeboxTrack } from '../shell/jukebox.ts'
import { library } from '../storage/library.ts'
import { appRoam, closeRoamEgress, openRoamEgress, setIdForOnline, setRoamPrefetchGate, subscribeRoamReset, type AppRoam } from './appRoam.ts'
import { currentRoamCacheLimit, roamCache, setRoamCacheLivePins, setSource } from './appRoamCache.ts'
import { createRoamPrefetcher, type RoamPrefetcher } from './prefetch.ts'
import { createRoamRadio, radioTrackId, type RadioFiller, type RoamRadio } from './radio.ts'
import type { RoamResumeJukebox } from './resumeFromRadio.ts'
import { listingCardOf } from './session.ts'
import type { RoamCard } from './types.ts'

const available = (onlineSetId: number): boolean => roamCache.has(onlineSetId) || currentLocalSetIds().has(onlineSetId)

/** 库、缓存、下载状态的变化合成一路通知（电台与预下载窗口都订它）。 */
function subscribeSources(listener: () => void): () => void {
  const offCache = roamCache.subscribe(listener)
  const offDownloads = downloads.subscribe(() => listener())
  const offLocal = subscribeLocalSetIds(() => listener())
  return () => {
    offCache()
    offDownloads()
    offLocal()
  }
}

/**
 * 这张卡能放的完整曲目：库里或缓存里那一集的这张难度（认不出就用第一张难度，音频是同一首）。
 * #199：在谱面库里的，带上它在库里的身份（`libraryTrack`，与选歌页 / 主菜单建的那一份同形）：库里正放着这一首时电台直接接过去，离开漫游时留下的这首认回库队列。
 */
async function fullTrack(card: RoamCard): Promise<JukeboxTrack | null> {
  const id = await setIdForOnline(card.set.setId)
  if (id === null) return null
  const meta = await setSource.metaOf(id)
  const diff = meta === undefined ? undefined : (libraryDifficultyOf(meta.sets, card.diff.beatmapId, card.diff.md5) ?? meta.sets[0])
  if (diff === undefined) return null
  const track = jukeboxTrackFor(id, diff, async (setId, wanted) => {
    const raw = await setSource.rawOf(setId)
    return raw === undefined ? null : loadOszEntries(raw.data, wanted)
  })
  const inLibrary = (await library.meta.get(id)) !== undefined
  return { ...track, id: radioTrackId(card.set.setId), ...(inLibrary ? { libraryTrack: jukeboxTrackFor(id, diff, loadArchiveUncached) } : {}) }
}

/** 缓冲时顶着的官方试听：循环放（Q8）。 */
const filler: RadioFiller = {
  start(card) {
    // #199：本地来源的卡没有试听地址（不联网）：不顶；它在库里，电台随后直接放整曲。
    if (card.set.local === true || card.set.previewUrl === '') return
    if (previews.state().playing === card.set.setId) return
    void previews.toggle(card.set.setId, card.set.previewUrl, { loop: true })
  },
  stop: () => previews.stop(),
  fadeOut: (ms) => previews.fadeOut(ms),
  pause: () => previews.pause(),
  resume: () => previews.resume(),
  sounding: () => previews.sounding(),
  positionMs(card) {
    const p = previews.position()
    return p !== null && p.setId === card.set.setId ? p.time * 1000 : null
  },
  subscribe: (listener) => previews.subscribe(() => listener()),
}

let wired: { roam: AppRoam; radio: RoamRadio; prefetcher: RoamPrefetcher } | null = null

function wire(): { roam: AppRoam; radio: RoamRadio; prefetcher: RoamPrefetcher } {
  const roam = appRoam()
  if (wired !== null && wired.roam === roam) return wired
  const { session } = roam
  const radio = createRoamRadio({
    session,
    jukebox,
    filler,
    available,
    fullTrack,
    download: (setId) => downloads.viewOf(setId),
    subscribeSources,
    pin: (setId) => roamCache.pin(setId, 'radio'),
    unpin: (setId) => roamCache.unpin(setId, 'radio'),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })
  const prefetcher = createRoamPrefetcher({
    list: () => session.list(),
    playing: () => session.playing(),
    available,
    cachedIds: () => roamCache.ids(),
    pinnedIds: () => roamCache.pinnedIds(),
    limit: currentRoamCacheLimit,
    request(card) {
      if (card.set.local === true) return // #199：本地来源的卡在库里，不下载（库的读数还没到时窗口会以为要下）
      session.noteDownload(card.set.setId)
      void downloads.request(listingCardOf(card.set), 'roam', { quiet: true }) // 后台预下载不出进度卡（漫游台与点唱机显示缓冲进度）
    },
    phaseOf: (setId) => downloads.viewOf(setId)?.phase ?? null,
    cancel(setId) {
      if (downloads.sourceOf(setId) === 'roam') downloads.cancel(setId)
    },
    subscribe(listener) {
      const offSession = session.subscribe(listener)
      const offSources = subscribeSources(listener)
      return () => {
        offSession()
        offSources()
      }
    },
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })
  // 预下载窗口里的卡、电台在放的那张都钉在缓存里（预下载不会把窗口里的卡淘汰）。开局时的单张预下载也按窗口的预算放行。
  setRoamCacheLivePins(() => [...prefetcher.windowSetIds()], 'prefetch')
  setRoamPrefetchGate((setId) => !prefetcher.active() || prefetcher.windowSetIds().includes(setId))
  wired = { roam, radio, prefetcher }
  return wired
}

// 设置里删全部：旧会话作废，电台与窗口跟着退（漫游台随后按新会话重新进来）。
subscribeRoamReset(() => {
  if (wired === null) return
  wired.radio.exit(false)
  wired.prefetcher.stop()
  wired = null
})

let inRoam = false
let stageVisible = false

/** 进漫游台（含从结算页回来）：打开联网闸门、点唱机进电台、预下载窗口开始。先等缓存的索引读进来（否则在缓存里的那张会先被当成要缓冲）。 */
export function enterRoam(): void {
  openRoamEgress()
  inRoam = true
  stageVisible = true
  void roamCache
    .load()
    .catch((error: unknown) => console.error('[roam] loading the roam cache failed', error))
    .then(() => {
      if (!inRoam) return
      const w = wire()
      w.radio.enter()
      if (!stageVisible) w.radio.setStage(false)
      w.prefetcher.start()
    })
}

/** 漫游台卸载（开局，或离开时）：电台不再跟会话换台，直到回来。 */
export function roamStageHidden(): void {
  stageVisible = false
  wired?.radio.setStage(false)
}

/** 漫游的一局要开了：电台收回后台换台（结算页上点过「下一首」的）。 */
export function roamPlayStarting(): void {
  wired?.radio.suspend()
}

/**
 * 离开漫游（回主菜单或去选歌页）。#199：两处都让电台在响的那首接着放，不掐断、不重头（改了 Q6「选歌页马上换回库」）：
 * 库里也有这一集的认回库队列里那一项（选歌页把它当全局选中），只在缓存里的挂在库队列当前曲目之后，放完接库里的下一首；
 * 玩家选了别的谱面、点了下一首才换，换的时候交叉淡化（`jukebox.ts` 的 `CARRIED_TRACK_CROSSFADE_MS`）。
 */
export function leaveRoam(): void {
  inRoam = false
  stageVisible = false
  closeRoamEgress()
  if (wired !== null) {
    wired.radio.exit(true)
    wired.prefetcher.stop()
  }
  downloads.cancelSource('roam')
}

// ---- #135：从电台当前位置接续（适用条件在 `resumeFromRadio.ts`）----

/** 点唱机此刻的读数：在放哪一首、真的在响没有、是不是缓冲中顶着官方试听、放到哪了。 */
export function jukeboxResumeReading(): RoamResumeJukebox {
  const snapshot = jukebox.getSnapshot()
  return { trackId: jukebox.currentTrack?.id ?? null, playing: snapshot.playing, buffering: snapshot.radioBuffering !== null, timeMs: jukebox.currentTimeMs() }
}

let startPress: { readonly onlineSetId: number; readonly jukebox: RoamResumeJukebox } | null = null

/** 漫游台上按了「开始游玩」：记下这一刻的点唱机（整曲还是试听）。 */
export function noteRoamStartPress(onlineSetId: number): void {
  startPress = { onlineSetId, jukebox: jukeboxResumeReading() }
}

/** 开局时取走按下那一刻的记录（取走即清，每次漫游开局都取，免得留到下一局）。调用方核对集合号：结算页「下一张」这类不经漫游台按钮的开局对不上。 */
export function takeRoamStartPress(): { readonly onlineSetId: number; readonly jukebox: RoamResumeJukebox } | null {
  const press = startPress
  startPress = null
  return press
}

/** 电台此刻的状态（漫游台读）；没进过漫游时是关着的。 */
export function roamRadio(): RoamRadio | null {
  return wired?.radio ?? null
}
