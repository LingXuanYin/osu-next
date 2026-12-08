<!-- 顶栏右组、通知按钮左边的 Agent 写谱进度块与它的进度面板（只在 Cohub App 里、有任务时出现）。
     进度块：桌面是带文字的琥珀斜切块（阶段 + 已用时 + 并行数），竖屏手机收成星标 + 角标；
     面板：每个任务一行，六段阶段条、已用时、打开对话 / 在选歌页打开 / 清除。版式与浮层位置照点唱机浮层。 -->
<script lang="ts">
  import { onDestroy } from 'svelte'
  import { t } from '../i18n/index.ts'
  import { NetaStrings } from '../i18n/strings/neta.ts'
  import { phoneLayout } from '../shell/phoneLayout.ts'
  import { AGENT_STAGES, formatElapsed, headlineJob, type AgentJob, type AgentStage } from './agentJobs.ts'
  import type { AgentJobsController } from './agentJobsToolbar.ts'

  let { controller }: { controller: AgentJobsController } = $props()
  // 控制器在挂载时给一次、之后不换（`agentJobsToolbar.ts` 的 `mount`），取一次它的 store 就够了。
  // svelte-ignore state_referenced_locally
  const jobs = controller.jobs
  // svelte-ignore state_referenced_locally
  const panel = controller.panel

  let now = $state(Date.now())
  const timer = setInterval(() => (now = Date.now()), 1000)
  onDestroy(() => clearInterval(timer))

  let root = $state<HTMLDivElement | null>(null)
  let pointerInside = false
  let peekSince = 0

  const STAGE_LABEL: Record<AgentStage, () => string> = {
    upload: () => t(NetaStrings.stageUpload),
    analyse: () => t(NetaStrings.stageAnalyse),
    chart: () => t(NetaStrings.stageChart),
    check: () => t(NetaStrings.stageCheck),
    pack: () => t(NetaStrings.stagePack),
    import: () => t(NetaStrings.stageImport),
  }
  const STEP_LABEL: Record<AgentStage, () => string> = {
    upload: () => t(NetaStrings.stepUpload),
    analyse: () => t(NetaStrings.stepAnalyse),
    chart: () => t(NetaStrings.stepChart),
    check: () => t(NetaStrings.stepCheck),
    pack: () => t(NetaStrings.stepPack),
    import: () => t(NetaStrings.stepImport),
  }

  const head = $derived(headlineJob($jobs))
  const compact = $derived($phoneLayout === 'portrait')
  const elapsedOf = (job: AgentJob): string => formatElapsed((job.finishedAt ?? now) - job.startedAt)
  const chipText = $derived(
    head === null ? '' : head.job.status === 'running' ? STAGE_LABEL[head.job.stage]() : head.job.status === 'done' ? t(NetaStrings.jobsReady) : t(NetaStrings.jobsFailed),
  )

  // 自动展开（peek）6 秒后，指针不在上面就收起。
  $effect(() => {
    if ($panel === 'peek') peekSince = Date.now()
  })
  $effect(() => {
    if ($panel === 'peek' && !pointerInside && now - peekSince > 6000) close()
  })

  function close(): void {
    if ($panel === 'closed') return
    panel.set('closed')
    controller.markSeen()
  }

  function toggle(): void {
    if ($panel === 'open') close()
    else panel.set('open')
  }

  function onWindowPointerDown(e: PointerEvent): void {
    if ($panel === 'closed' || root === null) return
    if (e.target instanceof Node && root.contains(e.target)) return
    close()
  }

  function onWindowKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && $panel !== 'closed') {
      e.stopPropagation()
      close()
    }
  }

  function stepState(job: AgentJob, stage: AgentStage): 'done' | 'current' | 'failed' | 'todo' {
    if (job.status === 'done') return 'done'
    const i = AGENT_STAGES.indexOf(stage)
    const at = AGENT_STAGES.indexOf(job.stage)
    if (i < at) return 'done'
    if (i > at) return 'todo'
    return job.status === 'failed' ? 'failed' : 'current'
  }

  function openInSongSelect(job: AgentJob): void {
    controller.openInSongSelect(job)
    close()
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeyDown} />

