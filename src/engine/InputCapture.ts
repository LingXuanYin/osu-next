// 判定类输入的唯一入口：捕获阶段监听、无节流、同步分发（16 号票正文："输入不得插入异步"）。
// 只负责"用户按了一下/移动/松开"这件事本身与它对应的修正后谱面时间——不认识任何具体模式的判定
// 逻辑，调用方（`Gameplay.svelte`）把回调里的画布像素坐标喂给各模式渲染器的 `toModelInput()`
// 换算成判定坐标，再交给当前 `ModeRuleset.applyInput()`。
//
// 25b 号票：**这个文件本质上是"osu! 风格的通用点击管线"**，键位固定读 osu! 的
// `leftButton`/`rightButton` 两个动作（`smoke` 故意排除——按 C 点亮烟雾不应该触发一次判定输入）。
// taiko/catch/mania 的真实判定输入现在各自走 `registry.ts` 的 `attachModeSpecificInput()`
// （taiko 是 `TaikoPlayfieldRenderer.attachInput()`，catch 是 `modes/catch/input.ts`，mania 是新增
// 的 `modes/mania/input.ts`），这里对它们而言只是"点击也能触发一次 'down'"的降级后备通道
// （`ModeRenderer.toModelInput` 对 mania 在 'move'/'up' 上恒返回 `null`，taiko/catch 恒返回
// `null`——见该文件头注释）。之所以不让这个文件按"当前是哪个模式"切换键位作用域：一旦切换，
// 键盘按下 taiko 的 D/F/J/K 会同时命中这里（若误把 taiko 键位也塞进来）与 `TaikoPlayfieldRenderer`
// 自己的监听，造成同一次物理按键判两次——固定成 osu! 作用域从根上避免这个冲突。
// ⚠️ **默认键位在键盘上不相交，但在鼠标按键上确实相交**：`OSU_DEFAULTS` 把 `leftButton`/
// `rightButton` 绑到 `{Z,mouseleft}`/`{X,mouseright}`，`TAIKO_DEFAULTS` 把 `centreLeft`/`rimLeft`
// 绑到 `{f,mouseleft}`/`{d,mouseright}`，catch 的 `dash` 绑到 `{Shift,mouseleft}`（均见
// `keybinds.ts`，逐字核对，不是推断）——鼠标左右键这一层天然重叠，不需要玩家手动改键就会撞上。
// 这条通道对 taiko/catch 的鼠标点击**同样会**产出一次 `'down'`；之所以不会造成同一次物理点击判
// 两次，是因为 `TaikoPlayfieldRenderer.toModelInput`/`CatchPlayfieldRenderer.toModelInput` 恒返回
// `null`（`Gameplay.svelte` 见 `null` 直接 return，不转发给 `ruleset.applyInput()`）——真正防御
// 这个重叠的是渲染器那一侧的契约，不是"键位不相交"这个已经不成立的假设。
//
// **派发延迟回推**（16 号票正文，实测队列延迟均值 9.5ms / p99 38.2ms，恒为迟到）：浏览器把物理
// 输入事件排进事件循环到 JS 处理函数真正执行之间有墙钟延迟，`event.timeStamp` 与
// `performance.now()` 同一基准（DOMHighResTimeStamp，相对同一个 time origin），两者之差就是这段
// 排队延迟。这段延迟是**墙钟毫秒**，而判定读的时钟走的是**谱面毫秒**，必须乘以当前时钟速率才能
// 换算——DT/HT 之类改变播放速率的 mod 落地后，1 墙钟毫秒不再等于 1 谱面毫秒。`correctedTrackTimeMs`
// 导出给 `TaikoPlayfieldRenderer.attachInput()`/`modes/catch/input.ts`/`modes/mania/input.ts`
// 复用——"同一份时间戳修正"，不是各自重新发明一份近似（25b 号票正文第 4 条对 taiko 的要求）。
//
// 光标位置单独用 `pointermove`（含 `pointerdown` 自身携带的坐标）跟踪：键盘按键（Z/X，对应官方
// K1/K2 默认键位）不自带屏幕坐标，官方判定用的是"按下瞬间光标在哪"，不是"键盘事件发生在哪"。

