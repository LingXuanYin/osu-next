// 43p（DEBTS D80）：选歌页排行榜「斜切列表 + 成绩卡」的版式数字与响应规则。
//
// 官方出处（`pinned-b11b274d`，只读参照树）。「单位」= 选歌页单位 u（`songSelectLayout.ts` 的 `--ss-u`），官方这些
// 数字都写在选歌页那一层缩放空间里，所以直接乘 u 即可：
//
//   `osu.Game/Screens/Select/BeatmapLeaderboardWedge.cs`
//     :44        SPACING_BETWEEN_SCORES = 4
//     :116       scoresScroll.Shear = OsuGame.SHEAR（0.2，`OsuGame.cs:113`）；:115 ScrollbarVisible = false
//     :121-129   scoresContainer.Padding = { Top = 5, Left = 80, Bottom = BeatmapLeaderboardScore.HEIGHT * 3 }
//     :327       d.Y = (HEIGHT + SPACING_BETWEEN_SCORES) * i；:331 d.Shear = Vector2.Zero
//     :322,335-339,358  进场：首张延迟 200 ms（:322），每张再 +30 ms（:358）；FadeOut().MoveToX(-20) → FadeIn(300, OutQuint) + MoveToX(0, 300, OutQuint)
//     :208-216   PopIn / PopOut 都是整块 FadeIn/FadeOut(300, OutQuint)
//     :384-408   clearScores：每张旧卡 MoveToX(-10, 120, Out) + FadeOut(120, Out)（:395-396），只在视口内的卡片之间每张 +20 ms（:401-402）
//     :455-503   UpdateAfterChildren：顶 / 底渐隐（判据 :464,471-472，透明度 :489-490）
//     :429       Retrieving 状态 250 ms 之后才显示 LoadingLayer
//     :449-450   占位：ScaleTo(0.8) → ScaleTo(1, 900, OutQuint)，FadeInFromZero(300, OutQuint)
//   `osu.Game/Screens/Select/BeatmapLeaderboardScore.cs`
//     :46        HEIGHT = 50
//     :84-92     expanded_right_content_width = 200、grade_width = 35、username_min_width = 120、
//                statistics_regular_min_width = 165、statistics_compact_min_width = 90、rank_label_width = 40、
//                corner_radius = 10、transition_duration = 200
//     :122-129   ReceivePositionalInputAt：命中矩形上下各外扩 SPACING_BETWEEN_SCORES / 2
//     :493       ScoreDisplayMode = Standardised 时 rightContent.Width = 170（默认值见 `OsuConfigManager.cs:160`）
//     :596-608   getCurrentDisplayMode：按卡片自身宽度分 Full / Regular / Compact / Minimal 四档
//     :573-591   各档对统计块（COMBO / ACCURACY）与排名列的处理
//
// 这里只放纯数字与纯函数；DOM / CSS 在 `LeaderboardPanel.svelte`，那边通过 `leaderboardCssVars()` 把这些数字写成
// CSS 自定义属性，样式里不再出现第二份。

/** `BeatmapLeaderboardScore.cs:46`。 */
export const CARD_HEIGHT_UNITS = 50
/** `BeatmapLeaderboardWedge.cs:44`。 */
export const CARD_SPACING_UNITS = 4
/** `BeatmapLeaderboardWedge.cs:123`。 */
export const LIST_PADDING_TOP_UNITS = 5
/** `BeatmapLeaderboardWedge.cs:125`：左内边距「抵消斜切」。 */
export const LIST_PADDING_LEFT_UNITS = 80
/** `BeatmapLeaderboardWedge.cs:128`：底部留 3 张卡高。 */
export const LIST_PADDING_BOTTOM_UNITS = CARD_HEIGHT_UNITS * 3
/** `OsuGame.cs:113` `SHEAR = new Vector2(0.2f, 0)`；列表的斜切因子（`BeatmapLeaderboardWedge.cs:116`）。样式里读的是同值的设计令牌 `--shear-factor`（`app.css:366`）。 */
export const LIST_SHEAR = 0.2
/** `BeatmapLeaderboardScore.cs:91`。 */
export const CARD_CORNER_RADIUS_UNITS = 10
/** `BeatmapLeaderboardScore.cs:89`。 */
export const RANK_LABEL_WIDTH_UNITS = 40
/** `BeatmapLeaderboardScore.cs:85`：右侧彩色评级列的宽。 */
export const GRADE_WIDTH_UNITS = 35
/** `BeatmapLeaderboardScore.cs:493`（Standardised，默认）。 */
export const RIGHT_CONTENT_WIDTH_UNITS = 170
/** `BeatmapLeaderboardScore.cs:84`（Classic 的宽；四档阈值里用的也是这个数）。 */
export const EXPANDED_RIGHT_CONTENT_WIDTH_UNITS = 200
/** `BeatmapLeaderboardScore.cs:86`。 */
export const USERNAME_MIN_WIDTH_UNITS = 120
/** `BeatmapLeaderboardScore.cs:87`。 */
export const STATISTICS_REGULAR_MIN_WIDTH_UNITS = 165
/** `BeatmapLeaderboardScore.cs:88`。 */
export const STATISTICS_COMPACT_MIN_WIDTH_UNITS = 90
/** `BeatmapLeaderboardScore.cs:92`（悬停高亮的渐变时长，OutQuint）。 */
export const HOVER_TRANSITION_MS = 200
/** `BeatmapLeaderboardScore.cs:126`：命中矩形上下各外扩 `SPACING_BETWEEN_SCORES / 2`，相邻两张卡的命中区首尾相接，卡缝里没有死区。 */
export const HIT_SLOP_UNITS = CARD_SPACING_UNITS / 2

