// #198「对齐 stable」档 3：开场倒数（ready、3、2、1、go）。纯函数：节拍时刻、每帧的透明度与缩放、跨过了哪几拍要出声。
//
// 只在 `stableLegacyActive` 为真时用（导入的 `.osk` + 设置为 stable）。官方 lazer 没有倒数（`pinned-b11b274d` 只解析 `Countdown`、`CountdownOffset`，
// `LegacyBeatmapDecoder.cs:300-305`，游玩里没有读者），所以行为照 stable：
//   - 时刻与动画：ppy/osu PR 21009「Implement legacy countdown」（MIT，未合并，head `2b080129`）的 `CountdownOverlay.GetTimings` 与 `LegacyCountdown`，
//     作者逐帧对照过 stable 的录像（PR 描述里的叠影视频），注释里写明 `StartTime` 就是 stable 的 `goTime`。
//   - 速度：osu! wiki「Client/Beatmap editor/Song setup」：Half 占 8 拍、Normal 4 拍、Double 2 拍（即拍长 ×2、×1、×0.5）。
//   - 偏移：wiki「Beatmap/Countdown」：`CountdownOffset` 让倒数提前若干拍。
//   - 模式：PR 21009 在 taiko、mania 关掉（`AllowCountdown => false`），osu 与 catch 显示（作者对照 stable 的结论）。
//   - 贴图：wiki「Skinning/Interface」§Countdown：`ready`、`count3`、`count2`、`count1`、`go`，2.0 起都居中（1.0 的「分段拼图」没有公开的时刻，不做，一律按 2.0+ 居中）。
//   - 音效：wiki「Skinning/Sounds」§Countdown：`readys`、`count3s`、`count2s`、`count1s`、`gos`，`count` 代替 `count{n}s`；查找顺序照 PR 21009 的 `scheduleAudio`。
// 时间都是谱面时间（帧稳定时钟），倍速 mod 下跟着时钟一起变快，暂停时停住。

import type { CountdownType, RulesetId } from '../../beatmap/types.ts'

export interface StableCountdownInput {
  readonly countdown: CountdownType
  readonly countdownOffset: number
  /** 第一个物件的开始时刻；谱面没有物件时 `null`。 */
  readonly firstObjectTimeMs: number | null
  /** 某一时刻生效的计时点（`ControlPointInfo.timingPointAt`）。 */
  readonly timingPointAt: (timeMs: number) => { readonly time: number; readonly beatLength: number }
}

export interface StableCountdownTimings {
  /** stable 的 `goTime`：「go」那一拍。 */
  readonly goTimeMs: number
  /** 倒数用的拍长（已按快歌翻倍、按速度缩放）。 */
  readonly beatLengthMs: number
  /** 首物件之前够不够放下倒数（`goTime − 4 拍 > 0`）。 */
  readonly useCountdown: boolean
  /** 跳过前奏的落点要退到这里（`goTime − 6 拍`），wiki：有前奏的谱面，跳过直接跳到倒数。 */
  readonly skipBoundaryMs: number
}

/** PR 21009 `GetTimings`：拍长不超过 333 ms 的快歌先翻倍。 */
const FAST_BEAT_LENGTH_MS = 333

const SPEED_FACTOR: Readonly<Record<Exclude<CountdownType, 'none'>, number>> = { normal: 1, half: 2, double: 0.5 }

/** 倒数的节拍表（PR 21009 `GetTimings`，逐行照搬，含 `(float)` 截断）。`Countdown = none`、没有物件、拍长不正时 `null`。 */
export function stableCountdownTimings(input: StableCountdownInput): StableCountdownTimings | null {
  if (input.countdown === 'none' || input.firstObjectTimeMs === null) return null
  let firstObject = input.firstObjectTimeMs
  const point = input.timingPointAt(firstObject)
  const offset = point.time
  let beatLengthOriginal = point.beatLength
  if (!(beatLengthOriginal > 0)) beatLengthOriginal = input.timingPointAt(0).beatLength
  if (!(beatLengthOriginal > 0)) return null

  let goTime = offset - 5
  let beatLength = beatLengthOriginal
  if (beatLength <= FAST_BEAT_LENGTH_MS) beatLength *= 2
  beatLength *= SPEED_FACTOR[input.countdown]

  firstObject -= beatLength * input.countdownOffset

  if (goTime >= firstObject) {
    while (goTime > firstObject - beatLength) goTime -= beatLength
  }

  let divisor = 1
  while (goTime < firstObject - beatLength / divisor) {
    goTime += beatLength
    const beat = (Math.fround(goTime - offset) / beatLengthOriginal) % 4
    divisor = beat > 1.5 && beat < 3.5 ? 2 : 1
  }
  goTime -= beatLength

  return { goTimeMs: goTime, beatLengthMs: beatLength, useCountdown: goTime - 4 * beatLength > 0, skipBoundaryMs: goTime - 6 * beatLength }
}

/** PR 21009：taiko 与 mania 的 `AllowCountdown => false`。 */
export function stableCountdownAllowedFor(mode: RulesetId | (string & {})): boolean {
  return mode === 'osu' || mode === 'catch'
}

