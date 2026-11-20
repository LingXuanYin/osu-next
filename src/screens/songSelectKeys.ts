// 43m（43m-a 第一段）：选歌页键盘输入的纯函数——键位解析、守卫、动作路由、每帧合并槽。DOM 的读取与状态写入都在 `SongSelect.svelte`（第二段接线）。
//
// 官方出处（`pinned-b11b274d`，目录省略 `osu.Game/`；行号逐条亲验）：
//   · `Input/Bindings/GlobalActionContainer.cs:89-94`   general 类：↑/↓ = SelectPrevious / SelectNext，Space / Enter / 小键盘 Enter = Select。
//   · `Input/Bindings/GlobalActionContainer.cs:204-219` songSelect 类：←/→、Shift+←/→、Shift+Enter、F1/F2/Shift+F2/F3、Backspace、Ctrl+↑/↓、AbsoluteScrollSongList。
//   · `Input/Bindings/GlobalActionContainer.cs:22`      `KeyCombinationMatchingMode.Modifiers`：修饰键必须**完全一致**，其余非修饰键按住不碍事（框架 `KeyCombination.cs:144-152`）。
//   · `Graphics/Carousel/Carousel.cs:463-475`           Enter / 小键盘 Enter 的写死特判：`GlobalActionContainer` 按精确修饰键匹配，Ctrl+Enter 不命中任何绑定，所以由它兜住走同一个 `activateSelection`。
//   · `Graphics/Carousel/Carousel.cs:477-545`           遍历经 `Scheduler.AddOnce`（`:491-511`；PageUp/PageDown/Home/End 在 `:320-323`）每帧合并；Select（`:481`）、ToggleCurrentGroup（`:514-541`）同步执行。框架 `Scheduler.cs:341-365`（`AddOnce<T>`：队列里只留一份，数据换成最新的）。
//   · `Graphics/Carousel/Carousel.ScrollContainer.cs:136-150` PageUp / PageDown：写死的键，不看修饰键。
//   · `Graphics/Carousel/Carousel.ScrollContainer.cs:152-168` + 框架 `GameHost.cs:1476-1477`  Home / End = `PlatformAction.MoveBackwardLine` / `MoveForwardLine`：无修饰键的 Home / End。
//     这四个键都不进改键表（leader 裁定与报告 §4.5）。
//   · `Screens/Footer/ScreenFooterButton.cs:225-231`    页脚热键（F1/F3）过滤 `Repeat`；`Screens/Select/FooterButtonRandom.cs:144-146` F2 同。
//   · `Screens/Select/SongSelect.cs:1038-1045`          没有键盘选中项时 Select 用全局选中开局（`songSelectTraversal.ts` 的 `startAmbient`）。
//
// 守卫的逐条依据见 `gateSongSelectKey` 的注释与报告 §2 的输入表。

import { MODIFIER_KEYS, slotMatchesExactModifiers, type PhysicalKey, type Slot } from '../settings/keybinds.ts'
import type { QueuedTraversal, TraversalOp } from './songSelectTraversal.ts'
import { focusedControlHandlesKey, type KeyTargetLike, type TextKeyEventLike } from './textBoxKeys.ts'

/** 改键表里接线的 15 个动作（43m-b 把 `absoluteScrollSongList` 并进来，22i 把 `increase/decreaseModSpeed` 并进来）。`deselectAllMods` 不在这里：归 43u。 */
export type SongSelectAction =
  | 'selectPrevious'
  | 'selectNext'
  | 'select'
  | 'activatePreviousSet'
  | 'activateNextSet'
  | 'expandPreviousGroup'
  | 'expandNextGroup'
  | 'toggleCurrentGroup'
  | 'toggleModSelection'
  | 'toggleBeatmapOptions'
  | 'selectNextRandom'
  | 'selectPreviousRandom'
  | 'absoluteScrollSongList'
  | 'increaseModSpeed'
  | 'decreaseModSpeed'

/** 不进改键表的四个键。名字取方向：`listStart` / `listEnd` = Home / End，`pagePrevious` / `pageNext` = PageUp / PageDown。 */
export type FixedKeyAction = 'listStart' | 'listEnd' | 'pagePrevious' | 'pageNext'

