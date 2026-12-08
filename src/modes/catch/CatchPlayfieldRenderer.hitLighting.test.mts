// 19e 号票（DEBTS D38）：打击发光条目生命周期的复杂度收敛——「不改变任何可观察行为」的钉定。
//
// 改了什么（产品侧，`CatchPlayfieldRenderer.ts`）：
//   - 条目数组改为按 `startTimeMs` 升序（`insertByStartTime`，稳定插入）；
//   - 第 1 步（未判定移除）由 `filter` 改为原地压缩（仍是 O(n) 扫描，零分配）；
//   - 第 3 步（`elapsed < 0` 移除）改为尾部弹出（有序 ⇒ 恰是后缀）；
//   - 渲染段改为：遍历 `hitLightingAssigned` 归还出窗视觉 + 二分到窗口下界向后扫；
//   - 测试钩子 `__owCatchPlate.hitLighting` 回报前按创建序 `seq` 重排（保持"按判定顺序"）。
//
// 本文件三部分：
//   A. 两个纯函数的性质（有序 + 稳定；二分 = 线性扫描，含 ulp 级边界）。
//   B. **对拍**：同一条随机 seek/advance 序列同时喂给「真实的新渲染器」（私有方法
//      `updateCatchStackAndDrops`）与「旧算法 oracle」，逐帧比较
//        (1) 条目集合（数组成员）、(2) 可见集合（`hitLightingAssigned` 的键）、
//        (3) 测试钩子回报的顺序（创建序，即判定处理顺序）。
//      假 ruleset 的判定键取检测时刻 `t`，与 `CatchRuleset.judge()` 一致（334 号票起）。
//      oracle 是 `git show f276fc8:src/modes/catch/CatchPlayfieldRenderer.ts` 中打击发光条目生命周期
//      的**逐段转写**（第 1 步 filter + processedJudgements 清理、第 2 步创建、第 3 步 filter、渲染段
//      全量扫描门控、钩子 filter），去掉了与可见集合无关的位置/颜色计算。
//   C. **故障注入**（不是生产路径）：随机把部分判定键压低一个微小量，制造同帧乱序，专门守住有序插入本身
//      （`insertByStartTime` 换成 push 时本段必须红）。它要求注入真的产生过乱序，否则对插入路径没有判别力。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import {
  CatchPlayfieldRenderer,
  computeTransform,
  insertByStartTime,
  hitLightingWindowStart,
  HIT_LIGHTING_WINDOW_MS,
  hitLightingAlpha,
  hitLightingPxPerLocalUnit,
  hitLightingGeometry,
  argonComboScale,
  argonTallScale,
  argonLargeFaintColour,
  edgeGlowFactor,
  edgeGlowExtent,
  bakeGlowAlpha,
  ARGON_TALL_GLOW,
  ARGON_LARGE_FAINT_GLOW,
  CATCHER_LINE_Y,
  BANANA_COLOURS,
  comboColourTint,
} from './CatchPlayfieldRenderer.ts'
import { nextInt } from './statelessRng.ts'
import { catchFallModel } from './catchFall.ts'
import { csScaleNoFudge, catcherScale } from './geometry.ts'
import type { CatchObjectState } from './CatchRuleset.ts'
import type { CatchObjectKind } from './convert.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'

// ---------------------------------------------------------------------------
// 可复现的伪随机（mulberry32）
// ---------------------------------------------------------------------------
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ===========================================================================
// A. 纯函数性质
// ===========================================================================

test('D38 A1：insertByStartTime 维持升序，且相等键保持插入顺序（稳定）', () => {
  const r = rng(1)
  for (let round = 0; round < 200; round++) {
    const arr: { startTimeMs: number; id: number }[] = []
    const inserted: { startTimeMs: number; id: number }[] = []
    const n = 1 + Math.floor(r() * 40)
    for (let i = 0; i < n; i++) {
      // 刻意制造大量相等键与乱序
      const item = { startTimeMs: Math.floor(r() * 10) * 10, id: i }
      insertByStartTime(arr, item)
      inserted.push(item)
    }
    const expected = [...inserted].sort((a, b) => a.startTimeMs - b.startTimeMs || a.id - b.id)
    assert.deepStrictEqual(arr.map((e) => e.id), expected.map((e) => e.id), `round ${round}`)
  }
})

test('D38 A2：hitLightingWindowStart = 线性扫描第一个 `t − s < WINDOW` 的下标（含正好 450 与 ulp 邻值）', () => {
  const r = rng(2)
  for (let round = 0; round < 500; round++) {
    const t = 1000 + r() * 100000
    const base = t - HIT_LIGHTING_WINDOW_MS
    const pool = [
      base,
      base + Number.EPSILON * base,
      base - Number.EPSILON * base,
      base + 1e-9,
      t,
      t + 1,
      t - 1,
      0,
      base - 1,
      base + 1,
    ]
    const arr = Array.from({ length: Math.floor(r() * 30) }, () => ({ startTimeMs: r() < 0.5 ? pool[Math.floor(r() * pool.length)]! : t - r() * 2000 }))
    arr.sort((a, b) => a.startTimeMs - b.startTimeMs)
    let linear = arr.length
    for (let i = 0; i < arr.length; i++) {
      if (!(t - arr[i]!.startTimeMs >= HIT_LIGHTING_WINDOW_MS)) {
        linear = i
        break
      }
    }
    assert.strictEqual(hitLightingWindowStart(arr, t), linear, `round ${round} t=${t}`)
  }
})

