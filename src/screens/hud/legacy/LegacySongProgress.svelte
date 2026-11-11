<script lang="ts">
  // 39i：旧版歌曲进度（官方 `LegacySongProgress.cs`，`pinned-b11b274d`）：一个圆形计时器，不用任何位图。
  // 自动尺寸 33 × 33：白描边（粗 2）的圆形遮罩，里面是 0.92 × 的饼形进度，正中一个直径 4 的白点（`:32-65`）。
  // 进度：前奏（还没到第一个物件）绿色（199, 255, 47, 153）、倒着走（`Scale (−1, 1)`、进度 = 1 − 前奏进度）；其余白（255, 255, 255, 153）、顺时针（`:68-84`）。
  // 进度分数照官方 `SongProgress.Update`（`SongProgress.cs:99-129`，本仓是 `replay/watchProgress.ts` 的 `progressFraction`）。
  // 出现：`OverlayContainer` 的 `PopIn` 是 500 ms OutQuint 淡入（`SongProgress.cs:95`）。不可交互（`LegacySongProgress.cs:19-20`）。
  // 位置由 `ArgonHud` 按官方公式算好传进来（右上锚点 / 右中原点，取准确率那一件的绘制盒）。
  // 前奏的起点（官方 `GameplayClock.StartTime`）取挂载时的音轨时刻：这个 HUD 在一局开始时挂载，那一刻就是本局起播的时刻。
  import { untrack } from 'svelte'
  import { progressFraction } from '../../../replay/watchProgress.ts'
  import { placementStyle, type Placement } from '../hudLayout.ts'
  import { LEGACY_SONG_PROGRESS as LP } from '../legacyHudGeometry.ts'

  interface Props {
    placement: Placement
    /** 音轨时刻（毫秒）与播放范围（官方 `FirstHitTime` / `LastHitTime`）。 */
    timeMs: number
    firstHitMs: number
    lastHitMs: number
    /** 已判定 / 总数：官方没有这个读数；本仓保留为只给读屏与测试读的隐藏文字（`hud-progress`，与 Argon 条一致）。 */
    judged: number
    total: number
  }
  let { placement, timeMs, firstHitMs, lastHitMs, judged, total }: Props = $props()

  const startMs = untrack(() => Math.min(timeMs, firstHitMs))
  const progress = $derived(progressFraction(timeMs, startMs, firstHitMs, lastHitMs))
  /** 饼形扫过的比例：前奏倒着走，进度 = 1 − 前奏进度（`:72-75`）。 */
  const sweep = $derived(Math.min(Math.max(progress.isIntro ? 1 - progress.fraction : progress.fraction, 0), 1))
  const colour = $derived(progress.isIntro ? LP.introColour : LP.playColour)
  const arcColour = $derived(`rgb(${colour.r} ${colour.g} ${colour.b} / ${colour.a})`)
  const u = (n: number): string => `calc(var(--hud-u) * ${n})`
</script>

<div
  class="legacy-progress"
  data-testid="hud-song-progress"
  data-family="legacy"
  data-intro={progress.isIntro}
  data-sweep={sweep.toFixed(4)}
  style={`${placementStyle(placement)};width:${u(LP.size)};height:${u(LP.size)}`}
>
  <div class="arc-box" style:width={u(LP.size * LP.arcScale)} style:height={u(LP.size * LP.arcScale)}>
    <div class="arc" class:mirrored={progress.isIntro} style:background={`conic-gradient(from 0turn, ${arcColour} ${sweep}turn, transparent ${sweep}turn)`}></div>
  </div>
  <div class="ring" style:border-width={u(LP.border)}></div>
  <div class="dot" style:width={u(LP.dot)} style:height={u(LP.dot)}></div>
  <span class="sr" data-testid="hud-progress">{judged} / {total}</span>
</div>

<style>
  .legacy-progress {
    position: absolute;
    animation: progress-in 500ms var(--ease-out-quint) both;
  }

  @keyframes progress-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  .arc-box {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
  }

  .arc {
    width: 100%;
    height: 100%;
    border-radius: 50%;
  }

  /* 前奏：官方 Scale (−1, 1)，顺时针的扫过变成逆时针。 */
  .arc.mirrored {
    scale: -1 1;
  }

  .ring {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    border-style: solid;
    border-color: #fff;
    border-radius: 50%;
  }

  .dot {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
    border-radius: 50%;
    background: #fff;
  }

  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
