import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drumKeyAlphaAt, drumPositionsFor, hitTargetLayers, kiaiGlowAlphaAfterFrame, mirrorDrumX, rightBarRect } from './legacyPlayfield.ts'

// 期望值全部从官方常数手算后写成字面量，不 import 被测模块里的常数来算期望。
// 常数出处：ratio 1.6（LegacyInputDrum.cs:64）；INPUT_DRUM_WIDTH 180（TaikoPlayfield.cs:32）；
// down 80 / Delay 100 / up 50（LegacyInputDrum.cs:145-150）；kiai 步进 /200（TaikoLegacyPlayfieldBackgroundRight.cs:50）。

const EPS = 1e-9

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${label}: actual=${actual} expected=${expected}`)
}

// ── 鼓面位置表 ─────────────────────────────────────────────────────

test('drumPositionsFor：Version 2.7（>= 2.1 新支）：左 Centre/Rim 在 (0,0)；右 Centre/Rim 在 x = (112.5 − 56) × 1.6 = 90.4', () => {
  const p = drumPositionsFor(2.7)
  near(p.left.centre.x, 0, 'left.centre.x')
  near(p.left.centre.y, 0, 'left.centre.y')
  near(p.left.rim.x, 0, 'left.rim.x')
  near(p.left.rim.y, 0, 'left.rim.y')
  near(p.right.centre.x, 90.4, 'right.centre.x')
  near(p.right.centre.y, 0, 'right.centre.y')
  near(p.right.rim.x, 90.4, 'right.rim.x')
  near(p.right.rim.y, 0, 'right.rim.y')
})

test('drumPositionsFor：边界 Version 2.1 属于新支（>=）', () => {
  const p = drumPositionsFor(2.1)
  near(p.right.centre.x, 90.4, 'right.centre.x@2.1')
  near(p.right.rim.x, 90.4, 'right.rim.x@2.1')
})

test('drumPositionsFor：Version 2.0（< 2.1 旧支）：左 Centre (18,31)×1.6、左 Rim (8,23)×1.6、右 Centre (112.5−54,31)×1.6、右 Rim (112.5−53,23)×1.6', () => {
  const p = drumPositionsFor(2.0)
  near(p.left.centre.x, 28.8, 'left.centre.x')
  near(p.left.centre.y, 49.6, 'left.centre.y')
  near(p.left.rim.x, 12.8, 'left.rim.x')
  near(p.left.rim.y, 36.8, 'left.rim.y')
  near(p.right.centre.x, 93.6, 'right.centre.x')
  near(p.right.centre.y, 49.6, 'right.centre.y')
  near(p.right.rim.x, 95.2, 'right.rim.x')
  near(p.right.rim.y, 36.8, 'right.rim.y')
})

test('drumPositionsFor：未声明版本时按 1.0（旧支）', () => {
  const p = drumPositionsFor(1.0)
  near(p.left.centre.x, 28.8, 'left.centre.x@1.0')
  near(p.right.rim.x, 95.2, 'right.rim.x@1.0')
})

// ── 右半镜像 ───────────────────────────────────────────────────────

test('mirrorDrumX：x ↦ 180 − x（右半 Origin TopRight + Scale(−1,1)）', () => {
  near(mirrorDrumX(0), 180, 'mirror(0)')
  near(mirrorDrumX(180), 0, 'mirror(180)')
  near(mirrorDrumX(90.4), 89.6, 'mirror(90.4)')
  near(mirrorDrumX(89.6), 90.4, 'mirror(89.6)')
})

test('mirrorDrumX：传入宽度时按该宽度镜像', () => {
  near(mirrorDrumX(10, 100), 90, 'mirror(10, 100)')
})

// ── 按键透明度曲线 ─────────────────────────────────────────────────
// 单按（按下 0 ms）：淡入 80 ms（Out，t(2−t)）→ 80 ms 时到 1；保持到 100 ms；100–150 ms 线性淡出到 0。

test('drumKeyAlphaAt 单按：t=0 为 0；t=40 为 Out(0.5)=0.5×1.5=0.75；t=80 到 1；t=99 与 t=100 仍为 1', () => {
  const presses = [0]
  near(drumKeyAlphaAt(presses, 0), 0, 'alpha(0)')
  near(drumKeyAlphaAt(presses, 40), 0.75, 'alpha(40)')
  near(drumKeyAlphaAt(presses, 80), 1, 'alpha(80)')
  near(drumKeyAlphaAt(presses, 99), 1, 'alpha(99)')
  near(drumKeyAlphaAt(presses, 100), 1, 'alpha(100)')
})

test('drumKeyAlphaAt 单按：淡出从按下后 100 ms 开始、走 50 ms（不是淡入结束后再等 100 ms）：t=125 为 0.5，t=150 为 0，t=200 为 0', () => {
  const presses = [0]
  near(drumKeyAlphaAt(presses, 125), 0.5, 'alpha(125)')
  near(drumKeyAlphaAt(presses, 150), 0, 'alpha(150)')
  near(drumKeyAlphaAt(presses, 200), 0, 'alpha(200)')
})

test('drumKeyAlphaAt 没有按下：0', () => {
  near(drumKeyAlphaAt([], 500), 0, 'no press')
})

// 按下 0 ms，再按 50 ms（仍在第一次淡入里，α(50)=Out(0.625)=0.625×1.375=0.859375）。
// 第二次淡入时长 80×(1−0.859375)=11.25 ms，到 61.25 ms 到 1。第一次的淡出（原定 100 ms）被删掉：t=120 应为 1。
// 第二次淡出从 150 ms 开始：t=175 为 0.5，t=200 为 0。
test('drumKeyAlphaAt 按下 50 ms 时再按：第二次从 0.859375 起淡入；原淡出被删，t=120 仍为 1', () => {
  const presses = [0, 50]
  near(drumKeyAlphaAt(presses, 50), 0.859375, 'alpha(50)')
  near(drumKeyAlphaAt(presses, 55.625), 0.96484375, 'alpha(55.625)')
  near(drumKeyAlphaAt(presses, 61.25), 1, 'alpha(61.25)')
  near(drumKeyAlphaAt(presses, 120), 1, 'alpha(120)')
  near(drumKeyAlphaAt(presses, 175), 0.5, 'alpha(175)')
  near(drumKeyAlphaAt(presses, 200), 0, 'alpha(200)')
})

// 按下 0 ms，再按 120 ms（第一次的淡出中，α(120)=1−(120−100)/50=0.6）。
// 第二次淡入 80×(1−0.6)=32 ms，从 0.6 到 1：t=136 为 0.6+0.4×Out(0.5)=0.9，t=152 到 1。
// 第二次淡出从 220 ms 开始：t=245 为 0.5，t=270 为 0。
test('drumKeyAlphaAt 淡出中再按：第二次从 0.6 起淡入（80×0.4=32 ms），t=136 为 0.9，t=152 到 1', () => {
  const presses = [0, 120]
  near(drumKeyAlphaAt(presses, 120), 0.6, 'alpha(120)')
  near(drumKeyAlphaAt(presses, 136), 0.9, 'alpha(136)')
  near(drumKeyAlphaAt(presses, 152), 1, 'alpha(152)')
  near(drumKeyAlphaAt(presses, 220), 1, 'alpha(220)')
  near(drumKeyAlphaAt(presses, 245), 0.5, 'alpha(245)')
  near(drumKeyAlphaAt(presses, 270), 0, 'alpha(270)')
})

// 按下 0 ms，再按 90 ms（保持段，α=1，淡入时长为 0）：t=90 为 1；第二次淡出从 190 ms 开始，t=215 为 0.5。
test('drumKeyAlphaAt 保持段内再按（α=1，淡入时长 0）：淡出从第二次按下后 100 ms 开始', () => {
  const presses = [0, 90]
  near(drumKeyAlphaAt(presses, 90), 1, 'alpha(90)')
  near(drumKeyAlphaAt(presses, 189), 1, 'alpha(189)')
  near(drumKeyAlphaAt(presses, 215), 0.5, 'alpha(215)')
  near(drumKeyAlphaAt(presses, 240), 0, 'alpha(240)')
})

test('drumKeyAlphaAt 按下时刻乱序传入也得同样结果', () => {
  near(drumKeyAlphaAt([50, 0], 55.625), drumKeyAlphaAt([0, 50], 55.625), 'unsorted input')
})

// ── 判定圈缩放与透明度 ─────────────────────────────────────────────

test('hitTargetLayers：先 approach（scale 0.83、alpha 0.47），后 hit-target（scale 0.8、alpha 0.22）', () => {
  const layers = hitTargetLayers()
  assert.equal(layers.length, 2)
  assert.equal(layers[0]!.logicalName, 'taiko-approach')
  near(layers[0]!.scale, 0.83, 'approach.scale')
  near(layers[0]!.alpha, 0.47, 'approach.alpha')
  assert.equal(layers[1]!.logicalName, 'taiko-hit-target')
  near(layers[1]!.scale, 0.8, 'hit-target.scale')
  near(layers[1]!.alpha, 0.22, 'hit-target.alpha')
})

// ── 右条几何与 kiai 光步进 ─────────────────────────────────────────

test('rightBarRect：铺满播放场（与父矩形相同）', () => {
  const r = rightBarRect({ x: 0, y: 135, width: 1280, height: 100 })
  assert.deepEqual(r, { x: 0, y: 135, width: 1280, height: 100 })
})

test('kiaiGlowAlphaAfterFrame：kiai 中每帧 +|dt|/200，上限 1（0 + 16/200 = 0.08；0.95 + 0.08 → 1）', () => {
  near(kiaiGlowAlphaAfterFrame(0, true, 16), 0.08, 'kiai up from 0')
  near(kiaiGlowAlphaAfterFrame(0.95, true, 16), 1, 'kiai up clamp')
})

test('kiaiGlowAlphaAfterFrame：非 kiai 每帧 −|dt|/200，下限 0（0.5 − 20/200 = 0.4，用 dt 的绝对值；0.05 − 0.08 → 0）', () => {
  near(kiaiGlowAlphaAfterFrame(0.5, false, -20), 0.4, 'kiai down, |dt|')
  near(kiaiGlowAlphaAfterFrame(0.05, false, 16), 0, 'kiai down clamp')
})
