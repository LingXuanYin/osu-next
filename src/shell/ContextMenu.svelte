<script lang="ts">
  // 43r：右键菜单（官方 `OsuContextMenu` + framework `ContextMenuContainer`）。43r 建在成绩卡上，43v 的轮播面板菜单复用同一个组件。
  // 逐项出处（外观数字、动效时序、落点、关闭条件）与「近似」的几处偏离在
  // `.scratch/rebuild/lane-reports-2026-10-01/43r-evidence/official-rules.md` 的 M 节；落点算法与官方尺寸常量在 `contextMenuLayout.ts`。
  //
  // 契约：**宿主**管状态——什么时候开、开在哪（指针的视口坐标）、有哪些项；本组件只管显示、落点、键盘、关闭条件。
  //   宿主写法（成绩卡就是这样）：卡片上 `oncontextmenu={(e) => { e.preventDefault(); menu = { x: e.clientX, y: e.clientY, … } }}`，
  //   `<ContextMenu open={menu !== null} x={…} y={…} items={…} label="…" unit={…} onSelect={…} onClose={() => (menu = null)} />`，
  //   触发区域元素上打 `data-has-context-menu`（选歌页的右键绝对滚动据此让路，见 `songSelectScrollInput.ts`）。
  //   选中一项：先 `onSelect(id)`，再 `onClose()`（官方 `CloseMenuOnClick`，framework `Menu.cs:547`）。
  //
  // 与页面其余部分的关系：
  //   · 挂到 `document.body` 下（同 `ConfirmDialog`）：屏内挂载会困在屏幕的层叠上下文里，画到工具栏（50）与通知层（60）之下。z-index 80，在它们之上、确认框（100）之下。
  //   · 打开期间登记浮层门（`overlayGate.ts` 的 `'contextMenu'`），选歌页的屏幕热键不响应：官方菜单打开时持有焦点（`Menu.RequestsFocus`，`Menu.cs:651`）。
  //   · 关闭条件：Esc；菜单外按下指针（点击照常落到被点的东西上，官方 `ContextMenuContainer.OnMouseDown` 的 `default:` 分支返回 false）；
  //     窗口失焦（`Menu.OnFocusLost`，`:653-662`）；页面缩放 / 任何滚动（偏离：官方菜单跟着目标走，这里直接收起）。
  //     例外（120 / B-12）：宿主传了 `anchor`（被右键的那个元素）时照官方——滚动不收起，菜单每帧跟着目标走（framework `ContextMenuContainer.cs:107-131`
  //     `UpdateAfterChildren`：位置 = 目标里按下时的相对点换回屏幕坐标、再按溢出夹回），目标不在场（`anchor()` 返回空或已脱离文档）时收起（`:113-117`）。选歌页轮播面板的菜单（120）与排行榜成绩卡的菜单（138）用它。
  //   · 焦点：打开后落在菜单容器上（不画环）；方向键 / Home / End / Tab 在项之间移动，Enter / Space 走原生按钮激活。官方没有键盘焦点，这是 DOM 才有的无障碍补充。
  //     Esc 关闭时焦点交还打开前持有焦点的元素；选中一项或点菜单外关闭时不交还（接管焦点是那次动作自己的事，例如确认框）。
  import { tick, untrack } from 'svelte'
  import { setOverlayOpen } from './overlayGate.ts'
  import { placeContextMenu, type ContextMenuEntry } from './contextMenuLayout.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { contextMenuSoundsOnChange } from './contextMenuSounds.ts'

  interface Props {
    open: boolean
    /** 指针的视口坐标（`MouseEvent.clientX / clientY`）。 */
    x: number
    y: number
    items: readonly ContextMenuEntry[]
    /** 菜单的无障碍名字。 */
    label: string
    /** 官方 1 个单位对应多少 CSS 像素。选歌页传它的 `--ss-u`；菜单挂在 `body` 下读不到那个变量。 */
    unit?: number
    onSelect: (id: string) => void
    onClose: () => void
    /** 120 / B-12：菜单的目标元素（按下右键的那个）。给了就跟着它走、滚动不收起；返回空 = 目标已不在场，收起。不给 = 原来的行为（任何滚动都收起）。 */
    anchor?: () => Element | null
  }
  let { open, x, y, items, label, unit = 1, onSelect, onClose, anchor }: Props = $props()

  /** 官方 `OsuMenu.FADE_DURATION` / `DELAY_BEFORE_FADE_OUT`（`OsuMenu.cs:19-20`）；打开时高度 300 ms OutQuint 展开（`OsuMenu.cs:90-100`），淡入 `:68-75`、淡出 `:77-86`。 */
  const CLOSE_DELAY_MS = 50
  const CLOSE_FADE_MS = 280

  let menuEl = $state<HTMLDivElement | null>(null)
  /** 已挂载（打开，或关闭的淡出还在播）。 */
  let mounted = $state(false)
  let closing = $state(false)
  let placement = $state<{ left: number; top: number } | null>(null)
  let closeTimer = 0
  let opener: Element | null = null
  /** 这次关闭是不是该把焦点交还打开前的元素（只有 Esc）。 */
  let restoreFocusOnClose = false

  function toBody(node: HTMLElement): { destroy: () => void } {
    document.body.append(node)
    return { destroy: () => node.remove() }
  }

  // 打开 / 关闭的生命周期：`open` 为真 ⇒ 挂上、量尺寸、放位置、取焦点；变假 ⇒ 淡出后卸载。
  // 只跟踪 `open`：`mounted` / `closing` 是这里自己写的状态，不能算依赖。淡出的 370 ms 里再次右键时（`closing` 真 → 假），
  // 本 effect 若还依赖 `closing` 会被自己的写入再触发一次，第二次的 `placement = null` 把下面落点 effect 刚算好的位置抹掉，菜单就一直 `visibility: hidden`。
  $effect(() => {
    if (open) {
      window.clearTimeout(closeTimer)
      closing = false
      placement = null
      opener = document.activeElement
      restoreFocusOnClose = false
      mounted = true
      return
    }
    untrack(() => {
      if (!mounted || closing) return
      closing = true
      closeTimer = window.setTimeout(() => {
        mounted = false
        closing = false
        placement = null
      }, CLOSE_DELAY_MS + CLOSE_FADE_MS + 40)
    })
  })

  // 44 段 C（C6，官方 `OsuContextMenu.cs:40-46` + `OsuMenu.cs:68-86` + `OsuMenuSamples.cs`）：`open` 由关变开响两声（点击样本 + 打开样本），由开变关响一声（关闭样本）。
  // 只看 `open` 的变化：开着时再右键换位置（`open` 仍为真）官方菜单 `State` 不变，不重响；淡出期间卸载不算变化。
  let soundOpen = false
  $effect(() => {
    const now = open
    untrack(() => {
      for (const sample of contextMenuSoundsOnChange(soundOpen, now)) uiSounds.play({ sample, tag: 'context-menu' })
      soundOpen = now
    })
  })

  // 落点：菜单挂上之后量一次（淡入与展开只用 clip-path 与 opacity，不改布局尺寸，所以量到的就是最终尺寸）。
  $effect(() => {
    const el = menuEl
    if (!open || !el) return
    void items
    void x
    void y
    void unit
    const rect = el.getBoundingClientRect()
    placement = placeContextMenu({ x, y }, { width: rect.width, height: rect.height }, { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight })
    void tick().then(() => {
      if (open && menuEl === el) el.focus({ preventScroll: true })
    })
  })

  // 浮层门：开着就登记，关闭（含淡出期间）或卸载就撤销。
  $effect(() => {
    if (!open) return
    setOverlayOpen('contextMenu', true)
    return () => setOverlayOpen('contextMenu', false)
  })

  // 关闭条件（菜单外按下指针、窗口失焦、缩放、滚动）与键盘。
  $effect(() => {
    if (!open) return
    const dismiss = (): void => onClose()
    const dismissOutside = (event: Event): void => {
      if (event.target instanceof Node && menuEl?.contains(event.target)) return
      dismiss()
    }
    window.addEventListener('pointerdown', dismissOutside, true)
    window.addEventListener('keydown', onWindowKeydown, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    const anchored = untrack(() => anchor) !== undefined
    if (!anchored) {
      window.addEventListener('scroll', dismissOutside, true)
      window.addEventListener('wheel', dismissOutside, { passive: true })
    }
    return () => {
      window.removeEventListener('pointerdown', dismissOutside, true)
      window.removeEventListener('keydown', onWindowKeydown, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', dismissOutside, true)
      window.removeEventListener('wheel', dismissOutside)
    }
  })

  // 120 / B-12：跟随目标（只在宿主给了 `anchor` 时）。打开那一刻记下指针相对目标左上角的偏移（官方 `targetRelativePosition = menuTarget.ToLocalSpace(...)`，`ContextMenuContainer.cs:85`），
  // 之后每帧：目标还在就把落点换成「目标此刻的左上角 + 偏移」，按同一个溢出规则夹回视口；不在了就收起。
  $effect(() => {
    const el = menuEl
    const getTarget = anchor
    if (!open || !el || !getTarget) return
    const target = untrack(() => getTarget())
    if (!target) return
    const start = target.getBoundingClientRect()
    const offset = { x: untrack(() => x) - start.left, y: untrack(() => y) - start.top }
    let frame = requestAnimationFrame(function follow() {
      const now = getTarget()
      if (!now || !now.isConnected) {
        onClose()
        return
      }
      const r = now.getBoundingClientRect()
      const size = { width: el.offsetWidth, height: el.offsetHeight }
      placement = placeContextMenu({ x: r.left + offset.x, y: r.top + offset.y }, size, { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight })
      frame = requestAnimationFrame(follow)
    })
    return () => cancelAnimationFrame(frame)
  })

  // 关闭之后（淡出结束、已卸载）交还焦点：只在 Esc 关闭时。
  $effect(() => {
    if (mounted) return
    const target = opener
    opener = null
    if (restoreFocusOnClose && target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true })
    restoreFocusOnClose = false
  })
  $effect(() => () => window.clearTimeout(closeTimer))

  function itemButtons(): HTMLButtonElement[] {
    return menuEl ? Array.from(menuEl.querySelectorAll<HTMLButtonElement>('button.cm-item')) : []
  }

  function moveFocus(delta: 1 | -1 | 'first' | 'last'): void {
    const buttons = itemButtons()
    if (buttons.length === 0) return
    const at = buttons.findIndex((button) => button === document.activeElement)
    let next: number
    if (delta === 'first') next = 0
    else if (delta === 'last') next = buttons.length - 1
    else if (at < 0) next = delta === 1 ? 0 : buttons.length - 1
    else next = (at + delta + buttons.length) % buttons.length
    buttons[next]?.focus({ preventScroll: true })
  }

  /** 菜单打开期间的键盘（窗口捕获，所以不依赖焦点此刻落在哪）。只截下自己处理的键；Enter / Space 留给焦点所在的项（原生按钮激活）。 */
  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return
    const consume = (): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    switch (event.key) {
      case 'Escape':
        consume()
        if (!event.repeat) {
          restoreFocusOnClose = true
          onClose()
        }
        return
      case 'ArrowDown':
        consume()
        moveFocus(1)
        return
      case 'ArrowUp':
        consume()
        moveFocus(-1)
        return
      case 'Home':
        consume()
        moveFocus('first')
        return
      case 'End':
        consume()
        moveFocus('last')
        return
      case 'Tab':
        consume()
        moveFocus(event.shiftKey ? -1 : 1)
        return
    }
  }

  function select(id: string): void {
    onSelect(id)
    onClose()
  }