export type CountdownCue = 'ready' | 'count3' | 'count2' | 'count1' | 'go'
export const COUNTDOWN_CUES: readonly CountdownCue[] = ['ready', 'count3', 'count2', 'count1', 'go']

export interface CountdownSpriteState {
  readonly alpha: number
  readonly scale: number
}

/** 线性插值的一段：`t` 在 [from, from + duration] 里从 a 走到 b，之前停在 a、之后停在 b。 */
function ramp(t: number, from: number, duration: number, a: number, b: number): number {
  if (t <= from) return a
  if (t >= from + duration) return b
  return a + ((b - a) * (t - from)) / duration
}

/**
 * 某一时刻五张图的透明度与缩放（PR 21009 `LegacyCountdown.LoadComplete`，缓动都是线性）。`Delay` 只推移序列的当前时刻、从上一段的**起点**算（`TransformSequence`），
 * 所以下面每一段的起点都是「序列起点 + 累计的 Delay」：
 *   ready：−6 拍起 1 拍淡入（缩放 1）；−4 拍起 1 拍淡出，同时放大到 1.2。
 *   count3 / count2 / count1：−3.2 / −2.2 / −1.2 拍起 0.2 拍淡入、从 1.4 缩到 1；再过 1 拍起 0.2 拍淡出。
 *   go：−0.6 拍起 0.8 拍从 1.4 缩到 1；−0.2 拍起 0.2 拍淡入；+0.3 拍起 0.3 拍淡出。
 */
export function countdownSpritesAt(timings: StableCountdownTimings, timeMs: number): Readonly<Record<CountdownCue, CountdownSpriteState>> {
  const b = timings.beatLengthMs
  const beat = (k: number) => timings.goTimeMs + k * b
  const count = (start: number): CountdownSpriteState => ({
    alpha: timeMs < beat(start + 1) ? ramp(timeMs, beat(start), 0.2 * b, 0, 1) : ramp(timeMs, beat(start + 1), 0.2 * b, 1, 0),
    scale: ramp(timeMs, beat(start), 0.2 * b, 1.4, 1),
  })
  return {
    ready: {
      alpha: timeMs < beat(-4) ? ramp(timeMs, beat(-6), b, 0, 1) : ramp(timeMs, beat(-4), b, 1, 0),
      scale: ramp(timeMs, beat(-4), b, 1, 1.2),
    },
    count3: count(-3.2),
    count2: count(-2.2),
    count1: count(-1.2),
    go: {
      alpha: timeMs < beat(0.3) ? ramp(timeMs, beat(-0.2), 0.2 * b, 0, 1) : ramp(timeMs, beat(0.3), 0.3 * b, 1, 0),
      scale: ramp(timeMs, beat(-0.6), 0.8 * b, 1.4, 1),
    },
  }
}

/** 五拍出声的时刻（PR 21009 `scheduleAudio`）：readys 在 −5.9 拍，count3s / 2s / 1s 在 −3 / −2 / −1 拍，gos 在 go。 */
const CUE_BEATS: Readonly<Record<CountdownCue, number>> = { ready: -5.9, count3: -3, count2: -2, count1: -1, go: 0 }

/** 一帧最多前进这么多谱面时间还算「正常播放」；再远就是 seek、跳过前奏，跨过的拍不补放（官方 Scheduler 在 seek 时也不会补出过去的声音）。
 *  取 250 ms：60 Hz 下一帧 17 ms，1.5 倍速 25 ms，掉到 5 fps 也还在内。 */
export const MAX_CUE_STEP_MS = 250

/** 谱面时间从 `prevMs` 走到 `nowMs`（左开右闭）跨过了哪几拍。没动、往回走、一步太远都不报。 */
export function countdownCuesBetween(timings: StableCountdownTimings, prevMs: number, nowMs: number): CountdownCue[] {
  if (!(nowMs > prevMs) || nowMs - prevMs > MAX_CUE_STEP_MS) return []
  const cues: CountdownCue[] = []
  for (const cue of COUNTDOWN_CUES) {
    const at = timings.goTimeMs + CUE_BEATS[cue] * timings.beatLengthMs
    if (at > prevMs && at <= nowMs) cues.push(cue)
  }
  return cues
}

/** 每一拍查皮肤的哪个音效（PR 21009 `scheduleAudio`）：`readys` 单独查；有 `count3s` 时 3 / 2 / 1 / go 各查各的（缺哪拍哪拍不出声，不回落 `count`），
 *  没有 `count3s` 时四拍都用 `count`。`has`：皮肤里有没有这个音效文件。 */
export function countdownSampleNames(has: (name: string) => boolean): Readonly<Record<CountdownCue, string | null>> {
  const pick = (name: string): string | null => (has(name) ? name : null)
  if (has('count3s')) return { ready: pick('readys'), count3: 'count3s', count2: pick('count2s'), count1: pick('count1s'), go: pick('gos') }
  const count = pick('count')
  return { ready: pick('readys'), count3: count, count2: count, count1: count, go: count }
}
