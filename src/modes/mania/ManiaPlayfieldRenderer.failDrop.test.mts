// 21e 1b-B2：mania 的失败掉落与小节线掉落、不淡出——真实的 `ManiaPlayfieldRenderer`，在 Node 里渲染（不读像素；断言读 Pixi 对象的真实状态与 `__owFailObjects`）。
//
// 桩同 `maniaRendererTestKit.mts`（三处全局）。随机源经状态簿的 `random` 注入定值（同 `TaikoPlayfieldRenderer.failDrop.test.mts`）。期望值全部手算写死，不调被测函数。
//
// 官方（`pinned-b11b274d`，`FailAnimationContainer.cs`）：
//   - 套用哪些：先递归 `NestedPlayfields`，再各自 `HitObjectContainer.AliveEntries`（`:196-201`）：音符与长条在列的 HOC 里，小节线在 stage 的 HOC 里（`ManiaPlayfield.cs:89`、`:97`、`Stage.cs:211`）；
//   - 枢轴：向下滚动时 `BottomCentre`（`DrawableManiaHitObject.cs:68-70`），小节线同一个基类（`DrawableBarLine.cs:16`）；长条是头那一端的底边中点；枢轴在套用那一帧冻结（`:209`）；
//   - 下移 400 个官方单位（`:227`）＝ 400 × gameScale 个画布像素（`gameScale = min(W/1024, H/768)`，与 `DrawSizePreservingFillContainer` 的 Minimum 同式，`pinned-framework-2026.629.0`）；
//   - 不淡出：`FadeOut` 只作用在顶层 `ManiaPlayfield.HitObjectContainer` 上（`:133`），那个容器是空的（`Playfield.cs:258-260` 补进子元素）。
//
// 手算的几何（1024×768 画布，gameScale 1，无偏移；没导入皮肤 = 内置外观 Argon，20j）：
//   舞台 4 列、列宽 60、左右各留 1，舞台宽 248，左缘 388，列中心 x = 419 + 62c，stage 中心 x = 512；判定线 y = 628（768 − 30 − 110），滚动长度 598；
//   屏上位置差 = (物件时刻 − 游戏时间) / 1500（一个倍率 1 的段），Down 的时刻位置（音符底边）纵坐标 = 628 − 598 × 位置差。
//   时间跨度由设置换算（默认速度 8、判定线位置 110 时是 11485 / 8 × 倍速 × 658 / 643.2）；这组测试量的是掉落的几何、不是滚动速度，
//   所以桩 ruleset 给一个倍速让跨度恰为 1500，下面手算的数不用动（`GAMEPLAY_RATE_FOR_1500`）。
//   音符：宽 60、高 42，锚在时刻所在的那条边上（Down 是底边，Up 是顶边，官方 Anchor / Origin），枢轴就是精灵位置；长条的头：宽 60、高 42，同样锚在时刻边；
//   小节线（官方默认小节线）：宽 248、高 1.2（小节线；大节线 1.7），锚在中心，线心在时刻位置上方 0.5（Down）。
//
// 场景（失败开始 F = 1000）：音符 1 @1500（列 0，未判定）、长条 2 @1600–2100（列 1，未判定）、小节线 @2000（谱面 4/4、500 ms 一拍）。
//   这一刻的画布枢轴（底边中点）：音符 (419, 628 − 598/3 = 428.667)，长条 (481, 628 − 598 × 0.4 = 388.8)，小节线 (512, 628 − 598 × 2/3 − 0.5 + 0.6 = 229.433)。
//   随机源按 `presentFailKeys` 的顺序（note:1、hold:2、barLine:1:0）给 0.75、0.25、0.875，θ = 45°、−45°、67.5°。
//   三帧：游戏时间 1625（p = 0.25）、2250（p = 0.5）、3000（p = 0.8；此时三个都已超出滚动剔除的范围，用来验豁免）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Container, Sprite } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { FailDropContainerReading, FailDropObjectReading, FailDropSnapshot } from '../shared/failDropHook.ts'
import type { ManiaPlayfieldRenderer } from './ManiaPlayfieldRenderer.ts'
import type { ManiaRuleset } from './ManiaRuleset.ts'
import { createManiaRenderer, installManiaStubs, settleTextures } from './maniaRendererTestKit.mts'
import { HitResult } from '../../scoring/hitResult.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'

/** 让时间跨度恰为 1500 ms 的倍速：11485 / 8 × r × (768 − 110) / (768 − 124.8) = 1500。 */
const GAMEPLAY_RATE_FOR_1500 = (1500 * 643.2 * 8) / (11485 * 658)

