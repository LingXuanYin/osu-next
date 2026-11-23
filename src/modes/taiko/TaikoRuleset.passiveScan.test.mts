// 328：taiko 被动判定的游标扫描与整表扫逐位相同。
//
// 同一串谱面与输入下，改前的整表扫由参考实现给出：同一个 ruleset，`passivePass` 换成对全部物件逐个调用 `passiveObject`，
// 不跳前缀、不设上界，鼓卷 tick 从第 0 个扫。循环体是生产代码里的同一份，所以这里检验的是迭代范围本身：游标、上界、tick 起点，
// 以及 seek、装载、释放时的归零。每个检查点比较完整状态（计分与 hitEvents、每个物件的判定与各个 `*AtMs` 时刻）。
// 两边共用同一份循环体，所以另有一条不依赖它的断言（`watchExpiredTicks`）：每次 advance 之后，过了判定窗的鼓卷 tick 都已判定。
// 夹具见 `src/modes/passiveScanFixture.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { drive, snapshotTaiko, taikoInputs, taikoScene, type DrivePlan } from '../passiveScanFixture.mts'
import { TaikoRuleset, type TaikoObjectState } from './TaikoRuleset.ts'
import type { JudgementStack } from '../judgementStack.ts'

function load(text: string, mods: string[]): TaikoRuleset {
  const r = new TaikoRuleset()
  r.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }), { mods })
  return r
}

/** 参考：整表扫（见文件头）。 */
function fullScanOf(text: string, mods: string[]): TaikoRuleset {
  const r = load(text, mods)
  const hooks = r as unknown as {
    objects: TaikoObjectState[]
    passiveObject(obj: TaikoObjectState, trackTimeMs: number, tickFrom: number): void
    passivePass: (trackTimeMs: number) => void
  }
  hooks.passivePass = (trackTimeMs) => {
    for (const obj of hooks.objects) hooks.passiveObject(obj, trackTimeMs, 0)
  }
  return r
}

/**
 * 不依赖判定函数本身的断言：整表扫参考与游标共用 `passiveObject`，只比对两边会漏掉 tick 循环写早的问题。
 * 每次 `advance(t)` 之后，鼓卷里所有 `t - tick.time > hitWindowMs` 的 tick 都已判定。
 * 成立的前提：`convert.ts` 生成的 tick 按时间严格升序（`t += tickSpacing`，且只在 `tickSpacing > 0` 时生成），
 * `hitWindowMs = tickSpacing / 2 > 0`。返回的是违规记录，空数组为通过。
 */
function watchExpiredTicks(r: TaikoRuleset): string[] {
  const violations: string[] = []
  const hooks = r as unknown as {
    objects: TaikoObjectState[]
    advance(trackTimeMs: number): void
  }
  const advance = hooks.advance.bind(r)
  hooks.advance = (trackTimeMs) => {
    advance(trackTimeMs)
    for (const obj of hooks.objects) {
      if (obj.kind !== 'drumroll') continue
      for (const tick of obj.ticks) {
        if (!tick.judged && trackTimeMs - tick.time > tick.hitWindowMs) {
          violations.push(`advance(${trackTimeMs})：鼓卷 ${obj.time} 的 tick ${tick.time} 已过判定窗仍未判定`)
        }
      }
    }
  }
  return violations
}

const PLANS: Array<{ name: string; plan: DrivePlan; durationMs: number }> = [
  { name: '顺播 60 fps', plan: { step: 1000 / 60 }, durationMs: 60_000 },
  { name: '顺播 7 ms 步长', plan: { step: 7 }, durationMs: 40_000 },
  { name: '顺播 1 ms 步长', plan: { step: 1 }, durationMs: 12_000 },
  { name: '大跨度前跳', plan: { step: 1000 / 60, jumpEvery: 10, jumpMs: 1500 }, durationMs: 60_000 },
  { name: '回跳后再前进', plan: { step: 1000 / 60, seekAt: 30_000, seekTo: 12_000 }, durationMs: 60_000 },
]

