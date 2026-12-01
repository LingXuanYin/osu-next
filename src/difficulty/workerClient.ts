// 星级计算的主线程客户端：`typeof Worker === 'undefined'` 时（Node 测试、无 Worker 环境）就地在
// 调用线程本地跑同一份计算逻辑；否则派发给 `worker.ts` 起的后台线程。两条路径跑的是完全相同的
// 代码（`registry.ts` 的 `DifficultyCalculator.calculate`／`osu/calculator.ts` 的
// `calculateOsuDifficulty`），唯一区别是有没有真实 Worker 线程可用——不是"只给测试用的简化路径"。
//
// **34b 第二修复轮：原先这里有一段"在途去重与结果缓存"（`WeakMap<Beatmap, Map<string, Promise>>`，
// 键是 beatmap 对象引用），本轮删掉了，理由记录在这里而不是留一段死代码：**
//   - 全仓唯一调用 `calculateDifficulty`（经 `SongSelect.svelte` 的 `calculateStarRating`）的路径
//     是 `beatmap/osz.ts` 的 `buildDifficultyMeta`，而它只在 `loadOsz`/`loadOszNarrow` 解析出
//     **全新** `Beatmap` 对象后调用一次——`parser.ts` 的 `parseBeatmap` 每次都返回新对象，
//     所以以对象引用为键的缓存在真实路径上永远只有一层 `Map`（大小恒为 1），从未命中过。
//   - 选歌页星级的排序/展示读的是 `library.meta` 里已经落盘的 `DifficultyMeta.starRating`
//     （`songSelectFilter.ts`、`SongSelect.svelte` 的 `row.diff`/`selected.diff`），不会重复调用
//     `calculateDifficulty`——当初设想用来防的"排序比较器一帧内 O(N²) 次重复请求"这个场景，在现在
//     这条接线下根本不存在。
//   - 真正需要处理的并发场景（同一次 `reconcileLibrary`/`importOszFiles` 内多个难度各自请求一次）
//     天然是"各自不同的 beatmap 对象、各自一次请求"，缓存帮不上忙；`pending`（in-flight 请求→
//     worker 消息 id 的映射）已经足够支撑正确性，不需要额外一层结果缓存。

import { getDifficultyCalculator } from './registry.ts'
import { snapshotControlPoints } from './beatmapWorkerSnapshot.ts'
import { ArchiveBeatmapCache, type ArchiveDifficultyOutcome, type ArchiveDifficultyRequest } from './archiveDifficulty.ts'
import { createChunkGate } from './chunkYield.ts'
import type { DifficultyWorkerArchiveRequest, DifficultyWorkerMessage, DifficultyWorkerRequest, DifficultyWorkerResponse } from './worker.ts'
import type { Beatmap } from '../beatmap/types.ts'
import { ControlPointInfo } from '../beatmap/controlPoints.ts'
import type { DifficultyAttributes, RulesetId } from './types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

interface PendingEntry {
  /** 收到 worker 的结果（`DifficultyWorkerResponse.attributes`）。 */
  settle(payload: unknown): void
  reject(error: Error): void
  /** 34b 第二修复轮：worker `error`/`messageerror` 之后，在途请求要能重新走主线程回退路径
   *  算出正确结果（不是简单 reject）——闭包里留着原始入参。 */
  fallback(): void
}

/**
 * 256：测试拖慢点。页面全局 `__owWorkerPostHooks.difficulty`（只有测试用 `addInitScript` 注入，生产页面上不存在）存在时，发给难度 Worker 的
 * **每一条**消息都交给它：`hook(message, send)`，由它决定何时调 `send()` 真正发出。不看消息形状——协议加新消息种类或改名，拖慢点照样覆盖，
 * 不会像原先猴补丁 `Worker.prototype.postMessage` 按形状挑那样静默漏掉。生产路径的代价是一次全局属性读取。
 */
function postToDifficultyWorker(worker: InstanceType<typeof Worker>, message: DifficultyWorkerMessage): void {
  const hook = __OW_TEST_HOOKS__ ? (globalThis as { __owWorkerPostHooks?: { difficulty?: (message: unknown, send: () => void) => void } }).__owWorkerPostHooks?.difficulty : undefined
  if (hook === undefined) worker.postMessage(message)
  else hook(message, () => worker.postMessage(message))
}

