// 44 段 E：设置页与首次运行向导里的控件声音（rules.md C3 复选框 / 开关、C4 滑条、C13 外链、C14 通用按钮）。官方（`pinned-b11b274d`）：
//   · `OsuCheckbox`（`OsuCheckbox.cs:63,94-95,110-121`）：整行 `HoverSounds`，用户改值才响开 / 关（`check-on` / `check-off`，没有节流）；
//   · `OsuSliderBar`（`OsuSliderBar.cs:43,52-84`）：用户改值才试响刻度音，距上次 `<= 30 ms` 不响、值与上次响的值相同不响、音高 `0.99 + [0, 0.02) + 归一化值 × 0.2`、
//     归一化值 0 或 1 再降 0.5；滑条本体 `HoverClickSounds`（`RoundedSliderBar.cs:120,145`）；
//   · `OsuButton`（`OsuButton.cs:76,119`，`SettingsButtonV2` / `RoundedButton` 等都是它）：悬停加点击，样本集 button。
//
// 设置页有几十个控件，逐个挂 action 既冗长又容易漏新加的，所以这里提供一个**挂在容器上的委托 action**（`settingControlSounds`）：按控件的结构认类型——
//   · `<label>` 里是复选框或滑条 → 整行悬停（`HoverSounds`，缺省样本集）；复选框的 `change` 事件（只有用户操作才会触发）响开 / 关；
//   · `<input type="range">` 本体 → 悬停加点击（缺省样本集），`input` 事件（用户操作）试响刻度音；
//   · `<button>`、`<a href>`、套着 `<input type="file">` 的 `<label>` → 悬停加点击，样本集 button。
// 例外用 `data-ui-sounds` 声明：`own` = 这个控件另有自己的音效（下拉头、恢复默认按钮、改键槽等），委托跳过；`none` = 官方没有这个控件的声音；
// 其它值 = 样本集名（`default` / `button` / `sidebar` / `tab`……），按悬停加点击处理（官方对应类不是 `OsuButton` 的，比如侧栏按钮、语言按钮）。
// 悬停与点击的判定（按着鼠标键进入不响、20 ms 全局节流、禁用态、音高随机）都用 hub 的 `playHover` / `playClick`，与 `hoverSounds` / `hoverClickSounds` action 一致。

import type { HoverSet, UiSampleId } from '../audio/ui/uiSamples.ts'
import { HOVER_SETS } from '../audio/ui/uiSamples.ts'
import { enoughTimePassed } from '../audio/ui/uiSoundRules.ts'
import type { UiSoundHub } from '../audio/ui/uiSoundHub.ts'
import { uiSounds } from '../audio/ui/uiSounds.ts'

/** `Clock.CurrentTime - lastSampleTime <= 30`（`OsuSliderBar.cs:66`）：严格 `>` 才响。 */
export const SLIDER_NOTCH_DEBOUNCE_MS = 30

/** 官方 `MouseButtonEventManager.ClickDragDistance`（framework `:58`，缺省 10）：按下与抬起相距超过它就是拖动、不是点击。 */
const CLICK_DRAG_DISTANCE = 10

/** 复选框 / 开关：选中播开音，取消选中播关音。 */
export function checkSample(checked: boolean): UiSampleId {
  return checked ? 'checkOn' : 'checkOff'
}

/** 官方 `0.99f + RNG.NextDouble(0.02f) + NormalizedValue * 0.2f`，归一化值是 0 或 1 时再减 0.5（`OsuSliderBar.cs:77-81`）。 */
export function notchPitch(normalized: number, rng: () => number): number {
  const pitch = 0.99 + rng() * 0.02 + normalized * 0.2
  return normalized === 0 || normalized === 1 ? pitch - 0.5 : pitch
}

/** 一个滑条的刻度音状态（官方每个 `OsuSliderBar` 各有 `lastSampleTime` / `lastSampleValue`，初值都是 0）。 */
export class SliderNotchSounds {
  readonly #hub: UiSoundHub
  readonly #tag: string
  #lastPlayMs: number | null = null
  #lastValue = 0

  constructor(hub: UiSoundHub, tag = '') {
    this.#hub = hub
    this.#tag = tag
  }

