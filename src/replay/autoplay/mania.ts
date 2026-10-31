// mania autoplay：`ManiaRuleset.columnObjects` 已经是判定要用的最终列号/时刻（`loadBeatmap` 经 `toColumnObjects`
// （`src/modes/mania/columnObjects.ts`）转谱，列号由其中的 `columnFromX(object.x, split.effectiveTotalColumns)` 定），这里只读它、不重新推一遍列换算
// ——重新推一遍是"凭合理推断官方行为"的同类风险：任何 mods/CS 换算上的差异都会让本模块算出的列号
// 和真正判定用的列号对不上，而"直接读判定核心自己已经算好的值"从根上排除了这种分叉。
//
// tap：按下即可（`ManiaTapState` 没有独立的尾判定），松开时间不影响分数，这里选"按下 1ms 后松开"
// 只是为了让 `applyInput` 的调用序列更像真实按键，不依赖具体数值。
// hold：头按下（`headTime`）、尾松开（`tailTime`）——恰好落在窗口中心，四档窗口里最宽松的一档
// 也覆盖 0 偏移，必定命中最高档位。

import type { ManiaColumnObject, ManiaInputEvent } from '../../modes/mania/ManiaRuleset.ts'
import type { ManiaRuleset } from '../../modes/mania/ManiaRuleset.ts'
import type { ReplayFrame } from '../types.ts'

const RELEASE_DELAY_MS = 1

function frameOf(action: ManiaInputEvent): ReplayFrame {
  return { timeMs: action.timeMs, action }
}

function framesForObject(obj: ManiaColumnObject): ReplayFrame[] {
  if (obj.kind === 'tap') {
    return [
      frameOf({ column: obj.column, action: 'press', timeMs: obj.time }),
      frameOf({ column: obj.column, action: 'release', timeMs: obj.time + RELEASE_DELAY_MS }),
    ]
  }
  return [
    frameOf({ column: obj.column, action: 'press', timeMs: obj.headTime }),
    frameOf({ column: obj.column, action: 'release', timeMs: obj.tailTime }),
  ]
}

/** `ruleset` 必须已经 `loadBeatmap()` 过（`columnObjects` 才有内容）。 */
export function generateManiaAutoplayFrames(ruleset: ManiaRuleset): ReplayFrame[] {
  const frames = ruleset.columnObjects.flatMap(framesForObject)
  frames.sort((a, b) => a.timeMs - b.timeMs)
  return frames
}
