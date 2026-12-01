// 20j 段 B：mania 内置外观照 Argon（node --test，不开浏览器）。真实的 `ManiaPlayfieldRenderer`，在 Node 里渲染，断言读渲染器写进 Pixi 的状态
// （测试钩子 `window.__owManiaArgon`、`__owManiaScroll`、`__owManiaColumns`；不读像素，像素由 `tests/20j-mania-argon.spec.ts` 与视觉循环覆盖）。
// 期望值全部由官方公式手算写死（出处写在各用例里），不 import `argonStage.ts` 等模块的常数去「算出」自己。
//
// 画布 1024×768：gameScale = 1，无偏移，画布像素 = 逻辑单位。无导入皮肤 → 内置路径 = Argon。
// 官方几何（pinned-b11b274d）：舞台上下各留 30（`ManiaArgonSkinTransformer.cs:146-148`），判定线回落 `Stage.HIT_TARGET_POSITION = 110`（`Stage.cs:38`），
// 所以 Down 判定线 768 − 30 − 110 = 628、Up 判定线 30 + 110 = 140，滚动长度 738 − 30 − 110 = 598；列宽 60、特殊列 120、每列左右各留 1（`:142-155`）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { ManiaArgonReading, ManiaScrollReading, ManiaColumnReading } from './ManiaPlayfieldRenderer.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset, type ManiaHoldState } from './ManiaRuleset.ts'
import { createManiaRenderer, fakePng, installComputedStyleStub, installManiaStubs, readColumnsHook, settleTextures, stubRuleset, withManiaSkin } from './maniaRendererTestKit.mts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'

