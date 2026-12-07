<script lang="ts">
  // 「让 Agent 写谱 / 重写谱面」对话框（只在 Cohub App 里出现，由 `agentChartDialog.ts` 挂到 body）。
  // 版式沿用本仓确认框（`src/scores/ConfirmDialog.svelte`：居中卡片、斜切底的按钮、左侧色条），强调色用琥珀（与「Agent 写的谱面」通知同色），
  // 不用品牌紫：这是渠道功能，不该看起来像游戏本体的主操作。
  // 键盘：Esc 取消；在输入框里 Ctrl/⌘+Enter 提交；Tab 在框内循环。
  import { onMount } from 'svelte'
  import Icon from '../shell/Icon.svelte'
  import { showBlockingOverlay } from '../shell/blockingOverlays.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { t } from '../i18n/index.ts'
  import { NetaStrings } from '../i18n/strings/neta.ts'
  import { AGENT_DIFFICULTIES, type AgentDifficulty } from './netaAgent.ts'

  interface Props {
    mode: 'new' | 'rewrite'
    songLabel: string
    initialDifficulty?: AgentDifficulty
    onSubmit: (choice: { difficulty: AgentDifficulty; instruction: string }) => void
    onCancel: () => void
  }

  let { mode, songLabel, initialDifficulty = 'hard', onSubmit, onCancel }: Props = $props()
  // svelte-ignore state_referenced_locally
  let difficulty: AgentDifficulty = $state(initialDifficulty)
  let instruction = $state('')
  let dialogEl: HTMLDivElement | undefined = $state()
  let inputEl: HTMLTextAreaElement | undefined = $state()

  const LABELS: Readonly<Record<AgentDifficulty, string>> = { easy: 'Easy', normal: 'Normal', hard: 'Hard', insane: 'Insane' }

  onMount(() => {
    const release = showBlockingOverlay()
    inputEl?.focus()
    return release
  })

  function submit(): void {
    onSubmit({ difficulty, instruction: instruction.trim() })
  }

  function onKeydown(event: KeyboardEvent): void {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      submit()
    } else if (event.key === 'Tab' && dialogEl) {
      const focusables = Array.from(dialogEl.querySelectorAll<HTMLElement>('button, textarea'))
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
  }
</script>

