// 33 段 A：设置页 General → Language 子分区的文案（官方 `osu.Game/Localisation/GeneralSettingsStrings.cs:13-30`，英文原文逐字照抄，MIT）。
// 子分区三项的顺序与控件：`osu.Game/Overlays/Settings/Sections/General/LanguageSettings.cs:21-39`（语言下拉 → 优先原始语言元数据 → 24 小时制）。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/generalSettings.ts'
import ko from '../locales/ko/generalSettings.ts'
import zh from '../locales/zh/generalSettings.ts'

export const GeneralSettingsStrings = {
  /** 小节标题（`GeneralSettingsStrings.LanguageHeader`）。 */
  languageHeader: msg('settings.general.language_header', 'Language'),
  /** 语言下拉的标签（`LanguageDropdown`）。 */
  languageDropdown: msg('settings.general.language_dropdown', 'Language'),
  /** 复选框（`PreferOriginalMetadataLanguage`，绑 `showUnicode`）。 */
  preferOriginalMetadataLanguage: msg('settings.general.prefer_original', 'Prefer metadata in original language'),
  /** 复选框（`Prefer24HourTimeDisplay`，绑 `prefer24HourTime`）。 */
  prefer24HourTimeDisplay: msg('settings.general.prefer_24_hour_time_display', 'Prefer 24-hour time display'),
}

registerTranslations({ zh, ja, ko })
