// 50e：设置抽屉里带单位的数值标签，单位不进定宽格——「200 ms」的 m 与 s 不叠字，「70%」「1.5x」同理；数字仍在等宽的格里。
//
// 官方：`GeneralSettings.cs:46-49` 的 `LabelFormat` 是「{v:N0} ms」，显示文案不变。本仓的定宽格（`FixedWidthText.svelte`）以 `0` 的前进宽为格宽，
// 单位字符（`m`、`%`、`x`）比它宽，塞进格里就溢出到邻字上；修法同 mania 滚动速度、偏移值已有的写法：`exclude` 非数字字符，只让数字定宽。
//
// 判据：逐字取包围盒（`Range.getBoundingClientRect`），各字形两两不重叠（容差 0.5 px，相邻字形边贴边不算）；同一标签里数字格宽度相等；单位字符不在定宽格里。
// 拔线：值标签换回不带 `exclude` 的 `FixedWidthText` → 重叠与「单位在格里」两条红。
//
// 运行：node tools/local/e2e.mjs c-set2 42710 --gpu tests/50e-settings-unit-suffix.spec.ts

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'

test.setTimeout(90_000)

interface Glyph {
  ch: string
  left: number
  right: number
  top: number
  bottom: number
  inCell: boolean
}

/** 值标签里每个非空白字符的包围盒（Range，按字符）与「在不在定宽格里」；另给出各数字格的宽度。 */
async function glyphsOf(page: Page, testid: string): Promise<{ text: string; glyphs: Glyph[]; digitCellWidths: number[] }> {
  return page.getByTestId(testid).evaluate((root) => {
    const glyphs: Glyph[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]!
        if (ch.trim() === '') continue
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const r = range.getBoundingClientRect()
        glyphs.push({ ch, left: r.left, right: r.right, top: r.top, bottom: r.bottom, inCell: node.parentElement?.closest('.fw-cell') != null })
      }
    }
    const digitCellWidths = [...root.querySelectorAll('.fw-cell')]
      .filter((cell) => /^[0-9]$/.test(cell.textContent ?? ''))
      .map((cell) => cell.getBoundingClientRect().width)
    return { text: root.textContent ?? '', glyphs, digitCellWidths }
  })
}

/** 两两检查：水平方向相交超过 0.5 px 且垂直方向也相交，算叠字。 */
function overlaps(glyphs: Glyph[]): string[] {
  const out: string[] = []
  for (let i = 0; i < glyphs.length; i++) {
    for (let j = i + 1; j < glyphs.length; j++) {
      const a = glyphs[i]!
      const b = glyphs[j]!
      const dx = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const dy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (dx > 0.5 && dy > 0.5) out.push(`「${a.ch}」与「${b.ch}」重叠 ${dx.toFixed(2)} px`)
    }
  }
  return out
}

async function expectUnitSeparate(page: Page, testid: string, label: string): Promise<void> {
  const { text, glyphs, digitCellWidths } = await glyphsOf(page, testid)
  expect(glyphs.length, `${label}：读到字形（「${text}」）`).toBeGreaterThan(1)
  expect(overlaps(glyphs), `${label}「${text}」：各字形互不重叠`).toEqual([])
  const nonDigits = glyphs.filter((g) => !/[0-9]/.test(g.ch))
  expect(nonDigits.filter((g) => g.inCell).map((g) => g.ch), `${label}「${text}」：单位与符号按自然宽排，不进定宽格`).toEqual([])
  expect(digitCellWidths.length, `${label}「${text}」：数字仍在定宽格里`).toBe(glyphs.filter((g) => /[0-9]/.test(g.ch)).length)
  for (const w of digitCellWidths) expect(w, `${label}「${text}」：各数字格宽度相等`).toBeCloseTo(digitCellWidths[0]!, 1)
}

test('50e 设置抽屉：「按住确认的激活时间」显示「200 ms」，m 与 s 不叠字，数字在等宽的格里', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  const value = page.getByTestId('settings-hold-activation-delay-value')
  await value.scrollIntoViewIfNeeded()
  await expect(value, '显示文案照官方 LabelFormat「{v:N0} ms」').toHaveText('200 ms')
  await expectUnitSeparate(page, 'settings-hold-activation-delay-value', '激活时间 200')

  // 不同位数：三位数与两位数各查一次（格数变了，格宽仍相等）。
  await page.getByTestId('settings-hold-activation-delay').evaluate((el) => {
    const input = el as HTMLInputElement
    input.value = '50'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect(value).toHaveText('50 ms')
  await expectUnitSeparate(page, 'settings-hold-activation-delay-value', '激活时间 50')
  await page.getByTestId('settings-hold-activation-delay').evaluate((el) => {
    const input = el as HTMLInputElement
    input.value = '500'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect(value).toHaveText('500 ms')
  await expectUnitSeparate(page, 'settings-hold-activation-delay-value', '激活时间 500')
  expect(errors).toEqual([])
})

test('50e 设置抽屉：百分比与倍率标签（背景压暗、音量、命中音位置感、光标大小）同样不叠字', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  for (const id of ['background-dim', 'background-blur', 'combo-colour-normalisation', 'volume-master', 'volume-inactive', 'volume-effect', 'volume-music', 'hitsound-positional-level']) {
    const value = page.getByTestId(`settings-${id}-value`)
    await value.scrollIntoViewIfNeeded()
    await expectUnitSeparate(page, `settings-${id}-value`, id)
  }
  for (const id of ['menu-cursor-size', 'gameplay-cursor-size']) {
    const value = page.getByTestId(`settings-${id}-value`)
    await value.scrollIntoViewIfNeeded()
    await expectUnitSeparate(page, `settings-${id}-value`, id)
  }
  expect(errors).toEqual([])
})
