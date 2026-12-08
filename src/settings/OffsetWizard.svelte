<script lang="ts">
  // 09b：偏移向导（独立的整屏，从设置 → 音频 → 偏移调整进入）。官方没有这个向导（`LatencyCertifierScreen` 是帧率 A/B 测试，与音频偏移无关；
  // 只有一个没接上的字符串 `AudioSettingsStrings.OffsetWizard`，`AudioSettingsStrings.cs:90`）。本屏按 spec 故事 341、369、520 做：
  // 跟着节拍器敲击，得到一个建议偏移；**确认键才写进设置**（故事 371 的精神：绝不自动生效）。数字与规则见 `offset/offsetWizard.ts`（120 BPM、预热 4 拍、采 16 次）。
  //
  // 测的是判定读的那条时钟：节拍轨（`offsetWizardTrack.ts`，Muted 节拍器的合成点击）经一个 `AudioClock` 播放，时钟按当前全局偏移配好；
  // 敲击时刻用 `correctedTrackTimeMs`（与游玩判定同一个函数）读，所以误差里已含当前偏移，结果 o′ = o − 中位数（与建议值同一个式子）。
  // 挂载时点唱机让位（非用户暂停），关闭时恢复。

  import { onMount } from 'svelte'
  import { AudioClock } from '../engine/AudioClock.ts'
  import { correctedTrackTimeMs } from '../engine/InputCapture.ts'
  import { audioManager } from '../audio/AudioManager.ts'
  import { jukebox } from '../shell/jukebox.ts'
  import { previews } from '../mirror/appMirror.ts'
  import FixedWidthText from '../shell/FixedWidthText.svelte'
  import { DEFAULT_NEVER_FIXED_WIDTH } from '../shell/fixedWidth.ts'
  import { t } from '../i18n/index.ts'
  import { CommonStrings } from '../i18n/strings/common.ts'
  import { OffsetStrings as O } from '../i18n/strings/offset.ts'
  import { getSetting, setSetting } from './store.ts'
  import { SETTINGS_SCHEMA } from './schema.ts'
  import { settleOffsetMs, toClockUserOffsetMs } from './offset/offsetMath.ts'
  import { offsetValueLabel } from './offset/offsetControlView.ts'
  import { buildWizardBeatTrack, type WizardBeatTrack } from './offset/offsetWizardTrack.ts'
  import { WIZARD_BEAT_PERIOD_MS, WIZARD_MIN_VALID_TAPS, WIZARD_TARGET_TAPS, WIZARD_WARMUP_BEATS } from './offset/offsetWizard.ts'
  import { wizardRunState, type WizardRunState } from './offset/offsetWizardRun.ts'
  import { deviceProfile } from '../platform/deviceProfile.ts'

  /** 带 `ms` 的数值：数字定宽，单位保持自然宽（`m` 的前进宽是 `0` 的 1.64 倍，塞进数字格会和 `s` 叠在一起）。 */
  const OFFSET_VALUE_PLAIN: readonly string[] = [...DEFAULT_NEVER_FIXED_WIDTH, 'm', 's']

  interface Props {
    /** 关闭向导（确认写入之后、取消、返回都走这里）；调用方负责回到设置抽屉。 */
    onClose: () => void
  }
  let { onClose }: Props = $props()

  type Phase = 'intro' | 'starting' | 'running' | 'result' | 'failed'
  let phase = $state<Phase>('intro')
  /** 这一次测量开始时的全局偏移（官方符号）：时钟按它配，结果以它为基准。 */
  let startOffsetMs = $state(settleOffsetMs(getSetting(SETTINGS_SCHEMA.audioOffsetMs)))
  let tapTimesMs = $state<number[]>([])
  let readingMs = $state(0)
  let run = $state<WizardRunState>({ phase: 'running', validTapCount: 0, lastTap: null })
  /** 0..1：刚过一拍时为 1，随后在半拍内衰减到 0（画面上的节拍脉冲）。 */
  let pulse = $state(0)

  let track: WizardBeatTrack | null = null
  let clock: AudioClock | null = null
  let rafHandle = 0
  let jukeboxWasPlaying = false

  onMount(() => {
    // #73：谱面列表的试听还占着音频时，点唱机是被它让位的，快照里既不在播也没有即将开播——向导读快照之前先把试听停掉（放回会让点唱机接着播，快照随即是「即将开播」），
    // 再走下面原有的暂停与恢复；否则试听结束时的放回绕过主菜单 `attemptAutoplay` 的向导闸，音乐压在节拍器上。
    previews.stop()
    const snapshot = jukebox.getSnapshot()
    jukeboxWasPlaying = snapshot.playing || snapshot.startPending
    if (jukeboxWasPlaying) jukebox.pause()
    // 测试专用只读钩子：向导此刻的状态（阶段、已计入次数、时钟读数与时钟的用户偏移、拍表、敲击读数、开始时的偏移、给出的结果）。没有写入口；
    // 敲击要走真实的键盘或指针事件。
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owOffsetWizard?: () => unknown }).__owOffsetWizard = () => ({
        phase,
        startOffsetMs,
        validTapCount: run.validTapCount,
        readingMs: clock ? clock.getCurrentTimeMs() : null,
        clockUserOffsetMs: clock ? clock.userOffsetMs : null,
        beatTimesMs: track?.beatTimesMs ?? null,
        tapTimesMs: [...tapTimesMs],
        result: run.phase === 'done' ? { suggestedOffsetMs: run.suggestedOffsetMs, medianErrorMs: run.medianErrorMs, errorsMs: [...run.errorsMs] } : null,
      })
    }
    window.addEventListener('keydown', onKeydown, true)
    return () => {
      window.removeEventListener('keydown', onKeydown, true)
      cancelAnimationFrame(rafHandle)
      stopClock()
      if (__OW_TEST_HOOKS__) {
        delete (window as unknown as { __owOffsetWizard?: () => unknown }).__owOffsetWizard
      }
      if (jukeboxWasPlaying) jukebox.resume()
    }
  })

  function stopClock(): void {
    clock?.dispose()
    clock = null
  }

  async function start(): Promise<void> {
    if (phase === 'starting' || phase === 'running') return
    phase = 'starting'
    startOffsetMs = settleOffsetMs(getSetting(SETTINGS_SCHEMA.audioOffsetMs))
    tapTimesMs = []
    run = { phase: 'running', validTapCount: 0, lastTap: null }
    stopClock()
    await audioManager.resume()
    track ??= buildWizardBeatTrack()
    const next = new AudioClock(audioManager.context, { destination: audioManager.musicGain, userOffsetMs: toClockUserOffsetMs(startOffsetMs) })
    // `decodeAudioData` 会让传入的 ArrayBuffer 失效，每次起播传一份拷贝。
    await next.loadTrack(track.wavBytes.slice(0))
    clock = next
    next.play(0, 1)
    phase = 'running'
    frame()
  }

  function frame(): void {
    if (phase !== 'running' || !clock || !track) return
    readingMs = clock.getCurrentTimeMs()
    advance()
    if (phase === 'running') {
      // 听到点击的那一刻读数是「拍 + 偏移」（读数 R = 缓冲位置 − 偏移 × 速率，偏移 u = −o），脉冲跟着听到的时刻走。
      const sinceBeat = lastBeatSince(readingMs - startOffsetMs)
      pulse = sinceBeat === null ? 0 : Math.max(0, 1 - sinceBeat / (WIZARD_BEAT_PERIOD_MS / 2))
      rafHandle = requestAnimationFrame(frame)
    }
  }

  /** 距上一拍过去了多久（毫秒）；还没到首拍或轨放完之后是 null。 */
  function lastBeatSince(heardMs: number): number | null {
    const beats = track?.beatTimesMs
    if (!beats || heardMs < beats[0]!) return null
    let since: number | null = null
    for (const beat of beats) {
      if (beat <= heardMs) since = heardMs - beat
      else break
    }
    return since
  }

  /** 按当前敲击与读数重算状态；到终态就停时钟。 */
  function advance(): void {
    if (!track) return
    run = wizardRunState({ beatTimesMs: track.beatTimesMs, tapTimesMs, readingMs, currentOffsetMs: startOffsetMs })
    if (run.phase === 'done') finish('result')
    else if (run.phase === 'failed') finish('failed')
  }

  function finish(next: 'result' | 'failed'): void {
    cancelAnimationFrame(rafHandle)
    stopClock()
    pulse = 0
    phase = next
  }

  function recordTap(timeStampMs: number): void {
    if (phase !== 'running' || !clock) return
    tapTimesMs = [...tapTimesMs, correctedTrackTimeMs(timeStampMs, clock)]
    readingMs = clock.getCurrentTimeMs()
    advance()
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    // 只有敲击阶段拦键：其余阶段键盘归按钮（Tab、Enter、Space 的原生行为）。
    if (phase !== 'running') return
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta' || e.key === 'Tab') return
    // 吃掉这一次按键，免得它同时触发壳层的全局快捷键（音量、静音等）。
    e.preventDefault()
    e.stopPropagation()
    recordTap(e.timeStamp)
  }

  function onPadPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return
    recordTap(e.timeStamp)
  }

  /** 确认：这是唯一把向导结果写进设置的地方（故事 371：不自动生效，必须点一次）。 */
  function apply(): void {
    if (run.phase !== 'done') return
    setSetting(SETTINGS_SCHEMA.audioOffsetMs, run.suggestedOffsetMs)
    onClose()
  }

  function signed(ms: number): string {
    return ms > 0 ? `+${ms}` : `${ms}`
  }

  /** 中位数的白话：晚为正。 */
  function biasText(medianMs: number): string {
    const rounded = Math.round(medianMs)
    if (rounded === 0) return t(O.biasNone)
    return t(rounded > 0 ? O.biasLate : O.biasEarly, { ms: Math.abs(rounded) })
  }

  /** 句子里要嵌一个组件（定宽数字）的文案：参数里放一个哨兵，按它把译文切成前后两段，组件放在中间（各语言的语序不同，位置跟着译文走）。 */
  const HOLE = '\u0001'
  function aroundHole(text: string): [before: string, after: string] {
    const at = text.indexOf(HOLE)
    return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + HOLE.length)]
  }
  const progressParts = $derived(aroundHole(t(O.wizardProgress, { count: HOLE, target: WIZARD_TARGET_TAPS })))
  const lastTapParts = $derived(aroundHole(t(run.phase === 'running' && run.lastTap && !run.lastTap.counted ? O.wizardLastTapIgnored : O.wizardLastTap, { value: HOLE })))

  const progressRatio = $derived(Math.min(1, run.validTapCount / WIZARD_TARGET_TAPS))
  /** #159：触屏设备上没有键盘，说明文字只说点圆圈；圆圈与按钮放大（样式见 `:root[data-input='touch']` 一节）。 */
  const touchInput = $derived($deviceProfile.input === 'touch')
  const warmingUp = $derived(phase === 'running' && run.phase === 'running' && run.lastTap === null && run.validTapCount === 0)