export type SongSelectKeyAction = SongSelectAction | FixedKeyAction

/** general 类（`globalKeyBindings`，`GlobalActionContainer.cs:87-94`）里本票用到的三个；其余在 songSelect 类（`:204-219`）。 */
const GENERAL_ACTIONS: ReadonlySet<SongSelectAction> = new Set<SongSelectAction>(['selectPrevious', 'selectNext', 'select'])

/**
 * 命中优先级，与官方默认表的声明顺序一致（general 类在前，songSelect 类按 `:204-215` 的顺序）。
 * 两个动作被绑到同一个组合上时取靠前的（与 `matchRandomAction` 的 Next 优先同一条口径）。
 */
const ACTION_PRIORITY: readonly SongSelectAction[] = [
  'selectPrevious',
  'selectNext',
  'select',
  'activatePreviousSet',
  'activateNextSet',
  'expandPreviousGroup',
  'expandNextGroup',
  'toggleCurrentGroup',
  'toggleModSelection',
  'selectNextRandom',
  'selectPreviousRandom',
  'toggleBeatmapOptions',
  'increaseModSpeed', // :217（22i）
  'decreaseModSpeed', // :218（22i）
  'absoluteScrollSongList', // 官方默认表里最后一条（`GlobalActionContainer.cs:219`），缺省未绑
]

/**
 * 单个物理键按下时会不会产生文字（⇒ 永远被常驻焦点的搜索框吃掉，到不了轮播；leader 裁定第 4 条）。
 * 字母、数字在 `PhysicalKey` 里是单字符；其余可打印键是名字（`space`、`semicolon`……），逐个列出。
 */
const TEXT_PRODUCING_KEYS: ReadonlySet<PhysicalKey> = new Set<PhysicalKey>([
  'space',
  'semicolon',
  'apostrophe',
  'quote',
  'comma',
  'period',
  'slash',
  'backslash',
  'bracketleft',
  'bracketright',
  'minus',
  'equal',
  'backquote',
])

function producesText(key: PhysicalKey): boolean {
  return key.length === 1 || TEXT_PRODUCING_KEYS.has(key)
}

/**
 * 这个槽位要不要丢弃：只有**一个**非修饰键、那个键会产生文字，且修饰键里没有 Ctrl / Alt（Shift 不改变「产生文字」，`textBoxKeys.ts` 的 `producesText` 同）。
 * 默认表里只有 Space 那条 Select（`GlobalActionContainer.cs:92`）；带 Ctrl / Alt 的槽位不产生文字，照常命中。
 * 这是 leader 裁定第 4 条「只有一个键、按下会产生文字的槽位一律丢弃」的取法：把「Shift+字母」也算进去，因为官方里它同样被搜索框当文字吃掉。
 */
function isTextProducingSlot(slot: Slot): boolean {
  if (slot === null) return false
  const nonModifiers = slot.keys.filter((k) => !MODIFIER_KEYS.includes(k))
  if (nonModifiers.length !== 1) return false
  if (slot.keys.includes('control') || slot.keys.includes('alt')) return false
  return producesText(nonModifiers[0]!)
}

/**
 * 一个槽位能不能被这次按键命中：先丢弃文字键槽位（选歌页自己的规则，见 `isTextProducingSlot`），再走全局快捷键共用的精确修饰键匹配
 * （`keybinds.ts` 的 `slotMatchesExactModifiers`：含触发键、所有成员都按着、修饰键**完全一致**；触发键本身是修饰键时只认纯修饰键的槽位，
 * 官方 `KeyBindingContainer.cs:239-247`，`pinned-framework-2026.629.0`）。
 * `matchRandomAction`（43h）与 `matchSongSelectAction` 共用这一份，修一处同步全部；精确修饰键那一段与游玩里的跳过前奏共用（16c S4b，裁定 F）。
 */
export function slotMatches(slot: Slot, pressedKeys: ReadonlySet<PhysicalKey>, triggerKey: PhysicalKey): boolean {
  if (slot === null || isTextProducingSlot(slot)) return false
  return slotMatchesExactModifiers(slot, pressedKeys, triggerKey)
}

