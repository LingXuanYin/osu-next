<script lang="ts">
  // 评级小牌（46g 裁定 3）：一个圆角色块，里面是评级字母，尺寸由父元素给（填满父元素）。
  // 从结算页准确率圈的徽章里抽出来，供以后复用。排行榜不改用它：官方排行榜的成绩行也不是 DrawableRank。

  interface Props {
    /** 显示的字母，由 `rankLetter`（`src/screens/resultsRank.ts`）给出。 */
    label: string
    /** 底色的 CSS 变量名，如 `--rank-s`；组件里拼成 `var(...)`。 */
    colourVar: string
  }

  let { label, colourVar }: Props = $props()
</script>

<span class="drawable-rank" style:background={`var(${colourVar})`}>{label}</span>

<style>
  .drawable-rank {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 800;
    color: var(--surface-1);
  }
</style>
