// 38f：全局动作分发表（键事件 → 动作 → 处理函数），逻辑层，不碰 DOM。处理函数表在 `globalHandlers.ts`，接线在 `App.svelte`。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）：
//   · `osu.Game/OsuGame.cs` `OnPressed`（:1588-1662）：DecreaseVolume / IncreaseVolume 先于 Repeat 检查，直接
//     volume.Adjust(action)，允许按键重复（:1592-1594），也在 intro 门之前；其余动作 `e.Repeat` 不处理（:1597-1599）；
//     `introScreen == null` 不处理（:1602）——门之后的是 ToggleMute / NextVolumeMeter / PreviousVolumeMeter（:1606-1609）、
//     ToggleFPSDisplay（:1611）、ToggleGameplayMouseButtons（:1624）。
//   · 不在 OsuGame.OnPressed 里的几个由各自的处理器收，没有 intro 门：
//     工具栏按钮的热键 `ToolbarButton.cs:195-204`（`!e.Repeat` 才 TriggerClick，ToggleNotifications / ToggleSettings 是按钮的 Hotkey，
//     ToggleNowPlaying 是音乐按钮的 Hotkey，`ToolbarMusicButton.cs:30`）、
//     工具栏自己的 ToggleToolbar `Toolbar.cs:301-315`、音乐热键 `MusicKeyBindingHandler.cs:34-68`、
//     框架热键 Ctrl+F7 `osu.Framework/Input/FrameworkActionContainer.cs`（Prioritised、Exact 匹配、写死不可改键）与 `Game.cs:398-405`。
//   · `osu.Game/Input/Bindings/GlobalActionContainer.cs`：默认键 :101-237；分类优先级 :35-45（general →
//     audioControl → overlays，overlay 最后）；匹配模式 Modifiers（:22）。
//   · 文本框获焦：本仓 `src/screens/textBoxKeys.ts` 的 `focusedControlHandlesKey`（D181，框架 InputManager.cs:616-625）。
//
// 本表只登记壳层的全局动作。不在本表的：inGame / replay / songSelect 类（各屏自己收）。
// 皮肤三条（RandomSkin / NextSkin / PreviousSkin，`OsuGame.cs:1636-1657`）：39l 登记，在 intro 门之后、不允许按键重复。

import { focusedControlHandlesKey, type KeyTargetLike, type TextKeyEventLike } from '../screens/textBoxKeys.ts'
import {
  chord,
  resolveGlobalBindings,
  slotMatchesExactModifiers,
  type GlobalCategory,
  type GlobalShortcutOverrides,
  type PhysicalKey,
  type Slot,
} from '../settings/keybinds.ts'

export interface GlobalActionRule {
  readonly action: string
  /** `framework` = 框架热键（写死、不进改键表）；其余是改键表里的分类。 */
  readonly category: 'framework' | 'general' | 'audioControl' | 'overlays'
  /** 官方允许按键重复的动作：音量的增减（OsuGame.cs:1592-1594）与工具栏自己的 ToggleToolbar（Toolbar.cs:305-312 不看 Repeat，本仓原来的处理也是按重复键照切）。其余一律不处理重复。 */
  readonly allowRepeat: boolean
  /** 官方在 `introScreen == null` 门之后的动作（OsuGame.cs:1602）：intro 没完成时不分发。 */
  readonly needsReady: boolean
}

/** 框架热键（`FrameworkActionContainer.DefaultKeyBindings`），不可改键。只登记本仓有对应功能的。 */
export const FRAMEWORK_BINDINGS: ReadonlyMap<string, readonly Slot[]> = new Map([
  ['cycleFrameSync', [chord('control', 'f7')]],
  ['cycleFrameStatistics', [chord('control', 'f11')]],
])

