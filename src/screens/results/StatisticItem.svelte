<script lang="ts">
  // 303：统计面板里的一项，照官方 `StatisticItemContainer`（外框、圆角、内距）与 `StatisticItemHeader`（标题与下划线）。
  // 数值在 `statisticsPanel.ts`；颜色取本仓令牌（下划线、外框），不抄官方的 hex。
  import type { Snippet } from 'svelte'

  interface Props {
    /** 标题（读屏与可见文字）。 */
    title: string
    /** 项目的测试挂钩（外框的 `data-testid`）。 */
    testid: string
    /** 项目内容（图或数值）。 */
    children: Snippet
  }

  let { title, testid, children }: Props = $props()
</script>

<section class="stat-item" data-testid={testid}>
  <div class="stat-item-header">
    <h2 class="stat-item-title">{title}</h2>
    <span class="stat-item-underline" aria-hidden="true"></span>
  </div>
  <div class="stat-item-content">{@render children()}</div>
</section>

<style>
  /* 外框：官方外层 `Padding = 5`（流间距 10 之外，两侧各 5）、内层 `Padding = 5`、圆角 10、纵向渐变（`StatisticItemContainer.cs:28`、`:38-43`、`:50`）。
   * 标题与内容是同一层的两个子项（`:51-62` 的 `Children` 并排放在同一个 `Container` 里），所以这里用单格网格叠放：
   * 内容从内层顶下 45 起（`:60` 的 `Top = 45`），不在标题下面再排一遍；图顶离项目顶 = 5 + 5 + 45 = 55。 */
  .stat-item {
    display: grid;
    box-sizing: border-box;
    margin: calc(var(--u) * 5) 0;
    padding: calc(var(--u) * 5);
    border-radius: calc(var(--u) * 10);
    background: linear-gradient(
      color-mix(in srgb, var(--gray-700) 80%, transparent),
      color-mix(in srgb, var(--gray-800) 95%, transparent)
    );
    text-align: left;
  }

  /* 标题：粗体 16，左右外边距 10、上 5、下 20（`StatisticItemHeader.cs:43-48`）。同层叠放（见上），宽度取文字宽：下划线是 `RelativeSizeAxes = X`
   * 放在 `AutoSizeAxes = Both` 的容器里（`:36-38`、`:58`），只和标题一样宽。 */
  .stat-item-header {
    grid-area: 1 / 1;
    align-self: start;
    justify-self: start;
    margin: calc(var(--u) * 5) calc(var(--u) * 10) calc(var(--u) * 20);
  }

  .stat-item-title {
    margin: 0;
    font-size: calc(var(--u) * 16);
    font-weight: 700;
    line-height: 1.25;
  }

  /* 下划线：高 2、距文字 4、横向铺满标题宽（`:58-62`）。颜色是本仓的青绿令牌（官方 `#66FFCC`，见 `app.css` 的「统计图色」段）。 */
  .stat-item-underline {
    display: block;
    height: calc(var(--u) * 2);
    margin-top: calc(var(--u) * 4);
    background: var(--stat-underline);
  }

  /* 内容：上内距 45、两侧与下 20（`StatisticItemContainer.cs:60`）；与标题同一格，后画，盖在标题上面（官方 `Children` 的顺序）。 */
  .stat-item-content {
    grid-area: 1 / 1;
    min-width: 0;
    padding: calc(var(--u) * 45) calc(var(--u) * 20) calc(var(--u) * 20);
  }
</style>
