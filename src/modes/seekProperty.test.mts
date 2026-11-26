// 26b-fix 号票第 5 条：四模式 × 演示谱面 × 早/晚输入（含现场路径：输入落在两帧之间，以及
// `InputCapture.ts` 的 `correctedTrackTimeMs` 排队延迟回推场景）× 多步时钟网格的属性测试。
//
// 断言两条不变量：
//   (a) 全程推进不抛错——`JudgementStack.checkMonotonic()` 只要被违反就会 throw（见
//       `judgementStack.ts`），本文件从不 try/catch 这条路径，让它直接顶到 `node --test` 失败即
//       为"抓到了"。
//   (b) `seekTo(M)` 之后的成绩快照，逐字段等于"从零只推进到 M"的成绩快照；从 M 沿同一批真实
//       调用序列前进回 T，逐字段等于回退前的快照。
//       例外（裁定 1，19i 段 B）：catch 非网格 M 的 catcherX 按 4 个 f32 ulp 容差比较，见 `offGridFloat`。
//
// **驱动模型是真现场时钟，不是回放时序**：`advance()` 按固定网格步进（与输入时机完全无关），
// 每个输入携带自己的 `timeMs`（可能早于/晚于它实际被 `applyInput()` 喂入时的那次 `advance()`
// 网格点——`deliverAt`），`deliverAt` 总是 `>= timeMs` 且总在网格上：
//   `deliverAt = (ceil(timeMs / step) + extraLatencyTicks) * step`
// `extraLatencyTicks` 有一部分取 0（输入落在紧邻的两帧之间，貌似"现场但不算晚"）,一部分取 1~2
// （更严重的排队延迟，`timeMs` 可能落在比"上一次已经跑过的 advance()"更早的位置——直接对应
// 本票修的 crash 场景：`advance(F)`（期间可能已经把这个物件被动判 Miss）之后才收到
// `applyInput(timeMs<F)`）。这比只喂"回放式"（`advance(t)` 紧跟 `applyInput(t)`，`t` 相同）的
// 驱动方式更贴近真实的 `InputCapture` 时基，也是 `advance(F)` 参数恒 `>=` 同一时刻或更早喂入的
// 输入 `timeMs` 这条不变量真正会被违反的地方（关键：用整数网格步序号 `k` 而不是浮点累加算网格
// 点，`step=1000/60` 这类无限小数下浮点累加会漂移，`deliverAt` 与驱动循环各自的网格点可能因为
// ULP 级误差对不上）。
//
// **不覆盖 Adaptive Speed**：`OsuRuleset.seek.test.mts` 的 M7 测试与 `adaptiveSpeedRate.ts` 头
// 注释已经证明 `revertHitResult` 的 LERP 起点用的是回退后（而非回退前）的 `targetRate`——这是
// 一处已知的、匹配官方的非对称性，`seek 之后 == 从零播放到 M` 在启用 Adaptive Speed 时并不成立。
// 本文件的四个 ruleset 实例都不调用 `enableAdaptiveSpeed()`。
//
// M 的选取：只从"实际发过 advance() 的网格点"里选（`Fk`），不取任意值——`updateDrain()` 的
// `isWithinNoDrainPeriod` 只看步进终点（`healthProcessor.ts` 头注释里的既有、非 bug 属性，
// `CatchRuleset.seek.test.mts` 的 S2c 用例已经专门验证过"离网 M"会产生这条无关的伪发散），
// 网格对齐的 M 天然避开这个坑，也正是票面"多步时钟网格"这条要求的字面意思。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoOsuText } from '../testing/demoBeatmaps.ts'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { CatchRuleset } from './catch/CatchRuleset.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'

