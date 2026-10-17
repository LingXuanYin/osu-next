// 每种 catch 物件的 Argon 外观由什么组成（19f-b）：选定部件表、随机量、tint、tile，以及 kind 到 piece 的映射。
// 纯数据 + 纯函数，不 import pixi（Pixi 侧的精灵池在 `CatchPlayfieldRenderer.ts`）。

import { argonBlobTileKey, ARGON_DISC_KEY, ARGON_FLARE_LINE_KEY, ARGON_HALO_GLOW_KEY, ARGON_HALO_RING_KEY, type ArgonTileKey } from './argonAtlas.ts'
import { argonPartSeedIndex, argonPieceParts, argonPieceRandom, type ArgonPart, type ArgonPieceKind, type ArgonPieceRandom } from './argonPieces.ts'
import { catchRandomSeed } from './catchOuterTransform.ts'
import type { CatchObjectState } from './CatchRuleset.ts'

export type CatchKindName = CatchObjectState['kind']

/** `CatchObjectState['kind']` → Argon piece（tinyDroplet 用 droplet 的 piece，官方 `DrawableTinyDroplet` 只改 `ScaleFactor`）。 */
export function argonPieceKindOf(kind: CatchKindName): ArgonPieceKind {
  switch (kind) {
    case 'fruit':
      return 'fruit'
    case 'banana':
      return 'banana'
    case 'droplet':
    case 'tinyDroplet':
      return 'droplet'
  }
}

/** 官方 `Catcher.DEFAULT_HYPER_DASH_COLOUR`（(255, 0, 0)）：Argon 的 hyper 边**不吃**皮肤色（`ArgonFruitPiece.cs:78-88` 用的是这个常量）。 */
export const ARGON_HYPER_BORDER_TINT = 0xff0000

export interface ArgonLookColours {
  /** `accent`：连击色 / 香蕉固定色（`texturedKindColour` 的同一份取色，Argon 与贴图路径共用）。 */
  readonly accent: number
}

/** 部件的 tint 颜色。`accent` 取物件的 `AccentColour`（`ArgonFruitPiece.cs:96-100` 只染 `layers` 里的三层）；
 *  白点与香蕉光晕恒白；hyper 边恒为默认 hyper 色。 */
export function argonPartTint(part: ArgonPart, colours: ArgonLookColours): number {
  switch (part.tint) {
    case 'accent':
      return colours.accent
    case 'white':
      return 0xffffff
    case 'hyper':
      return ARGON_HYPER_BORDER_TINT
  }
}

/** 部件用图集里的哪个 tile：blob 按 (inner radius, 形状下标)，其余是各自唯一的支持 tile。 */
export function argonPartTileKey(part: ArgonPart, random: ArgonPieceRandom): ArgonTileKey {
  switch (part.tile.kind) {
    case 'blob':
      return argonBlobTileKey(part.tile.innerRadius, argonPartSeedIndex(part, random))
    case 'disc':
      return ARGON_DISC_KEY
    case 'haloGlow':
      return ARGON_HALO_GLOW_KEY
    case 'haloRing':
      return ARGON_HALO_RING_KEY
    case 'flareLine':
      return ARGON_FLARE_LINE_KEY
  }
}

export interface ArgonLook {
  readonly pieceKind: ArgonPieceKind
  readonly parts: readonly ArgonPart[]
  readonly random: ArgonPieceRandom
}

/** 一个物件的 Argon 外观：随机量全部由 `RandomSeed = trunc(StartTime)` 经 `statelessRng` 派生（裁定 8）。 */
export function argonLook(kind: CatchKindName, objectTimeMs: number): ArgonLook {
  const pieceKind = argonPieceKindOf(kind)
  return { pieceKind, parts: argonPieceParts(pieceKind), random: argonPieceRandom(pieceKind, catchRandomSeed(objectTimeMs)) }
}
