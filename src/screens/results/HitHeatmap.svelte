<script lang="ts">
  // 命中位置热力图（osu；官方 `AccuracyHeatmap.cs`）。原先在「更多统计」抽屉的半宽卡里，抽屉拿掉后直接落在右面板里，取代数据带右栏那个重复的小散点圈。
  // 底盘（内圆、±45 度辅线、箭头、Overshoot / Undershoot 文字）、点阵与命中 / 脱靶的画法都照旧，几何在 `resultsHeatmap.ts`（官方 `AccuracyHeatmap.cs:65-171`），
  // 点阵的坐标换算见 `buildHeatmapGrid`。边长取官方的 191（`HEATMAP_BOX`）按宿主给的宽度等比缩放；没有圆圈命中点时写一句说明。
  // 读屏摘要写在容器的 `aria-label` 上（WCAG 1.1.1），数值用每个格子自己的 `data-count`，不另算一份。
  import { csToRadius } from '../../difficulty/difficultyRanges.ts'
  import type { HitEvent } from '../../scoring/hitEvent.ts'
  import { t } from '../../i18n/index.ts'
  import { ResultsStrings } from '../../i18n/strings/results.ts'
  import {
    HEATMAP_BOX,
    HEATMAP_DISC_FILL,
    HEATMAP_GRID_SIZE,
    HEATMAP_LABEL_FONT_SIZE,
    HEATMAP_LABEL_PADDING,
    HEATMAP_LINE_THICKNESS,
    buildHeatmapGrid,
    extractHeatmapSourcePoints,
    heatmapGuideGeometry,
    heatmapPeak,
    isHeatmapCellInHitZone,
  } from '../resultsHeatmap.ts'

  interface Props {
    hitEvents: readonly HitEvent[]
    /** 本局 CS（换算物件半径）。 */
    circleSize: number
  }

  let { hitEvents, circleSize }: Props = $props()

  const grid = $derived(buildHeatmapGrid(extractHeatmapSourcePoints(hitEvents), csToRadius(circleSize)))
  const peak = $derived(heatmapPeak(grid))
  /** 底盘（内圆、辅线、箭头、文字）的几何，官方 `AccuracyHeatmap.cs:65-171`。 */
  const guide = heatmapGuideGeometry()
  const guideArm = guide.arrowArmLength

  interface CellView {
    readonly key: number
    readonly row: number
    readonly col: number
    readonly count: number
    readonly isHitZone: boolean
    readonly opacity: number
  }

  /** 拍平成一维供模板 `{#each}` 消费——避免在模板表达式里做二维数组下标 + 非空断言。 */
  const cells = $derived.by((): CellView[] => {
    const out: CellView[] = []
    for (let row = 0; row < HEATMAP_GRID_SIZE; row++) {
      const gridRow = grid[row]
      if (!gridRow) continue
      for (let col = 0; col < HEATMAP_GRID_SIZE; col++) {
        const count = gridRow[col] ?? 0
        const opacity = peak > 0 ? Math.min(1, (count / peak) * 0.8 + (count > 0 ? 0.2 : 0)) : 0
        out.push({ key: row * HEATMAP_GRID_SIZE + col, row, col, count, isHitZone: isHeatmapCellInHitZone(row, col), opacity })
      }
    }
    return out
  })

  const label = $derived.by((): string => {
    let total = 0
    let inZone = 0
    let top: CellView | null = null
    for (const cell of cells) {
      total += cell.count
      if (cell.isHitZone) inZone += cell.count
      if (top === null || cell.count > top.count) top = cell
    }
    if (top === null || total === 0) return t(ResultsStrings.heatmapLabelEmpty)
    // 方向按屏幕上看到的格子（行向下增、列向右增）说；官方的 Overshoot / Undershoot 斜轴画在图上，但读屏要的是上下左右，不是沿运动方向的说法。
    const mid = (HEATMAP_GRID_SIZE - 1) / 2
    const dRow = top.row - mid
    const dCol = top.col - mid
    const vertical = dRow < -1 ? t(ResultsStrings.directionTop) : dRow > 1 ? t(ResultsStrings.directionBottom) : ''
    const horizontal = dCol < -1 ? t(ResultsStrings.directionLeft) : dCol > 1 ? t(ResultsStrings.directionRight) : ''
    // 两个方向词的先后与连接由各语言的句式决定；某一向为空时句式里留下的空白在这里折叠。
    const where =
      Math.abs(dRow) <= 1 && Math.abs(dCol) <= 1
        ? t(ResultsStrings.heatmapCentre)
        : t(ResultsStrings.heatmapOffCentre, { vertical, horizontal }).replace(/\s+/g, ' ').trim()
    return t(ResultsStrings.heatmapLabel, { total, percent: Math.round((inZone / total) * 100), where })
  })
</script>

