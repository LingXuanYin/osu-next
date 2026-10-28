<script lang="ts">
  // 21b-1 号票：暂停层与失败层共用的游戏内菜单壳（官方 `GameplayMenuOverlay`，pinned-b11b274d）。
  // 只负责画：标题、按钮组、信息文字、遮罩，以及进出各 200 ms 的淡入淡出（缓动 `Easing.In`，即 t²，与 svelte/easing 的 `quadIn`
  // 相同；官方 `DefaultEasingFunction.cs:46-49`）。选中、键盘与返回键在 `Gameplay.svelte` 的 `onGlobalKeydown`，判定在 `gameplayMenu.ts`；
  // 这里不挂任何键盘监听，免得同一个键被两处各处理一次。
  //
  // 按钮外观（16f 范围追加，D239）照官方 `DialogButton`（pinned-b11b274d `osu.Game/Graphics/UserInterface/DialogButton.cs`）：
  // 整行灰底、中间斜切色块、白色粗体字、悬停时两侧渐变光。三个角色色的令牌在 `src/app.css`，取值与官方 hex 写在那边。
  // 对比度的判据与取值见 `src/app.css` 的按钮令牌注释。
  //
  // 焦点（裁定 g）：按钮可以 Tab 聚焦，焦点环用全局 `:focus-visible`（46a 的约定，`app.css`）。选中与焦点只有一个值：
  // 方向键、悬停改了选中，焦点跟过去（`$effect`）；Tab 进入某个按钮，选中改成它（`onfocus`）。
  import { fade } from 'svelte/transition'
  import { quadIn } from 'svelte/easing'
  import type { MenuButtonId, MenuButtonSpec } from './gameplayMenu.ts'

  interface Props {
    rootTestId: string
    infoTestPrefix: 'pause' | 'fail'
    title: string
    buttons: readonly MenuButtonSpec[]
    selectedIndex: number | null
    retryCount: number
    songProgressPercent: number
    accuracyText: string
    onSelect: (index: number) => void
    onActivate: (id: MenuButtonId) => void
  }

  let { rootTestId, infoTestPrefix, title, buttons, selectedIndex, retryCount, songProgressPercent, accuracyText, onSelect, onActivate }: Props =
    $props()

  /** 淡出开始（`onoutrostart`）起为 true：根节点设 inert，淡出的 200 ms 里点不到、聚焦不到，读屏也跳过。再进入（`onintrostart`）时撤掉。 */
  let closing = $state(false)

  /** 各按钮的 DOM 节点，下标与 `buttons` 相同。焦点跟随选中时用。 */
  const buttonEls: (HTMLButtonElement | undefined)[] = []

  $effect(() => {
    if (selectedIndex === null) return
    const el = buttonEls[selectedIndex]
    if (el && document.activeElement !== el) el.focus({ preventScroll: true })
  })
</script>

<div
  class="game-menu"
  data-testid={rootTestId}
  inert={closing}
  onoutrostart={() => (closing = true)}
  onintrostart={() => (closing = false)}
  transition:fade|global={{ duration: 200, easing: quadIn }}
