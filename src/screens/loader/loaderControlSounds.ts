// 44 段 D（C3 / C4）：加载设置组与回放设置面板里滑条、复选框的音效接线（规则与官方出处在 `loaderControlSoundRules.ts`）。
//
// 滑条 `use:sliderSounds={{ tag }}`（官方 `PlayerSliderBar` ← `RoundedSliderBar` ← `OsuSliderBar`）：
//   · 悬停音：指针进入（缺省样本集，音高 ±2%，全局悬停时间戳 20 ms，按着鼠标键进入不响）——`RoundedSliderBar.cs:120` 的 `HoverClickSounds`；
//   · 点击音：左键点击（音高 ±1%）；拖动过之后不响（`dragBlocksClick`）；键盘（`click` 的 `detail === 0`）不响；
//   · 刻度音：`input` 事件（用户拖动或按键改值；程序改值不触发 `input`）——`OsuSliderBar.playSample`：值没变不播，距上次播放 ≤ 30 ms 不播，播了才记时间与值。
// 复选框：`playCheckSound(checked, tag)` 在 `change`（用户改值）里调；悬停音由 `use:hoverSounds` 挂在整行标签上（官方 `OsuCheckbox` 的 `HoverSounds` 铺满整行，`OsuCheckbox.cs:63`）。

import { HoverBehavior } from '../../audio/ui/hoverBehavior.ts'
import { uiSounds } from '../../audio/ui/uiSounds.ts'
import { SLIDER_TICK_DEBOUNCE_MS, checkToggleSample, dragBlocksClick, sliderTickPitch } from './loaderControlSoundRules.ts'

export interface SliderSoundParams {
  /** 触发日志里的来源标记（端到端按它认控件）。 */
  tag: string
}

interface ActionResult {
  update(params: SliderSoundParams): void
  destroy(): void
}

export function sliderSounds(node: HTMLInputElement, initial: SliderSoundParams): ActionResult {
  let tag = initial.tag
  const behavior = new HoverBehavior(uiSounds, () => ({ set: 'default', click: true, tag }))
  const tickGate = uiSounds.gate(SLIDER_TICK_DEBOUNCE_MS, false)
  /** 官方 `lastSampleValue` 初值是 `default(T)`，即 0：第一次用户改到恰好 0 时不响。 */
  let lastValue = 0
  let press: { x: number; y: number; dragged: boolean } | null = null
  let clickBlocked = false

  const onEnter = (e: PointerEvent): void => behavior.pointerEnter(e.buttons)

  const onPointerMove = (e: PointerEvent): void => {
    if (press && !press.dragged && dragBlocksClick(press.x, press.y, e.clientX, e.clientY)) press.dragged = true
  }

  const endPress = (): void => {
    clickBlocked = press?.dragged ?? false
    press = null
    window.removeEventListener('pointermove', onPointerMove, true)
    window.removeEventListener('pointerup', endPress, true)
    window.removeEventListener('pointercancel', endPress, true)
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return
    clickBlocked = false
    press = { x: e.clientX, y: e.clientY, dragged: false }
    window.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointerup', endPress, true)
    window.addEventListener('pointercancel', endPress, true)
  }

  const onClick = (e: MouseEvent): void => {
    if (e.detail === 0) return
    if (clickBlocked) {
      clickBlocked = false
      return
    }
    behavior.click(e.button)
  }

  const onInput = (): void => {
    const value = Number(node.value)
    if (value === lastValue) return
    if (!tickGate.attempt()) return
    lastValue = value
    const min = Number(node.min === '' ? 0 : node.min)
    const max = Number(node.max === '' ? 100 : node.max)
    const normalized = max > min ? (value - min) / (max - min) : 0
    uiSounds.play({ sample: 'notchTick', pitch: sliderTickPitch(normalized, uiSounds.random()), tag })
  }

  node.addEventListener('pointerenter', onEnter)
  node.addEventListener('pointerdown', onPointerDown)
  node.addEventListener('click', onClick)
  node.addEventListener('input', onInput)
  return {
    update(next) {
      tag = next.tag
    },
    destroy() {
      node.removeEventListener('pointerenter', onEnter)
      node.removeEventListener('pointerdown', onPointerDown)
      node.removeEventListener('click', onClick)
      node.removeEventListener('input', onInput)
      endPress()
    },
  }
}

/** 复选框用户改值的那一声（check-on / check-off）。 */
export function playCheckSound(checked: boolean, tag: string): void {
  uiSounds.play({ sample: checkToggleSample(checked), tag })
}
