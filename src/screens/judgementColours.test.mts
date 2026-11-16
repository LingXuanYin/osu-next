// 127：判定色 = 官方 `OsuColour.ForHitResult` 的结果（所有者 2026-11-16 裁定：判定色从 SPEC §0「原创选色」豁免，全站主题色不动）。
//
// 判据：每一档 HitResult 经 `judgementColourVar` 得到令牌名，令牌在 `src/app.css` 里的值逐档等于官方 hex。
// 官方出处（pinned-b11b274d）：`osu.Game/Graphics/OsuColour.cs:118-143`（ForHitResult 的分支）、`:319-332`（Blue/Yellow/Green 家族的 hex）、
// `:464`（Red #ed1121）；`Color4.Gray` 是 osuTK 的 128/128/128。
// 下面的期望表是手抄的官方 hex，不从 app.css 派生：改回自选色会红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ALL_HIT_RESULTS, HitResult } from '../scoring/hitResult.ts'
import { judgementColourVar, statisticColourVar } from './resultsBreakdown.ts'

const RED = '#ed1121'
const YELLOW = '#ffcc22'
const GREEN = '#88b300'
const GREEN_LIGHT = '#b3d944'
const BLUE = '#66ccff'
const BLUE_LIGHT = '#99eeff'
const GRAY = '#808080'

/** `ForHitResult` 的 switch，逐个枚举值抄下来（default 分支 = BlueLight）。 */
function officialForHitResult(result: HitResult): string {
  switch (result) {
    case HitResult.IgnoreMiss:
    case HitResult.SmallTickMiss:
      return GRAY
    case HitResult.Miss:
    case HitResult.LargeTickMiss:
    case HitResult.ComboBreak:
      return RED
    case HitResult.Meh:
      return YELLOW
    case HitResult.Ok:
      return GREEN
    case HitResult.Good:
      return GREEN_LIGHT
    case HitResult.SmallTickHit:
    case HitResult.LargeTickHit:
    case HitResult.SliderTailHit:
    case HitResult.Great:
      return BLUE
    default:
      return BLUE_LIGHT
  }
}

/** 抽出 `src/app.css` 的 `--judgement-*` 声明（先剥块注释）。 */
function readJudgementTokens(): Map<string, string> {
  const text = readFileSync(fileURLToPath(new URL('../app.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const out = new Map<string, string>()
  for (const m of text.matchAll(/(--judgement-[a-z-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim().toLowerCase())
  return out
}

test('src/app.css 里的 --judgement-* 令牌：每一档判定令牌的值等于官方 ForHitResult 的 hex', () => {
  const tokens = readJudgementTokens()
  const expected: Array<[string, string]> = [
    ['--judgement-perfect', BLUE_LIGHT],
    ['--judgement-great', BLUE],
    ['--judgement-good', GREEN_LIGHT],
    ['--judgement-ok', GREEN],
    ['--judgement-meh', YELLOW],
    ['--judgement-miss', RED],
    ['--judgement-combo-break', RED],
    ['--judgement-ignore-miss', GRAY],
  ]
  for (const [name, hex] of expected) assert.equal(tokens.get(name), hex, name)
  assert.deepEqual([...tokens.keys()].sort(), expected.map(([n]) => n).sort(), '令牌集合：不多不少（多出来的一档就是官方没有的分支色）')
})

test('judgementColourVar：每一个 HitResult 解析出的颜色等于官方 ForHitResult（含 tick、滑条尾、奖励、灰、ComboBreak）', () => {
  const tokens = readJudgementTokens()
  assert.equal(ALL_HIT_RESULTS.length, 16, '前提：枚举里的判定数没变（变了就要重看 ForHitResult）')
  for (const result of [HitResult.None, ...ALL_HIT_RESULTS]) {
    const name = judgementColourVar(result)
    assert.equal(tokens.get(name), officialForHitResult(result), `HitResult ${result} → ${name}`)
  }
})

test('statisticColourVar：结算页明细里 tick、滑条尾、奖励分的颜色等于官方 ForHitResult', () => {
  const tokens = readJudgementTokens()
  for (const result of [HitResult.SmallTickHit, HitResult.LargeTickHit, HitResult.SliderTailHit, HitResult.SmallBonus, HitResult.LargeBonus, HitResult.Perfect, HitResult.Great, HitResult.Good, HitResult.Ok, HitResult.Meh, HitResult.Miss]) {
    assert.equal(tokens.get(statisticColourVar(result)), officialForHitResult(result), `HitResult ${result}`)
  }
})
