import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeBackgroundVisual,
  selectBackgroundVisual,
  DEFAULT_BLUR_LEVEL,
  DEFAULT_DIM_LEVEL,
  LOADING_BLUR_AMOUNT,
  RESULTS_BACKGROUND_BLUR,
  RESULTS_BACKGROUND_BRIGHTNESS,
  RESULTS_BACKGROUND_FADE_MS,
  USER_BLUR_FACTOR,
  videoTimeSecondsFor,
  videoNeedsResync,
  videoShouldPlay,
  VIDEO_DRIFT_CORRECTION_THRESHOLD_SECONDS,
} from './backgroundVisuals.ts'
import { guessVideoMimeType } from '../../beatmap/videoExtensions.ts'

test('官方默认值：dim 0.7、blur 0', () => {
  assert.equal(DEFAULT_DIM_LEVEL, 0.7)
  assert.equal(DEFAULT_BLUR_LEVEL, 0)
})

test('loading 相位：忽略用户设置，dim 恒 0、blur 恒为固定档 15', () => {
  const v1 = computeBackgroundVisual('loading', 0.7, 0)
  assert.deepEqual(v1, { dimOpacity: 0, blurPx: LOADING_BLUR_AMOUNT })

  // 即便用户把 dim/blur 调到极端值，loading 相位也不受影响——这是"忽略用户设置"这条官方语义
  // 本身要测的东西，不是同一个断言换个数字。
  const v2 = computeBackgroundVisual('loading', 1, 1)
  assert.deepEqual(v2, { dimOpacity: 0, blurPx: LOADING_BLUR_AMOUNT })
})

test('playing 相位、默认设置：dim 0.7、blur 0', () => {
  const v = computeBackgroundVisual('playing', DEFAULT_DIM_LEVEL, DEFAULT_BLUR_LEVEL)
  assert.deepEqual(v, { dimOpacity: 0.7, blurPx: 0 })
})

test('playing 相位：blur = userBlurLevel * USER_BLUR_FACTOR(25)', () => {
  const v = computeBackgroundVisual('playing', 0.7, 0.4)
  assert.equal(v.blurPx, 0.4 * USER_BLUR_FACTOR)
  assert.equal(v.blurPx, 10)
})

test('playing 相位：dim/blur 可调、覆盖全区间', () => {
  assert.deepEqual(computeBackgroundVisual('playing', 0, 0), { dimOpacity: 0, blurPx: 0 })
  assert.deepEqual(computeBackgroundVisual('playing', 1, 1), { dimOpacity: 1, blurPx: 25 })
})

test('脏值夹紧：超出 [0,1] 或非有限数不会外溢到覆盖层/滤镜参数', () => {
  assert.deepEqual(computeBackgroundVisual('playing', 1.5, -0.2), { dimOpacity: 1, blurPx: 0 })
  assert.deepEqual(computeBackgroundVisual('playing', Number.NaN, Number.POSITIVE_INFINITY), {
    dimOpacity: 0,
    blurPx: 25,
  })
})

test('已知视频扩展名 → MIME，覆盖官方 VIDEO_EXTENSIONS 全集', () => {
  assert.equal(guessVideoMimeType('video.mp4'), 'video/mp4')
  assert.equal(guessVideoMimeType('video.mov'), 'video/quicktime')
  assert.equal(guessVideoMimeType('video.avi'), 'video/x-msvideo')
  assert.equal(guessVideoMimeType('video.flv'), 'video/x-flv')
  assert.equal(guessVideoMimeType('video.mpg'), 'video/mpeg')
  assert.equal(guessVideoMimeType('video.wmv'), 'video/x-ms-wmv')
  assert.equal(guessVideoMimeType('video.m4v'), 'video/mp4')
  assert.equal(guessVideoMimeType('video.txt'), null)
})

