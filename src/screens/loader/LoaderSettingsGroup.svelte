<script lang="ts">
  // 16e：过渡屏右栏里的一个设置组（官方 `SettingsToolboxGroup`，`osu.Game/Overlays/SettingsToolboxGroup.cs`；`PlayerSettingsGroup` 在它之上只多了「悬停时把焦点从过渡屏拿走」，`PlayerSettingsGroup.cs:17-22`）。
  //
  // 组头与折叠（`:95-131`、`:162-203`）：大写粗体标题 + 右侧展开 / 折叠钮（平时看不见）；缺省展开；点钮切换。
  // 指针在组的范围内（含组头）时，背景透明度 0.1 → 1、钮透明度 0 → 1（500 ms OutQuint）；折叠状态下指针在组内、或正在拖组内的滑条时内容自动展开，移开、松手后收回
  // （内容高度 250 ms OutQuint）；标题灰度只跟折叠状态走（折叠 0.7，200 ms OutQuint），悬停展开时标题仍是灰的。
  // 取值规则在 `loaderSettingsRules.ts` 的 `groupTargets`（单测），这里只管把它画出来。
  //
  // 展开 / 折叠钮是官方 `IconButton`（`SettingsToolboxGroup.cs:119`）← `OsuAnimatedButton`，`Button` 样本集，悬停加点击（44 段 D 普查补行，`OsuAnimatedButton.cs:51`、`OsuClickableContainer.cs:31`）。
  //
  // 给过渡屏的读数都在 DOM 上：`data-dragging`（拖滑条中，过渡屏据此不放行，官方 `PlayerLoader.ReadyForGameplay` 的 `DraggedDrawable` 一项，`:141`）、
  // `.loader-settings-group` 的 `:hover`（悬停闸与预览）。图标是自绘的三条杠（官方用 FontAwesome 的字形，资源名不抄）。
  import type { Snippet } from 'svelte'
  import { groupTargets } from './loaderSettingsRules.ts'
  import { t } from '../../i18n/index.ts'
  import { LoaderStrings } from '../../i18n/strings/loader.ts'
  import { hoverClickSounds } from '../../audio/ui/uiSoundActions.ts'

  interface Props {
    id: string
    title: string
    children: Snippet
    /** 测试号前缀：过渡屏右栏是 `loader`，回放设置面板里是 `replay`（两处可能同时在 DOM 里）。 */
    scope?: string
  }

  let { id, title, children, scope = 'loader' }: Props = $props()

  let expanded = $state(true)
  let mouseInBounds = $state(false)
  let draggingChild = $state(false)
  /** 回放设置面板里的组（`scope="replay"`）是不透明的石墨实底，过渡屏里的保持官方的 0.1 → 1 透明度动效。 */
  const solid = $derived(scope === 'replay')
  const targets = $derived(groupTargets({ expanded, mouseInBounds, draggingChild }))

  /** 拖的是组内的滑条才算（官方 `inputManager.DraggedDrawable.IsRootedAt(this)`，`:173`）。 */
  function onPointerDown(e: PointerEvent): void {
    if (e.target instanceof HTMLInputElement && e.target.type === 'range') draggingChild = true
  }

  function endDrag(): void {
    draggingChild = false
  }
</script>

<svelte:window onpointerup={endDrag} onpointercancel={endDrag} onblur={endDrag} />

<section
  class="loader-settings-group lsg"
  class:lsg-solid={solid}
  data-testid={`${scope}-settings-group-${id}`}
  data-group={id}
  data-expanded={expanded ? 'true' : 'false'}
  data-content-open={targets.contentOpen ? 'true' : 'false'}
  data-pointer-in={mouseInBounds ? 'true' : 'false'}
  data-dragging={draggingChild ? 'true' : 'false'}
  aria-label={title}
  onpointerenter={() => (mouseInBounds = true)}
  onpointerleave={() => (mouseInBounds = false)}
  onpointerdown={onPointerDown}
>
  <div class="lsg-bg" style:opacity={solid ? undefined : targets.backgroundAlpha} aria-hidden="true"></div>
  <header class="lsg-header" style:--lsg-gray={targets.titleGray}>
    <span class="lsg-title" data-testid={`${scope}-settings-title-${id}`}>{title}</span>
    <button
      type="button"
      class="lsg-toggle"
      style:opacity={targets.buttonAlpha}
      aria-expanded={expanded}
      aria-label={t(expanded ? LoaderStrings.groupCollapse : LoaderStrings.groupExpand, { title })}
      data-testid={`${scope}-settings-toggle-${id}`}
      use:hoverClickSounds={{ set: 'button', tag: `${scope}-group-toggle:${id}` }}
      onclick={() => (expanded = !expanded)}
    >
      <svg viewBox="0 0 18 18" aria-hidden="true" focusable="false"><path d="M2 4h14M2 9h14M2 14h14" /></svg>
    </button>
  </header>
  <div class="lsg-content" data-testid={`${scope}-settings-content-${id}`}>
    <div class="lsg-content-clip">
      <div class="lsg-content-inner">
        {@render children()}
      </div>
    </div>
  </div>
</section>

