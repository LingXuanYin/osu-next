// 44 段 C：Mods 定制区与预设列的界面音效 Svelte action（DOM 接线；公式在 `modSounds.ts`，通用悬停 / 点击件在 `src/audio/ui/`）。
//
//   `use:modSliderSounds={{ tag }}`        官方 `RoundedSliderBar<T> : OsuSliderBar<T>`（`RoundedSliderBar.cs:120,145`、`OsuSliderBar.cs:43,52-84`）：
//                                          悬停 + 点击（`HoverClickSounds`，default 样本集），用户改值时的刻度音（30 ms 节流、同值不响、音高随归一化值）。
//                                          拖动之后（移动 > 10 px）浏览器仍会补一个 `click`，官方的拖动不触发点击（`DragBlocksClick`），所以这里按位移挡掉。
//   `use:hoverClickSoundsWhen={{ when, … }}`  同 `hoverClickSounds`，但 `when` 为假时整个不出声（连禁用样本也没有）：官方「恢复默认」钮在值等于缺省时淡到透明、
//                                          不在场（`RevertToDefaultButton.cs:128-129,23`），收不到任何输入；本站的钮是原生 `disabled`，浏览器 / 通用 action 会另外处理它。

import { HoverBehavior } from '../audio/ui/hoverBehavior.ts'
import { hoverClickSounds, type HoverSoundParams } from '../audio/ui/uiSoundActions.ts'
import { uiSounds } from '../audio/ui/uiSounds.ts'
import { NotchTicker, clickBlockedByDrag } from './modSounds.ts'

export interface ModSliderSoundParams {
  /** 触发日志里的来源标记（端到端按它认控件）。 */
  tag?: string
}

export function modSliderSounds(node: HTMLInputElement, initial?: ModSliderSoundParams): { update(next: ModSliderSoundParams | undefined): void; destroy(): void } {
  let params = initial
  const behavior = new HoverBehavior(uiSounds, () => ({ set: 'default', click: true, tag: params?.tag }))
  const ticker = new NotchTicker()
  let downAt: { x: number; y: number } | null = null

  const onEnter = (e: PointerEvent): void => behavior.pointerEnter(e.buttons)
  const onDown = (e: PointerEvent): void => {
    if (e.button === 0) downAt = { x: e.clientX, y: e.clientY }
  }
  const onClick = (e: MouseEvent): void => {
    if (e.detail === 0) return // 键盘激活不响点击音（同 `hoverClickSounds`）
    const moved = downAt === null ? 0 : Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y)
    downAt = null
    if (clickBlockedByDrag(moved)) return
    behavior.click(e.button)
  }
  const onInput = (): void => {
    const min = Number(node.min)
    const max = Number(node.max)
    const value = node.valueAsNumber
    const pitch = ticker.attempt(value, max > min ? (value - min) / (max - min) : 0, uiSounds.now(), () => uiSounds.random())
    if (pitch !== null) uiSounds.play({ sample: 'notchTick', pitch, tag: params?.tag })
  }

  node.addEventListener('pointerenter', onEnter)
  node.addEventListener('pointerdown', onDown)
  node.addEventListener('click', onClick)
  node.addEventListener('input', onInput)
  return {
    update(next) {
      params = next
    },
    destroy() {
      node.removeEventListener('pointerenter', onEnter)
      node.removeEventListener('pointerdown', onDown)
      node.removeEventListener('click', onClick)
      node.removeEventListener('input', onInput)
    },
  }
}

export interface HoverClickSoundsWhenParams extends HoverSoundParams {
  when: boolean
}

export function hoverClickSoundsWhen(node: HTMLElement, initial: HoverClickSoundsWhenParams): { update(next: HoverClickSoundsWhenParams): void; destroy(): void } {
  let inner: ReturnType<typeof hoverClickSounds> | null = initial.when ? hoverClickSounds(node, initial) : null
  return {
    update(next) {
      if (next.when && inner === null) inner = hoverClickSounds(node, next)
      else if (!next.when && inner !== null) {
        inner.destroy()
        inner = null
      } else inner?.update(next)
    },
    destroy() {
      inner?.destroy()
    },
  }
}
