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
    return true
  }

  state(): ResultsTrackState {
    const clock = this.#clock
    if (clock === null) return 'idle'
    return clock.getCurrentTimeMs() < clock.durationMs ? 'playing' : 'ended'
  }

  /** 此刻播到谱面的第几毫秒；没有音轨或已放完时为 `null`（节拍读不到时间，退回静息）。 */
  trackTimeMs(): number | null {
    const clock = this.#clock
    if (clock === null) return null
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
    clock.setVolume(RESULTS_TRACK_FADE_FLOOR)
    this.#schedule(() => {
      clock.dispose()
      release?.()
    }, RESULTS_TRACK_FADE_MS)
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
