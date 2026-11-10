// 27-3a-1：回放进度条的纯函数。
// 官方出处（pinned-b11b274d，回源读过）：
//   - osu.Game/Screens/Play/HUD/SongProgress.cs:99-129（进度分数，含前奏段与 objectDuration == 0 的分支）；
//   - osu.Game/Screens/Play/HUD/SongProgressBar.cs:66-78（是否算水平拖动）、:80-87（相对横坐标换成时刻）；
//   - osu.Game/Screens/Play/HUD/ArgonSongProgressBar.cs:40-55（提示文字）。
// 27-3d：第二层（音轨层）——SongProgressBar.cs:19-24（AudioProgress）、ArgonSongProgressBar.cs:131-152（叠放次序与追帧色）。

import { applyEasing } from '../storyboard/easing.ts'

/** `Easing.OutQuint` 在 `easing.ts` 里的序号。 */
const EASING_OUT_QUINT = 13
/** `colour_transition_threshold`（ArgonSongProgressBar.cs:145）：两层相差这么多毫秒时音轨层全是追帧色。 */
const CATCH_UP_COLOUR_THRESHOLD_MS = 20000

export interface ProgressFraction {
  readonly fraction: number
  readonly isIntro: boolean
}

/**
 * 进度分数（SongProgress.cs:99-129）。官方在这里不钳位，显示层自己处理；这里照样不钳。
 *  - currentMs 先与 lastHitMs 取小（:106）。
 *  - 前奏段（currentTime < firstHitMs，:108）：(currentTime − clockStartMs) / (firstHitMs − clockStartMs)，isIntro 为真（:112-117）。
 *  - 物件段：长度为 0 时恒为 0（:124-125）；否则 (currentTime − firstHitMs) / (lastHitMs − firstHitMs)（:127）。
 */
export function progressFraction(currentMs: number, clockStartMs: number, firstHitMs: number, lastHitMs: number): ProgressFraction {
  const currentTime = Math.min(currentMs, lastHitMs)
  if (currentTime < firstHitMs) {
    return { fraction: (currentTime - clockStartMs) / (firstHitMs - clockStartMs), isIntro: true }
  }
  const objectDuration = lastHitMs - firstHitMs
  if (objectDuration === 0) return { fraction: 0, isIntro: false }
  return { fraction: (currentTime - firstHitMs) / objectDuration, isIntro: false }
}

/**
 * 相对横坐标换成谱面时刻（SongProgressBar.cs:85-86）：relX 先钳到 [0, 1]，再 first + (last − first) × relX。
 * first、last 对应 FirstHitTime、LastHitTime（SongProgress.cs:51-61）。
 */
export function progressToTimeMs(relX: number, firstHitMs: number, lastHitMs: number): number {
  const r = Math.min(Math.max(relX, 0), 1)
  return firstHitMs + (lastHitMs - firstHitMs) * r
}

/**
 * 是否算水平拖动（SongProgressBar.cs:70-71）：|dx| < |dy| 时不算（那是竖向滚动），其余（含相等）算。
 * dx、dy 是按下位置与当前位置之差（MouseDownPosition − MousePosition），正负不影响结果。
 */
export function isHorizontalDrag(dx: number, dy: number): boolean {
  return !(Math.abs(dx) < Math.abs(dy))
}

/**
 * 进度提示文字（ArgonSongProgressBar.cs:40-55）：`m:ss (xx%)`。
 *  - 时间是 (last − first) × progress，不加 first（:49）：官方的提示显示的是长度内的偏移，不是绝对时刻。
 *  - 秒：TimeSpan 的 Seconds（0-59，两位补零）；分：floor(总分钟)。
 *  - 时刻取整：官方用 Math.Round（银行家舍入）。这里用 Math.round：长度非负时，两种舍入在 m:ss 上看不出差别
 *    （只有 n 为偶数时两者才不同，而 n 为偶数时 n 与 n+1 不跨秒、不跨分）。
 *  - 百分比：推断。.NET 的 P0 在这里取半上舍、写成 xx%。P0 的空格与 culture 有关（如 invariant 下写作 `xx %`），
 *    未回源核，见报告第 5 节。
 */
export function progressTooltip(relX: number, firstHitMs: number, lastHitMs: number): string {
  const p = Math.min(Math.max(relX, 0), 1)
  const ms = Math.abs(Math.round((lastHitMs - firstHitMs) * p))
  const seconds = Math.floor(ms / 1000) % 60
  const minutes = Math.floor(ms / 60000)
  const pct = Math.round(p * 100)
  return `${minutes}:${String(seconds).padStart(2, '0')} (${pct}%)`
}

/**
 * 音轨层的进度（SongProgressBar.cs:19-24）：`AudioTime = clamp(GameplayClock − StartTime, 0, length)`，`length == 0 ? 1 : AudioTime / length`。
 * StartTime、EndTime 是 FirstHitTime、LastHitTime（ArgonSongProgress.cs:116-117）。前奏段钳成 0，与 playfield 层的 `isIntro ? 0` 一致。
 */
export function audioProgressFraction(trackMs: number, firstHitMs: number, lastHitMs: number): number {
  const length = lastHitMs - firstHitMs
  if (length === 0) return 1
  return Math.min(Math.max(trackMs - firstHitMs, 0), length) / length
}

export interface CatchUpLayer {
  /** 音轨层叠在 playfield 层上面（`ChangeInternalChildDepth(audioBar, -1)`）。 */
  readonly audioOnTop: boolean
  /** 音轨层从主色走向追帧色的比例，0–1。 */
  readonly catchUpMix: number
}

/**
 * 两层的叠放与追帧色（ArgonSongProgressBar.cs:131-152）。`trackTime = length × Progress`（:35），`AudioTime = length × AudioProgress`。
 *  - playfield 在音轨前面（`trackTime > AudioTime`）时音轨层叠到上面，否则在下面（前跳追帧时露出的是 playfield 层之外的那段）。
 *  - 色：`ValueAt(min(|AudioTime − trackTime|, 20000), 主色, 追帧色, 0, 20000, OutQuint)`。
 */
export function catchUpLayer(progress: number, audioProgress: number, firstHitMs: number, lastHitMs: number): CatchUpLayer {
  const length = lastHitMs - firstHitMs
  const trackTime = length * progress
  const audioTime = length * audioProgress
  const delta = Math.min(Math.abs(audioTime - trackTime), CATCH_UP_COLOUR_THRESHOLD_MS)
  return { audioOnTop: trackTime > audioTime, catchUpMix: applyEasing(EASING_OUT_QUINT, delta / CATCH_UP_COLOUR_THRESHOLD_MS) }
}
