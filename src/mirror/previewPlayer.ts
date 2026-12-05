// #31 卡片上的试听按钮背后的播放器：同一时刻只响一个（官方 `PreviewTrackManager`：开始新预览会停掉别的，`PreviewTrackManager.cs:47-53`）。
// #73：一次试听「占用」音频直到它结束：开始时占用（点唱机让位），停止、放完、失败时放回（点唱机按先前状态接着播）；A 换 B 不放回（官方 `:57-58` 只在
// 当前这条自己停下时才还原）。让位与还原的状态机在 `jukebox.ts` 的 `holdForPreview()`，这里只管「什么时候占、什么时候放」。
// 试听文件来自官方域名的 `b.ppy.sh/preview/<id>.mp3`，用 `<audio>` 播（不经 `fetch`，不受 CORS 限制）。

export interface PreviewAudio {
  src: string
  volume: number
  currentTime: number
  /** 总长（秒）；元数据还没到时是 `NaN`（`HTMLMediaElement.duration`）。#87 PR-C 漫游台的试听进度读它。 */
  readonly duration?: number
  /** #87：漫游电台缓冲时的试听循环放（Q8，`HTMLMediaElement.loop`）。 */
  loop?: boolean
  readonly paused?: boolean
  play(): Promise<void>
  pause(): void
  addEventListener(type: 'ended' | 'error', listener: () => void): void
  removeEventListener(type: 'ended' | 'error', listener: () => void): void
}

export interface PreviewState {
  /** 正在试听的集合号。 */
  readonly playing: number | null
  /** 最近一次试听失败的集合号（下一次试听开始时清掉）。 */
  readonly failed: number | null
}

export interface PreviewPlayer {
  /** 点同一个集合停掉它，点另一个换过去。`loop`（#87 漫游电台缓冲时的顶替，Q8）：循环放，放完不结束试听。 */
  toggle(setId: number, url: string, options?: { readonly loop?: boolean }): Promise<void>
  stop(): void
  /** #120：漫游电台缓冲转正时，正在试听的那一条在 `ms` 内线性淡出到无声，然后停下（同 `stop`）。没在试听是空操作。 */
  fadeOut(ms: number): void
  /** #87：暂停 / 接着放正在试听的那一条（占用不放回：点唱机仍让着位）。没在试听是空操作。 */
  pause(): void
  resume(): void
  /** #87：正在试听、且没暂停。 */
  sounding(): boolean
  /** #87 PR-C：正在试听的那一条放到哪了（秒）与总长（不知道时 `null`）；没在试听时 `null`。漫游台每帧读它画进度线与「试听中 m:ss」。 */
  position(): { readonly setId: number; readonly time: number; readonly duration: number | null } | null
  state(): PreviewState
  subscribe(listener: (state: PreviewState) => void): () => void
}

export interface PreviewPlayerDeps {
  create(url: string): PreviewAudio
  /** 一次试听开始时占用音频（点唱机让位）。从一条换到另一条时不会再调。 */
  acquire(): void
  /** 试听结束（停止、放完、失败）时放回音频（点唱机按先前状态接着播）。只在占用过时调用，每次占用至多一次。 */
  release(): void
  /** 试听音量（0..1，随主音量与音乐音量）。 */
  volume(): number
  /** #120 淡出用的时钟与排程（毫秒）；缺省 `performance.now` 与 `setTimeout`，单测注入假的。 */
  now?(): number
  schedule?(fn: () => void, ms: number): void
}

/** #120 淡出每一步的间隔（毫秒，约一帧）。 */
const FADE_STEP_MS = 16

export function createPreviewPlayer(deps: PreviewPlayerDeps): PreviewPlayer {
  let playing: number | null = null
  let failed: number | null = null
  let audio: PreviewAudio | null = null
  let detach: (() => void) | null = null
  let holding = false
  const listeners = new Set<(state: PreviewState) => void>()

  const emit = (): void => {
    const s = { playing, failed }
    for (const l of [...listeners]) l(s)
  }

  function halt(): void {
    detach?.()
    detach = null
    audio?.pause()
    audio = null
    playing = null
  }

  function release(): void {
    if (!holding) return
    holding = false
    deps.release()
  }

  function stop(): void {
    if (playing === null && audio === null && !holding) return
    halt()
    release()
    emit()
  }

  async function toggle(setId: number, url: string, options?: { readonly loop?: boolean }): Promise<void> {
    if (playing === setId) {
      stop()
      return
    }
    halt()
    failed = null
    let el: PreviewAudio
    try {
      el = deps.create(url)
      el.volume = deps.volume()
      if (options?.loop === true) el.loop = true
    } catch (err) {
      // 建不出播放元素：和播放失败同一条路——放回（A 换 B 时前一条已经停了，占用不能留着）、按钮上说明一句。先建后占，从空闲状态来的这次还没占过。
      console.error('[preview] cannot create the preview audio element', err)
      release()
      failed = setId
      emit()
      return
    }
    if (!holding) {
      holding = true
      deps.acquire() // A 换 B 时已经占着：不再占一次
    }
    const finish = (): void => {
      if (audio !== el) return
      halt()
      release()
      emit()
    }
    const fail = (): void => {
      if (audio !== el) return
      halt()
      release()
      failed = setId
      emit()
    }
    el.addEventListener('ended', finish)
    el.addEventListener('error', fail)
    detach = () => {
      el.removeEventListener('ended', finish)
      el.removeEventListener('error', fail)
    }
    audio = el
    playing = setId
    emit()
    try {
      await el.play()
    } catch {
      // 地址不可用、解码失败、浏览器拒绝自动播放：回到空闲，按钮上说明一句（不弹通知，试听是顺手功能）。
      fail()
    }
  }

  const now = (): number => deps.now?.() ?? performance.now()
  const schedule = (fn: () => void, ms: number): void => {
    if (deps.schedule) deps.schedule(fn, ms)
    else setTimeout(fn, ms)
  }

  function fadeOut(ms: number): void {
    const el = audio
    if (el === null) return
    const from = el.volume
    const startedAt = now()
    const step = (): void => {
      if (audio !== el) return // 淡出途中停了、换了别的试听：不再动
      const k = ms <= 0 ? 1 : Math.min(1, (now() - startedAt) / ms)
      el.volume = from * (1 - k)
      if (k >= 1) stop()
      else schedule(step, FADE_STEP_MS)
    }
    step()
  }

  return {
    toggle,
    stop,
    fadeOut,
    pause() {
      if (audio === null) return
      audio.pause()
      emit()
    },
    resume() {
      const el = audio
      const id = playing
      if (el === null) return
      void el.play().then(emit, () => {
        if (audio !== el) return
        halt()
        release()
        failed = id
        emit()
      })
    },
    sounding: () => audio !== null && audio.paused !== true,
    position() {
      if (audio === null || playing === null) return null
      const d = audio.duration
      return { setId: playing, time: audio.currentTime, duration: typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : null }
    },
    state: () => ({ playing, failed }),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
