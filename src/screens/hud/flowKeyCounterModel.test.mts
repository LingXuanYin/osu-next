// #158：Flow 按键计数器（官方 `FlowKeyCounter.cs`、`FlowKeyCounterDisplay.cs`，b1419e36 / ppy/osu #38760）的模型。期望值从官方常量手算：
//   - 整排高 200、键间距 2（`FlowKeyCounterDisplay.cs:38`、`:45`）；每键宽 52.5（`ArgonKeyCounter.WIDTH`）；显示键名时下方留 14（`FlowKeyCounter.cs:68`、`:166`）；
//     顶部 60 渐隐（`:76-91`）；条的圆角 = LINE_HEIGHT / 2 = 3（`:207`）；
//   - 按下：条从底部长出，高度 0 → 1（整列）用时 = 流动时长，线性（`:216-225`）；松开：高度定住，整条上移 1 列高、用时 = 流动时长，线性；
//     同时 250 ms OutQuart 淡到 0.8；动画走完摘掉（`:227-235`）；
//   - 设置：显示键名（缺省是）、流动时长 500（250–4000，精度 1）、颜色（缺省白）（`FlowKeyCounterDisplay.cs:16-28`）；
//   - 时钟：自己的秒表，游玩暂停时停（`FlowKeyCounter.cs:147-153`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FLOW_KEY_COUNTER, FlowBars, FlowClock, flowKeyCounterSettings } from './flowKeyCounterModel.ts'

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}`)
}

test('常数', () => {
  assert.deepEqual(FLOW_KEY_COUNTER, {
    height: 200,
    spacing: 2,
    keyWidth: 52.5,
    labelPadding: 14,
    fadeHeight: 60,
    cornerRadius: 3,
    labelFontSize: 15,
    releaseAlpha: 0.8,
    releaseFadeMs: 250,
    labelToggleMs: 200,
    duration: { default: 500, min: 250, max: 4000 },
  })
})

test('设置：读 Settings 的三项，缺省 / 越界 / 格式不对时取官方缺省或夹到范围里', () => {
  assert.deepEqual(flowKeyCounterSettings({}), { showTriggerName: true, flowDurationMs: 500, accent: { r: 255, g: 255, b: 255, a: 1 } })
  assert.deepEqual(flowKeyCounterSettings({ show_trigger_name: false, flow_duration: 1234.6, accent_colour: '#00FF0080' }), { showTriggerName: false, flowDurationMs: 1235, accent: { r: 0, g: 255, b: 0, a: 128 / 255 } })
  assert.equal(flowKeyCounterSettings({ flow_duration: 10 }).flowDurationMs, 250)
  assert.equal(flowKeyCounterSettings({ flow_duration: 9000 }).flowDurationMs, 4000)
  assert.deepEqual(flowKeyCounterSettings({ accent_colour: 'nope', show_trigger_name: 'yes' }), { showTriggerName: true, flowDurationMs: 500, accent: { r: 255, g: 255, b: 255, a: 1 } })
})

test('条：按住时从底部线性长高，满一列为止；松开后高度定住、线性上移，250 ms OutQuart 淡到 0.8，走完摘掉', () => {
  const bars = new FlowBars()
  bars.press(0, 500)
  assert.deepEqual(bars.at(250), [{ id: 1, bottom: 0, height: 0.5, alpha: 1 }])
  assert.deepEqual(bars.at(700), [{ id: 1, bottom: 0, height: 1, alpha: 1 }], '按住超过流动时长：满一列')
  bars.release(1000, 500)
  const atRelease = bars.at(1000)[0]!
  assert.deepEqual([atRelease.bottom, atRelease.height, atRelease.alpha], [0, 1, 1])
  const mid = bars.at(1125)[0]!
  near(mid.bottom, 0.25)
  near(mid.alpha, 1 - 0.2 * (1 - 0.5 ** 4))
  const late = bars.at(1400)[0]!
  near(late.bottom, 0.8)
  near(late.alpha, 0.8)
  assert.equal(bars.at(1500).length, 0, '上移满一列：摘掉')
})

test('条：短按的高度定在松开那一刻；连按出几根各走各的；没按住的松开不动', () => {
  const bars = new FlowBars()
  bars.release(0, 500)
  assert.equal(bars.at(0).length, 0)
  bars.press(100, 500)
  bars.release(200, 500)
  bars.press(300, 500)
  const list = bars.at(400)
  assert.equal(list.length, 2)
  near(list[0]!.height, 0.2)
  near(list[0]!.bottom, 0.4)
  near(list[1]!.height, 0.2)
  assert.equal(list[1]!.bottom, 0)
  bars.clear()
  assert.equal(bars.at(400).length, 0)
})

test('时钟：暂停时停走，继续后接着走（不含暂停的那段）', () => {
  const clock = new FlowClock()
  clock.start(1000)
  assert.equal(clock.now(1500), 500)
  clock.stop(1500)
  assert.equal(clock.now(2500), 500)
  clock.start(3000)
  assert.equal(clock.now(3100), 600)
  clock.start(3200)
  assert.equal(clock.now(3300), 800, '已经在走时再 start 不重置（3000 起走，500 + 300）')
})