test('D38 A3：二分谓词必须逐字是 `t − s >= WINDOW`——改写成 `s <= t − WINDOW` 在 t < 2·WINDOW 的浮点边界上会差一条', () => {
  // 判别对按当前 WINDOW 现场搜（种子固定 ⇒ 确定性），不写死——常量改动（19e 由 450 改 400）不让它失效。
  // 只在 t < 2·WINDOW 时存在：此时 s ≈ t − WINDOW < t/2，`t − s` 落在 Sterbenz 范围外、减法有舍入。
  const W = HIT_LIGHTING_WINDOW_MS
  const r = rng(3)
  let found: { t: number; s: number } | null = null
  for (let i = 0; i < 2_000_000 && !found; i++) {
    const t = W + r() * W
    const s = t - W + (r() - 0.5) * 1e-12
    if ((t - s >= W) !== (s <= t - W)) found = { t, s }
  }
  assert.ok(found, '应能找到两式分歧的 (t, s)——否则本用例对改写式没有判别力')
  const { t, s } = found
  const expected = t - s >= W ? 1 : 0
  assert.strictEqual(hitLightingWindowStart([{ startTimeMs: s }], t), expected, `必须与旧谓词一致（t=${t} s=${s}）`)
  // 随机补充：t ∈ [W, 2W) 且 s 落在 t − W 的亚 ulp 邻域——与线性扫描（旧谓词）逐项一致。
  for (let round = 0; round < 20000; round++) {
    const tt = W + r() * W
    const ss = tt - W + (r() - 0.5) * 1e-12
    assert.strictEqual(hitLightingWindowStart([{ startTimeMs: ss }], tt), tt - ss >= W ? 1 : 0, `t=${tt} s=${ss}`)
  }
})

// ===========================================================================
// B. 新渲染器 vs 旧算法 oracle，随机 seek/advance 逐帧对拍
// ===========================================================================

const MAX_RESULT: Record<CatchObjectKind, HitResult> = {
  fruit: HitResult.Great,
  droplet: HitResult.LargeTickHit,
  tinyDroplet: HitResult.SmallTickHit,
  banana: HitResult.LargeBonus,
}
const KINDS: readonly CatchObjectKind[] = ['fruit', 'fruit', 'fruit', 'droplet', 'tinyDroplet', 'banana']

function makeObjects(r: () => number, n: number): CatchObjectState[] {
  const objs: CatchObjectState[] = []
  let time = 0.1 + r() * 3 // 早期物件刻意放在很小的小数时刻：向前 seek 到大 t 时触发 o.time < t/2 的 ulp 路径
  let combo = 0
  for (let i = 0; i < n; i++) {
    const kind = KINDS[Math.floor(r() * KINDS.length)]!
    if (r() < 0.25) combo++
    objs.push({
      kind,
      time,
      x: r() * 512,
      maxResult: MAX_RESULT[kind],
      comboIndexWithOffsets: combo % 4,
      indexInBeatmap: i,
      kiai: false,
      hyperDashTarget: null,
      samples: [],
      judged: false,
      result: null,
      judgedAtMs: null,
      catchAtMs: null,
      comboAtJudgement: null,
      accentTint: null,
      catcherXAtJudgement: null,
    })
    // 间隔：同刻 / 小数 / 大跨度混合
    const g = r()
    time += g < 0.15 ? 0 : g < 0.6 ? r() * 40 + 0.37 : r() * 700
  }
  return objs
}

const FAULT_LOWER_MS = 1e-6 // C 段故障注入的压低量（远小于一帧）；生产路径不用

/** 模拟 `CatchRuleset` 的判定语义：`advance(t)` 判定所有 `o.time <= t` 的未判定物件，
 *  `judgedAtMs = t`（检测时刻，与 `CatchRuleset.judge()` 一致，334 号票）；向后 seek 撤销
 *  `judgedAtMs > target` 的判定（`judgementStack.popAbove`）。`faultInject` 为真时（C 段）部分键被压低 `FAULT_LOWER_MS`。 */
class FakeRuleset {
  readonly objectStates: CatchObjectState[]
  readonly catcherX = 256
  readonly circleSizeForRender = 4
  /** 19h-a：渲染器每帧读 `fallModelForRender`；这些用例的夹具时间沿用 AR 9（T = P = 600）。 */
  readonly fallModelForRender = catchFallModel(9)
  private readonly r: () => number
  private readonly faultInject: boolean
  constructor(objs: CatchObjectState[], r: () => number, faultInject = false) {
    this.objectStates = objs
    this.r = r
    this.faultInject = faultInject
  }
  advance(t: number): void {
    for (const o of this.objectStates) {
      if (o.judged || o.time > t) continue
      o.judged = true
      o.result = this.r() < 0.8 ? o.maxResult : HitResult.Miss
      o.judgedAtMs = this.faultInject && this.r() < 0.5 ? t - FAULT_LOWER_MS * (1 + this.r()) : t
      o.comboAtJudgement = Math.floor(this.r() * 300)
    }
  }
  /** 压力路径（真实 `CatchRuleset` 不产生）：不动时间、直接撤销一个已判定物件——让第 1 步的
   *  "未判定"谓词在**不被第 3 步的 `elapsed < 0` 顺带清掉**的情形下可观察（否则第 1 步对打击发光
   *  是冗余的：真实 seek 撤销的恰是 `judgedAtMs > target` 的物件，第 3 步同帧就会移除它们）。 */
  unjudgeRandom(): void {
    const judged = this.objectStates.filter((o) => o.judged)
    if (judged.length === 0) return
    const o = judged[Math.floor(this.r() * judged.length)]!
    o.judged = false
    o.result = null
    o.judgedAtMs = null
    o.comboAtJudgement = null
  }
  seekBack(target: number): void {
    for (const o of this.objectStates) {
      if (o.judged && o.judgedAtMs! > target) {
        o.judged = false
        o.result = null
        o.judgedAtMs = null
        o.comboAtJudgement = null
      }
    }
  }
}

