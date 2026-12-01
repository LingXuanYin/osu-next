// 36：右上角 mod 显示与回放齿轮的竖向位置。期望值照官方手写，不从实现推：
//   `HUDOverlay.cs:137-148`（TopRightElements：Margin 10、Spacing 10、垂直 FillFlow，里面是 ModDisplay）、`:270-273`（Y = 最低的右上元素的底边，夹在 [0, DrawHeight − 组高]）、
//   `ModDisplay.cs:25,103-104`（图标缩放 0.6、`AsOrdered`）、`ModIcon.cs:35`（图标 80 × 80）、`ReplaySettingsOverlay.cs:111`（齿轮 Y = 组的绘制底边）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { displayModsOf, topRightGroupHeight, topRightGroupY, topRightGroupBottom, modDisplayPitch } from './modDisplayModel.ts'

test('图标一个 48 单位高（80 × 0.6）；没有 mod 时组高为 0', () => {
  assert.equal(topRightGroupHeight(0), 0)
  assert.equal(topRightGroupHeight(1), 48)
  assert.equal(topRightGroupHeight(5), 48)
})

test('AsOrdered：先按类型枚举序（降难度、增难度、转换、自动化、娱乐、系统），再按缩写', () => {
  const shown = displayModsOf('osu', ['HD', 'HR', 'DT', 'EZ', 'NF']).map((m) => m.acronym)
  // EZ、NF 是降难度；HR 是增难度；DT、HD 是增难度——HD 与 DT、HR 同类，同类内按缩写：DT < HD < HR。
  assert.deepEqual(shown, ['EZ', 'NF', 'DT', 'HD', 'HR'])
})

test('目录里没有的缩写不画（回放可能带着旧版本存下的 mod）', () => {
  assert.deepEqual(displayModsOf('osu', ['HR', 'ZZ']).map((m) => m.acronym), ['HR'])
})

test('组的 Y：最低的右上元素的底边，夹在 [0, 画布高 − 组高]（HUDOverlay.cs:270-273）', () => {
  // 1280 × 720：u = 0.9375，画布 1365.33 × 768；准确率框底边 54 px = 57.6 单位。
  assert.equal(topRightGroupY(57.6, 768, 48), 57.6)
  assert.equal(topRightGroupY(null, 768, 48), 0)
  // 夹上限：画布高 − 组高 = 720。
  assert.equal(topRightGroupY(900, 768, 48), 720)
  // 画布高 − 组高 ≤ 0：不走夹取，回 0（`DrawHeight - TopRightElements.DrawHeight > 0` 为假）。
  assert.equal(topRightGroupY(30, 40, 48), 0)
  // 负值夹到 0。
  assert.equal(topRightGroupY(-5, 768, 48), 0)
})

test('组的底边 = Y + 外边距 10 + 组高；没有 mod 时只有外边距', () => {
  assert.equal(topRightGroupBottom(57.6, 0), 67.6)
  assert.equal(topRightGroupBottom(57.6, 2), 57.6 + 10 + 48)
})

test('图标间距：展开 5、收起 −25（ModDisplay.cs:128-138），相邻图标的左缘相距 48 + 间距', () => {
  assert.equal(modDisplayPitch(true), 53)
  assert.equal(modDisplayPitch(false), 23)
})
