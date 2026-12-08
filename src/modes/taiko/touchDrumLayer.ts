// #159：taiko 触屏鼓区的 DOM 层（官方 `DrumTouchInputArea.cs`，几何与命中见 `touchDrum.ts`）。
//
// 一块铺满游玩画面的透明层，插在游玩画布（`.stage`）之后、HUD 之下：触摸在这里被接住（HUD 的按钮、暂停菜单、跳过按钮都在它上面，照样先收到），
// 不再落到画布上被当成鼠标左键（官方的触摸在 `OnTouchDown` 返回 true 之后不再转成鼠标事件）。层里用 SVG 画底部的鼓：
//   - 显隐（`VisibilityContainer`）：开局隐藏；任何触摸 `Show()`（淡入 500 ms OutQuint，`:197-200`）；任何按键 `Hide()`（淡出 300 ms，`:116-121`、`:202-205`）。
//   - 鼓块：底色 = `colour.Multiply(1.4).Darken(2.8)`、alpha 0.8；按下层 = 原色、加色混合，动作按下时 `FadeTo(1, 80, OutQuint)`、松开时 `FadeOut(1000, OutQuint)`（`:292-302`）。
//     按下反馈跟的是判定输入那一层去重之后的动作按下 / 松开（官方鼓块是 `IKeyBindingHandler`，收的是 `KeyBindingContainer` 的事件），由渲染器调 `actionPressed` / `actionReleased`。
// 触摸的时间戳是 `PointerEvent.timeStamp`，交给 `sink`（渲染器的 `attachInput`），在那里与键盘同一条公式（`correctedTrackTimeMs`）换成游玩时间。
// 加色混合只在这一层里（这一层有自己的层叠上下文，不与下面的画布相加）；官方的按下层也只叠在鼓块的底色上，看上去的差别很小。

import type { TaikoAction } from './TaikoRuleset.ts'
import type { TaikoTrackDirection } from './trackFrame.ts'
import {
  computeDrumTouchGeometry,
  drumSegmentBaseColour,
  drumTouchActionAt,
  drumTouchColourOf,
  DrumTouchTracker,
  orderedActionsForScheme,
  type DrumTouchGeometry,
  type TaikoTouchControlScheme,
} from './touchDrum.ts'

/** 触摸交给判定输入的出口：按下 / 松开一个动作，时间戳是事件的 `timeStamp`。 */
export interface DrumTouchSink {
  press(action: TaikoAction, timeStampMs: number): void
  release(action: TaikoAction, timeStampMs: number): void
}

