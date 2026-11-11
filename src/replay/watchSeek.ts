// 27-3a-1：回放控制面的 seek 与逐帧纯函数（不碰 DOM、不碰时钟、不认识具体模式）。
// 官方出处（pinned-b11b274d，回源读过）：
//   - osu.Game/Screens/Play/ReplayPlayer.cs:33（BASE_SEEK_AMOUNT）、:182-188（±5 × 用户倍速，float）、
//     :208-221（StepFrame 的前后查找）、:223-228（SeekInDirection 的钳位）。
//   - osu.Game/Rulesets/UI/ReplayRecorder.cs:51-100（录制的贪心节奏）：逐帧时刻表照它合成。
//   - osu.Game/Beatmaps/IBeatmap.cs:179（GetLastObjectTime = max(GetEndTime())）。

/** 键盘 seek 的基础量，单位毫秒。ReplayPlayer.cs:33 `BASE_SEEK_AMOUNT = 1000`。 */
export const BASE_SEEK_AMOUNT_MS = 1000

/**
 * 键盘 seek 的量（单位秒）：`±5 × (float)用户倍速`（ReplayPlayer.cs:182-188）。
 * 官方在 float 上算：`-5 * (float)rate` 的乘积按 float 舍入，所以先把倍速 fround，再把乘积 fround。
 * 返回的是秒；`seekTargetMs` 再乘 1000（SeekInDirection 的 `amount * BASE_SEEK_AMOUNT`）。
 */
export function keyboardSeekAmount(direction: 1 | -1, userRate: number): number {
  return direction * Math.fround(5 * Math.fround(userRate))
}

/**
 * 键盘 seek 之后的目标时刻（毫秒）：`clamp(current + amount × 1000, 0, last)`（ReplayPlayer.cs:223-228）。
 * `lastObjectEndMs` 对应官方 `GetLastObjectTime()`（IBeatmap.cs:179）。不取整：官方也不取整。
 */
export function seekTargetMs(currentMs: number, amount: number, lastObjectEndMs: number): number {
  return Math.min(Math.max(currentMs + amount * BASE_SEEK_AMOUNT_MS, 0), lastObjectEndMs)
}

/** 录制时的一个事件：按键按下或松开是重要的（ReplayRecorder.cs:63-74，RecordFrame(true)）；鼠标移动不是（:57-61）。 */
export interface StepEvent {
  readonly timeMs: number
  readonly important: boolean
}

export interface StepFrameInput {
  /** 按时刻升序的事件。 */
  readonly events: readonly StepEvent[]
  /** 第一帧的时刻。 */
  readonly startMs: number
  /** 末端：候选超过它就停，不补到它。调用方保证 startMs <= endMs。 */
  readonly endMs: number
  /**
   * 录制节奏在时刻 t 的间隔（毫秒），官方 `1000 / 60 × Clock.Rate`（ReplayRecorder.cs:80）。
   * 哪些帧算重要、起止在哪、变速怎么取，都由调用方按模式算好传进来。
   */
  readonly spacingAtMs: (timeMs: number) => number
}

/**
 * 逐帧步进的时刻表：官方 ReplayRecorder.cs:51-100 的贪心，取理想网格（不追官方 Update 抖动）。
 *  1. 第一帧是 startMs，记为 L；startMs 及以前的事件不另出帧。
 *  2. 候选：g = L + spacingAtMs(L)；e = 晚于 L 的第一个重要事件。
 *  3. e <= g 取 e，否则取 g。相等只出一帧（官方 IsEquivalentTo 含 Time ==，ManiaReplayFrame.cs:52-53）。
 *  4. 非重要事件不出帧。
 *  5. 候选超过 endMs 就停；endMs 不另补帧。
 * 产出严格升序。
 */
export function buildStepFrameTimes(input: StepFrameInput): number[] {
  const { events, startMs, endMs, spacingAtMs } = input
  const frames: number[] = [startMs]
  let last = startMs
  let i = 0
  for (;;) {
    // 跳过不晚于 last 的事件与非重要事件。last 只增不减，所以游标只增不减。
    while (i < events.length && (events[i]!.timeMs <= last || !events[i]!.important)) i++
    const spacing = spacingAtMs(last)
    if (!(spacing > 0)) throw new Error(`buildStepFrameTimes: spacingAtMs(${last}) must be positive, got ${spacing}`)
    const grid = last + spacing
    const next = i < events.length && events[i]!.timeMs <= grid ? events[i]!.timeMs : grid
    if (next > endMs) break
    frames.push(next)
    last = next
  }
  return frames
}

/** 有序数组中第一个 >= x 的下标；没有则为长度。 */
function lowerBound(a: readonly number[], x: number): number {
  let lo = 0
  let hi = a.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (a[mid]! < x) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** 有序数组中第一个 > x 的下标；没有则为长度。 */
function upperBound(a: readonly number[], x: number): number {
  let lo = 0
  let hi = a.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (a[mid]! <= x) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * 逐帧步进的目标时刻（ReplayPlayer.cs:208-221，严格不等号）：
 *  - direction = -1：最后一个严格早于当前时刻的帧；没有则取首帧（:217-220 的 `?? frames.First()`）。
 *  - direction = +1：第一个严格晚于当前时刻的帧；没有则取末帧（`?? frames.Last()`）。
 * 空数组返回 null（官方在判空前已经先停钟，:210；停钟由调用方做）。帧时刻须升序。
 */
export function stepTargetMs(frameTimesMs: readonly number[], currentMs: number, direction: 1 | -1): number | null {
  const n = frameTimesMs.length
  if (n === 0) return null
  if (direction < 0) {
    const idx = lowerBound(frameTimesMs, currentMs) - 1
    return idx < 0 ? frameTimesMs[0]! : frameTimesMs[idx]!
  }
  const idx = upperBound(frameTimesMs, currentMs)
  return idx >= n ? frameTimesMs[n - 1]! : frameTimesMs[idx]!
}
