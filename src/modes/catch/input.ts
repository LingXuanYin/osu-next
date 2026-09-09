// catch 是"输入自挂"的模式（`.scratch/rebuild/drafts/03-catch.md` §2.5）：不走
// `src/engine/InputCapture.ts` 那条"点击→`applyInput`"的判定输入管线（那条管线是给一次性判定
// 事件设计的，osu! 的命中圈是"某一帧发生了一次点击"），catch 需要的是"左移/右移/冲刺"三个**持续
// 按住**的离散动作状态，形状完全不同。这里自己监听键盘/鼠标，维护三个布尔状态，每次状态变化时
// 同步调用 `ruleset.applyInput()`——同样遵守全站"输入路径不得插入 Promise/setTimeout"的不变量
// （捕获阶段同步分发，与 `InputCapture.ts` 的写法一致，只是监听的事件类型不同）。
//
// **`CATCH_INPUT_WIRING`**：`Gameplay.svelte`（16 号票落地，不属于本票文件所有权）目前无条件对
// 每个模式都调用一次 `attachInputCapture()`——本模块导出这个信号常量，供负责接线的人在那里加一条
// "如果这个模式声明了 `keymap: null` 就跳过 `attachInputCapture`、改调这里的 `attachCatchInput`"
// 的分支（见本票最终报告"玩法接线返回「无键位映射」"一节的确切改动位置）。**本文件不会、也不能
// 自己去改 `Gameplay.svelte`**——那是共享文件，四个 agent 并发时任何人动它都会互相覆盖。
//
// 默认键位对照 `.scratch/rebuild/drafts/03-catch.md` §2.5 的 Q15 裁定（官方默认双键位）：
// MoveLeft = {Z, ←}、MoveRight = {X, →}、Dash = {Shift, 鼠标左键}。多键位的**改键存储**（Q15 的
// "一个动作→固定长度键位数组"）属于跨模式共享的改键 UI 范围，不在本票内——这里只硬编码默认值，
// 与 `InputCapture.ts` 头注释"改键属于 32 号票范围，本票硬编码"同一处理方式。

import type { AudioClock } from '../../engine/AudioClock.ts'
import type { CatchRuleset, CatchAction } from './CatchRuleset.ts'

/** 供 `registry.ts`/`Gameplay.svelte` 判断"这个模式要不要再接一套标准输入管理器"的信号——
 *  `keymap: null` 就是"不要"，见文件头注释。 */
export const CATCH_INPUT_WIRING = { keymap: null } as const

export interface CatchInputHandle {
  detach(): void
}

const MOVE_LEFT_KEYS = new Set(['z', 'arrowleft'])
const MOVE_RIGHT_KEYS = new Set(['x', 'arrowright'])
const DASH_KEYS = new Set(['shift'])

function keyToAction(key: string): CatchAction | null {
  const k = key.toLowerCase()
  if (MOVE_LEFT_KEYS.has(k)) return 'moveLeft'
  if (MOVE_RIGHT_KEYS.has(k)) return 'moveRight'
  if (DASH_KEYS.has(k)) return 'dash'
  return null
}

function correctedTrackTimeMs(eventTimeStampMs: number, clock: AudioClock): number {
  const nowWallMs = performance.now()
  const queueDelayMs = Math.max(0, nowWallMs - eventTimeStampMs)
  return clock.getCurrentTimeMs() - queueDelayMs * clock.currentRate
}

/**
 * 在 `target` 上挂 catch 自己的键盘/鼠标监听，维护左移/右移/冲刺三个持续按下状态，每次变化同步
 * 调用 `ruleset.applyInput()`。返回值与 `attachInputCapture` 的 `InputCaptureHandle` 同形状
 * （`{ detach(): void }`），供未来接线代码统一处理。
 */
export function attachCatchInput(target: HTMLElement, clock: AudioClock, ruleset: CatchRuleset): CatchInputHandle {
  function dispatch(action: CatchAction, pressed: boolean, timeStampMs: number): void {
    ruleset.applyInput({ action, pressed, timeMs: correctedTrackTimeMs(timeStampMs, clock) })
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return
    const action = keyToAction(e.key)
    if (!action) return
    dispatch(action, true, e.timeStamp)
  }

  function onKeyUp(e: KeyboardEvent): void {
    const action = keyToAction(e.key)
    if (!action) return
    dispatch(action, false, e.timeStamp)
  }

  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return // 只有鼠标左键绑定到 Dash。
    dispatch('dash', true, e.timeStamp)
  }

  function onPointerUp(e: PointerEvent): void {
    if (e.button !== 0) return
    dispatch('dash', false, e.timeStamp)
  }

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  target.addEventListener('pointerdown', onPointerDown, true)
  target.addEventListener('pointerup', onPointerUp, true)

  return {
    detach() {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      target.removeEventListener('pointerdown', onPointerDown, true)
      target.removeEventListener('pointerup', onPointerUp, true)
    },
  }
}
