<script lang="ts" generics="T extends string | number">
  // 46i：共用下拉（官方 `OsuDropdown` / `ShearedDropdown` / `FormDropdown`，三种头部形态），替换全站的浏览器原生 `<select>`。
  // 规则表（逐条 `file:line`）、键盘行为的官方与偏离、搜索条的结论：`.scratch/rebuild/lane-reports-2026-10-01/46i-evidence/official-rules.md`。
  // 键盘与预选的纯逻辑、菜单落点在 `dropdownLogic.ts`（单测接缝）；本组件只管 DOM、动效与事件。
  //
  // 契约：受控组件，形状对齐原生 `<select>` 的用法——宿主给 `value` 与 `options`，选中时调 `onchange(value)`，宿主改了自己的状态再传回来；
  //   组件自己不改显示的值（设置页的「随机皮肤」要把下拉退回原值，只能这样）。值相同的选择不触发 `onchange`（原生 `change` 同）。
  //   `value` 不在 `options` 里（例如 `null`）时头部显示 `placeholder`（如「请选择」）。
  //   `label` 是触发器的可读名称（`aria-label`），`labelledby` 指向外部的标签元素。`unit` 是官方 1 个单位对应多少 CSS 长度（默认 1px；选歌页传 `var(--ss-u)`，设置抽屉传外层单位 `var(--s1)`，49y）。
  //
  // 与页面其余部分的关系（照 `ContextMenu.svelte`）：
  //   · 菜单挂到 `document.body` 下：屏内挂载会被设置抽屉的 `transform` / 面板的 `overflow` 截断（原生弹出层不会），挂在 body 下 `position: fixed` 就不会。
  //     打开时把触发器最近的 `data-theme` 抄到菜单上（`--ov-*` 随屏幕换色相，菜单在 body 下读不到屏幕的那一层）、把 1 个单位折成 px 写到菜单上。
  //   · 打开期间登记浮层门（`overlayGate.ts` 的 `'dropdown'`），选歌页等屏幕热键让位；菜单打开期间的键盘在窗口捕获阶段处理并截下（Esc 不会再落到设置抽屉、选歌页上）。
  //   · 焦点始终留在触发器上（ARIA 的 select-only combobox：`aria-activedescendant` 指向预选项），选项是 `role="option"` 的 `div`，不可聚焦。
  //   · 关闭条件：Esc（有搜索词时先清词）、Tab、菜单外按下指针、窗口失焦、窗口缩放、触发器的祖先滚动并把触发器带离了菜单排版时的位置（迟到的 scroll 事件不算，见 `triggerMoved`）；选中一项后关闭。关闭都不改值，除了「提交」。
  //   · 44 段 E：界面音效直接在本组件里接（官方 `OsuDropdown.cs`，`pinned-b11b274d`）：菜单打开 / 关闭各响一次（`:83-84,95,103`；关闭只在打开过之后响，本组件只有打开着才能关）；
  //     条目悬停 `HoverSounds`（`:244`，缺省样本集）；头部：斜切 / 普通形态是 `HoverClickSounds`（`:404`、`ShearedDropdown.cs:194`），Form 形态的头部只有表单背景的 `HoverSounds`
  //     （`FormControlBackground.cs:65`），没有点击音。`onevent` 仍保留给宿主（`dropdownLogic.ts` 的 `DropdownEvent`）。
  //   · 值真的变了时触发器上还会冒一个 `dropdowncommit`（选歌页用它收回搜索框焦点）。
  import { tick } from 'svelte'
  import { hoverClickSounds, hoverSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { setOverlayOpen } from './overlayGate.ts'
  import {
    DROPDOWN_COMMIT_EVENT,
    dropdownKey,
    placeDropdownMenu,
    triggerMoved,
    visibleIndices,
    type DropdownCommitDetail,
    type DropdownEvent,
    type DropdownItem,
    type DropdownKeyState,
    type DropdownVariant,
  } from './dropdownLogic.ts'

  interface Props {
    /** 当前值；不在 `options` 里（或 `null`）时头部显示 `placeholder`。 */
    value: T | null
    options: readonly { readonly value: T; readonly label: string }[]
    variant: DropdownVariant
    /** 触发器的可读名称（`aria-label`）。 */
    label?: string
    labelledby?: string
    describedby?: string
    /** 斜切头部左侧的标签块文字（官方 `ShearedDropdown(label)`）；其它形态不画。 */
    caption?: string
    placeholder?: string
    disabled?: boolean
    testid?: string
    /** 官方 1 个单位对应的 CSS 长度。 */
    unit?: string
    /** 菜单最高多少官方单位（官方 `FormDropdown.MaxHeight` 默认 200、设置页的 `OsuDropdown` 也是 200；其余不限）。 */
    maxHeight?: number
    onchange: (value: T) => void
    onevent?: (event: DropdownEvent) => void
  }
  let { value, options, variant, label, labelledby, describedby, caption, placeholder = '', disabled = false, testid, unit = '1px', maxHeight, onchange, onevent }: Props = $props()

  /** 官方打开 / 关闭的淡入淡出与尺寸变化都是 300 ms OutQuint（`OsuDropdown.cs:94,102,121`）。 */
  const FADE_MS = 300
  /** 菜单离视口边缘至少留的 CSS 像素。 */
  const VIEWPORT_MARGIN = 8

  const uid = $props.id()
  const listId = `${uid}-list`
  const optionId = (index: number): string => `${uid}-opt-${index}`

  let rootEl = $state<HTMLDivElement | null>(null)
  let probeEl = $state<HTMLSpanElement | null>(null)
  let triggerEl = $state<HTMLButtonElement | null>(null)
  let menuEl = $state<HTMLDivElement | null>(null)
  let itemsEl = $state<HTMLDivElement | null>(null)

  /** 展开的意图（立即变）；`mounted` 是菜单还在 DOM 里（含淡出的 300 ms）。 */
  let open = $state(false)
  let mounted = $state(false)
  /** 展开态样式：不透明、Form 的上外边距 0 → 5。关闭时变回假（淡出）。 */
  let shown = $state(false)
  /** 高度已经从 0 长到内容高；关闭时不变回去（官方 `AnimateClose` 只淡出，`UpdateSize` 不在关闭时跑）。 */
  let expanded = $state(false)
  let term = $state('')
  let preselected = $state<number | null>(null)
  let place = $state<{ left: number; top: number; bottom: number; width: number; height: number; side: 'below' | 'above' } | null>(null)
  let menuTheme = $state<string | null>(null)
  let menuUnit = $state('1px')
  let closeTimer = 0
  /** 菜单排版时量到的触发器位置：滚动事件到来时拿它比对，触发器真的动了才收起（`triggerMoved`）。 */
  let anchor: { top: number; left: number } | null = null
  /** 这一次展开是鼠标点开的还是键盘展开的：展开期间按键提交的来源跟着它走（见 `DropdownCommitDetail`）。 */
  let openedBy: DropdownCommitDetail['source'] = 'keyboard'

  const items = $derived<DropdownItem[]>(options.map((option) => ({ value: String(option.value), label: option.label })))
  const selectedIndex = $derived.by<number | null>(() => {
    if (value === null || value === undefined) return null
    const at = items.findIndex((item) => item.value === String(value))
    return at >= 0 ? at : null
  })
  const visible = $derived(visibleIndices(items, term))
  /** 读屏感知的「当前项」：有预选用预选，没有就回落到选中项（官方 `PreselectedItem` 同样回落，`Dropdown.cs:511-512`）；被搜索词筛掉的不算。 */
  const activeIndex = $derived.by<number | null>(() => {
    if (!open) return null
    const at = preselected ?? selectedIndex
    return at !== null && visible.includes(at) ? at : null
  })
  const headerText = $derived(selectedIndex !== null ? items[selectedIndex].label : placeholder)
  const keyState = $derived<DropdownKeyState>({ open, items, selected: selectedIndex, preselected, term })

  function emit(event: DropdownEvent): void {
    onevent?.(event)
  }

  /** 探针宽 = `PROBE_UNITS` 个单位：排版把宽度取整到 1/64 px，只量 1 个单位会丢掉最多 1.5% 的精度（0.8885 读成 0.875），量 64 个再除回来误差降到 1/4096 px。 */
  const PROBE_UNITS = 64

  /** 1 个官方单位折成多少 CSS 像素：探针元素宽 = `PROBE_UNITS * var(--dd-u)`，浏览器替我们把 `var()` / `calc()` 算完。 */
  function unitPx(): number {
    return (probeEl?.getBoundingClientRect().width ?? 0) / PROBE_UNITS || 1
  }

  function toBody(node: HTMLElement): { destroy: () => void } {
    document.body.append(node)
    return { destroy: () => node.remove() }
  }

  /** 官方 `Dropdown.updateItemSelection` 之后的 `Current.Value = value`：值没变就什么都不发生。 */
  function commit(index: number, source: DropdownCommitDetail['source']): void {
    const option = options[index]
    if (!option || String(option.value) === (value === null || value === undefined ? '' : String(value))) return
    onchange(option.value)
    const detail: DropdownCommitDetail = { source, value: String(option.value) }
    triggerEl?.dispatchEvent(new CustomEvent<DropdownCommitDetail>(DROPDOWN_COMMIT_EVENT, { bubbles: true, detail }))
    emit({ type: 'select', value: String(option.value) })
  }

  function layout(): void {
    if (!triggerEl || !itemsEl || !menuEl) return
    const rect = triggerEl.getBoundingClientRect()
    anchor = { top: rect.top, left: rect.left }
    const u = unitPx()
    const css = getComputedStyle(menuEl)
    const border = Number.parseFloat(css.borderTopWidth) + Number.parseFloat(css.borderBottomWidth)
    // 触发器与菜单的间距：`OsuDropdownHeader.Margin.Bottom = 4`（`OsuDropdown.cs:365`）；斜切菜单上外边距 5（`ShearedDropdown.cs:58`）；
    // Form 展开后上外边距 5（`FormDropdown.cs:307`，从 0 动过来，所以 `top` 先放在触发器下沿、外边距补那 5）。
    const gap = (variant === 'osu' ? 4 : 5) * u
    const placed = placeDropdownMenu({
      triggerTop: rect.top,
      triggerBottom: rect.bottom,
      gap,
      contentHeight: itemsEl.offsetHeight + border,
      maxHeight: (maxHeight ?? (variant === 'form' ? 200 : Number.POSITIVE_INFINITY)) * u,
      viewportHeight: document.documentElement.clientHeight,
      margin: VIEWPORT_MARGIN,
    })
    place = {
      // 斜切菜单的 `Padding = (L −6, R 6)`（`ShearedDropdown.cs:59-63`）：内容整体左移 6，使菜单上沿对齐斜切头部下沿（头部高 30 × 斜切 0.2 = 6）。
      left: variant === 'sheared' ? rect.left - 6 * u : rect.left,
      top: variant === 'form' && placed.side === 'below' ? placed.top - gap : placed.top,
      // 翻到上方时贴着触发器的上沿（距视口下缘的距离）：高度从 0 长出来时向上生长，不是顶边固定、下缘从远处伸过来。
      bottom: document.documentElement.clientHeight - (rect.top - gap),
      width: rect.width,
      height: placed.height,
      side: placed.side,
    }
  }

  /** 触发器水平方向相对排版时动了（祖先的 transform 动画，不是滚动）：菜单平移同样的量，并把锚点的横坐标换成现在的，纵坐标不动（纵向的位移留给滚动判定）。 */
  function followTriggerX(): void {
    if (!triggerEl || !place || !anchor) return
    const dx = triggerEl.getBoundingClientRect().left - anchor.left
    if (Math.abs(dx) <= 0.01) return
    place = { ...place, left: place.left + dx }
    anchor = { top: anchor.top, left: anchor.left + dx }
  }

  /** 选中的那一项滚进菜单的可见高度里（官方 `SelectItem` 的 `ScrollIntoView`，`Dropdown.cs:520-526`）；展开动画开始前就定好，菜单长到目标高时它已经在视野里。 */
  function scrollSelectedIntoView(): void {
    if (!menuEl || !place || selectedIndex === null) return
    const option = menuEl.querySelector<HTMLElement>(`#${CSS.escape(optionId(selectedIndex))}`)
    if (!option) return
    const bottom = option.offsetTop + option.offsetHeight
    const pad = itemsEl ? Number.parseFloat(getComputedStyle(itemsEl).paddingBottom) : 0
    menuEl.scrollTop = Math.max(0, bottom + pad - place.height)
  }

  const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))

  async function openMenu(by: DropdownCommitDetail['source']): Promise<void> {
    if (open || disabled || items.length === 0 || !triggerEl) return
    window.clearTimeout(closeTimer)
    openedBy = by
    anchor = null
    open = true
    term = ''
    preselected = null
    shown = false
    expanded = false
    place = null
    menuTheme = triggerEl.closest('[data-theme]')?.getAttribute('data-theme') ?? null
    menuUnit = `${unitPx()}px`
    mounted = true
    triggerEl.focus({ preventScroll: true })
    emit({ type: 'open' })
    uiSounds.play({ sample: 'dropdownOpen', tag: `dropdown-open:${testid ?? ''}` })
    await tick()
    if (!open || !menuEl) return
    layout()
    await tick()
    scrollSelectedIntoView()
    // 先让「收起」的样式落一帧，下一帧再切到展开态，过渡才有起点。
    await nextFrame()
    if (!open) return
    expanded = true
    shown = true
  }

  function closeMenu(): void {
    if (!open) return
    open = false
    shown = false
    emit({ type: 'close' })
    uiSounds.play({ sample: 'dropdownClose', tag: `dropdown-close:${testid ?? ''}` })
    window.clearTimeout(closeTimer)
    closeTimer = window.setTimeout(() => {
      mounted = false
      place = null
      term = ''
      preselected = null
    }, FADE_MS + 50)
  }

  function toggleMenu(by: DropdownCommitDetail['source']): void {
    if (open) closeMenu()
    else void openMenu(by)
  }

  function setPreselected(index: number | null): void {
    preselected = index
    if (index === null || !menuEl) return
    void tick().then(() => menuEl?.querySelector<HTMLElement>(`#${CSS.escape(optionId(index))}`)?.scrollIntoView({ block: 'nearest' }))
  }

  /** 菜单打开期间的键盘：窗口捕获阶段，不依赖焦点此刻落在哪；处理了的键截下，没处理的放行。 */
  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return
    const result = dropdownKey(keyState, event)
    const consume = (): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    switch (result.kind) {
      case 'preselect':
        consume()
        setPreselected(result.index)
        return
      case 'term':
        consume()
        term = result.term
        setPreselected(result.preselected)
        return
      case 'commit':
        consume()
        if (result.index !== null) commit(result.index, openedBy)
        closeMenu()
        return
      case 'close':
        consume()
        closeMenu()
        return
      case 'close-pass':
        closeMenu()
        return
      default:
        return
    }
  }

  /** 闭合时触发器自己的键：↑ ↓ Home End 直接改选（官方 `DropdownHeader` 的 `ChangeSelection`，网页改成焦点触发），Enter / 空格 / Alt+↓ 展开。 */
  function onTriggerKeydown(event: KeyboardEvent): void {
    if (open || event.isComposing || event.keyCode === 229) return
    const result = dropdownKey(keyState, event)
    if (result.kind === 'select') {
      event.preventDefault()
      commit(result.index, 'keyboard')
    } else if (result.kind === 'open') {
      event.preventDefault()
      void openMenu('keyboard')
    }
  }

  /** 空格的原生激活在 keyup 上：keydown 已经由上面接管，这里挡掉随后的 click，免得展开又立刻收起。 */
  function onTriggerKeyup(event: KeyboardEvent): void {
    if (event.key === ' ') event.preventDefault()
  }

  /** 键盘展开走 `onTriggerKeydown`（Enter / 空格 / Alt+↓ 已 `preventDefault`，不会再合成 click），所以到这里的 click 都是鼠标点的。 */
  function onTriggerClick(): void {
    emit({ type: 'header-click' })
    toggleMenu('pointer')
  }

  // 打开期间的关闭条件与键盘。
  $effect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && (menuEl?.contains(target) || triggerEl?.contains(target))) return
      closeMenu()
    }
    // 只认「触发器的祖先在滚、且触发器真的动了」：菜单是 fixed 定位，祖先一滚把触发器带走它就和触发器脱节；轮播之类无关区域的滚动（选歌后的滚动动画）不该把菜单收掉；
    // 点击前刚滚过的触发器，scroll 事件下一帧才到，那时触发器相对排版时没动（`triggerMoved`）。
    const onScroll = (event: Event): void => {
      const target = event.target
      if (!(target instanceof Node) || !triggerEl || !target.contains(triggerEl)) return
      followTriggerX() // 滑入中的抽屉先于 rAF 回调收到 scroll：横向的位移先并进锚点，免得把「正在滑」当成「被滚走」
      if (triggerMoved(anchor, triggerEl.getBoundingClientRect())) closeMenu()
    }
    const dismiss = (): void => closeMenu()
    window.addEventListener('keydown', onWindowKeydown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('keydown', onWindowKeydown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
    }
  })

  // 143：菜单挂在 body 下、`position: fixed`，不随触发器祖先的 `transform` 走（设置抽屉 600 ms 的滑入就是 `transform` 动画，官方的菜单是抽屉的子节点，跟着抽屉动）。
  // 打开期间逐帧把触发器水平方向的位移同步给菜单（`followTriggerX`）；垂直方向不跟：垂直移动只会来自滚动，由 scroll 监听按 `triggerMoved` 收起。
  $effect(() => {
    if (!open) return
    let frame = requestAnimationFrame(function follow() {
      followTriggerX()
      frame = requestAnimationFrame(follow)
    })
    return () => cancelAnimationFrame(frame)
  })

  // 浮层门：打开期间登记，关闭或卸载就撤销。
  $effect(() => {
    if (!open) return
    setOverlayOpen('dropdown', true)
    return () => setOverlayOpen('dropdown', false)
  })

  // 搜索词改了、条目变了：内容高变了，菜单高度跟着走（官方 `UpdateSize`：300 ms OutQuint）。
  $effect(() => {
    void visible.length
    void items
    if (!open || !itemsEl) return
    const el = itemsEl
    void tick().then(() => {
      if (open && itemsEl === el && place !== null) layout()
    })
  })

  // 禁用了就收起（官方 `Current.DisabledChanged`：禁用时菜单关闭）。
  $effect(() => {
    if (disabled && open) closeMenu()
  })

  $effect(() => () => window.clearTimeout(closeTimer))
