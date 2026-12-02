// 27-3a-1：回放设置面板（齿轮 + 展开面板）的纯函数与动画常量。
// 官方出处（pinned-b11b274d，回源读过）：
//   - osu.Game/Screens/Play/HUD/ReplaySettingsOverlay.cs:24-28（padding = 10，player_settings_width = 270，EXPANDED_WIDTH = 270 + 10 × 2）、
//     :97-98（只在齿轮右侧接收定位输入）、:100-117（鼠标移动时判定；Update 中仅已展开时复查）、:120-128（只看指针 x，闭区间；拖拽中保持展开）。
//   - osu.Game/Graphics/Containers/ExpandingContainer.cs:17（TRANSITION_DURATION = 500）。
//   - osu.Game/Screens/Play/HUD/ReplayOverlay.cs:19（fade_duration = 200），:54-60（显隐用 OutQuint）。

/** 展开后的宽度（官方单位）：270 + 10 × 2。ReplaySettingsOverlay.cs:24-28。名字里的 PX 是历史遗留；50a 起这是官方单位数，乘 HUD 单位（`hudLayout.ts` 的 `hudUnit`，CSS 的 `--hud-u`）才是屏幕像素。 */
export const EXPANDED_WIDTH_PX = 290
/** 展开、收起的过渡时长（毫秒）。ExpandingContainer.cs:17。 */
export const EXPAND_DURATION_MS = 500
/** 整个回放浮层显隐的淡入淡出时长（毫秒）。ReplayOverlay.cs:19。 */
export const OVERLAY_FADE_MS = 200

/**
 * 面板是否应展开（ReplaySettingsOverlay.cs:120-128）：指针 x 在 [cogLeftX, expandedRightX] 闭区间内，或正在拖拽（DraggedDrawable != null）。
 * expandedRightX 由调用方算成 ToScreenSpace(DrawWidth + EXPANDED_WIDTH_PX).X。
 * 调用的时机（鼠标移动时判定，以及 Update 中仅在已展开时复查，:100-117）属于接线，不在这里。
 */
export function expandedByPointerX(pointerX: number, cogLeftX: number, expandedRightX: number, dragging: boolean): boolean {
  if (dragging) return true
  return pointerX >= cogLeftX && pointerX <= expandedRightX
}

/**
 * 75：回放设置面板的展开状态 = 两个互相独立的状态 + 拖拽。
 *   · 悬停（`hovered`）：指针进入面板区就展开，离开就收起（面板区的几何见 `expandedByPointerX`；官方 `ReplaySettingsOverlay.cs:97-98`、`:120-128`）。
 *   · 钉住（`pinned`）：点一下齿轮钉住，钉住后指针移开也不收；再点一下取消钉住并收起。齿轮的标签与 `aria-expanded` 只跟钉住状态走。
 *   · 取消钉住时指针若还在面板区里（`hovered`），悬停展开被压住（`suppressed`），直到指针离开再进来——否则「再点一下」收不起来、标签却写「展开」。
 * 点击路径不读任何坐标：鼠标、触屏、键盘、读屏 / 语音控制发出的程序化点击都是同一个 `cogClick`。
 *
 * 与官方 `ExpandingContainer`（osu.Game `Graphics/Containers/ExpandingContainer.cs`，`pinned-b11b274d`；osu-framework 里没有这个类）对照：
 *   · 一致：悬停进入展开、离开收起（`:100-121`），展开 / 收起的宽度动画 500 ms OutQuint（`:17`、`:80-83`）；外部设 `Expanded`（这里是点击钉住）之后，移出不会再收起（`expandedByMouse`，`:68-72`、`:114-120`）；
 *     取消展开后不会在指针没离开的情况下自己再展开（`lastMouseInBounds` 只在进出时触发，`:92-97`）——对应这里的 `suppressed`。
 *   · 偏离：官方 `ReplaySettingsOverlay` 把 `ExpandOnHover` 关掉、自己按指针 x 判（`:31`、`:100-128`），点齿轮是 `Expanded.Toggle()`（`:76`），没有「钉住」这个独立状态，
 *     所以指针在齿轮上点一下会把悬停展开的面板切回收起，要等下一次鼠标移动才再展开；本仓把点击记成钉住、不再与悬停打架。悬停的区域仍按官方的 x 规则（右缘整条竖带），不改。
 */
export interface CogState {
  readonly pinned: boolean
  readonly hovered: boolean
  readonly suppressed: boolean
}

export const COG_INITIAL: CogState = { pinned: false, hovered: false, suppressed: false }

/** 指针进入 / 离开面板区（由调用方用事件自带的坐标按 `expandedByPointerX` 判）。 */
export function cogHover(s: CogState, inside: boolean): CogState {
  if (s.hovered === inside) return s
  return { pinned: s.pinned, hovered: inside, suppressed: inside ? s.suppressed : false }
}

/** 点齿轮（任何来源）：未钉住 → 钉住；已钉住 → 取消钉住并收起（指针还在面板区里就压住悬停展开）。 */
export function cogClick(s: CogState): CogState {
  if (s.pinned) return { pinned: false, hovered: s.hovered, suppressed: s.hovered }
  return { pinned: true, hovered: s.hovered, suppressed: false }
}

/** 面板是否展开：钉住，或悬停（没被压住），或正在拖滑块（`ReplaySettingsOverlay.cs:126-127`）。 */
export function cogExpanded(s: CogState, dragging: boolean): boolean {
  return s.pinned || (s.hovered && !s.suppressed) || dragging
}
