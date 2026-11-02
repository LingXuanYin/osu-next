import { test } from 'node:test'
import assert from 'node:assert/strict'
import { storyboardCanvasAspect, videoAlpha } from './storyboardVideo.ts'

// 官方出处（pinned-b11b274d）：
//   DrawableStoryboardVideo.cs:56  视频初始 Alpha = 0
//   DrawableStoryboardVideo.cs:68  BeginAbsoluteSequence(Video.StartTime)
//   DrawableStoryboardVideo.cs:72  FadeIn(500)
//   DrawableStoryboardVideo.cs:74-75  BeginDelayedSequence(Duration - 500) → FadeOut(500)，即终点前 500 ms 开始淡出
//   缺省缓动 Easing.None 是线性（TransformableExtensions.cs:291、:307；DefaultEasingFunction.cs:43-44 的 default 分支返回 time）。

const FADE_MS = 500

test('videoAlpha：起点之前与起点处都是 0（Alpha = 0，淡入从 StartTime 开始）', () => {
  assert.equal(videoAlpha(999, 1000, 10_000), 0)
  assert.equal(videoAlpha(1000, 1000, 10_000), 0)
})

test('videoAlpha：淡入 500 ms 线性，满 500 ms 后为 1（DrawableStoryboardVideo.cs:72）', () => {
  assert.equal(videoAlpha(1000 + FADE_MS / 2, 1000, 10_000), 0.5)
  assert.equal(videoAlpha(1000 + FADE_MS, 1000, 10_000), 1)
  assert.equal(videoAlpha(1000 + 3000, 1000, 10_000), 1)
})

test('videoAlpha：淡出从终点前 500 ms 开始，终点时为 0，之后保持 0（DrawableStoryboardVideo.cs:74-75）', () => {
  const start = 1000
  const duration = 10_000
  const fadeOutStart = start + duration - FADE_MS // 10500
  assert.equal(videoAlpha(fadeOutStart, start, duration), 1)
  assert.equal(videoAlpha(fadeOutStart + FADE_MS / 2, start, duration), 0.5)
  assert.equal(videoAlpha(start + duration, start, duration), 0)
  assert.equal(videoAlpha(start + duration + 5000, start, duration), 0)
})

test('videoAlpha：时长未知（null）时只有淡入，没有淡出（本仓决定，官方 Duration 未知时的行为未核）', () => {
  assert.equal(videoAlpha(1000 + FADE_MS / 2, 1000, null), 0.5)
  assert.equal(videoAlpha(1000 + FADE_MS, 1000, null), 1)
  assert.equal(videoAlpha(1000 + 10_000_000, 1000, null), 1)
})

test('storyboardCanvasAspect：非宽屏且有非视频元素时 4:3（DrawableStoryboard.cs:66-70）', () => {
  assert.equal(storyboardCanvasAspect({ widescreen: false, onlyVideo: false }), 4 / 3)
})

test('storyboardCanvasAspect：WidescreenStoryboard 为真时 16:9（DrawableStoryboard.cs:70）', () => {
  assert.equal(storyboardCanvasAspect({ widescreen: true, onlyVideo: false }), 16 / 9)
})

test('storyboardCanvasAspect：只含视频元素（含空故事板）时 16:9（DrawableStoryboard.cs:68 onlyHasVideoElements）', () => {
  assert.equal(storyboardCanvasAspect({ widescreen: false, onlyVideo: true }), 16 / 9)
})
