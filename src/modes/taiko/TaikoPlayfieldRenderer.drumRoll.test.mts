// 18d（D224 / D226）：taiko 鼓卷的形状与竖直位置。
//
// 现象（修前，`TaikoPlayfieldRenderer.renderDrumRoll`）：容器 y 设成 `barTop + barHeight/2 − height/2`，主体精灵的锚点又是 `(0, 0.5)`——竖直居中扣了两次，
// 鼓卷中心比同一时刻的打击音符高 `height/2`（D224）；主体是一张 128×96 的圆角矩形整张拉到 `endX − startX` 宽，两端的半圆跟着横向拉伸成椭圆；
// 导入皮肤的 `taiko-roll-end` 尾盖没人读（D226）。
//
// 官方几何（逐行核清见 `taikoPreempt.ts` 与渲染器 `computeDrumRollShape` 的注释；`pinned-b11b274d`）：
//   - `DrawableTaikoHitObject.cs:129` `OriginPosition => (DrawHeight/2, DrawHeight/2)`，`:138-139` `Anchor = CentreLeft`：物件竖直居中；
//   - `DrawableDrumRoll.cs:182` `Content.X = DrawHeight/2` + `ArgonElongatedCirclePiece.cs:30` `Width = Parent.DrawSize.X + DrawHeight`：
//     胶囊 = `[X − H/2, X + L + H/2]`，头尾半圆的圆心恰为物件时刻与结束时刻，半径 `H/2` 与长度无关；
//   - `LegacyDrumRoll.cs:47-62`：导入皮肤主体 `taiko-roll-middle` 拉满 `[X, X + L]`，尾盖 `taiko-roll-end` 左缘接在 `X + L`、`FillMode.Fit`；
//     `TaikoLegacySkinTransformer.cs:110-117`：`taiko-roll-middle` 不存在时整个回落默认实现。
//
// **测的是哪一层**：真实的渲染器（`create()` → `render()` → 钩子读数），桩与公式见 `taikoRendererTestKit.mts`。读数全是真实 Pixi 状态：
// 精灵 `getBounds()`、九宫格的左右切片宽 × 缩放，以及九宫格几何在 GPU 里真正画的顶点（`NineSliceGeometry` 按精灵的同一份参数算出来的 `positions` 与 `uvs`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NineSliceGeometry } from 'pixi.js'
import { HitResult } from '../../scoring/hitResult.ts'
import { taikoRollBody } from '../../skin/svg/taikoTextures.ts'
import {
  createRenderer,
  drumRollState,
  hitState,
  installBrowserStubs,
  officialBarHeight,
  officialBarTop,
  officialHitTargetX,
  officialLaneCentreY,
  officialPxPerMs,
  pngOfSize,
  readingOf,
  rulesetOf,
  withImportedSkin,
} from './taikoRendererTestKit.mts'
import type { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

const S = 20_000
const SIZES = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 1024, height: 768 },
  { width: 1000, height: 1000 }, // 宽高比 < 5:4：官方按比例放大 relativeHeight，barHeight ≠ 画布高 × 200/768
] as const

function near(actual: number | null | undefined, want: number, tol = 1e-6): boolean {
  return typeof actual === 'number' && Math.abs(actual - want) <= tol
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 内置皮肤：胶囊
// ---------------------------------------------------------------------------------------------------------------------------------

test('18d 手算前提：1280×720 下 barHeight = 187.5、barTop = 202.5、轨道中线 = 296.25、判定线 = 240（防公式抄错）', () => {
  assert.equal(officialBarHeight(1280, 720), 187.5)
  assert.equal(officialBarTop(720), 202.5)
  assert.equal(officialLaneCentreY(1280, 720), 296.25)
  assert.equal(officialHitTargetX(1280, 720), 240)
})

for (const { width, height } of SIZES) {
  test(`18d（D224）：${width}×${height} 下鼓卷中心 y = 轨道中线，与同一时刻的打击音符同一中线`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await createRenderer(width, height)
    t.after(() => renderer.dispose())
    // 18h（D258）：滚速是绝对标度（0.1 = 官方 Multiplier 1），鼓卷与同一时刻的音符同速。
    renderer.render(rulesetOf([hitState(S, 0, 0.1), drumRollState(S, S + 1000, 1, 0.1)]), S)
    const snap = readHook()
    const hit = snap.objects.find((o) => o.kind === 'hit')!
    const roll = snap.objects.find((o) => o.kind === 'drumroll')!
    const centre = officialLaneCentreY(width, height)
    const h = officialBarHeight(width, height) * 0.475 // 非 strong 物件高 = barHeight × 官方 `TaikoHitObject.DEFAULT_SIZE` 0.475（18e：原为 0.5）
    assert.ok(near(hit.y, centre), `打击音符 y=${hit.y}，应在轨道中线 ${centre}`)
    assert.ok(near(roll.y, centre), `鼓卷容器 y=${roll.y}，应在轨道中线 ${centre}（修前是 ${centre - h / 2}，低了半个 height）`)
    const body = roll.drumRoll!.body
    assert.ok(near((body.top + body.bottom) / 2, centre), `鼓卷包围盒的竖直中点 ${(body.top + body.bottom) / 2}，应在轨道中线 ${centre}（真实 Pixi 包围盒，不是容器 y 的副本）`)
    assert.ok(near(body.bottom - body.top, h), `鼓卷高 ${body.bottom - body.top}，应为 barHeight × 0.475 = ${h}`)
  })
}

