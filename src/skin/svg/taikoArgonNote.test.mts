// 339：内置皮肤的 taiko 打击音符改用 Argon 彩色贴图（`taikoArgonDon` / `taikoArgonKat`）的结构单测。
//
// 期望值全部手写（出处写在各处注释里，官方 `pinned-b11b274d`），不 import 被测的常量：
// - `ArgonCirclePiece.cs:59-63`：底是 `Circle`，颜色 `Color4(0, 0, 0, 190)`；
// - `ArgonCirclePiece.cs:64-65`：外环 `RingPiece(20 / 70)`、内环 `RingPiece(5 / 70)`；`RingPiece.cs:37`：边框厚 = 相对值 × DrawSize.Y，边框画在圆的边缘之内；
// - `ArgonCirclePiece.cs:38`：外环颜色 accent × 0.5 alpha；`:39` 内环颜色 accent；
// - `ArgonCentreCirclePiece.cs:18-21`、`ArgonRimCirclePiece.cs:18-21`：accent 是竖直渐变（顶 → 底）；
// - `ArgonCirclePiece.cs:20`：`ICON_SIZE = 20 / 70f`；`ArgonCentreCirclePiece.cs:23-31`：angle-left 图标，`Size = ICON_SIZE`、`Scale = (0.8, 1)`，颜色缺省白；
// - 层序：底、外环、内环、图标（闪层不在贴图里，见渲染器）。
//
// 像素级的读回（渐变端点、环厚比例、图标高宽）在 `tests/339-taiko-argon-note.spec.ts`。
import test from 'node:test'
import assert from 'node:assert/strict'
import * as taikoTextures from './taikoTextures.ts'
import { TAIKO_GLYPHS } from './taikoTextures.ts'
import { TEXTURE_CATALOGUE } from './catalogue.ts'

type Builder = () => string
const builders = taikoTextures as unknown as Record<string, Builder | undefined>

/** 逻辑尺寸（viewBox）= 贴图一边的逻辑单位；栅格尺寸 = 3 倍（`svgDataUri` 的 `RASTER_SCALE`）。 */
const SIZE = 64
const RASTER = 192
/** 图标的方框边长 = ICON_SIZE × 直径（`ArgonCirclePiece.cs:20`）。 */
const ICON_BOX = (20 / 70) * SIZE

function build(name: string): string {
  const fn = builders[name]
  assert.equal(typeof fn, 'function', `${name} 应导出为生成器函数`)
  return fn!()
}

function svgOf(uri: string): string {
  assert.ok(uri.startsWith('data:image/svg+xml;base64,'), '应是 svg data URI')
  return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('latin1')
}

const hex = (c: readonly number[]) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')

const CASES = [
  { name: 'taikoArgonDon', top: [241, 0, 0], bottom: [167, 0, 0] },
  { name: 'taikoArgonKat', top: [0, 161, 241], bottom: [0, 111, 167] },
] as const

