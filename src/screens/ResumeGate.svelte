<script lang="ts">
  // 21 号票：恢复确认门。**四个模式都有**，只是放行方式不同——这一条在本票初版里被写反过，
  // 更正记录如下，因为错的是"依据"而不只是结论：
  //
  // 初版声称「taiko/catch/mania 都没有覆写 DrawableRuleset.CreateResumeOverlay()，恒为 null，
  // RequestResume 直接落到 else continueResume() 分支」，并据此裁定确认门仅 osu! 需要。
  // 去参照树核实后发现**四个 ruleset 全部覆写了它**：
  //   DrawableOsuRuleset   → OsuResumeOverlay      （点中橙色光标才放行）
  //   DrawableTaikoRuleset → DelayedResumeOverlay  （countdown_time = 2000，total_count = 3）
  //   DrawableCatchRuleset → DelayedResumeOverlay  （Scale 0.65，其余同上）
  //   DrawableManiaRuleset → DelayedResumeOverlay
  // 基类的 `=> null` 默认值从来没有被任何 ruleset 用到；`RequestResume` 里
  // `ResumeOverlay != null && UseResumeOverlay`（后者默认 true）对四个模式都成立。
  //
  // ⇒ 让 taiko/catch/mania 点「继续」后零延迟直接回到 playing，既不是官方行为、也不是一种
  //   有意的降级，而是**基于错误依据做出的裁定**。现在改成：osu! 走点击门，其余三个走 2 秒倒计时门。
  //
  // 官方 osu! 版同时接受鼠标点击与 K1/K2 键盘按键（只要光标悬停在橙色光标上）。本组件只做
  // 鼠标/触摸点击——**已知简化**：键盘触发需要"光标是否悬停在这个 DOM 元素上"这个概念，
  // 而判定输入的键盘监听（InputCapture.ts）是模式无关的全局 window keydown，不认识元素悬停，
  // 为这一条去扩大 InputCapture 的职责不值得。
  //
  // 与 PauseMenu.svelte 同一个结构性理由：本组件是 .stage 的**兄弟节点**而非子节点，点击落在
  // 这个元素上不会经过 stageEl 的捕获阶段监听，天然不会被 InputCapture 当成一次判定输入
  // ——不需要官方 OsuResumeOverlayInputBlocker 那种"吃掉下一次按键"的补丁。

  import { onMount } from 'svelte'
  import { t } from '../i18n/index.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { resumeCountdownPitch } from './resumeGateSounds.ts'

  /** 官方 DelayedResumeOverlay 的 countdown_time。 */
  const COUNTDOWN_MS = 2000
  /** 官方 DelayedResumeOverlay 的 total_count（3-2-1）。 */
  const COUNTDOWN_STEPS = 3

  interface Props {
    /** 光标最后已知位置（暂停前一次 pointermove/pointerdown 记录的画布像素坐标）。仅点击门用。 */
    x: number
    y: number
    /** `'click'` = osu! 的 OsuResumeOverlay；`'countdown'` = 其余三模式的 DelayedResumeOverlay。 */
    kind: 'click' | 'countdown'
    onResumeConfirmed: () => void
  }
  let { x, y, kind, onResumeConfirmed }: Props = $props()

  // 倒计时门：显示 3-2-1，走完自动放行。用真实时钟而不是谱面时钟——官方
  // DelayedResumeOverlay 也是挂在 Drawable 的 Update 上、按墙钟推进的（暂停期间谱面时钟是停的，
  // 用谱面时钟会让倒计时永远走不完）。
  let remaining = $state(COUNTDOWN_STEPS)
  // 提示音（44 段 D，C12；官方 `DelayedResumeOverlay.cs:184-190`）：倒数每变一档响一声，出现时的 3 算第一档，数到 0 那一声音高 0.5；只有倒数门响，点击门不响。
  function playCountdownTick(count: number): void {
    uiSounds.play({ sample: 'resumeCountdown', pitch: resumeCountdownPitch(count), tag: `resume-countdown:${count}` })
  }
  onMount(() => {
    if (kind !== 'countdown') return
    playCountdownTick(remaining)
    const stepMs = COUNTDOWN_MS / COUNTDOWN_STEPS
    const timer = setInterval(() => {
      remaining -= 1
      playCountdownTick(Math.max(0, remaining))
      if (remaining <= 0) {
        clearInterval(timer)
        onResumeConfirmed()
      }
    }, stepMs)
    return () => clearInterval(timer)
  })
</script>

<div class="resume-gate" data-testid="resume-gate">
  {#if kind === 'click'}
    <p class="message">{t(GameplayStrings.resumeMessage)}</p>
    <button
      type="button"
      class="resume-cursor"
      data-testid="resume-cursor"
      style:left={`${x}px`}
      style:top={`${y}px`}
      onclick={onResumeConfirmed}
      aria-label={t(GameplayStrings.resumeCursorLabel)}
    ></button>
  {:else}
    <p class="message" data-testid="resume-countdown">{remaining}</p>
  {/if}
</div>

<style>
  .resume-gate {
    position: absolute;
    inset: 0;
    z-index: 20; /* 与 PauseMenu 同一档——恢复确认门期间同样必须盖住游玩画面的交互层 */
  }

  .message {
    position: absolute;
    top: 12%;
    left: 50%;
    transform: translateX(-50%);
    margin: 0;
    color: var(--warning, #f0a02e);
    font-family: var(--font-family-base, sans-serif);
    font-size: 1.1rem;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.6);
  }

  .resume-cursor {
    position: absolute;
    width: 28px;
    height: 28px;
    margin: -14px 0 0 -14px; /* 让 left/top 定位到光标中心而不是左上角 */
    border-radius: var(--radius-pill, 999px);
    border: 3px solid var(--warning, #f0a02e);
    background: transparent;
    padding: 0;
    cursor: pointer;
  }

  .resume-cursor:hover {
    background: var(--warning, #f0a02e);
  }
</style>