test('18d（D224）：强（strong）鼓卷同样居中，高 = barHeight × 0.475 / 0.65', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 1000, 0, 0.1, { isStrong: true })]), S)
  const roll = readingOf(readHook(), S)!
  const body = roll.drumRoll!.body
  const wantH = (187.5 * 0.475) / 0.65 // 官方 `DEFAULT_STRONG_SIZE = DEFAULT_SIZE × STRONG_SCALE` = 0.475 / 0.65f（`TaikoStrongableHitObject.cs:20,25`；18e：原为 0.5 / 0.65）
  assert.ok(near(body.bottom - body.top, wantH), `strong 鼓卷高 ${body.bottom - body.top}，应为 ${wantH}`)
  assert.ok(near((body.top + body.bottom) / 2, 296.25), 'strong 鼓卷中心 y 在轨道中线')
  assert.ok(near(roll.drumRoll!.capRadiusLeft, wantH / 2), `strong 鼓卷的端头半径 ${roll.drumRoll!.capRadiusLeft}，应为半高 ${wantH / 2}`)
})

for (const lengthMs of [200, 1000, 4000]) {
  test(`18d（D224）：鼓卷长 ${lengthMs} ms，端头半径 = 半高、头尾圆心恰在物件时刻与结束时刻`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await createRenderer(1280, 720)
    t.after(() => renderer.dispose())
    renderer.render(rulesetOf([drumRollState(S, S + lengthMs, 0, 0.1)]), S)
    const roll = readingOf(readHook(), S)!.drumRoll!
    const H = 89.0625 // barHeight 187.5 × 0.475（18e：原 93.75 = 187.5 × 0.5）
    const r = H / 2
    const tailX = 240 + lengthMs * officialPxPerMs(1280, 720) // 判定线 + 结束时刻的屏上距离
    assert.equal(roll.style, 'capsule')
    assert.ok(near(roll.capRadiusLeft, r), `左端头半径 ${roll.capRadiusLeft}，应为半高 ${r}`)
    assert.ok(near(roll.capRadiusRight, r), `右端头半径 ${roll.capRadiusRight}，应为半高 ${r}`)
    assert.ok(near(roll.body.left, 240 - r), `胶囊左缘 ${roll.body.left}，应为头圆心 240 − 半径 = ${240 - r}`)
    assert.ok(near(roll.body.right, tailX + r, 1e-5), `胶囊右缘 ${roll.body.right}，应为尾圆心 ${tailX} + 半径 = ${tailX + r}`)
    assert.ok(near(roll.body.right - roll.body.left, (tailX - 240) + H, 1e-5), '胶囊总宽 = 头尾圆心距 + 直径（官方主件宽 = Parent.DrawSize.X + DrawHeight）')
    assert.equal(roll.tail, null, '内置胶囊没有尾盖')
  })
}