  /** 用户改了值（`OnUserChange`）。先判时间、再判值；都过了才记下并响。 */
  onUserChange(value: number, normalized: number): void {
    const now = this.#hub.now()
    if (!enoughTimePassed(this.#lastPlayMs, now, SLIDER_NOTCH_DEBOUNCE_MS, false)) return
    if (value === this.#lastValue) return
    this.#lastValue = value
    this.#lastPlayMs = now
    this.#hub.play({ sample: 'notchTick', pitch: notchPitch(normalized, () => this.#hub.random()), tag: this.#tag })
  }
}

// ---- 委托 action ----

interface Hit {
  readonly el: Element
  readonly set: HoverSet
  /** 是否有点击音（复选框行只有悬停）。 */
  readonly click: boolean
  readonly enabled: boolean
  readonly tag: string
}

const isHoverSet = (value: string): value is HoverSet => (HOVER_SETS as readonly string[]).includes(value)

function enabledOf(el: Element): boolean {
  return !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true'
}

function tagOf(el: Element, kind: string): string {
  return `${kind}:${el.getAttribute('data-testid') ?? ''}`
}

/** 事件目标落在哪个控件上、该出什么声；不出声返回 `null`。 */
function classify(start: Element, root: HTMLElement): Hit | null {
  if (!root.contains(start)) return null
  const marked = start.closest('[data-ui-sounds]')
  if (marked && root.contains(marked)) {
    const value = marked.getAttribute('data-ui-sounds') ?? ''
    if (isHoverSet(value)) return { el: marked, set: value, click: true, enabled: enabledOf(marked), tag: tagOf(marked, value) }
    return null // `own` / `none`
  }
  // 文件框不在选择器里：落在文件框上的事件向外找到它的 `<label>`（单独的、没有 label 的文件框是程序触发的隐藏输入，不出声）。
  const control = start.closest('button, a[href], label, input[type="range"]')
  if (!control || !root.contains(control)) return null
  if (control instanceof HTMLLabelElement) {
    const inner = control.control
    if (inner instanceof HTMLInputElement && (inner.type === 'checkbox' || inner.type === 'range')) {
      // 整行的表单背景只悬停（`FormControlBackground.cs:65`）；滑条本体另有自己的悬停加点击。
      return { el: control, set: 'default', click: false, enabled: !inner.disabled, tag: tagOf(inner, inner.type === 'range' ? 'row' : 'check') }
    }
    if (inner instanceof HTMLInputElement && inner.type === 'file') return { el: control, set: 'button', click: true, enabled: !inner.disabled, tag: tagOf(inner, 'button') }
    return null
  }
  if (control instanceof HTMLInputElement) return { el: control, set: 'default', click: true, enabled: !control.disabled, tag: tagOf(control, 'slider') }
  return { el: control, set: 'button', click: true, enabled: enabledOf(control), tag: tagOf(control, 'button') }
}

/** 挂在设置页 / 向导的根容器上，见文件头。 */
export function settingControlSounds(root: HTMLElement): { destroy(): void } {
  const notches = new WeakMap<HTMLInputElement, SliderNotchSounds>()
  /** 滑条按下的位置：按下与抬起相距超过拖动阈值就是拖动，官方拖动不产生 `Click`，所以不响点击音（单击落在条上直接改值，照样响）。 */
  const pressedAt = new WeakMap<HTMLInputElement, { x: number; y: number }>()
  let lastClick: { el: Element; at: number } | null = null

  const onOver = (e: PointerEvent): void => {
    if (!(e.target instanceof Element)) return
    const hit = classify(e.target, root)
    if (!hit) return
    const from = e.relatedTarget instanceof Element ? classify(e.relatedTarget, root) : null
    if (from?.el === hit.el) return // 在同一个控件里移动
    uiSounds.playHover(hit.set, { buttonsPressed: e.buttons !== 0, enabled: hit.enabled, tag: hit.tag })
  }
  const onPointerDown = (e: PointerEvent): void => {
    if (e.target instanceof HTMLInputElement) pressedAt.set(e.target, { x: e.clientX, y: e.clientY })
  }
  const onClick = (e: MouseEvent): void => {
    if (e.detail === 0 || !(e.target instanceof Element)) return // 键盘激活不响（官方 `TriggerClick()` 不响点击音）
    const hit = classify(e.target, root)
    if (!hit?.click) return
    if (hit.el instanceof HTMLInputElement) {
      // 滑条：只认落在滑条本体上的那次按下（点标签文字，浏览器转发给滑条的点击没有按下记录）；拖动不算点击。
      const down = pressedAt.get(hit.el)
      pressedAt.delete(hit.el)
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_DRAG_DISTANCE) return
    }
    // 点 `<label>` 时浏览器紧接着给里面的文件框转发一次点击，两次落在同一个控件上：同一个任务里的第二次不重复响。
    if (lastClick && lastClick.el === hit.el && e.timeStamp - lastClick.at < 30) return
    lastClick = { el: hit.el, at: e.timeStamp }
    uiSounds.playClick(hit.set, { button: e.button, enabled: hit.enabled, tag: hit.tag })
  }
  /** 原生 `disabled` 的按钮浏览器不派发 `click`，所以禁用态在抬起时认点击（同 `uiSoundActions.ts`）。 */
  const onPointerUp = (e: PointerEvent): void => {
    if (e.button !== 0 || !(e.target instanceof Element)) return
    const hit = classify(e.target, root)
    if (hit?.click && hit.el.matches(':disabled')) uiSounds.playClick(hit.set, { button: 0, enabled: false, tag: hit.tag })
  }
  const onChange = (e: Event): void => {
    const input = e.target
    if (!(input instanceof HTMLInputElement) || input.type !== 'checkbox') return
    const hit = classify(input, root)
    if (hit) uiSounds.play({ sample: checkSample(input.checked), tag: tagOf(input, 'check') })
  }
  const onInput = (e: Event): void => {
    const input = e.target
    if (!(input instanceof HTMLInputElement) || input.type !== 'range') return
    if (!classify(input, root)?.enabled) return
    let notch = notches.get(input)
    if (!notch) {
      notch = new SliderNotchSounds(uiSounds, tagOf(input, 'slider'))
      notches.set(input, notch)
    }
    const min = Number(input.min === '' ? 0 : input.min)
    const max = Number(input.max === '' ? 100 : input.max)
    const value = Number(input.value)
    notch.onUserChange(value, max > min ? (value - min) / (max - min) : 0)
  }

  root.addEventListener('pointerover', onOver)
  root.addEventListener('pointerdown', onPointerDown)
  root.addEventListener('click', onClick)
  root.addEventListener('pointerup', onPointerUp)
  root.addEventListener('change', onChange)
  root.addEventListener('input', onInput)
  return {
    destroy() {
      root.removeEventListener('pointerover', onOver)
      root.removeEventListener('pointerdown', onPointerDown)
      root.removeEventListener('click', onClick)
      root.removeEventListener('pointerup', onPointerUp)
      root.removeEventListener('change', onChange)
      root.removeEventListener('input', onInput)
    },
  }
}
