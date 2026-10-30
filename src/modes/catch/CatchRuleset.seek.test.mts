// 26 号票：seek（逐物件判定回退）—— catch ruleset 的 `seekTo()` 单元测试。
//
// 验收条第 1 条（回退等于只播放到 M；前进回 T 等于回退前快照）与第 5 条（catch 冲刺状态的回退
// 正确）在这里落地。`catcherX`（接盘连续位置）刻意不参与回退——见 `CatchRuleset.ts` 类头注释
// "有意的范围缩减"：那是按键历史积分出来的连续量，不是判定驱动的离散状态，与 `OsuRuleset` 把
// 光标位置的回放责任留给调用方是同一条边界。本文件把每条用例的接盘位置固定在物件的 x 坐标上，
// 让判定结果不依赖"seek 后 catcherX 是否被重建"，只测判定/计分/血量/hyperdash 这些真正走
// `JudgementStack` 的状态。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function catchBeatmap(hitObjectsBlock: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v128

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

// 26d 号票：`playFrameByFrame` 按 1000/60ms 真实分步推进——不能像本文件历史上那样用单次
// `advance(bigMs)` 当"只播放到某个时刻"的替身。单次大跳变的 `advance()` 调用永远是它自己的
// "第一帧"（`lastTrackTimeMs===null` 分支），首帧 `dt` 恒为 0，等价于假装从实例化到 `bigMs`
// 之间完全没有真实掉血——这正是 opus 核实 26c 号票"emptylog"一条描述的同一个陷阱（`CatchRuleset.
// seekTo` 头注释），只是这里是测试自己的 fixture 踩了同一个坑，不是被测代码的坑。`seekTo()`
// 前跳尾巴 26d 号票起改成真实分步 `advance()`（见该方法头注释），会产生与"真的分步播放过去"
// 相同量级的被动掉血——继续用单次大跳变当"新鲜播放到 M"的参照,结果就会与 `seekTo()` 的正确
// 输出不一致（不是 `seekTo()` 错了,是参照本身从来没有真的"播放"过 (0,M) 这一段）。
function playFrameByFrame(ruleset: CatchRuleset, targetMs: number): void {
  const STEP_MS = 1000 / 60
  for (let t = 0; t < targetMs; t += STEP_MS) ruleset.advance(t)
  ruleset.advance(targetMs)
}

test('seek：接盘固定不动、三个果实全部接住——回退到 M 等于只播放到 M；再前进回 T 等于回退前快照', () => {
  // 三个果实全部落在接盘的出生点 x=256 上，接盘从不移动，判定结果因此与"seek 后 catcherX 是否
  // 被重建"完全无关——本用例只测判定栈本身。
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '256,200,1500,1,0,0:0:0:0:', '256,200,2000,1,0,0:0:0:0:'].join('\n'))

  const rsT = new CatchRuleset()
  rsT.loadBeatmap(beatmap)
  playFrameByFrame(rsT, 2500)
  const snapshotT = rsT.getScoreState()
  assert.equal(snapshotT.combo, 3)
  assert.equal(snapshotT.judgedCount, 3)
  assert.equal(rsT.objectStates.every((o) => o.result === HitResult.Great), true, '前置条件：三个都接住')

  const M = 1200
  const rsFreshM = new CatchRuleset()
  rsFreshM.loadBeatmap(beatmap)
  playFrameByFrame(rsFreshM, M)
  const snapshotM = rsFreshM.getScoreState()
  assert.equal(snapshotM.combo, 1)
  assert.equal(snapshotM.judgedCount, 1)

  const popped = rsT.seekTo(M)
  assert.ok(popped >= 2, `应该至少弹出后两个物件的判定，实际 ${popped}`)
  const afterSeek = rsT.getScoreState()
  assert.equal(afterSeek.combo, snapshotM.combo)
  assert.equal(afterSeek.judgedCount, snapshotM.judgedCount)
  assert.equal(afterSeek.totalScore, snapshotM.totalScore)
  assert.equal(afterSeek.accuracy, snapshotM.accuracy)
  assert.equal(afterSeek.health, snapshotM.health)
  assert.equal(afterSeek.hasFailed, snapshotM.hasFailed)
  assert.equal(rsT.objectStates[0]!.judged, true)
  assert.equal(rsT.objectStates[1]!.judged, false)
  assert.equal(rsT.objectStates[2]!.judged, false)

  // 再前进回 T：catch 的判定不需要重新喂离散点击（`advance()` 到达物件时刻就会自动判），
  // 直接把时钟推回 T 即可复现。
  rsT.advance(2500)
  const afterForward = rsT.getScoreState()
  assert.equal(afterForward.combo, snapshotT.combo)
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
  assert.equal(afterForward.accuracy, snapshotT.accuracy)
  assert.equal(afterForward.health, snapshotT.health)
})