test('18d（D224）：九宫格在 GPU 里真正画的顶点——两端是半高宽的切片、贴图取左右各 1/4（半圆区），中段拉伸；随长度变，端头不变', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  const capsuleOf = (): { leftWidth: number; rightWidth: number; width: number; height: number; scale: { x: number; y: number }; texture: { width: number; height: number } } => {
    const visuals = (renderer as unknown as { drumRollAssigned: Map<number, { capsule: never }> }).drumRollAssigned
    return [...visuals.values()][0]!.capsule
  }
  const H = 89.0625 // 18e：原 93.75
  for (const lengthMs of [200, 4000]) {
    renderer.render(rulesetOf([drumRollState(S, S + lengthMs, 0, 0.1)]), S)
    readHook()
    const cap = capsuleOf()
    // 与渲染管线同一份调用：`NineSliceSpritePipe._updateBatchableSprite` → `geometry.update(sprite)`。
    const geometry = new NineSliceGeometry()
    geometry.update(cap as never)
    const p = geometry.positions
    const uv = geometry.uvs
    const k = cap.scale.x
    assert.ok(near(cap.scale.y, k, 1e-12), '等比缩放：x、y 同一个系数（半圆不被拉成椭圆）')
    // 横向 4 个顶点列：p[0]、p[2]、p[4]、p[6]（局部坐标，乘 k 得屏上像素）。
    const screen = (v: number): number => v * k
    assert.ok(near(screen(p[2]! - p[0]!), H / 2), `左端头在屏上宽 ${screen(p[2]! - p[0]!)}，应为半高 ${H / 2}`)
    assert.ok(near(screen(p[6]! - p[4]!), H / 2), `右端头在屏上宽 ${screen(p[6]! - p[4]!)}，应为半高 ${H / 2}`)
    const wantWidth = lengthMs * officialPxPerMs(1280, 720) + H
    assert.ok(near(screen(p[6]! - p[0]!), wantWidth, 1e-5), `屏上总宽 ${screen(p[6]! - p[0]!)}，应为 ${wantWidth}`)
    // 竖向：只有一个中间行（上下切片高 0），整行占满高度 H。
    const rows = [p[1]!, p[9]!, p[17]!, p[25]!]
    assert.ok(near(screen(rows[3]! - rows[0]!), H, 1e-9), `屏上高 ${screen(rows[3]! - rows[0]!)}，应为 ${H}`)
    assert.equal(rows[1], rows[0], '上切片高 0')
    assert.equal(rows[2], rows[3], '下切片高 0')
    // UV：左端头取贴图左 1/4、右端头取右 1/4（宽 2h 的贴图里半圆各占 h/2 = 1/4 宽），中段取中间一半——贴图的半圆区与几何的端头切片一一对应。
    assert.ok(near(uv[2]! - uv[0]!, 0.25, 1e-9), `左端头的 UV 宽 ${uv[2]! - uv[0]!}，应为 0.25`)
    assert.ok(near(uv[6]! - uv[4]!, 0.25, 1e-9), `右端头的 UV 宽 ${uv[6]! - uv[4]!}，应为 0.25`)
    geometry.destroy()
  }
})

test('18d（D224）：内置胶囊贴图是满幅胶囊——圆角半径恰为半高、顶满整张图、无彩色（切片边界才落在半圆与中段交界上）', () => {
  const uri = taikoRollBody()
  const svg = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('latin1')
  const root = /<svg [^>]*width="(\d+)" height="(\d+)" viewBox="0 0 (\d+) (\d+)"/.exec(svg)!
  const viewW = Number(root[3])
  const viewH = Number(root[4])
  const rect = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)"/.exec(svg)!
  assert.equal(Number(rect[1]), 0, '左缘顶满')
  assert.equal(Number(rect[2]), 0, '上缘顶满')
  assert.equal(Number(rect[3]), viewW, '宽顶满')
  assert.equal(Number(rect[4]), viewH, '高顶满')
  assert.equal(Number(rect[5]), viewH / 2, '圆角半径 = 半高：两端是整半圆')
  assert.ok(viewW >= viewH, '宽至少一个直径，左右两个半圆不重叠')
  assert.doesNotMatch(svg, /#[0-9a-f]{3,6}\b/i, '不含十六进制彩色')
  assert.match(svg, /fill="hsl\(0, 0%, \d+%\)"/, '填充是无彩色（饱和度 0）：会被 tint 相乘的元素必须画成无彩色')
  for (let i = 0; i < svg.length; i++) assert.ok(svg.charCodeAt(i) <= 0x7f, 'SVG 必须是纯 ASCII（svgDataUri 用 btoa）')
})

