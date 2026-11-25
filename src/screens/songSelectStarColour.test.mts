import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STAR_SPECTRUM_POSITIONS,
  STAR_TOKEN_COUNT,
  roundStarForColour,
  starColourMix,
  starColourCss,
  starColour,
  groupStarPalette,
  srgbToLinear,
  linearToSrgb,
  mixSrgbLinear,
  evaluateStarColour,
  type Rgb,
} from './songSelectStarColour.ts'

// 43o（2a）：星级取色。官方 `OsuColour.ForStarDifficulty`（`OsuColour.cs:62`）+ `ColourUtils.SampleFromLinearGradient`（`ColourUtils.cs:18-35`）
// + framework `Interpolation.ValueAt` 的线性 RGB 混合（`Interpolation.cs:269-278`）。
// 下面的颜色是**合成的**（只用来验证「下标与比例 → 颜色」的算法，不是官方色值，也不是 `app.css` 的取值）。期望值由测试自己的独立实现算出
// （按官方伪代码逐段扫描），不 import 产品里的 `starColourMix` 当 oracle。

const OFFICIAL_POSITIONS = [0.1, 0.1, 1.25, 2.0, 2.5, 3.3, 4.2, 4.9, 5.8, 6.7, 7.7, 9.0, 10.0]

/** 13 个互不相同的合成端点（每个通道都不同，避免某个通道恒等把错混掩盖）。 */
const STOPS: readonly Rgb[] = OFFICIAL_POSITIONS.map((_, i) => [((i * 37) % 256) / 255, ((i * 91 + 20) % 256) / 255, ((i * 53 + 200) % 256) / 255] as Rgb)

/** 独立的官方算法复现：float 位置、逐段扫描、`Interpolation.ValueAt`（线性 RGB）。 */
function referenceColour(star: number): Rgb {
  const pos = OFFICIAL_POSITIONS.map(Math.fround)
  // `Math.Round(star, 2, AwayFromZero)`：用字符串十进制展开避开浮点（只对本测试用到的有限小数输入可靠）。
  const rounded = Math.fround(Number(roundHalfAwayDecimal(star)))
  if (rounded < pos[0]!) return STOPS[0]!
  for (let i = 0; i < pos.length - 1; i++) {
    const end = pos[i + 1]!
    if (rounded >= end) continue
    const start = pos[i]!
    const duration = end - start
    const current = rounded - start
    if (duration === 0 || current === 0) return STOPS[i]!
    const t = current / duration
    const a = STOPS[i]!
    const b = STOPS[i + 1]!
    return [0, 1, 2].map((k) => {
      const la = a[k]! <= 0.04045 ? a[k]! / 12.92 : ((a[k]! + 0.055) / 1.055) ** 2.4
      const lb = b[k]! <= 0.04045 ? b[k]! / 12.92 : ((b[k]! + 0.055) / 1.055) ** 2.4
      const l = la + (lb - la) * t
      return l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055
    }) as unknown as Rgb
  }
  return STOPS[pos.length - 1]!
}

/** 十进制四舍五入到两位（半数远离零）。输入用 `toPrecision(15)` 展开成十进制串，所以 `1.005` 被当作十进制 1.005 ⇒ 1.01——
 *  这与官方（二进制 double 乘 100 得 100.49999…）**不同**；本测试只在「十进制与二进制一致」的输入上用它做对照，另有用例单独断言二进制行为。 */
function roundHalfAwayDecimal(x: number): string {
  const s = x.toPrecision(15)
  const [intPart, fracPart = ''] = s.split('.')
  const frac = (fracPart + '000').slice(0, 15)
  const keep = frac.slice(0, 2)
  const rest = frac.slice(2)
  let n = BigInt(intPart + keep.padEnd(2, '0'))
  if (rest.length > 0 && rest[0]! >= '5') n += 1n
  const str = n.toString().padStart(3, '0')
  return str.slice(0, -2) + '.' + str.slice(-2)
}

