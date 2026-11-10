<script lang="ts">
  // 评级小牌（46g 裁定 3，brief 第 5 条）：照官方 `DrawableRank`（`osu.Game/Online/Leaderboards/DrawableRank.cs:20-65`）的结构，
  // 从结算页准确率圈的徽章里抽出来，供以后复用。排行榜不改用它：官方排行榜的成绩行也不是 DrawableRank。
  //
  // 尺寸：官方 `FillMode.Fit` + `FillAspectRatio = 2`，内容按 64×32 排版后等比缩进父元素。本仓的父元素是徽章盒 28×14
  // （官方 `RankBadge.cs:60` 的 `Size = (28, 14)`，同一个数），宽高比已经是 2，所以 Fit 在这一份用法里是恒等。
  // 下面所有尺寸都是「64×32 里的值 ÷ 32 × 高」，写成 `cqh`（相对本元素的高）。
  // 圆角：官方 `CircularContainer`，全圆角。
  // 底色：评级色（`colourVar`，本仓的 `--rank-*`）。
  // 字母（`DrawableRank.cs:49-61`）：字族用基础字族的令牌（`--font-family-rank`，46g 修复轮 C 裁定 4；官方 `OsuFont.Numeric`，`DrawableRank.cs:56`），字重 700（打包的最粗）；字号 25、字距 −3、上内边距 5；
  //   阴影黑 0.3、偏移 (0, 0.08)（官方 `ShadowColour`、`ShadowOffset`）。阴影用 `filter: drop-shadow`，画在字的下面，不压字。
  // 字母颜色（`:89-117`，按评级取）：X、S 金色竖直渐变；XH、SH 白到银蓝竖直渐变；A、B、C、D 各一色；颜色进令牌（`--rank-letter-*`，见 app.css）。
  // 三角纹（43n，D297；官方 `DrawableRank.cs:42-48`）：色底与字母之间铺一层 `Triangles`（v1）：深浅取评级色的 Darken(0.1) / Lighten(0.1)（RGB 乘 1/1.1 与 1.1，`Color4Extensions.cs:98-125`），
  // `Velocity = 0.25`，按官方的 64×32 排版（`unit` = 3.125cqh，与上面的字母尺寸同一个换算）。字体不用官方的 Venera：字族名指向 `ppy.osu.Game.Resources`，`CLAUDE.md`「素材版权边界」写明永不可抄。
  import { ScoreRank } from '../scoring/rank.ts'
  import { rankLetter } from '../screens/resultsRank.ts'
  import Triangles from '../shell/Triangles.svelte'

  interface Props {
    /** 评级：字母与字母颜色都由它决定（照官方 `DrawableRank(ScoreRank rank)`）。银色（XH/SH）由调用方传进银色的评级。 */
    rank: ScoreRank
    /** 底色的 CSS 变量名，如 `--rank-s`；组件里拼成 `var(...)`。 */
    colourVar: string
  }

  let { rank, colourVar }: Props = $props()

  const label = $derived(rankLetter(rank))

  /** 字母竖直渐变（`DrawableRank.cs:89-117`）。纯色的评级两端取同一个令牌。 */
  function letterGradient(r: ScoreRank): string {
    switch (r) {
      case ScoreRank.X:
      case ScoreRank.S:
        return 'linear-gradient(var(--rank-letter-gold-top), var(--rank-letter-gold-bottom))'
      case ScoreRank.XH:
      case ScoreRank.SH:
        return 'linear-gradient(var(--rank-letter-silver-top), var(--rank-letter-silver-bottom))'
      case ScoreRank.A:
        return 'linear-gradient(var(--rank-letter-a), var(--rank-letter-a))'
      case ScoreRank.B:
        return 'linear-gradient(var(--rank-letter-b), var(--rank-letter-b))'
      case ScoreRank.C:
        return 'linear-gradient(var(--rank-letter-c), var(--rank-letter-c))'
      case ScoreRank.D:
        return 'linear-gradient(var(--rank-letter-d), var(--rank-letter-d))'
      default:
        return 'linear-gradient(var(--rank-letter-f), var(--rank-letter-f))'
    }
  }
</script>

<span class="drawable-rank" style:background={`var(${colourVar})`}>
  <Triangles
    variant="v1"
    width={64}
    height={32}
    unit="3.125cqh"
    seed={rank}
    velocity={0.25}
    colourDark={`rgb(from var(${colourVar}) calc(r / 1.1) calc(g / 1.1) calc(b / 1.1))`}
    colourLight={`rgb(from var(${colourVar}) calc(r * 1.1) calc(g * 1.1) calc(b * 1.1))`}
  />
  <span class="drawable-rank-letter" style:background-image={letterGradient(rank)}>{label}</span>
</span>

<style>
  .drawable-rank {
    position: relative; /* 三角纹层是绝对定位：以本元素为参照，并被 overflow / 圆角裁剪 */
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border-radius: 999px;
    overflow: hidden;
    /* 字母的尺寸按本元素的高换算（cqh），所以本元素是尺寸容器。 */
    container-type: size;
  }

  .drawable-rank-letter {
    font-family: var(--font-family-rank);
    font-weight: var(--font-weight-bold, 700);
    font-size: 78.125cqh; /* 25 ÷ 32 */
    letter-spacing: -9.375cqh; /* −3 ÷ 32 */
    line-height: 1;
    padding-top: 15.625cqh; /* 5 ÷ 32；居中锚点下，字形向下移半个内边距 */
    white-space: nowrap;
    position: relative; /* 盖在三角纹上：三角纹是绝对定位，会压住不定位的内容 */
    color: transparent;
    /* 渐变盒取文字的行盒，不含内边距：内边距是版面位移，不是字形的一部分。盒含内边距时字形只占渐变的约 20%–76%，
       令牌里的顶色 #ffe7a8 在字上根本出不来（46g 第二阶段视觉第 2 轮，逐行量得）。 */
    background-origin: content-box;
    -webkit-background-clip: text;
    background-clip: text;
    filter: drop-shadow(0 0.25cqh 0 rgb(0 0 0 / 0.3)); /* 偏移 0.08 ÷ 32，黑 0.3，零模糊（官方的阴影是字形的一份副本） */
  }
</style>