const W = 1024
const H = 768
const F = 1000
const TOL = 1e-6

/** 手算的枢轴（画布，失败那一刻）：音符底边中点、长条头帽底边中点、小节线底边中点。 */
const NOTE_PIVOT = { x: 419, y: 628 - 598 / 3 }
const HOLD_PIVOT = { x: 481, y: 628 - 598 * 0.4 }
const LINE_PIVOT = { x: 512, y: 628 - (598 * 2) / 3 - 0.5 + 0.6 }
/** 长条的头件位置与尾件位置（画布，都锚在时刻所在的底边）在 1000 ms 时：头 @1600 位置差 0.4，尾 @2100 位置差 1100 / 1500。 */
const HOLD_HEAD_Y = 628 - 598 * 0.4
const HOLD_TAIL_Y = 628 - (598 * 1100) / 1500
/** θ = −90 + 180r，按 hit 的顺序 note:1、hold:2、barLine:1:0 取 r = 0.75、0.25、0.875。 */
const THETA = { note: 45, hold: -45, line: 67.5 }
/** 精灵的未缩放宽、高（画布像素）：音符宽 60（列宽）、高 42；小节线宽 248（舞台宽）、高 1.2（小节线）。 */
const NOTE_W = 60
const NOTE_H = 42
const LINE_W = 248
const LINE_H = 1.2

/** 三帧：游戏时间、进度（(t − 1000) / 2500）、下移（400 × p 像素）、缩放 1 − 0.5p。 */
const FRAMES = [
  { now: 1625, p: 0.25, dy: 100, f: 0.875 },
  { now: 2250, p: 0.5, dy: 200, f: 0.75 },
  { now: 3000, p: 0.8, dy: 320, f: 0.6 },
] as const

/** 不失败时（同一游戏时间）的枢轴画布位置（手算：底边 628 − 598 × 位置差；小节线再 −0.5 + 0.6）。长条的头件底边就是枢轴：
 *  这条长条的头没被命中（桩里 `headResult` 为 null），所以过了头的时刻也不钉在判定线，照头的时刻继续滚（48h，官方 `DrawableHoldNote.cs:263`）。 */
const NATURAL_PIVOT: Record<number, { note: [number, number]; hold: [number, number]; line: [number, number] }> = {
  1000: { note: [419, 628 - 598 / 3], hold: [481, 628 - 598 * 0.4], line: [512, 628 - (598 * 2) / 3 - 0.5 + 0.6] },
  // 1625：音符位置差 −125 / 1500；长条头 −25 / 1500；小节线 375 / 1500。
  1625: { note: [419, 628 + (598 * 125) / 1500], hold: [481, 628 + (598 * 25) / 1500], line: [512, 628 - (598 * 375) / 1500 - 0.5 + 0.6] },
  // 2250：音符 −750 / 1500；长条头 −650 / 1500；小节线 −250 / 1500。
  2250: { note: [419, 628 + (598 * 750) / 1500], hold: [481, 628 + (598 * 650) / 1500], line: [512, 628 + (598 * 250) / 1500 - 0.5 + 0.6] },
  // 3000：音符 −1；长条头 −1400 / 1500；小节线 −1000 / 1500。
  3000: { note: [419, 628 + 598], hold: [481, 628 + (598 * 1400) / 1500], line: [512, 628 + (598 * 1000) / 1500 - 0.5 + 0.6] },
}

