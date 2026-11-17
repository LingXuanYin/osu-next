// 176：一次 advance() 里多个被动判定的入账顺序照官方。
//
// 官方（pinned-b11b274d）的判定都在 `DrawableHitObject.UpdateAfterChildren` → `UpdateResult(false)` → `CheckForResult` 里
// 当场 `ApplyResult`（`DrawableHitObject.cs:662-667,721-746,753-765`），同一次更新里的先后就是 drawable 树的更新顺序：
// - `HitObjectContainer.Compare`（`HitObjectContainer.cs:179-187`）把开始时刻晚的排在前面，`CompositeDrawable.UpdateSubTree`
//   （osu-framework `CompositeDrawable.cs:907-945`）按子项顺序逐个更新，所以开始时刻晚的物件先判；
// - `DrawableSlider` 的子项顺序是 tick 容器、折返容器、尾容器、头容器（`DrawableSlider.cs:100-121`），滑条自己的判定在子项之后；
// - tick / 折返 / 尾要等头判完（`SliderInputManager.cs:171-172`），头又在它们之后更新，所以头被动 miss 的那一次更新里它们不判，下一次更新才判。
// 官方的一次更新远短于本仓的一帧（默认 Limit2x：更新频率 4 × 刷新率，`GameHost.cs:1338-1352`，`FrameworkConfigManager.cs:42`；
// 回放还停在每一个回放帧上，`FrameStabilityContainer.cs:216-247`），本仓一帧里的若干被动判定在官方分属先后几次更新。
// 所以一帧之内按「判定实际发生的时刻」排，时刻相同（官方同一次更新）再照上面的树序。
//
// seam：`ReplayPlayer.advanceTo` + `OsuRuleset` 的公开读数（`getScoreState()` 的 combo）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { attachPlaybackPatch } from '../../replay/patch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'

function beatmapWith(objectsOsu: string, od = 5, tickRate = 1, sliderMultiplier = 1.4): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:${od}
ApproachRate:5
SliderMultiplier:${sliderMultiplier}
SliderTickRate:${tickRate}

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

/** 按固定步长推进回放，在 `watchMs` 那一步之后记下 combo；返回该 combo 与终局总分。 */
function playStepped(
  beatmap: ReturnType<typeof parseBeatmap>,
  frames: ReplayFrame[],
  stepMs: number,
  watchMs: number,
  endMs: number,
): { comboAfterWatch: number; totalScore: number } {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const player = new ReplayPlayer(frames, attachPlaybackPatch(ruleset).originalApplyInput)
  let comboAfterWatch = Number.NaN
  for (let t = 0; t <= endMs; t += stepMs) {
    player.advanceTo(ruleset, t)
    if (t === watchMs) comboAfterWatch = ruleset.getScoreState().combo
  }
  const totalScore = ruleset.getScoreState().totalScore
  return { comboAfterWatch, totalScore }
}

// 情形 1（票面现象，overlap 组 14 号谱面同形）：滑条 A 的 tick 在 1500 miss；滑条 B 的尾 1520（宽限窗从 1484 起），
// 光标在 1500.8 才进入 B 的球（回放帧 1488 → 1504 之间插值）。官方 1500 那次更新判 A 的 tick，B 的尾到光标进圈那次更新才判：
// 先 miss 后 hit，帧末 combo 1。旧实现按尾的规范时刻 1484 排在 tick 之前：先 hit 后 miss，combo 0；1 ms 步进则是 1。
const CASE1 = [
  '50,100,1000,2,0,L|330:100,1,280', // A：1000–2000，tick 1500 在 (190,100)
  '300,300,1300,2,0,L|361.6:300,1,61.6', // B：1300–1520，无 tick；头没人点，1450 之后被动 miss
].join('\n')
const CASE1_FRAMES = [
  frame({ kind: 'down', x: 50, y: 100, timeMs: 1000 }), // 点中 A 的头
  frame({ kind: 'move', x: 357, y: 460, timeMs: 1100 }), // 离开 A，停在 B 下方 160 px
  frame({ kind: 'move', x: 357, y: 460, timeMs: 1488 }),
  frame({ kind: 'move', x: 357, y: 300, timeMs: 1504 }), // 插值在 1500.8 进入 B 的球（半径 32）
  frame({ kind: 'move', x: 361.6, y: 300, timeMs: 1520 }),
  frame({ kind: 'up', x: 361.6, y: 300, timeMs: 2100 }),
]

