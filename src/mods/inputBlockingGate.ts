// 24 号票：osu! Alternate（AL）/ Single Tap（SG）的输入门禁纯状态机。逐字移植自
// `osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs` 的抽象基类，两个子类只覆写一个谓词：
//   - `OsuModAlternate.CheckValidNewAction`：`LastAcceptedAction != action`（不能连续用同一个键）。
//   - `OsuModSingleTap.CheckValidNewAction`：
//     `LastAcceptedAction == null || LastAcceptedAction == action`（只能用同一个键）。
//
// ⚠️ **官方按"键的身份"（左键/右键，两个不同的物理按键）门禁，不是按点击位置**——本仓库当前的
// `OsuInputEvent`（`src/modes/osu/OsuRuleset.ts`，17 号票文件）只有 `{x, y, timeMs, kind}`，完全
// 没有"这次输入按的是哪个键"这个字段，`InputCapture`/`Gameplay.svelte` 也从没产出过键身份。
// **这是一个真实的接口缺口，不是本票能在自己的文件里补上的**——需要给 `OsuInputEvent` 加一个
// `key: 'primary' | 'secondary'`（或等价字段），并在 `InputCapture`/`Gameplay.svelte` 里区分
// 左右键/K1K2，才能把这道门禁接到真实输入上。见本票报告"需要扩接口"一节；本模块只交付门禁
// 状态机本身与"非游玩时段"的周期计算，两者都是纯函数、已独立测试，接口补上后可以直接消费。
//
// 「非游玩时段」（intro / break 期间不强制门禁）逐字对应 `InputBlockingMod.ApplyToDrawableRuleset`
// 里 `nonGameplayPeriods` 的构造：
//     periods.Add(new Period(int.MinValue, getValidJudgementTime(firstObject) - 1))
//     foreach (break) periods.Add(new Period(break.Start, getValidJudgementTime(第一个 break 后物件) - 1))
//     getValidJudgementTime(h) => h.StartTime - h.HitWindows.WindowFor(HitResult.Meh)
// `Update()` 里的回退（seek）清空也一并移植：
//     if (LastAcceptedAction != null && nonGameplayPeriods.IsInAny(now)) LastAcceptedAction = null
//     if (LastAcceptedAction != null && gameplayClock.IsRewinding) LastAcceptedAction = null

export type GateAction = 'primary' | 'secondary'

export interface NonGameplayPeriod {
  readonly startTime: number
  readonly endTime: number
}

export interface BreakLike {
  readonly startTime: number
  readonly endTime: number
}

/**
 * 逐字对应 `getValidJudgementTime(hitObject) => hitObject.StartTime - hitObject.HitWindows.WindowFor(HitResult.Meh)`
 * 在 intro 与每个 break 之后的复用。`windowMs` 是该谱面 OD 算出的 Meh 半宽
 * （调用方传 `odToHitWindows(od).meh`——本文件不拥有难度换算，只消费结果）。
 *
 * `objectStartTimesAscending` 必须按 startTime 升序（`Beatmap.hitObjects` 已经是这个序）。
 * 空谱面返回空数组——没有物件就没有需要门禁的时段。
 */
export function buildNonGameplayPeriods(
  objectStartTimesAscending: readonly number[],
  breaks: readonly BreakLike[],
  mehWindowMs: number,
): NonGameplayPeriod[] {
  if (objectStartTimesAscending.length === 0) return []

  const firstObjectTime = objectStartTimesAscending[0]!
  const periods: NonGameplayPeriod[] = [{ startTime: -Infinity, endTime: firstObjectTime - mehWindowMs - 1 }]

  for (const b of breaks) {
    const nextObjectTime = objectStartTimesAscending.find((t) => t >= b.endTime)
    if (nextObjectTime === undefined) continue
    periods.push({ startTime: b.startTime, endTime: nextObjectTime - mehWindowMs - 1 })
  }

  return periods
}

export function isInNonGameplayPeriod(periods: readonly NonGameplayPeriod[], timeMs: number): boolean {
  return periods.some((p) => timeMs >= p.startTime && timeMs <= p.endTime)
}

export interface InputBlockingGate {
  /** 检查这次按键是否放行；放行时更新内部的 `lastAcceptedAction`。镜像
   *  `InputInterceptor.OnPressed` 里 `!mod.checkCorrectAction(action)` 取反后的返回值——
   *  这里返回 `true` = 放行这次输入（对应官方 `OnPressed` 返回 `false` = 不拦截）。 */
  checkAction(action: GateAction, timeMs: number): boolean
  /** 每帧调用：进入非游玩时段或时钟回拨（seek 回退）时清空锁定状态。 */
  update(timeMs: number, isRewinding: boolean): void
  readonly lastAcceptedAction: GateAction | null
}

function createGate(
  periods: readonly NonGameplayPeriod[],
  checkValidNewAction: (last: GateAction | null, action: GateAction) => boolean,
): InputBlockingGate {
  let lastAcceptedAction: GateAction | null = null

  return {
    get lastAcceptedAction() {
      return lastAcceptedAction
    },
    checkAction(action, timeMs) {
      if (isInNonGameplayPeriod(periods, timeMs)) return true

      if (checkValidNewAction(lastAcceptedAction, action)) {
        lastAcceptedAction = action
        return true
      }
      return false
    },
    update(timeMs, isRewinding) {
      if (lastAcceptedAction !== null && isInNonGameplayPeriod(periods, timeMs)) lastAcceptedAction = null
      if (lastAcceptedAction !== null && isRewinding) lastAcceptedAction = null
    },
  }
}

/** Alternate：`CheckValidNewAction => LastAcceptedAction != action`——不能连续用同一个键。 */
export function createAlternateGate(periods: readonly NonGameplayPeriod[]): InputBlockingGate {
  return createGate(periods, (last, action) => last !== action)
}

/** Single Tap：`CheckValidNewAction => LastAcceptedAction == null || LastAcceptedAction == action`——
 *  只能用同一个键。 */
export function createSingleTapGate(periods: readonly NonGameplayPeriod[]): InputBlockingGate {
  return createGate(periods, (last, action) => last === null || last === action)
}
