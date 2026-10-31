<script lang="ts" module>
  /** 主菜单 logo 直径（px）。`MainMenu.svelte` 用它摆 logo；本组件用它把外发光换算成「对直径的比例」
   *  （见 `.menu-logo` 的 `box-shadow` 注释）——同一个数只写这一处。 */
  export const MAIN_MENU_LOGO_DIAMETER = 200
</script>

<script lang="ts">
  // 05b 号票：主菜单 logo（官方 `osu.Game/Screens/Menu/OsuLogo.cs` 的结构等价物，像素自绘）。
  // 与 `LogoVisualiser.svelte` 一起做成 MainMenu 与 SongSelect 共用的挂件（票面故事 390/391）：
  // `interactive=false` 时渲染成纯展示的品牌标记（选歌页用法），`interactive=true`（默认，主菜单
  // 用法）时是可点击/可聚焦的按钮，点击/Enter/Space 触发 `onActivate`。
  //
  // **Playwright 点击稳定性护栏**（`src/shell/Toolbar.svelte` 已经踩过这个坑，见其"视觉验证第 1 轮
  // 发现的真实 bug"注释）：静息心跳是**逐帧刷新的连续动画**，绝不能加在可点击元素自身的
  // `transform` 上——那会让元素的几何包围盒永远在变，Playwright 的可点击性检查要求连续两帧几何
  // 稳定才判定"可点"，于是这个按钮会**永远点不中**。这里心跳动画只加在 `.menu-logo-pulse`
  // （按钮内部一个 `pointer-events:none` 的纯装饰子层），`<button class="menu-logo">` 本身的尺寸
  // 恒定不变。`expanded` 触发的 `scale(0.5)` 是一次性状态转场（会在有限时间内收敛，不是逐帧动画），
  // 加在外层 `.menu-logo-wrap` 上不受这条限制。
  import { attachBeatSync, type BeatSyncHandle, type BeatSyncSource } from '../../shell/beatSync.ts'
  import LogoVisualiser from './LogoVisualiser.svelte'

  interface Props {
    diameter: number
    /** 展开态（对应官方 `logo.ScaleTo(0.5f, 200, Easing.In)`）——只影响外层视觉缩放，
     *  不影响 `interactive=true` 时按钮本身的可点击几何（几何按 `diameter` 恒定）。 */
    expanded?: boolean
    /** `false` = 纯展示（选歌页挂件），不渲染成 `<button>`、不接收点击/键盘事件。 */
    interactive?: boolean
    /** Disables activation while a screen has no valid current action. */
    disabled?: boolean
    /** Screen-specific accessible name; the main menu keeps its existing default. */
    ariaLabel?: string
    onActivate?: () => void
    /** beatSync 节拍来源：没有相关谱面时传 `null`，本组件退回静息心跳（CLAUDE.md「界面不允许彻底
     *  静止」）；有点唱机曲目在播时传 `jukebox.beatSyncSource()` 的返回值。 */
    getBeatSyncSource?: () => BeatSyncSource | null
    /** 修复轮 5 item 5：原样透传给 `LogoVisualiser` 的 `alpha` prop——kiai 拍频谱环 alpha 脉冲
     *  只有 `MainMenu.svelte` 的 kiaiTick 在算（`SongSelect.svelte` 的小 logo 没有这条演出循环，
     *  不传时两边都退回 `LogoVisualiser` 自己的默认基准值）。 */
    visualiserAlpha?: number
  }
  let { diameter, expanded = false, interactive = true, disabled = false, ariaLabel = 'osu! logo，点击展开或收起菜单', onActivate, getBeatSyncSource = () => null, visualiserAlpha }: Props = $props()

  let flashFiring = $state(false)
  let impactFiring = $state(false)
  let pulseEl: HTMLElement | null = $state(null)
  let beatHandle: BeatSyncHandle | null = null
  let buttonEl: HTMLButtonElement | null = $state(null)

  $effect(() => {
    const el = pulseEl
    if (!el) return
    const handle = attachBeatSync(el, getBeatSyncSource)
    beatHandle = handle
    return () => {
      handle.detach()
      if (beatHandle === handle) beatHandle = null
    }
  })

  function fireFlash(): void {
    flashFiring = false
    // 强制 reflow 让重复触发的一次性动画能重新播放（同 `design/screen-main-menu.html` 的
    // `void el.offsetWidth` 手法，这里用状态切换两次 + `requestAnimationFrame` 达到同样效果，
    // 不直接碰 DOM——组件已经有 `flashFiring` 这个响应式状态可用）。
    requestAnimationFrame(() => {
      flashFiring = true
    })
  }

  /** 供父组件（`MainMenu.svelte`）在 Initial→TopLevel 转场时调用（官方 `OsuLogo.Impact()`）。 */
  export function impact(): void {
    impactFiring = false
    requestAnimationFrame(() => {
      impactFiring = true
    })
  }

  /** 修复轮 2（leader 裁定 2026-09-23 item 4）：供父组件在 Esc/闲置收起 TopLevel→Initial 之后调用，
   *  把 DOM 焦点主动送回 logo——logo 在任何 stage 下都保持可交互，是唯一"恒安全"的焦点落点，
   *  理由见 `MainMenu.svelte` 的 `returnFocusToLogo()` 头注释。`interactive=false`（选歌页挂件）
   *  没有真实 `<button>`，此时是空操作。 */
  export function focus(): void {
    buttonEl?.focus()
  }

  function handleActivate(): void {
    if (disabled) return
    fireFlash()
    onActivate?.()
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleActivate()
    }
  }
