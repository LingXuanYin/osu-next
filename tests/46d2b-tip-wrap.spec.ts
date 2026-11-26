// 46d 2b：主菜单提示卡的中文断行——没有单字成行。
//
// 判据：池里的每一条提示（`MENU_TIP_POOL`，取页面语言 zh-CN 下的译文），在真实的提示卡
// `[data-testid="menu-tip"]` 里，每一行都至少有 2 个非空白字符。逐字符取 Range 的矩形、按 top 分行，读的是渲染结果，不是源码字符串。
// 提示是挂载时随机取一条、停留时不换（官方 `MenuTipDisplay.cs`），所以把卡片正文的文本节点依次换成池里每一条的译文，
// 与读数在同一个同步段里完成（Svelte 没有状态变化就不会回写它），一次读完整个池。
// 断行规则是 `text-wrap: pretty`（`src/app.css` 的 body 规则）。真实提示在 760–1920 的所有宽度上拔掉它也不一定单字成行，
// 所以真实提示只证明「现在没有单字成行」；拔线的红由下面的「合成正文」用例负责：32 字的合成正文在 1280×720 下，
// 拔掉 pretty 时末行单字（探针：146 档），有 pretty 时 760–1920 的全部宽度都没有（探针：0 档）。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { MENU_TIP_POOL, menuTipText } from '../src/screens/menu/tips.ts'
import { setSetting } from '../src/settings/store.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

/** 池里每一条在页面语言（zh-CN）下的正文：与页面里 `menuTipText` 同一个函数、默认键位。 */
function poolTexts(): string[] {
  setSetting(SETTINGS_SCHEMA.language, 'zh')
  return MENU_TIP_POOL.map((tip) => menuTipText(tip, {}))
}

for (const vp of [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1920x1080', width: 1920, height: 1080 },
]) {
  test.describe(`视口 ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test(`池里的每条提示（${MENU_TIP_POOL.length} 条），提示卡每一行都至少有 2 个非空白字符（没有单字成行）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      const texts = poolTexts()
      expect(new Set(texts).size, '池里的译文互不相同').toBe(MENU_TIP_POOL.length)
      await page.goto('/')
      await expect(page.getByTestId('menu-tip')).toBeVisible({ timeout: 15_000 })

      const readings = await page.evaluate((all) => {
        const el = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')
        if (!el) return null
        const nodesOf = (): Text[] => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          const out: Text[] = []
          for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n.textContent ?? '').length > 0) out.push(n as Text)
          return out
        }
        // 分隔符（「：」或「: 」）与正文在同一个文本节点里，换正文时把分隔符留着。
        const bodyNode = nodesOf().at(-1)!
        const separator = /^[:：]\s?/.exec(bodyNode.textContent ?? '')?.[0] ?? ''
        return all.map((text) => {
          bodyNode.textContent = separator + text
          const rows = new Map<number, number>()
          for (const node of nodesOf()) {
            const s = node.textContent ?? ''
            for (let i = 0; i < s.length; i++) {
              if (/\s/.test(s[i]!)) continue
              const range = document.createRange()
              range.setStart(node, i)
              range.setEnd(node, i + 1)
              const rect = range.getBoundingClientRect()
              if (rect.width < 0.5) continue
              const key = Math.round(rect.top)
              rows.set(key, (rows.get(key) ?? 0) + 1)
            }
          }
          return { text, lines: [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, count]) => count) }
        })
      }, texts)

      expect(readings, '提示卡在页面里').not.toBeNull()
      for (const { text, lines } of readings!) {
        expect(lines.length, `提示没有分到行：${text}`).toBeGreaterThan(0)
        expect(Math.min(...lines), `单字成行：${text}，每行非空白字符数 ${JSON.stringify(lines)}`).toBeGreaterThanOrEqual(2)
      }
      expect(errors).toEqual([])
    })
  })
}

test.describe('断行规则的效果（合成正文，1280×720）', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('32 字的合成正文：提示卡每一行都至少有 2 个非空白字符（末行不单字）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('menu-tip')).toBeVisible({ timeout: 15_000 })

    // 只替换正文那个文本节点（前缀「提示：」留着），与读数在同一个同步段里完成，Svelte 没有状态变化就不会回写它。
    const lines = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')
      if (!el) return [] as number[]
      const nodesOf = (): Text[] => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        const out: Text[] = []
        for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n.textContent ?? '').length > 0) out.push(n as Text)
        return out
      }
      const nodes = nodesOf()
      nodes[nodes.length - 1]!.textContent = '测试断行规则文字'.repeat(4)
      const rows = new Map<number, number>()
      for (const node of nodesOf()) {
        const s = node.textContent ?? ''
        for (let i = 0; i < s.length; i++) {
          if (/\s/.test(s[i]!)) continue
          const range = document.createRange()
          range.setStart(node, i)
          range.setEnd(node, i + 1)
          const rect = range.getBoundingClientRect()
          if (rect.width < 0.5) continue
          const key = Math.round(rect.top)
          rows.set(key, (rows.get(key) ?? 0) + 1)
        }
      }
      return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, count]) => count)
    })

    expect(lines.length, '合成正文应当换成至少两行（否则这个用例没有测到换行）').toBeGreaterThanOrEqual(2)
    expect(Math.min(...lines), `单字成行：每行非空白字符数 ${JSON.stringify(lines)}`).toBeGreaterThanOrEqual(2)
    expect(errors).toEqual([])
  })
})
