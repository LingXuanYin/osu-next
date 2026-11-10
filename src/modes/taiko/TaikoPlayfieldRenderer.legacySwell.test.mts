// 39j：导入皮肤的旧版摇铃（`LegacySwell`）接进渲染器。Node 里跑真实的渲染器，读钩子里的真实 Pixi 状态（`taikoSwell.legacy`：各件节点的位置、尺寸、透明度），不读像素；像素由 `tests/39j-taiko-legacy-playfield.spec.ts` 覆盖。
//
// 官方（`LegacySwell.cs`，`TaikoLegacySkinTransformer.cs:140-142`，`pinned-b11b274d`）：
//   - 门是 `spinner-circle`（逻辑名 `taiko-swell-circle`）；满足时整个摇铃换成 `LegacySwell`（没有扩张环、目标环、中心圆），缺图的零件在内置里没有对应零件，不画；
//   - `spinner-warning` 在摇铃中心，`StartTime` 起 200 ms 线性移到 (250, 100)、`Out` 放大到 3、线性淡出；主体容器中心在 (250, 100)，`StartTime` 起 200 ms 线性淡入；
//   - 靶环 `spinner-approachcircle`：`Size`（不是 `Scale`）在 `swell.Duration` 里线性缩到 0.08，`Scale = 1.86 × 0.8`，Alpha 0.8；圆盘 `Scale = 0.8`；
//   - 剩余次数 = 所需 − 已打，用皮肤的分数字体（`ScorePrefix`、`ScoreOverlap`），位置 (0, 130)，缩放目标 `1.6 − 0.6 × 剩余 / 所需`；
//   - 完成图 `spinner-osu`（Y = −40、Alpha 0）只在命中时播：判定时刻起 Alpha 1、240 ms `Out` 上移 144、缩放 0.4 → 1，360 ms 后 300 ms 淡出；
//   - 整个摇铃存活到：命中 = 判定时刻 + 660，未命中 = 结束 + 300（`DrawableSwell.cs:168-174`）。
// **预期值纪律**：全是官方源码字面值手算，不 import 渲染器里的常量；单位 u = barHeight / 200。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { TaikoLegacySwellReading } from '../shared/visibilityHook.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { createRenderer, installBrowserStubs, officialBarHeight, pngOfSize, readingOf, rulesetOf, swellState, withImportedSkin, type TaikoHook } from './taikoRendererTestKit.mts'
import type { TaikoSwellState } from './TaikoRuleset.ts'
import type { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

const W = 1280
const H = 720
const S = 20_000
const DURATION = 2000
const SPEED = 0.1

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol

/** 数字图集：`score-0.png` … `score-9.png`，每张 24 × 30（显示尺寸 24 × 30，无 `@2x`）。 */
function scoreFont(prefix = 'score'): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  for (let d = 0; d <= 9; d++) files[`${prefix}-${d}.png`] = pngOfSize(24, 30)
  return files
}

const SPINNER_FILES = {
  'spinner-circle.png': pngOfSize(160, 160),
  'spinner-warning.png': pngOfSize(120, 60),
  'spinner-approachcircle.png': pngOfSize(200, 200),
  'spinner-osu.png': pngOfSize(150, 100),
}

interface Setup {
  readonly renderer: TaikoPlayfieldRenderer
  readonly readHook: () => TaikoHook
}

async function setup(t: TestContext, files: Record<string, Uint8Array>, iniText?: string): Promise<Setup> {
  const { readHook, onCleanup } = installBrowserStubs(t)
  if (iniText !== undefined) {
    const layer = new LegacySkinLayer({ files: new Map(Object.entries(files)), ini: parseSkinIni(iniText, { onWarning: () => {} }), comboColours: null })
    await applyImportedSkin(new Uint8Array(0), layer, '39j-swell-ini')
    onCleanup(() => clearImportedSkin())
  } else if (Object.keys(files).length > 0) await withImportedSkin(onCleanup, files, '39j-swell')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  return { renderer, readHook }
}

function swell(overrides: Partial<TaikoSwellState> = {}): TaikoSwellState {
  return { ...swellState(S, S + DURATION, 0, SPEED), ...overrides }
}

/** 钩子里摇铃的旧版读数；摇铃不在场返回 null，内置摇铃没有这一项。 */
function legacyOf(readHook: () => TaikoHook): TaikoLegacySwellReading | null {
  return readingOf(readHook(), S)?.taikoSwell?.legacy ?? null
}

function mustLegacy(readHook: () => TaikoHook): TaikoLegacySwellReading {
  const l = legacyOf(readHook)
  assert.ok(l, '旧版摇铃应当在场')
  return l
}