const closeRgb = (a: Rgb, b: Rgb, tol: number, what: string) => {
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[k]! - b[k]!) <= tol, `${what} 通道 ${k}: ${a[k]} vs ${b[k]}`)
}

test('断点位置照 OsuColour.cs:33-48（13 档，含 0.1 处的重复断点），且与 app.css 的 --star-0..--star-12 个数一致', () => {
  assert.equal(STAR_TOKEN_COUNT, 13)
  assert.deepEqual([...STAR_SPECTRUM_POSITIONS], OFFICIAL_POSITIONS.map(Math.fround))
})

test('roundStarForColour：Math.Round(x, 2, AwayFromZero) 的二进制行为——半数进位、1.005 因浮点表示落在 1.0、2.675 恰为 267.5 进到 2.68', () => {
  const cases: Array<[number, number]> = [
    [0.005, 0.01],
    [0.125, 0.13],
    [2.675, 2.68],
    [1.005, 1.0], // 1.005 * 100 = 100.49999999999999
    [2.505, 2.51],
    [2.495, 2.5],
    [9.995, 9.99], // 9.995 * 100 = 999.4999999999999
    [4.994, 4.99],
    [4.996, 5.0],
    [0, 0],
  ]
  for (const [input, expected] of cases) assert.equal(roundStarForColour(input), Math.fround(expected), `round(${input})`)
  // 负数（星级不会为负，但 `Math.Round` 的契约是远离零）
  assert.equal(roundStarForColour(-0.125), Math.fround(-0.13))
})

test('roundStarForColour 返回 float32 值（官方 (float) 强转）：结果恒等于它自己的 fround', () => {
  for (let n = 0; n <= 1200; n += 7) {
    const v = roundStarForColour(n / 100 + 0.0031)
    assert.equal(v, Math.fround(v))
  }
})

test('断点正上：恰好在每个断点上得到那一档端点，比例为 0（float32 比较，4.9 等不会因 double 表示漏进上一段）', () => {
  const distinct = [...new Set(OFFICIAL_POSITIONS)]
  for (const b of distinct) {
    const mix = starColourMix(b)
    const lastIndexAtOrBelow = OFFICIAL_POSITIONS.map(Math.fround).lastIndexOf(Math.fround(b))
    assert.equal(mix.t, 0, `star=${b} 的比例应为 0`)
    assert.equal(mix.from, mix.to)
    assert.equal(mix.from, lastIndexAtOrBelow, `star=${b} 落在第 ${lastIndexAtOrBelow} 档`)
  }
})

test('低于第一个断点取第一档；0.1 处是硬切换（0.0999 → 第 0 档，0.1 → 第 1 档）；不低于最后一个断点取最后一档', () => {
  assert.deepEqual(starColourMix(0), { from: 0, to: 0, t: 0 })
  assert.deepEqual(starColourMix(0.09), { from: 0, to: 0, t: 0 })
  assert.deepEqual(starColourMix(0.094), { from: 0, to: 0, t: 0 }) // 取整到 0.09
  assert.deepEqual(starColourMix(0.095), { from: 1, to: 1, t: 0 }) // 取整到 0.10（二进制 9.5 进位）
  assert.deepEqual(starColourMix(0.1), { from: 1, to: 1, t: 0 })
  assert.deepEqual(starColourMix(10), { from: 12, to: 12, t: 0 })
  assert.deepEqual(starColourMix(14.7), { from: 12, to: 12, t: 0 })
  // 硬切换处两端颜色不同（合成端点）：0.09 与 0.10 的颜色差 > 0.01
  const a = evaluateStarColour(STOPS, starColourMix(0.09))
  const b = evaluateStarColour(STOPS, starColourMix(0.1))
  assert.ok(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 0.01)
})