// 18b（D240）视觉循环第 1 轮：胶囊按官方色值 tint（#eeaa00 / #cc6600），底图只有是满白不透明才会显出这个色本身；
// 原来的 70% 灰 × 0.9 不透明度把 #eeaa00 压成了暗芥末色（屏上约 (155,110,0)），读数是对的、看到的颜色不是。
test('18b（D240）：内置胶囊贴图是满白不透明——tint 乘出来的就是官方色值本身', () => {
  const uri = taikoRollBody()
  const svg = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('latin1')
  assert.match(svg, /fill="hsl\(0, 0%, 100%\)"/, '底图是满白（TINT_BASE[0]）')
  assert.doesNotMatch(svg, /fill-opacity="0\.\d+"/, '底图不再带透明度')
})

test('18d（D224）：resize 之后胶囊的端头半径与中线跟着新的 barHeight', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([drumRollState(S, S + 1000, 0, 0.1)])
  for (const { width, height } of [
    { width: 1920, height: 1080 },
    { width: 1024, height: 768 },
    { width: 1280, height: 720 },
  ]) {
    renderer.resize(width, height)
    renderer.render(ruleset, S)
    const roll = readingOf(readHook(), S)!
    const r = (officialBarHeight(width, height) * 0.475) / 2 // 18e：原 0.5
    assert.ok(near(roll.drumRoll!.capRadiusLeft, r), `resize(${width}, ${height}) 后端头半径 ${roll.drumRoll!.capRadiusLeft}，应为 ${r}`)
    assert.ok(near(roll.y, officialLaneCentreY(width, height)), `resize(${width}, ${height}) 后鼓卷 y ${roll.y}`)
  }
})

test('18d：SV 不同的鼓卷各自按自己的滚速摆放尾端（慢一半的卷轴同样时长只走半个屏上距离）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  const pxPerMs = officialPxPerMs(1280, 720) // 与 Multiplier 1（0.1）同速的屏上滚速
  // 18h（D258）：三个物件的滚速分别是官方 Multiplier 1 / 0.5 / 2，时长都是 1000 ms（绝对标度，不由第一个物件归一化）。
  const objects = [hitState(1000, 0, 0.1), drumRollState(30_000, 31_000, 1, 0.05), drumRollState(40_000, 41_000, 2, 0.2)]
  const ruleset = rulesetOf(objects)
  const cases = [
    { start: 30_000, speed: 0.5 },
    { start: 40_000, speed: 2 },
  ]
  for (const { start, speed } of cases) {
    renderer.render(ruleset, start)
    const roll = readingOf(readHook(), start)!.drumRoll!
    const tailX = 240 + 1000 * pxPerMs * speed
    assert.ok(near(roll.body.right, tailX + 89.0625 / 2, 1e-5), `速度 ×${speed} 的鼓卷右缘 ${roll.body.right}，应为 ${tailX + 89.0625 / 2}`)
    assert.ok(near(roll.body.left, 240 - 89.0625 / 2), `速度 ×${speed} 的鼓卷左缘 ${roll.body.left}`)
    assert.ok(near(roll.capRadiusLeft, 89.0625 / 2) && near(roll.capRadiusRight, 89.0625 / 2), '端头半径与速度无关')
  }
})

