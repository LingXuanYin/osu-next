<script lang="ts">
  // 27-3b：歌曲进度条，Argon 形态（官方 `ArgonSongProgressBar.cs`、`SongProgressBar.cs`；`pinned-b11b274d`）。
  //
  // - 只做进度条本身。时间文字与难度图（`ArgonSongProgress.cs` 的 `SongProgressInfo`、`ArgonSongProgressGraph`）由 07b 的 `screens/hud/ArgonSongProgress.svelte` 包在外面。
  // - `interactive` 照官方 `SongProgress.Interactive`：观看时为真（`HasReplayLoaded`，`SongProgress.cs:84-89`）；07b 给实况复用时传假。
  //   不可交互时不响应点击与拖动、悬停不变高、没有提示文字（`ArgonSongProgressBar.cs:43-44`、`:117-120`）。
  // - 两层（27-3d，`ArgonSongProgressBar.cs:131-152`）：playfield 层读 `progress`（帧稳定时刻），音轨层读 `audioProgress`（音轨时刻）。
  //   前跳追帧时音轨层比 playfield 层长，露出的那段着追帧色；追上后两层一样长，音轨层被盖住。色与叠放次序见 `watchProgress.ts` 的 `catchUpLayer`。
  //   追帧色不抄官方 `BlueDark`（SPEC §0 不复制官方蓝色系 hex），用 HUD 的强调色令牌 `--hud-accent-strong`；混色在线性光里做（框架颜色插值同此）。
  // - 拖动：按下后移动超过 10 px 才算拖动（框架 `ClickDragDistance`，`MouseButtonEventManager.cs:58`）；竖向为主不算（`SongProgressBar.cs:66-78`）。
  //   拖动中持续 seek，同一帧只发最后一个值（`SongProgressBar.cs:89-95` 先 Cancel 再 Schedule）；没拖动时松开即一次点击 seek。
  //   拖动之后不再发点击（框架 `DragBlocksClick`）。
  // - 长度每帧向进度逼近：`lerp(长度, 进度, clamp(Δt / 40, 0, 1))`（`ArgonSongProgressBar.cs:131-134`）。
  import { onMount } from 'svelte'
  import { t } from '../i18n/index.ts'
  import { ReplayStrings } from '../i18n/strings/replay.ts'
  import { catchUpLayer, isHorizontalDrag, progressToTimeMs, progressTooltip } from './watchProgress.ts'

  interface Props {
    interactive: boolean
    /** 0–1。前奏段由调用方给 0（`ArgonSongProgress.cs:135-138` 的 `isIntro ? 0 : progress`）。 */
    progress: number
    /** 音轨层的进度，0–1（`SongProgressBar.cs:19-24` 的 `AudioProgress`）。 */
    audioProgress: number
    /** 官方 `FirstHitTime` / `LastHitTime`（`SongProgress.cs:51-61`）。 */
    firstHitMs: number
    lastHitMs: number
    onSeek: (timeMs: number) => void
  }
  let { interactive, progress, audioProgress, firstHitMs, lastHitMs, onSeek }: Props = $props()

  const CLICK_DRAG_DISTANCE_PX = 10
  const LENGTH_SMOOTHING_MS = 40

  let barEl: HTMLDivElement | undefined = $state()
  let length = $state(0)
  let audioLength = $state(0)
  const layer = $derived(catchUpLayer(progress, audioProgress, firstHitMs, lastHitMs))
  let tooltip = $state<{ x: number; text: string } | null>(null)

  let pointerId: number | null = null
  let downX = 0
  let downY = 0
  let dragging = false
  let handleClick = false
  let pendingSeekMs: number | null = null
  let seekRaf = 0

  function relXAt(clientX: number): number {
    const rect = barEl!.getBoundingClientRect()
    return rect.width > 0 ? (clientX - rect.left) / rect.width : 0
  }

  function requestSeekAt(clientX: number): void {
    if (!interactive) return
    pendingSeekMs = progressToTimeMs(relXAt(clientX), firstHitMs, lastHitMs)
    if (seekRaf !== 0) return
    seekRaf = requestAnimationFrame(() => {
      seekRaf = 0
      const target = pendingSeekMs
      pendingSeekMs = null
      if (target !== null) onSeek(target)
    })
  }

  function onPointerDown(e: PointerEvent): void {
    if (!interactive || e.button !== 0) return
    pointerId = e.pointerId
    downX = e.clientX
    downY = e.clientY
    dragging = false
    handleClick = true
    barEl!.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent): void {
    if (interactive) {
      const rect = barEl!.getBoundingClientRect()
      tooltip = { x: Math.min(Math.max(e.clientX - rect.left, 0), rect.width), text: progressTooltip(relXAt(e.clientX), firstHitMs, lastHitMs) }
    }
    if (pointerId !== e.pointerId) return
    if (dragging) {
      requestSeekAt(e.clientX)
      return
    }
    if (Math.hypot(e.clientX - downX, e.clientY - downY) <= CLICK_DRAG_DISTANCE_PX) return
    if (isHorizontalDrag(downX - e.clientX, downY - e.clientY)) {
      dragging = true
      requestSeekAt(e.clientX)
    } else {
      // 竖向为主：不算拖动，这次按下也不再算点击（`SongProgressBar.cs:72-75`）。
      handleClick = false
    }
  }

  function onPointerUp(e: PointerEvent): void {
    if (pointerId !== e.pointerId) return
    if (!dragging && handleClick) requestSeekAt(e.clientX)
    pointerId = null
    dragging = false
    handleClick = false
  }

  onMount(() => {
    let last = performance.now()
    let raf = requestAnimationFrame(function frame(now: number) {
      const t = Math.min(Math.max((now - last) / LENGTH_SMOOTHING_MS, 0), 1)
      length += (progress - length) * t
      audioLength += (audioProgress - audioLength) * t
      last = now
      raf = requestAnimationFrame(frame)
    })
    return () => {
      cancelAnimationFrame(raf)
      cancelAnimationFrame(seekRaf)
    }
  })
