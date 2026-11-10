// 43r：右键菜单的落点与官方尺寸。`ContextMenu.svelte`（43r 建、43v 复用）读这里的数；规则表在
// `.scratch/rebuild/lane-reports-2026-10-01/43r-evidence/official-rules.md`。
//
// 落点：framework `ContextMenuContainer.UpdateAfterChildren`（`osu-framework` @ `pinned-framework-2026.629.0`，
// `osu.Framework/Graphics/Cursor/ContextMenuContainer.cs:107-133`）。菜单左上角落在指针处（类注释写「右下角为原点」，`:119-133` 的代码实际是左上角）；
// 右 / 下越界就往回移越界量，移动量最多一个菜单宽 / 高；随后左 / 上为负时往回补，同样最多一个菜单宽 / 高。

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export interface MenuPlacement {
  readonly left: number
  readonly top: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function placeContextMenu(pointer: Point, menu: Size, viewport: Size): MenuPlacement {
  let x = pointer.x
  let y = pointer.y
  const overflowX = x + menu.width - viewport.width
  const overflowY = y + menu.height - viewport.height
  if (overflowX > 0) x -= clamp(overflowX, 0, menu.width)
  if (overflowY > 0) y -= clamp(overflowY, 0, menu.height)
  if (x < 0) x += clamp(-x, 0, menu.width)
  if (y < 0) y += clamp(-y, 0, menu.height)
  return { left: x, top: y }
}

/** 菜单项的语气：官方 `OsuMenuItem.Type`（`MenuItemType`）。标准 = 白字，Highlighted = 黄字，Destructive = 红字（`DrawableOsuMenuItem.cs:94-104`）。 */
export type ContextMenuTone = 'standard' | 'highlighted' | 'destructive'

/** 一项菜单。`id` 是调用方认项用的稳定键（`ContextMenu.svelte` 的 `onSelect(id)` 把它交回去），也是测试钩子的后缀。 */
export interface ContextMenuItem {
  readonly kind: 'item'
  readonly id: string
  readonly label: string
  readonly tone: ContextMenuTone
}

/** 官方 `OsuMenuItemSpacer`：一条细分隔线，不可聚焦、不可点（`OsuMenu.cs:132-150`）。 */
export interface ContextMenuSpacer {
  readonly kind: 'spacer'
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSpacer
