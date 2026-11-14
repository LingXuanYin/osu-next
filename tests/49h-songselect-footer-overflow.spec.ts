// 49h：选歌页页脚。
//   (1) Mods 摘要条放不下 mod 缩写文字时，照官方在 65% 容器上叠一层「N MODS」计数（`FooterButtonMods.cs:264-275`、`:277-341`），文字不出省略号，悬停计数层出提示（`:343-388`）；
//   (2) Mods 浮层打开后，页脚的排名信息与谱面属性显示整体在视口内、右缘距视口右缘 20 单位（`ModSelectFooterContent.cs:67-91`），折叠态悬停展开时同样（`BeatmapAttributesDisplay.cs:179-181`）。
//
// 33 段 B 报的「CS / AR / OD / HP 落在 x≈1013–1156」量的是折叠态下被 `overflow: hidden` 裁掉的那四个子项（折叠时右半宽 0，子项仍按布局排在盒子右缘之外），
// 不是用户看得见的东西；这里的判据分两层：外层盒子（排名信息、谱面属性显示）的右缘，以及展开之后每个属性子项的右缘。折叠态下的子项不量。
// 判据都是渲染后读出来的，不手算「应该多宽」：摘要条的溢出用 Range 量文字自然宽度、与盒子内宽比较，和产品是两条独立的读法（产品读自己的盒子，这里读 DOM 与计算样式）。
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { openRankingWithScores } from './helpers/songSelect43r'

