<script lang="ts">
  // 27-2：回放失败指示器的视觉（官方 `osu.Game/Screens/Play/ReplayFailIndicator.cs` 的 `Display()` 内容部分）。
  //
  // - 两段文字：标题与「前往结算」按钮。英文原文照官方 `ReplayFailIndicatorStrings`（MIT），zh / ja / ko 自译。
  // - `alpha`、`scale` 由 `failIndicatorStateAt()` 每帧按游戏时钟读数给出（淡入 200 ms、缩放 1000 ms，都是游戏时间，
  //   与官方绝对 transform 的时长一致，`ReplayFailIndicator.cs:135-136`）。
  // - 「前往结算」的悬停动画走 CSS，即墙钟，不跟游戏时钟（官方 `ReplayFailIndicator.cs:112-118` 为此给按钮挂 `ApplyGameWideClock`）。
  // - 与暂停菜单一样是 `.stage` 的兄弟节点，点击不会穿进游玩的输入捕获。

  import { t } from '../i18n/index.ts'
  import { ReplayStrings } from '../i18n/strings/replay.ts'
  // 44 段 D（C14 普查补行）：「前往结算」是官方 `RoundedButton`（`ReplayFailIndicator.cs:101-107`）← `OsuButton`，`Button` 样本集，悬停加点击。
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'

  interface Props {
    /** 整体不透明度（`failIndicatorStateAt().textAlpha`）。 */
    alpha: number
    /** 整体缩放（`failIndicatorStateAt().scale`，1 → 1.1）。 */
    scale: number
    onGoToResults: () => void
  }
  let { alpha, scale, onGoToResults }: Props = $props()
</script>

<div class="replay-fail" data-testid="replay-fail-indicator" style:opacity={alpha}>
  <div class="panel" style:transform={`scale(${scale})`}>
    <h2 data-testid="replay-fail-title">{t(ReplayStrings.failTitle)}</h2>
    <button
      type="button"
      data-testid="replay-fail-goto-results"
      use:hoverClickSounds={{ set: 'button', tag: 'replay-fail-goto-results' }}
      onclick={onGoToResults}>{t(ReplayStrings.failGoToResults)}</button
    >
  </div>
</div>

<style>
  /* 50a：尺寸单位。官方回放失败指示器在屏幕层里随缩放链等比（`ReplayFailIndicator.cs:70-100`：圆角 20、内边距 20、间距 15、按钮宽 150），一个官方单位 = `--hud-u` 个屏幕像素，
     同 HUD 与回放浮层（`Gameplay.svelte` 的 `.watch-overlay`）；这一层不在回放浮层里，自己做容器、自己定义。下面的长度是 `calc(var(--hud-u) * 单位数)`，1 px 的描边不乘。 */
  .replay-fail {
    position: absolute;
    inset: 0;
    container-type: size;
    --hud-u: min(calc(100cqw / 1024), calc(100cqh / 768));
    z-index: 15; /* 低于暂停菜单（20），高于游玩画面与 HUD：回放失败时画面上方仍可看到谱面在走 */
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none; /* 只有面板本身接收点击，背后的回放画面不被挡住 */
  }

  .panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--hud-u) * 15);
    min-width: calc(var(--hud-u) * 220);
    padding: calc(var(--hud-u) * 24) calc(var(--hud-u) * 32);
    border-radius: calc(var(--hud-u) * 20);
    background: var(--surface-2);
    box-shadow: var(--shadow-lg);
    pointer-events: auto;
  }

  h2 {
    margin: 0;
    color: var(--text-primary);
    font-family: var(--font-family-base, sans-serif);
    font-size: calc(var(--hud-u) * 20);
  }

  button {
    padding: calc(var(--hud-u) * 10) calc(var(--hud-u) * 22);
    border-radius: calc(var(--hud-u) * 10);
    border: 1px solid var(--surface-4);
    background: var(--surface-3);
    color: var(--text-primary);
    font-family: var(--font-family-base, sans-serif);
    font-size: calc(var(--hud-u) * 16);
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  button:hover {
    background: var(--surface-4);
  }
</style>
