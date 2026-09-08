// 星级计算的主线程客户端：`typeof Worker === 'undefined'` 时（Node 测试、无 Worker 环境）就地在
// 调用线程本地跑同一份计算逻辑；否则派发给 `worker.ts` 起的后台线程。两条路径跑的是完全相同的
// 代码（`registry.ts` 的 `DifficultyCalculator.calculate`／`osu/calculator.ts` 的
// `calculateOsuDifficulty`），唯一区别是有没有真实 Worker 线程可用——不是"只给测试用的简化路径"。
//
// **在途去重与结果缓存（12 号票未裁定项，本票决定）**：放在本文件内部，对调用方透明。
// 键是 `(beatmap 对象引用, mode + 排序后的 mods)`，用 `WeakMap<Beatmap, Map<string, Promise<...>>>`
// ——`WeakMap` 的第一层键保证不会因为缓存而让 `Beatmap` 对象本身失去被 GC 的资格；命中的 Promise
// **不主动过期**（成功与失败都缓存，不在 `.then`/`.catch` 里删除），因为同一个 `Beatmap` 对象在其
// 生命周期内的星级结果是纯函数、不会变化，没有需要失效的理由。
//
// 选择"客户端内部去重"而不是"留给调用方各自处理"的理由：`baseline-survey.md` R5 记录的真实事故是
// 选歌页排序比较器一帧内触发 O(N²) 次重复 worker 消息——比较器这一层的调用方不会自己记得去重（它每
// 次比较两个谱面时都是全新的调用点，没有跨调用保持状态的自然位置），把去重做成调用方各自的责任等于
// 要求每一个未来的调用方都重新发明同一个 WeakMap；做在客户端内部则任何调用方都自动受益，接口形状
// 也不需要额外参数（`calculateDifficulty(beatmap, mode, mods)` 保持这一个签名）。

import { getDifficultyCalculator } from './registry.ts'
import { snapshotControlPoints } from './beatmapWorkerSnapshot.ts'
import type { DifficultyWorkerRequest, DifficultyWorkerResponse } from './worker.ts'
import type { Beatmap } from '../beatmap/types.ts'
import type { DifficultyAttributes, RulesetId } from './types.ts'

function cacheKey(mode: RulesetId, mods: readonly string[]): string {
  return `${mode}:${[...mods].sort().join(',')}`
}

interface PendingEntry {
  resolve(attributes: DifficultyAttributes): void
  reject(error: Error): void
}

class DifficultyWorkerClient {
  private worker: object | null = null
  private nextRequestId = 1
  private readonly pending = new Map<number, PendingEntry>()
  private readonly resultCache = new WeakMap<Beatmap, Map<string, Promise<DifficultyAttributes>>>()

  calculate(beatmap: Beatmap, mode: RulesetId, mods: readonly string[] = []): Promise<DifficultyAttributes> {
    const key = cacheKey(mode, mods)

    let byKey = this.resultCache.get(beatmap)
    if (!byKey) {
      byKey = new Map()
      this.resultCache.set(beatmap, byKey)
    }

    const cached = byKey.get(key)
    if (cached) return cached

    const promise = this.dispatch(beatmap, mode, mods)
    byKey.set(key, promise)
    return promise
  }

  private dispatch(beatmap: Beatmap, mode: RulesetId, mods: readonly string[]): Promise<DifficultyAttributes> {
    if (typeof Worker === 'undefined') {
      return getDifficultyCalculator(mode).calculate(beatmap, mods) as Promise<DifficultyAttributes>
    }
    return this.dispatchToWorker(beatmap, mode, mods)
  }

  private ensureWorker(): InstanceType<typeof Worker> {
    if (this.worker === null) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })

      worker.onmessage = (event: MessageEvent<DifficultyWorkerResponse>) => {
        const entry = this.pending.get(event.data.id)
        if (!entry) return
        this.pending.delete(event.data.id)

        if (event.data.ok) entry.resolve(event.data.attributes as DifficultyAttributes)
        else entry.reject(new Error(event.data.error))
      }

      // `error` 级事件（worker 脚本本身加载失败等）：所有在途请求一起 reject，不静默丢弃。
      worker.onerror = (event: ErrorEvent) => {
        const error = new Error(event.message || 'difficulty worker failed to load or crashed')
        for (const entry of this.pending.values()) entry.reject(error)
        this.pending.clear()
      }

      this.worker = worker
    }
    return this.worker as InstanceType<typeof Worker>
  }

  private dispatchToWorker(beatmap: Beatmap, mode: RulesetId, mods: readonly string[]): Promise<DifficultyAttributes> {
    const worker = this.ensureWorker()
    const id = this.nextRequestId++
    const controlPointSnapshot = snapshotControlPoints(beatmap)

    const request: DifficultyWorkerRequest = { id, mode, mods: [...mods], beatmap, controlPointSnapshot }

    return new Promise<DifficultyAttributes>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      worker.postMessage(request)
    })
  }
}

const client = new DifficultyWorkerClient()

/**
 * 唯一对外入口：算某个模式下某个谱面（+ mods）的难度属性。内部自动去重/缓存，调用方不需要
 * 自己维护任何状态，重复调用同一个 `(beatmap, mode, mods)` 组合是安全且廉价的。
 */
export function calculateDifficulty(beatmap: Beatmap, mode: RulesetId, mods: readonly string[] = []): Promise<DifficultyAttributes> {
  return client.calculate(beatmap, mode, mods)
}
