import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TEXTURE_CATALOGUE } from './catalogue.ts'
import { auditAchromatic } from './colourAudit.ts'

const DATA_URI_PREFIX = 'data:image/svg+xml;base64,'

test('总表非空，且每条 build() 都产出合法的 svg data URI', () => {
  const names = Object.keys(TEXTURE_CATALOGUE)
  assert.ok(names.length > 0)
  for (const name of names) {
    const uri = TEXTURE_CATALOGUE[name].build()
    assert.ok(uri.startsWith(DATA_URI_PREFIX), `${name} 没有产出 svg data URI`)
    const decoded = atob(uri.slice(DATA_URI_PREFIX.length))
    assert.match(decoded, /^<svg /, `${name} 解码后不是 <svg 开头`)
    assert.match(decoded, /<\/svg>$/, `${name} 解码后不是 </svg> 结尾`)
  }
})

test('每条纹理生成的 SVG 都是纯 ASCII（svgDataUri 内部已经 assertAscii，这里再从总表层面兜底一次，防止未来有生成器绕过 svgDataUri 直接拼字符串）', () => {
  for (const [name, entry] of Object.entries(TEXTURE_CATALOGUE)) {
    const uri = entry.build()
    for (let i = 0; i < uri.length; i++) {
      assert.ok(uri.charCodeAt(i) <= 0x7f, `${name} 的 data URI 含非 ASCII 字符`)
    }
  }
})

test('标记为 tintable 的纹理，其全部 fill/stroke/stop-color 都是无彩色', () => {
  const failures: string[] = []
  for (const [name, entry] of Object.entries(TEXTURE_CATALOGUE)) {
    if (!entry.tintable) continue
    const uri = entry.build()
    const decoded = atob(uri.slice(DATA_URI_PREFIX.length))
    const result = auditAchromatic(decoded)
    if (!result.ok) {
      failures.push(`${name}: ${result.offenders.map((o) => o.value).join(', ')}`)
    }
  }
  assert.deepEqual(failures, [], `以下 tintable 纹理含非无彩色 fill/stroke/stop-color：\n${failures.join('\n')}`)
})

test('总表里同时存在 tintable 与非 tintable 的纹理（不是形式主义地全标一个值）', () => {
  const values = Object.values(TEXTURE_CATALOGUE).map((e) => e.tintable)
  assert.ok(values.includes(true), '应该至少有一个 tintable 纹理')
  assert.ok(values.includes(false), '应该至少有一个非 tintable 纹理')
})

test('四个模式相关的逻辑名前缀都能在总表里找到至少一条', () => {
  const names = Object.keys(TEXTURE_CATALOGUE)
  assert.ok(names.some((n) => n === 'hitcircle'), 'osu!standard')
  assert.ok(names.some((n) => n.startsWith('taiko-')), 'taiko')
  assert.ok(names.some((n) => n.startsWith('catch-')), 'catch')
  assert.ok(names.some((n) => n.startsWith('mania-')), 'mania')
  assert.ok(names.some((n) => n.startsWith('cursor')), 'cursor（osu!/catch 共用）')
})

// 17b S2b：内置命中圈拆成 Argon 的几层（`ArgonMainCirclePiece.cs:62-112`）。灰度系数是官方 `Darken(a)` = 各色道乘 1/(1+a)（`Color4Extensions.cs:113`）。
function decode(name: string): string {
  return atob(TEXTURE_CATALOGUE[name]!.build().slice(DATA_URI_PREFIX.length))
}

