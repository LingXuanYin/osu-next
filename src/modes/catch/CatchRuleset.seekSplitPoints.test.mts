// 19i 段 C3（D404，修复轮 C1b 裁定 2）：重放分段点的确定性单测。
// `resyncCatcherPosition` 重放接盘位置时，tinyDroplet 与香蕉都是分段点：直播的 `advance()` 对每个到期物件先把接盘积分推进到它的
// 接盘时刻（`catchAtMs`），再判定（见 `CatchRuleset.advance()` 里按物件时刻分段的循环）。超级冲刺的越界吸附（官方
// `osu.Game.Rulesets.Catch/UI/Catcher.cs:360-364`）在每段的末尾检查，所以越界发生在哪一段、吸附与清除落在哪个时刻，取决于
// 这些分段点在不在。重放里少了其中一种，seek 之后的接盘位置与过渡起点就和直播不一致。
//
// seam 只取 `CatchRuleset` 的公开接口（loadBeatmap / advance / applyInput / seekTo / catcherX / catcherVisualDirection /
// isHyperDashing / hyperDashTransitionStartMs / hyperDashTransitionStartFraction）。期望值一律从直播读：同一份谱面、同一串帧与按键，
// 直播到 M 读一次快照；另一个实例直播过 M 之后 `seekTo(M)`，两份快照必须相等。不 import 被测函数的中间结果。
//
// 两条用例共用同一套按键与几何：
//   - 按键：0 起按住右移（256 → 506），500 松开，1000 起按住左移。1205 时接盘在 406 − 0.5 × 5 = 403.5。
//   - A 水果 x=446、t=1205：|446 − 403.5| = 42.5 ≤ 接盘判定半宽 `catchHalfWidth(5)` = 42.7（`geometry.ts:70`），接住；它的冲刺目标是 B 水果 x=67、t=1247（相距 379 px、42 ms，
//     只能超级冲刺）。两个水果都在直播帧 1250 里判定（帧间隔 50 ms），冲刺在 1250 的帧里开始。
//   - 冲刺向左，要越过 x=67 才收位。1250 时接盘在 104.6（还没越界）。下一帧 1300 之前，这一段里有一个分段点（tinyDroplet 或香蕉）
//     落在越界之后：直播在那个分段点收位（吸附到 67、清除冲刺），之后按普通速度 0.5 px/ms 继续向左走完这一段。
//     重放里没有这个分段点，就整段 1250 → 1300 按冲刺速度积分，到 1300 才收位，接盘停在 67，过渡起点也是 1300。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'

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

const FRAME_MS = 50
const KEYS: ReadonlyArray<{ timeMs: number; action: 'moveLeft' | 'moveRight'; pressed: boolean }> = [
  { timeMs: 0, action: 'moveRight', pressed: true },
  { timeMs: 500, action: 'moveRight', pressed: false },
  { timeMs: 1000, action: 'moveLeft', pressed: true },
]

/** 按 50 ms 的帧直播到 `untilMs`；每个按键在它的帧之后投递（与实况「applyInput 先于下一次 advance 生效」同序）。 */
function playLive(hitObjectsBlock: string, untilMs: number): CatchRuleset {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(hitObjectsBlock))
  for (let t = 0; t <= untilMs; t += FRAME_MS) {
    ruleset.advance(t)
    for (const key of KEYS) if (key.timeMs === t) ruleset.applyInput(key)
  }
  return ruleset
}

function snapshot(ruleset: CatchRuleset): {
  x: number
  direction: 1 | -1
  hyper: boolean
  start: number | null
  fraction: number
} {
  return {
    x: ruleset.catcherX,
    direction: ruleset.catcherVisualDirection,
    hyper: ruleset.isHyperDashing,
    start: ruleset.hyperDashTransitionStartMs,
    fraction: ruleset.hyperDashTransitionStartFraction,
  }
}

const SEEK_MS = 1300

test('D404 tinyDroplet 是重放的分段点：越界发生在 tinyDroplet 的接盘时刻之前，seekTo(1300) 与直播 1300 一致', () => {
  // 两条滑条。A 头 x=446、t=1205，B 头 x=67、t=1247；A 的 tinyDroplet 在 1205 + 62.5 = 1267.5（直播读数：obj tinyDroplet t=1267.5）。
  const block = ['446,192,1205,2,0,L|512:192,1,255', '67,192,1247,2,0,L|317:192,1,250'].join('\n')

  const live = playLive(block, SEEK_MS)
  const expected = snapshot(live)
  // 直播读数的自检（让用例不会在没有冲刺的谱面上空过）：冲刺在 tinyDroplet 的接盘时刻 1267.5 越界收位，
  // 此后向左按普通速度走 (1300 − 1267.5) × 0.5 = 16.25 px：67 − 16.25 = 50.75。
  assert.equal(expected.hyper, false, '直播 1300：冲刺已收位')
  assert.equal(expected.start, 1267.5, '直播 1300：过渡起点是 tinyDroplet 的接盘时刻（收位发生在它的分段点上）')
  assert.equal(expected.x, 50.75, '直播 1300：接盘位置 = 67 − 0.5 × 32.5')

  const seeked = playLive(block, SEEK_MS + 100)
  seeked.seekTo(SEEK_MS)
  assert.deepEqual(snapshot(seeked), expected, 'seekTo(1300) 应与直播 1300 一致')
})

test('D404 香蕉是重放的分段点：越界发生在香蕉的接盘时刻之前，seekTo(1300) 与直播 1300 一致', () => {
  // 与上一条同一套水果与按键，把 tinyDroplet 换成旋转器 1267 → 1585 的第一根香蕉（t=1267，直播读数：obj banana t=1267）。
  // 这里的收位发生在越界之后的第一个分段点，也就是香蕉的接盘时刻 1267；此时冲刺已经被越界收位清除，香蕉自己的清除是空操作，
  // 所以重放里少了香蕉这个分段点，差异只来自分段本身。
  const block = ['446,200,1205,1,0,0:0:0:0:', '67,200,1247,1,0,0:0:0:0:', '256,192,1267,12,0,1585,0:0:0:0:'].join('\n')

  const live = playLive(block, SEEK_MS)
  const expected = snapshot(live)
  assert.equal(expected.hyper, false, '直播 1300：冲刺已收位')
  assert.equal(expected.start, 1267, '直播 1300：过渡起点是香蕉的接盘时刻（收位发生在它的分段点上）')
  assert.equal(expected.x, 50.5, '直播 1300：接盘位置 = 67 − 0.5 × 33')

  const seeked = playLive(block, SEEK_MS + 100)
  seeked.seekTo(SEEK_MS)
  assert.deepEqual(snapshot(seeked), expected, 'seekTo(1300) 应与直播 1300 一致')
})
