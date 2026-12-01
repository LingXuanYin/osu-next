// 20b B 段：mania 渲染器的滚动速度、滚动方向、长条按住高光、时值染色（node --test，不开浏览器）。
// seam：三项设置（`setSetting(SETTINGS_SCHEMA.maniaScroll…)`，渲染器自己订阅）→ 读数钩子 `window.__owManiaScroll`（渲染器写进 Pixi 的位置、符号、颜色、时间跨度）。
// 期望值全部手算写死（出处写在各用例里），不 import `scrollSpeed.ts`、`argonHoldHighlight.ts` 的公式去「算出」自己。
//
// 画布 960×540：gameScale = min(960/1024, 540/768) = 0.703125，偏移 (120, 0)。无导入皮肤（内置外观 = Argon，20j）：判定线位置 110，舞台上下各留 30，Down 判定线 768 − 30 − 110 = 628，Up 判定线 30 + 110 = 140，滚动长度 598。
// 谱面：4K，一条 timing point（500 ms 一拍）；mania 的位置换算里倍率恒为 1，所以相对位置 = (物件时刻 − 当前时刻) / 时间跨度。
// 时间跨度（官方 `DrawableManiaRuleset.cs:168-176`、`:183`）= 11485 / 速度 × 倍速 × (768 − 判定线位置) / (768 − 124.8)，判定线位置 150 → 乘 618 / 643.2。
//
// **拔线（单测层，副本里做，证据见 .tmp/20b-b-evidence/）**：
//   w1 时间跨度写死成常量（不读速度）→ 「滚动速度」两条红；
//   w2 方向写死 Down（`layout` 的 direction 恒为 'down'）→ 「方向」「旧版贴图翻转」红；
//   w3 高光层 alpha 恒为 1 → 「高光」的相位采样红；
//   w4 高光栅格 80 → 100（`ARGON_HOLD_HIT_SEGMENT_MS`）→ 「高光」红；
//   w5 时值染色恒开（`partTint` 不看设置）→ 「时值染色默认关」红；
//   w6 长条身也上色 → 「长条身不上色」红。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset, type ManiaHoldState } from './ManiaRuleset.ts'
import type { ManiaScrollReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, fakePng, installComputedStyleStub, installManiaStubs, settleTextures, withManiaSkin } from './maniaRendererTestKit.mts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'

const GS = 0.703125
const OX = 120
const CANVAS_W = 960
const CANVAS_H = 540
const py = (logicalY: number): number => logicalY * GS

const DOWN_HIT_LINE = 628
const UP_HIT_LINE = 140
const SCROLL_LENGTH = 598

/** 默认速度 8、倍速 1、判定线位置 110 的时间跨度：11485 / 8 × 658 / 643.2。 */
const timeRangeFor = (speed: number, rate = 1): number => (11485 / speed) * rate * (658 / 643.2)

const close = (actual: number, expected: number, tol = 1e-6): boolean => Math.abs(actual - expected) < tol

function maniaBeatmap(hitObjectLines: string) {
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
  return parseBeatmap(text, { onWarning: () => {} })
}

function rulesetOf(hitObjectLines: string): ManiaRuleset {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(hitObjectLines))
  return ruleset
}

/** 列 0 的单点 @1125（1/4 拍，除数 4）、列 2 的单点 @1250（1/2 拍，除数 2）、列 1 的长条 2250–2625（头 1/2 拍、尾 5/4 拍，除数 2 与 4）。 */
const SCENE = ['64,192,1125,1,0,0:0:0:0:', '320,192,1250,1,0,0:0:0:0:', '192,192,2250,128,0,2625:0:0:0:0:'].join('\n')

function readScroll(): ManiaScrollReading {
  const fn = (globalThis as unknown as { window?: { __owManiaScroll?: () => ManiaScrollReading } }).window?.__owManiaScroll
  assert.ok(fn, '渲染器应当已经把 __owManiaScroll 装到 window 上')
  return fn()
}

async function setup(t: TestContext) {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest()) // 设置是模块单例，用例里改过的不能漏到下一条
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  return { ...kit, renderer }
}

// ---- 滚动速度 ----