test('Argon 命中圈的分层纹理都在总表里且可 tint；hitcircle 与 hitcircleoverlay 仍在（导入皮肤与滑条尾用）', () => {
  const layers = [
    'argon-circle-outerfill',
    'argon-circle-outergradient',
    'argon-circle-inner',
    'argon-circle-kiai',
    'argon-circle-border',
    'argon-circle-borderfade',
    'argon-circle-flash',
    'argon-followcircle',
    'argon-judgement-ring-small',
    'argon-judgement-ring-large',
    'argon-judgement-dot',
  ]
  for (const name of layers) {
    assert.ok(TEXTURE_CATALOGUE[name], `总表里应有 ${name}`)
    assert.equal(TEXTURE_CATALOGUE[name]!.tintable, true, `${name} 要乘强调色或判定色，必须可 tint`)
  }
  assert.ok(TEXTURE_CATALOGUE['hitcircle'], 'hitcircle 照旧给导入皮肤与滑条尾')
  assert.ok(TEXTURE_CATALOGUE['hitcircleoverlay'])
})

test('Argon 命中圈各层的灰度系数：外/内填充 1/5 = 20%；外渐变 100% → 1/1.1 = 90.91%；内渐变 1/1.5 = 66.67% → 1/1.6 = 62.5%', () => {
  // 手算：Darken(4) = ×1/5 = 0.2；Darken(0.1) = ×1/1.1 = 0.90909；Darken(0.5) = ×1/1.5 = 0.66667；Darken(0.6) = ×1/1.6 = 0.625。
  assert.match(decode('argon-circle-outerfill'), /fill="hsl\(0, 0%, 20%\)"/)
  const outer = decode('argon-circle-outergradient')
  assert.ok(outer.indexOf('hsl(0, 0%, 100%)') < outer.indexOf('hsl(0, 0%, 90.91%)'), '外渐变：上端 100%，下端 90.91%（竖向从上到下）')
  const inner = decode('argon-circle-inner')
  assert.ok(inner.indexOf('hsl(0, 0%, 66.67%)') < inner.indexOf('hsl(0, 0%, 62.5%)'), '内渐变：上端 66.67%，下端 62.5%')
  assert.match(inner, /fill="hsl\(0, 0%, 20%\)"/, '内填充 20%')
  // 竖向 = 从上到下：渐变向量 x 不变、y 从 0% 到 100%。
  assert.match(outer, /x1="50%" y1="0%" x2="50%" y2="100%"/)
})