/**
 * 按键 → 选歌页动作。general 与 songSelect 两个类别合成一张表：官方它们同属 `GlobalActionContainer`，谁的槽位命中都算。
 * 精确修饰键（Shift+↑ 不命中 SelectPrevious，Ctrl+↑ 是 IncreaseModSpeed，Ctrl+Enter 不命中任何绑定）、丢弃文字键槽位、
 * 玩家改过键就按改过的。
 *
 * 最后一道兜底是官方的写死特判（`Carousel.cs:463-475`）：触发键是 Enter / 小键盘 Enter、没有 Alt 时，
 * 即使没有任何绑定命中（Ctrl+Enter、Ctrl+Shift+Enter，或者玩家把 Select 改走了）也算 `select`。
 * Alt+Enter 在官方里先被框架绑成全屏切换（`FrameworkActionContainer.cs:20`），到不了轮播，所以排除；
 * Meta 不在 `PhysicalKey` 里，由守卫整体拦（`gateSongSelectKey`）。
 */
export function matchSongSelectAction(
  generalBindings: ReadonlyMap<string, readonly Slot[]>,
  songSelectBindings: ReadonlyMap<string, readonly Slot[]>,
  pressedKeys: ReadonlySet<PhysicalKey>,
  triggerKey: PhysicalKey,
): SongSelectAction | null {
  for (const action of ACTION_PRIORITY) {
    const slots = (GENERAL_ACTIONS.has(action) ? generalBindings : songSelectBindings).get(action)
    if (slots?.some((slot) => slotMatches(slot, pressedKeys, triggerKey))) return action
  }
  if ((triggerKey === 'enter' || triggerKey === 'numpadenter') && !pressedKeys.has('alt')) return 'select'
  return null
}

/**
 * `select` 是被**绑定**命中的（精确修饰键），还是只靠上面那条写死的 Enter 兜底命中的。
 * 官方两条路径的差别（第二段审查第 1 条）：绑定命中的 `Select` 在没有键盘选中项时落到 `SongSelect.OnPressed(Select)`，用全局选中开局（`SongSelect.cs:1038-1045`）；
 * 写死特判命中的（Ctrl+Enter 等）只走 `Carousel.activateSelection`，没有键盘选中项时返回 false、什么都不发生（`Carousel.cs:463-475`）。
 */
export function selectIsBound(generalBindings: ReadonlyMap<string, readonly Slot[]>, pressedKeys: ReadonlySet<PhysicalKey>, triggerKey: PhysicalKey): boolean {
  return generalBindings.get('select')?.some((slot) => slotMatches(slot, pressedKeys, triggerKey)) ?? false
}

/** 当前这次按键的「按住的键」集合：按住的非修饰键 + 事件上的三个修饰键 + 触发键本身。`held` 由调用方按 keydown / keyup / blur 维护。 */
export function pressedKeysOf(
  held: ReadonlySet<PhysicalKey>,
  triggerKey: PhysicalKey,
  modifiers: { readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly altKey: boolean },
): Set<PhysicalKey> {
  const pressed = new Set<PhysicalKey>(held)
  pressed.add(triggerKey)
  if (modifiers.shiftKey) pressed.add('shift')
  if (modifiers.ctrlKey) pressed.add('control')
  if (modifiers.altKey) pressed.add('alt')
  return pressed
}

// ---- 不进改键表的四个键 ------------------------------------------------------------------------------------

/**
 * Home / End / PageUp / PageDown → 动作，直接按 `event.code` 判（`inputEvents.ts` 不认识这几个键，也不该为它们扩表：会漏进改键界面的按键捕获）。
 *   · Home / End 是平台绑定，修饰键必须完全一致（框架 `GameHost.cs:1476-1477`）：任何修饰键按住都不命中（Shift+Home 是选区、Alt+Home 是 `Home` 动作）。
 *   · PageUp / PageDown 官方只看 `e.Key`（`Carousel.ScrollContainer.cs:140-146`），但 Ctrl / Alt / Meta 是浏览器自己的快捷键（切标签页等），按住时不吃；Shift 放行。
 */
