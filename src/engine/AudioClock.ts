// Single source of truth for "what time is it in the song".
// SPEC.md #3: judgement must never read requestAnimationFrame timestamps —
// everything (gameplay, rendering) reads AudioClock.getCurrentTime().

export interface AudioClockOptions {
  /** User-tunable calibration to compensate for output/monitor latency, in ms. Positive = audio perceived later than it plays. */
  audioOffsetMs?: number
  /**
   * Where this clock's music output is routed. Inject `audioManager.musicGain` (see
   * src/audio/AudioManager.ts) so playback obeys the global Music × Master volume chain —
   * GainNodes in series multiply, which is exactly the aggregation semantics official osu!
   * gets from `AggregateBindable` (docs/AUDIO.md §1.2).
   *
   * Defaults to `context.destination`, i.e. the pre-AudioManager behaviour, so a bare
   * `new AudioClock(ctx)` (DebugHarness-style throwaway usage) still makes noise.
   */
  destination?: AudioNode
  /** Per-clock volume (0..1), multiplied on top of whatever `destination` already applies. */
  volume?: number
}

export class AudioClock {
  private readonly context: AudioContext
  private buffer: AudioBuffer | null = null
  private source: AudioBufferSourceNode | null = null
  private gainNode: GainNode
  private volumeValue: number

  private startedAtContextTime = 0
  private startedAtTrackTime = 0
  private playing = false
  private rate = 1

  /** Estimated fixed pipeline latency (device output buffer), read once from the context. */
  readonly baseLatencyMs: number
  private userOffsetMs: number

  constructor(context: AudioContext, options: AudioClockOptions = {}) {
    this.context = context
    this.gainNode = context.createGain()
    this.gainNode.connect(options.destination ?? context.destination)
    this.volumeValue = clampVolume(options.volume ?? 1)
    this.gainNode.gain.value = this.volumeValue
    // outputLatency is the more accurate figure where available; baseLatency is the fallback.
    const ctxWithOutputLatency = context as AudioContext & { outputLatency?: number }
    const latencySeconds = ctxWithOutputLatency.outputLatency ?? context.baseLatency ?? 0
    this.baseLatencyMs = latencySeconds * 1000
    this.userOffsetMs = options.audioOffsetMs ?? 0
  }

  setUserOffsetMs(ms: number): void {
    this.userOffsetMs = ms
  }

  /** This clock's own track volume (0..1). Multiplies with the Music/Master busses downstream
   *  rather than replacing them — same "every level multiplies" rule as official osu!.
   *  Purely a gain change: it never touches playback position, so `getCurrentTimeMs()` (and
   *  therefore judgement) is unaffected. */
  setVolume(volume: number): void {
    this.volumeValue = clampVolume(volume)
    // Ramp rather than assign: a step change in gain is an audible click. 10ms reads as instant.
    if (this.volumeValue === 0) this.gainNode.gain.setValueAtTime(0, this.context.currentTime)
    else this.gainNode.gain.setTargetAtTime(this.volumeValue, this.context.currentTime, 0.01)
  }

  get volume(): number {
    return this.volumeValue
  }

  get totalOffsetMs(): number {
    return this.baseLatencyMs + this.userOffsetMs
  }

  async loadTrack(encoded: ArrayBuffer): Promise<void> {
    this.buffer = await this.context.decodeAudioData(encoded)
  }

  get durationMs(): number {
    return (this.buffer?.duration ?? 0) * 1000
  }

  /** Start (or resume) playback such that trackTimeMs lands at the current context time. */
  play(trackTimeMs = 0, rate = 1): void {
    if (!this.buffer) throw new Error('AudioClock.play called before loadTrack resolved')
    this.stopSource()
    const source = this.context.createBufferSource()
    source.buffer = this.buffer
    source.playbackRate.value = rate
    source.connect(this.gainNode)
    const offsetSeconds = Math.max(0, trackTimeMs / 1000)
    source.start(0, offsetSeconds)
    this.source = source
    this.rate = rate
    this.startedAtContextTime = this.context.currentTime
    this.startedAtTrackTime = trackTimeMs
    this.playing = true
  }

