// 32c 第一阶段：抽屉内 Tab / Shift+Tab 的循环（纯函数）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextFocusIndex } from './drawerFocus.ts'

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
