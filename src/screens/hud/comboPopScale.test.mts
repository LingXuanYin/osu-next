// 343 第 2 处：连击弹跳「此刻的缩放」从动画自己的进度算，不读样式。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { popScaleNow } from './comboPopScale.ts'

/** 只带 `effect.getComputedTiming()` 的假动画。`progress` 是缓动之后的进度；null 表示动画此刻不作用于元素。 */
function fakeAnimation(progress: number | null): Animation {
  return { effect: { getComputedTiming: () => ({ progress }) } } as unknown as Animation
}

test('343：从未弹过（没有动画）：缩放为 1，与改前 transform 为 none 时一致', () => {
  assert.equal(popScaleNow(null, 1.3), 1)
})

test('343：动画已结束或已取消（进度为 null，不再作用于元素）：缩放为 1', () => {
  assert.equal(popScaleNow(fakeAnimation(null), 1.3), 1)
})

test('343：刚起步（进度 0，backwards 填充已作用）：缩放就是这段弹跳的起点', () => {
  assert.equal(popScaleNow(fakeAnimation(0), 1.3), 1.3)
  assert.equal(popScaleNow(fakeAnimation(0), 0.6), 0.6)
})

test('343：走完（进度 1）：缩放回到 1', () => {
  assert.equal(popScaleNow(fakeAnimation(1), 1.3), 1)
})

test('343：中途：起点与 1 之间按缓动后的进度插值（scale(a) → scale(1) 的关键帧插值就是线性的）', () => {
  assert.ok(Math.abs(popScaleNow(fakeAnimation(0.5), 1.2) - 1.1) < 1e-12)
  assert.ok(Math.abs(popScaleNow(fakeAnimation(0.25), 0.6) - 0.7) < 1e-12)
})

test('343：被打断的那一刻：此刻的缩放是动画走到的值（与改前读 transform 的结果一致），下一次弹跳从它起步', () => {
  // 起点 1.1 的弹跳走到缓动进度 0.4：此刻缩放 1.1 + (1 − 1.1) × 0.4 = 1.06。
  assert.ok(Math.abs(popScaleNow(fakeAnimation(0.4), 1.1) - 1.06) < 1e-12)
})