/** 分发顺序就是这张表的顺序：框架（Prioritised）→ general → audioControl → overlays（GlobalActionContainer.cs:35-45）。 */
export const GLOBAL_ACTION_RULES: readonly GlobalActionRule[] = [
  { action: 'cycleFrameSync', category: 'framework', allowRepeat: false, needsReady: false },
  // Ctrl+F11：帧统计叠层 off → Minimal → Full → off（`osu.Framework/Game.cs:423-437`，键在 `FrameworkActionContainer.cs:18`，Exact 匹配）。
  { action: 'cycleFrameStatistics', category: 'framework', allowRepeat: false, needsReady: false },
  { action: 'toggleToolbar', category: 'general', allowRepeat: true, needsReady: false },
  { action: 'toggleGameplayMouseButtons', category: 'general', allowRepeat: false, needsReady: true },
  { action: 'toggleFpsDisplay', category: 'general', allowRepeat: false, needsReady: true },
  // 39l：皮肤三键，同在 intro 门之后（OsuGame.cs:1636-1657）。官方编辑器开着时不处理，本仓没有皮肤编辑器。
  { action: 'randomSkin', category: 'general', allowRepeat: false, needsReady: true },
  { action: 'nextSkin', category: 'general', allowRepeat: false, needsReady: true },
  { action: 'previousSkin', category: 'general', allowRepeat: false, needsReady: true },
  // 118 A-11：回主菜单（官方 `GlobalActionContainer.cs:99` Alt+Home）。官方由工具栏的「主菜单」按钮收键（`ToolbarHomeButton.cs:16` Hotkey，`ToolbarButton.cs:195-200` 不处理重复）；
  // 工具栏在启动屏 `OverlayActivation.Disabled` 时不收键（`Toolbar.cs:45`），所以同在 intro 门之后。
  { action: 'home', category: 'general', allowRepeat: false, needsReady: true },
  { action: 'increaseVolume', category: 'audioControl', allowRepeat: true, needsReady: false },
  { action: 'decreaseVolume', category: 'audioControl', allowRepeat: true, needsReady: false },
  { action: 'previousVolumeMeter', category: 'audioControl', allowRepeat: false, needsReady: true },
  { action: 'nextVolumeMeter', category: 'audioControl', allowRepeat: false, needsReady: true },
  { action: 'toggleMute', category: 'audioControl', allowRepeat: false, needsReady: true },
  { action: 'musicPrev', category: 'audioControl', allowRepeat: false, needsReady: false },
  { action: 'musicNext', category: 'audioControl', allowRepeat: false, needsReady: false },
  { action: 'musicPlay', category: 'audioControl', allowRepeat: false, needsReady: false },
  { action: 'toggleNowPlaying', category: 'overlays', allowRepeat: false, needsReady: false },
  { action: 'toggleSettings', category: 'overlays', allowRepeat: false, needsReady: false },
  { action: 'toggleNotifications', category: 'overlays', allowRepeat: false, needsReady: false },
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
  /** 屏幕自己的键（选歌页、游玩等，捕获阶段先跑）已经处理了这个键（`defaultPrevented`）。官方屏幕的键排在 general 之后、audioControl 之前
   *  （`GlobalActionContainer.cs:35-45`），框架处理了一个绑定就不再找下一个（`KeyBindingContainer.cs:292-294`）：audioControl 与 overlays 不再分发。 */
  readonly handledLocally: boolean
}

export interface GlobalKeyContext {
  /** 官方 `introScreen == null → 不处理`（OsuGame.cs:1602）。只挡 `needsReady` 的动作。 */
  readonly ready: boolean
  /** 动作 → 当前生效的槽位。用 `resolveDispatchBindings` 解出，改键后随之变。 */
  readonly bindings: ReadonlyMap<string, readonly Slot[]>
}

/** 处理函数，返回是否处理（官方 OnPressed 的返回值）。没处理，就继续找同一个键的下一个动作。 */
export type GlobalActionHandler = (action: string) => boolean

/**
 * 把三个分类的生效绑定合并成一张表（动作 id 在三个分类里互不重复），再加上写死的框架热键。改键后调用它拿新表。
 */
export function resolveDispatchBindings(overrides: GlobalShortcutOverrides): Map<string, Slot[]> {
  const out = new Map<string, Slot[]>()
  const categories: readonly GlobalCategory[] = ['general', 'audioControl', 'overlays']
  for (const category of categories) {
    for (const [action, slots] of resolveGlobalBindings(category, overrides)) out.set(action, slots)
  }
  for (const [action, slots] of FRAMEWORK_BINDINGS) out.set(action, [...slots])
  return out
}

/**
 * 键事件 → 动作 → 处理函数。返回是否有动作处理了这个键（调用方据此 `preventDefault`）。
 *
 * 顺序：焦点在控件里且它自己处理这个键 → 不处理（D181，`focusedControlHandlesKey`）；
 * 然后按 `GLOBAL_ACTION_RULES` 的顺序，取第一个「修饰键完全一致、按住了全部成员、含触发键」的槽位所属动作，
 * 屏幕已处理（`handledLocally`）时跳过 audioControl 与 overlays（见该字段），
 * 过了重复键的门（`allowRepeat`）、intro 门（`needsReady`）且有处理函数的，调用处理函数；处理函数返回 false 就继续往下找。
 */
export function dispatchGlobalKey(event: GlobalKeyEvent, ctx: GlobalKeyContext, handlers: Readonly<Record<string, GlobalActionHandler | undefined>>): boolean {
  if (focusedControlHandlesKey(event.target, event.key)) return false

  for (const rule of GLOBAL_ACTION_RULES) {
    const slots = ctx.bindings.get(rule.action) ?? []
    const hit = slots.some((slot) => slotMatchesExactModifiers(slot, event.pressedKeys, event.physicalKey))
    if (!hit) continue
    if (event.handledLocally && (rule.category === 'audioControl' || rule.category === 'overlays')) continue
    if (event.repeat && !rule.allowRepeat) continue
    if (rule.needsReady && !ctx.ready) continue
    const handler = handlers[rule.action]
    if (handler && handler(rule.action)) return true
  }
  return false
}
