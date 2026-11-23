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
 * taiko 一个 `LegacyCirclePiece` 形的圆（18e）的读数：底色与 overlay 的世界包围盒（真实 Pixi 状态）。
 * 打击音符（`VisibilityObjectReading.taikoCircle`）与导入皮肤的鼓卷头圆（`DrumRollReading.head`）共用这个形状，所以两者可以逐边比较。
 */
export interface CirclePieceReading {
  readonly base: DrumRollPixelRect
  /** overlay 没显示（可选贴图缺失）时为 null。 */
  readonly overlay: DrumRollPixelRect | null
}

/** taiko 摇铃的尺寸读数（18e）：环半径与图标直径（像素）。18g（D245）：另带目标环与扩张环的尺度 / alpha（真实 Pixi 状态）。 */
export interface TaikoSwellReading {
  readonly ringRadius: number
  readonly iconDiameter: number
  /** 目标环的尺度（`DefaultSwell.cs:164-166` 的时间线：到达判定位置 100 ms 后放大，500 ms 时为 5）与 alpha。 */
  readonly targetRingScale: number
  readonly targetRingAlpha: number
  /** 扩张环的尺度（`DefaultSwell.cs:147-148` 的阻尼）与 alpha（已夹到 [0, 1]）。 */
  readonly expandingRingScale: number
  readonly expandingRingAlpha: number
  /** 判定后本体的尺度（容器的 `scale.x`，`DefaultSwell.cs:174` 的 `ScaleTo(1.4, 300)`；判定前为 1）。物件的 `alpha` 就是本体的淡出。 */
  readonly bodyScale: number
  /** 18g（D245）：中心圆（星号所在的那一层）的旋转角，单位度（`DefaultSwell.cs:145-146` 的阻尼，`Drawable.Rotation` 的约定）。真实 Pixi 状态。 */
  readonly centreRotationDeg: number
  /** 39j：导入皮肤的旧版摇铃（`LegacySwell`）才有；内置皮肤没有这一项。 */
  readonly legacy?: TaikoLegacySwellReading
}

/** 39j：旧版摇铃各件的读数，全部取真实 Pixi 节点的状态；长度单位是播放场局部单位（1 = barHeight / 200 像素），位置相对摇铃中心（`warning`）或偏移容器中心（其余）。 */
export interface TaikoLegacySwellReading {
  /** 偏移容器中心相对摇铃中心的位置（官方 `swell_display_position`）。 */
  readonly offset: { readonly x: number; readonly y: number }
  /** `spinner-warning`；皮肤里没有这张图时为 null。 */
  readonly warning: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly alpha: number } | null
  /** 主体容器（圆盘、靶环、剩余次数）的透明度。 */
  readonly bodyAlpha: number
  readonly circle: { readonly width: number; readonly height: number; readonly rotationDeg: number }
  /** `spinner-approachcircle`；缺图为 null。 */
  readonly approach: { readonly width: number; readonly height: number; readonly alpha: number } | null
  /** 剩余次数：文字、整串的缩放、位置，与每个字形的左缘 / 宽（相对数字容器的中心，已含字距与居中）与所用的贴图名。皮肤没有分数字体（连 `-0` 都没有）时为 null。 */
  readonly digits: { readonly text: string; readonly scale: number; readonly x: number; readonly y: number; readonly glyphs: readonly { readonly textureName: string; readonly x: number; readonly width: number }[] } | null
  /** `spinner-osu` 完成图；缺图为 null。 */
  readonly clear: { readonly y: number; readonly width: number; readonly height: number; readonly alpha: number } | null
}

/** 39j：旧版卷轴（`LegacyTaikoScroller`）的读数，真实 Pixi 节点状态（像素）。通过 / 失败两张图各自的块数与整串的偏移（第一块的左缘 x）、透明度。 */
export interface TaikoLegacyScrollerReading {
  /** 卷轴带的高度（像素）= 每块瓦片的高度；宽度铺满画布。 */
  readonly bandHeight: number
  readonly tileWidth: number
  readonly tileCount: number
  /** 第一块瓦片左缘的 x；在 (−瓦片宽, 0] 里滚动。 */
  readonly offset: number
  readonly passAlpha: number
  /** 缺 `taiko-slider-fail` 时为 null（没有这张图）。 */
  readonly failAlpha: number | null
}

