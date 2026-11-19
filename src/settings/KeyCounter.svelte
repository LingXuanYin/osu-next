<script lang="ts">
  // 32 号票：按键计数器 HUD——DOM 层元素，默认关闭，由 `SETTINGS_SCHEMA.keyCounterEnabled`
  // 驱动可见性。按游玩动作（action id）分别计数，见 `keyCounterStore.ts` 头注释"为什么不按物理键"。
  //
  // 写入方是游玩输入管线（`InputCapture.ts` 与各模式自己的输入监听）在识别出一次判定动作时调用
  // `store.press(actionId)` / `store.release(actionId)`——接线点见最终报告，本组件只负责订阅渲染，不负责喂计数。
  //
  // 07b：Argon 形态（官方 `ArgonKeyCounter.cs` / `ArgonKeyCounterDisplay.cs`，`pinned-b11b274d`）：
  //   - 一排键，间距 2（`ArgonKeyCounterDisplay.cs:21`），整排贴右下、位置 (−(误差条宽 26 + 10), −(10 × 2 + (36 + 10)))（`ArgonSkin.cs:239-241`，`hudLayout.ts` 的 `PLACEMENTS.keyCounter`）。
  //   - 每键 52.5 × 45（`ArgonKeyCounter.cs:88-89`：30 × 1.5、35 × 1.5）；顶上一条指示条：宽满、高 4.5（`line_height × scale_factor`）、半透明 0.5（`:46-51`）。
  //   - 键名在内容区左上、Torus 粗体 15，淡强调色（官方 Blue0；本仓不抄官方蓝，取 HUD 的 `--hud-accent-subtle`）；计数在左下、粗体 21、白，千分位（`#,0`，`:96`）。内容区顶边距 = 4.5 + 4（`:56`）。
  //   - 按下：键名 10 ms 变白、指示条 10 ms 变满不透明并下移 4（60 ms OutQuint）；松开：键名 200 ms OutQuart 回原色、指示条 250 ms OutQuart 回位并变回 0.5（`:114-139`）。
  //   键名本仓用 K1…Kn（官方用触发器的名字，随键位设置变；本仓计数按动作，不绑物理键）。
  //
  // 39i：旧版形态（官方 `LegacyKeyCounterDisplay.cs`、`LegacyKeyCounter.cs`，`pinned-b11b274d`），皮肤有 `inputoverlay-key` / `-background` 时由 `legacy` 传入：
  //   - 整块锚点中右、原点右上、位置 (0, −40 × 1.6)（`OsuLegacySkinTransformer.cs:65-73`）；背景图在右上角、旋转 90°、横向 1.05 倍（`LegacyKeyCounterDisplay.cs:31-37`）；
  //   - 一列键：右缘内缩 1.5、上缘 7、间距 1.8，每键 46 × 46（`:38-47`、`LegacyKeyCounter.cs:90`），键图居中；
  //   - 按下：整键 160 ms OutQuad 缩到 0.75、键图着色（前两键 #ffde00，其余 #f8009e，`:18-19`、`:67`），松开回白（`LegacyKeyCounter.cs:102-131`）；
  //   - 键名（普通字体）在第一次按下后淡出，换成 `scoreentry` 位图字体的计数，字色取 `InputOverlayText`（缺省黑，`LegacyKeyCounterDisplay.cs:58`）。

  // 255：显隐淡入淡出见 `keyCounterFade.ts`（官方 `KeyCounterDisplay.cs:41`、`:70-80`）：DOM 在可见、或淡出还没走完时挂着，淡出走完由它摘掉。
  import type { KeyCounterStore } from './keyCounterStore.ts'
  import { keyCounterFade } from './keyCounterFade.ts'
  import { getSetting, subscribeSetting } from './store.ts'
  import { SETTINGS_SCHEMA } from './schema.ts'
  import { PLACEMENTS, placementStyle, type Placement } from '../screens/hud/hudLayout.ts'
  import type { LegacyKeyKit } from '../screens/hud/legacyHudKit.ts'
  import { keyCounterPlacement } from '../screens/hud/legacyHudGeometry.ts'
  import LegacyGlyphText from '../screens/hud/legacy/LegacyGlyphText.svelte'
  import LegacySprite from '../screens/hud/legacy/LegacySprite.svelte'

  interface Props {
    /** 由挂载方持有并在输入管线里调用 `.press()` / `.release()`；组件只读它。`actionIds` 决定显示哪些动作、
     *  按什么顺序——不同 ruleset 的动作集合不同，挂载方按当前 ruleset 传对应的动作 id 列表。 */
    store: KeyCounterStore
    actionIds: readonly string[]
    /** 皮肤布局 JSON 给的位置；省略用默认位置。 */
    placement?: Placement | null
    /** 旧版素材；省略用 Argon 形态。 */
    legacy?: LegacyKeyKit | null
    /** 122（D-01）：回放 / Autoplay 里一律显示，不看设置（官方 `KeyCounterDisplay.AlwaysVisible` 绑到 `drawableRuleset.HasReplayLoaded`，`:55-56`；可见 = `AlwaysVisible || ConfigVisibility`，`:72`）。 */
    alwaysVisible?: boolean
  }
  let { store, actionIds, placement = null, legacy = null, alwaysVisible = false }: Props = $props()

  /** `LegacyKeyCounterDisplay.cs:18-19`：前两键 #ffde00，其余 #f8009e。 */
  const ACTIVE_TOP = { r: 255, g: 222, b: 0 }
  const ACTIVE_BOTTOM = { r: 248, g: 0, b: 158 }

  let configVisible = $state(getSetting(SETTINGS_SCHEMA.keyCounterEnabled))
  const visible = $derived(alwaysVisible || configVisible)
  // 255（官方 `KeyCounterDisplay.cs:70-80`，`AlwaysPresent = visible`）：DOM 在可见时挂上；隐藏后保留到淡出走完，由 `hideFinished` 摘掉。
  let mounted = $state(false)
  $effect.pre(() => {
    if (visible) mounted = true
  })
  function hideFinished(): void {
    mounted = false
  }
  let counts = $state<ReadonlyMap<string, number>>(new Map())
  let held = $state<ReadonlySet<string>>(new Set())

  $effect(() => {
    const unsubVisible = subscribeSetting(SETTINGS_SCHEMA.keyCounterEnabled, (v) => (configVisible = v))
    counts = store.getCounts() // 挂载/`store` prop 换新实例时先同步一次当前快照，不等下一次 press()。
    held = store.getHeld()
    const unsubCounts = store.subscribe((c, h) => {
      counts = c
      held = h
    })
    return () => {
      unsubVisible()
      unsubCounts()
    }
  })
