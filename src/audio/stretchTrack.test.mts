// 33 段 D 补丁：时间伸缩的 worker 出错时，`stretchTrack` 的拒绝原因会经游玩屏的错误条显示给用户，所以按界面语言取文案；`message` 是英文。
// 期望值是 d6a19616 之前的原文 `时间伸缩的 worker 出错：${event.message}`，不是从被测代码推出来的。

import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { stretchTrack } from './stretchTrack.ts'
import { errorText } from '../i18n/localizedError.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { ChunkLoadError, isChunkLoadFailure } from '../engine/chunkLoadFailure.ts'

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

/** 脚本取不到（Worker 脚本 404）：`error` 是普通的 Event，没有 message（335，探针在 Chromium 上核对过）。 */
class MissingScriptWorker {
  onmessage: unknown = null
  onerror: ((event: Event) => void) | null = null
  postMessage(): void {
    queueMicrotask(() => this.onerror?.(new Event('error')))
  }
  terminate(): void {}
}

/** 等不到结果就以失败结束，而不是挂住：`node --test` 默认没有单测超时，挂起的拒绝会让整个单测进程挂住。 */
function settleWithin<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${ms} ms 内没有结束（挂起）`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

test('worker 脚本取不到（Worker 脚本 404）：拒绝为 ChunkLoadError，交给刷新提示，不走 undefined 文案', async () => {
  ;(globalThis as { Worker?: unknown }).Worker = MissingScriptWorker
  const error = await settleWithin(
    stretchTrack({} as BaseAudioContext, fakeTrack, 1.5).then(
      () => null,
      (reason: unknown) => reason,
    ),
    5000,
  )
  assert.ok(error instanceof ChunkLoadError, '应当以 ChunkLoadError 拒绝')
  assert.equal(isChunkLoadFailure(error), true)
})

/** message 为空串的 ErrorEvent：没有可以显示的原因，和取不到脚本一样交给刷新提示（335 修复轮，判断改成 `!message`）。 */
class EmptyMessageWorker {
  onmessage: unknown = null
  onerror: ((event: { message: string }) => void) | null = null
  postMessage(): void {
    queueMicrotask(() => this.onerror?.({ message: '' }))
  }
  terminate(): void {}
}

test('worker 出错但 message 为空串：同样拒绝为 ChunkLoadError，不走带空文字的「worker 出错」文案', async () => {
  ;(globalThis as { Worker?: unknown }).Worker = EmptyMessageWorker
  const error = await settleWithin(
    stretchTrack({} as BaseAudioContext, fakeTrack, 1.5).then(
      () => null,
      (reason: unknown) => reason,
    ),
    5000,
  )
  assert.ok(error instanceof ChunkLoadError, '应当以 ChunkLoadError 拒绝')
  assert.equal(isChunkLoadFailure(error), true)
})