function near(actual: number, expected: number, label: string, tol = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: got ${actual}, want ${expected}`)
}

function readArgon(): ManiaArgonReading {
  const fn = (globalThis as unknown as { window?: { __owManiaArgon?: () => ManiaArgonReading } }).window?.__owManiaArgon
  assert.ok(fn, '渲染器应当已经把 __owManiaArgon 装到 window 上')
  return fn()
}

function readScroll(): ManiaScrollReading {
  const fn = (globalThis as unknown as { window?: { __owManiaScroll?: () => ManiaScrollReading } }).window?.__owManiaScroll
  assert.ok(fn, '渲染器应当已经把 __owManiaScroll 装到 window 上')
  return fn()
}

async function setup(t: TestContext, width = 1024, height = 768) {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const renderer = await createManiaRenderer(width, height)
  kit.onCleanup(() => renderer.dispose())
  await settleTextures()
  return { ...kit, renderer }
}

// ---- 几何 ----

test('几何（4K，Down）：判定线 628、舞台内容框 [30, 738]、滚动长度 598；列宽 60，相邻两列的间隔 2；舞台宽 4 × 62 = 248，居中（左缘 388）', async (t) => {
  const { renderer } = await setup(t)
  renderer.render(stubRuleset(4), 1000)
  const a = readArgon()
  assert.equal(a.active, true, '没导入皮肤：Argon 路径启用')
  near(a.stageTopY, 30, '舞台内容框上沿')
  near(a.stageBottomY, 738, '舞台内容框下沿')
  near(a.hitLineY, 628, '判定线')
  near(a.scrollLength, 598, '滚动长度')
  assert.equal(readScroll().hitLineY, 628, '`__owManiaScroll` 读到同一条判定线')
  const cols = readColumnsHook()
  assert.equal(cols.length, 4)
  // 舞台左缘 (1024 − 248) / 2 = 388；第 c 列左缘 = 388 + 1 + 62c。
  for (let c = 0; c < 4; c++) {
    near(cols[c]!.width, 60, `列 ${c} 宽`)
    near(cols[c]!.x, 389 + 62 * c, `列 ${c} 左缘`)
  }
})

test('几何（7K）：中间的特殊列（序号 3）宽 120，其余 60；舞台宽 6 × 62 + 122 = 494，左缘 265', async (t) => {
  const { renderer } = await setup(t)
  renderer.render(stubRuleset(7), 1000)
  const cols = readColumnsHook()
  const widths = cols.map((c: ManiaColumnReading) => c.width)
  assert.deepEqual(widths, [60, 60, 60, 120, 60, 60, 60])
  // 左缘 (1024 − 494) / 2 = 265；列 3 左缘 = 265 + 3 × 62 + 1 = 452。
  near(cols[0]!.x, 266, '列 0 左缘')
  near(cols[3]!.x, 452, '特殊列左缘')
})

test('几何（4K，Up）：判定线 140，舞台内容框与滚动长度不变', async (t) => {
  const { renderer } = await setup(t)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(stubRuleset(4), 1000)
  const a = readArgon()
  near(a.hitLineY, 140, '判定线（30 + 110）')
  near(a.stageTopY, 30, '舞台内容框上沿')
  near(a.stageBottomY, 738, '舞台内容框下沿')
  near(a.scrollLength, 598, '滚动长度')
})

test('时间跨度：判定线位置取官方回落 110（不是画面里的 628）：速度 8、倍速 1 → 11485 / 8 × (768 − 110) / (768 − 124.8) = 1468.6586 ms', async (t) => {
  const { renderer } = await setup(t)
  renderer.render(stubRuleset(4), 1000)
  near(readScroll().timeRangeMs, (11485 / 8) * (658 / 643.2), '时间跨度', 1e-9)
  near(readScroll().timeRangeMs, 1468.6586, '字面值', 1e-3)
})

test('画布 960×540（缩放 0.703125，横向偏移 120）：判定线 628 × 0.703125 = 441.5625', async (t) => {
  const { renderer } = await setup(t, 960, 540)
  renderer.render(stubRuleset(4), 1000)
  near(readArgon().hitLineY, 441.5625, '判定线（画布像素）')
  near(readArgon().stageTopY, 21.09375, '舞台上沿：30 × 0.703125')
})

test('竖屏单舞台（D397）：画布 600×1200 → 缩放 1200 / 614.4 = 1.953125，框 307.2 × 614.4，判定线 = (614.4 − 30 − 110) × 缩放 = 926.5625；横屏与双舞台不受影响', async (t) => {
  const { renderer } = await setup(t, 600, 1200)
  renderer.render(stubRuleset(4), 1000)
  // 舞台内容框 [30, 584.4] 逻辑 → 画布 [58.59375, 1141.40625]；判定线 (584.4 − 110) × 1.953125 = 926.5625。
  near(readArgon().hitLineY, 926.5625, '判定线（画布像素）')
  near(readArgon().stageTopY, 58.59375, '舞台上沿')
  near(readArgon().stageBottomY, 1141.40625, '舞台下沿')
  renderer.render(stubRuleset(8, 2), 1000)
  // 双舞台：Minimum：缩放 min(600/1024, 1200/768) = 0.5859375，内容框照官方填满画布（48i）= 1024 × 2048，没有偏移；
  // 判定线 = (2048 − 30 − 110) × 0.5859375 = 1117.96875。
  near(readArgon().hitLineY, (2048 - 30 - 110) * 0.5859375, '双舞台的判定线')
})

// ---- 音符、长条、出场与离场 ----
// 谱面：4K（或 7K），一条 timing point（500 ms 一拍，4/4）。时间跨度 T = 11485 / 8 × 658 / 643.2 = 1468.6586 ms；相对位置 = (物件时刻 − 当前时刻) / T；
// Down 的物件 y = 628 − 598 × 相对位置（底边），Up 的 y = 140 + 598 × 相对位置（顶边）。滑入起点 1 + 100 / 598 = 1.167224，离场终点 −(110 + 42) / 598 = −0.254181。
// 槽位色（Node 单测里令牌读不到，用 `DEFAULT_ARGON_PALETTE`，与 `app.css` 令牌同值）：4 列 = [黄 0xe6bd37, 橙 0xef7f34, 粉 0xe05ca9, 紫 0xa573de]。

const T = 1468.6586
const downY = (deltaMs: number): number => 628 - (598 * deltaMs) / T
const upY = (deltaMs: number): number => 140 + (598 * deltaMs) / T

function rulesetOf(hitObjectLines: string, keys = 4): ManiaRuleset {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:${keys}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjectLines}
`
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }))
  return ruleset
}

