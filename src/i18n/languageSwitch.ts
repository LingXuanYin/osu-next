// #76 第 1 项：切到韩文（以及启动时语言已是韩文）之前，先把谚文字面载进来。
//
// 为什么：`app.css` 里的字体声明是 `font-display: block`（文字宽度参与版面，选歌页楔形、跑马灯、HUD 都按字宽算位置，
// 不能先用回落字体排版、字体到了再换）。代价是字体没到时文字不可见。谚文字体切成 86 片，按 unicode-range 在「第一次用到那个字」时才下载；
// 语言一变，`<html lang>` 与全部文案在同一帧换成谚文，这时一片都没下，界面空白 0.5–1 s。
// 做法：语言设置的写入排在字体载入之后。`document.fonts.load(字体, 文字)` 只下载覆盖这些字的切片，已在缓存里的立即完成。
//
// 样本用韩文译文表（`registeredTranslations('ko')`）里出现过的全部字符：整条字体族一起载（拉丁、简中、韩文），
// 因为韩文句子里的省略号、全角标点之类可能落在别的切片里，同样会空白。
// 范围只到韩文：issue 只报了韩文；简中 / 日文的切换是否也有同类空白，另记在 PR 里。
// 谱面元数据里的韩文（不在译文表里）不在这里管：它们走原来的按需下载。

import { canvasFontFamily } from '../design/canvasText.ts'
import { getSetting, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { registeredTranslations } from './core.ts'
import { resolveLanguage, browserLanguages, type Language } from './languages.ts'

/** 字体载入的两个外部依赖，单测注入。 */
export interface FontLoadDeps {
  /** CSS `font-family` 列表（取自 `--font-family-base`）。 */
  readonly family: () => string
  /** 对应 `document.fonts.load`。 */
  readonly load: (font: string, text: string) => Promise<unknown>
}

const browserDeps: FontLoadDeps = {
  family: canvasFontFamily,
  load: (font, text) => document.fonts.load(font, text),
}

/** 译文里的占位符 `{name}`：名字不是文案。 */
const PLACEHOLDER = /\{\w+\}/g

/** 一批译文里出现过的全部字符，去重。 */
export function collectFontSample(texts: Iterable<string>): string {
  const seen = new Set<string>()
  for (const text of texts) for (const ch of text.replace(PLACEHOLDER, '')) seen.add(ch)
  return [...seen].join('')
}

/** 要在语言生效之前载好字体的语言。 */
function needsFontPreload(language: Language): boolean {
  return language === 'ko'
}

/** 载入该语言界面文案要用的字面。失败时带上下文记一条，不抛：没有字体的界面仍可用（沿字族回落），不该因此卡住切换或启动。 */
export async function loadLanguageFonts(language: Language, deps: FontLoadDeps = browserDeps): Promise<void> {
  if (!needsFontPreload(language)) return
  const sample = collectFontSample(registeredTranslations('ko').values())
  try {
    await deps.load(`400 16px ${deps.family()}`, sample)
  } catch (err) {
    console.error(`Failed to load the Hangul font faces before switching to "${language}"; the text may stay blank until they download:`, err)
  }
}

/** 等字体的上限：字体请求卡死时界面不能一直不出来（启动：带着回落字体挂载；手动切换：照样切过去，字体随后到）。 */
const FONT_WAIT_MS = 5000

/**
 * 载字体，最多等 `maxWaitMs`：正常情况下字体一到就返回（不靠计时器，计时器被假时钟冻住的 spec 照样走得通），上限只是兜底。
 * 启动与手动切换共用这一条。
 */
async function loadLanguageFontsWithin(language: Language, deps: FontLoadDeps, maxWaitMs: number, what: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const giveUp = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`Hangul font faces were not ready after ${maxWaitMs} ms; ${what} with fallback fonts.`)
      resolve()
    }, maxWaitMs)
  })
  try {
    await Promise.race([loadLanguageFonts(language, deps), giveUp])
  } finally {
    clearTimeout(timer)
  }
}

let latestSwitch = 0

/**
 * 切换界面语言：先载字体（最多等 5 s），再写设置（写了，`<html lang>` 与全部文案才一起变）。
 * 连续切换以最后一次为准：先点的韩文迟到时不能盖掉后点的语言。
 */
export async function switchLanguage(language: Language, deps: FontLoadDeps = browserDeps, maxWaitMs: number = FONT_WAIT_MS): Promise<void> {
  const ticket = ++latestSwitch
  await loadLanguageFontsWithin(language, deps, maxWaitMs, 'switching')
  if (ticket !== latestSwitch) return
  setSetting(SETTINGS_SCHEMA.language, language)
}

/** 不经 `switchLanguage` 直接写语言设置的入口（设置页「撤销」）在写之前调它：还在等字体的切换作废，晚到的韩文不会盖掉这次写入。 */
export function cancelPendingLanguageSwitch(): void {
  latestSwitch++
}

/**
 * 启动：语言已是韩文（存的值，或按浏览器语言探测出来的）就在挂载之前等谚文字面，免得第一屏是空白文字。
 * 上限是兜底；正常情况下字体一到就返回（不靠计时器，计时器被假时钟冻住的 spec 照样走得通）。
 */
export async function preloadCurrentLanguageFonts(deps: FontLoadDeps = browserDeps, maxWaitMs: number = FONT_WAIT_MS): Promise<void> {
  const language = resolveLanguage(getSetting(SETTINGS_SCHEMA.language), browserLanguages())
  if (!needsFontPreload(language)) return
  await loadLanguageFontsWithin(language, deps, maxWaitMs, 'mounting')
}
