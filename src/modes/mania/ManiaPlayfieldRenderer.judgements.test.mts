// 20h 段 3：mania 判定字的渲染器接线（node --test，不开浏览器）。
// seam：`ManiaRuleset.judgementCount` / `judgementAt`（入栈带列号）、渲染器的读数钩子 `window.__owManiaJudgements`、
// 导入皮肤的 `skin.ini` `Hit*` 自定义名、令牌色（`create()` 读出的颜色，经画布归一化 `cssColourToPixi`）、层级（读子节点下标）。
// 期望值照 `.scratch/rebuild/lane-reports-2026-10-01/20h-evidence/seg1/notes-03-design.txt` §2 的算式手写，不 import 被测函数的中间结果。
// 测试画布 960×540：gameScale = min(960/1024, 540/768) = 0.703125，偏移 (120, 0)。内置外观（Argon，20j）：Down 判定线 = 768 − 30 − 110 = 628，Up 判定线 = 30 + 110 = 140。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import { ManiaPlayfieldRenderer, type ManiaJudgementReading } from './ManiaPlayfieldRenderer.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { installManiaStubs, withManiaSkin, createManiaRenderer, fakePng, settleTextures } from './maniaRendererTestKit.mts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'

const GS = 0.703125
const CANVAS_W = 960
const CANVAS_H = 540
/** 逻辑 y → 画布 y（OY = 0）。 */
const py = (logicalY: number): number => logicalY * GS
/** 单舞台 4 键时舞台中线 512 逻辑单位 → 画布 x = 120 + 512 × GS = 480。 */
const CENTRE_X_4K = 480

const DOWN_HIT_LINE = 628
const UP_HIT_LINE = 140

// 4K：x=64→列0，192→列1。12K：x=21→列0，x=277→列6（两个舞台）。
const TAP_COL0_AT_1000 = '64,192,1000,1,0,0:0:0:0:'

function close(actual: number, expected: number, tol = 1e-3): boolean {
  return Math.abs(actual - expected) < tol
}

/** 官方缓动（DefaultEasingFunction.cs:84-85 的 OutQuint、:81-82 的 InQuint；In 是 p²）。只在这个文件里写一份，与生产代码各算各的。 */
const outQuint = (p: number): number => (p - 1) ** 5 + 1
const inQuint = (p: number): number => p ** 5
const inQuad = (p: number): number => p * p
const outQuad = (p: number): number => p * (2 - p)

/** 按固定序列吐随机数；用完了就报错（把序列长度写错要立刻知道）。 */
function sequenceRandom(values: readonly number[]): () => number {
  let i = 0
  return () => {
    const v = values[i]
    if (v === undefined) throw new Error(`随机序列用完了（已取 ${i} 个）`)
    i++
    return v
  }
}

function maniaBeatmap(hitObjectLines: string, circleSize = 4) {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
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

function rulesetOf(hitObjectLines: string, circleSize = 4): ManiaRuleset {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(hitObjectLines, circleSize))
  return ruleset
}

function readJudgements(): readonly ManiaJudgementReading[] {
  const fn = (globalThis as unknown as { window?: { __owManiaJudgements?: () => readonly ManiaJudgementReading[] } }).window?.__owManiaJudgements
  assert.ok(fn, '渲染器应当已经把 __owManiaJudgements 装到 window 上')
  return fn()
}

/**
 * 画布桩（`cssColourToPixi` 的 `document.createElement('canvas').getContext('2d')`）：只认表里的写法，读回表里给的规范串；
 * 认不出的赋值被忽略、保留上一次的 `fillStyle`，与真画布一致。表里的值是浏览器对这些写法的读回（hsl 换算按 CSS Color 4，
 * 由 `.tmp/20h/scripts/hsl-check.mjs` 核过；hex 读回为小写）。
 */
const CANVAS_READBACK: Readonly<Record<string, string>> = {
  '#000001': '#000001',
  '#000002': '#000002',
  'hsl(255 75% 68%)': '#8f70eb',
  'hsl(150 55% 42%)': '#30a66b',
  '#8f70eb': '#8f70eb',
}

