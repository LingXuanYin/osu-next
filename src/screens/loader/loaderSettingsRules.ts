// 16e：过渡屏右栏（官方 `PlayerLoader` 的 `sideContent`，游玩前设置组）的规则表与取值——纯函数与纯数据，不碰 DOM。
//
// 官方出处（`pinned-b11b274d`，除另注外都是 `osu.Game/Screens/Play/PlayerLoader.cs`）：
//   - 预览（`:514-537`，`Update()`）：指针在视觉组上**或者快速重开**时（`:516`），背景用用户的压暗、模糊 = 用户等级 × 25（`BackgroundScreenBeatmap.cs:25`、`:168-170`），
//     并撤掉加载页的 0.8 压暗（`:525`）；否则回到加载页自己的值：压暗 0（`DimWhenUserSettingsIgnored` 缺省 0，`UserDimContainer.cs:50`，加载页不设）、模糊 15（`:53`）、亮度 0.8（`:132`）。
//   - 放行与 Esc 时 `BackgroundBrightnessReduction = false`（`:418`、`:442`），亮度回 1；压暗与模糊不跟着动。

import { SETTINGS_SCHEMA, type SettingDefinition } from '../../settings/schema.ts'
import { settingsItemLabel } from '../../settings/settingsSearch.ts'
import type { ComposedSkinSwitches } from '../../skin/import/ComposedSkin.ts'
import { computeBackgroundVisual } from '../background/backgroundVisuals.ts'
import { t } from '../../i18n/index.ts'
import { LoaderStrings } from '../../i18n/strings/loader.ts'

/** `:132` 加载页上背景压到的灰阶。 */
const REDUCED_BRIGHTNESS = 0.8

export interface PreviewInput {
  /** 官方 `inputManager.HoveredDrawables.Contains(VisualSettings)`（`:516`）。 */
  visualHovered: boolean
  /** 官方 `QuickRestart`（`:516`）。 */
  quickRestart: boolean
  /** 放行或 Esc 已经发生（`:418`、`:442`）。 */
  leaving: boolean
  /** 用户的背景压暗与模糊等级（`OsuSetting.DimLevel`、`BlurLevel`，0–1）。 */
  userDim: number
  userBlur: number
}

export interface PreviewPlan {
  previewing: boolean
  /** 背景压暗（0–1，`UserDimContainer` 的有效压暗）。 */
  dim: number
  /** 背景模糊 σ（`BackgroundScreenBeatmap` 的 `blurTarget`）。 */
  blurPx: number
  /** 背景颜色乘数目标（官方 `BackgroundBrightnessReduction` 的 `FadeColour(Gray(0.8 或 1))`）。 */
  brightness: number
}

export function previewPlan(input: PreviewInput): PreviewPlan {
  const previewing = input.visualHovered || input.quickRestart
  // 预览 = 官方 `IgnoreUserSettings = false, BlurAmount = 0`，与游玩相位同一套取值；不预览 = 加载相位。
  const visual = computeBackgroundVisual(previewing ? 'playing' : 'loading', input.userDim, input.userBlur)
  return {
    previewing,
    dim: visual.dimOpacity,
    blurPx: visual.blurPx,
    brightness: previewing || input.leaving ? 1 : REDUCED_BRIGHTNESS,
  }
}

// ---- 组的展开 / 折叠与悬停状态（`SettingsToolboxGroup.cs`）----------------------------------------------------------
// 版式与时序（宽 270、圆角 5、标题栏 30、间距、过渡时长）只写在 `LoaderSettingsGroup` / `LoaderSettingsColumn` / `LoaderSettingsGroups` 三个组件的样式里，这里不留第二份。

export interface GroupInput {
  /** 官方 `Expanded`（缺省 true，`:46`），展开钮切换它。 */
  expanded: boolean
  /** 官方 `mouseInBounds`：指针在组的范围内（含组头，`:60`）。 */
  mouseInBounds: boolean
  /** 官方 `draggedChild != null`：正在拖组内的子控件（`:179-180`）。 */
  draggingChild: boolean
}