</script>

<div
  class="watch-progress"
  class:interactive
  data-testid="watch-progress"
  data-interactive={interactive}
  role="slider"
  aria-label={t(ReplayStrings.progressLabel)}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={Math.round(Math.min(Math.max(progress, 0), 1) * 100)}
  aria-disabled={!interactive}
  tabindex={-1}
  bind:this={barEl}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  onpointerleave={() => (tooltip = null)}
>
  <div
    class="fill"
    data-testid="watch-progress-audio"
    data-on-top={layer.audioOnTop}
    style:width={`${Math.min(Math.max(audioLength, 0), 1) * 100}%`}
    style:z-index={layer.audioOnTop ? 2 : 0}
    style:background={`color-mix(in srgb-linear, rgb(230 230 230), var(--hud-accent-strong) ${(layer.catchUpMix * 100).toFixed(2)}%)`}
  ></div>
  <div class="fill" data-testid="watch-progress-fill" style:width={`${Math.min(Math.max(length, 0), 1) * 100}%`}></div>
  {#if tooltip}
    <div class="tooltip" data-testid="watch-progress-tooltip" style:left={`${tooltip.x}px`}>{tooltip.text}</div>
  {/if}
</div>

<style>
  /* 位置与排版归 `ArgonSongProgress`（07b）：条在流内，宽度是父级给的；单位是 HUD 的 `--hud-u`（一个官方单位的屏幕像素）。
     高 10（`ArgonSongProgress.cs:25`），圆角 5（`ArgonSongProgressBar.cs:63-64`）。
     悬停（仅可交互）高 ×3.5、200 ms Out；离开 800 ms OutQuint（`:115-129`）。底色 Gray 0.2、透明度 0.3（`:69-75`、`:103`）；填充 Gray 0.9（`:88`）。
     不可交互时不接指针（实况里点它不该吃掉舞台的输入，官方的只读条同样没有处理器）。 */
  .watch-progress {
    position: relative;
    width: 100%;
    height: calc(var(--hud-u) * 10);
    border-radius: calc(var(--hud-u) * 5);
    background: rgb(51 51 51 / 0.3);
    isolation: isolate;
    pointer-events: none;
    touch-action: none;
    transition: height 800ms var(--ease-out-quint);
  }

  .watch-progress.interactive {
    pointer-events: auto;
    cursor: pointer;
  }

  .watch-progress.interactive:hover {
    height: calc(var(--hud-u) * 35);
    transition: height 200ms var(--ease-out-quad);
  }

  .fill {
    position: absolute;
    left: 0;
    bottom: 0;
    z-index: 1;
    height: 100%;
    border-radius: calc(var(--hud-u) * 5);
    background: rgb(230 230 230);
  }

  .tooltip {
    position: absolute;
    bottom: calc(100% + 8px);
    transform: translateX(-50%);
    padding: 0.25rem 0.5rem;
    border-radius: var(--radius-sm);
    background: var(--surface-1);
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: var(--font-size-caption1);
    white-space: nowrap;
    pointer-events: none;
  }
</style>
