// 33 段 D：游玩前过渡屏（`src/screens/loader/`）的文案——提示卡、右栏三组设置的标题与折叠钮、静音通知、加载指示、元数据标签。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/PlayerLoaderStrings.cs` / `PlayerSettingsOverlayStrings.cs` / `NotificationsStrings.cs`（出处写在条目上），没有的自写；`zh` 逐字等于迁移前界面上的中文。
// 右栏里各条设置的标签（背景压暗、谱面打击音等）与设置页是同一份文案，在 `settings/settingsSearch.ts`，不在这里。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/loader.ts'
import ko from '../locales/ko/loader.ts'
import zh from '../locales/zh/loader.ts'

export const LoaderStrings = {
  // ---- 提示卡（官方 `PlayerLoaderStrings.EpilepsyWarningTitle` / `EpilepsyWarningContent`）----
  epilepsyTitle: msg('loader.card.epilepsy_title', 'This beatmap contains scenes with rapidly flashing colours'),
  epilepsyBody: msg('loader.card.epilepsy_body', 'Please take caution if you are affected by epilepsy.'),

  // ---- 右栏三组设置的标题（官方 `PlayerSettingsOverlayStrings.VisualSettingsTitle` / `AudioSettingsTitle` / `InputSettingsTitle`）----
  visualSettings: msg('loader.settings.visual', 'Visual Settings'),
  audioSettings: msg('loader.settings.audio', 'Audio Settings'),
  inputSettings: msg('loader.settings.input', 'Input Settings'),
  /** 官方 `InputSettings.cs:24-28` 的「禁用鼠标按键」条目。 */
  mouseButtonsDisabled: msg('loader.settings.mouse_buttons_disabled', 'Disable mouse buttons during gameplay'),
  /** 官方 latest `PlayerSettings/AudioSettings.cs:38`（`SkinSettingsStrings.HitsoundVolume`）；与设置页的「Hitsound」不是同一个字串，所以不借用设置页的标签。 */
  hitsoundVolume: msg('loader.settings.hitsound_volume', 'Hitsound volume'),
  groupCollapse: msg('loader.settings.group_collapse', 'Collapse {title}'),
  groupExpand: msg('loader.settings.group_expand', 'Expand {title}'),

  // ---- 静音通知（官方 `NotificationsStrings.GameVolumeTooLow`）----
  muteWarning: msg('loader.mute_warning', 'Your game volume is too low to hear anything! Click here to restore it.'),

  // ---- 过渡屏本体 ----
  loadingBeatmap: msg('loader.loading_beatmap', 'Loading beatmap'),
  /** 官方 `PlayerLoaderStrings.LoadingPaused`。 */
  loadingPaused: msg('loader.loading_paused', 'Loading paused…'),
  source: msg('loader.metadata.source', 'Source'),
  mapper: msg('loader.metadata.mapper', 'Mapper'),
}

registerTranslations({ zh, ja, ko })