>
  <div class="panel">
    <h2>{title}</h2>
    <div class="buttons">
      {#each buttons as button, index (button.id)}
        <!-- `onmousedown` 取消默认：鼠标点击不抢焦点，焦点只跟选中走。`onclick` 任何点击都触发一次（读屏软件与程序发出的点击也算）。
             键盘不会两次触发，靠的是 `Gameplay.svelte` 窗口级监听吞掉 Enter、Space 的默认行为。 -->
        <button
          bind:this={buttonEls[index]}
          type="button"
          class="menu-button {button.id}"
          class:selected={selectedIndex === index}
          data-testid={button.testid}
          data-selected={selectedIndex === index ? 'true' : 'false'}
          onfocus={() => onSelect(index)}
          onmousedown={(event) => event.preventDefault()}
          onmousemove={() => onSelect(index)}
          onclick={() => onActivate(button.id)}><span class="label">{button.label}</span></button
        >
      {/each}
    </div>
    <div class="info">
      <p>重试次数 <strong data-testid="{infoTestPrefix}-retry-count">{retryCount}</strong></p>
      <p>歌曲进度 <strong data-testid="{infoTestPrefix}-song-progress">{songProgressPercent}%</strong></p>
      <p>准确率 <strong data-testid="{infoTestPrefix}-accuracy">{accuracyText}</strong></p>
    </div>
  </div>
</div>

<style>
  .game-menu {
    position: absolute;
    inset: 0;
    z-index: 20; /* 高于 .hud(5) 与 .stage(1)——露出时必须完全盖住游玩画面的交互层 */
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.75); /* 官方 `background_alpha = 0.75f`（GameplayMenuOverlay.cs:40） */
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: min(24rem, 86vw); /* 列宽是本仓取值：官方的列宽由外层 FillFlowContainer 决定，源码里没有直接数值 */
    min-width: 220px;
    padding: 2rem;
    border-radius: var(--radius-lg, 1.25rem);
    background: var(--surface-2, #1a1a1f);
    box-shadow: var(--shadow-lg, 0 0 20px rgba(0, 0, 0, 0.4));
    text-align: center;
  }

  h2 {
    margin: 0 0 0.5rem;
    color: var(--text-primary, #fff);
    font-family: var(--font-family-base, sans-serif);
  }

  .buttons {
    display: flex;
    flex-direction: column;
    gap: 0; /* 官方 `InternalButtons` 没有 Spacing（GameplayMenuOverlay.cs:117-131），按钮行首尾相接 */
  }

  /* 按钮 = 官方 `DialogButton`：整行灰底，高 70（GameplayMenuOverlay.cs:39 的 `button_height`）。
     颜色由 class 决定（continue / retry / quit）；伪元素用 currentColor 取色，所以颜色只在这里写一次。 */
  .menu-button {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 4.375rem;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: var(--dialog-button-row); /* 整行灰底：`OsuColour.Gray(34)`（DialogButton.cs:191） */
    font: inherit;
    cursor: pointer;
  }

  .menu-button.continue {
    color: var(--dialog-button-continue); /* 继续：`OsuColour.Green`（GameplayMenuOverlay.cs:146） */
  }

  .menu-button.retry {
    color: var(--dialog-button-retry); /* 重试：`OsuColour.YellowDark`（GameplayMenuOverlay.cs:148） */
  }

  .menu-button.quit {
    color: var(--dialog-button-quit); /* 退出：`Color4(170, 27, 39)`（GameplayMenuOverlay.cs:150） */
  }

  /* 两侧渐变光 + 中间实色：官方 glowContainer 是左 12.5%、中 75%、右 12.5% 三块（DialogButton.cs:79-106），
     合成一条渐变。悬停、选中时淡入（DialogButton.cs:285）。 */
  .menu-button::before {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(to right, transparent 0%, currentColor 12.5%, currentColor 87.5%, transparent 100%);
    opacity: 0;
    pointer-events: none;
    transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* 斜切色块：官方 ColourContainer 宽 0.8（idle），悬停 0.9，`Shear = OsuGame.SHEAR = (0.2, 0)`（DialogButton.cs:120-132）。
     `skewX(-11.31deg)` 即 atan(0.2)，顶边朝右倾（"/"）；倾斜方向由 b 段截图核对。
     阴影照官方：黑色 0.2、半径 5、无偏移（DialogButton.cs:124-131）。 */
  .menu-button::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 80%;
    background: currentColor;
    box-shadow: 0 0 5px rgba(0, 0, 0, 0.2);
    transform: translateX(-50%) skewX(-11.31deg);
    pointer-events: none;
    transition: width 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* 悬停与键盘选中是同一个外观。官方 hover_duration = 300，OutQuint；离开用一半时长（DialogButton.cs:28、:283-291）。 */
  .menu-button:hover::before,
  .menu-button.selected::before {
    opacity: 1;
    transition-duration: 300ms;
  }

  .menu-button:hover::after,
  .menu-button.selected::after {
    width: 90%;
    transition-duration: 300ms;
  }

  .menu-button:hover .label,
  .menu-button.selected .label {
    letter-spacing: 1.4px; /* 官方 hoverSpacing = (1.4, 0)（DialogButton.cs:57、:283） */
    transition-duration: 300ms;
  }

  /* 按下：官方 hover_width × 0.98，OutQuad，800 ms（DialogButton.cs:251）。放在悬停规则之后，同特异性下覆盖它。 */
  .menu-button:active::after {
    width: 88.2%;
    transition-duration: 800ms;
  }

  .label {
    position: relative; /* 盖在色块与渐变光之上 */
    z-index: 1;
    color: #fff; /* 白色粗体字（DialogButton.cs:163-169，`Color4.White`） */
    font: 700 1.75rem/1 var(--font-family-base, sans-serif); /* 28 */
    letter-spacing: 0;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1); /* 官方 `ShadowColour = (0, 0, 0, 0.1)` */
    transition: letter-spacing 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .menu-button::before,
    .menu-button::after,
    .label {
      transition: none;
    }
  }

  .info {
    margin-top: 0.5rem;
    color: var(--text-secondary, #aaa);
    font-family: var(--font-family-base, sans-serif);
    font-size: 0.9rem;
  }

  .info p {
    margin: 0.25rem 0;
  }

  .info strong {
    color: var(--text-primary, #fff);
  }
</style>
