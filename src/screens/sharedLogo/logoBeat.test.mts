// logo 在拍上与点击上的演出（seam：`kiaiFlashAlpha`、`clickFlashAlpha`、`createLogoBeat` 的 step / click / scheduleImpact / values）。
//
// 官方 OsuLogo（pinned-b11b274d，osu.Game/Screens/Menu/OsuLogo.cs）：
//   OnNewBeat（:291-348，early_activation 60 ms）：ripple 每拍都发（:325-329）；kiai 且 flashLayer.Alpha < 0.4 时
//     flashLayer 用 60 ms Out 升到 0.2·amp，再用一拍线性淡出（:331-336）；visualiser 升到 0.5·1.8·amp 再回 0.5（:337-341）。
//   OnClick（:400-404）：flashLayer.Alpha 同帧置 0.4，再 FadeOut(1500, OutExpo)。
// 期望值是闭式：Out = p(2-p)；OutExpo = 1 - 2^(-10p) + 2^(-10)·p（framework DefaultEasingFunction.cs）；线性就是 p。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clickFlashAlpha, createLogoBeat, kiaiFlashAlpha } from './logoBeat.ts'
import type { BeatSyncSource } from '../../shell/beatSync.ts'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'

const out = (p: number) => p * (2 - p)
const outExpo = (p: number) => 1 - 2 ** (-10 * p) + 2 ** -10 * p

function near(actual: number, want: number, label: string): void {
  assert.ok(Math.abs(actual - want) < 1e-6, `${label}：应为 ${want}，实际 ${actual}`)
}

// ---------- 闪光层 ----------

test('kiai 闪光：60 ms Out 升到 0.2·amp，再用一拍（500 ms）线性淡出到 0', () => {
  near(kiaiFlashAlpha(0, 1, 0, 500), 0, 't=0')
  near(kiaiFlashAlpha(0, 1, 30, 500), 0.2 * out(0.5), 't=30')
  near(kiaiFlashAlpha(0, 1, 60, 500), 0.2, 't=60')
  near(kiaiFlashAlpha(0, 1, 310, 500), 0.2 * 0.5, 't=310（衰减一半）')
  near(kiaiFlashAlpha(0, 1, 560, 500), 0, 't=560')
  near(kiaiFlashAlpha(0, 1, 9999, 500), 0, '之后保持 0')
})

test('kiai 闪光从触发那一刻的 alpha 起（ClearTransforms 不清当前值）：起点 0.15、amp 0.5（目标 0.1）时向下走', () => {
  near(kiaiFlashAlpha(0.15, 0.5, 30, 500), 0.15 + (0.1 - 0.15) * out(0.5), 't=30')
  near(kiaiFlashAlpha(0.15, 0.5, 60, 500), 0.1, 't=60')
})

test('点击闪光：同一帧就是 0.4（t=0），随后 1500 ms OutExpo 淡出：t=300 为 0.4·(1-OutExpo(0.2))，t=1500 为 0', () => {
  near(clickFlashAlpha(0), 0.4, 't=0')
  near(clickFlashAlpha(300), 0.4 * (1 - outExpo(0.2)), 't=300')
  near(clickFlashAlpha(1500), 0, 't=1500')
  near(clickFlashAlpha(5000), 0, '之后保持 0')
})

// ---------- 状态机：拍、kiai 门、点击、可视化器 ----------

/** 120 BPM（500 ms 一拍）；kiai 参数决定整段是否 kiai。 */
function source(trackTimeMs: number, kiai = true): BeatSyncSource {
  const controlPoints = new ControlPointInfo()
  controlPoints.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  controlPoints.add(0, { kind: 'effect', time: 0, kiaiMode: kiai, scrollSpeed: 1 })
  return { controlPoints, trackTimeMs }
}

test('新拍在拍点前 60 ms 触发（early_activation）：track 380 ms 时没有 ripple，440 ms（+60 = 500，第 1 拍）起有；amp 取 0.4 + 振幅', () => {
  const b = createLogoBeat()
  b.step(1000, source(380), () => 0)
  b.step(1010, source(390), () => 0)
  assert.equal(b.values(1010).ripple.alpha, 0, '拍点前 120 ms 没有 ripple')
  b.step(1060, source(440), () => 0)
  near(b.values(1060).ripple.alpha, 0.15 * 0.4, '触发那一帧 ripple 的 alpha = 0.15·amp（amp = 0.4）')
})

test('kiai 拍：flash 升到 0.2·amp，可视化器升到 0.9·amp 再用一拍回 0.5', () => {
  const b = createLogoBeat()
  b.step(1000, source(400), () => 0.3)
  b.step(1100, source(500), () => 0.3) // 500 + 60 越过 500：拍号 0 → 1
  const amp = Math.min(1, 0.4 + 0.3)
  near(b.values(1100 + 60).flashAlpha, 0.2 * amp, 'kiai flash 峰值')
  near(b.values(1100 + 60).visualiserAlpha, 0.5 * 1.8 * amp, 'kiai 可视化器峰值')
  near(b.values(1100 + 60 + 500).visualiserAlpha, 0.5, '一拍之后回到 0.5')
})

test('非 kiai 拍只有 ripple：没有闪光，可视化器保持 0.5', () => {
  const b = createLogoBeat()
  b.step(1000, source(400, false), () => 0.3)
  b.step(1100, source(500, false), () => 0.3)
  near(b.values(1160).flashAlpha, 0, '非 kiai 没有闪光')
  near(b.values(1160).visualiserAlpha, 0.5, '非 kiai 可视化器不变')
  assert.ok(b.values(1160).ripple.alpha > 0, '非 kiai 也发 ripple')
})

