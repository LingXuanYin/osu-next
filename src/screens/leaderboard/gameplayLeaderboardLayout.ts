// 游玩内排行榜的显隐、展开与版式常量。出处（`pinned-b11b274d`）：
//   osu.Game/Screens/Play/HUD/DrawableGameplayLeaderboard.cs:52-78（尺寸、行距、重排动画）、:118-119（显隐与展开）、:142-185（滚动与顶底渐隐）
//   osu.Game/Screens/Play/HUD/DrawableGameplayLeaderboardScore.cs:28-47（行高、斜切宽、左层宽、弹性余量）、:297-309（颜色角色与加宽）、:355（右层宽）
// 单位都是官方的 DrawUnit（HUD 参考画布 1024 × 768 里的像素），组件里乘 `--gl-u` 换成屏幕像素。

/** `OsuGame.SHEAR.X`（`OsuGame.cs:113`）。 */
const SHEAR_X = 0.2
const PANEL_HEIGHT = 38
const ROW_SPACING = 2.5
const AVATAR_SIZE = PANEL_HEIGHT
const SHEAR_WIDTH = PANEL_HEIGHT * SHEAR_X
const ELASTIC_WIDTH_LENIENCE = 10
const FLOW_X = SHEAR_WIDTH + ELASTIC_WIDTH_LENIENCE
const REGULAR_LEFT_WIDTH = AVATAR_SIZE + AVATAR_SIZE / 2
const LEFT_EXTENSION = 20
const EXTENDED_LEFT_WIDTH = REGULAR_LEFT_WIDTH + LEFT_EXTENSION
const LEADERBOARD_WIDTH = 260 + FLOW_X
const LEADERBOARD_HEIGHT = 300

/** 浮点噪声（`38 * 0.2`）在这里收掉；官方是 float32，这些常量的实际精度远不到 1e-4。 */
function r(value: number): number {
  return Math.round(value * 1e4) / 1e4
}

export function leaderboardGeometry(): { width: number; height: number; flowX: number; rowHeight: number; rowSpacing: number; shear: number; avatarSize: number } {
  return { width: r(LEADERBOARD_WIDTH), height: LEADERBOARD_HEIGHT, flowX: r(FLOW_X), rowHeight: PANEL_HEIGHT, rowSpacing: ROW_SPACING, shear: SHEAR_X, avatarSize: AVATAR_SIZE }
}

export function rowTopUnits(index: number): number {
  return r(index * (PANEL_HEIGHT + ROW_SPACING))
}

/** `DrawableGameplayLeaderboard.cs:118`：`player.Configuration.ShowLeaderboard != false && (configVisibility.Value || AlwaysShown)`。
 *  本项目所有游玩（实况、回放、autoplay）的 `ShowLeaderboard` 都不是 false，所以这里只剩后半。 */
export function leaderboardVisible(input: { settingOn: boolean; alwaysShown: boolean }): boolean {
  return input.settingOn || input.alwaysShown
}

/** `DrawableGameplayLeaderboard.cs:119`：`!CollapseDuringGameplay || userPlayingState != Playing || holdingForHUD`。 */
export function leaderboardExpanded(input: { collapseDuringGameplay: boolean; playingState: 'playing' | 'break' | 'notPlaying'; holdingForHud: boolean }): boolean {
  return !input.collapseDuringGameplay || input.playingState !== 'playing' || input.holdingForHud
}

export type RowRole = 'first' | 'tracked' | 'default'

/** `DrawableGameplayLeaderboardScore.updatePanelState`（`:297-309`）：第 1 名（不管是不是本局）用第一名的颜色并加宽；其次本局用本局的颜色并加宽；其余默认。
 *  `HasQuit`（联机对手退出）与好友着色本项目没有对应物，不移植。 */
export function rowAppearance(input: { position: number; tracked: boolean }): { role: RowRole; extended: boolean } {
  if (input.position === 1) return { role: 'first', extended: true }
  if (input.tracked) return { role: 'tracked', extended: true }
  return { role: 'default', extended: false }
}

/** 一行里面板的几何：面板左移（`MoveToX`）、左层宽（`ResizeWidthTo`）、右层宽（展开 = 行宽 − 加宽左层 − 头像半径，折叠 = 头像半径，`:271-283`、`:355`）。
 *  面板宽 = 左层 + 右层（头像与右层各向左缩进头像半径，两处正好抵掉一个头像宽）。 */
export function panelGeometry(input: { expanded: boolean; extended: boolean }): { x: number; leftWidth: number; rightWidth: number; width: number } {
  const leftWidth = input.extended ? EXTENDED_LEFT_WIDTH : REGULAR_LEFT_WIDTH
  const rightWidth = input.expanded ? Math.max(0, LEADERBOARD_WIDTH - EXTENDED_LEFT_WIDTH - AVATAR_SIZE / 2) : AVATAR_SIZE / 2
  return { x: input.extended ? 0 : LEFT_EXTENSION, leftWidth, rightWidth: r(rightWidth), width: r(leftWidth + rightWidth) }
}

/** `DrawableGameplayLeaderboard.Update`（`:142-185`）：内容高 > 列表高才滚动，滚动目标让本局那行居中；顶部渐隐在没滚到头时才有，底部同理。 */
export function leaderboardScroll(input: { rowCount: number; trackedIndex: number; /** 39i：旧版 taiko 容器把高度改成 170（`TaikoLegacySkinTransformer.cs:72`）；省略 = 300。 */ height?: number }): { requiresScroll: boolean; scrollY: number; fadeTop: boolean; fadeBottom: boolean } {
  const height = input.height ?? LEADERBOARD_HEIGHT
  const flowHeight = input.rowCount * PANEL_HEIGHT + Math.max(0, input.rowCount - 1) * ROW_SPACING
  if (flowHeight <= height) return { requiresScroll: false, scrollY: 0, fadeTop: false, fadeBottom: false }
  const maxScroll = flowHeight - height
  const target = input.trackedIndex * (PANEL_HEIGHT + ROW_SPACING) + PANEL_HEIGHT / 2 - height / 2
  const scrollY = Math.min(Math.max(target, 0), maxScroll)
  return { requiresScroll: true, scrollY: r(scrollY), fadeTop: scrollY > 0, fadeBottom: scrollY < maxScroll }
}