// ---- 种子化 PRNG（mulberry32，无第三方依赖）——每条断言消息里都带种子，方便复现。 ----
function mulberry32(seed: number): () => number {
  let s = seed | 0
  return function next(): number {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function loadDemoBeatmap(mode: RulesetId): Beatmap {
  const bm = parseBeatmap(demoOsuText(mode), { onWarning: () => {} })
  if (bm.general.mode !== mode) throw new Error(`26b-fix 属性测试：demo ${mode} 谱面的 mode 是 ${bm.general.mode}`)
  return bm
}

interface ScoreSnapshot {
  score: number
  combo: number
  judged: number
  health: number
  hasFailed: boolean
  // 26c 号票：核实方指出快照只比 5 个计分字段抓不到"旁路状态字段用错时间键"这类缺陷（mania
  // isHolding、catch catcherX 都不受 JudgementStack 管辖，见各自 seekTo 头注释）——`extra`
  // 是各模式自己提供的额外字段（可选，`undefined` 表示这个模式没有要补的旁路状态）。
  extra?: unknown
}

interface DrivableRuleset<TInput> {
  advance(trackTimeMs: number): void
  applyInput(input: TInput): void
  getScoreState(): { totalScore: number; combo: number; judgedCount: number; health: number; hasFailed: boolean }
  seekTo(targetMs: number): number
}

function snapshot<TInput>(rs: DrivableRuleset<TInput>, extra?: (rs: DrivableRuleset<TInput>) => unknown): ScoreSnapshot {
  const s = rs.getScoreState()
  // health 四舍五入到 1e-9——见 `OsuRuleset.seek.test.mts`/`CatchRuleset.seek.test.mts` 的
  // `*HealthSnapshot()`：merge-replay 路径与直线正向累加路径数学等价但不是逐位相同，1 ULP 级
  // 浮点噪声不是真的分歧。
  return {
    score: s.totalScore,
    combo: s.combo,
    judged: s.judgedCount,
    health: Number(s.health.toFixed(9)),
    hasFailed: s.hasFailed,
    extra: extra ? extra(rs) : undefined,
  }
}

/** f32 在 x 处的一个 ulp：2^(floor(log2 x) − 23)；x 为 0 时取最小正规数 2^-126 的 ulp，即 2^-149。
 *  `Math.log2` 在 2 的幂附近可能差一个舍入，所以用 2^e ≤ |x| < 2^(e+1) 校正一次。 */
function f32Ulp(x: number): number {
  const a = Math.abs(x)
  if (a === 0) return 2 ** -149
  let e = Math.floor(Math.log2(a))
  if (2 ** e > a) e -= 1
  else if (2 ** (e + 1) <= a) e += 1
  return Math.max(2 ** (e - 23), 2 ** -149)
}

/** |a − b| ≤ n × ulp(max(|a|, |b|))：f32 浮点字段的容差比较（只用于 catch 非网格 M 的 catcherX，裁定 1）。 */
function withinUlps(a: number, b: number, n: number): boolean {
  return Math.abs(a - b) <= n * f32Ulp(Math.max(Math.abs(a), Math.abs(b)))
}

/** 一次"现场"输入：`k` 是它被真正 `applyInput()` 喂入时所在的网格步序号（整数，配合 `step`
 *  换算成毫秒——用整数序号而不是浮点毫秒做 map key，见文件头注释"浮点累加会漂移"）,`input` 是
 *  这次输入自己携带的（可能早于 `k*step` 的）payload。 */
interface LiveDelivery<TInput> {
  readonly k: number
  readonly input: TInput
}

function buildTickMap<TInput>(deliveries: readonly LiveDelivery<TInput>[]): Map<number, TInput[]> {
  const m = new Map<number, TInput[]>()
  for (const d of deliveries) {
    const list = m.get(d.k)
    if (list) list.push(d.input)
    else m.set(d.k, [d.input])
  }
  return m
}

/** 真现场驱动：网格步进与输入时机完全解耦——每个整数网格步 `k`（毫秒 `k*step`）先
 *  `advance(k*step)`，再喂这一步到期的输入（可能是 `timeMs < k*step` 的回退时间戳）。 */
function driveLive<TInput>(rs: DrivableRuleset<TInput>, tickMap: ReadonlyMap<number, readonly TInput[]>, fromK: number, toK: number, step: number): void {
  for (let k = fromK; k <= toK; k++) {
    rs.advance(k * step)
    const due = tickMap.get(k)
    if (due) for (const input of due) rs.applyInput(input)
  }
}

/** 给定物件时刻，随机产出 `{timeMs, k}`：
 *   - `timeMs` 相对物件时刻早/晚（覆盖窗口内提前、窗口边缘、窗口外——窗口外大多会先被
 *     `advance()` 被动判掉,输入随后才追认或扑空,两种结局都不能让 `checkMonotonic` 抛错）；
 *   - `k`（换算成毫秒是 `deliverAt`）在 `timeMs` 自然所在的网格步之上再叠加 0~2 步的排队延迟
 *     ——延迟 >=1 步时，`deliverAt`（=已经跑过的 `advance()` 参数）就会严格大于 `timeMs`，
 *     正是 `InputCapture.ts` 的 `correctedTrackTimeMs` 回退场景与 26b-fix S1 crash 的直接类比。 */
function pickLiveDelivery(rnd: () => number, objTimeMs: number, windowMs: number, step: number): { timeMs: number; k: number } {
  const roll = rnd()
  let timeMs: number
  if (roll < 0.34) timeMs = objTimeMs - Math.floor(rnd() * windowMs * 0.8) // 早
  else if (roll < 0.67) timeMs = objTimeMs + Math.floor(rnd() * windowMs * 0.9) // 晚，仍在窗口内
  else timeMs = objTimeMs + Math.floor(rnd() * windowMs * 1.6) // 窗口外——大概率被 advance() 先判掉
  timeMs = Math.max(0, timeMs)
  const naturalK = Math.ceil(timeMs / step)
  const extraLatencyTicks = rnd() < 0.45 ? (rnd() < 0.5 ? 1 : 2) : 0
  return { timeMs, k: naturalK + extraLatencyTicks }
}

const GRID_STEPS = [4, 1000 / 60, 33, 50]
const ITERATIONS = 24
// 26d 号票（opus 核实 26c 号票 item5/item6"G"一条）：每轮回退的 M 不再只取一个网格对齐的点——
// 每轮从"网格对齐"与"网格内部任意点（非网格）"各抽若干个，且同一轮里多个 M 依次验证（不是
// 抽一次就结束）。非网格 M 不再回避"isWithinNoDrainPeriod 只看步进终点"这条属性——26d 号票已经
//把 `seekTo()` 前跳/回退改成与逐帧 1000/60ms 播放完全等价（见 `OsuRuleset.seekTo`/
// `CatchRuleset.seekTo` 头注释,`drainbound`/`drainprobe` 系列复现脚本已验证任意 M 都不再有
// 与"逐帧参照"无关的伪发散），"避开网格点"这条历史限制不再需要。
const M_PER_ITERATION = 4

/** 通用属性主体——四个模式共享同一套"生成现场 deliveries → 全量正向推进 → 多个随机 M（网格对齐
 *  与非网格各半）依次回退 → 与新鲜实例比对 → 前进回 T 再比对"流程，只有"怎么从物件生成
 *  deliveries"这一步按模式各写各的。 */
function runSeekProperty<TInput>(opts: {
  seedBase: number
  lastObjectEndMs: number
  buildDeliveries: (rnd: () => number, step: number) => LiveDelivery<TInput>[]
  makeRuleset: () => DrivableRuleset<TInput>
  /** 26c 号票：额外的旁路状态字段（`isHolding`/`catcherX` 等），不受 JudgementStack 管辖，
   *  用它才能抓到"旁路输入日志与判定栈用的时间键不一致"这类缺陷——只比 5 个计分字段看不见。 */
  extra?: (rs: DrivableRuleset<TInput>) => unknown
  /** 裁定 1（19i 段 B）：只用于非网格 M 的「回退到 M」比较。这一个 float 字段按 `ulps` 个 ulp 容差比较（`value` 取原始、未量化的值），
   *  `restExtra` 给出 extra 里其余的字段，照旧逐位比。网格对齐 M 与「前进回 T」不用它。 */
  offGridFloat?: {
    value: (rs: DrivableRuleset<TInput>) => number
    restExtra: (rs: DrivableRuleset<TInput>) => unknown
    ulps: number
  }
}): void {
  for (let iter = 0; iter < ITERATIONS; iter++) {
    const seed = opts.seedBase + iter
    const rnd = mulberry32(seed)
    const step = GRID_STEPS[iter % GRID_STEPS.length]!

    const deliveries = opts.buildDeliveries(rnd, step)
    const tickMap = buildTickMap(deliveries)

    const maxK = Math.max(...deliveries.map((d) => d.k), Math.ceil(opts.lastObjectEndMs / step))
    const finalK = maxK + Math.ceil(800 / step)
    const T = finalK * step

    const seeked = opts.makeRuleset()
    assert.doesNotThrow(() => driveLive(seeked, tickMap, 0, finalK, step), `种子=${seed} step=${step.toFixed(3)} T=${T}：正向推进到 T 不应该抛错（单调性）`)
    const snapshotT = snapshot(seeked, opts.extra)

    // 每轮依次验证 M_PER_ITERATION 个不同的 M——一半网格对齐（mK*step），一半是网格内部任意点
    // （mK*step 加上一个 (0,1) 的随机分数 × step，严格落在两个网格点之间）。每次都从"回退前的
    // 完整快照"重新出发，验证结束后前进回 T 复位,不让多个 M 之间互相污染。
    for (let mi = 0; mi < M_PER_ITERATION; mi++) {
      const mK = Math.floor(rnd() * finalK)
      const offGrid = mi % 2 === 1
      const M = offGrid ? mK * step + (0.1 + 0.8 * rnd()) * step : mK * step
      const ctx = () => `种子=${seed} step=${step.toFixed(3)} M=${M} (${offGrid ? '非网格' : '网格对齐'}) T=${T}`

      seeked.seekTo(M)
      const afterSeek = snapshot(seeked, opts.extra)

      const fresh = opts.makeRuleset()
      driveLive(fresh, tickMap, 0, mK, step)
      if (offGrid) fresh.advance(M) // 补上网格点到 M 之间的最后一小步（见 seekTo(M) 本身就是任意点）
      const freshSnapshot = snapshot(fresh, opts.extra)

      if (offGrid && opts.offGridFloat) {
        // 裁定 1（19i 段 B）：非网格 M 的「只播放到 M」是一次 advance(M)，`seekTo(M)` 的尾巴照 26d 契约按 1000/60 分步。
        // 接盘位置每一步都舍入成 float，所以两种切法的结果与分段有关，差几个 ulp；判定、分数、血量仍逐位相等。
        const g = opts.offGridFloat
        assert.deepEqual(
          { ...afterSeek, extra: g.restExtra(seeked) },
          { ...freshSnapshot, extra: g.restExtra(fresh) },
          `${ctx()}：回退到 M 应该逐字段等于只播放到 M（浮点字段除外）`,
        )
        const a = g.value(seeked)
        const b = g.value(fresh)
        assert.ok(withinUlps(a, b, g.ulps), `${ctx()}：回退到 M 的浮点字段应在 ${g.ulps} 个 ulp 之内（实际 ${a} 对 ${b}）`)
      } else {
        assert.deepEqual(afterSeek, freshSnapshot, `${ctx()}：回退到 M 应该逐字段等于只播放到 M`)
      }

      driveLive(seeked, tickMap, mK + 1, finalK, step)
      assert.deepEqual(snapshot(seeked, opts.extra), snapshotT, `${ctx()}：前进回 T 应该逐字段等于回退前的快照`)
    }
  }
}

// ============================== osu! ==============================

test('属性：osu!（demo 谱面）现场时钟驱动、四种网格步长下 seek(M)==只播放到 M，前进回 T==回退前快照，全程不违反单调性', () => {
  const beatmap = loadDemoBeatmap('osu')
  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)
  const objectTimes = probe.circleStates.map((c) => ({ time: c.time, x: c.x, y: c.y }))
  assert.ok(objectTimes.length >= 4, 'demo osu 谱面应该至少有几个可判定物件')
  const windowMs = 200
  const lastObjectEndMs = objectTimes[objectTimes.length - 1]!.time

  type Input = { kind: 'down' | 'up'; x: number; y: number; timeMs: number }

  runSeekProperty<Input>({
    seedBase: 1000,
    lastObjectEndMs,
    makeRuleset: () => {
      const rs = new OsuRuleset()
      rs.loadBeatmap(beatmap)
      return rs
    },
    buildDeliveries: (rnd, step) => {
      const deliveries: LiveDelivery<Input>[] = []
      for (const o of objectTimes) {
        const down = pickLiveDelivery(rnd, o.time, windowMs, step)
        deliveries.push({ k: down.k, input: { kind: 'down', x: o.x, y: o.y, timeMs: down.timeMs } })
        const upTimeMs = down.timeMs + 20 + Math.floor(rnd() * 30)
        deliveries.push({ k: down.k, input: { kind: 'up', x: o.x, y: o.y, timeMs: upTimeMs } })
      }
      return deliveries
    },
  })
})

// ============================== taiko ==============================

test('属性：taiko（demo 谱面）现场时钟驱动、四种网格步长下 seek(M)==只播放到 M，前进回 T==回退前快照，全程不违反单调性', () => {
  const beatmap = loadDemoBeatmap('taiko')
  const probe = new TaikoRuleset()
  probe.loadBeatmap(beatmap)
  const hits = probe.objectStates.filter((o) => o.kind === 'hit') as ReadonlyArray<{ kind: 'hit'; time: number; hitType: 'centre' | 'rim' }>
  assert.ok(hits.length >= 4, 'demo taiko 谱面应该至少有几个可判定的 hit')
  const windowMs = 120
  const lastObjectEndMs = hits[hits.length - 1]!.time

  type Input = { type: 'press'; action: 'centreLeft' | 'rimLeft'; timeMs: number }

  runSeekProperty<Input>({
    seedBase: 2000,
    lastObjectEndMs,
    makeRuleset: () => {
      const rs = new TaikoRuleset()
      rs.loadBeatmap(beatmap)
      return rs
    },
    buildDeliveries: (rnd, step) => {
      const deliveries: LiveDelivery<Input>[] = []
      for (const h of hits) {
        const d = pickLiveDelivery(rnd, h.time, windowMs, step)
        const action = h.hitType === 'centre' ? 'centreLeft' : 'rimLeft'
        deliveries.push({ k: d.k, input: { type: 'press', action, timeMs: d.timeMs } })
      }
      return deliveries
    },
  })
})

// ============================== mania ==============================

test('属性：mania（demo 谱面）现场时钟驱动、四种网格步长下 seek(M)==只播放到 M，前进回 T==回退前快照，全程不违反单调性', () => {
  const beatmap = loadDemoBeatmap('mania')
  const probe = new ManiaRuleset()
  probe.loadBeatmap(beatmap)
  const objects = probe.columnObjects
  assert.ok(objects.length >= 4, 'demo mania 谱面应该至少有几个可判定物件')
  const windowMs = 130
  const lastObjectEndMs = objects.reduce((max, o) => Math.max(max, o.kind === 'tap' ? o.time : o.tailTime), 0)

  type Input = { column: number; action: 'press' | 'release'; timeMs: number }

  runSeekProperty<Input>({
    seedBase: 3000,
    lastObjectEndMs,
    makeRuleset: () => {
      const rs = new ManiaRuleset()
      rs.loadBeatmap(beatmap)
      return rs
    },
    // 26c 号票：`isHolding` 不受 JudgementStack 管辖（`holdInputLog` 按 `deliveredAtMs` 截断，
    // 见该字段头注释）——只比 5 个计分字段测不出"截断键用错"这类缺陷，这里把每条长条此刻的
    // `isHolding` 也纳入快照比较。
    extra: (rs) => (rs as unknown as ManiaRuleset).columnObjects.filter((o) => o.kind === 'hold').map((o) => o.isHolding),
    buildDeliveries: (rnd, step) => {
      const deliveries: LiveDelivery<Input>[] = []
      for (const o of objects) {
        if (o.kind === 'tap') {
          const d = pickLiveDelivery(rnd, o.time, windowMs, step)
          deliveries.push({ k: d.k, input: { column: o.column, action: 'press', timeMs: d.timeMs } })
        } else {
          const press = pickLiveDelivery(rnd, o.headTime, windowMs, step)
          deliveries.push({ k: press.k, input: { column: o.column, action: 'press', timeMs: press.timeMs } })
          const release = pickLiveDelivery(rnd, o.tailTime, windowMs, step)
          const releaseTimeMs = Math.max(press.timeMs + 1, release.timeMs)
          const releaseK = Math.max(press.k, release.k)
          deliveries.push({ k: releaseK, input: { column: o.column, action: 'release', timeMs: releaseTimeMs } })
        }
      }
      return deliveries
    },
  })
})

// ============================== catch ==============================

// catch 的 `CatchInputEvent.timeMs` 字段不参与移动物理积分（见 `CatchRuleset.ts` 该字段头
// 注释："移动积分只读 advance() 传入的帧时间戳，不做按键发生在两帧之间的子步插值")——它没有
// "早/晚于某个物件时刻"这个概念，接盘只认"这个网格点上哪些移动键是按住的"。属性测试因此改成
// 随机在网格点上翻转 moveLeft/moveRight/dash 的按住状态，覆盖的是同一条不变量（seek 等价 + 不
// 违反单调性），只是把"早/晚输入"换成 catch 架构下真正有意义的等价物："按键翻转发生在任意网格
// 点上"。
//
// 26c 号票：`timeMs` 虽然不参与物理积分，但**参与 `moveInputLog` 的记账/截断**（该字段
// 26b/26c 号票头注释）——`seekTo()` 用它重新推导 `catcherXState`。这里加入 backdate（真实按键
// 时刻可能早于它被投递的网格步，`InputCapture.ts` 的排队延迟回推场景），覆盖"旁路输入日志与
// 判定栈用的时间键不一致"这条缺陷（`deliveredAtMs` 才是正确的截断键，不是这里生成的 `timeMs`）。
test('属性：catch（demo 谱面）随机移动序列、四种网格步长下 seek(M)==只播放到 M，前进回 T==回退前快照，全程不违反单调性', () => {
  const beatmap = loadDemoBeatmap('catch')
  const probe = new CatchRuleset()
  probe.loadBeatmap(beatmap)
  const objects = probe.objectStates
  assert.ok(objects.length >= 4, 'demo catch 谱面应该至少有几个可判定物件')
  const lastObjectEndMs = objects[objects.length - 1]!.time

  type Input = { action: 'moveLeft' | 'moveRight' | 'dash'; pressed: boolean; timeMs: number }

  runSeekProperty<Input>({
    seedBase: 4000,
    lastObjectEndMs,
    makeRuleset: () => {
      const rs = new CatchRuleset()
      rs.loadBeatmap(beatmap)
      return rs
    },
    // 26c 号票：`catcherXState`/`isHyperDashing` 不受 JudgementStack 管辖（`moveInputLog` 按
    // `deliveredAtMs` 截断，见该字段头注释）——只比 5 个计分字段测不出"截断键用错"这类缺陷。
    extra: (rs) => {
      const r = rs as unknown as CatchRuleset
      return { catcherX: Number(r.catcherX.toFixed(6)), isHyperDashing: r.isHyperDashing }
    },
    // 裁定 1（19i 段 B）：非网格 M 的「回退到 M」比较 catcherX 时不量化，按 4 个 f32 ulp 容差；其余字段照旧逐位比。
    // 网格对齐 M 与「前进回 T」仍用上面 6 位小数的快照，不放宽。原因：非网格 M 的「只播放到 M」是一次 advance(M)，
    // `seekTo(M)` 的尾巴按 1000/60 分步，接盘位置每步舍入成 float，两者差几个 ulp；判定、分数、血量仍逐位相等。
    offGridFloat: {
      value: (rs) => (rs as unknown as CatchRuleset).catcherX,
      restExtra: (rs) => ({ isHyperDashing: (rs as unknown as CatchRuleset).isHyperDashing }),
      ulps: 4,
    },
    buildDeliveries: (rnd, step) => {
      const deliveries: LiveDelivery<Input>[] = []
      const finalK = Math.ceil((lastObjectEndMs + 800) / step)
      let leftHeld = false
      let rightHeld = false
      let dashHeld = false
      // 26c 号票：`backdate` ——按键真实发生时刻可能早于它被投递的网格步（`InputCapture.ts` 的
      // `correctedTrackTimeMs` 排队延迟回推场景），修之前 `moveInputLog` 按这个回溯的原始
      // `timeMs` 截断，而不是按真正投递（=生效）的网格步，见该字段头注释"backdate 复现"一条。
      const backdate = (t: number): number => (rnd() < 0.4 ? Math.max(0, t - Math.floor(rnd() * step)) : t)
      for (let k = 0; k <= finalK; k++) {
        const t = k * step
        if (rnd() < 0.15) {
          leftHeld = !leftHeld
          deliveries.push({ k, input: { action: 'moveLeft', pressed: leftHeld, timeMs: backdate(t) } })
        }
        if (rnd() < 0.15) {
          rightHeld = !rightHeld
          deliveries.push({ k, input: { action: 'moveRight', pressed: rightHeld, timeMs: backdate(t) } })
        }
        if (rnd() < 0.1) {
          dashHeld = !dashHeld
          deliveries.push({ k, input: { action: 'dash', pressed: dashHeld, timeMs: backdate(t) } })
        }
      }
      return deliveries
    },
  })
})

// ============================== 同一帧间隙内的倒序输入（26c 号票） ==============================
//
// 前面四条属性测试的 `pickLiveDelivery` 用"自然网格步 + 0~2 步排队延迟"模拟迟到，但同一个物件
// 只产生一次投递，从不会让两个不同物件的投递落在同一个 k 却彼此倒序——round1 的 opus 核实方
// 正是抓住这个盲区：mania 和弦、taiko 大音符双手、osu 两键在同一个帧间隙内先后到达、但修正后的
// 时间戳互相倒序，是这三个模式的常规操作形状，不是边界情形。这里对三个模式各用多个随机种子，
// 生成"紧邻的两个物件、按键都投递到同一个网格步、按时间戳倒序到达"的场景，断言全程不抛错、
// 两次输入都被处理（不静默丢弃）。

function assertNoThrowAndBothJudged(label: string, run: () => { firstJudged: boolean; secondJudged: boolean }): void {
  let result: { firstJudged: boolean; secondJudged: boolean } | undefined
  assert.doesNotThrow(() => {
    result = run()
  }, `${label}：不应该抛错`)
  assert.equal(result!.firstJudged, true, `${label}：先到达的输入不应该丢失`)
  assert.equal(result!.secondJudged, true, `${label}：后到达但时间戳更早的输入不应该被静默丢弃`)
}

// 26d 号票（opus 核实 item5/item6"G"一条）：光断言"不抛异常+两次都被判定"抓不住"判定结果本身
// 被判错"这类缺陷（比如时间戳排错导致命中窗口算错）——补一个按分数比较的版本：把同一组
// （timeMs 固定、只是 `applyInput` 调用顺序颠倒）的输入，分别用"倒序到达"和"按时间戳顺序到达"
// 各喂一遍独立实例，断言两边最终 分数/连击/判定数/失败态 完全一致。
// **只比这 4 个字段，不比完整 `getScoreState()`**：两个物件挨得极近时,"这次点击该配给哪个
// 物件"本身就是一次贪心最近匹配,调用顺序换了、配对关系也可能跟着换（taiko 实测：交换后
// `hitEvents[].timeOffsetMs` 从 10/-10 变成 11/-11——两次点击各自配到了对方的物件,但两次都还是
// Great,连击/分数完全不变）,这是**合法的物件归属互换**,不是判错;只有"归属换了但最终分数/
// 连击/失败态也跟着错"才是真正要抓的缺陷。
function assertMatchesInOrderDelivery(label: string, runReversed: () => { totalScore: number; combo: number; judgedCount: number; hasFailed: boolean }, runInOrder: () => { totalScore: number; combo: number; judgedCount: number; hasFailed: boolean }): void {
  const pick = (s: { totalScore: number; combo: number; judgedCount: number; hasFailed: boolean }) => ({
    totalScore: s.totalScore,
    combo: s.combo,
    judgedCount: s.judgedCount,
    hasFailed: s.hasFailed,
  })
  assert.deepEqual(pick(runReversed()), pick(runInOrder()), `${label}：倒序到达与按时间戳顺序到达应该产出完全一致的分数状态`)
}

test('属性：同一帧间隙内两个物件的按键倒序到达——osu!/taiko/mania 多个随机种子都不应该抛错或丢输入（26c）', () => {
  for (let seed = 5000; seed < 5000 + ITERATIONS; seed++) {
    const rnd = mulberry32(seed)
    const gapMs = 1 + Math.floor(rnd() * 6) // 两个物件名义时刻相差 1~6ms（同一帧间隙内的典型间距）

    // osu!
    {
      const beatmap = parseBeatmap(
        `osu file format v14\n\n[General]\nMode: 0\n\n[Difficulty]\nHPDrainRate:5\nCircleSize:4\nOverallDifficulty:5\nApproachRate:5\nSliderMultiplier:1.4\n\n[TimingPoints]\n0,500,4,2,0,50,1,0\n\n[HitObjects]\n100,100,1000,1,0,0:0:0:0:\n300,300,${1000 + gapMs + 20},1,0,0:0:0:0:\n`,
        { onWarning: () => {} },
      )
      const rs = new OsuRuleset()
      rs.loadBeatmap(beatmap)
      const [a, b] = rs.circleStates
      rs.advance(990)
      assertNoThrowAndBothJudged(`osu 种子=${seed} gap=${gapMs}`, () => {
        rs.applyInput({ x: a!.x, y: a!.y, timeMs: 1000 + gapMs + 10 })
        rs.applyInput({ x: b!.x, y: b!.y, timeMs: 1000 + gapMs + 10 - 1 })
        return { firstJudged: a!.judged, secondJudged: b!.judged }
      })
      // 26d 号票：这里**不**补"倒序到达 == 按时间戳顺序到达"的分数比较——osu 的 note lock
      // （`StartTimeOrderedHitPolicy`，见 `applyInput` 里 `blocking` 那一段）会不会拦截/连带
      // miss 一个更早的未判定圆圈，取决于"这次点击发生时,更早的圆圈是否已经判定过"，这是一个
      // **调用顺序**（不是修正后的 `timeMs`）驱动的状态机——两次点击谁先被 `applyInput()` 调用，
      // 本来就可能产出不同的合法结果（真实游玩里两次点击谁先被处理也会有这个效果）。实测：交换
      // 调用顺序后 A 会被 note lock 连带 miss、B 判 300（totalScore 从 1000000 掉到
      // 119178）——这不是 26d 号票要修的缺陷（本条测试要守的只是"不抛异常、两次输入都不丢"，
      // 见文件头这条测试的说明）,taiko/mania 没有这个机制,下面两段补了分数比较。
    }

    // taiko
    {
      const beatmap = parseBeatmap(
        `osu file format v14\n\n[General]\nMode: 1\n\n[Difficulty]\nHPDrainRate:5\nCircleSize:5\nOverallDifficulty:5\nApproachRate:5\nSliderMultiplier:1.4\n\n[HitObjects]\n256,192,1000,1,0,0:0:0:0:\n256,192,${1000 + gapMs + 20},1,0,0:0:0:0:\n`,
        { onWarning: () => {} },
      )
      const rs = new TaikoRuleset()
      rs.loadBeatmap(beatmap)
      const objs = rs.objectStates as readonly { judged: boolean }[]
      rs.advance(990)
      assertNoThrowAndBothJudged(`taiko 种子=${seed} gap=${gapMs}`, () => {
        rs.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 + gapMs + 10 })
        rs.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 + gapMs + 10 - 1 })
        return { firstJudged: objs[0]!.judged, secondJudged: objs[1]!.judged }
      })
      assertMatchesInOrderDelivery(
        `taiko 种子=${seed} gap=${gapMs}`,
        () => rs.getScoreState(),
        () => {
          const fresh = new TaikoRuleset()
          fresh.loadBeatmap(beatmap)
          fresh.advance(990)
          fresh.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 + gapMs + 10 - 1 })
          fresh.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 + gapMs + 10 })
          return fresh.getScoreState()
        },
      )
    }

    // mania（同一时刻不同列，退化成每列独立，见 ManiaRuleset.ts 头注释）
    {
      const beatmap = parseBeatmap(
        `osu file format v14\n\n[General]\nMode: 3\n\n[Difficulty]\nCircleSize:4\nHPDrainRate:5\nOverallDifficulty:5\n\n[HitObjects]\n64,192,1010,1,0,0:0:0:0:\n192,192,1010,1,0,0:0:0:0:\n`,
        { onWarning: () => {} },
      )
      const rs = new ManiaRuleset()
      rs.loadBeatmap(beatmap)
      const objs = rs.columnObjects as readonly { judged: boolean }[]
      rs.advance(1000)
      assertNoThrowAndBothJudged(`mania 种子=${seed}`, () => {
        rs.applyInput({ column: 0, action: 'press', timeMs: 1010 })
        rs.applyInput({ column: 1, action: 'press', timeMs: 1008 })
        return { firstJudged: objs[0]!.judged, secondJudged: objs[1]!.judged }
      })
      assertMatchesInOrderDelivery(
        `mania 种子=${seed}`,
        () => rs.getScoreState(),
        () => {
          const fresh = new ManiaRuleset()
          fresh.loadBeatmap(beatmap)
          fresh.advance(1000)
          fresh.applyInput({ column: 1, action: 'press', timeMs: 1008 })
          fresh.applyInput({ column: 0, action: 'press', timeMs: 1010 })
          return fresh.getScoreState()
        },
      )
    }
  }
})

