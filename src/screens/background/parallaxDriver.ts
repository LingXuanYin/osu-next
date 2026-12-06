// 50h：视差容器的运行期外壳——逐帧调 `parallax.ts` 的 `stepParallax`，把结果写到挂上来的内容元素上（或交给 Pixi 读）。
//
// 两个实例，对应官方的两处 `ParallaxContainer`：
//   - `backgroundParallax`：背景栈（`OsuScreenStack.cs:28-31`）。官方只有一个，包着整个背景屏幕栈，跨屏连续、amount 随当前屏变（`:66-67`）。
//     本仓每个屏幕各画各的背景，所以是**一个状态、多个挂点**：主菜单的背景层、选歌页与过渡屏的 `BackgroundImageLayer`、游玩的 Pixi 背景
//     （`Gameplay.svelte` 把 `frame()` 注入 `engine/backdrop/Backdrop.ts`，每帧读一次）都用同一份偏移与缩放，屏幕之间切换时连续。amount 由壳层按当前屏设
//     （`setBackgroundParallaxAmount`，系数表在 `parallax.ts` 的 `screenBackgroundParallax`）。官方的背景栈从开机起一直在更新，
//     所以它第一次被设 amount（壳层挂载时）起就一直跑，没有挂点时也照样推进（例如结算页：本仓结算页还没有背景，回到选歌页时缩放已经回到 1.02）。
//   - `menuButtonsParallax`：主菜单按钮容器（`MainMenu.cs:145-147`，amount 0.01）。官方 `MainMenu` 实例常驻，离开主菜单后不可见、不更新
//     （`Drawable.UpdateSubTree` 在 `!IsPresent` 时不调 `Update`），回来时从离开时的状态接着走。本仓主菜单每次进入都重新挂载，
//     所以状态放在模块里，只在有挂点时推进。
//
// 容器几何：最近挂上的那个内容元素的父元素（它没有视差变换，对应官方 `ParallaxContainer` 自己）的 `getBoundingClientRect()`，每帧读——
// 设置抽屉推屏（`App.svelte` 的 `.screen-stage`）与主菜单退场的按钮行位移（官方 `buttonsContainer.MoveTo`，`MainMenu.cs:368`）都会移动容器，
// 官方 `ToLocalSpace` 同样跟着动。没有 DOM 挂点（游玩中只有 Pixi 背景）时用视口。
// 光标：全局 `pointermove` / `pointerdown` 的最后位置（客户区坐标）。还没有任何指针事件时不知道光标在哪，目标偏移为 0。
// 帧时间：rAF 时间戳之差；（重新）开始跑的第一帧记 0。

import { getSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import {
  DEFAULT_PARALLAX_AMOUNT,
  MENU_BUTTONS_PARALLAX_AMOUNT,
  initialParallaxState,
  parallaxTransformCss,
  stepParallax,
  type ParallaxFrame,
  type ParallaxState,
} from './parallax.ts'
import { frameReads, perFrameReading, type PerFrameReading } from '../../shell/frameReads.ts'
import { deviceProfile } from '../../platform/deviceProfile.ts'

/** #159：此刻的视口尺寸（`deviceProfile` 随 resize 推送；不在帧循环里读 `innerWidth`），给 `stepParallax` 选缩放层的目标尺寸。 */
let viewport = { w: 0, h: 0 }
deviceProfile.subscribe((p) => (viewport = { w: p.viewportWidth, h: p.viewportHeight }))

/** 最后一次指针事件的客户区坐标。 */
let pointer: { x: number; y: number } | null = null
let pointerListening = false

function onPointer(e: PointerEvent): void {
  pointer = { x: e.clientX, y: e.clientY }
}

function listenPointer(): void {
  if (pointerListening) return
  pointerListening = true
  window.addEventListener('pointermove', onPointer, { capture: true, passive: true })
  window.addEventListener('pointerdown', onPointer, { capture: true, passive: true })
}

export interface ParallaxDriver {
  /** 挂一个内容元素：每帧把变换写到它的 `style.transform` 上；它的父元素当容器。返回摘除函数。 */
  attach(content: HTMLElement): () => void
  /** 当前这一帧的偏移与缩放（Pixi 背景读）。还没开始跑时是初始值。 */
  frame(): ParallaxFrame
  /** 改 amount（官方 `ParallaxAmount`）。 */
  setAmount(amount: number): void
  /** 当前 amount。 */
  amount(): number
}

interface DriverOptions {
  readonly amount: number
  /** 第一次 `setAmount` 或挂载之后一直跑（背景栈）；否则只在有挂点时跑（主菜单按钮容器）。 */
  readonly alwaysRunning: boolean
}

interface Attached {
  readonly el: HTMLElement
  written: string
}

function createParallaxDriver(options: DriverOptions): ParallaxDriver {
  let amount = options.amount
  let state: ParallaxState | null = null
  let started = false
  let raf = 0
  let lastTs: number | null = null
  const attached: Attached[] = []

  /** 容器的布局矩形；视差关着或没有 DOM 挂点时不读（`null`）。 */
  function readHostRect(): DOMRect | null {
    if (getSetting(SETTINGS_SCHEMA.menuParallaxScale) * amount === 0) return null
    return attached.at(-1)?.el.parentElement?.getBoundingClientRect() ?? null
  }

  // 46b：容器几何在每帧最先跑的读取段里读（`../../shell/frameReads.ts`），排在本帧任何写入之前，稳态里不强制同步重算。
  // 会挪动容器的写入（推屏、按钮行位移）原先就排在本驱动的回调之后，读到的值不变。
  let hostRect: PerFrameReading<DOMRect | null> | null = null

  function containerRect(): { left: number; top: number; width: number; height: number } {
    hostRect ??= perFrameReading(frameReads, readHostRect)
    const r = hostRect.current()
    if (r) return { left: r.left, top: r.top, width: r.width, height: r.height }
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  }

  function write(entry: Attached, css: string): void {
    if (entry.written === css) return
    entry.written = css
    entry.el.style.transform = css
  }

  function tick(ts: number): void {
    raf = 0
    const elapsed = lastTs === null ? 0 : ts - lastTs
    lastTs = ts
    const scale = getSetting(SETTINGS_SCHEMA.menuParallaxScale)
    // 视差量为 0 时不跟光标，用不到容器几何：不读 `getBoundingClientRect()`（它会逼浏览器在 rAF 里同步排版）。
    const rect = scale * amount !== 0 ? containerRect() : null
    state = stepParallax(state ?? initialParallaxState(), {
      elapsedMs: elapsed,
      scale,
      amount,
      pointer: rect && pointer ? { x: pointer.x - rect.left, y: pointer.y - rect.top } : null,
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
      viewportWidth: viewport.w > 0 ? viewport.w : undefined,
      viewportHeight: viewport.h > 0 ? viewport.h : undefined,
    })
    const css = parallaxTransformCss(state)
    for (const entry of attached) write(entry, css)
    schedule()
  }

  function shouldRun(): boolean {
    return options.alwaysRunning ? started : attached.length > 0
  }

  function schedule(): void {
    if (raf !== 0) return
    if (!shouldRun()) {
      lastTs = null
      return
    }
    raf = requestAnimationFrame(tick)
  }

  function start(): void {
    listenPointer()
    state ??= initialParallaxState()
    started = true
    schedule()
  }

  return {
    attach(content) {
      const entry: Attached = { el: content, written: '' }
      attached.push(entry)
      start()
      // 挂上的这一刻就写当前值，免得第一帧之前闪一下未变换的样子。
      if (state) write(entry, parallaxTransformCss(state))
      return () => {
        const i = attached.indexOf(entry)
        if (i >= 0) attached.splice(i, 1)
        if (!shouldRun() && raf !== 0) {
          cancelAnimationFrame(raf)
          raf = 0
          lastTs = null
        }
      }
    },
    frame() {
      return state ?? { x: 0, y: 0, scale: 1 }
    },
    setAmount(next) {
      amount = next
      start()
    },
    amount() {
      return amount
    },
  }
}

/** 背景栈的视差（`OsuScreenStack.cs:28-31`）。 */
export const backgroundParallax: ParallaxDriver = createParallaxDriver({ amount: DEFAULT_PARALLAX_AMOUNT, alwaysRunning: true })

/** 主菜单按钮容器的视差（`MainMenu.cs:145-147`）。 */
export const menuButtonsParallax: ParallaxDriver = createParallaxDriver({ amount: MENU_BUTTONS_PARALLAX_AMOUNT, alwaysRunning: false })

/** 100：休息段箭头的两层视差（`BreakArrows.cs:37`、`:62`，amount −0.01 与 −0.02，负值＝与光标反向）。只在有挂点（箭头可见）时推进。 */
export const breakArrowsGlowParallax: ParallaxDriver = createParallaxDriver({ amount: -0.01, alwaysRunning: false })
export const breakArrowsBlurredParallax: ParallaxDriver = createParallaxDriver({ amount: -0.02, alwaysRunning: false })

/** Svelte action：`use:breakArrowsGlowParallaxContent`、`use:breakArrowsBlurredParallaxContent`。 */
export function breakArrowsGlowParallaxContent(node: HTMLElement): { destroy(): void } {
  return { destroy: breakArrowsGlowParallax.attach(node) }
}
export function breakArrowsBlurredParallaxContent(node: HTMLElement): { destroy(): void } {
  return { destroy: breakArrowsBlurredParallax.attach(node) }
}

/** 壳层按当前屏设背景栈的 amount（官方 `OsuScreenStack.setParallax`，屏幕入栈 / 出栈时调）。第一次调用起背景栈开始逐帧更新。 */
export function setBackgroundParallaxAmount(amount: number): void {
  backgroundParallax.setAmount(amount)
}

/** Svelte action：`use:backgroundParallaxContent` 挂到背景层的内容元素上。参数为假时摘下（177：挂起的选歌页不 present，背景不跟视差走），再为真时重新挂上并立刻写当前值。 */
export function backgroundParallaxContent(node: HTMLElement, enabled: boolean = true): { update(next?: boolean): void; destroy(): void } {
  let detach: (() => void) | null = enabled ? backgroundParallax.attach(node) : null
  return {
    update(next = true) {
      if (next && !detach) detach = backgroundParallax.attach(node)
      else if (!next && detach) {
        detach()
        detach = null
      }
    },
    destroy() {
      detach?.()
      detach = null
    },
  }
}

/** Svelte action：`use:menuButtonsParallaxContent` 挂到主菜单按钮容器的内容元素上。 */
export function menuButtonsParallaxContent(node: HTMLElement): { destroy(): void } {
  return { destroy: menuButtonsParallax.attach(node) }
}