/** 换上一份 `document`：`createElement('canvas')` 给出上面的画布桩，其余字段沿用 kit 的 document。只在 `body` 期间生效（`create()` 读令牌时要它在）。 */
async function withCanvasDocument<T>(readback: Readonly<Record<string, string>>, body: () => Promise<T>): Promise<T> {
  const g = globalThis as unknown as { document: Record<string, unknown> }
  const saved = g.document
  const ctx = {
    current: '#000000',
    get fillStyle(): string {
      return this.current
    },
    set fillStyle(value: string) {
      const normal = readback[value]
      if (normal !== undefined) this.current = normal
    },
  }
  g.document = { ...saved, createElement: () => ({ width: 1, height: 1, getContext: () => ctx }) }
  try {
    return await body()
  } finally {
    g.document = saved
  }
}

/** 装桩（kit 的四处），再补两处：`getComputedStyle` 读给定的令牌（没给的是空串），`document.fonts` 立即完成（Node 里没有字体）并把每次 load 的字体串记进返回值的 `fontLoads`（断言字重用）。两处都在 `t.after` 里还原。 */
function setupStubs(t: TestContext, tokens: Readonly<Record<string, string>> = {}) {
  const kit = installManiaStubs(t)
  const g = globalThis as unknown as { getComputedStyle?: unknown; document: { fonts?: unknown } }
  const hadStyle = 'getComputedStyle' in g
  const savedStyle = g.getComputedStyle
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => tokens[name] ?? '' })
  const doc = g.document
  const hadFonts = 'fonts' in doc
  const savedFonts = doc.fonts
  const fontLoads: string[] = []
  doc.fonts = {
    load: async (font: string) => {
      fontLoads.push(font)
      return []
    },
  }
  t.after(() => {
    resetSettingsStoreForTest() // 20b：方向读设置，用例里设成 up 的不能漏到下一条
    if (hadStyle) g.getComputedStyle = savedStyle
    else delete g.getComputedStyle
    if (hadFonts) doc.fonts = savedFonts
    else delete doc.fonts
  })
  return { ...kit, fontLoads }
}

/** 一条 Argon 的 Perfect（按下的时刻 = 音符时刻，偏移 0，处理时刻 = 1000）。 */
function pressPerfectAt1000(ruleset: ManiaRuleset, column = 0): void {
  ruleset.advance(1000)
  ruleset.applyInput({ column, action: 'press', timeMs: 1000 })
}

test('ManiaRuleset.judgementAt：入栈带列号；越界与负下标为 undefined；seek 撤回后条数减少', () => {
  const r = rulesetOf(TAP_COL0_AT_1000)
  assert.equal(r.judgementCount, 0)
  pressPerfectAt1000(r)
  assert.equal(r.judgementCount, 1)
  const entry = r.judgementAt(0)
  assert.ok(entry)
  assert.equal(entry.column, 0)
  assert.equal(entry.result.type, HitResult.Perfect)
  assert.equal(r.judgementAt(1), undefined)
  assert.equal(r.judgementAt(-1), undefined)
  r.seekTo(900)
  assert.equal(r.judgementCount, 0)
})