// ============================== catch：连续几次非网格 seek，中间夹着前进（19i 段 C3-F1，D404） ==============================
//
// 契约（段 B 裁定 1、2）：`seekTo(M)` 的尾巴按 1000/60 分步，每一步 `advance()` 都记进帧日志；帧日志的语义是「产生当前状态的那串
// `advance()` 调用」。所以任何一次 seek 之后的状态，必须等于「按当时的路径直播到 M」：路径里 ≤ F0 的那部分帧（F0 = 路径里 ≤ M 的
// 最大时刻，其中含此前各次 seek 留下的尾巴帧），再接 F0 起按 1000/60 到 M 的分步。
//
// 上面四条「回退到 M」属性拿「新实例只播网格帧」当参考，参考路径里没有此前 seek 留下的尾巴帧，所以只覆盖每张谱面的第一次 seek；
// 连续几次非网格 seek、中间夹着前进，之前只有 fuzz 守着（D398 就是 fuzz 抓到的；D404 查明 C1b 当时的参考漏了尾巴帧）。
//
// 参考 = 路径模型：本属性自己维护 `path`（直播实际走过的帧序列：网格帧带 tick 序号，尾巴帧不带），按上面的契约字面更新，每次比较时用
// 一个新实例只经公开的 `advance` / `applyInput` 按 `path` 重放。不读被测实例的任何内部日志，不 import 被测函数的中间结果。
// 比较的是整份接盘快照（位置、朝向、超级冲刺、过渡起点与分数）加计分字段，位置也逐位比（路径一致时 float 步骤完全相同）。
//
// 谱面随机含水果、滑条（tinyDroplet）、旋转器（香蕉）；按键随机翻转，一部分按键的 `timeMs` 早于投递时刻（backdate），超级冲刺由谱面
// 里相距远的水果自然产生。`CATCH_WALK_MIN_*` 防止属性在没有覆盖到这些分支时空过。

