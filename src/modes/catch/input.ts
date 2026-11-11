// catch 是"输入自挂"的模式（`.scratch/rebuild/drafts/03-catch.md` §2.5）：不走
// `src/engine/InputCapture.ts` 那条"点击→`applyInput`"的判定输入管线（那条管线是给一次性判定
// 事件设计的，osu! 的命中圈是"某一帧发生了一次点击"），catch 需要的是"左移/右移/冲刺"三个**持续
// 按住**的离散动作状态，形状完全不同。这里自己监听键盘/鼠标，维护三个持有状态，每次状态变化时
// 同步调用 `ruleset.applyInput()`——同样遵守全站"输入路径不得插入 Promise/setTimeout"的不变量
// （捕获阶段同步分发，与 `InputCapture.ts` 的写法一致，只是监听的事件类型不同）。
//
// 25b 号票：本文件由 `src/modes/registry.ts` 的 `attachModeSpecificInput('catch', ...)` 挂载，
// `Gameplay.svelte` 不再需要认识 catch 的存在（"游玩屏不 import 任何具体模式"，见
// `ModeRenderer.ts` 头注释）——`CatchPlayfieldRenderer.toModelInput` 现在恒返回 `null`，见该文件
// 头注释；本文件才是唯一真正驱动接盘移动的通道。
//
// 键位不再硬编码：读 32 号票的 `resolveRulesetBindings(catchScope, overrides)` + `matchActions`
// + `HeldActionTracker`（`InputCapture.ts` 导出，"同一份"追踪按下/松开语义，见该文件类头注释），
// 覆盖值订阅 `SETTINGS_SCHEMA.rulesetKeyBindingOverrides` 的变化。默认键位对照
// `.scratch/rebuild/drafts/03-catch.md` §2.5 的 Q15 裁定 = `keybinds.ts` 的 `CATCH_DEFAULTS`
// （官方 `CatchRuleset.cs.GetDefaultKeyBindings`：MoveLeft = {Z, ←}、MoveRight = {X, →}、
// Dash = {Shift, 鼠标左键}）。
//
// **多键位一个动作的松开语义**：官方 `CatchInputManager` 用 `SimultaneousBindingMode.Unique`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Catch/CatchInputManager.cs` 核对），
// `HeldActionTracker` 已经实现了这条判据（"绑定给它的全部物理键都松开才算松开"），本文件不需要
// 自己再判一次。
//
// **25c 号票第 1 条**：Dash 默认绑了鼠标左键，与 osu! 的 `leftButton`（同样是 mouseleft）在物理键
// 层面天然重叠，但更根本的问题是鼠标"和弦"——同时按住左键（Dash）与另一个鼠标键时，浏览器不再
// 为第二个键单独发 `pointerdown`/`pointerup`（`InputCapture.ts` 头注释同一条 W3C 出处），旧实现
// 只看 `e.button` 会漏掉这类变化，Dash 卡在"一直按住"。改用 `PointerButtonsTracker`
// （`InputCapture.ts` 导出，三处共用同一份实现）对比 `buttons` 位掩码——`target` 上新增
// `pointermove` 监听（本来没有，因为 catch 不需要光标位置，这里只用它来发现"和弦"按下/松开）。

