// 27-2：四个模式的 ruleset 在回放失败门下的行为（`loadBeatmap` 的 `failVeto` 选项 → HealthProcessor 的否决）。
//
// 覆盖：实况（不传否决）照常失败并暴露 `failTimeMs`；否决恒不过时四个模式都不失败、`failTimeMs` 为 null、判定照常计数；
// 否决在最后一帧之后才放行时，失败时刻不早于最后一帧。另有 osu! 的路径无关性：逐帧播放、一次前跳（`ReplayPlayer.advanceTo`，
// 即 `performSeek` 的前跳分支）、倒回再前进，三者得到同一个失败时刻。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { TaikoRuleset, type TaikoDrumRollState } from './taiko/TaikoRuleset.ts'
import { CatchRuleset, type CatchInputEvent } from './catch/CatchRuleset.ts'
import { BASE_WALK_SPEED, PLAYFIELD_WIDTH, catchHalfWidth, clampCatcherX } from './catch/geometry.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'
import type { ModeRuleset } from './types.ts'
import { ReplayPlayer } from '../replay/player.ts'
import { replayFailVeto } from '../replay/failGate.ts'
import { pickAccuracyForMode, shouldTriggerAccuracyChallengeFailure } from '../mods/accuracyChallenge.ts'

const COUNT = 60
const FIRST_MS = 1000
const SPACING_MS = 200
/** 全部判定之后再留两秒，保证每个模式的失败判定都已经有机会发生。 */
const END_MS = FIRST_MS + COUNT * SPACING_MS + 2000

