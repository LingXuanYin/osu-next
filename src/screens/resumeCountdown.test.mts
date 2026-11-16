// 121（C-03、C-07）：恢复确认门的时间线与版式。期望值逐条取自官方常数（pinned-b11b274d）：
//   `DelayedResumeOverlay.cs`（倒数门）、`ResumeOverlay.cs` / `OsuResumeOverlay.cs`（点击门），
//   以及各模式的 PlayfieldAdjustmentContainer（门挂在 `DrawableRuleset.cs:192-196` 的 `CreatePlayfieldAdjustmentContainer()` 里）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RESUME_COUNTDOWN_COMPLETE_MS,
  osuResumeLayout,
  resumeCountdownFrame,
  resumeCountdownLayout,
  resumeCountdownPopOut,
} from './resumeCountdown.ts'

const near = (actual: number, expected: number, message: string, eps = 1e-6): void =>
  assert.ok(Math.abs(actual - expected) < eps, `${message}：${actual} ≠ ${expected}`)

test('数字在 200 / 866.7 / 1533.3 ms 换档，2200 ms 数到 0 放行（countdownStartTime = now + 200，countdown_time 2000，total_count 3）', () => {
  assert.equal(resumeCountdownFrame(0).count, null, '出现时还没开始数，数字为空（`countdownText.Text = string.Empty`）')
  assert.equal(resumeCountdownFrame(199).count, null)
  assert.equal(resumeCountdownFrame(200).count, 3)
  assert.equal(resumeCountdownFrame(866).count, 3)
  assert.equal(resumeCountdownFrame(867).count, 2)
  assert.equal(resumeCountdownFrame(1533).count, 2)
  assert.equal(resumeCountdownFrame(1534).count, 1)
  assert.equal(resumeCountdownFrame(2199).count, 1)
  assert.equal(resumeCountdownFrame(2199).complete, false)
  assert.equal(resumeCountdownFrame(2200).count, 0)
  assert.equal(resumeCountdownFrame(2200).complete, true)
  assert.equal(RESUME_COUNTDOWN_COMPLETE_MS, 2200)
})

test('进度环随时间走满；开始前为 0', () => {
  near(resumeCountdownFrame(100).progress, 0, '开始前')
  near(resumeCountdownFrame(1200).progress, 0.5, '一半')
  near(resumeCountdownFrame(5000).progress, 1, '走满后不超过 1')
})

test('整门透明度 = 0.2 + 0.8 × count / 3，开始前保持 1（PopIn 的 `this.FadeIn()`）', () => {
  near(resumeCountdownFrame(50).gateAlpha, 1, '开始前')
  near(resumeCountdownFrame(300).gateAlpha, 1, '3')
  near(resumeCountdownFrame(900).gateAlpha, 0.2 + 0.8 * (2 / 3), '2')
  near(resumeCountdownFrame(1600).gateAlpha, 0.2 + 0.8 * (1 / 3), '1')
  near(resumeCountdownFrame(2200).gateAlpha, 0.2, '0')
})

test('弹出：外圆 0→1（200 OutQuint），内圆 0→1（400 OutElasticHalf），数字与环 50 ms 后线性 100 ms 淡入', () => {
  near(resumeCountdownFrame(0).outerScale, 0, '外圆起点')
  near(resumeCountdownFrame(100).outerScale, 0.96875, '外圆中点 OutQuint(0.5)')
  near(resumeCountdownFrame(0).innerScale, 0, '内圆起点')
  near(resumeCountdownFrame(100).innerScale, 1.153, '内圆 1/4 处 OutElasticHalf(0.25)（过冲）', 1e-3)
  near(resumeCountdownFrame(200).innerScale, 0.9841, '内圆 1/2 处 OutElasticHalf(0.5)', 1e-3)
  near(resumeCountdownFrame(400).innerScale, 1, '内圆终点')
  near(resumeCountdownFrame(40).componentsAlpha, 0, '50 ms 之前')
  near(resumeCountdownFrame(100).componentsAlpha, 0.5, '淡入中点')
  near(resumeCountdownFrame(150).componentsAlpha, 1, '淡入终点')
})

