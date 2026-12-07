<script lang="ts">
  // #192 手机竖屏用的全宽底部抽屉（Bottom Sheet）。组件本身不判断设备，调用方在手机竖屏时用它，其余情况照旧用自己的抽屉或浮层。
  //
  // - 结构：遮罩（盖住整个视口）+ 从底部升起的面板；面板顶上是拖动指示条和 `OverlayHeader`，下面是可滚动的内容区。
  // - 层级：`--layer-sheet`（`layers.ts`），高于横竖屏提示条（44）、压暗层（45）与工具栏（50/51）。整块挂到 `document.body` 下（同 `ConfirmDialog.svelte`），
  //   不被调用方所在屏幕的层叠上下文困住。挪走以后 Svelte 的事件委托照常经 document 分发。
  // - 关闭：点遮罩、点 ×、按 Esc、下滑超过阈值。下滑跟手，松手按 `sheetGesture.ts` 判定关闭或回弹。拖动指示条与顶栏任何时候都能拖；
  //   内容区只在已经滚到顶、并且第一下明确往下时才拖抽屉，否则是原生滚动。组件只调 `onclose`，`open` 由调用方翻。
  // - 挡住屏幕：开着时登记为阻断层（`blockingOverlays.ts`，同确认框，屏幕压暗），并登记浮层门的 `'sheet'`（`sheetGate.ts`）：`modalOverlayOpen()` 为真、`screenHotkeysEnabled()` 为假，屏幕不再响应自己的热键。
  //   Esc：焦点在抽屉里时由抽屉收下（`markKeyConsumedByOverlay`，不再冒泡到屏幕的监听）；焦点在外面时由窗口上的监听兜底，别人已经处理过（`defaultPrevented`）的不再处理。
  //   其余按键不拦，全局快捷键照旧。Tab 圈在抽屉里。
  // - 焦点：打开后落在面板上（不画环）；关上时还给打开前持有焦点的元素（它还在文档里时）。
  // - 动效：开、关各一段 300 ms OutQuint（`--duration-fast` / `--ease-out-quint`，同漫游抽屉的进场与下拉菜单的开合），遮罩同步淡入淡出；
  //   系统要求减少动效时直接落位。位移与透明度走 `overlayMotion.ts`（起点是此刻的值：拖到一半松手、关到一半又打开都从当前位置接着走）。
  // - 无障碍：`role="dialog"` + `aria-modal`，`aria-labelledby` 指向顶栏标题。
  import { tick, untrack, type Snippet } from 'svelte'
  import OverlayHeader from './OverlayHeader.svelte'
  import { showBlockingOverlay } from '../blockingOverlays.ts'
  import { keyConsumedByOverlay, markKeyConsumedByOverlay } from '../overlayGate.ts'
  import { setProp, tweenTo } from '../overlayMotion.ts'
  import { outQuint } from '../../design/officialEasing.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import { registerOpenSheet } from './sheetGate.ts'
  import {
    moveSheetGesture,
    releaseSheetGesture,
    sheetGestureOffset,
    startSheetGesture,
    SHEET_GESTURE_IDLE,
    type SheetGesture,
    type SheetPoint,
  } from './sheetGesture.ts'

  interface Props {
    open: boolean
    title: string
    /** 关闭钮的无障碍名，缺省 `CommonStrings.close`（由 `OverlayHeader` 补）。 */
    closeLabel?: string
    /** 点遮罩、点 ×、按 Esc、下滑关闭时调用。调用方把 `open` 置假。 */
    onclose: () => void
    /** 面板的最大高度（CSS 长度），缺省 `85dvh`。无论给多少，顶边都不越过安全区。内容不满时面板按内容高。 */
    maxHeight?: string
    /** 给了就在顶栏左边画返回钮（抽屉里的二级页用）。 */
    onback?: () => void
    backLabel?: string
    /** 顶栏关闭钮左边的附加动作。 */
    headerExtra?: Snippet
    /** `data-testid`：面板 `{testid}`，遮罩 `{testid}-backdrop`，内容区 `{testid}-content`，指示条 `{testid}-handle`，顶栏 `{testid}-header`，按钮 `{testid}-close` / `{testid}-back`。 */
    testid?: string
    children: Snippet
  }
  let { open, title, closeLabel, onclose, maxHeight = '85dvh', onback, backLabel, headerExtra, testid = 'bottom-sheet', children }: Props = $props()

  const uid = $props.id()
  const titleId = `${uid}-title`

  /** 开、关各一段的时长（ms）：`--duration-fast`。 */
  const MOTION_MS = 300

  function motionMs(): number {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : MOTION_MS
  }

  let present = $state(false)
  let panelEl = $state<HTMLDivElement | null>(null)
  let backdropEl = $state<HTMLDivElement | null>(null)
  let contentEl = $state<HTMLDivElement | null>(null)
  let posedOpen = false
  let opener: HTMLElement | null = null

  // ---- 进出场：`present` 比 `open` 晚半拍落下，收起动画走完才撤 DOM（同 `BeatmapListingOverlay.svelte`）。 ----
  $effect(() => {
    const o = open
    const panel = panelEl
    const backdrop = backdropEl
    untrack(() => {
      if (o && !present) {
        opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
        present = true
        return
      }
      if (!panel || !backdrop) return
      if (o && !posedOpen) {
        posedOpen = true
        const ms = motionMs()
        void tweenTo(panel, 'translate', '0px 0px', ms, outQuint)
        void tweenTo(backdrop, 'opacity', '1', ms, outQuint)
        const focusOptions: FocusOptions & { focusVisible?: boolean } = { preventScroll: true, focusVisible: false }
        void tick().then(() => {
          if (open && !panel.contains(document.activeElement)) panel.focus(focusOptions)
        })
      } else if (!o && posedOpen) {
        posedOpen = false
        gesture = SHEET_GESTURE_IDLE
        const ms = motionMs()
        void Promise.all([tweenTo(panel, 'translate', '0px 100%', ms, outQuint), tweenTo(backdrop, 'opacity', '0', ms, outQuint)]).then((done) => {
          if (done.every(Boolean) && !open) present = false
        })
        // 焦点不留在收起中的面板里，还给打开前的元素。
        const active = document.activeElement
        if (active instanceof HTMLElement && panel.contains(active)) active.blur()
        const back = opener
        opener = null
        if (back?.isConnected) back.focus({ preventScroll: true })
      }
    })
  })

  // 挡住屏幕：开着就登记，关的那一刻撤（压暗与收起动画同时淡回）。
  $effect(() => {
    if (!open) return
    return showBlockingOverlay()
  })

  // 浮层门的 'sheet'（`sheetGate.ts` 按实例计数）：开着时屏幕自己的热键不响应（`screenHotkeysEnabled()`）。
  $effect(() => {
    if (!open) return
    return registerOpenSheet()
  })

  // 浮层的弹出 / 收起音，同仓里其他浮层（找谱、点唱机）。
  let wasOpen = false
  $effect(() => {
    const o = open
    untrack(() => {
      if (o === wasOpen) return
      wasOpen = o
      uiSounds.play(o ? { sample: 'overlayPopIn', tag: 'sheet-pop-in' } : { sample: 'overlayPopOut', tag: 'sheet-pop-out' })
    })
  })

  // 面板的起始姿态（收在视口下缘之外），挂上时写，再由进场动画从这里走到位。不写进 `style` 属性：那里还有随 `maxHeight` 更新的 `style:max-height`。
  function startBelow(node: HTMLElement): void {
    setProp(node, 'translate', '0px 100%')
  }

  // 挪到 body 下（见头注释）。`{#if}` 撤掉的是它原来的位置，挪走之后要自己移除。
  function toBody(node: HTMLElement): { destroy: () => void } {
    document.body.append(node)
    return { destroy: () => node.remove() }
  }

  // ---- 键盘 ----
  function closeFromEscape(e: KeyboardEvent): void {
    e.preventDefault()
    markKeyConsumedByOverlay(e)
    onclose()
  }

  function trapTab(e: KeyboardEvent): void {
    const panel = panelEl
    if (!panel) return
    const selector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>(selector)).filter((el) => el.offsetParent !== null)
    if (focusable.length === 0) {
      e.preventDefault()
      return
    }
    const first = focusable[0]!
    const last = focusable[focusable.length - 1]!
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === panel)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  function onPanelKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      // 焦点在抽屉里：Esc 只归抽屉，不再冒泡到屏幕的监听（漫游台、游玩屏会把它当返回）。
      e.stopPropagation()
      if (open && !e.defaultPrevented) closeFromEscape(e)
      return
    }
    if (e.key === 'Tab') trapTab(e)
  }

  function onWindowKeydown(e: KeyboardEvent): void {
    if (!open || e.key !== 'Escape' || e.defaultPrevented || keyConsumedByOverlay(e)) return
    closeFromEscape(e)
  }

  // ---- 下滑手势（判定在 `sheetGesture.ts`，这里只接事件、写位移） ----
  let gesture: SheetGesture = SHEET_GESTURE_IDLE
  /** 拖动开始时量一次面板高（判定用，拖动中不再读布局）。 */
  let dragHeight = 0
  /** 刚拖过：吞掉这次拖动在顶栏上产生的 click（手指从 × 上按下拖走，不该算点了 ×）。 */
  let swallowNextClick = false

  function applyDrag(): void {
    const panel = panelEl
    const backdrop = backdropEl
    if (!panel || !backdrop) return
    const offset = sheetGestureOffset(gesture)
    setProp(panel, 'translate', `0px ${offset}px`)
    setProp(backdrop, 'opacity', String(dragHeight > 0 ? Math.max(0, 1 - offset / dragHeight) : 1))
  }

  function snapBack(): void {
    const panel = panelEl
    const backdrop = backdropEl
    if (!panel || !backdrop || !open) return
    const ms = motionMs()
    void tweenTo(panel, 'translate', '0px 0px', ms, outQuint)
    void tweenTo(backdrop, 'opacity', '1', ms, outQuint)
  }

  function beginGesture(origin: 'grip' | 'content', p: SheetPoint): void {
    if (!open || !panelEl) return
    dragHeight = panelEl.offsetHeight
    gesture = startSheetGesture(origin, p, origin === 'content' ? (contentEl?.scrollTop ?? 0) : 0)
  }

  /** 返回这一下是不是在拖抽屉（调用方据此阻止原生滚动）。 */
  function moveGesture(p: SheetPoint): boolean {
    if (gesture.kind === 'idle' || gesture.kind === 'ignored') return false
    gesture = moveSheetGesture(gesture, p)
    if (gesture.kind !== 'dragging') return false
    applyDrag()
    return true
  }

  function endGesture(now: number, cancelled: boolean): void {
    const g = gesture
    gesture = SHEET_GESTURE_IDLE
    if (g.kind !== 'dragging') return
    swallowNextClick = true
    const decision = cancelled ? 'snap-back' : releaseSheetGesture(g, dragHeight, now)
    if (decision === 'close') {
      onclose()
      // 调用方没有关（比如它拒绝关闭）：回到原位，不停在半路。
      void tick().then(() => {
        if (open) snapBack()
      })
    } else {
      snapBack()
    }
  }

  /** 拖动指示条与顶栏：指针事件（手指与鼠标都接），这一块 `touch-action: none`，浏览器不会把手势收走。 */
  function gripGesture(node: HTMLElement): { destroy: () => void } {
    let pointerId: number | null = null
    const point = (e: PointerEvent): SheetPoint => ({ x: e.clientX, y: e.clientY, t: e.timeStamp })
    const onMove = (e: PointerEvent): void => {
      if (e.pointerId === pointerId) moveGesture(point(e))
    }
    const stop = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return
      pointerId = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      endGesture(e.timeStamp, e.type === 'pointercancel')
    }
    const onDown = (e: PointerEvent): void => {
      if (pointerId !== null || (e.pointerType === 'mouse' && e.button !== 0)) return
      swallowNextClick = false
      pointerId = e.pointerId
      beginGesture('grip', point(e))
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', stop)
      window.addEventListener('pointercancel', stop)
    }
    const onClickCapture = (e: MouseEvent): void => {
      if (!swallowNextClick) return
      swallowNextClick = false
      e.preventDefault()
      e.stopPropagation()
    }
    node.addEventListener('pointerdown', onDown)
    node.addEventListener('click', onClickCapture, true)
    return {
      destroy() {
        node.removeEventListener('pointerdown', onDown)
        node.removeEventListener('click', onClickCapture, true)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', stop)
        window.removeEventListener('pointercancel', stop)
      },
    }
  }

  /** 内容区：触摸事件。`touchmove` 不是被动监听，认定在拖抽屉时 `preventDefault` 挡住原生滚动；其余时候不碰，原生滚动照常。 */
  function contentGesture(node: HTMLElement): { destroy: () => void } {
    let touchId: number | null = null
    const find = (list: TouchList): Touch | null => {
      for (let i = 0; i < list.length; i++) if (list[i]!.identifier === touchId) return list[i]!
      return null
    }
    const onStart = (e: TouchEvent): void => {
      if (touchId !== null || e.touches.length !== 1) return
      const touch = e.changedTouches[0]!
      touchId = touch.identifier
      beginGesture('content', { x: touch.clientX, y: touch.clientY, t: e.timeStamp })
    }
    const onMove = (e: TouchEvent): void => {
      const touch = find(e.changedTouches)
      if (!touch) return
      if (moveGesture({ x: touch.clientX, y: touch.clientY, t: e.timeStamp }) && e.cancelable) e.preventDefault()
    }
    const onEnd = (e: TouchEvent): void => {
      if (!find(e.changedTouches)) return
      touchId = null
      endGesture(e.timeStamp, e.type === 'touchcancel')
    }
    node.addEventListener('touchstart', onStart, { passive: true })
    node.addEventListener('touchmove', onMove, { passive: false })
    node.addEventListener('touchend', onEnd)
    node.addEventListener('touchcancel', onEnd)
    return {
      destroy() {
        node.removeEventListener('touchstart', onStart)
        node.removeEventListener('touchmove', onMove)
        node.removeEventListener('touchend', onEnd)
        node.removeEventListener('touchcancel', onEnd)
      },
    }
  }

  function onBackdropClick(): void {
    if (open) onclose()
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if present}
  <div class="bs-root" class:is-closing={!open} inert={!open} use:toBody>
    <div class="bs-backdrop" role="presentation" data-testid="{testid}-backdrop" style="opacity: 0" bind:this={backdropEl} onclick={onBackdropClick}></div>
    <div
      class="bs-panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabindex="-1"
      data-testid={testid}
      data-open={open}
      use:startBelow
      style:max-height="min({maxHeight}, calc(100dvh - var(--safe-top) - 8px))"
      bind:this={panelEl}
      onkeydown={onPanelKeydown}
    >
      <div class="bs-grip" use:gripGesture>
        <div class="bs-handle-zone" data-testid="{testid}-handle" aria-hidden="true"><span class="bs-handle"></span></div>
        <OverlayHeader {title} {titleId} {closeLabel} {onclose} {onback} {backLabel} extra={headerExtra} safeTop={false} {testid} />
      </div>
      <div class="bs-content" data-testid="{testid}-content" bind:this={contentEl} use:contentGesture>
        {@render children()}
      </div>
    </div>
  </div>
{/if}

