import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from '../../modes/osu/OsuRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { generateOsuAutoplayFrames } from './osu.ts'
import { ReplayPlayer } from '../player.ts'
import { attachPlaybackPatch } from '../patch.ts'
import { determineRateMode, sampleRateMode } from '../../mods/rateMode.ts'

function osuBeatmap(hitObjectLines: string) {
  const text = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

test('osu! autoplay：圆圈 + 滑条（含 tick/尾）+ 转盘全部命中最高档，全连、rank=X', () => {
  const beatmap = osuBeatmap(
    [
      '256,192,1000,1,0,0:0:0:0:', // 独立圆圈
      '100,100,2000,2,0,L|300:100,1,200', // 直线滑条，1 个 tick + 尾（同 OsuRuleset.test.mts 夹具）
      '256,192,4000,12,0,7000,0:0:0:0:', // 转盘，3 秒
    ].join('\n'),
  )

  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateOsuAutoplayFrames(ruleset)
  assert.ok(frames.length > 0)
  for (let i = 1; i < frames.length; i++) {
    assert.ok(frames[i]!.timeMs >= frames[i - 1]!.timeMs, '生成的帧必须按时间升序，供 ReplayPlayer 单向游标扫描')
  }

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  const endTimeMs = beatmap.hitObjects[beatmap.hitObjects.length - 1]!.time + 200
  player.advanceTo(ruleset, Math.max(endTimeMs, ruleset.spinnerStates[0]!.endTime + 50))

  const state = ruleset.getScoreState()
  assert.equal(ruleset.isComplete(), true)
  assert.equal(state.hasFailed, false)
  assert.equal(state.judgedCount, state.totalCount, '全部会产生判定的部分都判完了')
  assert.equal(state.rank, ScoreRank.X, '全部最高档命中 ⇒ rank X（SS）')

  const circle = ruleset.circleStates.find((c) => c.sliderRef === null)!
  assert.equal(circle.result, HitResult.Great)

  const slider = ruleset.sliderStates[0]!
  assert.equal(slider.head.result, HitResult.Great)
  for (const n of slider.nested) {
    assert.equal(n.result, n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit, `${n.kind} 应命中最高档`)
  }

  const spinner = ruleset.spinnerStates[0]!
  assert.equal(spinner.result, HitResult.Great, `转盘应达到 spinsRequired=${spinner.spinsRequired}，实际 totalRotationDeg=${spinner.totalRotationDeg}`)
  for (const t of spinner.ticks) assert.notEqual(t.result, HitResult.IgnoreMiss, '转盘 tick 不应该被 miss（官方 0.05 rad/ms ≈ 477 rpm 应远超所需转速）')
})

test('osu! autoplay：带 1 次折返的滑条（跟随球需要沿路径折返一次）全部命中', () => {
  // slides=2 ⇒ 一次折返，路径与「单次滑条」测试用例相同的直线几何。
  const beatmap = osuBeatmap('100,100,1000,2,0,L|300:100,2,200')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  assert.ok(slider.spanCount >= 2, '本用例要求至少一次折返才能验证 framesForSlider 的 reversed 分支')

  const frames = generateOsuAutoplayFrames(ruleset)
  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, slider.endTime + 100)

  assert.equal(slider.head.result, HitResult.Great)
  for (const n of slider.nested) {
    assert.equal(n.result, n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit, `折返滑条 ${n.kind} 应命中最高档`)
  }
  assert.equal(ruleset.getScoreState().rank, ScoreRank.X)
})

// 25e：按键计数器在 autoplay 里按「注入的动作」数左右键，所以生成的按下帧要带动作。规则照官方 `OsuAutoGenerator`
// （`pinned-b11b274d`，`:271-274` 的 `buttonIndex`、`:290` 的取键、`:306-320` 的「上一帧还按着就强制换手」）：
// 默认左键（primary）；与上一次抬键的间隔小于 `MIN_FRAME_SEPARATION_FOR_ALTERNATING`（266 ms，`:24`）就逐个换手；还按着同一个键时换到另一个键。
function downActions(frames: ReturnType<typeof generateOsuAutoplayFrames>): Array<[number, unknown]> {
  return frames.filter((f) => (f.action as { kind: string }).kind === 'down').map((f) => [f.timeMs, (f.action as { action?: unknown }).action])
}

test('osu! autoplay：按下帧带动作——默认左键，间隔不足 266 ms 逐个换手，隔得远了回到左键', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['256,192,1000,1,0,0:0:0:0:', '256,192,1100,1,0,0:0:0:0:', '256,192,1200,1,0,0:0:0:0:', '256,192,3000,1,0,0:0:0:0:'].join('\n')))
  assert.deepEqual(downActions(generateOsuAutoplayFrames(ruleset)), [
    [1000, 'primary'],
    [1100, 'secondary'],
    [1200, 'primary'],
    [3000, 'primary'],
  ])
})

test('osu! autoplay：滑条还按着左键时，落在它里面的圆圈换右键', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,5000,2,0,L|300:100,1,200', '256,192,5300,1,0,0:0:0:0:'].join('\n')))
  assert.deepEqual(downActions(generateOsuAutoplayFrames(ruleset)), [
    [5000, 'primary'],
    [5300, 'secondary'],
  ])
})