test('39j 摇铃门：只有 spinner-osu、没有 spinner-circle ⇒ 官方走的不是 LegacySwell，画内置 Argon 摇铃（没有旧版读数）', async (t) => {
  const { renderer, readHook } = await setup(t, { 'spinner-osu.png': pngOfSize(250, 250) })
  renderer.render(rulesetOf([swell()]), S + 100)
  const reading = readingOf(readHook(), S)!.taikoSwell!
  assert.equal(reading.legacy, undefined)
  assert.ok(reading.ringRadius > 0, '内置摇铃的中心圆还在')
})

test('39j 旧版摇铃：门满足 ⇒ 没有内置的扩张环 / 目标环 / 中心圆（容器里只有旧版那一棵）', async (t) => {
  const { renderer } = await setup(t, SPINNER_FILES)
  renderer.render(rulesetOf([swell()]), S + 100)
  const visual = (renderer as unknown as { swellAssigned: Map<number, { container: { children: unknown[] } }> }).swellAssigned.get(0)!
  assert.equal(visual.container.children.length, 1)
})

test('39j 旧版摇铃 warning：StartTime 前在摇铃中心原样；起 200 ms 线性移到 (250, 100)、Out 放大到 3、线性淡出；主体容器中心 (250, 100)、线性淡入', async (t) => {
  const { renderer, readHook } = await setup(t, SPINNER_FILES)
  const at = (time: number): TaikoLegacySwellReading => {
    renderer.render(rulesetOf([swell()]), time)
    return mustLegacy(readHook)
  }
  const before = at(S - 300)
  assert.deepEqual({ x: before.warning!.x, y: before.warning!.y, w: before.warning!.width, h: before.warning!.height, a: before.warning!.alpha }, { x: 0, y: 0, w: 120, h: 60, a: 1 })
  assert.equal(before.bodyAlpha, 0)
  assert.deepEqual({ ...before.offset }, { x: 250, y: 100 })
  const mid = at(S + 100)
  // p = 0.5：位置 (125, 50)；Out(0.5) = 0.75 ⇒ 缩放 2.5；alpha 0.5；主体淡入一半。
  assert.ok(near(mid.warning!.x, 125) && near(mid.warning!.y, 50), JSON.stringify(mid.warning))
  assert.ok(near(mid.warning!.width, 120 * 2.5) && near(mid.warning!.height, 60 * 2.5))
  assert.ok(near(mid.warning!.alpha, 0.5) && near(mid.bodyAlpha, 0.5))
  const end = at(S + 200)
  assert.ok(near(end.warning!.x, 250) && near(end.warning!.y, 100) && near(end.warning!.width, 360) && near(end.warning!.alpha, 0) && near(end.bodyAlpha, 1))
})

test('39j 旧版摇铃 圆盘与靶环：圆盘 = 贴图显示尺寸 × 0.8；靶环的 Size 线性缩到 0.08（不是 Scale），显示 = Size × 1.488，Alpha 0.8', async (t) => {
  const { renderer, readHook } = await setup(t, SPINNER_FILES)
  const at = (time: number): TaikoLegacySwellReading => {
    renderer.render(rulesetOf([swell()]), time)
    return mustLegacy(readHook)
  }
  const start = at(S)
  assert.ok(near(start.circle.width, 160 * 0.8) && near(start.circle.height, 160 * 0.8) && near(start.circle.rotationDeg, 0))
  assert.ok(near(start.approach!.width, 200 * 1.488) && near(start.approach!.alpha, 0.8), JSON.stringify(start.approach))
  const half = at(S + 1000)
  // Size = 200 + (0.08 − 200) × 0.5 = 100.04
  assert.ok(near(half.approach!.width, 100.04 * 1.488, 1e-5) && near(half.approach!.height, 100.04 * 1.488, 1e-5), JSON.stringify(half.approach))
  const end = at(S + DURATION)
  assert.ok(near(end.approach!.width, 0.08 * 1.488, 1e-6))
})

test('39j 旧版摇铃 剩余次数：字形取自皮肤的分数字体，位置 (0, 130)，居中，缩放目标 1.6 − 0.6 × 剩余 / 所需；摇铃出现时 = 所需次数', async (t) => {
  const { renderer, readHook } = await setup(t, { ...SPINNER_FILES, ...scoreFont() })
  renderer.render(rulesetOf([swell()]), S + 100)
  const fresh = mustLegacy(readHook)
  assert.ok(fresh.digits, '皮肤有分数字体：画数字')
  assert.equal(fresh.digits.text, '10')
  assert.ok(near(fresh.digits.x, 0) && near(fresh.digits.y, 130))
  assert.ok(near(fresh.digits.scale, 1), '剩余 = 所需：缩放目标 1.0')
  // 两个字形各 24 宽、字距 0：整行 48，居中 ⇒ 左缘 −24 与 0。
  assert.deepEqual(
    fresh.digits.glyphs.map((g) => ({ n: g.textureName, x: g.x, w: g.width })),
    [
      { n: 'score-1', x: -24, w: 24 },
      { n: 'score-0', x: 0, w: 24 },
    ],
  )
})

