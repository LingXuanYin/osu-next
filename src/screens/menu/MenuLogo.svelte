<script lang="ts">
  // 05b 号票：logo 的外观（官方 `osu.Game/Screens/Menu/OsuLogo.cs` 的结构等价物，像素自绘）。
  // 05e 号票：全站只有一个 logo，由 `../sharedLogo/SharedLogo.svelte` 挂在 `App.svelte` 的屏幕舞台上，位置、直径、透明度每帧由它按
  // 交接计划算出再传进来；本组件只负责把这些值画出来，不知道自己在哪一屏。闪光、Impact、ripple 的逐帧值同样由 SharedLogo
  // 写成 CSS 自定义属性（`--logo-flash-alpha`、`--logo-impact-*`、`--logo-ripple-*`），写在球上（`pulseHost()`，46b），本组件的样式读它们。
  //
  // **Playwright 点击稳定性护栏**（`src/shell/Toolbar.svelte` 已经踩过这个坑，见其"视觉验证第 1 轮
  // 发现的真实 bug"注释）：静息心跳是**逐帧刷新的连续动画**，绝不能加在可点击元素自身的
  // `transform` 上——那会让元素的几何包围盒永远在变，Playwright 的可点击性检查要求连续两帧几何
  // 稳定才判定"可点"，于是这个按钮会**永远点不中**。这里心跳动画只加在 `.menu-logo-pulse`
  // （按钮内部一个 `pointer-events:none` 的纯装饰子层），`<button class="menu-logo">` 本身的尺寸
  // 在没有交接时恒定不变（交接中它在动，Playwright 会等它停下来再点）。
  import { attachBeatSync, type BeatSyncHandle, type BeatSyncSource } from '../../shell/beatSync.ts'
  import LogoVisualiser from './LogoVisualiser.svelte'
  import { MAIN_MENU_LOGO_DIAMETER } from './menuLogoLayout.ts'

  interface Props {
    diameter: number
    /** 这一帧 logo 的 alpha，写在球的 `opacity` 上（不写在包裹层上，理由见 `.menu-logo-wrap` 的注释）。 */
    alpha?: number
    /** 频谱环的最终透明度（基准 0.5 与 kiai 脉冲再乘 logo 的 alpha），原样传给 `LogoVisualiser`。 */
    visualiserAlpha: number
    /** 当前持有者没有可用动作时禁用（选歌页没有选中难度）。 */
    disabled?: boolean
    ariaLabel?: string
    /** 能不能用 Tab 聚焦：只悬停的持有者（过渡屏）不能。 */
    tabbable?: boolean
    /** 点击、Enter、空格都走这里（SharedLogo 在里面做点击门，并同步起播点击闪光）。 */
    onPress: () => void
    /** beatSync 节拍来源：没有相关谱面时返回 `null`，本组件退回静息心跳（CLAUDE.md「界面不允许彻底静止」）。 */
    getBeatSyncSource?: () => BeatSyncSource | null
  }
  let { diameter, alpha = 1, visualiserAlpha, disabled = false, ariaLabel = 'osu! logo', tabbable = true, onPress, getBeatSyncSource = () => null }: Props = $props()

  let pulseEl: HTMLElement | null = $state(null)
  let buttonEl: HTMLButtonElement | null = $state(null)

  $effect(() => {
    const el = pulseEl
    if (!el) return
    const handle: BeatSyncHandle = attachBeatSync(el, getBeatSyncSource)
    return () => handle.detach()
  })

  /** 把 DOM 焦点送到球上（主菜单 Esc / 闲置收起后，logo 是唯一恒可交互的焦点落点，理由见 `MainMenu.svelte` 的 `returnFocusToLogo()`）。 */
  export function focus(): void {
    buttonEl?.focus()
  }

  /**
   * 46b：SharedLogo 逐帧写闪光、Impact、ripple 自定义属性（`--logo-*`）的节点——球本身。读它们的三层（ripple、flash、impact）都在球里；
   * 写在外层会继承进频谱环的子树，每次写都让整个环重算样式。
   */
  export function pulseHost(): HTMLElement | null {
    return buttonEl
  }

  /** 球是否正被指针悬停（过渡屏用它判就绪，官方 `PlayerLoader.cs:139` 的 `osuLogo.IsHovered`）。 */
  export function isHovered(): boolean {
    return buttonEl?.matches(':hover') === true
  }

  function handleKeydown(e: KeyboardEvent): void {
    // 点击、Enter、空格都走 `onPress`；Enter/空格自己处理（不等浏览器合成 click）：浮层打开时 `Toolbar.svelte` 的捕获阶段 click
    // 拦截拦不住键盘直达路径，所以 `MainMenu.svelte` 的 `handleActivateLogo()` 自己再判一次 `overlayOpen`。
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onPress()
    }
  }
