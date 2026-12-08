<script lang="ts" module>
  // 最近一次输入是不是指针（42 第二段，D190）。鼠标触发打开时，取消钮拿到的是程序焦点，但不该画环（票面「用鼠标触发时不出现环」）；
  // 键盘触发（Shift+Delete、Enter）才画。Chromium 对程序聚焦的 `:focus-visible` 判定依赖焦点落在哪里（焦点先落到 body 时会画环），
  // 所以不靠它，打开时显式给 `focusVisible`（Chromium 149 实测 `focus({ focusVisible: false })` 不画环）。
  let lastInputWasPointer = false
  let inputTrackingInstalled = false
  // 模块加载时就装：打开确认框的那次点击发生在第一次打开之前，等到打开时才装就漏掉了它。
  function trackLastInput(): void {
    if (inputTrackingInstalled || typeof window === 'undefined') return
    inputTrackingInstalled = true
    window.addEventListener('pointerdown', () => (lastInputWasPointer = true), true)
    window.addEventListener('keydown', () => (lastInputWasPointer = false), true)
  }
  trackLastInput()
</script>

<script lang="ts">
  // 29 号票：通用确认对话框，样式对齐 `design/component-dialog.html`（官方 `PopupDialog`）。
  // 42 号票第一段（裁定见 `.scratch/rebuild/issues/42-safety-prompts.md`「裁定（2026-10-22）」）：
  //   · 按钮顺序照官方：危险钮（非危险模式下是 OK 钮）在前，取消在后（`DangerousActionDialog.cs:37-48`）。
  //   · 危险钮按住确认：按下时进度朝 1 补间 `500 × (1 − 当前进度)` ms、`Easing.Out`，到 1 确认；中途松开朝 0 补间 200 ms、
  //     `Easing.InSine`；按着移出按钮中止，移回继续（`HoldToConfirmContainer.cs:27`、`:29`、`:93-113`；`PopupDialogDangerousButton.cs:78-110`）。
  //     曲线与常量在 `holdToConfirm.ts`。指针不用 setPointerCapture：捕获会把移出按钮时的 pointerleave 留到松开才发；
  //     松开在按钮外时由窗口的 pointerup 收。只认主键。
  //   · 键盘（官方 `PopupDialog.cs:282-301`、`:336-340`；`DialogOverlay.cs:136-153`）：
  //       数字键 1–9（含小键盘，按键重复不处理）按下第 N 个按钮。危险钮立即确认，不按住（同官方 `TriggerClick`）。
  //       Enter：焦点在对话框容器上时按确认钮（本框的第一颗；官方没有 OK 钮时也是第一颗）。
  //       焦点在危险钮上按 Enter 或 Space：原生 click，`detail === 0`，立即确认。指针产生的 click（`detail > 0`）不确认，走上面的按住。
  //       Tab / Shift+Tab 在框内两颗按钮间循环，不出框。Esc 取消（保留）。
  //   · 偏离官方的一处：焦点在某颗按钮上时，Enter 不由容器处理，由那颗按钮的原生激活处理（取消钮 = 取消，危险钮 = 立即确认）。
  //     官方没有键盘焦点的概念，本仓为无障碍加了焦点：初始焦点在取消钮（43l），它带着焦点环（D190）；画着环的按钮按 Enter 却删掉了东西，
  //     与可见的指示相反，而且不可逆。官方的快捷路径由数字键保住（按 1 就确认）。代价：习惯 lazer 的玩家焦点在按钮上按 Enter 会取消，不会确认。
  //     方向是安全的那一边。
  //   · 焦点：打开后（`tick()` 之后）落在取消钮上（43l）。关闭后交还 `returnFocus`；没有它就交还打开前持有焦点的元素（仍在文档里时）。
  //     打开期间从 `.cd-overlay` 往上逐层把兄弟元素设 `inert`（本来就 inert 的不动），关闭或销毁时只撤掉自己设的那些
  //     （官方 `DialogOverlay` 是 `BlockNonPositionalInput`，`DialogOverlay.cs:114`）。
  //   · 第二段（42，leader 2026-10-22 裁定）：指针按下危险钮不移动焦点（`mousedown` 取消默认动作）。按住又松开之后焦点仍在原处（通常是取消钮），
  //     不会落在一颗没有环的危险钮上——之后按 Enter 会立即删除。
  //   · 遮罩挂到 `document.body` 下：屏内挂载时它困在屏幕的层叠上下文里（设置页的 `.settings-overlay`，z-index 47），画到工具栏（50）与通知层（60）之下。
  //     官方 `DialogOverlay` 挂在 `topMostOverlayContent`（`OsuGame.cs:1247`），在所有浮层之上。挪走以后 Svelte 的事件委托仍经 document 分发。
  //   · 焦点环（D190）：按钮 `:focus-visible` 画 2px 站内焦点环（`--focus-ring`，46a，见 `app.css`）；鼠标按下不画；
  //     容器自己获得焦点时不画浏览器默认的白框。
  //   · 118（A-05 / E-07）进出场照官方 `PopupDialog`（`PopupDialog.cs:304-334`）：PopIn 时内容从 0.7 `ScaleTo(1, 750, OutElasticHalf)` + `FadeIn(500, OutQuint)`，
  //     警示环从 20 `ResizeTo(100, 750, OutQuint)`，图标 `Delay(100)` 后从 0 `ScaleTo(1, 750, OutQuint)`（只在上一次收起完全走完时才把这三样复位，`:308-314`）；
  //     PopOut 时内容 `ScaleTo(0.7, 500, Out)` + `FadeOut(500, OutQuint)`，走完 500 ms 才撤掉（`DialogOverlay.cs:96` `Delay(EXIT_DURATION).Expire()`）。收起期间整层不接收输入。
  //     外观（design-system）：平的石墨框、斜切的石墨按钮加左缘色条、环收进框内，不画渐变与发光（样式块头注释）；下面「照官方的比例」指的是版式。
  //     版式照官方的比例进外层单位 s1：宽 500（`DialogOverlay.cs:54`）、上下内边距 60、行距 10、环 100（边 5，图标 50）、标题 25、正文 18、按钮区上边距 30（`PopupDialog.cs:120-245`）。
  //     压暗主内容不再由遮罩自己画：开着时登记为挡住屏幕的浮层（`blockingOverlays.ts`），`App.svelte` 把屏幕 500 ms OutQuint 压暗（官方 `OsuFocusedOverlayContainer.cs:144` → `OsuGame.cs:276-277`），
  //     工具栏与设置抽屉不在被压暗的范围里，同官方。遮罩只负责吃掉框外的点击（点框外 = 取消，保留）。
  import { tick, untrack } from 'svelte'
  import { animateProp, setProp, tweenTo } from '../shell/overlayMotion.ts'
  import { outElasticHalf, outQuad, outQuint } from '../design/officialEasing.ts'
  import { showBlockingOverlay } from '../shell/blockingOverlays.ts'
  import { createHoldToConfirm } from './holdToConfirm.ts'
  import { audioManager } from '../audio/AudioManager.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { dangerTickSound } from './confirmDialogSounds.ts'
  import { DIALOG_OVERLAY_DUCK } from '../audio/musicDuck.ts'
  import { t } from '../i18n/index.ts'
  import { ScoresStrings } from '../i18n/strings/scores.ts'

  interface Props {
    open: boolean
    title: string
    message: string
    confirmLabel?: string
    cancelLabel?: string
    /** 为真时确认钮是危险钮：鼠标按住确认，键盘按下即确认。为假时点一下立即确认。 */
    dangerous?: boolean
    /** 对话框的种类（335 的刷新提示是 `stale-bundle`）：写进遮罩的 `data-kind`，供测试与辅助函数认准它；不影响外观与行为。 */
    kind?: string
    onConfirm: () => void
    onCancel: () => void
    /** 关闭之后由调用方接管焦点（选歌页用它把焦点交还搜索框）。参数是这次是不是确认关掉的：确认 ⇒ 触发点通常随之消失，调用方应落到备用控件。
     *  不传则回到打开前持有焦点的元素（仍在文档里时）。 */
    returnFocus?: (confirmed: boolean) => void
  }
  let { open, title, message, confirmLabel, cancelLabel, dangerous = false, kind, onConfirm, onCancel, returnFocus }: Props = $props()
  // 33 段 B：缺省的确认 / 取消文字随界面语言（不在解构里写 `t()`：那只在挂载时求一次，常驻的确认框切语言后就不跟了）。
  const confirmText = $derived(confirmLabel ?? t(ScoresStrings.confirmOk))
  const cancelText = $derived(cancelLabel ?? t(ScoresStrings.confirmCancel))

  let overlayEl = $state<HTMLDivElement | null>(null)
  let dialogEl = $state<HTMLDivElement | null>(null)
  let ringEl = $state<HTMLDivElement | null>(null)
  let iconEl = $state<HTMLSpanElement | null>(null)

  // ---- 118：进出场（见头注释）。`present` 比 `open` 晚半拍落下：收起动画走完才撤 DOM。 ----
  let present = $state(false)
  let poseOpen = false
  $effect(() => {
    const o = open
    const content = dialogEl
    const ring = ringEl
    const icon = iconEl
    untrack(() => {
      if (o && !present) {
        present = true
        return
      }
      if (!content || !ring || !icon) return
      if (o && !poseOpen) {
        poseOpen = true
        if (Number(getComputedStyle(content).opacity) === 0) {
          setProp(content, 'scale', '0.7')
          setProp(ring, 'width', 'calc(var(--s1) * 20)')
          setProp(ring, 'height', 'calc(var(--s1) * 20)')
          setProp(icon, 'scale', '0')
        }
        void tweenTo(content, 'scale', '1', 750, outElasticHalf)
        void tweenTo(content, 'opacity', '1', 500, outQuint)
        void tweenTo(ring, 'width', 'calc(var(--s1) * 100)', 750, outQuint)
        void tweenTo(ring, 'height', 'calc(var(--s1) * 100)', 750, outQuint)
        void animateProp(icon, 'scale', [{ to: '1', durationMs: 750, easing: outQuint }], 100)
      } else if (!o && poseOpen) {
        poseOpen = false
        void Promise.all([tweenTo(content, 'scale', '0.7', 500, outQuad), tweenTo(content, 'opacity', '0', 500, outQuint)]).then((done) => {
          if (done.every(Boolean) && !open) present = false
        })
      }
    })
  })

  // 压暗主内容：开着就登记（关的那一刻撤，屏幕与框一起 500 ms 淡回）。
  $effect(() => {
    if (!open) return
    return showBlockingOverlay()
  })
  let confirmEl = $state<HTMLButtonElement | null>(null)
  let cancelEl = $state<HTMLButtonElement | null>(null)

  // 每次打开只确认一次：键盘重复、连发的点击都不能让 onConfirm 连着跑两遍（调用方收到后会关框）。
  let confirmSent = false
  function confirmOnce(): void {
    if (confirmSent) return
    confirmSent = true
    onConfirm()
  }

  // 遮罩挂到 `document.body` 下（第二段）。`{#if}` 撤掉的是它原来的位置，挪走之后要自己移除。
  function toBody(node: HTMLElement): { destroy: () => void } {
    document.body.append(node)
    return { destroy: () => node.remove() }
  }

  // ---- 危险钮的按住（曲线在 holdToConfirm.ts，这里只接指针、rAF 和 DOM）----
  const hold = createHoldToConfirm()
  let holdProgress = $state(0) // 0..1，每帧从 hold 读
  let holdRaf: number | null = null
  let holdButtonDown = false // 主键在危险钮上按下，直到松开（移出按钮不算松开）

  function scheduleHoldFrame(): void {
    if (holdRaf === null) holdRaf = requestAnimationFrame(holdFrame)
  }

  function stopHoldFrame(): void {
    if (holdRaf !== null) {
      cancelAnimationFrame(holdRaf)
      holdRaf = null
    }
  }

  // 44（官方 `PopupDialogDangerousButton.DangerousConfirmContainer`，`PopupDialogDangerousButton.cs:60-77`、`:112-128`）：按住时进度每涨一帧试响一次刻度音
  // （40 ms 节流，音高 1 + 进度、音量 0.1 + 进度 / 2，规则在 `confirmDialogSounds.ts`）；按住走完确认时再响一声确认音。键盘直接确认（Enter / 数字键）
  // 官方走 `TriggerClick()` 直接调 Action，不经 `Confirm()`，所以没有确认音。
  let lastDangerTickMs: number | null = null
  function playHoldTick(progress: number, previous: number, now: number): void {
    const tick = dangerTickSound({ progress, previousProgress: previous, lastTickMs: lastDangerTickMs, nowMs: now })
    if (tick === null) return
    lastDangerTickMs = now
    uiSounds.play({ sample: 'dialogDangerTick', pitch: tick.pitch, volume: tick.volume, tag: 'confirm-danger-tick' })
  }
  function confirmFromHold(): void {
    uiSounds.play({ sample: 'dialogDangerConfirm', tag: 'confirm-danger-confirm' })
    confirmOnce()
  }

  // rAF 只做两件事：把进度画出来，检查有没有到 1。时间取 performance.now()，模块自己不读时钟。
  function holdFrame(): void {
    holdRaf = null
    const now = performance.now()
    const next = hold.progressAt(now)
    playHoldTick(next, holdProgress, now)
    holdProgress = next
    if (hold.takeFire(now)) {
      confirmFromHold()
      return
    }
    if (hold.pending(now)) scheduleHoldFrame()
  }

  function holdBegin(): void {
    hold.begin(performance.now())
    scheduleHoldFrame()
  }

  function holdAbort(): void {
    const now = performance.now()
    hold.abort(now)
    // 松开时进度已经到 1、还没被逐帧取走：照样确认（模块里 takeFire 记着这件事）。
    if (hold.takeFire(now)) {
      confirmFromHold()
      return
    }
    scheduleHoldFrame()
  }

  function endHoldPress(): void {
    if (!holdButtonDown) return
    holdButtonDown = false
    window.removeEventListener('pointerup', endHoldPress)
    window.removeEventListener('pointercancel', endHoldPress)
    holdAbort()
  }

  // 指针按下不移动焦点（第二段）：取消 mousedown 的默认动作，焦点留在原处。
  function keepFocusOnPointerPress(event: MouseEvent): void {
    event.preventDefault()
  }

  function onDangerPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return
    holdButtonDown = true
    window.addEventListener('pointerup', endHoldPress)
    window.addEventListener('pointercancel', endHoldPress)
    holdBegin()
  }

  function onDangerPointerEnter(): void {
    if (holdButtonDown) holdBegin() // 按着移回来：从当前进度继续
  }

  function onDangerPointerLeave(): void {
    if (holdButtonDown) holdAbort() // 按着移出去：中止
  }

  // 指针产生的 click（detail > 0）不确认，走上面的按住；键盘 Enter / Space 与辅助技术的激活 detail 为 0，立即确认（官方 TriggerClick）。
  function onDangerClick(event: MouseEvent): void {
    if (event.detail === 0) confirmOnce()
  }

  // ---- 键盘 ----

  /** 数字键对应第几个按钮（1–9）。用 `event.code`：Shift 会把数字键变成符号，`key` 不可靠。不是数字键返回 0。 */
  function digitOf(code: string): number {
    const match = /^(?:Digit|Numpad)([1-9])$/.exec(code)
    return match ? Number(match[1]) : 0
  }

  /** Tab / Shift+Tab 在框内两颗按钮间循环。焦点不在按钮上（在容器上）时，Tab 进第一颗、Shift+Tab 进最后一颗。 */
  function cycleFocus(event: KeyboardEvent): void {
    event.preventDefault()
    const ring = [confirmEl, cancelEl].filter((el): el is HTMLButtonElement => el !== null)
    if (ring.length === 0) return
    const active = document.activeElement
    const at = ring.findIndex((el) => el === active)
    let next: number
    if (at < 0) next = event.shiftKey ? ring.length - 1 : 0
    else next = (at + (event.shiftKey ? ring.length - 1 : 1)) % ring.length
    ring[next]?.focus()
  }

  // 数字键第 N 个按钮，DOM 顺序：确认钮在前，取消钮在后。超出按钮数的忽略。
  const buttonActions: ReadonlyArray<() => void> = [confirmOnce, () => onCancel()]

  function onDialogKeydown(event: KeyboardEvent): void {
    event.stopPropagation()
    if (event.key === 'Escape') {
      onCancel()
      return
    }
    if (event.key === 'Tab') {
      cycleFocus(event)
      return
    }
    if (event.key === 'Enter') {
      // 焦点在某颗按钮上：不拦截，让按钮的原生激活生效（见头注释里的偏离）。
      if (event.target !== dialogEl) return
      event.preventDefault()
      if (!event.repeat) confirmOnce()
      return
    }
    const n = digitOf(event.code)
    if (n === 0 || event.repeat) return
    const action = buttonActions[n - 1]
    if (!action) return
    // 194：数字键的默认动作（往焦点元素里打字）要吃掉。确认 / 取消会同步收框，焦点随即交还搜索框，不吃的话这个 `1` 会落进搜索框里。
    event.preventDefault()
    action()
  }

  // ---- 打开 / 关闭 ----

  /** 打开期间把对话框以外的页面设 inert：从 `.cd-overlay` 往上，逐层把每层的兄弟元素设上 inert。
   *  本来就 inert 的不动（不是我们设的，关的时候也不撤）；script 与 style 标签不碰。返回的是我们自己设的那些。 */
  function inertOutside(from: HTMLElement): Element[] {
    const set: Element[] = []
    let node: HTMLElement = from
    let parent = node.parentElement
    while (parent && node !== document.body) {
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node) continue
        const tag = sibling.localName
        if (tag === 'script' || tag === 'style' || sibling.hasAttribute('inert')) continue
        sibling.setAttribute('inert', '')
        set.push(sibling)
      }
      node = parent
      parent = node.parentElement
    }
    return set
  }

  // 打开 / 关闭的生命周期。挂上 DOM 之后（`overlayEl` 与 `dialogEl` 都在）才算打开。
  // 关闭或销毁：停掉按住、撤掉自己设的 inert，然后（DOM 已经撤掉之后）交还焦点。
  $effect(() => {
    const overlay = overlayEl
    if (!open || !overlay || !dialogEl) return
    confirmSent = false
    lastDangerTickMs = null
    // 118：进度在打开时清零，不在关掉时清：关掉以后框还要走 500 ms 的 PopOut，按住确认的那一条进度要满着淡出，不能先跳回空。
    hold.reset()
    holdProgress = 0
    const opener = document.activeElement
    const inerted = inertOutside(overlay)
    // 鼠标触发 ⇒ 不画环（`focusVisible: false`）；键盘触发 ⇒ 画在取消钮上（D190）。
    const focusOptions: FocusOptions & { focusVisible?: boolean } = { focusVisible: !lastInputWasPointer }
    let live = true
    void tick().then(() => {
      if (live) cancelEl?.focus(focusOptions)
    })
    return () => {
      // 在同步的清理里取：之后 `confirmSent` 可能已经被下一次打开重置。
      const confirmed = confirmSent
      live = false
      stopHoldFrame()
      window.removeEventListener('pointerup', endHoldPress)
      window.removeEventListener('pointercancel', endHoldPress)
      holdButtonDown = false
      for (const el of inerted) el.removeAttribute('inert')
      // 118：关掉以后框还要走 500 ms 的 PopOut 才撤，焦点不能留在里面——留着的话，随后的按键都落进框的 keydown（它吃掉冒泡），
      // 选歌页的 `returnFocus` 也会因为「焦点已经在别处」不接手，等浏览器把焦点从 inert 的框里挪走时它已经落到 body。
      // 官方关掉的对话框立刻不再持有输入（`DialogOverlay` 隐藏即交还焦点）。这里在同步清理里先把框里的焦点放掉，再交还。
      const active = document.activeElement
      if (active instanceof HTMLElement && overlay.contains(active)) active.blur()
      void tick().then(() => {
        if (returnFocus) returnFocus(confirmed)
        else if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
      })
    }
  })

  // 弹层压低音色（官方 `DialogOverlay.PopIn` 调 `Duck`、`PopOut` 释放，`DialogOverlay.cs:116-134`）：这是全部确认框的单点。
  // 按 `open` 跟随而不是按挂载：三处调用方里 `SongSelect.svelte` 的清空成绩框一直挂着、只切 `open`。关闭或卸载时释放。
  $effect(() => {
    if (!open) return
    const duck = audioManager.duckMusic(DIALOG_OVERLAY_DUCK)
    return () => duck.dispose()
  })

  // 44：对话框浮层的弹出与收起音（官方 `DialogOverlay` 重写了浮层基类的两个样本名，`DialogOverlay.cs:24-25`；基类在可见状态真的变了时播，
  // `OsuFocusedOverlayContainer.cs:126-152`，声像 `PopInOutSampleBalance` 缺省 0）。与上面的 duck 同一个跟随 `open` 的点。
  $effect(() => {
    if (!open) return
    uiSounds.play({ sample: 'dialogPopIn', tag: 'confirm-dialog-pop-in' })
    return () => uiSounds.play({ sample: 'dialogPopOut', tag: 'confirm-dialog-pop-out' })
  })
