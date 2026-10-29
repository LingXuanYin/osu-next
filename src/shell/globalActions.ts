// 38f 第一阶段：全局动作分发表（键事件 → 动作 → 处理函数），逻辑层，不碰 DOM。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）：
//   · `osu.Game/OsuGame.cs` `OnPressed`（:1588-1662）：DecreaseVolume / IncreaseVolume 先于 Repeat 检查，直接
//     volume.Adjust(action)，允许按键重复（:1592-1594）；其余动作 `e.Repeat` 不处理（:1597-1599）；
//     `introScreen == null` 不处理（:1602）；ToggleFPSDisplay（:1611）、TakeScreenshot（ScreenshotManager.cs:64-78）
//     与 ToggleNotifications（ToolbarButton.cs:195-204，`!e.Repeat` 才 TriggerClick）各自的分支。
//   · `osu.Game/Input/Bindings/GlobalActionContainer.cs`：默认键 :101-237；分类优先级 :35-45（general →
//     audioControl → overlays，overlay 最后）；匹配模式 Modifiers（:22）。
//   · 文本框获焦：本仓 `src/screens/textBoxKeys.ts` 的 `focusedControlHandlesKey`（D181，框架 InputManager.cs:616-625）。
//
// 本表只登记这一票负责的动作。不在本表的（留给别处，报告里列出）：toggleToolbar（App.svelte）、toggleSettings（32c）、
// toggleGameplayMouseButtons 与 inGame / replay / songSelect 类（别的票）、皮肤三条（leader 裁定本票不做）。

import { focusedControlHandlesKey, type KeyTargetLike, type TextKeyEventLike } from '../screens/textBoxKeys.ts'
import {
  resolveGlobalBindings,
  slotMatchesExactModifiers,
  type GlobalCategory,
  type GlobalShortcutOverrides,
  type PhysicalKey,
  type Slot,
} from '../settings/keybinds.ts'

export interface GlobalActionRule {
  readonly action: string
  readonly category: 'general' | 'audioControl' | 'overlays'
  /** 官方允许按键重复的动作：只有音量的增减（OsuGame.cs:1592-1594）。其余一律不处理重复。 */
  readonly allowRepeat: boolean
}

/** 分发顺序就是这张表的顺序：general → audioControl → overlays（GlobalActionContainer.cs:35-45）。 */
export const GLOBAL_ACTION_RULES: readonly GlobalActionRule[] = [
  { action: 'toggleFpsDisplay', category: 'general', allowRepeat: false },
  { action: 'takeScreenshot', category: 'general', allowRepeat: false },
  { action: 'increaseVolume', category: 'audioControl', allowRepeat: true },
  { action: 'decreaseVolume', category: 'audioControl', allowRepeat: true },
  { action: 'previousVolumeMeter', category: 'audioControl', allowRepeat: false },
  { action: 'nextVolumeMeter', category: 'audioControl', allowRepeat: false },
  { action: 'toggleMute', category: 'audioControl', allowRepeat: false },
  { action: 'musicPrev', category: 'audioControl', allowRepeat: false },
  { action: 'musicNext', category: 'audioControl', allowRepeat: false },
  { action: 'musicPlay', category: 'audioControl', allowRepeat: false },
  { action: 'toggleNotifications', category: 'overlays', allowRepeat: false },
]

export interface GlobalKeyEvent {
  /** 获焦的元素（`document.activeElement`，单测里用普通对象）。 */
  readonly target: KeyTargetLike | null
  /** `textKeyEventOf(e)` 的结果。 */
  readonly key: TextKeyEventLike
  /** 这次按下的物理键（调用方算好，与 keybinds.ts 的名字一致）。 */
  readonly physicalKey: PhysicalKey
  readonly repeat: boolean
  /** 当前按住的物理键，含 `physicalKey`；由调用方维护。 */
  readonly pressedKeys: ReadonlySet<PhysicalKey>
}

export interface GlobalKeyContext {
  /** 官方 `introScreen == null → 不处理`（OsuGame.cs:1602）。音量键也受它约束（官方 VolumeOverlay.Adjust 的 IsLoaded）。 */
  readonly ready: boolean
  /** 动作 → 当前生效的槽位。用 `resolveDispatchBindings` 解出，改键后随之变。 */
  readonly bindings: ReadonlyMap<string, readonly Slot[]>
}

/** 处理函数，返回是否处理（官方 OnPressed 的返回值）。没处理，就继续找同一个键的下一个动作。 */
export type GlobalActionHandler = (action: string) => boolean

/**
 * 把三个分类的生效绑定合并成一张表（动作 id 在三个分类里互不重复）。改键后调用它拿新表。
 */
export function resolveDispatchBindings(overrides: GlobalShortcutOverrides): Map<string, Slot[]> {
  const out = new Map<string, Slot[]>()
  const categories: readonly GlobalCategory[] = ['general', 'audioControl', 'overlays']
  for (const category of categories) {
    for (const [action, slots] of resolveGlobalBindings(category, overrides)) out.set(action, slots)
  }
  return out
}

/**
 * 键事件 → 动作 → 处理函数。返回是否有动作处理了这个键（调用方据此 `preventDefault`）。
 *
 * 顺序：未就绪 → 不处理；焦点在控件里且它自己处理这个键 → 不处理（D181，`focusedControlHandlesKey`）；
 * 然后按 `GLOBAL_ACTION_RULES` 的顺序，取第一个「修饰键完全一致、按住了全部成员、含触发键」的槽位所属动作，
 * 过了重复键的门（`allowRepeat`）且有处理函数的，调用处理函数；处理函数返回 false 就继续往下找。
 */
export function dispatchGlobalKey(event: GlobalKeyEvent, ctx: GlobalKeyContext, handlers: Readonly<Record<string, GlobalActionHandler | undefined>>): boolean {
  if (!ctx.ready) return false
  if (focusedControlHandlesKey(event.target, event.key)) return false

  for (const rule of GLOBAL_ACTION_RULES) {
    const slots = ctx.bindings.get(rule.action) ?? []
    const hit = slots.some((slot) => slotMatchesExactModifiers(slot, event.pressedKeys, event.physicalKey))
    if (!hit) continue
    if (event.repeat && !rule.allowRepeat) continue
    const handler = handlers[rule.action]
    if (handler && handler(rule.action)) return true
  }
  return false
}
