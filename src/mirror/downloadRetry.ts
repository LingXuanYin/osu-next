// #199 下载自动重试：哪些失败值得再试、退避多久、等待怎么被取消。纯逻辑，不碰 DOM；计时器取自全局 `setTimeout`（单测用假时钟）。
//
// 只重试瞬时失败：网络错、超时、5xx。404 与其他 4xx（被拒、限流、不存在）、响应不是 `.osz`、用户取消都不重试：再试一遍也是同一个结果。
// 浏览器里两家镜像的错误响应都没有 CORS 头，403 / 404 也表现成 `network`（`mirrorClient.ts` 文件头），分不出来，所以「集合已被镜像撤下」这种情况会白等一轮重试才失败。
// 一轮 = 走一遍镜像链（`mirrorClient.download`）；轮与轮之间退避。

import { AllMirrorsFailedError, type MirrorError } from './types.ts'

/** 三轮自动重试前各等多久（毫秒）：2 s、5 s、10 s。 */
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [2000, 5000, 10000]

const isTransientMirrorError = (failure: MirrorError): boolean => failure.kind === 'network' || failure.kind === 'timeout' || (failure.kind === 'http' && failure.status !== null && failure.status >= 500)

/**
 * 这次下载失败值得再试一轮吗。镜像链里只要有一家是瞬时失败就算：另一家的 404 只说明那一家没有，不说明这个集合不存在。
 * 不是「所有镜像都失败了」形状的错误（导入的、没想到的）不重试。
 */
export function isTransientFailure(error: unknown): boolean {
  return error instanceof AllMirrorsFailedError && error.failures.some(isTransientMirrorError)
}

/** 等 `ms` 毫秒；`signal` 一旦取消就立刻拒绝（`AbortError`）并清掉计时器。 */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
