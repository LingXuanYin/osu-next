// 181：滑条的跟踪与尾宽限按 1 ms 网格采样，判定结果不随 advance() 的调用步长（渲染帧率）变。
//
// 官方每次更新都重算 Tracking（`SliderInputManager.Update` → `updateTracking(IsMouseInFollowArea(Tracking))`，
// pinned-b11b274d `osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs:72-76`），同一次更新里 tick / 尾读这个
// Tracking 判（`:142-177`）。更新频率默认是刷新率的 4 倍、上限 1000 Hz（osu-framework pinned-framework-2026.629.0
// `osu.Framework/Platform/GameHost.cs:1314-1325,1338-1378`，默认 `FrameSync.Limit2x`，`FrameworkConfigManager.cs:42`）；
// 回放下还停在每一个回放帧上（`FrameStabilityContainer.cs:216-247`，`FramedReplayInputHandler.cs:139-171`）。
// 本仓一帧（~16.7 ms）只看一次，尾的宽限窗 (End − 36, End] 与跟踪的迟滞只在帧时刻采样，结果随帧步长变。
//
// seam：`ReplayPlayer.advanceTo` + `OsuRuleset.getScoreState()`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { attachPlaybackPatch } from '../../replay/patch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { generateOsuAutoplayFrames } from '../../replay/autoplay/osu.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'

function frame(action: OsuInputEvent): ReplayFrame {
  return { timeMs: action.timeMs, action }
}

function readout(r: OsuRuleset): string {
  const s = r.getScoreState()
  return `${s.totalScore} hc=${s.highestCombo} c=${s.combo} ${JSON.stringify([...s.scoreResultCounts].sort((a, b) => a[0] - b[0]))} hp=${s.health.toFixed(6)}`
}

function playStepped(text: string, frames: readonly ReplayFrame[] | null, stepMs: number, endMs: number): string {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }), { mods: [] })
  const player = new ReplayPlayer(frames ?? generateOsuAutoplayFrames(ruleset), attachPlaybackPatch(ruleset).originalApplyInput)
  for (let t = 0; t <= endMs; t += stepMs) player.advanceTo(ruleset, t)
  return readout(ruleset)
}

// 情形 1（尾宽限窗只在帧时刻采样）：滑条 1000–1220（无 tick），尾的宽限窗从 1184 起。头在 1000 点中后光标立刻离开，
// 一直按着键；回放帧 1159 → 1160 → 1260 之间光标竖直扫过 1210 时刻的球（插值，12.8 px/ms），只在约 1207.5–1212.5 落在 1× 半径内。
// 官方每次更新（≤ 4.2 ms）都看，在这段里判尾 hit；16 ms 帧（1200、1216）都落在这段之外，尾到 1232 才以 End 时刻判 miss。
const TAIL_MAP = `osu file format v14

[General]
Mode: 0
StackLeniency: 0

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
100,200,1000,2,0,L|161.6:200,1,61.6
`
const TAIL_FRAMES = [
  frame({ kind: 'down', x: 100, y: 200, timeMs: 1000 }), // 点中头
  frame({ kind: 'move', x: 100, y: 380, timeMs: 1010 }), // 离开球
  frame({ kind: 'move', x: 300, y: 380, timeMs: 1159 }),
  frame({ kind: 'move', x: 159, y: -440, timeMs: 1160 }),
  frame({ kind: 'move', x: 159, y: 840, timeMs: 1260 }), // 1210 前后扫过球心
  frame({ kind: 'up', x: 159, y: 840, timeMs: 1400 }),
]

test('181 情形 1：光标只在两帧之间扫过尾宽限窗里的球，16 ms 步进与 1 ms 步进一样判尾 hit', () => {
  const fine = playStepped(TAIL_MAP, TAIL_FRAMES, 1, 2000)
  assert.match(fine, / c=2 /, '前提：1 ms 步进头与尾都 hit，连击 2')
  assert.equal(playStepped(TAIL_MAP, TAIL_FRAMES, 16, 2000), fine)
})

// 情形 2：176 的步长对拍（`close-2026-11-14/c-order/176/stepfuzz.tmp.mts.txt`，166/167/172 的 overlap 生成器、种子 3、autoplay），
// 176 之后 16 ms 与 1 ms 仍不同的 15 张（`176/stepfuzz-after-overlap.txt` 的 DIFF 行）。生成器原样照搬，只跑这 15 张。
const OVERLAP_DIFF_AFTER_176 = [33, 69, 74, 82, 84, 88, 89, 99, 142, 148, 166, 192, 204, 251, 266]

function overlapMaps(count: number): string[] {
  let seed = 3
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const ri = (a: number, b: number): number => Math.floor(a + rnd() * (b - a + 1))
  const makeMap = (n: number, dense: boolean, od: number, cs: number): string => {
    const lines: string[] = []
    let t = 2000
    for (let i = 0; i < n; i++) {
      const x = ri(40, 470)
      const y = ri(40, 340)
      const r = rnd()
      if (r < 0.45) lines.push(`${x},${y},${t},1,0,0:0:0:0:`)
      else if (r < 0.9) {
        const len = ri(60, 300)
        const dir = rnd() < 0.5 ? -1 : 1
        const ex = Math.min(500, Math.max(10, x + dir * len))
        const rep = ri(1, 3)
        lines.push(`${x},${y},${t},2,0,L|${ex}:${y},${rep},${Math.abs(ex - x)}`)
      } else {
        const dur = ri(800, 2000)
        lines.push(`${x},${y},${t},12,0,${t + dur},0:0:0:0:`)
      }
      t += dense ? ri(5, 400) : ri(150, 900)
    }
    return `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:${cs}
OverallDifficulty:${od}
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
  }
  const maps: string[] = []
  for (let k = 0; k < count; k++) {
    const dense = k % 2 === 0
    const od = ri(3, 10)
    const cs = ri(3, 6)
    maps.push(makeMap(ri(2, 25), dense, od, cs))
  }
  return maps
}

test('181 情形 2：176 步长对拍 overlap 组里仍随步长变的 15 张谱面，autoplay 16 ms 与 1 ms 步进读数相同', () => {
  const maps = overlapMaps(300)
  const differing: number[] = []
  for (const k of OVERLAP_DIFF_AFTER_176) {
    if (playStepped(maps[k]!, null, 16, 30000) !== playStepped(maps[k]!, null, 1, 30000)) differing.push(k)
  }
  assert.deepEqual(differing, [])
})