/** `BeatmapLeaderboardWedge.cs:322`。 */
export const ENTRANCE_FIRST_DELAY_MS = 200
/** `BeatmapLeaderboardWedge.cs:358`。 */
export const ENTRANCE_STEP_MS = 30
/** `BeatmapLeaderboardWedge.cs:338-339`。 */
export const ENTRANCE_DURATION_MS = 300
/** `BeatmapLeaderboardWedge.cs:336`。 */
export const ENTRANCE_START_OFFSET_UNITS = -20
/** `BeatmapLeaderboardWedge.cs:395-396`：退场 `FadeOut(120, Out)`。 */
export const EXIT_DURATION_MS = 120
/** `BeatmapLeaderboardWedge.cs:395`：退场 `MoveToX(-10, 120, Out)`。 */
export const EXIT_SHIFT_UNITS = -10
/** `BeatmapLeaderboardWedge.cs:401-402`：视口内的旧卡之间每张再 +20 ms。 */
export const EXIT_STEP_MS = 20
/** `BeatmapLeaderboardWedge.cs:208-216`。 */
export const WEDGE_FADE_MS = 300
/** `BeatmapLeaderboardWedge.cs:429`。 */
export const LOADING_SHOW_DELAY_MS = 250
/** `BeatmapLeaderboardWedge.cs:450`。 */
export const PLACEHOLDER_FADE_MS = 300
/** `BeatmapLeaderboardWedge.cs:449`。 */
export const PLACEHOLDER_SCALE_MS = 900
/** `BeatmapLeaderboardWedge.cs:449`。 */
export const PLACEHOLDER_START_SCALE = 0.8
/** `BeatmapLeaderboardScore.cs:588`：Compact 档统计块缩到 0.8。 */
export const COMPACT_STATISTICS_SCALE = 0.8

// ---- 顶 / 底渐隐（`BeatmapLeaderboardWedge.cs:455-503`）----
//
// 官方逐卡给 `Colour` 一个纵向渐变，不是给视口一个遮罩。本站用视口遮罩近似（顶部那一半早已如此），遮罩的几何由下面
// 官方公式在「最坏情形」下的取值导出：
//   顶：`fadeTop = scroll + min(HEIGHT, log10(scroll + 1) · HEIGHT)`，跨过 `fadeTop` 的卡片顶点透明度 `1 - (fadeTop - topY) / HEIGHT`，
//       落到视口上沿时 ≈ 0 ⇒ 视口上沿 0 → 往下 HEIGHT（50）渐变到不透明（`FADE_TOP_LENGTH_UNITS`）。
//   底：`fadeBottom = scroll + 视口高`（没有顶部那个 + log 偏移），跨过它的卡片底顶点透明度 `1 - d / HEIGHT`（d = 卡下沿越过视口下沿的量，
//       0..HEIGHT），而卡片上沿恒为 1，所以视口下沿处的透明度是 `1 - (d / H) · ((H - d) / H)`，在 d = H / 2 取最小值 0.75。
//       ⇒ 视口下沿往上 HEIGHT / 2（25）渐变到 0.75（`FADE_BOTTOM_LENGTH_UNITS` / `FADE_BOTTOM_EDGE_ALPHA`）。底部的渐隐就是这么轻——不对称是官方的。
/** `BeatmapLeaderboardWedge.cs:459,464`：顶部渐隐带的长度上限 = HEIGHT。 */
export const FADE_TOP_LENGTH_UNITS = CARD_HEIGHT_UNITS
/** 由 `:489-490` 推出：渐隐只发生在最后露出的半张卡高度内。 */
export const FADE_BOTTOM_LENGTH_UNITS = CARD_HEIGHT_UNITS / 2
/** 由 `:489-490` 推出：视口下沿处透明度的下限（`1 - 1/4`）。 */
export const FADE_BOTTOM_EDGE_ALPHA = 0.75