test('seek：冲刺（hyperdash）状态的回退正确——回退到命中触发它之前，isHyperDashing 复原为 false', () => {
  // 与 `CatchRuleset.test.mts` 同一组 hyperdash 数据：0ms/x=0 与 10ms 后/x=400。
  const beatmap = catchBeatmap(['0,200,1000,1,0,0:0:0:0:', '400,200,1010,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 0 })
  ruleset.advance(1000)
  assert.equal(ruleset.objectStates[0]!.result, HitResult.Great)
  assert.equal(ruleset.isHyperDashing, true, '前置条件：命中后进入 hyperdash')

  const popped = ruleset.seekTo(999)
  assert.equal(popped, 1, '只应该弹出第一个物件自己的判定')
  assert.equal(ruleset.objectStates[0]!.judged, false)
  assert.equal(ruleset.isHyperDashing, false, 'hyperdash 状态应该回退到"这次命中发生前"——从未成立过')

  // 前进回同一时刻：重新推进即可复现（catch 判定不吃离散点击）。
  ruleset.advance(1000)
  assert.equal(ruleset.objectStates[0]!.result, HitResult.Great)
  assert.equal(ruleset.isHyperDashing, true, '重新推进应该复现回退前的 hyperdash 状态')
})

test('seek 成本：回退跨度只取决于 (M,T] 区间内的物件数，不因为 M 在整曲里的绝对位置靠后而变贵', () => {
  const lines: string[] = []
  for (let i = 0; i < 150; i++) lines.push(`256,200,${1000 + i * 200},1,0,0:0:0:0:`)
  const beatmap = catchBeatmap(lines.join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  const last = ruleset.objectStates[ruleset.objectStates.length - 1]!
  // 26b 号票：逐物件各自的时刻分别调用 `advance()`——不能一次性跳到 `last.time+1000`：
  // `judge()` 现在把 `judgedAtMs` 戳成"检测到它的那次 `advance()` 的真实 `trackTimeMs`"
  // （对照官方 `Time.Current`，见该方法头注释），一次性大跳跃会让全部 150 个物件共享同一个
  // `judgedAtMs`，不再代表"回退跨度只取决于 (M,T] 区间内的物件数"这条测试本身想验证的场景——
  // 真实 `Gameplay.svelte` 的 rAF 循环也是逐帧（远细于物件间距）调用 `advance()`，这里逐物件推进
  // 是对"真实帧粒度"更准确的模拟，不是为了迁就实现而放宽断言。
  for (const o of ruleset.objectStates) ruleset.advance(o.time)
  assert.equal(ruleset.getScoreState().judgedCount, 150)

  const popped = ruleset.seekTo(last.time - 1)
  assert.equal(popped, 1, '只应该弹出最后一个物件自己的判定')
  assert.equal(ruleset.getScoreState().judgedCount, 149)
})

// 26b 号票验收条第 5 条：`popped` 只反映"判定栈里有多少条目满足 judgedAtMs>targetMs"，一个
// "清空重来、从零逐步 advance() 重放到目标时刻"的错误实现（归档同款陷阱）一样能报出正确的
// `popped`。这里用注入的工作量计数器（advance() 调用次数，不是墙钟）直接测"seekTo() 内部干了
// 多少活"，并对比回退到早期物件与末尾物件两种目标位置。
//
// 26d 号票：`<=2` 的硬上限已放宽——同 `OsuRuleset.seek.test.mts` 同一条注释，`seekTo()` 前跳
// 尾巴改成按 1000/60ms 分步调用 `advance()`（修 opus 核实"catchpath"/"drainbound"两条,见
// `CatchRuleset.seekTo` 头注释），调用次数因此正比于"最近一次真实掉血记录到目标时刻"的时间
// 跨度（本用例恒为一个物件间隔 200ms），不再是恒定的 O(1)；但仍然与 `targetMs` 在整曲里的
// 绝对位置无关，`callsNearEnd === callsNearStart` 这条相等断言（"归档式整局重放"的反面证据）
// 不变。
test('seek 成本（work counter）：seekTo() 内部 advance() 调用次数只随"最近一次真实掉血记录到目标时刻"的时间跨度变化，不随目标位置的绝对位置增长', () => {
  const lines: string[] = []
  for (let i = 0; i < 150; i++) lines.push(`256,200,${1000 + i * 200},1,0,0:0:0:0:`)
  const beatmap = catchBeatmap(lines.join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  for (const o of ruleset.objectStates) ruleset.advance(o.time)
  assert.equal(ruleset.getScoreState().judgedCount, 150, '前置条件：150 个物件全部判定完毕')

  let advanceCalls = 0
  const originalAdvance = ruleset.advance.bind(ruleset)
  ruleset.advance = ((t: number) => {
    advanceCalls++
    originalAdvance(t)
  }) as typeof ruleset.advance

  const last = ruleset.objectStates[ruleset.objectStates.length - 1]!
  ruleset.seekTo(last.time - 1)
  const callsNearEnd = advanceCalls

  advanceCalls = 0
  const early = ruleset.objectStates[9]!
  ruleset.seekTo(early.time - 1)
  const callsNearStart = advanceCalls

  // 物件间隔恒为 200ms，按 1000/60ms 分步覆盖一个物件间隔至多 ceil(200/16.667)=12 步；
  // 给到 20 留安全余量，远小于物件总数 150。
  const MAX_CALLS_PER_SEEK = 20
  assert.ok(
    callsNearEnd <= MAX_CALLS_PER_SEEK && callsNearStart <= MAX_CALLS_PER_SEEK,
    `seekTo() 内部 advance() 调用次数应恒为"一个物件间隔换算出的帧数"量级（<=${MAX_CALLS_PER_SEEK}），实际 nearEnd=${callsNearEnd} nearStart=${callsNearStart}`,
  )
  assert.equal(
    callsNearEnd,
    callsNearStart,
    'advance() 调用次数不应该因为回退目标在整曲里更靠后/靠前而不同——这是"归档式整局重放"的直接反面证据',
  )
})

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 2 条，opus 核实 S2c）：跨 break 边界回退时被动掉血必须与"只播放到 M"逐字段
// 一致——同 `OsuRuleset.seek.test.mts` 同名测试头注释，同一个根因/同一个修法。
// ---------------------------------------------------------------------------------------------

function catchBreakDrainBeatmap(): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v128

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:8
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,2200,6000

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,500,1,0,0:0:0:0:
256,192,1000,1,0,0:0:0:0:
256,192,1500,1,0,0:0:0:0:
20,192,2002,1,0,0:0:0:0:
256,192,6500,1,0,0:0:0:0:
256,192,7000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

function catchHealthSnapshot(ruleset: CatchRuleset) {
  const s = ruleset.getScoreState()
  // health 四舍五入到 1e-9——两条数学等价但运算路径不同的路径（弹栈+归并回放 vs 一路线性累加）
  // 允许有 <1e-9 量级的浮点结合律噪声，这不是本票要抓的缺陷（同一约定见 opus 核实脚本
  // `.tmp/26bfix-verify/indep/new.mts` 的 `st()`：`+s.health.toFixed(9)`）。
  return { score: s.totalScore, combo: s.combo, judged: s.judgedCount, health: Number(s.health.toFixed(9)), hasFailed: s.hasFailed }
}

/** 逐 4ms 网格推进——`advance()` 本身不做内部子步进（不像官方 `FrameStabilityContainer` 会把
 *  单次跳变摊成 <=1 帧），调用方必须自己按合理粒度调用它,一次把几千毫秒都揉进一次 `advance()`
 *  等于制造了一次"人工跨 noDrain 边界大跳变",不是这条测试想验证的场景（那是 `updateDrain()`
 *  单次调用本身的既知契约,不是 26b-fix 号修的缺陷）。
 *
 *  **只喂 `points` 里 `> after` 的绝对网格点**（不是"从 `after` 起重新按 `step` 数"）——"回退到
 *  M（M 不一定在网格上）再前进回 T"必须复用与原始正向播放**完全相同**的绝对网格点集合，否则
 *  "前进回 T 应该等于回退前快照"这条断言会把"网格本身不同导致的正常数值差异"错当成 bug
 *  （`updateDrain` 只看步进终点是否落在 noDrain 内,不同网格在 noDrain 边界附近本就会算出
 *  不同但各自合法的结果——这是 `advance()` 调用方的既有契约,不是本票要修的缺陷）。 */
function gridPoints(to: number, step = 4): number[] {
  const points: number[] = []
  for (let t = 0; t <= to; t += step) points.push(t)
  if (points[points.length - 1] !== to) points.push(to)
  return points
}

function driveCatch(ruleset: CatchRuleset, points: readonly number[], after = Number.NEGATIVE_INFINITY): void {
  for (const t of points) if (t > after) ruleset.advance(t)
}

test('seek：跨 break 边界回退时被动掉血逐字段等于"只播放到 M"（26b-fix S2c）', () => {
  const beatmap = catchBreakDrainBeatmap()

  const cases: ReadonlyArray<readonly [number, number]> = [
    [4000, 1996],
    [4000, 2000],
    [7400, 3000],
    // 故意不落在 4ms 网格上——`getLastDrainLogAtMs()` 弹栈后剩下的最新记录严格早于 M，回退必须
    // 补一段"日志最新记录→M"的收尾步进才能精确，这是 M5（去掉 seekTo 里显式 updateDrain 调用）
    // 的直接靶子：M 落在网格点上时收尾步进恰好是零长度，M5 会被前面几组用例悄悄放过。
    [4000, 1998],
  ]

  for (const [T, M] of cases) {
    const points = gridPoints(T)

    const seeked = new CatchRuleset()
    seeked.loadBeatmap(beatmap)
    driveCatch(seeked, points)
    const snapshotT = catchHealthSnapshot(seeked)

    seeked.seekTo(M)
    const afterSeek = catchHealthSnapshot(seeked)

    // fresh：只喂 (−∞,M] 的网格点，再显式补一次 advance(M)（`M` 本身不一定在网格上）。
    const fresh = new CatchRuleset()
    fresh.loadBeatmap(beatmap)
    for (const t of points) if (t <= M) fresh.advance(t)
    fresh.advance(M)
    const freshSnapshot = catchHealthSnapshot(fresh)

    assert.deepEqual(afterSeek, freshSnapshot, `T=${T} M=${M}：回退到 M 应该逐字段等于只播放到 M`)

    driveCatch(seeked, points, M)
    assert.deepEqual(catchHealthSnapshot(seeked), snapshotT, `T=${T} M=${M}：前进回 T 应该逐字段等于回退前的快照`)
  }
})

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 4 条，M6 变异守护）：接盘在移动中的时刻回退——`resyncCatcherPosition` 必须
// 真的被调用，用固定不动的夹具测不出去掉它（opus 核实：M6 在只用"接盘不动"夹具的既有测试下
// 17/17 全绿）。
// ---------------------------------------------------------------------------------------------

test('seek：接盘在移动中的时刻回退——catcherX 必须重新积分到 M（26b-fix M6）', () => {
  const beatmap = catchBeatmap(['256,200,3000,1,0,0:0:0:0:'].join('\n'))

  const seeked = new CatchRuleset()
  seeked.loadBeatmap(beatmap)
  seeked.advance(0)
  seeked.applyInput({ action: 'moveRight', pressed: true, timeMs: 0 })
  seeked.advance(400) // 一路向右走 400ms（256+0.5*400=456，未到达右边界 512）
  const catcherXAtT = seeked.catcherX
  assert.ok(catcherXAtT > 256 + 100, `前置条件：接盘应该已经明显偏离出生点，实际 ${catcherXAtT}`)

  const M = 200 // 严格早于 T=400，接盘此刻仍在移动中途
  seeked.seekTo(M)
  const catcherXAtM = seeked.catcherX

  const fresh = new CatchRuleset()
  fresh.loadBeatmap(beatmap)
  fresh.advance(0)
  fresh.applyInput({ action: 'moveRight', pressed: true, timeMs: 0 })
  fresh.advance(M)

  // 26d 号票：`seekTo()` 前跳尾巴改成按 1000/60ms 真实分步（见 `CatchRuleset.seekTo` 头注释），
  // `catcherXAtM` 因此是 12 次小步长浮点累加的结果，与 `fresh.catcherX`（`advance(0)`+单次
  // `advance(M)` 两次调用）有舍入差异——改用容差比较，不是放宽判据本身（两者数学期望值恒等，见方法头注释
  // "接盘物理是线性积分,子步长求和只要没有钳位/hyperdash 越过边界就与整段一次积分同值"）。
  // 19i 段 B：接盘位置改为 float32 之后，两者的舍入差异是几个 float ulp：X≈356 时 ulp 为 3.05e-5，
  // 实测两者相差 1.22e-4（4 个 ulp）。旧容差 1e-6 不再覆盖它，改为 1e-3（约 33 个 ulp）。M6 要抓的是漏重放，
  // 变异后实测 catcherX 为 512、判据期望 356，相差 156 px，1e-3 仍远小于它。逐位一致的判据见 `CatchRuleset.float.test.mts`（B2、B3）。
  const EPSILON = 1e-3
  assert.ok(
    Math.abs(catcherXAtM - fresh.catcherX) < EPSILON,
    `M6：去掉 resyncCatcherPosition 会让 catcherX 原样保留在回退前的位置,而不是重新积分到 M（实际 ${catcherXAtM} vs ${fresh.catcherX}）`,
  )
  assert.notEqual(catcherXAtM, catcherXAtT, '前置条件：M 时刻与 T 时刻的接盘位置应该不同（否则本测试没有测到目标场景）')

  // 前进回 T：重新喂 (M,T] 区间的按键历史（这里从头到尾都是同一次按下,不需要额外喂）。
  seeked.advance(400)
  assert.ok(Math.abs(seeked.catcherX - catcherXAtT) < EPSILON, `实际 ${seeked.catcherX} vs ${catcherXAtT}`)
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"catchpath"一条,票面第 3 条 B3）：前跳 `seekTo()` 途中的水果必须
// 按"接盘走到那个水果面前时的真实位置"依次判定接住/漏接，不能先把接盘一次性挪到 `targetMs`
// 的最终位置、再用这个已经到位的最终位置批量判定整段区间里的全部水果——`CatchRuleset.judge()`
// 读的是 `judge()` 被调用那一刻的 `catcherXState`（类头注释"共同根因"）。旧实现
// （`resyncCatcherPosition(targetMs)` 直接算到终点 + 一次性 `advance(targetMs)`）在这个场景下
// 会把接盘还没走到的水果全部判成漏接：按住右移、seekTo(1000→2000) 给分数 0（6 个全部 miss）；
// 正确实现（分步 `advance()`,接盘物理与判定交替生效）给 269562（前 3 个接住,后 3 个漏接,
// 见下方断言）。27-2 第二阶段起判定读的是物件时刻的接盘位置（`advance()` 按物件时刻分段积分接盘），
// 不再是帧末位置：第 4 个水果（1120 ms）此刻接盘在 324.33，距它 51.67 px，半宽 48.68 px，够不到；
// 旧的帧末口径（接盘已走到 331，距 45 px）会判接住，给 419947——那是帧末口径的数，不是接盘真实位置的数。
// ---------------------------------------------------------------------------------------------
test('seek：前跳途中按接盘真实路径依次判定接住/漏接，不能用最终位置批量判定（26d catchpath，B3 变异靶子）', () => {
  const lines: string[] = []
  for (let i = 0; i < 6; i++) lines.push(`${Math.round(256 + (i + 1) * 30)},192,${1000 + (i + 1) * 30},1,0,0:0:0:0:`)
  lines.push('256,192,4000,1,0,0:0:0:0:')
  // 注：接盘可捕获宽度由 CircleSize 决定（`catchHalfWidth`）——这里显式用与
  // `.tmp/26d-repro/catchpath.mts` 一致的难度设置（CircleSize:4/ApproachRate:9），不复用本文件
  // 顶部 `catchBeatmap()` 的 CircleSize:5,后者会改变接住/漏接的边界,数字对不上。
  const beatmap = parseBeatmap(
    `osu file format v128

[General]
Mode: 2

[Difficulty]
HPDrainRate:6
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`,
    { onWarning: () => {} },
  )

  const STEP_MS = 1000 / 60
  const mk = (): CatchRuleset => {
    const r = new CatchRuleset()
    r.loadBeatmap(beatmap)
    return r
  }
  const driveToHeld1000 = (r: CatchRuleset): void => {
    for (let t = 0; t <= 990; t += STEP_MS) r.advance(t)
    r.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
    r.advance(1000)
  }

  const seeked = mk()
  driveToHeld1000(seeked)
  seeked.seekTo(2000)
  const afterSeek = seeked.getScoreState()

  const fresh = mk()
  driveToHeld1000(fresh)
  for (let t = 1000 + STEP_MS; t < 2000; t += STEP_MS) fresh.advance(t)
  fresh.advance(2000)
  const freshState = fresh.getScoreState()

  assert.equal(afterSeek.totalScore, freshState.totalScore, '分数应该与逐帧播放一致（不能因为接盘最终位置到位就把途中水果全部判 miss）')
  assert.equal(afterSeek.judgedCount, freshState.judgedCount)
  assert.deepEqual(
    seeked.objectStates.slice(0, 6).map((o) => o.result === o.maxResult),
    [true, true, true, false, false, false],
    '前置条件：前 3 个水果接住、后 3 个漏接（第 4 个水果 1120 ms 时接盘距它 51.67 px，超过半宽 48.68 px）',
  )
  assert.equal(afterSeek.totalScore, 269562, '前置条件：分数对应上面的 3 个接住')
  assert.notEqual(afterSeek.totalScore, 0, '前置条件（反证旧实现）：旧实现会把全部 6 个水果判成 miss,分数为 0')
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"emptylog"一条）：`drainLog` 为空（一个全新实例从未真实
// `advance()` 过，直接第一次调用就是 `seekTo()`）时，前跳的分步起点必须是 `drainStartTimeMs`
// 而不是 `targetMs` 自己——旧的 `?? targetMs` 兜底会把这一整段被动掉血全部吞掉。
// ---------------------------------------------------------------------------------------------
test('seek：全新实例从未 advance() 过，直接 seekTo() 前跳——被动掉血必须补上，不能整段吞掉（26d emptylog）', () => {
  // 接盘固定不动（出生点 x=256），物件全部落在别处（x=100/200/300）——全部漏接，不产生任何
  // 回血抵消掉血,才能看清"被动掉血有没有被整段吞掉"。与 `.tmp/26d-repro/emptylog.mts` 一致的
  // 难度设置/物件时刻（含 2500-6000 的 break，验证掉血不受 break 展宽逻辑干扰）。
  const beatmap = parseBeatmap(
    `osu file format v128

[General]
Mode: 2

[Difficulty]
HPDrainRate:6
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,2500,6000

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,1000,1,0,0:0:0:0:
200,100,1500,1,0,0:0:0:0:
300,100,2000,1,0,0:0:0:0:
100,300,6500,1,0,0:0:0:0:
200,300,7000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const STEP_MS = 1000 / 60

  const fresh = new CatchRuleset()
  fresh.loadBeatmap(beatmap)
  fresh.seekTo(8000)
  const afterSeek = fresh.getScoreState()

  const reference = new CatchRuleset()
  reference.loadBeatmap(beatmap)
  reference.advance(0)
  for (let t = STEP_MS; t < 8000; t += STEP_MS) reference.advance(t)
  reference.advance(8000)
  const referenceState = reference.getScoreState()

  const EPSILON = 1e-6
  assert.ok(
    Math.abs(afterSeek.health - referenceState.health) < EPSILON,
    `health 应该与逐帧播放一致，实际 ${afterSeek.health} vs ${referenceState.health}`,
  )
  assert.equal(afterSeek.hasFailed, referenceState.hasFailed)
  assert.notEqual(afterSeek.health, 1, '前置条件：真实逐帧播放到 8000 应该产生可观的被动掉血')
})
