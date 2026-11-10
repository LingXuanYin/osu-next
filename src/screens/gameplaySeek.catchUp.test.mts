// 27-3d：seek 之后的追帧摊到每帧（官方 `FrameStabilityContainer`，`pinned-b11b274d`）。
//   - `nextFrameStableTimeMs`：`applyFrameStability`（`:243-262`）——离目标超过 `sixty_frame_time × 1.2f` 时一次至多走一个 `sixty_frame_time`。
//   - `catchUp`：`UpdateSubTree`（`:113-131`）——同一帧里反复走一步，直到追上或本帧已用掉 `max_catchup_milliseconds = 10`（`:34`）。
//     预算在每一步之后才查（do-while），所以一帧的占用至多是 10 ms 加最后一步的耗时。
//   - 摊开追与一次追完结果相同：四个模式的自动游玩回放，按步、按帧预算断开追到 T，与一次 `advanceTo(T)` 的成绩快照相同
//     （判定数、连击、分数、准确率、失败逐位相同；血量是逐步累加的浮点数，按 1e-12 比）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import type { ModeRuleset } from '../modes/types.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { TaikoRuleset } from '../modes/taiko/TaikoRuleset.ts'
import { CatchRuleset } from '../modes/catch/CatchRuleset.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import { generateAutoplayFrames } from '../replay/autoplay/index.ts'
import { ReplayPlayer } from '../replay/player.ts'
import { CATCHING_UP_THRESHOLD_MS, FRAME_STABLE_STEP_MS, MAX_CATCH_UP_MS, catchUp, nextFrameStableTimeMs } from './gameplaySeek.ts'

const STEP = 1000 / 60

test('常量照官方：每帧追帧预算 10 ms（:34），一步 1000/60 ms（:245），落后超过 200 ms 才算「追帧中」（:186）', () => {
  assert.equal(MAX_CATCH_UP_MS, 10)
  assert.equal(FRAME_STABLE_STEP_MS, STEP)
  assert.equal(CATCHING_UP_THRESHOLD_MS, 200)
})

test('nextFrameStableTimeMs：差距不超过 1000/60 × 1.2f 时直接到目标；超过时向目标走一步（两个方向）', () => {
  assert.equal(nextFrameStableTimeMs(1000, 1015), 1015)
  // 1000/60 × 1.2f = 20.0000008 ms（1.2f 是 float 字面量）：恰好 20 仍在阈值内。
  assert.equal(nextFrameStableTimeMs(1000, 1020), 1020)
  assert.equal(nextFrameStableTimeMs(1000, 1020.001), 1000 + STEP)
  assert.equal(nextFrameStableTimeMs(1000, 60_000), 1000 + STEP)
  assert.equal(nextFrameStableTimeMs(1000, 980), 980)
  assert.equal(nextFrameStableTimeMs(1000, 500), 1000 - STEP)
})

/** 假时钟：每走一步花 `costMs`。 */
function fakeWork(costMs: number): { advance: (t: number) => void; now: () => number; calls: number[] } {
  let t = 0
  const calls: number[] = []
  return {
    calls,
    advance: (to) => {
      calls.push(to)
      t += costMs
    },
    now: () => t,
  }
}

test('catchUp：落后很远时一帧走到预算用完为止——每步 3 ms，走 4 步（第 4 步后已过 10 ms），每步 1000/60', () => {
  const w = fakeWork(3)
  const r = catchUp(w.advance, 1000, 300_000, MAX_CATCH_UP_MS, w.now)
  assert.equal(r.steps, 4)
  assert.equal(r.elapsedMs, 12)
  assert.deepEqual(w.calls, [1000 + STEP, 1000 + 2 * STEP, 1000 + 3 * STEP, 1000 + 4 * STEP])
  assert.equal(r.reachedMs, 1000 + 4 * STEP)
})

test('catchUp：最后一步正好落在目标上，追上后不再走', () => {
  const w = fakeWork(0)
  const r = catchUp(w.advance, 1000, 1050, MAX_CATCH_UP_MS, w.now)
  assert.deepEqual(w.calls, [1000 + STEP, 1000 + 2 * STEP, 1050])
  assert.equal(r.reachedMs, 1050)
  assert.equal(r.steps, 3)
})

test('catchUp：已经追上（或在目标之后）时什么都不做', () => {
  const w = fakeWork(1)
  assert.deepEqual(catchUp(w.advance, 2000, 2000, MAX_CATCH_UP_MS, w.now), { reachedMs: 2000, steps: 0, elapsedMs: 0 })
  assert.deepEqual(catchUp(w.advance, 2000, 1500, MAX_CATCH_UP_MS, w.now), { reachedMs: 2000, steps: 0, elapsedMs: 0 })
  assert.deepEqual(w.calls, [])
})

test('catchUp：预算无限时一次追完（测试钩子 `__owRequestSeek` 用）', () => {
  const w = fakeWork(5)
  const r = catchUp(w.advance, 0, 10_000, Number.POSITIVE_INFINITY, w.now)
  assert.equal(r.reachedMs, 10_000)
  assert.equal(r.steps, Math.ceil(10_000 / STEP))
})

