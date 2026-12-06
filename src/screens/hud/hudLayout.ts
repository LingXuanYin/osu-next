// 07b：产品 HUD 的官方 Argon 布局（官方规则表见 `.scratch/rebuild/lane-reports-2026-10-01/07b-evidence/rules-table.md`，`pinned-b11b274d`）。
//
// 坐标系：官方 HUD 挂在 `ScalingContainer(ScalingMode.Gameplay)` 的 `DrawSizePreservingFillContainer` 里，参考画布 1024 × 768（`OsuGame.cs:940`，
// 框架默认值 `DrawSizePreservingFillContainer.cs:24`），按短边等比缩放、容器填满屏幕：一个官方单位 = `u` 个屏幕像素，`u = min(宽 / 1024, 高 / 768)`；
// 容器的单位尺寸是（宽 / u，高 / u），其中短边那一维恰好是参考值。右、下锚点因此贴着真实的屏幕边。
// 组件里 `calc(var(--hud-u) * n)` 的 `--hud-u` 与排行榜的 `--gl-u` 同一个量。
//
// 本模块只放「官方给了数的」位置与尺寸：每个部件的锚点、原点、位置、缩放（`ArgonSkin.cs`、`ManiaArgonSkinTransformer.cs`）与它们的矩形代数。
// 数字字形、血条的路径形状、误差条内部细节等官方不在 `.cs` 里给出（位图 / 着色器）的东西，由各自的组件模块自绘并写明。

export type HudMode = 'osu' | 'taiko' | 'catch' | 'mania'
export type ScrollDirection = 'down' | 'up'

export const HUD_REFERENCE_WIDTH = 1024
export const HUD_REFERENCE_HEIGHT = 768

/** 一个官方单位的屏幕像素。 */
export function hudUnit(viewportWidth: number, viewportHeight: number): number {
  return Math.min(viewportWidth / HUD_REFERENCE_WIDTH, viewportHeight / HUD_REFERENCE_HEIGHT)
}

/** HUD 容器的单位尺寸（填满屏幕：短边那一维等于参考值）。 */
export function hudContainer(viewportWidth: number, viewportHeight: number): { width: number; height: number } {
  const u = hudUnit(viewportWidth, viewportHeight)
  return { width: viewportWidth / u, height: viewportHeight / u }
}

type Fraction = 0 | 0.5 | 1

export interface Placement {
  /** 官方 `Anchor`（容器上的锚点），0 / 0.5 / 1 = 左·上 / 中 / 右·下。 */
  readonly anchor: { readonly x: Fraction; readonly y: Fraction }
  /** 官方 `Origin`（自身上与锚点对齐的点）。 */
  readonly origin: { readonly x: Fraction; readonly y: Fraction }
  /** 官方 `Position`（单位），相对锚点。 */
  readonly position: { readonly x: number; readonly y: number }
  /** 官方 `Scale`，绕原点缩放；−1 是镜像。 */
  readonly scale: { readonly x: number; readonly y: number }
  /** 官方 `Rotation`（度，顺时针为正），绕原点；省略 = 0。 */
  readonly rotation?: number
}

function place(anchor: [Fraction, Fraction], origin: [Fraction, Fraction], position: [number, number], scale: [number, number] = [1, 1], rotation?: number): Placement {
  const base = { anchor: { x: anchor[0], y: anchor[1] }, origin: { x: origin[0], y: origin[1] }, position: { x: position[0], y: position[1] }, scale: { x: scale[0], y: scale[1] } }
  return rotation === undefined ? base : { ...base, rotation }
}

