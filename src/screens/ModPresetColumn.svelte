<script lang="ts">
  // 22j：Mods 浮层的预设列，照官方 `ModPresetColumn.cs`、`ModPresetPanel.cs`、`AddPresetButton.cs`（`pinned-b11b274d`；逐行规则表在 `src/mods/modPresets.ts` 末尾）。
  //   · 列头「个人预设」（官方 `PersonalPresets`），强调色橙；列里每个预设一张卡（名字 + 描述，开关区放序号 1–9、0），最后一格是「+」钮。
  //   · 点卡：当前选中与预设一致（已亮）⇒ 取消应用，否则整份覆盖应用（含每个 mod 的设置值）。
  //   · 「+」：选中非空才可用，点开新建弹层（名字、描述）。右键卡：编辑 / 删除；删除走按住确认的确认框，确认即删，没有撤销。悬停卡：提示（描述 + mod 行）。
  //   · 1–9、0 切换前十个预设（`ModPresetColumn.OnKeyDown`）；按键由选歌页的 mod 热键处理器分发给 `toggleByIndex`（那里已经做了浮层开着、焦点不在文本框、定制区收起等判断）。
  //   · 没有预设时列收窄到 200（`WIDTH - 120`），有了回到 320，200 ms OutQuint（`:77-79`）。
  // 与官方不同的几处：列是矩形不是斜切的平行四边形（本站 Mods 浮层没有分列，卡片各自斜切，见 `SongSelect.svelte` 规则表）；预设按模式分（同官方，`Ruleset.ShortName`）；
  // 存储是 IndexedDB 里的一个 store，不是 Realm。
  import type { RulesetId } from '../beatmap/types.ts'
  import ConfirmDialog from '../scores/ConfirmDialog.svelte'
  import ContextMenu from '../shell/ContextMenu.svelte'
  import { t } from '../i18n/index.ts'
  import { ModsStrings } from '../i18n/strings/mods.ts'
  import { activeModsStore } from '../mods/activeMods.ts'
  import {
    PRESET_MENU_ENTRIES,
    applyPreset,
    deleteModPreset,
    isPresetActive,
    listModPresets,
    presetMatchesSearch,
    modPresetStore,
    newModPreset,
    presetRowsOf,
    saveModPreset,
    unapplyPreset,
    type ModPreset,
    type ModPresetStore,
    type PresetMod,
  } from '../mods/modPresets.ts'
  import { generateId, ignoreReportedStorageFailure } from '../storage/kvStore.ts'
  import { onModPresetsChanged } from '../mods/modPresetsChanged.ts'
  import ModPresetPopover from './ModPresetPopover.svelte'
  import ModPresetRows from './ModPresetRows.svelte'
  import { untrack } from 'svelte'
  import { hoverSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { presetStateSounds } from './modSounds.ts'

  interface Props {
    mode: RulesetId
    /** 官方 1 个单位对应多少 CSS 像素（弹层、提示、右键菜单挂在 body 下，读不到浮层上的 `--ss-mod-u`）。 */
    unit: number
    /** 定制区展开着：整列变暗、不接收输入（官方 `ColumnDimContainer`，`ModSelectOverlay.cs:411-415`）。 */
    dimmed?: boolean
    /** Mods 搜索框的词：不匹配的预设卡隐藏（官方 `ModSearchContainer` 对预设列同样生效；数字键仍按完整列表的序号）。 */
    query?: string
    /** 当前模式有没有预设：浮层据此决定整体宽度（列收窄时浮层同步变窄）。 */
    hasPresets?: boolean
    store?: ModPresetStore
    /** #192：手机竖屏把预设列排成浮层顶上的一条横向紧凑条（列头在左，卡片横向滚动），不占半个浮层宽。 */
    strip?: boolean
  }
  let { mode, unit, dimmed = false, query = '', hasPresets = $bindable(false), store = modPresetStore, strip = false }: Props = $props()

  // `$state.raw`：预设与它们的 mod 列表要原样写进 IndexedDB（结构化克隆），`$state` 的深层代理克隆不了（`DataCloneError`），
  // 编辑保存时就会静默失败（22j 端到端第一次运行查出）。下面带预设对象的状态同理。
  let presets = $state.raw<ModPreset[]>([])
  let loadToken = 0
  /** 第一次读完预设列表（之后列表重载才算官方的「重新载入面板」）。 */
  let listed = $state(false)

  async function reload(): Promise<void> {
    const token = ++loadToken
    const next = await listModPresets(store, mode)
    if (token !== loadToken) return
    presets = next
    listed = true
  }

  $effect(() => {
    void mode
    reload().catch(ignoreReportedStorageFailure)
  })

  // 300：设置页的「删除全部模组预设」只改预设，不走谱面库的通道：这里只重读预设列，选歌页不整体刷新，轮播不重挂载。
  $effect(() => onModPresetsChanged(() => reload().catch(ignoreReportedStorageFailure)))

  $effect(() => {
    hasPresets = presets.length > 0
  })

  const selection = $derived({ acronyms: $activeModsStore.acronyms, settings: $activeModsStore.settings })

  // 44 段 C（官方 `ModSelectPanel.playStateChangeSamples`，`ModSelectPanel.cs:187-215`）：预设卡的 `Active` 变了响开 / 关音，与悬停音共用 30 ms 时间戳，播后更新。
  // 第一次读完列表只记基线（官方面板在浮层还隐藏时就载好了，`samplePlaybackDisabled` 为真）；之后列表重载（新建 / 编辑 / 删除 / 换模式）官方整批重新创建面板，
  // 每张卡的 Active 从 false 起算，所以重载时拿空表当「之前」——已亮的卡各试一次，节流之后实际只响第一声。卡不在场（被搜索词过滤掉）不响。
  let soundsList: readonly ModPreset[] | null = null
  let soundsActive = new Map<string, boolean>()
  $effect(() => {
    const list = presets
    const current = selection
    const q = query
    const ready = listed
    untrack(() => {
      const next = new Map(list.map((preset) => [preset.id, isPresetActive(preset, current)]))
      const first = ready && soundsList === null
      const previous = list !== soundsList ? new Map<string, boolean>() : soundsActive
      soundsList = ready ? list : null
      soundsActive = next
      if (!ready || first) return
      const present = (id: string): boolean => {
        const preset = list.find((p) => p.id === id)
        return preset !== undefined && presetMatchesSearch(preset, q)
      }
      for (const sample of presetStateSounds(previous, next, present)) {
        if (uiSounds.useHoverStamp(30, true)) uiSounds.play({ sample, tag: 'mod-preset-check' })
      }
    })
  })

  function toggle(preset: ModPreset): void {
    tip = null
    if (isPresetActive(preset, selection)) unapplyPreset(preset)
    else applyPreset(preset)
  }

  /** 1–9、0 切换前十个预设；没有那一张就什么也不做。 */
  export function toggleByIndex(index: number): boolean {
    const preset = presets[index]
    if (preset === undefined) return false
    toggle(preset)
    return true
  }

  // ---- 新建 / 编辑弹层 ----
  interface PopoverState {
    kind: 'add' | 'edit'
    anchor: { left: number; top: number; right: number; bottom: number }
    preset?: ModPreset
  }
  let popover = $state.raw<PopoverState | null>(null)

  const addDisabled = $derived(selection.acronyms.length === 0)
  // 官方 `Enabled.BindValueChanged`：选中变空，「+」不可用并收起弹层（`AddPresetButton.cs:46-52`）。
  $effect(() => {
    if (addDisabled && popover?.kind === 'add') popover = null
  })

  function toggleAdd(event: MouseEvent): void {
    if (addDisabled) return
    tip = null
    if (popover?.kind === 'add') {
      popover = null
      return
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    popover = { kind: 'add', anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } }
  }

  async function submitPopover(result: { name: string; description: string; mods: readonly PresetMod[] }): Promise<void> {
    const state = popover
    if (state === null) return
    popover = null
    if (state.kind === 'add') {
      await saveModPreset(store, newModPreset({ id: generateId(), ruleset: mode, name: result.name, description: result.description, selection }))
    } else if (state.preset) {
      await saveModPreset(store, { ...state.preset, name: result.name, description: result.description, mods: result.mods })
    }
    await reload()
  }

  // ---- 右键菜单、删除 ----
  let menu = $state.raw<{ x: number; y: number; preset: ModPreset; el: HTMLElement } | null>(null)
  let deleteTarget = $state.raw<ModPreset | null>(null)
  /** 118 A-05：最近一次要删的预设。确认框常挂、`open` 跟着 `deleteTarget` 走，收起动画期间正文用它。 */
  let lastDeleteTarget = $state.raw<ModPreset | null>(null)
  $effect.pre(() => {
    if (deleteTarget !== null) lastDeleteTarget = deleteTarget
  })

  function openMenu(event: MouseEvent, preset: ModPreset): void {
    event.preventDefault()
    tip = null
    popover = null
    menu = { x: event.clientX, y: event.clientY, preset, el: event.currentTarget as HTMLElement }
  }

  function onMenuSelect(id: string): void {
    const target = menu
    if (target === null) return
    if (id === 'edit') {
      const rect = target.el.getBoundingClientRect()
      popover = { kind: 'edit', anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, preset: target.preset }
    } else if (id === 'delete') {
      deleteTarget = target.preset
    }
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget
    deleteTarget = null
    if (target === null) return
    await deleteModPreset(store, target.id)
    await reload()
  }

  // ---- 悬停提示（官方 `ModPresetTooltip`，`ModPresetTooltip.cs:16-92`）----
  let tip = $state.raw<{ preset: ModPreset; rect: DOMRect } | null>(null)
  let tipEl = $state<HTMLDivElement | null>(null)
  let tipPlacement = $state<{ left: number; top: number } | null>(null)

  function showTip(event: Event, preset: ModPreset): void {
    if (menu !== null || popover !== null || deleteTarget !== null) return
    tip = { preset, rect: (event.currentTarget as HTMLElement).getBoundingClientRect() }
  }

  // 落点：卡的右边，顶边对齐；右边放不下就放左边（不盖住同一列里的别的卡）。
  $effect(() => {
    const el = tipEl
    const current = tip
    tipPlacement = null
    if (!el || current === null) return
    const { width, height } = el.getBoundingClientRect()
    const margin = 8
    const right = current.rect.right + margin
    const left = right + width <= window.innerWidth - margin ? right : Math.max(margin, current.rect.left - margin - width)
    const top = Math.min(Math.max(margin, current.rect.top), Math.max(margin, window.innerHeight - margin - height))
    tipPlacement = { left, top }
  })

  /** 挂到 body 上。`--ov-*` 的色相按元素自己的 `data-theme` 代入：挂出去要把屏幕的 data-theme 带过去，否则落在 :root 的主菜单色相上（见 ModButtonTooltip）。 */
  function toBody(node: HTMLElement): { destroy: () => void } {
    const theme = node.parentElement?.closest<HTMLElement>('[data-theme]')?.dataset.theme
    if (theme !== undefined) node.dataset.theme = theme
    document.body.append(node)
    return { destroy: () => node.remove() }
  }

  const tipRows = $derived(tip === null ? [] : presetRowsOf(tip.preset))
</script>

<section class="mp-col" class:is-empty={presets.length === 0} class:is-dimmed={dimmed} class:is-strip={strip} aria-label={t(ModsStrings.presetsTitle)} data-testid="mod-preset-column" data-count={presets.length}>
  <header class="mp-head"><h3 class="mp-title">{t(ModsStrings.presetsTitle)}</h3></header>
  <div class="mp-body">
    <div class="mp-scroll">
      {#each presets as preset, i (preset.id)}
        {@const active = isPresetActive(preset, selection)}
        <button
          type="button"
          class="mp-card"
          class:active
          hidden={!presetMatchesSearch(preset, query)}
          aria-pressed={active}
          data-testid="mod-preset-card"
          data-preset-name={preset.name}
          data-preset-id={preset.id}
          data-has-context-menu
          use:hoverSounds={{ tag: 'mod-preset-card' }}
          onclick={() => toggle(preset)}
          oncontextmenu={(event) => openMenu(event, preset)}
          onmouseenter={(event) => showTip(event, preset)}
          onmouseleave={() => (tip = null)}
          onfocus={(event) => showTip(event, preset)}
          onblur={() => (tip = null)}
        >
          <span class="mp-switch"><span class="mp-index">{i < 10 ? (i + 1) % 10 : ''}</span></span>
          <span class="mp-text">
            <span class="mp-name">{preset.name}</span>
            {#if preset.description !== ''}<span class="mp-desc">{preset.description}</span>{/if}
          </span>
        </button>
      {/each}
      <button
        type="button"
        class="mp-add"
        class:active={popover?.kind === 'add'}
        disabled={addDisabled}
        aria-label={t(ModsStrings.addPreset)}
        aria-expanded={popover?.kind === 'add'}
        data-popover-anchor
        data-testid="mod-preset-add"
        use:hoverSounds={{ tag: 'mod-preset-add' }}
        onclick={toggleAdd}>+</button>
    </div>
  </div>
</section>

{#if popover}
  <ModPresetPopover
    kind={popover.kind}
    ruleset={mode}
    anchor={popover.anchor}
    {unit}
    initialName={popover.preset?.name ?? ''}
    initialDescription={popover.preset?.description ?? ''}
    initialMods={popover.preset?.mods ?? []}
    {selection}
    onSubmit={(result) => submitPopover(result).catch(ignoreReportedStorageFailure)}
    onClose={() => (popover = null)}
  />
{/if}

{#if tip}
  <div
    class="mp-tip"
    class:is-placed={tipPlacement !== null}
    style:left={tipPlacement ? `${tipPlacement.left}px` : '0'}
    style:top={tipPlacement ? `${tipPlacement.top}px` : '0'}
    style:--mp-u="{unit}px"
    role="tooltip"
    data-testid="mod-preset-tooltip"
    bind:this={tipEl}
    use:toBody
  >
    {#if tip.preset.description !== ''}<p class="mp-tip-desc" data-testid="mod-preset-tooltip-description">{tip.preset.description}</p>{/if}
    <ModPresetRows rows={tipRows} />
  </div>
{/if}

<ContextMenu
  open={menu !== null}
  x={menu?.x ?? 0}
  y={menu?.y ?? 0}
  items={PRESET_MENU_ENTRIES}
  label={t(ModsStrings.presetActions)}
  {unit}
  onSelect={onMenuSelect}
  onClose={() => (menu = null)}
/>

<!-- 官方 `DeleteModPresetDialog`（`DeletionDialog` 的按住确认框，正文是预设名）；确认即删，没有回收站、没有撤销（Q30）。 -->
<!-- 118 A-05：常挂，`open` 跟着 `deleteTarget` 走（原来 `{#if deleteTarget}` 一关就卸载，收起动画走不了）。 -->
{#if lastDeleteTarget}
  <ConfirmDialog
    open={deleteTarget !== null}
    title={t(ModsStrings.deleteTitle)}
    message={(deleteTarget ?? lastDeleteTarget).name}
    confirmLabel={t(ModsStrings.delete)}
    dangerous={true}
    onConfirm={() => confirmDelete().catch(ignoreReportedStorageFailure)}
    onCancel={() => (deleteTarget = null)}
  />
{/if}

<style>
  /* 列：宽 320，没有预设时 200（`ModPresetColumn.cs:32,77-79`），宽度 200 ms OutQuint。高度由同一行的卡片网格决定（`contain: size` 让列自己的内容不撑高），
     列内纵向滚动（官方 `ModSelectColumn.cs:160-165`）。进出场照官方 `ModSelectOverlay.PopIn / PopOut`（`:479-577`）：预设列是第一列，从上方飞入（序号 0）。 */
  .mp-col {
    flex: none;
    align-self: stretch;
    contain: size;
    box-sizing: border-box;
    width: calc(var(--ss-mod-u) * 320);
    min-height: calc(var(--ss-mod-u) * 200);
    display: flex;
    flex-direction: column;
    /* 一个整体的圆角容器（头与身不再各带半边圆角，避免直角头拼圆角底）。 */
    border-radius: var(--ss-mod-radius);
    overflow: hidden;
    transform: translateY(calc(var(--ss-mod-u) * -700));
    opacity: 0;
    transition: width 200ms var(--ease-out-quint), filter 400ms var(--ease-out-quint), transform 500ms var(--ease-out-quint), opacity 500ms var(--ease-out-quint);
  }

  :global(.ss-mod-window.is-open) .mp-col {
    transform: none;
    opacity: 1;
    transition: width 200ms var(--ease-out-quint), filter 400ms var(--ease-out-quint), transform 400ms var(--ease-out-quint), opacity 400ms var(--ease-out-quint);
  }

  .mp-col.is-empty { width: calc(var(--ss-mod-u) * 200); }

  /* 定制区展开时整列变暗（官方 `ModSelectOverlay.cs:411-415` Gray 0.5，400 ms OutQuint），并且不接收输入（`ModSelectColumn.cs:61`）。 */
  .mp-col.is-dimmed {
    filter: brightness(0.5);
    pointer-events: none;
  }

  /* 列头（`ModSelectColumn.cs:73-110`）：高 42、强调色橙（`ModPresetColumn.cs:39`）、17 号字、黑字、左右内边距 17。 */
  .mp-head {
    flex: none;
    display: flex;
    align-items: center;
    height: calc(var(--ss-mod-u) * 42);
    padding: 0 calc(var(--ss-mod-u) * 17);
    background: linear-gradient(to bottom, color-mix(in srgb, var(--warning) 80%, white), var(--warning));
    color: var(--surface-0);
  }

  .mp-title {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: calc(var(--ss-mod-u) * 17);
    font-weight: 600;
  }

  /* 列身（`ModSelectColumn.cs:112-176`）：圆角 7、边框 3、底色比卡片更深；内边距 7、卡间距 7。 */
  .mp-body {
    flex: 1 1 auto;
    min-height: 0;
    box-sizing: border-box;
    border: calc(var(--ss-mod-u) * 3) solid var(--surface-3);
    border-top-width: 0;
    background: var(--surface-1);
    overflow: hidden;
  }

  /* 卡片斜切后左下角往左探出 0.2 × 卡高（8.4 单位）：滚动区左内边距留出，右边不探出。 */
  .mp-scroll {
    box-sizing: border-box;
    height: 100%;
    overflow-x: hidden;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--ss-mod-gap);
    padding: var(--ss-mod-gap) var(--ss-mod-gap) var(--ss-mod-gap) calc(var(--ss-mod-u) * 14);
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
  }

  /* 卡片：做法同 `.ss-mod-chip`（`SongSelect.svelte` 的 43j 规则表，`ModSelectPanel.cs:46-47,86-149`）——宿主不带变换，形状层 `::before` 斜切；
     预设面板与 mod 面板的差别：强调色橙（`ModPresetPanel.cs:54`）、开关区更窄（待机 24、展开 40，`:48-49`；按下取中点 32）、开关区放序号，不选中时 0.4 透明（`:77-80`）。 */
  .mp-card {
    --mp-accent: var(--warning);
    --mp-bg0: var(--surface-3);
    --mp-fg0: var(--surface-2);
    --mp-text: var(--text-primary);
    --mp-lift: 0%;
    --mp-switch-w: calc(var(--ss-mod-u) * 24);
    --mp-bg: color-mix(in srgb, var(--mp-bg0) calc(100% - var(--mp-lift)), white);
    --mp-fg: color-mix(in srgb, var(--mp-fg0) calc(100% - var(--mp-lift)), white);
    position: relative;
    z-index: 0;
    flex: none;
    display: flex;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--ss-mod-card-h);
    margin: 0;
    padding: var(--ss-mod-card-border) var(--ss-mod-radius) var(--ss-mod-card-border) 0;
    border: 0;
    background: none;
    color: var(--mp-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: color 150ms var(--ease-out-quint);
  }

  .mp-card::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    border: var(--ss-mod-card-border) solid;
    border-color: var(--mp-bg) var(--mp-bg) var(--mp-fg) var(--mp-bg);
    border-radius: var(--ss-mod-radius);
    background-color: var(--mp-bg);
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    transition: background-color 150ms var(--ease-out-quint), border-color 150ms var(--ease-out-quint);
    pointer-events: none;
  }

  .mp-card.active {
    --mp-bg0: color-mix(in srgb, var(--mp-accent) 70%, black);
    --mp-fg0: var(--mp-accent);
    --mp-text: var(--surface-1);
    --mp-switch-w: calc(var(--ss-mod-u) * 40);
  }

  .mp-card[hidden] { display: none; }
  .mp-card:hover { --mp-lift: 10%; }
  .mp-card:active { --mp-switch-w: calc(var(--ss-mod-u) * 32); }
  .mp-card:active .mp-switch { transition-duration: 600ms; }

  .mp-card:focus-visible,
  .mp-add:focus-visible { outline: none; }
  .mp-card:focus-visible::before,
  .mp-add:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .mp-switch {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--mp-switch-w);
    transition: width 150ms var(--ease-out-quint);
    font-size: calc(var(--ss-mod-u) * 18);
    font-weight: 700;
    line-height: 1;
  }

  .mp-index {
    opacity: 0.4;
    text-shadow: none;
    transition: opacity 150ms var(--ease-out-quint);
  }

  .mp-card.active .mp-index { opacity: 1; }

  .mp-text {
    position: relative;
    z-index: 0;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: var(--ss-mod-text-pad-y) var(--ss-mod-text-pad-x);
  }

  .mp-text::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--ss-mod-radius);
    background-color: var(--mp-fg);
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    transition: background-color 150ms var(--ease-out-quint);
    pointer-events: none;
  }

  /* 字阶同 `.ss-mod-chip`（`SongSelect.svelte`）：标题 15.5 / 600、说明 12 / 400，行高 1.3、两行相隔 2.5，行盒容得下上下伸笔画，所以不用往下多留裁剪区的负外边距；
     内容合计 38.25 ≤ 卡高 50 − 2×2 边框 − 2×3 内边距。 */
  .mp-name,
  .mp-desc {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.3;
  }

  .mp-name {
    font-size: var(--ss-mod-title-size);
    font-weight: var(--font-weight-semibold, 600);
  }

  .mp-desc {
    margin-top: calc(var(--ss-mod-u) * 2.5);
    font-size: var(--ss-mod-desc-size);
    font-weight: var(--font-weight-regular, 400);
  }

  .mp-card:not(.active) .mp-desc { color: var(--text-secondary); }

  /* 「+」钮（`AddPresetButton.cs:19-64`）：和卡片同高（42）、占满列宽、字号 30；点开弹层时亮橙（`:56-58`）；选中为空时不可用。 */
  .mp-add {
    --mp-bg0: var(--surface-3);
    --mp-fg0: var(--surface-2);
    position: relative;
    z-index: 0;
    flex: none;
    height: var(--ss-mod-card-h);
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--ss-mod-u) * 30);
    line-height: 1;
    cursor: pointer;
  }

  .mp-add::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--ss-mod-radius);
    background: var(--mp-bg0);
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    transition: background-color 150ms var(--ease-out-quint);
    pointer-events: none;
  }

  .mp-add:hover:not(:disabled, .active)::before { background: color-mix(in srgb, var(--mp-bg0) 90%, white); }

  .mp-add.active { color: var(--surface-1); }
  .mp-add.active::before { background: var(--warning); }

  .mp-add:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }

  /* #192 竖屏紧凑条：列头缩成左端一块竖排的橙色标签，卡片排成一行横向滚动（每张定宽），「+」钮是行尾一个方块；整条高 = 一张卡 + 上下内边距。
   * 进出场仍是「从上方飞入」（序号 0），其余规则不变。 */
  .mp-col.is-strip,
  .mp-col.is-strip.is-empty {
    flex-direction: row;
    width: auto;
    min-height: 0;
    contain: none;
  }
  .mp-col.is-strip .mp-head {
    height: auto;
    max-width: 30%;
    padding: 0 calc(var(--ss-mod-u) * 12);
  }
  .mp-col.is-strip .mp-title {
    white-space: normal;
    font-size: calc(var(--ss-mod-u) * 15);
    line-height: 1.15;
  }
  .mp-col.is-strip .mp-body {
    flex: 1 1 auto;
    min-width: 0;
    border-top-width: calc(var(--ss-mod-u) * 3);
    border-left-width: 0;
  }
  .mp-col.is-strip .mp-scroll {
    flex-direction: row;
    height: auto;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
  }
  .mp-col.is-strip .mp-card {
    width: min(65%, calc(var(--ss-mod-u) * 190));
    height: max(var(--ss-mod-card-h), 44px);
  }
  .mp-col.is-strip .mp-add {
    width: max(calc(var(--ss-mod-u) * 60), 44px);
    height: max(var(--ss-mod-card-h), 44px);
  }

  /* 提示（`ModPresetTooltip.cs:23,31-49,88-89`）：宽 250、圆角 7、`Background6`、内边距 10、子项间距 7；淡入淡出 200 ms OutQuint。 */
  .mp-tip {
    position: fixed;
    z-index: 76;
    box-sizing: border-box;
    width: calc(var(--mp-u) * 250);
    display: flex;
    flex-direction: column;
    gap: calc(var(--mp-u) * 7);
    padding: calc(var(--mp-u) * 10);
    border-radius: calc(var(--mp-u) * 7);
    background: var(--ov-background6);
    color: var(--text-primary);
    box-shadow: var(--shadow-md);
    pointer-events: none;
    visibility: hidden;
    opacity: 0;
  }

  .mp-tip.is-placed {
    visibility: visible;
    opacity: 1;
    transition: opacity 200ms var(--ease-out-quint);
  }

  .mp-tip-desc {
    margin: 0 0 calc(var(--mp-u) * 5);
    font-size: calc(var(--mp-u) * 16);
  }
</style>
