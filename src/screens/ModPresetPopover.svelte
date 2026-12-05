<script lang="ts">
  // 22j：mod 预设的新建 / 编辑弹层，照官方 `AddPresetPopover.cs` 与 `EditPresetPopover.cs`（`pinned-b11b274d`；规则表见 `src/mods/modPresets.ts` 末尾）。
  //   新建：名字、描述两个文本框，「添加预设」钮（名字全是空白时不可用，Enter 等同点它）；成功后收起。
  //   编辑：名字、描述预填；一块（高 100）滚动区列出预设里的 mod 行（`ModPresetRow`）；「使用当前 mods」钮（选中非空且与弹层里的 mod 列表不同时才可用，
  //   只替换弹层里的列表，不落盘）；「保存」钮（名字全是空白时不可用，Enter 等同点它）才写回名字、描述与 mod 列表。
  //   关闭：Esc、点弹层与锚点以外的地方（点击照常落到被点的东西上）。打开时焦点落在名字框。
  // 弹层挂到 `document.body` 下（同 `ConfirmDialog` / `ContextMenu`）：Mods 浮层 `overflow: hidden`，不挂出去会被裁。挂出去之后读不到浮层上的 `--ss-mod-u`，
  // 所以官方 1 个单位对应的像素由 `unit` 传进来。打开期间登记浮层门（`'popover'`），选歌页的屏幕热键不响应：框里按 Backspace 是删字，不是「全部取消」。
  import { tick, untrack } from 'svelte'
  import type { RulesetId } from '../beatmap/types.ts'
  import { isPresetNameValid, presetModsMatchSelection, presetModsOf, presetRowsOf, type ModSelection, type PresetMod } from '../mods/modPresets.ts'
  import { setOverlayOpen } from '../shell/overlayGate.ts'
  import { t } from '../i18n/index.ts'
  import { ModsStrings } from '../i18n/strings/mods.ts'
  import { linearEasingCss, outElastic } from '../design/officialEasing.ts'
  import ModPresetRows from './ModPresetRows.svelte'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { textInputSounds } from '../audio/ui/textInputSounds.ts'

  // 340：斜切按钮松开时的 OutElastic 回弹（官方 `ShearedButton.cs:169`，1000 ms）。弹层挂在 `document.body` 下，读不到选歌页的 `--ss-elastic`，要自己给一份。
  const ELASTIC = linearEasingCss(outElastic, 64)

  interface AnchorRect {
    readonly left: number
    readonly top: number
    readonly right: number
    readonly bottom: number
  }

  interface Props {
    kind: 'add' | 'edit'
    ruleset: RulesetId
    /** 锚点（「+」钮或被编辑的预设面板）的视口矩形。 */
    anchor: AnchorRect
    /** 官方 1 个单位对应多少 CSS 像素。 */
    unit: number
    initialName?: string
    initialDescription?: string
    /** 编辑：预设现在存着的 mod。 */
    initialMods?: readonly PresetMod[]
    /** 当前选中（「使用当前 mods」与它的可用条件读它）。 */
    selection: ModSelection
    onSubmit: (result: { name: string; description: string; mods: readonly PresetMod[] }) => void
    onClose: () => void
  }
  let { kind, ruleset, anchor, unit, initialName = '', initialDescription = '', initialMods = [], selection, onSubmit, onClose }: Props = $props()

  let name = $state(untrack(() => initialName))
  let description = $state(untrack(() => initialDescription))
  /** 编辑弹层里待存的 mod 列表（官方 `saveableMods`，`EditPresetPopover.cs:53`）；新建时存提交那一刻的当前选中。 */
  let savedMods = $state.raw<readonly PresetMod[]>(untrack(() => initialMods))
  let popEl = $state<HTMLDivElement | null>(null)
  let nameEl = $state<HTMLInputElement | null>(null)
  let placement = $state<{ left: number; top: number } | null>(null)

  const nameValid = $derived(isPresetNameValid(name))
  const canUseCurrent = $derived(selection.acronyms.length > 0 && !presetModsMatchSelection(ruleset, savedMods, selection))
  const rows = $derived(presetRowsOf({ id: '', ruleset, name: '', description: '', mods: savedMods }))

  function toBody(node: HTMLElement): { destroy: () => void } {
    document.body.append(node)
    return { destroy: () => node.remove() }
  }

  $effect(() => {
    setOverlayOpen('popover', true)
    return () => setOverlayOpen('popover', false)
  })

  // 44 段 C（E22，官方 `OsuPopover.PopIn / PopOut`，`OsuPopover.cs:53-75`）：弹出一定响；收起只在打开过时响（本组件挂上就是打开了，卸载就是收起）。
  $effect(() => {
    uiSounds.play({ sample: 'overlayPopIn', tag: 'mod-preset-popover' })
    return () => uiSounds.play({ sample: 'overlayPopOut', tag: 'mod-preset-popover' })
  })

  // 落点：先挂上量尺寸，再放；锚点下方放得下就放下方，放不下放上方；水平与锚点左缘对齐，越界就往回移。
  $effect(() => {
    const el = popEl
    if (!el) return
    // 量没有缩放的尺寸：打开前元素带着 scale(0.7)，`getBoundingClientRect` 读到的是缩小后的盒。
    const width = el.offsetWidth
    const height = el.offsetHeight
    const margin = 8
    const below = anchor.bottom + margin
    const top = below + height <= window.innerHeight - margin ? below : Math.max(margin, anchor.top - margin - height)
    const left = Math.min(Math.max(margin, anchor.left), Math.max(margin, window.innerWidth - margin - width))
    placement = { left, top }
  })

  $effect(() => {
    const el = nameEl
    if (!el) return
    void tick().then(() => el.focus())
  })

  // 点弹层以外关闭。锚点上带 `data-popover-anchor` 的元素（「+」钮）自己切换，不在这里关，否则按下关、点击又开。
  $effect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (popEl?.contains(target) || target.closest('[data-popover-anchor]')) return
      onClose()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  })

  function submit(): void {
    if (!nameValid) return
    onSubmit({ name, description, mods: kind === 'add' ? presetModsOf(ruleset, selection) : savedMods })
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    } else if (event.key === 'Enter' && !event.repeat && event.target instanceof HTMLInputElement) {
      // 官方 `OnPressed(Select)` 触发提交钮（`AddPresetPopover.cs:115-125`）；焦点在按钮上时 Enter 留给按钮自己的激活。
      event.preventDefault()
      submit()
    }
  }
