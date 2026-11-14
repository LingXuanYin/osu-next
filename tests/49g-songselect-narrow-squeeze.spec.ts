// 49g：选歌页 1024×768 下，排行榜页签的排序下拉要能完整显示标签、选中值、箭头；搜索框占位符四种语言都不被斜边截断。
//
// 来源：33 段 B 在 1024×768 下量到排序下拉的当前值被挤到约 2 px、zh 占位符被截。43p 只断言过整个下拉的宽度（≥ 60u），不看里面的字。
// 官方依据：`BeatmapDetailsArea.Header.cs:90` 排序下拉宽 0.4（基准不变）；`ShearedSearchTextBox.cs:119` 占位符是一句通用的搜索提示。
//
// 判据都是**渲染后**读出来的：值文字格 `.dd-value` 的 scrollWidth / clientWidth（被 `text-overflow: ellipsis` 截断时前者更大）、
// 文字的自然宽度（Range 的包围盒，不受裁剪影响）、可见宽度（元素盒）。不手算「应该要多宽」，所以换字体、换语言都不用改。
import { expect, test, type Locator, type Page } from '@playwright/test'
import { dropdownOptions, selectOption } from './helpers/dropdown'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openRankingWithScores, settleLeaderboard } from './helpers/songSelect43r'

type Lang = 'zh' | 'en' | 'ja' | 'ko'
const LOCALES: Record<Lang, string> = { zh: 'zh-CN', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR' }
const NARROW = { width: 1024, height: 768 }

interface TextFit {
  text: string
  /** 元素盒内宽（clientWidth）与内容宽（scrollWidth）：后者更大 = 被裁。 */
  client: number
  scroll: number
  /** 文字不被裁时需要的宽度（Range 包围盒）。 */
  natural: number
  /** 文字格的可见宽度（getBoundingClientRect）。 */
  visible: number
}

interface SortReading {
  value: TextFit
  caption: TextFit
  trigger: { left: number; right: number }
  chevron: { left: number; right: number }
  scope: { left: number; right: number; width: number }
  sort: { left: number; right: number; width: number }
  toggle: { left: number; right: number }
  controls: { left: number; right: number }
  tabs: { right: number }
  /** 头部所在的左列：可见右缘（盒左缘 + clientWidth，不含滚动条）与横向溢出量（scrollWidth − clientWidth）。 */
  column: { visibleRight: number; overflow: number }
  header: { right: number }
  u: number
}

/** 排序下拉头部的实际渲染读数。 */
function readSort(page: Page): Promise<SortReading> {
  return page.evaluate(() => {
    const q = <T extends Element>(selector: string, root: ParentNode = document): T => {
      const el = root.querySelector<T>(selector)
      if (!el) throw new Error(`找不到 ${selector}`)
      return el
    }
    const fit = (el: HTMLElement): TextFit => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return {
        text: el.textContent ?? '',
        client: el.clientWidth,
        scroll: el.scrollWidth,
        natural: range.getBoundingClientRect().width,
        visible: el.getBoundingClientRect().width,
      }
    }
    const x = (el: Element): { left: number; right: number; width: number } => {
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, width: r.width }
    }
    const trigger = q<HTMLElement>('[data-testid="score-sort"]')
    return {
      value: fit(q<HTMLElement>('.dd-value', trigger)),
      caption: fit(q<HTMLElement>('.dd-label', trigger)),
      trigger: x(trigger),
      chevron: x(q('.dd-chevron', trigger)),
      scope: x(q('[data-testid="ranking-scope"]')),
      sort: x(q('.ss-ranking-sort')),
      toggle: x(q('[data-testid="selected-mods-filter"]')),
      controls: x(q('.ss-ranking-controls')),
      tabs: x(q('.ss-tabs')),
      column: (() => {
        const col = q<HTMLElement>('.ss-col-left')
        return { visibleRight: col.getBoundingClientRect().left + col.clientWidth, overflow: col.scrollWidth - col.clientWidth }
      })(),
      header: x(q('.ss-details-header')),
      u: Number.parseFloat(getComputedStyle(q('[data-testid="score-wedge"]')).getPropertyValue('--ss-u')),
    }
  })
}