export function matchFixedKey(event: { readonly code: string; readonly ctrlKey: boolean; readonly shiftKey: boolean; readonly altKey: boolean; readonly metaKey: boolean }): FixedKeyAction | null {
  const anyOtherModifier = event.ctrlKey || event.altKey || event.metaKey
  switch (event.code) {
    case 'Home':
      return !anyOtherModifier && !event.shiftKey ? 'listStart' : null
    case 'End':
      return !anyOtherModifier && !event.shiftKey ? 'listEnd' : null
    case 'PageUp':
      return anyOtherModifier ? null : 'pagePrevious'
    case 'PageDown':
      return anyOtherModifier ? null : 'pageNext'
    default:
      return null
  }
}

// ---- 动作路由 --------------------------------------------------------------------------------------------

/**
 * 每个动作恰好走一条路（`SongSelect.svelte` 按它分发，不再各写一遍 if 链）：
 *   · `queue`：进每帧合并槽（官方 `Scheduler.AddOnce`，`Carousel.cs:491-511` 与 `:320-323`）：↑/↓、←/→、Shift+←/→、PageUp/PageDown、Home/End。
 *   · `now`：同步执行（`Carousel.cs:463-475,481-482,514-541`）：Select（Enter 等）、ToggleCurrentGroup。
 *   · `footer`：页脚热键，调 `toggleFooterPanel(panel)`，`origin` 用默认的 `'other'`。
 *   · `random`：43h 的 `activateRandom(rewind)`。
 *   · `absoluteScroll`：43m-b 的按住键绝对滚动（按下在最近一次指针位置开始，松开结束；`Carousel.ScrollContainer.cs:171-191`）。
 *   · `modSpeed`：22i 的速度热键，`delta` 是官方 `SongSelect.cs:1047-1051` 传给 `ModSpeedHotkeyHandler.ChangeSpeed` 的 ±0.05（`src/mods/modSpeedHotkey.ts`）。
 */
export type KeyRoute =
  | { readonly route: 'queue'; readonly request: QueuedTraversal }
  | { readonly route: 'now'; readonly op: Extract<TraversalOp, { kind: 'select' | 'toggleGroup' }> }
  | { readonly route: 'footer'; readonly panel: 'mods' | 'options' }
  | { readonly route: 'random'; readonly rewind: boolean }
  | { readonly route: 'absoluteScroll' }
  | { readonly route: 'modSpeed'; readonly delta: number }

export function routeOf(action: SongSelectKeyAction): KeyRoute {
  switch (action) {
    case 'selectPrevious':
      return { route: 'queue', request: { kind: 'keyboard', dir: -1 } }
    case 'selectNext':
      return { route: 'queue', request: { kind: 'keyboard', dir: 1 } }
    case 'activatePreviousSet':
      return { route: 'queue', request: { kind: 'set', dir: -1 } }
    case 'activateNextSet':
      return { route: 'queue', request: { kind: 'set', dir: 1 } }
    case 'expandPreviousGroup':
      return { route: 'queue', request: { kind: 'group', dir: -1 } }
    case 'expandNextGroup':
      return { route: 'queue', request: { kind: 'group', dir: 1 } }
    case 'pagePrevious':
      return { route: 'queue', request: { kind: 'page', dir: -1 } }
    case 'pageNext':
      return { route: 'queue', request: { kind: 'page', dir: 1 } }
    case 'listStart':
      return { route: 'queue', request: { kind: 'edge', dir: -1 } }
    case 'listEnd':
      return { route: 'queue', request: { kind: 'edge', dir: 1 } }
    case 'select':
      return { route: 'now', op: { kind: 'select' } }
    case 'toggleCurrentGroup':
      return { route: 'now', op: { kind: 'toggleGroup' } }
    case 'toggleModSelection':
      return { route: 'footer', panel: 'mods' }
    case 'toggleBeatmapOptions':
      return { route: 'footer', panel: 'options' }
    case 'selectNextRandom':
      return { route: 'random', rewind: false }
    case 'selectPreviousRandom':
      return { route: 'random', rewind: true }
    case 'absoluteScrollSongList':
      return { route: 'absoluteScroll' }
    case 'increaseModSpeed':
      return { route: 'modSpeed', delta: 0.05 }
    case 'decreaseModSpeed':
      return { route: 'modSpeed', delta: -0.05 }
  }
}

