// 44 段 D（E8）：暂停层与失败层的循环底噪（官方 `GameplayMenuOverlay` 的 `pauseLoop`，`Screens/Play/GameplayMenuOverlay.cs`，pinned-b11b274d）。
//
// 官方（`:88-91`、`:306-341`）：循环样本初始音量 0；目标音量 = 窗口处于聚焦状态且菜单可见 ? 1 : 0（`:314`）；
//   · 菜单出现（`PopIn`）：开始循环播放，`TRANSITION_DURATION` = 200 ms、InQuint 把音量调到目标值（`:332-336`，`:37`）；
//   · 菜单消失（`PopOut`）：200 ms、OutQuad 调到目标值（此时菜单已不可见，目标是 0），渐变走完才停止（`:338-341`）；
//   · 窗口失焦 / 回焦：1000 ms、Out 把音量调到目标值（`:321`）：失焦降到 0，回焦且菜单仍可见时回到 1。
// 官方的 `VolumeTo` 从「调用那一刻的当前值」起渐变，后一次覆盖前一次，所以渐变进行到一半时再来一个目标，是从当前值起跑。
// 「窗口聚焦」在网页里取 `document.hasFocus()`（与 `audioSettingsBridge.ts` 同一个读法），由调用方（`GameplayMenu.svelte`）读好传进来。
//
// 本模块不碰 DOM、不碰 Web Audio：音量交给界面音效 hub 的循环句柄（`uiSounds.startLoop`）；时钟取 hub 的时钟，单测可以钉死。
// 渐变由调用方按一个短周期调 `step()`；`step()` 按此刻的时钟算音量，所以周期被节流（后台标签页）时最终值照样正确。

import { applyEasing } from '../storyboard/easing.ts'
import type { UiLoopHandle, UiSoundHub } from '../audio/ui/uiSoundHub.ts'

/** 菜单出现 / 消失的渐变时长（`GameplayMenuOverlay.cs:37` 的 `TRANSITION_DURATION`）。 */
export const MENU_FADE_MS = 200
/** 窗口焦点变化的渐变时长（`:321`）。 */
export const WINDOW_FADE_MS = 1000

/** 框架 `Easing` 枚举的序号（`osu.Framework/Graphics/Easing.cs`，与 `storyboard/easing.ts` 的下标同一份）：Out = 1、OutQuad = 4、InQuint = 12。 */
const EASING_OUT = 1
const EASING_OUT_QUAD = 4
const EASING_IN_QUINT = 12

/** 官方 `targetVolume`（`:314`）。 */
export function pauseLoopTarget(windowActive: boolean, menuVisible: boolean): number {
  return windowActive && menuVisible ? 1 : 0
}

interface Fade {
  readonly startMs: number
  readonly from: number
  readonly to: number
  readonly durationMs: number
  readonly easing: number
}

function fadeVolumeAt(fade: Fade, nowMs: number): number {
  const t = Math.min(1, Math.max(0, (nowMs - fade.startMs) / fade.durationMs))
  if (t >= 1) return fade.to
  return fade.from + (fade.to - fade.from) * applyEasing(fade.easing, t)
}

export class PauseLoopController {
  readonly #hub: Pick<UiSoundHub, 'startLoop' | 'now'>
  readonly #tag: string
  #handle: UiLoopHandle | null = null
  #visible = false
  #windowActive = true
  #volume = 0
  #fade: Fade | null = null
  /** 消失渐变的结束时刻；到了就停止循环。 */
  #stopAtMs: number | null = null

  constructor(hub: Pick<UiSoundHub, 'startLoop' | 'now'>, tag: string) {
    this.#hub = hub
    this.#tag = tag
  }

  #fadeTo(durationMs: number, easing: number): void {
    const now = this.#hub.now()
    this.#fade = { startMs: now, from: this.#volume, to: pauseLoopTarget(this.#windowActive, this.#visible), durationMs, easing }
  }

  /** 菜单出现（`PopIn`）：以音量 0 开始循环，200 ms InQuint 渐变到目标值。 */
  show(windowActive: boolean): void {
    this.#visible = true
    this.#windowActive = windowActive
    this.#stopAtMs = null
    this.#volume = 0
    this.#handle ??= this.#hub.startLoop('pauseLoop', { volume: 0, tag: this.#tag })
    this.#fadeTo(MENU_FADE_MS, EASING_IN_QUINT)
  }

  /** 菜单消失（`PopOut`）：200 ms OutQuad 渐变到 0，走完停止。 */
  hide(): void {
    if (!this.#handle) return
    this.#visible = false
    this.#fadeTo(MENU_FADE_MS, EASING_OUT_QUAD)
    this.#stopAtMs = this.#hub.now() + MENU_FADE_MS
  }

  /** 窗口焦点变化：1000 ms Out 渐变到目标值。循环已经停止则只记下状态。 */
  setWindowActive(active: boolean): void {
    this.#windowActive = active
    if (!this.#handle) return
    this.#fadeTo(WINDOW_FADE_MS, EASING_OUT)
  }

  /** 推进到此刻，把音量交给循环句柄。返回还要不要继续调（还有渐变在进行，或还没到停止的时刻）。 */
  step(): boolean {
    const handle = this.#handle
    if (!handle) return false
    const now = this.#hub.now()
    if (this.#fade) {
      this.#volume = fadeVolumeAt(this.#fade, now)
      handle.setVolume(this.#volume)
      if (now >= this.#fade.startMs + this.#fade.durationMs) this.#fade = null
    }
    if (this.#stopAtMs !== null && now >= this.#stopAtMs) {
      this.#stopAtMs = null
      this.#fade = null
      this.#handle = null
      handle.stop()
      return false
    }
    return this.#fade !== null || this.#stopAtMs !== null
  }

  /**
   * 立即停止（组件被整个卸载时）。消失渐变还没走完就被卸载（Svelte 的 200 ms 出场过渡与 `step()` 的轮询周期错开，
   * 组件会比渐变终点早几毫秒销毁），渐变的终点是 0：停止之前先落到终点，不让循环停在渐变的中间值（门禁 44d E8）。
   */
  dispose(): void {
    const handle = this.#handle
    if (handle && this.#stopAtMs !== null) handle.setVolume(0)
    this.#fade = null
    this.#stopAtMs = null
    this.#handle = null
    handle?.stop()
  }
}