class DifficultyWorkerClient {
  private worker: object | null = null
  private nextRequestId = 1
  private readonly pending = new Map<number, PendingEntry>()
  /** 34b 第二修复轮（leader 裁定）：worker `error`/`messageerror` 之后丢弃坏 worker，
   *  同一会话最多重建一次——第一次崩溃后允许 `ensureWorker()` 再 `new` 一个；如果新的也崩溃，
   *  `workerPermanentlyDown` 置真，此后与"没有 Worker"环境完全一样，永久走主线程回退，
   *  不再尝试构造新 Worker（避免对一个持续 404/被 CSP 拦截的脚本无限重试）。 */
  private workerRebuildCount = 0
  private workerPermanentlyDown = false
  /** 250：没有 Worker、或 Worker 坏掉之后，归档直算在主线程上用的那一份解析缓存（与 worker 里的那份是同一段代码，各管各的）。 */
  private inThreadArchive = new ArchiveBeatmapCache()

  calculate(beatmap: Beatmap, mode: RulesetId, mods: readonly string[] = [], modSettings?: SelectedModSettings): Promise<DifficultyAttributes> {
    return this.dispatch(beatmap, mode, mods, modSettings)
  }

  /** 仅供测试用：`client` 是模块级单例，同一个 `node --test` 进程里多条测试共用同一个实例——
   *  不重置的话，前一条测试留下的 `workerRebuildCount`/`workerPermanentlyDown` 会污染后一条。
   *  生产代码从不调用这个方法。 */
  resetForTest(): void {
    ;(this.worker as InstanceType<typeof Worker> | null)?.terminate?.()
    this.worker = null
    this.pending.clear()
    this.workerRebuildCount = 0
    this.workerPermanentlyDown = false
    this.inThreadArchive = new ArchiveBeatmapCache()
  }

  /** 250：归档直算。主线程只发字节（或只发键），只收属性；谱面对象只在算它的线程里。 */
  calculateFromArchive(request: ArchiveDifficultyRequest): Promise<ArchiveDifficultyOutcome> {
    const plain = plainArchiveRequest(request)
    const inThread = (): Promise<ArchiveDifficultyOutcome> => this.inThreadArchive.calculate(plain, createChunkGate())
    if (typeof Worker === 'undefined' || this.workerPermanentlyDown) return inThread()
    const worker = this.ensureWorker()
    const id = this.nextRequestId++
    return new Promise<ArchiveDifficultyOutcome>((resolve, reject) => {
      this.pending.set(id, { settle: (payload) => resolve(payload as ArchiveDifficultyOutcome), reject, fallback: () => void inThread().then(resolve, reject) })
      // 字节是拷贝过去的（不转移）：worker 坏掉时在途请求要拿同一份字节在主线程上重算。
      postToDifficultyWorker(worker, { id, kind: 'archive', request: plain } satisfies DifficultyWorkerArchiveRequest)
    })
  }

  /** 250：丢掉键以 `prefix` 开头的解析结果（两份缓存都丢）。worker 按消息顺序处理，先发出的请求留下的结果也会被丢掉。 */
  forgetArchive(prefix: string): void {
    this.inThreadArchive.forget(prefix)
    if (this.worker !== null) postToDifficultyWorker(this.worker as InstanceType<typeof Worker>, { kind: 'forget', prefix } satisfies DifficultyWorkerMessage)
  }

  private dispatch(beatmap: Beatmap, mode: RulesetId, mods: readonly string[], modSettings: SelectedModSettings | undefined): Promise<DifficultyAttributes> {
    if (typeof Worker === 'undefined' || this.workerPermanentlyDown) {
      return DifficultyWorkerClient.fallbackCompute(beatmap, mode, mods, modSettings)
    }
    return this.dispatchToWorker(beatmap, mode, mods, modSettings)
  }

  /** 与"没有 Worker"环境同一条主线程回退路径——`error`/`messageerror` 之后重算在途请求、
   *  以及 `workerPermanentlyDown` 之后的所有后续请求，都经这里，保证得到与走 worker 时相同的
   *  正确结果，而不是把"worker 坏了"泄漏成调用方看到的 reject。 */
  private static fallbackCompute(beatmap: Beatmap, mode: RulesetId, mods: readonly string[], modSettings: SelectedModSettings | undefined): Promise<DifficultyAttributes> {
    return getDifficultyCalculator(mode).calculate(beatmap, mods, modSettings) as Promise<DifficultyAttributes>
  }

