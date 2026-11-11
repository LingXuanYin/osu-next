// 33 段 A：多语言的运行期入口——全仓取词、取元数据显示文字、取 24 小时制偏好都走这里。
//
// 三个设置（`SETTINGS_SCHEMA.language` / `showUnicode` / `prefer24HourTime`）都是设置单例里的键，本模块不另存第二份状态：
// 每次调用现读单例。Svelte 里读它们的模板 / `$derived` / `$effect` 用 `createSubscriber` 订到对应设置的变更上，
// 所以切换设置后界面即时更新；在单测（Node）里 `createSubscriber` 是空操作，调用就是普通函数。
// 取词规则、目录约定见 `./core.ts` 的头注释。

import { createSubscriber } from 'svelte/reactivity'
import { getSetting, subscribeSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { translate, type Message, type ParamArgs } from './core.ts'
import { browserLanguages, htmlLangOf, resolveLanguage, type Language } from './languages.ts'
import { pickRomanisable } from './romanisable.ts'

const trackLanguage = createSubscriber((update) => subscribeSetting(SETTINGS_SCHEMA.language, update))
const trackShowUnicode = createSubscriber((update) => subscribeSetting(SETTINGS_SCHEMA.showUnicode, update))
const trackPrefer24HourTime = createSubscriber((update) => subscribeSetting(SETTINGS_SCHEMA.prefer24HourTime, update))

/** 当前界面语言：设置里存的值有效就用它，否则按浏览器语言（`resolveLanguage` 的回退链）。 */
export function currentLanguage(): Language {
  trackLanguage()
  return resolveLanguage(getSetting(SETTINGS_SCHEMA.language), browserLanguages())
}

/** 取词：当前语言的译文，缺译回退英文原文。有 `{name}` 占位符的条目必须传参数（类型由英文原文推出）。 */
export function t<S extends string>(message: Message<S>, ...args: ParamArgs<S>): string {
  return translate(currentLanguage(), message, ...args)
}

/** 「优先显示原始语言元数据」开关（官方 `FrameworkSetting.ShowUnicode`）。 */
export function preferOriginalMetadata(): boolean {
  trackShowUnicode()
  return getSetting(SETTINGS_SCHEMA.showUnicode)
}

/** 谱面元数据的显示文字：全仓每一处显示标题 / 艺术家的地方都经它（官方 `RomanisableString`）。`original` 是 `TitleUnicode` / `ArtistUnicode`。 */
export function metadataText(romanised: string, original: string | undefined): string {
  return pickRomanisable(romanised, original, preferOriginalMetadata())
}

/** 「24 小时制」开关（官方 `OsuSetting.Prefer24HourTime`）。 */
export function prefer24HourTime(): boolean {
  trackPrefer24HourTime()
  return getSetting(SETTINGS_SCHEMA.prefer24HourTime)
}

/** 让 `<html lang>` 跟着当前语言：立即写一次，之后每次语言设置变更再写。返回解除函数。启动壳层（`main.ts`）在挂载前调用一次。 */
export function bindDocumentLanguage(root: { lang: string }): () => void {
  const apply = (): void => {
    root.lang = htmlLangOf(resolveLanguage(getSetting(SETTINGS_SCHEMA.language), browserLanguages()))
  }
  apply()
  return subscribeSetting(SETTINGS_SCHEMA.language, apply)
}
