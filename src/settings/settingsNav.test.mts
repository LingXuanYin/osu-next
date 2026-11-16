// 123（E-09、E-13）：设置页侧栏的「当前分区」判定与点击跳转的滚动曲线（纯函数）。
// 出处：官方 `SectionsContainer.cs`（`pinned-b11b274d`）与 `ScrollContainer.cs`（`pinned-framework-2026.629.0`），行号见 `settingsNav.ts`。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SCROLL_DECAY_PER_MS,
  SECTION_CENTRE_RATIO,
  currentSectionId,
  scrollTargetForSection,
  stepScrollToward,
  type SectionBox,
} from './settingsNav.ts'

const sections: SectionBox[] = [
  { id: 'general', top: 60, height: 400 },
  { id: 'skin', top: 460, height: 300 },
  { id: 'input', top: 760, height: 500 },
  { id: 'audio', top: 1260, height: 600 },
]

test('跳转目标：分区顶落在固定页头下方 10% 可视高度处，夹在 [0, maxScroll]', () => {
  const fixed = 50
  const viewport = 650
  const displayable = viewport - fixed
  assert.equal(SECTION_CENTRE_RATIO, 0.1)
  // skin 顶 460：460 - 50 - 60 = 350
  assert.equal(scrollTargetForSection(460, fixed, viewport, 5000), 460 - fixed - displayable * 0.1)
  // 第一个分区的目标会是负数 → 夹到 0
  assert.equal(scrollTargetForSection(60, fixed, viewport, 5000), 0)
  // 比最大滚动量还大 → 夹到 maxScroll（官方 `ScrollToEnd`）
  assert.equal(scrollTargetForSection(1260, fixed, viewport, 400), 400)
})

test('当前分区：滚到顶是第一个，滚到底是最后一个', () => {
  assert.equal(currentSectionId(sections, 0, 1000, 50, 650), 'general')
  assert.equal(currentSectionId(sections, 1000, 1000, 50, 650), 'audio')
})

test('当前分区：中间位置取「顶已经越过判定线」的最后一个', () => {
  const fixed = 50
  const viewport = 650
  const centre = fixed + (viewport - fixed) * 0.1 + Math.min(300 / 2, (viewport - fixed) * 0.05)
  // 刚好把 skin 的顶滚到判定线上：选中 skin
  assert.equal(currentSectionId(sections, 460 - centre, 2000, fixed, viewport), 'skin')
  // 差 1px 还没到：仍是 general
  assert.equal(currentSectionId(sections, 460 - centre - 1, 2000, fixed, viewport), 'general')
  // 点击跳转到 input 的目标位置时，input 就是当前分区
  const target = scrollTargetForSection(760, fixed, viewport, 2000)
  assert.equal(currentSectionId(sections, target, 2000, fixed, viewport), 'input')
})

test('当前分区：没有分区可选时返回 null', () => {
  assert.equal(currentSectionId([], 0, 0, 50, 650), null)
})

test('滚动曲线：每毫秒按 exp(-0.01) 趋近目标，约 230 ms 走完 90%（官方 DistanceDecayJump = 0.01）', () => {
  assert.equal(SCROLL_DECAY_PER_MS, 0.01)
  let current = 0
  const target = 1000
  let t = 0
  while (t < 230) {
    current = stepScrollToward(current, target, 1)
    t += 1
  }
  assert.ok(Math.abs((current - 0) / target - 0.9) < 0.005, `230 ms 后走完 ${(current / target).toFixed(3)}`)
  // 不依赖帧率：一步走 230 ms 与一毫秒一步走 230 步结果一致
  assert.ok(Math.abs(stepScrollToward(0, target, 230) - current) < 1e-6)
})

test('滚动曲线：离目标不到半像素就直接落到目标，不空转', () => {
  assert.equal(stepScrollToward(999.7, 1000, 16), 1000)
  assert.equal(stepScrollToward(1000, 1000, 16), 1000)
  assert.equal(stepScrollToward(0, 1000, 0), 0)
})
