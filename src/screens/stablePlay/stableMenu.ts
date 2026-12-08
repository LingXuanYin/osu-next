// #198「对齐 stable」档 3：暂停层、失败层用皮肤图时的版式。纯函数，`GameplayMenu.svelte` 按它画。
//
// 依据 osu! wiki「Skinning/Interface」§Pause screen（官方 lazer 不从旧皮肤读这些）：
//   - `pause-overlay`：暂停时盖在压暗的游玩画面上，居中，**不拉伸**，整图高 768（小图四周透明、大图被裁）→ 按画面高度 / 768 等比缩放、居中。
//   - `fail-background`：失败时盖在压暗的游玩画面上，**拉伸铺满**。
//   - `pause-continue` 在 224 px 高、`pause-retry` 在 400 px 高（暂停与失败层）、`pause-back` 在 576 px 高，都是居中原点；高度是 768 高画面里的位置，这里换成画面高的比例。
// 选中的样子（stable 没有公开常量）：图放大 1.05、提亮 1.15、150 ms 缓出，自选值，只为让键盘与鼠标选中看得出来。
// 缺哪张图那一处用原生的样子：铺底与按钮各自独立；只要有一颗按钮有图，按钮就改用 stable 的位置（缺图的那颗在同一位置画原生按钮），否则按钮、标题、信息文字都保持原生版式。

import type { GameplayMenuKind } from '../gameplayPlayState.ts'
import type { MenuButtonId } from '../gameplayMenu.ts'
import type { StableImage, StablePlayKit } from './stablePlayKit.ts'

export type StableMenuSkin = Pick<StablePlayKit, 'pauseOverlay' | 'failBackground' | 'menuButtons'>

/** wiki 的「positioned at N px height」，768 高的画面。 */
const STABLE_BUTTON_Y_PX: Readonly<Record<MenuButtonId, number>> = { continue: 224, retry: 400, quit: 576 }
const STABLE_SCREEN_HEIGHT_PX = 768

export interface StableMenuButton {
  /** 皮肤图；`null` = 这颗缺图，画原生按钮。 */
  readonly image: StableImage | null
  /** 按钮中心在画面高度上的比例。 */
  readonly y: number
}

export interface StableMenuView {
  /** 按钮是否改用 stable 的位置（至少一颗有图）。 */
  readonly layout: boolean
  readonly background: { readonly image: StableImage; readonly fit: 'height' | 'stretch' } | null
  /** 与 `buttons` 同序；原生版式时全为 null。 */
  readonly buttons: readonly (StableMenuButton | null)[]
}

export function stableMenuView(skin: StableMenuSkin | undefined, kind: GameplayMenuKind, buttons: readonly MenuButtonId[]): StableMenuView {
  if (skin === undefined) return { layout: false, background: null, buttons: buttons.map(() => null) }
  const bgImage = kind === 'pause' ? skin.pauseOverlay : skin.failBackground
  const background = bgImage === null ? null : { image: bgImage, fit: kind === 'pause' ? ('height' as const) : ('stretch' as const) }
  const layout = buttons.some((id) => skin.menuButtons[id] !== null)
  return {
    layout,
    background,
    buttons: buttons.map((id) => (layout ? { image: skin.menuButtons[id], y: STABLE_BUTTON_Y_PX[id] / STABLE_SCREEN_HEIGHT_PX } : null)),
  }
}
