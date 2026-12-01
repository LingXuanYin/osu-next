// #31 下载：把响应体流式读进内存，按 `Content-Length` 报进度，最后交出一个 `File`（直接喂现有的导入入口）。
//
// 不设总时限（SayoBot 实测 2.7 MB 要 177–247 s）；停滞超时由调用方每收到一块数据就 `touch()` 一次来重置。
// 响应体开头必须是 zip 的 `PK`：镜像偶尔在 HTTP 200 里给一页错误页，导入不该吃下它。

import { MirrorError, type MirrorId } from './types.ts'

export interface ReadBodyOptions {
  readonly mirror: MirrorId
  readonly onProgress?: (received: number, total: number | null) => void
  /** 每收到一块数据（含响应头到达）调用：重置停滞计时。 */
  readonly touch?: () => void
}

function contentLength(res: Response): number | null {
  const raw = res.headers.get('content-length')
  if (raw === null) return null
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

const isZip = (chunk: Uint8Array): boolean => chunk.length >= 2 && chunk[0] === 0x50 && chunk[1] === 0x4b

export async function readBody(res: Response, options: ReadBodyOptions): Promise<Blob> {
  const { mirror, onProgress, touch } = options
  const total = contentLength(res)
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let received = 0

  const accept = (chunk: Uint8Array<ArrayBuffer>): void => {
    if (chunks.length === 0 && !isZip(chunk)) throw new MirrorError(mirror, 'parse', `${mirror}: response is not a .osz archive`)
    chunks.push(chunk)
    received += chunk.length
    touch?.()
    onProgress?.(received, total)
  }

  if (res.body === null) {
    accept(new Uint8Array(await res.arrayBuffer()))
  } else {
    const reader = res.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value.length > 0) accept(value as Uint8Array<ArrayBuffer>)
      }
    } catch (error) {
      void reader.cancel().catch(() => undefined)
      throw error
    }
  }

  if (received === 0) throw new MirrorError(mirror, 'parse', `${mirror}: empty response`)
  // 走了内容编码时 Content-Length 是压缩后的大小，读到的是解压后的，不比较。
  if (total !== null && received < total && !res.headers.has('content-encoding')) {
    throw new MirrorError(mirror, 'network', `${mirror}: response ended early (${received} of ${total} bytes)`)
  }
  return new Blob(chunks, { type: 'application/x-osu-beatmap-archive' })
}