// 47v 的后续：ruleset 把手转增量乘上游玩速率（`SpinnerRotationTracker.cs:106-107`），autoplay 的转盘帧就要照官方先除以速率：
// `OsuAutoGenerator.cs:361-377` 每帧的角度增量是 `ApplyModsToTimeDelta(上一帧, 这一帧)`（`OsuAutoGeneratorBase.cs:58-66`：谱面时间差 ÷ 上一帧时刻的 mod 速率）
// 乘角速度。两边一乘一除，计入的旋转量与速率无关，慢速 mod 下也吃满 bonus。
// 夹具是 OD 10、3 秒的转盘，按官方 `Spinner.cs:66-77`：SpinsRequired = trunc(225 / 60 × 3) = 11，
// MaximumBonusSpins = trunc(430 / 60 × 3) − 11 − 2 = 8。
function spinnerOd10Beatmap() {
  const text = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:10
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
256,192,1000,12,0,4000,0:0:0:0:
`
  return parseBeatmap(text, { onWarning: () => {} })
}

/** 照游玩屏的顺序回放 autoplay：每一步先把这一刻的 mod 速率推给 ruleset（`Gameplay.svelte` 的 `syncGameplayRate`），再推进回放。 */
function playSpinnerAutoplay(mods: readonly string[]) {
  const beatmap = spinnerOd10Beatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap, { mods })
  const rateMode = determineRateMode(mods, beatmap)
  const rateAt = (timeMs: number) => sampleRateMode(rateMode, timeMs)
  const frames = generateOsuAutoplayFrames(ruleset, rateAt)
  const player = new ReplayPlayer(frames, attachPlaybackPatch(ruleset).originalApplyInput)
  for (let t = 0; t <= 4200; t += 16) {
    ruleset.setGameplayRate(rateAt(t))
    player.advanceTo(ruleset, t)
  }
  const spinner = ruleset.spinnerStates[0]!
  const bonus = spinner.ticks.filter((t) => t.kind === 'bonus')
  return { spinner, bonusCount: bonus.length, bonusHit: bonus.filter((t) => t.result === HitResult.LargeBonus).length }
}

test('47v：HT / DC / WD 下 OD 10 的 autoplay 转盘吃满 8 个 bonus，计入的整圈数与无 mod 相同', () => {
  const nomod = playSpinnerAutoplay([])
  assert.equal(nomod.bonusCount, 8, '夹具：OD 10、3 秒的转盘有 8 个 bonus')
  assert.equal(nomod.bonusHit, 8, '对照：无 mod 吃满')
  for (const mods of [['HT'], ['DC'], ['WD']]) {
    const run = playSpinnerAutoplay(mods)
    assert.equal(run.spinner.result, HitResult.Great, `${mods[0]}：转盘判 Great`)
    assert.equal(run.bonusHit, 8, `${mods[0]}：8 个 bonus 应全部吃到，实际 ${run.bonusHit}`)
    assert.equal(run.spinner.completedFullSpins, nomod.spinner.completedFullSpins, `${mods[0]}：计入的整圈数与速率无关`)
  }
})

test('47v：DT 下 autoplay 计入的整圈数也与无 mod 相同（不再因为乘了 1.5 而多转）', () => {
  const nomod = playSpinnerAutoplay([])
  const dt = playSpinnerAutoplay(['DT'])
  assert.equal(dt.bonusHit, 8)
  assert.equal(dt.spinner.completedFullSpins, nomod.spinner.completedFullSpins)
})

// 67：autoplay 转盘的角速度是官方 `OsuAutoGenerator.cs:344-347` 的 0.05 rad/ms（约 477 rpm，「as per stable」），不是 500 rpm（3°/ms）。
// 92：步长改成官方 `GetFrameDelay`（`OsuAutoGeneratorBase.cs:80`：1000/60 × mod 速率，真实时间恒 60 Hz），坐标公式改成官方的 `(cos, sin)`（`:118`），转向与起点见后面 92 的用例。
// 期望值全是手算的字面量：0.05 rad/ms × (1000/60) ms = 0.8333… rad 一步（与速率无关：谱面步长 × r，再除以 r）；3 秒转盘 = 150 rad = 150 × 180 / π = 8594.366926962348°（= 23.87 圈）。

/** 夹具转盘（OD 10、1000 → 4000 ms、中心 256,192）的所有光标帧，只留位置，按谱面时间升序。 */
function spinnerCursorFrames(rateAt: (t: number) => number) {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(spinnerOd10Beatmap())
  const sp = ruleset.spinnerStates[0]!
  const pts = generateOsuAutoplayFrames(ruleset, rateAt)
    .map((f) => f.action as { x: number; y: number; timeMs: number })
    .filter((a) => a.timeMs >= sp.startTime && a.timeMs <= sp.endTime)
  return { center: { x: sp.x, y: sp.y }, pts }
}

/** 相邻两帧之间转过的角度（rad，已折回到 (−π, π]，带符号），位置是 `center + R·(cos a, sin a)`，所以 a = atan2(dy, dx)。 */
function stepAngles(center: { x: number; y: number }, pts: Array<{ x: number; y: number }>): number[] {
  const angle = (p: { x: number; y: number }) => Math.atan2(p.y - center.y, p.x - center.x)
  const out: number[] = []
  for (let i = 1; i < pts.length; i++) {
    let d = angle(pts[i]!) - angle(pts[i - 1]!)
    if (d > Math.PI) d -= 2 * Math.PI
    if (d <= -Math.PI) d += 2 * Math.PI
    out.push(d)
  }
  return out
}

test('67 / 92：autoplay 转盘每个 1/60 s 帧转 0.05 × 1000/60 = 0.8333 rad（0.05 rad/ms），与 mod 速率无关（官方 GetFrameDelay × r，再 ApplyModsToTimeDelta ÷ r，47v）', () => {
  for (const rate of [1, 0.75, 1.5]) {
    const { center, pts } = spinnerCursorFrames(() => rate)
    // 第 0 帧是切线起点，离圆心的距离不一定是 50（官方旋转切线向量那两行的既有写法），所以第一步从第 1 帧起量。
    const steps = stepAngles(center, pts.slice(1)).map((d) => Math.abs(d))
    // 3000 / (1000/60 × r) = 180 / r 个整步；与最后一个 move 同刻的抬键帧位置不动、步长为 0；到 endTime 的最后一步可能不满一整步。
    const whole = steps.filter((s) => s > 0.8)
    const expectedWhole = Math.floor(180 / rate + 1e-6) - 1 // 第 0 帧到第 1 帧那一步不量
    assert.ok(whole.length === expectedWhole || whole.length === expectedWhole + 1, `速率 ${rate}：整步 ${whole.length}，期望 ${expectedWhole}（±1，末步不满）`)
    const expected = 0.05 * (1000 / 60)
    // 单精度累加（官方 `angle += (float)t * radsPerMillisecond`），角度到 100 rad 量级时单精度的间距是 ~8e-6，所以一步的容差取 1e-4 rad。
    for (const s of whole) assert.ok(Math.abs(s - expected) < 1e-4, `速率 ${rate}：一步 ${s} rad，期望 ${expected}`)
    // 整段（第 0 帧到最后一个 move 之间的第 1 帧起）：谱面时间折回就是 3000 ms × 0.05 rad/ms = 150 rad（再乘回 r 才是 ruleset 计入的量）。
    const total = steps.reduce((a, s) => a + s, 0) * rate
    assert.ok(total <= 150 + 1e-2 && total >= 150 - expected * rate - 1e-2, `速率 ${rate}：累计 ${total} rad，期望在 150 rad（= 8594.37°）减不到一步之内`)
  }
})

test('67：整段 3 秒转盘，ruleset 计入的累计旋转落在 150 rad = 8594.37° 之内（不是 500 rpm 的 9000°）；HT / DT 下相同（47v）', () => {
  // ruleset 在转盘结束时刻那次 advance 里先判定、再吃同刻的最后一个 move（ReplayPlayer 先 advance 后施加这一帧的输入），所以实测比整段少最后一步（0.8333 rad = 47.75°）。
  // 这里不钉这一步：上界是整段 150 rad，下界是整段减一步；500 rpm（3°/ms）计入的是 8976° 以上，两头都不沾。
  const full = 8594.366926962348
  const oneStep = (0.05 * (1000 / 60) * 180 * 1.5) / Math.PI // 最后一步被 ruleset 乘回速率，最大 DT 的 1.5
  for (const mods of [[], ['HT'], ['DT']] as const) {
    const run = playSpinnerAutoplay(mods)
    const deg = run.spinner.totalRotationDeg
    assert.ok(deg <= full + 0.05 && deg >= full - oneStep - 0.05, `${mods[0] ?? '无 mod'}：计入的累计旋转 ${deg}°，期望在 [${(full - oneStep).toFixed(2)}, ${full.toFixed(2)}] 内`)
  }
})

test('osu! autoplay：带动作的帧不改判定——交替换手的一串圆圈加一个滑条照样全是 Great、rank X', () => {
  const beatmap = osuBeatmap(['256,192,1000,1,0,0:0:0:0:', '256,192,1100,1,0,0:0:0:0:', '256,192,1200,1,0,0:0:0:0:', '100,100,3000,2,0,L|300:100,1,200'].join('\n'))
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateOsuAutoplayFrames(ruleset)
  new ReplayPlayer(frames, attachPlaybackPatch(ruleset).originalApplyInput).advanceTo(ruleset, ruleset.sliderStates[0]!.endTime + 100)
  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, state.totalCount)
  assert.equal(state.rank, ScoreRank.X)
})

// 92：autoplay 转盘的起点、转向、坐标公式、步长照官方 `OsuAutoGenerator`（pinned-b11b274d）：
//   - `calcSpinnerStartPosAndDirection`（`:187-228`）：从前一帧的光标位置 prev 到圆心的偏移定起点与转向——
//       圈外（距圆心 > 50）：起点是 prev 沿「旋转后的切线方向」走 √(d² − 50²)，转向 −1；
//       圈内：圆上离 prev 最近的点，转向 +1；恰在圆心：圆心上方 50，转向 +1。
//     旋转那两行（`:211-212`）第二行用的是已被改写的 X——官方既有写法，起点因此并不精确落在圆上，期望值下面按同一两行手写（双精度），不是标准旋转；
//   - 起始角 = atan2(起点 − 圆心)；每步 angle += Δt/rate × 转向 × 0.05；位置 = 圆心 + 50·(cos, sin)（`OsuAutoGeneratorBase.cs:118`）；
//   - 步长 `GetFrameDelay` = 1000/60 × rate，帧时刻取整（`(int)nextFrame`），最后一帧落在 endTime（`:362-377`）；
//   - 前一帧位置：前一个物件的末位置（圆：自身；滑条：尾；转盘：末帧），第一个物件是官方起始帧 (256, 500)（`:84`）；
//   - `SpinsRequired == 0` 的转盘直接返回、不出帧（`:151-153`）。
// 夹具：OD 5、转盘 3000 → 4500 ms（SpinsRequired = trunc(150/60 × 1.5) = 3），中心 (256, 192)。

const SPIN_CENTRE = { x: 256, y: 192 }
const SPIN_START = 3000
const SPIN_END = 4500

type SpinPt = { kind: string; x: number; y: number; timeMs: number }

/** 官方 `calcSpinnerStartPosAndDirection` 的双精度手写（含 :211-212 的既有写法），只给期望值用。 */
function officialSpinnerStart(prev: { x: number; y: number }): { x: number; y: number; direction: 1 | -1 } {
  let ox = SPIN_CENTRE.x - prev.x
  let oy = SPIN_CENTRE.y - prev.y
  const d = Math.hypot(ox, oy)
  if (d > 50) {
    const toTangent = Math.sqrt(d * d - 2500)
    const a = Math.asin(50 / d)
    ox = ox * Math.cos(a) - oy * Math.sin(a)
    oy = ox * Math.sin(a) + oy * Math.cos(a) // 同官方：ox 已是新值
    const n = Math.hypot(ox, oy)
    return { x: prev.x + (ox / n) * toTangent, y: prev.y + (oy / n) * toTangent, direction: -1 }
  }
  if (d > 0) return { x: SPIN_CENTRE.x - ox * (50 / d), y: SPIN_CENTRE.y - oy * (50 / d), direction: 1 }
  return { x: SPIN_CENTRE.x, y: SPIN_CENTRE.y - 50, direction: 1 }
}

function spinnerRuleset(preceding: string, rest = ''): OsuRuleset {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap([preceding, `256,192,${SPIN_START},12,0,${SPIN_END},0:0:0:0:`, rest].filter((l) => l !== '').join('\n')))
  return ruleset
}

/** 转盘的光标帧（含按下 / 抬键帧）：时刻落在 [start, end] 内。 */
function spinnerPts(ruleset: OsuRuleset, rateAt: (t: number) => number = () => 1, which = 0): SpinPt[] {
  const sp = ruleset.spinnerStates[which]!
  return generateOsuAutoplayFrames(ruleset, rateAt)
    .map((f) => f.action as SpinPt)
    .filter((a) => a.timeMs >= sp.startTime && a.timeMs <= sp.endTime)
}

function checkSpinnerTrack(ruleset: OsuRuleset, prev: { x: number; y: number }, label: string): void {
  const pts = spinnerPts(ruleset)
  const want = officialSpinnerStart(prev)
  // 第一帧：按下，位置 = 官方起点（单精度，容 1e-3）。
  assert.equal(pts[0]!.kind, 'down', `${label}：第一帧是按下`)
  assert.equal(pts[0]!.timeMs, SPIN_START)
  assert.ok(Math.abs(pts[0]!.x - want.x) < 1e-3 && Math.abs(pts[0]!.y - want.y) < 1e-3, `${label}：起点 (${pts[0]!.x}, ${pts[0]!.y})，期望 (${want.x}, ${want.y})`)
  // 帧时刻：3000 + 1000/60 · k 取整；最后一个 move 落在 endTime。
  const moves = pts.filter((p) => p.kind === 'move')
  assert.equal(moves[0]!.timeMs, Math.trunc(SPIN_START + 1000 / 60), `${label}：第一个 move 的时刻`)
  assert.equal(moves[1]!.timeMs, Math.trunc(SPIN_START + (2 * 1000) / 60))
  assert.equal(moves[moves.length - 1]!.timeMs, SPIN_END)
  // 位置满足 centre + 50·(cos a, sin a)，a = 起始角 + 转向 × 0.05 × (1000/60) × k；点到圆心的距离恒为 50。
  const a0 = Math.atan2(want.y - SPIN_CENTRE.y, want.x - SPIN_CENTRE.x)
  for (let k = 1; k <= 20; k++) {
    const m = moves[k - 1]!
    const a = a0 + want.direction * 0.05 * (1000 / 60) * k
    const ex = SPIN_CENTRE.x + 50 * Math.cos(a)
    const ey = SPIN_CENTRE.y + 50 * Math.sin(a)
    assert.ok(Math.abs(m.x - ex) < 0.02 && Math.abs(m.y - ey) < 0.02, `${label}：第 ${k} 步 (${m.x}, ${m.y})，期望 (${ex}, ${ey})`)
  }
  for (const m of moves) assert.ok(Math.abs(Math.hypot(m.x - SPIN_CENTRE.x, m.y - SPIN_CENTRE.y) - 50) < 1e-3, `${label}：move 在半径 50 的圆上`)
  // 转向：相邻 move 的角度增量符号 = 转向。
  const ang = (p: { x: number; y: number }) => Math.atan2(p.y - SPIN_CENTRE.y, p.x - SPIN_CENTRE.x)
  for (let i = 1; i < 10; i++) {
    let d = ang(moves[i]!) - ang(moves[i - 1]!)
    if (d > Math.PI) d -= 2 * Math.PI
    if (d <= -Math.PI) d += 2 * Math.PI
    assert.equal(Math.sign(d), want.direction, `${label}：第 ${i} 步转向`)
  }
}

test('92：前一个圆在圈外——起点是切线点（官方 :211-212 写法）、转向 −1、位置 (cos, sin)、距圆心恒为 50', () => {
  const rs = spinnerRuleset('100,100,1000,1,0,0:0:0:0:')
  checkSpinnerTrack(rs, { x: 100, y: 100 }, '圈外')
  const first = spinnerPts(rs)[0]!
  assert.ok(first.x > 200 && first.x < 250, `起点在圆左侧附近，不是旧版固定的 (256, 242)：${first.x}`)
})

test('92：前一个圆在圈内——起点是圆上离它最近的点、转向 +1', () => {
  const rs = spinnerRuleset('280,192,1000,1,0,0:0:0:0:')
  checkSpinnerTrack(rs, { x: 280, y: 192 }, '圈内')
  const first = spinnerPts(rs)[0]!
  assert.ok(Math.abs(first.x - 306) < 1e-3 && Math.abs(first.y - 192) < 1e-3, '起点 = 圆心 + (50, 0)')
})

test('92：前一个圆恰在圆心——起点是圆心上方 50、转向 +1', () => {
  const rs = spinnerRuleset('256,192,1000,1,0,0:0:0:0:')
  checkSpinnerTrack(rs, { x: 256, y: 192 }, '圆心')
  const first = spinnerPts(rs)[0]!
  assert.ok(Math.abs(first.x - 256) < 1e-3 && Math.abs(first.y - 142) < 1e-3, '起点 = (256, 142)')
})

test('92：转盘是第一个物件——前一帧取官方起始帧 (256, 500)：起点在圆外的切线点、转向 −1', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(`256,192,${SPIN_START},12,0,${SPIN_END},0:0:0:0:`))
  checkSpinnerTrack(ruleset, { x: 256, y: 500 }, '第一个物件')
})

test('92：前一个是滑条——前一帧取滑条尾位置；前一个是转盘——取那个转盘的末帧位置', () => {
  // 滑条 (100,100) → (300,100)，尾在 (300, 100)，距圆心 √(44² + 92²) ≈ 102 > 50：圈外。
  const sliderRs = spinnerRuleset('100,100,1000,2,0,L|300:100,1,200')
  const tail = sliderRs.sliderStates[0]!
  checkSpinnerTrack(sliderRs, { x: tail.head.x + 200, y: tail.head.y }, '滑条之后')

  // 两个转盘：第二个的前一帧是第一个转盘的末帧（半径 50 的圆上）。
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['256,192,3000,12,0,4500,0:0:0:0:', '256,192,5000,12,0,6500,0:0:0:0:'].join('\n')))
  const all = generateOsuAutoplayFrames(ruleset).map((f) => f.action as SpinPt)
  const firstEnd = all.filter((p) => p.timeMs <= 4500).pop()!
  const secondStart = all.find((p) => p.timeMs === 5000 && p.kind === 'down')!
  assert.ok(Math.abs(Math.hypot(firstEnd.x - SPIN_CENTRE.x, firstEnd.y - SPIN_CENTRE.y) - 50) < 1e-3, '第一个转盘的末帧在圆上')
  const want = officialSpinnerStart(firstEnd)
  assert.ok(Math.abs(secondStart.x - want.x) < 0.02 && Math.abs(secondStart.y - want.y) < 0.02, `第二个转盘的起点 (${secondStart.x}, ${secondStart.y})，期望 (${want.x}, ${want.y})`)
})

test('92：mod 速率 r 下步长是 1000/60 × r（真实时间恒 60 Hz）：DT 帧间隔 25 ms，HT 帧间隔 12.5 ms，每步角度仍是 0.8333 rad', () => {
  for (const [rate, gap] of [[1.5, 25], [0.75, 12.5]] as const) {
    const rs = spinnerRuleset('100,100,1000,1,0,0:0:0:0:')
    const moves = spinnerPts(rs, () => rate).filter((p) => p.kind === 'move')
    assert.equal(moves[0]!.timeMs, Math.trunc(SPIN_START + gap))
    assert.equal(moves[1]!.timeMs, Math.trunc(SPIN_START + 2 * gap))
    assert.equal(moves[moves.length - 1]!.timeMs, SPIN_END)
    const ang = (p: { x: number; y: number }) => Math.atan2(p.y - SPIN_CENTRE.y, p.x - SPIN_CENTRE.x)
    let d = ang(moves[2]!) - ang(moves[1]!)
    if (d <= -Math.PI) d += 2 * Math.PI
    assert.ok(Math.abs(Math.abs(d) - 0.05 * (1000 / 60)) < 1e-4, `速率 ${rate}：一步 ${d} rad`)
  }
})

test('92：SpinsRequired == 0 的转盘不出帧（官方 :151-153 直接返回）；它之后的转盘取再前一个物件的末位置', () => {
  // OD 5、300 ms：SpinsRequired = trunc(2.5 × 0.3 + 0.0001) = 0。
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,1000,1,0,0:0:0:0:', '256,192,2000,12,0,2300,0:0:0:0:', `256,192,${SPIN_START},12,0,${SPIN_END},0:0:0:0:`].join('\n')))
  assert.equal(ruleset.spinnerStates[0]!.spinsRequired, 0, '夹具前提：短转盘 SpinsRequired 为 0')
  const frames = generateOsuAutoplayFrames(ruleset).map((f) => f.action as SpinPt)
  assert.equal(frames.filter((p) => p.timeMs >= 2000 && p.timeMs <= 2300).length, 0, '短转盘一帧都没有')
  const start = frames.find((p) => p.timeMs === SPIN_START && p.kind === 'down')!
  const want = officialSpinnerStart({ x: 100, y: 100 })
  assert.ok(Math.abs(start.x - want.x) < 0.02 && Math.abs(start.y - want.y) < 0.02, '第三个物件的前一帧是第一个圆（100, 100），不是短转盘')
})

test('92：新起点 / 转向下，圆圈 + 转盘 + 滑条混排的判定、rank 不变（全连、rank X）；转盘 Great', () => {
  for (const preceding of ['100,100,1000,1,0,0:0:0:0:', '280,192,1000,1,0,0:0:0:0:', '256,192,1000,1,0,0:0:0:0:']) {
    const ruleset = spinnerRuleset(preceding, '100,100,6000,2,0,L|300:100,1,200')
    const frames = generateOsuAutoplayFrames(ruleset)
    new ReplayPlayer(frames, attachPlaybackPatch(ruleset).originalApplyInput).advanceTo(ruleset, ruleset.sliderStates[0]!.endTime + 100)
    const state = ruleset.getScoreState()
    assert.equal(state.judgedCount, state.totalCount, preceding)
    assert.equal(state.rank, ScoreRank.X, preceding)
    assert.equal(ruleset.spinnerStates[0]!.result, HitResult.Great, preceding)
  }
})

// 153：物件之间的缓动光标帧与起始帧，照官方 `OsuAutoGenerator.moveToHitObject`（`:232-275`）与 `Generate`（`:76`）。
// 期望值全部是对着官方公式手算：`Easing.Out` = `t(2 − t)`（`DefaultEasingFunction.cs:50-52`），`Easing.In` = `t²`，
// 帧时刻 = 起点时刻 + k × 1000/60（`GetFrameDelay`，rate 1），取整；起点在 key-up 帧（物件结束 + `KEY_UP_DELAY` 50 ms，`AutoGenerator.cs:17`；它在输出里是那一下 up，167 起位置也在 up 上）。
// 夹具 AR 9 ⇒ preempt 600，反应时间 100 ms ⇒ 光标在 start − 500 起开始移动。
type MovePt = { kind: string; x: number; y: number; timeMs: number }
function moveFrames(ruleset: OsuRuleset, from: number, to: number, rateAt: (t: number) => number = () => 1): MovePt[] {
  return generateOsuAutoplayFrames(ruleset, rateAt)
    .map((f) => f.action as MovePt)
    .filter((a) => (a.kind === 'move' || a.kind === 'up') && a.timeMs >= from && a.timeMs <= to)
}
const outEase = (p: number) => p * (2 - p)
const inEase = (p: number) => p * p

test('153：起始帧——第一个物件之前 1500 ms，光标在 (256, 500)（官方 :76）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap('100,100,3000,1,0,0:0:0:0:'))
  const first = generateOsuAutoplayFrames(ruleset)[0]!.action as MovePt
  assert.equal(first.kind, 'move')
  assert.equal(first.timeMs, 1500)
  assert.deepEqual([first.x, first.y], [256, 500])
})

test('153：第一个物件——等到 start − 500，再 Out 缓动到物件（起点是 (256, 500)）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap('100,100,3000,1,0,0:0:0:0:'))
  const pts = moveFrames(ruleset, 2500, 2999)
  assert.deepEqual([pts[0]!.timeMs, pts[0]!.x, pts[0]!.y], [2500, 256, 500], '等待帧停在起始位置')
  const mid = pts[15]! // 2750 ⇒ 进度 0.5 ⇒ Out 0.75
  assert.ok(Math.abs(mid.x - (256 - 0.75 * 156)) < 0.01 && Math.abs(mid.y - (500 - 0.75 * 400)) < 0.01, `2750 处 (${mid.x}, ${mid.y})`)
})

test('153：两圈之间——先在 start − 500 处出一帧「等待」（停在前一圈上），之后 Out 缓动到下一圈，每 1000/60 ms 一帧', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,1000,1,0,0:0:0:0:', '400,300,2000,1,0,0:0:0:0:'].join('\n')))
  // 前一圈的 key-up 在 1050，waitTime = 2000 − (600 − 100) = 1500 > 1050，所以先等到 1500。
  const pts = moveFrames(ruleset, 1500, 2000)
  assert.deepEqual([pts[0]!.timeMs, pts[0]!.x, pts[0]!.y], [1500, 100, 100], '等待帧：停在前一圈上')
  const steps = pts.slice(1)
  assert.equal(steps.length, 29, '1500→2000 的 1000/60 步长：16.67 … 483.33，共 29 帧')
  steps.forEach((m, i) => {
    const t = 1500 + ((i + 1) * 1000) / 60
    assert.equal(m.timeMs, Math.trunc(t), `第 ${i + 1} 帧时刻`)
    const e = outEase((t - 1500) / 500)
    assert.ok(Math.abs(m.x - (100 + e * 300)) < 0.01 && Math.abs(m.y - (100 + e * 200)) < 0.01, `第 ${i + 1} 帧 (${m.x}, ${m.y})，期望 (${100 + e * 300}, ${100 + e * 200})`)
  })
  // 中点：1750 ⇒ 进度 0.5 ⇒ Out 0.75 ⇒ (325, 250)（字面值，不是上面循环里的同一个表达式）。
  const mid = steps[14]!
  assert.ok(Math.abs(mid.x - 325) < 0.01 && Math.abs(mid.y - 250) < 0.01, `中点 (${mid.x}, ${mid.y})`)
})

test('153：间隔太短来不及等待——key-up 帧（start + 50）先被拉到缓动曲线上，再接着缓动（官方 :250-258）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,1000,1,0,0:0:0:0:', '300,100,1100,1,0,0:0:0:0:'].join('\n')))
  // waitTime = 1100 − 500 = 600 < 1050，不等待。key-up 在 1050、位置按 [1000, 1100] 上的 Out 曲线 p = 0.5 → 0.75 ⇒ x = 250。
  const pts = moveFrames(ruleset, 1050, 1099)
  assert.deepEqual([pts[0]!.timeMs, pts[0]!.x, pts[0]!.y], [1050, 250, 100], 'key-up 帧被拉到曲线上')
  // 之后从 (250,100) 起、以 1050 为起点时刻缓动到 (300,100)：1066.67 ⇒ p = 1/3 ⇒ 5/9；1083.33 ⇒ p = 2/3 ⇒ 8/9。
  assert.ok(Math.abs(pts[1]!.x - (250 + (5 / 9) * 50)) < 0.01 && pts[1]!.timeMs === 1066, `${pts[1]!.timeMs} ${pts[1]!.x}`)
  assert.ok(Math.abs(pts[2]!.x - (250 + (8 / 9) * 50)) < 0.01 && pts[2]!.timeMs === 1083, `${pts[2]!.timeMs} ${pts[2]!.x}`)
  for (const p of pts) assert.equal(p.y, 100)
})

test('153：滑条后接圈——缓动的起点是滑条尾（不是头）；来不及等待时 key-up 帧在滑条结束帧与目标之间插值', () => {
  const far = new OsuRuleset()
  far.loadBeatmap(osuBeatmap(['100,100,5000,2,0,L|300:100,1,200', '300,300,6500,1,0,0:0:0:0:'].join('\n')))
  // 滑条尾 (300,100)，key-up = end + 50 < 6000 = waitTime：等待帧停在尾上，再 Out 到 (300,300)。
  const pts = moveFrames(far, 6000, 6499)
  assert.ok(Math.abs(pts[0]!.x - 300) < 1e-3 && Math.abs(pts[0]!.y - 100) < 1e-3, `等待帧在滑条尾：(${pts[0]!.x}, ${pts[0]!.y})`)
  const mid = pts[15]! // 6250 ⇒ 进度 0.5 ⇒ 0.75 ⇒ y = 100 + 150
  assert.ok(Math.abs(mid.x - 300) < 0.01 && Math.abs(mid.y - 250) < 0.01, `6250 ⇒ (300, 250)：(${mid.x}, ${mid.y})`)

  const near = new OsuRuleset()
  near.loadBeatmap(osuBeatmap(['100,100,5000,2,0,L|300:100,1,200', '300,300,5900,1,0,0:0:0:0:'].join('\n')))
  const end = near.sliderStates[0]!.endTime
  const keyUp = moveFrames(near, Math.trunc(end + 50), Math.trunc(end + 50) + 1)[0]!
  const p = 50 / (5900 - end)
  assert.ok(Math.abs(keyUp.x - 300) < 0.01 && Math.abs(keyUp.y - (100 + outEase(p) * 200)) < 0.01, `key-up 帧 (${keyUp.x}, ${keyUp.y})，期望 y = ${100 + outEase(p) * 200}`)
})

test('153：转盘在圈外进入——缓动用 In（慢进快出），目标是转盘的起点', () => {
  const ruleset = spinnerRuleset('100,100,1000,1,0,0:0:0:0:')
  const start = generateOsuAutoplayFrames(ruleset).map((f) => f.action as MovePt).find((a) => a.kind === 'down' && a.timeMs === SPIN_START)!
  // 前一圈 (100,100) key-up 1050，waitTime = 3000 − 500 = 2500：等待帧后 In 缓动，2750 ⇒ 进度 0.5 ⇒ 0.25。
  const pts = moveFrames(ruleset, 2500, 2999)
  assert.deepEqual([pts[0]!.timeMs, pts[0]!.x, pts[0]!.y], [2500, 100, 100])
  const mid = pts[15]!
  assert.ok(Math.abs(mid.x - (100 + inEase(0.5) * (start.x - 100))) < 0.01 && Math.abs(mid.y - (100 + inEase(0.5) * (start.y - 100))) < 0.01, `2750 处 (${mid.x}, ${mid.y})`)
})

test('153：mod 速率——等待点在 start − (preempt − 100 × rate)、步长 1000/60 × rate（DT：反应时间 150 ms、帧间隔 25 ms）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,1000,1,0,0:0:0:0:', '400,300,2000,1,0,0:0:0:0:'].join('\n')))
  const pts = moveFrames(ruleset, 1100, 2000, () => 1.5)
  assert.ok(pts.find((p) => p.timeMs === 1550), '等待帧在 2000 − (600 − 150) = 1550')
  const after = pts.filter((p) => p.timeMs > 1550)
  assert.equal(after[0]!.timeMs, 1575)
  assert.equal(after[1]!.timeMs, 1600)
})

test('153：判定、总分、rank 与改前一致——圆 + 滑条 + 转盘混排仍然全连 rank X，帧按时间升序', () => {
  const ruleset = spinnerRuleset('100,100,1000,1,0,0:0:0:0:', ['100,100,6000,2,0,L|300:100,1,200', '300,300,7000,1,0,0:0:0:0:'].join('\n'))
  const frames = generateOsuAutoplayFrames(ruleset)
  for (let i = 1; i < frames.length; i++) assert.ok(frames[i]!.timeMs >= frames[i - 1]!.timeMs, '升序')
  new ReplayPlayer(frames, attachPlaybackPatch(ruleset).originalApplyInput).advanceTo(ruleset, 7300)
  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, state.totalCount)
  assert.equal(state.rank, ScoreRank.X)
})

// 166：重叠物件上的删帧与改键，照官方 `OsuAutoGenerator.addHitObjectClickFrames`（`:286-396`，pinned-b11b274d）。
// 官方的帧列表里每帧带按着的键；物件的抬键帧在结束后 `KEY_UP_DELAY` 50 ms（`AutoGenerator.cs:17`），所以「上一个物件还没抬键」的窗口是它结束后的 50 ms，
// 不只是它自己的持续时间。新物件开始时（`:305-320`）前一帧还按着键：取到同一个键就换另一个；再「删掉夹在新物件按下帧与抬键帧之间的帧，把之后的帧都改成现在这个键」（`:321-338`）；
// 新物件的抬键帧只在没有更晚的帧时追加（`:394`）。输入事件的对应：键集合变了才出 down / actionUp，全松开出合并的 up；输出里的 up 就是官方的抬键帧（物件结束 + 50 ms，转盘 + 51 ms，167 起）。
// 期望值全是对着官方算法手推的（过程写在每条用例前），不是跑出来再抄。
type Ev = [kind: string, key: unknown, timeMs: number, x: number, y: number]
function events(frames: ReturnType<typeof generateOsuAutoplayFrames>, from: number, to: number, withMoves = false): Ev[] {
  return frames
    .map((f) => f.action as { kind: string; action?: unknown; timeMs: number; x: number; y: number })
    .filter((a) => a.timeMs >= from && a.timeMs <= to && (withMoves || a.kind !== 'move'))
    .map((a) => [a.kind, a.action, a.timeMs, a.x, a.y] as Ev)
}

test('166：三个圆圈各隔 30 ms（都在上一个的抬键帧之前）——键逐个换手、被盖住的抬键帧不出现，只剩最后一个的 up', () => {
  // AR 9：1000 的圆圈前面 buttonIndex = 0 → 左键，抬键帧在 1050。
  // 1030 的圆圈：上一帧（1000，左）还按着；谱面时间差 1030 − 1050 < 0 → buttonIndex 归 0 → 想用左键，撞了 → 右键；
  //   删 (1030, 1080] 里的帧：1050 的抬键帧被删；它自己的抬键帧 1080 追加。
  // 1060 的圆圈：上一帧（1030，右）；buttonIndex 0 → 左键，不撞；删 (1060, 1110]：1080 的抬键帧被删；抬键帧 1110 追加（就是输出里的 up）。
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['256,192,1000,1,0,0:0:0:0:', '356,192,1030,1,0,0:0:0:0:', '156,192,1060,1,0,0:0:0:0:'].join('\n')))
  assert.deepEqual(events(generateOsuAutoplayFrames(ruleset), 1000, 1200), [
    ['down', 'primary', 1000, 256, 192],
    ['actionUp', 'primary', 1030, 356, 192],
    ['down', 'secondary', 1030, 356, 192],
    ['actionUp', 'secondary', 1060, 156, 192],
    ['down', 'primary', 1060, 156, 192],
    ['up', undefined, 1110, 156, 192],
  ])
})

test('166：圆圈落在滑条里面——滑条的跟随帧在 (圆圈开始, 圆圈抬键帧] 里被删，之后的帧改成右键，圆圈自己的 up 不出，滑条的 up 留到最后', () => {
  // 滑条 (100,100) → (300,100)，5000 开始，持续 200 / 140 × 500 = 714.29 ms；跟随帧 5000 + k × 1000/60。圆圈 (256,192) 在 5310（避开 k = 18 的 5300 整点）。
  // 1) 圆圈的移动：上一帧是滑条的抬键帧（结束 + 50）晚于 5310，谱面时间差为负，不移动，buttonIndex 归 0 → 左键；
  // 2) 上一帧（k = 18，约 5300 的跟随帧）按着左键 → 换右键；3) 删 (5310, 5360]：k = 19、20、21（5316.67、5333.33、5350）被删，圆圈的抬键帧 5360 不会追加（滑条的抬键帧更晚）；
  // 4) 5360 之后的跟随帧（k = 22，5366.67 起）改成右键，没有事件；滑条的抬键帧不动。
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,5000,2,0,L|300:100,1,200', '256,192,5310,1,0,0:0:0:0:'].join('\n')))
  const slider = ruleset.sliderStates[0]!
  assert.ok(slider.endTime > 5360 + 100, '夹具前提：滑条远比 5360 长')
  const frames = generateOsuAutoplayFrames(ruleset)
  assert.deepEqual(events(frames, 4900, 9000), [
    ['down', 'primary', 5000, 100, 100],
    ['actionUp', 'primary', 5310, 256, 192],
    ['down', 'secondary', 5310, 256, 192],
    ['up', undefined, slider.endTime + 50, 300, 100],
  ])
  const inWindow = events(frames, 5310.5, 5360, true)
  assert.deepEqual(inWindow, [], '(5310, 5360] 里一帧都没有')
  const around = events(frames, 5290, 5370, true).map((e) => [e[0], Math.round(e[2] * 100) / 100])
  assert.deepEqual(around, [['move', 5300], ['actionUp', 5310], ['down', 5310], ['move', 5366.67]])
  // 删窗口之外的跟随帧位置照旧：x = 100 + 200 × (t − 5000) / 持续时间。
  const t22 = 5000 + (22 * 1000) / 60
  const at22 = events(frames, t22 - 0.01, t22 + 0.01, true)[0]!
  assert.ok(Math.abs(at22[3] - (100 + (200 * (22 * 1000) / 60) / (slider.endTime - 5000))) < 1e-3, `k = 22 处 x = ${at22[3]}`)
})

test('166：圆圈紧跟在滑条之后 20 ms（落在滑条抬键帧的 50 ms 里）——换右键，滑条自己的 up 被盖住，只剩圆圈的 up', () => {
  // 滑条 (100,100) → (240,100)，5000 开始，持续 140 / 140 × 500 = 500 ms，结束 5500，抬键帧 5550。圆圈 (300,200) 在 5520。
  // 圆圈：上一帧是滑条的末帧（5500，左）；谱面时间差 5520 − 5550 < 0 → buttonIndex 0 → 想用左键，撞了 → 右键；
  // 删 (5520, 5570]：滑条的抬键帧 5550 被删；圆圈的抬键帧 5570 追加（就是输出里的 up）。
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,5000,2,0,L|240:100,1,140', '300,200,5520,1,0,0:0:0:0:'].join('\n')))
  assert.equal(ruleset.sliderStates[0]!.endTime, 5500, '夹具前提：滑条 5000 → 5500')
  assert.deepEqual(events(generateOsuAutoplayFrames(ruleset), 4900, 9000), [
    ['down', 'primary', 5000, 100, 100],
    ['actionUp', 'primary', 5520, 300, 200],
    ['down', 'secondary', 5520, 300, 200],
    ['up', undefined, 5570, 300, 200],
  ])
})

test('166：转盘里面的圆圈——转盘的帧在圆圈的窗口里被删，圆圈之后的转盘帧改成右键，只有一个 up', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['256,192,3000,12,0,4500,0:0:0:0:', '100,100,3600,1,0,0:0:0:0:'].join('\n')))
  const frames = generateOsuAutoplayFrames(ruleset)
  assert.deepEqual(
    events(frames, 2900, 5000).map((e) => [e[0], e[1], e[2]]),
    [
      ['down', 'primary', 3000],
      ['actionUp', 'primary', 3600],
      ['down', 'secondary', 3600],
      ['up', undefined, 4551],
    ],
  )
  assert.deepEqual(events(frames, 3600.5, 3650, true), [], '(3600, 3650] 里没有转盘帧')
  assert.ok(events(frames, 3651, 3700, true).length > 0, '窗口之后转盘帧照旧')
})

test('166：按键换手的间隔照官方量到「上一个物件的抬键帧（结束 + 50 ms）」——相隔 300 ms 的两个圆圈换手，相隔 320 ms 的不换', () => {
  // 1300 的圆圈：上一帧是 1050 的抬键帧，来得及等待吗？waitTime = 1300 − 500 = 800 < 1050，不等待；谱面时间差 250 < 266 → 换手；
  // 1320：差 270 ≥ 266 → 不换。（旧写法量到 up + 1 ms，299 / 319 都 ≥ 266，两种都不换。）
  for (const [second, expected] of [[1300, 'secondary'], [1320, 'primary']] as const) {
    const ruleset = new OsuRuleset()
    ruleset.loadBeatmap(osuBeatmap(['256,192,1000,1,0,0:0:0:0:', `256,192,${second},1,0,0:0:0:0:`].join('\n')))
    assert.deepEqual(downActions(generateOsuAutoplayFrames(ruleset)), [[1000, 'primary'], [second, expected]], `第二个在 ${second}`)
  }
})

test('166：重叠物件上的判定——圆圈在滑条里、圆圈紧跟滑条，都全连 rank X', () => {
  for (const lines of [
    ['100,100,5000,2,0,L|300:100,1,200', '256,192,5300,1,0,0:0:0:0:'],
    ['100,100,5000,2,0,L|240:100,1,140', '300,200,5520,1,0,0:0:0:0:'],
  ]) {
    const ruleset = new OsuRuleset()
    ruleset.loadBeatmap(osuBeatmap(lines.join('\n')))
    const frames = generateOsuAutoplayFrames(ruleset)
    new ReplayPlayer(frames, attachPlaybackPatch(ruleset).originalApplyInput).advanceTo(ruleset, 7000)
    const state = ruleset.getScoreState()
    assert.equal(state.judgedCount, state.totalCount, lines[0])
    assert.equal(state.rank, ScoreRank.X, lines[0])
  }
})

// 167：滑条的跟随帧与抬键帧照官方 `addHitObjectClickFrames`（`OsuAutoGenerator.cs:286-396`，pinned-b11b274d）。
//   - 跟随帧 `:371-376`：`for (j = GetFrameDelay(StartTime); j < Duration; j += GetFrameDelay(StartTime + j))`，帧时刻 `StartTime + j`（不取整），
//     位置 `StackedPositionAt(j / Duration)`；`GetFrameDelay(t)` = `1000/60 × 速率(t)`（`OsuAutoGeneratorBase.cs:80-81`）；最后一帧 `slider.EndTime`（`:379`）。
//   - 抬键帧 `:297-299`、`:394-395`：物件结束 + `KEY_UP_DELAY`（50 ms，`AutoGenerator.cs:17`），转盘再 + 1 ms（`endDelay`）；输入事件里的 `up` 就落在这一帧上。
// 夹具：滑条 (100,100) → (300,100)，5000 开始，持续 200 / (1.4 × 100) × 500 = 714.2857 ms；k 帧在 5000 + k × 1000/60，
// 1000/60 × 42 = 700 < 714.29 < 716.67 = 1000/60 × 43，所以 42 个跟随帧，再加 endTime 处的末帧。
test('167：滑条的跟随帧——每 1000/60 ms 一帧（42 帧）+ 末帧在 endTime，位置沿路径线性；up 在结束后 50 ms', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap('100,100,5000,2,0,L|300:100,1,200'))
  const slider = ruleset.sliderStates[0]!
  const duration = (200 / (1.4 * 100)) * 500
  assert.ok(Math.abs(slider.endTime - 5000 - duration) < 1e-6, `夹具前提：滑条持续 ${duration} ms，实际 ${slider.endTime - 5000}`)
  const evs = events(generateOsuAutoplayFrames(ruleset), 5000, 9000, true)
  assert.deepEqual(evs[0], ['down', 'primary', 5000, 100, 100])
  const follow = evs.slice(1, -1)
  assert.equal(follow.length, 43, '42 个跟随帧 + 1 个末帧')
  follow.forEach((e, i) => {
    const k = i + 1
    const j = i < 42 ? (k * 1000) / 60 : duration
    assert.equal(e[0], 'move')
    assert.ok(Math.abs(e[2] - (5000 + j)) < 1e-6, `第 ${k} 帧时刻 ${e[2]}，期望 ${5000 + j}`)
    assert.ok(Math.abs(e[3] - (100 + (200 * j) / duration)) < 1e-3 && e[4] === 100, `第 ${k} 帧位置 (${e[3]}, ${e[4]})，期望 x = ${100 + (200 * j) / duration}`)
  })
  const up = evs[evs.length - 1]!
  assert.equal(up[0], 'up')
  assert.ok(Math.abs(up[2] - (slider.endTime + 50)) < 1e-6 && Math.abs(up[3] - 300) < 1e-3 && up[4] === 100, `up 在 (${up[2]}, ${up[3]}, ${up[4]})，期望 ${slider.endTime + 50}、(300, 100)`)
})

test('167：DT（速率 1.5）下跟随帧间隔 25 ms（28 帧），up 仍是结束后 50 ms（KEY_UP_DELAY 不随速率）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap('100,100,5000,2,0,L|300:100,1,200'))
  const slider = ruleset.sliderStates[0]!
  const evs = events(generateOsuAutoplayFrames(ruleset, () => 1.5), 5000, 9000, true)
  const follow = evs.slice(1, -1)
  assert.equal(follow.length, 29, '28 个跟随帧（25 × 28 = 700 < 714.29 < 725）+ 末帧')
  follow.slice(0, 28).forEach((e, i) => assert.ok(Math.abs(e[2] - (5000 + (i + 1) * 25)) < 1e-6, `第 ${i + 1} 帧时刻 ${e[2]}`))
  assert.ok(Math.abs(evs[evs.length - 1]![2] - (slider.endTime + 50)) < 1e-6)
})

test('167：折返滑条的跟随帧位置按段折叠（官方 StackedPositionAt(j / Duration)）：第二段是回程', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap('100,100,5000,2,0,L|300:100,2,200'))
  const slider = ruleset.sliderStates[0]!
  const duration = 2 * (200 / (1.4 * 100)) * 500
  assert.ok(Math.abs(slider.endTime - 5000 - duration) < 1e-6)
  // k = 60 ⇒ j = 1000 ⇒ 进度 0.7 ⇒ 2 段里的 1.4 ⇒ 第二段 0.4 ⇒ 回程：路径进度 0.6 ⇒ x = 100 + 200 × 0.6 = 220。
  const all = events(generateOsuAutoplayFrames(ruleset), 5000, 9000, true)
  const f60 = all.find((e) => Math.abs(e[2] - 6000) < 1e-6)
  assert.ok(f60 && Math.abs(f60[3] - 220) < 1e-3, `6000 处 x = ${f60?.[3]}，期望 220`)
  const last = all.filter((e) => e[0] === 'move').pop()!
  assert.ok(Math.abs(last[2] - slider.endTime) < 1e-6 && Math.abs(last[3] - 100) < 1e-3, `末帧回到头 (${last[3]})`)
})

test('167：抬键帧——圆圈在结束后 50 ms，转盘在结束后 51 ms，位置是物件的末位置', () => {
  const circle = new OsuRuleset()
  circle.loadBeatmap(osuBeatmap('256,192,1000,1,0,0:0:0:0:'))
  assert.deepEqual(events(generateOsuAutoplayFrames(circle), 1000, 2000), [
    ['down', 'primary', 1000, 256, 192],
    ['up', undefined, 1050, 256, 192],
  ])
  const spinner = new OsuRuleset()
  spinner.loadBeatmap(osuBeatmap(`256,192,${SPIN_START},12,0,${SPIN_END},0:0:0:0:`))
  const ups = events(generateOsuAutoplayFrames(spinner), SPIN_START, SPIN_END + 200).filter((e) => e[0] === 'up')
  assert.equal(ups.length, 1)
  assert.equal(ups[0]![2], SPIN_END + 51)
})