<style>
  .bs-root {
    position: fixed;
    inset: 0;
    z-index: var(--layer-sheet);
  }

  /* 收起动画期间整层不接指针（`inert` 已经摘掉焦点与读屏；这一行让点击穿到下面的屏幕）。 */
  .bs-root.is-closing {
    pointer-events: none;
  }

  /* 遮罩：屏幕本身已由压暗层（45，登记阻断层带出来的）压到一半，这里再轻压一层，让被盖住的工具栏也读得出「现在点不了」。 */
  .bs-backdrop {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--surface-0) 40%, transparent);
  }

  .bs-panel {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
    border-top: 1px solid var(--border-default);
    background: var(--surface-1);
    box-shadow: var(--shadow-lg);
    color: var(--text-primary);
  }

  /* 程序给的焦点（打开时落在面板上）不画环：面板本身不是可操作的控件。 */
  .bs-panel:focus,
  .bs-panel:focus-visible {
    outline: none;
  }

  /* 指示条与顶栏这一块由脚本接拖动，浏览器不做平移与缩放。 */
  .bs-grip {
    flex: none;
    touch-action: none;
  }

  .bs-handle-zone {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 16px;
    padding-top: 4px;
  }

  /* 拖动指示条：一段斜切的短条，与本仓的斜切几何同一语言，不画胶囊。 */
  .bs-handle {
    width: 36px;
    height: 4px;
    background: var(--border-strong);
    transform: var(--shear-skew);
  }

  .bs-content {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--space-md);
  }
</style>