function maniaBeatmap(): ReturnType<typeof parseBeatmap> {
  // 4/4、500 ms 一拍：小节线在 0、2000、4000 ms。两个物件只为让谱面覆盖到 4000 ms。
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
64,192,1500,1,0,0:0:0:0:
64,192,4500,1,0,0:0:0:0:
`
  return parseBeatmap(text, { onWarning: () => {} })
}

/** 一局的谱面状态：只给渲染器每帧读的字段。音符与长条是测试自己写的状态（每个测试新建一份，judged 等会被改）。 */
function rulesetOf(beatmap: ReturnType<typeof parseBeatmap>): { ruleset: ManiaRuleset; tap: { judged: boolean; result: HitResult | null; resultTimeMs: number | null }; hold: Record<string, unknown> } {
  const tap = { kind: 'tap', column: 0, time: 1500, index: 1, judged: false, result: null as HitResult | null, resultTimeMs: null as number | null, samples: [] as const }
  const hold = {
    kind: 'hold',
    column: 1,
    headTime: 1600,
    tailTime: 2100,
    index: 2,
    headJudged: false,
    headResult: null,
    tailJudged: false,
    tailResult: null,
    bodyJudged: false,
    bodyBroken: false,
    isHolding: false,
    droppedHoldAtMs: null,
    resultTimeMs: null,
    headMissedAtMs: null,
    bodyBrokenAtMs: null,
    tailMissedAtMs: null,
    samples: [] as const,
  }
  const ruleset = {
    stageSplit: { perStageColumns: 4, stageCount: 1, effectiveTotalColumns: 4 },
    beatmap,
    columnObjects: [tap, hold],
    currentCombo: 0,
    isComplete: () => false,
    getGameplayRate: () => GAMEPLAY_RATE_FOR_1500,
  } as unknown as ManiaRuleset
  return { ruleset, tap, hold }
}

/** 测试专用：渲染器的私有分配表与状态簿（回池之后的物件查不到，要在释放之前取）。 */
interface Internals {
  readonly assignedTaps: Map<number, { readonly sprite: Sprite }>
  readonly assignedHolds: Map<number, { readonly container: Container; readonly head: Sprite; readonly body: Sprite; readonly tail: Sprite }>
  readonly assignedBarLines: Map<number, { readonly sprite: Sprite }>
  readonly tapPool: readonly { readonly sprite: Sprite }[]
  readonly failPivots: Map<string, unknown>
  readonly failBook: { random: () => number }
}

function internalsOf(renderer: ManiaPlayfieldRenderer): Internals {
  return renderer as unknown as Internals
}

interface Rig {
  readonly renderer: ManiaPlayfieldRenderer
  readonly ruleset: ManiaRuleset
  readonly tap: { judged: boolean; result: HitResult | null; resultTimeMs: number | null }
  readonly hook: () => FailDropSnapshot
}

async function rig(t: TestContext, randoms: readonly number[] = [0.75, 0.25, 0.875, 0.5], canvas: readonly [number, number] = [W, H]): Promise<Rig> {
  installManiaStubs(t)
  const renderer = await createManiaRenderer(canvas[0], canvas[1])
  await settleTextures()
  t.after(() => renderer.dispose())
  let next = 0
  internalsOf(renderer).failBook.random = () => {
    const v = randoms[next++]
    if (v === undefined) throw new Error('随机源用完了')
    return v
  }
  const { ruleset, tap } = rulesetOf(maniaBeatmap())
  const hook = (): FailDropSnapshot => {
    const fn = (globalThis as unknown as { window: { __owFailObjects?: () => FailDropSnapshot } }).window.__owFailObjects
    assert.ok(fn, '渲染器应当已经把 __owFailObjects 装到 window 上')
    return fn()
  }
  return { renderer, ruleset, tap, hook }
}

function close(actual: number, expected: number, label: string, tol = TOL): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`)
}

function closePoint(actual: { readonly x: number; readonly y: number } | null, expected: { readonly x: number; readonly y: number }, label: string): void {
  assert.ok(actual, `${label}：应有枢轴读数`)
  close(actual.x, expected.x, `${label} x`)
  close(actual.y, expected.y, `${label} y`)
}

function objectOf(snap: FailDropSnapshot, key: string): FailDropObjectReading {
  const o = snap.objects.find((x) => x.key === key)
  assert.ok(o, `应有记录 ${key}（现有 ${snap.objects.map((x) => x.key).join(',')}）`)
  return o
}

function containerOf(snap: FailDropSnapshot, key: string): FailDropContainerReading {
  const c = objectOf(snap, key).containers[0]
  assert.ok(c, `${key} 应是活的（有容器读数）`)
  return c
}

/** 一个物件这一帧的真实读数与手算的期望：位置（精灵的位置是它的底边中点，即冻结枢轴加下移）、旋转（度）、缩放。 */
function expectDrop(c: FailDropContainerReading, label: string, want: { x: number; y: number; rotDeg: number; scaleX: number; scaleY: number }): void {
  close(c.x, want.x, `${label} x`)
  close(c.y, want.y, `${label} y`)
  close(c.rotationDeg, want.rotDeg, `${label} 旋转（度）`, 1e-6)
  close(c.scaleX, want.scaleX, `${label} scaleX`, 1e-9)
  close(c.scaleY, want.scaleY, `${label} scaleY`, 1e-9)
}