test('滚动速度：时间跨度 = 11485 / 速度 × (768 − 判定线位置) / (768 − 124.8)；音符的下落位置按它算（速度 8 与 20 两个值）', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  for (const speed of [8, 20]) {
    setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, speed)
    renderer.render(ruleset, 1000)
    const r = readScroll()
    assert.equal(r.speed, speed)
    assert.ok(close(r.timeRangeMs, timeRangeFor(speed)), `速度 ${speed}：时间跨度 ${r.timeRangeMs}`)
    // 列 0 的单点在 1125，距现在 125 ms；相对位置 = 125 / 时间跨度；Down：音符底边 y = 628 − 相对位置 × 598。
    const tap = r.taps.find((x) => x.index === 0)
    assert.ok(tap, '列 0 的单点应在场')
    const expectedY = py(DOWN_HIT_LINE - (125 / timeRangeFor(speed)) * SCROLL_LENGTH)
    assert.ok(close(tap.y, expectedY, 1e-4), `速度 ${speed}：单点 y=${tap.y}，期望 ${expectedY}`)
  }
  // 两个速度读到的下落时间跨度确实不同（拔线 w1：写死常量时两个值相同）。
  setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, 8)
  renderer.render(ruleset, 1000)
  const at8 = readScroll().timeRangeMs
  setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, 20)
  renderer.render(ruleset, 1000)
  assert.ok(close(readScroll().timeRangeMs, at8 * (8 / 20), 1e-9))
})

test('滚动速度：默认 8 → 跨度 1468.6586 ms（判定线位置取官方回落 110）；改设置下一帧生效，不用重建渲染器', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  renderer.render(ruleset, 1000)
  assert.ok(close(readScroll().timeRangeMs, (11485 / 8) * (658 / 643.2)))
  assert.ok(close(readScroll().timeRangeMs, 1468.6586, 1e-3))
  setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, 4)
  renderer.render(ruleset, 1000)
  assert.ok(close(readScroll().timeRangeMs, (11485 / 4) * (658 / 643.2)))
})

test('滚动速度：倍速乘进跨度（官方 AggregateTempo × AggregateFrequency），结果夹到 [1, 11485]（DrawableManiaRuleset.cs:74-75）', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  ruleset.setGameplayRate(1.5)
  renderer.render(ruleset, 1000)
  assert.ok(close(readScroll().timeRangeMs, timeRangeFor(8, 1.5)))
  setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, 1)
  ruleset.setGameplayRate(2)
  renderer.render(ruleset, 1000)
  assert.equal(readScroll().timeRangeMs, 11485, '速度 1 × 倍速 2 超过上界，夹到 11485')
})

test('热键调速：adjustScrollSpeed(±1) 写回设置（官方 DrawableManiaRuleset.cs:139 `configScrollSpeed.Value += amount`），步长 1，夹在 [1, 40]，下一帧生效', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  renderer.adjustScrollSpeed(1)
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed), 9, '写回的是设置，不只是渲染器里的一份')
  renderer.render(ruleset, 1000)
  assert.ok(close(readScroll().timeRangeMs, timeRangeFor(9)))
  renderer.adjustScrollSpeed(-1)
  renderer.adjustScrollSpeed(-1)
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed), 7)
  setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, 40)
  renderer.adjustScrollSpeed(1)
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed), 40, '上界 40')
  setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, 1)
  renderer.adjustScrollSpeed(-1)
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed), 1, '下界 1')
  setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, 7.3)
  renderer.adjustScrollSpeed(1)
  assert.equal(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed), 8.3, '先加步长再落到 0.1 的精度（不是取整到整数）')
})

// ---- 滚动方向 ----

