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
// （`ModeRenderer.toModelInput` 对 taiko/catch/mania 三个模式现在**全部**恒返回 `null`——mania
// 曾经在 'down' 上返回一次鼠标点列猜测，25c 号票核实官方 `ManiaTouchInputArea`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/UI/ManiaTouchInputArea.cs` 只读核对）只处理
// `OnTouchDown`/`OnTouchUp`（真实触屏事件），不处理鼠标事件，且这个覆盖层本身只在
// `ManiaRulesetSetting.TouchOverlay` 开启时才挂载（`DrawableManiaRuleset.updateMobileLayout`）——
// 桌面键鼠玩家在官方实现里完全没有"点列"这回事，本仓不做官方没有的行为，见
// `ManiaPlayfieldRenderer.toModelInput` 头注释）。之所以不让这个文件按"当前是哪个模式"切换键位
// 作用域：一旦切换，键盘按下 taiko 的 D/F/J/K 会同时命中这里（若误把 taiko 键位也塞进来）与
// `TaikoPlayfieldRenderer` 自己的监听，造成同一次物理按键判两次——固定成 osu! 作用域从根上避免
// 这个冲突。
// ⚠️ **默认键位在键盘上不相交，但在鼠标按键上确实相交**：`OSU_DEFAULTS` 把 `leftButton`/
// `rightButton` 绑到 `{Z,mouseleft}`/`{X,mouseright}`，`TAIKO_DEFAULTS` 把 `centreLeft`/`rimLeft`
// 绑到 `{f,mouseleft}`/`{d,mouseright}`，catch 的 `dash` 绑到 `{Shift,mouseleft}`（均见
// `keybinds.ts`，逐字核对，不是推断）——鼠标左右键这一层天然重叠，不需要玩家手动改键就会撞上。
// 这条通道对 taiko/catch 的鼠标点击**同样会**产出一次 `'down'`；之所以不会造成同一次物理点击判
// 两次，是因为 `TaikoPlayfieldRenderer.toModelInput`/`CatchPlayfieldRenderer.toModelInput` 恒返回
// `null`（`Gameplay.svelte` 见 `null` 直接 return，不转发给 `ruleset.applyInput()`）——真正防御
// 这个重叠的是渲染器那一侧的契约，不是"键位不相交"这个已经不成立的假设。
//
// **25c 号票第 1 条：鼠标左右键"和弦"（同时按住）** ——W3C Pointer Events 规范
// （`inputEvents.ts` 头部引用出处，Level 4 草案 §3.1.1.1 = Level 2 §5.1.1.1）：同一指针上第二个
// 按键的按下/松开不产出重叠的
// `pointerdown`/`pointerup`，改由 `pointermove` 携带；`pointerup` 只在**最后一个**按键松开时发
// 一次。本文件与 `modes/catch/input.ts`/`TaikoPlayfieldRenderer.attachInput` 三处过去只看
// `e.button`（触发键索引），于是"先松开的按键"的松开事件永远等不到——`PointerButtonsTracker`
// （见下方）改为对比连续事件的 `e.buttons` 位掩码，与"哪个按键触发了这次事件"完全无关，
// 天然处理任意按键顺序的按下/松开；"按下只认发生在 `target` 内的事件，松开从任何地方都认"这条
// 判据由 `update(buttons, pressableBits)` 的 `pressableBits` 参数落实——`target` 上的
// `pointerdown`/`pointermove` 只传**这次事件本身变化的那一个按键**的位（`buttonIndexToButtonsBit(e.button)`，
// `button`=-1 时为 0），`window` 上的 `pointerup`/`pointercancel`/`pointermove` 传 `0`：同一个物理事件可能同时被 `window`（捕获阶段先到）与 `target` 两层监听器各消费一次，
// `update()` 对此是幂等的（第二次调用时掩码已经一致，不会产出重复的 pressed/released）。
//
// **`OsuRuleset.applyInput()` 把每一次 `'down'` 都当一次独立的命中尝试**（该文件 `applyInput`
// 正文：`kind==='down'` 时立即在圆圈里找最近的未判定目标去判定），这与官方
// `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs` `HitReceptor.OnPressed` 同一形状
// ——`OnPressed(KeyBindingPressEvent<OsuAction> e)` 由框架对**每一个新变为按下的动作**独立触发一次，
// 不管这一刻还有没有别的按键已经按着（`git show
// pinned-b11b274d:osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs` 只读核对）。
// ⇒ 这里**不能**把"已经有一个点击动作按着的时候，另一个点击动作新按下"吞掉不发 `'down'`——
// 那正是"左键点上一个圈，不放，紧接着右键点下一个圈"这个真实指法，吞掉就是漏判。`emit('down')`
// 因此对每一次新激活的点击动作都发一次，不做"从空到非空"的边沿门控；`emit('up')`
// 继续保持既有的"`activeClickActions` 清空才发一次"门控（`CursorTrack.recordDown` 在区间已开时
// 是幂等的，多发的 `'down'` 对它无害，但 `'up'` 提前发出会把还没结束的按下区间关掉，两者不对称，
// 不能同一套门控）。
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
import { physicalKeyFromKeyboardEvent, physicalKeysFromButtonsBitmask, buttonIndexToButtonsBit } from '../settings/inputEvents.ts'
import { getSetting, subscribeSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { OsuTouchInputMapper, OSU_TOUCH_LOCK_IN_DISTANCE_UNITS, type OsuTouchOutput } from '../modes/osu/touchInputMapper.ts'

export interface InputPress {
  /** 触发这次输入时，光标在 `target` 内的像素坐标（未经 `PlayfieldTransform` 换算）。 */
  canvasX: number
  canvasY: number
  /** 已按墙钟排队延迟回推、且已乘当前时钟速率的谱面时间。 */
  timeMs: number
  /** 'down' = 按下/点击；'move' = 光标移动（不改变按下状态）；'up' = 松开——见类头注释与
   *  `HeldActionTracker` 的"持有集合清空才发一次"语义。 */
  kind: 'down' | 'move' | 'up'
  /** 24b 号票：`kind === 'down'` 且这次新激活的点击动作恰好是 `leftButton`/`rightButton`
   *  之一时携带其 id——供 AL/SG 输入门在调用方把这次按下投给 `ruleset.applyInput()` 之前
   *  先按键的身份（不是坐标）判定放行/拦截（`inputBlockingGate.ts` 头注释"这是一个真实的接口
   *  缺口"，本字段就是补上它）。同一次物理键事件只可能新激活一个点击动作，未命中时为
   *  `undefined`。 */
  actionId?: string
}

export interface InputCaptureHandle {
  detach(): void
  /** 强制结束当前持有状态并补发一次 `'up'`（若确有持有中的动作）——暂停/失焦时使用，
   *  见 `Gameplay.svelte` `dispatch()` 头注释"暂停时必须先松手再关闸"。空操作（当前无持有）时
   *  不发任何事件。 */
  releaseAll(): void
}

/**
 * #159：触屏（`pointerType === 'touch'` 的指针）怎么进这条管线。不传（桌面）时触摸指针照旧当鼠标左键处理，行为与改动前逐字相同。
 * - `'ignore'`：触摸指针一律不进这条管线（mania 等有自己触屏层的模式）。
 * - `{ isDirectTouch }`：osu! 触屏——触摸指针交给 `OsuTouchInputMapper`（官方 `OsuTouchInputMapper` 的移植），它吐出的光标与左 / 右键
 *   走和鼠标、键盘同一套 `emit('down' / 'move' / 'up')` 与 `onActionRelease`；不经鼠标按键追踪，也不受 `mouseButtonsEnabledInGameplay` 影响
 *   （官方触屏不走 `MouseDownEvent`）。`isDirectTouch(画布 x, 画布 y, 谱面时间)`：落点上有没有还能判定的圆圈。
 */
export type InputCaptureTouchMode = 'ignore' | { readonly isDirectTouch: (canvasX: number, canvasY: number, timeMs: number) => boolean }

export interface InputCaptureOptions {
  readonly touch?: InputCaptureTouchMode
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
  private readonly activeActions = new Set<string>()

  /** 物理键按下。返回因此变为"激活"的动作列表——已经激活的动作再被另一个绑定它的物理键按下时，
   *  不会重复出现在返回值里（`matchActions` 本身对同一动作只命中一次，这里额外按"之前是否已激活"
   *  再去重一层）。已经按下的物理键重复调用（OS 自动重复未被上游过滤时）返回空数组。 */
  press(bindings: ReadonlyMap<string, readonly Slot[]>, key: PhysicalKey): string[] {
    if (this.heldKeys.has(key)) return []
    this.heldKeys.add(key)
    const hits = matchActions(bindings, this.heldKeys, key)
    const newlyActive: string[] = []
    for (const action of hits) {
      if (this.activeActions.has(action)) continue
      this.activeActions.add(action)
      newlyActive.push(action)
    }
    return newlyActive
  }

  /**
   * 物理键松开。返回因此变为"不再激活"的动作列表（见类头注释的"全部绑定它的物理键都已松开"判据）。
   *
   * **25c 号票第 3 条修复**：不再靠"记住哪个物理键触发了这个动作"（旧实现的 `contributors` 只把
   * `press()` 调用时的**触发键**记为贡献者）判断松开——一个多键组合（`chord('control','x')` 这类
   * 槽位内 AND 关系，不是槽位间 OR）里，先按下的成员松开时永远不是触发键，旧实现因此永远等不到它
   * 的松开，动作卡在"已激活"。改成松开后对每个仍激活的动作重新核对它**全部**绑定槽位：只要有
   * 一个槽位的全部成员依然按住，这个动作就还算按着（出处见类头注释 `KeyBindingContainer.OnReleased`
   * 判据），一个满足的槽位都没有了才释放——`bindings` 因此成为必需参数，四个调用方
   * （`InputCapture.ts` 本身、`modes/catch/input.ts`、`TaikoPlayfieldRenderer.attachInput`、
   * `modes/mania/input.ts`）一起改了签名。
   */
  release(bindings: ReadonlyMap<string, readonly Slot[]>, key: PhysicalKey): string[] {
    this.heldKeys.delete(key)
    const releasedActions: string[] = []
    for (const action of this.activeActions) {
      const slots = bindings.get(action)
      const stillSatisfied = slots?.some((slot) => slot !== null && slot.keys.every((k) => this.heldKeys.has(k))) ?? false
      if (!stillSatisfied) releasedActions.push(action)
    }
    for (const action of releasedActions) this.activeActions.delete(action)
    return releasedActions
  }

  /** 强制清空全部持有状态，返回此刻仍处于激活的全部动作——暂停/失焦补发松开用。 */
  releaseAll(): string[] {
    const active = [...this.activeActions]
    this.heldKeys.clear()
    this.activeActions.clear()
    return active
  }

  get isAnyHeld(): boolean {
    return this.heldKeys.size > 0
  }
}

/**
 * 鼠标"和弦"按键（同时按住多个鼠标键）追踪器——25c 号票第 1 条，判据与出处见本文件头注释、
 * `settings/inputEvents.ts` 头部引用的 W3C Pointer Events 规范（Level 4 草案 §3.1.1.1–§3.1.1.3 =
 * Level 2 §5.1.1.1–§5.1.1.3）。
 * 只对比连续事件的 `PointerEvent.buttons` 位掩码，与"哪个按键触发了这次事件"（`button` 字段）
 * 完全无关，天然覆盖任意按下/松开顺序。`InputCapture.ts`/`modes/catch/input.ts`/
 * `TaikoPlayfieldRenderer.attachInput` 三处共用同一份实现，不各写一份（票面原话）。
 */
export class PointerButtonsTracker {
  /** 我们已经据以行动过（真正调用过 `handlePress`）的物理鼠标键位掩码——不是"当前 `buttons`
   *  的最后一次快照"：两者的区别正是"target 外的按下不算数"这条判据的落点，见 `update()`。 */
  private actedMask = 0

  /**
   * 消费一次指针事件当前的 `buttons` 位掩码。`pressableBits`：这次事件**允许认定为新按下的位**——
   * `target` 上的 `pointerdown`/`pointermove` 传 `buttonIndexToButtonsBit(e.button)`（只有这次事件本身
   * 变化的那一个按键；`button`=-1 时为 0），`window` 上的 `pointerup`/`pointercancel`/`pointermove` 传 `0`。
   *
   * 不能放行 `buttons` 里所有尚未承认过的位（25c 核实方复现）：左键在 target 外按下、拖着进入 target
   * （`buttons`=1，`button`=-1），再在 target 内按右键（`buttons`=3，`button`=2）——若按"所有未承认过的位"
   * 认定新按下，那次发生在 target 外的左键按下会跟着右键一起被承认。
   *
   * 松开判据只看 `actedMask`（我们已经承认过的按下），不看这次事件本身报告的 `buttons` 里有没有
   * 我们没见过的位——一次 target 外发生的按下从未进入 `actedMask`，它的松开因此不会被这里吐出来
   * （票面原话"未在 target 内据以行动的按下，它的松开也不应该产出松开"）。同一个物理事件被
   * `window`（捕获阶段先到）与 `target`（捕获阶段后到）两层监听器各调用一次时，第二次调用看到的
   * `buttons` 与 `actedMask` 已经一致，两个返回数组都是空的——天然幂等，不需要调用方自己去重。
   */
  update(buttons: number, pressableBits: number): { pressed: PhysicalKey[]; released: PhysicalKey[] } {
    const releasedBits = this.actedMask & ~buttons
    this.actedMask &= ~releasedBits
    const newBits = buttons & pressableBits & ~this.actedMask
    this.actedMask |= newBits
    return { pressed: physicalKeysFromButtonsBitmask(newBits), released: physicalKeysFromButtonsBitmask(releasedBits) }
  }

  /** 强制清空——暂停/失焦/`pointercancel`（25c 号票第 4 条：cancel 等价于"全部按键已松开"）用，
   *  与 `HeldActionTracker.releaseAll()` 成对调用。 */
  reset(): void {
    this.actedMask = 0
  }
}

/**
 * 在 `target` 上挂判定输入监听。`onPress` 在捕获阶段的事件处理函数内**同步**调用——不得在这条
 * 路径上插入 Promise/setTimeout（全站既有不变量）。返回的 `detach()` 摘除全部监听，供
 * `Gameplay.svelte` 卸载时调用，不留下悬挂的全局事件监听器。
 *
 * `onActionRelease`（可选，24e 号票）：某个 *click* 动作（`leftButton`/
 * `rightButton`）单独松开时调用一次，传入这个动作的 id 与时间戳——供滑条头"打头键"规则
 * （`OsuRuleset` 的按键分别记区间）消费，是与 `emit('up', ...)` **并行**的独立信号，不是替代：
 * 后者只在 `activeClickActions` 清空（全部松开）时发一次，语义不变；这个回调在**每一次**单个
 * 点击动作退出激活时都调用一次（哪怕还有别的点击动作仍按着）——`releasedClickActions` 本来就是
 * 精确的"这次松开事件让哪些动作退出激活"集合，见下方 `handleRelease`。调用方只应在当前谱面是
 * osu! 时接这个回调。
 */
export function attachInputCapture(
  target: HTMLElement,
  clock: AudioClock,
  onPress: (press: InputPress) => void,
  onActionRelease?: (actionId: string, timeMs: number) => void,
  options: InputCaptureOptions = {},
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
  // #159：触点按着的点击动作（与上面键盘 / 鼠标的那份分开记；桌面下恒空）。'up' 要两份都空才发。
  const touchClickActions = new Set<string>()
  const touchMode = options.touch
  const touchMapper =
    typeof touchMode === 'object'
      ? new OsuTouchInputMapper(() => {
          const rect = target.getBoundingClientRect()
          return OSU_TOUCH_LOCK_IN_DISTANCE_UNITS * Math.min(rect.width / 1024, rect.height / 768)
        })
      : null
  /** 这次指针事件归触屏路径：传了 `touch` 选项且是触摸指针。 */
  const isTouchPointer = (e: PointerEvent): boolean => touchMode !== undefined && e.pointerType === 'touch'

  let bindings = resolveRulesetBindings(OSU_SCOPE, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
  const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (overrides) => {
    bindings = resolveRulesetBindings(OSU_SCOPE, overrides)
  })

  // 32b 号票：`mouseButtonsEnabledInGameplay`——官方 `RulesetInputManager.Handle()`
  // （`osu.Game/Rulesets/UI/RulesetInputManager.cs:139-145`）：`MouseDownEvent` 在
  // `mouseDisabled.Value` 为真时直接 `return true`（拦截，不下发）——**整个鼠标按下事件被拦，
  // 不是按动作过滤**：键盘（Z/X）不受影响。这里镜像同一形状：设置关闭时，鼠标来源的按键（
  // `PointerButtonsTracker` 产出的 `PhysicalKey`）一律不进入 `handleButtonsDiff`，键盘路径
  // （`onKeyDown`/`onKeyUp`）完全不读这个设置。
  let mouseButtonsEnabled = getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay)
  const unsubscribeMouseButtons = subscribeSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, (v) => {
    mouseButtonsEnabled = v
  })

  function updateCursor(clientX: number, clientY: number): void {
    const rect = target.getBoundingClientRect()
    lastCanvasX = clientX - rect.left
    lastCanvasY = clientY - rect.top
  }

  function emit(kind: InputPress['kind'], timeStampMs: number, actionId?: string, precomputedCorrectedMs?: number): void {
    // 24e 号票修复轮 2：`precomputedCorrectedMs`——`handleRelease` 需要让合并 'up' 与它同一次
    // 松开事件触发的 'actionUp'（`onActionRelease`）共用同一个 `correctedTrackTimeMs` 结果，
    // 不重新算一次（见该处注释）；其余调用方不传，行为不变。
    onPress({ canvasX: lastCanvasX, canvasY: lastCanvasY, timeMs: precomputedCorrectedMs ?? correctedTrackTimeMs(timeStampMs, clock), kind, actionId })
  }

  function handlePress(key: PhysicalKey | null, timeStampMs: number): void {
    if (key === null) return
    const newlyActive = tracker.press(bindings, key)
    const clickHits = newlyActive.filter((a) => CLICK_ACTIONS.has(a))
    if (clickHits.length === 0) return
    for (const action of clickHits) activeClickActions.add(action)
    // 每一次新激活的点击动作都发一次 'down'，不做"已经有别的按键按着就吞掉"的边沿门控——理由见
    // 文件头注释"25c 号票第 1 条"引用的 `OsuRuleset.applyInput`/`DrawableHitCircle.OnPressed` 一节。
    // 24b 号票：单个物理键事件只可能新激活一个点击动作（`leftButton`/`rightButton` 绑的默认物理键
    // 互不相交），`clickHits.length === 1` 时把它带上；理论上的多命中不携带身份，交由调用方按
    // 无门禁处理（与此前行为一致，不倒退）。
    emit('down', timeStampMs, clickHits.length === 1 ? clickHits[0] : undefined)
  }

  function handleRelease(key: PhysicalKey | null, timeStampMs: number): void {
    if (key === null) return
    const released = tracker.release(bindings, key)
    // 25c 号票第 5 条修复：只有这次松开确实让某个 *click* 动作退出激活，才有资格触发 'up' 门控——
    // 旧实现看 `released.length===0` 短路，但 `released` 可能只含 `smoke` 这类非点击动作（比如只按
    // 一下 C 又松开），那种情况下 `activeClickActions` 本来就是空的，旧代码仍然会因为
    // "activeClickActions.size===0" 为真而多发一次 'up'。
    const releasedClickActions = released.filter((a) => CLICK_ACTIONS.has(a))
    if (releasedClickActions.length === 0) return
    for (const action of releasedClickActions) activeClickActions.delete(action)
    // 24e 号票：`onActionRelease` 与下面的合并 `'up'` 门控是两条独立信号，这里先发精确的
    // 单动作松开——每一个真的退出激活的动作都通知一次，不管 `activeClickActions` 是否清空
    // （"另一个键仍按着"正是打头键规则需要区分的场景）。
    // 24e 号票修复轮 2：`correctedTrackTimeMs` 只算这一次、下面的合并 `'up'`（如果要发）复用同一个
    // 值——两次分别调用各自读一次内部时钟，微秒级漂移会让同一次松开事件产生的合并 'up' 与
    // 'actionUp' 在回放录制里的相对顺序与现场投递顺序不一致（核实方核出过 0.1ms 的确定性顺序差，
    // 见 `.tmp/24e-verify-r1.md` 第 4 节）。
    const correctedMs = correctedTrackTimeMs(timeStampMs, clock)
    for (const action of releasedClickActions) if (!touchClickActions.has(action)) onActionRelease?.(action, correctedMs)
    // "'up' 只在持有集合清空时发一次"（25b 号票正文第 1 条）：`CursorTrack` 只有一条按下区间栈、
    // 不区分具体按键，握着 Z 再点一下 X 然后只松开 X，不能把区间闭掉——但这里的"持有集合"必须是
    // `activeClickActions`（只数 `leftButton`/`rightButton`），不能是 `tracker.isAnyHeld`（见上方
    // `activeClickActions` 声明处注释：那会被同时按着的 `smoke` 污染）。
    if (activeClickActions.size === 0 && touchClickActions.size === 0) emit('up', timeStampMs, undefined, correctedMs)
  }

  /** #159：触点按下一个点击动作。这个动作已经被别的来源按着时不再发 'down'（与键盘的「已激活不重复触发」同一判据）。 */
  function pressTouchAction(action: string, timeStampMs: number): void {
    const already = activeClickActions.has(action) || touchClickActions.has(action)
    touchClickActions.add(action)
    if (!already) emit('down', timeStampMs, action)
  }

  /** #159：触点松开一个点击动作——与 `handleRelease` 同形：先发单动作松开，两份持有集合都空了再发合并 'up'，共用一次时间换算。 */
  function releaseTouchAction(action: string, timeStampMs: number): void {
    if (!touchClickActions.delete(action)) return
    if (activeClickActions.has(action)) return
    const correctedMs = correctedTrackTimeMs(timeStampMs, clock)
    onActionRelease?.(action, correctedMs)
    if (activeClickActions.size === 0 && touchClickActions.size === 0) emit('up', timeStampMs, undefined, correctedMs)
  }

  function applyTouchOutputs(outputs: readonly OsuTouchOutput[], timeStampMs: number): void {
    for (const o of outputs) {
      if (o.kind === 'cursor') {
        lastCanvasX = o.x
        lastCanvasY = o.y
        emit('move', timeStampMs)
      } else if (o.kind === 'press') pressTouchAction(o.action, timeStampMs)
      else releaseTouchAction(o.action, timeStampMs)
    }
  }

  function touchPoint(e: PointerEvent): { x: number; y: number } {
    const rect = target.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  function onTouchDown(e: PointerEvent): void {
    if (touchMapper === null || typeof touchMode !== 'object') return
    const { x, y } = touchPoint(e)
    const direct = touchMode.isDirectTouch(x, y, correctedTrackTimeMs(e.timeStamp, clock))
    applyTouchOutputs(touchMapper.down(e.pointerId, x, y, direct), e.timeStamp)
  }

  function onTouchMove(e: PointerEvent): void {
    if (touchMapper === null) return
    const { x, y } = touchPoint(e)
    applyTouchOutputs(touchMapper.move(e.pointerId, x, y), e.timeStamp)
  }

  function onTouchUp(e: PointerEvent): void {
    if (touchMapper === null) return
    applyTouchOutputs(touchMapper.up(e.pointerId), e.timeStamp)
  }

  const pointerButtons = new PointerButtonsTracker()

  function handleButtonsDiff(diff: { pressed: PhysicalKey[]; released: PhysicalKey[] }, timeStampMs: number): void {
    // 先处理松开、再处理按下：同一个 `buttons` 掩码对比不可能让同一个物理键同时出现在两个数组里
    // （构造上互斥），这里的先后顺序只是"看起来更符合直觉"，不影响正确性。
    for (const key of diff.released) handleRelease(key, timeStampMs)
    for (const key of diff.pressed) handlePress(key, timeStampMs)
  }

  function onPointerMove(e: PointerEvent): void {
    if (isTouchPointer(e)) {
      onTouchMove(e)
      return
    }
    updateCursor(e.clientX, e.clientY)
    emit('move', e.timeStamp)
    // target 内：既是光标位置来源，也可能是"和弦"按下的合法来源——但只认**这次事件本身变化的那一个
    // 按键**（`buttonIndexToButtonsBit(e.button)`），不是 `buttons` 里所有尚未承认过的位。两处复核缺口：
    // ① 某个鼠标键在 `target` **外**按下（那次 `pointerdown` 从未落在 `target` 上），随后玩家把仍按住
    // 的指针拖进 `target`，浏览器会在 `target` 上补一次 `pointermove`（`buttons` 非零）。W3C Pointer
    // Events Level 4 草案 §3.1.1.2（= Level 2 §5.1.1.2）："`button`=-1" 表示"自上一次事件以来按键状态
    // 没有变化"——此时可认定的位是 0，"拖入"不会被误判成一次 target 内按下。
    // ② 接着在 `target` 内按右键（`buttons`=3，`button`=2）：若放行所有未承认过的位，那次发生在
    // target 外的左键按下会跟着右键一起被承认（25c 核实方复现）；只放行 `button` 对应的位 2，左键
    // 始终不进 `actedMask`，它的松开也不会被吐出来。
    handleButtonsDiff(pointerButtons.update(e.buttons, mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
  }

  /** window 级别的 `pointermove`：光标已经移出 `target`，仍然可能携带"和弦"松开（票面原话
   *  "松开从任何地方都认"）——`pressableBits=0`，绝不据此认定新按下。真实浏览器里这个监听器
   *  与 `onPointerMove` 会对同一个落在 `target` 内的事件各触发一次（`window` 的捕获阶段监听器
   *  先到），`PointerButtonsTracker.update()` 对此幂等，不会重复处理。 */
  function onWindowPointerMove(e: PointerEvent): void {
    if (isTouchPointer(e)) return
    handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
  }

  function onPointerDown(e: PointerEvent): void {
    if (isTouchPointer(e)) {
      onTouchDown(e)
      return
    }
    updateCursor(e.clientX, e.clientY)
    // `e.buttons` 兜底 `e.button`：见 `inputEvents.ts` 的 `buttonIndexToButtonsBit` 头注释——
    // 真实 `pointerdown` 的 `buttons` 不可能是 0，只有历史遗留的"只填 `button` 不填 `buttons`"
    // 合成事件（`tests/gameplay-osu-tracer.spec.ts` 等）才会撞到这个分支，兜底之后这些用例的
    // 判定输入不受"和弦"重写影响。`pressableBits` 与 `onPointerMove` 同一判据：只放行 `button` 对应的位。
    // 32b 号票：`mouseButtonsEnabled` 为假时 `pressableBits` 恒 0——镜像官方"整个 MouseDownEvent
    // 被拦截，不下发"（见上方设置读取处注释），这次按下永远不会进 `actedMask`，因此也不会有
    // 对应的松开被吐出来（与 target 外按下的既有处理同一形状）。
    handleButtonsDiff(pointerButtons.update(e.buttons !== 0 ? e.buttons : buttonIndexToButtonsBit(e.button), mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
  }

  function onPointerUp(e: PointerEvent): void {
    if (isTouchPointer(e)) {
      onTouchUp(e)
      return
    }
    handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
  }

  function onPointerCancel(e: PointerEvent): void {
    if (isTouchPointer(e)) {
      onTouchUp(e)
      return
    }
    // 25c 号票第 4 条：cancel 等价于"全部按键已松开"，不读 e.buttons。
    handleButtonsDiff({ pressed: [], released: pointerButtons.update(0, 0).released }, e.timeStamp)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return // 系统按键重复（长按触发的连续 keydown）不是玩家的新一次判定输入
    handlePress(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  function onKeyUp(e: KeyboardEvent): void {
    handleRelease(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  function forceReleaseAll(timeStampMs: number): void {
    const wasClickHeld = activeClickActions.size > 0 || touchClickActions.size > 0
    tracker.releaseAll()
    pointerButtons.reset()
    activeClickActions.clear()
    touchMapper?.releaseAll()
    touchClickActions.clear()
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
  // 永远为真、转盘会在没按住的时候继续累计旋转（25b 号票正文第 1 条）。`onWindowPointerMove`
  // 同一条理由（25c 号票第 1 条）：画布外发生的"和弦"松开也要认。
  window.addEventListener('pointermove', onWindowPointerMove, true)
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
      window.removeEventListener('pointermove', onWindowPointerMove, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerCancel, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      unsubscribeOverrides()
      unsubscribeMouseButtons()
    },
  }
}