</script>

<div
  class="mp-popover"
  class:is-placed={placement !== null}
  style:left={placement ? `${placement.left}px` : '0'}
  style:top={placement ? `${placement.top}px` : '0'}
  style:--mp-u="{unit}px"
  style:--mp-elastic={ELASTIC}
  role="dialog"
  tabindex="-1"
  aria-label={t(kind === 'add' ? ModsStrings.addPreset : ModsStrings.editPreset)}
  data-testid="mod-preset-popover"
  data-kind={kind}
  bind:this={popEl}
  use:toBody
  onkeydown={onKeydown}
>
  <label class="mp-field">
    <span class="mp-label">{t(ModsStrings.name)}</span>
    <input class="mp-input" type="text" autocomplete="off" spellcheck="false" data-testid="mod-preset-name" bind:value={name} bind:this={nameEl} use:textInputSounds />
  </label>
  <label class="mp-field">
    <span class="mp-label">{t(ModsStrings.description)}</span>
    <input class="mp-input" type="text" autocomplete="off" spellcheck="false" data-testid="mod-preset-description" bind:value={description} use:textInputSounds />
  </label>
  {#if kind === 'edit'}
    <div class="mp-rows" data-testid="mod-preset-rows"><ModPresetRows {rows} /></div>
    <button type="button" class="mp-button mp-button-blue" data-testid="mod-preset-use-current" disabled={!canUseCurrent} use:hoverClickSounds={{ enabled: canUseCurrent, tag: 'mod-preset-use-current' }} onclick={() => (savedMods = presetModsOf(ruleset, selection))}>
      <span>{t(ModsStrings.useCurrentMods)}</span>
    </button>
  {/if}
  <button type="button" class="mp-button mp-button-orange" data-testid="mod-preset-submit" disabled={!nameValid} use:hoverClickSounds={{ enabled: nameValid, tag: 'mod-preset-submit' }} onclick={submit}>
    <span>{t(kind === 'add' ? ModsStrings.addPreset : ModsStrings.save)}</span>
  </button>
</div>

<style>
  /* 官方 `OsuPopover`（`OsuPopover.cs:35-39,52`）：内容内边距 20、身体圆角 10、`Background4`；`AddPresetPopover.cs:95-96` 边框 3、`Orange1`；内容宽 300（`:43`）。
     打开：淡入 250 ms OutQuint、缩放 0.7 → 1（官方缩放 500 ms OutElasticHalf，这里用 OutQuint，不做弹性）。 */
  .mp-popover {
    position: fixed;
    z-index: 75;
    box-sizing: border-box;
    width: calc(var(--mp-u) * 340);
    display: flex;
    flex-direction: column;
    gap: calc(var(--mp-u) * 7);
    padding: calc(var(--mp-u) * 20);
    border: calc(var(--mp-u) * 3) solid var(--warning);
    border-radius: calc(var(--mp-u) * 10);
    background: var(--surface-2);
    color: var(--text-primary);
    box-shadow: var(--shadow-md);
    visibility: hidden;
    opacity: 0;
    transform: scale(0.7);
    transform-origin: 50% 0;
  }

  .mp-popover.is-placed {
    visibility: visible;
    opacity: 1;
    transform: none;
    transition: opacity 250ms var(--ease-out-quint), transform 500ms var(--ease-out-quint);
  }

  .mp-field {
    display: flex;
    flex-direction: column;
    gap: calc(var(--mp-u) * 4);
  }

  .mp-label {
    font-size: calc(var(--mp-u) * 12);
    font-weight: 600;
    color: var(--text-secondary);
  }

  .mp-input {
    box-sizing: border-box;
    height: calc(var(--mp-u) * 36);
    padding: 0 calc(var(--mp-u) * 12);
    border: 1px solid var(--border-default);
    border-radius: calc(var(--mp-u) * 7);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--mp-u) * 16);
  }

  .mp-input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  /* 官方编辑弹层的 mod 列表：高 100、圆角 10、`Background5`，内边距 7、行距 7（`EditPresetPopover.cs:81-107`）。 */
  .mp-rows {
    box-sizing: border-box;
    height: calc(var(--mp-u) * 100);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: calc(var(--mp-u) * 7);
    padding: calc(var(--mp-u) * 14);
    border-radius: calc(var(--mp-u) * 10);
    background: var(--surface-1);
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
  }

  /* 官方 `ShearedButton`（`ShearedButton.cs:19-20`）：高 50、圆角 7、斜切；颜色：新建 / 保存 `Orange1`，使用当前 mods `Blue1`（文字 `Background6`）。 */
  .mp-button {
    position: relative;
    z-index: 0;
    height: calc(var(--mp-u) * 50);
    padding: 0;
    border: 0;
    background: none;
    color: var(--surface-1);
    font: inherit;
    font-size: calc(var(--mp-u) * 18);
    font-weight: 600;
    cursor: pointer;
    transition: transform 1000ms var(--mp-elastic);
  }

  .mp-button::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: calc(var(--mp-u) * 7);
    background: var(--mp-colour);
    transform: skewX(calc(var(--shear-angle, 11.31deg) * -1));
    transform-origin: right top;
    transition: filter 150ms var(--ease-out-quint);
  }

  .mp-button-orange { --mp-colour: var(--warning); }
  .mp-button-blue { --mp-colour: var(--accent-text); }

  .mp-button:hover:not(:disabled)::before { filter: brightness(1.15); }

  /* 斜切按钮按下回弹（官方 `ShearedButton.cs:161-170`）：按下 ScaleTo(0.9, 2000, OutQuint)；松开走基础规则的 1000 ms OutElastic。 */
  .mp-button:not(:disabled):active {
    transform: scale(0.9);
    transition: transform 2000ms var(--ease-out-quint);
  }

  .mp-button:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }

  .mp-button:focus-visible { outline: none; }
  .mp-button:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