test('方向：判定线（键条）的位置在 Down 与 Up 间镜像（628 ↔ 140），键条整体翻转；两个方向各自读数', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  renderer.render(ruleset, 1000)
  const down = readScroll()
  assert.equal(down.direction, 'down')
  assert.ok(close(down.hitLineY, py(DOWN_HIT_LINE)))
  for (const strip of down.keyStrips.slice(0, 4)) {
    assert.ok(close(strip.y, py(DOWN_HIT_LINE)), `Down 键条 y=${strip.y}`)
    assert.equal(strip.scaleSign, 1)
  }
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  const up = readScroll()
  assert.equal(up.direction, 'up')
  assert.ok(close(up.hitLineY, py(UP_HIT_LINE)))
  for (const strip of up.keyStrips.slice(0, 4)) {
    assert.ok(close(strip.y, py(UP_HIT_LINE)), `Up 键条 y=${strip.y}`)
    assert.equal(strip.scaleSign, -1, 'Up 的键条翻转，往判定线上方伸')
  }
})

test('方向：音符、长条、小节线的纵向位置按方向换算（Up：y = 140 + 相对位置 × 598，在判定线下方升上来）', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  const TR = timeRangeFor(8)
  // 1000 ms：列 0 的单点距 125 ms；长条头 2250 距 1250 ms（相对位置 0.906，在场）、尾 2625 距 1625 ms（> 1，但判据看的是头 ≤ 1 与尾 ≥ −0.15）。
  for (const direction of ['down', 'up'] as const) {
    setSetting(SETTINGS_SCHEMA.maniaScrollDirection, direction)
    renderer.render(ruleset, 1000)
    const r = readScroll()
    const sign = direction === 'down' ? -1 : 1
    const hit = direction === 'down' ? DOWN_HIT_LINE : UP_HIT_LINE
    const yOf = (relative: number): number => py(hit + sign * relative * SCROLL_LENGTH)
    const tap = r.taps.find((x) => x.index === 0)!
    assert.ok(close(tap.y, yOf(125 / TR), 1e-4), `${direction} 单点 y=${tap.y}`)
    const hold = r.holds.find((x) => x.index === 2)!
    assert.ok(close(hold.headY, yOf(1250 / TR), 1e-4), `${direction} 长条头 y=${hold.headY}`)
    assert.ok(close(hold.tailY, yOf(1625 / TR), 1e-4), `${direction} 长条尾 y=${hold.tailY}`)
    // 内置外观的长条身（笔记 01b 第 12.3 节）：Down 从尾件的中线（尾底边 − 21）铺到头件的中线（头底边 − 21），Up 从头件的中线（头顶边 + 21）铺到尾件的中线（尾顶边 + 21）（`DrawableHoldNote.cs:252-253`）。
    if (direction === 'down') {
      assert.ok(close(hold.bodyTopY, hold.tailY - py(21), 1e-6))
      assert.ok(close(hold.bodyHeight, hold.headY - py(21) - (hold.tailY - py(21)), 1e-6))
    } else {
      assert.ok(close(hold.bodyTopY, hold.headY + py(21), 1e-6))
      assert.ok(close(hold.bodyHeight, hold.tailY + py(21) - (hold.headY + py(21)), 1e-6))
    }
    // 小节线：每 2000 ms 一条大节线（4/4、500 ms 一拍），1000 ms 时 2000 的那条距 1000 ms。
    const bar = r.barLines.find((x) => x.line === 1)
    assert.ok(bar, `${direction} 小节线 @2000 应在场（现有 ${JSON.stringify(r.barLines)}）`)
    // 小节线的线心离时刻位置 0.5 个逻辑单位（Down 在上方、Up 在下方，官方 DrawableBarLine 高 1，线以 Anchor.Centre 放在里面）。
    const centre = direction === 'down' ? -0.5 : 0.5
    assert.ok(close(bar.y, yOf(1000 / TR) + py(centre), 1e-4), `${direction} 小节线 y=${bar.y}`)
  }
})

test('方向：长条被按住、头越过判定线后，头钉在判定线上（Up 时是 140）', async (t) => {
  const { renderer } = await setup(t)
  installComputedStyleStub(t)
  const ruleset = rulesetOf(SCENE)
  // 48h：头要真的被命中（按下列 1），头才钉在判定线（官方 `DrawableHoldNote.cs:263` 的 `Head.IsHit`）；只置 isHolding 不够。
  ruleset.advance(2240)
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 2250 })
  assert.equal((ruleset.columnObjects[2] as ManiaHoldState).isHolding, true, '夹具前提：头命中、按住中')
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 2400)
  const hold = readScroll().holds.find((x) => x.index === 2)!
  assert.ok(close(hold.headY, py(UP_HIT_LINE), 1e-4), `头钉在判定线：${hold.headY}`)
  assert.ok(hold.tailY > hold.headY, 'Up：尾在头的下方（还没到）')
})