/** 浮点噪声在这里收掉（`60 × 1.3`）；官方是 float32，这些常量的实际精度远不到 1e-6。 */
function r(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/** `ArgonSkin.cs:169`：`components_x_offset = 50`。 */
const COMPONENTS_X_OFFSET = 50

/** 官方 HUD 部件的位置（`ArgonSkin.cs`；行号在规则表里）。血条的 Width / BarHeight 与血条线的尺寸、各件的固有尺寸见下面的常量。 */
export const PLACEMENTS = {
  /** `:171-176`：TopLeft / TopLeft、Position (components_x_offset, 20)。 */
  health: place([0, 0], [0, 0], [COMPONENTS_X_OFFSET, 20]),
  /** `:180-182`：TopLeft / CentreLeft、Y = health.Y + MAIN_PATH_RADIUS = 30；X 没设，为 0。 */
  healthLine: place([0, 0], [0, 0.5], [0, 20 + 10]),
  /** `:191-192`：Origin TopRight（Anchor 没设，默认 TopLeft）、Position (components_x_offset + 200, 第二块底板的 Y + 30) = (250, 20 + 30)。 */
  score: place([0, 0], [1, 0], [COMPONENTS_X_OFFSET + 200, 20 + 30]),
  /** `:198-200`：TopRight / TopRight、Position (−20, 20)。 */
  accuracy: place([1, 0], [1, 0], [-20, 20]),
  /** `:214-215`：CentreLeft / CentreLeft。官方 12df2e4 起两份误差条挪进各玩法的 HUD 容器、位置不变（`ArgonSkin.cs:139-151`，各玩法的 Argon / Triangles 变换器同值），catch 的彩色方块条同一对位置。 */
  hitErrorLeft: place([0, 0.5], [0, 0.5], [0, 0]),
  /** `:222-225`：Anchor CentreRight、Scale (−1, 1)、Origin CentreLeft（镜像后向左长）。 */
  hitErrorRight: place([1, 0.5], [0, 0.5], [0, 0], [-1, 1]),
  /** `:239-241`：BottomRight / BottomRight、Position (−(hitError.Width + 10), −(10 × 2 + (36 + 10)))。 */
  keyCounter: place([1, 1], [1, 1], [-(26 + 10), -(10 * 2 + (36 + 10))]),
  /** `ArgonSongProgress.cs:47-48`：BottomCentre / BottomCentre，宽度相对（整个容器）；`ArgonSkin.cs:234-235`：Position (0, −10)、Scale (0.9, 1)。 */
  songProgress: place([0.5, 1], [0.5, 1], [0, -10], [0.9, 1]),
  /**
   * #10 A15：旧版容器里的旧版横条误差条（`LegacyBarHitErrorMeter`，官方 de07bcf、12df2e4 之后住在各玩法的旧版容器里）：BottomCentre / BottomCentre
   * （`LegacySkin.cs:425-429`、`OsuLegacySkinTransformer.cs:109-113`、`TaikoLegacySkinTransformer.cs:85-89`、`ManiaLegacySkinTransformer.cs:128-132`，`2026.1204.0-tachyon`）。
   */
  legacyBarHitError: place([0.5, 1], [0.5, 1], [0, 0]),
  /** #10 A7：catch 旧版容器里的彩色方块条（`CatchLegacySkinTransformer.cs:78-87`）：BottomCentre / CentreLeft、Rotation −90、Scale 1.7。 */
  colourHitErrorLegacy: place([0.5, 1], [0, 0.5], [0, 0], [1.7, 1.7], -90),
} as const satisfies Record<string, Placement>

/**
 * 连击的位置。osu / catch：`ArgonSkin.cs:121-125`、`:140-145`（BottomLeft / BottomLeft、(36, −66)、Scale 1.3）；
 * taiko 同值（`TaikoArgonSkinTransformer.cs:46`、`:65-67`）。
 * mania：`ManiaArgonSkinTransformer.cs:53-55`（TopCentre / Centre、Y = 200），上行滚动时锚点换成底边、Y 取反（`ArgonManiaComboCounter.cs:41-49`）。
 */
export function comboPlacement(mode: HudMode, scrollDirection: ScrollDirection): Placement {
  if (mode !== 'mania') return place([0, 1], [0, 1], [36, -66], [1.3, 1.3])
  return scrollDirection === 'up' ? place([0.5, 1], [0.5, 0.5], [0, -200]) : place([0.5, 0], [0.5, 0.5], [0, 200])
}

/**
 * 47x：默认 Argon 外观下游玩排行榜的位置与高度。osu / catch：`ArgonSkin.cs:118-119`（TopLeft、(36, 115)；高是组件缺省的 300，`DrawableGameplayLeaderboard.cs:58`）；
 * mania 同值（`ManiaArgonSkinTransformer.cs:47-48`）；taiko：`TaikoArgonSkinTransformer.cs:38-43`（Anchor = Origin = BottomLeft、(36, −140)、高 140），
 * 排行榜在 taiko 的连击（(36, −66)）之上，行数超出时在这 140 的高度里按原有规则滚动、渐隐。
 */
export function argonLeaderboardLayout(mode: HudMode): { placement: Placement; height: number } {
  if (mode === 'taiko') return { placement: place([0, 1], [0, 1], [36, -140]), height: 140 }
  return { placement: place([0, 0], [0, 0], [36, 115]), height: 300 }
}

export interface UnitRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 官方布局代数：锚点点 = 锚点 × 容器 + 位置；自身（未缩放）的盒子按原点对齐到锚点点，再绕原点缩放。 */
export function placeRect(p: Placement, size: { width: number; height: number }, container: { width: number; height: number }): UnitRect {
  const ax = p.anchor.x * container.width + p.position.x
  const ay = p.anchor.y * container.height + p.position.y
  const x0 = ax + (0 - p.origin.x * size.width) * p.scale.x
  const x1 = ax + (size.width - p.origin.x * size.width) * p.scale.x
  const y0 = ay + (0 - p.origin.y * size.height) * p.scale.y
  const y1 = ay + (size.height - p.origin.y * size.height) * p.scale.y
  return { x: r(Math.min(x0, x1)), y: r(Math.min(y0, y1)), width: r(Math.abs(x1 - x0)), height: r(Math.abs(y1 - y0)) }
}

export interface PlacementParts {
  /** `left = pct × 容器宽 + units × u`。 */
  readonly left: { readonly pct: number; readonly units: number }
  readonly top: { readonly pct: number; readonly units: number }
  /** `transform: translate(x × 自身宽, y × 自身高) scale(sx, sy)`，`transform-origin` 取原点：原点落在 (left, top)，缩放绕它。 */
  readonly translatePct: { readonly x: number; readonly y: number }
  readonly scale: { readonly x: number; readonly y: number }
  readonly origin: { readonly x: number; readonly y: number }
}

/** `Placement` 拆成 CSS 的几部分（百分比属于容器 / 自身，单位属于 `--hud-u`）。 */
export function placementParts(p: Placement): PlacementParts {
  return {
    left: { pct: p.anchor.x, units: p.position.x },
    top: { pct: p.anchor.y, units: p.position.y },
    translatePct: { x: -p.origin.x, y: -p.origin.y },
    scale: { x: p.scale.x, y: p.scale.y },
    origin: { x: p.origin.x, y: p.origin.y },
  }
}

/** 一条绝对定位的内联样式（容器是 `.hud-root`，`--hud-u` 在它上面）。 */
export function placementStyle(p: Placement): string {
  const parts = placementParts(p)
  const calc = (pct: number, units: number): string => `calc(${pct * 100}% + var(--hud-u) * ${units})`
  const scale = parts.scale.x === 1 && parts.scale.y === 1 ? '' : ` scale(${parts.scale.x}, ${parts.scale.y})`
  const rotate = p.rotation === undefined || p.rotation === 0 ? '' : ` rotate(${p.rotation}deg)`
  return [
    `left:${calc(parts.left.pct, parts.left.units)}`,
    `top:${calc(parts.top.pct, parts.top.units)}`,
    `transform-origin:${parts.origin.x * 100}% ${parts.origin.y * 100}%`,
    `transform:translate(${parts.translatePct.x * 100}%, ${parts.translatePct.y * 100}%)${scale}${rotate}`,
  ].join(';')
}

export interface Wedge {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** `ArgonWedgePiece.cs:39`：`Shear = (0.8, 0)`。官方 `Shear.X > 0` 时下边相对上边向左偏（`DrawInfo.cs:48` 的 `ShearFromLeft(−shear)`）。 */
  readonly shear: number
}

/**
 * 两块斜切底板：`ArgonSkin.cs:252-260` 给 Size (380, 72) 与 (4, 5) 的位置，`:187` 对两块统一叠加 (−50, 15)。
 * 第二块的 Y（20）也是分数的参照（`:192` 的 `wedgePieces.Last().Y + 30`）。
 */
export const WEDGES: readonly Wedge[] = [
  { x: 0 + -50, y: 0 + 15, width: 380, height: 72, shear: 0.8 },
  { x: 4 + -50, y: 5 + 15, width: 380, height: 72, shear: 0.8 },
]

/** 斜切后的外接矩形：上边不动，下边向左偏 `shear × 高`。 */
export function shearedBounds(w: Wedge): UnitRect {
  const offset = w.shear * w.height
  return { x: r(w.x - offset), y: r(w.y), width: r(w.width + offset), height: r(w.height) }
}

/** 血条：`ArgonSkin.cs:174-175` 宽 300、BarHeight 30；半径 `MAIN_PATH_RADIUS` 10（`ArgonHealthDisplay.cs:60`）；内容盒高 = BarHeight + 2 × 半径（`:61`、`:239`）。 */
export const HEALTH = { width: 300, barHeight: 30, radius: 10, boxHeight: 30 + 10 * 2 } as const

/** 血条线：`ArgonSkin.cs:183`、`:268`：45 × 3，圆角 0.5（× 短边 = 1.5）。 */
export const HEALTH_LINE = { width: 45, height: 3 } as const

/**
 * 判定误差条的盒子：内层高 200（`BarHitErrorMeter.cs:86`）、宽 = 箭头列 8 + 色条列 14 = 22（`:88`、`:50`，`:106`），外边距 2（`:96`）
 * ⇒ 自动尺寸 26 × 204。`ArgonSkin.cs:241` 的按键计数 X = −(hitError.Width + 10) 读的就是这个 26。
 * 官方这一步靠框架的自动尺寸得出，没有字面量；这里是手算推导，不是运行读数。
 */
export const HIT_ERROR = { width: 26, height: 204, margin: 2, barHeight: 200, columnWidth: 14, chevronWidth: 8 } as const

/**
 * Argon 按键计数器的尺寸（`ArgonKeyCounter.cs:25-34`，b1419e36 起是公开常数，Flow 按键计数器共用）：每键 52.5 × 45、指示条高 `LINE_HEIGHT` 6（之前是 3 × 1.5 = 4.5）、
 * 按下下移 4，内容区顶边距 = 6 + 4（`:58`）；键名 15、计数 21（Torus 粗体）；键间距 2（`ArgonKeyCounterDisplay.cs:21`）。
 */
export const ARGON_KEY_COUNTER = { width: 52.5, height: 45, lineHeight: 6, pressOffset: 4, labelFontSize: 15, countFontSize: 21, spacing: 2 } as const