const TAP_COL0_AT_4000 = '64,192,4000,1,0,0:0:0:0:'

function nearRgb(actual: number, expected: number, label: string, tol = 1): void {
  for (const shift of [16, 8, 0]) {
    const a = (actual >> shift) & 255
    const e = (expected >> shift) & 255
    assert.ok(Math.abs(a - e) <= tol, `${label}：通道 ${shift}：实际 0x${actual.toString(16)}，期望 0x${expected.toString(16)}`)
  }
}

test('音符（Down）：宽 = 列宽 60、高 42，底边在时刻位置上，中心在列中心 419；槽位色 Lighten(0.1) 作身体的 tint，时值着色关时帽是白的', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(TAP_COL0_AT_4000)
  renderer.render(ruleset, 3000)
  const tap = readScroll().taps[0]!
  near(tap.x, 419, '中心 x：389 + 30')
  near(tap.width, 60, '宽')
  near(tap.height, 42, '高')
  near(tap.y, downY(1000), '底边 y', 1e-2)
  assert.equal(tap.scaleSign, 1)
  // 黄 0xe6bd37 × 1.1：230 → 253、189 → 207.9 → 208、55 → 60.5 → 61。
  assert.equal(tap.bodyTint, 0xfdd03d)
  assert.equal(tap.tint, 0xffffff, '时值着色关：帽 / 节拍色是白')
})

test('音符（7K 的特殊列）：序号 3 宽 120，中心 512；其余列 60', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf('256,192,4000,1,0,0:0:0:0:', 7)
  renderer.render(ruleset, 3000)
  const tap = readScroll().taps[0]!
  near(tap.width, 120, '特殊列宽')
  near(tap.x, 512, '特殊列中心')
})

test('出场（D357）：在内容框上沿之上 100 个单位处创建（相对位置 1.167224），再被 [30, 738] 的遮罩挡着；底边越过上沿 30 才露出来', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(TAP_COL0_AT_4000)
  // Δ = 1715 ms → 相对位置 1.16774 > 1.167224：还没创建。
  renderer.render(ruleset, 2285)
  assert.equal(readScroll().taps.length, 0)
  // Δ = 1714 ms → 1.16706：刚创建，底边 628 − 598 × 1.16706 = −69.9，整块在遮罩（上沿 30）之外。
  renderer.render(ruleset, 2286)
  const created = readScroll().taps[0]!
  near(created.y, downY(1714), '刚创建时的底边', 1e-2)
  assert.ok(created.y < 30 - 42, '整个音符在遮罩上沿之上，看不见')
  assert.equal(readArgon().noteClip!.top, 30)
  assert.equal(readArgon().noteClip!.bottom, 738)
  // Δ = 1417 ms → 底边 51.03，音符占 [9.03, 51.03]，遮罩只露出下面的 21 个单位：从上沿滑进来。
  renderer.render(ruleset, 2583)
  const sliding = readScroll().taps[0]!
  near(sliding.y, downY(1417), '滑进时的底边', 1e-2)
  assert.ok(sliding.y - 42 < 30 && sliding.y > 30, '音符跨在遮罩上沿上')
})

test('离场：整个音符都出了遮罩下沿（相对位置 < −0.254181，Δ < −373.3 ms）才回池', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(TAP_COL0_AT_4000)
  renderer.render(ruleset, 4373)
  assert.equal(readScroll().taps.length, 1, 'Δ = −373：相对位置 −0.253968，音符还有一角在遮罩里')
  renderer.render(ruleset, 4374)
  assert.equal(readScroll().taps.length, 0, 'Δ = −374：相对位置 −0.254650，整个出去了')
})

test('音符（Up）：整块上下翻，顶边在时刻位置上（y = 140 + 598 × 相对位置），遮罩与 Down 相同；离场的界线对称', async (t) => {
  const { renderer } = await setup(t)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  const ruleset = rulesetOf(TAP_COL0_AT_4000)
  renderer.render(ruleset, 3000)
  const tap = readScroll().taps[0]!
  near(tap.y, upY(1000), '顶边 y', 1e-2)
  assert.equal(tap.scaleSign, -1)
  assert.equal(readArgon().noteClip!.top, 30)
  assert.equal(readArgon().noteClip!.bottom, 738)
  renderer.render(ruleset, 4373)
  assert.equal(readScroll().taps.length, 1)
  renderer.render(ruleset, 4374)
  assert.equal(readScroll().taps.length, 0)
})