</script>

<div
  class="menu-logo-wrap"
  style:width="{diameter}px"
  style:height="{diameter}px"
  style:--menu-logo-face-size="{diameter * 0.128}px"
  style:--menu-logo-glow-scale={diameter / MAIN_MENU_LOGO_DIAMETER}
  class:is-expanded={expanded}
>
  <LogoVisualiser {diameter} alpha={visualiserAlpha} />

  {#if interactive}
    <button
      type="button"
      class="menu-logo"
      bind:this={buttonEl}
      onclick={handleActivate}
      onkeydown={handleKeydown}
      aria-label={ariaLabel}
      disabled={disabled}
      data-testid="menu-logo"
    >
      <span class="menu-logo-ripple" aria-hidden="true"></span>
      <span class="menu-logo-pulse" bind:this={pulseEl} aria-hidden="true"></span>
      <span class="menu-logo-flash" class:is-firing={flashFiring} aria-hidden="true"></span>
      <span class="menu-logo-face">osu!</span>
      <span class="menu-logo-impact" class:is-firing={impactFiring} aria-hidden="true"></span>
    </button>
  {:else}
    <div class="menu-logo" data-testid="menu-logo-facade">
      <span class="menu-logo-ripple" aria-hidden="true"></span>
      <span class="menu-logo-pulse" bind:this={pulseEl} aria-hidden="true"></span>
      <span class="menu-logo-face">osu!</span>
    </div>
  {/if}
</div>

<style>
  .menu-logo-wrap {
    position: relative;
    flex: none;
    transition: transform var(--duration-logo-shrink, 200ms) var(--ease-in-quad, ease-in);
  }
  /* 官方 `logo.ScaleTo(0.5f, 200, Easing.In)`（`ButtonSystem.cs`，Initial→TopLevel 转场）。 */
  .menu-logo-wrap.is-expanded {
    transform: scale(0.5);
  }

  button.menu-logo { pointer-events: auto; }

  .menu-logo {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    overflow: hidden;
    isolation: isolate;
    border: none;
    padding: 0;
    cursor: pointer;
    display: grid;
    place-items: center;
    background: radial-gradient(
      70% 70% at 35% 30%,
      hsl(var(--accent-h, 268) 80% 68%),
      hsl(var(--accent-h, 268) 68% 48%) 55%,
      hsl(var(--accent-h, 268) 45% 26%)
    );
    /* 05b 关票修复轮 item 1b（leader 2026-10-04）：外发光半径按直径等比，不再是绝对 px。
     * 来源：几何是 05 号静态稿 `design/screen-main-menu.html:268-270`（`--mm-logo-d: 200px`，`:96`）定的 `0 0 40px` / `0 0 90px`；
     * 官方没有对应的 box-shadow，logo 的阴影烘在贴图里（`OsuLogo.cs:39-41`：「The osu! logo sprite has a shadow included in its texture」），
     * 贴图阴影随 logo 一起缩放，所以等比才是与官方同构的行为。
     * 比例取主菜单直径算：40/200 = 0.2D、90/200 = 0.45D ⇒ 主菜单（D=200）逐 px 不变；选歌页 D=48 时
     * 变成 9.6px / 21.6px（此前固定 40/90px，相对直径强了 200/48 ≈ 4.2 倍，且 90px 的那层伸进工具栏被截断）。
     * `--menu-logo-glow-scale = diameter / MAIN_MENU_LOGO_DIAMETER`（模板 `style:` 绑定）。
     * 05f 号票：颜色改成黑色。官方 logo 没有彩色外发光，这两层是贴图阴影的类比，无官方数值；透明度先取 0.35（沿用原第一层的值，
     * 两层同值），第二阶段视觉循环定。几何（40 / 90 与等比）不动。 */
    box-shadow:
      var(--shadow-inset-highlight),
      0 0 calc(40px * var(--menu-logo-glow-scale, 1)) hsl(0 0% 0% / 0.35),
      0 0 calc(90px * var(--menu-logo-glow-scale, 1)) hsl(0 0% 0% / 0.35);
  }

  .menu-logo:disabled {
    cursor: default;
  }

  div.menu-logo {
    cursor: default;
  }

  /* 静息心跳/kiai 泛光——`attachBeatSync` 命令式写入 `beat-live`/`idle`/`kiai` 三个类名与
   * `--beat-pulse` 自定义属性（见 `src/shell/beatSync.ts`），风格与 `Toolbar.svelte` 同款。
   * 只在这一层做逐帧动画，`.menu-logo` 按钮本身几何恒定，见文件头注释。 */
  .menu-logo-pulse {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    pointer-events: none;
  }

  @media (prefers-reduced-motion: no-preference) {
    .menu-logo-pulse:global(.idle),
    .menu-logo-pulse:global(.beat-live) {
      /* 官方 logoBeatContainer：先快速下压（60ms，Easing.Out）再用两拍时间 OutQuint 弹回，
       * 净效果是"拍点最紧缩、拍间最舒张"——直接复用 `beatSync.ts` 的 `--beat-pulse` 钟形强度
       * （拍点=1，半拍=0），映射到 `scale(1 - 0.02 * pulse)`，02 号系数近似官方 `ScaleTo(1-0.02*amp,…)`
       * 里的降幅量级。 */
      transform: scale(calc(1 - 0.02 * var(--beat-pulse, 0)));
    }
    /* kiai 拍上的泛光同属我们自己的外发光，按同一个 `--menu-logo-glow-scale` 等比（主菜单逐 px 不变），见上面 `.menu-logo`。 */
    .menu-logo-pulse:global(.kiai) {
      box-shadow: 0 0 calc(24px * var(--menu-logo-glow-scale, 1) * var(--beat-pulse, 0))
        calc(6px * var(--menu-logo-glow-scale, 1) * var(--beat-pulse, 0)) hsl(var(--accent-h, 268) 80% 70% / 0.8);
    }
  }

  .menu-logo-ripple {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 2px solid hsl(0 0% 100% / 0.5);
    mix-blend-mode: plus-lighter;
    pointer-events: none;
    animation: menu-logo-ripple var(--duration-idle-heartbeat, 1000ms) var(--ease-out-quint, ease-out) infinite;
  }
  @keyframes menu-logo-ripple {
    0% {
      transform: scale(1);
      opacity: 0;
    }
    8% {
      opacity: 0.28;
    }
    100% {
      transform: scale(1.05);
      opacity: 0;
    }
  }

  .menu-logo-face {
    position: relative;
    z-index: 1;
    font-family: var(--font-family-base);
    font-weight: var(--font-weight-black, 900);
    /* 修复轮 3（leader 裁定 2026-09-23 item 11）：字号按 `diameter` 等比缩放，不再是与直径无关
     * 的固定 `1.6rem`——固定值在主菜单 200px 的 logo 上（1.6rem/200px=0.128 的比例）看着合适，
     * 但选歌页挂件只有 48px（`SongSelect.svelte` 的 `.ss-logo-facade`），同一个固定字号会把
     * "osu!" 四个字顶到圆外。`--menu-logo-face-size` 由 `.menu-logo-wrap` 按同一个 0.128 比例
     * 算出（外层容器已有的自定义属性，见上面 `<div class="menu-logo-wrap">` 的 `style:` 绑定），
     * 200px 场景下算出来仍是 25.6px（=1.6rem），与此前视觉效果完全一致，只有更小尺寸的挂件
     * 会跟着缩小。 */
    font-size: var(--menu-logo-face-size, 1.6rem);
    color: hsl(0 0% 100% / 0.92);
    letter-spacing: -0.02em;
    user-select: none;
    pointer-events: none;
    text-shadow: 0 2px 6px hsl(var(--accent-h, 268) 70% 20% / 0.6);
  }

  /* 官方 `OsuLogo.OnClick()` 的 flashLayer——一次性，用 `is-firing` 类名重新触发。 */
  .menu-logo-flash {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: white;
    mix-blend-mode: plus-lighter;
    opacity: 0;
    pointer-events: none;
  }
  .menu-logo-flash.is-firing {
    animation: menu-logo-flash var(--duration-logo-flash, 300ms) var(--ease-out-expo, ease-out) both;
  }
  @keyframes menu-logo-flash {
    0% {
      opacity: 0.4;
    }
    100% {
      opacity: 0;
    }
  }

  /* 官方 `OsuLogo.Impact()`——`BorderThickness=10` 逐字，Initial→TopLevel 转场时触发一次。 */
  .menu-logo-impact {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 10px solid white;
    opacity: 0;
    pointer-events: none;
  }
  .menu-logo-impact.is-firing {
    animation: menu-logo-impact var(--duration-logo-impact, 250ms) linear both;
  }
  @keyframes menu-logo-impact {
    0% {
      transform: scale(0.94);
      opacity: 1;
    }
    100% {
      transform: scale(1.12);
      opacity: 0;
    }
  }
</style>