test('39j 旧版摇铃 剩余次数：中途出现（seek 到已打 3 次）直接到目标：文字 7，缩放 1.6 − 0.6 × 7 / 10 = 1.18', async (t) => {
  const { renderer, readHook } = await setup(t, { ...SPINNER_FILES, ...scoreFont() })
  renderer.render(rulesetOf([swell({ hitsSoFar: 3 })]), S + 300)
  const seeked = mustLegacy(readHook)
  assert.equal(seeked.digits!.text, '7')
  assert.ok(near(seeked.digits!.scale, 1.18, 1e-9), `缩放 ${seeked.digits!.scale}`)
})

test('39j 旧版摇铃 剩余次数：每次命中后文字递减，缩放按 DampContinuously(…, 17.5) 逼近目标；圆盘旋转与缩放按官方阻尼推进', async (t) => {
  const { renderer, readHook } = await setup(t, { ...SPINNER_FILES, ...scoreFont() })
  renderer.render(rulesetOf([swell()]), S + 300)
  renderer.render(rulesetOf([swell({ hitsSoFar: 1 })]), S + 316) // 一次命中，Δt = 16
  const l = mustLegacy(readHook)
  assert.equal(l.digits!.text, '9')
  const textScale = 1 + (1.06 - 1) * (1 - Math.pow(0.5, 16 / 17.5))
  assert.ok(near(l.digits!.scale, textScale, 1e-9), `文字缩放 ${l.digits!.scale}，应为 ${textScale}`)
  const circle = (160 * (0.8 + 0.02 * Math.pow(0.5, 16 / 120)))
  assert.ok(near(l.circle.width, circle, 1e-6), `圆盘宽 ${l.circle.width}，应为 ${circle}`)
  const rotation = 180 * (1 - Math.pow(0.5, 16 / 130))
  assert.ok(near(l.circle.rotationDeg, rotation, 1e-6), `圆盘旋转 ${l.circle.rotationDeg}，应为 ${rotation}`)
})

test('39j 旧版摇铃 字体设置：ScorePrefix / ScoreOverlap 取自 skin.ini；字距 = −Overlap', async (t) => {
  const { renderer, readHook } = await setup(t, { ...SPINNER_FILES, ...scoreFont('num') }, '[General]\nVersion: 2.5\n\n[Fonts]\nScorePrefix: num\nScoreOverlap: 4\n')
  renderer.render(rulesetOf([swell()]), S + 100)
  const l = mustLegacy(readHook)
  assert.equal(l.digits!.text, '10')
  // 第二个字形左缘 = 24 − 4 = 20，整行 44，居中 ⇒ −22 与 −2。
  assert.deepEqual(
    l.digits!.glyphs.map((g) => ({ n: g.textureName, x: g.x })),
    [
      { n: 'num-1', x: -22 },
      { n: 'num-0', x: -2 },
    ],
  )
})

test('39j 旧版摇铃 缺分数字体（连 -0 都没有）：不画数字，其余照常（已知偏离：官方此时由 classic 层的 score-N 画出）', async (t) => {
  const { renderer, readHook } = await setup(t, SPINNER_FILES)
  renderer.render(rulesetOf([swell()]), S + 100)
  const l = mustLegacy(readHook)
  assert.equal(l.digits, null)
  assert.ok(l.circle.width > 0)
})

test('39j 旧版摇铃 缺零件：门满足而 spinner-warning / spinner-approachcircle / spinner-osu 缺图 ⇒ 这几件内置里没有对应零件，不画', async (t) => {
  const { renderer, readHook } = await setup(t, { 'spinner-circle.png': pngOfSize(160, 160) })
  renderer.render(rulesetOf([swell()]), S + 100)
  const l = mustLegacy(readHook)
  assert.equal(l.warning, null)
  assert.equal(l.approach, null)
  assert.equal(l.clear, null)
  assert.ok(near(l.circle.width, 128))
})