  pause(): void {
    if (!this.playing) return
    this.startedAtTrackTime = this.getCurrentTimeMs()
    this.stopSource()
    this.playing = false
  }

  /**
   * Fail-animation audio decay: linearly ramps the *currently playing* source's `playbackRate`
   * from wherever it is now down to `targetRate` over `durationMs`. Mirrors
   * `FailAnimationContainer.cs`'s `trackFreq = new BindableDouble(1)` +
   * `this.TransformBindableTo(trackFreq, 0, duration)` (duration=2500, default/linear easing) +
   * `track.AddAdjustment(AdjustableProperty.Frequency, trackFreq)` — official Fail deliberately
   * uses Frequency (resampling: pitch drops with speed), not Tempo, so `playbackRate` — which is
   * exactly a Frequency-style resample in Web Audio — is the *correct* primitive here, not the
   * approximation it is for DT/HT (see this file's callers' own notes on that gap).
   *
   * Deliberately does NOT touch `this.rate`: that field is what `getCurrentTimeMs()` uses to map
   * elapsed wall-clock time to track time, i.e. it's the judgement/gameplay clock's own rate. Only
   * the audible output decays; the 2.5s fail sequence keeps advancing at the pre-fail session rate
   * underneath, matching this port's earlier choice not to touch judgement timing for any
   * audio-only effect. (Upstream's GameplayClockContainer and Track share one clock, so official
   * Fail also slows the *visual* fall speed of remaining objects during the animation — out of
   * scope here, disclosed in the fail-sequence's own caller.)
   *
   * No-op if nothing is currently playing (nothing to ramp).
   */
  rampFrequencyTo(targetRate: number, durationMs: number): void {
    if (!this.playing || !this.source) return
    const param = this.source.playbackRate
    const now = this.context.currentTime
    param.cancelScheduledValues(now)
    param.setValueAtTime(param.value, now)
    param.linearRampToValueAtTime(targetRate, now + durationMs / 1000)
  }

  private stopSource(): void {
    if (this.source) {
      try {
        this.source.stop()
      } catch {
        // already stopped
      }
      this.source.disconnect()
      this.source = null
    }
  }

  get isPlaying(): boolean {
    return this.playing
  }

  /**
   * The clock-rate multiplier currently applied by getCurrentTimeMs() (DT/NC 1.5x, HT/DC 0.75x,
   * 1 otherwise) — same value `play()` was last given. Exists purely so callers translating a
   * *wall-clock* duration into a *track-time* duration (see src/engine/InputManager.ts's
   * eventTrackTimeMs, which back-dates an input event's track time by its real dispatch delay)
   * can scale by the same multiplier getCurrentTimeMs() itself uses, instead of assuming 1.00x.
   * Purely a read accessor — does not affect playback or getCurrentTimeMs() itself.
   */
  get currentRate(): number {
    return this.rate
  }

  /**
   * Authoritative current track time in ms, corrected for output/user latency offset.
   * This is the ONLY value gameplay/rendering code may treat as "now".
   */
  getCurrentTimeMs(): number {
    if (!this.playing) return this.startedAtTrackTime
    const elapsedSeconds = this.context.currentTime - this.startedAtContextTime
    const rawTrackTimeMs = this.startedAtTrackTime + elapsedSeconds * 1000 * this.rate
    return rawTrackTimeMs - this.totalOffsetMs
  }

  /** Stops playback and detaches this clock's gain from whatever it was routed into. Never
   *  closes the AudioContext — that is owned by src/audio/AudioManager.ts and shared app-wide. */
  dispose(): void {
    this.stopSource()
    this.gainNode.disconnect()
    this.buffer = null
  }
}

function clampVolume(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}