test('时值着色（L8）：开着时节拍色乘在整个音符上（帽 = 节拍色，身体 = 槽位色 Lighten(0.1) × 节拍色）；关着时槽位色不变', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(['64,192,1125,1,0,0:0:0:0:', '320,192,1250,1,0,0:0:0:0:'].join('\n'))
  setSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring, true)
  renderer.render(ruleset, 1000)
  const byIndex = new Map(readScroll().taps.map((x) => [x.index, x]))
  // 列 0 的单点在 1125（1/4 拍）→ 除数 4 蓝 0x4d8cff；身体 0xfdd03d × 0x4d8cff：253 × 77 / 255 = 76.4 → 76，208 × 140 / 255 = 114.2 → 114，61。
  assert.equal(byIndex.get(0)!.tint, 0x4d8cff)
  assert.equal(byIndex.get(0)!.bodyTint, 0x4c723d)
  // 列 2（粉 0xe05ca9 × 1.1 = 0xf665ba）的单点在 1250（1/2 拍）→ 除数 2 红 0xe0435c：246 × 224 / 255 = 216.1 → 216，101 × 67 / 255 = 26.5 → 27，186 × 92 / 255 = 67.1 → 67。
  assert.equal(byIndex.get(1)!.tint, 0xe0435c)
  assert.equal(byIndex.get(1)!.bodyTint, 0xd81b43)
  setSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring, false)
  renderer.render(ruleset, 1000)
  const off = new Map(readScroll().taps.map((x) => [x.index, x]))
  assert.equal(off.get(0)!.bodyTint, 0xfdd03d)
  assert.equal(off.get(0)!.tint, 0xffffff)
})

test('长条（Down）：头、尾都是高 42 的音符件（底边在各自时刻上），身体从头的中线铺到尾的中线（`DrawableHoldNote.cs:252-253`）；身体 = 槽位色 Darken(0.6)，头 = 槽位色 Lighten(0.1)，尾 = 槽位色', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf('192,192,2250,128,0,2625:0:0:0:0:')
  renderer.render(ruleset, 1500)
  const h = readScroll().holds[0]!
  near(h.x, 481, '列 1 的中心：389 + 62 + 30')
  near(h.width, 60, '宽')
  near(h.headHeight, 42, '头高')
  near(h.tailHeight, 42, '尾高')
  const headY = downY(750)
  const tailY = downY(1125)
  near(h.headY, headY, '头的底边', 1e-2)
  near(h.tailY, tailY, '尾的底边', 1e-2)
  near(h.bodyTopY, tailY - 21, '身体上沿 = 尾的中线（官方 bodyPiece 顶 = 长条顶 − Tail.Height / 2）', 1e-2)
  near(h.bodyHeight, headY - 21 - (tailY - 21), '身体下沿 = 头的中线', 1e-2)
  // 橙 0xef7f34：头 × 1.1 = 0xff8c39（239 × 1.1 夹到 255、127 × 1.1 = 139.7 → 140、52 × 1.1 = 57.2 → 57），尾原色，身体 × 0.625 = 0x954f21（149.4 → 149、79.4 → 79、32.5 → 33）。
  assert.equal(h.headBodyTint, 0xff8c39)
  assert.equal(h.tailBodyTint, 0xef7f34)
  assert.equal(h.bodyTint, 0x954f21)
  assert.equal(h.headTint, 0xffffff)
  assert.equal(h.tailTint, 0xffffff)
})

test('长条（Up）：整体上下翻，头、尾的顶边在各自时刻上，身体从头的中线铺到尾的中线', async (t) => {
  const { renderer } = await setup(t)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  const ruleset = rulesetOf('192,192,2250,128,0,2625:0:0:0:0:')
  renderer.render(ruleset, 1500)
  const h = readScroll().holds[0]!
  const headY = upY(750)
  const tailY = upY(1125)
  near(h.headY, headY, '头的顶边', 1e-2)
  near(h.tailY, tailY, '尾的顶边', 1e-2)
  assert.equal(h.headScaleSign, -1)
  assert.equal(h.tailScaleSign, -1)
  near(h.bodyTopY, headY + 21, '身体上沿 = 头的中线', 1e-2)
  near(h.bodyHeight, tailY + 21 - (headY + 21), '身体下沿 = 尾的中线（官方 bodyPiece 底 = 长条底 + Tail.Height / 2）', 1e-2)
})