export interface GroupTargets {
  /** 内容是否展开（`:182`）：`Expanded || 指针在组内 || 在拖子控件`。 */
  contentOpen: boolean
  /** 标题灰度：展开 1、折叠 0.7（`:194`）；只跟折叠状态走，悬停展开时仍是灰的。 */
  titleGray: number
  /** 组背景透明度（`:201`）：指针在组内 1，否则 0.1。 */
  backgroundAlpha: number
  /** 展开钮透明度（`:202`）：指针在组内 1，否则 0。 */
  buttonAlpha: number
}

export function groupTargets(input: GroupInput): GroupTargets {
  return {
    contentOpen: input.expanded || input.mouseInBounds || input.draggingChild,
    titleGray: input.expanded ? 1 : 0.7,
    backgroundAlpha: input.mouseInBounds ? 1 : 0.1,
    buttonAlpha: input.mouseInBounds ? 1 : 0,
  }
}

// ---- 三个组与条目 --------------------------------------------------------------------------------------------
// 顺序与控件照官方：`PlayerLoader.cs:271-276`（视觉、音频、输入）；`VisualSettings.cs:23-43`（压暗、模糊、故事板与视频、谱面皮肤、谱面颜色、连击色归一化，前两个与最后一个是百分比滑条）；
// `AudioSettings.cs:21-32`（谱面打击音；谱面偏移 `BeatmapOffsetControl` 不做，Q9；latest-20261126 在 `:36-42` 于开关之后加一条「打击音音量」滑条，绑 `HitsoundVolume`）；`InputSettings.cs:14-31`（桌面：游玩中禁用鼠标按键；触屏条目不做，故事 347）。
// 条目读写的是设置页同一份存储：设置键走 `store.ts`，三个皮肤开关走 `currentSkin.ts` 的 `getSkinSwitches` / `setSkinSwitches`（设置页同款，不另起键）。
// 范围与步进：`OsuConfigManager.cs:142-143`（压暗、模糊 0–1，0.01）、`:218`（连击色归一化 0–1，0.01）。标签与设置页同一份文案（`settingsItemLabel`）。
// 标题与标签都是 getter：模板读它时才取词，语言切换后随之更新（模块加载时只定了结构）。

export type LoaderToggleBinding =
  | { type: 'setting'; def: SettingDefinition<boolean>; invert: boolean }
  | { type: 'skinSwitch'; field: keyof ComposedSkinSwitches }

export type LoaderSettingItem =
  | { kind: 'slider'; id: string; label: string; def: SettingDefinition<number>; min: number; max: number; step: number }
  | { kind: 'toggle'; id: string; label: string; binding: LoaderToggleBinding }

export interface LoaderSettingsGroupSpec {
  id: 'visual' | 'audio' | 'input'
  title: string
  items: readonly LoaderSettingItem[]
}

function slider(id: string, def: SettingDefinition<number>): LoaderSettingItem {
  return { kind: 'slider', id, get label() { return settingsItemLabel(id) }, def, min: 0, max: 1, step: 0.01 }
}

function settingToggle(id: string, def: SettingDefinition<boolean>): LoaderSettingItem {
  return { kind: 'toggle', id, get label() { return settingsItemLabel(id) }, binding: { type: 'setting', def, invert: false } }
}

function skinToggle(id: string, field: keyof ComposedSkinSwitches): LoaderSettingItem {
  return { kind: 'toggle', id, get label() { return settingsItemLabel(id) }, binding: { type: 'skinSwitch', field } }
}