test('方向：Up 时没有导入皮肤的内置图整体镜像（单点、头、尾符号 −1），长条身是纯色矩形不翻', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  renderer.render(ruleset, 1000)
  let r = readScroll()
  assert.equal(r.taps[0]!.scaleSign, 1)
  assert.deepEqual([r.holds[0]!.headScaleSign, r.holds[0]!.tailScaleSign, r.holds[0]!.bodyScaleSign], [1, 1, 1])
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  r = readScroll()
  assert.equal(r.taps[0]!.scaleSign, -1)
  assert.deepEqual([r.holds[0]!.headScaleSign, r.holds[0]!.tailScaleSign, r.holds[0]!.bodyScaleSign], [-1, -1, 1])
})

test('方向：旧版皮肤贴图的翻转符号按官方部件规则（音符 LegacyNotePiece.cs:68-78；长条尾相反 LegacyHoldNoteTailPiece.cs:47-53；长条身 LegacyBodyPiece.cs:189-216）', async (t) => {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const png = fakePng()
  const names = ['mania-note1', 'mania-note2', 'mania-noteS', 'mania-key1', 'mania-key2', 'mania-keyS', 'mania-note1H', 'mania-note1T', 'mania-note1L', 'mania-note2H', 'mania-note2T', 'mania-note2L']
  await withManiaSkin(kit.onCleanup, Object.fromEntries(names.map((n) => [`${n}.png`, png])), '[Mania]\nKeys: 4\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  const ruleset = rulesetOf(SCENE)
  // 钩子读到导入皮肤的贴图要先催解码（与 39h 的测试同一套写法）：渲染、等解码、再渲染。
  renderer.render(ruleset, 1000)
  await settleTextures()
  const signsAt = (direction: 'down' | 'up'): { note: number; head: number; tail: number; body: number } => {
    setSetting(SETTINGS_SCHEMA.maniaScrollDirection, direction)
    renderer.render(ruleset, 1000)
    const r = readScroll()
    return { note: r.taps[0]!.scaleSign, head: r.holds[0]!.headScaleSign, tail: r.holds[0]!.tailScaleSign, body: r.holds[0]!.bodyScaleSign }
  }
  // Down：音符与头不翻，长条尾翻（尾的方向取反），身不翻。
  assert.deepEqual(signsAt('down'), { note: 1, head: 1, tail: -1, body: 1 })
  // Up：音符与头翻，长条尾不翻，身翻。
  assert.deepEqual(signsAt('up'), { note: -1, head: -1, tail: 1, body: -1 })
  // 键条：两个方向都按键区规则翻（LegacyKeyArea.cs:76-88）。
  assert.equal(readScroll().keyStrips[0]!.scaleSign, -1)
})

// ---- 长条按住高光（Argon 形状，内置路径） ----

/** 官方 `ArgonHoldNoteHittingLayer.cs:42-48` 的手算：按下 2010（2010 % 160 = 90 → 等到 2080），之后每 80 ms 一段。 */
const outSine = (p: number): number => Math.sin((p * Math.PI) / 2)
const inSine = (p: number): number => 1 - Math.cos((p * Math.PI) / 2)

test('高光：按下后等到下一个 160 ms 倍数才开始，OutSine 升到 1、InSine 降到 0.5，80 ms 一段、160 ms 一周期；不透明度 = 0.3 × 层 alpha，Additive，颜色 = 列槽位色 Lighten(0.2)', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  const hold = ruleset.columnObjects[2] as ManiaHoldState
  const alphaAt = (time: number): { alpha: number; layerAlpha: number; visible: boolean; tint: number } => {
    renderer.render(ruleset, time)
    return readScroll().holds.find((x) => x.index === 2)!.highlight
  }
  // 按下前：不可见。
  assert.equal(alphaAt(2000).visible, false)
  hold.isHolding = true
  // 2010 按下；2080 是起点之前（层 alpha 保持按下时的 0）。
  assert.equal(alphaAt(2010).visible, false)
  assert.equal(alphaAt(2080).layerAlpha, 0)
  const samples: Array<[number, number]> = [
    [2120, outSine(0.5)], // 第 1 段（升）：0 → 1，OutSine
    [2160, 1], // 第 2 段起点：峰值 1
    [2200, 1 - 0.5 * inSine(0.5)], // 第 2 段（降）：1 → 0.5，InSine
    [2240, 0.5], // 第 3 段起点：谷值 0.5
    [2280, 0.5 + 0.5 * outSine(0.5)], // 第 3 段（升）：0.5 → 1
    [2320, 1],
  ]
  for (const [time, layer] of samples) {
    const h = alphaAt(time)
    assert.ok(close(h.layerAlpha, layer, 1e-9), `${time}：层 alpha ${h.layerAlpha}，期望 ${layer}`)
    assert.ok(close(h.alpha, 0.3 * layer, 1e-9), `${time}：精灵不透明度 ${h.alpha}，期望 ${0.3 * layer}`)
    assert.equal(h.visible, true)
    // 列 1 是橙 0xef7f34（239 × 1.2 夹到 255、127 × 1.2 = 152.4 → 152、52 × 1.2 = 62.4 → 62）。
    assert.equal(h.tint, 0xff983e)
  }
  // 周期 160 ms：稳态（从第 2 段起）t 与 t + 160 的值相同。
  const a = alphaAt(2200).layerAlpha
  const b = alphaAt(2360).layerAlpha
  assert.ok(close(a, b, 1e-9), `周期 160：${a} vs ${b}`)
  assert.ok(close(alphaAt(2280).layerAlpha, alphaAt(2440).layerAlpha, 1e-9))
})