</script>

{#if present}
  <div class="cd-overlay" class:is-closing={!open} data-testid="confirm-dialog" data-open={open} data-kind={kind} role="presentation" inert={!open} bind:this={overlayEl} use:toBody onclick={onCancel}>
    <!-- 起始姿态写在内联样式里（收起态），挂上后由 PopIn 从这里走到位。
         118：收起中（PopOut 500 ms）的框已经不是对话框：整层 inert，`role="alertdialog"` 与 `aria-modal` 也撤掉。
         133：选歌页判断「确认框开着」改读外壳登记状态（`modalOverlay.ts`，开着登记、收起那一刻撤销），不再探 `[role="alertdialog"]`；
         这里仍撤掉角色，是因为读屏不该再把收起中的框当对话框。官方收起中的 `PopupDialog` 同样不再处理输入。 -->
    <div
      class="dialog"
      data-testid="confirm-dialog-content"
      style="opacity: 0; scale: 0.7"
      role={open ? 'alertdialog' : undefined}
      aria-modal={open ? 'true' : undefined}
      aria-label={title}
      tabindex="-1"
      bind:this={dialogEl}
      onclick={(e) => e.stopPropagation()}
      onkeydown={onDialogKeydown}
    >
      <div class="ring-box" aria-hidden="true">
        <div class="ring" data-testid="confirm-dialog-ring" bind:this={ringEl} style="width: calc(var(--s1) * 20); height: calc(var(--s1) * 20)">
          <span class="ring-icon" bind:this={iconEl} style="scale: 0">!</span>
        </div>
      </div>
      <h4>{title}</h4>
      <p>{message}</p>
      <div class="buttons">
        {#if dangerous}
          <button
            type="button"
            class="dbtn dbtn-danger"
            data-testid="confirm-dialog-confirm"
            bind:this={confirmEl}
            onmousedown={keepFocusOnPointerPress}
            onpointerdown={onDangerPointerDown}
            onpointerenter={onDangerPointerEnter}
            onpointerleave={onDangerPointerLeave}
            onclick={onDangerClick}
            use:hoverClickSounds={{ set: 'button', tag: 'confirm-danger' }}
          >
            <span class="dbtn-bg" aria-hidden="true"><span class="progress" style:width={`${holdProgress * 100}%`}></span></span>
            <span class="progress-label">{t(ScoresStrings.confirmHold, { label: confirmText })}</span>
          </button>
        {:else}
          <button
            type="button"
            class="dbtn dbtn-ok"
            data-testid="confirm-dialog-confirm"
            bind:this={confirmEl}
            onclick={confirmOnce}
            use:hoverClickSounds={{ set: 'dialogOk', tag: 'confirm-ok' }}
          >
            <span class="dbtn-bg" aria-hidden="true"></span>
            <span class="dbtn-label">{confirmText}</span>
          </button>
        {/if}
        <button
          type="button"
          class="dbtn dbtn-cancel"
          data-testid="confirm-dialog-cancel"
          bind:this={cancelEl}
          onclick={onCancel}
          use:hoverClickSounds={{ set: 'dialogCancel', tag: 'confirm-cancel' }}
        >
          <span class="dbtn-bg" aria-hidden="true"></span>
          <span class="dbtn-label">{cancelText}</span>
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .cd-overlay {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* 收起动画期间不再挡输入（官方 `DialogOverlay` 已 Hide，只剩对话框自己在淡出）。 */
  .cd-overlay.is-closing {
    pointer-events: none;
  }

  /* 官方宽 500、圆角 20（`DialogOverlay.cs:54`、`PopupDialog.cs:131-136`），以中心为原点缩放；上下内边距 60、行距 10（`:166-173`）。
   * 外观按本站设计系统（`docs/design-system.md`）：平的 `--surface-2` 框、`--radius-md`（官方大容器圆角 10，不再取 20）、1 px 细边、只用 `--shadow-lg` 的黑色柔影；
   * 不画渐变、不画发光。官方警示环探出框顶 15（`PopupDialog.cs:175-207`），这里收进框内：上内边距缩到 28，环 100 的外框整个落在框里。 */
  .dialog {
    position: relative;
    isolation: isolate;
    width: min(calc(var(--s1) * 500), calc(100vw - var(--space-xl, 2rem) * 2));
    box-sizing: border-box;
    background: var(--surface-2);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: calc(var(--s1) * 28) calc(var(--s1) * 24) calc(var(--s1) * 30);
    display: grid;
    gap: calc(var(--s1) * 10);
    text-align: center;
    transform-origin: 50% 50%;
  }

  /* 容器自己获得焦点（鼠标点在框内空白处，或程序聚焦）时不画浏览器默认的白框。 */
  .dialog:focus {
    outline: none;
  }

  /* 环的外框 100 × 100，环在其中居中（`PopupDialog.cs:175-207`）。环从 20 长到 100（尺寸动画只在这个绝对定位的环上，不推动下面的文字，进场曲线是 118 的读数，不动）。
   * 只是换了样子：环收成 2 px 的淡红细边加深红平底（`--danger-surface`），图标是同一个感叹号、缩小到 40，取 `--danger-text`；整个环落在框里，不探出。 */
  .ring-box {
    position: relative;
    height: calc(var(--s1) * 100);
  }

  .ring {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
    box-sizing: border-box;
    border-radius: 50%;
    border: calc(var(--s1) * 2) solid color-mix(in srgb, var(--danger) 55%, transparent);
    background: var(--danger-surface);
    color: var(--danger-text);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .ring-icon {
    display: block;
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 40);
    font-weight: var(--font-weight-semibold, 600);
    line-height: 1;
  }

  /* 标题 25、下内边距 10；正文 18（`PopupDialog.cs:209-225`）。 */
  .dialog h4 {
    margin: 0;
    padding-bottom: calc(var(--s1) * 10);
    font-size: calc(var(--s1) * 25);
    font-weight: var(--font-weight-heading1, 700);
    color: var(--text-primary);
  }

  .dialog p {
    margin: 0;
    font-size: calc(var(--s1) * 18);
    color: var(--text-secondary);
    line-height: var(--line-height-normal, 1.5);
  }

  /* 按钮区上内边距 30（`PopupDialog.cs:233-241`）。#10 A1（官方 a39553d，ppy/osu PR 38357）：按钮之间 `Spacing = (5)`（`PopupDialog.cs:240`，原来没有），
   * 整个内容区的上下内边距 `Vertical = 60` 改成 `Top = 60, Bottom = 30`（`:172`）：下边距 30 在上面 `.dialog` 的 padding 里；上边距本仓是 28，不是 60——
   * 官方的警示环探出框顶（`:175-207`），本仓收进框内，环的外框 100 已经在流里（见 `.ring-box`），所以上边距保持缩小（登记的偏离，见 `PRODUCT.md`）。 */
  .buttons {
    display: grid;
    gap: calc(var(--s1) * 5);
    padding-top: calc(var(--s1) * 30);
  }

  /* 按钮高 50、字号 18（`PopupDialogButton.cs:14-16`），同框体一起进外层单位 s1（第三轮截图在 1920×1080 下看出按钮字比标题小一截：原来是固定 1rem）。
   * 外观：按钮本体与文字不变换，只斜一层底（`.dbtn-bg`，`--shear-skew`，设计系统「斜切的三种做法」第二种）：平的石墨底（`--surface-4`，悬停 `--surface-5`）、圆角 5 单位（#10 A1）、
   * 左缘一条 5 单位宽的同斜度色条（`--dbtn-bar`：危险钮取 `--danger`、确认钮取 `--accent`、取消钮取灰），取代官方的整钮着色与竖向渐变（`PopupDialogButton.cs`、`PopupDialogDangerousButton.cs`）。 */
  /* #10 A1 的两处偏离（`DialogButton.cs:60-75`、`:137-173`，a39553d）：官方按钮悬停时有斜切光晕（宽 ×1.08）和 `TrianglesV2` 三角纹（alpha 0.1、速度 0.7、加色）；
   * 本站确认框按设计系统是平的石墨层、不画渐变与发光（`docs/design-system.md`），所以这两样不画，其余数值（时长、圆角、阴影、文字缩放、间距）照官方。登记在 `PRODUCT.md`。 */
  .dbtn {
    --dbtn-bar: var(--gray-400);
    position: relative;
    isolation: isolate;
    border: none;
    border-radius: var(--radius-xs);
    background: transparent;
    height: calc(var(--s1) * 50);
    padding: 0 calc(var(--s1) * 24);
    color: var(--text-primary);
    font-family: var(--font-family-base, inherit);
    font-size: calc(var(--s1) * 18);
    font-weight: var(--font-weight-semibold, 600);
    cursor: pointer;
    user-select: none;
  }

  .dbtn-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    /* #10 A1（`DialogButton.cs:104-112`，a39553d）：色块圆角 5、阴影黑 0.05 半径 6（原来是 0.2 / 5）。 */
    border-radius: calc(var(--s1) * 5);
    box-shadow: 0 0 calc(var(--s1) * 6) rgba(0, 0, 0, 0.05);
    background: var(--surface-4);
    transform: var(--shear-skew);
    transition: background-color 200ms var(--ease-out-quint);
  }

  /* 悬停时长 400 ms OutQuint（`DialogButton.cs:28`，a39553d 由 300 改 400）；退出是它的一半（`:267-272` 的 `hover_duration / 2`）。 */
  .dbtn:hover .dbtn-bg {
    background: var(--surface-5);
    transition-duration: 400ms;
  }

  .dbtn-bg::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(var(--s1) * 5);
    background: var(--dbtn-bar);
  }

  /* D190：键盘焦点画 2px 站内焦点环，令牌取 46a 的 `--focus-ring`（全站 `:focus-visible` 的同一个颜色，见 `app.css`）。
   * 不取 `--accent`：46a 实测它在 surface-4 上只有 2.71:1，低于 WCAG 1.4.11 的 3:1。鼠标按下不画。 */
  .dbtn:focus:not(:focus-visible) {
    outline: none;
  }

  .dbtn:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .dbtn-ok {
    --dbtn-bar: var(--accent);
  }

  .dbtn-danger {
    --dbtn-bar: var(--danger);
  }

  /* 按住确认的进度：从左往右铺满斜切的底（在 `.dbtn-bg` 里，随底一起斜；色条的 `::after` 压在它上面）。 */
  .dbtn-danger .progress {
    position: absolute;
    inset: 0 auto 0 0;
    background: color-mix(in srgb, var(--danger) 45%, transparent);
    width: 0%;
    pointer-events: none;
  }

  .dbtn-danger .progress-label,
  .dbtn .dbtn-label {
    position: relative;
    display: inline-block;
    transition:
      transform 200ms var(--ease-out-quint),
      letter-spacing 200ms var(--ease-out-quint);
  }

  /* 悬停时文字放大到 1.02、字距 1.4（`DialogButton.cs:255-262`：`spriteText.TransformSpacingTo(hoverSpacing)` 与 a39553d 新增的 `ScaleTo(1.02f)`，400 ms OutQuint；退出各一半）。 */
  .dbtn:hover .progress-label,
  .dbtn:hover .dbtn-label {
    transform: scale(1.02);
    letter-spacing: calc(var(--s1) * 1.4);
    transition-duration: 400ms;
  }
</style>