/** 画布上这个精灵的中心：Pixi 的变换 `position + R·S·(中心 − pivot)`，pivot 是读回来的局部枢轴；中心在局部 (0, `localCentreY`)——音符精灵锚在时刻所在的那条边上（锚点 y = 1），所以视觉中心在局部 (0, −纹理高 / 2)。 */
function drawnCentreOf(c: FailDropContainerReading, localCentreY: number): { x: number; y: number } {
  const rad = (c.rotationDeg * Math.PI) / 180
  const lx = c.scaleX * (0 - c.pivotX)
  const ly = c.scaleY * (localCentreY - c.pivotY)
  return { x: c.x + Math.cos(rad) * lx - Math.sin(rad) * ly, y: c.y + Math.sin(rad) * lx + Math.cos(rad) * ly }
}

/** 开一局：先在不失败时渲染一帧（分配视觉），再在 F 处开始失败，然后渲染 F 那一帧（p = 0）。 */
function startFail(r: Rig): void {
  r.renderer.render(r.ruleset, F)
  r.renderer.setFailDrop({ failStartTrackMs: F, terminal: false })
  r.renderer.render(r.ruleset, F)
}

test('记录：失败那一刻在场的音符、长条、小节线各记一条，θ 与起点照手算（dropStart 为 1000）', async (t) => {
  const r = await rig(t)
  startFail(r)
  const snap = r.hook()
  assert.equal(snap.mode, 'mania')
  assert.equal(snap.failStartTrackMs, F)
  assert.equal(snap.terminal, false)
  assert.deepEqual(
    snap.objects.map((o) => o.key),
    ['note:1', 'hold:2', 'barLine:1:0'],
  )
  for (const [key, kind, theta] of [
    ['note:1', 'note', THETA.note],
    ['hold:2', 'hold', THETA.hold],
    ['barLine:1:0', 'barLine', THETA.line],
  ] as const) {
    const o = objectOf(snap, key)
    assert.equal(o.kind, kind)
    close(o.thetaDeg, theta, `${key} θ`, 1e-9)
    assert.equal(o.dropStartTrackMs, F)
    assert.equal(o.live, true)
  }
})

test('音符绕底边中点转、缩、下移：枢轴冻在套用那一帧，不跟滚动走（三帧）', async (t) => {
  const r = await rig(t)
  startFail(r)
  const sprite = internalsOf(r.renderer).assignedTaps.get(1)!.sprite
  // 基础缩放由纹理与宽高换算：宽 60、高 42。
  const baseX = NOTE_W / sprite.texture.width
  const baseY = NOTE_H / sprite.texture.height
  for (const fr of FRAMES) {
    r.renderer.render(r.ruleset, fr.now)
    const snap = r.hook()
    const o = objectOf(snap, 'note:1')
    close(o.progress, fr.p, `${fr.now} 音符进度`, 1e-9)
    closePoint(o.pivotFrozen, NOTE_PIVOT, `${fr.now} 冻结的枢轴不随滚动变`)
    closePoint(o.pivot, { x: NATURAL_PIVOT[fr.now]!.note[0], y: NATURAL_PIVOT[fr.now]!.note[1] }, `${fr.now} 这一帧不失败时的枢轴`)
    const c = containerOf(snap, 'note:1')
    // 位置 = 冻结枢轴加下移；缩放 = 基础缩放 × f；旋转 = θ·p。
    expectDrop(c, `${fr.now} 音符`, { x: NOTE_PIVOT.x, y: NOTE_PIVOT.y + fr.dy, rotDeg: THETA.note * fr.p, scaleX: baseX * fr.f, scaleY: baseY * fr.f })
    // 中心的画布位置：枢轴 + f·R(θp)·(0, −h/2)，h = 42（绕底边中点转，中心跟着转到斜上方）。
    const centre = drawnCentreOf(c, -sprite.texture.height / 2)
    const rad = (THETA.note * fr.p * Math.PI) / 180
    close(centre.x, NOTE_PIVOT.x + fr.f * Math.sin(rad) * (NOTE_H / 2), `${fr.now} 音符中心 x`)
    close(centre.y, NOTE_PIVOT.y + fr.dy - fr.f * Math.cos(rad) * (NOTE_H / 2), `${fr.now} 音符中心 y`)
  }
})

