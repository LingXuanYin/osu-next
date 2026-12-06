// #159：设备档案的纯函数与缺省订阅（见 deviceProfile.ts）。浏览器里的事件监听需要 window，单测里没有，留给浏览器侧验收。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import {
  DESKTOP_LANDSCAPE_DEFAULT,
  classifyInputProfile,
  classifyOrientation,
  computeDeviceProfile,
  currentDeviceProfile,
  deviceProfile,
  readDeviceSignals,
} from './deviceProfile.ts'

/** 假 window：只实现 `matchMedia` 与 `navigator`；`matching` 里的查询串返回 true。 */
function fakeWindow(matching: readonly string[], maxTouchPoints: number): Window {
  return {
    matchMedia: (query: string) => ({ matches: matching.includes(query) }),
    navigator: { maxTouchPoints },
  } as unknown as Window
}

test('classifyInputProfile 四种组合（粗指针 × 精确指针）：只有「粗指针且无精确指针」是触屏', () => {
  assert.equal(classifyInputProfile({ coarsePointer: true, anyFinePointer: false, maxTouchPoints: 0 }), 'touch')
  assert.equal(classifyInputProfile({ coarsePointer: true, anyFinePointer: true, maxTouchPoints: 0 }), 'desktop')
  assert.equal(classifyInputProfile({ coarsePointer: false, anyFinePointer: true, maxTouchPoints: 0 }), 'desktop')
  assert.equal(classifyInputProfile({ coarsePointer: false, anyFinePointer: false, maxTouchPoints: 0 }), 'desktop')
})

test('手机（粗指针、无精确指针、5 个触点）是触屏', () => {
  assert.equal(classifyInputProfile({ coarsePointer: true, anyFinePointer: false, maxTouchPoints: 5 }), 'touch')
})

test('带触屏的笔记本（有精确指针、10 个触点）是桌面：maxTouchPoints 不参与判断', () => {
  assert.equal(classifyInputProfile({ coarsePointer: false, anyFinePointer: true, maxTouchPoints: 10 }), 'desktop')
})

test('classifyOrientation：390×844 竖屏，844×390 横屏，800×800 正方形算横屏', () => {
  assert.equal(classifyOrientation(390, 844), 'portrait')
  assert.equal(classifyOrientation(844, 390), 'landscape')
  assert.equal(classifyOrientation(800, 800), 'landscape')
})

test('computeDeviceProfile 组合输入方式与方向，宽高原样透传', () => {
  assert.deepEqual(computeDeviceProfile({ coarsePointer: true, anyFinePointer: false, maxTouchPoints: 5 }, 390, 844), {
    input: 'touch',
    orientation: 'portrait',
    viewportWidth: 390,
    viewportHeight: 844,
  })
  assert.deepEqual(computeDeviceProfile({ coarsePointer: false, anyFinePointer: true, maxTouchPoints: 10 }, 1280, 720), {
    input: 'desktop',
    orientation: 'landscape',
    viewportWidth: 1280,
    viewportHeight: 720,
  })
})

test('readDeviceSignals 从 matchMedia 读两条指针查询，从 navigator 读触点数', () => {
  assert.deepEqual(readDeviceSignals(fakeWindow(['(pointer: coarse)'], 5)), {
    coarsePointer: true,
    anyFinePointer: false,
    maxTouchPoints: 5,
  })
  assert.deepEqual(readDeviceSignals(fakeWindow(['(any-pointer: fine)'], 10)), {
    coarsePointer: false,
    anyFinePointer: true,
    maxTouchPoints: 10,
  })
})

test('readDeviceSignals 没有 matchMedia 时两项媒体查询都为 false，触点数照读', () => {
  const win = { navigator: { maxTouchPoints: 5 } } as unknown as Window
  assert.deepEqual(readDeviceSignals(win), { coarsePointer: false, anyFinePointer: false, maxTouchPoints: 5 })
})

test('没有 window 时 deviceProfile 订阅得到缺省值（桌面、横屏、1280×720），currentDeviceProfile 同', () => {
  assert.deepEqual(DESKTOP_LANDSCAPE_DEFAULT, { input: 'desktop', orientation: 'landscape', viewportWidth: 1280, viewportHeight: 720 })
  assert.equal(get(deviceProfile), DESKTOP_LANDSCAPE_DEFAULT)
  assert.equal(currentDeviceProfile(), DESKTOP_LANDSCAPE_DEFAULT)
})