<div class="acd-overlay" data-testid="agent-chart-dialog" role="presentation" onclick={onCancel}>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="acd-title"
    tabindex="-1"
    bind:this={dialogEl}
    onclick={(e) => e.stopPropagation()}
    onkeydown={onKeydown}
  >
    <div class="mark" aria-hidden="true"><Icon name="asterisk" /></div>
    <h4 id="acd-title">{mode === 'new' ? t(NetaStrings.dialogTitleNew) : t(NetaStrings.dialogTitleRewrite)}</h4>
    <p class="song" data-testid="agent-chart-song">{songLabel}</p>
    <p class="body">{t(NetaStrings.dialogBody)}</p>

    <div class="field">
      <span class="label" id="acd-diff">{t(NetaStrings.dialogDifficulty)}</span>
      <div class="segments" role="radiogroup" aria-labelledby="acd-diff">
        {#each AGENT_DIFFICULTIES as d (d)}
          <button
            type="button"
            class="seg"
            class:is-on={difficulty === d}
            role="radio"
            aria-checked={difficulty === d}
            data-testid={`agent-chart-diff-${d}`}
            onclick={() => (difficulty = d)}
            use:hoverClickSounds={{ set: 'button', tag: `agent-diff-${d}` }}
          >
            <span class="seg-bg" aria-hidden="true"></span>
            <span class="seg-label">{LABELS[d]}</span>
          </button>
        {/each}
      </div>
    </div>

    <label class="field">
      <span class="label">{t(NetaStrings.dialogInstruction)}</span>
      <textarea
        rows="3"
        maxlength="500"
        bind:value={instruction}
        bind:this={inputEl}
        placeholder={mode === 'new' ? t(NetaStrings.dialogInstructionHintNew) : t(NetaStrings.dialogInstructionHintRewrite)}
        data-testid="agent-chart-instruction"
      ></textarea>
    </label>

    <div class="buttons">
      <button type="button" class="dbtn dbtn-go" data-testid="agent-chart-submit" onclick={submit} use:hoverClickSounds={{ set: 'button', tag: 'agent-chart-submit' }}>
        <span class="dbtn-bg" aria-hidden="true"></span>
        <span class="dbtn-label">{mode === 'new' ? t(NetaStrings.dialogSubmit) : t(NetaStrings.dialogSubmitRewrite)}</span>
      </button>
      <button type="button" class="dbtn" data-testid="agent-chart-cancel" onclick={onCancel} use:hoverClickSounds={{ set: 'button', tag: 'agent-chart-cancel' }}>
        <span class="dbtn-bg" aria-hidden="true"></span>
        <span class="dbtn-label">{t(NetaStrings.dialogCancel)}</span>
      </button>
    </div>
  </div>
</div>

<style>
  .acd-overlay {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: acd-fade 200ms var(--ease-out-quint) both;
  }

  .dialog {
    width: min(calc(var(--s1) * 500), calc(100vw - var(--space-xl, 2rem) * 2));
    max-height: calc(100dvh - var(--space-xl, 2rem) * 2);
    overflow-y: auto;
    box-sizing: border-box;
    background: var(--surface-2);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: calc(var(--s1) * 24) calc(var(--s1) * 24) calc(var(--s1) * 26);
    display: grid;
    gap: calc(var(--s1) * 10);
    text-align: center;
    animation: acd-pop 400ms var(--ease-out-quint) both;
  }

  .dialog:focus {
    outline: none;
  }

  .mark {
    justify-self: center;
    width: calc(var(--s1) * 44);
    height: calc(var(--s1) * 44);
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: calc(var(--s1) * 2) solid color-mix(in srgb, var(--warning) 60%, transparent);
    background: color-mix(in srgb, var(--warning) 14%, transparent);
    color: var(--warning);
    font-size: calc(var(--s1) * 18);
  }

  h4 {
    margin: 0;
    font-size: calc(var(--s1) * 22);
    font-weight: var(--font-weight-heading1, 700);
    color: var(--text-primary);
  }

  .song {
    margin: 0;
    font-size: calc(var(--s1) * 16);
    font-style: italic;
    font-weight: var(--font-weight-semibold, 600);
    color: var(--warning);
    overflow-wrap: anywhere;
  }

  .body {
    margin: 0;
    font-size: calc(var(--s1) * 14);
    line-height: var(--line-height-normal, 1.5);
    color: var(--text-secondary);
  }

  .field {
    display: grid;
    gap: calc(var(--s1) * 6);
    text-align: left;
    padding-top: calc(var(--s1) * 6);
  }

  .label {
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-secondary);
  }

  .segments {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: calc(var(--s1) * 6);
  }

  .seg,
  .dbtn {
    position: relative;
    isolation: isolate;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-family-base, inherit);
    font-weight: var(--font-weight-semibold, 600);
    cursor: pointer;
    user-select: none;
  }

  .seg {
    height: calc(var(--s1) * 34);
    font-size: calc(var(--s1) * 14);
    color: var(--text-secondary);
  }

  .seg-bg,
  .dbtn-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    border-radius: calc(var(--s1) * 5);
    background: var(--surface-4);
    transform: var(--shear-skew);
    transition: background-color 200ms var(--ease-out-quint);
  }

  .seg:hover .seg-bg,
  .dbtn:hover .dbtn-bg {
    background: var(--surface-5);
    transition-duration: 400ms;
  }

  .seg.is-on {
    color: var(--surface-1);
  }

  .seg.is-on .seg-bg {
    background: var(--warning);
  }

  textarea {
    box-sizing: border-box;
    width: 100%;
    resize: vertical;
    min-height: calc(var(--s1) * 64);
    padding: calc(var(--s1) * 8) calc(var(--s1) * 10);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    background: var(--surface-1);
    color: var(--text-primary);
    font-family: var(--font-family-base, inherit);
    font-size: calc(var(--s1) * 14);
    line-height: var(--line-height-normal, 1.5);
  }

  textarea::placeholder {
    color: var(--text-tertiary, var(--text-secondary));
    opacity: 0.7;
  }

  textarea:focus-visible {
    outline: 2px solid var(--warning);
    outline-offset: 1px;
  }

  .buttons {
    display: grid;
    gap: calc(var(--s1) * 5);
    padding-top: calc(var(--s1) * 16);
  }

  .dbtn {
    --dbtn-bar: var(--gray-400);
    height: calc(var(--s1) * 46);
    padding: 0 calc(var(--s1) * 24);
    font-size: calc(var(--s1) * 17);
  }

  .dbtn-bg::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(var(--s1) * 5);
    background: var(--dbtn-bar);
  }

  .dbtn-go {
    --dbtn-bar: var(--warning);
  }

  .dbtn-label {
    position: relative;
    display: inline-block;
    transition:
      transform 200ms var(--ease-out-quint),
      letter-spacing 200ms var(--ease-out-quint);
  }

  .dbtn:hover .dbtn-label {
    transform: scale(1.02);
    letter-spacing: calc(var(--s1) * 1.4);
    transition-duration: 400ms;
  }

  .seg:focus:not(:focus-visible),
  .dbtn:focus:not(:focus-visible) {
    outline: none;
  }

  .seg:focus-visible,
  .dbtn:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  @keyframes acd-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes acd-pop {
    from {
      opacity: 0;
      scale: 0.85;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .acd-overlay,
    .dialog {
      animation: none;
    }
  }
</style>
