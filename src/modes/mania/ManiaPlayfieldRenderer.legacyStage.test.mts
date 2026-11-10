// 39k 段 B2：旧版舞台的几何与小节线（D351 留白、D412 竖直裁切、D409 小节线淡出、旧版小节线外观）——渲染器在 Node 里跑，读钩子 `window.__owManiaScroll` / `__owManiaLegacy`。
// seam：皮肤状态（旧版组件的门，段 C）+ 设置（滚动速度、方向）+ 谱面与游玩时刻 → 渲染器每帧写进 Pixi 的位置、尺寸、透明度。期望值全部手算写死，出处在各用例。
//
// 官方（`pinned-b11b274d`）：
//   - 旧版皮肤的上下留白恒为 0：`Stage.cs:176-183` 取 `StagePaddingTop/Bottom`，`LegacySkin.cs` 没有对应分支；于是 HitObjectContainer 的高 = 768 − HitPosition，列底 = 画面底 768。
//   - 默认判定线位置 `LegacyManiaSkinConfiguration.DEFAULT_HIT_POSITION = (480 − 402) × 1.6 = 124.8`；滚动速度 8 时时间跨度 = 11485 / 8 × (768 − 124.8) / (768 − 124.8) = 1435.625 ms。
//   - Up：判定线关于舞台中线镜像（`HitPositionPaddedContainer.cs:39-41` 把 Padding 从 Bottom 换成 Top）：768 − 643.2 = 124.8。
// 画布 960×540：gameScale = 0.703125，偏移 (120, 0)。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import type { ManiaScrollReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, fakePng, installManiaStubs, settleTextures, withManiaSkin } from './maniaRendererTestKit.mts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'

const GS = 0.703125
const CANVAS_W = 960
const CANVAS_H = 540
const py = (logicalY: number): number => logicalY * GS

const LEGACY_DOWN_HIT_LINE = 643.2
const LEGACY_UP_HIT_LINE = 124.8
const LEGACY_SCROLL_LENGTH = 643.2
/** 速度 8、倍速 1、判定线位置 124.8：11485 / 8 × 643.2 / 643.2。 */
const LEGACY_TIME_RANGE = 1435.625

const close = (actual: number, expected: number, tol = 1e-6): boolean => Math.abs(actual - expected) < tol