test('176 情形 1：一帧里「A 的 tick 1500 miss」与「B 的尾在光标 1500.8 进圈时 hit」，先 miss 后 hit（帧末 combo 1），与 1 ms 步进相同', () => {
  const fine = playStepped(beatmapWith(CASE1), CASE1_FRAMES, 1, 1504, 3000)
  assert.equal(fine.comboAfterWatch, 1, '前提：1 ms 步进先判 tick')
  const coarse = playStepped(beatmapWith(CASE1), CASE1_FRAMES, 16, 1504, 3000)
  assert.equal(coarse.comboAfterWatch, 1, '16 ms 步进')
  assert.equal(coarse.totalScore, fine.totalScore)
})

// 情形 2（同一时刻、两个物件，官方同一次更新）：A（开始 1000）与 B（开始 1500）各有一个 tick 恰好落在 2000
// （SliderMultiplier 2：球速 0.4 px/ms，tick 间距 200 px，两个 tick 的时刻都精确等于 2000）。
// 光标跟着 B 的球，A 的 tick miss、B 的 tick hit。官方开始时刻晚的 B 先判：先 hit 后 miss，帧末 combo 0。
// 旧实现按物件下标升序（A 先）：先 miss 后 hit，combo 1。
const CASE2 = [
  '50,100,1000,2,0,L|470:100,1,420', // A：1000–2050，tick 1500、2000；头没人点
  '250,300,1500,2,0,L|500:300,1,250', // B：1500–2125，tick 2000 在 (450,300)
].join('\n')
const CASE2_FRAMES = [
  frame({ kind: 'down', x: 250, y: 300, timeMs: 1500 }), // 点中 B 的头，之后沿 B 的球匀速移动
  frame({ kind: 'move', x: 500, y: 300, timeMs: 2125 }),
  frame({ kind: 'up', x: 500, y: 300, timeMs: 2300 }),
]

test('176 情形 2：同一时刻 A 的 tick miss 与 B 的 tick hit，开始时刻晚的 B 先入账（帧末 combo 0）', () => {
  for (const step of [16, 1]) {
    const r = playStepped(beatmapWith(CASE2, 5, 1, 2), CASE2_FRAMES, step, 2000, 3000)
    assert.equal(r.comboAfterWatch, 0, `步长 ${step} ms`)
  }
})

// 情形 3（头卡住 tick）：OD 0（meh 窗 200 ms），tick 每 125 ms（SliderTickRate 4）。滑条 1000 开始，头没人点，1200 之后被动 miss；
// 玩家一直按着键、光标在球上，tick 1125 被头卡住。官方头 miss 那次更新里 tick 不判（tick 容器先于头更新，头还没判），下一次更新 hit：
// 先 miss 后 hit，帧末 combo 1。旧实现按 tick 的规范时刻 1125 排在头的 1200 之前：先 hit 后 miss，combo 0。
const CASE3 = '100,200,1000,2,0,L|380:200,1,280' // 1000–2000，球速 0.28 px/ms
const CASE3_FRAMES = [
  frame({ kind: 'down', x: 100, y: 380, timeMs: 900 }), // 远离头按下（不点中头）
  frame({ kind: 'move', x: 100, y: 200, timeMs: 1000 }),
  frame({ kind: 'move', x: 380, y: 200, timeMs: 2000 }),
  frame({ kind: 'up', x: 380, y: 200, timeMs: 2100 }),
]

test('176 情形 3：头被动 miss 的那一帧里被它卡住的 tick 排在头之后（帧末 combo 1）', () => {
  for (const [step, watch] of [
    [16, 1216],
    [1, 1201],
  ] as const) {
    const r = playStepped(beatmapWith(CASE3, 0, 4), CASE3_FRAMES, step, watch, 3000)
    assert.equal(r.comboAfterWatch, 1, `步长 ${step} ms`)
  }
})
