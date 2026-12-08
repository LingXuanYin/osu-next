// #159：设备档案的纯函数与缺省订阅（见 deviceProfile.ts）。浏览器里的事件监听需要 window，单测里没有，留给浏览器侧验收。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import {
  DESKTOP_LANDSCAPE_DEFAULT,
  classifyInputProfile,
  classifyOrientation,
  computeDeviceProfile,
  createDeviceProfileStore,
  currentDeviceProfile,
  deviceProfile,
  readDeviceSignals,
} from './deviceProfile.ts'
import type { DeviceProfile } from './deviceProfile.ts'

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

type Hook = () => void

function addHook(table: Map<string, Set<Hook>>, key: string, hook: Hook): void {
  const set = table.get(key) ?? new Set<Hook>()
  set.add(hook)
  table.set(key, set)
}

function removeHook(table: Map<string, Set<Hook>>, key: string, hook: Hook): void {
  table.get(key)?.delete(hook)
}

function fireHooks(table: Map<string, Set<Hook>>, key: string): void {
  for (const hook of [...(table.get(key) ?? [])]) hook()
}

/**
 * 假 window（createDeviceProfileStore 的接缝）：`resize` / `orientationchange` 等监听记在一张表里；
 * `matchMedia` 返回的查询对象把 change 监听记在按查询串分的另一张表里。
 * 测试用 `resize` / `setMatch` 改状态并派发，用 `registered()` 看当前挂着哪些监听。
 */
function fakeBrowserWindow(init: { width: number; height: number; maxTouchPoints: number; matching: readonly string[] }) {
  const events = new Map<string, Set<Hook>>()
  const queries = new Map<string, Set<Hook>>()
  const matches = new Map<string, boolean>(init.matching.map((query): [string, boolean] => [query, true]))
  const win = {
    innerWidth: init.width,
    innerHeight: init.height,
    navigator: { maxTouchPoints: init.maxTouchPoints },
    addEventListener(type: string, hook: Hook): void {
      addHook(events, type, hook)
    },
    removeEventListener(type: string, hook: Hook): void {
      removeHook(events, type, hook)
    },
    matchMedia(query: string) {
      return {
        get matches(): boolean {
          return matches.get(query) ?? false
        },
        addEventListener(_type: string, hook: Hook): void {
          addHook(queries, query, hook)
        },
        removeEventListener(_type: string, hook: Hook): void {
          removeHook(queries, query, hook)
        },
      }
    },
  }
  return {
    window: win as unknown as Window,
    /** 改视口尺寸并派发 `type`（缺省 resize）。 */
    resize(width: number, height: number, type = 'resize'): void {
      win.innerWidth = width
      win.innerHeight = height
      fireHooks(events, type)
    },
    /** 改某条查询的结果，并派发它的 change。 */
    setMatch(query: string, value: boolean): void {
      matches.set(query, value)
      fireHooks(queries, query)
    },
    /** 当前挂着的全部监听：事件名，或「查询串:change」；排序后返回。 */
    registered(): string[] {
      const names = [...events].flatMap(([type, set]) => [...set].map(() => type))
      const queryNames = [...queries].flatMap(([query, set]) => [...set].map(() => `${query}:change`))
      return [...names, ...queryNames].sort()
    },
  }
}

test('createDeviceProfileStore：订阅即得当前值；resize、orientationchange、指针查询变化后重算；取消订阅后监听全部移除', () => {
  const fake = fakeBrowserWindow({ width: 390, height: 844, maxTouchPoints: 5, matching: ['(pointer: coarse)'] })
  const store = createDeviceProfileStore(fake.window)
  const seen: DeviceProfile[] = []
  const unsubscribe = store.subscribe((profile) => {
    seen.push(profile)
  })

  assert.deepEqual(seen.at(-1), { input: 'touch', orientation: 'portrait', viewportWidth: 390, viewportHeight: 844 })
  assert.deepEqual(fake.registered(), ['(any-pointer: fine):change', '(pointer: coarse):change', 'orientationchange', 'resize'])

  fake.resize(844, 390) // 横过来，派发 resize
  assert.deepEqual(seen.at(-1), { input: 'touch', orientation: 'landscape', viewportWidth: 844, viewportHeight: 390 })

  fake.resize(390, 844, 'orientationchange') // 转回竖屏，派发 orientationchange
  assert.deepEqual(seen.at(-1), { input: 'touch', orientation: 'portrait', viewportWidth: 390, viewportHeight: 844 })

  fake.setMatch('(any-pointer: fine)', true) // 插上鼠标：有了精确指针，算桌面
  assert.equal(seen.at(-1)?.input, 'desktop')

  unsubscribe()
  assert.deepEqual(fake.registered(), [])
})