function rulesetOf(hitObjectLines: string): ManiaRuleset {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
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

/** 列 0 的单点 @1125、列 2 的单点 @1250（相距 125 ms）、列 1 的长条 2250–2625。 */
const SCENE = ['64,192,1125,1,0,0:0:0:0:', '320,192,1250,1,0,0:0:0:0:', '192,192,2250,128,0,2625:0:0:0:0:'].join('\n')

function readScroll(): ManiaScrollReading {
  const fn = (globalThis as unknown as { window?: { __owManiaScroll?: () => ManiaScrollReading } }).window?.__owManiaScroll
  assert.ok(fn, '渲染器应当已经把 __owManiaScroll 装到 window 上')
  return fn()
}

/** 导入一份带 mania-key1 的用户皮肤（旧版组件的门为真），建渲染器，画两帧让贴图解码完。 */
async function setupLegacy(t: TestContext, maniaIni = '[Mania]\nKeys: 4\n') {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  await withManiaSkin(kit.onCleanup, { 'mania-key1.png': fakePng() }, maniaIni, 'stage-fixture', { version: '2.5' })
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  const ruleset = rulesetOf(SCENE)
  renderer.render(ruleset, 1000)
  await settleTextures()
  renderer.render(ruleset, 1000)
  return { ...kit, renderer, ruleset }
}

test('D351 留白：旧版组件启用时舞台上下留白为 0——判定线 643.2、滚动长度 643.2，速度 8 时每毫秒下落 0.4480279 逻辑单位', async (t) => {
  const { renderer, ruleset } = await setupLegacy(t)
  renderer.render(ruleset, 1000)
  const r = readScroll()
  assert.ok(close(r.timeRangeMs, LEGACY_TIME_RANGE), `时间跨度 ${r.timeRangeMs}`)
  assert.ok(close(r.hitLineY, py(LEGACY_DOWN_HIT_LINE)), `判定线 y=${r.hitLineY}`)
  // 单点 @1125 距 125 ms：相对位置 125 / 1435.625，y = 643.2 − 相对位置 × 643.2。
  const tap0 = r.taps.find((x) => x.index === 0)!
  assert.ok(close(tap0.y, py(LEGACY_DOWN_HIT_LINE - (125 / LEGACY_TIME_RANGE) * LEGACY_SCROLL_LENGTH), 1e-4), `单点 y=${tap0.y}`)
  // 速度 8：两个相距 125 ms 的单点，纵向相距 125 × (643.2 / 1435.625) × gameScale = 125 × 0.4480279 × 0.703125 像素。
  const tap2 = r.taps.find((x) => x.index === 1)!
  assert.ok(close(tap0.y - tap2.y, 125 * 0.4480279 * GS, 1e-3), `两单点相距 ${tap0.y - tap2.y}`)
})

test('D351 留白：Up 的判定线关于 0–768 的中线镜像（124.8），音符从下往上升', async (t) => {
  const { renderer, ruleset } = await setupLegacy(t)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  const r = readScroll()
  assert.ok(close(r.hitLineY, py(LEGACY_UP_HIT_LINE)), `Up 判定线 y=${r.hitLineY}`)
  const tap0 = r.taps.find((x) => x.index === 0)!
  assert.ok(close(tap0.y, py(LEGACY_UP_HIT_LINE + (125 / LEGACY_TIME_RANGE) * LEGACY_SCROLL_LENGTH), 1e-4), `Up 单点 y=${tap0.y}`)
})

// ---- D412：物件竖直裁到舞台 ----
// 官方 `Stage.cs:97-105`：HitObjectContainer 在 `Masking = true` 的容器里，宽 1366（只在竖直方向裁）、高 = 舞台高（扣掉留白）。

interface LegacyClipReading {
  readonly noteClip: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null
}

function readLegacyClip(): LegacyClipReading['noteClip'] {
  const fn = (globalThis as unknown as { window?: { __owManiaLegacy?: () => LegacyClipReading } }).window?.__owManiaLegacy
  assert.ok(fn, '渲染器应当已经把 __owManiaLegacy 装到 window 上')
  return fn().noteClip
}

test('D412：旧版组件启用时音符被裁到舞台的竖直范围（0 到 768 × gameScale）、横向宽 1366；伸出舞台顶的长条尾确实在被裁的区域里', async (t) => {
  const { renderer, ruleset } = await setupLegacy(t)
  renderer.render(ruleset, 1000)
  const clip = readLegacyClip()
  assert.ok(clip, '旧版组件启用时应该有裁切')
  assert.ok(close(clip.top, 0), `裁切上沿 ${clip.top}`)
  assert.ok(close(clip.bottom, py(768)), `裁切下沿 ${clip.bottom}`)
  // 横向：宽 1366 逻辑单位，以舞台中心（512）为中心——官方 Barlines mask 的 Width = 1366。
  assert.ok(close(clip.right - clip.left, 1366 * GS, 1e-6), `裁切宽 ${clip.right - clip.left}`)
  assert.ok(close((clip.left + clip.right) / 2, 120 + 512 * GS, 1e-6))
  // 场景里的长条尾 @2625 距 1625 ms，相对位置 1.13 > 1：尾在舞台顶之上，裁切不放它出来才有意义。
  const hold = readScroll().holds.find((x) => x.index === 2)!
  assert.ok(hold.tailY < clip.top, `长条尾 y=${hold.tailY} 应在裁切上沿 ${clip.top} 之上`)
})

test('D412：内置外观（没有旧版组件）没有旧版的裁切读数（内置外观自己的 [30, 738] 裁切在 __owManiaArgon 里）', async (t) => {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  renderer.render(rulesetOf(SCENE), 1000)
  assert.equal(readLegacyClip(), null)
})

// ---- 小节线：旧版外观与 D409 淡出 ----
// 官方：`LegacyBarLine.cs:19-35`（高 `BarLineHeight`、颜色 `ColourBarline` 缺省白、Box 填满，不看大小节）；`DrawableBarLine.cs:54`（起始时刻起 `FadeOut(150)`，所有皮肤）。
// 小节线物件高 1、Anchor = Origin = BottomCentre（Down）/ TopCentre（Up）（`DrawableManiaHitObject.cs:73-76`），皮肤的线居中在这 1 像素里：线心在时刻位置的上方（Down）/ 下方（Up）0.5 个逻辑单位。
// 场景：每 2000 ms 一条小节线（4/4、500 ms 一拍）；大节线每 4 条一次（下标 0、4…），所以 @0 是大节线、@2000 是小节线。

test('旧版小节线：高 = BarlineHeight、颜色 = ColourBarline、不透明度 1（不分大小节）、线心在时刻位置上方 0.5（Down）/ 下方 0.5（Up）', async (t) => {
  const { renderer, ruleset } = await setupLegacy(t, '[Mania]\nKeys: 4\nBarlineHeight: 3\nColourBarline: 255,128,0\n')
  renderer.render(ruleset, 1000)
  // 1000 ms：@2000 的小节线（行 1）距 1000 ms，相对位置 1000 / 1435.625；@0 的已过去 1000 ms（淡出早已结束）。
  const bars = readScroll().barLines
  assert.deepEqual(bars.map((b) => b.line), [1], '1000 ms 只有 @2000 这一条在场')
  const bar = bars[0]!
  assert.ok(close(bar.y, py(LEGACY_DOWN_HIT_LINE - (1000 / LEGACY_TIME_RANGE) * LEGACY_SCROLL_LENGTH - 0.5), 1e-4), `Down 线心 y=${bar.y}`)
  assert.ok(close(bar.height, 3 * GS, 1e-6), `线高 ${bar.height}`)
  assert.equal(bar.tint, 0xff8000)
  assert.equal(bar.alpha, 1)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  assert.ok(close(readScroll().barLines[0]!.y, py(LEGACY_UP_HIT_LINE + (1000 / LEGACY_TIME_RANGE) * LEGACY_SCROLL_LENGTH + 0.5), 1e-4), `Up 线心 y=${readScroll().barLines[0]!.y}`)
})

test('旧版小节线：没写 BarlineHeight / ColourBarline 时高 1.2（官方缺省）、颜色白', async (t) => {
  const { renderer, ruleset } = await setupLegacy(t)
  renderer.render(ruleset, 1000)
  const bar = readScroll().barLines[0]!
  assert.ok(close(bar.height, 1.2 * GS, 1e-6), `线高 ${bar.height}`)
  assert.equal(bar.tint, 0xffffff)
})

test('D409：旧版小节线到判定线后 150 ms 线性淡出，淡完不再画；过线期间继续往判定线外滚', async (t) => {
  const { renderer, ruleset } = await setupLegacy(t)
  // @2000 的行 1：到线那刻 alpha 1；过线 75 ms 是一半；150 ms 淡完。
  renderer.render(ruleset, 2000)
  assert.ok(close(readScroll().barLines.find((b) => b.line === 1)!.alpha, 1))
  renderer.render(ruleset, 2075)
  const half = readScroll().barLines.find((b) => b.line === 1)!
  assert.ok(close(half.alpha, 0.5, 1e-9), `过线 75 ms：${half.alpha}`)
  // 过线 75 ms，相对位置 −75 / 1435.625：线在判定线外侧（Down：更靠下）。
  assert.ok(close(half.y, py(LEGACY_DOWN_HIT_LINE + (75 / LEGACY_TIME_RANGE) * LEGACY_SCROLL_LENGTH - 0.5), 1e-4), `过线 75 ms 的 y=${half.y}`)
  renderer.render(ruleset, 2150)
  assert.equal(readScroll().barLines.find((b) => b.line === 1), undefined, '过线 150 ms：淡完，不画')
})

test('D409：内置外观的小节线同样 150 ms 淡出（官方默认小节线：大节线底色 0.5、小节线 0.2，各自乘淡出）', async (t) => {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  const ruleset = rulesetOf(SCENE)
  renderer.render(ruleset, 1000)
  // 1000 ms：@2000 的行 1 是小节线（不是每 4 条一次的大节线）：不透明度 0.2（D408）。
  assert.ok(close(readScroll().barLines.find((b) => b.line === 1)!.alpha, 0.2, 1e-9))
  // 过线 75 ms：0.2 × 0.5；大节线 @0（行 0）在 75 ms：0.5 × 0.5。
  renderer.render(ruleset, 2075)
  assert.ok(close(readScroll().barLines.find((b) => b.line === 1)!.alpha, 0.1, 1e-9))
  renderer.render(ruleset, 75)
  assert.ok(close(readScroll().barLines.find((b) => b.line === 0)!.alpha, 0.25, 1e-9))
  renderer.render(ruleset, 2150)
  assert.equal(readScroll().barLines.find((b) => b.line === 1), undefined)
})
