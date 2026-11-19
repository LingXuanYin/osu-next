// 32c 第一阶段：抽屉内 Tab / Shift+Tab 的循环（纯函数）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXCLUDED_ANCESTOR_SELECTOR, FOCUSABLE_SELECTOR, focusableWithin, nextFocusIndex } from './drawerFocus.ts'

test('Tab：从最后一个回到第一个，其余逐个向后', () => {
  assert.equal(nextFocusIndex(3, 0, false), 1)
  assert.equal(nextFocusIndex(3, 1, false), 2)
  assert.equal(nextFocusIndex(3, 2, false), 0)
})

test('Shift+Tab：从第一个回到最后一个，其余逐个向前', () => {
  assert.equal(nextFocusIndex(3, 2, true), 1)
  assert.equal(nextFocusIndex(3, 1, true), 0)
  assert.equal(nextFocusIndex(3, 0, true), 2)
})

test('焦点不在这组元素里：Tab 去第一个，Shift+Tab 去最后一个', () => {
  assert.equal(nextFocusIndex(5, -1, false), 0)
  assert.equal(nextFocusIndex(5, -1, true), 4)
})

test('没有可聚焦元素：返回 -1', () => {
  assert.equal(nextFocusIndex(0, -1, false), -1)
  assert.equal(nextFocusIndex(0, 0, true), -1)
})

test('只有一个元素：Tab 与 Shift+Tab 都停在它上面', () => {
  assert.equal(nextFocusIndex(1, 0, false), 0)
  assert.equal(nextFocusIndex(1, 0, true), 0)
})

test('连按 30 次 Tab 与 30 次 Shift+Tab：下标始终在范围内，且与模运算一致（对应 e2e 的验收）', () => {
  const count = 7
  let index = 0
  for (let i = 0; i < 30; i++) {
    index = nextFocusIndex(count, index, false)
    assert.ok(index >= 0 && index < count)
  }
  assert.equal(index, 30 % count)
  for (let i = 0; i < 30; i++) {
    index = nextFocusIndex(count, index, true)
    assert.ok(index >= 0 && index < count)
  }
  assert.equal(index, (((30 % count) - 30) % count + count) % count)
})

// E-15：快捷操作里的两个外链（带 href 的 a）也要在抽屉的 Tab 循环里：焦点陷阱只轮询 FOCUSABLE_SELECTOR，漏了它们键盘就够不到。
test('FOCUSABLE_SELECTOR 含带 href 的链接', () => {
  assert.ok(FOCUSABLE_SELECTOR.split(',').map((s) => s.trim()).includes('a[href]'))
})

// 253 E-N1：inert 子树里的元素（缺省值时的「恢复默认」按钮槽位）不进循环，否则 focus() 静默无效、Tab 卡死。
test('focusableWithin 跳过 hidden 与 inert 子树里的元素', () => {
  const el = (name: string, excluded: boolean): HTMLElement =>
    ({ name, closest: (selector: string) => (excluded && selector === EXCLUDED_ANCESTOR_SELECTOR ? {} : null) }) as unknown as HTMLElement
  const items = [el('search', false), el('language-select', false), el('revert-in-inert-slot', true), el('toggle', false)]
  const root = { querySelectorAll: () => items } as unknown as HTMLElement
  assert.deepEqual(
    focusableWithin(root).map((e) => (e as unknown as { name: string }).name),
    ['search', 'language-select', 'toggle'],
  )
  assert.match(EXCLUDED_ANCESTOR_SELECTOR, /\[inert\]/)
  assert.match(EXCLUDED_ANCESTOR_SELECTOR, /\[hidden\]/)
})