  /** 34b 第二修复轮：`error`/`messageerror` 共用同一套处理——丢弃坏 worker、把所有在途请求转去
   *  主线程回退路径重算（不是 reject），并按"同一会话最多重建一次"决定要不要允许下一次
   *  `ensureWorker()` 再 `new` 一个。 */
  private handleWorkerFailure(worker: object): void {
    if (this.worker !== worker) return // 迟到的旧 worker 事件，此后已经创建了新的，不要互相覆盖
    this.worker = null
    ;(worker as InstanceType<typeof Worker>).terminate?.()

    const entries = [...this.pending.values()]
    this.pending.clear()
    for (const entry of entries) entry.fallback()

    if (this.workerRebuildCount >= 1) this.workerPermanentlyDown = true
    else this.workerRebuildCount += 1
  }

  private ensureWorker(): InstanceType<typeof Worker> {
    if (this.worker === null) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })

      worker.onmessage = (event: MessageEvent<DifficultyWorkerResponse>) => {
        const entry = this.pending.get(event.data.id)
        if (!entry) return
        this.pending.delete(event.data.id)

        if (event.data.ok) entry.settle(event.data.attributes)
        else entry.reject(new Error(event.data.error))
      }

      // `error` 级事件（worker 脚本本身加载失败等）与 `messageerror`（收到的消息本身无法被结构化
      // 克隆复原）都代表这个 worker 已经不可信——34b 修复轮（核实方 7.1）发现过只 reject 在途请求、
      // 从不重置 `this.worker` 的版本会让后续请求永久 pending
      // （`.tmp/verify-34b-node/deadworker.tmp.mts` 复现）；34b 第二修复轮（leader 裁定）进一步要求
      // 在途与后续请求都改走与"没有 Worker"相同的主线程回退路径算出正确结果，而不是让调用方看到
      // reject——`handleWorkerFailure` 就是这条统一路径。
      worker.onerror = () => this.handleWorkerFailure(worker)
      worker.onmessageerror = () => this.handleWorkerFailure(worker)

      this.worker = worker
    }
    return this.worker as InstanceType<typeof Worker>
  }

  private dispatchToWorker(beatmap: Beatmap, mode: RulesetId, mods: readonly string[], modSettings: SelectedModSettings | undefined): Promise<DifficultyAttributes> {
    const worker = this.ensureWorker()
    const id = this.nextRequestId++
    const request = buildWorkerRequest(id, beatmap, mode, mods, modSettings)

    return new Promise<DifficultyAttributes>((resolve, reject) => {
      this.pending.set(id, {
        settle: (payload) => resolve(payload as DifficultyAttributes),
        reject,
        fallback: () => void DifficultyWorkerClient.fallbackCompute(beatmap, mode, mods, modSettings).then(resolve, reject),
      })
      postToDifficultyWorker(worker, request)
    })
  }
}