{#if head !== null || ($panel !== 'closed' && $jobs.length > 0)}
  <div
    class="aj"
    bind:this={root}
    onpointerenter={() => {
      pointerInside = true
      if ($panel === 'peek') panel.set('open')
    }}
    onpointerleave={() => (pointerInside = false)}
    role="presentation"
  >
    <button
      type="button"
      class="aj-chip"
      class:is-running={head?.job.status === 'running'}
      class:is-ready={head?.job.status === 'done'}
      class:is-failed={head?.job.status === 'failed'}
      class:is-compact={compact}
      aria-expanded={$panel !== 'closed'}
      aria-label={head === null ? t(NetaStrings.jobsToolbarLabel) : `${t(NetaStrings.jobsToolbarLabel)}: ${chipText}`}
      onclick={toggle}
      data-testid="neta-agent-jobs"
    >
      <span class="aj-chip-bg" aria-hidden="true"></span>
      <span class="aj-star" aria-hidden="true">✱</span>
      {#if !compact && head !== null}
        <span class="aj-chip-text">{chipText}</span>
        {#if head.job.status === 'running'}<span class="aj-chip-time">{elapsedOf(head.job)}</span>{/if}
        {#if head.running > 1}<span class="aj-chip-count">· {head.running}</span>{/if}
      {/if}
      {#if compact && head !== null && (head.running > 1 || head.job.status !== 'running')}
        <span class="aj-badge" class:is-failed={head.job.status === 'failed'}>{head.running > 1 ? head.running : '!'}</span>
      {/if}
    </button>

    {#if $panel !== 'closed'}
      <div class="aj-panel" role="dialog" aria-label={t(NetaStrings.jobsTitle)} data-testid="neta-agent-jobs-panel">
        <header class="aj-head">
          <span class="aj-head-star" aria-hidden="true">✱</span>
          <span class="aj-head-title">{t(NetaStrings.jobsTitle)}</span>
          <span class="aj-head-hint">{t(NetaStrings.jobsTypical)}</span>
        </header>
        <ul class="aj-list">
          {#each $jobs as job (job.id)}
            <li class="aj-job" class:is-running={job.status === 'running'} class:is-done={job.status === 'done'} class:is-failed={job.status === 'failed'}>
              <div class="aj-job-line">
                <span class="aj-song" title={job.songLabel}>{job.songLabel}</span>
                {#if job.difficulty}<span class="aj-diff">{job.difficulty}</span>{/if}
                {#if job.status === 'done'}<span class="aj-status is-done">{t(NetaStrings.jobsReady)}</span>{:else if job.status === 'failed'}<span class="aj-status is-failed"
                    >{t(NetaStrings.jobsFailed)}</span
                  >{/if}
                <span class="aj-time">{elapsedOf(job)}</span>
              </div>
              <ol class="aj-steps" aria-label={job.status === 'running' ? STAGE_LABEL[job.stage]() : job.status === 'done' ? t(NetaStrings.jobsReady) : t(NetaStrings.jobsFailed)}>
                {#each AGENT_STAGES as stage (stage)}
                  <li class="aj-step is-{stepState(job, stage)}">
                    <span class="aj-step-bar" aria-hidden="true"></span>
                    <span class="aj-step-label">{STEP_LABEL[stage]()}</span>
                  </li>
                {/each}
              </ol>
              {#if job.status === 'running' && !job.canOpenChat}
                <p class="aj-note">{t(NetaStrings.jobsBackground)}</p>
              {/if}
              <div class="aj-actions">
                {#if job.status === 'done' && job.setId !== null}
                  <button type="button" class="aj-btn is-primary" onclick={() => openInSongSelect(job)}>
                    <span class="aj-btn-bg" aria-hidden="true"></span>{t(NetaStrings.jobsOpenSongSelect)}
                  </button>
                {/if}
                {#if job.canOpenChat}
                  <button type="button" class="aj-btn" onclick={() => controller.openChat(job)}>
                    <span class="aj-btn-bg" aria-hidden="true"></span>{job.status === 'failed' ? t(NetaStrings.jobsShowReason) : t(NetaStrings.jobsOpenChat)}
                  </button>
                {/if}
                {#if job.status !== 'running'}
                  <button type="button" class="aj-btn is-quiet" onclick={() => controller.remove(job)}>
                    <span class="aj-btn-bg" aria-hidden="true"></span>{t(NetaStrings.jobsClear)}
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
{/if}

<style>
  .aj {
    display: flex;
    align-items: center;
    height: 100%;
  }

  /* 进度块：斜切琥珀块，高度比顶栏矮一截、竖直居中。 */
  .aj-chip {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 6);
    height: calc(var(--s1) * 28);
    margin: 0 calc(var(--s1) * 8);
    padding: 0 calc(var(--s1) * 14);
    border: none;
    background: transparent;
    color: var(--warning);
    font-family: var(--font-family-base, inherit);
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold, 600);
    white-space: nowrap;
    cursor: pointer;
    user-select: none;
  }

  .aj-chip.is-compact {
    height: calc(var(--s1) * 32);
    min-width: 44px;
    justify-content: center;
    padding: 0 calc(var(--s1) * 10);
    margin: 0 calc(var(--s1) * 4);
  }

  .aj-chip.is-compact .aj-star {
    font-size: calc(var(--s1) * 19);
  }

  .aj-chip-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: calc(var(--s1) * 5);
    border: 1px solid color-mix(in srgb, var(--warning) 55%, transparent);
    background: color-mix(in srgb, var(--warning) 16%, var(--surface-2));
    transform: var(--shear-skew);
    transition: background-color 200ms var(--ease-out-quint);
  }

  .aj-chip:hover .aj-chip-bg {
    background: color-mix(in srgb, var(--warning) 26%, var(--surface-2));
  }

  .aj-chip:focus-visible {
    outline: none;
  }

  .aj-chip:focus-visible .aj-chip-bg {
    outline: 2px solid var(--warning);
    outline-offset: 2px;
  }

  /* 跑着：底下一道琥珀光从左扫到右，提示「在动」。 */
  .aj-chip.is-running .aj-chip-bg {
    background-image: linear-gradient(100deg, transparent 30%, color-mix(in srgb, var(--warning) 22%, transparent) 50%, transparent 70%);
    background-size: 250% 100%;
    animation: aj-sweep 2.4s linear infinite;
  }

  .aj-chip.is-running .aj-star {
    animation: aj-spin 4s linear infinite;
  }

  /* 写好了：实心琥珀，深色字，等玩家来看。 */
  .aj-chip.is-ready {
    color: var(--gray-950, #111);
  }

  .aj-chip.is-ready .aj-chip-bg {
    background: var(--warning);
    border-color: var(--warning);
    box-shadow: 0 0 calc(var(--s1) * 12) color-mix(in srgb, var(--warning) 55%, transparent);
  }

  .aj-chip.is-failed {
    color: var(--danger);
  }

  .aj-chip.is-failed .aj-chip-bg {
    border-color: color-mix(in srgb, var(--danger) 55%, transparent);
    background: color-mix(in srgb, var(--danger) 14%, var(--surface-2));
  }

  .aj-star {
    display: inline-block;
    font-size: calc(var(--s1) * 15);
    line-height: 1;
  }

  .aj-chip-time,
  .aj-time {
    font-variant-numeric: tabular-nums;
  }

  .aj-chip-time {
    color: var(--text-primary);
    opacity: 0.85;
  }

  .aj-chip-count {
    opacity: 0.85;
  }

  .aj-badge {
    position: absolute;
    top: calc(var(--s1) * -4);
    right: calc(var(--s1) * -2);
    min-width: calc(var(--s1) * 16);
    height: calc(var(--s1) * 16);
    padding: 0 calc(var(--s1) * 4);
    box-sizing: border-box;
    border-radius: var(--radius-pill);
    background: var(--warning);
    color: var(--gray-950, #111);
    font-size: calc(var(--s1) * 10);
    line-height: calc(var(--s1) * 16);
    text-align: center;
  }

  .aj-badge.is-failed {
    background: var(--danger);
    color: var(--gray-50);
  }

  /* 面板：位置与层级照点唱机浮层。 */
  .aj-panel {
    position: fixed;
    top: calc(var(--toolbar-height) + var(--s1) * 10);
    right: calc(var(--s1) * 10);
    z-index: 55;
    width: min(calc(var(--s1) * 380), calc(100vw - var(--s1) * 20));
    max-height: calc(100dvh - var(--toolbar-height) - var(--s1) * 30);
    overflow-x: hidden;
    overflow-y: auto;
    box-sizing: border-box;
    padding: calc(var(--s1) * 14) calc(var(--s1) * 16) calc(var(--s1) * 16);
    border-radius: calc(var(--s1) * 5);
    border-top: calc(var(--s1) * 3) solid var(--warning);
    background: var(--surface-3);
    box-shadow: var(--shadow-lg);
    animation: aj-pop 300ms var(--ease-out-quint) both;
  }

  .aj-head {
    display: flex;
    align-items: baseline;
    gap: calc(var(--s1) * 8);
    margin-bottom: calc(var(--s1) * 10);
  }

  .aj-head-star {
    color: var(--warning);
  }

  .aj-head-title {
    font-size: calc(var(--s1) * 15);
    font-weight: var(--font-weight-heading1, 700);
    color: var(--text-primary);
  }

  .aj-head-hint {
    margin-left: auto;
    font-size: calc(var(--s1) * 12);
    color: var(--text-secondary);
  }

  .aj-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: calc(var(--s1) * 14);
  }

  .aj-job {
    min-width: 0;
  }

  .aj-job + .aj-job {
    padding-top: calc(var(--s1) * 14);
    border-top: 1px solid var(--border-default);
  }

  .aj-job-line {
    display: flex;
    align-items: baseline;
    gap: calc(var(--s1) * 8);
    min-width: 0;
  }

  .aj-song {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: calc(var(--s1) * 14);
    font-style: italic;
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-primary);
  }

  .aj-diff {
    font-size: calc(var(--s1) * 12);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--warning);
    text-transform: capitalize;
  }

  .aj-status {
    font-size: calc(var(--s1) * 12);
    font-weight: var(--font-weight-semibold, 600);
    white-space: nowrap;
  }

  .aj-status.is-done {
    color: var(--warning);
  }

  .aj-status.is-failed {
    color: var(--danger);
  }

  .aj-time {
    font-size: calc(var(--s1) * 12);
    color: var(--text-secondary);
  }

  .aj-steps {
    list-style: none;
    margin: calc(var(--s1) * 8) 0 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: calc(var(--s1) * 4);
  }

  .aj-step {
    display: grid;
    gap: calc(var(--s1) * 4);
    justify-items: center;
  }

  .aj-step-bar {
    width: 100%;
    height: calc(var(--s1) * 6);
    border-radius: calc(var(--s1) * 2);
    background: var(--surface-5);
    transform: var(--shear-skew);
  }

  .aj-step.is-done .aj-step-bar {
    background: var(--warning);
  }

  .aj-step.is-current .aj-step-bar {
    background: linear-gradient(90deg, var(--warning), color-mix(in srgb, var(--warning) 25%, var(--surface-5)), var(--warning));
    background-size: 200% 100%;
    animation: aj-sweep 1.6s linear infinite;
  }

  .aj-step.is-failed .aj-step-bar {
    background: var(--danger);
  }

  .aj-step-label {
    font-size: calc(var(--s1) * 11);
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .aj-step.is-current .aj-step-label {
    color: var(--warning);
    font-weight: var(--font-weight-semibold, 600);
  }

  .aj-step.is-failed .aj-step-label {
    color: var(--danger);
  }

  .aj-note {
    margin: calc(var(--s1) * 8) 0 0;
    font-size: calc(var(--s1) * 12);
    color: var(--text-secondary);
  }

  .aj-actions {
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--s1) * 8);
    margin-top: calc(var(--s1) * 10);
  }

  .aj-actions:empty {
    display: none;
  }

  .aj-btn {
    position: relative;
    isolation: isolate;
    height: calc(var(--s1) * 30);
    padding: 0 calc(var(--s1) * 14);
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-family-base, inherit);
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold, 600);
    cursor: pointer;
  }

  .aj-btn-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: calc(var(--s1) * 5);
    background: var(--surface-4);
    transform: var(--shear-skew);
    transition: background-color 200ms var(--ease-out-quint);
  }

  .aj-btn:hover .aj-btn-bg {
    background: var(--surface-5);
  }

  .aj-btn.is-primary {
    color: var(--gray-950, #111);
  }

  .aj-btn.is-primary .aj-btn-bg {
    background: var(--warning);
  }

  .aj-btn.is-primary:hover .aj-btn-bg {
    background: color-mix(in srgb, var(--warning) 85%, white);
  }

  .aj-btn.is-quiet {
    color: var(--text-secondary);
  }

  .aj-btn:focus-visible {
    outline: none;
  }

  .aj-btn:focus-visible .aj-btn-bg {
    outline: 2px solid var(--warning);
    outline-offset: 2px;
  }

  @keyframes aj-sweep {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -100% 0;
    }
  }

  @keyframes aj-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes aj-pop {
    from {
      opacity: 0;
      transform: translateY(calc(var(--s1) * -6));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .aj-chip.is-running .aj-chip-bg,
    .aj-chip.is-running .aj-star,
    .aj-step.is-current .aj-step-bar,
    .aj-panel {
      animation: none;
    }
  }
</style>
