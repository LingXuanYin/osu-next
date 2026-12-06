<script lang="ts">
  // #158：Flow 按键计数器（官方 `FlowKeyCounterDisplay.cs`、`FlowKeyCounter.cs`，b1419e36 / ppy/osu #38760）。与原有按键计数器（`KeyCounter.svelte`）并存：
  // 官方没有把它放进任何默认布局，玩家在皮肤编辑器里加进 HUD；本仓没有皮肤编辑器，用设置「按键计数器样式」代替（选 Flow 时换掉默认位置的计数器，登记的偏离）；导入的皮肤布局 JSON 里写了 `FlowKeyCounterDisplay` 也画（`hudSkinPlan.ts`）。
  //
  //   - 一排竖列，每个动作一列：宽 52.5、间距 2、整排高 200（`FlowKeyCounterDisplay.cs:32-47`）；
  //   - 按下：列底长出一根条，流动时长内线性长满一列；松开：高度定住、整根线性上移一列高，250 ms OutQuart 淡到 0.8，流出后摘掉（`FlowKeyCounter.cs:176-235`）；
  //   - 列顶 60 渐隐（`:76-91`）；条圆角 3；颜色 = 设置颜色乘两次（整列与条各乘一次，`:155-159`、`:180`）；
  //   - 键名在列底居中（Torus 粗体 15，淡强调色；本仓不抄官方 Blue0，取 HUD 的 `--hud-accent-subtle`，同 Argon 按键计数器），按下 10 ms 变白、松开 200 ms OutQuart 回去；
  //     「显示键名」关掉时键名 200 ms 淡出、列底的 14 留白收掉（`:161-173`）；键名本仓用 K1…Kn（同 Argon 按键计数器）；
  //   - 条用自己的秒表（真实时间），游玩暂停时停（`:147-153`）；显隐同原有按键计数器（设置「始终显示按键计数器」或回放，`KeyCounterDisplay.cs:70-80`）。
  // 模型（常数、设置、条、秒表）在 `flowKeyCounterModel.ts`。
  import { untrack } from 'svelte'
  import type { KeyCounterStore } from '../../settings/keyCounterStore.ts'
  import { keyCounterFade } from '../../settings/keyCounterFade.ts'
  import { getSetting, subscribeSetting } from '../../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
  import { placementStyle, type Placement } from './hudLayout.ts'
  import { FLOW_KEY_COUNTER, FlowBars, FlowClock, type FlowBarState, type FlowKeyCounterSettings } from './flowKeyCounterModel.ts'

  interface Props {
    store: KeyCounterStore
    actionIds: readonly string[]
    placement: Placement
    settings: FlowKeyCounterSettings
    /** 回放 / Autoplay 里一律显示（同 `KeyCounter.svelte`）。 */
    alwaysVisible?: boolean
    /** 游玩暂停（官方 `GameplayClockContainer.IsPaused`）：条停住。 */
    paused?: boolean
    /** testid 后缀（布局 JSON 的第 n 份；设置「按键计数器样式」换上的默认那一份是 `default`）。 */
    index?: number | string
  }
  let { store, actionIds, placement, settings, alwaysVisible = false, paused = false, index = 0 }: Props = $props()

  let configVisible = $state(getSetting(SETTINGS_SCHEMA.keyCounterEnabled))
  const visible = $derived(alwaysVisible || configVisible)
  let mounted = $state(false)
  $effect.pre(() => {
    if (visible) mounted = true
  })

  const clock = new FlowClock()
  const bars = new Map<string, FlowBars>()
  let lastHeld: ReadonlySet<string> = new Set()
  let held = $state<ReadonlySet<string>>(new Set())
  let frame = $state<ReadonlyMap<string, readonly FlowBarState[]>>(new Map())
  let frameId = 0

  function barsOf(actionId: string): FlowBars {
    let b = bars.get(actionId)
    if (!b) {
      b = new FlowBars()
      bars.set(actionId, b)
    }
    return b
  }

  function render(): boolean {
    const t = clock.now(performance.now())
    const next = new Map<string, readonly FlowBarState[]>()
    let alive = false
    for (const [id, b] of bars) {
      const list = b.at(t)
      next.set(id, list)
      if (list.length > 0) alive = true
    }
    frame = next
    return alive && clock.running
  }

  function tick(): void {
    frameId = 0
    if (render()) frameId = requestAnimationFrame(tick)
  }

  function kick(): void {
    if (frameId === 0) frameId = requestAnimationFrame(tick)
  }

  // 按住集合的变化 → 每列的按下 / 松开（官方 `KeyCounter.Activate` / `Deactivate`）。
  function onHeld(next: ReadonlySet<string>): void {
    const t = clock.now(performance.now())
    const duration = untrack(() => settings.flowDurationMs)
    for (const id of next) if (!lastHeld.has(id)) barsOf(id).press(t, duration)
    for (const id of lastHeld) if (!next.has(id)) barsOf(id).release(t, duration)
    lastHeld = new Set(next)
    held = lastHeld
    kick()
  }

  $effect(() => {
    const unsubVisible = subscribeSetting(SETTINGS_SCHEMA.keyCounterEnabled, (v) => (configVisible = v))
    onHeld(store.getHeld())
    const unsub = store.subscribe((_counts, h) => onHeld(h))
    return () => {
      unsubVisible()
      unsub()
      if (frameId !== 0) cancelAnimationFrame(frameId)
      frameId = 0
    }
  })

  // 暂停停表、继续接着走（`IsPaused.BindValueChanged(…, true)`）。
  $effect(() => {
    const now = performance.now()
    if (paused) clock.stop(now)
    else clock.start(now)
    render()
    kick()
  })

  const areaBottom = $derived(settings.showTriggerName ? FLOW_KEY_COUNTER.labelPadding : 0)
  /** 设置颜色乘两次（整列 `mainContent.Colour` 与条 `bar.Colour` 都是它）。 */
  const barColour = $derived.by(() => {
    const c = settings.accent
    const sq = (v: number): number => Math.round((v * v) / 255)
    return `rgb(${sq(c.r)} ${sq(c.g)} ${sq(c.b)} / ${c.a * c.a})`
  })
  const u = (n: number): string => `calc(var(--hud-u) * ${n})`
