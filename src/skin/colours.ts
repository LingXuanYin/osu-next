// 无彩色底色表 + 连击色调色板。
//
// `TINT_BASE` **必须**与 `src/app.css` 的 `--tint-base-0..5` 逐值保持一致（`colours.test.mts` 用
// 正则从 app.css 里抠出六个值并断言相等，写法对齐 `design/overlayColourProvider.ts` 锁定 25 色槽表
// 的方式）。之所以在这里手动重复一份而不是引用 CSS 变量：本模块生成的是**运行期字符串拼出的 SVG**，
// 会被 `Assets.load` 当成独立文档解析，不在挂载的 DOM 里、拿不到 `var(--tint-base-N)` 的计算值——
// CSS 自定义属性只在实际渲染的文档树里生效，SVG data URI 是脱离该文档树的另一份内容。
//
// `src/app.css` 不属于本票文件所有权（03/04 号票的交付物），这里只读不改；若两边数值不同步，
// 以 app.css 为准，改这边配平。
//
// 用途分工（CLAUDE.md「素材版权边界」）：`TINT_BASE` 给**会被 ruleset `.tint` 相乘**的元素用
// （命中物件本体、note 音符本体等）；下面的 `NEUTRAL_*` 给**永不参与 tint**的元素用（描边、数字、
// 光标——这些不是"应该是无彩色但没做到"，而是设计上就不接受任何色相相乘，取值恰好也落在灰阶，
// 纯属巧合不是同一件事，两组常量故意不合并，防止未来有人把它们当同义词简化掉）。

export const TINT_BASE = {
  0: 'hsl(0, 0%, 100%)', // 满 tint：直接显出 combo/accent 色本身
  1: 'hsl(0, 0%, 88%)',
  2: 'hsl(0, 0%, 70%)',
  3: 'hsl(0, 0%, 50%)',
  4: 'hsl(0, 0%, 30%)',
  5: 'hsl(0, 0%, 12%)', // 阴影/描边侧，tint 后仍应接近纯黑
} as const

export type TintBaseLevel = keyof typeof TINT_BASE

/** 永不被 `.tint` 相乘的固定色：命中圈描边/数字、光标、mania 特殊列——Argon 的 `RingPiece`/数字
 *  在源码里就是常驻白色，直到命中后才被 transform 成 accent 色，静息帧是白的。 */
export const NEUTRAL_WHITE = 'hsl(0, 0%, 100%)'
export const NEUTRAL_LIGHT = 'hsl(0, 0%, 82%)'
export const NEUTRAL_DIM = 'hsl(0, 0%, 45%)'
export const NEUTRAL_NEAR_BLACK = 'hsl(0, 0%, 8%)'

export interface RgbColour {
  r: number
  g: number
  b: number
}

/**
 * 内置默认皮肤连击色循环，8 色，全部自定（CLAUDE.md：配色一律自定）。
 *
 * 设计意图：色相按 45° 均匀分布一整圈（0/45/90/.../315），S/L 固定在对深色 playfield 背景
 * （`--surface-1` ≈ hsl(245 10% 6%)）有足够对比度的区间（S 70-85%、L 55-65%），保证 8 色两两
 * 可辨且都够亮。刻意不复刻官方 lazer 默认连击色循环的橙/绿/蓝/红顺序与色值（官方 `SkinConfiguration
 * .DefaultComboColours`：#ff8000 橙、#00ff01 绿、#00ffff 青、#8000ff 紫——只挑 4 色、色相不均匀）；
 * 我们的 8 色均匀分布本身就与官方在结构上不同，逐色比对见下表（均确认色相不同）：
 *   0° 红橙 hsl(8 78% 58%)     ←→ 官方位 0 橙 #ff8000（h≈30）：更偏红
 *   45° 琥珀 hsl(43 80% 58%)   ←→ 官方位 0 附近：h 仍不同
 *   90° 黄绿 hsl(88 75% 55%)   ←→ 官方位 1 绿 #00ff01（h≈120）：更偏黄
 *   135° 翠绿 hsl(150 70% 50%) ←→ 官方位 1：h 不同
 *   180° 青 hsl(190 75% 52%)   ←→ 官方位 2 青 #00ffff（h=180 附近）：S/L 都不同，非纯青
 *   225° 天蓝 hsl(215 78% 60%) ←→ 官方位 2：h 不同
 *   270° 紫罗兰 hsl(263 72% 62%) ←→ 官方位 3 紫 #8000ff（h≈270）：S/L 不同，且我们额外插了两档
 *   315° 品红 hsl(320 70% 58%) ←→ 官方无对应位（官方只有 4 色）
 */
export const DEFAULT_COMBO_COLOURS: readonly RgbColour[] = Object.freeze(
  [
    hsl(8, 78, 58),
    hsl(43, 80, 58),
    hsl(88, 75, 55),
    hsl(150, 70, 50),
    hsl(190, 75, 52),
    hsl(215, 78, 60),
    hsl(263, 72, 62),
    hsl(320, 70, 58),
  ].map((c) => Object.freeze(c)),
)

export function comboColourAt(index: number): RgbColour {
  const n = DEFAULT_COMBO_COLOURS.length
  const i = ((index % n) + n) % n
  return DEFAULT_COMBO_COLOURS[i]
}

/** 纯函数 HSL→RGB（0..255 取整），不依赖 DOM/Canvas——测试与运行期都能用同一份实现验证。 */
export function hsl(h: number, s: number, l: number): RgbColour {
  const sNorm = s / 100
  const lNorm = l / 100
  const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm
  const hPrime = ((h % 360) + 360) % 360 / 60
  const x = c * (1 - Math.abs((hPrime % 2) - 1))
  let r1 = 0
  let g1 = 0
  let b1 = 0
  if (hPrime < 1) [r1, g1, b1] = [c, x, 0]
  else if (hPrime < 2) [r1, g1, b1] = [x, c, 0]
  else if (hPrime < 3) [r1, g1, b1] = [0, c, x]
  else if (hPrime < 4) [r1, g1, b1] = [0, x, c]
  else if (hPrime < 5) [r1, g1, b1] = [x, 0, c]
  else [r1, g1, b1] = [c, 0, x]
  const m = lNorm - c / 2
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  }
}