export const LOADER_SETTINGS_GROUPS: readonly LoaderSettingsGroupSpec[] = [
  {
    id: 'visual',
    get title() {
      return t(LoaderStrings.visualSettings)
    },
    items: [
      slider('background-dim', SETTINGS_SCHEMA.dimLevel),
      slider('background-blur', SETTINGS_SCHEMA.blurLevel),
      settingToggle('storyboard-video', SETTINGS_SCHEMA.showStoryboard),
      skinToggle('beatmap-skins', 'beatmapSkins'),
      skinToggle('beatmap-colours', 'beatmapColours'),
      slider('combo-colour-normalisation', SETTINGS_SCHEMA.comboColourNormalisation),
    ],
  },
  {
    id: 'audio',
    get title() {
      return t(LoaderStrings.audioSettings)
    },
    items: [
      skinToggle('beatmap-hitsounds', 'beatmapHitsounds'),
      // 官方 latest `PlayerSettings/AudioSettings.cs:36-42`：谱面打击音开关之后一条「打击音音量」，绑 `OsuSetting.HitsoundVolume`（与设置页、音量浮层同一个值）。
      // 标签用过渡屏自己的字串（官方这里是 `SkinSettingsStrings.HitsoundVolume` "Hitsound volume"，设置页是 `AudioSettingsStrings.HitsoundVolume` "Hitsound"）。
      { kind: 'slider', id: 'hitsound-volume', get label() { return t(LoaderStrings.hitsoundVolume) }, def: SETTINGS_SCHEMA.volumeHitsound, min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    id: 'input',
    get title() {
      return t(LoaderStrings.inputSettings)
    },
    items: [
      // 官方勾上 = 禁用（`MouseDisableButtons`，`InputSettings.cs:24-28`）；本仓存的是反义的「允许」（`schema.ts`），读写时取反。
      { kind: 'toggle', id: 'mouse-buttons-disabled', get label() { return t(LoaderStrings.mouseButtonsDisabled) }, binding: { type: 'setting', def: SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, invert: true } },
    ],
  },
]

// ---- 滚动条 --------------------------------------------------------------------------------------------------
// 官方 `OsuScrollbar.OnHover` 返回 true（`OsuScrollContainer.cs:138-141`）：指针在可见的滚动条上时，滚动条先于内容截住悬停，过渡屏不就绪（`PlayerLoader.cs:139` 的 `IsHovered` 为假）。
// 滚动容器的空白处与滚动条不同：它默认不截断，不算悬停在窗格上。DOM 里滚动条和容器是同一个元素，所以要靠坐标分出来。

export interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

/** `scrollbarWidth` = 容器 `offsetWidth − clientWidth`（内容没溢出时为 0，没有滚动条）。 */
export function pointOnVerticalScrollbar(rect: Box, scrollbarWidth: number, x: number, y: number): boolean {
  return scrollbarWidth > 0 && x >= rect.right - scrollbarWidth && x <= rect.right && y >= rect.top && y <= rect.bottom
}

// ---- 亮度跟随 ------------------------------------------------------------------------------------------------
// 官方 `BackgroundBrightnessReduction` 每次翻转都是 `FadeColour(Gray(0.8 或 1), 200)`（`:123-134`，缺省线性）：新过渡从**那一刻的当前值**起步（框架 `TransformTo` 语义）。
// 进场压下（`:536`）、放行与 Esc 回升（`:418`、`:442`）、悬停预览的撤掉与恢复，都是同一个目标翻转，所以用一个跟随器统一表达。

/** `:132` 颜色过渡时长。 */
export const BRIGHTNESS_FADE_MS = 200

export interface BrightnessFollower {
  from: number
  to: number
  startMs: number
}

/** 进场前背景是原样（亮度 1）。 */
export function initialBrightness(): BrightnessFollower {
  return { from: 1, to: 1, startMs: 0 }
}

export function brightnessAt(f: BrightnessFollower, nowMs: number): number {
  const t = (nowMs - f.startMs) / BRIGHTNESS_FADE_MS
  if (t >= 1) return f.to
  if (t <= 0) return f.from
  return f.from + (f.to - f.from) * t
}

/** 目标没变就原样返回（官方 setter 在值没变时直接 return，`:127-128`）。 */
export function retargetBrightness(f: BrightnessFollower, to: number, nowMs: number): BrightnessFollower {
  if (to === f.to) return f
  return { from: brightnessAt(f, nowMs), to, startMs: nowMs }
}