test('长条按住：头钉在判定线上（628），高光颜色 = 槽位色 Lighten(0.2)（239 × 1.2 夹到 255、127 × 1.2 = 152.4 → 152、52 × 1.2 = 62.4 → 62）', async (t) => {
  const { renderer } = await setup(t)
  installComputedStyleStub(t)
  const ruleset = rulesetOf('192,192,2250,128,0,2625:0:0:0:0:')
  // 48h：头要真的被命中（按下列 1），头才钉在判定线（官方 `DrawableHoldNote.cs:263` 的 `Head.IsHit`）；只置 isHolding 不够。
  ruleset.advance(2240)
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 2250 })
  assert.equal((ruleset.columnObjects[0] as ManiaHoldState).isHolding, true, '夹具前提：头命中、按住中')
  // 渲染器第一次看到按住是 2300 这一帧，所以按下沿在 2300；高光的循环对齐到下一个 160 ms 的倍数（2400），再过 40 ms 才开始升（`ArgonHoldNoteHittingLayer.cs:42-48`）。
  renderer.render(ruleset, 2300)
  renderer.render(ruleset, 2440)
  const h = readScroll().holds[0]!
  near(h.headY, 628, '头钉在判定线上')
  assert.equal(h.highlight.visible, true)
  assert.equal(h.highlight.tint, 0xff983e)
})

// ---- 音符帽与音符身的四边形（48i (a)） ----
// 帽与音符身是两张同尺寸的图叠在同一个矩形上。两张四边形若按同一条对角线剖成三角形、在同一批里先后画出，600×900、DPR 2（本机 --gpu）下
// 帽在那条对角线上丢掉约 1/4 的采样点，露出一条音符身颜色的细线；帽水平镜像后两条对角线交叉、不再重合，线消失（证据见 48i 报告）。
// 帽图左右对称，镜像不改画面：帽占的矩形必须与音符身完全相同。

function sameRect(cap: { left: number; top: number; right: number; bottom: number }, x: number, width: number, top: number, bottom: number, label: string): void {
  near(cap.left, x - width / 2, `${label}左`, 1e-6)
  near(cap.right, x + width / 2, `${label}右`, 1e-6)
  near(cap.top, top, `${label}上`, 1e-6)
  near(cap.bottom, bottom, `${label}下`, 1e-6)
}

test('音符帽（Down / Up）：水平镜像（三角剖分的对角线与音符身交叉），占的矩形与音符身相同', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(TAP_COL0_AT_4000)
  renderer.render(ruleset, 3000)
  const down = readScroll().taps[0]!
  assert.ok(down.cap, '内置外观的单点有帽')
  assert.equal(down.cap.flipX, true, '帽的 x 缩放与音符身反号')
  sameRect(down.cap, down.x, down.width, down.y - down.height, down.y, 'Down 帽')
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 3000)
  const up = readScroll().taps[0]!
  assert.equal(up.cap!.flipX, true)
  sameRect(up.cap!, up.x, up.width, up.y, up.y + up.height, 'Up 帽')
})

test('长条头帽：同样水平镜像，占的矩形与头相同', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf('192,192,2250,128,0,2625:0:0:0:0:')
  renderer.render(ruleset, 1500)
  const h = readScroll().holds[0]!
  assert.ok(h.headCap, '内置外观的长条头有帽')
  assert.equal(h.headCap.flipX, true, '头帽的 x 缩放与头反号')
  sameRect(h.headCap, h.x, h.width, h.headY - h.headHeight, h.headY, '头帽')
})

// ---- 小节线 ----

