// 38f：screenshot.ts 的单测——文件名与重名序号、取帧来源的登记、存下来之后的通知。
// 官方出处：`osu.Game/Graphics/ScreenshotManager.cs:148`（文件名 `osu_{yyyy-MM-dd_HH-mm-ss}.png`）、`:191-211`（重名加 `-i`，i 从 1 起）、
// `:171-179`（存完往通知里推一条「截图已保存」）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { canTakeScreenshot, captureCanvasPng, createScreenshotNameBook, registerScreenshotSource, screenshotFileName, takeScreenshot } from './screenshot.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

test('文件名：osu_yyyy-MM-dd_HH-mm-ss.png，本地时间，各段补零（ScreenshotManager.cs:148）', () => {
  assert.equal(screenshotFileName(new Date(2026, 10, 10, 7, 5, 9), new Set()), 'osu_2026-11-10_07-05-09.png')
  assert.equal(screenshotFileName(new Date(2027, 0, 2, 23, 59, 0), new Set()), 'osu_2027-01-02_23-59-00.png')
})

test('重名：同一秒再来一张加 -1，再来加 -2（ScreenshotManager.cs:191-211，i 从 1 起）', () => {
  const taken = new Set<string>()
  const at = new Date(2026, 10, 10, 7, 5, 9)
  const first = screenshotFileName(at, taken)
  taken.add(first)
  const second = screenshotFileName(at, taken)
  taken.add(second)
  const third = screenshotFileName(at, taken)
  assert.equal(first, 'osu_2026-11-10_07-05-09.png')
  assert.equal(second, 'osu_2026-11-10_07-05-09-1.png')
  assert.equal(third, 'osu_2026-11-10_07-05-09-2.png')
})

test('名册：reserve 记下用过的名字，之后同一秒的不重复', () => {
  const book = createScreenshotNameBook()
  const at = new Date(2026, 10, 10, 7, 5, 9)
  assert.equal(book.reserve(at), 'osu_2026-11-10_07-05-09.png')
  assert.equal(book.reserve(at), 'osu_2026-11-10_07-05-09-1.png')
  assert.equal(book.reserve(new Date(2026, 10, 10, 7, 5, 10)), 'osu_2026-11-10_07-05-10.png')
})

test('没有登记取帧来源（画面上没有游戏画布）：不能截图；登记之后可以，取消登记又不行', () => {
  assert.equal(canTakeScreenshot(), false)
  const unregister = registerScreenshotSource(async () => new Blob(['x']))
  assert.equal(canTakeScreenshot(), true)
  unregister()
  assert.equal(canTakeScreenshot(), false)
})

test('取消登记只取消自己那一份：后登记的来源不被先登记的取消掉', () => {
  const unregisterA = registerScreenshotSource(async () => new Blob(['a']))
  const unregisterB = registerScreenshotSource(async () => new Blob(['b']))
  unregisterA()
  assert.equal(canTakeScreenshot(), true, '来源 B 还在')
  unregisterB()
  assert.equal(canTakeScreenshot(), false)
})

test('takeScreenshot：取一帧、按文件名下载、再推一条「截图已保存」通知', async () => {
  const unregister = registerScreenshotSource(async () => new Blob(['png-bytes'], { type: 'image/png' }))
  const downloads: Array<{ name: string; size: number }> = []
  const notices: string[] = []
  try {
    await takeScreenshot({
      now: () => new Date(2026, 10, 10, 7, 5, 9),
      names: createScreenshotNameBook(),
      download: (blob, name) => downloads.push({ name, size: blob.size }),
      notify: (message) => notices.push(message),
    })
  } finally {
    unregister()
  }
  assert.deepEqual(downloads, [{ name: 'osu_2026-11-10_07-05-09.png', size: 9 }])
  assert.equal(notices.length, 1)
  assert.match(notices[0]!, /截图已保存/)
  assert.match(notices[0]!, /osu_2026-11-10_07-05-09\.png/)
})

test('captureCanvasPng：先渲染这一帧、再在同一个任务里取位图（WebGL 缓冲区在任务结束后清空）', async () => {
  const order: string[] = []
  const canvas = {
    toBlob(callback: (blob: Blob | null) => void, type: string) {
      order.push(`toBlob:${type}`)
      callback(new Blob(['x'], { type }))
    },
  }
  const blob = await captureCanvasPng(canvas, () => order.push('render'))
  assert.deepEqual(order, ['render', 'toBlob:image/png'], '渲染必须在取位图之前，且两者之间没有让出')
  assert.equal(blob?.type, 'image/png')
})

test('takeScreenshot：取不到帧（来源给 null）时不下载，通知说明失败', async () => {
  const unregister = registerScreenshotSource(async () => null)
  const downloads: string[] = []
  const notices: string[] = []
  try {
    await takeScreenshot({
      now: () => new Date(2026, 10, 10, 7, 5, 9),
      names: createScreenshotNameBook(),
      download: (_blob, name) => downloads.push(name),
      notify: (message) => notices.push(message),
    })
  } finally {
    unregister()
  }
  assert.deepEqual(downloads, [])
  assert.equal(notices.length, 1)
  assert.match(notices[0]!, /截图失败/)
})

test('takeScreenshot：通知文字随界面语言（en 下是英文，参数照常代入）', async () => {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.language, 'en')
  const notices: string[] = []
  const deps = {
    now: () => new Date(2026, 10, 10, 7, 5, 9),
    names: createScreenshotNameBook(),
    download: () => undefined,
    notify: (message: string) => notices.push(message),
  }
  const unregisterOk = registerScreenshotSource(async () => new Blob(['x'], { type: 'image/png' }))
  try {
    await takeScreenshot(deps)
  } finally {
    unregisterOk()
  }
  const unregisterFail = registerScreenshotSource(async () => null)
  try {
    await takeScreenshot(deps)
  } finally {
    unregisterFail()
    resetSettingsStoreForTest()
  }
  assert.deepEqual(notices, ['Screenshot saved: osu_2026-11-10_07-05-09.png', 'Screenshot failed: no image available'])
})
