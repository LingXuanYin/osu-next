import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normaliseComboColour } from './hspaColour.ts'

// 期望值按官方公式（`osu.Game/Graphics/HSPAColour.cs` + `DrawableHitObject.cs:579`）独立手算
// （见 39 号票最终报告），不是从被测实现里抄出来的。

test('amount=0：颜色不变（lerp 系数为 0）', () => {
  assert.deepEqual(normaliseComboColour({ r: 10, g: 10, b: 10 }, 0), { r: 10, g: 10, b: 10 })
})

test('amount=1：完全落在感知亮度 P=0.6 的目标色上——灰阶色这种情况下就是 0.6*255 取整', () => {
  assert.deepEqual(normaliseComboColour({ r: 10, g: 10, b: 10 }, 1), { r: 153, g: 153, b: 153 })
})

test('amount=0.2（官方默认值）：灰阶暗色被朝目标亮度拉亮', () => {
  assert.deepEqual(normaliseComboColour({ r: 10, g: 10, b: 10 }, 0.2), { r: 39, g: 39, b: 39 })
})

test('amount=0.2：已饱和的纯红色，目标色越界被夹到 255，观察不到变化', () => {
  assert.deepEqual(normaliseComboColour({ r: 255, g: 0, b: 0 }, 0.2), { r: 255, g: 0, b: 0 })
})

test('amount=0.2：一般彩色输入（非灰阶、非饱和边界）', () => {
  assert.deepEqual(normaliseComboColour({ r: 200, g: 50, b: 80 }, 0.2), { r: 211, g: 53, b: 85 })
})

test('输出分量恒落在 0..255 整数范围内', () => {
  const samples = [
    { r: 0, g: 0, b: 0 },
    { r: 255, g: 255, b: 255 },
    { r: 128, g: 64, b: 200 },
  ]
  for (const sample of samples) {
    for (const amount of [0, 0.2, 0.5, 1]) {
      const out = normaliseComboColour(sample, amount)
      for (const channel of [out.r, out.g, out.b]) {
        assert.ok(Number.isInteger(channel) && channel >= 0 && channel <= 255, `${JSON.stringify(sample)} @ ${amount} -> ${JSON.stringify(out)}`)
      }
    }
  }
})