test('每换一档：数字 0.25→1（200 OutQuint）；外圆延迟 25 ms 线性涨到 1.05（100 ms）再 Out 回 1（200 ms）；底色闪 Background3 后 400 ms Out 回落', () => {
  const c2 = 200 + 2000 / 3 // 「2」出现的时刻
  near(resumeCountdownFrame(c2 + 100).textScale, 0.25 + 0.75 * 0.96875, '数字缩放中点')
  near(resumeCountdownFrame(c2 + 300).textScale, 1, '数字缩放终点')
  near(resumeCountdownFrame(c2 + 10).outerScale, 1, '延迟 25 ms 之内不动')
  near(resumeCountdownFrame(c2 + 75).outerScale, 1.025, '线性涨到一半')
  near(resumeCountdownFrame(c2 + 225).outerScale, 1.05 - 0.05 * 0.75, '回落中点 Out(0.5) = 0.75')
  near(resumeCountdownFrame(c2 + 400).outerScale, 1, '回落结束')
  near(resumeCountdownFrame(c2).flash, 1, '闪色起点')
  near(resumeCountdownFrame(c2 + 200).flash, 0.25, '闪色中点 1 − Out(0.5)')
  near(resumeCountdownFrame(c2 + 500).flash, 0, '闪色结束')
})

test('数完之后：环 300 ms OutQuint 放大到 2 并淡出', () => {
  const start = resumeCountdownPopOut(0)
  near(start.ringScale, 1, '起点缩放')
  near(start.ringAlpha, 1, '起点透明度')
  const mid = resumeCountdownPopOut(150)
  near(mid.ringScale, 1.96875, '中点缩放')
  near(mid.ringAlpha, 0.03125, '中点透明度')
  const end = resumeCountdownPopOut(300)
  near(end.ringScale, 2, '终点缩放')
  near(end.ringAlpha, 0, '终点透明度')
})

test('倒数门的位置与单位：mania 屏幕居中、1 单位 = s1；taiko 在游玩带中线；catch 在可玩区中心、× 0.65', () => {
  // mania：DrawSizePreservingFillContainer(1024×768, Minimum)
  assert.deepEqual(resumeCountdownLayout('mania', 1280, 720), { cx: 640, cy: 360, unit: 0.9375 })
  // taiko：Y = 135/480，带高 200，Scale = H/768（16:9 在宽高比范围内）
  const taiko = resumeCountdownLayout('taiko', 1280, 720)
  near(taiko.unit, 0.9375, 'taiko 1280×720 单位')
  near(taiko.cy, 296.25, 'taiko 1280×720 中线')
  near(taiko.cx, 640, 'taiko 水平居中')
  const taiko43 = resumeCountdownLayout('taiko', 1024, 768)
  near(taiko43.unit, 1, 'taiko 4:3 单位')
  near(taiko43.cy, 316, 'taiko 4:3 中线')
  // 超宽：相对高度按宽高比放大后封顶 1/3
  const taikoWide = resumeCountdownLayout('taiko', 2560, 1080)
  near(taikoWide.unit, 1.8, 'taiko 2560×1080 单位')
  near(taikoWide.cy, 483.75, 'taiko 2560×1080 中线')
  // catch：可玩区 819.2 宽 / 512 = 1.6 单位，再 × 0.65（`DrawableCatchRuleset.cs:58`）；中心在 H/2 + 38.4 s1
  const katch = resumeCountdownLayout('catch', 1280, 720)
  near(katch.unit, 1.6 * 0.9375 * 0.65, 'catch 单位')
  near(katch.cy, 396, 'catch 中心')
  near(katch.cx, 640, 'catch 水平居中')
})

test('点击门：osu! 游玩区单位 = min(W, 4H/3) × 0.8 / 512；提示字顶在游玩区 0.4 处', () => {
  const l = osuResumeLayout(1280, 720)
  near(l.unit, 1.5, '1280×720 单位')
  near(l.messageTop, 302.4, '1280×720 提示字顶')
  const l43 = osuResumeLayout(1024, 768)
  near(l43.unit, 1.6, '1024×768 单位')
  near(l43.messageTop, 384 - 38.4 * 1.6, '1024×768 提示字顶')
})