test('328：taiko 游标扫描与整表扫的完整状态逐个检查点相同（五种推进方式，四组 mods，三个谱面种子）', () => {
  let cursorMoved = false
  for (const seed of [1, 2, 3]) {
    for (const mods of [[], ['SW'], ['RX'], ['RD']]) {
      for (const { name, plan, durationMs } of PLANS) {
        const scene = taikoScene(seed, durationMs)
        const inputs = taikoInputs(scene, seed, durationMs)
        const fast = load(scene.text, mods)
        const expired = watchExpiredTicks(fast)
        const fastSnaps = drive(fast, inputs, plan, durationMs, snapshotTaiko)
        const refSnaps = drive(fullScanOf(scene.text, mods), inputs, plan, durationMs, snapshotTaiko)
        const label = `${name}（种子 ${seed}，mods ${mods.join('+') || '无'}）`
        // 夹具把抛错记成 THROW 行并提前截断驱动；两边在同一步抛出同样的错时，下面的等价比较照样通过，所以这里单独要求不抛。
        assert.deepEqual([...fastSnaps, ...refSnaps].filter((s) => s.startsWith('THROW@')), [], `${label}：驱动中途抛错`)
        assert.deepEqual(expired.slice(0, 3), [], `${label}：有过了判定窗的鼓卷 tick 没有在 advance 时判定`)
        assert.equal(fastSnaps.length, refSnaps.length, `${label}：检查点数量不同`)
        const at = fastSnaps.findIndex((s, i) => s !== refSnaps[i])
        assert.ok(at < 0, `${label}：检查点 ${at} 与整表扫不同`)
        if ((fast as unknown as { passiveScanFrom: number }).passiveScanFrom > 0) cursorMoved = true
      }
    }
  }
  assert.ok(cursorMoved, '游标确实前进过（否则这些用例没有测到游标）')
})

test('328：同一个实例装第二张谱时物件游标与鼓卷 tick 游标归零，判定与整表扫参考相同', () => {
  const durationMs = 30_000
  const plan: DrivePlan = { step: 1000 / 60 }
  const first = taikoScene(5, durationMs)
  const second = taikoScene(6, durationMs)
  const r = load(first.text, [])
  drive(r, taikoInputs(first, 5, durationMs), plan, durationMs, snapshotTaiko)
  const cursors = r as unknown as { passiveScanFrom: number; tickScanFrom: Map<number, number> }
  assert.ok(cursors.passiveScanFrom > 0 && cursors.tickScanFrom.size > 0, '第一张谱的两个游标都前进过（否则这个用例测不到归零）')
  r.loadBeatmap(parseBeatmap(second.text, { onWarning: () => {} }), { mods: [] })
  assert.equal(cursors.passiveScanFrom, 0, '装载后物件游标归零')
  assert.equal(cursors.tickScanFrom.size, 0, '装载后鼓卷 tick 游标清空')
  const inputs = taikoInputs(second, 6, durationMs)
  const reused = drive(r, inputs, plan, durationMs, snapshotTaiko)
  const refSnaps = drive(fullScanOf(second.text, []), inputs, plan, durationMs, snapshotTaiko)
  assert.equal(reused.length, refSnaps.length, '检查点数量不同')
  const at = reused.findIndex((s, i) => s !== refSnaps[i])
  assert.ok(at < 0, `检查点 ${at} 与整表扫不同`)
})

// ---------------------------------------------------------------------------------------------
// 334：输入扫除（`sweepPassiveBefore`）也先把投递键推到输入时刻，与 `advance`、osu、mania 一致。
// 被动判定的键是 `target.time + (T - target.time)`。T 大于 2·time 时这个减法会舍入，结果可能比 T 小 1 ulp
// （Sterbenz 条件之外，见 `CatchPlayfieldRenderer.ts:580`）。批内按规范时刻入栈；小 1 ulp 的判定如果排在
// 键恰为 T、规范时刻更早的判定之后，栈的键就倒序，`push` 抛错。
// ---------------------------------------------------------------------------------------------

const SWEEP_OSU_HEAD = `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
`

function sweepBeatmap(objectsOsu: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(`${SWEEP_OSU_HEAD}${objectsOsu}\n`, { onWarning: () => {} })
}

test('334：输入扫除里，键被舍入到 T 下方 1 ulp 的命中，不与同批规范时刻更早、键恰为 T 的 swell 倒序入栈（最小复现：不抛，键都是 T）', () => {
  // 命中 1000.1 与 swell 1001–1010 都在 T = 2024.2 之前过期；没有任何 advance，只有输入扫除（release 只做扫除）会处理它们。
  const hitAt = 1000.1
  const T = 2024.2
  assert.ok(hitAt + (T - hitAt) < T, '前置条件：这组数的 `hitAt + (T - hitAt)` 比 T 小 1 ulp，否则这个用例测不到舍入')
  const r = new TaikoRuleset()
  r.loadBeatmap(sweepBeatmap('256,192,1000.1,1,0,0:0:0:0:\n256,192,1001,12,0,1010,0:0:0:0:'))
  assert.doesNotThrow(
    () => r.applyInput({ type: 'release', action: 'centreLeft', timeMs: T }),
    '输入扫除的两条判定不应该倒序入栈（"JudgementStack 单调性被违反"）',
  )
  assert.equal(r.getScoreState().judgedCount, 2, '两个物件都被被动判定')
  const stack = (r as unknown as { judgementStack: JudgementStack }).judgementStack
  for (let i = 0; i < stack.length; i++) {
    assert.equal(stack.at(i)!.judgedAtMs, T, `判定栈第 ${i} 条的记账键是输入时刻 ${T}`)
  }
})

