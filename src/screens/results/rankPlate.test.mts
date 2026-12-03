// #17 PR-B：评级牌（R2 实心斜切牌）的几何、牌色令牌与银色规则。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ScoreRank, adjustRankForSilverMods, hasSilverRankMod } from '../../scoring/rank.ts'
import { PLATE_HEIGHT, PLATE_SHEAR, glyphShape, plateGeometry, plateTokenOf } from './rankPlate.ts'

const ALL = [ScoreRank.F, ScoreRank.D, ScoreRank.C, ScoreRank.B, ScoreRank.A, ScoreRank.S, ScoreRank.SH, ScoreRank.X, ScoreRank.XH]

const APP_CSS = readFileSync(fileURLToPath(new URL('../../app.css', import.meta.url)), 'utf8')
function tokenValue(name: string): string {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(APP_CSS)
  assert.ok(m, `app.css 声明了 ${name}`)
  return m[1]!.trim().toLowerCase()
}

test('九档评级各有自己的牌色令牌，银色 XH / SH 不与 SS / S 共用', () => {
  const tokens = ALL.map(plateTokenOf)
  assert.equal(new Set(tokens).size, 9, tokens.join(' '))
  assert.equal(plateTokenOf(ScoreRank.XH), '--rank-plate-xh')
  assert.equal(plateTokenOf(ScoreRank.SH), '--rank-plate-sh')
  assert.equal(plateTokenOf(ScoreRank.F), '--rank-plate-f')
})

test('牌色：S 是 #7fc6ef，与 B 分得开；九个值互不相同，也不等于官方 `OsuColour.ForRank` 的任何一个 hex', () => {
  assert.equal(tokenValue('--rank-plate-s'), '#7fc6ef')
  assert.notEqual(tokenValue('--rank-plate-s'), tokenValue('--rank-plate-b'))
  const values = ALL.map((r) => tokenValue(plateTokenOf(r)))
  assert.equal(new Set(values).size, 9, values.join(' '))
  // 官方 `OsuColour.ForRank`（pinned-b11b274d `osu.Game/Graphics/OsuColour.cs:83-108`）。
  const official = ['#de31ae', '#02b5c3', '#88da20', '#e3b130', '#ff8e5d', '#ff5a5a', '#3f3f3f']
  for (const v of values) assert.ok(!official.includes(v), `${v} 不得等于官方评级色`)
})

test('银色照官方 `ModHidden.AdjustRank` / `ModFlashlight.AdjustRank`：HD、FL（及 mania 的 CO、FI）把 X 换成 XH、S 换成 SH，其余不变', () => {
  assert.equal(hasSilverRankMod(['HD']), true)
  assert.equal(hasSilverRankMod(['FL']), true)
  assert.equal(hasSilverRankMod(['HR', 'DT']), false)
  assert.equal(adjustRankForSilverMods(ScoreRank.X, true), ScoreRank.XH)
  assert.equal(adjustRankForSilverMods(ScoreRank.S, true), ScoreRank.SH)
  for (const r of [ScoreRank.A, ScoreRank.B, ScoreRank.C, ScoreRank.D]) assert.equal(adjustRankForSilverMods(r, true), r)
  assert.equal(adjustRankForSilverMods(ScoreRank.X, false), ScoreRank.X)
  // 银色牌与金 / 蓝牌的字母相同（官方 `DrawableRank.GetRankLetter`），只换牌色。
  assert.equal(plateGeometry(ScoreRank.XH).letters, 'SS')
  assert.equal(plateGeometry(ScoreRank.SH).letters, 'S')
})

test('牌是 0.2 斜切的平行四边形；SS 比 S 宽，字母组居中、在牌内', () => {
  for (const rank of ALL) {
    for (const size of ['hero', 'compact'] as const) {
      const g = plateGeometry(rank, size)
      assert.equal(g.height, PLATE_HEIGHT)
      assert.ok(Number.isFinite(g.width) && g.width > PLATE_SHEAR * PLATE_HEIGHT, `${g.letters} ${size} 宽 ${g.width}`)
      const nums = g.platePath.match(/-?\d+(\.\d+)?/g)!.map(Number)
      // M sh 0 L W 0 L W-sh H L 0 H：顶边比底边右移 0.2 H。
      assert.deepEqual(nums, [PLATE_SHEAR * PLATE_HEIGHT, 0, g.width, 0, g.width - PLATE_SHEAR * PLATE_HEIGHT, PLATE_HEIGHT, 0, PLATE_HEIGHT].map((n) => Math.round(n * 1000) / 1000))
      const wordWidth = g.glyphs.at(-1)!.x + g.glyphs.at(-1)!.shape.width
      const left = g.letterX
      const right = g.letterX + wordWidth * g.letterScale
      assert.ok(Math.abs(left - (g.width - right)) < 1e-9, '字母组水平居中')
      // 字母组的左下角不越过牌的左斜边（斜边在高 y 处的 x 是 0.2·(H − y)）。
      const bottom = g.letterY + 100 * g.letterScale
      assert.ok(left >= PLATE_SHEAR * (PLATE_HEIGHT - bottom), `${g.letters} ${size}：字在牌内`)
      assert.ok(right <= g.width - PLATE_SHEAR * g.letterY, `${g.letters} ${size}：字在牌内（右上）`)
    }
  }
  assert.ok(plateGeometry(ScoreRank.X).width > plateGeometry(ScoreRank.S).width)
  assert.equal(plateGeometry(ScoreRank.A).letters, 'A')
  assert.equal(plateGeometry(ScoreRank.F).letters, 'F')
})

test('小牌在 22 px 高时笔画与 SS 的字间距都在 2 px 以上（缩小后不糊）', () => {
  const px = 22
  for (const rank of [ScoreRank.X, ScoreRank.S, ScoreRank.B]) {
    const g = plateGeometry(rank, 'compact')
    const pxPerUnit = (px / PLATE_HEIGHT) * g.letterScale
    assert.ok(g.stroke * pxPerUnit >= 2, `${g.letters}：笔画 ${(g.stroke * pxPerUnit).toFixed(2)} px`)
    if (g.glyphs.length > 1) {
      const gap = g.glyphs[1]!.x - (g.glyphs[0]!.x + g.glyphs[0]!.shape.width)
      assert.ok(gap * pxPerUnit >= 2, `${g.letters}：字间距 ${(gap * pxPerUnit).toFixed(2)} px`)
    }
  }
})

test('字形的路径与切口都是有限数（没有 NaN）', () => {
  for (const ch of ['S', 'A', 'B', 'C', 'D', 'F']) {
    const s = glyphShape(ch, 18)
    const text = [...s.strokes, ...s.fills].join(' ')
    assert.ok(!/NaN|Infinity/.test(text), ch)
    for (const poly of s.cuts) for (const [x, y] of poly) assert.ok(Number.isFinite(x) && Number.isFinite(y), ch)
    assert.ok(s.strokes.length + s.fills.length > 0, ch)
  }
})
