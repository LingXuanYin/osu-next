// 32 号票：全仓设置键的唯一定义入口。CLAUDE.md「设置键一律经常量访问，全仓无裸字符串键」与
// spec draft `10-settings-i18n.md` §2.1「单一扁平 KV + 单一常量入口」的直接实现——归档教训是
// 「Settings 页曾有 6–7 个开关因为读写两端脱节而完全不生效」，根因就是没有一个唯一来源，各处各写
// 一遍字符串键。本文件是全仓唯一允许出现设置键字符串字面量的地方；其它任何文件都必须
// `import { SETTINGS_SCHEMA } from '.../settings/schema.ts'` 再传**整个定义对象**给 `store.ts`
// 的读写 API（`getSetting(SETTINGS_SCHEMA.xxx)` / `setSetting(SETTINGS_SCHEMA.xxx, value)` /
// `subscribeSetting(SETTINGS_SCHEMA.xxx, fn)`），不得手写字符串字面量，也不得把 `'xxx'` 当
// `SettingKey` 字面量单独传出去——后者看起来类型安全，但会让「全仓无裸字符串键」变成一句无法机械
// 核对的空话（字面量按定义就是到处都在）。`noBareStringKeys.test.mts` 对本约束做机械核对：扫描
// 除本文件外的全部 `src/`/`tests/` 文件，任何被引号包住、且与某个设置键同名的字符串都判违规。
//
// **两种桥接模式二选一**（draft §2.1）：
//   - `bridge: 'singleton'`  —— 驱动一个跨屏幕存活的模块级单例（渲染帧率、三条音量总线、语言……），
//     只在应用启动壳层读一次灌入单例、随后订阅单例变更防抖写回。消费者见 `bridge` 字段旁的注释。
//   - `bridge: 'screen-local'` —— 不驱动跨屏单例的纯浏览体验状态，由屏幕自己进屏读一次、改动即写。
//
// **可追踪（OSD 白名单）子集**：`tracked: true` 的键变更时会经 `osd.ts` 弹出提示条。白名单本身
// 逐字核对自官方 `OsuConfigManager.CreateTrackedSettings()`（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`），
// 排除 `Scaling`/`UIScale`（Q37 通则：桌面遗留设置不存在，见 CLAUDE.md 与 draft §2.9）。

import type { RulesetId } from '../beatmap/types.ts'
import type { ArcadeModeId } from '../arcade/core/types.ts'
import { inferPrefer24HourTime } from '../i18n/hourCycle.ts'
import { browserLanguages, detectLanguage } from '../i18n/languages.ts'
import type { ScrollDirection } from '../modes/mania/scrollDirection.ts'
import type { TaikoVerticalTrackSetting } from '../modes/taiko/trackFrame.ts'
import type { PlayfieldBorderStyle } from '../modes/osu/cursorVisuals.ts'
import type { GroupMode, SortMode } from '../screens/songSelectFilter.ts'
import type { BrowseSetting, MirrorSetting } from '../mirror/types.ts'
import { DEFAULT_ROAM_FILTERS, type RoamFilters } from '../roam/types.ts'
import type { ToolbarClockMode } from '../shell/toolbarClock.ts'
import type { GlobalShortcutOverrides, RulesetKeyBindingOverrides } from './keybinds.ts'

/** HUD 可见性模式，官方 `HUDVisibilityMode` 三值（`osu.Game/Configuration/HUDVisibilityMode.cs`：
 *  `Never` / `HideDuringGameplay` / `Always`）。 */
export type HudVisibilityMode = 'never' | 'hideDuringGameplay' | 'always'

/** mod 面板热键风格，官方 `ModSelectHotkeyStyle` 两值（`osu.Game/Overlays/Mods/Input/ModSelectHotkeyStyle.cs`：`Sequential` / `Classic`）。 */
export type HotkeyStyle = 'sequential' | 'classic'
/** #158：默认 HUD 的按键计数器样式。`classic` = 现有按键计数器（Argon / 旧版），`flow` = 官方 `FlowKeyCounterDisplay`（b1419e36）。 */
export type KeyCounterStyle = 'classic' | 'flow'
/** #198：导入的旧版皮肤对齐哪一边。`lazer` = 只用 lazer 正式流程会读旧皮肤的部分；`stable` = 另外把菜单光标、UI 音效、结算页等也换成皮肤里的。 */
export type LegacySkinFidelity = 'lazer' | 'stable'

/** 帧率上限的五个档位，官方 `FrameSync` 枚举，顺序照 `osu.Framework/Configuration/FrameSync.cs:11-26`
 *  （VSync / 2x refresh rate / 4x refresh rate / 8x refresh rate / Basically unlimited）。 */
export type FrameSyncMode = 'vsync' | 'limit2x' | 'limit4x' | 'limit8x' | 'unlimited'

export interface SettingDefinition<T> {
  /** 存储键名，同时是 `SettingKey`（本对象的属性名）——两者刻意保持同一个字符串，避免
   *  「属性名」与「存储字符串」两份拼写各自漂移。 */
  readonly key: string
  readonly default: T
  readonly bridge: 'singleton' | 'screen-local'
  readonly tracked: boolean
  /** 消费者分组注释，供人读，不参与逻辑。 */
  readonly group: string
  /** 数值设置的精度（32f；官方 `SetDefault` 的第五个参数，`BindableNumber.Precision`）。只在这里声明一处：
   *  「恢复默认」按钮判定「等于缺省」读它（`isAtDefault`，|值 − 缺省| ≤ 精度 / 2，官方 `BindableNumber.IsDefault`）。非数值设置不带。 */
  readonly precision?: number
}

function def<T>(key: string, value: T, bridge: 'singleton' | 'screen-local', tracked: boolean, group: string, precision?: number): SettingDefinition<T> {
  return precision === undefined ? { key, default: value, bridge, tracked, group } : { key, default: value, bridge, tracked, group, precision }
}

/** 视差量滑条的域（`OsuConfigManager.cs:141`）。 */
export const MENU_PARALLAX_SCALE_MIN = 0
export const MENU_PARALLAX_SCALE_MAX = 2

