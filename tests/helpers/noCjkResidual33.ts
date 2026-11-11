// 33：「界面无中文残留」的 e2e helper（段 A 交付，段 B–E 各自用它验收本区界面）。
//
// 用法：
//   await switchLanguage(page, 'en')                              // 走设置抽屉里的语言下拉（真实入口）；游玩中抽屉打不开的屏，改用 `test.use({ locale: 'en-US' })`（缺省语言按 navigator.languages 探测）
//   await expectNoCjkResidual(page, { metadata: ['日本語の曲'] })  // 读整页可见文字，去掉谱面元数据后不得含 CJK
//   await expectNoCjkResidual(page, { root: page.getByTestId('x') }) // 只查某一块
//
// 「可见文字」= 渲染出来的元素的直属文字节点（`display:none` / `visibility:hidden` / `hidden` 的不算）+ 渲染出来的元素的 `placeholder` / `aria-label` / `title` / `alt`
// （悬停提示与读屏文字同样是玩家看得到或听得到的界面文案）。读不到的：PixiJS 画布里的文字、CSS 伪元素 `content`。
//
// 两样东西不算残留，helper 自己去掉：
//   1. 谱面元数据（标题 / 艺术家 / 作者 / 难度名 / 标签是玩家的数据，不是界面文案）——调用方把谱面里的 CJK 元数据按原文传进 `metadata`；
//   2. 语言下拉里各语言的本语名称（简体中文 / 日本語 / 한국어，官方 `Language` 枚举的描述同样是本语名，`Language.cs`）——它们按设计就是 CJK。
//
// 判据：平假名 / 片假名、汉字（含扩展 A 与兼容区）、谚文、全角标点与全角字符。这些字符在英文界面里一个都不该出现；英文原文用的省略号 `…`、中点 `·`、破折号 `—` 不在其中。

import { expect, type Locator, type Page } from '@playwright/test'
import { dropdownValue, selectOption } from './dropdown'

/** 本区界面不该出现的字符。范围：平假名 + 片假名（U+3040–30FF）、汉字扩展 A（U+3400–4DBF）、汉字（U+4E00–9FFF）、汉字兼容（U+F900–FAFF）、谚文音节（U+AC00–D7AF）、
 *  谚文字母（U+1100–11FF、U+3130–318F）、CJK 标点（U+3000–303F）、全角形式（U+FF00–FFEF）。 */
export const CJK_RESIDUAL_RANGES: ReadonlyArray<readonly [number, number]> = [[0x3000, 0x30ff], [0x3130, 0x318f], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0x1100, 0x11ff], [0xac00, 0xd7af], [0xf900, 0xfaff], [0xff00, 0xffef]]

/** 语言下拉里各语言的本语名称（不算残留）。 */
const LANGUAGE_NATIVE_NAMES = ['简体中文', '日本語', '한국어'] as const

/** 页面（或 `root` 下）的可见文字：渲染元素的直属文字节点 + placeholder / aria-label / title / alt，一行一条。`exclude` 是 CSS 选择器，命中的元素连同后代都不读。 */
export async function readVisibleText(page: Page, root?: Locator, exclude?: string): Promise<string> {
  const target = root ?? page.locator('body')
  return target.evaluate((el, excludeSelector) => {
    const parts: string[] = []
    const visit = (node: Element): void => {
      if (excludeSelector && node.matches(excludeSelector)) return
      const style = getComputedStyle(node)
      const rendered = (node.getClientRects().length > 0 || style.display === 'contents') && style.visibility !== 'hidden'
      if (rendered) {
        for (const attr of ['placeholder', 'aria-label', 'title', 'alt']) {
          const value = node.getAttribute(attr)
          if (value) parts.push(value)
        }
        for (const child of Array.from(node.childNodes)) {
          if (child.nodeType === Node.TEXT_NODE) {
            const text = (child.textContent ?? '').trim()
            if (text) parts.push(text)
          }
        }
      }
      for (const child of Array.from(node.children)) visit(child)
    }
    visit(el)
    return parts.join('\n')
  }, exclude)
}

/** 去掉不算残留的文字后，剩下的 CJK 字符所在的行（空数组 = 没有残留）。 */
export function cjkResidualLines(text: string, metadata: readonly string[] = []): string[] {
  let stripped = text
  for (const name of [...metadata, ...LANGUAGE_NATIVE_NAMES]) {
    if (name) stripped = stripped.split(name).join('')
  }
  return stripped.split('\n').filter((line) => Array.from(line).some((ch) => isCjkChar(ch.codePointAt(0)!)))
}

/** 这个码点在 `CJK_RESIDUAL_RANGES` 里。 */
export function isCjkChar(codePoint: number): boolean {
  return CJK_RESIDUAL_RANGES.some(([lo, hi]) => codePoint >= lo && codePoint <= hi)
}

export interface NoCjkResidualOptions {
  /** 谱面里的 CJK 元数据原文（标题、艺术家等）：从可见文字里去掉再查。 */
  readonly metadata?: readonly string[]
  /** 只查这一块；缺省查整页。 */
  readonly root?: Locator
  /** CSS 选择器：命中的元素连同后代不读。只用来排除**别的段负责迁移的共用组件**（写明是谁的、哪一段迁完就删），不拿来藏本区的残留。 */
  readonly exclude?: string
}

/** 读可见文字、去掉谱面元数据与语言本语名，断言不含 CJK。失败信息列出残留的行。 */
export async function expectNoCjkResidual(page: Page, options: NoCjkResidualOptions = {}): Promise<void> {
  const text = await readVisibleText(page, options.root, options.exclude)
  expect(cjkResidualLines(text, options.metadata), '界面里还有未迁移的 CJK 文字').toEqual([])
}

/** 走设置抽屉的语言下拉切语言（打开抽屉 → 选 → 收起）。设置页在游玩中打不开；那种屏改用 `test.use({ locale })` 决定初始语言。 */
export async function switchLanguage(page: Page, language: 'en' | 'zh' | 'ja' | 'ko'): Promise<void> {
  const toolbarSettings = page.getByTestId('toolbar-settings')
  const alreadyOpen = (await toolbarSettings.getAttribute('aria-expanded')) === 'true'
  if (!alreadyOpen) await toolbarSettings.click()
  const trigger = page.getByTestId('settings-language-select')
  await expect(trigger).toBeVisible()
  if ((await dropdownValue(trigger)) !== language) await selectOption(trigger, language)
  await expect(trigger).toHaveAttribute('data-value', language)
  if (!alreadyOpen) await toolbarSettings.click()
}
