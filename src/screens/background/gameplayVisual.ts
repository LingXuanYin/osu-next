// 37b 段 C：游玩里「背景」与「故事板层（含 Video 层）」各自的压暗、背景的模糊、故事板整层的显隐——一处算出，`Gameplay.svelte` 整包交给
// `GameplayScene.setProductVisual`。纯函数，不碰 DOM 与时钟。
//
// 官方出处（pinned-b11b274d）：
//   - 有效压暗 = max(用户压暗 − 间奏减弱, 0)（`UserDimContainer.cs:56-58`），背景与故事板都是 `UserDimContainer`（`BackgroundScreenBeatmap.cs:127`、`DimmableStoryboard.cs:22`），
//     两者的间奏信号绑同一个 `BreakTracker.IsBreakTime`（`Player.cs:1134`、`:1144`）。变化 800 ms OutQuint 由调用方给（`BACKGROUND_FADE_DURATION_MS`）。
//   - 同名背景：`(IgnoreUserSettings || ShowStoryboard) && StoryboardReplacesBackground` 时**背景**的 DimLevel 直接取 1（`BackgroundScreenBeatmap.cs:187-196`，先 return，
//     不叠间奏减弱）；`StoryboardReplacesBackground` 只绑给背景（`Player.cs:1136`、`:1146`），故事板层不跟着取 1。它在 `OnEntering` 才绑（加载期 `IgnoreUserSettings` 为真、还没绑），
//     所以加载相位不生效。`replacesBackground` 的输入已经含官方的 `HasDrawable` 条件（`Player.cs:1146`）。
//   - 故事板整层显隐：`ShowDimContent = IgnoreUserSettings || (ShowStoryboard && (DimLevel < 1 || mustAlwaysBePresent))`（`DimmableStoryboard.cs:91`）；`mustAlwaysBePresent`
//     见 `storyboardQueries.ts` 的 `storyboardMustAlwaysBePresent`。**本仓的选择**：加载期官方因 `IgnoreUserSettings` 为真而不看总开关，本仓总开关关着时加载期也不显示
//     （入场层盖得住过渡屏的路径，盖不住的路径——重开——会让视频闪一下；总开关关着本来就不建视频）。
//   - 模糊 = 加载期固定 15（`PlayerLoader.cs:53`），游玩期 = 用户等级 × 25（`BackgroundScreenBeatmap.cs:25`、`:168-170`）；模糊只作用于背景，不作用于故事板与视频（视频在 Video 层，`Storyboard.cs:66`）。

import { effectiveDim } from './dimLighten.ts'
import { computeBackgroundVisual, type BackgroundPhase } from './backgroundVisuals.ts'

export interface GameplayVisualInput {
  /** `loading`：过渡屏期间，忽略用户设置（官方 `IgnoreUserSettings`）；`playing`：`Player.OnEntering` 之后。 */
  readonly phase: BackgroundPhase
  /** 官方 `OsuSetting.DimLevel`。 */
  readonly userDim: number
  /** 官方 `OsuSetting.BlurLevel`。 */
  readonly userBlur: number
  /** 官方 `OsuSetting.LightenDuringBreaks`。 */
  readonly lightenDuringBreaks: boolean
  /** 官方 `BreakTracker.IsBreakTime`（`localPlayingState.ts` 的 `isBreakTimeFor`）。 */
  readonly isBreak: boolean
  /** 官方 `OsuSetting.ShowStoryboard`。 */
  readonly showStoryboard: boolean
  /** 官方 `Storyboard.ReplacesBackground && Storyboard.HasDrawable`（`Player.cs:1146`）。 */
  readonly replacesBackground: boolean
  /** 官方 `DimmableStoryboard.storyboardMustAlwaysBePresent`（`storyboardQueries.ts`）。 */
  readonly storyboardMustAlwaysBePresent: boolean
  /** 47s：Cinema 开着（`ModCinema.ApplyToPlayer`，`ModCinema.cs:45-46`：背景与故事板都 `IgnoreUserSettings = true`）。只在游玩相位有意义：官方在 `Player.OnEntering`
   *  里、背景的 `BlurAmount = 0` 与同名背景的绑定之后才设（`Player.cs:1127-1149`），所以同名背景照样生效。缺省关。 */
  readonly cinema?: boolean
}

/** 47s：Cinema 时背景的压暗（背景的 `DimWhenUserSettingsIgnored`）。官方选歌页把它写成 0.1（`SongSelect.cs:846`），进过渡屏与游玩时 `BackgroundScreenStack.Push`
 *  见到同一张谱面的背景就丢掉新实例、沿用旧的（`BackgroundScreenStack.cs:33-34`，`BackgroundScreenBeatmap.cs:120-125` 的 `Equals`），这个值随实例带进游玩。
 *  Autoplay 观看只从选歌页进，所以 Cinema 期间官方背景的压暗是它。故事板那一份没有人写，是 `Bindable<float>` 的默认 0。
 *  （加载相位同一个值本仓取 0，是 `backgroundVisuals.ts` 头注释写明的既有偏离，这里不动它。） */
export const CINEMA_BACKDROP_DIM = 0.1

/** 形状与 `GameplayScene.ProductVisual` 相同（`engine/` 的类型，这里不 import，免得 `screens/background/` 反向依赖引擎层）。 */
export interface GameplayVisualTargets {
  /** 背景的 dim（0..1）。 */
  readonly backdropDim: number
  /** 背景的模糊 σ（屏幕物理像素）。 */
  readonly blurSigma: number
  /** 故事板层（含 Video 层）的 dim（0..1）。 */
  readonly storyboardDim: number
  /** 故事板整层是否显示（`ShowDimContent`）。 */
  readonly storyboardShown: boolean
}

export function gameplayVisualTargets(input: GameplayVisualInput): GameplayVisualTargets {
  if (input.cinema === true && input.phase === 'playing') {
    // `DimmableBackground.DimLevel`（`BackgroundScreenBeatmap.cs:187-196`）：忽略用户设置时同名背景照样取 1，否则取 `DimWhenUserSettingsIgnored`；
    // 模糊只剩 `BlurAmount`（`:166-168`，游玩里是 0）；故事板 `DimLevel = DimWhenUserSettingsIgnored = 0`，`ShowDimContent` 恒真（`DimmableStoryboard.cs:91`）。
    return { backdropDim: input.replacesBackground ? 1 : CINEMA_BACKDROP_DIM, blurSigma: 0, storyboardDim: 0, storyboardShown: true }
  }
  const base = computeBackgroundVisual(input.phase, input.userDim, input.userBlur)
  const ignoreUserSettings = input.phase === 'loading'
  const storyboardDim = effectiveDim({
    userDim: base.dimOpacity,
    isBreak: input.isBreak,
    lightenDuringBreaks: input.lightenDuringBreaks,
    ignoreUserSettings,
    dimWhenIgnored: base.dimOpacity,
  })
  const backdropDim = !ignoreUserSettings && input.showStoryboard && input.replacesBackground ? 1 : storyboardDim
  return {
    backdropDim,
    blurSigma: base.blurPx,
    storyboardDim,
    storyboardShown: input.showStoryboard && (storyboardDim < 1 || input.storyboardMustAlwaysBePresent),
  }
}
