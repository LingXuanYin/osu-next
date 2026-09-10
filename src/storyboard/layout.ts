// 纯几何/文件名计算，从 `StoryboardView.svelte` 抽出来单独可测——Svelte 组件本身没法用
// `node --test` 直接单测（需要挂载 DOM），但这里的两段逻辑都是与 DOM 无关的纯函数，
// 抽出来才能真正验证坐标换算与动画帧命名，而不是只能靠人眼截图。

export interface Canvas {
  readonly widthPx: number
  readonly heightPx: number
  readonly offsetX: number
  readonly offsetY: number
  readonly scale: number
  /** 精灵坐标系（固定 640×480，见下方 `computeCanvas` 文档）左上角相对容器的 x 偏移。 */
  readonly spriteOffsetX: number
}

const EMPTY_CANVAS: Canvas = { widthPx: 0, heightPx: 0, offsetX: 0, offsetY: 0, scale: 0, spriteOffsetX: 0 }

/**
 * 虚拟画布几何：对应官方 `DrawableStoryboard`（`Size=(640,480)`，
 * `Width = Height * (widescreen ? 16/9 : 4/3)`，`Anchor=Origin=Centre`，
 * `DrawScale = parentHeight/480`）与 `DrawableStoryboardLayer.LayerElementContainer`
 * （固定 `Size=(640,480)`、`Anchor=Origin=Centre`，挂在上面那个可能更宽的 aspect 画布里）。
 *
 * 精灵坐标（M/MX/MY 命令的 x）是相对**固定 640 宽**的内层容器，不是相对整个 aspect 画布——
 * 4:3 时两者恰好重合（640 = 480×4/3，`spriteOffsetX === offsetX`）；16:9 时内层容器比外层
 * 画布窄 ≈213 个故事板像素，左右各留 ≈106.7px 空白，`spriteOffsetX` 就是这段空白算进去后的
 * 实际左边界。
 */
export function computeCanvas(containerWidth: number, containerHeight: number, aspect: number): Canvas {
  if (containerHeight <= 0 || containerWidth <= 0) return EMPTY_CANVAS
  let heightPx = containerHeight
  let widthPx = heightPx * aspect
  if (widthPx > containerWidth) {
    widthPx = containerWidth
    heightPx = widthPx / aspect
  }
  const scale = heightPx / 480
  const offsetX = (containerWidth - widthPx) / 2
  const spriteOffsetX = offsetX + (widthPx - 640 * scale) / 2
  return { widthPx, heightPx, offsetX, offsetY: (containerHeight - heightPx) / 2, scale, spriteOffsetX }
}

/**
 * 对齐官方 `DrawableStoryboardAnimation.addFramesFromStoryboardSource` 里的
 * `getFramePath(i) => Animation.Path.Replace(".", $"{i}.")`——**每一帧都插入序号，含第 0 帧**
 * （`explode.png` 的第 0 帧文件名是 `explode0.png`，不是 `explode.png`），且 `.Replace` 命中
 * 字符串里**每一个** `.`（典型文件名只有一个扩展名点，等价于把序号插在扩展名前）。
 * 普通 Sprite（非 Animation）从不做这个替换——官方 `DrawableStoryboardSprite.load` 直接用
 * `Sprite.Path` 取纹理，不经过 `getFramePath`。
 */
export function framePath(path: string, isAnimation: boolean, frameIndex: number): string {
  if (!isAnimation) return path
  return path.replace(/\./g, `${frameIndex}.`)
}