export const SETTINGS_SCHEMA = {
  // --- 音量与音色场景（draft §2.5；消费者：`src/audio/` 的音频总线单例，本票不拥有，接线见报告）---
  volumeMaster: def('volumeMaster', 0.6, 'singleton', false, 'audio-bus', 0.01),
  volumeMusic: def('volumeMusic', 0.6, 'singleton', false, 'audio-bus', 0.01),
  volumeEffect: def('volumeEffect', 0.6, 'singleton', false, 'audio-bus', 0.01),
  /** 打击音音量（官方 latest-20261126 `OsuSetting.HitsoundVolume`：`OsuConfigManager.cs:106` `SetDefault(OsuSetting.HitsoundVolume, 0.6, 0, 1, 0.01)`）。
   *  消费者：`AudioManager.hitsoundGain`（`audioSettingsBridge.ts`）。旧存档没有这一项，起步就是官方默认 0.6，不做迁移。 */
  volumeHitsound: def('volumeHitsound', 0.6, 'singleton', false, 'audio-bus', 0.01),
  /** 失焦淡出的目标系数，官方 `OsuSetting.VolumeInactive` 默认 0.25（`OsuConfigManager.cs`）。 */
  volumeInactive: def('volumeInactive', 0.25, 'singleton', false, 'audio-bus', 0.01),
  /** 游玩画面中滚轮不调音量的开关（draft §2.5 `GameplayScrollWheelHandling`；官方 `OsuSetting.MouseDisableWheel`）；关闭后
   *  暂停态/Alt 判定逻辑不再拦截。38f（D327）：默认改为关，与官方一致——官方 `OsuConfigManager.cs:120` `SetDefault(OsuSetting.MouseDisableWheel, false)`，游玩中滚轮默认调音量。 */
  gameplayScrollLocksVolume: def('gameplayScrollLocksVolume', false, 'screen-local', false, 'audio-bus'),
  /** 28b-fix 号：官方 `OsuSetting.AlwaysPlayFirstComboBreak`（`OsuConfigManager.cs:156`
   *  `SetDefault(OsuSetting.AlwaysPlayFirstComboBreak, true)`）——消费者
   *  `SamplePlayer.setAlwaysPlayFirstComboBreak`，见 `src/audio/applyHitSoundSettings.ts`。
   *  不在 `CreateTrackedSettings()` 白名单里（已核对源码），`tracked:false`。 */
  alwaysPlayFirstComboBreak: def('alwaysPlayFirstComboBreak', true, 'singleton', false, 'audio-bus'),
  /** 28b-fix 号：官方 `OsuSetting.PositionalHitsoundsLevel`（`OsuConfigManager.cs:141`
   *  `SetDefault(OsuSetting.PositionalHitsoundsLevel, 0.2f, 0, 1, 0.01f)`）——消费者
   *  `SamplePlayer.setPanLevel`，见 `src/audio/applyHitSoundSettings.ts`。默认值与
   *  `SamplePlayer.ts` 的 `DEFAULT_PAN_LEVEL` 常量保持一致（两者独立核对自同一处源码,不是
   *  互相抄的巧合）。不在 `CreateTrackedSettings()` 白名单里，`tracked:false`。 */
  hitSoundPositionalLevel: def('hitSoundPositionalLevel', 0.2, 'singleton', false, 'audio-bus', 0.01),
  /** 09b：全局音频偏移（官方 `OsuSetting.AudioOffset`，`OsuConfigManager.cs:109` `SetDefault(OsuSetting.AudioOffset, 0, -500.0, 500.0, 1)`，毫秒，整数）。
   *  **符号照官方**：正值 = 物件提前出现、同一次按键判得更晚。本仓 `AudioClock` 的 `userOffsetMs` 是反号，只在游玩屏建时钟的那一处经
   *  `src/settings/offset/offsetMath.ts` 的 `toClockUserOffsetMs` 换一次。范围与落值在 `offsetMath.ts`（`settleOffsetMs`），写入方（设置页滑条、
   *  采纳建议、向导回填）都先过它。游玩开始时读一次，局中设置抽屉打不开（`App.svelte` 的 `drawerMustCloseFor`），所以「下一局生效」。
   *  不在 `CreateTrackedSettings()` 白名单里（已核对 `:254` 起的列表），`tracked: false`；`bridge: 'screen-local'`：读方是游玩屏，写方是设置页，没有跨屏单例。 */
  audioOffsetMs: def('audioOffsetMs', 0, 'screen-local', false, 'audio-offset', 1),

  // --- 读数与诊断（draft §2.8；消费者：`src/engine/PixiApp.ts` 与 `Gameplay.svelte`，本票不拥有）---
  /** FPS 表默认关闭（票面第 4 条验收）。DOM 层挂载，不进 canvas。 */
  fpsMeterEnabled: def('fpsMeterEnabled', false, 'screen-local', true, 'diagnostics'),
  /** 按键计数器 HUD 默认关闭（票面第 5 条验收）。 */
  keyCounterEnabled: def('keyCounterEnabled', false, 'screen-local', false, 'diagnostics'),
  /** #158：按键计数器样式，缺省经典（官方默认 HUD 只有经典那一种）。官方没有这一项：Flow 计数器由玩家在皮肤编辑器里加进 HUD（`FlowKeyCounterDisplay.cs:14-58`），
   *  本仓没有皮肤编辑器，用这一项代替（PRODUCT.md 登记的偏离）。导入皮肤的布局 JSON 写明了计数器时以皮肤为准（`hudSkinPlan.ts` 的 `defaultKeyCounterKind`）。消费者 `ArgonHud.svelte`。 */
  keyCounterStyle: def('keyCounterStyle', 'classic' as KeyCounterStyle, 'screen-local', false, 'diagnostics'),

  // --- 游玩体验（对应官方 `CreateTrackedSettings` 里仍适用本项目范围的三项）---
  /** 官方 `OsuSetting.MouseDisableButtons` 是"禁用"语义（默认 false=不禁用）；本仓存正向
   *  "允许游玩中鼠标按键"语义，默认 true，避免一个双重否定的设置名。 */
  mouseButtonsEnabledInGameplay: def('mouseButtonsEnabledInGameplay', true, 'screen-local', true, 'gameplay'),
  hudVisibilityMode: def('hudVisibilityMode', 'always' as HudVisibilityMode, 'screen-local', true, 'gameplay'),
  gameplayLeaderboardEnabled: def('gameplayLeaderboardEnabled', true, 'screen-local', true, 'gameplay'),
  /** 「必须按住键才能暂停游玩」（官方 `OsuSetting.AlwaysRequireHoldingForPause`，默认关，`OsuConfigManager.cs:228`；设置页 `HUDSettings.cs:49-53`，字串 `GameplaySettingsStrings.cs:100`）。
   *  开着时返回键与 `pauseGameplay` 在游玩里要按住满 `uiHoldActivationDelay` 才暂停 / 退出（`HoldForMenuButton.cs:309-316`、`:324-331`）。
   *  不在 `CreateTrackedSettings()` 白名单里（已核对 `OsuConfigManager.cs:254` 起的列表），`tracked: false`。消费者：`Gameplay.svelte`。 */
  alwaysRequireHoldingForPause: def('alwaysRequireHoldingForPause', false, 'screen-local', false, 'gameplay'),
  /** 「始终显示按住以暂停按钮」（官方 `OsuSetting.AlwaysShowHoldForMenuButton`，默认关，`OsuConfigManager.cs:227`；设置页 `HUDSettings.cs:54-58`，字串 `GameplaySettingsStrings.cs:95`）。
   *  开着时按钮在鼠标靠近时淡入、能用鼠标按住；关着时按钮不接指针（`HoldForMenuButton.cs:34`）。不在白名单里，`tracked: false`。消费者：`Gameplay.svelte`。 */
  alwaysShowHoldForMenuButton: def('alwaysShowHoldForMenuButton', false, 'screen-local', false, 'gameplay'),
  /** 首个物件增强可见（32d 2a；官方 `OsuSetting.IncreaseFirstObjectVisibility`，默认 true，`OsuConfigManager.cs:162`，
   *  不在 `CreateTrackedSettings()` 白名单里，`tracked:false`）。消费者：`Gameplay.svelte` 调 `visibilityConfigFor`
   *  时作为第四个参数传入（`src/mods/visibility.ts` 的 `VisibilitySettings`）。游玩开始时读一次，`screen-local`。 */
  increaseFirstObjectVisibility: def('increaseFirstObjectVisibility', true, 'screen-local', false, 'gameplay'),

  // --- 光标与 osu! 规则集（17c 段 C；官方 `OsuRulesetConfigManager.cs:20-24`、`OsuConfigManager.cs:115-117`，pinned-b11b274d）---
  // 都不在官方 `CreateTrackedSettings()` 白名单里（`OsuConfigManager.cs:254` 起的列表只有 FPS、鼠标键、排行榜、HUD、Scaling、Skin、UIScale），`tracked: false`。
  // 消费者：渲染器 `OsuPlayfieldRenderer` 的光标层（`osuCursorLayer.ts`）与滑条 snaking，游玩中每帧直接读，改了立即生效。
  /** 光标拖尾（`ShowCursorTrail`，默认开，`OsuRulesetConfigManager.cs:22`）。 */
  cursorTrailEnabled: def('cursorTrailEnabled', true, 'screen-local', false, 'gameplay'),
  /** 光标点击涟漪（`ShowCursorRipples`，默认关，`OsuRulesetConfigManager.cs:23`；`CursorRippleVisualiser.cs:22` 的 `new Bindable<bool>(true)` 在 `:36` 被配置值覆盖）。 */
  cursorRippleEnabled: def('cursorRippleEnabled', false, 'screen-local', false, 'gameplay'),
  /** 游玩区边框三档（`PlayfieldBorderStyle`，默认 None，`OsuRulesetConfigManager.cs:24`；`PlayfieldBorderStyle.cs:9-19`）。 */
  playfieldBorderStyle: def('playfieldBorderStyle', 'none' as PlayfieldBorderStyle, 'screen-local', false, 'gameplay'),
  /** 滑条 snaking in / out（`SnakingInSliders` / `SnakingOutSliders`，默认都开，`OsuRulesetConfigManager.cs:20-21`）。取代渲染器里原来的可变对象 `osuSliderSettings`（D362）。 */
  sliderSnakingIn: def('sliderSnakingIn', true, 'screen-local', false, 'gameplay'),
  sliderSnakingOut: def('sliderSnakingOut', true, 'screen-local', false, 'gameplay'),
  /** osu! 的「打击动画」（官方 `OsuRulesetSetting.HitAnimations`，默认开，e643ee3 `OsuRulesetConfigManager.cs`；#10 A4）。
   *  关掉后：圆圈（含滑条头）被打后整体 60 ms `Easing.Out` 淡出（`DrawableHitCircle.cs:217-222`）、滑条尾被打后同样 60 ms（取代 `Delay(800).FadeOut()`，`DrawableSliderTail.cs:108-117`）、
   *  版本 > 1.0 的旧版皮肤数字不再单独 1/4 时长淡出（`LegacyMainCirclePiece.cs:177-190`）。消费者：`OsuPlayfieldRenderer` 每帧读。 */
  osuHitAnimations: def('osuHitAnimations', true, 'screen-local', false, 'gameplay'),
  /** 游玩光标尺寸（`GameplayCursorSize`，默认 1.0，域 [0.1, 2]、步长 0.01，`OsuConfigManager.cs:115`）。 */
  gameplayCursorSize: def('gameplayCursorSize', 1, 'screen-local', false, 'gameplay', 0.01),
  /** 按谱面 CS 自动调光标尺寸（`AutoCursorSize`，默认关，`OsuConfigManager.cs:117`）。 */
  autoCursorSize: def('autoCursorSize', false, 'screen-local', false, 'gameplay'),
  /** 触屏输入时仍显示游玩光标（`GameplayCursorDuringTouch`，默认关，`OsuConfigManager.cs:116`；`GlobalCursorDisplay.cs:57-65`）。 */
  gameplayCursorDuringTouch: def('gameplayCursorDuringTouch', false, 'screen-local', false, 'gameplay'),

  // --- 菜单光标（17e；官方 `OsuConfigManager.cs:114`、`:133`，pinned-b11b274d）---
  // 都不在官方 `CreateTrackedSettings()` 白名单里，`tracked: false`。消费者：应用级菜单光标 `src/shell/MenuCursor.svelte`，改了立即生效。
  /** 拖动时旋转光标（`CursorRotation`，默认开，`OsuConfigManager.cs:133`；`MenuCursorContainer.cs:185` 在按下时读它）。设置页位置：用户界面 → 通用（`GeneralSettings.cs:25-30`）。 */
  cursorRotation: def('cursorRotation', true, 'screen-local', false, 'shell'),
  /** 菜单光标大小（`MenuCursorSize`，默认 1.0，域 [0.5, 2]、步长 0.01，`OsuConfigManager.cs:114`；`MenuCursorContainer.cs:275` 起乘贴图基准比例）。设置页位置同上（`GeneralSettings.cs:31-37`）。 */
  menuCursorSize: def('menuCursorSize', 1, 'screen-local', false, 'shell', 0.01),

  // --- 视差（50h；#10 A12 起改为滑条，官方 latest-20261126 `OsuConfigManager.cs:139-141`）---
  /** 菜单视差量（`MenuParallaxScale`，缺省 1、域 [0, 2]、步长 0.1，`OsuConfigManager.cs:141`；0 即关）。设置页位置：用户界面 → 通用，光标大小之后、按住确认时间之前
   *  （`GeneralSettings.cs:38-44`）；标签 0 时显示「已禁用」，否则百分比（`LabelFormat`，同处）。
   *  消费者：视差容器（`src/screens/background/parallaxDriver.ts`）每帧读它——背景栈与主菜单按钮容器（官方唯一的读点 `ParallaxContainer.cs:63`，`amount = ParallaxAmount × 视差量`）。
   *  不在 `CreateTrackedSettings()` 白名单里，`tracked: false`。 */
  menuParallaxScale: def('menuParallaxScale', 1, 'screen-local', false, 'shell', 0.1),
  /** 旧的菜单视差开关（官方 `MenuParallax`，标 `[Obsolete]`、计划 2027-01-01 移除，`OsuConfigManager.cs:376-378`）：**只为迁移存在，任何地方都不读它**。
   *  开机读存储时若有它而没有 `menuParallaxScale`，就写成 开 → 1 / 关 → 0（`OsuGame.cs:1405-1406`；`store.ts` 的 `bindPersistence`）。 */
  menuParallax: def('menuParallax', true, 'screen-local', false, 'shell'),

  // --- 命中动画（18b 段 A 登记键；设置抽屉里的两行与其 UI 联动由段 C 接线，这里不加）---
  /** 官方 `TaikoRulesetSetting.HitAnimations`，默认 true（`TaikoRulesetConfigManager.cs:22`，fetched-fc819e0；
   *  pinned-b11b274d 尚无此项）。关掉时：漏判淡出 100 → 60 ms（`DrawableHit.cs:172`），命中直接
   *  `FadeOut()`、不弹跳、不代理（`DrawableHit.cs:176-184`）。 */
  taikoHitAnimations: def('taikoHitAnimations', true, 'screen-local', false, 'gameplay'),
  /** 官方 `TaikoRulesetSetting.RateAdjustedHitAnimation`，默认 true（`TaikoRulesetConfigManager.cs:21`，两棵树都有）。
   *  开着时弹跳时长不随倍速变（`DrawableHit.cs:197`）；`taikoHitAnimations` 关掉时它置灰（`TaikoSettingsSubsection.cs:56-59`）。 */
  taikoRateAdjustedHitAnimation: def('taikoRateAdjustedHitAnimation', true, 'screen-local', false, 'gameplay'),
  /** #159：taiko 纵向下落轨道（官方没有，本仓新增；`src/modes/taiko/trackFrame.ts`）。`auto` = 竖屏时纵向（读 `deviceProfile` 的方向），`always` / `never` 不看方向。缺省 `auto`。
   *  只改显示（音符从上往下落到底部的判定圈），解析、判定、计分、滚速语义不变。消费者 `TaikoPlayfieldRenderer`（订阅，改了立即重排）。设置页位置：规则集 → osu!taiko，命中动画两行之后。 */
  taikoVerticalTrack: def('taikoVerticalTrack', 'auto' as TaikoVerticalTrackSetting, 'screen-local', false, 'gameplay'),

  // --- 改键（draft §2.2–2.4；本票核心新增，消费者：本文件同目录 `keybinds.ts` 及其 UI）---
  /** 只存"与编译期默认值不同"的槽位（差量存储），键是 `keybinds.ts` 的 `overrideKey()`。
   *  未出现在这里的 `(scope, action, slot)` 一律读编译期默认值——这正是"多退少补"在读取路径上
   *  的天然实现：默认表改变槽位数时，差量里超出新槽位数的旧条目直接被 `reconcile()` 忽略。 */
  rulesetKeyBindingOverrides: def('rulesetKeyBindingOverrides', {} as RulesetKeyBindingOverrides, 'screen-local', false, 'keybinds'),
  globalShortcutOverrides: def('globalShortcutOverrides', {} as GlobalShortcutOverrides, 'screen-local', false, 'keybinds'),

  // --- mod 面板（22 号票；51 R2 P2-44 起这两项只在设置页里改，官方 `SongSelectSettings.cs:30-44`，mod 面板里不再内嵌控件，`panelSettings.ts` 的独立存储已删）---
  /** mod 热键风格（官方 `OsuSetting.ModSelectHotkeyStyle`，默认 Sequential，`OsuConfigManager.cs`；设置页位置：用户界面 → 选歌，`SongSelectSettings.cs:30-37`）。消费者 `SongSelect.svelte`。 */
  modSelectHotkeyStyle: def('modSelectHotkeyStyle', 'sequential' as HotkeyStyle, 'screen-local', false, 'mod-panel'),
  /** 打开 mod 面板时自动聚焦搜索框（官方 `OsuSetting.ModSelectTextSearchStartsActive`，默认开；`SongSelectSettings.cs:38-44`）。消费者 `SongSelect.svelte`。 */
  modSelectTextSearchStartsActive: def('modSelectTextSearchStartsActive', true, 'screen-local', false, 'mod-panel'),

  // --- 皮肤（32d 2a）：连击色归一化 ---
  /** 连击色归一化（32d 2a；官方 `OsuSetting.ComboColourNormalisationAmount`，0–1，默认 0.2，步长 0.01，
   *  `OsuConfigManager.cs:218`；设置页位置：游玩 → 谱面，`BeatmapSettings.cs:53-61`）。
   *  `bridge: 'singleton'`：驱动 `src/skin/currentSkin.ts` 里的 `ComposedSkin`（`setComboColourNormalisationAmount`，
   *  `src/skin/import/ComposedSkin.ts:97`），改值即刻作用于之后解析的连击色。不在 tracked 白名单里。 */
  comboColourNormalisation: def('comboColourNormalisation', 0.2, 'singleton', false, 'skin', 0.01),

  // --- 皮肤（39l）：当前选中的皮肤 ---
  /** 当前选中的皮肤 id（39l；官方 `OsuSetting.Skin`，存皮肤 GUID 字符串，`OsuConfigManager.cs:42`、`:391`；在 `CreateTrackedSettings()` 白名单里，
   *  值是皮肤名、额外行是随机皮肤的键位，`:292-306`）。**默认值 `''` 表示「从未选过」**，用户明确选了内置时存 `BUILTIN_SKIN_ID`，
   *  不存 `''`（迁移靠这一点区分，见 `src/skin/skinLibrary.ts` 头注释）；找不到对应条目时按内置处理（`currentSkin.ts` 的恢复）。
   *  `bridge: 'singleton'`：驱动 `src/skin/currentSkin.ts` 里的皮肤状态（启动时读一次，之后由皮肤库写）。 */
  currentSkinId: def('currentSkinId', '', 'singleton', true, 'skin'),

  // --- 皮肤（51 R2 P2-44）：谱面皮肤 / 谱面连击色 / 谱面打击音三个开关 ---
  /** 官方 `OsuSetting.BeatmapSkins` / `BeatmapColours` / `BeatmapHitsounds`，默认都开（设置页位置：游玩 → 谱面，`BeatmapSettings.cs:29、:34、:42`）。
   *  原先是 `currentSkin.ts` 自己的独立 IndexedDB 库（`osu-web-skin-switches`），现在收进设置单例（spec 313 单一来源，旧库不迁移）。
   *  `bridge: 'singleton'`：驱动 `currentSkin.ts` 里 `ComposedSkin` 的三个开关；写入只经 `setSkinSwitches`（游玩中改动要挂起到离开游玩屏，见该文件），
   *  开机灌入的值不通知订阅者，所以 `restoreCurrentSkin` 恢复时再读一次。不在 `CreateTrackedSettings()` 白名单里，`tracked: false`。 */
  beatmapSkinsEnabled: def('beatmapSkinsEnabled', true, 'singleton', false, 'skin'),
  beatmapColoursEnabled: def('beatmapColoursEnabled', true, 'singleton', false, 'skin'),
  beatmapHitsoundsEnabled: def('beatmapHitsoundsEnabled', true, 'singleton', false, 'skin'),

  // --- 皮肤（#198）：导入的旧版皮肤对齐 lazer 还是对齐 stable ---
  /** 官方没有这一项（所有者裁定，#198）：`'lazer'` 只用 lazer 正式流程会读旧皮肤的那部分；`'stable'` 另外把结算页、菜单光标、通用 UI 音效、
   *  暂停与失败遮罩、开场倒数等也换成皮肤里的。缺省 `'stable'`。只对导入的 `.osk` 起作用，内置皮肤不受影响。
   *  `bridge: 'singleton'`：消费方只读 `src/skin/legacyFidelity.ts` 的派生值 `stableLegacyActive`，不直接读这个键。不弹 OSD。 */
  legacySkinFidelity: def('legacySkinFidelity', 'stable' as LegacySkinFidelity, 'singleton', false, 'skin'),

  // --- 图形（32d 2a）：帧率上限 ---
  /** 帧率上限（32d 2a；官方 `FrameworkSetting.FrameSync`，默认 `Limit2x`，`FrameworkConfigManager.cs:42`；
   *  `tracked` 为 true，`FrameworkConfigManager.cs:62`）。**没有消费方**：32d 票面裁定 1（照官方做设置项、不加限帧门，
   *  浏览器出帧由 rAF 决定，页面拿不到显示器刷新率）；这里只存值。`bridge: 'singleton'`：官方这是框架级的全局设置，
   *  将来的消费者（渲染循环）是跨屏单例。 */
  frameSync: def('frameSync', 'limit2x' as FrameSyncMode, 'singleton', true, 'renderer'),
  /** #159：触屏设备的「流畅优先」画质档（官方没有，官方客户端不在手机浏览器里）。只在 `deviceProfile.input === 'touch'` 时起作用，缺省开：
   *  游玩画布的分辨率上限 2 倍像素比、故事板视频不播（退回静态背景）。桌面上这一项不显示、不起作用。规则与依据见 `src/platform/mobileQuality.ts`。
   *  读方：`engine/PixiApp.ts`（建 / 复用画布时的分辨率）、`Gameplay.svelte`（视频来源）；写方：设置页图形 > 渲染里的触屏专用开关。 */
  touchPerformanceProfile: def('touchPerformanceProfile', true, 'screen-local', false, 'renderer'),

  // --- 规则集 → osu!mania（20b B 段；官方 `ManiaRulesetConfigManager.cs`，pinned-b11b274d）---
  /** 滚动速度（官方 `ManiaRulesetSetting.ScrollSpeed`，`SetDefault(…, 8.0, 1.0, 40.0, 0.1)`，`ManiaRulesetConfigManager.cs:24`：
   *  默认 8、域 [1, 40]、精度 0.1）。落值与夹取在 `src/modes/mania/scrollSpeed.ts`（`normaliseScrollSpeed`）；写入方（设置页、F3/F4）都先过它。
   *  换算到时间跨度：`DrawableManiaRuleset.cs:183`（`ComputeScrollTime = 11485 / 速度`）与 `:168-176`，见 `scrollSpeed.ts` 的 `actualTimeRangeMs`。
   *  tracked：`CreateTrackedSettings` 里只有它（`ManiaRulesetConfigManager.cs:44-53`）。
   *  `bridge: 'screen-local'`：渲染器自己订阅（游玩中 F3/F4 改它，立即生效）。 */
  maniaScrollSpeed: def('maniaScrollSpeed', 8, 'screen-local', true, 'mania', 0.1),
  /** 滚动方向（官方 `ManiaRulesetSetting.ScrollDirection` 的类型是 `ManiaScrollingDirection { Up, Down }`，默认 Down，
   *  `ManiaRulesetConfigManager.cs:25`、`ManiaScrollingDirection.cs:10-17`）。不在 tracked 名单里（`:44-53`）。 */
  maniaScrollDirection: def('maniaScrollDirection', 'down' as ScrollDirection, 'screen-local', false, 'mania'),
  /** 时值染色（官方 `ManiaRulesetSetting.TimingBasedNoteColouring`，**默认 false**，`ManiaRulesetConfigManager.cs:26`）。不在 tracked 名单里。 */
  maniaTimingBasedNoteColouring: def('maniaTimingBasedNoteColouring', false, 'screen-local', false, 'mania'),

  // --- 主菜单（05b 号票，本票在这份 schema 里唯一允许新增的条目）---
  /** 官方 `OsuSetting.MenuTips`，默认 true（`OsuConfigManager.cs:107`）。门控主菜单底部提示，
   *  消费者 `src/screens/menu/MenuTipDisplay.svelte`。不在官方 `CreateTrackedSettings()` 白名单里
   *  （已核对源码），`tracked: false`。 */
  menuTips: def('menuTips', true, 'screen-local', false, 'shell'),

  // --- 观看回放（27 号票；消费者 `src/screens/Gameplay.svelte` 的观看控制面）---
  /** 官方 `OsuSetting.ReplaySettingsOverlay`，默认 true（`OsuConfigManager.cs:153`）：回放的设置面板与横幅整块显隐，Ctrl+H 反转并持久化
   *  （`ReplayOverlay.cs:62-75`）。不在 `CreateTrackedSettings()` 白名单里（已核对源码），`tracked: false`。 */
  replaySettingsOverlay: def('replaySettingsOverlay', true, 'screen-local', false, 'replay'),
  /** 官方 `OsuSetting.ReplayPlaybackControlsExpanded`，默认 true（`OsuConfigManager.cs:154`）：回放面板里「播放」一组是否展开
   *  （`ReplayPlayer.cs:103` 绑到 `PlaybackSettings.Expanded`）。不在白名单里，`tracked: false`。 */
  replayPlaybackControlsExpanded: def('replayPlaybackControlsExpanded', true, 'screen-local', false, 'replay'),

  // --- osu! 回放分析叠层（25d；官方 `OsuRulesetConfigManager.cs:26-30`，pinned-b11b274d；消费者：`OsuPlayfieldRenderer` 的 `replayAnalysisLayer` 与回放面板的「分析设置」组）---
  // 五个键都不在官方 `CreateTrackedSettings()` 白名单里（官方的 `OsuRulesetConfigManager` 与 OSD 无关），`tracked: false`。官方只在回放里读它们；本仓同样：实况不挂叠层，这些键在实况里没有消费者。
  /** 点击标记（`ReplayClickMarkersEnabled`，默认关，`:26`）。 */
  replayClickMarkersEnabled: def('replayClickMarkersEnabled', false, 'screen-local', false, 'replay'),
  /** 逐帧标记（`ReplayFrameMarkersEnabled`，默认关，`:27`；设置项的属性名是 `ShowAimMarkers`，标签是 `ShowFrameMarkers`，`ReplayAnalysisSettings.cs:20-21`）。 */
  replayFrameMarkersEnabled: def('replayFrameMarkersEnabled', false, 'screen-local', false, 'replay'),
  /** 光标轨迹（`ReplayCursorPathEnabled`，默认关，`:28`）。 */
  replayCursorPathEnabled: def('replayCursorPathEnabled', false, 'screen-local', false, 'replay'),
  /** 隐藏游玩光标（`ReplayCursorHideEnabled`，默认关，`:29`；标签 `HideGameplayCursor`，`ReplayAnalysisSettings.cs:26-27`）。 */
  replayCursorHideEnabled: def('replayCursorHideEnabled', false, 'screen-local', false, 'replay'),
  /** 叠层显示长度，毫秒（`ReplayAnalysisDisplayLength`，默认 800，`:30`；域 200–2000、步长 200，`ReplayAnalysisSettings.cs:29-36`）。域在 `replayAnalysis.ts` 的 `normalizeDisplayLengthMs`。 */
  replayAnalysisDisplayLength: def('replayAnalysisDisplayLength', 800, 'screen-local', false, 'replay', 200),

  // --- 游玩 > 谱面 / 背景（37b；官方 `BeatmapSettings.cs`、`BackgroundSettings.cs`；消费者 `Gameplay.svelte`、`PlayerLoader.svelte`）---
  // 五个键都不在 `CreateTrackedSettings()` 白名单里（已核对 `OsuConfigManager.cs:254` 起的列表），`tracked: false`；游玩开始时与游玩中由屏幕自己读、订阅，`screen-local`。
  /** 故事板与视频总开关（官方 `OsuSetting.ShowStoryboard`，默认 true，`OsuConfigManager.cs:128`；设置页「游玩 → 谱面」，`BeatmapSettings.cs:48-52`）。
   *  关掉时故事板（含 Video 层）整层不显示（`DimmableStoryboard.cs:91`），过渡屏的癫痫警告卡也跟着淡出（`PlayerLoader.cs:345-346`）。是**同一个键**，不另有视频开关。 */
  showStoryboard: def('showStoryboard', true, 'screen-local', false, 'gameplay'),
  /** 背景压暗（官方 `OsuSetting.DimLevel`，默认 0.7，范围 0–1、步长 0.01，`OsuConfigManager.cs:142`）。 */
  dimLevel: def('dimLevel', 0.7, 'screen-local', false, 'gameplay', 0.01),
  /** 背景模糊（官方 `OsuSetting.BlurLevel`，默认 0，范围 0–1、步长 0.01，`OsuConfigManager.cs:143`）；游玩时 σ = 等级 × 25（`BackgroundScreenBeatmap.cs:25`）。 */
  blurLevel: def('blurLevel', 0, 'screen-local', false, 'gameplay', 0.01),
  /** 间奏时减弱压暗（官方 `OsuSetting.LightenDuringBreaks`，默认 true，`OsuConfigManager.cs:144`）；减弱量 `BREAK_LIGHTEN_AMOUNT = 0.3`（`UserDimContainer.cs:22`）。 */
  lightenDuringBreaks: def('lightenDuringBreaks', true, 'screen-local', false, 'gameplay'),
  /** 血量低时淡出 playfield（官方 `OsuSetting.FadePlayfieldWhenHealthLow`，默认 true，`OsuConfigManager.cs:151`）。消费者：失败演出的红闪（`FailAnimationContainer.cs:135-136`）；
   *  HUD 的血量低红边（`FailingLayer.cs:83-98`，DEBTS D318）读同一个键。 */
  fadePlayfieldWhenHealthLow: def('fadePlayfieldWhenHealthLow', true, 'screen-local', false, 'gameplay'),

  // --- 游玩 > 通用（05c；官方 `GeneralSettings.cs:33-42`）---
  /** 命中光效开关（官方 `OsuSetting.HitLighting`，默认 true，`OsuConfigManager.cs:146`；设置页「游玩 → 通用」，`GeneralSettings.cs:33-37`，标题 `GraphicsSettingsStrings.HitLighting`「Hit lighting」）。
   *  官方三个读点：osu! 判定光（`DrawableOsuJudgement.cs:75-79`，每次 `ApplyHitAnimations` 读一次）、Argon 圆圈命中闪光（`ArgonMainCirclePiece.cs:214`，命中时读）、catch 接盘的打击发光（`Catcher.cs:223`，每次命中读）；
   *  mania、taiko 不读。不在 `CreateTrackedSettings()` 白名单里，`tracked: false`。 */
  hitLighting: def('hitLighting', true, 'screen-local', false, 'gameplay'),
  /** 游玩内 kiai 星幕喷泉开关（官方 `OsuSetting.StarFountains`，默认 true，`OsuConfigManager.cs:147`；设置页「游玩 → 通用」，`GeneralSettings.cs:38-42`）。
   *  官方全树只有游玩内的 `KiaiGameplayFountains` 读它（`KiaiGameplayFountains.cs:55`），主菜单的侧翼闪光与星幕喷泉不受它门控。不在 `CreateTrackedSettings()` 白名单里，`tracked: false`。 */
  starFountains: def('starFountains', true, 'screen-local', false, 'gameplay'),

  // --- 选歌页（43q 交 32d 接线）：背景模糊 ---
  /** 选歌页背景模糊（官方 `OsuSetting.SongSelectBackgroundBlur`，默认关，`OsuConfigManager.cs:68`；设置页位置：界面 → 选歌，
   *  `SongSelectSettings.cs:54-58`）。开着时选歌页背景固定模糊 20、按住揭示时归 0（`SongSelect.cs:853`），消费者 `src/screens/SongSelect.svelte`
   *  的 `backgroundBlurEnabled`。不在官方 `CreateTrackedSettings()` 白名单里（已核对 `OsuConfigManager.cs:254` 起的列表），`tracked: false`。 */
  songSelectBackgroundBlur: def('songSelectBackgroundBlur', false, 'screen-local', false, 'song-select'),
  /** 本地排行榜「Selected Mods」过滤开关（官方 `OsuSetting.BeatmapDetailModsFilter`，默认关，`OsuConfigManager.cs:46`；开关在选歌页详情区标签那一行，`BeatmapDetailsArea.Header.cs:75-84,109`）。
   *  原先是 `scoreModFilter.ts` 自己的独立 IndexedDB 库（`osu-web-leaderboard-settings`），51 R2 P2-45 起收进设置单例（旧库不迁移）。消费者：`SongSelect.svelte`、`gameplayLeaderboardHistory.ts`。 */
  selectedModsFilter: def('selectedModsFilter', false, 'screen-local', false, 'song-select'),

  // --- 按住确认（16d）---
  /** 按住确认的激活时长，毫秒（官方 `OsuSetting.UIHoldActivationDelay`，`OsuConfigManager.cs:191` `SetDefault(UIHoldActivationDelay, 200.0, 0.0, 500.0, 50.0)`，范围 0–500、步长 50；
   *  设置页位置：界面 → 通用，`GeneralSettings.cs:40-48`）。消费者：游玩屏与结算页的 `quickRetry` / `quickExit` 按住确认（`holdToConfirm.ts` 的 `activationDelayMs` 函数形态，
   *  每次按下现取）。危险档（`ConfirmDialog`）固定 500，不读它（`HoldToConfirmContainer.cs:79-80`）。不在 `CreateTrackedSettings()` 白名单里，`tracked: false`。 */
  uiHoldActivationDelay: def('uiHoldActivationDelay', 200, 'screen-local', false, 'interface', 50),

  // --- 全局模式（301；官方 `OsuGame.cs:420-436` 的 `OsuSetting.Ruleset`，配置里存的是 ShortName）---
  /** 全局模式：工具栏的模式选择器与选歌页的按模式筛选都读它（官方 `Ruleset` bindable，`OsuGame.cs:420-436`）。
   *  读回来的值先过 `readStoredRuleset`（`src/modes/globalRuleset.ts`），不合法的按缺省 osu!。 */
  globalRuleset: def('globalRuleset', 'osu' as RulesetId, 'singleton', false, 'shell'),
  /** #160: the selected arcade mode (Trace, Dash, ...) on top of `globalRuleset`; `null` = an official ruleset is selected.
   *  Read back through `readStoredArcadeMode` (`src/arcade/shell/playModeStore.ts`): unknown or unshipped values read as `null`. */
  globalArcadeMode: def('globalArcadeMode', null as ArcadeModeId | null, 'singleton', false, 'shell'),

  // --- 选歌页（34d 第二阶段，D330）：排序方式、分组方式、星级滑块两端，离开选歌页再回来还在 ---
  /** 选歌页排序方式（官方 `OsuSetting.SongSelectSortingMode`，默认 `SortMode.Title`，`OsuConfigManager.cs:53`；`FilterControl.cs:227` 把排序下拉绑在它上面）。
   *  读回来的值先过 `isSortMode`。「升序 / 降序」开关是本仓自己的（43o 裁定 6），不进设置，仍是页面状态。不在 `CreateTrackedSettings()` 白名单里，`tracked: false`。 */
  songSelectSortMode: def('songSelectSortMode', 'title' as SortMode, 'screen-local', false, 'song-select'),
  /** 选歌页分组方式（官方 `OsuSetting.SongSelectGroupMode`，默认 `GroupMode.None`，`OsuConfigManager.cs:52`；`FilterControl.cs:430` 把分组下拉绑在它上面）。读回来的值先过 `isGroupMode`。 */
  songSelectGroupMode: def('songSelectGroupMode', 'none' as GroupMode, 'screen-local', false, 'song-select'),
  /** 星级滑块下界（官方 `OsuSetting.DisplayStarsMinimum`，默认 0、范围 [0, 10]、步进 0.1，`OsuConfigManager.cs:49`；`FilterControl.cs:224` 绑到滑块下界）。读回来的值先过 `normaliseStarRange`。 */
  songSelectStarMin: def('songSelectStarMin', 0, 'screen-local', false, 'song-select', 0.1),
  /** 星级滑块上界（官方 `OsuSetting.DisplayStarsMaximum`，默认 10.1、范围 [0, 10.1]、步进 0.1，`OsuConfigManager.cs:50`；`FilterControl.cs:225` 绑到滑块上界）。10.1 就是「不限」。 */
  songSelectStarMax: def('songSelectStarMax', 10.1, 'screen-local', false, 'song-select', 0.1),

  // --- 语言与区域（33 段 A；设置页 General → Language 子分区三项，顺序照官方 `LanguageSettings.cs:21-39`；消费者 `src/i18n/index.ts`）---
  // 三个都不在官方 `CreateTrackedSettings()` 白名单里，`tracked: false`。
  /** 界面语言（官方 `FrameworkSetting.Locale`，字符串、默认空串，`FrameworkConfigManager.cs:46`，经 `OsuGameBase.CurrentLanguage` 转成 `Language` 枚举；
   *  不是 `OsuSetting`）。本仓语言集 en / zh / ja / ko（Q29，不做繁体）。**缺省值是按浏览器语言探测的结果**（`detectLanguage`，spec 故事 332）：官方空串 +
   *  `LanguageExtensions.GetLanguageFor` 的「没存过就探测、探测不到就 en」三段回退在这里折成一个缺省值，所以「没存过」与「恢复默认」都落在同一处，首次运行
   *  的语言步骤（41）读到的当前值就是预选项。`bridge: 'singleton'`：驱动全站取词（`src/i18n/index.ts` 的 `currentLanguage()` 现读、订阅），
   *  `<html lang>` 由启动壳层（`main.ts`）跟随。读回来的值先过 `resolveLanguage`（被改坏的值按浏览器语言回退）。 */
  language: def('language', detectLanguage(browserLanguages()), 'singleton', false, 'i18n'),
  /** 优先显示原始语言元数据（官方 `FrameworkSetting.ShowUnicode`，默认 false，`FrameworkConfigManager.cs:45`；设置页 `LanguageSettings.cs:28-31`，
   *  标签 `GeneralSettingsStrings.PreferOriginalMetadataLanguage`）。真：谱面标题 / 艺术家取 `titleUnicode` / `artistUnicode`（为空回落拉丁版）；假：取拉丁版
   *  （官方 `RomanisableString.GetPreferred`，`RomanisableString.cs:46-52`）。全仓显示谱面元数据的地方都经 `src/i18n/index.ts` 的 `metadataText()`。 */
  showUnicode: def('showUnicode', false, 'singleton', false, 'i18n'),
  /** 24 小时制（官方 `OsuSetting.Prefer24HourTime`，`OsuConfigManager.cs:369`；设置页 `LanguageSettings.cs:33-37`，标签 `GeneralSettingsStrings.Prefer24HourTimeDisplay`）。
   *  **缺省值按系统区域推断**：官方 `OsuConfigManager.cs:138` `SetDefault(Prefer24HourTime, !SystemCulture.DateTimeFormat.ShortTimePattern.Contains("tt"))`，
   *  即短时间格式里没有上下午记号 ⇒ 真。Web 端等价：`Intl.DateTimeFormat(undefined, { hour: 'numeric' })` 的 `formatToParts` 没有 `dayPeriod`（`src/i18n/hourCycle.ts`）。
   *  消费者：全仓显示钟点的地方（`formatAbsoluteDateTime`：成绩卡悬停日期、结算页「游玩于」、回放横幅的日期）。 */
  prefer24HourTime: def('prefer24HourTime', inferPrefer24HourTime(), 'singleton', false, 'i18n'),

  // --- 首次运行向导（41；官方 `FirstRunSetupOverlay`）---
  /** 是否在到达主菜单时自动弹出首次运行向导（官方 `OsuSetting.ShowFirstRunSetup`，缺省 true，`OsuConfigManager.cs:170`，枚举在 `:389`）。**只有走完最后一步才置 false**
   *  （`FirstRunSetupOverlay.cs:91-97`）：中途关掉不翻，下次打开仍然弹。设置页「通用 → 快捷操作 → 运行设置向导」重开不看这个键。不在 `CreateTrackedSettings()`
   *  白名单里，`tracked: false`。读写方是壳层（`App.svelte` 经 `src/shell/firstRunSetup.ts`）。 */
  showFirstRunSetup: def('showFirstRunSetup', true, 'screen-local', false, 'shell'),
  /** 118 A-15：工具栏时钟的显示模式（官方 `OsuSetting.ToolbarClockDisplayMode`，缺省 Full，`OsuConfigManager.cs:66`；点时钟循环，`ToolbarClock.cs:148-168`）。
   *  设置页里没有这一项（官方也没有），不在 `CreateTrackedSettings()` 白名单里。读写方 `src/shell/ToolbarClock.svelte`。 */
  toolbarClockDisplayMode: def('toolbarClockDisplayMode', 'full' as ToolbarClockMode, 'singleton', false, 'shell'),
  // --- 谱面列表（#31，本项目自己加的功能，官方没有对应的设置）---
  /** 浏览源：搜索 / 列表用哪个镜像，自动（随机分摊）或锁定 Mino / osu.direct 之一（`src/mirror/policy.ts`）。#122 之前它同时决定下载，键名沿用（老用户存的值照旧当浏览源）。
   *  读写方 `BeatmapListingOverlay.svelte` 与 `src/mirror/appMirror.ts`（漫游的搜索也读它）。
   *  #133 多一个取值 `official`（锁定 osu! 官方搜索，要中转与登录）；老值不变。中转没启用时它按自动处理（`policy.ts` 的 `effectiveBrowseSetting`）。 */
  listingMirror: def('listingMirror', 'auto' as BrowseSetting, 'singleton', false, 'shell'),
  /** #122 下载源：`.osz` 从哪个镜像下，取值同浏览源。缺省 `null` = 没存过：生效值取浏览源的值（`resolveDownloadMirrorSetting`），
   *  在列表里改浏览源之前先把它定下来（`appMirror.ts` 的 `setBrowseMirrorSetting`），之后两项互不影响。读写方同上，漫游的下载也走它。 */
  listingDownloadMirror: def('listingDownloadMirror', null as MirrorSetting | null, 'singleton', false, 'shell'),
  /** 下载默认不带视频（官方 `OsuSetting.PreferNoVideo` 缺省关，`BeatmapCard.cs:40`；本项目缺省开：视频包常有 10–20 MB，存进浏览器配额很贵，所有者 2026-12-01 裁定）。 */
  listingNoVideo: def('listingNoVideo', true, 'singleton', false, 'shell'),
  // --- 谱面漫游（#87，本项目自己加的功能，官方没有对应的设置）---
  /** 漫游的过滤条件：一个对象键（不拆成数值键，数值键要求官方精度）。读回来的值是原样对象，用之前先过 `sanitizeRoamFilters`（`src/roam/types.ts`）。
   *  消费者：`src/roam/`（引擎，PR-A 不接线）。 */
  roamFilters: def('roamFilters', DEFAULT_ROAM_FILTERS as RoamFilters, 'singleton', false, 'roam'),
  /** #87：漫游缓存最多留几集（整数 1–20，缺省 3；超过就按 LRU 淘汰，`src/roam/roamCache.ts`）。读回来先过 `sanitizeRoamCacheLimit`。
   *  官方没有这一项，精度 1 是本仓自定的（整数）。读写方：设置页「维护 → 谱面」、漫游调谐抽屉、`src/roam/appRoamCache.ts`。 */
  roamCacheLimit: def('roamCacheLimit', 3, 'singleton', false, 'roam', 1),
  /** #87 Q10：真人打完的漫游一局，结算页「下一张漫游谱面」也走 2.5 s 倒数后自动开（电台自动在手时结束的一局总会倒数）。缺省关。官方没有这一项。
   *  读写方：漫游调谐抽屉（`RoamTuningDrawer.svelte`）、`App.handleFinish`。 */
  roamAutoNextAfterHuman: def('roamAutoNextAfterHuman', false, 'singleton', false, 'roam'),
  /** #135：漫游台整曲播放中按「开始游玩」，从电台当前位置接续（开局交给电台自动、seek 到接续点；适用条件见 `src/roam/resumeFromRadio.ts`）。缺省开。官方没有这一项。
   *  读写方：漫游调谐抽屉（`RoamTuningDrawer.svelte`）、`App.handleLoaderRelease`。 */
  roamResumeFromRadio: def('roamResumeFromRadio', true, 'singleton', false, 'roam'),
} as const

export type SettingsSchema = typeof SETTINGS_SCHEMA
export type SettingKey = keyof SettingsSchema
export type SettingValue<K extends SettingKey> = SettingsSchema[K]['default']

/** 官方 `CreateTrackedSettings()` 白名单的本仓等价物（已核对源码，排除 Scaling/UIScale）。 */
export const TRACKED_SETTING_KEYS: readonly SettingKey[] = (Object.keys(SETTINGS_SCHEMA) as SettingKey[]).filter(
  (k) => SETTINGS_SCHEMA[k].tracked,
)
