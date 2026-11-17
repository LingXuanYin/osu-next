// 180：被动判定时刻的两处细节，照官方（pinned-b11b274d）。
//
// 1. 被头卡住的 tick 读哪一刻的跟踪：tick / 折返要等头判完（`SliderInputManager.cs:171-172`），放行那次更新里读的是这次更新算出的
//    Tracking（`SliderInputManager.Update` → `updateTracking`，`:72-76`；`TryJudgeNestedObject` 的 `if (Tracking)`，`:174-177`），
//    不是 tick 自己时刻的跟踪。
// 2. 转盘转满一圈的 tick / bonus：官方在转动所在那次更新的 `DrawableSpinner.UpdateAfterChildren` → `updateBonusScore` 当场入账
//    （`DrawableSpinner.cs:318-361`），与同一段时间里别的被动判定按发生先后入账。本仓原来在 advance 里立即入账，排在本帧全部被动判定之前。
//
// seam：`ReplayPlayer.advanceTo` / `applyInput` + `advance`，读 `getScoreState()`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { attachPlaybackPatch } from '../../replay/patch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'

function mapText(objects: string, od: number, tickRate = 1, hpDrain = 5): string {
  return `osu file format v14

[General]
Mode: 0
StackLeniency: 0

[Difficulty]
HPDrainRate:${hpDrain}
CircleSize:5
OverallDifficulty:${od}
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:${tickRate}

[TimingPoints]
0,500,4,2,0,100,1,0

[HitObjects]
${objects}
`
}

function frame(action: OsuInputEvent): ReplayFrame {
  return { timeMs: action.timeMs, action }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 1. 被头卡住的 tick
// ---------------------------------------------------------------------------------------------------------------------------------

// OD 0（meh 窗 200 ms）：滑条 1000–2000，tick 每 125 ms（SliderTickRate 4）。没人点头，头在 1200 之后被动 miss。
// 一直按着键；光标 1000–1150 跟着球（tick 1125 时在跟踪），1160 起离开球。官方 tick 1125 等头放行，放行那次更新（> 1200）
// 光标早已离开 ⇒ miss；全局连击从未超过 0。原实现读 tick 1125 自己时刻的跟踪 ⇒ hit，最高连击 1。
const HEAD_GATE_MAP = mapText('100,200,1000,2,0,L|380:200,1,280', 0, 4)
const HEAD_GATE_FRAMES = [
  frame({ kind: 'down', x: 100, y: 380, timeMs: 900 }), // 远离头按下（不点中头）
  frame({ kind: 'move', x: 100, y: 200, timeMs: 1000 }),
  frame({ kind: 'move', x: 142, y: 200, timeMs: 1150 }), // 跟着球（0.28 px/ms）
  frame({ kind: 'move', x: 142, y: 380, timeMs: 1160 }), // 离开
  frame({ kind: 'up', x: 142, y: 380, timeMs: 2100 }),
]

function playReplay(text: string, frames: readonly ReplayFrame[], stepMs: number, endMs: number, mods: string[] = []): OsuRuleset {
  const r = new OsuRuleset()
  r.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }), { mods })
  const p = new ReplayPlayer(frames, attachPlaybackPatch(r).originalApplyInput)
  for (let t = 0; t <= endMs; t += stepMs) p.advanceTo(r, t)
  return r
}