test('Argon Perfect：件的位置、alpha、子件 scale、环与 notes-03 §2(c) 一致；800 ms 后隐藏', async (t) => {
  const { onCleanup } = setupStubs(t)
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  // 8 个环，每个先取角度（× 360 当弧度）再取距离（travel/2 + travel/2 × u，travel = 52）。
  const U = [0.25, 0.5, 0.6, 0.2, 0.1, 0.9, 0.75, 0.3, 0.4, 0.4, 0.8, 0.1, 0.55, 0.65, 0.35, 0.05]
  renderer.setJudgementRandomSource(sequenceRandom(U))
  const r = rulesetOf(TAP_COL0_AT_1000)
  pressPerfectAt1000(r)
  for (const age of [0, 150, 400]) {
    renderer.render(r, 1000 + age)
    const list = readJudgements()
    assert.equal(list.length, 1)
    const j = list[0]!
    assert.equal(j.family, 'argon')
    assert.equal(j.artwork, 'text')
    assert.equal(j.result, HitResult.Perfect)
    assert.equal(j.text, 'PERFECT')
    assert.equal(j.visible, true)
    assert.equal(j.ageMs, age)
    assert.equal(j.lifetimeMs, 800)
    // 件 alpha = FadeOutFromOne(800)，线性：1 − t/800（ArgonJudgementPiece.cs:101）。
    assert.ok(close(j.alpha, 1 - age / 800), `alpha@${age}=${j.alpha}`)
    // 文字 scale = 1 + 0.4 × OutQuint(t/1800)（:84-86）。件 scale 恒 1。
    assert.ok(close(j.childScale, 1 + 0.4 * outQuint(age / 1800)), `childScale@${age}=${j.childScale}`)
    assert.ok(close(j.scale, 1))
    // 中心 y = 判定线 − 180（Down，:56-60）；中心 x = 舞台中线。
    assert.ok(close(j.x, CENTRE_X_4K), `x=${j.x}`)
    assert.ok(close(j.y, py(DOWN_HIT_LINE - 180)), `y=${j.y}`)
    // 环：8 个（4 小 + 4 大）；位置 = 距离 × (0.3 + 0.7 × OutQuint(min(t,600)/600)) × (cos θ, sin θ)，画布单位 = 逻辑 × GS；自身 alpha = 1 − OutQuint(min(t,1000)/1000)。
    assert.equal(j.rings.length, 8)
    const frac = 0.3 + 0.7 * outQuint(Math.min(age, 600) / 600)
    for (let k = 0; k < 8; k++) {
      const ring = j.rings[k]!
      const angle = 360 * U[2 * k]!
      const distance = 26 + 26 * U[2 * k + 1]!
      assert.ok(close(ring.x, distance * frac * Math.cos(angle) * GS), `ring${k}.x@${age}=${ring.x}`)
      assert.ok(close(ring.y, distance * frac * Math.sin(angle) * GS), `ring${k}.y@${age}=${ring.y}`)
      // 环自身 alpha = 1 − OutQuint(t/1000)（notes-03 §2(c)）；读数里的 ring.alpha 是环自身的值，件 alpha 乘在它外面。
      // 有效 alpha = 件 alpha × 环 alpha；age 400 时 = 0.5 × 0.07776 = 0.03888（同处）。
      const ownAlpha = 1 - outQuint(Math.min(age, 1000) / 1000)
      assert.ok(close(ring.alpha, ownAlpha), `ring${k}.alpha@${age}=${ring.alpha}`)
      assert.ok(close(j.alpha * ring.alpha, (1 - age / 800) * ownAlpha), `ring${k} 有效 alpha@${age}=${j.alpha * ring.alpha}`)
      if (age === 400) assert.ok(close(j.alpha * ring.alpha, 0.03888, 1e-4), `有效 alpha(400) 应为 0.03888，实际 ${j.alpha * ring.alpha}`)
    }
  }
  // +800：生存期到了，件隐藏；读数只列可见的件，所以这一刻读数为空（段 4 修复轮 F2：钩子列的是每舞台可见的件）。
  renderer.render(r, 1800)
  assert.deepEqual(readJudgements(), [], '寿命到了，不应有可见的判定件')
})

test('Argon Up：件的中心是判定线的镜像（140）再 +180（ArgonJudgementPiece.cs:56-60）', async (t) => {
  const { onCleanup } = setupStubs(t)
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  const r = rulesetOf(TAP_COL0_AT_1000)
  pressPerfectAt1000(r)
  renderer.render(r, 1000)
  const j = readJudgements()[0]!
  assert.ok(close(j.y, py(UP_HIT_LINE + 180)), `up y=${j.y}`)
})

