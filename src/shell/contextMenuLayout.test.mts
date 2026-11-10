// 43r：右键菜单的落点（`contextMenuLayout.ts`）。期望值是照 framework `ContextMenuContainer.UpdateAfterChildren`
// （`osu-framework` @ `pinned-framework-2026.629.0`，`ContextMenuContainer.cs:119-133`）手算的字面值，不调实现自己的算式：
//   菜单左上角落在指针处；右 / 下越界就往回移「越界量」，但移动量最多一个菜单宽 / 高；左 / 上为负时往回补，同样最多一个菜单宽 / 高。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeContextMenu } from './contextMenuLayout.ts'

const VIEWPORT = { width: 1000, height: 700 }
const MENU = { width: 200, height: 120 }

test('放得下：左上角就是指针', () => {
  assert.deepEqual(placeContextMenu({ x: 300, y: 200 }, MENU, VIEWPORT), { left: 300, top: 200 })
})

test('右边越界：往左移越界量（900 + 200 − 1000 = 100 ⇒ 800）', () => {
  assert.deepEqual(placeContextMenu({ x: 900, y: 200 }, MENU, VIEWPORT), { left: 800, top: 200 })
})

test('下边越界：往上移越界量（650 + 120 − 700 = 70 ⇒ 580）', () => {
  assert.deepEqual(placeContextMenu({ x: 300, y: 650 }, MENU, VIEWPORT), { left: 300, top: 580 })
})

test('右下角：两个方向各自移，菜单的右 / 下沿贴齐视口（990 + 200 − 1000 = 190 ⇒ 800；699 + 120 − 700 = 119 ⇒ 580）', () => {
  assert.deepEqual(placeContextMenu({ x: 990, y: 699 }, MENU, VIEWPORT), { left: 800, top: 580 })
})

test('移动量最多一个菜单宽 / 高：视口比菜单还窄时不会把菜单推过头', () => {
  // 视口 150 宽：越界量 = 100 + 200 − 150 = 150，上限是菜单宽 200，不触顶 ⇒ 100 − 150 = −50；
  // 随后「为负往回补」补 min(50, 200) = 50 ⇒ 0。
  assert.deepEqual(placeContextMenu({ x: 100, y: 0 }, MENU, { width: 150, height: 700 }), { left: 0, top: 0 })
})

test('越界量超过菜单宽时，移动量封顶在菜单宽', () => {
  // 视口 100 宽、指针 x = 400：越界量 = 400 + 200 − 100 = 500，封顶 200 ⇒ 200；不为负，不再补。
  assert.deepEqual(placeContextMenu({ x: 400, y: 0 }, MENU, { width: 100, height: 700 }), { left: 200, top: 0 })
})

test('指针在视口之外（负坐标）：往回补，封顶一个菜单宽 / 高', () => {
  assert.deepEqual(placeContextMenu({ x: -50, y: -30 }, MENU, VIEWPORT), { left: 0, top: 0 })
  assert.deepEqual(placeContextMenu({ x: -500, y: 0 }, MENU, VIEWPORT), { left: -300, top: 0 })
})