test('180 第 1 项：被头卡住的 tick 在放行时读当时的跟踪——放行时光标已离开，tick miss（最高连击 0）', () => {
  for (const step of [16, 1]) {
    const s = playReplay(HEAD_GATE_MAP, HEAD_GATE_FRAMES, step, 3000).getScoreState()
    assert.equal(s.highestCombo, 0, `步长 ${step} ms`)
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 2. 转盘转满一圈的 tick / bonus 与同一帧里的被动判定
// ---------------------------------------------------------------------------------------------------------------------------------

// 不掉血（HPDrainRate 0），HP 一直是 1。转满一圈的 tick 加 HP、圆圈被动 miss 扣 HP。官方按发生先后：
// 先 miss 后转满 ⇒ 1 − miss + tick；先转满后 miss ⇒ tick 被 HP 上限 1 吃掉，结果 1 − miss。同一帧（16 ms）里两者都发生时，
// 读数应与 1 ms 步进（两者分属不同帧，先后自然正确）相同。
const OD = 5
const MEH_MS = 150 // OsuHitWindows meh：OD 5 ⇒ 150 ms（`OsuHitWindows.cs` 的 (200, 150, 100)）

function frameOf(x: number): number {
  return Math.ceil(x / 16) * 16
}

test('180 第 2 项（SO）：转盘自己转满一圈与同一帧里更早的圆圈被动 miss，按发生先后入账（16 ms 与 1 ms 步进 HP 相同）', () => {
  const SPINNER = '256,192,1000,12,0,4000,0:0:0:0:'
  // 先用 1 ms 步进找出各整圈的完成时刻（SO 的转速只由时间决定，与圆圈无关），挑一个让 16 ms 帧能同时装下 miss（完成前 2 ms）与完成的。
  const probe = new OsuRuleset()
  probe.loadBeatmap(parseBeatmap(mapText(SPINNER, OD, 1, 0), { onWarning: () => {} }), { mods: ['SO'] })
  for (let t = 0; t <= 4100; t++) probe.advance(t)
  const spinTimes = probe.spinnerStates[0]!.fullSpinTimesMs
  const x = spinTimes.find((t) => t > 1300 && frameOf(t) - 16 < t - 2)
  assert.ok(x !== undefined, `前提：有可用的整圈时刻（${spinTimes.join(',')}）`)
  const circle = `50,50,${x - 2 - MEH_MS},1,0,0:0:0:0:`
  const text = mapText(`${circle}\n${SPINNER}`, OD, 1, 0)
  // 读的是这一帧刚结束时的 HP（之后的整圈还会把 HP 加回上限）。
  const run = (step: number): number => playReplay(text, [], step, frameOf(x), ['SO']).getScoreState().health
  const fine = run(1)
  assert.ok(fine < 1, '前提：圆圈 miss 扣了 HP')
  assert.equal(run(16).toFixed(9), fine.toFixed(9))
})

// 现场：光标绕转盘中心每 5 ms 转 4°（一圈 90 个采样），输入先于 advance 施加（现场游玩的顺序）。挑一个整圈完成的采样 S，
// 让圆圈的被动 miss 落在 S + 2，下一个采样 S + 5 与它们同在一个 16 ms 帧里。官方：转满在 S 那次更新入账（HP 仍是上限 1），
// miss 在之后 ⇒ 1 − miss。原实现：S + 5 那次输入前的扫除先判 miss，帧末才消费 S 的采样入账转满 ⇒ 1 − miss + tick。
test('180 第 2 项（现场输入）：转满一圈的采样早于同一帧里的圆圈被动 miss，先入账转满（16 ms 与 1 ms 步进 HP 相同）', () => {
  const SPINNER = '256,192,1000,12,0,4000,0:0:0:0:'
  const inputs: OsuInputEvent[] = []
  inputs.push({ kind: 'down', x: 256 + 60, y: 192, timeMs: 1000 })
  for (let t = 1005, i = 1; t < 3900; t += 5, i++) {
    const a = (i * 4 * Math.PI) / 180
    inputs.push({ kind: 'move', x: 256 + 60 * Math.cos(a), y: 192 + 60 * Math.sin(a), timeMs: t })
  }
  inputs.push({ kind: 'up', x: 256, y: 192, timeMs: 3950 })

  const live = (text: string, step: number, endMs: number): OsuRuleset => {
    const r = new OsuRuleset()
    r.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }), { mods: [] })
    let i = 0
    for (let t = 0; t <= endMs; t += step) {
      while (i < inputs.length && inputs[i]!.timeMs <= t) r.applyInput(inputs[i++]!)
      r.advance(t)
    }
    return r
  }
  const spinTimes = live(mapText(SPINNER, OD, 1, 0), 1, 4200).spinnerStates[0]!.fullSpinTimesMs
  const s = spinTimes.find((t) => t > 1300 && frameOf(t) - 16 < t && t + 5 <= frameOf(t))
  assert.ok(s !== undefined, `前提：有可用的整圈采样（${spinTimes.join(',')}）`)
  const text = mapText(`50,50,${s + 2 - MEH_MS},1,0,0:0:0:0:\n${SPINNER}`, OD, 1, 0)
  // 读的是这一帧刚结束时的 HP（之后的整圈还会把 HP 加回上限）。
  const fine = live(text, 1, frameOf(s)).getScoreState().health
  assert.ok(fine < 1, '前提：圆圈 miss 扣了 HP')
  assert.equal(live(text, 16, frameOf(s)).getScoreState().health.toFixed(9), fine.toFixed(9))
})
