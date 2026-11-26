import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from '../../modes/catch/CatchRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { generateCatchAutoplayFrames } from './catch.ts'
import { ReplayPlayer } from '../player.ts'
import { attachPlaybackPatch } from '../patch.ts'
import { demoOsuText } from '../../testing/demoBeatmaps.ts'

function catchBeatmap(hitObjectsBlock: string) {
  return parseBeatmap(
    `osu file format v14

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

test('catch autoplay：三个宽松间距的独立果实（无需 hyperdash）全部接住，全连、rank=X', () => {
  const beatmap = catchBeatmap(
    ['100,200,1000,1,0,0:0:0:0:', '400,200,2500,1,0,0:0:0:0:', '50,200,4000,1,0,0:0:0:0:'].join('\n'),
  )
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateCatchAutoplayFrames(ruleset)
  assert.ok(frames.length > 0)
  for (let i = 1; i < frames.length; i++) {
    assert.ok(frames[i]!.timeMs >= frames[i - 1]!.timeMs, '帧必须按时间升序')
  }

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, 4500)

  const state = ruleset.getScoreState()
  assert.equal(ruleset.isComplete(), true)
  assert.equal(state.hasFailed, false)
  assert.equal(state.judgedCount, state.totalCount)
  assert.equal(state.highestCombo, 3, '三个果实全部接住，连击不中断')
  assert.equal(state.rank, ScoreRank.X)
  for (const o of ruleset.objectStates) assert.equal(o.result, HitResult.Great, `x=${o.x} 应该被接住`)
})

test('catch autoplay：含果汁流（droplet 链）的谱面全部接住，不掉连', () => {
  const beatmap = catchBeatmap(
    ['100,200,1000,1,0,0:0:0:0:', '100,200,3000,2,0,L|300:200,1,200', '50,200,5000,1,0,0:0:0:0:'].join('\n'),
  )
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.ok(ruleset.objectStates.some((o) => o.kind === 'droplet' || o.kind === 'tinyDroplet'), '本用例应该产生果汁流水滴，否则没测到本文件要覆盖的场景')

  const frames = generateCatchAutoplayFrames(ruleset)
  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, 5500)

  const state = ruleset.getScoreState()
  assert.equal(ruleset.isComplete(), true)
  assert.equal(state.judgedCount, state.totalCount)
  const misses = ruleset.objectStates.filter((o) => o.result !== o.maxResult)
  assert.deepEqual(
    misses.map((o) => ({ kind: o.kind, time: o.time, x: o.x })),
    [],
    '不应该有任何物件落在非最高档（含 tiny droplet）',
  )
})

// ---- 249：超级冲刺（官方 `CatchAutoGenerator`：帧带接盘的绝对位置） ----

function loadDemoCatch() {
  return parseBeatmap(demoOsuText('catch'), { onWarning: () => {} })
}

function runAutoplay(beatmap: ReturnType<typeof catchBeatmap>, endMs: number) {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateCatchAutoplayFrames(ruleset)
  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  // 按 60 Hz 的显示帧推进（`Gameplay.svelte` 主循环的节奏），不是只在帧时刻推进。
  for (let t = 0; t <= endMs; t += 1000 / 60) player.advanceTo(ruleset, t)
  player.advanceTo(ruleset, endMs)
  return { ruleset, frames }
}

function assertAllCaught(ruleset: CatchRuleset, label: string) {
  const state = ruleset.getScoreState()
  assert.equal(state.hasFailed, false, `${label}：不应失败`)
  assert.equal(ruleset.isComplete(), true, `${label}：应当打完`)
  const misses = ruleset.objectStates.filter((o) => o.result !== o.maxResult)
  assert.deepEqual(
    misses.slice(0, 5).map((o) => ({ kind: o.kind, time: o.time, x: o.x })),
    [],
    `${label}：不应有任何物件落在非最高档（共 ${misses.length} 个）`,
  )
  assert.equal(state.rank, ScoreRank.X, `${label}：rank X`)
}

test('249 演示谱面：autoplay 全接、不失败（16 429 ms 的超级冲刺之后也接得住）', () => {
  const beatmap = loadDemoCatch()
  const probe = new CatchRuleset()
  probe.loadBeatmap(beatmap)
  assert.ok(probe.objectStates.some((o) => o.hyperDashTarget), '演示谱面应当含超级冲刺，否则没测到本票要覆盖的场景')
  const last = probe.objectStates[probe.objectStates.length - 1]!
  const { ruleset } = runAutoplay(beatmap, last.time + 2000)
  assertAllCaught(ruleset, '演示谱面')
})

test('249 合成谱面：左右两端来回的超级冲刺链（间距远超冲刺速度）全接、不失败', () => {
  // 每组三个果实：x=20 @ t，x=490 @ t+150（470 px / 150 ms = 3.1 px/ms，远超 BASE_DASH_SPEED = 1 px/ms，靠超级冲刺接得住），
  // 再回到 x=300 @ t+700。超级冲刺把接盘精确收在 490，而「匀速冲刺」的推算只走了 150 px，两边位置对不上，
  // 后面的果实就全偏了；官方 `CatchAutoGenerator.cs:61-68` 的帧带绝对位置，不受这个影响。
  const lines: string[] = []
  for (let i = 0; i < 5; i++) {
    const t = 2000 + i * 1500
    lines.push(`20,200,${t},1,0,0:0:0:0:`, `490,200,${t + 150},1,0,0:0:0:0:`, `300,200,${t + 700},1,0,0:0:0:0:`)
  }
  const beatmap = catchBeatmap(lines.join('\n'))
  const probe = new CatchRuleset()
  probe.loadBeatmap(beatmap)
  assert.ok(probe.objectStates.some((o) => o.hyperDashTarget), '合成谱面应当产生超级冲刺')
  const { ruleset } = runAutoplay(beatmap, 11000)
  assertAllCaught(ruleset, '合成谱面')
})
