import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  columnPressOverlayAlpha,
  columnReleaseOverlayAlpha,
  explosionAlpha,
  keyPressBackgroundAlpha,
  keyPressBottomIconT,
  keyPressFlashWeight,
  keyPressLineT,
  keyPressTopIconScale,
  keyReleaseBackgroundAlpha,
  keyReleaseBottomIconT,
  keyReleaseLineT,
  keyReleaseTopIconScale,
  argonGlowAlpha,
  argonGlowRadius,
} from './argonCurves.ts'

// 期望值一律写字面量，算式写在旁边的注释里；不 import 生产模块的常数或缓动来算期望。
// 记号：OutQuint(t) = 1 − (1 − t)^5，OutQuint(0.5) = 1 − 1/32 = 0.96875；Out(t) = t × (2 − t)，
// Out(0.25) = 0.4375，Out(0.5) = 0.75，Out(0.75) = 0.9375。
// 灰线与下图标的颜色用「白色权重」w（0 = 灰/强调色，1 = 白），释放时 w 从起点值降到 0。

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: got ${actual}, want ${expected}`)
}

test('键区背景 alpha（按下）：70 ms 内 OutQuint 从 from 到 1；1 保持到 200 ms（Then 等整条序列含 200 ms 的闪色）；200–700 ms 线性到 0.8', () => {
  // 官方 `ArgonKeyArea.cs:191-195`：`background.FlashColour(…, 200).FadeTo(1, 70, OutQuint).Then().FadeTo(0.8, 500)`。
  // FlashColour 与 FadeTo 同在一条 TransformSequence 里、同时起算；`Then()` 把后续起点推到序列里所有变换的最晚结束时刻（框架 `TransformSequence.cs:359-377`，
  // `endTime = max(currentTime, lastEndTime)`），即闪色的 200 ms，不是 FadeTo 的 70 ms。
  near(keyPressBackgroundAlpha(0, 0), 0, '起点（from = 0）')
  near(keyPressBackgroundAlpha(35, 0), 0.96875, '段一中点：0 + 1 × OutQuint(0.5)')
  near(keyPressBackgroundAlpha(70, 0), 1, '段一终点')
  near(keyPressBackgroundAlpha(150, 0), 1, '70–200 ms 保持 1（FadeTo(0.8) 还没起算）')
  near(keyPressBackgroundAlpha(200, 0), 1, '段二起点：闪色结束的 200 ms')
  near(keyPressBackgroundAlpha(450, 0), 0.9, '段二中点：1 − 0.2 × 250/500')
  near(keyPressBackgroundAlpha(570, 0), 0.852, '1 − 0.2 × 370/500')
  near(keyPressBackgroundAlpha(700, 0), 0.8, '段二终点：1 − 0.2 × 500/500')
  near(keyPressBackgroundAlpha(2000, 0), 0.8, '超时后保持 0.8')
  near(keyPressBackgroundAlpha(35, 0.5), 0.984375, '从 0.5 起的段一中点：0.5 + 0.5 × 0.96875')
  near(keyPressBackgroundAlpha(-10, 0.5), 0.5, '负时间按 0 处理')
})

test('键区闪色权重：200 ms 内 OutQuint 从 1 降到 0', () => {
  near(keyPressFlashWeight(0), 1, '起点：1 − OutQuint(0)')
  near(keyPressFlashWeight(100), 0.03125, '中点：1 − OutQuint(0.5) = 1 − 0.96875')
  near(keyPressFlashWeight(200), 0, '终点：1 − OutQuint(1)')
  near(keyPressFlashWeight(300), 0, '超时后')
})

test('灰线进度（按下）：70 ms 内 OutQuint 从 0 到 1（颜色 = lerp(事件时刻的颜色, 白, p)）', () => {
  near(keyPressLineT(0), 0, '起点')
  near(keyPressLineT(35), 0.96875, '中点：OutQuint(0.5)')
  near(keyPressLineT(70), 1, '终点')
  near(keyPressLineT(500), 1, '超时后')
})

test('上图标缩放（按下）：70 ms 内 OutQuint 从 from 到 0.9', () => {
  near(keyPressTopIconScale(0, 1), 1, '起点（from = 1）')
  near(keyPressTopIconScale(35, 1), 0.903125, '中点：1 + (0.9 − 1) × 0.96875')
  near(keyPressTopIconScale(70, 1), 0.9, '终点')
  near(keyPressTopIconScale(500, 1), 0.9, '超时后')
  near(keyPressTopIconScale(35, 0.5), 0.8875, '从 0.5 起的中点：0.5 + (0.9 − 0.5) × 0.96875')
})

test('下图标颜色进度（按下）：70 ms 内 OutQuint 从 0 到 1（颜色 = lerp(事件时刻的颜色, 白, p)）', () => {
  near(keyPressBottomIconT(0), 0, '起点')
  near(keyPressBottomIconT(35), 0.96875, '中点：OutQuint(0.5)')
  near(keyPressBottomIconT(70), 1, '终点')
  near(keyPressBottomIconT(500), 1, '超时后')
})

test('键区背景 alpha（松开）：50 ms 内 OutQuint 到 0.3，之后 800 ms OutQuint 淡到 0', () => {
  near(keyReleaseBackgroundAlpha(0, 1), 1, '起点（from = 1）')
  near(keyReleaseBackgroundAlpha(25, 1), 0.321875, '段一中点：1 + (0.3 − 1) × 0.96875')
  near(keyReleaseBackgroundAlpha(50, 1), 0.3, '段一终点')
  near(keyReleaseBackgroundAlpha(450, 1), 0.009375, '段二中点：0.3 × (1 − OutQuint(0.5))')
  near(keyReleaseBackgroundAlpha(850, 1), 0, '段二终点：0.3 × (1 − 1)')
  near(keyReleaseBackgroundAlpha(2000, 1), 0, '超时后')
  near(keyReleaseBackgroundAlpha(25, 0.5), 0.30625, '从 0.5 起的段一中点：0.5 + (0.3 − 0.5) × 0.96875')
})

test('灰线进度（松开）：800 ms 内 OutQuint 从 0 到 1（颜色 = lerp(释放时的颜色, 灰, p)）', () => {
  near(keyReleaseLineT(0), 0, '起点')
  near(keyReleaseLineT(400), 0.96875, '中点：OutQuint(0.5)')
  near(keyReleaseLineT(800), 1, '终点')
  near(keyReleaseLineT(1000), 1, '超时后')
})

test('上图标缩放（松开）：200 ms 内 OutQuint 从 from 回到 1', () => {
  near(keyReleaseTopIconScale(0, 0.9), 0.9, '起点（from = 0.9，即按下后的值）')
  near(keyReleaseTopIconScale(100, 0.9), 0.996875, '中点：0.9 + 0.1 × 0.96875')
  near(keyReleaseTopIconScale(100, 0.8), 0.99375, '从 0.8 起的中点：0.8 + 0.2 × 0.96875')
  near(keyReleaseTopIconScale(200, 0.9), 1, '终点')
  near(keyReleaseTopIconScale(300, 0.9), 1, '超时后')
})

test('下图标颜色进度（松开）：800 ms 内 OutQuint 从 0 到 1（颜色 = lerp(释放时的颜色, 强调色, p)）', () => {
  near(keyReleaseBottomIconT(0), 0, '起点')
  near(keyReleaseBottomIconT(400), 0.96875, '中点：OutQuint(0.5)')
  near(keyReleaseBottomIconT(800), 1, '终点')
  near(keyReleaseBottomIconT(1000), 1, '超时后')
})

test('列背景按下叠层：50 ms 内 OutQuint 到 1，之后 250 ms OutQuint 到 0.5', () => {
  near(columnPressOverlayAlpha(0, 0), 0, '起点（from = 0）')
  near(columnPressOverlayAlpha(25, 0), 0.96875, '段一中点：0 + 1 × OutQuint(0.5)')
  near(columnPressOverlayAlpha(50, 0), 1, '段一终点 = 段二起点')
  near(columnPressOverlayAlpha(175, 0), 0.515625, '段二中点：1 − 0.5 × OutQuint(0.5) = 1 − 0.484375')
  near(columnPressOverlayAlpha(300, 0), 0.5, '段二终点')
  near(columnPressOverlayAlpha(1000, 0), 0.5, '超时后保持 0.5')
  near(columnPressOverlayAlpha(25, 0.5), 0.984375, '从 0.5 起的段一中点：0.5 + 0.5 × 0.96875')
})

test('列背景松开叠层：250 ms 内 OutQuint 从 from 到 0', () => {
  near(columnReleaseOverlayAlpha(0, 0.5), 0.5, '起点（from = 0.5）')
  near(columnReleaseOverlayAlpha(125, 0.5), 0.015625, '中点：0.5 × (1 − OutQuint(0.5))')
  near(columnReleaseOverlayAlpha(125, 1), 0.03125, '从 1 起的中点：1 × (1 − OutQuint(0.5))')
  near(columnReleaseOverlayAlpha(250, 0.5), 0, '终点')
  near(columnReleaseOverlayAlpha(1000, 0.5), 0, '超时后')
})

test('爆点 alpha（游玩时钟）：200 ms 内 Out 从 1 到 0', () => {
  near(explosionAlpha(0), 1, '起点')
  near(explosionAlpha(50), 0.5625, '1/4 处：1 − Out(0.25) = 1 − 0.4375')
  near(explosionAlpha(100), 0.25, '中点：1 − Out(0.5) = 1 − 0.75')
  near(explosionAlpha(150), 0.0625, '3/4 处：1 − Out(0.75) = 1 − 0.9375')
  near(explosionAlpha(200), 0, '终点（生命周期 200，PoolableHitExplosion.cs:16）')
  near(explosionAlpha(250), 0, '超时后')
})

// 光晕（A2）。期望值写字面量。曲线 from + (to − from) × OutQuint(min(1, t/d))，按下 d = 70，松开 d = 800。
// 按下的起点取 0 = 从未按过的初始状态（EdgeEffect 的 Radius 默认 0，Colour 是 SRGBColour 包住的 Color4 默认值，alpha 0）。
// 按完一次再按，起点是上次松开的目标值，由调用方传入 from，函数内不记状态。
// 松开的半径起点取 40，而不是按下的目标：topIcon 的按下目标与松开目标同为 20，取 20 会得到平线，40 让三条曲线都可见。
// 松开的 alpha 起点取按下的目标（0.4 / 0.1 / 0.2），这是按完之后、松开前的真实状态（光晕没有 hold 阶段）。
// OutQuint(0.5) = 0.96875；OutQuint(1) = 1。

test('光晕 · 按下 · hitTargetLine：半径 0 → 20，alpha 0 → 0.4，70 ms（ArgonKeyArea.cs:198-203）', () => {
  near(argonGlowRadius('hitTargetLine', 'press', 0, 0), 0, '半径起点（from = 0）')
  near(argonGlowRadius('hitTargetLine', 'press', 35, 0), 19.375, '半径中点：0 + 20 × 0.96875')
  near(argonGlowRadius('hitTargetLine', 'press', 70, 0), 20, '半径终点')
  near(argonGlowRadius('hitTargetLine', 'press', 500, 0), 20, '半径超时后')
  near(argonGlowAlpha('hitTargetLine', 'press', 0, 0), 0, 'alpha 起点（from = 0）')
  near(argonGlowAlpha('hitTargetLine', 'press', 35, 0), 0.3875, 'alpha 中点：0 + 0.4 × 0.96875')
  near(argonGlowAlpha('hitTargetLine', 'press', 70, 0), 0.4, 'alpha 终点')
  near(argonGlowAlpha('hitTargetLine', 'press', 500, 0), 0.4, 'alpha 超时后')
})

test('光晕 · 按下 · topIcon：半径 0 → 20，alpha 0 → 0.1，70 ms（ArgonKeyArea.cs:206-211）', () => {
  near(argonGlowRadius('topIcon', 'press', 0, 0), 0, '半径起点（from = 0）')
  near(argonGlowRadius('topIcon', 'press', 35, 0), 19.375, '半径中点：0 + 20 × 0.96875')
  near(argonGlowRadius('topIcon', 'press', 70, 0), 20, '半径终点')
  near(argonGlowRadius('topIcon', 'press', 500, 0), 20, '半径超时后')
  near(argonGlowAlpha('topIcon', 'press', 0, 0), 0, 'alpha 起点（from = 0）')
  near(argonGlowAlpha('topIcon', 'press', 35, 0), 0.096875, 'alpha 中点：0 + 0.1 × 0.96875')
  near(argonGlowAlpha('topIcon', 'press', 70, 0), 0.1, 'alpha 终点')
  near(argonGlowAlpha('topIcon', 'press', 500, 0), 0.1, 'alpha 超时后')
})

test('光晕 · 按下 · bottomCircle：半径 0 → 60，alpha 0 → 0.2，70 ms（ArgonKeyArea.cs:217-222，三个圆同值）', () => {
  near(argonGlowRadius('bottomCircle', 'press', 0, 0), 0, '半径起点（from = 0）')
  near(argonGlowRadius('bottomCircle', 'press', 35, 0), 58.125, '半径中点：0 + 60 × 0.96875')
  near(argonGlowRadius('bottomCircle', 'press', 70, 0), 60, '半径终点')
  near(argonGlowRadius('bottomCircle', 'press', 500, 0), 60, '半径超时后')
  near(argonGlowAlpha('bottomCircle', 'press', 0, 0), 0, 'alpha 起点（from = 0）')
  near(argonGlowAlpha('bottomCircle', 'press', 35, 0), 0.19375, 'alpha 中点：0 + 0.2 × 0.96875')
  near(argonGlowAlpha('bottomCircle', 'press', 70, 0), 0.2, 'alpha 终点')
  near(argonGlowAlpha('bottomCircle', 'press', 500, 0), 0.2, 'alpha 超时后')
})

test('光晕 · 松开 · hitTargetLine：半径 40 → 25，alpha 0.4 → 0，800 ms（ArgonKeyArea.cs:250-255，:234）', () => {
  near(argonGlowRadius('hitTargetLine', 'release', 0, 40), 40, '半径起点（from = 40）')
  near(argonGlowRadius('hitTargetLine', 'release', 400, 40), 25.46875, '半径中点：40 + (25 − 40) × 0.96875')
  near(argonGlowRadius('hitTargetLine', 'release', 800, 40), 25, '半径终点')
  near(argonGlowRadius('hitTargetLine', 'release', 1000, 40), 25, '半径超时后')
  near(argonGlowAlpha('hitTargetLine', 'release', 0, 0.4), 0.4, 'alpha 起点（from = 0.4，按下的目标）')
  near(argonGlowAlpha('hitTargetLine', 'release', 400, 0.4), 0.0125, 'alpha 中点：0.4 × (1 − 0.96875)')
  near(argonGlowAlpha('hitTargetLine', 'release', 800, 0.4), 0, 'alpha 终点')
  near(argonGlowAlpha('hitTargetLine', 'release', 1000, 0.4), 0, 'alpha 超时后')
})

test('光晕 · 松开 · topIcon：半径 40 → 20，alpha 0.1 → 0，800 ms（ArgonKeyArea.cs:242-247，:234）', () => {
  near(argonGlowRadius('topIcon', 'release', 0, 40), 40, '半径起点（from = 40）')
  near(argonGlowRadius('topIcon', 'release', 400, 40), 20.625, '半径中点：40 + (20 − 40) × 0.96875')
  near(argonGlowRadius('topIcon', 'release', 800, 40), 20, '半径终点')
  near(argonGlowRadius('topIcon', 'release', 1000, 40), 20, '半径超时后')
  near(argonGlowAlpha('topIcon', 'release', 0, 0.1), 0.1, 'alpha 起点（from = 0.1，按下的目标）')
  near(argonGlowAlpha('topIcon', 'release', 400, 0.1), 0.003125, 'alpha 中点：0.1 × (1 − 0.96875)')
  near(argonGlowAlpha('topIcon', 'release', 800, 0.1), 0, 'alpha 终点')
  near(argonGlowAlpha('topIcon', 'release', 1000, 0.1), 0, 'alpha 超时后')
})

test('光晕 · 松开 · bottomCircle：半径 40 → 30，alpha 0.2 → 0，800 ms（ArgonKeyArea.cs:261-266，:234）', () => {
  near(argonGlowRadius('bottomCircle', 'release', 0, 40), 40, '半径起点（from = 40）')
  near(argonGlowRadius('bottomCircle', 'release', 400, 40), 30.3125, '半径中点：40 + (30 − 40) × 0.96875')
  near(argonGlowRadius('bottomCircle', 'release', 800, 40), 30, '半径终点')
  near(argonGlowRadius('bottomCircle', 'release', 1000, 40), 30, '半径超时后')
  near(argonGlowAlpha('bottomCircle', 'release', 0, 0.2), 0.2, 'alpha 起点（from = 0.2，按下的目标）')
  near(argonGlowAlpha('bottomCircle', 'release', 400, 0.2), 0.00625, 'alpha 中点：0.2 × (1 − 0.96875)')
  near(argonGlowAlpha('bottomCircle', 'release', 800, 0.2), 0, 'alpha 终点')
  near(argonGlowAlpha('bottomCircle', 'release', 1000, 0.2), 0, 'alpha 超时后')
})

test('光晕 · 中途反向：按下到 35 ms 时松开，松开从当前值起算，不从固定目标起算', () => {
  // 按下中点：半径 0 + 20 × 0.96875 = 19.375；alpha 0 + 0.4 × 0.96875 = 0.3875。
  near(argonGlowRadius('hitTargetLine', 'press', 35, 0), 19.375, '反向时刻的半径（按下中点）')
  near(argonGlowAlpha('hitTargetLine', 'press', 35, 0), 0.3875, '反向时刻的 alpha（按下中点）')
  // 松开从 19.375 起算：中点 19.375 + (25 − 19.375) × 0.96875 = 19.375 + 5.44921875 = 24.82421875。
  // 若误从按下目标 20 起算，中点会是 20 + (25 − 20) × 0.96875 = 24.84375。
  near(argonGlowRadius('hitTargetLine', 'release', 0, 19.375), 19.375, '松开起点 = 反向时的半径')
  near(argonGlowRadius('hitTargetLine', 'release', 400, 19.375), 24.82421875, '松开中点（从当前值起算）')
  // alpha：0.3875 × (1 − 0.96875) = 0.3875 × 0.03125 = 0.012109375。
  near(argonGlowAlpha('hitTargetLine', 'release', 0, 0.3875), 0.3875, '松开起点 = 反向时的 alpha')
  near(argonGlowAlpha('hitTargetLine', 'release', 400, 0.3875), 0.012109375, '松开中点（从当前值起算）')
})
