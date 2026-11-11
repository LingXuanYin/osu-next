// 33 段 A：界面语言集与「浏览器语言 → 界面语言」的映射。纯函数，不碰 DOM、不碰设置单例。
//
// 出处：决策地图 Q29 裁定（`decision-sheet.md:271`）——语言集限定 en / zh（简体）/ ja / ko，不做繁体；
// 官方 `osu.Game/Localisation/Language.cs` 的 `en` / `ja` / `ko` / `zh` 四个成员（`zh_hant` 不做）。
// 回退链镜像官方 `LanguageExtensions.GetLanguageFor`（`osu.Game/Extensions/LanguageExtensions.cs:55-71`）三段式：
// 已存的值 → 系统探测 → 硬编码 `en`。这里的第二段用 `navigator.languages`。

export const LANGUAGES = ['en', 'zh', 'ja', 'ko'] as const

export type Language = (typeof LANGUAGES)[number]

/** 下拉里每种语言显示的名字：官方 `Language.cs` 的 `[Description]` 用各自的母语写法，这里同样（不随界面语言变）。 */
const NATIVE_NAMES: Readonly<Record<Language, string>> = {
  en: 'English',
  zh: '简体中文',
  ja: '日本語',
  ko: '한국어',
}

/** `<html lang>` 的取值。`zh` 写成 `zh-CN`：只有简体，且 CSS 的 `:lang()`、浏览器的字形选择都认这个写法。 */
const HTML_LANG: Readonly<Record<Language, string>> = {
  en: 'en',
  zh: 'zh-CN',
  ja: 'ja',
  ko: 'ko',
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value)
}

export function languageNativeName(language: Language): string {
  return NATIVE_NAMES[language]
}

export function htmlLangOf(language: Language): string {
  return HTML_LANG[language]
}

/**
 * 把一条语言标签（`zh-TW`、`ja_JP`、`en`）映射到四种界面语言之一；不在其中返回 `null`。
 * 只看主语言子标签：`zh-*` 一律是 `zh`（Q29：不做繁体，繁体用户落到简体）。
 */
function languageOfTag(tag: unknown): Language | null {
  if (typeof tag !== 'string') return null
  const primary = tag.trim().toLowerCase().split(/[-_]/, 1)[0]
  return isLanguage(primary) ? primary : null
}

/**
 * 没有存过语言时的初值（spec 故事 332）：按 `navigator.languages` 的顺序依次映射，第一个落在四种之内的取它，都不在就 `en`。
 * 首次运行的语言选择步骤（41 号票）与设置页语言下拉的缺省值是同一个出处，就是这个函数。
 */
export function detectLanguage(languages: readonly string[]): Language {
  for (const tag of languages) {
    const language = languageOfTag(tag)
    if (language !== null) return language
  }
  return 'en'
}

/** 回退链：存的值有效就用它（官方「已存 locale」），否则按浏览器语言探测，最后落到 `en`。 */
export function resolveLanguage(stored: unknown, languages: readonly string[]): Language {
  return isLanguage(stored) ? stored : detectLanguage(languages)
}

/** 当前运行环境的浏览器语言列表；没有 `navigator`（单测的 Node 旧版本）时为空。 */
export function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return []
  return navigator.languages?.length ? navigator.languages : navigator.language ? [navigator.language] : []
}
