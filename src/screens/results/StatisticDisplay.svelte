<script lang="ts">
  // 46h：成绩面板下部统计网格的一项，照官方 `StatisticDisplay.cs`（标题小牌在上、数值在下）。
  //   - 标题小牌：`StatisticDisplay.cs:48-68`，高 12 的胶囊（全圆角），底色 `#222`（这里是令牌 `--stat-title-bg`），
  //     标题大写、12、SemiBold、居中；判定结果的标题颜色取该判定的颜色（`HitResultStatistic.cs:21-25`）。
  //   - 数值：`CounterStatistic.cs:45-66` 与 `StatisticCounter.cs:21-22`：20、等宽（FixedWidthText）、字距 −2（像素）；
  //     有满数时后面跟满数，12、等宽、字距 −2，底对齐（`BottomCentre`）。
  //   - 数值只淡入（`StatisticDisplay.cs:80-81`、`:92`）：标题一直显示，数值未淡入时仍占位（`AlwaysPresent`）。
  //   - PERFECT 标记：`ComboStatistic.cs:47-68`，数值右边 10，11、SemiBold、竖直渐变（颜色走令牌）；它自己的不透明度，不跟数值走。
  //
  // 数值本身不滚动：文本从第一帧起就是终值（46g 裁定 5、Q31）。
  // 测试 testid 挂在数值元素上（不含标题、不含 PERFECT），它的 textContent 就是「数值 + 满数」。
  import FixedWidthText from '../../shell/FixedWidthText.svelte'

  interface Props {
    /** 标题（英文显示名，或本仓的基础判定短标签）。展示时大写。 */
    header: string
    /** 标题颜色（CSS 值）。缺省为 `--text-primary`。 */
    headerColour?: string
    /** 数值文本。 */
    value: string
    /** 数值里不定宽的字符（如 `x` 后缀，见 `fixedWidth.ts` 的 `NEVER_FIXED_WIDTH_X_SUFFIX`）。缺省用 `FixedWidthText` 的默认排除表。 */
    exclude?: readonly string[]
    /** 满数的文本（如 `/4`，照 `CounterStatistic.cs:64` 的 `/{maxCount}`：斜杠与数字之间没有空格；由 `statisticGrid.ts` 的 `maxCountLabel` 给出）。缺省不显示。 */
    max?: string
    /** 数值的不透明度（由 `statOpacityAt` 给出）。 */
    opacity: number
    /** PERFECT 标记的不透明度；缺省 = 不显示该标记。 */
    perfectOpacity?: number
    /** 数值元素的 testid（测试读它的文本、计算样式）。 */
    valueTestId?: string
    /** 整项的 testid（判定行，`results-breakdown-row-<slug>`）。 */
    rowTestId?: string
    /** 判定计数（`data-count`）与满数（`data-max`），46e 的断言读这两个属性。 */
    dataCount?: number
    dataMax?: number
  }

  let { header, headerColour, value, exclude, max, opacity, perfectOpacity, valueTestId, rowTestId, dataCount, dataMax }: Props = $props()
</script>

<div class="stat" data-testid={rowTestId}>
  <div class="stat-header" style:color={headerColour}>{header.toUpperCase()}</div>
  <div class="stat-line">
    <span class="stat-value" data-testid={valueTestId} data-count={dataCount} data-max={dataMax} style:opacity={opacity}><FixedWidthText text={value} {exclude} />{#if max !== undefined}<span class="stat-max"><FixedWidthText text={max} /></span>{/if}</span>
    {#if perfectOpacity !== undefined}
      <span class="stat-perfect" data-testid={valueTestId ? `${valueTestId}-perfect` : undefined} style:opacity={perfectOpacity}>PERFECT</span>
    {/if}
  </div>
</div>

<style>
  /* 尺寸单位（46c）：结算页在屏幕层，一个官方单位是全局 `--u`（见 `Results.svelte` 样式头注释），下面的长度一律 `calc(var(--u) * 单位数)`。 */
  .stat {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 0;
    flex: 1 1 0;
  }

  /* 标题小牌（官方 `StatisticDisplay.cs:48-68`）：高 12、全圆角、底色走令牌。 */
  .stat-header {
    box-sizing: border-box;
    align-self: stretch;
    height: calc(var(--u) * 12);
    border-radius: 999px;
    background: var(--stat-title-bg);
    color: var(--text-primary);
    font-size: calc(var(--u) * 12);
    font-weight: var(--font-weight-semibold);
    line-height: calc(var(--u) * 12);
    text-align: center;
    overflow: hidden;
    white-space: nowrap;
  }

  /* 数值行：数值在小牌下方居中（官方 `StatisticDisplay.cs:69-84` 的 `TopCentre`）；PERFECT 与数值同行，两者垂直居中对齐
   * （官方 `ComboStatistic.cs:54-61` 里计数与 PERFECT 都是 `CentreLeft`），不是底对齐。 */
  .stat-line {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: calc(var(--u) * 2);
    white-space: nowrap;
  }

  /* 数值（官方 `StatisticCounter.cs:21-22`）：20、字距 −2（Spacing 是单位值，不随字号换算）、等宽。 */
  .stat-value {
    font-size: calc(var(--u) * 20);
    line-height: 1;
    letter-spacing: 0; /* 121（C-02）：字距 −2 只落在数字格上，见下面 `.fw-cell` */
    color: var(--text-primary);
  }

  /* 满数（官方 `CounterStatistic.cs:56-66`）：12、等宽、字距 −2（同一个像素值，`CounterStatistic.cs:63`），底对齐（`flex-end` 与数值的底线齐）。 */
  .stat-max {
    font-size: calc(var(--u) * 12);
    letter-spacing: 0; /* 121（C-02）：字距 −2 只落在数字格上，见下面 `.fw-cell` */
    color: var(--text-secondary);
  }

  /* 121（C-02）：数字格 = 1.08ch 再扣官方字距 −2（两侧各 0.04ch − 1 单位的外边距；数值与满数同一个单位值，`StatisticCounter.cs:22`、`CounterStatistic.cs:63`），
   * 小数点、`%`、`/` 等不在格里的字符不扣字距、保持自然宽。理由同 `Results.svelte` 的 `.total-score`。照旧写法「62.50%」里小数点两侧只剩约 0.015em、`0%` 重叠，读起来像 6250%。
   * 同时去掉了原先的 `font-variant-numeric: tabular-nums`：定宽格已经让每个数字等宽（官方 `fixedWidth` 也没有这一层），叠上表格数字只是换了一套字形。 */
  .stat-value :global(.fw-cell) {
    margin-inline: calc(0.04ch + var(--u) * -1);
  }

  /* PERFECT（官方 `ComboStatistic.cs:59-68`）：数值右边 10，11、SemiBold，竖直渐变（颜色走令牌）。
   * impeccable `gradient-text` 提示在此保留：观感 parity 优先，官方就是渐变字（`ComboStatistic.cs:65` 的 `ColourInfo.GradientVertical`），票面明写「竖直渐变」。 */
  .stat-perfect {
    margin-left: calc(var(--u) * 10);
    font-size: calc(var(--u) * 11);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    letter-spacing: 0;
    background: linear-gradient(to bottom, var(--perfect-gradient-top), var(--perfect-gradient-bottom));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
</style>