// ---- 守卫 ------------------------------------------------------------------------------------------------

export type FooterPanelName = 'mods' | 'options' | null

/** 守卫要读的键盘事件字段（`TextKeyEventLike` 加两个）。 */
export interface GateEvent extends TextKeyEventLike {
  readonly defaultPrevented: boolean
  /** 按住不放的自动重复。 */
  readonly repeat: boolean
}

/** 事件目标：文本框 / 原生部件的判别字段（`KeyTargetLike`）加原生激活控件的判别字段。真实 `HTMLElement` 与单测里的普通对象都满足。 */
export interface GateTarget extends KeyTargetLike {
  readonly role?: string | null
  readonly href?: string | null
}

export interface GateContext {
  /** 事件目标。 */
  readonly target: GateTarget | null
  /** 事件目标在选歌页之内（`inSongSelectScope`）。 */
  readonly inScope: boolean
  /** 页脚面板：`null` = 没开。 */
  readonly footerPanel: FooterPanelName
  /** 独占输入的其他浮层：确认框、壳层浮层（设置页、点唱机）。页脚面板不折进来，它有自己的表。 */
  readonly blockingOverlay: boolean
  /** 开局中（`starting`）：DOM 才有的一段异步间隙，官方 `SelectAndRun` 是同帧推屏。 */
  readonly starting: boolean
}

/** `'pass'` = 不处理、也不 `preventDefault`；`'consume'` = 吃掉（`preventDefault`）但不触发动作；`'handle'` = 吃掉并执行。 */
export type GateDecision = 'pass' | 'consume' | 'handle'

/** 输入法组合中的键：判据同 `songSelectSearchFocus.ts` 的 `shouldForwardKey` 与 `textBoxKeys.ts` 的 `isComposing`。 */
export function isImeKeyEvent(event: Pick<TextKeyEventLike, 'isComposing' | 'keyCode' | 'key'>): boolean {
  return event.isComposing === true || event.keyCode === 229 || event.key === 'Process' || event.key === 'Dead'
}

/**
 * 浏览器会把 Enter 翻译成 `click()` 的元素：button、`[role=button|switch|checkbox|radio|menuitem]`、带 href 的 a、summary、
 * 复选框 / 单选 / 文件 / 按钮类 input。只看事件目标本身（键盘事件落在持有焦点的那个元素上）。
 */