test('39j 旧版摇铃 完成图：命中时从偏移容器内 Y = −40、Alpha 0 起，判定时刻瞬间显示，240 ms Out 上移到 −184、缩放 0.4 → 1，360 ms 后 300 ms 淡出', async (t) => {
  const { renderer, readHook } = await setup(t, SPINNER_FILES)
  const J = S + 800
  const hit = (): TaikoSwellState => swell({ hitsSoFar: 10, judged: true, result: HitResult.LargeBonus, pressLog: [{ timeMs: J, deliveredAtMs: J, isCentre: true }] })
  const at = (time: number): TaikoLegacySwellReading => {
    renderer.render(rulesetOf([time < J ? swell() : hit()]), time)
    return mustLegacy(readHook)
  }
  const before = at(J - 16)
  assert.ok(near(before.clear!.alpha, 0) && near(before.clear!.y, -40))
  const start = at(J)
  assert.ok(near(start.clear!.alpha, 1) && near(start.clear!.y, -40) && near(start.clear!.width, 150 * 0.4), JSON.stringify(start.clear))
  const mid = at(J + 120)
  // p = 0.5，Out(0.5) = 0.75：Y = −40 − 144 × 0.75 = −148；缩放 0.4 + 0.6 × 0.75 = 0.85。
  assert.ok(near(mid.clear!.y, -148) && near(mid.clear!.width, 150 * 0.85) && near(mid.clear!.height, 100 * 0.85) && near(mid.clear!.alpha, 1), JSON.stringify(mid.clear))
  const done = at(J + 240)
  assert.ok(near(done.clear!.y, -184) && near(done.clear!.width, 150) && near(done.clear!.alpha, 1))
  assert.ok(near(at(J + 510).clear!.alpha, 0.5), '360 + 150 ms：淡出一半')
  assert.ok(near(at(J + 660).clear!.alpha, 0))
})

test('39j 旧版摇铃 完成图：没命中（失败）时不播', async (t) => {
  const { renderer, readHook } = await setup(t, SPINNER_FILES)
  const failed = swell({ judged: true, result: HitResult.Miss })
  renderer.render(rulesetOf([failed]), S + DURATION + 100)
  assert.ok(near(mustLegacy(readHook).clear!.alpha, 0))
})

test('39j 旧版摇铃 主体淡出：判定时刻起 300 ms OutQuad，起点是那一刻的透明度', async (t) => {
  const { renderer, readHook } = await setup(t, SPINNER_FILES)
  const J = S + 1000
  const hit = swell({ hitsSoFar: 10, judged: true, result: HitResult.LargeBonus, pressLog: [{ timeMs: J, deliveredAtMs: J, isCentre: true }] })
  renderer.render(rulesetOf([swell()]), J - 16)
  renderer.render(rulesetOf([hit]), J + 150)
  // p = 0.5 ⇒ OutQuad = 0.75 ⇒ alpha = 1 − 0.75。
  assert.ok(near(mustLegacy(readHook).bodyAlpha, 0.25), `主体透明度 ${mustLegacy(readHook).bodyAlpha}`)
})

test('39j 旧版摇铃 完成音开关：渲染器每帧告诉 ruleset 皮肤走不走旧版摇铃（门满足才响 spinner-osu）', async (t) => {
  const legacy = await setup(t, SPINNER_FILES)
  const ruleset = rulesetOf([swell()])
  legacy.renderer.render(ruleset, S + 100)
  assert.equal(ruleset.legacySwellClearSound, true)
})

test('39j 旧版摇铃 完成音开关：内置摇铃（门不满足）为 false', async (t) => {
  const builtin = await setup(t, {})
  const ruleset = rulesetOf([swell()])
  builtin.renderer.render(ruleset, S + 100)
  assert.equal(ruleset.legacySwellClearSound, false)
})

test('39j 旧版摇铃 存活：命中后到判定时刻 + 660，与结束 + 300 取大；内置摇铃仍是结束 + 300', async (t) => {
  const { renderer, readHook } = await setup(t, SPINNER_FILES)
  const J = S + DURATION - 100 // 判定在结束前 100 ms：J + 660 = S + 2560 > 结束 + 300 = S + 2300
  const hit = swell({ hitsSoFar: 10, judged: true, result: HitResult.LargeBonus, pressLog: [{ timeMs: J, deliveredAtMs: J, isCentre: true }] })
  renderer.render(rulesetOf([hit]), S + 2500)
  assert.ok(legacyOf(readHook), 'S + 2500 仍在场（完成图的 660 ms 还没放完）')
  renderer.render(rulesetOf([hit]), S + 2561)
  assert.equal(legacyOf(readHook), null, '判定时刻 + 660 之后撤掉')
  const miss = swell({ judged: true, result: HitResult.Miss })
  renderer.render(rulesetOf([miss]), S + 2299)
  assert.ok(legacyOf(readHook), '未命中：结束 + 300 之前仍在')
  renderer.render(rulesetOf([miss]), S + 2301)
  assert.equal(legacyOf(readHook), null)
})