<style>
  /* 宽 270、标题栏高 30、内容内边距 水平 10 / 上 5 / 下 10、条目间距 15、过渡时长：`SettingsToolboxGroup.cs:26-30`、`:42-43`、`:108`，数值在 `loaderSettingsRules.ts`。
     尺寸单位（46c）：长度写成 `calc(var(--loader-u, 1px) * 单位数)`。在过渡屏里 `--loader-u` 是该屏的官方单位（随窗口缩放）；回放设置面板（`WatchControls.svelte`）
     不在过渡屏里、没有这个变量，回落 1 px，读数与原来逐位相同。1–2 px 的焦点描边与悬停光晕不进缩放。 */
  .lsg {
    position: relative;
    box-sizing: border-box;
    width: calc(var(--loader-u, 1px) * 270);
    flex: none;
    /* 石墨分组行（同设置抽屉，`SettingsScreen.svelte` 的 `.toggle-row`）：1 px 细边、`--radius-xs` 圆角；官方是无边的 5 单位圆角块（`SettingsToolboxGroup.cs:26-30`）。
       底色透明度 0.1 → 1 的悬停动效（`.lsg-bg`）不变，静止时只剩这条细边把组轮廓托出来。 */
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-xs);
    overflow: hidden;
    pointer-events: auto;
    color: var(--text-primary);
  }

  .lsg-bg {
    position: absolute;
    inset: 0;
    /* 组底色的唯一出处（71）：回放面板里手写的「播放」「分析设置」两组也读它，四组同色（官方 `colourProvider.Background4`，`SettingsToolboxGroup.cs:89-94`）。 */
    background: var(--settings-toolbox-group-bg);
    transition: opacity 500ms var(--ease-out-quint);
  }

  /* 有意偏离官方（官方静止是 0.1 透明度的底，`SettingsToolboxGroup.cs:85`）：回放设置面板里的组静止就是不透明的 `--surface-2`，悬停微亮到 `--surface-3`，
     背后不会有 HUD 文字透上来；动画走背景色，不走透明度。 */
  .lsg-solid .lsg-bg {
    background: var(--surface-2);
    opacity: 1;
    transition: background-color 500ms var(--ease-out-quint);
  }

  .lsg-solid:hover .lsg-bg,
  .lsg-solid[data-pointer-in='true'] .lsg-bg {
    background: var(--surface-3);
  }

  .lsg-header {
    position: relative;
    display: flex;
    align-items: center;
    height: calc(var(--loader-u, 1px) * 30);
    /* 标题与展开钮一起变灰：官方对整个 `headerContent` 做 `FadeColour(Gray(0.7))`，是颜色相乘，这里用亮度滤镜。 */
    filter: brightness(var(--lsg-gray, 1));
    transition: filter 200ms var(--ease-out-quint);
  }

  .lsg-title {
    flex: 1;
    min-width: 0;
    padding: 0 calc(var(--loader-u, 1px) * 30) 0 calc(var(--loader-u, 1px) * 10);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: calc(var(--loader-u, 1px) * 17);
    font-weight: var(--font-weight-bold, 700);
    text-transform: uppercase;
  }

  /* 钮：官方 `IconButton` 30 × 30、整体缩放 0.75、中心在组头右缘向左 15（`:119-127`）；图标 18（`IconButton.cs`）。 */
  .lsg-toggle {
    position: absolute;
    top: 0;
    right: 0;
    display: grid;
    place-items: center;
    width: calc(var(--loader-u, 1px) * 30);
    height: calc(var(--loader-u, 1px) * 30);
    padding: 0;
    border: 0;
    border-radius: calc(var(--loader-u, 1px) * 5);
    background: transparent;
    color: inherit;
    cursor: pointer;
    transform: scale(0.75);
    transition:
      opacity 500ms var(--ease-out-quint),
      background-color 100ms linear;
  }

  .lsg-toggle:hover {
    background: hsl(0 0% 100% / 0.12);
  }

  .lsg-toggle:focus-visible {
    opacity: 1 !important;
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .lsg-toggle svg {
    width: calc(var(--loader-u, 1px) * 18);
    height: calc(var(--loader-u, 1px) * 18);
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }

  /* 展开 / 折叠：内容高度 250 ms OutQuint（官方 `AutoSizeDuration` 与 `ResizeHeightTo(0, 250, OutQuint)`）。
     `grid-template-rows` 0fr ↔ 1fr 让自然高度也能过渡；收起后再把内容标成不可见，键盘就不会 Tab 进看不见的控件。 */
  .lsg-content {
    position: relative;
    display: grid;
    grid-template-rows: 1fr;
    transition:
      grid-template-rows 250ms var(--ease-out-quint),
      visibility 0s linear 0s;
  }

  .lsg[data-content-open='false'] .lsg-content {
    grid-template-rows: 0fr;
    visibility: hidden;
    transition:
      grid-template-rows 250ms var(--ease-out-quint),
      visibility 0s linear 250ms;
  }

  .lsg-content-clip {
    min-height: 0;
    overflow: hidden;
  }

  .lsg-content-inner {
    display: flex;
    flex-direction: column;
    gap: calc(var(--loader-u, 1px) * 15);
    padding: calc(var(--loader-u, 1px) * 5) calc(var(--loader-u, 1px) * 10) calc(var(--loader-u, 1px) * 10);
  }
</style>