/** 旧算法 oracle（f276fc8 打击发光生命周期逐段转写；只保留决定"条目集合 / 可见集合 / 钩子顺序"的部分）。 */
class OldLifecycleOracle {
  entries: { o: CatchObjectState; startTimeMs: number }[] = []
  readonly assigned = new Set<{ o: CatchObjectState; startTimeMs: number }>()
  readonly processed = new Set<CatchObjectState>()
  /** 观测用：本帧 push 后数组是否出现过 startTimeMs 下降（同帧 ulp 乱序）。 */
  sawInversion = false
  frame(objects: readonly CatchObjectState[], t: number): void {
    // 第 1 步：三条 filter 都会对未判定条目 processed.delete，随后全量扫 processed 清掉未判定者——
    // 合并效果就是"processed 只留已判定的"；打击发光条目按未判定移除。
    this.entries = this.entries.filter((e) => {
      if (!e.o.judged) {
        this.assigned.delete(e)
        this.processed.delete(e.o)
        return false
      }
      return true
    })
    for (const o of this.processed) if (!o.judged) this.processed.delete(o)
    // 第 2 步：新判定（isCatchable 恒真；命中才生成打击发光）
    for (const o of objects) {
      if (!o.judged || o.result === null || this.processed.has(o)) continue
      this.processed.add(o)
      if (o.result === o.maxResult) {
        const prev = this.entries[this.entries.length - 1]
        if (prev && o.judgedAtMs! < prev.startTimeMs) this.sawInversion = true
        this.entries.push({ o, startTimeMs: o.judgedAtMs! })
      }
    }
    // 第 3 步：elapsed < 0 移除
    this.entries = this.entries.filter((e) => {
      if (t - e.startTimeMs < 0) {
        this.assigned.delete(e)
        return false
      }
      return true
    })
    // 渲染段：全量扫描、窗口门控
    for (const e of this.entries) {
      const elapsed = t - e.startTimeMs
      if (elapsed < 0 || elapsed >= HIT_LIGHTING_WINDOW_MS) {
        this.assigned.delete(e)
        continue
      }
      this.assigned.add(e)
    }
  }
  hook(t: number): number[] {
    return this.entries
      .filter((e) => {
        const elapsed = t - e.startTimeMs
        return elapsed >= 0 && elapsed < HIT_LIGHTING_WINDOW_MS
      })
      .map((e) => e.startTimeMs)
  }
}

type RendererInternals = {
  updateCatchStackAndDrops(ruleset: unknown, transform: { originX: number; originY: number; scale: number }, trackTimeMs: number): void
  hitLightingEntries: { sourceObject: CatchObjectState; startTimeMs: number }[]
  hitLightingAssigned: Map<{ sourceObject: CatchObjectState; startTimeMs: number }, unknown>
}
type PlateHook = () => { hitLighting: readonly { startTimeMs: number }[]; plate: readonly unknown[] }

function makeRenderer(): { internals: RendererInternals; hook: PlateHook } {
  // 构造函数只在 `typeof window !== 'undefined'` 时安装测试钩子；这里临时提供一个空对象接住钩子，
  // 构造完即撤掉（钩子闭包引用的是渲染器 `this`，不引用 window）。
  const g = globalThis as unknown as { window?: Record<string, unknown> }
  const hadWindow = 'window' in g
  const stub: Record<string, unknown> = {}
  if (!hadWindow) g.window = stub
  try {
    const Ctor = CatchPlayfieldRenderer as unknown as new (...args: unknown[]) => RendererInternals
    // 19f-b：构造函数第 6 个参数是 Argon 图集；这些单测只走判定 / 发光数据流，不渲染，给一个只满足接口的空图集。
    const atlasStub = { tiles: new Map(), stats: {}, attach: () => undefined, destroy: () => undefined }
    const internals = new Ctor(new Container(), 1280, 720, new Map(), new Map(), atlasStub)
    const hook = (hadWindow ? g.window! : stub).__owCatchPlate as PlateHook
    assert.ok(typeof hook === 'function', '应能拿到 __owCatchPlate 钩子')
    return { internals, hook }
  } finally {
    if (!hadWindow) delete g.window
  }
}

function key(o: CatchObjectState, s: number): string {
  return `${o.indexInBeatmap}@${s}`
}

