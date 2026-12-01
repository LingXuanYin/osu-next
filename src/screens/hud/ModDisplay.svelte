<script lang="ts">
  // 36：HUD 右上角的 mod 显示（官方 `ModDisplay`，`osu.Game/Screens/Play/HUD/ModDisplay.cs`，`pinned-b11b274d`；位置与时序的出处与代数在 `modDisplayModel.ts` 头注释）。
  //
  // 画法：每个 mod 一个 48 × 48 单位的图标盒（官方 80 × 80 缩放 0.6），六边形底 + 缩写。官方 `ModIcon` 的六边形底图与字形图标属 `ppy.osu.Game.Resources`（不可抄），
  // 这里六边形自绘（SVG 路径，纯 ASCII），图标位一律用缩写文字——官方没有字形图标的 mod 也是这样画的（`ModIcon.cs:231-240`）。
  // 底色取 mod 类型的强调色（官方 `OsuColour.ForModType`，`ModIcon.cs:242`）；缩写字取该色的 10%（`ModIcon.cs:263`，`Interpolation.ValueAt(0.1, Black, 背景色)`）。
  // 没做：扩展信息（`ExtendedIconInformation`，变速 mod 的「1.50x」小标）、设置被改过的小齿轮角标、官方的悬停提示卡（只留原生 `title` 写 mod 名）。
  //
  // 排布：水平 FillFlow、右上锚点；`ReverseChildIDFillFlowContainer` 让先加的图标排在左边、画在上面（`ReverseChildIDFillFlowContainer.cs`、`FlowContainer.cs:160`）。
  // 间距：展开 5、收起 −25；启动后 1200 ms 内强制展开，之后悬停才展开，500 ms OutQuint。
  // 计时走墙钟、暂停不停：官方 `HUDOverlay` 挂在 `FailAnimationContainer` 下（`Player.cs:317-329`、`:366`），它在 `rulesetSkinProvider`、`GameplayClockContainer` 的内容层里，
  // 那一层没有自己的 `Clock`（`GameplayClockContainer.cs:54`、`:66-70`，`FramedBeatmapClock` 是并列的子件，不是内容层的时钟），`Scheduler.AddDelayed` 与 `Delay(2000)` 跟的是继承来的墙钟。
  // 实况里只在开头露 2 s（2000 ms 后 200 ms 线性淡出，`HUDOverlay.cs:235`）；回放里一直在。悬停只在回放里响应（实况里 HUD 根不接指针，见 `ArgonHud` 的 `data-hit-inert`）。
  import { onDestroy } from 'svelte'
  import { MOD_DISPLAY_FORCED_EXPAND_MS, MOD_DISPLAY_LIVE_FADE_DELAY_MS, MOD_ICON_DISPLAY_SIZE, MOD_ICON_SPACING_CONTRACTED, MOD_ICON_SPACING_EXPANDED, type DisplayMod } from './modDisplayModel.ts'

  interface Props {
    mods: readonly DisplayMod[]
    /** 显示盒上沿离 HUD 顶的官方单位（= 组的 Y + 外边距 10）。 */
    top: number
    /** 回放 / Autoplay：一直显示，悬停展开。 */
    replayLoaded: boolean
    /** HUD 对玩家可见了（过了入场）：强制展开与实况淡出的计时从这一刻起。 */
    revealed: boolean
  }
  let { mods, top, replayLoaded, revealed }: Props = $props()

  let forcedExpand = $state(true)
  let fadedOut = $state(false)
  let hovered = $state(false)
  const expanded = $derived(forcedExpand || (replayLoaded && hovered))

  let timers: ReturnType<typeof setTimeout>[] = []
  let started = false
  $effect(() => {
    if (!revealed || started) return
    started = true
    timers.push(setTimeout(() => (forcedExpand = false), MOD_DISPLAY_FORCED_EXPAND_MS))
    if (!replayLoaded) timers.push(setTimeout(() => (fadedOut = true), MOD_DISPLAY_LIVE_FADE_DELAY_MS))
  })
  onDestroy(() => {
    for (const timer of timers) clearTimeout(timer)
  })

  const spacing = $derived(expanded ? MOD_ICON_SPACING_EXPANDED : MOD_ICON_SPACING_CONTRACTED)