test('取色前先取整到两位小数：差在千分位的两个星级在断点附近给出不同颜色（2.504 ⇒ 2.50 恰在断点；2.505 ⇒ 2.51 已越过）', () => {
  assert.equal(starColourMix(2.504).t, 0)
  assert.equal(starColourMix(2.504).from, 4)
  const over = starColourMix(2.505)
  assert.equal(over.from, 4)
  assert.equal(over.to, 5)
  assert.ok(Math.abs(over.t - (Math.fround(2.51) - Math.fround(2.5)) / (Math.fround(3.3) - Math.fround(2.5))) < 1e-6)
})

test('整条曲线扫描（0 到 12，步长 0.001）：按「下标 + 比例」求出的颜色 = 独立的官方算法复现（线性 RGB 混合），误差 < 1e-5', () => {
  let worst = 0
  let checked = 0
  for (let n = 0; n <= 12000; n++) {
    const star = n / 1000
    // 取整的十进制/二进制分歧只出现在精确的千分位半数，这些点（n % 10 === 5 且两者算出不同结果）单独跳过，由上面的用例覆盖。
    if (n % 10 === 5) continue
    const got = evaluateStarColour(STOPS, starColourMix(star))
    const want = referenceColour(star)
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(got[k]! - want[k]!))
    checked++
  }
  assert.ok(checked > 10000)
  assert.ok(worst < 1e-5, `最大偏差 ${worst}`)
})

test('下标单调：星级越高 from 越不小；t 恒在 [0, 1]；相邻整条曲线上除 0.1 处硬切换外颜色连续（跳变 < 0.2，合成端点）', () => {
  let prevFrom = 0
  let prev: Rgb | null = null
  for (let n = 0; n <= 1300; n++) {
    const star = n / 100
    const mix = starColourMix(star)
    assert.ok(mix.from >= prevFrom, `star=${star} from 回退`)
    assert.ok(mix.t >= 0 && mix.t <= 1)
    prevFrom = mix.from
    const c = evaluateStarColour(STOPS, mix)
    if (prev && n !== 10) {
      const jump = Math.max(Math.abs(c[0] - prev[0]), Math.abs(c[1] - prev[1]), Math.abs(c[2] - prev[2]))
      assert.ok(jump < 0.2, `star=${star} 与前一档颜色跳变 ${jump}`)
    }
    prev = c
  }
})

test('混色在线性 RGB 里做（Interpolation.cs:269-278），不是 sRGB 编码空间：黑到白的 50% 是 sRGB 0.7354，不是 0.5', () => {
  const mid = mixSrgbLinear([0, 0, 0], [1, 1, 1], 0.5)
  assert.ok(Math.abs(mid[0] - 0.735357) < 1e-5, `得到 ${mid[0]}`)
  assert.ok(mid[0] > 0.7)
  // 线性空间里确实是 0.5
  assert.ok(Math.abs(srgbToLinear(mid[0]) - 0.5) < 1e-9)
  // 往返
  for (const v of [0, 0.001, 0.02, 0.2, 0.5, 0.9, 1]) assert.ok(Math.abs(linearToSrgb(srgbToLinear(v)) - v) < 1e-12)
  // 两端不变
  closeRgb(mixSrgbLinear([0.2, 0.4, 0.8], [0.9, 0.1, 0.3], 0), [0.2, 0.4, 0.8], 1e-12, 't=0')
  closeRgb(mixSrgbLinear([0.2, 0.4, 0.8], [0.9, 0.1, 0.3], 1), [0.9, 0.1, 0.3], 1e-12, 't=1')
})

test('CSS 表达式：t=0 是 var(--star-N)；否则 color-mix(in srgb-linear, var(--star-to) P%, var(--star-from))，P = t×100，4 位小数；永远不是 in srgb', () => {
  assert.equal(starColour(0), 'var(--star-0)')
  assert.equal(starColour(10), 'var(--star-12)')
  assert.equal(starColour(2.5), 'var(--star-4)')
  assert.equal(starColourCss({ from: 4, to: 5, t: 0.25 }), 'color-mix(in srgb-linear, var(--star-5) 25%, var(--star-4))')
  assert.equal(starColourCss({ from: 4, to: 5, t: 1 / 3 }), 'color-mix(in srgb-linear, var(--star-5) 33.3333%, var(--star-4))')
  assert.equal(starColourCss({ from: 4, to: 4, t: 0.5 }), 'var(--star-4)')
  const sample = starColour(3.1)
  assert.match(sample, /^color-mix\(in srgb-linear, var\(--star-5\) [0-9.]+%, var\(--star-4\)\)$/)
  assert.ok(!sample.includes('in srgb,'))
  // 百分比与 t 一致
  const mix = starColourMix(3.1)
  const percent = Number(/ ([0-9.]+)%/.exec(sample)![1])
  assert.ok(Math.abs(percent - mix.t * 100) < 6e-5)
})