/**
 * 底部渐隐要不要启用——官方 `:471` `requireBottomFade = bottomY >= fadeBottom`：只要有一张卡的下沿到达或越过视口下沿。
 * 卡片按 `LIST_PADDING_TOP + (HEIGHT + SPACING) · i + HEIGHT` 排布，最大的是最后一张，所以只看它。
 * 滚到底时视口下沿落在底部 150 的留白里，最后一张完整、不渐隐。入参都是单位（不是像素）。
 */
export function bottomFadeActive(scrollTopUnits: number, viewportHeightUnits: number, cardCount: number): boolean {
  if (cardCount <= 0) return false
  const lastBottom = LIST_PADDING_TOP_UNITS + cardTopUnits(cardCount - 1) + CARD_HEIGHT_UNITS
  return lastBottom >= scrollTopUnits + viewportHeightUnits
}

/**
 * 列表底部需要留多少下边距（单位）。官方是常数 3 张卡高（`BeatmapLeaderboardWedge.cs:124-128` 的注释：「保证最后一项的整个宽度
 * 在斜切之后仍在屏幕上」），它在列表视口不太高时成立；本站让列表填满宿主剩余高度（官方 `RelativeSizeAxes.Both`，`:105,114`），
 * 视口高度不再固定在 400 单位，所以这里按斜切位移把官方的推理写成公式：
 *   斜切以列表左上角为原点，视口内纵坐标 y 处的内容被推到 `x' = x - SHEAR · y`。滚到底时最后一张卡的下沿在视口内
 *   `viewport - padding`，它的左沿在 `LEFT - SHEAR · (viewport - padding)`，这个值要 ≥ -edge（宿主左侧还有 `edge` 的屏幕边距，
 *   再往左才被裁），所以 `padding ≥ viewport - (LEFT + edge) / SHEAR`。
 * 官方的 150 是下限（`viewport ≤ (80 + edge) / 0.2 + 150` 时它已经够，没有边距时即 550）；视口更高才按公式加大。
 */
export function bottomPaddingUnits(viewportUnits: number, edgeUnits: number): number {
  if (!Number.isFinite(viewportUnits)) return LIST_PADDING_BOTTOM_UNITS
  return Math.max(LIST_PADDING_BOTTOM_UNITS, viewportUnits - (LIST_PADDING_LEFT_UNITS + Math.max(0, edgeUnits)) / LIST_SHEAR)
}

export type CardDisplayMode = 'minimal' | 'compact' | 'regular' | 'full'

/**
 * `BeatmapLeaderboardScore.getCurrentDisplayMode`（`:596-608`）。入参是**卡片自身**的宽度（单位）：
 * 卡片宽 = 列表宽 − 左内边距 80（`LIST_PADDING_LEFT_UNITS`），不含斜切造成的偏移。
 */
export function cardDisplayMode(cardWidthUnits: number): CardDisplayMode {
  if (cardWidthUnits >= USERNAME_MIN_WIDTH_UNITS + STATISTICS_REGULAR_MIN_WIDTH_UNITS + EXPANDED_RIGHT_CONTENT_WIDTH_UNITS + RANK_LABEL_WIDTH_UNITS) return 'full'
  if (cardWidthUnits >= USERNAME_MIN_WIDTH_UNITS + STATISTICS_REGULAR_MIN_WIDTH_UNITS + EXPANDED_RIGHT_CONTENT_WIDTH_UNITS) return 'regular'
  if (cardWidthUnits >= USERNAME_MIN_WIDTH_UNITS + STATISTICS_COMPACT_MIN_WIDTH_UNITS + EXPANDED_RIGHT_CONTENT_WIDTH_UNITS) return 'compact'
  return 'minimal'
}

