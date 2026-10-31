// 背景压暗的纯函数（37b 段 A）：间奏减弱与有效压暗量。出处：osu.Game/Graphics/Containers/UserDimContainer.cs。

/** 间奏时压暗减弱的量（`UserDimContainer.cs:22`：`BREAK_LIGHTEN_AMOUNT = 0.3f`）。 */
export const BREAK_LIGHTEN_AMOUNT = 0.3

export interface EffectiveDimInput {
  /** 用户设置的压暗（官方 `OsuSetting.DimLevel`，默认 0.7，`OsuConfigManager.cs:142`）。 */
  readonly userDim: number
  /** 当前是否间奏（官方 `IsBreakTime`，即 `BreakTracker` 的判据，见 `localPlayingState.ts` 的 `isBreakTimeFor`）。 */
  readonly isBreak: boolean
  /** 官方 `OsuSetting.LightenDuringBreaks`（默认 true，`OsuConfigManager.cs:144`）。 */
  readonly lightenDuringBreaks: boolean
  /** 官方 `IgnoreUserSettings`：菜单、加载期为真，此时不看用户压暗。 */
  readonly ignoreUserSettings: boolean
  /** 官方 `DimWhenUserSettingsIgnored`，`ignoreUserSettings` 为真时用它。 */
  readonly dimWhenIgnored: number
}

/**
 * 有效压暗量（0 为不压暗，1 为全黑）。照 `UserDimContainer.cs:56-58`：
 *   `breakLightening = LightenDuringBreaks && IsBreakTime ? 0.3 : 0`
 *   `DimLevel = Math.Max(!IgnoreUserSettings ? UserDim - breakLightening : DimWhenUserSettingsIgnored, 0)`
 * 夹到 0 的 `Math.Max` 包着整个三元式，两个分支都夹。
 */
export function effectiveDim(input: EffectiveDimInput): number {
  const breakLightening = input.lightenDuringBreaks && input.isBreak ? BREAK_LIGHTEN_AMOUNT : 0
  const raw = input.ignoreUserSettings ? input.dimWhenIgnored : input.userDim - breakLightening
  return Math.max(raw, 0)
}
