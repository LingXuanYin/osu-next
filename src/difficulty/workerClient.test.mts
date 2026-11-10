// `calculateDifficulty`（`workerClient.ts` 的唯一对外入口）：Node 测试环境天然没有全局 `Worker`
// （`typeof Worker === 'undefined'`，见文件头注释与本票报告），所以这里跑的就是生产环境在无 Worker
// 场景下会走的同一条 fallback 路径——不是"简化版测试替身"。
//
// **34b 第二修复轮 changedExistingAssertions**：`workerClient.ts` 删掉了"以 beatmap 对象引用为键"
// 的结果缓存（真实路径上从不命中，见该文件文件头理由）——下面把原先断言"重复调用返回同一个 Promise
// 引用"的四条用例改成断言"重复调用各自独立派发、但算出的数值仍然一致"，不再断言 Promise 引用相等。
// 这是本票（34b 第二修复轮）的内部架构决定，不是官方行为——没有 ppy 源码出处。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import { calculateDifficulty, buildWorkerRequest, __resetDifficultyWorkerClientForTest } from './workerClient.ts'
import { calculateOsuDifficulty } from './osu/calculator.ts'
import type { RulesetId } from './types.ts'

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./osu/fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

function loadModeFixture(mode: RulesetId, name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./${mode}/fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('Node 环境（无全局 Worker）下 calculateDifficulty 就地退回同步计算，结果与直接调用 calculateOsuDifficulty 一致', async () => {
  assert.equal(typeof Worker, 'undefined', '本测试假设跑在无 Worker 环境——如果这条断言失败，说明测试环境变了，下面的"fallback 路径"验证前提不成立')
  const beatmap = loadFixture('very-fast-slider')
  const viaClient = await calculateDifficulty(beatmap, 'osu', [])
  const direct = await calculateOsuDifficulty(beatmap, [])
  assert.deepEqual(viaClient, direct)
})

test('同一个 beatmap 对象 + 同一个 mode/mods 重复调用各自独立派发（不再共享 Promise 引用），但算出的数值一致', async () => {
  const beatmap = loadFixture('nan-slider')
  const p1 = calculateDifficulty(beatmap, 'osu', ['HD'])
  const p2 = calculateDifficulty(beatmap, 'osu', ['HD'])
  assert.notEqual(p1, p2, '删掉缓存后不应该再返回同一个 Promise 引用')
  assert.deepEqual(await p1, await p2)
})

test('mods 顺序不影响计算结果（["DT","HD"] 与 ["HD","DT"] 算出同样的数值）', async () => {
  const beatmap = loadFixture('nan-slider')
  const r1 = await calculateDifficulty(beatmap, 'osu', ['DT', 'HD'])
  const r2 = await calculateDifficulty(beatmap, 'osu', ['HD', 'DT'])
  assert.deepEqual(r1, r2)
})

test('不同 mods 组合各自算出不同结果，不会互相污染（nomod 与 DT 的结果应不同）', async () => {
  const beatmap = loadFixture('nan-slider')
  const nomod = await calculateDifficulty(beatmap, 'osu', [])
  const dt = await calculateDifficulty(beatmap, 'osu', ['DT'])
  assert.notEqual(nomod.starRating, dt.starRating)
})

test('不同 beatmap 对象引用（即便内容相同）各自独立计算，算出同样的数值', async () => {
  const beatmapA = loadFixture('nan-slider')
  const beatmapB = loadFixture('nan-slider') // 内容相同，但 parseBeatmap 每次都产出新对象
  assert.notEqual(beatmapA, beatmapB)
  const resultA = await calculateDifficulty(beatmapA, 'osu', [])
  const resultB = await calculateDifficulty(beatmapB, 'osu', [])
  assert.deepEqual(resultA, resultB)
})

// ---- 34b 修复轮：postMessage 消息体的结构化克隆安全性 --------------------------------------------
// 核实方指出：`worker.test.mts` 直接调用 `handleDifficultyWorkerRequest`，从不经过
// `structuredClone`/`postMessage`，而 Node 测试环境天然没有全局 `Worker`（见上面 `typeof Worker`
// 断言），所以 `dispatchToWorker` 这条真正会被 `postMessage` 结构化克隆的路径此前完全没有单测覆盖
// ——这正是 2026-09-13 `DataCloneError` 一路漏到真机浏览器才现形的根因。这里把 `buildWorkerRequest`
// 抽出来之后可以脱离真实 Worker，直接用 Node 内建的 `structuredClone()` 验证消息体本身可以被
// 结构化克隆，对四个模式、含边界谱面（NaN 滑条、零长度滑条、极快滑条）的组合逐一跑一遍。
test('buildWorkerRequest 产出的消息体可以被 structuredClone 安全克隆（osu! 四份边界/常规谱面）', () => {
  for (const name of ['diffcalc-test', 'nan-slider', 'very-fast-slider', 'zero-length-sliders']) {
    const beatmap = loadFixture(name)
    const request = buildWorkerRequest(1, beatmap, 'osu', [])
    assert.doesNotThrow(() => structuredClone(request), `fixture ${name} 的消息体应该能被 structuredClone 安全克隆`)
  }
})

test('buildWorkerRequest 产出的消息体可以被 structuredClone 安全克隆（taiko/catch/mania）', () => {
  const cases: Array<[RulesetId, string]> = [
    ['taiko', 'diffcalc-test'],
    ['taiko', 'diffcalc-test-strong'],
    ['catch', 'diffcalc-test'],
    ['mania', 'diffcalc-test'],
  ]
  for (const [mode, name] of cases) {
    const beatmap = loadModeFixture(mode, name)
    const request = buildWorkerRequest(1, beatmap, mode, [])
    assert.doesNotThrow(() => structuredClone(request), `${mode}/${name} 的消息体应该能被 structuredClone 安全克隆`)
  }
})

test('回归判别力证明：不做 ControlPointInfo 占位替换、直接克隆原始 beatmap.controlPoints 会抛 DataCloneError', () => {
  // 证明上面两条"能被 structuredClone"的测试不是重言式——如果 `buildWorkerRequest` 退回成直接
  // 透传 `beatmap.controlPoints`（修复前的真实代码形状），同一份消息体会在这里被 structuredClone
  // 拒绝，而不是恒定通过。
  const beatmap = loadFixture('diffcalc-test')
  assert.throws(
    () => structuredClone({ id: 1, mode: 'osu', mods: [], beatmap, controlPointSnapshot: [] }),
    /could not be cloned|DataCloneError/,
    '原始 beatmap.controlPoints（ControlPointGroup 实例字段持有的 onAdded/onRemoved 闭包）应该让 structuredClone 抛错',
  )
})

// ---- 34b 第二修复轮：worker 加载失败/崩溃后，在途 + 后续请求都要走主线程回退拿到正确结果 --------
// **changedExistingAssertions**：上一轮（核实方 7.1）的版本断言"第一次请求应该被已加载失败的 worker
// 拒绝"（`assert.rejects(...)`）——本轮 leader 裁定：`error`/`messageerror` 之后，在途请求与后续
// 请求都应该改走与"没有 Worker"相同的主线程回退路径**得出正确结果**，而不是把"worker 坏了"泄漏成
// 调用方看到的 reject。这不是官方行为（没有 ppy 源码出处），是本项目自己的错误处理架构决定，理由见
// `workerClient.ts` 的 `handleWorkerFailure` 头注释。
//
// 放在文件最后，因为这几条测试需要临时伪造全局 `Worker`——前面每条测试都依赖
// `typeof Worker === 'undefined'` 这个前提，伪造完必须在 `finally` 里删干净。
test('worker 在有请求在途时崩溃（error）：在途请求改走主线程回退拿到正确结果，不再是 reject', async () => {
  class CrashingWorker {
    static instances: CrashingWorker[] = []
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: ((event: { message: string }) => void) | null = null
    onmessageerror: (() => void) | null = null
    constructor() {
      CrashingWorker.instances.push(this)
    }
    postMessage() {
      // 模拟"worker 脚本加载失败/运行时崩溃"：从不回应 onmessage，只在下一个微任务触发 onerror。
      queueMicrotask(() => this.onerror?.({ message: 'simulated load failure' }))
    }
    terminate() {}
  }

  const originalWorker = (globalThis as Record<string, unknown>).Worker
  ;(globalThis as Record<string, unknown>).Worker = CrashingWorker
  __resetDifficultyWorkerClientForTest()
  try {
    const beatmap = loadFixture('diffcalc-test')
    const [viaClient, direct] = await Promise.all([calculateDifficulty(beatmap, 'osu', []), calculateOsuDifficulty(beatmap, [])])
    assert.deepEqual(viaClient, direct, '在途请求崩溃后应该拿到与主线程直接计算完全一致的正确结果，而不是被 reject')
  } finally {
    if (originalWorker === undefined) delete (globalThis as Record<string, unknown>).Worker
    else (globalThis as Record<string, unknown>).Worker = originalWorker
  }
})

test('worker 崩溃后：同一会话最多重建一次——第二次也崩溃后，后续请求永久走主线程回退，不再尝试构造新 worker', async () => {
  class AlwaysCrashingWorker {
    static instances: AlwaysCrashingWorker[] = []
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: ((event: { message: string }) => void) | null = null
    constructor() {
      AlwaysCrashingWorker.instances.push(this)
    }
    postMessage() {
      queueMicrotask(() => this.onerror?.({ message: 'simulated load failure' }))
    }
    terminate() {}
  }

  const originalWorker = (globalThis as Record<string, unknown>).Worker
  ;(globalThis as Record<string, unknown>).Worker = AlwaysCrashingWorker
  __resetDifficultyWorkerClientForTest()
  try {
    const beatmapA = loadFixture('diffcalc-test')
    const beatmapB = loadFixture('very-fast-slider')
    const beatmapC = loadFixture('zero-length-sliders')

    const resultA = await calculateDifficulty(beatmapA, 'osu', [])
    assert.deepEqual(resultA, await calculateOsuDifficulty(beatmapA, []), '第一次崩溃：回退结果应该正确')

    const resultB = await calculateDifficulty(beatmapB, 'osu', [])
    assert.deepEqual(resultB, await calculateOsuDifficulty(beatmapB, []), '第二次（重建后的新 worker 也崩溃）：回退结果仍应该正确')

    assert.equal(AlwaysCrashingWorker.instances.length, 2, '"同一会话最多重建一次"：只应该 new 过两个 worker 实例（初始 + 一次重建）')

    const resultC = await calculateDifficulty(beatmapC, 'osu', [])
    assert.deepEqual(resultC, await calculateOsuDifficulty(beatmapC, []), '永久回退后的第三次请求应该仍然正确')
    assert.equal(
      AlwaysCrashingWorker.instances.length,
      2,
      'workerPermanentlyDown 之后不应该再尝试构造第三个 worker——第三次请求应该直接走主线程回退',
    )
  } finally {
    if (originalWorker === undefined) delete (globalThis as Record<string, unknown>).Worker
    else (globalThis as Record<string, unknown>).Worker = originalWorker
  }
})

test('worker 触发 messageerror（收到的消息无法被结构化克隆复原）：同样按崩溃处理，在途请求改走回退拿到正确结果', async () => {
  class MessageErrorWorker {
    static instances: MessageErrorWorker[] = []
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: (() => void) | null = null
    onmessageerror: (() => void) | null = null
    constructor() {
      MessageErrorWorker.instances.push(this)
    }
    postMessage() {
      // 模拟"收到了消息，但反序列化失败"——只触发 onmessageerror，从不触发 onmessage/onerror。
      queueMicrotask(() => this.onmessageerror?.())
    }
    terminate() {}
  }

  const originalWorker = (globalThis as Record<string, unknown>).Worker
  ;(globalThis as Record<string, unknown>).Worker = MessageErrorWorker
  __resetDifficultyWorkerClientForTest()
  try {
    const beatmap = loadFixture('diffcalc-test')
    const viaClient = await calculateDifficulty(beatmap, 'osu', [])
    assert.deepEqual(viaClient, await calculateOsuDifficulty(beatmap, []), 'messageerror 之后在途请求也应该拿到正确的回退结果')
  } finally {
    if (originalWorker === undefined) delete (globalThis as Record<string, unknown>).Worker
    else (globalThis as Record<string, unknown>).Worker = originalWorker
  }
})

test('22i：calculateDifficulty 与 buildWorkerRequest 带上 mod 设置值（DT 速率 1.2，星级等于官方实算）', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const settings = { DT: { speed_change: 1.2, adjust_pitch: false } }
  const attrs = await calculateDifficulty(beatmap, 'osu', ['DT'], settings)
  assert.ok(Math.abs(attrs.starRating - 7.356029590408992) < 1e-5)
  const request = buildWorkerRequest(1, beatmap, 'osu', ['DT'], settings)
  assert.deepEqual(structuredClone(request).modSettings, settings)
})

test('22i：设置值是被 Svelte `$state` 包过的 Proxy（`App.svelte` 的 `screen` 是深代理）时，消息体仍然能被 structuredClone 克隆', () => {
  const beatmap = loadFixture('diffcalc-test')
  const plain = { DT: { speed_change: 1.2, adjust_pitch: false } }
  const proxied = new Proxy({ DT: new Proxy(plain.DT, {}) }, {})
  assert.throws(() => structuredClone(proxied), '前提：Proxy 本身不能被结构化克隆')
  const request = buildWorkerRequest(1, beatmap, 'osu', ['DT'], proxied)
  assert.deepEqual(structuredClone(request).modSettings, plain)
})
