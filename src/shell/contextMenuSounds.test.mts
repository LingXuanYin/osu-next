// 44 段 C（C6 右键菜单）：打开与关闭该响什么。官方 `OsuContextMenu.AnimateOpen`（`OsuContextMenu.cs:40-46`）：菜单从关到开且样本开着（`PlaySamples && !WasOpened`）时
// 先播点击感的 `menu-open-select`、再经 `OsuMenu.AnimateOpen`（`OsuMenu.cs:68-75`）播 `menu-open`；`AnimateClose`（`OsuMenu.cs:77-86`）仅在开着的菜单关闭时播 `menu-close`。
// 框架 `Menu.State` 的 setter 在值没变时直接返回（`Menu.cs:238-239`），所以重复的 `Open()` / `Close()` 不会再触发。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contextMenuSoundsOnChange } from './contextMenuSounds.ts'

test('关 → 开：先点击感、再打开音（官方两个样本都播）', () => {
  assert.deepEqual(contextMenuSoundsOnChange(false, true), ['contextMenuClick', 'contextMenuOpen'])
})

test('开 → 关：关闭音一次', () => {
  assert.deepEqual(contextMenuSoundsOnChange(true, false), ['contextMenuClose'])
})

test('状态没变（开 → 开：再次右键只换位置；关 → 关）：什么都不播', () => {
  assert.deepEqual(contextMenuSoundsOnChange(true, true), [])
  assert.deepEqual(contextMenuSoundsOnChange(false, false), [])
})