/** 控件行淡入 300 ms、尺寸随视口，等宽度读数连续两次相同再用。 */
async function stableSort(page: Page): Promise<SortReading> {
  await settleLeaderboard(page)
  let last = await readSort(page)
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100)
    const next = await readSort(page)
    if (next.sort.width === last.sort.width && next.value.text === last.value.text && next.controls.left === last.controls.left) return next
    last = next
  }
  return last
}

/** 一份读数里排序下拉的各项不该出现的问题；空数组 = 完整显示。 */
function sortProblems(r: SortReading, tag: string): string[] {
  const problems: string[] = []
  const eps = 0.5
  if (r.value.scroll > r.value.client + eps) problems.push(`${tag} 值文字被裁：scrollWidth ${r.value.scroll} > clientWidth ${r.value.client}（「${r.value.text}」自然宽 ${r.value.natural.toFixed(1)}）`)
  if (r.value.visible < r.value.natural - eps) problems.push(`${tag} 值文字可见宽 ${r.value.visible.toFixed(1)} < 自然宽 ${r.value.natural.toFixed(1)}（「${r.value.text}」）`)
  if (r.caption.scroll > r.caption.client + eps) problems.push(`${tag} 标签被裁：scrollWidth ${r.caption.scroll} > clientWidth ${r.caption.client}`)
  if (r.caption.visible < r.caption.natural - eps) problems.push(`${tag} 标签可见宽 ${r.caption.visible.toFixed(1)} < 自然宽 ${r.caption.natural.toFixed(1)}`)
  if (r.chevron.right > r.trigger.right + eps || r.chevron.left < r.trigger.left - eps) problems.push(`${tag} 箭头不在下拉头部内`)
  return problems
}

/** 控件行里三项不重叠、不溢出行、不压到页签。 */
function rowProblems(r: SortReading, tag: string): string[] {
  const problems: string[] = []
  const eps = 0.5
  if (r.scope.right > r.sort.left + eps) problems.push(`${tag} 范围标签压到排序（${r.scope.right.toFixed(1)} > ${r.sort.left.toFixed(1)}）`)
  if (r.sort.right > r.toggle.left + eps) problems.push(`${tag} 排序压到 Selected Mods（${r.sort.right.toFixed(1)} > ${r.toggle.left.toFixed(1)}）`)
  if (r.toggle.right > r.controls.right + eps) problems.push(`${tag} Selected Mods 溢出控件行右缘`)
  if (r.sort.left < r.controls.left - eps) problems.push(`${tag} 排序溢出控件行左缘（${r.sort.left.toFixed(1)} < ${r.controls.left.toFixed(1)}）`)
  if (r.sort.left < r.tabs.right - eps) problems.push(`${tag} 排序压到标签页签（${r.sort.left.toFixed(1)} < ${r.tabs.right.toFixed(1)}）`)
  // 排序下拉不收缩之后，行里放不下的部分必须由范围标签吃掉（`.ss-ranking-scope` 可收缩到 0）；头部不能反过来把所在的左列撑宽，
  // 否则最右边的 Selected Mods 被列边裁掉（49g 第 1 轮截图发现；改前 1024×768 en 头部右缘 529.9 px、ja 560.5 px，列的可见右缘 512 px，左列横向溢出 18 / 49 px）。
  if (r.header.right > r.column.visibleRight + eps) problems.push(`${tag} 头部右缘 ${r.header.right.toFixed(1)} 越出左列可见右缘 ${r.column.visibleRight.toFixed(1)}`)
  if (r.toggle.right > r.column.visibleRight + eps) problems.push(`${tag} Selected Mods 右缘 ${r.toggle.right.toFixed(1)} 被左列右缘 ${r.column.visibleRight.toFixed(1)} 裁掉`)
  if (r.column.overflow > 1) problems.push(`${tag} 左列出现横向溢出 ${r.column.overflow} px`)
  return problems
}

interface PlaceholderFit {
  text: string
  /** 输入框内容盒宽（去掉左右内边距，右内边距已含让出斜边的那一段）。 */
  available: number
  /** 占位文字按它自己的计算字体排成一行的自然宽度。 */
  natural: number
}