test('长条绕头那一端的底边中点转、缩、下移；头、身、尾跟着长条冻在套用那一帧（三帧）', async (t) => {
  const r = await rig(t)
  startFail(r)
  const v = internalsOf(r.renderer).assignedHolds.get(2)!
  const head0 = { x: v.head.position.x, y: v.head.position.y, sx: v.head.scale.x, sy: v.head.scale.y }
  const body0 = { x: v.body.position.x, y: v.body.position.y, sy: v.body.scale.y }
  const tail0 = { x: v.tail.position.x, y: v.tail.position.y }
  close(head0.y, HOLD_HEAD_Y, '头件位置 y（1000 ms）', 1e-9)
  close(tail0.y, HOLD_TAIL_Y, '尾件位置 y（1000 ms）', 1e-9)
  for (const fr of FRAMES) {
    r.renderer.render(r.ruleset, fr.now)
    const snap = r.hook()
    const o = objectOf(snap, 'hold:2')
    close(o.progress, fr.p, `${fr.now} 长条进度`, 1e-9)
    closePoint(o.pivotFrozen, HOLD_PIVOT, `${fr.now} 长条冻结的枢轴（头件底边中点）`)
    closePoint(o.pivot, { x: NATURAL_PIVOT[fr.now]!.hold[0], y: NATURAL_PIVOT[fr.now]!.hold[1] }, `${fr.now} 这一帧不失败时的枢轴`)
    expectDrop(containerOf(snap, 'hold:2'), `${fr.now} 长条容器`, { x: HOLD_PIVOT.x, y: HOLD_PIVOT.y + fr.dy, rotDeg: THETA.hold * fr.p, scaleX: fr.f, scaleY: fr.f })
    // 子件：每帧自然写入之后被恢复成套用那一帧的值（它们不单独套，跟着长条整体走）。
    close(v.head.position.x, head0.x, `${fr.now} 头帽 x 冻结`, 1e-9)
    close(v.head.position.y, head0.y, `${fr.now} 头帽 y 冻结`, 1e-9)
    close(v.head.scale.x, head0.sx, `${fr.now} 头帽 scaleX 冻结`, 1e-9)
    close(v.head.scale.y, head0.sy, `${fr.now} 头帽 scaleY 冻结`, 1e-9)
    close(v.tail.position.y, tail0.y, `${fr.now} 尾帽 y 冻结`, 1e-9)
    close(v.body.position.y, body0.y, `${fr.now} 身 y 冻结`, 1e-9)
    close(v.body.scale.y, body0.sy, `${fr.now} 身 scaleY 冻结`, 1e-9)
  }
})

test('小节线同样掉落：绕底边中点转、缩、下移（三帧）', async (t) => {
  const r = await rig(t)
  startFail(r)
  const sprite = internalsOf(r.renderer).assignedBarLines.get(2)!.sprite
  const baseX = LINE_W / sprite.texture.width
  const baseY = LINE_H / sprite.texture.height
  for (const fr of FRAMES) {
    r.renderer.render(r.ruleset, fr.now)
    const snap = r.hook()
    const o = objectOf(snap, 'barLine:1:0')
    close(o.progress, fr.p, `${fr.now} 小节线进度`, 1e-9)
    closePoint(o.pivotFrozen, LINE_PIVOT, `${fr.now} 小节线冻结的枢轴`)
    closePoint(o.pivot, { x: NATURAL_PIVOT[fr.now]!.line[0], y: NATURAL_PIVOT[fr.now]!.line[1] }, `${fr.now} 这一帧不失败时的枢轴`)
    expectDrop(containerOf(snap, 'barLine:1:0'), `${fr.now} 小节线`, {
      x: LINE_PIVOT.x,
      y: LINE_PIVOT.y + fr.dy,
      rotDeg: THETA.line * fr.p,
      scaleX: baseX * fr.f,
      scaleY: baseY * fr.f,
    })
  }
})

test('不淡出：notesLayer 的 alpha 恒为 1，快照的层透明度恒为 1（三帧，含终态）', async (t) => {
  const r = await rig(t)
  startFail(r)
  for (const fr of FRAMES) {
    r.renderer.render(r.ruleset, fr.now)
    assert.equal(r.hook().layerAlpha, 1, `${fr.now} 层透明度`)
  }
  r.renderer.setFailDrop({ failStartTrackMs: F, terminal: true })
  r.renderer.render(r.ruleset, 3000)
  const snap = r.hook()
  assert.equal(snap.terminal, true)
  assert.equal(snap.layerAlpha, 1)
  // 终态：进度恒为 1，物件到 0.5 倍、下移 400 个画布像素（gameScale 1），θ 整段转完。
  close(objectOf(snap, 'note:1').progress, 1, '终态音符进度', 1e-9)
  expectDrop(containerOf(snap, 'hold:2'), '终态长条', { x: HOLD_PIVOT.x, y: HOLD_PIVOT.y + 400, rotDeg: THETA.hold, scaleX: 0.5, scaleY: 0.5 })
})