// ---- 摊开追与一次追完结果相同（真实 ruleset + 自动游玩回放）----

const HIT_OBJECTS: Record<RulesetId, string> = {
  osu: ['256,192,1000,1,0,0:0:0:0:', '100,100,2000,2,0,L|200:100,1,200,2|0,0:0|0:0,0:0:0:0:', '256,192,4000,12,0,6000,0:0:0:0:', '100,100,7000,1,0,0:0:0:0:'].join('\n'),
  taiko: ['256,192,1000,1,0,0:0:0:0:', '256,192,1500,1,4,0:0:0:0:', '256,192,2000,2,0,L|300:192,1,300,2|0,0:0|0:0,0:0:0:0:', '256,192,4000,12,0,5000,0:0:0:0:', '256,192,5500,1,2,0:0:0:0:'].join('\n'),
  catch: ['100,192,1000,1,0,0:0:0:0:', '200,192,2000,2,0,L|300:192,1,400,2|0,0:0|0:0,0:0:0:0:', '256,192,4000,12,0,6000,0:0:0:0:', '300,192,7000,1,0,0:0:0:0:'].join('\n'),
  mania: ['64,192,1000,1,0,0:0:0:0:', '192,192,1500,128,0,2000:0:0:0:0:', '320,192,3000,128,0,3600:0:0:0:0:', '448,192,4200,1,0,0:0:0:0:'].join('\n'),
}

function beatmapFor(mode: RulesetId): Beatmap {
  const text = `osu file format v14

[General]
Mode: ${{ osu: 0, taiko: 1, catch: 2, mania: 3 }[mode]}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${HIT_OBJECTS[mode]}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

function makeRuleset(mode: RulesetId): ModeRuleset {
  switch (mode) {
    case 'osu':
      return new OsuRuleset()
    case 'taiko':
      return new TaikoRuleset()
    case 'catch':
      return new CatchRuleset()
    case 'mania':
      return new ManiaRuleset()
  }
}

/** 一局观看：从 0 起，回放是自动游玩里每隔一个物件丢掉输入的版本（有命中也有被动 miss，血量有升有降）。 */
function watchRun(mode: RulesetId): { ruleset: ModeRuleset; player: ReplayPlayer } {
  const bm = beatmapFor(mode)
  const generator = makeRuleset(mode)
  generator.loadBeatmap(bm)
  const starts = bm.hitObjects.map((o) => o.time)
  const frames = (generateAutoplayFrames(mode, generator) as { timeMs: number; action: unknown }[]).filter((f) => {
    let index = -1
    for (let i = 0; i < starts.length && starts[i]! <= f.timeMs; i++) index = i
    return index % 2 === 0
  })
  const ruleset = makeRuleset(mode)
  ruleset.loadBeatmap(bm)
  return { ruleset, player: new ReplayPlayer(frames, (action) => ruleset.applyInput(action)) }
}

function snapshot(r: ModeRuleset): { judged: number; combo: number; score: number; health: number; accuracy: number; failed: boolean } {
  const s = r.getScoreState()
  return { judged: s.judgedCount, combo: s.combo, score: s.totalScore, health: s.health, accuracy: s.accuracy, failed: s.hasFailed }
}

/** 血量逐步累加掉血（每次 `advance` 一笔），步子切法不同，浮点加法的次序就不同：osu、catch 实测差 4e-15。其余字段逐位相同。 */
const HEALTH_FP_TOLERANCE = 1e-12

function assertSameOutcome(actual: ReturnType<typeof snapshot>, expected: ReturnType<typeof snapshot>): void {
  assert.ok(Math.abs(actual.health - expected.health) <= HEALTH_FP_TOLERANCE, `血量 ${actual.health} 对 ${expected.health}`)
  assert.deepEqual({ ...actual, health: 0 }, { ...expected, health: 0 })
}

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  test(`摊开追帧与一次追完相同（${mode}）：从 300 ms 前跳到 6500 ms，按帧预算断成多帧追，成绩快照与一次 advanceTo 相同`, () => {
    const once = watchRun(mode)
    once.player.advanceTo(once.ruleset, 300)
    once.player.advanceTo(once.ruleset, 6500)

    const spread = watchRun(mode)
    spread.player.advanceTo(spread.ruleset, 300)
    // 每步「花」1 ms、每帧预算 10 ms：一帧走 10 步，要很多帧才追完。
    const w = fakeWork(1)
    let at = 300
    let frames = 0
    while (at < 6500) {
      const r = catchUp(
        (t) => {
          w.advance(t)
          spread.player.advanceTo(spread.ruleset, t)
        },
        at,
        6500,
        MAX_CATCH_UP_MS,
        w.now,
      )
      assert.ok(r.steps > 0, '每帧至少走一步')
      at = r.reachedMs
      frames++
    }
    assert.ok(frames > 10, `断成了多帧（${frames}）`)
    assertSameOutcome(snapshot(spread.ruleset), snapshot(once.ruleset))
  })
}
