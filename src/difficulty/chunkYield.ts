// 让出闸门：把"在难度计算的循环里插一次 `await`"这件事对数值结果完全透明。
//
// **构造性保证**：闸门只能在两次完整外层迭代之间触发（本仓库里"外层迭代"= 处理完一个
// `DifficultyHitObject` 对所有 skill 的 `process()` 调用之后），不能在算一个物件的过程中触发——
// 调用方（`osu/calculator.ts` 等）只在整条 `for (const dho of hitObjects) { ...process...}` 循环
// 的每一轮末尾调用一次 `gate.tick()`，绝不在单个 evaluator 内部插入。这样"要不要真的让出"这个
// 运行时决定就与"算出来的数字对不对"完全解耦：让出前后 skill 内部状态（`currentStrain` 等纯局部
// 变量）不会被任何其他代码路径读写，因为每次计算调用都持有自己独立的一组 skill 实例。
//
// **闸门本身不是"主线程冻结问题的解法"**：单次外层迭代本身可能任意昂贵（例如某个物件的历史回溯
// 扫描退化到 O(n)），没有任何让出频率能解决这个问题；真正的解法是把整个计算搬到 worker 线程本身
// （`worker.ts`），闸门只是让"同一份计算逻辑在没有真实 Worker 的环境（Node 测试）里也不会长时间
// 独占事件循环太久"这条路径不至于太差。这条表述以此为准，不要复述"闸门=解法"这个已被证伪的说法
// （14 号票草稿 §2.5 记录了这条更正的出处）。

export interface ChunkGate {
  tick(): Promise<void>
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * 创建一个真实生产环境用的闸门：每 `checkIntervalIterations` 次迭代才检查一次已经过去的墙钟时间，
 * 超过 `budgetMs` 才真正 `await` 一次宏任务——避免每次迭代都付出一次 Promise 调度的开销。
 */
export function createChunkGate(checkIntervalIterations = 512, budgetMs = 8): ChunkGate {
  let iterationsSinceCheck = 0
  let lastYieldAt = Date.now()

  return {
    async tick(): Promise<void> {
      iterationsSinceCheck++
      if (iterationsSinceCheck < checkIntervalIterations) return

      iterationsSinceCheck = 0
      const elapsed = Date.now() - lastYieldAt
      if (elapsed < budgetMs) return

      await yieldToEventLoop()
      lastYieldAt = Date.now()
    },
  }
}

/** 从不真正让出——测试基线（"没有让出时的结果"）以及不值得分片的小谱面场景。 */
export const NEVER_YIELD_GATE: ChunkGate = { tick: () => Promise.resolve() }

/** 每次迭代都强制真正让出一次事件循环——测试"最激进的让出频率也不改变数值结果"这条构造性保证。 */
export const ALWAYS_YIELD_GATE: ChunkGate = { tick: () => yieldToEventLoop() }