</script>

{#if mods.length > 0}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="mod-display"
    class:interactive={replayLoaded}
    class:faded={fadedOut}
    data-testid="mod-display"
    data-expanded={expanded}
    data-mods={mods.map((m) => m.acronym).join(',')}
    style:top={`calc(var(--hud-u) * ${top})`}
    style:--mod-icon={`calc(var(--hud-u) * ${MOD_ICON_DISPLAY_SIZE})`}
    onpointerenter={() => (hovered = true)}
    onpointerleave={() => (hovered = false)}
  >
    {#each mods as mod, i (mod.acronym)}
      <span class="icon" data-testid={`mod-display-icon-${mod.acronym.toLowerCase()}`} data-type={mod.type} title={mod.name} style:z-index={mods.length - i} style:margin-left={i === 0 ? '0' : `calc(var(--hud-u) * ${spacing})`}>
        <svg class="hex" viewBox="0 0 135 100" aria-hidden="true"><path d="M30 4 H105 Q110 4 113 8 L130 46 Q132 50 130 54 L113 92 Q110 96 105 96 H30 Q25 96 22 92 L5 54 Q3 50 5 46 L22 8 Q25 4 30 4 Z" /></svg>
        <span class="acronym">{mod.acronym}</span>
      </span>
    {/each}
  </div>
{/if}

<style>
  .mod-display {
    position: absolute;
    right: calc(var(--hud-u) * 10);
    display: flex;
    height: var(--mod-icon);
    opacity: 1;
    transition: opacity 200ms linear;
  }

  /* 实况里 2 s 后淡出；回放里不淡出（见头注释）。 */
  .mod-display.faded {
    opacity: 0;
  }

  /* 悬停只在回放里响应；实况里整棵 HUD 不接指针，不挡游玩区的点击。 */
  .mod-display.interactive {
    pointer-events: auto;
  }

  .icon {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: var(--mod-icon);
    height: var(--mod-icon);
    transition: margin-left 500ms var(--ease-out-quint);
  }

  .hex,
  .acronym {
    grid-area: 1 / 1;
  }

  .hex {
    width: 100%;
    height: 100%;
    overflow: visible;
    filter: drop-shadow(0 calc(var(--hud-u) * 1.5) calc(var(--hud-u) * 2) rgb(0 0 0 / 0.45));
  }

  .hex path {
    fill: var(--mod-colour);
  }

  /* `position: relative`：六边形带 `filter`（成了层叠上下文，画在未定位的兄弟之上），缩写要压在它上面。 */
  .acronym {
    position: relative;
    color: color-mix(in srgb, var(--mod-colour) 10%, black);
    font-family: var(--font-family-base);
    font-size: calc(var(--hud-u) * 13.2);
    font-weight: 900;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    user-select: none;
  }

  /* 类型强调色：`app.css` 的 `--mod-type-*`（官方 `OsuColour.ForModType`），与选歌页 mod 卡同一套。 */
  .icon[data-type='DifficultyReduction'] { --mod-colour: var(--mod-type-reduction); }
  .icon[data-type='DifficultyIncrease'] { --mod-colour: var(--mod-type-increase); }
  .icon[data-type='Automation'] { --mod-colour: var(--mod-type-automation); }
  .icon[data-type='Conversion'] { --mod-colour: var(--mod-type-conversion); }
  .icon[data-type='Fun'] { --mod-colour: var(--mod-type-fun); }
  .icon[data-type='System'] { --mod-colour: var(--mod-type-system); }
</style>
