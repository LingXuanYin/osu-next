<script lang="ts">
  // 05b 号票：主菜单目的地按钮（官方 `osu.Game/Screens/Menu/MainMenuButton.cs` + `ButtonArea.cs`
  // 的结构等价物）——斜切楔形，闲置态宽度收到 0，展开态撑到 `ButtonSystem.BUTTON_WIDTH`。
  // 版式取自 `design/screen-main-menu.html` 的 `.mm-button` 一节（该稿已把官方常量与像素/色值
  // 自绘边界梳理清楚，这里按它落地成真实组件）。本项目只剩两个目的地按钮（设置/开始游玩），
  // 见 05 号票面末尾"按钮只有 2 个"的记录与 `.scratch/rebuild/issues/05b-main-menu-screen.md`。
  import Icon from '../../shell/Icon.svelte'
  interface Props {
    role: 'settings' | 'play'
    label: string
    /** 展开态才可交互；闲置态宽度收到 0、`tabindex=-1`（键盘导航只在展开态的两个按钮之间移动，
     *  见 `MainMenu.svelte` 的 `nextButtonIndex`）。 */
    expanded: boolean
    onActivate: () => void
    /** 用回调而不是 `bind:this` 转发 DOM 节点——父组件需要把两个按钮的引用收进一个数组做方向键
     *  导航，`null` 代表组件即将卸载（清理引用）。 */
    bindEl?: (el: HTMLButtonElement | null) => void
  }
  let { role, label, expanded, onActivate, bindEl }: Props = $props()

  function refAction(node: HTMLButtonElement): { destroy(): void } {
    bindEl?.(node)
    return {
      destroy(): void {
        bindEl?.(null)
      },
    }
  }
</script>

<button
  type="button"
  class="mm-button"
  class:is-expanded={expanded}
  data-role={role}
  data-testid="menu-button-{role}"
  tabindex={expanded ? 0 : -1}
  onclick={onActivate}
  aria-label={label}
  use:refAction
