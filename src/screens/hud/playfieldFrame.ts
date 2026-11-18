// 248：`Playfield.json` 外框（`ArgonHud.measurePlayfield`）的量取。
// 量布局坐标，不量 `getBoundingClientRect`：后者带祖先的变换（`.hud` 的入场缩放 0.7、失败演出的缩放），根节点缩着、舞台不缩（两者是兄弟子树）时
// 比值就是错的，而 `ResizeObserver` 不会因变换重量，错值会留到下一次布局尺寸变化。`offsetLeft` / `offsetWidth` 这一族不受任何变换影响。

import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'

/** 元素在文档里的布局盒（布局像素，不含任何变换）。 */
export interface LayoutBox {
  left: number
  top: number
  width: number
  height: number
}

/** `offsetParent` 链上用到的那几个字段（便于单测给假元素）。 */
export interface OffsetNode {
  offsetLeft: number
  offsetTop: number
  offsetWidth: number
  offsetHeight: number
  clientLeft: number
  clientTop: number
  /** DOM 里是 `Element | null`；这里只要求沿链能读到上面那几个字段。 */
  offsetParent: object | null
}

/** 沿 `offsetParent` 链累加 `offsetLeft` / `offsetTop`（含各层边框），得到文档里的布局位置。 */
export function layoutBoxOf(el: OffsetNode): LayoutBox {
  let left = 0
  let top = 0
  for (let node: OffsetNode | null = el; node; node = node.offsetParent as OffsetNode | null) {
    left += node.offsetLeft
    top += node.offsetTop
    const parent = node.offsetParent as OffsetNode | null
    if (parent) {
      left += parent.clientLeft
      top += parent.clientTop
    }
  }
  return { left, top, width: el.offsetWidth, height: el.offsetHeight }
}

/**
 * 游玩区在根节点里的外框，CSS 的 `left/top/width/height` 百分比（相对根节点的布局盒）。
 * osu：playfield 边框那 512 × 384（`OsuPlayfield.cs:51`）；其余玩法用整个游玩舞台（偏离，见规则表）。
 * 根节点或舞台还没有布局尺寸时返回 null（保持上一次的值）。
 */
export function playfieldFrameStyle(root: LayoutBox, stage: LayoutBox & { clientWidth: number; clientHeight: number }, osu: boolean): string | null {
  if (root.width <= 0 || root.height <= 0 || stage.clientWidth <= 0) return null
  let left = stage.left - root.left
  let top = stage.top - root.top
  let width = stage.width
  let height = stage.height
  if (osu) {
    const transform = createOsuPlayfieldTransform(stage.clientWidth, stage.clientHeight)
    const a = transform.toCanvas(0, 0)
    const b = transform.toCanvas(512, 384)
    left += a.x
    top += a.y
    width = b.x - a.x
    height = b.y - a.y
  }
  return `left:${(left / root.width) * 100}%;top:${(top / root.height) * 100}%;width:${(width / root.width) * 100}%;height:${(height / root.height) * 100}%`
}
