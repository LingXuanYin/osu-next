// 44 段 A：H 表两个基础件的行为（不碰 DOM；DOM 接线在 `uiSoundActions.ts`）。
//   · 悬停（官方 `HoverSounds`）：只在悬停时播。
//   · 悬停加点击（官方 `HoverClickSounds`）：悬停同上，另外左键点击播点击音，禁用态悬停不播、点击播禁用样本。
// 判定与参数在 `uiSoundRules.ts`，时间戳与播放在 `UiSoundHub`。

import type { HoverSet } from './uiSamples.ts'
import type { UiSoundHub } from './uiSoundHub.ts'

export interface HoverBehaviorOptions {
  /** 样本集（官方 `HoverSampleSet`）。 */
  readonly set: HoverSet
  /** 为真是 `HoverClickSounds`（悬停 + 点击），为假是 `HoverSounds`（只悬停）。 */
  readonly click: boolean
  /** 控件是否启用，缺省启用。 */
  readonly enabled?: boolean
  /** 触发点击音的鼠标键（DOM `button`），缺省只有左键（0）。 */
  readonly buttons?: readonly number[]
  /** 触发日志里的来源标记。 */
  readonly tag?: string
}

export class HoverBehavior {
  readonly #hub: UiSoundHub
  readonly #options: () => HoverBehaviorOptions

  /** `options` 每次触发时现取（控件的启用状态、样本集可以随时变）。 */
  constructor(hub: UiSoundHub, options: () => HoverBehaviorOptions) {
    this.#hub = hub
    this.#options = options
  }

  /** 指针进入控件。`buttonsMask`：进入那一刻按着的鼠标键位掩码（DOM `PointerEvent.buttons`），非 0 说明在拖动或滚动。 */
  pointerEnter(buttonsMask: number): void {
    const o = this.#options()
    this.#hub.playHover(o.set, { buttonsPressed: buttonsMask !== 0, enabled: o.enabled ?? true, tag: o.tag })
  }

  /** 控件被点击（DOM `MouseEvent.button`）。只悬停的基础件不响应。 */
  click(button: number): void {
    const o = this.#options()
    if (!o.click) return
    this.#hub.playClick(o.set, { button, enabled: o.enabled ?? true, buttons: o.buttons, tag: o.tag })
  }
}