test('小节线（D408）：照官方默认小节线——大节线高 1.7、不透明度 0.5，小节线高 1.2、0.2；大节线两端各一段宽 10 的锚条，不透明度 0.15（= 0.5 的 0.3）；线心在时刻位置上方 0.5；层带 [30, 738] 的遮罩', async (t) => {
  const { renderer } = await setup(t)
  // 一小节 2000 ms（4 拍 × 500），每 4 小节一条大节线：0 与 8000 是大节线，2000 / 4000 / 6000 是小节线。
  const ruleset = rulesetOf('64,192,8500,1,0,0:0:0:0:')
  renderer.render(ruleset, 1000)
  const minor = readScroll().barLines.find((b) => Math.abs(b.y - (downY(1000) - 0.5)) < 0.02)
  renderer.render(ruleset, 7000)
  const major = readScroll().barLines.find((b) => Math.abs(b.y - (downY(1000) - 0.5)) < 0.02)
  assert.ok(minor, '2000 ms 的小节线（线心 y = 时刻位置 − 0.5）')
  assert.ok(major, '8000 ms 的大节线')
  near(major!.height, 1.7, '大节线高')
  near(major!.alpha, 0.5, '大节线不透明度')
  assert.equal(major!.anchors.visible, true)
  near(major!.anchors.alpha, 0.15, '锚条不透明度')
  near(major!.anchors.width, 10, '锚条宽')
  near(minor!.height, 1.2, '小节线高')
  near(minor!.alpha, 0.2, '小节线不透明度')
  assert.equal(minor!.anchors.visible, false, '小节线没有锚条')
  assert.deepEqual(readArgon().barClip, { left: readArgon().barClip!.left, top: 30, right: readArgon().barClip!.right, bottom: 738 })
})

// ---- 层序 ----

test('层序（官方 Stage.cs / Column.cs）：列背景 → 小节线 → 判定条 → 音符 → 判定字 → 键区 → 爆点', async (t) => {
  const { renderer } = await setup(t)
  renderer.render(stubRuleset(4), 1000)
  const labels = readArgon().layers
  const at = (label: string): number => {
    const i = labels.indexOf(label)
    assert.ok(i >= 0, `${label} 应当存在：${labels.join(',')}`)
    return i
  }
  assert.ok(at('mania-argon-columns') < at('mania-bar-lines'), '列背景在小节线之下')
  assert.ok(at('mania-bar-lines') < at('mania-argon-hit-target'), '小节线在判定条之下')
  assert.ok(at('mania-argon-hit-target') < at('mania-notes'), '判定条在音符之下')
  assert.ok(at('mania-notes') < at('mania-judgements-stage-0'), '判定字在音符之上')
  assert.ok(at('mania-judgements-stage-1') < at('mania-argon-keys'), '键区在判定字之上')
  assert.ok(at('mania-argon-keys') < at('mania-argon-explosions'), '爆点在键区之上')
})

// ---- 舞台部件：列背景、判定条、键区 ----

const GRAY = 0xc2c0c9

test('静止（没按过）：列背景 [30, 738] 槽位色 Darken(3) 不透明度 0.8；判定条 [593.56, 628] 加色白 0.3；键区 [621.2, 738]、灰线 [621.2, 628]、上图标 651.2、下图标 708；键区背景与叠层不显示', async (t) => {
  const { renderer } = await setup(t)
  renderer.render(stubRuleset(4), 1000)
  const c = readArgon().stage!.columns[0]!
  near(c.x, 419, '列中心')
  near(c.width, 60, '列宽')
  near(c.background.top, 30, '列背景上沿')
  near(c.background.bottom, 738, '列背景下沿')
  // 黄 0xe6bd37 × 0.25：57.5 → 58、47.25 → 47、13.75 → 14。
  assert.equal(c.background.tint, 0x3a2f0e)
  near(c.background.alpha, 0.8, '列背景不透明度')
  near(c.hitTarget.top, 593.56, '判定条上沿', 1e-2)
  near(c.hitTarget.bottom, 628, '判定条下沿')
  near(c.hitTarget.alpha, 0.3, '判定条不透明度')
  assert.equal(c.hitTarget.additive, true)
  near(c.keyBox.top, 621.2, '键区上沿', 1e-2)
  near(c.keyBox.bottom, 738, '键区下沿')
  near(c.line.top, 621.2, '灰线上沿', 1e-2)
  near(c.line.bottom, 628, '灰线下沿（= 判定线）')
  assert.equal(c.line.tint, GRAY)
  near(c.topIcon.y, 651.2, '上图标中心', 1e-2)
  near(c.topIcon.scale, 1, '上图标缩放')
  near(c.bottomIcon.y, 708, '下图标中心')
  assert.equal(c.bottomIcon.tint, 0xe6bd37, '下图标静止色 = 槽位色')
  assert.equal(c.keyBox.alpha, 0)
  assert.equal(c.overlay.visible, false)
})

