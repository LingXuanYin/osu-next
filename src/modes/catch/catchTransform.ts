// osu!pixel ↔ 画布像素换算（19f，从 `CatchPlayfieldRenderer.ts:227-258` **逐字抽出**，不 import pixi）。
// 抽出只为让 `argonAtlas.ts`（要按「CS0、1920×1080、DPR 2」算最大显示直径）与渲染器共用同一份换算，不再抄第二份。
// 2b 接线时渲染器改成 `import { computeTransform, toCanvas } from './catchTransform.ts'` 并 re-export（既有测试与
// `tests/helpers/catch19e-*.ts` 仍从渲染器 import 它们）。

import { PLAYFIELD_WIDTH } from './geometry.ts'

/** 官方 `CatchPlayfieldAdjustmentContainer` 的基准游戏区（`:20-21` `base_game_width/height`）与 playfield 占游戏区的比例（`:15` `playfield_size_adjust`）。 */
const GAME_AREA = { width: 1024, height: 768 } as const
const PLAYFIELD_SIZE_ADJUST = 0.8

/** 「Visible area」比游戏区高出的底部空间（`:24-26` `extra_bottom_space`；官方注释：给 CS 0 的最大接盘留位置，免得 5:4 这类比 4:3 更高的窗口里接盘被裁掉）。 */
const VISIBLE_AREA_EXTRA_BOTTOM = 200

/** 本模块自己的 osu!pixel↔画布像素换算——`src/engine/PlayfieldTransform.ts` 只导出 osu! 专属的
 *  `createOsuPlayfieldTransform`，没有 catch 的姊妹工厂（该文件头注释预留了这个扩展点，但落地
 *  属于 `src/engine/` 范围，本票文件所有权不包含它）。数值模型对照
 *  `CatchPlayfieldAdjustmentContainer`（0.8 box、4:3 fit）——**理由需要写进报告**：本应作为
 *  `createCatchPlayfieldTransform` 补在 `PlayfieldTransform.ts` 旁边，这里先在自己的文件里独立
 *  实现，等 leader 决定要不要挪过去。
 *
 *  19h-b：垂直锚点按官方 `CatchPlayfieldAdjustmentContainer.cs:55` 的 `Y = base_game_height * ((1 - playfield_size_adjust) / 4 * 3)`
 *  = 768 · 0.15 = **115.2**（游戏区单位，相对「Visible area」顶边）。此前这里是把 playfield 居中算出的 76.8（= (768 − 614.4) / 2）。
 *  推导：「Visible area」顶边 = 游戏区顶边（它居中、高 968、下移 100 ⇒ 顶边在 768 / 2 + 100 − 484 = 0）；「Playable area」贴它的顶边、下移 115.2、高 614.4；
 *  `ScalingContainer`（`:93-110`）锚在 Playable area 底边（729.6），上移 (384 − 340)·1.6 = 70.4 到 659.2 = 接盘线（osu y = 340）；
 *  osu y = 0 在 659.2 − 340·1.6 = 115.2。 */
export function computeTransform(canvasWidth: number, canvasHeight: number): { originX: number; originY: number; scale: number } {
  const gameScale = Math.min(canvasWidth / GAME_AREA.width, canvasHeight / GAME_AREA.height)
  const gameOffsetX = (canvasWidth - GAME_AREA.width * gameScale) / 2
  const gameOffsetY = (canvasHeight - GAME_AREA.height * gameScale) / 2

  const playfieldBoxWidth = GAME_AREA.width * PLAYFIELD_SIZE_ADJUST
  const playfieldOffsetXInGame = (GAME_AREA.width - playfieldBoxWidth) / 2
  const playfieldOffsetYInGame = GAME_AREA.height * ((1 - PLAYFIELD_SIZE_ADJUST) / 4 * 3)

  const contentScale = playfieldBoxWidth / PLAYFIELD_WIDTH
  const totalScale = contentScale * gameScale

  return {
    scale: totalScale,
    originX: gameOffsetX + playfieldOffsetXInGame * gameScale,
    originY: gameOffsetY + playfieldOffsetYInGame * gameScale,
  }
}

/** 官方「Visible area」（`CatchPlayfieldAdjustmentContainer.cs:38-48`）换算到画布：**只裁纵向**。
 *  官方原文：「limits vertical visibility of the playfield to ensure fairness between wide and tall resolutions (i.e. tall resolutions should not see more fruits).
 *  Note that the container still extends across the screen horizontally, so that hit explosions at the sides of the playfield do not get cut off.」
 *  高 = 768 + 200（`Height = base_game_height + extra_bottom_space`），居中后下移 100（`Y = extra_bottom_space / 2`）⇒ 顶边 = 游戏区顶边 = `gameOffsetY`，
 *  底边 = `gameOffsetY + (768 + 200)·gameScale`；横向 `RelativeSizeAxes = Axes.X` = 整个画布宽，不裁。
 *
 *  `clips`：这块区域是否真的会裁掉画布上的东西。只看顶边就够：底边在画布底边之上 ⇔ `gameOffsetY + 968·gameScale < canvasHeight = 768·gameScale + 2·gameOffsetY` ⇔ `gameOffsetY > 200·gameScale`，
 *  这蕴含 `gameOffsetY > 0`（顶边被裁）。4:3 及更宽的窗口上 `gameOffsetY = 0`、底边在画布之外 ⇒ `false`，渲染器据此不挂遮罩（零开销）；比 4:3 更高的窗口 `gameOffsetY > 0` ⇒ `true`。 */
export function computeVisibleArea(canvasWidth: number, canvasHeight: number): { top: number; bottom: number; clips: boolean } {
  const gameScale = Math.min(canvasWidth / GAME_AREA.width, canvasHeight / GAME_AREA.height)
  const gameOffsetY = (canvasHeight - GAME_AREA.height * gameScale) / 2
  const top = gameOffsetY
  const bottom = gameOffsetY + (GAME_AREA.height + VISIBLE_AREA_EXTRA_BOTTOM) * gameScale
  return { top, bottom, clips: top > VISIBLE_AREA_CLIP_EPSILON_PX }
}

/** 顶边小于它（画布 CSS px）就当作不裁：亚像素的残边不值得一个 stencil 通道。整数画布尺寸、宽于 4:3 的窗口上 `gameOffsetY` 实算恰为 0（本票对 h = 300…2200 逐个算过，没有残差），
 *  所以这只是保险。 */
const VISIBLE_AREA_CLIP_EPSILON_PX = 1e-3

export function toCanvas(t: { originX: number; originY: number; scale: number }, osuX: number, osuY: number): { x: number; y: number } {
  return { x: t.originX + osuX * t.scale, y: t.originY + osuY * t.scale }
}
