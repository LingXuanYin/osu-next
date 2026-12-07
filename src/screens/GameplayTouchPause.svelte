<script lang="ts">
  // #192：触屏上的显式暂停钮。手机没有 Esc：官方的「按住以暂停」（`hud/HoldForMenuButton.svelte`）要按住、又小（竖屏 60 单位约 23 px），这里另给一颗点一下就暂停的钮。
  // 官方客户端没有这颗钮（官方手机靠按住右下那颗），是本仓为手机加的入口；按住的那颗照旧在，两者调用同一个暂停请求（`Gameplay.svelte` 的 `requestPause('key')`）。
  //
  // - 只在触屏设备上挂（`Gameplay.svelte` 判 `deviceProfile.input === 'touch'`），桌面不挂。
  // - 位置：视口顶边正中，让开刘海（`--safe-top`）。这一块在 Argon HUD 里是空的：左上是血条与分数，右上是准确率，mania 的连击在 200 单位处（竖屏约 76 px），
  //   各模式的触控区（mania 下半屏的列格、taiko 底部鼓区）都在下面。街机模式整块画布都是点按区，任何位置都会落在上面，所以另一条保证更要紧：
  // - 点它不算一次游玩输入：钮不在 `.stage` 里，判定输入只挂在 `.stage` 子树（`InputCapture`、街机的 `pointerdown`），触摸落在钮上到不了那里；
  //   按下时 `stopPropagation`，也不拿焦点（拿了焦点之后键盘的空格会再点它一次）。
  // - 实况局：点一下就暂停（弹暂停菜单：继续、重试、退出）。暂停冷却里（上次暂停后 1 s 谱面时间内，官方 `PauseCooldownDuration`）请求会被拒，与 Esc 一样。
  // - 观看局（自动游玩、回放）：官方回放不支持暂停菜单（Esc 直接退出）。这里点一下是回放暂停（官方 `TogglePauseReplay`），停住之后钮变成两颗：继续、退出。
  // - 观感：44 × 44 的热区里一块斜切的半透明石墨面，两根竖条，平时压低透明度不抢画面；按下提亮。
  import { t } from '../i18n/index.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'

  interface Props {
    /** `live`：实况局正在玩；`watching`：观看局正在放；`watchPaused`：观看局停住了。 */
    phase: 'live' | 'watching' | 'watchPaused'
    /** 单钮的动作：实况局 = 暂停（弹暂停菜单）；观看局 = 回放暂停（调用方按局的种类接线）。 */
    onPause: () => void
    onResumeWatch: () => void
    onQuitWatch: () => void
  }
  let { phase, onPause, onResumeWatch, onQuitWatch }: Props = $props()

  function guard(e: PointerEvent | MouseEvent): void {
    e.stopPropagation()
    if (e.type === 'mousedown') e.preventDefault()
  }

  function act(e: MouseEvent, run: () => void): void {
    e.stopPropagation()
    run()
  }
</script>

<div class="gtp" data-testid="touch-pause" data-phase={phase}>
  {#if phase === 'watchPaused'}
    <button
      type="button"
      class="gtp-btn"
      tabindex="-1"
      aria-label={t(GameplayStrings.menuContinue)}
      data-testid="touch-pause-resume"
      onpointerdown={guard}
      onmousedown={guard}
      onclick={(e) => act(e, onResumeWatch)}
    >
      <span class="gtp-face" aria-hidden="true"></span>
      <svg class="gtp-glyph" viewBox="0 0 16 16" aria-hidden="true"><path class="gtp-fill" d="M5 3 L13 8 L5 13 Z" /></svg>
    </button>
    <button
      type="button"
      class="gtp-btn"
      tabindex="-1"
      aria-label={t(GameplayStrings.menuQuit)}
      data-testid="touch-pause-quit"
      onpointerdown={guard}
      onmousedown={guard}
      onclick={(e) => act(e, onQuitWatch)}
    >
      <span class="gtp-face" aria-hidden="true"></span>
      <svg class="gtp-glyph" viewBox="0 0 16 16" aria-hidden="true"><path class="gtp-stroke" d="M4 4 L12 12 M12 4 L4 12" /></svg>
    </button>
  {:else}
    <button
      type="button"
      class="gtp-btn"
      tabindex="-1"
      aria-label={t(GameplayStrings.touchPause)}
      data-testid="touch-pause-button"
      onpointerdown={guard}
      onmousedown={guard}
      onclick={(e) => act(e, onPause)}
    >
      <span class="gtp-face" aria-hidden="true"></span>
      <svg class="gtp-glyph" viewBox="0 0 16 16" aria-hidden="true"><path class="gtp-fill" d="M4 3 H7 V13 H4 Z M9 3 H12 V13 H9 Z" /></svg>
    </button>
  {/if}
</div>

<style>
  .gtp {
    position: absolute;
    top: calc(var(--safe-top) + 2px);
    left: 50%;
    z-index: 11;
    display: flex;
    gap: 8px;
    translate: -50% 0;
    pointer-events: none;
  }

  .gtp-btn {
    position: relative;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    cursor: pointer;
    pointer-events: auto;
    touch-action: none;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    opacity: 0.6;
    transition: opacity var(--duration-fast) var(--ease-out-quint);
  }

  .gtp-btn:active {
    opacity: 1;
    transition-duration: 0s;
  }

  .gtp-face {
    position: absolute;
    inset: 8px 6px;
    background: color-mix(in srgb, var(--surface-0) 70%, transparent);
    box-shadow: inset 0 0 0 1px var(--border-default);
    transform: var(--shear-skew);
  }

  .gtp-btn:active .gtp-face {
    background: var(--surface-5);
  }

  .gtp-glyph {
    position: relative;
    width: 16px;
    height: 16px;
  }

  .gtp-fill {
    fill: currentColor;
  }

  .gtp-stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: square;
  }
</style>
