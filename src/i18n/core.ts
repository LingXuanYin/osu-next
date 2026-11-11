// 33 段 A：文案承载的核心。纯 TS，不碰设置单例、不碰 DOM、不依赖 Svelte，所以任何带单测的模块都能 import。
// 响应式取词（当前语言取自设置单例、随语言切换重渲）在 `./index.ts` 的 `t()`。
//
// ── 形状（Q29，`decision-sheet.md:271`，照官方 `*Strings.cs`）──────────────────────────────────────────
// 官方：`public static LocalisableString LanguageHeader => new TranslatableString(getKey(@"language_header"), @"Language");`
// 每条 = 完整 key + 英文原文 + 插值参数；译文在 osu-resources 的 resx 里按 key 查，缺译回落英文原文。
// 本仓的等价物：
//   · `msg(key, en)`：一条文案。`en` 里的 `{name}` 是插值占位符，参数名与类型由英文原文推出（`t(X, { name })`，缺了、多了都是类型错误）。
//   · 译文表：`Record<完整 key, 译文>`，`zh` / `ja` / `ko` 各一张；缺某条时 `translate` 返回英文原文（spec 故事 329），不出 key、不报错。
//
// ── 目录约定（每个区域各自一组文件，段 B–E 互不改同一文件）──────────────────────────────────────────
//   src/i18n/strings/<area>.ts          英文原文：`export const XxxStrings = { someName: msg('area.module.some_name', 'English text'), … }`，
//                                       文件末尾 `registerTranslations({ zh, ja, ko })` 把本区的三张译文表登记进来（样板：`strings/shell.ts`）。
//   src/i18n/locales/{zh,ja,ko}/<area>.ts   `export default { 'area.module.some_name': '译文', … } satisfies TranslationTable`。
//   key 格式：小写点分，`<区域>.<模块>.<snake_case 名>`，全仓唯一（`msg` 撞了不同英文会抛错）；英文原文凡官方有同名界面元素，照
//   `osu.Game/Localisation/*Strings.cs` 的英文值（MIT），官方没有的自写。`zh` 译文就是迁移前界面上的中文，逐字节不变。
//   使用：`import { t } from '…/i18n/index.ts'`，`t(XxxStrings.someName)` / `t(XxxStrings.imported, { count })`。
//   模块顶层的常量数组里别直接放 `t(...)` 的结果（只在加载时求值一次，不随语言切换）：放 `Message`，渲染时再 `t()`；或写成函数 / getter。
//
// ── 段 B–E 迁移时还要用到的出口 ─────────────────────────────────────────────────────────────────────
//   · 谱面标题 / 艺术家一律 `metadataText(罗马化, 原文)`（`./index.ts`），不要自己挑字段；显示钟点一律把 `prefer24HourTime()` 传给格式化函数。
//   · 搜索表 / 选项表这类「模块顶层的数据」里的文字用 getter（样板：`settings/settingsSearch.ts` 的 `get label() { return t(...) }`）。
//   · 硬编码扫描名单：`src/i18n/unmigrated/<段>.txt`，迁完一个文件就删它的行；`hardcodedStrings.test.mts` 两头都查，关票时名单必须为空。
//     需要在代码里放 CJK 字符且不是文案时写 `\uXXXX` 转义；到不了界面的文案（内部异常、console）改成英文，不进本目录。
//   · 单测里界面语言钉在 zh-CN（`unitTestLocale.mts`，由 `npm run test:unit` 预载）；测别的语言的用例自己 `setSetting(SETTINGS_SCHEMA.language, …)` 并在 `finally` 里 `resetSettingsStoreForTest()`。
//   · e2e：`tests/helpers/noCjkResidual33.ts` 的 `switchLanguage` + `expectNoCjkResidual`（读页面可见文字，去掉谱面元数据后不得含 CJK）；样板见 `tests/33a-i18n.spec.ts` 的 A4。
//
// 译文一致性（`strings.consistency.test.mts` 逐区检查）：译文表里的每个 key 都对应一条已登记的文案；译文的占位符集合与英文一致；
// `zh` 必须齐全（它是迁移前界面的原样，缺一条就是 zh 界面上冒出英文）。

import type { Language } from './languages.ts'

type ParamNames<S extends string> = S extends `${string}{${infer N}}${infer Rest}` ? N | ParamNames<Rest> : never

/** 一条文案的参数对象：占位符名 → 字符串或数字。没有占位符的条目没有这个参数。 */
export type MessageParams<S extends string> = { readonly [K in ParamNames<S>]: string | number }

export type ParamArgs<S extends string> = [ParamNames<S>] extends [never] ? [] : [params: MessageParams<S>]

export interface Message<S extends string = string> {
  /** 完整 key，全仓唯一。 */
  readonly key: string
  /** 英文原文；`{name}` 是插值占位符。 */
  readonly en: S
}

export type TranslationTable = Readonly<Record<string, string>>

export type TranslatedLanguage = Exclude<Language, 'en'>

const messages = new Map<string, Message>()
const tables: Record<TranslatedLanguage, Map<string, string>> = { zh: new Map(), ja: new Map(), ko: new Map() }

/** 定义一条文案。同一个 key 再定义一次英文相同是正常的（热更新重新求值）；英文不同说明两个区域撞了 key，抛错。 */
export function msg<const S extends string>(key: string, en: S): Message<S> {
  const existing = messages.get(key)
  if (existing !== undefined && existing.en !== en) {
    throw new Error(`i18n key collision: "${key}" is already defined with different English text`)
  }
  const message: Message<S> = { key, en }
  messages.set(key, message)
  return message
}

/** 登记一个区域的译文表（区域的 `strings/<area>.ts` 末尾调用）。同一个 key 再登记以后一次为准。 */
export function registerTranslations(byLanguage: Partial<Record<TranslatedLanguage, TranslationTable>>): void {
  for (const language of Object.keys(byLanguage) as TranslatedLanguage[]) {
    const table = byLanguage[language]
    if (table === undefined) continue
    for (const [key, text] of Object.entries(table)) tables[language].set(key, text)
  }
}

function interpolate(template: string, params: Readonly<Record<string, string | number>> | undefined): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

/** 取某一语言下的文案；缺译（含英文本身）返回英文原文。纯函数：当前语言由调用方给（`./index.ts` 的 `t` 读设置单例）。 */
export function translate<S extends string>(language: Language, message: Message<S>, ...args: ParamArgs<S>): string {
  const template = language === 'en' ? message.en : (tables[language].get(message.key) ?? message.en)
  return interpolate(template, args[0] as Readonly<Record<string, string | number>> | undefined)
}

/** 自省：全部已登记的文案（key → 条目）。只给一致性检查与测试用。 */
export function registeredMessages(): ReadonlyMap<string, Message> {
  return messages
}

/** 自省：某一语言已登记的译文表（key → 译文）。 */
export function registeredTranslations(language: TranslatedLanguage): ReadonlyMap<string, string> {
  return tables[language]
}
