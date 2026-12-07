<script lang="ts">
  // 07b：歌曲进度（官方 `ArgonSongProgress.cs`，`pinned-b11b274d`）：底部居中、整宽 × 0.9（`ArgonSkin.cs:234-235`）、离底 10；
  // 自上而下：时间行（当前时间在左、剩余时间在右，Torus 粗体 18，`:94`）、10 的间隙（`:128` 的 `+ bar_height`）、进度条 + 难度图（图叠在条上，加法混合）。
  // 进度条本身是 27-3b 的 `WatchProgress`：观看时可交互，实况复用同一件、`interactive={false}`（票面 leader 追加）。
  //
  // 时间行的字号：官方时间文字包在 `UprightAspectMaintainingContainer`（Scaling = Vertical、ScalingFactor = 0.5，`SongProgressInfo.cs:84-85`、`:127-128`），
  // 它抵消父级的变换后只留「一半的屏幕缩放」：屏幕上的字高 = 18 × (1 + (u − 1) × 0.5) 像素，横向不被 0.9 压扁。
  // `font-size: calc(18px + (var(--hud-u) − 1px) × 9)` 就是这一式（`18 × (1 + (u − 1) / 2) = 18 + 9 × (u − 1)`）。
  import { untrack } from 'svelte'
  import { PLACEMENTS, placementStyle, type Placement } from './hudLayout.ts'
  import { GRAPH_TIER_COUNT, graphSegments, infoTexts } from './songProgressModel.ts'
  import WatchProgress from '../../replay/WatchProgress.svelte'

  interface Props {
    interactive: boolean
    /** 进度条的两层（见 `WatchProgress`）。 */
    progress: number
    audioProgress: number
    /** 官方 `FirstHitTime` / `LastHitTime`。 */
    firstHitMs: number
    lastHitMs: number
    /** 时间文字读的时刻（`gameplayClock.CurrentTime`，`SongProgressInfo.cs:145`）。 */
    timeMs: number
    /** 难度图的输入：每个物件的 [开始, 结束]。 */
    objects: readonly { startMs: number; endMs: number }[]
    /** 已判定 / 总数：官方没有这个读数；本仓保留为只给读屏与测试读的隐藏文字（`hud-progress`）。 */
    judged: number
    total: number
    onSeek: (timeMs: number) => void
    /** 皮肤布局 JSON 给的位置（39i）；省略用官方 Argon 默认位置。 */
    placement?: Placement | null
  }
  let { interactive, progress, audioProgress, firstHitMs, lastHitMs, timeMs, objects, judged, total, onSeek, placement: given = null }: Props = $props()

  const texts = $derived(infoTexts(timeMs, firstHitMs, lastHitMs))
  const segments = $derived(graphSegments(objects, firstHitMs, lastHitMs))
  const tierPaths = $derived(
    Array.from({ length: GRAPH_TIER_COUNT }, (_, tier) =>
      segments
        .filter((s) => s.tier === tier)
        .map((s) => `M${s.start} 0H${s.end}V1H${s.start}Z`)
        .join(''),
    ),
  )
  // 宽度是容器的 0.9：只取 x 的缩放，位置照 `songProgress`；不用 `transform: scale`（那会把时间文字也压扁）。
  const placement = untrack(() => given ?? PLACEMENTS.songProgress)
  const style = `${placementStyle({ ...placement, scale: { x: 1, y: 1 } })};width:${placement.scale.x * 100}%`
</script>

<div class="progress" data-testid="hud-song-progress" {style}>
  <div class="info" data-testid="hud-song-progress-info">
    <span class="time current" data-testid="hud-song-progress-current">{texts.current}</span>
    <span class="time left" data-testid="hud-song-progress-left">{texts.left}</span>
  </div>
  <div class="bar-area">
    <WatchProgress {interactive} {progress} {audioProgress} {firstHitMs} {lastHitMs} {onSeek} />
    <svg class="graph" data-testid="hud-song-progress-graph" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
      {#each tierPaths as d, tier (tier)}
        {#if d}<path {d} />{/if}
      {/each}
    </svg>
  </div>
  <span class="sr" data-testid="hud-progress">{judged} / {total}</span>
</div>

<style>
  .progress {
    position: absolute;
    display: flex;
    flex-direction: column;
    gap: calc(var(--hud-u) * 10);
  }

  .info {
    display: flex;
    justify-content: space-between;
    font-family: var(--font-family-base);
    /* #192：手机竖屏有最小字号（`--hud-time-min`，`ArgonHud.svelte`）。 */
    font-size: max(calc(18px + (var(--hud-u) - 1px) * 9), var(--hud-time-min, 0px));
    font-weight: 700;
    line-height: 1;
    color: #fff;
    white-space: nowrap;
  }

  .bar-area {
    position: relative;
  }

  /* 图盖在条上、圆角 5（`ArgonSongProgress.cs:76-77`）、加法混合（`:82`）、每层灰 0.2 透明度 0.1（`ArgonSongProgressGraph.cs:64`）。 */
  .graph {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border-radius: calc(var(--hud-u) * 5);
    pointer-events: none;
    mix-blend-mode: plus-lighter;
  }

  .graph path {
    fill: rgb(51 51 51 / 0.1);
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