export interface DrumTouchLayer {
  /** 重新按当前尺寸与轨道方向画鼓（方向变了由渲染器调；尺寸变化自己跟）。 */
  relayout(): void
  /** 判定输入那一层真正按下 / 松开了一个动作（键盘或触摸）：鼓块的按下反馈。 */
  actionPressed(action: TaikoAction): void
  actionReleased(action: TaikoAction): void
  /** 静默放掉所有手指（不经 `sink`：暂停、失焦时由渲染器统一补发松开），按下反馈全部淡出。 */
  releaseAll(): void
  detach(): void
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const OUT_QUINT = 'var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1))'
/** 鼓块底色的 alpha（`:261`）。 */
const SEGMENT_BASE_ALPHA = 0.8

interface Segment {
  readonly action: TaikoAction
  readonly base: SVGPathElement
  readonly overlay: SVGPathElement
  /** 中心块（0.8 倍半径）还是边块；左还是右。 */
  readonly centre: boolean
  readonly left: boolean
}

/** 左上 / 右上四分之一圆盘的路径。 */
function quarterDiscPath(cx: number, cy: number, r: number, left: boolean): string {
  const f = (n: number): string => n.toFixed(2)
  return left
    ? `M ${f(cx)} ${f(cy)} L ${f(cx - r)} ${f(cy)} A ${f(r)} ${f(r)} 0 0 1 ${f(cx)} ${f(cy - r)} Z`
    : `M ${f(cx)} ${f(cy)} L ${f(cx)} ${f(cy - r)} A ${f(r)} ${f(r)} 0 0 1 ${f(cx + r)} ${f(cy)} Z`
}

function hex(rgb: number): string {
  return `#${rgb.toString(16).padStart(6, '0')}`
}

/**
 * 挂上鼓区层。`stage` 是游玩画布的容器（`Gameplay.svelte` 的 `.stage`）：层插在它后面、同一个父元素里。
 * `direction` 每次排版时读（纵向时鼓铺满屏幕宽，见 `touchDrum.ts`）。
 */
export function mountDrumTouchLayer(stage: HTMLElement, sink: DrumTouchSink, direction: () => TaikoTrackDirection, scheme: TaikoTouchControlScheme = 'KDDK'): DrumTouchLayer {
  const doc = stage.ownerDocument
  const win = doc.defaultView
  const el = doc.createElement('div')
  el.dataset.testid = 'taiko-touch-drum'
  el.dataset.visible = 'false'
  // z-index 1 且排在 `.stage`（也是 1）之后：盖在画布上、在 `.hud`（5）与各个浮层之下。`touch-action: none`：触摸不拿去滚动或缩放。
  el.style.cssText = 'position:absolute;inset:0;z-index:1;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;'

  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', overflow: 'hidden', pointerEvents: 'none' })
  const content = doc.createElementNS(SVG_NS, 'g')
  content.style.opacity = '0'
  svg.appendChild(content)
  el.appendChild(svg)

  const [leftRim, leftCentre, rightCentre, rightRim] = orderedActionsForScheme(scheme)
  // 官方子节点顺序：左边、右边、左中、右中（中心块盖在边块上面，`:69-104`）。
  const segments: Segment[] = [
    { action: leftRim, centre: false, left: true },
    { action: rightRim, centre: false, left: false },
    { action: leftCentre, centre: true, left: true },
    { action: rightCentre, centre: true, left: false },
  ].map(({ action, centre, left }) => {
    const group = doc.createElementNS(SVG_NS, 'g')
    const base = doc.createElementNS(SVG_NS, 'path')
    const overlay = doc.createElementNS(SVG_NS, 'path')
    const colour = drumTouchColourOf(action)
    base.setAttribute('fill', hex(drumSegmentBaseColour(colour)))
    base.style.opacity = String(SEGMENT_BASE_ALPHA)
    overlay.setAttribute('fill', hex(colour))
    overlay.style.opacity = '0'
    overlay.style.mixBlendMode = 'plus-lighter'
    overlay.dataset.testid = `taiko-touch-segment-${left ? 'left' : 'right'}-${centre ? 'centre' : 'rim'}`
    overlay.dataset.action = action
    overlay.dataset.pressed = 'false'
    group.append(base, overlay)
    content.appendChild(group)
    return { action, base, overlay, centre, left }
  })

  let geometry: DrumTouchGeometry = computeDrumTouchGeometry(1, 1, direction())
  const tracker = new DrumTouchTracker((x, y) => drumTouchActionAt(geometry, x, y, scheme))
  let shown = false

  const relayout = (): void => {
    const rect = el.getBoundingClientRect()
    geometry = computeDrumTouchGeometry(Math.max(1, rect.width), Math.max(1, rect.height), direction())
    for (const s of segments) {
      const r = s.centre ? geometry.centreRadius : geometry.rimRadius
      const d = quarterDiscPath(s.left ? geometry.leftX : geometry.rightX, geometry.centreY, r, s.left)
      s.base.setAttribute('d', d)
      s.overlay.setAttribute('d', d)
    }
  }

  const show = (): void => {
    if (shown) return
    shown = true
    el.dataset.visible = 'true'
    content.style.transition = `opacity 500ms ${OUT_QUINT}`
    content.style.opacity = '1'
  }
  const hide = (): void => {
    if (!shown) return
    shown = false
    el.dataset.visible = 'false'
    content.style.transition = 'opacity 300ms linear'
    content.style.opacity = '0'
  }

  const accepts = (e: PointerEvent): boolean => e.pointerType === 'touch' || e.pointerType === 'pen'
  const onDown = (e: PointerEvent): void => {
    if (!accepts(e)) return
    e.preventDefault()
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      // 捕获失败（指针已不在元素上）就不捕获：按下照常记下，手指在层外抬起时由 pointercancel 或失焦时的 releaseAll 收尾。
    }
    show()
    const rect = el.getBoundingClientRect()
    if (rect.width !== geometry.width || rect.height !== geometry.height) relayout()
    for (const ev of tracker.down(e.pointerId, e.clientX - rect.left, e.clientY - rect.top, e.timeStamp)) sink.press(ev.action, ev.time)
  }
  const onUp = (e: PointerEvent): void => {
    if (!accepts(e)) return
    for (const ev of tracker.up(e.pointerId, e.timeStamp)) sink.release(ev.action, ev.time)
  }
  const onKeyDown = (): void => hide()

  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('lostpointercapture', onUp)
  win?.addEventListener('keydown', onKeyDown, true)
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => relayout()) : null

  stage.parentElement ? stage.parentElement.insertBefore(el, stage.nextSibling) : stage.appendChild(el)
  resizeObserver?.observe(el)
  relayout()

  const setPressed = (action: TaikoAction, pressed: boolean): void => {
    for (const s of segments) {
      if (s.action !== action) continue
      s.overlay.dataset.pressed = String(pressed)
      s.overlay.style.transition = pressed ? `opacity 80ms ${OUT_QUINT}` : `opacity 1000ms ${OUT_QUINT}`
      s.overlay.style.opacity = pressed ? '1' : '0'
    }
  }

  return {
    relayout,
    actionPressed: (action) => setPressed(action, true),
    actionReleased: (action) => setPressed(action, false),
    releaseAll: () => {
      tracker.releaseAll(performance.now())
      for (const s of segments) if (s.overlay.dataset.pressed === 'true') setPressed(s.action, false)
    },
    detach: () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('lostpointercapture', onUp)
      win?.removeEventListener('keydown', onKeyDown, true)
      resizeObserver?.disconnect()
      tracker.releaseAll(performance.now())
      el.remove()
    },
  }
}
