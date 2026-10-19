// 22h-2：可见性类 mod 的测试钩子（四个渲染器共用同一个名字与形状）。
//
// 纪律同 `CatchPlayfieldRenderer.ts` 的 `__owCatch*`：只读、零产品调用点（产品里除安装 / 卸载外没有任何读取方：渲染器构造函数调
// `installVisibilityHook`，`dispose()` 调它返回的卸载函数，成对；`grep -rn __owVisibility src/` 只命中本文件与各渲染器 `visibilitySnapshot`
// 的注释）；读数来自真实 Pixi 状态（精灵的 `alpha`、`position`），不是公式副本。22h-4 的 E1–E6 读这个钩子。
//
// 命名：`window.__owVisibility()` → `VisibilitySnapshot`。

import type { RulesetId } from '../../beatmap/types.ts'
import type { CoverSnapshot } from './coverMask.ts'
import type { FlashlightSnapshot } from './flashlightField.ts'

/** 画布像素里的矩形（读自 Pixi 世界包围盒）。 */
export interface DrumRollPixelRect {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/**
 * taiko 鼓卷的几何读数（18d，只有 taiko 的 `drumroll` 物件带）：真实 Pixi 状态，不是公式副本。
 * `capsule` = 内置胶囊（九宫格）；`legacy` = 导入皮肤（`taiko-roll-middle` 拉满，可选 `taiko-roll-end` 尾盖）。
 */
export interface DrumRollReading {
  readonly style: 'capsule' | 'legacy'
  /** 当前显示的主体精灵的世界包围盒。 */
  readonly body: DrumRollPixelRect
  /** 胶囊两端半圆的屏上半径（九宫格左右切片宽 × 缩放）；`legacy` 时为 null。 */
  readonly capRadiusLeft: number | null
  readonly capRadiusRight: number | null
  /** 尾盖的世界包围盒；没有尾盖（内置胶囊，或导入皮肤缺 `taiko-roll-end`）时为 null。 */
  readonly tail: DrumRollPixelRect | null
}

export interface VisibilityObjectReading {
  /** osu!：`circle` / `sliderHead` / `slider` / `spinner`；taiko：`hit` / `drumroll` / `swell`；catch：`fruit` 等；mania：`tap` / `hold`。 */
  readonly kind: string
  /** 物件下标：与各 ruleset 状态里的 `index`（catch 为 `indexInBeatmap`）同一个量。 */
  readonly index: number
  readonly time: number
  /** 物件本体当前的真实 alpha（精灵 / 容器的 `alpha`）。osu! 的滑条取本帧写进主体描边的 alpha。 */
  readonly alpha: number
  /** 物件容器当前是否可见（`visible`）。 */
  readonly visible: boolean
  /** 物件在画布上的位置（像素，读自容器 / 精灵的 `position`）。mania 的长条取头部。 */
  readonly x: number
  readonly y: number
  /** osu! 圆圈与滑条头：approach circle 是否显示及其 alpha。 */
  readonly approachVisible?: boolean
  readonly approachAlpha?: number
  /** osu! 滑条：未判定 tick 本帧写进描边的 alpha（按 `nested` 里 tick 出现的顺序）。 */
  readonly tickAlphas?: readonly number[]
  /** mania：列号。 */
  readonly column?: number
  /** taiko 鼓卷：主体 / 端头 / 尾盖的真实几何（18d）。 */
  readonly drumRoll?: DrumRollReading
}

export interface VisibilitySnapshot {
  readonly mode: RulesetId
  /** 渲染器本帧收到的谱面时间。 */
  readonly trackTimeMs: number
  /** 配置里 `hidden`（HD；mania 的 FI 同时为真）。 */
  readonly hidden: boolean
  readonly objects: readonly VisibilityObjectReading[]
  /** 没有 FL 时为 null。 */
  readonly flashlight: (FlashlightSnapshot & { readonly targetSizeUnits: number }) | null
  /** 只有 mania 的 HD / FI / CO 有遮罩；其余为 null。 */
  readonly cover: CoverSnapshot | null
}

type HookWindow = { __owVisibility?: () => VisibilitySnapshot }

/** 装钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境（node 单测）什么也不做。 */
export function installVisibilityHook(read: () => VisibilitySnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owVisibility = read
  return () => {
    if (w.__owVisibility === read) delete w.__owVisibility
  }
}
