// 21e 1b-A2：失败掉落的测试钩子 `window.__owFailObjects()`（osu、catch 共用同一个名字与形状；taiko、mania 在 1b-B 接上）。
//
// 纪律同 `visibilityHook.ts`：只读、零产品调用点（产品里除安装 / 卸载外没有任何读取方：渲染器构造函数调 `installFailDropHook`，`dispose()` 调它返回的卸载函数，成对）；
// 读数里的旋转、缩放、位置是从真实 Pixi 对象上读回来的（`readFailDropContainer`），不是公式的副本。`progress`、`thetaDeg`、`dropStartTrackMs`、`pivot` 是渲染器
// 套用时用的值，spec 把它们和 Pixi 读回来的值、和独立算的期望值逐项对。同一时刻只有一个渲染器在场：钩子由在场的渲染器挂、`dispose()` 时摘。
//
// 不 import pixi：容器用结构类型。

import type { RulesetId } from '../../beatmap/types.ts'

/** 一个容器当前的真实 Pixi 状态（旋转换成度）。 */
export interface FailDropContainerReading {
  /** 这个容器在物件里的角色：osu 圆 `circle`；滑条 `body` / `parts` / `head`（头圈，圆池里的那个）；转盘 `spinner`；catch 一个部件的两条链 `normal` / `add`；taiko 的顶层物件同 `kind`（`hit` / `drumRoll` / `swell`）。 */
  readonly name: string
  readonly rotationDeg: number
  readonly scaleX: number
  readonly scaleY: number
  readonly x: number
  readonly y: number
  readonly pivotX: number
  readonly pivotY: number
}

/** catch 一个部件（果实串里的一个果实 / 水滴 / 香蕉，或单个果实）。 */
export interface FailDropPartReading {
  readonly kind: string
  /** 谱面时间（物件到达接盘线的时刻）。 */
  readonly timeMs: number
  /** `placeVisual` 写完、掉落变换之前，这个部件在画布上的位置（像素）。 */
  readonly naturalX: number
  readonly naturalY: number
  readonly containers: readonly FailDropContainerReading[]
}

/** 一个顶层物件（catch 是一组）。 */
export interface FailDropObjectReading {
  /** osu：`circle:<序号>`、`slider:<序号>`、`spinner:<序号>`；catch：`fruit:<顶层序号>`（单个果实）、`group:<顶层序号>`（果实串 / 香蕉雨）；taiko：`hit:<序号>`、`drumRoll:<序号>`、`swell:<序号>`；mania：`note:<序号>`、`hold:<序号>`、`barLine:<行下标>:<舞台>`。 */
  readonly key: string
  /** osu：`circle` / `slider` / `spinner`；catch：`fruit`（单个）/ `group`（整串）；taiko：`hit` / `drumRoll` / `swell`；mania：`note`（音符）/ `hold`（长条）/ `barLine`（小节线）。 */
  readonly kind: string
  /** 终点旋转，度，`[−90, 90)`。 */
  readonly thetaDeg: number
  /** 套用那一帧的游戏时间。 */
  readonly dropStartTrackMs: number
  /** 渲染器最近一次渲染用的进度（`terminal` 时 1）。 */
  readonly progress: number
  /**
   * 这一帧「不失败时」枢轴在画布上的位置（像素）：osu 圆是圆心、滑条是头、转盘是中心；catch 单个果实是自己的中心，整串是物件区左边缘、最早部件按这一帧滚动算出的高度。
   * 没渲染过时为 null。
   */
  readonly pivot: { readonly x: number; readonly y: number } | null
  /**
   * 枢轴锚定的画布位置（像素），下移 400 之前：osu 与 `pivot` 相同（osu 的物件容器不滚动）；catch 是套用那一帧冻结下来的枢轴位置（套用之后不再随滚动变，官方每帧由 `MoveTo` 变换整体写 Position）。
   * 枢轴这一帧的像：`pivotFrozen + (0, 400 × canvasScale × progress)`；部件位置 = 像 + s·R(θ·progress)·(部件自然位置 − `pivot`)。
   */
  readonly pivotFrozen: { readonly x: number; readonly y: number } | null
  /**
   * 这个物件是否已经套过掉落、容器还挂在场上：有枢轴记录，并且记录的目标就是它现在分配着的显示对象。回池、或者还没套上掉落的物件为 false。
   * 与 `onStage` 的区别：`live` 是「套上了掉落」，`onStage` 是「在场」。`live` 只用于读数；渲染的剔除与复原直接读枢轴记录，不读它。读数里要核「在场但没套上」，用 `onStage`。
   */
  readonly live: boolean
  /**
   * 这个物件现在是否分配着显示对象（在场），与有没有套上掉落无关：在场但还没套上（比如掉落从未写到它身上）为 true，回池后为 false。
   * 只有 mania 填写（用来核「在场、进度 > 0，却没有掉落」）；其它模式不填，读数里是 undefined。
   */
  readonly onStage?: boolean
  /** osu：这个物件的容器们的读数；catch 为空数组。 */
  readonly containers: readonly FailDropContainerReading[]
  /** catch：组里现在在场的部件们的读数；osu 为空数组。 */
  readonly parts: readonly FailDropPartReading[]
  /** taiko：这一帧不失败时的缩放（命中、鼓卷恒 1；摇铃是判定后淡出的缩放）；掉落乘在它上面。非 taiko 或没渲染过时为 undefined。 */
  readonly baseScale?: number
  /** mania：这一帧不失败时精灵的基础缩放（宽高换算出的 `scale.x` / `scale.y`，掉落乘在它上面）；长条是容器，恒为 1。非 mania 或没渲染过时为 undefined。 */
  readonly baseScaleX?: number
  readonly baseScaleY?: number
}

