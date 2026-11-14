// 05c：星幕喷泉的发射音逻辑。官方 `StarFountainSounds`（`osu.Game/Screens/Menu/StarFountainSounds.cs`）的 TypeScript 移植；
// 游玩内 `KiaiGameplayFountains.Shoot`（:73）与主菜单 `KiaiMenuFountains.Shoot`（:85-86）每次发射都调它的 `Play()`，两处规则相同。
//
// 本文件只放逻辑：时钟与输出都注入。官方用 `Time.Current` 比较两次发射的间隔，用组件自己的调度器排「500 ms 后淡出、再 500 ms 后停止」——
// 调度器与 `Time.Current` 同属一个时钟（游玩内是游玩时钟，暂停就不走；主菜单是真实时间）。这里同样以注入的时钟为准：不用计时器，
// 由宿主每帧调 `update()`，按时钟差惰性求出淡出的进度，所以暂停时（时钟定格）淡出自然停住，也没有需要取消的计时器。
//
// 音源是原创合成（`starFountainSoundOutput.ts`），不使用官方的样本与资源名（`StarFountainSounds.cs:31-32` 的两个资源名属于 `ppy.osu.Game.Resources`，永不可抄）。

/** 官方 `shoot_retrigger_delay = 500`（`StarFountainSounds.cs:15`，毫秒）。 */
export const SHOOT_RETRIGGER_DELAY_MS = 500
/** 官方 `loop_fade_duration = 500`（`StarFountainSounds.cs:16`，毫秒）。 */
export const LOOP_FADE_DURATION_MS = 500

/** 发射音的输出端：宿主把它接到真实的音频，测试里换成记录用的假输出。 */
export interface StarFountainSoundOutput {
  /** 播一声发射音（一次性）。 */
  playShoot(): void
  /** 开始循环音（官方 `loopSample.Play()`）。 */
  startLoop(): void
  /** 停掉循环音（官方 `loopSample.Stop()`）；没在播时也可以调。 */
  stopLoop(): void
  /** 循环音音量，0..1。 */
  setLoopVolume(volume: number): void
  /** 循环音随游玩暂停（官方 `PausableSkinnableSound`）：暂停时不出声，继续时接着播。 */
  setLoopPaused(paused: boolean): void
  /**
   * 所属的 `StarFountainSounds` 已释放（49v）。此后所有还没开始的音都不再开始——包括首次异步解码慢、解码完成时才要起的发射音与循环音；
   * 已经开始的发射音照常播完（官方一次性样本一旦起播就不受组件销毁影响），在播的循环音停掉。幂等。
   */
  dispose(): void
}

export class StarFountainSounds {
  readonly #now: () => number
  readonly #output: StarFountainSoundOutput
  /** 官方 `lastPlayback`（`double?`）。 */
  #lastPlayback: number | null = null
  /** 官方 `loopSample.RequestedPlaying`。 */
  #loopRequested = false
  /** 已排定的淡出起点（官方 `loopFadeDelegate` 的执行时刻）；没有则为 null。淡出的终点（停止）是它 + 500 ms。 */
  #fadeStartAt: number | null = null
  #volume = 1
  #paused = false
  #disposed = false

  constructor(now: () => number, output: StarFountainSoundOutput) {
    this.#now = now
    this.#output = output
  }

  /** 一次发射（左右同时算一次）。官方 `StarFountainSounds.Play()`，`:36-69`。 */
  play(): void {
    if (this.#disposed) return
    // `:38-39`：取消尚未执行的淡出与停止。
    this.#fadeStartAt = null
    const now = this.#now()
    try {
      // `:44-49`：距上一次超过 500 ms（严格大于）或从未播过：停循环音、播发射音。
      if (this.#lastPlayback === null || now - this.#lastPlayback > SHOOT_RETRIGGER_DELAY_MS) {
        this.#output.stopLoop()
        this.#loopRequested = false
        this.#output.playShoot()
        return
      }
      // `:52-56`：循环音没在播才起（已在播不重启），起之前音量回到 1。
      if (!this.#loopRequested) {
        this.#setVolume(1, true)
        this.#output.startLoop()
        this.#loopRequested = true
      }
      // `:59-63`：排一次 500 ms 后开始、500 ms 内线性到 0、再停止的淡出。
      this.#fadeStartAt = now + SHOOT_RETRIGGER_DELAY_MS
    } finally {
      this.#lastPlayback = now
    }
  }

  /** 每帧调用一次：推进淡出（按时钟差求进度）。没有排定的淡出时什么都不做。 */
  update(): void {
    if (this.#disposed || this.#fadeStartAt === null) return
    const now = this.#now()
    if (now < this.#fadeStartAt) return
    const progress = (now - this.#fadeStartAt) / LOOP_FADE_DURATION_MS
    if (progress >= 1) {
      this.#setVolume(0)
      this.#output.stopLoop()
      this.#loopRequested = false
      this.#fadeStartAt = null
      return
    }
    this.#setVolume(1 - progress)
  }

  /** 循环音随暂停（游玩内：游玩时钟是否暂停）。状态没变时不通知输出。 */
  setPaused(paused: boolean): void {
    if (this.#disposed || paused === this.#paused) return
    this.#paused = paused
    this.#output.setLoopPaused(paused)
  }

  dispose(): void {
    if (this.#disposed) return
    if (this.#loopRequested) this.#output.stopLoop()
    this.#loopRequested = false
    this.#fadeStartAt = null
    this.#disposed = true
    // 49v：让输出端也知道——还在解码的发射音不要在宿主（主菜单）已经卸载之后才起。
    this.#output.dispose()
  }

  #setVolume(volume: number, force = false): void {
    if (!force && volume === this.#volume) return
    this.#volume = volume
    this.#output.setLoopVolume(volume)
  }
}

/**
 * 主菜单的一次发射（官方 `KiaiMenuFountains.Shoot`，`:84-86`）：游戏在后台（`host.IsActive` 为假）时不放发射音——官方注释说后台时有点吵。
 * 不触发就是整个 `Play()` 都不调，所以「上一次发射」的时刻也不更新。游玩内的喷泉没有这道门（`KiaiGameplayFountains.Shoot` 无条件调 `Play()`）。
 */
export function playMenuFountainSound(sounds: StarFountainSounds, isHostActive: () => boolean): void {
  if (isHostActive()) sounds.play()
}