</script>

<div class="wizard" data-testid="offset-wizard" data-phase={phase}>
  <div class="wizard-column">
    <h1>{t(O.wizardTitle)}</h1>

    {#if phase === 'intro' || phase === 'starting'}
      <p class="wizard-lead">{t(O.wizardLead)}</p>
      <ol class="wizard-steps">
        <li>{t(O.wizardStep1)}</li>
        <li>{t(O.wizardStep2, { count: WIZARD_WARMUP_BEATS })}</li>
        <li>{t(touchInput ? O.wizardStep3Touch : O.wizardStep3, { count: WIZARD_TARGET_TAPS })}</li>
      </ol>
      <p class="wizard-note">{t(O.wizardNote, { offset: offsetValueLabel(startOffsetMs) })}</p>
      <div class="wizard-actions">
        <button type="button" class="wizard-button wizard-primary" disabled={phase === 'starting'} onclick={() => void start()} data-testid="offset-wizard-start">{t(O.wizardStart)}</button>
        <button type="button" class="wizard-button" onclick={onClose} data-testid="offset-wizard-cancel">{t(CommonStrings.back)}</button>
      </div>
    {:else if phase === 'running'}
      <p class="wizard-lead" data-testid="offset-wizard-status">
        {#if warmingUp}{t(O.wizardWarmingUp)}{:else}{t(O.wizardTapping)}{/if}
      </p>
      <!-- 圆圈是敲击区：点它与按键等价。脉冲跟着听到的点击走（`frame` 里按读数与当前偏移算）。 -->
      <button
        type="button"
        class="wizard-pad"
        style:--pulse={pulse}
        onpointerdown={onPadPointerDown}
        aria-label={t(touchInput ? O.wizardPadLabelTouch : O.wizardPadLabel)}
        data-testid="offset-wizard-pad"
      >
        <span class="wizard-pad-ring"></span>
        <span class="wizard-pad-core"></span>
      </button>
      <div class="wizard-progress" role="progressbar" aria-valuemin="0" aria-valuemax={WIZARD_TARGET_TAPS} aria-valuenow={run.validTapCount}>
        <div class="wizard-progress-fill" style:width="{progressRatio * 100}%"></div>
      </div>
      <p class="wizard-count" data-testid="offset-wizard-progress">
        {progressParts[0]}<FixedWidthText text={String(run.validTapCount)} />{progressParts[1]}
      </p>
      <p class="wizard-last" data-testid="offset-wizard-last">
        {#if run.phase === 'running' && run.lastTap}
          {lastTapParts[0]}<FixedWidthText text={`${signed(Math.round(run.lastTap.errorMs))} ms`} exclude={OFFSET_VALUE_PLAIN} />{lastTapParts[1]}
        {:else}
          &nbsp;
        {/if}
      </p>
      <div class="wizard-actions">
        <button type="button" class="wizard-button" onclick={onClose} data-testid="offset-wizard-cancel">{t(O.wizardCancel)}</button>
      </div>
    {:else if phase === 'result' && run.phase === 'done'}
      <p class="wizard-lead">{t(O.wizardResult, { bias: biasText(run.medianErrorMs), count: run.validTapCount })}</p>
      <p class="wizard-result" data-testid="offset-wizard-result"><FixedWidthText text={offsetValueLabel(run.suggestedOffsetMs)} exclude={OFFSET_VALUE_PLAIN} /></p>
      <p class="wizard-note">{t(O.wizardSuggestion, { current: offsetValueLabel(startOffsetMs), suggested: offsetValueLabel(run.suggestedOffsetMs) })}</p>
      <div class="wizard-actions">
        <button type="button" class="wizard-button wizard-primary" onclick={apply} data-testid="offset-wizard-apply">{t(O.wizardApply, { offset: offsetValueLabel(run.suggestedOffsetMs) })}</button>
        <button type="button" class="wizard-button" onclick={() => void start()} data-testid="offset-wizard-retry">{t(O.wizardRetry)}</button>
        <button type="button" class="wizard-button" onclick={onClose} data-testid="offset-wizard-cancel">{t(O.wizardCancel)}</button>
      </div>
    {:else}
      <p class="wizard-lead" data-testid="offset-wizard-failed">{t(O.wizardFailed, { count: run.validTapCount, min: WIZARD_MIN_VALID_TAPS })}</p>
      <p class="wizard-note">{t(O.wizardFailedNote, { warmup: WIZARD_WARMUP_BEATS })}</p>
      <div class="wizard-actions">
        <button type="button" class="wizard-button wizard-primary" onclick={() => void start()} data-testid="offset-wizard-retry">{t(O.wizardRetry)}</button>
        <button type="button" class="wizard-button" onclick={onClose} data-testid="offset-wizard-cancel">{t(CommonStrings.back)}</button>
      </div>
    {/if}
  </div>
</div>

<style>
  /* 整屏：盖住屏幕区域与设置抽屉的位置，低于通知托盘（60）与音量浮层（64）。工具栏在向导开着时由 `App.svelte` 收起。 */
  .wizard {
    position: fixed;
    inset: 0;
    z-index: 55;
    display: grid;
    place-items: center;
    padding: var(--space-xl, 2rem);
    background: var(--surface-0);
    color: var(--text-primary);
    overflow-y: auto;
  }

  .wizard-column {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-md, 1rem);
    width: min(32rem, 100%);
    text-align: center;
  }

  h1 {
    margin: 0;
    font-size: var(--font-size-title, 2rem);
    font-weight: var(--font-weight-medium, 500);
  }

  .wizard-lead {
    margin: 0;
    font-size: var(--font-size-body, 1rem);
    color: var(--text-secondary);
  }

  .wizard-steps {
    margin: 0;
    padding: 0 0 0 1.25rem;
    text-align: left;
    color: var(--text-secondary);
    line-height: 1.6;
  }

  .wizard-note {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.875rem;
  }

  .wizard-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-sm, 0.75rem);
    margin-top: var(--space-sm, 0.75rem);
  }

  .wizard-button {
    min-width: 7rem;
    height: 40px;
    padding: 0 var(--space-md, 1rem);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm, 0.375rem);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
    transition: background var(--duration-fast, 300ms) var(--ease-out-quint);
  }

  .wizard-button:hover:not(:disabled) {
    background: var(--surface-4);
  }

  .wizard-button:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .wizard-primary {
    border-color: var(--accent);
    background: var(--accent-strong);
  }

  .wizard-primary:hover:not(:disabled) {
    background: var(--accent);
  }

  /* 敲击区：圆形，脉冲（`--pulse` 0..1）放大外环并提亮。外环不影响布局。 */
  .wizard-pad {
    position: relative;
    display: grid;
    place-items: center;
    width: 10rem;
    height: 10rem;
    margin: var(--space-md, 1rem) 0;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    cursor: pointer;
    /* #159：连点时不触发双击缩放、长按菜单与滚动，按下立即发 pointerdown。没有视觉效果，桌面上不变。 */
    touch-action: none;
    -webkit-touch-callout: none;
  }

  /* #159：触屏设备上敲击区放大到手指好点的尺寸（宽度不超过视口的 70%），按钮至少 48 px 高（手指的最小点按目标）。桌面不受影响。 */
  :global(:root[data-input='touch']) .wizard-pad {
    width: min(16rem, 70vw);
    height: min(16rem, 70vw);
  }

  :global(:root[data-input='touch']) .wizard-pad-core {
    width: 50%;
    height: 50%;
  }

  :global(:root[data-input='touch']) .wizard-button {
    height: auto;
    min-height: 48px;
  }

  .wizard-pad-ring {
    position: absolute;
    inset: 0;
    border: 3px solid var(--accent);
    border-radius: 50%;
    opacity: calc(0.25 + var(--pulse, 0) * 0.75);
    transform: scale(calc(1 + var(--pulse, 0) * 0.12));
  }

  .wizard-pad-core {
    width: 5rem;
    height: 5rem;
    border-radius: 50%;
    background: var(--accent);
    opacity: calc(0.35 + var(--pulse, 0) * 0.65);
  }

  .wizard-progress {
    width: 100%;
    height: 5px;
    border-radius: var(--radius-pill);
    background: var(--surface-3);
    overflow: hidden;
  }

  .wizard-progress-fill {
    height: 100%;
    background: var(--accent);
  }

  .wizard-count,
  .wizard-last {
    margin: 0;
    color: var(--text-secondary);
  }

  .wizard-result {
    margin: 0;
    font-size: 3rem;
    font-weight: var(--font-weight-semibold, 600);
    color: var(--accent-text);
  }
</style>
