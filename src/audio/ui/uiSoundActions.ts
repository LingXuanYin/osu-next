// 44 段 A：H 表两个基础件的 Svelte action——挂到任意元素上：
//   `use:hoverSounds={{ set: 'tab' }}`        官方 `HoverSounds`：只在悬停时播。
//   `use:hoverClickSounds={{ set: 'dialogOk', enabled: !busy, tag: 'confirm-ok' }}`  官方 `HoverClickSounds`：悬停 + 点击。
//
// 行为（判定与参数见 `uiSoundRules.ts`、`hoverBehavior.ts`）：音高随机悬停 ±2%、点击 ±1%；全局共用一个悬停时间戳，任意两个控件的悬停音互相计入 20 ms 节流；
// 按着鼠标键进入控件（拖动、滚动）不播悬停音；禁用态悬停不播、点击播禁用样本；只有左键触发点击音（`buttons` 可加别的键）。
//
// 键盘激活（`click` 事件的 `detail === 0`：Enter / 空格 / 辅助技术）不出声——官方的热键与键盘路径走 `TriggerClick()`，不经过 `HoverClickSounds.OnClick`
// （`OsuClickableContainer.cs:38-44` 只有 `TriggerClickWithSound` 才补点击音，全仓只有联机界面用它）。
//
// 禁用态：原生 `disabled` 的按钮浏览器不派发 `click`，所以对 `:disabled` 的元素改在 `pointerup`（左键）上认点击；
// 用 `aria-disabled` 表达禁用的元素照常派发 `click`。两种都传 `enabled: false`。

import type { HoverSet } from './uiSamples.ts'
import { HoverBehavior } from './hoverBehavior.ts'
import { uiSounds } from './uiSounds.ts'

export interface HoverSoundParams {
  /** 样本集，缺省 `default`。 */
  set?: HoverSet
  /** 控件是否启用，缺省启用。 */
  enabled?: boolean
  /** 触发点击音的鼠标键（DOM `button`），缺省只有左键。 */
  buttons?: readonly number[]
  /** 触发日志里的来源标记（端到端按它认控件）。 */
  tag?: string
}

interface ActionResult {
  update(params: HoverSoundParams | undefined): void
  destroy(): void
}

function attach(node: HTMLElement, initial: HoverSoundParams | undefined, click: boolean): ActionResult {
  let params = initial
  const behavior = new HoverBehavior(uiSounds, () => ({ set: params?.set ?? 'default', click, enabled: params?.enabled, buttons: params?.buttons, tag: params?.tag }))

  const onEnter = (e: PointerEvent): void => behavior.pointerEnter(e.buttons)
  const onClick = (e: MouseEvent): void => {
    if (e.detail === 0) return
    behavior.click(e.button)
  }
  const onAuxClick = (e: MouseEvent): void => behavior.click(e.button)
  const onPointerUp = (e: PointerEvent): void => {
    if (e.button === 0 && node.matches(':disabled')) behavior.click(0)
  }

  node.addEventListener('pointerenter', onEnter)
  if (click) {
    node.addEventListener('click', onClick)
    node.addEventListener('auxclick', onAuxClick)
    node.addEventListener('pointerup', onPointerUp)
  }
  return {
    update(next) {
      params = next
    },
    destroy() {
      node.removeEventListener('pointerenter', onEnter)
      node.removeEventListener('click', onClick)
      node.removeEventListener('auxclick', onAuxClick)
      node.removeEventListener('pointerup', onPointerUp)
    },
  }
}

export function hoverSounds(node: HTMLElement, params?: HoverSoundParams): ActionResult {
  return attach(node, params, false)
}

export function hoverClickSounds(node: HTMLElement, params?: HoverSoundParams): ActionResult {
  return attach(node, params, true)
}