/** 列表（含左内边距）宽 → 卡片宽（单位）。`uPx <= 0` 或非有限值时没有可靠的单位，返回 `NaN`。 */
export function cardWidthUnits(listWidthPx: number, uPx: number): number {
  if (!Number.isFinite(listWidthPx) || !Number.isFinite(uPx) || uPx <= 0) return Number.NaN
  return listWidthPx / uPx - LIST_PADDING_LEFT_UNITS
}

/** `BeatmapLeaderboardWedge.cs:395,401-402`：视口内第 `visibleIndex` 张旧卡（从 0 起）的退场延迟。 */
export function exitDelayMs(visibleIndex: number): number {
  return EXIT_STEP_MS * visibleIndex
}

/** `BeatmapLeaderboardWedge.cs:322,358`：第 `index` 张卡（从 0 起）的进场延迟。 */
export function entranceDelayMs(index: number): number {
  return ENTRANCE_FIRST_DELAY_MS + ENTRANCE_STEP_MS * index
}

/** `BeatmapLeaderboardWedge.cs:327`：第 `index` 张卡顶边相对列表内容区（不含上内边距）的 y。 */
export function cardTopUnits(index: number): number {
  return (CARD_HEIGHT_UNITS + CARD_SPACING_UNITS) * index
}

/** 滚动内容总高（含上下内边距）：`count` 张卡、相邻之间 `CARD_SPACING_UNITS`，末尾不留间距（官方的
 *  `AutoSizeAxes.Y` 取最后一个子项的 `Y + HEIGHT`）。 */
export function scrollContentHeightUnits(count: number): number {
  const cards = count <= 0 ? 0 : cardTopUnits(count - 1) + CARD_HEIGHT_UNITS
  return LIST_PADDING_TOP_UNITS + cards + LIST_PADDING_BOTTOM_UNITS
}

/**
 * 把上面的数字写成 CSS 自定义属性（`--lb-*`，值是**无单位的单位数**，样式里再 `calc(var(--u) * var(--lb-…))`）。
 * 时长写成带 `ms` 的值。面板把它塞进根节点的 `style`，所以版式数字只有这一处出处。
 */
export function leaderboardCssVars(): string {
  const entries: [string, string | number][] = [
    ['--lb-card-h', CARD_HEIGHT_UNITS],
    ['--lb-card-gap', CARD_SPACING_UNITS],
    ['--lb-pad-top', LIST_PADDING_TOP_UNITS],
    ['--lb-pad-left', LIST_PADDING_LEFT_UNITS],
    ['--lb-pad-bottom', LIST_PADDING_BOTTOM_UNITS],
    ['--lb-radius', CARD_CORNER_RADIUS_UNITS],
    ['--lb-rank-w', RANK_LABEL_WIDTH_UNITS],
    ['--lb-grade-w', GRADE_WIDTH_UNITS],
    ['--lb-right-w', RIGHT_CONTENT_WIDTH_UNITS],
    ['--lb-hover-ms', `${HOVER_TRANSITION_MS}ms`],
    ['--lb-in-delay0', `${ENTRANCE_FIRST_DELAY_MS}ms`],
    ['--lb-in-step', `${ENTRANCE_STEP_MS}ms`],
    ['--lb-in-ms', `${ENTRANCE_DURATION_MS}ms`],
    ['--lb-in-dx', ENTRANCE_START_OFFSET_UNITS],
    ['--lb-out-ms', `${EXIT_DURATION_MS}ms`],
    ['--lb-out-step', `${EXIT_STEP_MS}ms`],
    ['--lb-out-dx', EXIT_SHIFT_UNITS],
    ['--lb-hit-slop', HIT_SLOP_UNITS],
    ['--lb-fade-top-len', FADE_TOP_LENGTH_UNITS],
    ['--lb-fade-bottom-len', FADE_BOTTOM_LENGTH_UNITS],
    ['--lb-fade-bottom-alpha', FADE_BOTTOM_EDGE_ALPHA],
    ['--lb-pop-ms', `${WEDGE_FADE_MS}ms`],
    ['--lb-ph-fade-ms', `${PLACEHOLDER_FADE_MS}ms`],
    ['--lb-ph-scale-ms', `${PLACEHOLDER_SCALE_MS}ms`],
    ['--lb-ph-scale0', PLACEHOLDER_START_SCALE],
    ['--lb-compact-scale', COMPACT_STATISTICS_SCALE],
  ]
  return entries.map(([name, value]) => `${name}:${value}`).join(';')
}