test('豁免滚动剔除：自然剔除的时刻之后，已套过掉落的音符、长条、小节线仍在场并继续下落（游戏时间 3000）', async (t) => {
  const r = await rig(t)
  startFail(r)
  r.renderer.render(r.ruleset, 2250)
  // 3000 ms 时三者的滚动位置都已超出剔除范围：音符 (1500−3000)/1500 = −1、长条尾 (2100−3000)/1500 = −0.6、小节线 (2000−3000)/1500 = −0.67（离场界线 −152/598 = −0.254；小节线更早被 150 ms 淡出收走）。
  r.renderer.render(r.ruleset, 3000)
  const snap = r.hook()
  for (const key of ['note:1', 'hold:2', 'barLine:1:0']) {
    const o = objectOf(snap, key)
    assert.equal(o.live, true, `${key} 应仍在场`)
    assert.equal(o.containers.length, 1, `${key} 应有容器读数`)
  }
  closePoint(objectOf(snap, 'note:1').pivotFrozen, NOTE_PIVOT, '音符冻结枢轴')
  closePoint(objectOf(snap, 'hold:2').pivotFrozen, HOLD_PIVOT, '长条冻结枢轴')
  closePoint(objectOf(snap, 'barLine:1:0').pivotFrozen, LINE_PIVOT, '小节线冻结枢轴')
})

test('判定状态变化后照样按当帧重新套用：音符被判定（未消失）时，位置与旋转仍照手算，只有它自己的 alpha 变', async (t) => {
  const r = await rig(t)
  startFail(r)
  r.renderer.render(r.ruleset, 1625)
  // 77：判定之后的淡出从判定时刻起算；这里 1500 判 Miss（`Result.TimeAbsolute`）。
  r.tap.judged = true
  r.tap.result = HitResult.Miss
  r.tap.resultTimeMs = 1500
  r.renderer.render(r.ruleset, 1625)
  const sprite = internalsOf(r.renderer).assignedTaps.get(1)!.sprite
  // 判定后 alpha = 1 − ((1625 − 1500) / 150)² = 1 − 25/36 = 11/36（音符自己的 Miss 淡出 FadeOut(150, Easing.In)，不是层的）。
  close(sprite.alpha, 11 / 36, '判定后音符 alpha', 1e-9)
  expectDrop(containerOf(r.hook(), 'note:1'), '判定后音符', {
    x: NOTE_PIVOT.x,
    y: NOTE_PIVOT.y + 100,
    rotDeg: THETA.note * 0.25,
    scaleX: (NOTE_W / sprite.texture.width) * 0.875,
    scaleY: (NOTE_H / sprite.texture.height) * 0.875,
  })
})

test('回池复原：音符判定后消失、放回池，精灵的枢轴、位置、旋转、缩放回到恒等；记录留着，读数为不在场', async (t) => {
  const r = await rig(t)
  startFail(r)
  const sprite = internalsOf(r.renderer).assignedTaps.get(1)!.sprite
  r.tap.judged = true
  r.tap.result = HitResult.Miss
  r.tap.resultTimeMs = 1500
  // 1800 ms：判定（1500）后超过 150 ms，音符消失并回池。
  r.renderer.render(r.ruleset, 1800)
  assert.ok(internalsOf(r.renderer).tapPool.some((p) => p.sprite === sprite), '消失的音符应回到池里')
  assert.equal(sprite.rotation, 0)
  assert.equal(sprite.pivot.x, 0)
  assert.equal(sprite.pivot.y, 0)
  assert.equal(sprite.position.x, 0)
  assert.equal(sprite.position.y, 0)
  assert.equal(sprite.scale.x, 1)
  assert.equal(sprite.scale.y, 1)
  const o = objectOf(r.hook(), 'note:1')
  assert.equal(o.live, false)
  assert.equal(o.containers.length, 0)
  assert.equal(o.onStage, false, '回池后不在场')
})

test('onStage 与枢轴无关：在场且套上掉落为真；在场但掉落没套上（枢轴删掉）仍为真、live 为假；回池后为假', async (t) => {
  const r = await rig(t)
  startFail(r)
  // 1) 在场、已套上掉落：两个字段都为真。
  const onDrop = objectOf(r.hook(), 'note:1')
  assert.equal(onDrop.onStage, true, '在场的音符 onStage 为真')
  assert.equal(onDrop.live, true, '套上了掉落的音符 live 为真')
  // 2) 在场、掉落没套上：只删它的枢轴记录（读数不渲染，只读快照）。onStage 不变，live 变假。
  internalsOf(r.renderer).failPivots.delete('note:1')
  const noPivot = objectOf(r.hook(), 'note:1')
  assert.equal(noPivot.pivot, null, '枢轴已删')
  assert.equal(noPivot.onStage, true, '枢轴没了，在场仍为真（onStage 与枢轴无关）')
  assert.equal(noPivot.live, false, '枢轴没了，live 为假')
  // 3) 回池：onStage 与 live 都为假。
  r.tap.judged = true
  r.tap.result = HitResult.Miss
  r.tap.resultTimeMs = 1500
  r.renderer.render(r.ruleset, 1800)
  const pooled = objectOf(r.hook(), 'note:1')
  assert.equal(pooled.onStage, false, '回池后 onStage 为假')
  assert.equal(pooled.live, false, '回池后 live 为假')
})