>
  <span class="mm-button-fill" aria-hidden="true"></span>
  <span class="mm-button-label">
    <span class="mm-button-icon" aria-hidden="true">
      {#if role === 'play'}
        <!-- 46f（D2）：开始游玩用原创几何的圆形标志（实心圆加一圈环）。官方这一格是 OsuIcon.Logo（ButtonSystem.cs:178），字形不可抄；本仓的标志也是圆形。环宽 2.5 与 FA 实心图标的笔画同重（视觉循环第一轮定），盘径 3.5 让环与盘之间的空隙与环宽相称（第二轮定）。 -->
        <svg class="mm-play-mark" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
          <circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" stroke-width="2.5" />
          <circle cx="8" cy="8" r="3.5" />
        </svg>
      {:else}
        <Icon name="cog" />
      {/if}
    </span>
    <span class="mm-button-text">{label}</span>
  </span>
</button>

<style>
  /* 官方 `ButtonArea.BUTTON_AREA_HEIGHT`（高）与 `ButtonSystem.BUTTON_WIDTH`（展开宽），逐字。 */
  .mm-button {
    flex: none;
    position: relative;
    isolation: isolate;
    overflow: hidden;
    height: 100px;
    width: 0;
    z-index: 1;
    cursor: pointer;
    border: none;
    padding: 0;
    transition:
      width var(--duration-menu-expand) var(--ease-out-expo),
      margin var(--duration-menu-expand) var(--ease-out-expo);
  }
  /* 05d 号票（DEBTS D97）：离开 Initial 时，按钮的展开变换（宽度与负边距）推迟 `--mm-expand-delay`（150 ms）。
   * 官方 `ButtonSystem.cs:441` 的 `BeginDelayedSequence(150)` 包住 `b.ButtonSystemState = state`，里面
   * `MainMenuButton.animateState()`（`MainMenuButton.cs:328-360`）的 `background.ResizeTo(...)`、`FadeIn` 是变换，
   * 被推迟；`State` / `buttonSystemState` 赋值、`IsPresent`（`:81` 起，`state == Expanded` 即可见）与
   * `HandleNonPositionalInput`（`:296`）是立即生效的属性，不推迟——对应这里的 `tabindex` 与键盘焦点
   * （模板里 `expanded` 一变就生效，`MainMenu.svelte` 的 `handleActivateLogo()` 同一刻把焦点送到「开始游玩」）。
   * 官方 `HandlePositionalInput`（`:297`）要求 `background.Width / initialSize.X >= 0.8`，宽度没动之前本来就点不到；
   * 这里宽度在延迟期里保持 0，同样点不到。
   * 延迟只给展开方向，用两条规则各写各的过渡：基础规则 `.mm-button` 的 `transition` 是收起方向（回 Initial，
   * 官方 `lastState == TopLevel` 时延迟 0），不带延迟；下面 `.is-expanded` 规则重写整条 `transition`、末尾加延迟，是展开方向。
   * CSS 过渡取「变化之后」那一侧的样式：展开时变化之后 = `.is-expanded` 规则（带延迟），收起时变化之后 = 基础规则（无延迟）。
   * 变量在 `MainMenu.svelte` 的 `.menu-stage` 上声明；兜底 0ms 让本组件脱离主菜单使用时不带延迟。
   * 收起不漏延迟的计时读数：`tests/05d-main-menu-expand-delay.spec.ts` 第二条用例（`05d-collapse` annotation）。 */
  .mm-button.is-expanded {
    width: 140px;
    transition:
      width var(--duration-menu-expand) var(--ease-out-expo) var(--mm-expand-delay, 0ms),
      margin var(--duration-menu-expand) var(--ease-out-expo) var(--mm-expand-delay, 0ms);
  }
  /* 官方 `WEDGE_WIDTH=20` 的负向重叠（`Flow.Spacing=(-WEDGE_WIDTH,0)`），让相邻楔形互相咬合。 */
  .mm-button.is-expanded[data-role='settings'] {
    margin-right: -20px;
  }
  .mm-button.is-expanded[data-role='play'] {
    margin-left: -20px;
  }

  .mm-button-fill {
    position: absolute;
    inset: 0;
    z-index: -1;
    transform: skewX(calc(var(--shear-angle) * -1));
    transform-origin: center;
  }
  .mm-button[data-role='play'] .mm-button-fill {
    background: linear-gradient(180deg, hsl(var(--accent-h) 78% 72%), var(--accent) 45%, var(--accent-strong));
    box-shadow: var(--shadow-inset-highlight), 0 8px 24px hsl(var(--accent-h) 70% 50% / 0.28);
  }
  .mm-button[data-role='settings'] .mm-button-fill {
    background: linear-gradient(180deg, var(--surface-5), var(--surface-3) 55%, var(--surface-2));
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-inset-highlight), 0 8px 24px hsl(245 20% 75% / 0.16);
  }
  .mm-button:hover .mm-button-fill {
    filter: brightness(1.12);
  }
  .mm-button:active .mm-button-fill {
    filter: brightness(0.92);
  }

  .mm-button-label {
    position: relative;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3xs);
    white-space: nowrap;
    opacity: 0;
    transition: opacity calc(var(--duration-menu-expand) * 0.6) linear;
    pointer-events: none;
  }
  /* 官方 `MainMenuButton.Update()`（`:303`）：`content.Alpha = clamp((background.Width / initialSize.X - 0.5) / 0.3, 0, 1)`
   * ——文字不透明度跟着宽度走，宽度被推迟，文字也跟着推迟。这里文字不透明度是独立的 CSS 过渡（宽度的近似），
   * 所以在原来的 0.3 × 展开时长之上再加同一个 `--mm-expand-delay`，保持两者的相对关系不变。 */
  .mm-button.is-expanded .mm-button-label {
    opacity: 1;
    transition-delay: calc(var(--mm-expand-delay, 0ms) + var(--duration-menu-expand) * 0.3);
  }

  .mm-button-icon {
    font-size: 1.5rem;
    line-height: 1;
  }
  .mm-play-mark {
    display: block;
    width: 1em;
    height: 1em;
    overflow: visible;
  }
  .mm-button-text {
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-semibold);
    color: var(--surface-1);
  }
  .mm-button[data-role='settings'] .mm-button-text {
    color: var(--text-primary);
  }
</style>