</script>

<div
  class="menu-logo-wrap"
  style:width="{diameter}px"
  style:height="{diameter}px"
  style:--menu-logo-face-size="{diameter * 0.128}px"
  style:--menu-logo-glow-scale={diameter / MAIN_MENU_LOGO_DIAMETER}
>
  <LogoVisualiser {diameter} alpha={visualiserAlpha} />

  <button
    type="button"
    class="menu-logo"
    bind:this={buttonEl}
    onclick={onPress}
    onkeydown={handleKeydown}
    aria-label={ariaLabel}
    {disabled}
    tabindex={tabbable ? 0 : -1}
    style:opacity={alpha}
    data-testid="menu-logo"
  >
    <span class="menu-logo-ripple" aria-hidden="true"></span>
    <span class="menu-logo-pulse" bind:this={pulseEl} aria-hidden="true"></span>
    <span class="menu-logo-flash" aria-hidden="true"></span>
    <span class="menu-logo-face">osu!</span>
    <span class="menu-logo-impact" aria-hidden="true"></span>
  </button>
</div>

<style>
  /* 包裹层不设 `opacity`、`transform`、`filter`：频谱环靠 `mix-blend-mode: plus-lighter` 对**页面**做加法，包裹层一旦成为层叠上下文
   * 就成了隔离组，环只能在组内相加（`tests/43j-logo-fade-additive.spec.ts`、`05b-r11-blend-additive.spec.ts` 守这条）。
   * 透明度因此分别写在球（`.menu-logo` 的 `opacity`）与频谱环（`LogoVisualiser` 的 `opacity`）自己身上。 */
  .menu-logo-wrap {
    position: relative;
    flex: none;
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
    /* D402：官方的球是一块竖向渐变（`OsuLogo.cs:187-192`：`ColourInfo.GradientVertical(ff66ab, cc5289)`，值写在 osu.Game 的 C# 里，可抄），
     * 明暗烘在渐变里：上亮下暗。此前是 `--accent-h` 的三段紫色径向渐变，被渲染态检测器判为 `ai-color-palette`。
     * 球面的明暗结构保留（上亮下暗），颜色不再跟强调色走（官方也不跟）。 */
    background: linear-gradient(180deg, #ff66ab, #cc5289);
    /* 05b 关票修复轮 item 1b（leader 2026-10-04）：外发光半径按直径等比，不再是绝对 px。
     * 来源：几何是 05 号静态稿 `design/screen-main-menu.html:268-270`（`--mm-logo-d: 200px`，`:96`）定的 `0 0 40px` / `0 0 90px`；
     * 官方没有对应的 box-shadow，logo 的阴影烘在贴图里（`OsuLogo.cs:39-41`：「The osu! logo sprite has a shadow included in its texture」），
     * 贴图阴影随 logo 一起缩放，所以等比才是与官方同构的行为。
     * 比例取主菜单直径算：40/200 = 0.2D、90/200 = 0.45D ⇒ 主菜单（D=200）逐 px 不变；选歌页 D=48 时
     * 变成 9.6px / 21.6px。`--menu-logo-glow-scale = diameter / MAIN_MENU_LOGO_DIAMETER`（模板 `style:` 绑定）。
     * 05f 号票：颜色改成黑色。官方 logo 没有彩色外发光，这两层是贴图阴影的类比，无官方数值；透明度先取 0.35。 */
    box-shadow:
      var(--shadow-inset-highlight),
      0 0 calc(40px * var(--menu-logo-glow-scale, 1)) hsl(0 0% 0% / 0.35),
      0 0 calc(90px * var(--menu-logo-glow-scale, 1)) hsl(0 0% 0% / 0.35);
  }

  .menu-logo:disabled {
    cursor: default;
  }

  /* 静息心跳——`attachBeatSync` 命令式写入 `beat-live`/`idle`/`kiai` 三个类名与
   * `--beat-pulse` 自定义属性（见 `src/shell/beatSync.ts`），风格与 `Toolbar.svelte` 同款。
   * 只在这一层做逐帧动画，`.menu-logo` 按钮本身几何恒定，见文件头注释。 */
  .menu-logo-pulse {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    pointer-events: none;
  }

  .menu-logo-pulse:global(.idle),
  .menu-logo-pulse:global(.beat-live) {
    /* 官方 logoBeatContainer：先快速下压（60ms，Easing.Out）再用两拍时间 OutQuint 弹回，
     * 净效果是"拍点最紧缩、拍间最舒张"——直接复用 `beatSync.ts` 的 `--beat-pulse` 钟形强度
     * （拍点=1，半拍=0），映射到 `scale(1 - 0.02 * pulse)`，02 号系数近似官方 `ScaleTo(1-0.02*amp,…)`
     * 里的降幅量级。 */
    transform: scale(calc(1 - 0.02 * var(--beat-pulse, 0)));
  }
  /* D309：kiai 拍上不再有强调色外发光；kiai 拍的演出是白色加法闪光层（`.menu-logo-flash`）与频谱环透明度脉冲，逐帧值由 SharedLogo 算
   * （官方 `OsuLogo.cs:331-342`）。 */

  /* ripple 只在拍上发（官方 `OsuLogo.cs:325-329`）：alpha 与缩放是 SharedLogo 每帧按 `logoPulse.ts` 写进来的自定义属性，不再是无限循环的 keyframes。 */
  .menu-logo-ripple {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 2px solid hsl(0 0% 100% / 0.5);
    mix-blend-mode: plus-lighter;
    pointer-events: none;
    opacity: var(--logo-ripple-alpha, 0);
    transform: scale(var(--logo-ripple-scale, 1));
  }

  .menu-logo-face {
    position: relative;
    z-index: 1;
    font-family: var(--font-family-base);
    font-weight: var(--font-weight-black, 900);
    /* 修复轮 3（leader 裁定 2026-09-23 item 11）：字号按 `diameter` 等比缩放，不再是与直径无关
     * 的固定 `1.6rem`——200px 场景下算出来仍是 25.6px（=1.6rem）。`--menu-logo-face-size` 由
     * `.menu-logo-wrap` 按同一个 0.128 比例算出（见上面 `<div class="menu-logo-wrap">` 的 `style:` 绑定）。 */
    font-size: var(--menu-logo-face-size, 1.6rem);
    color: hsl(0 0% 100% / 0.92);
    letter-spacing: -0.02em;
    user-select: none;
    pointer-events: none;
    text-shadow: 0 2px 6px hsl(340 60% 22% / 0.55);
  }

  /* 官方 `OsuLogo` 的 flashLayer：白色加法层。点击（同帧置 0.4，再 1500 ms OutExpo）与 kiai 拍（0.2·amp）共用，逐帧 alpha 由 SharedLogo 写进来。 */
  .menu-logo-flash {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: white;
    mix-blend-mode: plus-lighter;
    opacity: var(--logo-flash-alpha, 0);
    pointer-events: none;
  }

  /* 官方 `OsuLogo.Impact()`——`BorderThickness=10` 逐字；透明度 FadeOutFromOne(250, In)、缩放 0.94 → 1.12 由 SharedLogo 按 `logoPulse.ts` 写进来。 */
  .menu-logo-impact {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 10px solid white;
    pointer-events: none;
    opacity: var(--logo-impact-alpha, 0);
    transform: scale(var(--logo-impact-scale, 1));
  }
</style>