test('videoTimeSecondsFor：按 videoOffsetMs 平移，结果夹到 >= 0', () => {
  assert.equal(videoTimeSecondsFor(5000, 0), 5)
  assert.equal(videoTimeSecondsFor(5000, 1000), 4)
  // 谱面时间还没追上视频起点（offset 为负、或时间本身还在负数前奏区间）时停在第一帧，不报负数。
  assert.equal(videoTimeSecondsFor(500, 1000), 0)
  assert.equal(videoTimeSecondsFor(-2000, 0), 0)
})

test('videoNeedsResync：只在漂移超过阈值时要求纠正', () => {
  assert.equal(videoNeedsResync(10, 10.1), false)
  assert.equal(videoNeedsResync(10, 10 + VIDEO_DRIFT_CORRECTION_THRESHOLD_SECONDS + 0.01), true)
  assert.equal(videoNeedsResync(10, 10 - VIDEO_DRIFT_CORRECTION_THRESHOLD_SECONDS - 0.01), true)
})

test('videoShouldPlay：时钟未播放时恒不播放', () => {
  assert.equal(videoShouldPlay(false, 5000, 0, false), false)
  assert.equal(videoShouldPlay(false, 5000, 0, true), false)
})

test('videoShouldPlay：视频已播完（ended）时恒不播放——即便时钟仍在走，防止 play() 把已结束的视频拽回 0 造成循环重启', () => {
  assert.equal(videoShouldPlay(true, 120_000, 0, true), false)
})

test('videoShouldPlay：谱面时间还没追上视频起点（正 offset 或负数前奏）时不播放，防止反复被 seek 拽回 0 抖动', () => {
  assert.equal(videoShouldPlay(true, 500, 1000, false), false)
  assert.equal(videoShouldPlay(true, -2000, 0, false), false)
})

test('videoShouldPlay：正常播放中——时钟在跑、目标时间已到、视频未播完——才播放', () => {
  assert.equal(videoShouldPlay(true, 5000, 0, false), true)
  assert.equal(videoShouldPlay(true, 1000, 1000, false), true) // 恰好追到起点（>= 0 取等）
})

test('选歌页压暗恒为 0.1，揭示与否都不变（SongSelect.cs:846）', () => {
  assert.equal(selectBackgroundVisual({ blurEnabled: false, revealActive: false }).dimOpacity, 0.1)
  assert.equal(selectBackgroundVisual({ blurEnabled: true, revealActive: true }).dimOpacity, 0.1)
})

test('选歌页模糊：开关打开且未揭示时为固定 20，不可调（SongSelect.cs:853）', () => {
  assert.deepEqual(selectBackgroundVisual({ blurEnabled: true, revealActive: false }), { dimOpacity: 0.1, blurPx: 20 })
})

test('选歌页模糊：开关关闭时恒为 0', () => {
  assert.deepEqual(selectBackgroundVisual({ blurEnabled: false, revealActive: false }), { dimOpacity: 0.1, blurPx: 0 })
})

test('选歌页模糊：揭示中清零（即便开关开着），松开后回到开关对应的值', () => {
  assert.deepEqual(selectBackgroundVisual({ blurEnabled: true, revealActive: true }), { dimOpacity: 0.1, blurPx: 0 })
  assert.deepEqual(selectBackgroundVisual({ blurEnabled: false, revealActive: true }), { dimOpacity: 0.1, blurPx: 0 })
  assert.deepEqual(selectBackgroundVisual({ blurEnabled: true, revealActive: false }), { dimOpacity: 0.1, blurPx: 20 })
})

test('99 结算页背景：模糊 10、颜色乘 Gray(0.5)、进场 250 ms（官方 ResultsScreen.cs:42、:399-402）', () => {
  assert.equal(RESULTS_BACKGROUND_BLUR, 10)
  assert.equal(RESULTS_BACKGROUND_BRIGHTNESS, 0.5)
  assert.equal(RESULTS_BACKGROUND_FADE_MS, 250)
})