test('Argon 命中圈各层的直径（128 画布里）：外填充 127；外渐变 110.35；内渐变 88.28；内填充 66.21；kiai 与边框 128（边宽 4.41）', () => {
  // 手算：BORDER_THICKNESS = 128 × 2/58 = 4.4138；GRADIENT_THICKNESS = 2.5 × 4.4138 = 11.0345；
  //   OUTER = 128 − 4 × 4.4138 = 110.3448（半径 55.1724）；INNER_GRADIENT = OUTER − 2 × 11.0345 = 88.2759（半径 44.1379）；INNER_FILL = 88.2759 − 22.069 = 66.2069（半径 33.1034）。
  const radii = (svg: string) => [...svg.matchAll(/<circle [^>]*\br="([\d.]+)"/g)].map((m) => Number(m[1]))
  assert.deepEqual(radii(decode('argon-circle-outerfill')), [63.5])
  const outer = radii(decode('argon-circle-outergradient'))
  assert.equal(outer.length, 1)
  assert.ok(Math.abs(outer[0]! - 55.1724) < 1e-3, `外渐变半径 ${outer[0]}`)
  const inner = radii(decode('argon-circle-inner'))
  assert.equal(inner.length, 2)
  assert.ok(Math.abs(inner[0]! - 44.1379) < 1e-3, `内渐变半径 ${inner[0]}`)
  assert.ok(Math.abs(inner[1]! - 33.1034) < 1e-3, `内填充半径 ${inner[1]}`)
  assert.deepEqual(radii(decode('argon-circle-kiai')), [64])
  // 边框：环的半径 = 64 − 4.4138/2 = 61.7931，边宽 4.4138
  const border = radii(decode('argon-circle-border'))
  assert.ok(Math.abs(border[0]! - 61.7931) < 1e-3, `边框半径 ${border[0]}`)
  assert.match(decode('argon-circle-border'), /stroke-width="4\.41/)
})

test('Argon 边框的厚度档（17b S2b-F1）：6 档（第 0 档原名，其余加 -1…-5），边框与渐变层各一套，第 k 档纹理边宽 = 4.4138 / r_k，外缘始终是 64', () => {
  // 官方 `RingPiece` 的边宽固定，命中后只缩外径；精灵缩到外径比 r 时屏上边宽 = 纹理边宽 × r，所以第 k 档（外径比 r_k = 1 − 0.19k/5：1、0.962、0.924、0.886、0.848、0.81）的纹理边宽要画成 4.4138 / r_k。
  // 手算（T = 128 × 2/58 = 4.413793）：4.4138、4.5881、4.7768、4.9817、5.2049、5.4491；环的半径 = 64 − 边宽/2：61.7931、61.7059、61.6116、61.5091、61.3975、61.2754。
  const want = [
    [4.4138, 61.7931],
    [4.5881, 61.7059],
    [4.7768, 61.6116],
    [4.9817, 61.5091],
    [5.2049, 61.3975],
    [5.4491, 61.2754],
  ] as const
  for (const base of ['argon-circle-border', 'argon-circle-borderfade']) {
    for (let k = 0; k < want.length; k++) {
      const name = k === 0 ? base : `${base}-${k}`
      assert.ok(TEXTURE_CATALOGUE[name], `总表里应有 ${name}`)
      assert.equal(TEXTURE_CATALOGUE[name]!.tintable, true, `${name} 是白色环，要乘强调色，必须可 tint`)
      const svg = decode(name)
      const stroke = Number(/stroke-width="([\d.]+)"/.exec(svg)![1])
      const r = Number(/<circle [^>]*\br="([\d.]+)"/.exec(svg)![1])
      assert.ok(Math.abs(stroke - want[k]![0]) < 1e-3, `${name} 边宽 ${stroke}，期望 ${want[k]![0]}`)
      assert.ok(Math.abs(r - want[k]![1]) < 1e-3, `${name} 半径 ${r}，期望 ${want[k]![1]}`)
      assert.ok(Math.abs(r + stroke / 2 - 64) < 1e-3, `${name} 外缘应在 64`)
    }
  }
  assert.equal(TEXTURE_CATALOGUE['argon-circle-border-6'], undefined, '只有 6 档')
  assert.equal(TEXTURE_CATALOGUE['argon-circle-borderfade-6'], undefined)
})

test('Argon 闪光的发光图：圆内 alpha 1，圆外按 (1 − d/R)² 衰减到 0（R = 76.8，圆半径 32，画布 218）', () => {
  // 手算：画布半宽 109。圆内到 32 / 109 = 0.2936；发光带 8 段，第 i 段末端 offset = (32 + 76.8 × i/8) / 109，alpha = (1 − i/8)²：
  //   i = 4：offset (32 + 38.4) / 109 = 0.6459，alpha 0.25；i = 8：offset 0.9982，alpha 0。
  const svg = decode('argon-circle-flash')
  assert.match(svg, /width="654" height="654" viewBox="0 0 218 218"/)
  assert.match(svg, /<stop offset="0\.2936" stop-color="hsl\(0, 0%, 100%\)" stop-opacity="1"\/>/)
  assert.match(svg, /<stop offset="0\.6459" stop-color="hsl\(0, 0%, 100%\)" stop-opacity="0\.25"\/>/)
  assert.match(svg, /<stop offset="0\.9982" stop-color="hsl\(0, 0%, 100%\)" stop-opacity="0"\/>/)
})

test('Argon 闪光的发光图（设置「命中光效」关）：发光半径是 0.6 × 64 = 38.4（`ArgonMainCirclePiece.cs:271`），圆半径 32，画布 142；可 tint', () => {
  // 手算：发光半径 OBJECT_RADIUS × 0.6 = 38.4；画布 2 × ceil(32 + 38.4 = 70.4) = 142，半宽 71。
  //   圆内到 32 / 71 = 0.4507；发光带 8 段，第 i 段末端 offset = (32 + 38.4 × i/8) / 71，alpha = (1 − i/8)²：
  //   i = 4：offset (32 + 19.2) / 71 = 0.7211，alpha 0.25；i = 8：offset 70.4 / 71 = 0.9915，alpha 0。
  assert.ok(TEXTURE_CATALOGUE['argon-circle-flash-dim'], '总表里应有 argon-circle-flash-dim')
  assert.equal(TEXTURE_CATALOGUE['argon-circle-flash-dim']!.tintable, true, '要乘强调色，必须可 tint')
  const svg = decode('argon-circle-flash-dim')
  assert.match(svg, /width="426" height="426" viewBox="0 0 142 142"/)
  assert.match(svg, /<stop offset="0\.4507" stop-color="hsl\(0, 0%, 100%\)" stop-opacity="1"\/>/)
  assert.match(svg, /<stop offset="0\.7211" stop-color="hsl\(0, 0%, 100%\)" stop-opacity="0\.25"\/>/)
  assert.match(svg, /<stop offset="0\.9915" stop-color="hsl\(0, 0%, 100%\)" stop-opacity="0"\/>/)
})

test('Argon 跟随圈：边宽 4、内填充 alpha 0.3、竖向渐变 100% → 66.67%（ArgonFollowCircle.cs:28-60，Darken(0.5)）', () => {
  const svg = decode('argon-followcircle')
  assert.match(svg, /stop-opacity="0\.3"/)
  assert.match(svg, /stroke-width="4"/)
  assert.ok(svg.indexOf('hsl(0, 0%, 100%)') < svg.indexOf('hsl(0, 0%, 66.67%)'))
})

// 17c 段 B：内置光标（Argon）的各层纹理。官方 `ArgonCursor.cs:25-76` 的结构：外环（ExpandTarget：边框 6 的竖向渐变 + 暗填充 alpha 0.4）、内环（白、边宽 2、不透明度 0.8，随外环缩放）、
// 中心点（Scale 0.2，不随外环缩放）、光晕（`EdgeEffect Glow`，半径 20）；拖尾、涟漪另有各自的图。光标本体 28 个 osu 像素（`OsuCursor.cs:25`）。
// 尺寸用「每 osu 像素几个 SVG 单位」写死在期望里（手算），不 import 生成器的常数。
test('Argon 光标外环：56 单位画布 = 28 osu px（2 单位/px）；边框 6 px = 12 单位的竖向渐变，暗填充 alpha 0.4（Darken(0.6) = 62.5%）；可 tint', () => {
  const entry = TEXTURE_CATALOGUE['argon-cursor-ring']
  assert.ok(entry, '总表里应有 argon-cursor-ring')
  assert.equal(entry.tintable, true, '外环要乘主题色，必须可 tint')
  const svg = decode('argon-cursor-ring')
  assert.match(svg, /width="168" height="168" viewBox="0 0 56 56"/)
  // 边框：圆心线半径 = 28 − 12/2 = 22，边宽 12，取竖向渐变（上亮下暗）。
  assert.match(svg, /<circle cx="28" cy="28" r="22" fill="none" stroke="url\(#[^)]+\)" stroke-width="12"/)
  assert.match(svg, /x1="50%" y1="0%" x2="50%" y2="100%"/)
  const stops = [...svg.matchAll(/stop-color="hsl\(0, 0%, ([\d.]+)%\)"/g)].map((m) => Number(m[1]))
  assert.ok(stops.length >= 2 && stops[0]! > stops[stops.length - 1]!, `渐变上端应比下端亮：${stops.join(' → ')}`)
  // 暗填充：灰度 62.5%、alpha 0.4。
  assert.match(svg, /fill="hsl\(0, 0%, 62\.5%\)" fill-opacity="0\.4"/)
})

test('Argon 光标内环：同一 56 单位画布，白环边宽 2 px = 4 单位、不透明度 0.8，贴在外环的最外缘（官方遮罩边框画在容器最外圈、叠在外环渐变边框之上；圆心线半径 28 − 4/2 = 26）；不 tint', () => {
  const entry = TEXTURE_CATALOGUE['argon-cursor-innerring']
  assert.ok(entry, '总表里应有 argon-cursor-innerring')
  assert.equal(entry.tintable, false, '内环是白的，不随主题色')
  const svg = decode('argon-cursor-innerring')
  assert.match(svg, /viewBox="0 0 56 56"/)
  assert.match(svg, /<circle cx="28" cy="28" r="26" fill="none" stroke="hsl\(0, 0%, 100%\)" stroke-width="4" stroke-opacity="0\.8"\/>/)
})

test('Argon 光标中心点与光晕：中心点直径 28 × 0.2 = 5.6 px（4 单位/px：r = 11.2），白、不 tint；光晕 14 px 画布（4 单位/px = 56 单位；半径 = 2.8 + 20 × 0.2 = 6.8，直径 13.6 取整 14）径向渐变，无彩色、可 tint', () => {
  const dot = TEXTURE_CATALOGUE['argon-cursor-dot']
  assert.ok(dot, '总表里应有 argon-cursor-dot')
  assert.equal(dot.tintable, false)
  assert.match(decode('argon-cursor-dot'), /<circle cx="12" cy="12" r="11\.2" fill="hsl\(0, 0%, 100%\)"\/>/)
  const glow = TEXTURE_CATALOGUE['argon-cursor-glow']
  assert.ok(glow, '总表里应有 argon-cursor-glow')
  assert.equal(glow.tintable, true)
  const svg = decode('argon-cursor-glow')
  assert.match(svg, /viewBox="0 0 56 56"/)
  assert.match(svg, /<radialGradient /)
  // 官方光晕色 (171, 255, 255, 100)：alpha = 100/255 = 0.39。`EdgeEffect.Radius = 20` 是局部单位，光点 `Scale = 0.2`（`ArgonCursor.cs:68-75`），
  // 屏幕上只伸出 20 × 0.2 = 4 px：光点半径 2.8 以内保持 0.39（渐变偏移 2.8 × 4 / 28 = 0.4），到 (2.8 + 4) × 4 / 28 = 0.9714 处衰减到 0。手算，不从实现反推。
  const stops = [...svg.matchAll(/<stop offset="([\d.]+)"[^>]*stop-opacity="([\d.]+)"/g)].map((m) => ({ offset: Number(m[1]), opacity: Number(m[2]) }))
  assert.ok(Math.abs(stops[0]!.opacity - 0.39) < 0.005, `光晕最内档 alpha ${stops[0]!.opacity}`)
  const atDotEdge = stops.find((st) => Math.abs(st.offset - 0.4) < 1e-4)
  assert.ok(atDotEdge && Math.abs(atDotEdge.opacity - 0.39) < 0.005, '光点边缘（偏移 0.4）仍是 0.39')
  const reach = stops.find((st) => Math.abs(st.offset - 0.9714) < 1e-4)
  assert.ok(reach && reach.opacity === 0, '光晕伸到 0.9714（6.8 px）处衰减到 0')
})

test('Argon 光标涟漪的环：RingPiece(3)，直径 128（OBJECT_DIMENSIONS）、边宽 3、白（CursorRippleVisualiser.cs:102-105）；拖尾图在总表里', () => {
  const ripple = TEXTURE_CATALOGUE['argon-cursor-ripple']
  assert.ok(ripple, '总表里应有 argon-cursor-ripple')
  assert.equal(ripple.tintable, false)
  assert.match(decode('argon-cursor-ripple'), /viewBox="0 0 128 128"/)
  // 圆心线半径 = 64 − 3/2 = 62.5。
  assert.match(decode('argon-cursor-ripple'), /<circle cx="64" cy="64" r="62\.5" fill="none" stroke="hsl\(0, 0%, 100%\)" stroke-width="3"/)
  assert.ok(TEXTURE_CATALOGUE['argon-cursor-trail'], '总表里应有 argon-cursor-trail')
})