test('Argon Miss：件缩放 1.6→1（100 ms In）；漂移 100 与转角 40 都是 InQuint(t/800)，不随方向翻转（notes-03 §2(d)）', async (t) => {
  const { onCleanup } = setupStubs(t)
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  const r = rulesetOf(TAP_COL0_AT_1000)
  // 不按键：推进到 1400，缺席的音符被被动判成 Miss。处理时刻 = 音符时刻 + Meh 窗：官方 DrawableNote.CheckForResult 的被动分支
  // 在 `!CanBeHit` 时 ApplyMinResult，而 CanBeHit = offset ≤ WindowFor(最低的成功判定 = Meh)（HitWindows.cs:109）；
  // ManiaRuleset.passivePass 以 windows.meh 作被动阈值。T0 是 judgementProcessedTimeMs，不是推进的时刻。
  r.advance(1400)
  const missProcessedMs = 1000 + r.hitWindowsMs.meh
  for (const direction of ['down', 'up'] as const) {
    setSetting(SETTINGS_SCHEMA.maniaScrollDirection, direction)
    const hitLine = direction === 'down' ? DOWN_HIT_LINE : UP_HIT_LINE
    for (const age of [0, 50, 400]) {
      renderer.render(r, missProcessedMs + age)
      const list = readJudgements()
      assert.equal(list.length, 1)
      const j = list[0]!
      assert.equal(j.result, HitResult.Miss)
      assert.equal(j.text, 'MISS')
      assert.equal(j.ageMs, age, `${direction} 处理时刻应为 ${missProcessedMs}`)
      const scale = age >= 100 ? 1 : 1.6 + (1 - 1.6) * inQuad(age / 100)
      assert.ok(close(j.scale, scale), `${direction} scale@${age}=${j.scale}`)
      assert.ok(close(j.childScale, 1), 'Argon Miss 的文字不缩放')
      assert.ok(close(j.alpha, 1 - age / 800), `${direction} alpha@${age}`)
      const drift = 100 * inQuint(Math.min(age, 800) / 800)
      // 件的中心：Down 在判定线上方 180、Up 在下方 180；漂移 100·InQuint 与方向无关（notes-03 §2(b)，决定 3）。
      const anchor = direction === 'down' ? -180 : 180
      assert.ok(close(j.y, py(hitLine + anchor + drift)), `${direction} y@${age}=${j.y}`)
      assert.ok(close(j.rotationDeg, 40 * inQuint(Math.min(age, 800) / 800)), `${direction} rotation@${age}=${j.rotationDeg}`)
      assert.equal(j.rings.length, 0, 'Miss 没有环')
    }
  }
})

test('同一舞台连判两次：只剩后一条（官方 Clear(false) 再 Add）', async (t) => {
  const { onCleanup } = setupStubs(t)
  const { renderer, stage } = await createStagedRenderer()
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 32 }, () => 0.5)))
  const r = rulesetOf('64,192,1000,1,0,0:0:0:0:\n64,192,1200,1,0,0:0:0:0:')
  // 先判第一下、渲染：舞台上是第一条，它的件已经在层上（换条目的路径要经过这一步才会走到）。
  r.advance(1000)
  r.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  renderer.render(r, 1100)
  assert.equal(readJudgements()[0]!.ageMs, 100, '第一条在显示')
  assert.equal(visibleJudgementPieces(stage, 0), 1)
  // 再判第二下、渲染：旧的那件必须回池、不再可见，只剩后一条。
  r.advance(1200)
  r.applyInput({ column: 0, action: 'press', timeMs: 1200 })
  renderer.render(r, 1250)
  const list = readJudgements()
  assert.equal(list.length, 1)
  assert.equal(list[0]!.ageMs, 50, '只剩 1200 处理的那一条')
  assert.equal(visibleJudgementPieces(stage, 0), 1, 'Pixi 层里也只有一件可见：旧的已回池，不是只在读数里被藏起来')
})

test('双舞台：每个舞台各一条，互不清掉（12K 切成两个舞台，列 0 在舞台 0，列 6 在舞台 1）', async (t) => {
  const { onCleanup } = setupStubs(t)
  const { renderer, stage } = await createStagedRenderer()
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 64 }, () => 0.5)))
  const r = rulesetOf('21,192,1000,1,0,0:0:0:0:\n277,192,1100,1,0,0:0:0:0:', 12)
  assert.equal(r.stageSplit.stageCount, 2)
  r.advance(1000)
  r.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  r.advance(1100)
  r.applyInput({ column: 6, action: 'press', timeMs: 1100 })
  renderer.render(r, 1150)
  const list = readJudgements()
  assert.equal(list.length, 2)
  assert.equal(visibleJudgementPieces(stage, 0), 1, '舞台 0 的层里一件')
  assert.equal(visibleJudgementPieces(stage, 1), 1, '舞台 1 的层里一件')
  const byStage = [list.find((j) => j.stage === 0), list.find((j) => j.stage === 1)]
  assert.ok(byStage[0] && byStage[1], '两个舞台都有一条')
  assert.equal(byStage[0]!.ageMs, 150)
  assert.equal(byStage[1]!.ageMs, 50)
  assert.ok(byStage[0]!.x < byStage[1]!.x, '舞台 0 在左')
})

