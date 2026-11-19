<script lang="ts" module>
  import type { Slot } from './keybinds.ts'

  export interface ConflictPopoverInfo {
    /** 正在改键的动作（新绑定落在它的某一槽）。 */
    readonly actionId: string
    /** 被抢键位的动作（已有绑定）。 */
    readonly existingAction: string
    /** 冲突的键位（新绑定想要的，也是已有绑定现在占着的）。 */
    readonly key: Slot
    /** 新绑定落的那一槽原来的键位（不选新绑定时它留着）。 */
    readonly previousSlot: Slot
  }
</script>

<script lang="ts">
  // 253 E-N3：改键冲突提示，照官方 `KeyBindingConflictPopover`（`pinned-b11b274d`，`osu.Game/Overlays/Settings/Sections/Input/`）。
  //   · 出处与位置：`KeyBindingRow.ConflictResolution.cs:17-30` 的 `GetPopover()` 让弹层锚在出冲突的那一行；`PopoverContainer.updatePopoverPositioning`
  //     （osu-framework `PopoverContainer.cs:98-156`）在目标四周选放得下的一侧（面积大者胜，面积相同时靠前的赢：上、下依次），水平居中于目标，再把整块往容器里夹。
  //     设置页的 `PopoverContainer` 是内容区（`SettingsPanel.cs:113`），行占满它的宽，左右放不下，所以实际总是在行的上方或下方。这里的容器是改键子面板的内容区。
  //   · 内容（`KeyBindingConflictPopover.cs:49-107`）：宽 250 的一列，间距 10；说明文字、已有绑定预览、新绑定预览、两颗各占 0.48 宽的按钮（保留原绑定 / 应用新绑定，后者用 `DangerousButtonColour`）。
  //     预览（`:167-290`）：一行「动作名 + 键位」；悬停「保留原绑定」时已有的显示保留的键位（绿）、新的显示原来的键位（红）；悬停「应用新绑定」时反过来；都不悬停时两条都显示新键位（白）。
  //     悬停才算（`:296-306` 的 `IsHoveredBindable`），键盘焦点不算。已有的一方「未选中」时没有键位，显示「(none)」（`:285-286`）。
  //   · 动效（`OsuPopover.cs:57-71`）：PopIn 缩放 500 ms OutElasticHalf + 淡入 250 ms OutQuint；PopOut 缩放到 0.7 用 500 ms OutQuint + 淡出 250 ms OutQuint。缩放的原点是弹层贴着目标的那条边。
  //     盒子外 10 的边距是 `Body.Margin`，阴影 0 2 5 黑 0.3，圆角 10，内边距 20（`OsuPopover.cs:30-41`）。
  //   · 声音（`:44` 与基类）：弹出播 `UI/generic-error`，收起播缺省的收起样本；响不响由父级用的 `uiSounds` 标签决定，见下面两处 `uiSounds.play`。
  //   · 关闭（`PopoverContainer.cs:DismissOnMouseDownContainer`）：点弹层之外的任何地方都收起（点击照常落到被点的东西上）；Esc 收起（`Popover.cs:OnKeyDown`、`OsuPopover.cs:73-88` 的 Back）。收起 = 保留原绑定。
  //   · 键盘（264，推翻 46a 的「初始焦点在保留」）：官方弹层自己持焦点（`Popover.cs:RequestsFocus` / `AcceptsFocus`），按钮不持焦点；`OnPressed(Select)`（`KeyBindingConflictPopover.cs:156-165`）
  //     在 `!e.Repeat` 时直接 `applyNew()`，Select 绑的是 Enter / 小键盘 Enter / Space（`GlobalActionContainer.cs:92-94`）。所以这里初始焦点落在弹层本身，焦点在弹层上时这三个键 = 应用新绑定，按住重复的不算。
  //     网页里有官方没有的一个状态：用户 Tab 把焦点移到了某颗按钮上——这时 Enter / Space 走原生按钮激活（按的是哪颗就是哪颗），否则键盘用户 Tab 到「保留原绑定」再按 Enter 会得到相反的结果。
  import { untrack } from 'svelte'
  import { formatSlot } from './keybindEditorLogic.ts'
  import { actionDescription } from './actionDescriptions.ts'
  import { tweenTo } from '../shell/overlayMotion.ts'
  import { outElasticHalf, outQuint } from '../design/officialEasing.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { t } from '../i18n/index.ts'
  import { KeybindsPanelStrings as K } from '../i18n/strings/keybindsPanel.ts'

  interface Props {
    open: boolean
    /** 弹出时的快照。收起动画期间 `open` 已经为假，内容仍按它画。 */
    info: ConflictPopoverInfo | null
    /** 出冲突的那一行（弹层锚在它旁边）；被移出文档（换了标签页）就当作收起。 */
    anchorEl: HTMLElement | null
    /** 弹层必须留在里面的容器（官方的 `PopoverContainer`）。 */
    containerEl: HTMLElement | null
    onKeep: () => void
    onApply: () => void
    /** 打开之前持有焦点的元素已不在文档里时，焦点退到哪。 */
    fallbackFocus?: () => HTMLElement | null
  }
  let { open, info, anchorEl, containerEl, onKeep, onApply, fallbackFocus }: Props = $props()

  type Hovered = 'keep' | 'apply' | null
  let hovered = $state<Hovered>(null)
  let popEl = $state<HTMLElement | null>(null)

  // 官方 `updatePreviews`（`:144-154`）：没有悬停 → 两条都是 null（显示新键位、白字）；悬停保留 → 已有 = 选中；悬停应用 → 新 = 选中。
  const existingChosen = $derived(hovered === null ? null : hovered === 'keep')
  const newChosen = $derived(hovered === null ? null : hovered === 'apply')
  const existingText = $derived(info ? formatSlot(existingChosen === false ? null : info.key) : '')
  const newText = $derived(info ? formatSlot(newChosen === false ? info.previousSlot : info.key) : '')
  const stateOf = (chosen: boolean | null): 'chosen' | 'not-chosen' | 'neutral' => (chosen === null ? 'neutral' : chosen ? 'chosen' : 'not-chosen')

  // ---- 进出场：`present` 比 `open` 晚半拍落下，收起动画走完才撤 DOM（同 `ConfirmDialog.svelte`） ----
  let present = $state(false)
  let poseOpen = false
  let opener: HTMLElement | null = null
  /** 贴着目标的是哪条边：缩放的原点。 */
  let side = $state<'below' | 'above' | 'centre'>('below')

  $effect(() => {
    const o = open
    const el = popEl
    untrack(() => {
      if (o && !present) {
        present = true
        return
      }
      if (!el) return
      if (o && !poseOpen) {
        poseOpen = true
        opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
        place()
        void tweenTo(el, 'scale', '1', 500, outElasticHalf)
        void tweenTo(el, 'opacity', '1', 250, outQuint)
        uiSounds.play({ sample: 'error', tag: 'keybind-conflict-pop-in' })
        el.focus({ preventScroll: true })
      } else if (!o && poseOpen) {
        poseOpen = false
        hovered = null
        uiSounds.play({ sample: 'overlayPopOut', tag: 'keybind-conflict-pop-out' })
        const target = opener?.isConnected ? opener : (fallbackFocus?.() ?? null)
        target?.focus({ preventScroll: true })
        opener = null
        void Promise.all([tweenTo(el, 'scale', '0.7', 500, outQuint), tweenTo(el, 'opacity', '0', 250, outQuint)]).then((done) => {
          if (done.every(Boolean) && !open) present = false
        })
      }
    })
  })

  // ---- 落点：每帧跟着目标（官方每帧在 `UpdateAfterChildren` 里重算）；目标离开文档就收起（官方 `SetTarget(null)`）。 ----
  function place(): void {
    const el = popEl
    const box = containerEl
    const anchor = anchorEl
    if (!el || !box || !anchor || !anchor.isConnected) return
    const a = anchor.getBoundingClientRect()
    const c = box.getBoundingClientRect()
    const width = el.offsetWidth
    const height = el.offsetHeight
    const above = a.top - c.top
    const below = c.bottom - a.bottom
    const fitsAbove = height <= above && width <= c.width
    const fitsBelow = height <= below && width <= c.width
    // 官方挑「放得下」且面积最大的一侧，面积差在容器面积的 1% 以内算平，先到先得（上在下之前）。
    let next: 'below' | 'above' | 'centre' = 'centre'
    if (fitsAbove && fitsBelow) next = below - above > 0.01 * c.height ? 'below' : 'above'
    else if (fitsBelow) next = 'below'
    else if (fitsAbove) next = 'above'
    side = next
    const wantTop = next === 'below' ? a.bottom : next === 'above' ? a.top - height : a.top + a.height / 2 - height / 2
    const wantLeft = a.left + a.width / 2 - width / 2
    const left = Math.max(c.left, Math.min(wantLeft, c.right - width))
    const top = Math.max(c.top, Math.min(wantTop, c.bottom - height))
    el.style.left = `${Math.round(left)}px`
    el.style.top = `${Math.round(top)}px`
  }

  $effect(() => {
    if (!present) return
    let frame = 0
    const loop = (): void => {
      if (open) {
        if (anchorEl && !anchorEl.isConnected) onKeep()
        else place()
      }
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  })

  // 点弹层之外收起（`DismissOnMouseDownContainer`）：不拦截、不 `preventDefault`，点击照常落到被点的东西上。
  $effect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && popEl?.contains(target)) return
      onKeep()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  })

  // 键盘：Esc = 保留原绑定；焦点在弹层本身时 Enter / 小键盘 Enter / Space = 应用新绑定（官方 `Select`，`!Repeat`；见头注）；Tab 只在两颗按钮之间转（弹层不是模态，
  // 但焦点留在里面才不会落到被遮的表单上）。键盘事件不再往上冒，抽屉的 Esc（关抽屉）与 Tab 循环都不该看到它。
  function onKeydown(e: KeyboardEvent): void {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      onKeep()
      return
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault()
      if (!e.repeat) onApply()
      return
    }
    if (e.key !== 'Tab') return
    const buttons = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('button')]
    const first = buttons[0]
    const last = buttons[buttons.length - 1]
    if (!first || !last) return
    if (e.shiftKey && (document.activeElement === first || document.activeElement === e.currentTarget)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
</script>

{#snippet preview(role: 'existing' | 'new', action: string, chosen: boolean | null, text: string)}
  <div class="kc-preview" data-testid="keybinds-conflict-preview" data-role={role} data-state={stateOf(chosen)}>
    <span class="kc-preview-action">{actionDescription(action)}</span>
    <span class="kc-preview-key" data-testid="keybinds-conflict-preview-key">{text}</span>
  </div>
{/snippet}

{#if present && info}
  <div
    class="kc-popover"
    class:is-leaving={!open}
    data-side={side}
    role="alertdialog"
    aria-modal="true"
    aria-label={t(K.conflictTitle)}
    aria-describedby="keybinds-conflict-desc"
    tabindex="-1"
    inert={!open}
    bind:this={popEl}
    onkeydown={onKeydown}
    data-testid="keybinds-conflict-dialog"
  >
    <div class="kc-body">
      <p class="kc-text" id="keybinds-conflict-desc">{t(K.conflictDetected)}</p>
      {@render preview('existing', info.existingAction, existingChosen, existingText)}
      {@render preview('new', info.actionId, newChosen, newText)}
      <div class="kc-actions">
        <button
          type="button"
          class="kc-button kc-keep"
          onpointerenter={() => (hovered = 'keep')}
          onpointerleave={() => (hovered = null)}
          onclick={onKeep}
          data-testid="keybinds-conflict-keep">{t(K.conflictKeep)}</button
        >
        <button
          type="button"
          class="kc-button kc-apply"
          onpointerenter={() => (hovered = 'apply')}
          onpointerleave={() => (hovered = null)}
          onclick={onApply}
          data-testid="keybinds-conflict-apply">{t(K.conflictApply)}</button
        >
      </div>
    </div>
  </div>
{/if}

<style>
  /* 官方 `Body.Margin = 10`：弹层的包围盒比可见的主体大一圈，定位按包围盒算。固定定位、起始不可见（`opacity 0` + `scale 0.7`）：进场的两条轨从这里起步，不会闪一帧全开的样子。
   * 缩放原点是贴着目标的那条边中点（官方 `Popover` 的 `Origin` 就在附着点上）。`left` / `top` 由脚本每帧写。 */
  .kc-popover {
    position: fixed;
    z-index: 50;
    box-sizing: border-box;
    padding: calc(var(--s1) * 10);
    opacity: 0;
    scale: 0.7;
    transform-origin: 50% 0;
    color: var(--text-primary);
    font-family: var(--font-family-base, sans-serif);
  }

  .kc-popover[data-side='above'] {
    transform-origin: 50% 100%;
  }

  .kc-popover[data-side='centre'] {
    transform-origin: 50% 50%;
  }

  .kc-popover.is-leaving {
    pointer-events: none;
  }

  /* 容器本身只是 `tabindex="-1"` 的焦点后备（初始焦点就在它上面，官方弹层自己持焦点），不是控件，不画全局焦点环。 */
  .kc-popover:focus-visible {
    outline: none;
  }

  /* `OsuPopover`：内边距 20、圆角 10、阴影 (0, 2) 半径 5 黑 0.3；内容宽 250（`KeyBindingConflictPopover.cs:56`），纵向间距 10。 */
  .kc-body {
    box-sizing: content-box;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 10);
    width: calc(var(--s1) * 250);
    padding: calc(var(--s1) * 20);
    border-radius: calc(var(--s1) * 10);
    background: var(--surface-2);
    box-shadow: 0 calc(var(--s1) * 2) calc(var(--s1) * 5) hsl(0 0% 0% / 0.3);
  }

  .kc-text {
    margin: 0 0 calc(var(--s1) * 10);
    font-size: calc(var(--s1) * 16);
    line-height: 1.35;
  }

  /* 预览行：圆角 5、`FormControlBackground`；左边动作名（外边距 9），右边键位盒（`Background6`、圆角 5、左右外边距 5、最小宽 60、字 14 粗）。 */
  .kc-preview {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--s1) * 8);
    border-radius: calc(var(--s1) * 5);
    background: var(--surface-3);
  }

  .kc-preview-action {
    margin: calc(var(--s1) * 9);
    min-width: 0;
    font-size: calc(var(--s1) * 14);
    color: var(--text-secondary);
  }

  .kc-preview-key {
    box-sizing: border-box;
    min-width: calc(var(--s1) * 60);
    margin-right: calc(var(--s1) * 5);
    padding: calc(var(--s1) * 5);
    border-radius: calc(var(--s1) * 5);
    background: var(--surface-1);
    text-align: center;
    text-transform: uppercase;
    font-size: calc(var(--s1) * 14);
    font-weight: 700;
    white-space: nowrap;
    transition: color 120ms var(--ease-out-quint);
  }

  /* 官方 `Colour4.White` / `Green1` / `Red1`（`:269-281`）。绿色没有全局令牌，取与 `--danger-text` 同明度的青绿。 */
  .kc-preview[data-state='neutral'] .kc-preview-key {
    color: var(--text-primary);
  }

  .kc-preview[data-state='chosen'] .kc-preview-key {
    color: hsl(150 70% 72%);
  }

  .kc-preview[data-state='not-chosen'] .kc-preview-key {
    color: var(--danger-text);
  }

  /* 两颗按钮各占 0.48 宽（`:84-102`）、高 40（`RoundedButton`）。「应用新绑定」是危险色（`DangerousButtonColour`），保留的是主色。 */
  .kc-actions {
    display: flex;
    justify-content: space-between;
    margin-top: calc(var(--s1) * 10);
  }

  .kc-button {
    box-sizing: border-box;
    width: 48%;
    height: calc(var(--s1) * 40);
    padding: 0 calc(var(--s1) * 8);
    border: 0;
    border-radius: calc(var(--s1) * 5);
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--s1) * 14);
    font-weight: 600;
    cursor: pointer;
    transition: filter 150ms var(--ease-out-quint);
  }

  .kc-keep {
    background: var(--accent-strong);
  }

  .kc-apply {
    background: var(--danger-strong);
  }

  .kc-button:hover {
    filter: brightness(1.15);
  }

  .kc-button:active {
    filter: brightness(0.9);
  }
</style>