type Lang = 'zh' | 'en' | 'ja' | 'ko'
const LOCALES: Record<Lang, string> = { zh: 'zh-CN', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR' }
/** osu! 里互不排斥、都有芯片的五个 mod，依次选上，文字一路变长。 */
const MODS = ['nf', 'hd', 'dt', 'fl', 'so'] as const

async function readU(page: Page): Promise<number> {
  return page.getByTestId('song-select').evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
}

async function enterSongSelect(page: Page): Promise<void> {
  await openRankingWithScores(page, [])
  await expect(page.getByTestId('footer-mods')).toBeEnabled({ timeout: 20_000 })
}

/** 摘要条的读数：文字自然宽度（Range，不受裁剪）、盒子内宽、计数层的显隐与文字、省略号相关的计算样式。 */
interface SummaryReading {
  text: string
  natural: number
  inner: number
  countText: string
  countOpacity: number
  countClass: boolean
  textOverflowBox: string
  textOverflowText: string
  /** 文字是否真的被盒子裁了（自然宽度 > 内宽）。 */
  clipped: boolean
}

function readSummary(page: Page): Promise<SummaryReading> {
  return page.evaluate(() => {
    const q = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
    const text = q('footer-mods-summary-mods')
    const box = text.parentElement!
    const count = q('footer-mods-count')
    const range = document.createRange()
    range.selectNodeContents(text)
    const natural = range.getBoundingClientRect().width
    const boxStyle = getComputedStyle(box)
    const inner = box.clientWidth - Number.parseFloat(boxStyle.paddingLeft) - Number.parseFloat(boxStyle.paddingRight)
    return {
      text: text.textContent ?? '',
      natural,
      inner,
      countText: (count.textContent ?? '').trim(),
      countOpacity: Number.parseFloat(getComputedStyle(count).opacity),
      countClass: count.classList.contains('is-shown'),
      textOverflowBox: boxStyle.textOverflow,
      textOverflowText: getComputedStyle(text).textOverflow,
      clipped: natural > inner + 0.5,
    }
  })
}

/** 等计数层的 300 ms 淡入 / 淡出走完（没有运行中的 CSS 过渡）再读。 */
async function settledSummary(page: Page): Promise<SummaryReading> {
  await page.waitForFunction(() => {
    const count = document.querySelector('[data-testid="footer-mods-count"]')
    return count !== null && count.getAnimations().length === 0
  })
  return readSummary(page)
}

async function selectMods(page: Page, upTo: number): Promise<void> {
  await openSongSelectMods(page)
  for (const acronym of MODS.slice(0, upTo)) {
    const chip = page.getByTestId(`mod-chip-${acronym}`)
    if (!/active/.test((await chip.getAttribute('class')) ?? '')) await chip.click()
  }
  await closeSongSelectMods(page)
}

for (const lang of Object.keys(LOCALES) as Lang[]) {
  test.describe(`49h 计数层 ${lang}`, () => {
    test.use({ locale: LOCALES[lang], viewport: { width: 1024, height: 768 } })

    test(`摘要条放不下时叠计数层「N MODS」，放得下不显示，文字不出省略号（${lang}）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await enterSongSelect(page)
      const seen: string[] = []

      // 只选 1 个：放得下，计数层不可见。
      await selectMods(page, 1)
      let r = await settledSummary(page)
      seen.push(`1:${r.text}=${r.natural.toFixed(1)}/${r.inner.toFixed(1)}`)
      expect(r.clipped, `1 个 mod「${r.text}」自然宽 ${r.natural.toFixed(1)} 应放得下内宽 ${r.inner.toFixed(1)}`).toBe(false)
      expect(r.countClass, '放得下：计数层没有 is-shown').toBe(false)
      expect(r.countOpacity, '放得下：计数层不可见').toBe(0)

      // 选满 5 个：文字放不下，计数层可见、写着 5。
      await selectMods(page, 5)
      r = await settledSummary(page)
      seen.push(`5:${r.text}=${r.natural.toFixed(1)}/${r.inner.toFixed(1)}`)
      test.info().annotations.push({ type: 'summary-fit', description: seen.join(' | ') })
      expect(r.text.split(/\s+/).filter(Boolean), '摘要条文字是 5 个缩写').toHaveLength(5)
      expect(r.clipped, `5 个 mod「${r.text}」自然宽 ${r.natural.toFixed(1)} 应放不下内宽 ${r.inner.toFixed(1)}（否则这条用例没测到计数层）`).toBe(true)
      expect(r.countClass, '放不下：计数层 is-shown').toBe(true)
      expect(r.countOpacity, '放不下：计数层可见（300 ms 淡入走完）').toBe(1)
      expect(r.countText, '计数层文字整串大写（官方 ToUpper）').toBe(r.countText.toUpperCase())
      expect(r.countText, '计数层文字里是已选数量 5').toMatch(/(^|\D)5(\D|$)/)
      if (lang === 'en') expect(r.countText).toBe('5 MODS')
      // 任何情况下摘要条里不出省略号：盒子与文字都没有 text-overflow: ellipsis。
      expect(r.textOverflowBox, '裁剪盒不用省略号').not.toBe('ellipsis')
      expect(r.textOverflowText, '文字不用省略号').not.toBe('ellipsis')
      expect(r.text.includes('…') || r.countText.includes('…'), '文字里没有手写的省略号').toBe(false)
      expect(errors).toEqual([])
    })
  })
}

test.describe('49h 计数层悬停提示与增减', () => {
  test.use({ locale: 'en-US', viewport: { width: 1024, height: 768 } })

  test('悬停计数层出提示、列出全部已选 mod；减到放得下时计数层淡出', async ({ page }) => {
    const errors = collectPageErrors(page)
    await enterSongSelect(page)
    await selectMods(page, 5)
    const r = await settledSummary(page)
    expect(r.countClass).toBe(true)
    const tooltip = page.getByTestId('footer-mods-tooltip')
    await page.mouse.move(0, 0)
    await expect.poll(() => tooltip.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)), { message: '没悬停时提示不可见' }).toBe(0)
    await page.getByTestId('footer-mods-count').hover()
    await expect.poll(() => tooltip.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)), { message: '悬停计数层后提示出现（240 ms 淡入）' }).toBe(1)
    const items = await page.getByTestId('footer-mods-tooltip-item').allTextContents()
    expect(items.map((s) => s.trim()).sort(), '提示列出全部已选 mod').toEqual(r.text.split(/\s+/).filter(Boolean).sort())
    // 提示在摘要条上方、不越出视口。
    const box = await tooltip.boundingBox()
    expect(box, '提示有盒子').not.toBeNull()
    expect(box!.y, '提示不越出视口上缘').toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width, '提示不越出视口右缘').toBeLessThanOrEqual(1024)
    await page.mouse.move(0, 0)
    await expect.poll(() => tooltip.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)), { message: '移开后提示淡出' }).toBe(0)

    // 取消到 1 个：放得下，计数层随之消失。
    await openSongSelectMods(page)
    for (const acronym of MODS.slice(1)) await page.getByTestId(`mod-chip-${acronym}`).click()
    await closeSongSelectMods(page)
    const after = await settledSummary(page)
    expect(after.clipped).toBe(false)
    expect(after.countClass, '减到放得下：计数层撤掉').toBe(false)
    expect(after.countOpacity).toBe(0)
    expect(errors).toEqual([])
  })
})

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test.describe(`49h 浮层页脚 ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport })

    test('Mods 浮层进场结束后，排名信息与谱面属性显示整体在视口内、右缘距视口右缘 20u；悬停展开属性后每一项也在视口内', async ({ page }) => {
      const errors = collectPageErrors(page)
      await enterSongSelect(page)
      const u = await readU(page)
      await openSongSelectMods(page)
      await expect(page.getByTestId('mods-footer-content')).toHaveClass(/is-shown/)
      await expect.poll(() => page.getByTestId('mods-footer-content').evaluate((el) => getComputedStyle(el).opacity), { timeout: 5000 }).toBe('1')
      const read = (): Promise<{ ranking: { left: number; right: number }; attributes: { left: number; right: number }; attrs: Array<{ id: string; left: number; right: number }>; stacked: string | null; collapsed: string | null }> =>
        page.evaluate(() => {
          const q = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
          const x = (el: Element): { left: number; right: number } => {
            const r = el.getBoundingClientRect()
            return { left: r.left, right: r.right }
          }
          return {
            ranking: x(q('mod-ranking-status')),
            attributes: x(q('mod-attributes')),
            attrs: [...document.querySelectorAll<HTMLElement>('.ss-mod-attr')].map((el) => ({ id: el.dataset.testid ?? '', ...x(el) })),
            stacked: q('mods-footer-content').getAttribute('data-stacked'),
            collapsed: q('mod-attributes').getAttribute('data-collapsed'),
          }
        })
      const limit = viewport.width - 20 * u + 0.5
      const collapsedReading = await read()
      test.info().annotations.push({
        type: 'footer-bounds',
        description: `${viewport.width}x${viewport.height} u=${u.toFixed(3)} 上限=${(limit - 0.5).toFixed(1)} 排名右缘=${collapsedReading.ranking.right.toFixed(1)} 属性右缘=${collapsedReading.attributes.right.toFixed(1)} stacked=${collapsedReading.stacked} collapsed=${collapsedReading.collapsed}`,
      })
      for (const [name, r] of [['排名信息', collapsedReading.ranking], ['谱面属性显示', collapsedReading.attributes]] as const) {
        expect(r.left, `${name}左缘不越出视口左缘`).toBeGreaterThanOrEqual(-0.5)
        expect(r.right, `${name}右缘 ≤ 视口宽 − 20u`).toBeLessThanOrEqual(limit)
      }
      // 悬停属性显示：折叠态下展开右半（250 ms），每个属性子项都要落在视口之内、右缘不越过同一条线。
      await page.getByTestId('mod-attributes').hover()
      await expect(page.getByTestId('mod-attributes')).toHaveClass(/is-expanded/)
      await expect.poll(() => page.getByTestId('mod-attributes-right').evaluate((el) => el.getAnimations({ subtree: true }).length), { timeout: 3000 }).toBe(0)
      await page.waitForTimeout(350)
      const expanded = await read()
      expect(expanded.attrs.length, '展开后有难度属性子项').toBeGreaterThanOrEqual(3)
      expect(expanded.attributes.right, '展开后属性显示右缘 ≤ 视口宽 − 20u').toBeLessThanOrEqual(limit)
      expect(expanded.attributes.left, '展开后属性显示向左展开，不越出视口左缘').toBeGreaterThanOrEqual(-0.5)
      for (const attr of expanded.attrs) {
        expect(attr.right, `${attr.id} 右缘 ≤ 视口宽 − 20u`).toBeLessThanOrEqual(limit)
        expect(attr.left, `${attr.id} 左缘不越出视口左缘`).toBeGreaterThanOrEqual(-0.5)
      }
      expect(errors).toEqual([])
    })
  })
}
