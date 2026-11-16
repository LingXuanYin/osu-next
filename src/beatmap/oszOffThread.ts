// 124 / F-01：.osz 解包与谱面解析的主线程客户端。有 Worker 时派给 `oszWorker.ts`，主线程只收结果（解出的字节是转移过来的，不拷贝）；
// 没有 Worker（Node 单测）、或 Worker 坏了时，走调用方给的同线程回退（`osz.ts` 的分块解压，照样按字节预算让出）。
// Worker 坏了的处理与 `difficulty/workerClient.ts` 同一套：在途请求改走回退，不 reject；同一会话最多重建一次，再坏就永久回退。

import type { Beatmap } from './types.ts'
import { normalizeArchiveName, rehydrateParsedBeatmap, type EntrySelector, type OszWorkerRequest, type OszWorkerResponse, type OszWorkerResult } from './oszWorkerProtocol.ts'

type RequestBody =
  | { readonly op: 'unzip'; readonly data: Uint8Array; readonly selector: EntrySelector }
  | { readonly op: 'parse'; readonly bytes: Uint8Array }
  | { readonly op: 'parseEntry'; readonly data: Uint8Array; readonly name: string }

interface Pending {
  /** 收到 Worker 的结果：解码后交给调用方。 */
  settle(result: OszWorkerResult): void
  reject(error: Error): void
  /** Worker 坏掉时改走同线程路径，结果直接交给调用方。 */
  fallback(): void
}

class OszWorkerClient {
  private worker: Worker | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private rebuilds = 0
  private down = false

  run<T>(body: RequestBody, decode: (result: OszWorkerResult) => T, inThread: () => Promise<T>): Promise<T> {
    if (typeof Worker === 'undefined' || this.down) return inThread()
    let worker: Worker
    try {
      worker = this.ensureWorker()
    } catch {
      this.down = true
      return inThread()
    }
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        settle: (result) => {
          try {
            resolve(decode(result))
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        },
        reject,
        fallback: () => void inThread().then(resolve, reject),
      })
      // 输入是拷贝过去的（不转移）：调用方手里的归档字节之后可能还要用（选歌页同一份原始字节既取背景、又解析难度）。
      worker.postMessage({ id, ...body } as OszWorkerRequest)
    })
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./oszWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<OszWorkerResponse>) => {
      const entry = this.pending.get(event.data.id)
      if (!entry) return
      this.pending.delete(event.data.id)
      if (event.data.ok) entry.settle(event.data.result)
      else entry.reject(new Error(event.data.error))
    }
    worker.onerror = () => this.fail(worker)
    worker.onmessageerror = () => this.fail(worker)
    this.worker = worker
    return worker
  }

  private fail(worker: Worker): void {
    if (this.worker !== worker) return
    this.worker = null
    worker.terminate()
    const entries = [...this.pending.values()]
    this.pending.clear()
    for (const entry of entries) entry.fallback()
    if (this.rebuilds >= 1) this.down = true
    else this.rebuilds += 1
  }
}

const client = new OszWorkerClient()

function filesOf(result: OszWorkerResult): Record<string, Uint8Array> {
  if (result.kind !== 'files') throw new Error('osz worker: expected files')
  return result.files
}

function parsedOf(result: OszWorkerResult): Beatmap | null {
  if (result.kind !== 'parsed') throw new Error('osz worker: expected a parsed beatmap')
  return result.parsed ? rehydrateParsedBeatmap(result.parsed) : null
}

/** 解出 `selector` 选中的条目。`inThread` 是没有 Worker 时的同线程做法。 */
export function unzipOffThread(data: Uint8Array, selector: EntrySelector, inThread: () => Promise<Record<string, Uint8Array>>): Promise<Record<string, Uint8Array>> {
  return client.run({ op: 'unzip', data, selector }, filesOf, inThread)
}

/** 解析一份 `.osu` 的字节。 */
export function parseOsuOffThread(bytes: Uint8Array, inThread: () => Promise<Beatmap>): Promise<Beatmap> {
  return client.run(
    { op: 'parse', bytes },
    (result) => {
      const beatmap = parsedOf(result)
      if (!beatmap) throw new Error('osz worker: parse returned nothing')
      return beatmap
    },
    inThread,
  )
}

/** 只解出归档里名为 `name` 的那一个 `.osu` 并解析；找不到返回 null。 */
export function parseEntryOffThread(data: Uint8Array, name: string, inThread: () => Promise<Beatmap | null>): Promise<Beatmap | null> {
  return client.run({ op: 'parseEntry', data, name: normalizeArchiveName(name) }, parsedOf, inThread)
}