/** 全 Miss 的谱面：没有任何输入，血量必然被打穿（或在最后一个物件时打穿，取决于模式）。 */
function beatmapFor(mode: 0 | 1 | 2 | 3, shiftMs = 0) {
  // catch 的接盘初始停在中间（x=256 附近），落在中间的水果会被自动接住，所以放到左边缘让它们全部 Miss；mania 放第 0 列。
  const x = mode === 3 ? 64 : mode === 2 ? 0 : 256
  const lines: string[] = []
  for (let i = 0; i < COUNT; i++) lines.push(`${x},192,${FIRST_MS + shiftMs + i * SPACING_MS},1,0,0:0:0:0:`)
  const text = `osu file format v14

[General]
Mode: ${mode}
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${mode === 3 ? 4 : 5}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${lines.join('\n')}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

const MODES: ReadonlyArray<{ name: string; mode: 0 | 1 | 2 | 3; create: () => ModeRuleset }> = [
  { name: 'osu!', mode: 0, create: () => new OsuRuleset() },
  { name: 'taiko', mode: 1, create: () => new TaikoRuleset() },
  { name: 'catch', mode: 2, create: () => new CatchRuleset() },
  { name: 'mania', mode: 3, create: () => new ManiaRuleset() },
]

for (const { name, mode, create } of MODES) {
  test(`${name}：实况（不传否决）照常失败，并暴露失败时刻 failTimeMs`, () => {
    const rs = create()
    rs.loadBeatmap(beatmapFor(mode))
    rs.advance(END_MS)
    const s = rs.getScoreState()
    assert.equal(s.hasFailed, true, '全 Miss 的谱面实况应当失败')
    assert.notEqual(s.failTimeMs, null, '失败时刻必须有值')
    assert.ok(typeof s.failTimeMs === 'number' && Number.isFinite(s.failTimeMs))
  })

  test(`${name}：否决恒不过时，不失败、failTimeMs 为 null，判定照常计数（血量在否决下仍然会降）`, () => {
    const rs = create()
    rs.loadBeatmap(beatmapFor(mode), { failVeto: () => false })
    rs.advance(END_MS)
    const s = rs.getScoreState()
    assert.equal(s.hasFailed, false)
    assert.equal(s.failTimeMs, null)
    assert.equal(s.judgedCount, COUNT, '否决只挡失败，判定本身一个不少')
  })

  test(`${name}：门在最后一帧（6000 ms）之后才放行：失败时刻不早于最后一帧`, () => {
    const LAST_FRAME_MS = 6000
    const rs = create()
    rs.loadBeatmap(beatmapFor(mode), { failVeto: replayFailVeto([{ timeMs: LAST_FRAME_MS }]) })
    rs.advance(END_MS)
    const s = rs.getScoreState()
    assert.equal(s.hasFailed, true, '帧用完之后仍然会失败')
    assert.ok((s.failTimeMs ?? -Infinity) >= LAST_FRAME_MS, `失败时刻 ${s.failTimeMs} 早于最后一帧 ${LAST_FRAME_MS}`)
  })
}

const LAST_FRAME_MS = 6000
const stepVeto = () => replayFailVeto([{ timeMs: LAST_FRAME_MS }])

/** 逐帧播放（与 rAF 循环同一个调用形状）。网格固定从 0 起、步长 16 ms：从中途接着播放时只跳过网格上 fromMs 之前的点。
 *  被动判定按规范时刻记（judgementProcessedTimeMs），与网格无关：见下方「网格无关」用例。 */
function playStepped(rs: OsuRuleset, pl: ReplayPlayer, fromMs: number): void {
  for (let t = 0; t <= END_MS; t += 16) if (t >= fromMs) pl.advanceTo(rs, t)
}

test('osu!：倒回失败之前后再逐帧前进（同一网格），得到与第一次逐帧播放相同的 failTimeMs', () => {
  const stepped = new OsuRuleset()
  stepped.loadBeatmap(beatmapFor(0), { failVeto: stepVeto() })
  playStepped(stepped, new ReplayPlayer([], () => {}), 0)
  const failStepped = stepped.getScoreState().failTimeMs
  assert.notEqual(failStepped, null)

  const rewound = new OsuRuleset()
  rewound.loadBeatmap(beatmapFor(0), { failVeto: stepVeto() })
  const pRewound = new ReplayPlayer([], () => {})
  playStepped(rewound, pRewound, 0)
  rewound.seekTo(LAST_FRAME_MS - 1000)
  pRewound.seekTo(LAST_FRAME_MS - 1000)
  assert.equal(rewound.getScoreState().hasFailed, false, '倒回失败之前：失败闩锁撤销')
  assert.equal(rewound.getScoreState().failTimeMs, null, '倒回失败之前：失败时刻撤销')
  playStepped(rewound, pRewound, LAST_FRAME_MS - 1000)
  assert.equal(rewound.getScoreState().failTimeMs, failStepped, '再逐帧前进：同一次判定重新给出同一个失败时刻')
})

// 27-2 根因 B / C1：被动结果的规范时刻 = End + 被动阈值（圆圈为 meh 窗，DrawableHitCircle.cs:131-137），与检测时刻无关；
// 一次前跳与逐帧到同一时刻得到同一个失败时刻（按规范时刻逐个推进掉血，见 PassiveJudgementBatch）。
test('osu!：一次前跳的失败时刻等于逐帧播放的失败时刻（6149.5）', () => {
  const stepped = new OsuRuleset()
  stepped.loadBeatmap(beatmapFor(0), { failVeto: stepVeto() })
  playStepped(stepped, new ReplayPlayer([], () => {}), 0)
  const jumped = new OsuRuleset()
  jumped.loadBeatmap(beatmapFor(0), { failVeto: stepVeto() })
  new ReplayPlayer([], () => {}).advanceTo(jumped, END_MS)
  assert.equal(jumped.getScoreState().failTimeMs, stepped.getScoreState().failTimeMs)
  assert.equal(stepped.getScoreState().failTimeMs, 6149.5)
})

// ---- 27-2 缺口 a：钳位后的失败时刻（官方 TimeAbsolute，JudgementResult.cs:55）----

test('osu!：一次前跳的失败时刻是 6000 之后第一个血量归零的判定的规范时刻（6000 + meh 149.5 = 6149.5）', () => {
  const jumped = new OsuRuleset()
  jumped.loadBeatmap(beatmapFor(0), { failVeto: stepVeto() })
  jumped.advance(END_MS)
  assert.equal(jumped.getScoreState().failTimeMs, 6149.5)
})

test('catch：未接住的物件，1 ms 与 16 ms 两种网格的失败时刻都等于物件时刻（上限 0，CatchHitObject.cs:184）', () => {
  const runAt = (step: number): number | null => {
    const rs = new CatchRuleset()
    rs.loadBeatmap(beatmapFor(2, 5), { failVeto: stepVeto() })
    for (let t = 0; t <= END_MS; t += step) rs.advance(t)
    return rs.getScoreState().failTimeMs
  }
  const fine = runAt(1)
  assert.equal(fine, 6005)
  assert.equal(runAt(16), fine)
})

// ---- 27-2 缺口 d：Accuracy Challenge 经 HP 闩锁（每次判定提交之后求值，谓词与 Gameplay.svelte 同一段）----

function acCallbackFor(rs: OsuRuleset): (processedTimeMs: number) => void {
  return (processedTimeMs) => {
    if (shouldTriggerAccuracyChallengeFailure(pickAccuracyForMode('standard', rs.getScoreState()), 0.5)) {
      rs.triggerAccuracyFailure(processedTimeMs)
    }
  }
}

test('AC：准确率已跌破门槛但帧没用完，不失败', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapFor(0), { failVeto: stepVeto(), onJudgementCommitted: acCallbackFor(rs) })
  for (let t = 0; t <= 5000; t += 1) rs.advance(t)
  assert.ok(rs.getScoreState().accuracy < 0.5, '前提：准确率已经跌破门槛')
  assert.equal(rs.getScoreState().hasFailed, false)
  assert.equal(rs.getScoreState().failTimeMs, null)
})

test('AC：帧用完之后，失败时刻是使准确率跌破门槛那次判定的规范时刻（6149.5）', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapFor(0), { failVeto: stepVeto(), onJudgementCommitted: acCallbackFor(rs) })
  for (let t = 0; t <= 6149; t += 1) rs.advance(t)
  assert.equal(rs.getScoreState().hasFailed, false, '6149 之前不失败')
  rs.advance(6150)
  assert.equal(rs.getScoreState().hasFailed, true)
  assert.equal(rs.getScoreState().failTimeMs, 6149.5)
})

test('AC：倒回到失败判定之前，失败撤销；倒回到它之后，失败保留', () => {
  const before = new OsuRuleset()
  before.loadBeatmap(beatmapFor(0), { failVeto: stepVeto(), onJudgementCommitted: acCallbackFor(before) })
  for (let t = 0; t <= 6200; t += 1) before.advance(t)
  assert.equal(before.getScoreState().failTimeMs, 6149.5)
  before.seekTo(6100)
  assert.equal(before.getScoreState().hasFailed, false, '倒回到 6149.5 之前：闩锁撤销')
  assert.equal(before.getScoreState().failTimeMs, null)

  const after = new OsuRuleset()
  after.loadBeatmap(beatmapFor(0), { failVeto: stepVeto(), onJudgementCommitted: acCallbackFor(after) })
  for (let t = 0; t <= 6200; t += 1) after.advance(t)
  after.seekTo(6160)
  assert.equal(after.getScoreState().hasFailed, true, '倒回到 6149.5 之后：闩锁保留')
  assert.equal(after.getScoreState().failTimeMs, 6149.5)
})

// 网格无关（根因 B2）：被动判定按规范时刻记，1 ms 与 16 ms 两种网格得到同一个失败时刻。
test('osu!：1 ms 与 16 ms 两种网格得到同一个失败时刻（6149.5）', () => {
  const fine = new OsuRuleset()
  fine.loadBeatmap(beatmapFor(0), { failVeto: stepVeto() })
  for (let t = 0; t <= END_MS; t += 1) fine.advance(t)
  const coarse = new OsuRuleset()
  coarse.loadBeatmap(beatmapFor(0), { failVeto: stepVeto() })
  playStepped(coarse, new ReplayPlayer([], () => {}), 0)
  assert.equal(fine.getScoreState().failTimeMs, coarse.getScoreState().failTimeMs)
  assert.equal(fine.getScoreState().failTimeMs, 6149.5)
})

// ---- 27-2 第一阶段 c：前跳与逐帧的判定序列（规范时刻、提交后血量）逐项相同 ----

/** 每次提交的（规范时刻，提交后血量），加上失败时刻。前跳与逐帧走的是同一批判定，只是掉血的分段不同；
 *  分段数不同时浮点累加顺序不同，血量按 1e-9 比较，规范时刻与失败时刻逐字相等。 */
type CommitTrace = { readonly seq: ReadonlyArray<readonly [number, number]>; readonly failTime: number | null }

function commitTrace(create: () => ModeRuleset, mode: 0 | 1 | 2 | 3, path: 'step1' | 'step16' | 'jump' | 'seek'): CommitTrace {
  const seq: Array<readonly [number, number]> = []
  const rs = create()
  rs.loadBeatmap(beatmapFor(mode), { onJudgementCommitted: (processedTimeMs) => { seq.push([processedTimeMs, rs.getScoreState().health]) } })
  if (path === 'jump') rs.advance(END_MS)
  else if (path === 'seek') (rs as OsuRuleset).seekTo(END_MS)
  else {
    const step = path === 'step1' ? 1 : 16
    for (let t = 0; t <= END_MS; t += step) rs.advance(t)
  }
  return { seq, failTime: rs.getScoreState().failTimeMs }
}

function assertSameTrace(actual: CommitTrace, expected: CommitTrace): void {
  assert.equal(actual.seq.length, expected.seq.length, '判定次数相同')
  for (let i = 0; i < expected.seq.length; i++) {
    assert.equal(actual.seq[i]![0], expected.seq[i]![0], '第 ' + i + ' 次判定的规范时刻相同')
    assert.ok(Math.abs(actual.seq[i]![1] - expected.seq[i]![1]) < 1e-9, '第 ' + i + ' 次判定之后的血量相同')
  }
  assert.equal(actual.failTime, expected.failTime, '失败时刻相同')
}

for (const { name, mode, create } of MODES) {
  test(name + '：前跳到 END 与逐帧到 END（1 ms、16 ms 两种网格）的判定序列与失败时刻相同', () => {
    const fine = commitTrace(create, mode, 'step1')
    assert.ok(fine.seq.length > 0, '前提：有判定提交')
    assertSameTrace(commitTrace(create, mode, 'step16'), fine)
    assertSameTrace(commitTrace(create, mode, 'jump'), fine)
  })
}

test('osu!：seekTo 前跳到 END 与逐帧到 END 的判定序列相同', () => {
  const fine = commitTrace(() => new OsuRuleset(), 0, 'step1')
  assertSameTrace(commitTrace(() => new OsuRuleset(), 0, 'seek'), fine)
})

test('taiko：鼓卷 tick 被动判定的规范时刻是 tick.time + hitWindowMs（DrumRollTick.cs:54-66），不是检测时刻', () => {
  const lines = [
    'osu file format v14', '', '[General]', 'Mode: 1', '', '[Difficulty]', 'HPDrainRate:5', 'CircleSize:5', 'OverallDifficulty:5', 'ApproachRate:5',
    'SliderMultiplier:1.4', 'SliderTickRate:1', '', '[TimingPoints]', '0,500,4,1,1,100,1,0', '', '[HitObjects]', '256,192,1000,2,0,B|300:192,1,200', '',
  ]
  const beatmap = parseBeatmap(lines.join(String.fromCharCode(10)), { onWarning: () => {} })
  const processed: number[] = []
  const rs = new TaikoRuleset()
  rs.loadBeatmap(beatmap, { onJudgementCommitted: (t) => { processed.push(t) } })
  const roll = rs.objectStates[0] as TaikoDrumRollState
  assert.ok(roll.ticks.length >= 2, '前提：至少两个 tick')
  rs.advance(roll.endTime + 100)
  for (const tick of roll.ticks) {
    assert.ok(processed.includes(tick.time + tick.hitWindowMs), 'tick ' + tick.time + ' 的规范时刻应为 ' + (tick.time + tick.hitWindowMs))
  }
})

// ---- 27-2 第二阶段：补齐单测缺口（真接盘的 catch；taiko/mania 被动判定的规范顺序；同一实例倒回后再前跳）----

const CATCH_START_X = PLAYFIELD_WIDTH / 2
const CATCH_HALF = catchHalfWidth(5)

/** 接盘的真实位置（只有左右移动，无冲刺）：右移 1000–1400 ms、左移 2000–2300 ms，速度 BASE_WALK_SPEED。 */
function catchExactX(t: number): number {
  const overlap = (a: number, b: number) => Math.max(0, Math.min(t, b) - a)
  return clampCatcherX(CATCH_START_X + BASE_WALK_SPEED * (overlap(1000, 1400) - overlap(2000, 2300)))
}

const CATCH_INPUTS: ReadonlyArray<CatchInputEvent> = [
  { action: 'moveRight', pressed: true, timeMs: 1000 },
  { action: 'moveRight', pressed: false, timeMs: 1400 },
  { action: 'moveLeft', pressed: true, timeMs: 2000 },
  { action: 'moveLeft', pressed: false, timeMs: 2300 },
]

/** 水果 [时刻, 类型]：edgeR/edgeL 是刚好够不到（在自己的时刻判漏接；帧末接盘再走几 px 就会接住），catch 居中。 */
const CATCH_PLAN: ReadonlyArray<readonly [number, 'edgeR' | 'edgeL' | 'catch']> = [
  [1050, 'edgeR'], [1120, 'catch'], [1200, 'edgeR'], [1333, 'catch'], [1350, 'edgeR'],
  [1700, 'catch'], [2050, 'edgeL'], [2170, 'catch'], [2250, 'edgeL'], [2600, 'catch'],
]
const CATCH_XS = CATCH_PLAN.map(([t, kind]) => {
  const cx = catchExactX(t)
  if (kind === 'edgeR') return Math.ceil(cx + CATCH_HALF + 2)
  if (kind === 'edgeL') return Math.floor(cx - CATCH_HALF - 2)
  return Math.round(cx)
})
/** 几何给出的逐个结果：接住 iff |水果 x − 接盘在水果时刻的位置| ≤ 半宽。 */
const CATCH_EXPECTED = CATCH_PLAN.map(([t], i) => Math.abs(CATCH_XS[i]! - catchExactX(t)) <= CATCH_HALF)

function catchGateBeatmap() {
  const lines = CATCH_PLAN.map(([t], i) => `${CATCH_XS[i]},192,${t},1,0,0:0:0:0:`)
  const text = `osu file format v14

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
0,500,4,1,1,100,1,0

[HitObjects]
${lines.join('\n')}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

function caughtOf(rs: CatchRuleset): boolean[] {
  return rs.objectStates.map((o) => o.result === o.maxResult)
}

/** 逐帧推进 [fromMs, toMs]：网格步长 step，外加输入自己的时刻；输入在它的时刻之后才影响接盘（与现场一致）。 */
function stepCatch(rs: CatchRuleset, step: number, toMs: number, fromMs = 0, deliveredAfterMs = -1): void {
  const times = new Set<number>([toMs])
  for (let t = fromMs; t <= toMs; t += step) times.add(t)
  for (const input of CATCH_INPUTS) if (input.timeMs >= fromMs && input.timeMs <= toMs) times.add(input.timeMs)
  for (const t of [...times].sort((a, b) => a - b)) {
    rs.advance(t)
    for (const input of CATCH_INPUTS) if (input.timeMs === t && input.timeMs > deliveredAfterMs) rs.applyInput(input)
  }
}

function catchReplayFrames() {
  return CATCH_INPUTS.map((input) => ({ timeMs: input.timeMs, action: input }))
}

test('catch 真接盘：接住/漏接按物件时刻的接盘位置判定，与推进网格无关（1 ms、16 ms 逐帧与一次 advanceTo 回放帧）', () => {
  const fine = new CatchRuleset()
  fine.loadBeatmap(catchGateBeatmap(), { failVeto: stepVeto() })
  stepCatch(fine, 1, END_MS)
  const coarse = new CatchRuleset()
  coarse.loadBeatmap(catchGateBeatmap(), { failVeto: stepVeto() })
  stepCatch(coarse, 16, END_MS)
  const replay = new CatchRuleset()
  replay.loadBeatmap(catchGateBeatmap(), { failVeto: stepVeto() })
  new ReplayPlayer(catchReplayFrames(), (action) => replay.applyInput(action as CatchInputEvent)).advanceTo(replay, END_MS)
  assert.ok(CATCH_EXPECTED.includes(true) && CATCH_EXPECTED.includes(false), '前提：既有接住也有漏接')
  assert.deepEqual(caughtOf(fine), CATCH_EXPECTED, '1 ms 逐帧与几何一致')
  assert.deepEqual(caughtOf(coarse), CATCH_EXPECTED, '16 ms 逐帧与几何一致')
  assert.deepEqual(caughtOf(replay), CATCH_EXPECTED, '一次 advanceTo（回放帧）与几何一致')
  assert.ok(Math.abs(coarse.getScoreState().health - fine.getScoreState().health) < 1e-9, '16 ms 血量与 1 ms 相同')
  assert.ok(Math.abs(replay.getScoreState().health - fine.getScoreState().health) < 1e-9, 'advanceTo 血量与 1 ms 相同')
})

test('catch 真接盘：同一实例逐帧到 1800 ms、倒回 1300 ms、再逐帧前进到末尾，判定与血量和一次逐帧相同', () => {
  const fresh = new CatchRuleset()
  fresh.loadBeatmap(catchGateBeatmap(), { failVeto: stepVeto() })
  stepCatch(fresh, 1, END_MS)
  const rewound = new CatchRuleset()
  rewound.loadBeatmap(catchGateBeatmap(), { failVeto: stepVeto() })
  stepCatch(rewound, 1, 1800)
  rewound.seekTo(1300)
  stepCatch(rewound, 1, END_MS, 1301, 1300)
  assert.deepEqual(caughtOf(rewound), caughtOf(fresh))
  assert.ok(Math.abs(rewound.getScoreState().health - fresh.getScoreState().health) < 1e-9)
})

test('catch 真接盘：回放帧下倒回再 advanceTo 前进（Gameplay 的 seekTo + replayPlayer.seekTo 路径）与一次 advanceTo 相同', () => {
  const apply = (rs: CatchRuleset) => (action: unknown) => rs.applyInput(action as CatchInputEvent)
  const fresh = new CatchRuleset()
  fresh.loadBeatmap(catchGateBeatmap(), { failVeto: stepVeto() })
  new ReplayPlayer(catchReplayFrames(), apply(fresh)).advanceTo(fresh, END_MS)
  const rewound = new CatchRuleset()
  rewound.loadBeatmap(catchGateBeatmap(), { failVeto: stepVeto() })
  const player = new ReplayPlayer(catchReplayFrames(), apply(rewound))
  player.advanceTo(rewound, 1800)
  rewound.seekTo(1300)
  player.seekTo(1300)
  player.advanceTo(rewound, END_MS)
  assert.deepEqual(caughtOf(rewound), caughtOf(fresh))
  assert.ok(Math.abs(rewound.getScoreState().health - fresh.getScoreState().health) < 1e-9)
})

// 27-2 第二阶段（缺口 1b）：被动判定按规范时刻应用。taiko 的累积血量在最后一次判定时决定失败；
// 鼓卷 tick 的规范时刻（1125 + 62.5 = 1187.5）晚于后面音符的规范时刻（1100 + 79.5 = 1179.5），
// 检测顺序却是先 tick 后音符。规范顺序下失败时刻是规范时刻最晚的那次判定：最后一个 tick（1750 + 62.5 = 1812.5）。
test('taiko：被动判定按规范时刻应用，失败时刻是规范时刻最晚的那次判定（1812.5），不是检测顺序的最后一次', () => {
  const beatmap = parseBeatmap(
    [
      'osu file format v14', '', '[General]', 'Mode: 1', '', '[Difficulty]', 'HPDrainRate:5', 'CircleSize:5', 'OverallDifficulty:5', 'ApproachRate:5',
      'SliderMultiplier:1.4', 'SliderTickRate:1', '', '[TimingPoints]', '0,500,4,1,1,100,1,0', '', '[HitObjects]',
      '256,192,1000,2,0,B|300:192,1,200', '256,192,1100,1,0,0:0:0:0:', '',
    ].join(String.fromCharCode(10)),
    { onWarning: () => {} },
  )
  const rs = new TaikoRuleset()
  rs.loadBeatmap(beatmap)
  rs.advance(END_MS)
  assert.equal(rs.getScoreState().hasFailed, true, '前提：全部漏接，失败')
  assert.equal(rs.getScoreState().failTimeMs, 1812.5)
})

// 27-2 第二阶段（缺口 1b）：mania 的 LN 头部在 1100 ms 被按下（落在 meh 窗内，不加血）且之后一直不松开，尾部强制漏接
// （规范时刻 1100 + 204.75 = 1304.75）。前面 21 个漏接之后血量只够扛下一次漏接：规范顺序（音符 1256.5 先于尾部）下，
// 尾部那次把血量打到 0，失败时刻 1304.75；检测顺序（尾部先应用）下则是音符那次，失败时刻 1256.5。
test('mania：被动判定按规范时刻应用，失败时刻是规范顺序最后的那次（LN 尾部 1304.75），不是检测顺序的最后一次（音符 1256.5）', () => {
  const lines: string[] = []
  for (let k = 0; k < 21; k++) lines.push(`320,192,${100 + k * 40},1,0,0:0:0:0:`)
  lines.push('64,192,1000,128,0,1100:0:0:0:0:', '192,192,1120,1,0,0:0:0:0:')
  const beatmap = parseBeatmap(
    [
      'osu file format v14', '', '[General]', 'Mode: 3', '', '[Difficulty]', 'HPDrainRate:5', 'CircleSize:4', 'OverallDifficulty:5', 'ApproachRate:5',
      'SliderMultiplier:1.4', 'SliderTickRate:1', '', '[TimingPoints]', '0,500,4,1,1,100,1,0', '', '[HitObjects]', ...lines, '',
    ].join(String.fromCharCode(10)),
    { onWarning: () => {} },
  )
  const rs = new ManiaRuleset()
  rs.loadBeatmap(beatmap)
  for (let t = 0; t <= 1100; t++) rs.advance(t)
  rs.applyInput({ column: 0, action: 'press', timeMs: 1100 })
  rs.advance(END_MS)
  assert.equal(rs.getScoreState().hasFailed, true, '前提：失败')
  assert.equal(rs.getScoreState().failTimeMs, 1304.75)
})

// 27-2 第二阶段（缺口 1c）：四个模式、同一实例：逐帧到 6100 ms、倒回 5000 ms、一次前跳到末尾，失败时刻与一次逐帧相同。
for (const { name, mode, create } of MODES) {
  test(name + '：同一实例逐帧到 6100 ms、倒回 5000 ms、一次前跳到末尾，失败时刻与一次逐帧播放相同', () => {
    const fresh = create()
    fresh.loadBeatmap(beatmapFor(mode), { failVeto: stepVeto() })
    for (let t = 0; t <= END_MS; t += 1) fresh.advance(t)
    assert.notEqual(fresh.getScoreState().failTimeMs, null, '前提：逐帧播放会失败')
    const rewound = create()
    rewound.loadBeatmap(beatmapFor(mode), { failVeto: stepVeto() })
    for (let t = 0; t <= 6100; t += 1) rewound.advance(t)
    const seekable = rewound as ModeRuleset & { seekTo(targetMs: number): number }
    seekable.seekTo(5000)
    assert.equal(rewound.getScoreState().hasFailed, false, '倒回失败之前：失败撤销')
    rewound.advance(END_MS)
    assert.equal(rewound.getScoreState().failTimeMs, fresh.getScoreState().failTimeMs)
  })
}