// 43o PILLTONE-6035：字色档不再照官方 6.5 星分界，改成按本仓色板推出的三个切换点（[0, 3.06) 深 · [3.06, 3.34) 浅 · [3.34, 7.85) 深 · [7.85, ∞) 浅）。
// 这里只钉分界与「先按两位小数取整」的行为；切换点本身对不对（是不是对比度高的那一档）由 `songSelectRowContrast.test.mts` 读 `app.css` 重算。
test('starTextBand：三个切换点 3.06 / 3.34 / 7.85，先按两位小数四舍五入（3.056 → 3.06 → 浅；3.054 → 3.05 → 深）', async () => {
  const { starTextBand } = await import('./songSelectStarColour.ts')
  assert.equal(starTextBand(0), 'dark')
  assert.equal(starTextBand(3.05), 'dark')
  assert.equal(starTextBand(3.054), 'dark')
  assert.equal(starTextBand(3.06), 'light')
  assert.equal(starTextBand(3.056), 'light')
  assert.equal(starTextBand(3.33), 'light')
  assert.equal(starTextBand(3.34), 'dark')
  assert.equal(starTextBand(6.5), 'dark') // 官方在这里换浅字；本仓色板 6.5–7.8 星是亮橄榄色，仍用深字
  assert.equal(starTextBand(7.84), 'dark')
  assert.equal(starTextBand(7.85), 'light')
  assert.equal(starTextBand(9.4), 'light')
  assert.equal(starTextBand(12), 'light')
  assert.equal(starTextBand(-1), 'dark')
})

// 340 第 5 项：按难度分组的组标题配色。官方 `osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:150-159`：
// `starNumber = (int)stars`；`ratingColour = starNumber >= 9 ? OsuColour.Gray(0.2f) : ForStarDifficulty(starNumber)`（:152）；
// 底色 `Darken(1f)`（:156，即 sRGB 减半）；图标 `starNumber >= 7 ? Content1 : Background5`（:158）；标题恒为 Content1（:159）。
test('groupStarPalette：9 星及以上的边框与底色用灰（Gray(0.2f) = #333），低于 9 星照 ForStarDifficulty', () => {
  assert.equal(groupStarPalette(8).colour, starColour(8))
  assert.equal(groupStarPalette(9).colour, 'rgb(51 51 51)')
  assert.equal(groupStarPalette(15).colour, 'rgb(51 51 51)')
})

test('groupStarPalette：底色是边框色的 Darken(1f)（sRGB 减半）；9 星以下和以上都照这一条', () => {
  assert.equal(groupStarPalette(3).surface, `color-mix(in srgb, ${starColour(3)} 50%, black)`)
  assert.equal(groupStarPalette(9).surface, 'color-mix(in srgb, rgb(51 51 51) 50%, black)')
})

test('groupStarPalette：图标 ≥7 星用 Content1，否则 Background5；标题恒为 Content1', () => {
  assert.equal(groupStarPalette(6).icon, 'var(--ov-background5)')
  assert.equal(groupStarPalette(7).icon, 'var(--ov-content1)')
  assert.equal(groupStarPalette(15).icon, 'var(--ov-content1)')
  assert.equal(groupStarPalette(0).title, 'var(--ov-content1)')
  assert.equal(groupStarPalette(12).title, 'var(--ov-content1)')
})
