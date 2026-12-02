// 结算页继续放歌（#17 PR-1，方案 1.5）：游玩音轨交给结算页的状态机。
//
// 官方：通关流程不停游玩时钟（`GameplayClockContainer.Stop()` 只出现在等帧、失败、暂停这几处，`Player.cs:383`、`:1024`、`:1085`；挂起时 `fadeOut()` 只淡画面，
// `:1182-1193`、`:1294-1297`），结算页允许全局音轨控制（`ResultsScreen.cs:46-47`），歌放完之后 `MusicController` 只有 `!beatmap.Disabled` 才切下一首
// （`MusicController.cs:544-547`），而结算页锁着选歌（`ResultsScreen.cs:44` `DisallowExternalBeatmapRulesetChanges`），所以放到尾奏结束就安静下来，不切歌。
// 这是读源码推出的，没在官方客户端上听过。
//
// 本仓：游玩屏在非失败的 `finishRun` 里把还在放的 `AudioClock`（连同它后面的滤波器链）交给这里，不重建音源、不改路由，所以交接没有缺口也没有咔哒声；
// 之后读它的时间给评级光晕的节拍用。离开结算页（返回、重试、开回放）、或点唱机 / 谱面列表试听要出声时，由壳层调 `stop()`：先把增益压到接近 0（`setVolume` 是
// 时间常数 10 ms 的指数趋近），淡出一小段之后才销毁，免得在波形中途硬切出爆音。
//
// 偏离官方（有意）：官方的音轨就是全局那一条，点唱机、预览与它是同一个对象；本仓这条是游玩屏留下的独立时钟，所以「别的音轨要出声」时它直接让位（停掉，不是压静音再恢复）：
// 点唱机开播（`jukebox` 状态变为在播）、谱面列表试听占用（`appMirror` 的 `acquire`）。状态机本身只管接手 / 放着 / 放完 / 停。

/** 交接过来的时钟：`AudioClock` 里这里用到的那一部分（单测注入假的）。 */
export interface ResultsTrackClock {
  /** 谱面时间（毫秒，已减去偏移，是此刻听到的位置）。放完之后还会继续往后数。 */
  getCurrentTimeMs(): number
  /** 音轨总长（毫秒）。 */
  readonly durationMs: number
  /** 是不是在放（暂停后为假）。 */
  readonly isPlaying: boolean
  /** 此刻的基准速率（mod 速率 × 观看倍速；交接时观看倍速已回到 1），继续播放时原样传回。 */
  readonly currentRate: number
  pause(): void
  resume(rate: number): void
  setVolume(volume: number): void
  dispose(): void
}

export type ResultsTrackState = 'idle' | 'playing' | 'ended'

/** 停的时候增益压到这个值（非零：`AudioClock.setVolume(0)` 是瞬间到 0，会硬切）。 */
export const RESULTS_TRACK_FADE_FLOOR = 0.001
/** 压下去之后等多久再销毁：时间常数 10 ms，80 ms = 8 个时间常数，残余 −70 dB 以下。 */
export const RESULTS_TRACK_FADE_MS = 80

type Schedule = (fn: () => void, ms: number) => () => void

export class ResultsTrack {
  readonly #schedule: Schedule
  #clock: ResultsTrackClock | null = null
  #release: (() => void) | null = null
  readonly #listeners = new Set<() => void>()
  readonly #endListeners = new Set<() => void>()
  #cancelEnd: (() => void) | null = null

  constructor(schedule: Schedule = (fn, ms) => {
    const handle = setTimeout(fn, ms)
    return () => clearTimeout(handle)
  }) {
    this.#schedule = schedule
  }

  /**
   * 接手一条还在放的音轨。`release` 在真正销毁时调一次（断开它后面的滤波器链等）。
   * 交接前已经放完的不接，返回 `false`，调用方照旧自己销毁。已经有一条时先停掉旧的。
   */
  adopt(clock: ResultsTrackClock, release: () => void): boolean {
    if (clock.getCurrentTimeMs() >= clock.durationMs) return false
    this.stop()
    this.#clock = clock
    this.#release = release
    this.#armEnd()
    this.#notify()
    return true
  }

  /** 自然放完的那一刻通知（点唱机据此把按钮切回「播放」）。暂停时不会触发，继续后按剩余时长重新排。 */
  onEnded(listener: () => void): () => void {
    this.#endListeners.add(listener)
    return () => {
      this.#endListeners.delete(listener)
    }
  }

