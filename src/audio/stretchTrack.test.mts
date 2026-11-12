// 33 段 D 补丁：时间伸缩的 worker 出错时，`stretchTrack` 的拒绝原因会经游玩屏的错误条显示给用户，所以按界面语言取文案；`message` 是英文。
// 期望值是 d6a19616 之前的原文 `时间伸缩的 worker 出错：${event.message}`，不是从被测代码推出来的。

import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { stretchTrack } from './stretchTrack.ts'
import { errorText } from '../i18n/localizedError.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

const realWorker = (globalThis as { Worker?: unknown }).Worker

afterEach(() => {
  ;(globalThis as { Worker?: unknown }).Worker = realWorker
  resetSettingsStoreForTest()
})

/** 起来就出错的 worker：`postMessage` 之后在下一个微任务里触发 `onerror`。 */
class FailingWorker {
  onmessage: unknown = null
  onerror: ((event: { message: string }) => void) | null = null
  terminated = false
  postMessage(): void {
    queueMicrotask(() => this.onerror?.({ message: 'Uncaught Error: boom' }))
  }
  terminate(): void {
    this.terminated = true
  }
}

const fakeTrack = { numberOfChannels: 1, sampleRate: 44100, getChannelData: () => new Float32Array(8) } as unknown as AudioBuffer

test('worker 出错：拒绝原因 message 是英文，界面文案 zh 逐字等于原中文，en 取英文', async () => {
  ;(globalThis as { Worker?: unknown }).Worker = FailingWorker
  const error = await stretchTrack({} as BaseAudioContext, fakeTrack, 1.5).then(
    () => null,
    (reason: unknown) => reason,
  )
  assert.ok(error instanceof Error, '应当以 Error 拒绝')
  assert.equal(error.message, 'Time-stretch worker error: Uncaught Error: boom')
  assert.equal(errorText(error), '时间伸缩的 worker 出错：Uncaught Error: boom')
  setSetting(SETTINGS_SCHEMA.language, 'en')
  assert.equal(errorText(error), 'Time-stretch worker error: Uncaught Error: boom')
})
