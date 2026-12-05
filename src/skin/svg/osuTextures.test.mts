// #123：内置 approach 圈与 Argon 边框的贴图几何。
// approach：官方颜色 = accent（`DefaultApproachCircle.cs:39`）、不透明度 0.9 只在 `DrawableHitCircle.cs:190` 的 `FadeTo(0.9f, …)` 乘一次，
// 所以贴图本身是满白、满不透明（会被 tint 相乘，按 CLAUDE.md 画成无彩色）。
// 几何：`DefaultApproachCircle.cs:24-26` 的目的是让环在撞上命中圈时消失、不盖到边框上 ⇒ 缩放到 1 时环的内缘落在命中圈外缘（直径 128 单位，半径 64）。
// 贴图坐标 1 单位 = 命中圈直径 / 128；环宽 = 2 × 128 / 58 × 1.1 = 4.8552（本仓自选的环宽，沿用改前），外缘 68.855。
// 透明边：会缩小显示的环形贴图四周各留 3 单位透明边，环的外缘不贴到贴图边缘（否则四个端点处精灵四边形的边界就是硬边，纹理过滤管不到）。
//   approach 画布 = 2 × ceil(68.855 + 3) = 144；Argon 边框画布 = 128 + 2 × 3 = 134，外缘仍是半径 64。
import test from 'node:test'
import assert from 'node:assert/strict'
import { approachCircle, argonCircleBorder, argonCircleBorderFade } from './osuTextures.ts'

function svgOf(uri: string): string {
  return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('latin1')
}

function ringOf(svg: string): { canvas: number; cx: number; cy: number; r: number; stroke: string; width: number; opacity: number } {
  const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)
  assert.ok(box, 'viewBox')
  assert.equal(box[1], box[2], '正方形画布')
  const ring = /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="none" stroke="([^"]+)" stroke-width="([\d.]+)" stroke-opacity="([\d.]+)"\/>/.exec(svg)
  assert.ok(ring, '一个描边圆环')
  return { canvas: Number(box[1]), cx: Number(ring[1]), cy: Number(ring[2]), r: Number(ring[3]), stroke: ring[4]!, width: Number(ring[5]), opacity: Number(ring[6]) }
}

test('approach 圈：满白、满不透明，画布 144，环的内缘半径 64（外缘 64 + 4.8552），外缘到贴图边缘留 3 单位以上的透明边', () => {
  const g = ringOf(svgOf(approachCircle()))
  assert.equal(g.canvas, 144, '画布 144 × 144')
  assert.equal(g.cx, 72)
  assert.equal(g.cy, 72)
  assert.equal(g.stroke, 'hsl(0, 0%, 100%)', '满白')
  assert.equal(g.opacity, 1, '满不透明（0.9 只在渲染层乘一次）')
  assert.ok(Math.abs(g.width - 4.8552) < 1e-3, `环宽 4.8552，实际 ${g.width}`)
  assert.ok(Math.abs(g.r - g.width / 2 - 64) < 1e-9, `内缘半径 64，实际 ${g.r - g.width / 2}`)
  assert.ok(g.canvas / 2 - (g.r + g.width / 2) >= 3, `外缘到边缘的透明边 ${g.canvas / 2 - (g.r + g.width / 2)}`)
})

test('Argon 边框各档（含渐变层）：画布 134，环居中、外缘仍是半径 64，四周各留 3 单位透明边', () => {
  for (const [name, build] of [
    ['argon-circle-border', argonCircleBorder],
    ['argon-circle-borderfade', argonCircleBorderFade],
  ] as const) {
    for (let bank = 0; bank < 6; bank++) {
      const svg = svgOf(build(bank))
      const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!
      assert.equal(Number(box[1]), 134, `${name}-${bank} 画布 134`)
      const c = /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"[^>]*stroke-width="([\d.]+)"/.exec(svg)!
      assert.equal(Number(c[1]), 67, `${name}-${bank} 居中`)
      assert.equal(Number(c[2]), 67)
      const outer = Number(c[3]) + Number(c[4]) / 2
      assert.ok(Math.abs(outer - 64) < 1e-9, `${name}-${bank} 外缘 64，实际 ${outer}`)
      assert.equal(67 - outer, 3, `${name}-${bank} 透明边 3`)
    }
  }
})
