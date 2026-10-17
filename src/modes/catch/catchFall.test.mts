// `catchFall.ts` 单测（19f-a，裁定 B 与 10）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CATCHER_LINE_Y, CATCH_FALL_DURATION_MS, SPAWN_Y, catchFallAppearAtMs, catchFallDurationMs, catchFallProgress, catchFallY } from './catchFall.ts'

test('常量：起点 -100、接盘线 340、下落时长 600（D197 / 19h 的唯一出处）', () => {
  assert.equal(SPAWN_Y, -100)
  assert.equal(CATCHER_LINE_Y, 340)
  assert.equal(CATCH_FALL_DURATION_MS, 600)
})

test('下落时长：物件时间 >= 时长取时长；开局不足按物件时间；0 取 1；自定义 fallMs', () => {
  assert.equal(catchFallDurationMs(5000), 600)
  assert.equal(catchFallDurationMs(600), 600)
  assert.equal(catchFallDurationMs(300), 300)
  assert.equal(catchFallDurationMs(0), 1)
  assert.equal(catchFallDurationMs(5000, 1000), 1000)
  assert.equal(catchFallDurationMs(400, 1000), 400)
  assert.equal(catchFallAppearAtMs(5000), 4400)
  assert.equal(catchFallAppearAtMs(300), 0)
  assert.equal(catchFallAppearAtMs(5000, 1000), 4000)
})

test('进度：出现时刻 0、物件时刻 1、中点 0.5；出现前钳在 0', () => {
  assert.equal(catchFallProgress(5000, 4400), 0)
  assert.equal(catchFallProgress(5000, 4700), 0.5)
  assert.equal(catchFallProgress(5000, 5000), 1)
  assert.equal(catchFallProgress(5000, 3000), 0)
  assert.ok(Math.abs(catchFallProgress(5000, 4700, 1000) - 0.7) < 1e-12)
})

test('裁定 B：越过接盘线后继续下落（不封顶、没有 judged 钳位）', () => {
  assert.equal(catchFallY(5000, 5000), CATCHER_LINE_Y)
  // 过线 250 ms：progress = 1 + 250/600
  assert.ok(Math.abs(catchFallY(1000, 1250) - (-100 + 440 * (1 + 250 / 600))) < 1e-9)
  assert.ok(catchFallY(1000, 1250) > CATCHER_LINE_Y)
  assert.ok(Math.abs(catchFallY(1000, 1250) - 523.3333333) < 1e-5)
  // 严格线性：速度 = 440 / 600 px/ms，过线前后相同
  const v = (catchFallY(1000, 1300) - catchFallY(1000, 1100)) / 200
  const v0 = (catchFallY(1000, 900) - catchFallY(1000, 800)) / 100
  assert.ok(Math.abs(v - 440 / 600) < 1e-12 && Math.abs(v0 - 440 / 600) < 1e-12)
  // 没有 judged 参数
  assert.equal(catchFallY.length, 2)
  // 起点之前钳在 SPAWN_Y
  assert.equal(catchFallY(5000, 0), SPAWN_Y)
})

test('自定义 fallMs 同时改变速度（19h 改出处时一起生效）', () => {
  assert.equal(catchFallY(5000, 4500, 1000), -100 + 440 * 0.5)
  assert.equal(catchFallY(5000, 5500, 1000), -100 + 440 * 1.5)
})