test('高光：松手后从当时的值线性淡出 80 ms（FadeOut(80)，默认线性）；淡完不可见；再按重新起一轮', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  const hold = ruleset.columnObjects[2] as ManiaHoldState
  const frame = (time: number): ManiaScrollReading['holds'][number]['highlight'] => {
    renderer.render(ruleset, time)
    return readScroll().holds.find((x) => x.index === 2)!.highlight
  }
  hold.isHolding = true
  frame(2010)
  frame(2360) // 稳态：第 4 段的中点（2360 − 2080 = 280 → 第 3 段，p = 0.5，降）
  const atRelease = 1 - 0.5 * inSine(0.5)
  assert.ok(close(frame(2360).layerAlpha, atRelease, 1e-9))
  hold.isHolding = false
  // 松手那一帧（2400）：淡出刚开始，值 = 上一帧的层 alpha（2360 的值）。
  assert.ok(close(frame(2400).layerAlpha, atRelease, 1e-9), '松手帧')
  assert.ok(close(frame(2440).layerAlpha, atRelease * 0.5, 1e-9), '松手 40 ms：线性淡出到一半')
  assert.ok(close(frame(2480).layerAlpha, 0, 1e-9), '松手 80 ms：淡完')
  assert.equal(frame(2480).visible, false)
  // 再按：新的一轮，起点等到下一个 160 倍数。
  hold.isHolding = true
  frame(2500) // 2500 % 160 = 100 → 起点 2560
  assert.equal(frame(2560).layerAlpha, 0)
  assert.ok(close(frame(2600).layerAlpha, outSine(0.5), 1e-9), '新一轮 40 ms：OutSine(0.5)')
})

test('高光：颜色取列的槽位色 Lighten(0.2)，不随时值着色变（官方 hittingLayer 绑的是 holdNote.AccentColour）：时值染色开、头的节拍色是红 0xe0435c 时高光仍是 0xff983e', async (t) => {
  const { renderer } = await setup(t)
  setSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring, true)
  const ruleset = rulesetOf(SCENE)
  ;(ruleset.columnObjects[2] as ManiaHoldState).isHolding = true
  renderer.render(ruleset, 2010)
  renderer.render(ruleset, 2120)
  const h = readScroll().holds.find((x) => x.index === 2)!
  assert.equal(h.headTint, 0xe0435c)
  assert.equal(h.highlight.tint, 0xff983e)
})

