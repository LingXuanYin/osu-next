import test from 'node:test'
import assert from 'node:assert/strict'
import { FpsCounter } from './fpsCounter.ts'

test('FpsCounter：60 帧均匀分布在 1 秒窗口内，读数约 60fps', () => {
  const counter = new FpsCounter(1000)
  for (let i = 0; i < 60; i++) counter.markRender(i * (1000 / 60))
  const sample = counter.sample(999)
  assert.ok(Math.abs(sample.renderFps - 60) < 1, `期望约 60fps，实得 ${sample.renderFps}`)
})

test('FpsCounter：render 与 raf 两个读数互相独立', () => {
  const counter = new FpsCounter(1000)
  for (let i = 0; i < 30; i++) counter.markRender(i * (1000 / 30))
  for (let i = 0; i < 60; i++) counter.markRaf(i * (1000 / 60))
  const sample = counter.sample(999)
  assert.ok(Math.abs(sample.renderFps - 30) < 1)
  assert.ok(Math.abs(sample.rafFps - 60) < 1)
})

test('FpsCounter：超出窗口的旧时间戳被丢弃，读数只反映最近一秒', () => {
  const counter = new FpsCounter(1000)
  // 先在 t=0 附近打一堆帧，然后时间跳到很远之后，只在新窗口里打 10 帧。
  for (let i = 0; i < 100; i++) counter.markRender(i * 5)
  for (let i = 0; i < 10; i++) counter.markRender(10000 + i * 100)
  const sample = counter.sample(10999)
  assert.ok(Math.abs(sample.renderFps - 10) < 1, `旧帧应该被裁掉，实得 ${sample.renderFps}`)
})

test('FpsCounter：没有任何帧时读数为 0', () => {
  const counter = new FpsCounter(1000)
  assert.deepEqual(counter.sample(0), { renderFps: 0, rafFps: 0 })
})
