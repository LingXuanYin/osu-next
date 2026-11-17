// 169：工具栏常驻挂载（照官方：`Toolbar` 在 `OsuGame` 加载时就一直在，只在 `Show()` / `Hide()` 之间切状态），收起时是「隐藏态」，不是「不在 DOM 里」。
// 所以 spec 里「工具栏收起了」不能再断言 `toHaveCount(0)`，统一用 `expectToolbarHidden`：
//   - 元素还挂着，`data-shown="false"`（常驻挂载本身也是契约：出现那一帧不再有整棵新子树要算样式）；
//   - 不可见（`visibility: hidden`，Playwright 的 `toBeHidden`；单是 `opacity: 0` 或移出视口不算，那样仍然能聚焦、能被读屏读到）；
//   - `inert`（不可聚焦、不吃指针、对辅助技术隐藏）；
//   - 现场再验一遍后果，不只看属性：每个按钮 `focus()` 之后焦点没落上去；工具栏的每个按钮、说明与顶边一行的采样点上，`elementFromPoint` 都找不到工具栏里的元素。
// 这样「收起时工具栏还能被点到 / 聚焦到」这类真缺陷（去掉 `inert`、去掉 `visibility`、收起姿态没生效）都会红，见 `169-toolbar-always-mounted.spec.ts` 的自检用例。

import { expect, type Page } from '@playwright/test'

interface HiddenProbe {
  readonly problems: readonly string[]
}

/** 在页面里查收起态的后果；返回问题清单（空 = 都对）。会被序列化进浏览器，不能引用外部标识符。 */
async function probeHiddenToolbar(page: Page): Promise<HiddenProbe> {
  return page.evaluate(() => {
    const problems: string[] = []
    const bar = document.querySelector<HTMLElement>('[data-testid="toolbar"]')
    if (!bar) return { problems: ['工具栏不在 DOM 里（169 起常驻挂载）'] }
    const style = getComputedStyle(bar)
    if (style.visibility !== 'hidden') problems.push(`visibility = ${style.visibility}`)
    if (!bar.hasAttribute('inert')) problems.push('没有 inert')
    const previous = document.activeElement
    for (const button of bar.querySelectorAll<HTMLElement>('button')) {
      button.focus()
      if (document.activeElement === button) problems.push(`按钮能被聚焦：${button.dataset.testid ?? button.textContent}`)
    }
    if (document.activeElement !== previous) {
      ;(document.activeElement as HTMLElement | null)?.blur()
      ;(previous as HTMLElement | null)?.focus?.()
    }
    // 采样点：每个按钮 / 说明矩形的中心，加顶边一行（y = 1 / 20 / 38）每隔 64 px。
    const points: Array<[number, number]> = []
    for (const el of bar.querySelectorAll<HTMLElement>('button, .toolbar-tooltip')) {
      const r = el.getBoundingClientRect()
      points.push([r.left + r.width / 2, r.top + r.height / 2])
    }
    for (let x = 4; x < window.innerWidth; x += 64) for (const y of [1, 20, 38]) points.push([x, y])
    for (const [x, y] of points) {
      const hit = document.elementFromPoint(x, y)
      if (hit && bar.contains(hit)) problems.push(`(${Math.round(x)}, ${Math.round(y)}) 命中工具栏里的 ${hit.tagName.toLowerCase()}.${hit.className}`)
    }
    return { problems }
  })
}

/**
 * 断言工具栏处在收起的隐藏态（`message` 写这次收起的原因）。收起有 500 ms 的滑出动画，带轮询：默认等到 5 s。
 * 失败信息里带哪几条后果不对。
 */
export async function expectToolbarHidden(page: Page, message = '工具栏收起', timeout = 5_000): Promise<void> {
  const toolbar = page.getByTestId('toolbar')
  await expect(toolbar, `${message}：工具栏常驻挂载`).toBeAttached({ timeout })
  await expect(toolbar, `${message}：data-shown`).toHaveAttribute('data-shown', 'false', { timeout })
  await expect(toolbar, `${message}：不可见`).toBeHidden({ timeout })
  await expect
    .poll(async () => (await probeHiddenToolbar(page)).problems, { message: `${message}：收起态的后果`, timeout })
    .toEqual([])
}