import type { AudioClock } from './AudioClock.ts'
import { resolveRulesetBindings, matchActions, type RulesetScope, type Slot, type PhysicalKey } from '../settings/keybinds.ts'
import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton } from '../settings/inputEvents.ts'
import { getSetting, subscribeSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

export interface InputPress {
  /** 触发这次输入时，光标在 `target` 内的像素坐标（未经 `PlayfieldTransform` 换算）。 */
  canvasX: number
  canvasY: number
  /** 已按墙钟排队延迟回推、且已乘当前时钟速率的谱面时间。 */
  timeMs: number
  /** 'down' = 按下/点击；'move' = 光标移动（不改变按下状态）；'up' = 松开——见类头注释与
   *  `HeldActionTracker` 的"持有集合清空才发一次"语义。 */
  kind: 'down' | 'move' | 'up'
}

export interface InputCaptureHandle {
  detach(): void
  /** 强制结束当前持有状态并补发一次 `'up'`（若确有持有中的动作）——暂停/失焦时使用，
   *  见 `Gameplay.svelte` `dispatch()` 头注释"暂停时必须先松手再关闸"。空操作（当前无持有）时
   *  不发任何事件。 */
  releaseAll(): void
}

/** osu! 判定动作里真正对应"点一下"的两个——`smoke` 特意排除，见文件头注释。 */
const CLICK_ACTIONS: ReadonlySet<string> = new Set(['leftButton', 'rightButton'])
const OSU_SCOPE: RulesetScope = { ruleset: 'osu', variant: 1 }

/** 墙钟排队延迟回推公式——见文件头注释，导出供 taiko/catch/mania 的输入模块复用同一份。 */
export function correctedTrackTimeMs(eventTimeStampMs: number, clock: AudioClock): number {
  const nowWallMs = performance.now()
  const queueDelayMs = Math.max(0, nowWallMs - eventTimeStampMs)
  return clock.getCurrentTimeMs() - queueDelayMs * clock.currentRate
}

/**
 * 通用的"物理键 → 动作，按 `SimultaneousBindingMode.Unique` 语义追踪持有状态"追踪器——出处
 * `osu.Framework/Input/Bindings/KeyBindingContainer.cs`（`pinned-framework-2026.629.0`，只读
 * `git show` 核对）：一个动作可能绑定多个物理键（比如 catch `moveLeft = {Z, ←}`），**只有当
 * 绑定给它的全部物理键都已经松开，才算这个动作松开**（`OnReleased` 判据
 * `pressedBindings.All(b => action != released)`）；按下则是"任意一个绑定它的物理键按下就算，
 * 但同一个动作重复按下不重复触发 press"。四个模式的 `RulesetInputManager` 全部用这个模式
 * （`TaikoInputManager`/`CatchInputManager`/`ManiaInputManager`/`OsuKeyBindingContainer` 逐一
 * `git show` 核对过），所以本仓的按键判定管线（本文件 + `TaikoPlayfieldRenderer.attachInput` +
 * `modes/catch/input.ts` + `modes/mania/input.ts`）共用这一份实现，不各自重新发明。
 */
export class HeldActionTracker {
  private readonly heldKeys = new Set<PhysicalKey>()
  private readonly contributors = new Map<string, Set<PhysicalKey>>()

  /** 物理键按下。返回因此变为"激活"的动作列表——已经激活的动作再被另一个绑定它的物理键按下时，
   *  不会重复出现在返回值里（`matchActions` 本身对同一动作只命中一次，这里额外按"之前是否已激活"
   *  再去重一层）。已经按下的物理键重复调用（OS 自动重复未被上游过滤时）返回空数组。 */
  press(bindings: ReadonlyMap<string, readonly Slot[]>, key: PhysicalKey): string[] {
    if (this.heldKeys.has(key)) return []
    this.heldKeys.add(key)
    const hits = matchActions(bindings, this.heldKeys, key)
    const newlyActive: string[] = []
    for (const action of hits) {
      let set = this.contributors.get(action)
      const wasActive = Boolean(set && set.size > 0)
      if (!set) {
        set = new Set()
        this.contributors.set(action, set)
      }
      set.add(key)
      if (!wasActive) newlyActive.push(action)
    }
    return newlyActive
  }

  /** 物理键松开。返回因此变为"不再激活"的动作列表（见类头注释的"全部绑定它的物理键都已松开"判据）。 */
  release(key: PhysicalKey): string[] {
    this.heldKeys.delete(key)
    const releasedActions: string[] = []
    for (const [action, set] of this.contributors) {
      if (!set.has(key)) continue
      set.delete(key)
      if (set.size === 0) releasedActions.push(action)
    }
    for (const action of releasedActions) this.contributors.delete(action)
    return releasedActions
  }

  /** 强制清空全部持有状态，返回此刻仍处于激活的全部动作——暂停/失焦补发松开用。 */
  releaseAll(): string[] {
    const active = [...this.contributors.keys()]
    this.heldKeys.clear()
    this.contributors.clear()
    return active
  }

  get isAnyHeld(): boolean {
    return this.heldKeys.size > 0
  }
}

/**
 * 在 `target` 上挂判定输入监听。`onPress` 在捕获阶段的事件处理函数内**同步**调用——不得在这条
 * 路径上插入 Promise/setTimeout（全站既有不变量）。返回的 `detach()` 摘除全部监听，供
 * `Gameplay.svelte` 卸载时调用，不留下悬挂的全局事件监听器。
 *
 * `onAction`（可选）在一次按下**确实**命中 `leftButton`/`rightButton` 时额外调用一次，
 * 传入命中的动作 id——供按键计数器（`KeyCounterStore`）消费；调用方只应在当前谱面是 osu! 时接这个
 * 回调（其余模式的按键计数走各自的 `attachModeSpecificInput` 通道，避免同一次物理按键被两条通道
 * 重复计数——见 `Gameplay.svelte` 接线处的注释）。
 */
export function attachInputCapture(
  target: HTMLElement,
  clock: AudioClock,
  onPress: (press: InputPress) => void,
  onAction?: (actionId: string) => void,
): InputCaptureHandle {
  let lastCanvasX = 0
  let lastCanvasY = 0
  const tracker = new HeldActionTracker()
  // `tracker.isAnyHeld` 覆盖**任何**已绑定物理键（包括 `smoke`——它也在 osu! 动作表里，只是不在
  // `CLICK_ACTIONS`），不能拿它当"'up' 该不该发"的判据：握着 C（smoke）点一下 Z 再松开 Z，
  // `heldKeys` 里还留着 C，`tracker.isAnyHeld` 仍为真，会把本该发的 `'up'` 吞掉——转盘/滑条从此
  // 卡在"一直按住"。这里单独维护"当前有哪些 *click* 动作处于激活态"，只在这个集合清空时才发
  // `'up'`，与 `smoke` 是否还按着无关。
  const activeClickActions = new Set<string>()

  let bindings = resolveRulesetBindings(OSU_SCOPE, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
  const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (overrides) => {
    bindings = resolveRulesetBindings(OSU_SCOPE, overrides)
  })

  function updateCursor(clientX: number, clientY: number): void {
    const rect = target.getBoundingClientRect()
    lastCanvasX = clientX - rect.left
    lastCanvasY = clientY - rect.top
  }

  function emit(kind: InputPress['kind'], timeStampMs: number): void {
    onPress({ canvasX: lastCanvasX, canvasY: lastCanvasY, timeMs: correctedTrackTimeMs(timeStampMs, clock), kind })
  }

  function handlePress(key: PhysicalKey | null, timeStampMs: number): void {
    if (key === null) return
    const newlyActive = tracker.press(bindings, key)
    const clickHits = newlyActive.filter((a) => CLICK_ACTIONS.has(a))
    if (clickHits.length === 0) return
    for (const action of clickHits) activeClickActions.add(action)
    emit('down', timeStampMs)
    for (const action of clickHits) onAction?.(action)
  }

  function handleRelease(key: PhysicalKey | null, timeStampMs: number): void {
    if (key === null) return
    const released = tracker.release(key)
    if (released.length === 0) return
    for (const action of released) activeClickActions.delete(action)
    // "'up' 只在持有集合清空时发一次"（25b 号票正文第 1 条）：`CursorTrack` 只有一条按下区间栈、
    // 不区分具体按键，握着 Z 再点一下 X 然后只松开 X，不能把区间闭掉——但这里的"持有集合"必须是
    // `activeClickActions`（只数 `leftButton`/`rightButton`），不能是 `tracker.isAnyHeld`（见上方
    // `activeClickActions` 声明处注释：那会被同时按着的 `smoke` 污染）。
    if (activeClickActions.size === 0) emit('up', timeStampMs)
  }

  function onPointerMove(e: PointerEvent): void {
    updateCursor(e.clientX, e.clientY)
    emit('move', e.timeStamp)
  }

  function onPointerDown(e: PointerEvent): void {
    updateCursor(e.clientX, e.clientY)
    handlePress(physicalKeyFromMouseButton(e.button), e.timeStamp)
  }

  function onPointerUp(e: PointerEvent): void {
    handleRelease(physicalKeyFromMouseButton(e.button), e.timeStamp)
  }

  function onPointerCancel(e: PointerEvent): void {
    handleRelease(physicalKeyFromMouseButton(e.button), e.timeStamp)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return // 系统按键重复（长按触发的连续 keydown）不是玩家的新一次判定输入
    handlePress(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  function onKeyUp(e: KeyboardEvent): void {
    handleRelease(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  function forceReleaseAll(timeStampMs: number): void {
    const wasClickHeld = activeClickActions.size > 0
    tracker.releaseAll()
    activeClickActions.clear()
    if (wasClickHeld) emit('up', timeStampMs)
  }

  function onBlur(): void {
    // 切窗口时手是松的：清空持有集合并补发一次 'up'（25b 号票正文第 1 条）。没有真实 DOM 事件
    // 可用的 timeStamp，用当前墙钟时刻近似——`correctedTrackTimeMs` 据此算出的排队延迟为 0，
    // 等价于"这一刻立即生效"。
    forceReleaseAll(performance.now())
  }

  // 捕获阶段（第三个参数 true）：不依赖冒泡路径上是否有元素 stopPropagation。
  target.addEventListener('pointermove', onPointerMove, true)
  target.addEventListener('pointerdown', onPointerDown, true)
  // pointerup/keyup 挂 window，不是 target：在画布外松手也必须闭合区间，否则 `isDownAt()`
  // 永远为真、转盘会在没按住的时候继续累计旋转（25b 号票正文第 1 条）。
  window.addEventListener('pointerup', onPointerUp, true)
  window.addEventListener('pointercancel', onPointerCancel, true)
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', onBlur)

  return {
    releaseAll(): void {
      forceReleaseAll(performance.now())
    },
    detach() {
      target.removeEventListener('pointermove', onPointerMove, true)
      target.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerCancel, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      unsubscribeOverrides()
    },
  }
}
