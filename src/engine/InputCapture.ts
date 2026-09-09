// 判定类输入的唯一入口：捕获阶段监听、无节流、同步分发（16 号票正文："输入不得插入异步"）。
// 只负责"用户按了一下"这件事本身与它对应的修正后谱面时间——不认识任何具体模式的判定逻辑，
// 调用方（`Gameplay.svelte`）把回调里的画布像素坐标喂给 `PlayfieldTransform.toOsuPixel()`
// 换算成判定坐标，再交给当前 `ModeRuleset.applyInput()`。
//
// **派发延迟回推**（16 号票正文，实测队列延迟均值 9.5ms / p99 38.2ms，恒为迟到）：浏览器把物理
// 输入事件排进事件循环到 JS 处理函数真正执行之间有墙钟延迟，`event.timeStamp` 与
// `performance.now()` 同一基准（DOMHighResTimeStamp，相对同一个 time origin），两者之差就是这段
// 排队延迟。这段延迟是**墙钟毫秒**，而判定读的时钟走的是**谱面毫秒**，必须乘以当前时钟速率才能
// 换算——DT/HT 之类改变播放速率的 mod 落地后，1 墙钟毫秒不再等于 1 谱面毫秒（本票没有 mod，
// `clock.currentRate` 恒为 1，但接口现在就把这一步做对，后续 mod 落地不需要回来改这里）。
//
// 光标位置单独用 `pointermove`（含 `pointerdown` 自身携带的坐标）跟踪：键盘按键（Z/X，对应官方
// K1/K2 默认键位）不自带屏幕坐标，官方判定用的是"按下瞬间光标在哪"，不是"键盘事件发生在哪"。

import type { AudioClock } from './AudioClock.ts'

export interface InputPress {
  /** 触发这次输入时，光标在 `target` 内的像素坐标（未经 `PlayfieldTransform` 换算）。 */
  canvasX: number
  canvasY: number
  /** 已按墙钟排队延迟回推、且已乘当前时钟速率的谱面时间。 */
  timeMs: number
}

export interface InputCaptureHandle {
  detach(): void
}

const KEY_BINDINGS = new Set(['z', 'x']) // 官方默认 K1/K2；改键属于 32 号票范围，本票硬编码。

function correctedTrackTimeMs(eventTimeStampMs: number, clock: AudioClock): number {
  const nowWallMs = performance.now()
  const queueDelayMs = Math.max(0, nowWallMs - eventTimeStampMs)
  return clock.getCurrentTimeMs() - queueDelayMs * clock.currentRate
}

/**
 * 在 `target` 上挂判定输入监听。`onPress` 在捕获阶段的事件处理函数内**同步**调用——不得在这条
 * 路径上插入 Promise/setTimeout（全站既有不变量）。返回的 `detach()` 摘除全部监听，供
 * `Gameplay.svelte` 卸载时调用，不留下悬挂的全局事件监听器。
 */
export function attachInputCapture(target: HTMLElement, clock: AudioClock, onPress: (press: InputPress) => void): InputCaptureHandle {
  let lastCanvasX = 0
  let lastCanvasY = 0

  function updateCursor(clientX: number, clientY: number): void {
    const rect = target.getBoundingClientRect()
    lastCanvasX = clientX - rect.left
    lastCanvasY = clientY - rect.top
  }

  function onPointerMove(e: PointerEvent): void {
    updateCursor(e.clientX, e.clientY)
  }

  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.button !== 2) return // 只认 M1(左键)/M2(右键)，忽略中键等其它按钮
    updateCursor(e.clientX, e.clientY)
    onPress({ canvasX: lastCanvasX, canvasY: lastCanvasY, timeMs: correctedTrackTimeMs(e.timeStamp, clock) })
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return // 系统按键重复（长按触发的连续 keydown）不是玩家的新一次判定输入
    if (!KEY_BINDINGS.has(e.key.toLowerCase())) return
    onPress({ canvasX: lastCanvasX, canvasY: lastCanvasY, timeMs: correctedTrackTimeMs(e.timeStamp, clock) })
  }

  // 捕获阶段（第三个参数 true）：不依赖冒泡路径上是否有元素 stopPropagation。
  target.addEventListener('pointermove', onPointerMove, true)
  target.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('keydown', onKeyDown, true)

  return {
    detach() {
      target.removeEventListener('pointermove', onPointerMove, true)
      target.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    },
  }
}
