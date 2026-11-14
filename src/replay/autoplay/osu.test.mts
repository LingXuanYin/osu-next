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
// `OsuAutoGenerator.cs:361-373` 每帧的角度增量是 `ApplyModsToTimeDelta(上一帧, 这一帧)`（`OsuAutoGeneratorBase.cs:58-66`：谱面时间差 ÷ 上一帧时刻的 mod 速率）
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
// 期望值全是手算的字面量：0.05 rad/ms × 8 ms = 0.4 rad 一步；3 秒转盘 = 150 rad = 150 × 180 / π = 8594.366926962348°（= 23.87 圈）。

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

/** 相邻两帧之间转过的角度（rad，已折回到 (−π, π]），位置是 `center + R·(sin a, cos a)`，所以 a = atan2(dx, dy)。 */
function stepAngles(center: { x: number; y: number }, pts: Array<{ x: number; y: number }>): number[] {
  const angle = (p: { x: number; y: number }) => Math.atan2(p.x - center.x, p.y - center.y)
  const out: number[] = []
  for (let i = 1; i < pts.length; i++) {
    let d = angle(pts[i]!) - angle(pts[i - 1]!)
    if (d > Math.PI) d -= 2 * Math.PI
    if (d <= -Math.PI) d += 2 * Math.PI
    out.push(d)
  }
  return out
}

test('67：autoplay 转盘每 8 ms 帧转 0.4 rad（0.05 rad/ms）；速率 r 下一步是 0.4 / r（官方 ApplyModsToTimeDelta，47v）', () => {
  for (const rate of [1, 0.75, 1.5]) {
    const { center, pts } = spinnerCursorFrames(() => rate)
    const steps = stepAngles(center, pts)
    assert.ok(steps.length > 300, '夹具有几百个 8 ms 帧')
    // 8 ms 的整步（3000 / 8 = 375 步，刚好到 endTime）；与最后一个 move 同刻的抬键帧位置不动、步长为 0，不算。
    const whole = steps.filter((s) => s > 0.01)
    assert.equal(whole.length, 375)
    const expected = 0.4 / rate
    // 单精度累加（官方 `angle += (float)t * radsPerMillisecond`），角度到 100 rad 量级时单精度的间距是 ~8e-6，所以一步的容差取 1e-4 rad。
    for (const s of whole) assert.ok(Math.abs(s - expected) < 1e-4, `速率 ${rate}：一步 ${s} rad，期望 ${expected}`)
    // 整段：375 步 × 0.4 / r 的墙钟步长，折回谱面时间就是 3000 ms × 0.05 rad/ms = 150 rad（再乘回 r 才是 ruleset 计入的量）。
    const total = whole.reduce((a, s) => a + s, 0) * rate
    assert.ok(Math.abs(total - 150) < 1e-2, `速率 ${rate}：累计 ${total} rad，期望 150 rad（= 8594.37°）`)
  }
})

test('67：整段 3 秒转盘，ruleset 计入的累计旋转落在 150 rad = 8594.37° 之内（不是 500 rpm 的 9000°）；HT / DT 下相同（47v）', () => {
  // ruleset 在转盘结束时刻那次 advance 里先判定、再吃同刻的最后一个 move（ReplayPlayer 先 advance 后施加这一帧的输入），所以实测比整段少最后一步（0.4 rad = 22.92°）。
  // 这里不钉这一步：上界是整段 150 rad，下界是整段减一步；500 rpm（3°/ms）计入的是 8976° 以上，两头都不沾。
  const full = 8594.366926962348
  const oneStep = (0.4 * 180) / Math.PI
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
