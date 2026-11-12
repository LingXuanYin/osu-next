// 46i：共用下拉（`src/shell/Dropdown.svelte`）的测试交互。原生 `<select>` 时代各 spec 直接 `locator.selectOption(value)`；
// 共用下拉的触发器是 `<button role="combobox" data-testid=…>`，选项在 `document.body` 下的 listbox 里，所以「选一项」是「点开、点选项」。
//
//   selectOption(trigger, 'artist')              按 `data-value`（= 原 `<option value>`）点选；
//   selectOption(trigger, { label: 'Beta 39l' }) 按选项可见文字点选；
//   selectOptionByKeyboard(trigger, 'artist')    键盘：指针挪到触发器上，聚焦触发器，Enter 展开，方向键预选，Enter 提交；
//   dropdownValue(trigger)                       读当前值（`data-value`，原 `select.value`）；
//   dropdownLabels(trigger)                      读全部选项的可见文字（原 `locator('option').allTextContents()`）；
//   selectedLabelOf(trigger)                     当前选中项的可见文字的 locator（原 `option:checked`），`expect(...).toHaveText(...)`。
//
// 打开页面的用例照常自己收 console error / pageerror（本 helper 不替它们断言）。

import { expect, type Locator, type Page } from '@playwright/test'

export type OptionChoice = string | { label: string }

/** 展开：已展开就不再点（点第二下会收起）。返回菜单里的 listbox。 */
async function open(trigger: Locator): Promise<Locator> {
  const page = trigger.page()
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const listId = await trigger.getAttribute('aria-controls')
  expect(listId, '展开后触发器应有 aria-controls 指向 listbox').toBeTruthy()
  return page.locator(`[id="${listId}"]`)
}

function optionOf(listbox: Locator, choice: OptionChoice): Locator {
  return typeof choice === 'string' ? listbox.locator(`[role="option"][data-value="${choice}"]`) : listbox.getByRole('option', { name: choice.label, exact: true })
}

/**
 * 用鼠标选一项：点开触发器，等菜单长完，点选项；菜单随后收起。
 * 等长完再点：菜单展开是 300 ms 的高度 / 透明度过渡，过渡起点它高 0、`pointer-events: none`，选项虽然「可见、可用、稳定」，
 * 点位上命中的是菜单后面的元素（门禁 S19a：22f:172、22i:224 报 `<span class="ss-mod-chip-name">` intercepts pointer events）；
 * Playwright 此时的重试会轮换 `scrollIntoView(end / center / start)`，把还在长高的菜单滚来滚去，选项矩形跟着动（本机追踪到 314 → 279）。
 * 先等过渡走完（同 46i-dropdown 的 `openSettled`），第一次尝试就命中，不进重试。
 */
export async function selectOption(trigger: Locator, choice: OptionChoice): Promise<void> {
  const listbox = await open(trigger)
  const listId = await trigger.getAttribute('aria-controls')
  await trigger.page().waitForFunction((id) => {
    const menu = document.getElementById(id!)?.closest('.dd-menu')
    return menu != null && menu.getAnimations().length === 0 && getComputedStyle(menu).opacity === '1'
  }, listId)
  await optionOf(listbox, choice).click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
}

/**
 * 用键盘选一项：指针挪到触发器上，触发器取焦点、Enter 展开、方向键把预选移到目标、Enter 提交。
 * 先挪指针：Playwright 的鼠标停在上一次点过的地方（通常是上一次鼠标选中的条目），菜单在老位置重新展开时，停着不动的指针在菜单可点之后
 * 由 Chrome 补发 `pointerenter`（20 ~ 370 ms 不等，看帧）；官方同样「悬停即预选」（`Dropdown.cs:691-694` `OnHover` → `PreselectionRequested`），
 * 补发的悬停把预选从方向键刚移到的目标拽回指针下面的条目（门禁 46i:451：目标 c5-opt-1，指针下 c5-opt-2，5 秒内一直是 c5-opt-2）。
 * 键盘用户的指针不在菜单上，所以这里让指针离开菜单；触发器不会被自己的菜单盖住。
 */
export async function selectOptionByKeyboard(trigger: Locator, choice: OptionChoice): Promise<void> {
  const page = trigger.page()
  await trigger.hover()
  await trigger.focus()
  await page.keyboard.press('Enter')
  const listbox = await open(trigger)
  const target = optionOf(listbox, choice)
  const targetId = await target.getAttribute('id')
  expect(targetId, '目标选项应存在').toBeTruthy()
  const ids = await listbox.locator('[role="option"]').evaluateAll((els) => els.map((el) => el.id))
  const from = await trigger.getAttribute('aria-activedescendant')
  const selected = await listbox.locator('[role="option"][aria-selected="true"]').getAttribute('id')
  let at = ids.indexOf(from ?? selected ?? '')
  const to = ids.indexOf(targetId!)
  const key = to > at ? 'ArrowDown' : 'ArrowUp'
  if (at < 0) at = to > 0 ? -1 : 0
  for (let i = 0; i < Math.abs(to - at); i++) await page.keyboard.press(key)
  await expect(trigger).toHaveAttribute('aria-activedescendant', targetId!)
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
}

export async function dropdownValue(trigger: Locator): Promise<string> {
  return (await trigger.getAttribute('data-value')) ?? ''
}

export async function expectDropdownValue(trigger: Locator, value: string): Promise<void> {
  await expect(trigger).toHaveAttribute('data-value', value)
}

/** 全部选项的值与可见文字（展开读完再按 Esc 收起，不改值）。 */
export async function dropdownOptions(trigger: Locator): Promise<{ value: string; label: string }[]> {
  const listbox = await open(trigger)
  const options = await listbox.locator('[role="option"]').evaluateAll((els) =>
    els.map((el) => ({ value: (el as HTMLElement).dataset.value ?? '', label: (el.textContent ?? '').trim() })),
  )
  await trigger.page().keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  return options
}

export async function dropdownLabels(trigger: Locator): Promise<string[]> {
  return (await dropdownOptions(trigger)).map((option) => option.label)
}

/** 当前选中项的可见文字（原 `option:checked` 的文字）：就是触发器里显示的值文字。 */
export function selectedLabelOf(trigger: Locator): Locator {
  return trigger.locator('.dd-value')
}

/** 菜单（`body` 下，`data-testid="<触发器 testid>-menu"`）。 */
export function menuOf(page: Page, testid: string): Locator {
  return page.getByTestId(`${testid}-menu`)
}