test('复原：setFailDrop(null) 之后记录清空；物件回到不失败时的画面（旋转 0、缩放与位置照自然值）', async (t) => {
  const r = await rig(t)
  startFail(r)
  r.renderer.render(r.ruleset, 1625)
  r.renderer.setFailDrop(null)
  assert.equal(r.hook().objects.length, 0)
  r.renderer.render(r.ruleset, F)
  const snap = r.hook()
  assert.equal(snap.failStartTrackMs, null)
  assert.equal(snap.objects.length, 0)
  const sprite = internalsOf(r.renderer).assignedTaps.get(1)!.sprite
  assert.equal(sprite.rotation, 0)
  assert.equal(sprite.pivot.x, 0)
  assert.equal(sprite.pivot.y, 0)
  close(sprite.position.x, 419, '复原后音符 x', 1e-9)
  close(sprite.position.y, 628 - 598 / 3, '复原后音符底边 y', 1e-9)
  close(sprite.scale.y, NOTE_H / sprite.texture.height, '复原后音符缩放 y', 1e-9)
  const hold = internalsOf(r.renderer).assignedHolds.get(2)!.container
  assert.equal(hold.rotation, 0)
  assert.equal(hold.scale.x, 1)
  assert.equal(hold.pivot.x, 0)
})

/** 画布 512×384：`gameScale = min(512/1024, 384/768) = 0.5`，偏移为 0，画布坐标 = 逻辑坐标 × 0.5。手算：音符中心 x = 419 × 0.5 = 209.5；
 *  失败那一刻底边 y = (628 − 598 / 3) × 0.5 = 214.333（锚在底边，枢轴就是它）。下移 = 400 × 0.5 × p（不是 400 × p）。 */
const SMALL = { w: 512, h: 384, pivot: { x: 209.5, y: (628 - 598 / 3) * 0.5 } }
const SMALL_FRAMES = [
  { now: 1625, p: 0.25, dy: 50, f: 0.875 },
  { now: 2250, p: 0.5, dy: 100, f: 0.75 },
  { now: 3000, p: 0.8, dy: 160, f: 0.6 },
] as const

test('下移按画布缩放：画布 512×384（gameScale 0.5）时，音符的下移是 400 × 0.5 × p，枢轴冻在 (209.5, 214.333)（三帧）', async (t) => {
  const r = await rig(t, undefined, [SMALL.w, SMALL.h])
  startFail(r)
  const sprite = internalsOf(r.renderer).assignedTaps.get(1)!.sprite
  const baseX = (NOTE_W * 0.5) / sprite.texture.width
  const baseY = (NOTE_H * 0.5) / sprite.texture.height
  for (const fr of SMALL_FRAMES) {
    r.renderer.render(r.ruleset, fr.now)
    const snap = r.hook()
    close(snap.canvasScale, 0.5, `${fr.now} canvasScale`)
    closePoint(objectOf(snap, 'note:1').pivotFrozen, SMALL.pivot, `${fr.now} 冻结枢轴（画布 512×384）`)
    expectDrop(containerOf(snap, 'note:1'), `${fr.now} 音符（画布 512×384）`, {
      x: SMALL.pivot.x,
      y: SMALL.pivot.y + fr.dy,
      rotDeg: THETA.note * fr.p,
      scaleX: baseX * fr.f,
      scaleY: baseY * fr.f,
    })
  }
})