// 34b 号票（U12 首次真机验证发现）：`beatmap.controlPoints`（`ControlPointInfo` 实例）的
// `_groups` 数组里，每个 `ControlPointGroup` 在**实例字段**（不是原型方法）上持有
// `onAdded`/`onRemoved` 两个闭包（`controlPoints.ts` 的 `groupAt`/`ControlPointGroup`
// 构造函数）。结构化克隆遇到原型方法会静默丢弃（`beatmapWorkerSnapshot.ts` 头注释描述的
// 那种情形），但遇到实例自身持有的函数值会直接同步抛 `DataCloneError`——`postMessage` 的
// 调用点在 `new Promise` 执行器内部，同步抛出等价于返回一个被 reject 的 Promise，而
// `SongSelect.svelte` 的 `calculateStarRating` 又把这个 reject 吞成 0，界面只会静默显示
// 0.00★，看不出任何错误（2026-09-13 实测：`DataCloneError: ... addToTypedList(e) could not
// be cloned`）。worker 收到消息后从不读 `request.beatmap.controlPoints`——它整个用随消息
// 一起发的 `controlPointSnapshot` 重建一份新实例（`worker.ts` 的
// `rehydrateBeatmapControlPoints`），所以这里发送的 `beatmap.controlPoints` 字段本就是
// "发了也不会被用"的占位，换成一个全新的空 `ControlPointInfo()`（没有任何 group、没有任何
// 闭包）即可安全结构化克隆，不影响 worker 侧的实际计算结果。
//
// 抽成独立导出函数（34b 修复轮，核实方指出"没有单测钉住 postMessage 消息体的结构化克隆安全性，
// 所以 DataCloneError 一直漏到真机浏览器才现形"——`workerClient.test.mts` 头注释与本文件旧版
// `dispatchToWorker` 内联构造消息体、Node 测试从不触达这条路径是根因）。抽出来之后
// `workerClient.test.mts` 用 Node 内建的 `structuredClone()` 直接跑这份消息体，不需要真的起一个
// Worker/浏览器，就能在 `npm run check` 这一层挡住"以后又有别的字段无法结构化克隆"的同类回归——
// 包括把 `controlPoints` 占位改回原始 `beatmap.controlPoints` 这种回退（这条正是修复前的真实故障）。
export function buildWorkerRequest(id: number, beatmap: Beatmap, mode: RulesetId, mods: readonly string[], modSettings?: SelectedModSettings): DifficultyWorkerRequest {
  return {
    id,
    mode,
    mods: [...mods],
    ...plainModSettings(modSettings),
    beatmap: { ...beatmap, controlPoints: new ControlPointInfo() },
    controlPointSnapshot: snapshotControlPoints(beatmap),
  }
}

/** 22i：逐层展开成原生对象——调用方可能传进 Svelte `$state` 的深代理（`App.svelte` 的 `screen`），Proxy 不能被结构化克隆（同 `mods` 的展开）。 */
function plainModSettings(modSettings: SelectedModSettings | undefined): { modSettings?: SelectedModSettings } {
  return modSettings === undefined ? {} : { modSettings: Object.fromEntries(Object.entries(modSettings).map(([acronym, values]) => [acronym, { ...values }])) }
}

/** 250：归档直算的消息体，同 `buildWorkerRequest` 的展开（mods 与设置值可能是代理）。 */
export function plainArchiveRequest(request: ArchiveDifficultyRequest): ArchiveDifficultyRequest {
  const { modSettings: _settings, ...rest } = request
  return { ...rest, mods: [...request.mods], ...plainModSettings(request.modSettings) }
}

const client = new DifficultyWorkerClient()

/**
 * 唯一对外入口：算某个模式下某个谱面（+ mods）的难度属性。worker 不可用或已被判定永久崩溃
 * （见 `workerPermanentlyDown`）时退回主线程同步计算，调用方不需要关心走的是哪条路径。
 * 34b 第二修复轮：不再做结果缓存/去重（理由见文件头），每次调用都会发起一次真实计算——
 * 调用方若需要避免重复调用，自己按需保存返回的 Promise。
 */
export function calculateDifficulty(beatmap: Beatmap, mode: RulesetId, mods: readonly string[] = [], modSettings?: SelectedModSettings): Promise<DifficultyAttributes> {
  return client.calculate(beatmap, mode, mods, modSettings)
}

/**
 * 250：从归档字节直接算一个难度的属性（`archiveDifficulty.ts`）。worker 不可用时在主线程上算，worker 坏掉时在途请求改走主线程，
 * 同 `calculateDifficulty`。`archive: null` 的请求在这一侧没有解析结果时回 `not-cached`，调用方带上字节再发一次。
 */
export function calculateDifficultyFromArchive(request: ArchiveDifficultyRequest): Promise<ArchiveDifficultyOutcome> {
  return client.calculateFromArchive(request)
}

/** 250：丢掉键以 `prefix` 开头的解析结果（集合被删除 / 被替换，D162）。 */
export function forgetArchiveDifficulties(prefix: string): void {
  client.forgetArchive(prefix)
}

/** 仅供测试用——见 `DifficultyWorkerClient.resetForTest` 头注释。 */
export function __resetDifficultyWorkerClientForTest(): void {
  client.resetForTest()
}