</script>

{#if mounted && legacy}
  <div class="legacy-keys" data-testid="key-counter" data-family="legacy" style={`${placementStyle(placement ?? keyCounterPlacement())};width:calc(var(--hud-u) * 47.5);height:0`} use:keyCounterFade={{ visible, onHidden: hideFinished }}>
    {#if legacy.background}
      <LegacySprite
        testid="key-counter-background"
        url={legacy.background.url}
        width={legacy.background.width}
        height={legacy.background.height}
        extraStyle="left:100%;top:0;transform-origin:0 0;transform:rotate(90deg) scale(1.05, 1)"
      />
    {/if}
    <div class="legacy-flow">
      {#each actionIds as actionId, i (actionId)}
        {@const count = counts.get(actionId) ?? 0}
        {@const pressed = held.has(actionId)}
        {@const activated = count > 0 || pressed}
        {@const textColour = `rgb(${legacy.textColour.r} ${legacy.textColour.g} ${legacy.textColour.b})`}
        <div class="legacy-key" data-testid="key-counter-row" data-action={actionId} data-held={pressed}>
          <div class="legacy-pad" class:pressed>
            {#if legacy.key}
              <LegacySprite
                testid="key-counter-key"
                url={legacy.key.url}
                width={legacy.key.width}
                height={legacy.key.height}
                tint={pressed ? (i < 2 ? ACTIVE_TOP : ACTIVE_BOTTOM) : null}
                extraStyle={`left:calc(var(--hud-u) * ${-legacy.key.width / 2});top:calc(var(--hud-u) * ${-legacy.key.height / 2})`}
              />
            {/if}
            <span class="legacy-name" class:gone={activated} style:color={textColour}>K{i + 1}</span>
            <span class="legacy-count" class:shown={activated} style:color={textColour}>
              {#if legacy.digits}
                <LegacyGlyphText kit={legacy.digits} text={String(count)} fixedWidth={false} srText={null} tint={legacy.textColour} extraStyle="transform:translate(-50%, -50%);position:absolute" />
              {/if}
              <span class={legacy.digits ? 'sr' : 'plain'}>{count}</span>
            </span>
          </div>
        </div>
      {/each}
    </div>
  </div>
{:else if mounted}
  <div class="key-counter" data-testid="key-counter" style={placementStyle(placement ?? PLACEMENTS.keyCounter)} use:keyCounterFade={{ visible, onHidden: hideFinished }}>
    {#each actionIds as actionId, i (actionId)}
      <div class="key" class:pressed={held.has(actionId)} data-testid="key-counter-row" data-action={actionId} data-held={held.has(actionId)}>
        <span class="indicator"></span>
        <span class="label">K{i + 1}</span>
        <span class="count">{(counts.get(actionId) ?? 0).toLocaleString('en-US')}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .key-counter {
    position: absolute;
    display: flex;
    gap: calc(var(--hud-u) * 2);
    pointer-events: none;
  }

  .key {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    box-sizing: border-box;
    width: calc(var(--hud-u) * 52.5);
    height: calc(var(--hud-u) * 45);
    padding-top: calc(var(--hud-u) * 8.5);
    font-family: var(--font-family-base);
    font-weight: 700;
    line-height: 1;
    color: #fff;
  }

  /* 旧版：根盒宽 47.5（= 一列键 46 + 右缘内缩 1.5），贴右缘；子件都按右缘定位。 */
  .legacy-keys {
    position: absolute;
    pointer-events: none;
  }

  .legacy-flow {
    position: absolute;
    top: calc(var(--hud-u) * 7);
    right: calc(var(--hud-u) * 1.5);
    display: flex;
    flex-direction: column;
    gap: calc(var(--hud-u) * 1.8);
  }

  .legacy-key {
    position: relative;
    width: calc(var(--hud-u) * 46);
    height: calc(var(--hud-u) * 46);
  }

  /* 键内容的容器（官方 `keyContainer`）：以键中心为原点，按下 160 ms OutQuad 缩到 0.75。 */
  .legacy-pad {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 0;
    height: 0;
    transition: transform 160ms var(--ease-out-quad);
  }

  .legacy-pad.pressed {
    transform: scale(0.75);
  }

  .legacy-name,
  .legacy-count {
    position: absolute;
    top: 0;
    left: 0;
    transition: opacity 160ms var(--ease-out-quad);
  }

  /* 键名（官方 `OsuFont.GetFont(weight: SemiBold)` 默认字号 16），居中。 */
  .legacy-name {
    font-family: var(--font-family-base);
    font-size: calc(var(--hud-u) * 16);
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    transform: translate(-50%, -50%);
  }

  .legacy-name.gone {
    opacity: 0;
  }

  .legacy-count {
    opacity: 0;
  }

  .legacy-count.shown {
    opacity: 1;
  }

  .legacy-count .plain {
    position: absolute;
    font-family: var(--font-family-base);
    font-size: calc(var(--hud-u) * 16);
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    transform: translate(-50%, -50%);
  }

  .legacy-count .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .indicator {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: calc(var(--hud-u) * 4.5);
    border-radius: 999px;
    background: #fff;
    opacity: 0.5;
    transition:
      transform 250ms var(--ease-out-quart),
      opacity 250ms var(--ease-out-quart);
  }

  .pressed .indicator {
    opacity: 1;
    transform: translateY(calc(var(--hud-u) * 4));
    transition:
      transform 60ms var(--ease-out-quint),
      opacity 10ms var(--ease-out-quint);
  }

  .label {
    font-size: calc(var(--hud-u) * 15);
    color: var(--hud-accent-subtle);
    transition: color 200ms var(--ease-out-quart);
  }

  .pressed .label {
    color: #fff;
    transition: color 10ms var(--ease-out-quint);
  }

  .count {
    font-size: calc(var(--hud-u) * 21);
  }
</style>
