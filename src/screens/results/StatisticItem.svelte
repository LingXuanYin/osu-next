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
  /* 外框：官方外层 `Padding = 5`（流间距 10 之外，两侧各 5）、内层 `Padding = 5`、圆角 10、纵向渐变（`StatisticItemContainer.cs:38-43`）。 */
  .stat-item {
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

  /* 标题：粗体 16，左右外边距 10、上 5、下 20（`StatisticItemHeader.cs:43-48`）。 */
  .stat-item-header {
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

  /* 内容：上内距 45、两侧与下 20（`StatisticItemContainer.cs:60`）。 */
  .stat-item-content {
    padding: calc(var(--u) * 45) calc(var(--u) * 20) calc(var(--u) * 20);
  }
</style>