function sweepText(objectsOsu: string): string {
  return `${SWEEP_OSU_HEAD}${objectsOsu}\n`
}

function objectsOf(r: TaikoRuleset): TaikoObjectState[] {
  return (r as unknown as { objects: TaikoObjectState[] }).objects
}

function stackOf(r: TaikoRuleset): JudgementStack {
  return (r as unknown as { judgementStack: JudgementStack }).judgementStack
}

/** 栈里每一条的记账键都是 `T`：同一次被动判定（大跳或输入扫除）的键都是检测时刻。 */
function assertAllKeysAt(r: TaikoRuleset, T: number, label: string): void {
  const stack = stackOf(r)
  assert.ok(stack.length > 0, `${label}：应有判定入栈`)
  for (let i = 0; i < stack.length; i++) {
    assert.equal(stack.at(i)!.judgedAtMs, T, `${label}：判定栈第 ${i} 条的记账键应为检测时刻 ${T}`)
  }
}

/** 逐帧推进：整数毫秒逐帧，最后一步落在 `endMs` 本身。 */
function playFrames(r: TaikoRuleset, fromMs: number, endMs: number): void {
  for (let t = Math.floor(fromMs) + 1; t < endMs; t++) r.advance(t)
  r.advance(endMs)
}

/** 比较用的结果：计分、连击、判定计数与各物件的判定结果。不含 `health`，也不含记录判定时刻的字段（`*AtMs`、`timeOffsetMs`）：
 *  同一串判定，一次大跳与逐帧推进检测到被动漏判的时刻本来就不同，这些字段不比。 */
function outcomeOf(r: TaikoRuleset): string {
  const s = r.getScoreState()
  const replacer = (key: string, value: unknown): unknown => {
    if (/AtMs$|^timeOffsetMs$/.test(key)) return undefined
    return value instanceof Map ? [...value.entries()] : value
  }
  return JSON.stringify(
    {
      totalScore: s.totalScore,
      accuracy: s.accuracy,
      combo: s.combo,
      highestCombo: s.highestCombo,
      judgedCount: s.judgedCount,
      scoreResultCounts: s.scoreResultCounts,
      maximumResultCounts: s.maximumResultCounts,
      rank: s.rank,
      objects: r.objectStates,
    },
    replacer,
  )
}

/** 分数时刻的夹具：命中、swell、鼓卷（起点 1200.7，终点 `endTime` 为 4057.7）、强击、一个远处的命中。 */
const FRACTIONAL_MAP = ['256,192,1000.4,1,0,0:0:0:0:', '256,192,1001,12,0,1100,0:0:0:0:', '256,192,1200.7,2,0,L|300:192,1,400,0,0:0:0:0:', '256,192,1300.3,1,4,0:0:0:0:', '256,192,4000,1,0,0:0:0:0:'].join('\n')

/** 大跳的 T（> 2 × 4057.7，鼓卷终点的 `endTime + (T - endTime)` 在这里向上舍入 1 ulp；下面各用例都先断言这一点）。 */
const FRACTIONAL_JUMP_T = 12249.9

