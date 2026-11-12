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
  .replay-fail {
    position: absolute;
    inset: 0;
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
    gap: 0.9rem;
    min-width: 220px;
    padding: 1.5rem 2rem;
    border-radius: var(--radius-lg, 1.25rem);
    background: var(--surface-2, #1a1a1f);
    box-shadow: var(--shadow-lg, 0 0 20px rgba(0, 0, 0, 0.4));
    pointer-events: auto;
  }

  h2 {
    margin: 0;
    color: var(--text-primary, #fff);
    font-family: var(--font-family-base, sans-serif);
    font-size: 1.25rem;
  }

  button {
    padding: 0.6rem 1.4rem;
    border-radius: var(--radius-md, 0.625rem);
    border: 1px solid var(--surface-4, #444);
    background: var(--surface-3, #2a2a30);
    color: var(--text-primary, #fff);
    font-family: var(--font-family-base, sans-serif);
    font-size: 1rem;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  button:hover {
    background: var(--surface-4, #3a3a42);
  }
</style>