const CATCH_WALK_TAIL_MS = 1000 / 60
const CATCH_WALK_SEED_BASE = 41000
const CATCH_WALK_MAPS = 200
const CATCH_WALK_OPS = 16
const CATCH_WALK_KEY_P = 0.3
/** 覆盖下限，取实测的约一半（200 张 × 16 步，实测 2228 次 seek：其中路径带此前尾巴帧 1621；比较点里超级冲刺中 97、已判定 tinyDroplet 2449、
 *  已判定香蕉 2270；后三个是「比较点」的计数，每个比较点是一次 seek 或一次前进）。 */
const CATCH_WALK_MIN_TAIL_SEEKS = 800
const CATCH_WALK_MIN_HYPER_STATES = 45
const CATCH_WALK_MIN_TINY_STATES = 1000
const CATCH_WALK_MIN_BANANA_STATES = 1000

type CatchWalkInput = { action: 'moveLeft' | 'moveRight' | 'dash'; pressed: boolean; timeMs: number }
interface CatchWalkFrame {
  readonly t: number
  /** 网格帧的 tick 序号；seek 尾巴帧为 null。 */
  readonly k: number | null
}

function catchWalkBeatmap(rnd: () => number): { beatmap: Beatmap; lastMs: number } {
  const lines: string[] = []
  let t = 1000
  const n = 10 + Math.floor(rnd() * 22)
  for (let i = 0; i < n; i++) {
    const x = Math.floor(rnd() * 512)
    const roll = rnd()
    if (roll < 0.5) {
      lines.push(`${x},200,${t},1,0,0:0:0:0:`)
    } else if (roll < 0.8) {
      const len = 60 + Math.floor(rnd() * 240)
      const x2 = Math.max(0, Math.min(512, x + (rnd() < 0.5 ? len : -len)))
      lines.push(`${x},192,${t},2,0,L|${x2}:192,1,${len}`)
    } else {
      const dur = 40 + Math.floor(rnd() * 360)
      lines.push(`256,192,${t},12,0,${t + dur},0:0:0:0:`)
    }
    t += 20 + Math.floor(rnd() * 380)
  }
  const beatmap = parseBeatmap(
    `osu file format v128\n\n[General]\nMode: 2\nStackLeniency: 0.7\n\n[Difficulty]\nHPDrainRate:5\nCircleSize:5\nOverallDifficulty:5\nApproachRate:5\nSliderMultiplier:1.4\nSliderTickRate:1\n\n[TimingPoints]\n0,1000,4,0,0,50,1,0\n\n[HitObjects]\n${lines.join('\n')}\n`,
    { onWarning: () => {} },
  )
  return { beatmap, lastMs: t }
}

