// 43l（DEBTS D104）：选歌页搜索框常驻焦点 spec 的共用辅助。夹具照 43f 的写法（三份 `.osz`，标题 `43l focus 01..03`）。
import { expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './menu05b'

function fixture(setId: number, title: string) {
  const osu = buildMenuTestOsu({ setId, version: '43l-focus', title, previewTimeMs: 300, lastObjectTimeMs: 3000 })
  return { name: `43l-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(1)) }
}

export const FIXTURE_FILES = [fixture(874701, '43l focus 01'), fixture(874702, '43l focus 02'), fixture(874703, '43l focus 03')]

/** 进选歌页并导入三份谱面（有曲库时控件才是可用态）。返回时三个集合面板都在、控件可用。 */
export async function songSelectWithLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(FIXTURE_FILES)
  // 43o（C1）：三份都是单难度谱面；默认结构下只有展开的集合有难度面板，库里有几份按集合面板 `beatmap-set` 数。
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 60_000 })
}

/** 当前焦点元素：优先 `data-testid`，没有就用标签名；没有焦点元素（`body`）时返回 `BODY`。 */
export function activeTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const a = document.activeElement
    return a ? a.getAttribute('data-testid') || a.id || a.tagName : null
  })
}

/** 清空搜索框。**不能对已经是空的框调 `fill('')`**：Playwright 对空串会发一次真的 Delete 键，而空框里的无修饰 Delete 在选歌页上是
 *  「开删除确认框」（leader 裁定 2026-10-16 Q2：光标折叠且在末尾，含空框），确认框一开，后面的焦点 / 打字断言全部跑偏。 */
export async function clearSearch(page: Page): Promise<void> {
  const input = page.getByTestId('search-input')
  if ((await input.inputValue()) === '') return
  await input.fill('')
}

export async function blurToBody(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  expect(await activeTestId(page)).toBe('BODY')
}

/** 搜索框的焦点环（`.ss-search::before` 的 outline）：画着 ⇒ true。环画在形状层上，原生环对 input 关掉了。 */
export function searchRingVisible(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const wrap = document.querySelector('.ss-search')
    if (!wrap) throw new Error('没有 .ss-search')
    const style = getComputedStyle(wrap, '::before')
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
  })
}

/** Mods 搜索框的焦点环（`.ss-mod-search-box::before` 的 outline）：画着 ⇒ true。 */
export function modSearchRingVisible(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const wrap = document.querySelector('.ss-mod-search-box')
    if (!wrap) throw new Error('没有 .ss-mod-search-box')
    const style = getComputedStyle(wrap, '::before')
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
  })
}

/** 在选歌页根节点里挂一个一次性的元素（用例收尾不必清理：每条用例是独立的页面）。 */
export async function mountTemp(page: Page, tag: 'input' | 'textarea' | 'contenteditable' | 'p', id: string, text = ''): Promise<void> {
  await page.evaluate(
    ([tagName, elementId, content]) => {
      const root = document.querySelector('[data-testid="song-select"]')!
      const el = document.createElement(tagName === 'contenteditable' ? 'div' : tagName)
      el.id = elementId
      if (tagName === 'contenteditable') el.setAttribute('contenteditable', 'true')
      if (tagName === 'input') (el as HTMLInputElement).type = 'text'
      if (tagName === 'p') {
        el.textContent = content
        el.style.cssText = 'position:fixed;left:40px;top:300px;width:600px;margin:0;padding:8px;background:#222;color:#fff;z-index:50;user-select:text'
      } else {
        el.style.cssText = 'position:fixed;left:40px;top:300px;width:300px;height:30px;background:#fff;color:#000;z-index:50'
      }
      root.appendChild(el)
    },
    [tag, id, text] as const,
  )
}