function runScenario(seed: number, steps: number, faultInject = false): { inversions: boolean; frames: number; maxVisible: number } {
  const r = rng(seed)
  const objs = makeObjects(r, 80)
  const ruleset = new FakeRuleset(objs, r, faultInject)
  const oracle = new OldLifecycleOracle()
  const { internals, hook } = makeRenderer()
  const transform = computeTransform(1280, 720)
  let t = 0
  let maxVisible = 0
  const end = objs[objs.length - 1]!.time + 1000
  for (let step = 0; step < steps; step++) {
    const op = r()
    if (op < 0.65) t += 8 + r() * 17.3 // 普通帧（小数）
    else if (op < 0.75) {
      t = r() * t // 向后 seek
      ruleset.seekBack(t)
    } else if (op < 0.85) t += 100 + r() * 3000 + r() // 向前 seek（大跨度，同帧判定多条）
    else if (op < 0.9) t = Math.max(0, t - r() * 30) // 小幅倒退（擦过窗口边界）
    let unjudgedThisFrame = false
    if (op >= 0.9 && op < 0.95) {
      ruleset.unjudgeRandom() // 压力路径：本帧不 advance，否则会立刻被重新判定
      unjudgedThisFrame = true
    }
    // 其余：同一时刻重复一帧
    if (t > end) {
      t = r() * end
      ruleset.seekBack(t)
    }
    if (!unjudgedThisFrame) ruleset.advance(t)
    oracle.frame(objs, t)
    internals.updateCatchStackAndDrops(ruleset, transform, t)

    const ctx = `seed=${seed} step=${step} t=${t}`
    // (1) 条目集合
    const newEntries = internals.hitLightingEntries.map((e) => key(e.sourceObject, e.startTimeMs)).sort()
    const oldEntries = oracle.entries.map((e) => key(e.o, e.startTimeMs)).sort()
    assert.deepStrictEqual(newEntries, oldEntries, `条目集合不一致 ${ctx}`)
    // 有序不变式
    for (let i = 1; i < internals.hitLightingEntries.length; i++) {
      assert.ok(internals.hitLightingEntries[i - 1]!.startTimeMs <= internals.hitLightingEntries[i]!.startTimeMs, `数组失去 startTimeMs 升序 ${ctx}`)
    }
    // (2) 可见集合
    const newVisible = [...internals.hitLightingAssigned.keys()].map((e) => key(e.sourceObject, e.startTimeMs)).sort()
    const oldVisible = [...oracle.assigned].map((e) => key(e.o, e.startTimeMs)).sort()
    assert.deepStrictEqual(newVisible, oldVisible, `可见集合不一致 ${ctx}`)
    maxVisible = Math.max(maxVisible, newVisible.length)
    // (3) 钩子顺序（按判定顺序；startTimeMs 序列能暴露同帧 ulp 乱序被重排的情形）
    assert.deepStrictEqual(
      hook().hitLighting.map((e) => e.startTimeMs),
      oracle.hook(t),
      `钩子回报顺序不一致 ${ctx}`,
    )
  }
  return { inversions: oracle.sawInversion, frames: steps, maxVisible }
}

test('D38 B：随机 seek/advance 序列（判定键取检测时刻），新渲染器与旧算法 oracle 逐帧一致（条目集合 / 可见集合 / 钩子顺序）', () => {
  let totalFrames = 0
  let maxVisible = 0
  for (let seed = 100; seed < 140; seed++) {
    const res = runScenario(seed, 400)
    totalFrames += res.frames
    maxVisible = Math.max(maxVisible, res.maxVisible)
  }
  assert.strictEqual(totalFrames, 40 * 400)
  // 判别力：可见集合比对要有多条同时可见的发光才有意义。
  assert.ok(maxVisible >= 2, `随机序列必须产生同时可见的多条发光（实际最多 ${maxVisible} 条），否则可见集合比对没有判别力`)
})

test('D38 C（故障注入）：部分判定键被压低、制造同帧乱序，新渲染器仍与 oracle 逐帧一致——守住有序插入本身', () => {
  let anyInversion = false
  let totalFrames = 0
  for (let seed = 200; seed < 240; seed++) {
    const res = runScenario(seed, 400, true)
    anyInversion ||= res.inversions
    totalFrames += res.frames
  }
  assert.strictEqual(totalFrames, 40 * 400)
  // 自检：注入必须真的产生过乱序（旧数组出现 startTimeMs 下降），否则插入路径没有被触发，本测试对它没有判别力。
  assert.ok(anyInversion, '故障注入必须至少制造一次同帧乱序（旧数组出现 startTimeMs 下降），否则对插入 / 钩子重排路径没有判别力')
})

// ===========================================================================
// D. 19e Argon 打击发光：纯函数钉定（期望值 = 先于代码落盘的预测文件
//    `/<agent-pool>/shared/osu-web-evidence/19e-predictions/argon-predictions-r0.txt`，及独立核实方表格）
// ===========================================================================