{#if peak > 0}
  <div class="heatmap" role="img" aria-label={label} data-testid="results-heatmap">
    <!-- 底盘：官方 `AccuracyHeatmap.cs:65-171`。深色内圆 + 白描边、两条 ±45 度辅线（反斜线那条 alpha 0.6）、右上的箭头、Overshoot / Undershoot 文字；
         坐标取官方的 191 边长（`viewBox`，`HEATMAP_BOX`），线宽、文字等绝对数与官方同单位。 -->
    <svg class="heatmap-base" viewBox={`0 0 ${HEATMAP_BOX} ${HEATMAP_BOX}`} aria-hidden="true" data-testid="results-heatmap-base">
      <circle cx={guide.centre} cy={guide.centre} r={guide.discRadius} fill={HEATMAP_DISC_FILL} />
      <circle
        cx={guide.centre}
        cy={guide.centre}
        r={guide.discRadius - HEATMAP_LINE_THICKNESS / 2}
        fill="none"
        stroke="#fff"
        stroke-width={HEATMAP_LINE_THICKNESS}
        data-testid="results-heatmap-disc-outline"
      />
      <g transform={`translate(${guide.centre} ${guide.centre}) rotate(${guide.rotationDeg})`}>
        <g stroke="#fff" stroke-width={HEATMAP_LINE_THICKNESS} stroke-linecap="round" fill="none">
          <line x1="0" y1={-(guide.lineHalfLength - 1)} x2="0" y2={guide.lineHalfLength - 1} data-testid="results-heatmap-guide-slash" />
          <line
            x1="0"
            y1={-(guide.lineHalfLength - 1)}
            x2="0"
            y2={guide.lineHalfLength - 1}
            transform="rotate(-90)"
            opacity="0.6"
            data-testid="results-heatmap-guide-backslash"
          />
          <line x1="0" y1={guide.arrowTipY + 1} x2="0" y2={guide.arrowTipY + guideArm - 1} transform={`rotate(45 0 ${guide.arrowTipY})`} />
          <line x1="0" y1={guide.arrowTipY + 1} x2="0" y2={guide.arrowTipY + guideArm - 1} transform={`rotate(-45 0 ${guide.arrowTipY})`} />
        </g>
        <!-- 文字：`-rotation` 抵消容器的转角，所以水平；内边距 2，Overshoot 的左下角、Undershoot 的右上角落在辅线端点。 -->
        <g transform={`translate(0 ${-guide.lineHalfLength}) rotate(-${guide.rotationDeg})`}>
          <text x={HEATMAP_LABEL_PADDING} y={-HEATMAP_LABEL_PADDING} font-size={HEATMAP_LABEL_FONT_SIZE} dominant-baseline="text-after-edge" fill="#fff">Overshoot</text>
        </g>
        <g transform={`translate(0 ${guide.lineHalfLength}) rotate(-${guide.rotationDeg})`}>
          <text x={-HEATMAP_LABEL_PADDING} y={HEATMAP_LABEL_PADDING} font-size={HEATMAP_LABEL_FONT_SIZE} text-anchor="end" dominant-baseline="text-before-edge" fill="#fff">Undershoot</text>
        </g>
      </g>
    </svg>
    <div class="heatmap-grid" style:grid-template-columns={`repeat(${HEATMAP_GRID_SIZE}, 1fr)`}>
      {#each cells as cell (cell.key)}
        <span
          class="heatmap-cell"
          class:heatmap-cell-hit-zone={cell.isHitZone}
          style:opacity={cell.isHitZone ? cell.opacity : undefined}
          data-row={cell.row}
          data-col={cell.col}
          data-count={cell.count}
        >
          {#if !cell.isHitZone && cell.count > 0}
            <!-- 脱靶点：官方画 × 图标（`MissPoint`，`:318-336`），固定 alpha 0.8，有计数才出现。图标是本仓自绘的两笔。 -->
            <svg class="heatmap-miss-mark" viewBox="0 0 10 10" aria-hidden="true" data-testid="results-heatmap-miss-mark">
              <path d="M1 1 9 9M9 1 1 9" />
            </svg>
          {/if}
        </span>
      {/each}
    </div>
  </div>
{:else}
  <p class="heatmap-empty" data-testid="results-heatmap-empty">{t(ResultsStrings.heatmapEmpty)}</p>
{/if}

<style>
  /* 官方的图是 `FillMode.Fit` 的正方形（`AccuracyHeatmap.cs:70`）：边长由宿主的宽度给（`width: 100%`），`aspect-ratio: 1`。官方没有外框：看得见的边是底盘的白描边内圆。 */
  .heatmap {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
  }

  /* 底盘铺满正方形；Overshoot / Undershoot 的文字会伸出正方形（官方也不裁，`:65-171` 的容器没有 `Masking`），所以不裁，宿主在四周留出余量。 */
  .heatmap-base {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  /* 点阵在底盘上面（官方 `bufferedGrid` 排在底盘容器后面，`:172-180`）。 */
  .heatmap-grid {
    position: absolute;
    inset: 0;
    display: grid;
  }

  .heatmap-cell {
    aspect-ratio: 1;
  }

  /* 命中点：官方是一个铺满格子的 `Circle`（`:348`）。46a：两色进令牌（`app.css` 的「统计图色」段）。红绿色盲看不出原值的对比，换成蓝—橙这条轴（WCAG 1.4.1）。 */
  .heatmap-cell-hit-zone {
    border-radius: 50%;
    background: var(--heatmap-hit);
  }

  /* 脱靶点：×，固定 alpha 0.8（官方 `MissPoint.Update`，`:331-335`），颜色是脱靶令牌。 */
  .heatmap-miss-mark {
    display: block;
    width: 100%;
    height: 100%;
    fill: none;
    stroke: var(--heatmap-miss);
    stroke-width: 2;
    stroke-linecap: round;
    opacity: 0.8;
  }

  .heatmap-empty {
    margin: 0;
    color: var(--text-secondary);
    font-size: calc(var(--k) * 11.5);
    line-height: 1.4;
  }
</style>