for (const c of CASES) {
  test(`339 ${c.name}：纯 ASCII、栅格 ${RASTER} px、viewBox ${SIZE}，竖直渐变顶 ${hex(c.top)} → 底 ${hex(c.bottom)}（ArgonCentre/RimCirclePiece.cs:18-21）`, () => {
    const svg = svgOf(build(c.name))
    for (let i = 0; i < svg.length; i++) assert.ok(svg.charCodeAt(i) <= 0x7f, `第 ${i} 字符越界（必须是纯 ASCII）`)
    assert.match(svg, new RegExp(`width="${RASTER}" height="${RASTER}" viewBox="0 0 ${SIZE} ${SIZE}"`))
    // objectBoundingBox 的竖直渐变：y1 = 0（顶）→ y2 = 1（底），跨整个直径。
    assert.match(svg, /<linearGradient [^>]*x1="0" y1="0" x2="0" y2="1"/)
    assert.ok(svg.includes(`<stop offset="0" stop-color="${hex(c.top)}"/>`), `顶色 ${hex(c.top)} 缺失`)
    assert.ok(svg.includes(`<stop offset="1" stop-color="${hex(c.bottom)}"/>`), `底色 ${hex(c.bottom)} 缺失`)
  })

  test(`339 ${c.name}：层序与几何：黑底 α190 铺满；外环厚 20/70（accent × 0.5）；内环厚 5/70（accent）；图标在最上且横向 0.8`, () => {
    const svg = svgOf(build(c.name))

    // 底：整圆，r = 直径的一半，黑色，α = 190 / 255（ArgonCirclePiece.cs:62）。
    const baseMatch = svg.match(new RegExp(`<circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2}" fill="#000000" fill-opacity="([\\d.]+)"/>`))
    assert.ok(baseMatch, '黑底圆缺失（应是铺满直径的整圆）')
    assert.ok(Math.abs(Number(baseMatch![1]) - 190 / 255) < 1e-3, `黑底 α 应为 190/255，实际 ${baseMatch![1]}`)
    const baseAt = baseMatch!.index!

    // 两个环：填充的圆环面（evenodd 双圆），外缘都是整个直径（RingPiece 的边框画在边缘之内）。
    const rings = [...svg.matchAll(/<path fill-rule="evenodd" fill="url\(#([^)]+)\)"(?: fill-opacity="([\d.]+)")? d="([^"]+)"/g)]
    assert.equal(rings.length, 2, `应有外环、内环两个圆环面，实际 ${rings.length}`)
    const [outer, inner] = rings as unknown as [RegExpMatchArray, RegExpMatchArray]
    assert.equal(outer[1], inner[1], '两个环应共用同一个竖直渐变（同一个 accent）')

    const radii = (d: string) => {
      const o = d.match(/ a ([\d.]+) \1 0 1 0 /)
      const i = d.match(/ a ([\d.]+) \1 0 1 1 /)
      assert.ok(o && i, '圆环面的两个圆缺失')
      return { outerR: Number(o![1]), innerR: Number(i![1]) }
    }
    const ro = radii(outer[3]!)
    const ri = radii(inner[3]!)
    const half = SIZE / 2
    assert.ok(Math.abs(ro.outerR - half) < 1e-6, `外环外缘 = 半径 ${half}，实际 ${ro.outerR}`)
    assert.ok(Math.abs(ro.innerR - (half - (20 / 70) * SIZE)) < 1e-6, `外环内缘 = ${half} − 20/70·直径 = ${half - (20 / 70) * SIZE}，实际 ${ro.innerR}`)
    assert.ok(Math.abs(ri.outerR - half) < 1e-6, `内环外缘 = 半径 ${half}，实际 ${ri.outerR}`)
    assert.ok(Math.abs(ri.innerR - (half - (5 / 70) * SIZE)) < 1e-6, `内环内缘 = ${half} − 5/70·直径 = ${half - (5 / 70) * SIZE}，实际 ${ri.innerR}`)

    // 外环半透明（accent × 0.5 alpha），内环不透明（accent）。
    assert.ok(outer[2] !== undefined && Math.abs(Number(outer[2]) - 0.5) < 1e-9, `外环 fill-opacity 应为 0.5，实际 ${outer[2]}`)
    assert.ok(inner[2] === undefined || Math.abs(Number(inner[2]) - 1) < 1e-9, `内环应不透明，实际 ${inner[2]}`)

    // 图标：angle-left，方框 = ICON_SIZE × 直径，居中，墨迹等比适配进方框，再横向 × 0.8。
    const g = TAIKO_GLYPHS['taiko-glyph-chevron']
    const inkW = g.maxX - g.minX
    const inkH = g.maxY - g.minY
    const s = Math.min(ICON_BOX / inkW, ICON_BOX / inkH)
    const icon = svg.match(
      new RegExp(
        `<g transform="translate\\(${half} ${half}\\) scale\\(([\\d.e-]+) ([\\d.e-]+)\\) translate\\(([-\\d.e]+) ([-\\d.e]+)\\)"><path d="[^"]+" fill="#ffffff"/></g>`,
      ),
    )
    assert.ok(icon, '图标（白色 angle-left）缺失或变换不对')
    assert.ok(Math.abs(Number(icon![2]) - s) < 1e-6, `图标纵向缩放应为 ICON_SIZE 适配比例 ${s}，实际 ${icon![2]}`)
    assert.ok(Math.abs(Number(icon![1]) - 0.8 * s) < 1e-6, `图标横向缩放应为纵向的 0.8 倍（${0.8 * s}），实际 ${icon![1]}`)
    assert.ok(Math.abs(Number(icon![3]) + (g.minX + g.maxX) / 2) < 1e-3, '墨迹框中心应平移到原点')
    assert.ok(Math.abs(Number(icon![4]) + (g.minY + g.maxY) / 2) < 1e-3, '墨迹框中心应平移到原点')

    // 层序：底 < 外环 < 内环 < 图标。
    assert.ok(baseAt < outer.index! && outer.index! < inner.index! && inner.index! < icon!.index!, '层序应为 底、外环、内环、图标')
  })
}

test('339 贴图是 Argon 彩色的，不能再进 ruleset 的 tint：catalogue 里 tintable 为 false；旧的 taiko-don / taiko-kat 仍是可 tint 的无彩色', () => {
  const catalogue = TEXTURE_CATALOGUE as unknown as Record<string, { tintable: boolean } | undefined>
  assert.equal(catalogue['taiko-argon-don']?.tintable, false, 'taiko-argon-don 应登记为 tintable: false')
  assert.equal(catalogue['taiko-argon-kat']?.tintable, false, 'taiko-argon-kat 应登记为 tintable: false')
  assert.equal(catalogue['taiko-don']?.tintable, true, '旧的 taiko-don 不动（导入皮肤缺 taikohitcircle 时的回落仍走它）')
  assert.equal(catalogue['taiko-kat']?.tintable, true, '旧的 taiko-kat 不动')
})
