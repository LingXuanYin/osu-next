// 24 号票：taiko Single Tap（SG）输入门禁。逐字移植自
// `osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs` 的 `checkCorrectAction`——taiko 版与 osu 版
// **不共享基类**（taiko 没有 `InputBlockingMod`），且语义不同：taiko 是"通音/边音各自独立锁一个
// 键"（don 音只能一直用同一个键，kat 音另外锁一个键，两者互不影响），不是 osu 那种全局单锁。
//
// 非游玩时段边界用 **Ok** 窗口，不是 Meh——taiko 没有 Meh 判定档，`getValidJudgementTime` 用的是
// `hitObject.HitWindows.WindowFor(HitResult.Ok)`（`git show
// pinned-b11b274d:osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs` 已核对）。周期构造算法与
// osu 版（`inputBlockingGate.ts` 的 `buildNonGameplayPeriods`）完全一致，只是窗口来源不同，
// 这里重新导出一份专用命名以免调用方传错窗口。
//
// 强音符（大音符）例外：`playfield.HitObjectContainer.AliveObjects` 里下一个待判定物件是
// strong 且不是鼓卷（`DrumRoll`）时，允许任意键——"下一个待判定物件是什么"需要读 playfield 的
// 存活物件列表，那是 `TaikoRuleset.ts`（18 号票文件）的状态，本票不拥有，因此把这条判断留给
// 调用方以布尔参数传入（`nextUnjudgedIsStrongNonDrumRoll`）。

import type { BreakLike, NonGameplayPeriod } from './inputBlockingGate.ts'
import { isInNonGameplayPeriod } from './inputBlockingGate.ts'

export type TaikoGateAction = 'centreLeft' | 'centreRight' | 'rimLeft' | 'rimRight'

function isCentre(action: TaikoGateAction): boolean {
  return action === 'centreLeft' || action === 'centreRight'
}

/** 与 `inputBlockingGate.ts` 的 `buildNonGameplayPeriods` 同一个算法，`windowMs` 换成 Ok 窗口
 *  （调用方传 `odToTaikoHitWindows(od).ok`）。 */
export function buildTaikoNonGameplayPeriods(
  objectStartTimesAscending: readonly number[],
  breaks: readonly BreakLike[],
  okWindowMs: number,
): NonGameplayPeriod[] {
  if (objectStartTimesAscending.length === 0) return []
  const firstObjectTime = objectStartTimesAscending[0]!
  const periods: NonGameplayPeriod[] = [{ startTime: -Infinity, endTime: firstObjectTime - okWindowMs - 1 }]
  for (const b of breaks) {
    const nextObjectTime = objectStartTimesAscending.find((t) => t >= b.endTime)
    if (nextObjectTime === undefined) continue
    periods.push({ startTime: b.startTime, endTime: nextObjectTime - okWindowMs - 1 })
  }
  return periods
}

export interface TaikoSingleTapGate {
  /** `nextUnjudgedIsStrongNonDrumRoll`：下一个尚未判定的物件是否是"非鼓卷的强音符"——由调用方
   *  查询 playfield 存活物件得出，本模块不持有那份状态。 */
  checkAction(action: TaikoGateAction, timeMs: number, nextUnjudgedIsStrongNonDrumRoll: boolean): boolean
  /** 每帧调用：进入非游玩时段时清空两个键道各自的锁定（逐字对应官方 `Update()`）。
   *  `isRewinding`（本仓 seek 支持的扩展，非官方行为——与 `inputBlockingGate.ts` 的
   *  `InputBlockingGate.update` 同一处理）：时钟回拨时同样清空两个锁，因为已记录的
   *  「上一个被接受的键」属于被撤销掉的未来。默认 `false`，向后兼容旧调用点。 */
  update(timeMs: number, isRewinding?: boolean): void
}

export function createTaikoSingleTapGate(periods: readonly NonGameplayPeriod[]): TaikoSingleTapGate {
  let lastAcceptedCentre: TaikoGateAction | null = null
  let lastAcceptedRim: TaikoGateAction | null = null

  return {
    checkAction(action, timeMs, nextUnjudgedIsStrongNonDrumRoll) {
      if (isInNonGameplayPeriod(periods, timeMs)) return true
      if (nextUnjudgedIsStrongNonDrumRoll) return true

      if (isCentre(action)) {
        if (lastAcceptedCentre === null || lastAcceptedCentre === action) {
          lastAcceptedCentre = action
          return true
        }
        return false
      }

      if (lastAcceptedRim === null || lastAcceptedRim === action) {
        lastAcceptedRim = action
        return true
      }
      return false
    },
    update(timeMs, isRewinding = false) {
      // 官方：`if (!nonGameplayPeriods.IsInAny(now)) return;` ——只有处在非游玩时段时才清空，
      // 正常游玩期间什么都不做（锁定只应由 `checkAction` 更新）。`isRewinding` 分支是本仓 seek
      // 扩展，不是官方行为。
      if (isInNonGameplayPeriod(periods, timeMs) || isRewinding) {
        lastAcceptedCentre = null
        lastAcceptedRim = null
      }
    },
  }
}