export function isNativeActivationTarget(target: GateTarget | null | undefined): boolean {
  if (!target) return false
  const tag = (target.tagName ?? '').toUpperCase()
  if (tag === 'BUTTON' || tag === 'SUMMARY') return true
  if (tag === 'A') return target.href !== null && target.href !== undefined && target.href !== ''
  if (tag === 'INPUT') return ['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'image'].includes((target.type ?? 'text').toLowerCase())
  const role = target.role ?? null
  return role === 'button' || role === 'switch' || role === 'checkbox' || role === 'radio' || role === 'menuitem'
}

/** 重复键只 `preventDefault`、不执行：官方对 F1/F3（`ScreenFooterButton.cs:225-231`）、F2（`FooterButtonRandom.cs:144-146`）显式过滤 `Repeat`；遍历与激活不过滤（裁定第 3 条）。
 *  `absoluteScrollSongList` 也在这里：它是按住的键（`Carousel.ScrollContainer.cs:171-191` 按下开始、松开结束），自动重复不重新开始。 */
const REPEAT_CONSUMED: ReadonlySet<SongSelectKeyAction> = new Set<SongSelectKeyAction>(['toggleModSelection', 'toggleBeatmapOptions', 'selectNextRandom', 'selectPreviousRandom', 'absoluteScrollSongList'])

/**
 * 选歌页键盘守卫（leader 裁定 2026-10-18；报告 §2 输入表与 §4.5）。顺序与报告一致：
 * IME → 作用域 → `defaultPrevented` → 按动作的浮层表 → `starting` → `focusedControlHandlesKey` → 原生激活控件对 Select 让路。
 *   · IME：一切键都不处理、也不 `preventDefault`，把按键留给输入法（框架 `TextBox.cs:1210-1211`）。
 *   · Meta 按住：选歌页热键一律不触发（43h 的约定，`SongSelect.svelte:2390`；官方的 Super+Enter 会激活，是已登记的偏离，裁定第 12 条）。
 *   · Mods 浮层开着：官方 `OverlayContainer.BlockNonPositionalInput` 挡住轮播与遍历键；F1 由浮层自己处理 = 关闭（`ModSelectOverlay.cs:582-598`），
 *     F3 对应的页脚按钮此时被藏起、`Action` 不执行（`ScreenFooter.cs:256-266`、`ScreenFooterButton.cs:79-83`）。⇒ 只有 F1 通过。
 *   · Options 弹层开着：不挡键盘（43h 已定），遍历、Select、F1、F3、随机都照常；选中一变面板自己收（`FooterButtonOptions.cs:59-62`）。
 *   · 其它浮层（确认框、壳层）：独占输入，什么都不做。
 *   · `starting`：官方没有这段间隙；期间所有键都不处理，免得开局中途又改选中或再开一局。
 *   · `focusedControlHandlesKey`：搜索框让出方向键 / Home / End / Enter（`SearchTextBox.cs:21-64`、`FilterControl.cs:390,400-411`），
 *     原生部件处理无修饰键（`textBoxKeys.ts` 的 widget 分支，Q5 之后功能键穿过）。
 *   · 原生激活控件上的 Enter 让给浏览器（否则一次 Enter 既 `click()` 又走遍历激活，可能开局）；Shift+Enter 是 ToggleCurrentGroup，不让，照常处理并 `preventDefault`（拦下原生 click）。
 *   · 重复键：见 `REPEAT_CONSUMED`。
 */
export function gateSongSelectKey(action: SongSelectKeyAction, event: GateEvent, ctx: GateContext): GateDecision {
  if (isImeKeyEvent(event)) return 'pass'
  if (event.metaKey) return 'pass'
  if (!ctx.inScope) return 'pass'
  if (event.defaultPrevented) return 'pass'

  if (ctx.blockingOverlay) return 'pass'
  if (ctx.footerPanel === 'mods' && action !== 'toggleModSelection') return 'pass'

  if (ctx.starting) return 'pass'
  if (focusedControlHandlesKey(ctx.target, event)) return 'pass'
  if (action === 'select' && isNativeActivationTarget(ctx.target)) return 'pass'

  if (event.repeat && REPEAT_CONSUMED.has(action)) return 'consume'
  return 'handle'
}

// ---- 每帧合并槽 ------------------------------------------------------------------------------------------

/**
 * 每帧合并槽（官方 `Scheduler.AddOnce(traverseFromKey, op)`，`Carousel.cs:491-511`、`:320-323`；框架 `Scheduler.cs:341-365`）：
 * 同一帧里多次入槽只执行最后一次，而且只保留**一条**待办——官方所有遍历共用同一个 `traverseFromKey` 任务，
 * 所以一帧里「↓ 再 PageUp」只执行 PageUp，不是各保留一条。`queue` 覆盖、`take` 取出并清空。
 * `queue` 返回「入槽之前槽是空的」：为真时调用方要安排一次 rAF（槽里已有待办就说明这一帧已经排过了）。
 */
export interface TraversalSlot {
  queue(request: QueuedTraversal): boolean
  take(): QueuedTraversal | null
  readonly pending: QueuedTraversal | null
}

export function createTraversalSlot(): TraversalSlot {
  let pending: QueuedTraversal | null = null
  return {
    queue(request: QueuedTraversal): boolean {
      const wasEmpty = pending === null
      pending = request
      return wasEmpty
    },
    take(): QueuedTraversal | null {
      const request = pending
      pending = null
      return request
    },
    get pending(): QueuedTraversal | null {
      return pending
    },
  }
}
