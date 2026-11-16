// 132：点唱机浮层进度条的判据，纯函数与一个小状态机，不碰 DOM、不碰播放器。
//
// 官方出处（pinned-b11b274d）：
//   - `NowPlayingOverlay.cs:227-248`：`onSeek` / `onCommit` 与 40 ms 的拖动节流（`TRACK_DRAG_SEEK_DEBOUNCE`，`:32`）。
//   - `ProgressBar.cs`：`SliderBar<double>`，填充宽度 = 归一化值 × 可用宽度；用户改值时 `Seeking = true`，提交时 `Seeking = false`。
//   - `osu-framework` `SliderBar.cs`：指针位置 → 比例（`handleMouseInput`）、键盘步长 = 总长 / 20（`OnKeyDown`）、
//     竖向位移大于横向就放弃拖动（`OnDragStart`）。

/** 拖动节流（官方 `NowPlayingOverlay.TRACK_DRAG_SEEK_DEBOUNCE`）。 */
export const SEEK_DEBOUNCE_MS = 40

/** 官方框架的点击 / 拖动分界（`Drawable.ClickDragDistance`，10 个外层单位）。 */
export const DRAG_START_DISTANCE = 10

/** 指针在条内的横向位置 → 0..1 的比例（官方 `SetProportional` 把值夹进范围）。条宽为 0 时给 0。 */
export function seekProportion(localX: number, usableWidth: number): number {
  if (!(usableWidth > 0)) return 0
  return Math.min(1, Math.max(0, localX / usableWidth))
}

/**
 * 填充占条宽的比例。官方 `Update()`（`NowPlayingOverlay.cs:333-348`）：真轨道时 `CurrentTime / Length`，
 * 没有真轨道（`IsDummyDevice`）时 `CurrentTime = 0`、`EndTime = 1`，空条。
 */
export function progressFill(currentMs: number, lengthMs: number, hasTrack: boolean): number {
  if (!hasTrack || !(lengthMs > 0)) return 0
  return Math.min(1, Math.max(0, currentMs / lengthMs))
}

/** 键盘一步的毫秒数：官方 `SliderBar.OnKeyDown`，`KeyboardStep` 为 0 时取 `(max - min) / 20`；进度条是连续量，不取整。 */
export function keyboardSeekStep(lengthMs: number): number {
  return lengthMs > 0 ? lengthMs / 20 : 0
}

export type DragStartDecision = 'pending' | 'drag' | 'abandon'

/**
 * 按下后的位移决定这是不是一次拖动。位移还不到 10：继续等；到了：竖向位移比横向大就放弃
 * （`SliderBar.OnDragStart`：`Math.Abs(posDiff.X) < Math.Abs(posDiff.Y)` → 不处理，让外层滚动之类去接），否则开始拖。
 */
export function classifyDragStart(dx: number, dy: number): DragStartDecision {
  if (Math.hypot(dx, dy) < DRAG_START_DISTANCE) return 'pending'
  return Math.abs(dx) < Math.abs(dy) ? 'abandon' : 'drag'
}

/**
 * 官方 `onSeek` / `onCommit` 的节流与去重（`NowPlayingOverlay.cs:227-248`）。
 *
 * - `onSeek`：不在播放、或这一轮拖动里还没 seek 过、或距上次 seek 超过 40 ms 才真的 seek；否则吞掉。
 * - `onCommit`：提交的值和最后一次真的 seek 的目标相同就不再 seek（键盘导航时 `OnSeek` 后紧接 `OnCommit`，不重复跳两次）；
 *   之后记录清空，下一轮拖动的第一次 `onSeek` 一定放行。
 *
 * 返回值都是「要不要真的 seek」，由调用方去 seek。
 */
export class SeekGate {
  #lastSeekAtMs: number | null = null
  #lastSeekTargetMs: number | null = null

  onSeek(targetMs: number, nowMs: number, isPlaying: boolean): boolean {
    if (!isPlaying || this.#lastSeekAtMs === null || nowMs - this.#lastSeekAtMs > SEEK_DEBOUNCE_MS) {
      this.#lastSeekAtMs = nowMs
      this.#lastSeekTargetMs = targetMs
      return true
    }
    return false
  }

  onCommit(targetMs: number): boolean {
    const seek = targetMs !== this.#lastSeekTargetMs
    this.#lastSeekAtMs = null
    this.#lastSeekTargetMs = null
    return seek
  }
}
