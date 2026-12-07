// #199 下载自动重试的纯逻辑：哪些失败算瞬时的、退避表、可中止的等待。
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_RETRY_DELAYS_MS, abortableSleep, isTransientFailure } from './downloadRetry.ts'
import { AllMirrorsFailedError, MirrorError } from './types.ts'

const all = (...failures: MirrorError[]): AllMirrorsFailedError => new AllMirrorsFailedError(failures)

test('退避表：2 s、5 s、10 s，三轮', () => {
  assert.deepEqual([...DEFAULT_RETRY_DELAYS_MS], [2000, 5000, 10000])
})

test('瞬时失败：网络错、超时、5xx', () => {
  assert.equal(isTransientFailure(all(new MirrorError('mino', 'network', 'x'))), true)
  assert.equal(isTransientFailure(all(new MirrorError('mino', 'timeout', 'x'))), true)
  assert.equal(isTransientFailure(all(new MirrorError('mino', 'http', 'x', 500))), true)
  assert.equal(isTransientFailure(all(new MirrorError('mino', 'http', 'x', 503))), true)
})

test('非瞬时：404 与其他 4xx、解析失败、未登录、限流、不是镜像链失败的错误', () => {
  for (const status of [400, 401, 403, 404, 410, 429]) assert.equal(isTransientFailure(all(new MirrorError('mino', 'http', 'x', status))), false, String(status))
  assert.equal(isTransientFailure(all(new MirrorError('mino', 'parse', 'x'))), false)
  assert.equal(isTransientFailure(all(new MirrorError('official', 'signedOut', 'x'))), false)
  assert.equal(isTransientFailure(all(new MirrorError('official', 'throttled', 'x'))), false)
  assert.equal(isTransientFailure(all()), false)
  assert.equal(isTransientFailure(new Error('boom')), false)
  assert.equal(isTransientFailure(new DOMException('Aborted', 'AbortError')), false)
})

test('混合：只要有一家是瞬时失败就算（另一家的 404 不代表这个集合不存在）', () => {
  assert.equal(isTransientFailure(all(new MirrorError('mino', 'http', 'x', 404), new MirrorError('osudirect', 'network', 'y'))), true)
})

test('abortableSleep：到点完成；取消时立刻拒绝并清掉计时器', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const done = abortableSleep(1000, new AbortController().signal)
    let settled = false
    void done.then(() => (settled = true))
    mock.timers.tick(999)
    await new Promise((r) => setImmediate(r))
    assert.equal(settled, false)
    mock.timers.tick(1)
    await done

    const controller = new AbortController()
    const pending = abortableSleep(1000, controller.signal)
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    await assert.rejects(abortableSleep(1000, controller.signal), { name: 'AbortError' }, '已经取消的信号直接拒绝')
  } finally {
    mock.timers.reset()
  }
})
