// osu!pixel ↔ 画布像素换算（19f，从 `CatchPlayfieldRenderer.ts:227-258` **逐字抽出**，不 import pixi）。
// 抽出只为让 `argonAtlas.ts`（要按「CS0、1920×1080、DPR 2」算最大显示直径）与渲染器共用同一份换算，不再抄第二份。
// 2b 接线时渲染器改成 `import { computeTransform, toCanvas } from './catchTransform.ts'` 并 re-export（既有测试与
// `tests/helpers/catch19e-*.ts` 仍从渲染器 import 它们）。

import { PLAYFIELD_WIDTH } from './geometry.ts'

/** 本模块自己的 osu!pixel↔画布像素换算——`src/engine/PlayfieldTransform.ts` 只导出 osu! 专属的
 *  `createOsuPlayfieldTransform`，没有 catch 的姊妹工厂（该文件头注释预留了这个扩展点，但落地
 *  属于 `src/engine/` 范围，本票文件所有权不包含它）。数值模型对照
 *  `CatchPlayfieldAdjustmentContainer`（0.8 box、4:3 fit）——**理由需要写进报告**：本应作为
 *  `createCatchPlayfieldTransform` 补在 `PlayfieldTransform.ts` 旁边，这里先在自己的文件里独立
 *  实现，等 leader 决定要不要挪过去。 */
export function computeTransform(canvasWidth: number, canvasHeight: number): { originX: number; originY: number; scale: number } {
  const GAME_AREA = { width: 1024, height: 768 }
  const PLAYFIELD_SIZE_ADJUST = 0.8

  const gameScale = Math.min(canvasWidth / GAME_AREA.width, canvasHeight / GAME_AREA.height)
  const gameOffsetX = (canvasWidth - GAME_AREA.width * gameScale) / 2
  const gameOffsetY = (canvasHeight - GAME_AREA.height * gameScale) / 2

  const playfieldBoxWidth = GAME_AREA.width * PLAYFIELD_SIZE_ADJUST
  const playfieldBoxHeight = GAME_AREA.height * PLAYFIELD_SIZE_ADJUST
  const playfieldOffsetXInGame = (GAME_AREA.width - playfieldBoxWidth) / 2
  const playfieldOffsetYInGame = (GAME_AREA.height - playfieldBoxHeight) / 2

  const contentScale = playfieldBoxWidth / PLAYFIELD_WIDTH
  const totalScale = contentScale * gameScale

  return {
    scale: totalScale,
    originX: gameOffsetX + playfieldOffsetXInGame * gameScale,
    originY: gameOffsetY + playfieldOffsetYInGame * gameScale,
  }
}

export function toCanvas(t: { originX: number; originY: number; scale: number }, osuX: number, osuY: number): { x: number; y: number } {
  return { x: t.originX + osuX * t.scale, y: t.originY + osuY * t.scale }
}
