// 32e 号追加票：改键第二次写入抛 DataCloneError，覆盖没有落盘（DEBTS D217）。
//
// 票面：`.scratch/rebuild/issues/32e-keybind-override-clone-error.md`。
// 机制：`KeybindsPanel.svelte` 的覆盖表是 `$state`（深代理）。第一次写入后的值经订阅赋回面板，
// 第二次写入 `{ ...overrides, [key]: slots }` 把上一项的代理数组原样带进新对象；`bindPersistence()`
// 落盘（IndexedDB put）做结构化克隆时失败。改键在内存里生效，刷新即丢。
//
// 每条用例都从真实入口出发（设置页 → 改键面板 → 真实键盘输入），各断言三件事：
//   1. IndexedDB 的 `kv` 仓里两次改动都已落盘（读仓里的内容，不依赖设置键的名字，见下）；
//   2. 刷新后界面上两次改动都在；
//   3. 全程没有页面错误（DataCloneError 是未处理的 rejection，以 pageerror 出现）。
// 用例 1、2 是票面要求的两条（全局快捷键、游玩动作）。用例 3 是同一面板里的同类写法：冲突弹窗「应用新绑定」
// 把弹窗里的 `newSlot`（深代理）写进覆盖表。修复时它一起改掉，所以也给它一条端到端。
//
// 断言用 `expect.soft` 收集、最后再判定：红的时候三个信号（没落盘 / 刷新后丢失 / 页面错误）能同时看见。
// 按键取 F7–F9（默认表里都没有绑定），避开 F1–F6、F10、F12 这些有全局绑定的键。
// 每条用例是一个新的浏览器上下文（Playwright 默认），IndexedDB 不跨用例残留。
//
// 不在本文件里写任何设置键的名字：`schema.ts` 是全仓唯一允许出现设置键字符串的地方，
// `noBareStringKeys.test.mts` 会机械核对。落盘检查因此只看 `kv` 仓里的值，递归收集其中出现过的物理键。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'

/** 读 `settings` 库 `kv` 仓里的全部值（`bindPersistence()` 写入的就是这里）。 */
async function readPersistedValues(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          try {
            const req = db.transaction('kv', 'readonly').objectStore('kv').getAll()
            req.onerror = () => {
              db.close()
              reject(req.error)
            }
            req.onsuccess = () => {
              db.close()
              resolve(req.result as unknown[])
            }
          } catch (err) {
            db.close()
            reject(err)
          }
        }
      }),
  )
}

/** 递归收集一段落盘内容里出现过的全部物理键名（槽位 `null` 跳过；不关心它属于哪个设置键）。 */
function chordKeyNames(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) chordKeyNames(item, out)
  } else if (value !== null && typeof value === 'object') {
    const keys = (value as { keys?: unknown }).keys
    if (Array.isArray(keys) && keys.every((k): k is string => typeof k === 'string')) out.push(...keys)
    else for (const item of Object.values(value)) chordKeyNames(item, out)
  }
  return out
}

/** 轮询到落盘内容包含 `want` 的全部键名，或超时。超时也不抛：返回最后读到的键名，交给 soft 断言报告。 */
async function waitForPersistedKeys(page: Page, want: readonly string[], timeoutMs = 5000): Promise<string[]> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const names = chordKeyNames(await readPersistedValues(page))
    if (want.every((k) => names.includes(k)) || Date.now() >= deadline) return names
    await page.waitForTimeout(100)
  }
}

function slotLocator(page: Page, action: string, slotIndex = 0): Locator {
  return page.locator(`[data-testid="keybinds-slot"][data-action="${action}"][data-slot-index="${slotIndex}"]`)
}

async function openKeybinds(page: Page, tab: 'ruleset' | 'global'): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await openKeybindsSubPanel(page)
  await page.getByTestId(tab === 'ruleset' ? 'keybinds-tab-ruleset' : 'keybinds-tab-global').click()
}

/** 点一个槽位，按下一个键（一次完整的按下→释放即一次捕获），等槽位文字变成新键名。 */
async function rebindSlot(page: Page, action: string, key: string, shownAs: string): Promise<void> {
  const slot = slotLocator(page, action)
  await slot.click()
  await page.keyboard.press(key)
  await expect(slot).toHaveText(shownAs)
}

test('全局快捷键：连续改两个键，两次都落盘，刷新后都在，全程无页面错误', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openKeybinds(page, 'global')

  const category = page.getByTestId('keybinds-global-category-select')
  await selectOption(category, 'general')
  await rebindSlot(page, 'selectNext', 'F8', 'F8')
  await selectOption(category, 'songSelect')
  await rebindSlot(page, 'toggleModSelection', 'F9', 'F9')

  expect
    .soft(await waitForPersistedKeys(page, ['f8', 'f9']), 'IndexedDB 应同时落盘 F8 与 F9')
    .toEqual(expect.arrayContaining(['f8', 'f9']))

  await reloadToSongSelect(page)
  await openKeybinds(page, 'global')
  await selectOption(category, 'general')
  await expect.soft(slotLocator(page, 'selectNext')).toHaveText('F8')
  await selectOption(category, 'songSelect')
  await expect.soft(slotLocator(page, 'toggleModSelection')).toHaveText('F9')

  expect(errors, '全程不应有页面错误（DataCloneError 会以 pageerror 出现）').toEqual([])
})

test('游玩动作：连续改两个键（osu! 的 leftButton、rightButton），两次都落盘，刷新后都在，全程无页面错误', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openKeybinds(page, 'ruleset') // 默认 osu!（variant 1）

  await rebindSlot(page, 'leftButton', 'F7', 'F7')
  await rebindSlot(page, 'rightButton', 'F9', 'F9')

  expect.soft(await waitForPersistedKeys(page, ['f7', 'f9']), 'IndexedDB 应同时落盘 F7 与 F9').toEqual(expect.arrayContaining(['f7', 'f9']))

  await reloadToSongSelect(page)
  await openKeybinds(page, 'ruleset')
  await expect.soft(slotLocator(page, 'leftButton')).toHaveText('F7')
  await expect.soft(slotLocator(page, 'rightButton')).toHaveText('F9')

  expect(errors, '全程不应有页面错误（DataCloneError 会以 pageerror 出现）').toEqual([])
})

test('游玩动作：冲突弹窗「应用新绑定」，两处改动都落盘，刷新后都在，全程无页面错误', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openKeybinds(page, 'ruleset')

  // osu! 的 rightButton 默认槽 0 是 X：把 leftButton 的槽 0 也改成 X，触发冲突弹窗。
  await slotLocator(page, 'leftButton').click()
  await page.keyboard.press('x')
  await expect(page.getByTestId('keybinds-conflict-dialog')).toBeVisible()
  await page.getByTestId('keybinds-conflict-apply').click()
  await expect(page.getByTestId('keybinds-conflict-dialog')).toHaveCount(0)
  await expect(slotLocator(page, 'leftButton')).toHaveText('X')
  await expect(slotLocator(page, 'rightButton')).toHaveText('(空)')

  expect
    .soft(await waitForPersistedKeys(page, ['x', 'mouseright']), 'IndexedDB 应同时落盘 leftButton=X 与 rightButton 的清空')
    .toEqual(expect.arrayContaining(['x', 'mouseright']))

  await reloadToSongSelect(page)
  await openKeybinds(page, 'ruleset')
  await expect.soft(slotLocator(page, 'leftButton')).toHaveText('X')
  await expect.soft(slotLocator(page, 'rightButton')).toHaveText('(空)')

  expect(errors, '全程不应有页面错误（DataCloneError 会以 pageerror 出现）').toEqual([])
})