test('长条：头、尾各出字；身体与长条本身的判定（IgnoreHit）不清掉上一条', async (t) => {
  const { onCleanup } = setupStubs(t)
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 64 }, () => 0.5)))
  // 列 1 的长条：头 1100、尾 1500；列 0 的单键在 1000。
  const r = rulesetOf('64,192,1000,1,0,0:0:0:0:\n192,192,1100,128,0,1500:0:0:0:0:')
  r.advance(1000)
  r.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  r.advance(1100)
  r.applyInput({ column: 1, action: 'press', timeMs: 1100 })
  r.advance(1480)
  renderer.render(r, 1480)
  const head = readJudgements()
  assert.equal(head.length, 1)
  assert.equal(head[0]!.ageMs, 380, '头 1100 的判定还在显示')
  r.advance(1500)
  r.applyInput({ column: 1, action: 'release', timeMs: 1500 })
  renderer.render(r, 1510)
  const tail = readJudgements()
  assert.equal(tail.length, 1)
  assert.equal(tail[0]!.ageMs, 10, '尾 1500 的判定接着出字；之后的身体与长条本身 IgnoreHit 不出字、不清它')
  assert.equal(tail[0]!.text, 'PERFECT')
})

test('倒带：seek 到判定之前，读数里不再有这条（每帧从判定栈现取，不缓存）', async (t) => {
  const { onCleanup } = setupStubs(t)
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
  const r = rulesetOf(TAP_COL0_AT_1000)
  pressPerfectAt1000(r)
  renderer.render(r, 1100)
  assert.equal(readJudgements().length, 1)
  r.seekTo(900)
  renderer.render(r, 950)
  assert.equal(readJudgements().length, 0)
})