test('键区 / 列背景叠层（Up）：整块镜像——键区 [30, 146.8]、灰线 [140, 146.8]、判定条 [140, 174.44]、上图标 116.8、下图标 60；叠层翻转', async (t) => {
  const { renderer } = await setup(t)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(stubRuleset(4), 1000)
  const c = readArgon().stage!.columns[0]!
  near(c.keyBox.top, 30, '键区上沿')
  near(c.keyBox.bottom, 146.8, '键区下沿', 1e-2)
  near(c.line.top, 140, '灰线上沿')
  near(c.line.bottom, 146.8, '灰线下沿', 1e-2)
  near(c.hitTarget.top, 140, '判定条上沿')
  near(c.hitTarget.bottom, 174.44, '判定条下沿', 1e-2)
  near(c.topIcon.y, 116.8, '上图标', 1e-2)
  near(c.bottomIcon.y, 60, '下图标')
  assert.equal(c.overlay.scaleSign, -1)
})

test('按下（墙钟）：每次按下都亮，不看长条；70 ms 时键区背景不透明度 1、灰线与下图标变白、上图标缩到 0.9；叠层 50 ms 到 1、再 250 ms 降到 0.5', async (t) => {
  const { renderer } = await setup(t)
  const wall = { now: 5000 }
  renderer.setWallClockSource(() => wall.now)
  renderer.render(stubRuleset(4), 1000)
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  // 按下那一刻：闪色 = 槽位色 Lighten(0.8)：230 × 1.8 夹到 255、189 × 1.8 夹到 255、55 × 1.8 = 99 → 0xffff63。
  renderer.render(stubRuleset(4), 1000)
  let c = readArgon().stage!.columns[0]!
  nearRgb(c.keyBox.tint, 0xffff63, '闪色起点')
  wall.now = 5050
  renderer.render(stubRuleset(4), 1050)
  c = readArgon().stage!.columns[0]!
  near(c.overlay.alpha, 1, '叠层 50 ms 到 1')
  wall.now = 5070
  renderer.render(stubRuleset(4), 1070)
  c = readArgon().stage!.columns[0]!
  near(c.keyBox.alpha, 1, '键区背景 70 ms 到 1')
  assert.equal(c.line.tint, 0xffffff, '灰线 70 ms 变白')
  assert.equal(c.bottomIcon.tint, 0xffffff, '下图标 70 ms 变白')
  near(c.topIcon.scale, 0.9, '上图标缩到 0.9')
  // 叠层在 50 ms 之后用 OutQuint 从 1 向 0.5 降 250 ms：70 ms 时 1 − 0.5 × (1 − 0.92^5) = 0.829541。
  near(c.overlay.alpha, 0.829541, '叠层 70 ms', 1e-4)
  wall.now = 5300
  renderer.render(stubRuleset(4), 1300)
  near(readArgon().stage!.columns[0]!.overlay.alpha, 0.5, '叠层 300 ms 落到 0.5', 1e-6)
})