/** taiko 判定圈（官方 Argon `ArgonHitTarget` 的本仓对应物，18e）各件的世界包围盒（真实 Pixi 状态）：外圈、内圈、上下两条短条。 */
export interface TaikoHitTargetReading {
  readonly outer: DrumRollPixelRect
  readonly inner: DrumRollPixelRect
  readonly barUpper: DrumRollPixelRect
  readonly barLower: DrumRollPixelRect
  /** 各件当前的 Pixi 混合模式（官方：内外圈 `Additive`；短条没设 `Blending`，framework 缺省 `Inherit`——Pixi 对应 'inherit'，根是普通混合）。 */
  readonly blend: { readonly outer: string; readonly inner: string; readonly barUpper: string; readonly barLower: string }
}

/**
 * taiko 输入鼓面（官方 Argon `ArgonInputDrum`，18e）的读数，全部是真实 Pixi 状态：
 * `rim` / `centre`：外圈（咔底）与内盘（咚底）整圆的世界包围盒；`halves`：左右半鼓被遮罩裁开之后的世界包围盒（正在发光时含发光）；
 * `split`：中缝外圈段、内盘段的世界包围盒；`alpha`：四个象限闪光层当前的 `Alpha`（官方 `rimHit / centreHit`，0..1）。
 */
export interface TaikoDrumReading {
  readonly rim: DrumRollPixelRect
  readonly centre: DrumRollPixelRect
  readonly halves: { readonly left: DrumRollPixelRect; readonly right: DrumRollPixelRect }
  readonly split: { readonly outer: DrumRollPixelRect; readonly inner: DrumRollPixelRect }
  readonly alpha: { readonly rimLeft: number; readonly centreLeft: number; readonly centreRight: number; readonly rimRight: number }
  /**
   * 39j：导入的旧版鼓面（`LegacyInputDrum`，门 `taiko-bar-left`）各按键精灵当前的透明度，与精灵位置（锚点）的画布坐标——真实 Pixi 节点状态。
   * 没有旧版鼓面为 null；缺图的那个动作没有这一项（该张回落内置鼓面，读上面的 `alpha`）。
   */
  readonly legacy?: { readonly keys: { readonly [action in 'rimLeft' | 'centreLeft' | 'centreRight' | 'rimRight']?: { readonly alpha: number; readonly x: number; readonly y: number } } } | null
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
  /** 18e（D241）：导入皮肤的头圆（官方 `DrawableDrumRoll.createHeadPiece`，与打击音符同一套贴图与尺寸规则）；内置胶囊、或导入皮肤缺 `taikohitcircle` 时为 null。 */
  readonly head?: CirclePieceReading | null
  /** 18g（D246）：可见的鼓卷 tick（真实 Pixi 状态），按 tick 的下标顺序；没有 tick 或全都不在窗口内时为空数组。 */
  readonly ticks?: readonly DrumRollTickReading[]
}

/** taiko 鼓卷的一个 tick 的读数（18g）：谱面时刻、画布位置（像素，容器原点 + 图形局部坐标）、图形自己的 alpha（HD 淡出；不含鼓卷容器的 alpha）与世界包围盒。 */
export interface DrumRollTickReading {
  readonly time: number
  readonly x: number
  readonly y: number
  /** tick 图形的 alpha（HD 淡出与命中变换的 alpha 相乘之后的结果）。 */
  readonly alpha: number
  readonly bounds: DrumRollPixelRect
  /** 18g（D246）：tick 图形的尺度（命中变换 `tickHitTransform` 的 scale，未命中为 1）。 */
  readonly scale: number
  /** 18g（D246）：判定 tick 的时刻（`TaikoDrumRollTickState.judgedAtMs`，官方 `HitStateUpdateTime`）；未判定为 null。 */
  readonly judgedAtMs: number | null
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
  /** osu!：物件容器在物件层里的下标（绘制顺序：下标大的画在上面；圆、滑条、转盘有）。 */
  readonly drawIndex?: number
  /** osu! 圆圈与滑条头：approach circle 是否显示及其 alpha。 */
  readonly approachVisible?: boolean
  readonly approachAlpha?: number
  /** osu! 滑条：未判定 tick 本帧写进描边的 alpha（按 `nested` 里 tick 出现的顺序）。 */
  readonly tickAlphas?: readonly number[]
  /** mania：列号。 */
  readonly column?: number
  /** taiko 鼓卷：主体 / 端头 / 尾盖的真实几何（18d）；导入皮肤时再带头圆（18e）。 */
  readonly drumRoll?: DrumRollReading
  /** taiko 打击音符（18e）：底色与 overlay 的世界包围盒。 */
  readonly taikoCircle?: CirclePieceReading
  /** taiko 摇铃（18e）：环半径与图标直径。 */
  readonly taikoSwell?: TaikoSwellReading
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
