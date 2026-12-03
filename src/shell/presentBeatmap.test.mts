// `presentBeatmap.ts` 的单测：完成通知点开后「要跳到哪个谱面集」的信箱。出处：官方 `OsuGame.PresentBeatmap`（`OsuGame.cs:704-772`）
// 经 `PerformFromScreen` 等屏幕就位再执行（`PerformFromMenuRunner.cs:70-129`）——请求发出时选歌页不一定挂着，所以请求要留存到有人接。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  requestPresentBeatmapSet,
  peekPresentRequest,
  presentRequestKeepsOverlays,
  consumePresentRequest,
  subscribePresentRequests,
  resetPresentRequestsForTest,
  peekPresentTarget,
} from './presentBeatmap.ts'

test.beforeEach(() => resetPresentRequestsForTest())

test('请求在没人订阅时也留存，直到被取走；取走之后清空', () => {
  assert.equal(peekPresentRequest(), null)
  requestPresentBeatmapSet('set-1')
  assert.equal(peekPresentRequest(), 'set-1', 'peek 不清')
  assert.equal(peekPresentRequest(), 'set-1')
  assert.equal(consumePresentRequest(), 'set-1')
  assert.equal(peekPresentRequest(), null)
  assert.equal(consumePresentRequest(), null, '取过之后再取是空')
})

test('后一个请求顶掉前一个（官方 PerformFromScreen 先 Cancel 上一个 runner，OsuGame.cs:1000）', () => {
  requestPresentBeatmapSet('set-1')
  requestPresentBeatmapSet('set-2')
  assert.equal(consumePresentRequest(), 'set-2')
})

test('订阅者在请求发出时被通知；退订之后不再通知', () => {
  const seen: Array<string | null> = []
  const unsubscribe = subscribePresentRequests(() => seen.push(peekPresentRequest()))
  requestPresentBeatmapSet('set-1')
  assert.deepEqual(seen, ['set-1'])
  unsubscribe()
  requestPresentBeatmapSet('set-2')
  assert.deepEqual(seen, ['set-1'])
})

test('keepOverlays：订阅者在通知里同步读到；取走、被不带选项的后一个请求顶掉、重置之后回到假（缺省收起浮层）', () => {
  const seen: boolean[] = []
  subscribePresentRequests(() => seen.push(presentRequestKeepsOverlays()))
  requestPresentBeatmapSet('set-1', { keepOverlays: true })
  requestPresentBeatmapSet('set-2')
  requestPresentBeatmapSet('set-3', { keepOverlays: true })
  assert.deepEqual(seen, [true, false, true])
  consumePresentRequest()
  assert.equal(presentRequestKeepsOverlays(), false, '取走即清')
  requestPresentBeatmapSet('set-4', { keepOverlays: true })
  resetPresentRequestsForTest()
  assert.equal(presentRequestKeepsOverlays(), false)
})

test('#87 目标难度与自动开局：订阅者在通知里读到 beatmapId 与 start；取走、被不带选项的后一个请求顶掉、重置之后都清空', () => {
  const seen: Array<ReturnType<typeof peekPresentTarget>> = []
  subscribePresentRequests(() => seen.push(peekPresentTarget()))
  requestPresentBeatmapSet('set-1', { beatmapId: 42, start: true })
  assert.deepEqual(seen.at(-1), { setId: 'set-1', beatmapId: 42, md5: null, start: true, keepOverlays: false })
  requestPresentBeatmapSet('set-2')
  assert.deepEqual(seen.at(-1), { setId: 'set-2', beatmapId: null, md5: null, start: false, keepOverlays: false }, '后一个请求顶掉前一个，选项不残留')
  requestPresentBeatmapSet('set-3', { beatmapId: 7, start: true })
  assert.equal(consumePresentRequest(), 'set-3')
  assert.equal(peekPresentTarget(), null, '取走即清')
  requestPresentBeatmapSet('set-4', { beatmapId: 9, start: true })
  resetPresentRequestsForTest()
  assert.equal(peekPresentTarget(), null)
})

test('#87 start 只在带了目标难度时成立（没有难度就无从「选中即开」）', () => {
  requestPresentBeatmapSet('set-1', { start: true })
  assert.deepEqual(peekPresentTarget(), { setId: 'set-1', beatmapId: null, md5: null, start: false, keepOverlays: false })
})

test('#87 目标难度也可以只给 md5（库里那张没有在线难度号时，按镜像 checksum 认）；md5 也算「有目标」，start 成立', () => {
  requestPresentBeatmapSet('set-1', { md5: 'abc', start: true })
  assert.deepEqual(peekPresentTarget(), { setId: 'set-1', beatmapId: null, md5: 'abc', start: true, keepOverlays: false })
  requestPresentBeatmapSet('set-2', { beatmapId: 5, md5: '', start: true })
  assert.deepEqual(peekPresentTarget(), { setId: 'set-2', beatmapId: 5, md5: null, start: true, keepOverlays: false })
  consumePresentRequest()
})