test('松开（墙钟）：键区背景 800 ms 内淡出，灰线、下图标退回静止色；按下 / 松开动画走墙钟——游玩时间怎么跳（暂停、变速、seek）都不影响', async (t) => {
  const { renderer } = await setup(t)
  const wall = { now: 5000 }
  renderer.setWallClockSource(() => wall.now)
  renderer.render(stubRuleset(4), 1000)
  renderer.onRulesetInput({ type: 'press', action: 1, timeMs: 1000 })
  wall.now = 6000
  renderer.render(stubRuleset(4), 1000)
  renderer.onRulesetInput({ type: 'release', action: 1, timeMs: 1000 })
  // 游玩时间停在 1000（暂停）或跳到 9000（seek 之外的变速）：墙钟走了 800 ms，动画就走完 800 ms。
  wall.now = 6800
  renderer.render(stubRuleset(4), 1000)
  const paused = readArgon().stage!.columns[1]!
  wall.now = 6800
  renderer.render(stubRuleset(4), 9000)
  const sped = readArgon().stage!.columns[1]!
  assert.equal(paused.keyBox.alpha, sped.keyBox.alpha, '同一个墙钟时刻，游玩时间不同，键区一样')
  near(sped.keyBox.alpha, 0, '800 ms 后键区背景淡完', 1e-6)
  assert.equal(sped.line.tint, GRAY, '灰线回到静止色')
  assert.equal(sped.bottomIcon.tint, 0xef7f34, '下图标回到槽位色（橙）')
  near(sped.topIcon.scale, 1, '上图标回到 1')
})

test('seek 回到按下之前：这次按下属于未来，键区状态清掉', async (t) => {
  const { renderer } = await setup(t)
  const wall = { now: 5000 }
  renderer.setWallClockSource(() => wall.now)
  renderer.render(stubRuleset(4), 3000)
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 3000 })
  wall.now = 5100
  renderer.render(stubRuleset(4), 3100)
  assert.equal(readArgon().stage!.pressed[0], true)
  renderer.render(stubRuleset(4), 2000)
  assert.equal(readArgon().stage!.pressed[0], false)
  assert.equal(readArgon().stage!.columns[0]!.keyBox.alpha, 0)
})

// ---- 打击爆点 ----

test('打击爆点：命中那一刻 alpha 1，100 ms 后 1 − Out(0.5) = 0.25，200 ms 消失；高 34.44 贴判定线 [593.56, 628]；走游玩时钟', async (t) => {
  // 命中会出判定字，判定字读 `getComputedStyle` 取字族；Node 里没有，给一个空令牌的桩。
  const g = globalThis as unknown as { getComputedStyle?: unknown }
  const hadStyle = 'getComputedStyle' in g
  const savedStyle = g.getComputedStyle
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    if (hadStyle) g.getComputedStyle = savedStyle
    else delete g.getComputedStyle
  })
  const { renderer } = await setup(t)
  const ruleset = rulesetOf('64,192,1000,1,0,0:0:0:0:')
  ruleset.advance(1000)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  renderer.render(ruleset, 1000)
  let e = readArgon().stage!.explosions
  assert.equal(e.length, 1)
  assert.equal(e[0]!.column, 0)
  near(e[0]!.alpha, 1, '命中那一刻')
  near(e[0]!.top, 593.56, '爆点上沿', 1e-2)
  near(e[0]!.bottom, 628, '爆点下沿')
  renderer.render(ruleset, 1100)
  near(readArgon().stage!.explosions[0]!.alpha, 0.25, '100 ms：1 − 0.5 × 1.5', 1e-6)
  renderer.render(ruleset, 1200)
  assert.equal(readArgon().stage!.explosions.length, 0, '200 ms 消失')
})

// ---- 导入皮肤的路径不动 ----

test('导入了皮肤：Argon 路径关闭（读数 active = false，舞台部件整套藏起来）；导入的皮肤没有当前键数的 [Mania] 段时官方现造缺省配置、仍走旧版，不落到内置', async (t) => {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const png = fakePng()
  await withManiaSkin(kit.onCleanup, { 'mania-note1.png': png, 'mania-key1.png': png }, '[Mania]\nKeys: 7\n')
  const renderer = await createManiaRenderer(1024, 768)
  kit.onCleanup(() => renderer.dispose())
  renderer.render(stubRuleset(4), 1000)
  assert.equal(readArgon().active, false)
  assert.equal(readArgon().stage, null)
  const legacy = (globalThis as unknown as { window: { __owManiaLegacy: () => { source: string } } }).window.__owManiaLegacy()
  assert.equal(legacy.source, 'user', '导入的皮肤仍是旧版来源（官方 LegacySkin.cs:136-139）')
})
