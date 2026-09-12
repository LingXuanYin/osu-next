// taiko autoplay：读 `TaikoRuleset.objectStates`（`loadBeatmap` 内部 `convertTaikoBeatmap` 的产出
// 加上判定壳），不重新跑一遍转换——理由同 `mania.ts` 头注释。
//
// - 普通咚/咔：精确命中时刻按对应 `hitType` 敲一下；大音符再补一次"第二击"（同类型键，紧跟第一击
//   之后），拿到强击奖励分——不补也不影响 combo/FC（强击是独立的 bonus 判定），补上只是为了
//   autoplay 尽量打出满分而不只是"不掉连"。
// - 鼓卷：`ticks[].time` 各自独立命中窗（`applyInput` 对鼓卷 tick 不检查按键类型，任意键都算），
//   每个 tick 精确时刻敲一下。
// - 摇铃：`requiredHits` 次交替咚咔，均匀撒在 `[time, endTime)` 区间内（`handleSwellPress` 只要求
//   "与上一次不同类型"，不要求特定节奏）。

import type { TaikoObjectState, TaikoInputEvent, TaikoAction, TaikoRuleset } from '../../modes/taiko/TaikoRuleset.ts'
import type { ReplayFrame } from '../types.ts'

/** 大音符第二击的间隔——`SECOND_HIT_WINDOW_MS`（30ms）内任意正数都行，取一个远小于它的安全值。 */
const STRONG_SECOND_HIT_DELAY_MS = 1

function press(action: TaikoAction, timeMs: number): ReplayFrame {
  const event: TaikoInputEvent = { type: 'press', action, timeMs }
  return { timeMs, action: event }
}

function actionForHitType(hitType: 'centre' | 'rim', alternate: boolean): TaikoAction {
  if (hitType === 'centre') return alternate ? 'centreRight' : 'centreLeft'
  return alternate ? 'rimRight' : 'rimLeft'
}

function framesForObject(obj: TaikoObjectState): ReplayFrame[] {
  if (obj.kind === 'hit') {
    const action = actionForHitType(obj.hitType, false)
    const frames = [press(action, obj.time)]
    if (obj.isStrong) frames.push(press(action, obj.time + STRONG_SECOND_HIT_DELAY_MS))
    return frames
  }
  if (obj.kind === 'drumroll') {
    return obj.ticks.map((tick) => press('centreLeft', tick.time))
  }
  // swell：requiredHits 次交替敲击，均匀撒在 [time, endTime) 内（不用 endTime 本身——
  // `handleSwellPress` 只在 `timeMs < obj.endTime` 时才会被派发到，见 `TaikoRuleset.applyInput`）。
  const span = obj.endTime - obj.time
  const step = span / (obj.requiredHits + 1)
  const frames: ReplayFrame[] = []
  for (let i = 0; i < obj.requiredHits; i++) {
    const t = obj.time + step * (i + 1)
    frames.push(press(i % 2 === 0 ? 'centreLeft' : 'rimLeft', t))
  }
  return frames
}

/** `ruleset` 必须已经 `loadBeatmap()` 过。 */
export function generateTaikoAutoplayFrames(ruleset: TaikoRuleset): ReplayFrame[] {
  const frames = ruleset.objectStates.flatMap(framesForObject)
  frames.sort((a, b) => a.timeMs - b.timeMs)
  return frames
}