</script>

{#if mounted}
  <div
    class="flow-keys"
    data-testid={`flow-key-counter-${index}`}
    style={`${placementStyle(placement)};height:${u(FLOW_KEY_COUNTER.height)};gap:${u(FLOW_KEY_COUNTER.spacing)};--flow-area-bottom:${areaBottom};--flow-fade:${FLOW_KEY_COUNTER.fadeHeight};--flow-radius:${FLOW_KEY_COUNTER.cornerRadius};--flow-toggle:${FLOW_KEY_COUNTER.labelToggleMs}ms`}
    use:keyCounterFade={{ visible, onHidden: () => (mounted = false) }}
  >
    {#each actionIds as actionId, i (actionId)}
      <div class="column" class:pressed={held.has(actionId)} data-testid="flow-key-counter-column" data-action={actionId} data-held={held.has(actionId)} style:width={u(FLOW_KEY_COUNTER.keyWidth)}>
        <div class="area">
          {#each frame.get(actionId) ?? [] as bar (bar.id)}
            <span class="bar" data-testid="flow-key-counter-bar" style:bottom={`${bar.bottom * 100}%`} style:height={`${bar.height * 100}%`} style:opacity={bar.alpha} style:background={barColour}></span>
          {/each}
        </div>
        <span class="label" class:hidden={!settings.showTriggerName} style:font-size={u(FLOW_KEY_COUNTER.labelFontSize)}>K{i + 1}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .flow-keys {
    position: absolute;
    display: flex;
    pointer-events: none;
  }

  .column {
    position: relative;
    height: 100%;
  }

  /* 条的区域：列底留出键名的 14（关掉键名时收掉，200 ms OutQuint）；顶上 60 渐隐。 */
  .area {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    bottom: calc(var(--hud-u) * var(--flow-area-bottom));
    transition: bottom var(--flow-toggle) var(--ease-out-quint);
    mask-image: linear-gradient(to bottom, transparent 0, #000 calc(var(--hud-u) * var(--flow-fade)));
  }

  .bar {
    position: absolute;
    left: 0;
    width: 100%;
    border-radius: calc(var(--hud-u) * var(--flow-radius));
  }

  .label {
    position: absolute;
    left: 50%;
    bottom: 0;
    translate: -50% 0;
    font-family: var(--font-family-base);
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    color: var(--hud-accent-subtle);
    transition:
      color 200ms var(--ease-out-quart),
      opacity var(--flow-toggle) var(--ease-out-quint);
  }

  .pressed .label {
    color: #fff;
    transition:
      color 10ms var(--ease-out-quint),
      opacity var(--flow-toggle) var(--ease-out-quint);
  }

  .label.hidden {
    opacity: 0;
  }
</style>