// 18b（D240）改写——原值：鼓卷整体 alpha 静息 0.45、按已命中 tick 的比例上升到 1、判定后 200 ms 淡出（旧近似）。
// 新值：官方机制（`DrawableDrumRoll.cs:140-153、:166-175、:187-206`）：alpha 恒为 1，判定后从判定时刻起 100 ms 淡出；颜色由 tick 计数定：
// 命中 +1、漏判 −1，夹在 0–5，`#eeaa00`（0 次）→ `#cc6600`（5 次）线性光插值；票面给定的字面量：5 次命中 `#cc6600`，漏一个退一格（4/5）= `#d37800`。
// 理由：旧写法是 D240 记下的「按比例近似」，官方没有 0.45 这个值；alpha 与颜色是两个独立的量。
test('18b（D240）：鼓卷颜色按 tick 计数走（0 次 #eeaa00，5 次连中 #cc6600，漏一个退到 #d37800），alpha 恒 1，判定后从判定时刻起 100 ms 淡出；池化复用后重置', async (t) => {
  const { readEffects } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  const hitTick = (dt: number) => ({ time: S + dt, hitWindowMs: 50, judged: true, result: HitResult.SmallBonus, judgedAtMs: S + dt })
  const roll = drumRollState(S, S + 1000, 0, 0.1, {
    ticks: [hitTick(100), hitTick(200), hitTick(300), hitTick(400), hitTick(500), { time: S + 600, hitWindowMs: 50, judged: true, result: HitResult.IgnoreMiss, judgedAtMs: S + 650 }],
  })
  const ruleset = rulesetOf([roll])
  const read = (): { colour: number; alpha: number } => readEffects().drumRolls.find((d) => d.index === 0)!
  renderer.render(ruleset, S + 50)
  assert.equal(read().colour, 0xeeaa00, '还没有 tick 判定：idle 色 #eeaa00')
  assert.equal(read().alpha, 1, '未判定的鼓卷 alpha = 1')
  renderer.render(ruleset, S + 640) // 第 5 次命中在 S+500，过渡 100 ms 走完于 S+600；漏判在 S+650
  assert.equal(read().colour, 0xcc6600, '5 次连中：engaged 色 #cc6600')
  renderer.render(ruleset, S + 760) // 漏判 S+650 起 100 ms 走完于 S+750：计数退到 4/5
  assert.equal(read().colour, 0xd37800, '漏一个退一格：4/5 = #d37800（线性光插值）')
  assert.equal(read().alpha, 1, '漏判不改 alpha')
  roll.containerJudged = true
  roll.containerJudgedAtMs = S + 1060 // 容器判定要等最后一个 tick 定型，晚于 endTime 60 ms
  renderer.render(ruleset, S + 1060)
  assert.equal(read().alpha, 1, '判定那一帧 alpha 仍是 1：淡出起点是判定时刻，不是 endTime（官方 HitStateUpdateTime = Result.TimeAbsolute）')
  renderer.render(ruleset, S + 1110) // 判定后 50 ms：淡出过半
  assert.ok(near(read().alpha, 0.5), '判定后 50 ms：alpha = 1 − 50/100')
  renderer.render(ruleset, S + 1160)
  assert.ok(near(read().alpha, 0), '判定后 100 ms：alpha = 0')
  renderer.render(ruleset, S + 5000) // 超过 disappearAt：回池
  assert.equal(readEffects().drumRolls.length, 0, '消失后不在钩子里')
  roll.containerJudged = false
  roll.containerJudgedAtMs = null
  roll.ticks.length = 0
  renderer.render(ruleset, S) // 从池里取回同一个可视对象
  assert.equal(read().alpha, 1, '池化复用后 alpha 重置，不带着上一次的淡出')
  assert.equal(read().colour, 0xeeaa00, '池化复用后颜色回到 idle，不带着上一次的计数')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 导入皮肤：legacy 主体 + 尾盖（D226）
// ---------------------------------------------------------------------------------------------------------------------------------

async function legacyRoll(
  t: Parameters<typeof installBrowserStubs>[0],
  files: Record<string, Uint8Array>,
  lengthMs: number,
): Promise<{ renderer: TaikoPlayfieldRenderer; roll: NonNullable<ReturnType<typeof readingOf>>['drumRoll'] }> {
  const { readHook, onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, files)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + lengthMs, 0, 0.1)]), S)
  return { renderer, roll: readingOf(readHook(), S)!.drumRoll }
}

test('18d（D226）：导入皮肤带 taiko-roll-middle——主体拉满 [头心, 尾心]（不加半径），竖直居中，无尾图时没有尾盖（官方 tailCircle 空纹理什么也不画）', async (t) => {
  const { roll } = await legacyRoll(t, { 'taiko-roll-middle.png': pngOfSize(64, 64) }, 1000)
  const H = 89.0625 // 18e：原 93.75
  const tailX = 240 + 1000 * officialPxPerMs(1280, 720)
  assert.equal(roll!.style, 'legacy')
  assert.equal(roll!.capRadiusLeft, null)
  assert.ok(near(roll!.body.left, 240), `主体左缘 ${roll!.body.left}，应为头心 240（官方 \`[X, X+L]\`，不向左伸出半个高）`)
  assert.ok(near(roll!.body.right, tailX, 1e-5), `主体右缘 ${roll!.body.right}，应为尾心 ${tailX}`)
  assert.ok(near((roll!.body.top + roll!.body.bottom) / 2, 296.25), `主体竖直中点 ${(roll!.body.top + roll!.body.bottom) / 2}，应在轨道中线 296.25`)
  assert.ok(near(roll!.body.bottom - roll!.body.top, H), '主体高 = barHeight × 0.475')
  assert.equal(roll!.tail, null, '没有 taiko-roll-end：不画尾盖')
})