/** 搜索框占位符的自然宽度与可用宽度。用一个同字体的隐藏 span 量，不依赖 canvas 的字体解析。 */
function readPlaceholder(page: Page): Promise<PlaceholderFit> {
  return page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="search-input"]')!
    const box = getComputedStyle(input)
    const ph = getComputedStyle(input, '::placeholder')
    const probe = document.createElement('span')
    probe.textContent = input.placeholder
    probe.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;font:${ph.fontStyle} ${ph.fontWeight} ${ph.fontSize} ${ph.fontFamily};letter-spacing:${ph.letterSpacing};`
    document.body.append(probe)
    const natural = probe.getBoundingClientRect().width
    probe.remove()
    return {
      text: input.placeholder,
      available: input.clientWidth - Number.parseFloat(box.paddingLeft) - Number.parseFloat(box.paddingRight),
      natural,
    }
  })
}

async function openNarrowRanking(page: Page): Promise<void> {
  await page.setViewportSize(NARROW)
  await openRankingWithScores(page, [])
  await expect(page.getByTestId('score-sort')).toBeVisible()
}

for (const lang of Object.keys(LOCALES) as Lang[]) {
  test.describe(`49g ${lang}`, () => {
    test.use({ locale: LOCALES[lang], viewport: NARROW })

    test(`1024×768：排序下拉的标签、选中值、箭头在每个排序选项下都完整可见（${lang}）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await openNarrowRanking(page)
      const trigger: Locator = page.getByTestId('score-sort')
      const options = await dropdownOptions(trigger)
      expect(options.length, '排序选项至少 2 个').toBeGreaterThanOrEqual(2)
      const problems: string[] = []
      const seen: string[] = []
      for (const option of options) {
        await selectOption(trigger, option.value)
        await expect(trigger).toHaveAttribute('data-value', option.value)
        const r = await stableSort(page)
        seen.push(`${option.value}:${r.value.text}=${r.value.visible.toFixed(1)}/${r.value.natural.toFixed(1)}`)
        problems.push(...sortProblems(r, `[${lang} ${option.value}]`), ...rowProblems(r, `[${lang} ${option.value}]`))
      }
      test.info().annotations.push({ type: 'sort-fit', description: seen.join(' | ') })
      expect(problems).toEqual([])
      expect(errors).toEqual([])
    })

    test(`1024×768：搜索框占位符完整显示在斜边之前（${lang}）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await page.setViewportSize(NARROW)
      await gotoSongSelect(page)
      // 空库：占位符是「库是空的」那一句（`controlsDisabled`）；同一个输入框、同一条截断规则，一并量。
      await expect(page.getByTestId('search-input')).toBeVisible()
      const empty = await readPlaceholder(page)
      test.info().annotations.push({ type: 'placeholder-empty', description: `${empty.text} natural=${empty.natural.toFixed(1)} available=${empty.available.toFixed(1)}` })
      await openRankingWithScores(page, [])
      await expect(page.getByTestId('search-input')).toBeEnabled()
      const normal = await readPlaceholder(page)
      test.info().annotations.push({ type: 'placeholder', description: `${normal.text} natural=${normal.natural.toFixed(1)} available=${normal.available.toFixed(1)}` })
      expect(normal.text.length, '占位符不为空').toBeGreaterThan(0)
      expect(normal.natural, `占位符「${normal.text}」自然宽 ${normal.natural.toFixed(1)} 应 ≤ 可用宽 ${normal.available.toFixed(1)}`).toBeLessThanOrEqual(normal.available + 0.5)
      expect(empty.natural, `空库占位符「${empty.text}」自然宽 ${empty.natural.toFixed(1)} 应 ≤ 可用宽 ${empty.available.toFixed(1)}`).toBeLessThanOrEqual(empty.available + 0.5)
      // 语法说明（star>5、bpm:180）不放进占位符。
      expect(normal.text, '占位符不带键值语法说明').not.toMatch(/star\s*[<>:]|bpm\s*[<>:]/i)
      expect(errors).toEqual([])
    })
  })
}

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`排行榜头部三项（范围、排序、Selected Mods）互不重叠、不溢出行（${viewport.width}×${viewport.height}）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize(viewport)
    await openRankingWithScores(page, [])
    await expect(page.getByTestId('score-sort')).toBeVisible()
    const r = await stableSort(page)
    expect([...rowProblems(r, `[${viewport.width}]`), ...sortProblems(r, `[${viewport.width}]`)]).toEqual([])
    expect(errors).toEqual([])
  })
}