function close(actual: number, expected: number, tol: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}：期望 ${expected}±${tol}，实际 ${actual}`)
}

test('19e D1：edgeGlowFactor 校准——100×100 方盒、R=10、圆角 0：盒内/边界 1、外 5 处 0.25、外 10 处 0（EdgeEffectParameters.cs:39-42）', () => {
  assert.strictEqual(edgeGlowFactor(0, 0, 100, 100, 0, 10, 0), 1)
  assert.strictEqual(edgeGlowFactor(50, 0, 100, 100, 0, 10, 0), 1)
  assert.strictEqual(edgeGlowFactor(55, 0, 100, 100, 0, 10, 0), 0.25)
  assert.strictEqual(edgeGlowFactor(60, 0, 100, 100, 0, 10, 0), 0)
  // 角上对角线外 5 处也是 0.25（圆角 0 时角部是半径 R 的圆形外扩）
  close(edgeGlowFactor(50 + 5 / Math.SQRT2, 50 + 5 / Math.SQRT2, 100, 100, 0, 10, 0), 0.25, 1e-12, '角部外 5')
})

test('19e D2：Argon 两层可见半宽/半高（本地单位）——tall 15.580 / 21.533，largeFaint 60 / 60（与独立核实方一致）', () => {
  close(edgeGlowExtent(ARGON_TALL_GLOW, 'x'), Math.sqrt(30 * 30 - 5 * 5) - 14, 1e-9, 'tall 半宽 = √(30²−5²) − 14')
  close(edgeGlowExtent(ARGON_TALL_GLOW, 'y'), Math.sqrt(30 * 30 - 14 * 14) - 5, 1e-9, 'tall 半高 = √(30²−14²) − 5')
  close(edgeGlowExtent(ARGON_TALL_GLOW, 'x'), 15.58, 1e-3, 'tall 半宽')
  close(edgeGlowExtent(ARGON_TALL_GLOW, 'y'), 21.533, 1e-3, 'tall 半高')
  close(edgeGlowExtent(ARGON_LARGE_FAINT_GLOW, 'x'), 60, 1e-9, 'largeFaint 半宽')
  close(edgeGlowExtent(ARGON_LARGE_FAINT_GLOW, 'y'), 60, 1e-9, 'largeFaint 半高')
})

test('19e D3：largeFaint 剖面——盒内（|x|≤10）系数 1，盒外 (1 − d/50)²；d=25（x=35）处 0.25（e2e 绝对量断言 ① 的出处）', () => {
  const f = (x: number) => edgeGlowFactor(x, 0, 20, 20, 0, 50, 0)
  for (const x of [0, 5, 10]) assert.strictEqual(f(x), 1, `x=${x}`)
  for (const x of [15, 20, 30, 35, 40, 50, 59]) close(f(x), (1 - (x - 10) / 50) ** 2, 1e-12, `x=${x}`)
  assert.strictEqual(f(35), 0.25)
  assert.strictEqual(f(60), 0)
})

test('19e D4：1 本地单位的像素数 = S·2S·transform.scale——1280×720（scale 1.5）下 CS4 0.9747 / CS5 0.75 / CS6 0.5547；CS 比值 1.757 / 1.300 / 1.352', () => {
  const ts = computeTransform(1280, 720).scale
  assert.strictEqual(ts, 1.5)
  for (const cs of [4, 5, 6]) assert.strictEqual(hitLightingPxPerLocalUnit(cs, ts), csScaleNoFudge(cs) * catcherScale(cs) * ts)
  close(hitLightingPxPerLocalUnit(4, ts), 0.9747, 1e-4, 'CS4')
  close(hitLightingPxPerLocalUnit(5, ts), 0.75, 1e-9, 'CS5')
  close(hitLightingPxPerLocalUnit(6, ts), 0.5547, 1e-4, 'CS6')
  close(hitLightingPxPerLocalUnit(4, ts) / hitLightingPxPerLocalUnit(6, ts), 1.7572, 1e-4, 'CS4/CS6')
  close(hitLightingPxPerLocalUnit(4, ts) / hitLightingPxPerLocalUnit(5, ts), 1.2996, 1e-4, 'CS4/CS5')
  close(hitLightingPxPerLocalUnit(5, ts) / hitLightingPxPerLocalUnit(6, ts), 1.3521, 1e-4, 'CS5/CS6')
})

test('19e D5：argonComboScale = clamp(combo/200, 0.35, 1.125)（ArgonHitExplosion.cs:102）', () => {
  assert.strictEqual(argonComboScale(0), 0.35)
  assert.strictEqual(argonComboScale(10), 0.35)
  assert.strictEqual(argonComboScale(70), 0.35)
  assert.strictEqual(argonComboScale(100), 0.5)
  assert.strictEqual(argonComboScale(200), 1)
  assert.strictEqual(argonComboScale(225), 1.125)
  assert.strictEqual(argonComboScale(400), 1.125)
})

test('19e D6：argonTallScale——OutQuint 升到 (1.1, 20c) @200ms，再 In(=quad) 回落 600ms；Droplet 恒 (1,1)；纯 (t, combo) 函数', () => {
  assert.deepStrictEqual(argonTallScale(0, 200, true), { x: 1, y: 1 })
  assert.deepStrictEqual(argonTallScale(200, 200, true), { x: 1.1, y: 20 })
  assert.deepStrictEqual(argonTallScale(200, 0, true), { x: 1.1, y: 7 })
  assert.deepStrictEqual(argonTallScale(200, 225, true), { x: 1.1, y: 22.5 })
  // t=50：OutQuint(0.25) = 1 − 0.75⁵；sy(50)/sy(200) = 0.7746（Linear 0.29 / OutCubic 0.60 / OutQuart 0.70 可分）
  const q50 = 1 - 0.75 ** 5
  close(argonTallScale(50, 200, true).y, 1 + 19 * q50, 1e-12, 'sy(50)')
  close(argonTallScale(50, 200, true).y / 20, 0.7746, 1e-4, 'sy(50)/sy(200)')
  // 回落段：t=500 ⇒ u=0.5, In(0.5)=0.25 ⇒ 20 + (1−20)·0.25
  close(argonTallScale(500, 200, true).y, 15.25, 1e-12, 'sy(500)')
  assert.deepStrictEqual(argonTallScale(800, 200, true), { x: 1.1, y: 1 })
  // Droplet/TinyDroplet（animates=false）恒 (1,1)
  for (const t of [0, 50, 200, 399]) assert.deepStrictEqual(argonTallScale(t, 300, false), { x: 1, y: 1 })
  // 纯函数：同一 (t, combo) 多次调用、乱序调用结果相同（暂停 seek 到任意时刻读到的都是该时刻的值）
  const a = argonTallScale(137.5, 150, true)
  argonTallScale(10, 150, true)
  assert.deepStrictEqual(argonTallScale(137.5, 150, true), a)
})

test('19e D7：largeFaint 颜色 = ValueAt(0.2, 物件色, White)，逐分量线性插值', () => {
  assert.strictEqual(argonLargeFaintColour(0x000000), 0x333333)
  assert.strictEqual(argonLargeFaintColour(0xff0000), 0xff3333)
  assert.strictEqual(argonLargeFaintColour(0xffffff), 0xffffff)
  assert.strictEqual(argonLargeFaintColour(0x808080), 0x999999) // 128 + 127·0.2 = 153.4 → 153
})

test('19e D8：hitLightingGeometry 的精确值（CS4、1280×720、t=200、combo 200）——盒心在接盘线上方 9.747px，横向偏移 ×2S', () => {
  const transform = computeTransform(1280, 720)
  const entry = { startTimeMs: 1000, localOffsetX: 10, comboAtJudgement: 200, tallAnimated: true }
  const g = hitLightingGeometry(entry, 256, 4, transform, 1200)
  const k = csScaleNoFudge(4) * catcherScale(4) * 1.5
  assert.strictEqual(g.pxPerUnit, k)
  close(g.pxPerUnit, 0.9747, 1e-4, 'k')
  const lineY = transform.originY + CATCHER_LINE_Y * transform.scale
  close(lineY - g.centreY, 9.7470, 1e-3, '盒心到接盘线（px）；S 模型 8.55、2S·2S 模型 19.49')
  close(g.centreX, transform.originX + (256 + 10 * catcherScale(4)) * transform.scale, 1e-9, '盒心 X（Position × 2S）')
  assert.strictEqual(g.alpha, 0.5)
  assert.strictEqual(g.tallScaleX, 1.1)
  assert.strictEqual(g.tallScaleY, 20)
  close(g.tallHeightPx / 2, 419.8, 0.05, '竖条半高（combo 200）')
  close(g.faintWidthPx / 2, 58.48, 0.01, 'largeFaint 可见半宽')
  close(g.faintWidthPx, g.faintHeightPx, 1e-12, 'largeFaint 方形')
  // combo ≤ 70 与 ≥ 225 的竖条半高
  close(hitLightingGeometry({ ...entry, comboAtJudgement: 10 }, 256, 4, transform, 1200).tallHeightPx / 2, 146.9, 0.05, 'combo 10')
  close(hitLightingGeometry({ ...entry, comboAtJudgement: 225 }, 256, 4, transform, 1200).tallHeightPx / 2, 472.2, 0.05, 'combo 225')
})

test('19e D9：烘焙纹理——无彩色 premultiplied（R=G=B=A），峰值 255，边界处趋 0', () => {
  for (const [glow, w, h] of [[ARGON_TALL_GLOW, 65, 513], [ARGON_LARGE_FAINT_GLOW, 129, 129]] as const) {
    const d = bakeGlowAlpha(glow, w, h)
    let max = 0
    for (let i = 0; i < d.length; i += 4) {
      assert.ok(d[i] === d[i + 3] && d[i + 1] === d[i + 3] && d[i + 2] === d[i + 3], '必须无彩色且 premultiplied（RGB = A）')
      max = Math.max(max, d[i + 3]!)
    }
    assert.strictEqual(max, 255, '峰值纹素必须是 255（没有被乘进任何额外不透明度）')
    const corner = d[3]!
    assert.ok(corner <= 1, `四角纹素应趋 0（实际 ${corner}）`)
    const centre = d[(((h - 1) / 2) * w + (w - 1) / 2) * 4 + 3]!
    assert.strictEqual(centre, 255, '中心纹素（奇数尺寸，中心恰在 (0,0)）255')
  }
})

// ===========================================================================
// E. 19e：渲染器驱动——「两层颜色 alpha 为 1、可见 alpha 只等于包络、没有额外因子」
//    （删除 HIT_LIGHTING_PEAK_ALPHA 后的钉定承担者：有人把 0.3 乘回 sprite / 容器 / 纹理任一处都会红）
// ===========================================================================

test('19e E1：可见 alpha = 容器 alpha = hitLightingAlpha(elapsed)；两层 sprite alpha 恒 1、加法混合；尺寸 / 位置 / 染色 = hitLightingGeometry；钩子 render 与之逐字段一致', () => {
  const objs = makeObjects(rng(7), 1)
  const o = objs[0]!
  Object.assign(o, { kind: 'fruit', maxResult: HitResult.Great, x: 266, time: 1000 })
  const ruleset = new FakeRuleset(objs, rng(8))
  const { internals, hook } = makeRenderer()
  const transform = computeTransform(1280, 720)
  // 判定：命中，combo 200
  o.judged = true
  o.result = HitResult.Great
  o.judgedAtMs = 1000
  o.comboAtJudgement = 200
  for (const t of [1000, 1050, 1100, 1200, 1399]) {
    internals.updateCatchStackAndDrops(ruleset, transform, t)
    const [entry, visual] = [...(internals.hitLightingAssigned as unknown as Map<{ localOffsetX: number; comboColourTint: number; startTimeMs: number; comboAtJudgement: number; tallAnimated: boolean }, { container: { alpha: number; visible: boolean; position: { x: number; y: number } }; tall: { alpha: number; blendMode: string; width: number; height: number; tint: number }; faint: { alpha: number; blendMode: string; width: number; height: number; tint: number } }>).entries()][0]!
    const geo = hitLightingGeometry(entry, ruleset.catcherX, ruleset.circleSizeForRender, transform, t)
    assert.strictEqual(visual.container.alpha, hitLightingAlpha(t - 1000), `t=${t} 容器 alpha = 包络`)
    assert.strictEqual(visual.container.alpha, geo.alpha)
    assert.strictEqual(visual.tall.alpha, 1, '竖条 sprite alpha 必须是 1')
    assert.strictEqual(visual.faint.alpha, 1, 'largeFaint sprite alpha 必须是 1')
    assert.strictEqual(visual.tall.blendMode, 'add')
    assert.strictEqual(visual.faint.blendMode, 'add')
    assert.strictEqual(visual.tall.tint, entry.comboColourTint, '竖条颜色 = 物件色')
    assert.strictEqual(visual.faint.tint, argonLargeFaintColour(entry.comboColourTint), 'largeFaint 颜色 = 物件色向白 0.2')
    close(visual.tall.width, geo.tallWidthPx, 1e-6, 'tall 宽')
    close(visual.tall.height, geo.tallHeightPx, 1e-6, 'tall 高')
    close(visual.faint.width, geo.faintWidthPx, 1e-6, 'faint 宽')
    close(visual.faint.height, geo.faintHeightPx, 1e-6, 'faint 高')
    close(visual.container.position.x, geo.centreX, 1e-6, '盒心 x')
    close(visual.container.position.y, geo.centreY, 1e-6, '盒心 y')
    assert.strictEqual(entry.comboAtJudgement, 200)
    assert.strictEqual(entry.tallAnimated, true)
    const h = hook().hitLighting as unknown as { render: ReturnType<typeof hitLightingGeometry> }[]
    assert.strictEqual(h.length, 1)
    assert.deepStrictEqual(h[0]!.render, geo, '钩子 render = 渲染段实际使用的几何量')
  }
  // 400 起不可见、视觉归还
  internals.updateCatchStackAndDrops(ruleset, transform, 1400)
  assert.strictEqual(internals.hitLightingAssigned.size, 0, 't=400 起视觉归还池子')
  assert.strictEqual(hook().hitLighting.length, 0)
})

test('19e E2：Droplet / TinyDroplet 不做竖条动画，Banana 做（`!(HitObject is Droplet)`，TinyDroplet : Droplet）', () => {
  for (const [kind, expectAnimated] of [['fruit', true], ['banana', true], ['droplet', false], ['tinyDroplet', false]] as const) {
    const objs = makeObjects(rng(9), 1)
    const o = objs[0]!
    Object.assign(o, { kind, maxResult: MAX_RESULT[kind], x: 256, time: 1000 })
    const ruleset = new FakeRuleset(objs, rng(10))
    const { internals, hook } = makeRenderer()
    o.judged = true
    o.result = o.maxResult
    o.judgedAtMs = 1000
    o.comboAtJudgement = 300
    internals.updateCatchStackAndDrops(ruleset, computeTransform(1280, 720), 1200)
    const h = hook().hitLighting as unknown as { tallAnimated: boolean; render: { tallScaleY: number } }[]
    assert.strictEqual(h.length, 1, kind)
    assert.strictEqual(h[0]!.tallAnimated, expectAnimated, kind)
    assert.strictEqual(h[0]!.render.tallScaleY, expectAnimated ? 22.5 : 1, `${kind} 在 t=200 的 sy`)
  }
})

test('19e F1：发光颜色 = 物件 AccentColour——banana 为香蕉色 bananaColour(time)，fruit / droplet / tinyDroplet 为连击色', () => {
  // 官方链：`Catcher.cs:224` addLighting(…, drawableObject.AccentColour.Value, …)；`DrawableHitObject.cs:574,582`
  // AccentColour = GetComboColour(skin)；`Banana.cs:34` 覆盖为 getBananaColour() = 三色之一，按
  // `StatelessRNG.NextInt(3, RandomSeed)`、RandomSeed = (int)StartTime。期望值在此用 `BANANA_COLOURS` + `nextInt`
  // 独立算，不调用产品里的 `texturedKindColour`/`bananaColour`。
  const seenBananaColours = new Set<number>()
  // 48g：连击色的两种序号各给一份（内置层按 `indexInBeatmap + 1`，谱面层按 `comboIndexWithOffsets`；这里没有谱面层）。
  const cases: { kind: CatchObjectKind; time: number; indexInBeatmap: number }[] = [
    { kind: 'fruit', time: 1000, indexInBeatmap: 1 },
    { kind: 'droplet', time: 1000, indexInBeatmap: 2 },
    { kind: 'tinyDroplet', time: 1000, indexInBeatmap: 3 },
    ...Array.from({ length: 12 }, (_, i) => ({ kind: 'banana' as const, time: 1000 + 37 * i, indexInBeatmap: i % 4 })),
  ]
  for (const c of cases) {
    const objs = makeObjects(rng(11), 1)
    const o = objs[0]!
    Object.assign(o, { kind: c.kind, maxResult: MAX_RESULT[c.kind], x: 256, time: c.time, indexInBeatmap: c.indexInBeatmap, comboIndexWithOffsets: 1 })
    const ruleset = new FakeRuleset(objs, rng(12))
    const { internals, hook } = makeRenderer()
    o.judged = true
    o.result = o.maxResult
    o.judgedAtMs = c.time
    o.comboAtJudgement = 10
    internals.updateCatchStackAndDrops(ruleset, computeTransform(1280, 720), c.time + 100)
    const h = hook().hitLighting as unknown as { comboColourTint: number }[]
    assert.strictEqual(h.length, 1, `${c.kind}@${c.time}`)
    const expected = c.kind === 'banana' ? BANANA_COLOURS[nextInt(3, Math.trunc(c.time))]! : comboColourTint({ indexInBeatmap: c.indexInBeatmap, comboIndexWithOffsets: 1 })
    assert.strictEqual(h[0]!.comboColourTint, expected, `${c.kind}@${c.time} 的发光颜色`)
    if (c.kind === 'banana') {
      seenBananaColours.add(expected)
      // 香蕉色不随谱面连击色变（同一时刻换连击序号不影响）——用连击色作对照必然不同于至少一档。
    }
  }
  assert.strictEqual(seenBananaColours.size, 3, '自检：12 个香蕉时刻应覆盖全部三种香蕉色')
  // 自检：香蕉色与连击色确实可区分（否则本测试对"误用连击色"不敏感）。
  for (const b of BANANA_COLOURS) for (let i = 0; i < 4; i++) assert.notStrictEqual(b, comboColourTint({ indexInBeatmap: i, comboIndexWithOffsets: i }), '香蕉色与默认连击色不得相同')
})

test('22l：开 SY 时发光颜色 = 物件的强调色 accentTint（官方 `Catcher.cs:224` 读 `AccentColour.Value`，SY 每帧把它覆盖成时值色 / 水滴的 LightGreen）；香蕉的 accentTint 为 null，仍是香蕉色', () => {
  const cases: { kind: CatchObjectKind; time: number; accentTint: number | null }[] = [
    { kind: 'fruit', time: 1250, accentTint: 0xe0435c },
    { kind: 'droplet', time: 1250, accentTint: 0x90ee90 },
    { kind: 'tinyDroplet', time: 1250, accentTint: 0x90ee90 },
    { kind: 'banana', time: 1250, accentTint: null },
  ]
  for (const c of cases) {
    const objs = makeObjects(rng(11), 1)
    const o = objs[0]!
    Object.assign(o, { kind: c.kind, maxResult: MAX_RESULT[c.kind], x: 256, time: c.time, comboIndexWithOffsets: 1, accentTint: c.accentTint })
    const ruleset = new FakeRuleset(objs, rng(12))
    const { internals, hook } = makeRenderer()
    o.judged = true
    o.result = o.maxResult
    o.judgedAtMs = c.time
    o.comboAtJudgement = 10
    internals.updateCatchStackAndDrops(ruleset, computeTransform(1280, 720), c.time + 100)
    const h = hook().hitLighting as unknown as { comboColourTint: number }[]
    assert.strictEqual(h.length, 1, c.kind)
    assert.strictEqual(h[0]!.comboColourTint, c.accentTint ?? BANANA_COLOURS[nextInt(3, Math.trunc(c.time))]!, `${c.kind} 的发光颜色`)
  }
})

// ===========================================================================
// G. 69：设置「命中光效」（官方 `Catcher.cs:172` 绑 `OsuSetting.HitLighting`，`:223` `if (hitLighting.Value) addLighting(...)`）
//    关着：命中不生成打击发光（盘上堆叠、掉落、炸开不受影响，`:220-221` 的 placeCaughtObject 在它之前、与它无关）；
//    读法：每次命中读一次，所以只影响之后的命中，已经在放的发光放完。
// ===========================================================================

/** 一个命中的 fruit，judgedAtMs = `time`，返回渲染器与它的钩子。 */
function judgedFruit(time: number): { internals: RendererInternals; hook: PlateHook; ruleset: FakeRuleset; o: CatchObjectState } {
  const objs = makeObjects(rng(21), 1)
  const o = objs[0]!
  Object.assign(o, { kind: 'fruit', maxResult: HitResult.Great, x: 256, time })
  const ruleset = new FakeRuleset(objs, rng(22))
  const { internals, hook } = makeRenderer()
  o.judged = true
  o.result = HitResult.Great
  o.judgedAtMs = time
  o.comboAtJudgement = 10
  return { internals, hook, ruleset, o }
}

test('69：设置「命中光效」关：命中不生成打击发光（条目、可见视觉、钩子都是空），盘上堆叠照常；开（缺省）则有', (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const transform = computeTransform(1280, 720)

  const on = judgedFruit(1000)
  on.internals.updateCatchStackAndDrops(on.ruleset, transform, 1100)
  assert.strictEqual(on.hook().hitLighting.length, 1, '缺省开：命中后有一条打击发光')
  assert.strictEqual(on.internals.hitLightingEntries.length, 1)

  setSetting(SETTINGS_SCHEMA.hitLighting, false)
  const off = judgedFruit(1000)
  off.internals.updateCatchStackAndDrops(off.ruleset, transform, 1100)
  assert.strictEqual(off.hook().hitLighting.length, 0, '关：没有打击发光')
  assert.strictEqual(off.internals.hitLightingEntries.length, 0, '关：连条目都不建')
  assert.strictEqual(off.internals.hitLightingAssigned.size, 0, '关：没有占用视觉')
  assert.strictEqual(off.hook().plate.length, 1, '关：果子照样放上盘（官方 `placeCaughtObject` 与命中光效设置无关，`Catcher.cs:220-224`）')
})

test('69：设置按命中读——开着命中的发光中途关掉也放完；关着命中的不补；之后新的命中按当时的设置', (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const transform = computeTransform(1280, 720)
  const objs = makeObjects(rng(31), 3)
  const times = [1000, 1100, 1200]
  objs.forEach((o, i) => Object.assign(o, { kind: 'fruit', maxResult: HitResult.Great, x: 256, time: times[i]!, comboIndexWithOffsets: 0 }))
  const ruleset = new FakeRuleset(objs, rng(32))
  const { internals, hook } = makeRenderer()
  const judge = (i: number): void => {
    const o = objs[i]!
    o.judged = true
    o.result = HitResult.Great
    o.judgedAtMs = times[i]!
    o.comboAtJudgement = 10 + i
  }
  const starts = (): number[] => hook().hitLighting.map((e) => e.startTimeMs)

  judge(0) // 开着：有发光
  internals.updateCatchStackAndDrops(ruleset, transform, 1050)
  assert.deepStrictEqual(starts(), [1000])

  setSetting(SETTINGS_SCHEMA.hitLighting, false)
  judge(1) // 关着：不生成
  internals.updateCatchStackAndDrops(ruleset, transform, 1150)
  assert.deepStrictEqual(starts(), [1000], '1000 那条是开着时生成的，关了设置也还在；1100 的没有')

  setSetting(SETTINGS_SCHEMA.hitLighting, true)
  internals.updateCatchStackAndDrops(ruleset, transform, 1180)
  assert.deepStrictEqual(starts(), [1000], '1100 是关着时命中的，打开设置也不补')

  judge(2) // 打开后命中：生成
  internals.updateCatchStackAndDrops(ruleset, transform, 1250)
  assert.deepStrictEqual(starts(), [1000, 1200])
})