test('18d（D226）：导入皮肤带 taiko-roll-end——尾盖左缘接在主体右缘（结束时刻），FillMode.Fit 保持长宽比，高 = 鼓卷高', async (t) => {
  // 尾盖贴图 40×80（长宽比 0.5）：长卷下 `Fit` 取 `min(L, H·ar)` = H·ar = 44.53125 宽，`宽/ar` = 89.0625 高（18e：原 46.875 / 93.75）。
  const { roll } = await legacyRoll(t, { 'taiko-roll-middle.png': pngOfSize(64, 64), 'taiko-roll-end.png': pngOfSize(40, 80) }, 1000)
  const H = 89.0625
  const tailX = 240 + 1000 * officialPxPerMs(1280, 720)
  assert.ok(roll!.tail, '应有尾盖')
  assert.ok(near(roll!.tail!.left, tailX, 1e-5), `尾盖左缘 ${roll!.tail!.left}，应接在结束时刻 ${tailX}`)
  assert.ok(near(roll!.tail!.left, roll!.body.right, 1e-9), '尾盖左缘 = 主体右缘（接在主体之后）')
  assert.ok(near(roll!.tail!.right - roll!.tail!.left, H * 0.5, 1e-9), `尾盖宽 ${roll!.tail!.right - roll!.tail!.left}，应为 H·ar = ${H * 0.5}`)
  assert.ok(near(roll!.tail!.bottom - roll!.tail!.top, H, 1e-9), `尾盖高 ${roll!.tail!.bottom - roll!.tail!.top}，应为 ${H}`)
  assert.ok(near((roll!.tail!.top + roll!.tail!.bottom) / 2, 296.25), '尾盖竖直居中（`Origin = CentreLeft`）')
})

test('18d（D226）：短卷（长度 < H·ar）时尾盖被 Fit 收窄到卷长，高随之缩小（`Drawable.cs:920-927`：`min(L, H·ar)`、`宽/ar`）', async (t) => {
  // 尾盖贴图 200×100（ar 2）；卷长 100 ms → L = 100 × 0.21 ≈ 21 px < H·ar = 187.5 → 宽 = L，高 = L/2。
  const { roll } = await legacyRoll(t, { 'taiko-roll-middle.png': pngOfSize(64, 64), 'taiko-roll-end.png': pngOfSize(200, 100) }, 100)
  const length = 100 * officialPxPerMs(1280, 720)
  assert.ok(length < 89.0625 * 2, '前提：卷长小于 H·ar')
  assert.ok(near(roll!.tail!.right - roll!.tail!.left, length, 1e-5), `尾盖宽 ${roll!.tail!.right - roll!.tail!.left}，应收窄到卷长 ${length}`)
  assert.ok(near(roll!.tail!.bottom - roll!.tail!.top, length / 2, 1e-5), `尾盖高 ${roll!.tail!.bottom - roll!.tail!.top}，应为 L/ar = ${length / 2}`)
  assert.ok(near((roll!.tail!.top + roll!.tail!.bottom) / 2, 296.25), '尾盖仍竖直居中')
})

test('18d（D226）：只有 taiko-roll-end 没有 taiko-roll-middle——官方整个回落默认实现（`TaikoLegacySkinTransformer.cs:115-117`），尾盖也不单独出现', async (t) => {
  const { roll } = await legacyRoll(t, { 'taiko-roll-end.png': pngOfSize(40, 80) }, 1000)
  assert.equal(roll!.style, 'capsule', '回落到内置胶囊')
  assert.equal(roll!.tail, null, '尾盖不单独出现')
})

test('18d（D226）：同一个渲染器里尾盖随时间前进（尾盖左缘始终 = 当前帧的结束时刻位置）', async (t) => {
  const { readHook, onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, { 'taiko-roll-middle.png': pngOfSize(64, 64), 'taiko-roll-end.png': pngOfSize(40, 80) })
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([drumRollState(S, S + 2000, 0, 0.1)])
  const pxPerMs = officialPxPerMs(1280, 720)
  for (const dt of [-3000, -1000, 0, 500]) {
    renderer.render(ruleset, S + dt)
    const roll = readingOf(readHook(), S)!.drumRoll!
    const tailX = 240 + (2000 - dt) * pxPerMs
    assert.ok(near(roll.tail!.left, tailX, 1e-5), `t = S${dt >= 0 ? '+' : ''}${dt}：尾盖左缘 ${roll.tail!.left}，应为 ${tailX}`)
  }
})