export interface FailDropSnapshot {
  readonly mode: RulesetId
  /** 渲染器最近一次收到的游戏时间。 */
  readonly trackTimeMs: number
  /** 失败开始那一刻的游戏时间；没在进行时为 null。 */
  readonly failStartTrackMs: number | null
  readonly terminal: boolean
  /** 物件层（官方 `HitObjectContainer`）现在的真实 `alpha`。 */
  readonly layerAlpha: number
  /** osu pixel → 画布像素的缩放系数（渲染器当前的 `PlayfieldTransform.scale`），下移量 = 400 × 它 × 进度。 */
  readonly canvasScale: number
  readonly objects: readonly FailDropObjectReading[]
  /**
   * taiko：仍在飘的判定文字（飘字）各一条——自己的 `alpha` 与场景图里的世界 alpha（父链上 alpha 的连乘）。判定文字不随物件层淡出时两者相等。
   * 只有 taiko 报（21e 1b-B1）；其它模式没有这一项。
   */
  readonly judgementTexts?: readonly FailDropTextReading[]
}

/** 一条判定文字的读数（见 `FailDropSnapshot.judgementTexts`）。 */
export interface FailDropTextReading {
  readonly alpha: number
  readonly worldAlpha: number
}

/** Pixi `Container` 结构上满足的最小形状（只读用到的成员）。 */
export interface FailDropReadable {
  readonly rotation: number
  readonly scale: { readonly x: number; readonly y: number }
  readonly position: { readonly x: number; readonly y: number }
  readonly pivot: { readonly x: number; readonly y: number }
}

/** 从真实容器读回旋转（度）、缩放、位置、pivot。 */
export function readFailDropContainer(name: string, c: FailDropReadable): FailDropContainerReading {
  return { name, rotationDeg: (c.rotation * 180) / Math.PI, scaleX: c.scale.x, scaleY: c.scale.y, x: c.position.x, y: c.position.y, pivotX: c.pivot.x, pivotY: c.pivot.y }
}

type HookWindow = { __owFailObjects?: () => FailDropSnapshot }

/** 装钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境（node 单测）什么也不做。 */
export function installFailDropHook(read: () => FailDropSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owFailObjects = read
  return () => {
    if (w.__owFailObjects === read) delete w.__owFailObjects
  }
}
