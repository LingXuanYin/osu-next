// 22h-2（D207）：taiko 物件的出现时刻按各自的滚动速度算——新 spec（钩子读数，不开像素）。
//
// 契约（票面「补充裁定」与 `src/modes/taiko/taikoPreempt.ts` 头注释）：物件从**轨道起点**走进来时才出现，起点处 `S − t = preempt_i`，
// `preempt_i = timeRange × base / s_i`（`base` 是第一个物件的滚动速度，渲染器的基准；`s_i` 是物件自己的）。
// 旧实现一律 `S − timeRange`：`s_i < base` 的物件在轨道中段凭空出现（D207 的现象），`s_i > base` 的物件在离轨道起点还很远时就已在场（位置在轨道之外）。
//
// 测量（19g 仪器不变式）：
//   * 读的是钩子 `__owVisibility()` 里的真实 Pixi 状态：物件在不在渲染器的物件集合里（存在性）、容器的 `position.x`；
//     `trackRightEdgePx`（渲染器自己的「轨道起点」x）与 `hitTargetX` 也来自钩子；
//   * 「第一次出现的时刻」t*：暂停态下用 seek 二分存在性得到，分辨率 1 ms；不靠任何对 timeRange 的预设；
//   * 断言一（几何，不依赖任何预测值）：t* 时物件的 x 落在轨道起点 `edge` 上——`edge − v·(1 + SEEK_TOL) − ε ≤ x* ≤ edge + ε`，
//     `v` 是该物件自己的屏上速度（px/ms，由 t* 与 t*+40 两次读数量出）。容差来源：二分分辨率 1 ms、seek 落点 ±2 ms（同 19h 的 SEEK_TOL_MS）、
//     ε = 0.05 px（浮点与亚像素量化，远小于任何一种旧行为造成的偏差：B 偏 0.75 个轨道宽，F 偏 3 个轨道宽）；
//   * 断言二（时间，预测值由本文件自己的公式算）：t* = S − preempt_i。`timeRange` 不靠公式预设，而是用基准物件（已知 s = base）在已知时刻的位置标定：
//     `x_0(t) = hitTargetX + (S_0 − t)·tw/timeRange`，`tw = edge − hitTargetX`；`s_i/base` 取 ruleset 里的真实滚动速度（页面读 `__owGameplayRuleset`）。
//     容差 5 ms = 二分 1 ms + seek 2 ms + 余量（标定本身是双精度算术，误差 < 1e-6 ms）。
//   * 前提自检：B 的 `s_B/base` 必须 < 1、F 的必须 > 1（夹具的 SV 真的生效了），否则这条读数不是它声称的那一个。
//
// 旧实现的重现与拔线：在 `mut-copy` 的副本里把 `renderHit` / `renderDrumRoll` / `renderSwell` 的 `appearAt` 与 SG 门的存活起点改回
// `obj.time − timeRangeMs`，本 spec 必须红（读数见交付报告 §5）。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { getStageBox, importOszAndStart, pauseOnce, saveJson } from './helpers/catch19f-page'
import { SEEK_TOL_MS, TAIKO22H, buildFixtureTaiko22hOsz, findFirstVisible, readPresenceAt, readTaikoScrollSpeeds, type FirstVisible } from './helpers/visibility22h'

/** 亚像素量化与浮点的余量（px）。 */
const EPS_PX = 0.05
/** 断言二的时间容差（ms）。 */
const TIME_TOL_MS = 5

