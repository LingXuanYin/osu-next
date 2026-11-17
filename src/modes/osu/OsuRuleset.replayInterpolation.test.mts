// 172：回放 / autoplay 的光标在相邻两帧之间线性插值，照官方 `OsuFramedReplayInputHandler.CollectReplayInputs`
// （pinned-b11b274d `osu.Game.Rulesets.Osu/Replays/OsuFramedReplayInputHandler.cs:24`）：
//
//     var position = Interpolation.ValueAt(CurrentTime, StartFrame.Position, EndFrame.Position, StartFrame.Time, EndFrame.Time);
//
// `StartFrame` 是不晚于当前时刻的最后一帧，`EndFrame` 是它的下一帧（`FramedReplayInputHandler.cs:49-74`）。
// `Interpolation.ValueAt(Vector2)`（pinned-framework-2026.629.0 `osu.Framework/Utils/Interpolation.cs:351-361`）：
// 时长为 0 或当前偏移为 0 时取起点，否则 `val1 + t * (val2 - val1)`，`t = (time - startTime) / (endTime - startTime)`。
//
// seam：`ReplayPlayer.advanceTo`（回放 / autoplay 喂入的唯一入口）+ `OsuRuleset` 的公开读数
// （`cursorPositionAt`，FL 与光标层读它；`getScoreState().scoreResultCounts`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { attachPlaybackPatch } from '../../replay/patch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'

function beatmapWith(objectsOsu: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,100,1,0

[HitObjects]
${objectsOsu}
`,
    { onWarning: () => {} },
  )
}

function frame(action: OsuInputEvent): ReplayFrame {
  return { timeMs: action.timeMs, action }
}

function play(objectsOsu: string, frames: ReplayFrame[]): { ruleset: OsuRuleset; player: ReplayPlayer } {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(objectsOsu))
  const patch = attachPlaybackPatch(ruleset)
  return { ruleset, player: new ReplayPlayer(frames, patch.originalApplyInput) }
}

test('172 两帧之间（间隔 16.7 ms、位移 100 px）光标读数是官方 Interpolation.ValueAt 的线性插值，不是停在上一帧', () => {
  // 圆圈放在远处、时刻很晚，只为让谱面非空；这里不判任何东西。
  const { ruleset, player } = play('500,380,5000,1,0,0:0:0:0:', [
    frame({ kind: 'move', x: 100, y: 100, timeMs: 1000 }),
    frame({ kind: 'move', x: 200, y: 150, timeMs: 1016.7 }),
  ])
  player.advanceTo(ruleset, 1008)
  // 手算：t = (1008 − 1000) / 16.7 = 0.479041916…；x = 100 + 100t = 147.9041916…，y = 100 + 50t = 123.9520958…
  const pos = ruleset.cursorPositionAt(1008)
  assert.ok(pos)
  assert.ok(Math.abs(pos.x - 147.9041916) < 1e-6, `x=${pos.x}`)
  assert.ok(Math.abs(pos.y - 123.9520958) < 1e-6, `y=${pos.y}`)
  // 正好落在下一帧的时刻（帧还没施加，`advance` 先于 `applyInput`）：读数就是下一帧的位置（t = 1）。
  player.advanceTo(ruleset, 1016.7)
  assert.deepEqual(ruleset.cursorPositionAt(1016.7), { x: 200, y: 150 })
})

test('172 第一帧之前：光标读数是第一帧的位置（官方 currentFrameIndex == -1 时 StartFrame 与 EndFrame 都是第一帧）', () => {
  const { ruleset, player } = play('500,380,5000,1,0,0:0:0:0:', [
    frame({ kind: 'move', x: 256, y: 500, timeMs: 400 }),
    frame({ kind: 'move', x: 300, y: 300, timeMs: 600 }),
  ])
  player.advanceTo(ruleset, 100)
  assert.deepEqual(ruleset.cursorPositionAt(100), { x: 256, y: 500 })
})

test('172 倒放 seek 之后：插值的两端是 seek 落点两侧的帧，不是 seek 之前的「下一帧」', () => {
  const { ruleset, player } = play('500,380,5000,1,0,0:0:0:0:', [
    frame({ kind: 'move', x: 100, y: 100, timeMs: 1000 }),
    frame({ kind: 'move', x: 200, y: 100, timeMs: 1100 }),
    frame({ kind: 'move', x: 300, y: 300, timeMs: 1200 }),
  ])
  player.advanceTo(ruleset, 1150)
  ruleset.seekTo(1050)
  player.seekTo(1050)
  // seek 之后、下一次 advanceTo 之前（光标层可能在这一刻读）：只剩 1000 的采样，不朝 seek 之前的下一帧（1200 的那帧）插值。
  assert.deepEqual(ruleset.cursorPositionAt(1050), { x: 100, y: 100 })
  player.advanceTo(ruleset, 1050)
  // ValueAt(1050, (100,100), (200,100), 1000, 1100) = (150,100)
  assert.deepEqual(ruleset.cursorPositionAt(1050), { x: 150, y: 100 })
})

test('172 滑条 tick 落在两帧之间：跟随判定按插值后的光标位置算（停在上一帧时光标离球 140 px，判 miss）', () => {
  // 水平滑条：头 (100,192)，1000 ms 开始，长 280 px；速度 1.4 × 100 / 500 = 0.28 px/ms，结束 2000 ms。
  // tick 在 1500 ms（一拍一个，140 px 处），球在 (240,192)；CS5 半径 32，跟随区 76.8。
  // 回放只有三帧：1000 ms 在头上按下，1600 ms 在球上（268,192），2000 ms 在尾上（380,192），2050 松开。
  // 官方：tick 时刻光标 = ValueAt(1500, (100,192), (268,192), 1000, 1600) = (240,192)，正在球上 ⇒ LargeTickHit。
  // 若停在上一帧：光标 (100,192)，离球 140 px > 76.8 ⇒ LargeTickMiss。
  const { ruleset, player } = play('100,192,1000,2,0,L|380:192,1,280', [
    frame({ kind: 'down', x: 100, y: 192, timeMs: 1000, action: 'primary' }),
    frame({ kind: 'move', x: 268, y: 192, timeMs: 1600 }),
    frame({ kind: 'move', x: 380, y: 192, timeMs: 2000 }),
    frame({ kind: 'up', x: 380, y: 192, timeMs: 2050 }),
  ])
  player.advanceTo(ruleset, 3000)
  const counts = ruleset.getScoreState().scoreResultCounts
  assert.equal(counts.get(HitResult.LargeTickHit) ?? 0, 1, 'tick 命中')
  assert.equal(counts.get(HitResult.LargeTickMiss) ?? 0, 0, 'tick 没有 miss')
  assert.equal(counts.get(HitResult.SliderTailHit) ?? 0, 1, '尾命中')
})
