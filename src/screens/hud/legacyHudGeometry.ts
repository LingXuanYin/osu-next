// 39i：旧版 HUD 各件的位置、缩放、边距与文字格式。出处（`pinned-b11b274d`，规则表在 `.scratch/rebuild/lane-reports-2026-10-01/39i-evidence/rules-table.md`）：
//   - 分数 / 准确率：`LegacyScoreCounter.cs`、`LegacyAccuracyCounter.cs`，默认位置在 `LegacySkin.cs:426-470`；
//   - 连击（osu / taiko）：`LegacyDefaultComboCounter.cs`，默认位置在 `OsuLegacySkinTransformer.cs:63-118`；
//   - 连击（mania）：`LegacyManiaComboCounter.cs`、`ManiaLegacySkinTransformer.cs:99-129`；
//   - 按键计数：`OsuLegacySkinTransformer.cs:65-73`。
// 位置用 `hudLayout.ts` 的 `Placement`（单位 = 一个官方单位，由 `--hud-u` 换成像素）；边距是官方组件自己的 `Margin`，画面里做成盒子的内边距。

import type { Placement, ScrollDirection } from './hudLayout.ts'

export interface Margin {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/** `LegacyScoreCounter.cs:20-24`：缩放 0.96、水平边距 10；锚点与原点都是右上。 */
export const LEGACY_SCORE = {
  placement: { anchor: { x: 1, y: 0 }, origin: { x: 1, y: 0 }, position: { x: 0, y: 0 }, scale: { x: 0.96, y: 0.96 } },
  margin: { top: 0, right: 10, bottom: 0, left: 10 },
} as const satisfies { placement: Placement; margin: Margin }

/** `LegacyAccuracyCounter.cs:17-21`：缩放 0.6 × 0.96、边距 (竖 9，横 17)。 */
export const LEGACY_ACCURACY = {
  margin: { top: 9, right: 17, bottom: 9, left: 17 },
} as const satisfies { margin: Margin }

/**
 * 准确率的位置（`LegacySkin.cs:431-434`）：Y = 分数计数器（缩放 0.96 后）绘制盒的下沿。官方用 "000000" 的排版高度（`LegacyScoreCounter` 按字体排出来的一行高）
 * 乘 0.96；这里让调用方传该字体一行的高度（官方单位）。
 */
export function legacyAccuracyPlacement(scoreRowHeight: number): Placement {
  const scale = 0.6 * 0.96
  return { anchor: { x: 1, y: 0 }, origin: { x: 1, y: 0 }, position: { x: 0, y: scoreRowHeight * 0.96 }, scale: { x: scale, y: scale } }
}

/** `LegacyDefaultComboCounter.cs:52-57`：左下锚点与原点、缩放 1.28、四边边距 10。 */
export const LEGACY_COMBO = {
  placement: { anchor: { x: 0, y: 1 }, origin: { x: 0, y: 1 }, position: { x: 0, y: 0 }, scale: { x: 1.28, y: 1.28 } },
  margin: { top: 10, right: 10, bottom: 10, left: 10 },
} as const satisfies { placement: Placement; margin: Margin }

/**
 * 官方为了对齐 stable 把连击数字的缩放支点设在 `(0, 0.625 × 高 + 9)`（显示值）与 `(3, …)`（大弹出副本）（`LegacyDefaultComboCounter.cs:127-134`）。
 * 高是该字体一行的高度（官方单位，未乘 1.28）。
 */
export function comboTextPivots(rowHeight: number): { displayed: { x: number; y: number }; popOut: { x: number; y: number } } {
  const y = 0.625 * rowHeight + 9
  return { displayed: { x: 0, y }, popOut: { x: 3, y } }
}

/**
 * mania 连击（`ManiaLegacySkinTransformer.cs:105-110`、`LegacyManiaComboCounter.cs:107-125`）：顶部居中锚点、中心原点、Y = 皮肤的 `ComboPosition`；
 * 上行滚动时锚点换成底边、Y 取反。`ComboPosition` 取绝对值再按方向定号。
 */
export function maniaComboPlacement(comboPosition: number, scrollDirection: ScrollDirection): Placement {
  const y = Math.abs(comboPosition)
  return scrollDirection === 'up'
    ? { anchor: { x: 0.5, y: 1 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y: -y }, scale: { x: 1, y: 1 } }
    : { anchor: { x: 0.5, y: 0 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y }, scale: { x: 1, y: 1 } }
}

/**
 * 旧版按键计数器内部的几何（#10 A15）。官方 f06789b、f5f9e91、3fe1c05 对齐 stable 之后（`LegacyKeyCounterDisplay.cs:31-47`、`LegacyKeyCounter.cs:18`、`:90`、`:106`，`2026.1204.0-tachyon`）：
 * 背景图（右上锚点、左上原点、旋转 90°、横向 1.05 倍）X = 1；键列（右上锚点与原点、竖排）Y = 7.35、间距 1.2、X = 0（原来 Y 7、间距 1.8、X −1.5）；
 * 每键 46 × 46；按下整键 160 ms `Easing.Out` 缩到 0.8（原来 0.75）。
 */
export const LEGACY_KEY_COUNTER = { backgroundX: 1, flowX: 0, flowY: 7.35, spacing: 1.2, keySize: 46, pressedScale: 0.8, transitionMs: 160 } as const

/** `OsuLegacySkinTransformer.cs:65-73`：中右锚点、右上原点、位置 (0, −40 × 1.6)。 */
export function keyCounterPlacement(): Placement {
  return { anchor: { x: 1, y: 0.5 }, origin: { x: 1, y: 0 }, position: { x: 0, y: -40 * 1.6 }, scale: { x: 1, y: 1 } }
}

/**
 * 旧版歌曲进度（`LegacySongProgress.cs:22-66`）：自动尺寸 = 一圈 33 的圆（白描边 2、圆形遮罩），里面是 0.92 × 的饼形进度、正中一个直径 4 的白点。
 * 进度色：前奏（`UpdateProgress` 的 `isIntro`）(199, 255, 47, 153)，倒着走（`Scale (−1, 1)`、进度 = 1 − 前奏进度）；其余白 (255, 255, 255, 153)（`:68-84`）。
 */
export const LEGACY_SONG_PROGRESS = {
  size: 33,
  border: 2,
  arcScale: 0.92,
  dot: 4,
  introColour: { r: 199, g: 255, b: 47, a: 153 / 255 },
  playColour: { r: 255, g: 255, b: 255, a: 153 / 255 },
} as const

/**
 * 旧版歌曲进度的位置（`LegacySkin.cs:436-444`）：TopRight 锚点、CentreRight 原点；
 * X = −（准确率绘制盒的宽，屏幕尺寸换成父级单位）− 18，Y = 准确率绘制盒上沿（容器局部）+ 盒高 / 2。
 * `quad` 是准确率那一件的绘制盒（官方 `ScreenSpaceDrawQuad`，含缩放、不含 `Margin`），单位 = 官方单位。
 */
export function legacySongProgressPlacement(quad: { readonly top: number; readonly width: number; readonly height: number }): Placement {
  return { anchor: { x: 1, y: 0 }, origin: { x: 1, y: 0.5 }, position: { x: -quad.width - 18, y: quad.top + quad.height / 2 }, scale: { x: 1, y: 1 } }
}

/**
 * 旧版容器里排行榜的位置与高度（`LegacySkin.cs:409-414`，各玩法的变换器改写：`OsuLegacySkinTransformer.cs:75-107`、`TaikoLegacySkinTransformer.cs:50-85`、
 * `CatchLegacySkinTransformer.cs:69-74`、`ManiaLegacySkinTransformer.cs:119-124`）。
 *   - 玩法的旧版容器没被提供（素材不够，`IsProvidingLegacyResources` 为假）：四个玩法的变换器都在这里返回 null（`OsuLegacySkinTransformer.cs:56-57`、`Taiko…cs:44-45`、
 *     `Catch…cs:40-41`、`Mania…cs:93-94`），旧版皮肤不给这个容器，排行榜留在链上下一层的位置——官方是 classic 皮肤的，本站（没有 classic 位图，D1）是 Argon 的：返回 null；
 *   - catch / mania：CentreLeft、X = 10；
 *   - osu：BottomLeft、位置 (10, −(连击高 × 1.56 + 20) × 1.28 − 185)（观众名单的 185 在排行榜之前加上，`:96-98`、`:100-105`）；
 *   - taiko：BottomLeft、位置 (10, −(连击高 × 1.56 + 20) × 1.28)、高 170（`TaikoLegacySkinTransformer.cs:67-74`）。
 * osu / taiko 的位置依赖连击那件的高（官方 `combo.DrawHeight`，不含边距）；连击还是内置外观（皮肤没给连击字体）时没有这个高度，返回 null——调用方保留 Argon 的位置。
 */
export function legacyLeaderboardLayout(input: { mode: 'osu' | 'taiko' | 'catch' | 'mania'; rulesetProvided: boolean; comboHeight: number | null }): { placement: Placement; height: number | null } | null {
  const centreLeft: Placement = { anchor: { x: 0, y: 0.5 }, origin: { x: 0, y: 0.5 }, position: { x: 10, y: 0 }, scale: { x: 1, y: 1 } }
  if (!input.rulesetProvided) return null
  if (input.mode === 'catch' || input.mode === 'mania') return { placement: centreLeft, height: null }
  if (input.comboHeight === null) return null
  const comboY = -(input.comboHeight * 1.56 + 20) * 1.28
  const y = input.mode === 'osu' ? comboY - 185 : comboY
  return { placement: { anchor: { x: 0, y: 1 }, origin: { x: 0, y: 1 }, position: { x: 10, y }, scale: { x: 1, y: 1 } }, height: input.mode === 'taiko' ? 170 : null }
}

/** 分数文字（`GameplayScoreCounter.cs:30-38`，Standardised）：取整后补零到 6 位，不加千分位；超过 6 位原样。 */
export function formatLegacyScore(score: number): string {
  return String(Math.round(score)).padStart(6, '0')
}