test('flashLayer 不到 0.4 才触发 kiai 闪光（OsuLogo.cs:331）：点击同一帧里的拍被挡住，闪光继续走点击曲线', () => {
  const b = createLogoBeat()
  b.step(1000, source(400), () => 0.3)
  b.click(1100)
  b.step(1100, source(500), () => 0.3) // 拍号变了，但闪光层此刻恰为 0.4，不小于 0.4
  near(b.values(1160).flashAlpha, 0.4 * (1 - outExpo(60 / 1500)), '仍走点击曲线')
})

test('点击之后闪光层已经低于 0.4：下一拍的 kiai 闪光照常触发，从当前值起升到 0.2·amp', () => {
  const b = createLogoBeat()
  b.step(1000, source(400), () => 0.3)
  b.click(1000)
  const startAlpha = 0.4 * (1 - outExpo(100 / 1500))
  b.step(1100, source(500), () => 0.3)
  const amp = Math.min(1, 0.4 + 0.3)
  near(b.values(1100).flashAlpha, startAlpha, 'kiai 触发那一帧仍是当前值')
  near(b.values(1160).flashAlpha, 0.2 * amp, '60 ms 后到 0.2·amp')
})

test('点击覆盖正在走的 kiai 闪光：点击把闪光层置 0.4 并重新淡出（ClearTransforms）', () => {
  const b = createLogoBeat()
  b.step(1000, source(400), () => 0.3)
  b.step(1100, source(500), () => 0.3)
  b.click(1300)
  near(b.values(1300).flashAlpha, 0.4, '点击同帧 0.4')
  near(b.values(1300 + 300).flashAlpha, 0.4 * (1 - outExpo(0.2)), '之后走点击曲线')
})

test('没有曲目（source 为 null）：退回 60 BPM 的静息拍，ripple 仍然每拍发，没有闪光', () => {
  const b = createLogoBeat()
  b.step(900, null, () => 0)
  b.step(950, null, () => 0) // 950 + 60 = 1010 越过 1000：拍号变了
  assert.ok(b.values(950).ripple.alpha > 0, '静息拍上 ripple 在发')
  near(b.values(1000).flashAlpha, 0, '静息没有闪光')
})

// 44 段 C（C11 logo 悬停心跳）：`step` 把「这一帧触发了新拍」报给调用方（官方 `OnNewBeat` 的 `beatIndex` 与 `timingPoint.TimeSignature.Numerator`，`OsuLogo.cs:291-318`）。
test('step 返回新拍：没有新拍（拍号没变、第一次读）返回 null；新拍返回拍号、该处计时点的拍号分子、拍长、amplitudeAdjust 与 kiai（117：logo 节拍缩放要用）', () => {
  const b = createLogoBeat()
  assert.equal(b.step(1000, source(380), () => 0), null, '第一次读只记拍号，不算新拍')
  assert.equal(b.step(1010, source(390), () => 0), null, '拍号没变')
  assert.deepEqual(b.step(1060, source(440), () => 0), { beatIndex: 1, timeSignature: 4, beatLengthMs: 500, amplitude: 0.4, kiai: true }, '440 + 60 = 500 越过第 1 拍')
})

test('step 返回的拍号分子取计时点的 TimeSignature（3/4 拍：分子 3）', () => {
  const controlPoints = new ControlPointInfo()
  controlPoints.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 3, omitFirstBarLine: false })
  controlPoints.add(0, { kind: 'effect', time: 0, kiaiMode: false, scrollSpeed: 1 })
  const b = createLogoBeat()
  b.step(1000, { controlPoints, trackTimeMs: 900 }, () => 0) // 900 + 60 = 960 → 第 1 拍
  assert.deepEqual(b.step(1060, { controlPoints, trackTimeMs: 1000 }, () => 0), { beatIndex: 2, timeSignature: 3, beatLengthMs: 500, amplitude: 0.4, kiai: false }, '1000 + 60 = 1060 / 500 → 第 2 拍')
})

test('没有曲目（静息 60 BPM）的新拍：拍号按 1000 ms 一拍算，分子 4（`TimingControlPoint.DEFAULT` 是 4/4）', () => {
  const b = createLogoBeat()
  b.step(900, null, () => 0)
  assert.deepEqual(b.step(950, null, () => 0.7), { beatIndex: 1, timeSignature: 4, beatLengthMs: 1000, amplitude: 1, kiai: false })
})

test('Impact：安排之后到点才出现，250 ms In 淡出、缩放 0.94 → 1.12；没安排时不可见', () => {
  const b = createLogoBeat()
  assert.equal(b.values(1000).impact.alpha, 0)
  b.scheduleImpact(1200)
  assert.equal(b.values(1100).impact.alpha, 0)
  near(b.values(1200).impact.alpha, 1, 'impact t=0')
  near(b.values(1325).impact.alpha, 1 - 0.25, 'impact t=125（In = p²）')
  near(b.values(1325).impact.scale, 0.94 + 0.18 * 0.5, 'impact scale')
})

test('同一个 Impact 开始时刻重复安排不会重播；新的开始时刻（再次展开）才重播', () => {
  const b = createLogoBeat()
  b.scheduleImpact(1200)
  near(b.values(1450).impact.alpha, 0, '第一次播完')
  b.scheduleImpact(1200)
  near(b.values(1450).impact.alpha, 0, '同一时刻不重播')
  b.scheduleImpact(5200)
  near(b.values(5200).impact.alpha, 1, '新的时刻重播')
})
