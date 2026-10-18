// 22h-2：FL 的尺寸驱动（纯状态，不 import pixi，node 可测）。
//
// 官方 `ModFlashlight.Flashlight`：`Combo` 或 `isBreakTime` 变化时才 `UpdateFlashlightSize(GetSize())`，
// 子类把它做成 800 ms 的线性过渡（`ModFlashlight.cs:143-153`，`FLASHLIGHT_FADE_DURATION = 800`）。
// 这里把「谁在什么时候调 `setTarget`」收成一处：渲染器每帧调一次 `update`，驱动器只在 combo 或休息状态变化时才改目标。
//
// 两条本仓特有的规则（官方没有对应物，标为推断）：
//   - 第一次 `update` 直接落在目标值上（官方构造时 `FlashlightSize = (0, GetSize())` 即初始尺寸，没有从零长出的过渡）；
//   - seek：谱面时间倒退（`< −1 ms`）或一帧里前跳超过 `FLASHLIGHT_SNAP_FORWARD_MS`，直接落到目标值
//     （报告 §3.4「大幅回退或 seek 时直接跳到目标」；官方的帧稳定容器不会让时间这样跳，没有对应行为）。

import { FlashlightSizeTween, flashlightTargetSizePx, type VisibilityConfig } from '../../mods/visibility.ts'
import type { RulesetId } from '../../beatmap/types.ts'

/** 一帧里谱面时间前跳超过这个值，视作 seek，尺寸直接落到目标。 */
export const FLASHLIGHT_SNAP_FORWARD_MS = 500

export type FlashlightConfig = NonNullable<VisibilityConfig['flashlight']>

export class FlashlightSizeDriver {
  private tween: FlashlightSizeTween | null = null
  private lastCombo = 0
  private lastBreak = false
  private lastTrackTimeMs = 0
  private targetUnits = 0

  private readonly mode: RulesetId
  private readonly config: FlashlightConfig

  // 不用构造函数参数属性：`node --test` 的类型剥离不支持它（`erasableSyntaxOnly`）。
  constructor(mode: RulesetId, config: FlashlightConfig) {
    this.mode = mode
    this.config = config
  }

  /** 当前目标尺寸（playfield 单位），供钩子与测试读。 */
  get target(): number {
    return this.targetUnits
  }

  /** 每帧调一次，返回此刻的尺寸（playfield 单位：osu!、catch 为 osu!pixel，taiko 为 `barHeight/200`，mania 为 `gameScale`）。 */
  update(trackTimeMs: number, combo: number, isBreak: boolean): number {
    const target = flashlightTargetSizePx(this.mode, this.config.sizeMultiplier, this.config.comboBasedSize, combo, isBreak)
    this.targetUnits = target
    const tween = this.tween
    if (tween === null) {
      this.tween = new FlashlightSizeTween(target, trackTimeMs)
    } else {
      const dt = trackTimeMs - this.lastTrackTimeMs
      if (dt < -1 || dt > FLASHLIGHT_SNAP_FORWARD_MS) tween.snapTo(target, trackTimeMs)
      else if (combo !== this.lastCombo || isBreak !== this.lastBreak) tween.setTarget(target, trackTimeMs)
    }
    this.lastCombo = combo
    this.lastBreak = isBreak
    this.lastTrackTimeMs = trackTimeMs
    return this.tween!.valueAt(trackTimeMs)
  }
}