// ---- D396：向上滚动时枢轴随方向翻转 ----
// 官方 `DrawableManiaHitObject.OnDirectionChanged`（`:73-76`）：`Anchor = Origin = Up ? TopCentre : BottomCentre`。失败掉落绕物件的原点转（`FailAnimationContainer.cs:208-227`），
// 所以向上滚动时枢轴是物件顶边中点（小节线同一个基类；长条是头那一端的顶边中点），下移仍是屏幕向下 400。
//
// 手算（1024×768、gameScale 1、内置外观；Up 的判定线 y = 30 + 110 = 140，滚动长度 598；位置差同上面 = (物件时刻 − 1000) / 1500，时刻位置纵坐标 = 140 + 598 × 位置差，物件锚在顶边）：
//   音符 @1500：顶边 140 + 598 / 3 = 339.333，枢轴就是它 (419, 339.333)；
//   长条头 @1600：位置差 0.4，头件顶边 140 + 239.2 = 379.2，枢轴 (481, 379.2)；
//   小节线 @2000：位置差 2/3，线心 140 + 398.667 + 0.5 = 539.167，半高 0.6，顶边中点 (512, 538.567)。
const UP_NOTE_PIVOT = { x: 419, y: 140 + 598 / 3 }
const UP_HOLD_PIVOT = { x: 481, y: 140 + 598 * 0.4 }
const UP_LINE_PIVOT = { x: 512, y: 140 + (598 * 2) / 3 + 0.5 - 0.6 }

async function upRig(t: TestContext): Promise<Rig> {
  const r = await rig(t)
  t.after(() => resetSettingsStoreForTest())
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  return r
}

test('D396：向上滚动时音符绕顶边中点转、缩、下移；枢轴冻在套用那一帧（两帧）', async (t) => {
  const r = await upRig(t)
  startFail(r)
  const sprite = internalsOf(r.renderer).assignedTaps.get(1)!.sprite
  // Up 的内置外观整块上下翻：基础缩放 y 为负。
  const baseX = NOTE_W / sprite.texture.width
  const baseY = -NOTE_H / sprite.texture.height
  for (const fr of FRAMES.slice(0, 2)) {
    r.renderer.render(r.ruleset, fr.now)
    const snap = r.hook()
    closePoint(objectOf(snap, 'note:1').pivotFrozen, UP_NOTE_PIVOT, `${fr.now} 冻结的枢轴（顶边中点）`)
    const c = containerOf(snap, 'note:1')
    expectDrop(c, `${fr.now} 音符`, { x: UP_NOTE_PIVOT.x, y: UP_NOTE_PIVOT.y + fr.dy, rotDeg: THETA.note * fr.p, scaleX: baseX * fr.f, scaleY: baseY * fr.f })
    // 中心在顶边中点的下方 f × 半高，随旋转转到斜下方。
    const centre = drawnCentreOf(c, -sprite.texture.height / 2)
    const rad = (THETA.note * fr.p * Math.PI) / 180
    close(centre.x, UP_NOTE_PIVOT.x - fr.f * Math.sin(rad) * (NOTE_H / 2), `${fr.now} 音符中心 x`)
    close(centre.y, UP_NOTE_PIVOT.y + fr.dy + fr.f * Math.cos(rad) * (NOTE_H / 2), `${fr.now} 音符中心 y`)
  }
})

test('D396：向上滚动时长条绕头那一端的顶边中点转、缩、下移', async (t) => {
  const r = await upRig(t)
  startFail(r)
  for (const fr of FRAMES.slice(0, 2)) {
    r.renderer.render(r.ruleset, fr.now)
    const snap = r.hook()
    closePoint(objectOf(snap, 'hold:2').pivotFrozen, UP_HOLD_PIVOT, `${fr.now} 长条冻结的枢轴（头件顶边中点）`)
    expectDrop(containerOf(snap, 'hold:2'), `${fr.now} 长条容器`, { x: UP_HOLD_PIVOT.x, y: UP_HOLD_PIVOT.y + fr.dy, rotDeg: THETA.hold * fr.p, scaleX: fr.f, scaleY: fr.f })
  }
})

test('D396：向上滚动时小节线绕顶边中点转、缩、下移', async (t) => {
  const r = await upRig(t)
  startFail(r)
  const sprite = internalsOf(r.renderer).assignedBarLines.get(2)!.sprite
  const baseX = LINE_W / sprite.texture.width
  const baseY = LINE_H / sprite.texture.height
  for (const fr of FRAMES.slice(0, 2)) {
    r.renderer.render(r.ruleset, fr.now)
    const snap = r.hook()
    closePoint(objectOf(snap, 'barLine:1:0').pivotFrozen, UP_LINE_PIVOT, `${fr.now} 小节线冻结的枢轴（顶边中点）`)
    expectDrop(containerOf(snap, 'barLine:1:0'), `${fr.now} 小节线`, {
      x: UP_LINE_PIVOT.x,
      y: UP_LINE_PIVOT.y + fr.dy,
      rotDeg: THETA.line * fr.p,
      scaleX: baseX * fr.f,
      scaleY: baseY * fr.f,
    })
  }
})