function catchWalkSnapshot(rs: CatchRuleset): Record<string, number | boolean | null> {
  const s = rs.getScoreState()
  return {
    x: rs.catcherX,
    direction: rs.catcherVisualDirection,
    hyper: rs.isHyperDashing,
    transitionStartMs: rs.hyperDashTransitionStartMs,
    transitionFraction: rs.hyperDashTransitionStartFraction,
    judged: s.judgedCount,
    score: s.totalScore,
    combo: s.combo,
    health: Number(s.health.toFixed(9)),
  }
}

function catchWalkFirstDiff(actual: Record<string, number | boolean | null>, expected: Record<string, number | boolean | null>): string | null {
  for (const key of Object.keys(expected)) {
    if (!Object.is(actual[key], expected[key])) return `${key}：seek 之后 ${String(actual[key])}，路径模型 ${String(expected[key])}`
  }
  return null
}

test('属性：catch 随机谱面（滑条、旋转器、超级冲刺）连续非网格 seek 夹着前进——每次之后都与「按当时路径直播到 M」逐位一致（路径模型，D404）', () => {
  const cover = { seeks: 0, tailSeeks: 0, hyperStates: 0, tinyStates: 0, bananaStates: 0 }

  for (let m = 0; m < CATCH_WALK_MAPS; m++) {
    const seed = CATCH_WALK_SEED_BASE + m
    const rnd = mulberry32(seed)
    const step = GRID_STEPS[m % GRID_STEPS.length]!
    const { beatmap, lastMs } = catchWalkBeatmap(rnd)
    const finalK = Math.ceil((lastMs + 600) / step)
    const lastT = finalK * step

    // 每个 tick 投递的按键（一部分 timeMs 早于投递时刻）。
    const backdate = (t: number): number => (rnd() < 0.4 ? Math.max(0, t - Math.floor(rnd() * step)) : t)
    const tickMap = new Map<number, CatchWalkInput[]>()
    let left = false
    let right = false
    let dash = false
    for (let k = 0; k <= finalK; k++) {
      const due: CatchWalkInput[] = []
      if (rnd() < CATCH_WALK_KEY_P) {
        left = !left
        due.push({ action: 'moveLeft', pressed: left, timeMs: backdate(k * step) })
      }
      if (rnd() < CATCH_WALK_KEY_P) {
        right = !right
        due.push({ action: 'moveRight', pressed: right, timeMs: backdate(k * step) })
      }
      if (rnd() < 0.03) {
        dash = !dash
        due.push({ action: 'dash', pressed: dash, timeMs: backdate(k * step) })
      }
      if (due.length > 0) tickMap.set(k, due)
    }

    const deliver = (rs: CatchRuleset, k: number): void => {
      const due = tickMap.get(k)
      if (due) for (const input of due) rs.applyInput(input)
    }
    const replay = (frames: readonly CatchWalkFrame[]): CatchRuleset => {
      const ref = new CatchRuleset()
      ref.loadBeatmap(beatmap)
      for (const frame of frames) {
        ref.advance(frame.t)
        if (frame.k !== null) deliver(ref, frame.k)
      }
      return ref
    }

    const opsRnd = mulberry32(seed * 7919 + 13)
    const live = new CatchRuleset()
    live.loadBeatmap(beatmap)
    let path: CatchWalkFrame[] = []
    const forwardTo = (kEnd: number): void => {
      const lastFrameT = path.length > 0 ? path[path.length - 1]!.t : -1
      for (let k = path.length === 0 ? 0 : Math.floor(lastFrameT / step) + 1; k <= kEnd; k++) {
        live.advance(k * step)
        deliver(live, k)
        path.push({ t: k * step, k })
      }
    }
    forwardTo(Math.floor(finalK * (0.5 + 0.5 * opsRnd())))

    let seekNo = 0
    for (let op = 0; op < CATCH_WALK_OPS; op++) {
      let label: string
      if (opsRnd() < 0.7) {
        // seek 到任意（几乎恒为非网格）M：可早于或晚于当前时刻，也可落在此前某次 seek 的尾巴里。
        const M = opsRnd() * lastT
        seekNo++
        let f0 = -Infinity
        for (const frame of path) if (frame.t <= M && frame.t > f0) f0 = frame.t
        const nextPath = path.filter((frame) => frame.t <= f0)
        const hadTail = nextPath.some((frame) => frame.k === null)
        for (let cur = f0; cur < M; ) {
          cur = Math.min(cur + CATCH_WALK_TAIL_MS, M)
          nextPath.push({ t: cur, k: null })
        }
        live.seekTo(M)
        path = nextPath
        label = `第 ${seekNo} 次 seek，M=${M}`
        cover.seeks++
        if (hadTail) cover.tailSeeks++
      } else {
        const lastFrameT = path[path.length - 1]!.t
        forwardTo(Math.min(finalK, Math.floor(lastFrameT / step) + 1 + Math.floor(opsRnd() * 25)))
        label = `seek 之后前进到 ${path[path.length - 1]!.t} ms`
      }

      const ref = replay(path)
      const expected = catchWalkSnapshot(ref)
      const diff = catchWalkFirstDiff(catchWalkSnapshot(live), expected)
      assert.equal(diff, null, `种子=${seed} 步长=${step}，第 ${op} 步操作（${label}）：第一个不等的字段 ${diff}`)
      if (expected.hyper === true) cover.hyperStates++
      if (ref.objectStates.some((o) => o.kind === 'tinyDroplet' && o.judged)) cover.tinyStates++
      if (ref.objectStates.some((o) => o.kind === 'banana' && o.judged)) cover.bananaStates++
    }
  }

  assert.ok(cover.tailSeeks >= CATCH_WALK_MIN_TAIL_SEEKS, `路径里带此前尾巴帧的 seek 只有 ${cover.tailSeeks} 次（共 ${cover.seeks} 次 seek）`)
  assert.ok(cover.hyperStates >= CATCH_WALK_MIN_HYPER_STATES, `比较时处于超级冲刺的只有 ${cover.hyperStates} 次`)
  assert.ok(cover.tinyStates >= CATCH_WALK_MIN_TINY_STATES, `比较时已判定过 tinyDroplet 的只有 ${cover.tinyStates} 次`)
  assert.ok(cover.bananaStates >= CATCH_WALK_MIN_BANANA_STATES, `比较时已判定过香蕉的只有 ${cover.bananaStates} 次`)
  console.log(`catch 路径模型属性覆盖：${JSON.stringify(cover)}`)
})