test('D207：慢物件（SV<1）与快物件（SV>1）都在轨道起点出现，出现时刻 = S − timeRange·base/s_i', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureTaiko22hOsz(-22200), 'fixture-taiko22h-d207')
  await pauseOnce(page)
  const stage = await getStageBox(page)
  const speeds = await readTaikoScrollSpeeds(page)
  const c = TAIKO22H
  const byTime = (t: number): number => {
    const e = speeds.find((o) => o.time === t)
    expect(e, `ruleset 里应有 time=${t} 的物件`).toBeDefined()
    return e!.scrollPxPerMs
  }
  const base = byTime(c.baseMs)
  const ratioSlow = byTime(c.slowMs) / base
  const ratioFast = byTime(c.fastMs) / base
  expect(ratioSlow, 'B（SV 0.5）的 s/base 应 < 1，否则夹具的 SV 没有生效').toBeLessThan(1)
  expect(ratioFast, 'F（SV 2）的 s/base 应 > 1').toBeGreaterThan(1)

  // 标定 timeRange：基准物件在 S_0 − 1500 ms 时的位置（已知 s = base）。
  const cal = await readPresenceAt(page, c.baseMs - 1500, c.baseMs)
  expect(cal.present, '基准物件在 S_0 − 1500 ms 时应在场').toBe(true)
  const tw = cal.edge - cal.hitTargetX
  expect(tw, '轨道宽度应为正').toBeGreaterThan(0)
  const timeRangeMs = (1500 * tw) / (cal.x! - cal.hitTargetX)

  const bad: string[] = []
  const rec: Record<string, unknown> = { stageWidth: stage.width, stageHeight: stage.height, edge: cal.edge, hitTargetX: cal.hitTargetX, tw, timeRangeCalibratedMs: timeRangeMs, base, ratioSlow, ratioFast }

  async function check(label: string, objectMs: number, ratio: number, loMs: number, hiMs: number): Promise<void> {
    const f: FirstVisible = await findFirstVisible(page, objectMs, loMs, hiMs)
    const predicted = objectMs - timeRangeMs / ratio // preempt_i = timeRange × base / s_i = timeRange / ratio
    const entry: Record<string, unknown> = { objectMs, ratio, loMs, hiMs, predictedFirstVisibleMs: predicted, firstVisibleMs: f.tMs, note: f.note, probes: f.probes, atFirst: f.atFirst, later: f.later }
    rec[label] = entry
    if (f.tMs === null || !f.atFirst || !f.later || f.atFirst.x === null || f.later.x === null) {
      bad.push(`${label}：二分前提不成立：${f.note}`)
      return
    }
    const v = (f.atFirst.x - f.later.x) / (f.later.trackTimeMs - f.atFirst.trackTimeMs) // px/ms，物件向左走
    entry.speedPxPerMs = v
    const edge = f.atFirst.edge
    const lower = edge - v * (1 + SEEK_TOL_MS) - EPS_PX
    const upper = edge + EPS_PX
    if (!(f.atFirst.x >= lower && f.atFirst.x <= upper)) {
      bad.push(`${label}：第一次出现时 x=${f.atFirst.x.toFixed(3)}，应在轨道起点 ${edge} 上（允许 [${lower.toFixed(3)}, ${upper.toFixed(3)}]）；偏离 ${((edge - f.atFirst.x) / tw).toFixed(3)} 个轨道宽（正 = 在轨道中段）`)
    }
    if (Math.abs(f.tMs - predicted) > TIME_TOL_MS) {
      bad.push(`${label}：第一次出现在 t=${f.tMs} ms，预测 S − timeRange·base/s = ${predicted.toFixed(1)} ms（差 ${(f.tMs - predicted).toFixed(1)} ms，容差 ${TIME_TOL_MS}）`)
    }
  }

  // 慢物件：新实现在 S − timeRange/0.25 ≈ 2 s 处出现，旧实现在 S − timeRange（17 s 左右）；lo = 0 两者都不在场。
  await check('slow', c.slowMs, ratioSlow, 0, c.slowMs - 500)
  // 快物件：新实现在 S − timeRange/4 处出现，旧实现在 S − timeRange；lo = 20000 两者都不在场。
  await check('fast', c.fastMs, ratioFast, 20_000, c.fastMs - 200)

  testInfo.annotations.push({ type: 'd207-readings', description: JSON.stringify(rec) })
  await saveJson(testInfo, 'd207-readings.json', rec)
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
