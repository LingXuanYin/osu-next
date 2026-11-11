// 43v：评级小牌（`DrawableRank.svelte`）的对比度与可读名称。
//
// 小牌在选歌页的难度面板上是评级的**唯一载体**（没有别的文字写着「A」「S」），所以字母必须读得清：WCAG 1.4.3 正文 4.5:1。
// 官方字母颜色（`DrawableRank.cs:89-117` 的 hex，本仓抄进 `--rank-letter-*`）压在本仓自选的评级底色（`--rank-*`，SPEC §0 不抄官方蓝色系）上，
// 逐档量出来有七档不到 4.5:1（X 2.22、S 2.10、A 3.36、XH 1.12、SH 1.22、F 2.05，D 是 4.497——显示成 4.50，票面没列但同样不够，下面第一条测试把这组读数钉死，证明本测试的量法与票面一致）。
// 金色 / 银色字母在 X / S / XH / SH 的底色上无论怎样调字母色都过不了线（金色字母的亮度 0.55–0.80，底色亮度 0.19–0.58，最大反差不到 3.7），
// 所以处理方式是**描边**：字母外面一圈实心描边色（`--rank-edge-*`），字母与紧贴它的描边色之间的反差 ≥ 4.5:1。
// 量法：字母（渐变取两端的最差一端）对「紧贴字母的颜色」；有描边的是描边色，描边是实心的，不随底下三角纹的深浅（底色 ÷1.1 … ×1.1）变。
// 描边宽度不能小到看不见：最小的小牌（结算页的 28 × 14）上至少 1 px。
//
// 期望的颜色一律从 `src/app.css` 的令牌里读，不在测试里再写一份色值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ScoreRank } from '../scoring/rank.ts'
import { RANK_EDGE_CQH, rankAriaLabel, rankBadgeStyle } from './rankBadgeStyle.ts'

type Rgb = readonly [number, number, number]

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8')

function token(name: string): string {
  const match = new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(css)
  assert.ok(match, `app.css 里没有令牌 ${name}`)
  return match[1]!.replace(/\/\*.*?\*\//g, '').trim()
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const f = (n: number): number => {
    const k = (n + h / 30) % 12
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
    return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [f(0), f(8), f(4)]
}

/** 令牌值是 `#rrggbb` 或 `hsl(h s% l%)` 两种写法之一。 */
function colourOf(name: string): Rgb {
  const raw = token(name)
  const hex = /^#([0-9a-f]{6})$/i.exec(raw)
  if (hex) {
    const n = parseInt(hex[1]!, 16)
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  const hsl = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/.exec(raw)
  assert.ok(hsl, `读不出颜色 ${name}：${raw}`)
  return hslToRgb(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]))
}

const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const luminance = (c: Rgb): number => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
function contrast(a: Rgb, b: Rgb): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

const AA = 4.5
const ALL_RANKS = Object.values(ScoreRank) as ScoreRank[]
/** 评级底色令牌（`rankCssVar` 的口径：`--rank-<小写名>`；F 是 `--rank-f`）。 */
const baseToken = (rank: ScoreRank): string => `--rank-${(Object.keys(ScoreRank) as (keyof typeof ScoreRank)[]).find((k) => ScoreRank[k] === rank)!.toLowerCase()}`

function worstLetterContrast(rank: ScoreRank, backing: Rgb): number {
  return Math.min(...rankBadgeStyle(rank).letterTokens.map((name) => contrast(colourOf(name), backing)))
}

test('对照：不描边时，字母对评级底色确有七档不到 4.5:1，前六档的读数与票面一致（这条测试能分辨对错）；D 是 4.497，四舍五入显示成 4.50，票面没列，也不够', () => {
  const failing = ALL_RANKS.filter((rank) => worstLetterContrast(rank, colourOf(baseToken(rank))) < AA)
  const reading = (rank: ScoreRank): string => worstLetterContrast(rank, colourOf(baseToken(rank))).toFixed(2)
  assert.deepEqual(
    failing.map((rank) => `${baseToken(rank)} ${reading(rank)}`).sort(),
    ['--rank-a 3.36', '--rank-d 4.50', '--rank-f 2.05', '--rank-s 2.10', '--rank-sh 1.22', '--rank-x 2.22', '--rank-xh 1.12'],
  )
})

for (const rank of ALL_RANKS) {
  const name = baseToken(rank).replace('--rank-', '').toUpperCase()
  test(`评级 ${name}：字母（渐变两端的最差一端）对紧贴它的描边色 ≥ 4.5:1`, (t) => {
    const style = rankBadgeStyle(rank)
    const ratio = worstLetterContrast(rank, colourOf(style.edgeToken))
    t.diagnostic(`${name}：${style.edgeToken} ${ratio.toFixed(2)}:1`)
    assert.ok(ratio >= AA, `${name}：字母对描边 ${style.edgeToken} 只有 ${ratio.toFixed(3)}:1，低于 ${AA}:1`)
  })
}

test('描边宽度：最小的小牌（高 14 px，结算页）上至少 1 px', () => {
  assert.ok((RANK_EDGE_CQH / 100) * 14 >= 1, `描边 ${RANK_EDGE_CQH}cqh 在 14 px 高的小牌上只有 ${(RANK_EDGE_CQH / 100) * 14} px`)
})

test('每个评级档都有字母令牌与描边令牌，且令牌在 app.css 里存在', () => {
  for (const rank of ALL_RANKS) {
    const style = rankBadgeStyle(rank)
    assert.ok(style.letterTokens.length >= 1 && style.letterTokens.length <= 2, `${rank}：字母渐变取 1 或 2 个令牌`)
    for (const name of [...style.letterTokens, style.edgeToken]) colourOf(name)
  }
})

test('可读名称：评级 + 字母；X / XH 的字母是 SS、S / SH 是 S（官方 `DrawableRank.GetRankLetter`），银色在字母之外只靠颜色，所以名称里要写出「银色」', () => {
  assert.equal(rankAriaLabel(ScoreRank.X), '评级 SS')
  assert.equal(rankAriaLabel(ScoreRank.XH), '评级 SS（银色）')
  assert.equal(rankAriaLabel(ScoreRank.S), '评级 S')
  assert.equal(rankAriaLabel(ScoreRank.SH), '评级 S（银色）')
  assert.equal(rankAriaLabel(ScoreRank.A), '评级 A')
  assert.equal(rankAriaLabel(ScoreRank.B), '评级 B')
  assert.equal(rankAriaLabel(ScoreRank.C), '评级 C')
  assert.equal(rankAriaLabel(ScoreRank.D), '评级 D')
  assert.equal(rankAriaLabel(ScoreRank.F), '评级 F')
})