test('高光：导入旧版皮肤时不画（lightingL 归 39k）', async (t) => {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const png = fakePng()
  await withManiaSkin(kit.onCleanup, { 'mania-note1.png': png, 'mania-key1.png': png }, '[Mania]\nKeys: 4\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  const ruleset = rulesetOf(SCENE)
  ;(ruleset.columnObjects[2] as ManiaHoldState).isHolding = true
  renderer.render(ruleset, 2010)
  renderer.render(ruleset, 2120)
  assert.equal(readScroll().holds.find((x) => x.index === 2)!.highlight.visible, false)
})

// ---- 时值染色 ----

test('时值染色：默认关（官方默认 false），所有部件白色；打开后单点、长条头、长条尾按各自的节拍分数着色，长条身不上色', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  renderer.render(ruleset, 1000)
  let r = readScroll()
  assert.equal(r.timingColouring, false)
  assert.deepEqual(r.taps.map((x) => x.tint), [0xffffff, 0xffffff])
  // 关：头、尾的节拍色是白；身体是槽位色 Darken(0.6)（橙 0xef7f34 × 0.625 = 0x954f21）。
  assert.deepEqual([r.holds[0]!.headTint, r.holds[0]!.tailTint, r.holds[0]!.bodyTint], [0xffffff, 0xffffff, 0x954f21])
  setSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring, true)
  renderer.render(ruleset, 1000)
  r = readScroll()
  assert.equal(r.timingColouring, true)
  // 列 0 的单点在 1125（1/4 拍）→ 除数 4 蓝；列 2 的单点在 1250（1/2 拍）→ 除数 2 红；色值是本仓自选（beatDivisorColour.ts），分组照官方。
  const byIndex = new Map(r.taps.map((x) => [x.index, x.tint]))
  assert.equal(byIndex.get(0), 0x4d8cff)
  assert.equal(byIndex.get(1), 0xe0435c)
  // 长条：头 2250（1/2 拍 → 红），尾 2625（距头 375 ms，距 2000 是 5/4 拍 → 除数 4 蓝）；身不上色。
  assert.equal(r.holds[0]!.headTint, 0xe0435c)
  assert.equal(r.holds[0]!.tailTint, 0x4d8cff)
  assert.equal(r.holds[0]!.bodyTint, 0x954f21, '身不乘节拍色')
  // 关回去：下一帧全白。
  setSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring, false)
  renderer.render(ruleset, 1000)
  assert.deepEqual(readScroll().taps.map((x) => x.tint), [0xffffff, 0xffffff])
})

// ---- 小节线（D220） ----

test('D220：小节线的视觉按（行下标 × 舞台）稳定分配：同一条线跨帧是同一个精灵，离屏的才归还，稳态不新建 Pixi 对象', async (t) => {
  const { renderer } = await setup(t)
  const ruleset = rulesetOf(SCENE)
  const stage = renderer.stageForTest()
  renderer.render(ruleset, 1000)
  // 小节线精灵都挂在小节线层里（20j 起；遮罩矩形不算）。
  const barLayer = stage.children.find((c) => c.label === 'mania-bar-lines')!
  const sprites = (): unknown[] => barLayer.children.filter((c) => c.label !== 'mania-bar-clip')
  const countAt1000 = sprites().length
  const first = readScroll().barLines.map((b) => b.line)
  // 同一批小节线之间连续多帧：总数不变（没有每帧新建）。
  for (let time = 1000; time <= 1100; time += 10) {
    renderer.render(ruleset, time)
    assert.equal(sprites().length, countAt1000, `${time} ms：舞台子节点数不变`)
    assert.deepEqual(readScroll().barLines.map((b) => b.line), first)
  }
  // 往前走几秒：离屏的小节线被归还、新进场的从池里取；总数有界（最多比一屏多出 1 条）。
  for (let time = 1000; time <= 9000; time += 50) renderer.render(ruleset, time)
  assert.ok(sprites().length <= countAt1000 + 2, `走了 8 秒之后精灵数 ${sprites().length} 仍有界（起点 ${countAt1000}）`)
})
