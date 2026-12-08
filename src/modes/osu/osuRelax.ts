// 22g：osu! 的 Relax（RX）按键状态机，逐段对照官方 `osu.Game.Rulesets.Osu/Mods/OsuModRelax.cs:73-156`（`Update`）。
//
// 玩家只管光标，点击由这里出：每帧问一次 ruleset「这一刻要不要点击 / 按住」（`OsuRuleset.relaxProbe`，对应 `:79-130` 的存活物件扫描），
// 再按官方的状态机把答案变成按键事件：
//   · 要点击：先松再按（`:113-117` `changeState(false); changeState(true)`）；
//   · 要按住：按下（`:119-120`）；
//   · 都不要，且按下已超过 `KEY_UP_DELAY`（50 ms，`Replays/AutoGenerator.cs:17`）才松开（`:121-122`，严格大于）；
//   · 左右键轮流：按下时用 `wasLeft ? 左 : 右`、随后翻转（`:134-139,172-176`），初值 `false`，所以第一下是右键；
//   · 松开是把整个按键状态清空（`PressHandler.HandleRelease` 应用空状态，`:178-181`），对应这里先 `actionUp` 再合并 `up`。
// 回放里不再自己点（`:75-76`）：调用方只在实况游玩时创建它。
//
// #158：Perfect Timing（官方 `OsuModRelax.cs:25-26`，tag 2026.1204.0-tachyon，ppy/osu #34350）。打开时探针改成「只在跨过开始时刻的那一帧点击」，
// 它要上一帧的时刻：官方的 `lastProcessTime` 是 mod 的字段，初值 0（C# double 缺省，`:40`），每帧 `Update` 末尾写成这一帧的时刻（`:130`）。
// 这里同样由状态机持有，关着时交给探针 `null`。

import type { OsuInputEvent } from './OsuRuleset.ts'

/** `AutoGenerator.KEY_UP_DELAY`（`AutoGenerator.cs:17`）。 */
export const RELAX_KEY_UP_DELAY_MS = 50

export interface RelaxProbeResult {
  readonly requiresHit: boolean
  readonly requiresHold: boolean
}

/** #158：Perfect Timing 打开时探针要的上一帧时刻（官方 `lastProcessTime`）；关着为 `null`。 */
export interface RelaxPerfectTiming {
  readonly lastProcessTimeMs: number
}

export type RelaxProbe = (timeMs: number, x: number, y: number, perfectTiming: RelaxPerfectTiming | null) => RelaxProbeResult

export class OsuRelax {
  private isDown = false
  private wasLeft = false
  private lastStateChangeMs = 0
  private heldAction: 'primary' | 'secondary' | null = null
  private readonly perfectTiming: boolean
  /** 官方 `lastProcessTime`（`OsuModRelax.cs:40`）：初值 0，每次 `step` 末尾写成这一帧的时刻。 */
  private lastProcessTimeMs = 0

  constructor(options: { readonly perfectTiming?: boolean } = {}) {
    this.perfectTiming = options.perfectTiming ?? false
  }

  step(timeMs: number, cursor: { x: number; y: number }, probe: RelaxProbe): OsuInputEvent[] {
    const events: OsuInputEvent[] = []
    const { requiresHit, requiresHold } = probe(timeMs, cursor.x, cursor.y, this.perfectTiming ? { lastProcessTimeMs: this.lastProcessTimeMs } : null)

    const changeState = (down: boolean): void => {
      if (this.isDown === down) return
      this.isDown = down
      this.lastStateChangeMs = timeMs
      if (down) {
        // `PressHandler.HandlePress`：`wasLeft ? LeftButton : RightButton`；本仓左键 = primary、右键 = secondary。
        const action = this.wasLeft ? 'primary' : 'secondary'
        this.heldAction = action
        events.push({ kind: 'down', action, x: cursor.x, y: cursor.y, timeMs })
        this.wasLeft = !this.wasLeft
      } else {
        if (this.heldAction) events.push({ kind: 'actionUp', action: this.heldAction, x: cursor.x, y: cursor.y, timeMs })
        events.push({ kind: 'up', x: cursor.x, y: cursor.y, timeMs })
        this.heldAction = null
      }
    }

    if (requiresHit) {
      changeState(false)
      changeState(true)
    }
    if (requiresHold) changeState(true)
    else if (this.isDown && timeMs - this.lastStateChangeMs > RELAX_KEY_UP_DELAY_MS) changeState(false)

    this.lastProcessTimeMs = timeMs
    return events
  }
}