import type { CatchRuleset } from './CatchRuleset.ts'
import { resolveRulesetBindings, type RulesetScope } from '../../settings/keybinds.ts'
import { physicalKeyFromKeyboardEvent, buttonIndexToButtonsBit } from '../../settings/inputEvents.ts'
import { getSetting, subscribeSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { correctedTrackTimeMs, HeldActionTracker, PointerButtonsTracker } from '../../engine/InputCapture.ts'
import type { AudioClock } from '../../engine/AudioClock.ts'

export interface CatchInputHandle {
  detach(): void
  /** 强制松开当前所有持有中的动作（暂停/失焦时用）——`Gameplay.svelte` 在真正把 `playState`
   *  转出 `'playing'` 之前调用，见该文件 `dispatch()` 头注释"暂停时必须先松手再关闸"。 */
  releaseAll(): void
}

const CATCH_SCOPE: RulesetScope = { ruleset: 'catch', variant: 1 }

/**
 * 在 `target` 上挂 catch 自己的键盘/鼠标监听，维护左移/右移/冲刺三个持有状态，每次变化同步
 * 调用 `ruleset.applyInput()`。按键计数不在这里：计数器由 ruleset 的输入通知喂（25e，`Gameplay.svelte`）。
 */
export function attachCatchInput(target: HTMLElement, clock: AudioClock, ruleset: CatchRuleset): CatchInputHandle {
  const tracker = new HeldActionTracker()
  let bindings = resolveRulesetBindings(CATCH_SCOPE, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
  const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (overrides) => {
    bindings = resolveRulesetBindings(CATCH_SCOPE, overrides)
  })

  // 修复轮 3（核实方 F2）：`mouseButtonsEnabledInGameplay`——官方 `RulesetInputManager.Handle()`
  // （`osu.Game/Rulesets/UI/RulesetInputManager.cs:140-146`，逐行核对）整个拦下 `MouseDownEvent`，
  // 四 ruleset 共用同一基类；catch 默认键位含鼠标左键（dash 第二槽位），之前完全没读这个设置。
  // 关闭时鼠标来源的按键不进入 `pressableBits`，键盘不受影响（同 `InputCapture.ts`/taiko 的处理）。
  let mouseButtonsEnabled = getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay)
  const unsubscribeMouseButtons = subscribeSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, (v) => {
    mouseButtonsEnabled = v
  })

  function dispatch(action: string, pressed: boolean, timeStampMs: number): void {
    // 22g：RX（`CatchModRelax.cs:55-60`）的 `MouseInputHelper.OnPressed` 吃掉所有 catch 动作——接盘只由鼠标位置控制（`CatchPlayfieldRenderer.toModelInput`），键盘与冲刺不派发。
    if (ruleset.relaxMouse) return
    ruleset.applyInput({ action: action as 'moveLeft' | 'moveRight' | 'dash', pressed, timeMs: correctedTrackTimeMs(timeStampMs, clock) })
  }

  function handlePress(key: string | null, timeStampMs: number): void {
    if (key === null) return
    const newlyActive = tracker.press(bindings, key)
    for (const action of newlyActive) dispatch(action, true, timeStampMs)
  }

  function handleRelease(key: string | null, timeStampMs: number): void {
    if (key === null) return
    const released = tracker.release(bindings, key)
    for (const action of released) dispatch(action, false, timeStampMs)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return
    handlePress(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  function onKeyUp(e: KeyboardEvent): void {
    handleRelease(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  const pointerButtons = new PointerButtonsTracker()

  function handleButtonsDiff(diff: { pressed: string[]; released: string[] }, timeStampMs: number): void {
    for (const key of diff.released) handleRelease(key, timeStampMs)
    for (const key of diff.pressed) handlePress(key, timeStampMs)
  }

  // 鼠标左键（Dash 的默认第二槽位）：与键盘走同一套 tracker，不单独硬编码"pointerdown 恒等于
  // dash"——`toModelInput` 恒 `null`（见 `CatchPlayfieldRenderer.ts`），这条通道不会和它赛跑。
  function onPointerDown(e: PointerEvent): void {
    // `e.buttons` 兜底 `e.button`——见 `inputEvents.ts` `buttonIndexToButtonsBit` 头注释：
    // 真实 `pointerdown` 的 `buttons` 不可能是 0，兜底只为兼容历史上"只填 `button`"的合成事件。
    // `mouseButtonsEnabled` 为假时 `pressableBits` 恒 0——见上方设置读取处注释。
    handleButtonsDiff(pointerButtons.update(e.buttons !== 0 ? e.buttons : buttonIndexToButtonsBit(e.button), mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
  }

  // target 内的 pointermove：本模式不需要光标位置，只用来发现"和弦"按下/松开（见文件头注释
  // 25c 号票第 1 条）。
  function onPointerMove(e: PointerEvent): void {
    // 只放行这次事件本身变化的那一个按键的位（`buttonIndexToButtonsBit(e.button)`，`button`=-1 时为 0）
    // ——见 `InputCapture.ts` 的 `onPointerMove` 同一处注释：拖入 target 的那次 `pointermove` 不携带
    // 按键状态变化，不能认成按下；随后在 target 内按下另一个键时，也不能把 target 外按下的键顺带认下。
    handleButtonsDiff(pointerButtons.update(e.buttons, mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
  }

  // 挂 window，不是 target：画布外松开同样必须闭合状态，否则跑出画布的一次松开会让接盘卡在
  // "还在冲刺/还在移动"（与 `InputCapture.ts` 同一条理由）。`onWindowPointerMove` 同一条理由——
  // 画布外发生的"和弦"松开也要认（`pressableBits=0`，绝不据此认定新按下）。
  function onPointerUp(e: PointerEvent): void {
    handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
  }

  function onWindowPointerMove(e: PointerEvent): void {
    handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
  }

  function onPointerCancel(e: PointerEvent): void {
    // 25c 号票第 4 条：cancel 等价于"全部按键已松开"，不读 e.buttons。
    handleButtonsDiff({ pressed: [], released: pointerButtons.update(0, 0).released }, e.timeStamp)
  }

  function forceReleaseAll(timeStampMs: number): void {
    const released = tracker.releaseAll()
    pointerButtons.reset()
    for (const action of released) dispatch(action, false, timeStampMs)
  }

  function onBlur(): void {
    forceReleaseAll(performance.now())
  }

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  target.addEventListener('pointerdown', onPointerDown, true)
  target.addEventListener('pointermove', onPointerMove, true)
  window.addEventListener('pointermove', onWindowPointerMove, true)
  window.addEventListener('pointerup', onPointerUp, true)
  window.addEventListener('pointercancel', onPointerCancel, true)
  window.addEventListener('blur', onBlur)

  return {
    releaseAll(): void {
      forceReleaseAll(performance.now())
    },
    detach() {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      target.removeEventListener('pointerdown', onPointerDown, true)
      target.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointermove', onWindowPointerMove, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerCancel, true)
      window.removeEventListener('blur', onBlur)
      unsubscribeOverrides()
      unsubscribeMouseButtons()
    },
  }
}