</script>

<div class="dd dd--{variant}" data-ui-sounds="own" bind:this={rootEl} style:--dd-u={unit}>
  <span class="dd-probe" aria-hidden="true" bind:this={probeEl}></span>
  <button
    type="button"
    class="dd-trigger"
    class:is-open={open}
    class:is-placeholder={selectedIndex === null}
    role="combobox"
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={mounted ? listId : undefined}
    aria-activedescendant={activeIndex !== null ? optionId(activeIndex) : undefined}
    aria-label={label}
    aria-labelledby={labelledby}
    aria-describedby={describedby}
    {disabled}
    data-testid={testid}
    data-value={selectedIndex === null ? '' : items[selectedIndex].value}
    data-open={open ? 'true' : 'false'}
    data-dropdown-trigger=""
    data-key-widget=""
    bind:this={triggerEl}
    use:hoverClickSounds={{ set: 'default', buttons: variant === 'form' ? [] : undefined, tag: `dropdown-header:${testid ?? ''}` }}
    onclick={onTriggerClick}
    onkeydown={onTriggerKeydown}
    onkeyup={onTriggerKeyup}
    onpointerenter={() => emit({ type: 'header-hover' })}
  >
    {#if variant === 'form'}
      <span class="dd-form-bg" aria-hidden="true"></span>
    {/if}
    {#if variant === 'sheared' && caption}
      <span class="dd-label" aria-hidden="true">{caption}</span>
    {/if}
    <span class="dd-value-cell">
      {#if open && term !== ''}
        <span class="dd-term">{term}</span>
      {:else}
        <span class="dd-value">{headerText}</span>
      {/if}
      <!-- 宽度占位：每个选项的文字叠在同一格里不可见，触发器宽度取最长的那一项（原生 `<select>` 也是这样），换选项时整行不跟着伸缩。
           文字走 `::before` 的 `attr()`，不进 `textContent`，读屏与断言都不会读到它。 -->
      {#each items as item (item.value)}
        <span class="dd-sizer" aria-hidden="true" data-label={item.label}></span>
      {/each}
      {#if placeholder !== ''}
        <span class="dd-sizer" aria-hidden="true" data-label={placeholder}></span>
      {/if}
    </span>
    <svg class="dd-chevron" viewBox="0 0 10 10" aria-hidden="true" focusable="false"><path d="M1.5 3.25L5 6.75l3.5-3.5" /></svg>
  </button>
</div>

{#if mounted}
  <div
    class="dd-menu dd-menu--{variant}"
    class:is-shown={shown}
    class:is-below={place?.side !== 'above'}
    data-testid={testid ? `${testid}-menu` : undefined}
    data-theme={menuTheme ?? undefined}
    bind:this={menuEl}
    use:toBody
    style:--dd-u={menuUnit}
    style:left={place ? `${place.left}px` : '0px'}
    style:top={place?.side === 'above' ? 'auto' : place ? `${place.top}px` : '0px'}
    style:bottom={place?.side === 'above' ? `${place.bottom}px` : undefined}
    style:width={place ? `${place.width}px` : undefined}
    style:height={place && expanded ? `${place.height}px` : '0px'}
    style:visibility={place ? undefined : 'hidden'}
    role="presentation"
    onwheel={(event) => {
      // Alt+滚轮是全局调音量（官方 `ScrollAdjustsVolume(requireAltPressed: true)`，PR 38956），放行给 `App.svelte` 的全局处理。
      if (!event.altKey) event.stopPropagation()
    }}
  >
    <div class="dd-items" id={listId} role="listbox" aria-label={label} aria-labelledby={label ? undefined : labelledby} bind:this={itemsEl}>
      {#each visible as index (index)}
        {@const item = items[index]}
        <!-- 条目不可聚焦（焦点留在触发器上，ARIA 的 select-only combobox 写法）：键盘由窗口捕获处理，这里只响应指针。`mousedown` 默认动作挡掉，触发器才不会失焦。 -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
        <div
          class="dd-item"
          class:is-selected={index === selectedIndex}
          class:is-pre={index === preselected}
          id={optionId(index)}
          role="option"
          aria-selected={index === selectedIndex}
          data-value={item.value}
          data-testid={testid ? `${testid}-option-${item.value}` : undefined}
          use:hoverSounds={{ set: 'default', tag: `dropdown-item:${testid ?? ''}` }}
          onpointerenter={() => {
            preselected = index
            emit({ type: 'item-hover', value: item.value })
          }}
          onmousedown={(event) => event.preventDefault()}
          onclick={() => {
            commit(index, 'pointer')
            closeMenu()
          }}
        >
          <span class="dd-item-bg" aria-hidden="true"></span>
          <span class="dd-item-fg">
            <svg class="dd-item-arrow" viewBox="0 0 8 8" aria-hidden="true" focusable="false"><path d="M2.5 1L5.5 4l-3 3" /></svg>
            <span class="dd-item-label">{item.label}</span>
          </span>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  /* 尺寸全部是官方数字乘 `--dd-u`（见头注释的 `unit`）。三种头部形态各自的出处：
   *   · osu：`OsuDropdownHeader`（`OsuDropdown.cs:360-405`）高 40、圆角 5、前景内边距 10、ChevronDown 10 右边距 2；
   *   · sheared：`ShearedDropdownHeader`（`ShearedDropdown.cs:114-195`）圆角 `ShearedButton.CORNER_RADIUS` 7（`ShearedButton.cs:20`）、高 30、标签块横向内边距 10、值文字横向 10 右留 15、ChevronDown 10；
   *   · form：`FormDropdownHeader`（`FormDropdown.cs:95-265`）内边距 9、ChevronDown 16 在右下角右边距 5、值文字右留 25、背景四态（`FormControlBackground.cs`，边框 2.5、圆角 5）。
   * 菜单（`OsuDropdownMenu`，`OsuDropdown.cs:57-193`）圆角 5、条目区内边距 5；Form 菜单（`FormDropdown.cs:289-316`）条目区内边距 9、带边框、上外边距展开时 0 → 5。
   * 颜色全走 `app.css` 的 `--dropdown-*`（对应官方 `OverlayColourProvider` 色槽，各令牌的出处写在令牌声明处）。 */
  .dd {
    position: relative;
    display: flex;
    min-width: 0;
    max-width: 100%;
    font-family: var(--font-family-base, inherit);
    font-size: calc(var(--dd-u) * 16);
    line-height: 1.25;
    color: var(--text-primary);
  }

  /* 官方单位的宽度探针（`unitPx()` 读它，宽 = 64 个单位，见 `PROBE_UNITS`）。 */
  .dd-probe {
    position: absolute;
    left: 0;
    top: 0;
    width: calc(var(--dd-u) * 64);
    height: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .dd-trigger {
    -webkit-appearance: none;
    appearance: none;
    position: relative;
    z-index: 0;
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    margin: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .dd-trigger:disabled {
    cursor: not-allowed;
  }

  .dd-trigger.is-placeholder .dd-value {
    color: var(--text-muted);
  }

  /* 值文字格：当前值与全部选项的宽度占位叠在同一格里。 */
  .dd-value-cell {
    display: grid;
    flex: 1 1 auto;
    align-items: center;
    min-width: 0;
  }

  .dd-value,
  .dd-term,
  .dd-sizer {
    grid-area: 1 / 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }

  .dd-value,
  .dd-term {
    text-overflow: ellipsis;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }

  .dd-sizer {
    height: 0;
    visibility: hidden;
    pointer-events: none;
  }

  .dd-sizer::before {
    content: attr(data-label);
  }

  .dd-chevron {
    flex: none;
    width: calc(var(--dd-u) * 10);
    height: calc(var(--dd-u) * 10);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
    /* 展开时翻转：`ScaleTo((1, -1), 300, OutQuint)`（`OsuDropdown.cs:461`、`ShearedDropdown.cs:257`、`FormDropdown.cs:262`）。 */
    transition: transform 300ms var(--ease-out-quint, ease-out);
  }

  .dd-trigger.is-open .dd-chevron {
    transform: scaleY(-1);
  }

  /* ---- osu ---- */
  .dd--osu .dd-trigger {
    height: calc(var(--dd-u) * 40);
    padding: 0 calc(var(--dd-u) * 10);
    border-radius: calc(var(--dd-u) * 5);
    background: var(--dropdown-header-bg);
  }

  .dd--osu .dd-trigger:hover:not(:disabled) {
    background: var(--dropdown-header-hover);
  }

  /* 禁用：`Alpha = 0.3`（`OsuDropdown.cs:443`）。 */
  .dd--osu .dd-trigger:disabled {
    opacity: 0.3;
  }

  .dd--osu .dd-chevron {
    margin-right: calc(var(--dd-u) * 2);
    margin-left: calc(var(--dd-u) * 4);
  }

  /* ---- sheared：斜切只画在形状层 `::before` 上，文字与按钮盒正立（同 43f「斜切的做法」）；斜切以右上角为原点，右端不会探出盒子 ---- */
  .dd--sheared .dd-trigger {
    height: calc(var(--dd-u) * 30);
    padding: 0 calc(var(--dd-u) * 10 + var(--dd-u) * 30 * 0.2) 0 calc(var(--dd-u) * 10);
  }

  .dd--sheared .dd-trigger::before,
  .dd--sheared .dd-label::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    border-radius: calc(var(--dd-u) * 7);
    background: var(--dropdown-header-bg);
    transform: skewX(calc(var(--shear-angle, 11.31deg) * -1));
    transform-origin: right top;
    pointer-events: none;
  }

  /* 1px 细描边：与选歌页其余斜切控件同（43f：保留 px，不随单位）。 */
  .dd--sheared .dd-trigger::before {
    border: 1px solid var(--border-default);
  }

  .dd--sheared .dd-trigger:hover:not(:disabled)::before {
    background: var(--dropdown-header-hover);
  }

  /* 斜切头部的键盘焦点环画在形状层上（环跟着斜），原生矩形环关掉。 */
  .dd--sheared .dd-trigger:focus-visible {
    outline: none;
  }

  .dd--sheared .dd-trigger:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 官方禁用：整个头部变灰 `Gray(0.6)`（`ShearedDropdown.cs:239`）。 */
  .dd--sheared .dd-trigger:disabled {
    opacity: 0.6;
  }

  .dd--sheared .dd-label {
    position: relative;
    z-index: 0;
    flex: none;
    align-self: stretch;
    display: flex;
    align-items: center;
    /* 标签块：横向内边距 10、纵向 7（`ShearedDropdown.cs:150-155`），半粗（`:156`）。 */
    margin-left: calc(var(--dd-u) * -10);
    margin-right: calc(var(--dd-u) * 10);
    padding: 0 calc(var(--dd-u) * 10);
    font-weight: var(--font-weight-semibold, 600);
    white-space: nowrap;
  }

  .dd--sheared .dd-label::before {
    background: var(--dropdown-sheared-label-bg);
  }

  .dd--sheared .dd-value-cell {
    padding-right: calc(var(--dd-u) * 15);
  }

  /* ---- form ---- */
  .dd--form .dd-trigger {
    padding: calc(var(--dd-u) * 9);
    border-radius: calc(var(--dd-u) * 5);
  }

  .dd--form .dd-value-cell {
    padding-right: calc(var(--dd-u) * 25);
  }

  .dd--form .dd-chevron {
    position: absolute;
    right: calc(var(--dd-u) * (9 + 5));
    bottom: calc(var(--dd-u) * 9);
    width: calc(var(--dd-u) * 16);
    height: calc(var(--dd-u) * 16);
    color: var(--dropdown-form-text);
  }

  .dd--form .dd-trigger {
    color: var(--dropdown-form-text);
  }

  .dd--form .dd-trigger:disabled,
  .dd--form .dd-trigger:disabled .dd-chevron {
    color: var(--dropdown-form-text-disabled);
  }

  /* 背景四态（`FormControlBackground.updateStyle`，`FormControlBackground.cs:93-133`）：颜色与边框都是 250 ms OutQuint（`:130-132`）。
   * 渐变不能直接过渡，常态底色之上叠两层渐变（悬停 / 展开聚焦），各自淡入淡出。边框常态与底同色（看不见），悬停 Light4、展开 Highlight1。 */
  .dd-form-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    overflow: hidden;
    border: calc(var(--dd-u) * 2.5) solid transparent;
    border-radius: calc(var(--dd-u) * 5);
    background: var(--dropdown-form-bg);
    pointer-events: none;
    transition:
      background-color 250ms var(--ease-out-quint, ease-out),
      border-color 250ms var(--ease-out-quint, ease-out);
  }

  .dd-form-bg::before,
  .dd-form-bg::after {
    content: '';
    position: absolute;
    inset: 0;
    opacity: 0;
    transition: opacity 250ms var(--ease-out-quint, ease-out);
  }

  .dd-form-bg::before {
    background: var(--dropdown-form-bg-hover);
  }

  .dd-form-bg::after {
    background: var(--dropdown-form-bg-focus);
  }

  .dd--form .dd-trigger:hover:not(:disabled) .dd-form-bg {
    border-color: var(--dropdown-form-border-hover);
  }

  .dd--form .dd-trigger:hover:not(:disabled) .dd-form-bg::before {
    opacity: 1;
  }

  .dd--form .dd-trigger.is-open:not(:disabled) .dd-form-bg {
    border-color: var(--dropdown-form-border-focus);
  }

  .dd--form .dd-trigger.is-open:not(:disabled) .dd-form-bg::before {
    opacity: 0;
  }

  .dd--form .dd-trigger.is-open:not(:disabled) .dd-form-bg::after {
    opacity: 1;
  }

  .dd--form .dd-trigger:disabled .dd-form-bg {
    background: var(--dropdown-form-bg-disabled);
  }

  /* ---- 菜单 ---- */
  .dd-menu {
    position: fixed;
    z-index: 90;
    box-sizing: border-box;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
    border-radius: calc(var(--dd-u) * 5);
    background: var(--dropdown-menu-bg);
    color: var(--text-primary);
    font-family: var(--font-family-base, inherit);
    font-size: calc(var(--dd-u) * 16);
    line-height: 1.25;
    opacity: 0;
    pointer-events: none;
    /* 官方：打开 / 关闭淡入淡出 300 ms OutQuint（`OsuDropdown.cs:94,102`），尺寸变化 300 ms OutQuint（`:121`）。 */
    transition:
      opacity 300ms var(--ease-out-quint, ease-out),
      height 300ms var(--ease-out-quint, ease-out),
      margin-top 300ms var(--ease-out-quint, ease-out);
  }

  .dd-menu.is-shown {
    opacity: 1;
    pointer-events: auto;
  }

  .dd-menu--sheared {
    transform: skewX(calc(var(--shear-angle, 11.31deg) * -1));
    transform-origin: right top;
  }

  .dd-menu--form {
    border: calc(var(--dd-u) * 2.5) solid var(--dropdown-form-border-focus);
  }

  /* Form 菜单：展开时上外边距 0 → 5，关闭回到 0（`FormDropdown.cs:301-315`）；翻到触发器上方时不用（那边没有「推开」的方向）。 */
  .dd-menu--form.is-shown.is-below {
    margin-top: calc(var(--dd-u) * 5);
  }

  .dd-items {
    box-sizing: border-box;
    padding: calc(var(--dd-u) * 5);
    outline: none;
  }

  .dd-menu--form .dd-items {
    padding: calc(var(--dd-u) * 9);
  }

  .dd-item {
    position: relative;
    display: block;
    overflow: hidden;
    border-radius: calc(var(--dd-u) * 5);
    cursor: pointer;
  }

  /* 条目底：预选（键盘或悬停）与选中 100 ms OutQuint 渐入，不再预选也未选中时 600 ms OutQuint 淡出（`OsuDropdown.cs:247-255`）；预选用悬停色，选中用选中色。 */
  .dd-item-bg {
    position: absolute;
    inset: 0;
    background: var(--dropdown-item-selected);
    opacity: 0;
    pointer-events: none;
    transition:
      opacity 600ms var(--ease-out-quint, ease-out),
      background-color 100ms var(--ease-out-quint, ease-out);
  }

  .dd-item.is-selected .dd-item-bg,
  .dd-item.is-pre .dd-item-bg {
    opacity: 1;
    transition:
      opacity 100ms var(--ease-out-quint, ease-out),
      background-color 100ms var(--ease-out-quint, ease-out);
  }

  .dd-item.is-pre .dd-item-bg {
    background: var(--dropdown-item-hover);
  }

  .dd-item-fg {
    position: relative;
    display: block;
    /* 前景内边距 2（`OsuDropdown.cs:233`）。 */
    padding: calc(var(--dd-u) * 2);
  }

  .dd-menu--sheared .dd-item-fg {
    /* 斜切菜单的条目前景反向斜切，文字正立（`ShearedDropdown.cs:77`）。 */
    transform: skewX(var(--shear-angle, 11.31deg));
    transform-origin: left top;
  }

  /* 文字左留 15（`OsuDropdown.cs:300`）。 */
  .dd-item-label {
    display: block;
    padding-left: calc(var(--dd-u) * 15);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }

  /* 悬停时左侧的小箭头（ChevronRight，大小 8，左右边距 3，偏移 −3）：悬停 400 ms OutQuint 淡入并移到 0，离开 200 ms 淡出（线性）并以 In 移回 −3（`OsuDropdown.cs:287-337`）。
   * 判据是指针悬停，不是预选（`content.Hovering = IsHovered`，`:262`），所以键盘预选不显示。 */
  .dd-item-arrow {
    position: absolute;
    left: calc(var(--dd-u) * 3);
    top: 50%;
    width: calc(var(--dd-u) * 8);
    height: calc(var(--dd-u) * 8);
    margin-top: calc(var(--dd-u) * -4 + var(--dd-u));
    fill: none;
    stroke: var(--dropdown-item-arrow);
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0;
    transform: translateX(calc(var(--dd-u) * -3));
    transition:
      opacity 200ms linear,
      transform 200ms var(--ease-in-quad, ease-in);
  }

  .dd-item:hover .dd-item-arrow {
    opacity: 1;
    transform: none;
    transition:
      opacity 400ms var(--ease-out-quint, ease-out),
      transform 400ms var(--ease-out-quint, ease-out);
  }
</style>