test('旧版皮肤：skin.ini 的 ScorePosition 300（×1.6 = 768 框架的 480）时，Down 的中心 y = 480、Up = 768 − 480 = 288（逻辑单位；画布 ×0.703125）', async (t) => {
  const { onCleanup } = setupStubs(t)
  await withManiaSkin(onCleanup, pngsOf(...BASE_NAMES), '[Mania]\nKeys: 4\nScorePosition: 300\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
  const r = rulesetOf(TAP_COL0_AT_1000)
  pressPerfectAt1000(r)
  // 旧版件在 0 ms 的 alpha 为 0（OutQuad(0)）：钩子只列 alpha > 0 的可见件，所以取 1 ms（段 4 修复轮 F2）。位置与 0 ms 无关（旧版 offsetY 恒为 0）。
  renderer.render(r, 1001)
  const down = readJudgements()[0]!
  assert.equal(down.family, 'legacy')
  assert.ok(close(down.y, py(480)), `Down y=${down.y}，应为 480×GS=${py(480)}`)
  assert.ok(close(down.x, CENTRE_X_4K))
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(r, 1001)
  const up = readJudgements()[0]!
  assert.ok(close(up.y, py(288)), `Up y=${up.y}，应为 288×GS=${py(288)}`)
})

test('旧版皮肤：ScorePosition 200（×1.6 = 320）时 Down 的中心 y = 320、Up = 768 − 320 = 448：换一个值，排除「固定 480」', async (t) => {
  const { onCleanup } = setupStubs(t)
  await withManiaSkin(onCleanup, pngsOf(...BASE_NAMES), '[Mania]\nKeys: 4\nScorePosition: 200\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
  const r = rulesetOf(TAP_COL0_AT_1000)
  pressPerfectAt1000(r)
  renderer.render(r, 1001) // 1 ms：旧版件 0 ms 时 alpha 为 0，不可见（见上一条）。
  assert.ok(close(readJudgements()[0]!.y, py(320)), `Down y 应为 320×GS=${py(320)}，实际 ${readJudgements()[0]!.y}`)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(r, 1001)
  assert.ok(close(readJudgements()[0]!.y, py(448)), `Up y 应为 448×GS=${py(448)}，实际 ${readJudgements()[0]!.y}`)
})

test('旧版 Hit 的动画：子件 scale 0.8→1→0.85→0.7→0.4、件 alpha 淡入淡出（notes-03 §2(e)）', async (t) => {
  const { onCleanup } = setupStubs(t)
  await withManiaSkin(onCleanup, pngsOf(...BASE_NAMES), '[Mania]\nKeys: 4\nScorePosition: 300\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
  const r = rulesetOf(TAP_COL0_AT_1000)
  pressPerfectAt1000(r)
  // 期望 (age → 子件 scale, 件 alpha)：10→0.85,0.75；40→0.85,1；80→0.7,1；200→0.625,0.75；220 之后隐藏。
  // 0 ms 的 alpha 为 0（OutQuad(0)），钩子只列 alpha > 0 的件，所以 0 ms 读数为空；取 1 ms 作为起点（0.8 + 0.2·(1/40)，alpha OutQuad(1/20)）。
  renderer.render(r, 1000)
  assert.deepEqual(readJudgements(), [], '0 ms 的 alpha 为 0：不可见，读数为空')
  const cases: Array<[number, number, number]> = [
    [1, 0.8 + 0.2 * (1 / 40), outQuad(1 / 20)],
    [10, 0.8 + 0.2 * (10 / 40), 0.5 * 1.5],
    [40, 0.85, 1],
    [60, 0.85 + (0.7 - 0.85) * (20 / 40), 1],
    [80, 0.7, 1],
    [200, 0.7 + (0.4 - 0.7) * inQuad(20 / 40), 1 - inQuad(20 / 40)],
  ]
  for (const [age, childScale, alpha] of cases) {
    renderer.render(r, 1000 + age)
    const j = readJudgements()[0]!
    assert.equal(j.artwork, 'text', '这个皮肤没有判定图：自绘文字')
    assert.ok(close(j.childScale, childScale), `childScale@${age}=${j.childScale}`)
    assert.ok(close(j.alpha, alpha), `alpha@${age}=${j.alpha}`)
    assert.ok(close(j.x, CENTRE_X_4K))
  }
  renderer.render(r, 1220)
  assert.deepEqual(readJudgements(), [], '220 ms 之后不再显示，读数为空')
})

test('旧版 Miss：子件 scale 1.2→1（100 ms Out），转角 = 随机角 × OutQuad(t/100)（LegacyManiaJudgementPiece.cs:82-86）', async (t) => {
  const { onCleanup } = setupStubs(t)
  await withManiaSkin(onCleanup, pngsOf(...BASE_NAMES), '[Mania]\nKeys: 4\nScorePosition: 300\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  // 转角区间 ±5.73 度：u = 0.75 → −5.73 + 11.46 × 0.75 = 2.865 度。
  renderer.setJudgementRandomSource(sequenceRandom([0.75]))
  const r = rulesetOf(TAP_COL0_AT_1000)
  r.advance(1400)
  const missProcessedMs = 1000 + r.hitWindowsMs.meh
  const angle = -5.73 + 11.46 * 0.75
  for (const age of [1, 50, 100]) {
    renderer.render(r, missProcessedMs + age)
    const j = readJudgements()[0]!
    assert.equal(j.result, HitResult.Miss)
    assert.equal(j.ageMs, age)
    assert.ok(close(j.childScale, 1.2 - 0.2 * outQuad(Math.min(age, 100) / 100)), `miss childScale@${age}=${j.childScale}`)
    assert.ok(close(j.rotationDeg, angle * outQuad(Math.min(age, 100) / 100), 1e-6), `miss rotation@${age}=${j.rotationDeg}`)
    assert.ok(close(j.scale, 1), '旧版件本身不缩放')
  }
})

test('导入皮肤：Hit300g 的自定义文件名生效，帧图按 50 ms 换帧（循环）', async (t) => {
  const { onCleanup } = setupStubs(t)
  await withManiaSkin(onCleanup, pngsOf(...BASE_NAMES, 'custom-perfect-0', 'custom-perfect-1'), '[Mania]\nKeys: 4\nHit300g: custom-perfect\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
  const r = rulesetOf(TAP_COL0_AT_1000)
  // 先催解码（第一次渲染导入皮肤的配置时发起），再等它到。
  r.advance(900)
  renderer.render(r, 900)
  await settleTextures()
  pressPerfectAt1000(r)
  const expectFrame: Array<[number, number]> = [
    [1, 0],
    [49, 0],
    [50, 1],
    [99, 1],
    [100, 0],
  ]
  for (const [age, frame] of expectFrame) {
    renderer.render(r, 1000 + age)
    const j = readJudgements()[0]!
    assert.equal(j.artwork, 'frames', '自定义名的两帧都解码了，应当走帧图')
    assert.equal(j.frame, frame, `frame@${age}`)
  }
})

test('导入皮肤缺这一档的图：仍是旧版件的位置与动画，只把贴图换成自绘文字（裁定 4，不回落到 Argon 件）', async (t) => {
  const { onCleanup } = setupStubs(t)
  await withManiaSkin(onCleanup, pngsOf(...BASE_NAMES), '[Mania]\nKeys: 4\nScorePosition: 300\n')
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
  const r = rulesetOf(TAP_COL0_AT_1000)
  pressPerfectAt1000(r)
  renderer.render(r, 1040)
  const j = readJudgements()[0]!
  assert.equal(j.family, 'legacy')
  assert.equal(j.artwork, 'text')
  assert.equal(j.text, 'PERFECT')
  assert.ok(close(j.childScale, 0.85), `旧版命中 40 ms 瞬时到 0.85：${j.childScale}`)
  assert.ok(close(j.y, py(480)))
  assert.equal(j.tint, 0xffffff, '没有令牌可读（单测里 getComputedStyle 给的是空串）：无彩色')
})

test('判定色：create() 从 --judgement-* 令牌读出，文字 tint 与令牌色一致（裁定 1）', async (t) => {
  const { onCleanup } = setupStubs(t, { '--judgement-great': 'hsl(255 75% 68%)', '--judgement-ok': 'hsl(150 55% 42%)' })
  await withCanvasDocument(CANVAS_READBACK, async () => {
    const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
    onCleanup(() => renderer.dispose())
    renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
    const r = rulesetOf(TAP_COL0_AT_1000)
    // 偏移在 Perfect 与 Great 之间的中点：是 Great，不是 Perfect。
    const offset = (r.hitWindowsMs.perfect + r.hitWindowsMs.great) / 2
    r.advance(1000 + offset)
    r.applyInput({ column: 0, action: 'press', timeMs: 1000 + offset })
    assert.equal(r.judgementAt(0)!.result.type, HitResult.Great)
    renderer.render(r, 1000 + offset)
    const j = readJudgements()[0]!
    assert.equal(j.tint, 0x8f70eb)
  })
})

test('判定色：令牌是生产构建压成的 #rrggbb 时，画布归一化后仍得到令牌色（段 4 修复轮 F2 的回归：旧解析器把它回落成白色）', async (t) => {
  const { onCleanup } = setupStubs(t, { '--judgement-great': '#8f70eb' })
  await withCanvasDocument(CANVAS_READBACK, async () => {
    const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
    onCleanup(() => renderer.dispose())
    renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
    const r = rulesetOf(TAP_COL0_AT_1000)
    const offset = (r.hitWindowsMs.perfect + r.hitWindowsMs.great) / 2
    r.advance(1000 + offset)
    r.applyInput({ column: 0, action: 'press', timeMs: 1000 + offset })
    assert.equal(r.judgementAt(0)!.result.type, HitResult.Great)
    renderer.render(r, 1000 + offset)
    assert.equal(readJudgements()[0]!.tint, 0x8f70eb)
  })
})

test('层级：判定层在音符与遮罩之上、FL 之下（票面「订正（20j 第一阶段审查）」）', async (t) => {
  setupStubs(t)
  const stage = new Container()
  const renderer = await ManiaPlayfieldRenderer.create(stage, CANVAS_W, CANVAS_H, { visibility: buildVisibilityConfig('mania', ['HD', 'FL']) })
  t.after(() => renderer.dispose())
  const labels = stage.children.map((c) => c.label)
  const notes = labels.indexOf('mania-notes')
  const cover = labels.indexOf('mania-cover-mask')
  const fl = labels.indexOf('flashlight')
  const judgement = labels.indexOf('mania-judgements-stage-0')
  assert.ok(notes >= 0 && cover >= 0 && fl >= 0 && judgement >= 0, `层都应当存在：${labels.join(',')}`)
  assert.ok(notes < cover, '遮罩盖在音符层之上')
  assert.ok(cover < judgement, '判定层在遮罩之上')
  assert.ok(judgement < fl, '判定层在 FL 之下')
  assert.equal(labels.indexOf('mania-judgements-stage-1') > judgement, true, '第二个舞台的判定层紧随其后')
})

test('失败演出：判定字的 alpha 与位置不受掉落影响（21e 约束：判定层不进 failPivots）', async (t) => {
  setupStubs(t)
  const reading = async (fail: boolean): Promise<ManiaJudgementReading> => {
    const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
    renderer.setJudgementRandomSource(sequenceRandom(Array.from({ length: 16 }, () => 0.5)))
    const r = rulesetOf(TAP_COL0_AT_1000)
    pressPerfectAt1000(r)
    if (fail) {
      renderer.setFailDrop({ failStartTrackMs: 1100, terminal: false })
      const hook = (globalThis as unknown as { window: { __owFailObjects?: () => { failStartTrackMs: number | null } } }).window.__owFailObjects
      assert.equal(hook?.().failStartTrackMs, 1100, '失败演出确实开始了（__owFailObjects 读到 failStartTrackMs）')
    }
    renderer.render(r, 1200)
    const j = readJudgements()[0]!
    renderer.dispose()
    return j
  }
  const calm = await reading(false)
  const failing = await reading(true)
  assert.equal(failing.alpha, calm.alpha)
  assert.equal(failing.x, calm.x)
  assert.equal(failing.y, calm.y)
  assert.equal(failing.scale, calm.scale)
  assert.equal(failing.rotationRad, calm.rotationRad)
})

test('dispose：读数钩子成对删掉', async (t) => {
  setupStubs(t)
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  const w = (globalThis as unknown as { window?: { __owManiaJudgements?: unknown } }).window
  assert.equal(typeof w?.__owManiaJudgements, 'function', '构造时挂上')
  renderer.dispose()
  assert.equal(w?.__owManiaJudgements, undefined, 'dispose 之后删掉')
})

test('字重（20h F1，订正 1）：mania 判定字的 create() 加载 400 字重（Regular），不加载 700', async (t) => {
  const { onCleanup, fontLoads } = setupStubs(t)
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  onCleanup(() => renderer.dispose())
  assert.ok(
    fontLoads.some((f) => f.startsWith('400 20px ')),
    `应当加载 400 字重的判定字体，实际加载：${JSON.stringify(fontLoads)}`,
  )
  assert.ok(
    !fontLoads.some((f) => f.startsWith('700 20px ')),
    `mania 判定字不加载 700（那是 osu、taiko 的字重），实际加载：${JSON.stringify(fontLoads)}`,
  )
})

// ---- 皮肤文件（与 skinColumns 的 fixture 同形）----

/** 渲染器与它挂着的舞台容器：要数 Pixi 层里的件时用它（判定层挂在这个容器下）。 */
async function createStagedRenderer(): Promise<{ renderer: ManiaPlayfieldRenderer; stage: Container }> {
  const stage = new Container()
  const renderer = await ManiaPlayfieldRenderer.create(stage, CANVAS_W, CANVAS_H)
  return { renderer, stage }
}

/** 舞台 s 的判定层里可见的件数：读 Pixi 的真实子节点，不经读数钩子（钩子只列每舞台当前持有的那一条）。层找不到就失败。 */
function visibleJudgementPieces(stage: Container, s: number): number {
  const layer = stage.children.find((c) => c.label === `mania-judgements-stage-${s}`)
  assert.ok(layer, `舞台容器下应有判定层 mania-judgements-stage-${s}`)
  return layer.children.filter((c) => c.visible).length
}

const PNG = fakePng()
const BASE_NAMES = ['mania-note1', 'mania-note2', 'mania-noteS', 'mania-key1', 'mania-key2', 'mania-keyS']

function pngsOf(...names: string[]): Record<string, Uint8Array> {
  return Object.fromEntries(names.map((n) => [`${n}.png`, PNG]))
}