  /** 按剩余时长（谱面毫秒 ÷ 当前速率）排一个「放完了」的定时；到点时读一次时钟确认真放完了，没到就按新剩余重排（速率变过、时钟漂移）。 */
  #armEnd(): void {
    this.#cancelEnd?.()
    this.#cancelEnd = null
    const clock = this.#clock
    if (clock === null || !clock.isPlaying) return
    const remaining = clock.durationMs - clock.getCurrentTimeMs()
    if (remaining <= 0) return
    this.#cancelEnd = this.#schedule(() => {
      this.#cancelEnd = null
      if (this.#clock !== clock) return
      if (clock.getCurrentTimeMs() >= clock.durationMs) {
        for (const listener of [...this.#endListeners]) listener()
        this.#notify()
      } else this.#armEnd()
    }, Math.ceil(remaining / Math.max(clock.currentRate, 0.05)) + 20)
  }

  /** 订阅「有没有音轨、在不在放」的变化（接手、暂停、继续、停）。点唱机据此显示状态（`App.svelte` 接线，`resultsTrackWiring.ts`）。 */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener()
  }

  /** 手里有没有音轨（含暂停的、放完的；停了才没有）。 */
  active(): boolean {
    return this.#clock !== null
  }

  /** 此刻在出声：有音轨、没暂停、没放完。 */
  isPlaying(): boolean {
    const clock = this.#clock
    return clock !== null && clock.isPlaying && clock.getCurrentTimeMs() < clock.durationMs
  }

  /** 官方 `MusicController.Stop(requestedByUser)`：用户暂停（工具栏音乐按钮、Now Playing、音乐热键）。放完了的不动。 */
  pause(): void {
    const clock = this.#clock
    if (clock === null || !clock.isPlaying) return
    clock.pause()
    this.#cancelEnd?.()
    this.#cancelEnd = null
    this.#notify()
  }

  /** 官方 `Play(requestedByUser: true)`：从暂停处接着放；已经在放或已放完的不动。 */
  resume(): void {
    const clock = this.#clock
    if (clock === null || clock.isPlaying || clock.getCurrentTimeMs() >= clock.durationMs) return
    clock.resume(clock.currentRate)
    this.#armEnd()
    this.#notify()
  }

  /** 当前位置（毫秒），没有音轨时为 0（点唱机进度条用）。 */
  timeMs(): number {
    return this.#clock?.getCurrentTimeMs() ?? 0
  }

  lengthMs(): number {
    return this.#clock?.durationMs ?? 0
  }

  state(): ResultsTrackState {
    const clock = this.#clock
    if (clock === null) return 'idle'
    return clock.getCurrentTimeMs() < clock.durationMs ? 'playing' : 'ended'
  }

  /** 此刻播到谱面的第几毫秒；没有音轨或已放完时为 `null`（节拍读不到时间，退回静息）。 */
  trackTimeMs(): number | null {
    const clock = this.#clock
    if (clock === null || !clock.isPlaying) return null // 暂停时节拍退回静息（官方 `BeatSyncedContainer.cs:95`：时钟不走就不跟拍）
    const t = clock.getCurrentTimeMs()
    return t < clock.durationMs ? t : null
  }

  /** 停：立刻不再报时间，增益压下去，淡出之后销毁。没有音轨时空操作。 */
  stop(): void {
    const clock = this.#clock
    const release = this.#release
    if (clock === null) return
    this.#clock = null
    this.#release = null
    this.#cancelEnd?.()
    this.#cancelEnd = null
    clock.setVolume(RESULTS_TRACK_FADE_FLOOR)
    this.#schedule(() => {
      clock.dispose()
      release?.()
    }, RESULTS_TRACK_FADE_MS)
    this.#notify()
  }
}

/** 全站唯一的一条（同一时刻只有一局的结算页）。 */
export const resultsTrack = new ResultsTrack()

// 端到端的测试钩子（同 `window.__owUiSounds` 的惯例，只在 `__OW_TEST_HOOKS__` 为真的构建里暴露，见 issue #4）：
//   `window.__owResultsTrack()` → `{ state, trackTimeMs }`，读结算页那条音轨此刻的状态与播到的位置。
if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
  ;(window as unknown as { __owResultsTrack?: () => { state: ResultsTrackState; trackTimeMs: number | null } }).__owResultsTrack = () => ({
    state: resultsTrack.state(),
    trackTimeMs: resultsTrack.trackTimeMs(),
  })
}