</script>

{#if mounted}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="cm"
    class:is-closing={closing}
    role="menu"
    aria-label={label}
    tabindex="-1"
    data-testid="context-menu"
    bind:this={menuEl}
    use:toBody
    style:--cm-u={`${unit}px`}
    style:left={placement ? `${placement.left}px` : '0px'}
    style:top={placement ? `${placement.top}px` : '0px'}
    style:visibility={placement ? 'visible' : 'hidden'}
    oncontextmenu={(event) => event.preventDefault()}
  >
    {#each items as entry, index (entry.kind === 'item' ? entry.id : `spacer-${index}`)}
      {#if entry.kind === 'spacer'}
        <div class="cm-spacer" role="separator"><span class="cm-spacer-line"></span></div>
      {:else}
        <button type="button" class="cm-item" role="menuitem" data-testid={`context-menu-item-${entry.id}`} data-tone={entry.tone} use:hoverClickSounds={{ tag: `context-menu-item-${entry.id}` }} onclick={() => select(entry.id)}>
          <span class="cm-label" data-label={entry.label}><span class="cm-normal">{entry.label}</span></span>
        </button>
      {/if}
    {/each}
  </div>
{/if}

<style>
  /* 尺寸全部是官方数字乘 `--cm-u`（`unit`）：
   *   圆角 5、投影半径 4 / 不透明度 0.1（`OsuContextMenu.cs:21-27`）；项容器上下内边距 4（`:29`，`DrawableOsuMenuItem.MARGIN_VERTICAL`）；
   *   每项左右内边距 10、上下 4、字号 17（`DrawableOsuMenuItem.cs:25-27,183`）；最高 250（`OsuContextMenu.cs:31`）；
   *   分隔线：整项缩到 0.6 倍高、里面 2 高、宽 0.9（`OsuMenu.cs:132-150`）。
   * 色值本仓自选（SPEC §0）：底 / 悬停取站内 `--surface-*`；Highlighted 黄、Destructive 红的语气保留（`DrawableOsuMenuItem.cs:94-104`）。 */
  .cm {
    --cm-bg: var(--surface-3);
    --cm-hover: var(--surface-1);
    position: fixed;
    z-index: 80;
    box-sizing: border-box;
    max-height: calc(var(--cm-u) * 250);
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: none;
    padding: calc(var(--cm-u) * 4) 0;
    background: var(--cm-bg);
    border-radius: calc(var(--cm-u) * 5);
    box-shadow: 0 0 calc(var(--cm-u) * 4) hsl(0 0% 0% / 0.1);
    font-family: var(--font-family-base, inherit);
    color: var(--text-primary);
    /* 官方 `AnimateOpen`：淡入 280 ms OutQuint；`UpdateSize` 高度 300 ms OutQuint 从 0 长到内容高（顶边不动）。 */
    animation: cm-open 300ms var(--ease-out-quint, ease-out) backwards;
  }

  .cm:focus {
    outline: none;
  }

  .cm.is-closing {
    pointer-events: none;
    /* 官方 `AnimateClose`：等 50 ms，再淡出 280 ms OutQuint。 */
    animation: cm-close 280ms var(--ease-out-quint, ease-out) 50ms forwards;
  }

  @keyframes cm-open {
    from {
      opacity: 0;
      clip-path: inset(0 0 100% 0);
    }
    to {
      opacity: 1;
      clip-path: inset(0 0 0 0);
    }
  }

  @keyframes cm-close {
    to {
      opacity: 0;
    }
  }

  .cm-item {
    display: block;
    width: 100%;
    box-sizing: border-box;
    margin: 0;
    padding: calc(var(--cm-u) * 4) calc(var(--cm-u) * 10);
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--cm-u) * 17);
    line-height: 1.2;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }

  .cm-item[data-tone='highlighted'] {
    /* 官方 `Color4Extensions.FromHex(@"ffcc22")`，写在 `DrawableOsuMenuItem.cs:102`（C# 源码里的 hex，可抄；黄，不是 SPEC §0 排除的蓝色系）。 */
    color: #ffcc22;
  }

  .cm-item[data-tone='destructive'] {
    color: var(--danger-text);
  }

  /* 悬停（官方 `BackgroundColourHover`，`DrawableOsuMenuItem.cs:40`）与键盘焦点同一个底；键盘焦点另画站内焦点环（46a，`--focus-ring`）。 */
  .cm-item:hover,
  .cm-item:focus-visible {
    background: var(--cm-hover);
  }

  .cm-item:focus {
    outline: none;
  }

  .cm-item:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  /* 悬停时字重变粗：官方是两份文字（普通 / 粗体）交叉淡入淡出 80 ms OutQuint，两份都 `AlwaysPresent`，所以宽度不随悬停变
   * （`DrawableOsuMenuItem.cs:150-164,196-217`）。这里同一个做法：普通文字与 `::after` 的粗体副本叠在同一格里，宽度取两者较大的。 */
  .cm-label {
    display: inline-grid;
  }

  .cm-normal,
  .cm-label::after {
    grid-area: 1 / 1;
    transition: opacity 80ms var(--ease-out-quint, ease-out);
  }

  .cm-label::after {
    content: attr(data-label);
    font-weight: 700;
    opacity: 0;
  }

  .cm-item:hover .cm-normal,
  .cm-item:focus-visible .cm-normal {
    opacity: 0;
  }

  .cm-item:hover .cm-label::after,
  .cm-item:focus-visible .cm-label::after {
    opacity: 1;
  }

  /* 分隔线（`OsuMenu.DrawableSpacer`）：一项高度（上下内边距 4 + 一行字）的 0.6 倍，线 2 高 × 0.9 宽、居中，色同悬停底。 */
  .cm-spacer {
    display: flex;
    align-items: center;
    justify-content: center;
    height: calc(var(--cm-u) * (4 + 4 + 17 * 1.2) * 0.6);
  }

  .cm-spacer-line {
    width: 90%;
    height: calc(var(--cm-u) * 2 * 0.6);
    background: var(--cm-hover);
  }
</style>