test('334：分数时刻的一次大跳（T ≥ 2·最早分数时刻）：不抛，每条被动判定的记账键都是 T，结果与逐帧推进一致', () => {
  const T = FRACTIONAL_JUMP_T
  const jump = load(sweepText(FRACTIONAL_MAP), [])
  const drum = objectsOf(jump).find((o) => o.kind === 'drumroll')!
  assert.notEqual(drum.endTime + (T - drum.endTime), T, '前置条件：鼓卷终点的 `endTime + (T - endTime)` 与 T 不等，否则这组数测不到舍入')
  assert.doesNotThrow(() => jump.advance(T), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  assertAllKeysAt(jump, T, '大跳')
  const frames = load(sweepText(FRACTIONAL_MAP), [])
  playFrames(frames, 0, T)
  assert.equal(outcomeOf(jump), outcomeOf(frames), '大跳与逐帧推进的计分、连击、判定结果一致（记录判定时刻的字段不比）')
})

test('334：输入扫除里，键被舍入到 T 上方 1 ulp 的命中，不与同批规范时刻更早、键恰为 T 的 swell 倒序入栈（gt 镜像：键都是 T）', () => {
  const hitAt = 1000.4
  const T = 2024.7
  assert.ok(hitAt + (T - hitAt) > T, '前置条件：这组数的 `hitAt + (T - hitAt)` 比 T 大 1 ulp，否则这个用例测不到舍入')
  const r = new TaikoRuleset()
  r.loadBeatmap(sweepBeatmap('256,192,1000,12,0,1100,0:0:0:0:\n256,192,1000.4,1,0,0:0:0:0:'))
  assert.doesNotThrow(() => r.applyInput({ type: 'release', action: 'centreLeft', timeMs: T }), '输入扫除的两条判定不应该倒序入栈')
  assert.equal(r.getScoreState().judgedCount, 2, '两个物件都被被动判定')
  assertAllKeysAt(r, T, '输入扫除')
})

test('334：被动漏判的强击主音符，主判定与强击的记账键都是检测时刻 T（不取 time + (T - time)）', () => {
  const A = 1000.4
  const T = 2024.7
  assert.notEqual(A + (T - A), T, '前置条件：这组数的 `A + (T - A)` 与 T 不等')
  const r = load(sweepText('256,192,1000.4,1,4,0:0:0:0:'), [])
  assert.doesNotThrow(() => r.advance(T))
  assert.equal(stackOf(r).length, 2, '主判定与强击的被动漏判各一条')
  assertAllKeysAt(r, T, '强击')
})

test('334：被动判定的鼓卷容器，记账键是检测时刻 T（不取 endTime + (T - endTime)）', () => {
  const T = FRACTIONAL_JUMP_T
  const r = load(sweepText('256,192,1200.7,2,0,L|300:192,1,400,0,0:0:0:0:\n256,192,4000,1,0,0:0:0:0:'), [])
  const drum = objectsOf(r).find((o) => o.kind === 'drumroll')!
  assert.notEqual(drum.endTime + (T - drum.endTime), T, '前置条件：鼓卷终点的 `endTime + (T - endTime)` 与 T 不等')
  assert.doesNotThrow(() => r.advance(T))
  assert.equal((objectsOf(r).find((o) => o.kind === 'drumroll') as unknown as { containerJudged: boolean }).containerJudged, true, '鼓卷容器已判定')
  assertAllKeysAt(r, T, '鼓卷容器')
})

test('334：松开（T）之后，时刻更早的按下，投递键不早于 T（sweepPassiveBefore 推键那一行：没有它，按下的键落回 T 之前）', () => {
  // 圆圈 1000 在松开时刻 T = 1020 仍在判定窗内，松开自己不判定任何东西，只推投递键；随后 1010 的按下命中它。
  const r = new TaikoRuleset()
  r.loadBeatmap(sweepBeatmap('256,192,1000,1,0,0:0:0:0:'))
  r.advance(900)
  r.applyInput({ type: 'release', action: 'centreLeft', timeMs: 1020 })
  assert.equal(stackOf(r).length, 0, '前置条件：松开没有判定任何东西')
  assert.equal((objectsOf(r)[0] as { judged: boolean }).judged, false, '前置条件：圆圈仍未判定（松开时刻还在它的判定窗内）')
  r.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1010 })
  const stack = stackOf(r)
  assert.equal(stack.length, 1, '按下命中圆圈，入栈一条')
  assert.ok(stack.at(0)!.judgedAtMs! >= 1020, `按下的投递键 ${stack.at(0)!.judgedAtMs} 不应早于松开时刻 1020`)
})

test('334：大跳之后回退 seek，再向前逐帧播放，结果与从头逐帧播放到同一时刻一致', () => {
  const T = FRACTIONAL_JUMP_T
  const M = 2000
  const r = load(sweepText(FRACTIONAL_MAP), [])
  r.advance(T)
  r.seekTo(M)
  assert.doesNotThrow(() => playFrames(r, M, T), '回退之后向前播放不应该抛错')
  const ref = load(sweepText(FRACTIONAL_MAP), [])
  playFrames(ref, 0, T)
  assert.equal(outcomeOf(r), outcomeOf(ref), '回退再向前播放的结果与从头逐帧播放一致')
})
