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
// 头注释；本文件才是唯一真正驱动接盘移动的通道。`CATCH_INPUT_WIRING` 是接线落地前的信号常量，
// 现已由 `registry.ts` 直接按 `mode === 'catch'` 分派取代，不再被读取，保留导出只是不无谓破坏
// 可能存在的外部引用。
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

import type { CatchRuleset } from './CatchRuleset.ts'
import { resolveRulesetBindings, type RulesetScope } from '../../settings/keybinds.ts'
import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton } from '../../settings/inputEvents.ts'
import { getSetting, subscribeSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { correctedTrackTimeMs, HeldActionTracker } from '../../engine/InputCapture.ts'
import type { AudioClock } from '../../engine/AudioClock.ts'

/** 供历史引用兼容保留——已不再被 `registry.ts` 读取，见文件头注释。 */
export const CATCH_INPUT_WIRING = { keymap: null } as const

export interface CatchInputHandle {
  detach(): void
  /** 强制松开当前所有持有中的动作（暂停/失焦时用）——`Gameplay.svelte` 在真正把 `playState`
   *  转出 `'playing'` 之前调用，见该文件 `dispatch()` 头注释"暂停时必须先松手再关闸"。 */
  releaseAll(): void
}

const CATCH_SCOPE: RulesetScope = { ruleset: 'catch', variant: 1 }

/**
 * 在 `target` 上挂 catch 自己的键盘/鼠标监听，维护左移/右移/冲刺三个持有状态，每次变化同步
 * 调用 `ruleset.applyInput()`。`onAction`（可选）在一个动作**新变为激活**时额外调用一次，供按键
 * 计数器消费。
 */
export function attachCatchInput(target: HTMLElement, clock: AudioClock, ruleset: CatchRuleset, onAction?: (actionId: string) => void): CatchInputHandle {
  const tracker = new HeldActionTracker()
  let bindings = resolveRulesetBindings(CATCH_SCOPE, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
  const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (overrides) => {
    bindings = resolveRulesetBindings(CATCH_SCOPE, overrides)
  })

  function dispatch(action: string, pressed: boolean, timeStampMs: number): void {
    ruleset.applyInput({ action: action as 'moveLeft' | 'moveRight' | 'dash', pressed, timeMs: correctedTrackTimeMs(timeStampMs, clock) })
  }

  function handlePress(key: string | null, timeStampMs: number): void {
    if (key === null) return
    const newlyActive = tracker.press(bindings, key)
    for (const action of newlyActive) {
      dispatch(action, true, timeStampMs)
      onAction?.(action)
    }
  }

  function handleRelease(key: string | null, timeStampMs: number): void {
    if (key === null) return
    const released = tracker.release(key)
    for (const action of released) dispatch(action, false, timeStampMs)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return
    handlePress(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  function onKeyUp(e: KeyboardEvent): void {
    handleRelease(physicalKeyFromKeyboardEvent(e), e.timeStamp)
  }

  // 鼠标左键（Dash 的默认第二槽位）：与键盘走同一套 tracker，不单独硬编码"pointerdown 恒等于
  // dash"——`toModelInput` 恒 `null`（见 `CatchPlayfieldRenderer.ts`），这条通道不会和它赛跑。
  function onPointerDown(e: PointerEvent): void {
    handlePress(physicalKeyFromMouseButton(e.button), e.timeStamp)
  }

  // 挂 window，不是 target：画布外松开同样必须闭合状态，否则跑出画布的一次松开会让接盘卡在
  // "还在冲刺/还在移动"（与 `InputCapture.ts` 同一条理由）。
  function onPointerUp(e: PointerEvent): void {
    handleRelease(physicalKeyFromMouseButton(e.button), e.timeStamp)
  }

  function onPointerCancel(e: PointerEvent): void {
    handleRelease(physicalKeyFromMouseButton(e.button), e.timeStamp)
  }

  function forceReleaseAll(timeStampMs: number): void {
    const released = tracker.releaseAll()
    for (const action of released) dispatch(action, false, timeStampMs)
  }

  function onBlur(): void {
    forceReleaseAll(performance.now())
  }

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  target.addEventListener('pointerdown', onPointerDown, true)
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
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerCancel, true)
      window.removeEventListener('blur', onBlur)
      unsubscribeOverrides()
    },
  }
}
