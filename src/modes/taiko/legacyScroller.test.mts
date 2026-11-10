// 39j：旧版卷轴的纯逻辑（`legacyScroller.ts`）。期望值取官方公式的字面结果（`LegacyTaikoScroller.cs`、`DrawableTaikoRuleset.cs`，pinned-b11b274d），不由被测函数反算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Storyboard, StoryboardElement } from '../../storyboard/types.ts'
import { advanceScrollerOffset, countStoryboardSpritePaths, ScrollerPassState, scrollerBandHeight, scrollerPassingAt, scrollerShouldMount, scrollerTileCount } from './legacyScroller.ts'

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol

function sprite(path: string, layer = 'Background', kind: 'sprite' | 'animation' = 'sprite'): StoryboardElement {
  return { kind, layer, origin: 'Centre', path, initialPosition: { x: 0, y: 0 }, commands: {} as never, loops: [], frameCount: 1, frameDelayMs: 0, loopType: 'LoopForever' } as unknown as StoryboardElement
}
function board(layers: Record<string, StoryboardElement[]>): Pick<Storyboard, 'layers'> {
  return { layers: Object.entries(layers).map(([name, elements]) => ({ name, depth: 0, visibleWhenPassing: true, visibleWhenFailing: true, elements })) }
}
const distinct = (n: number, layer = 'Background'): StoryboardElement[] => Array.from({ length: n }, (_, i) => sprite(`img${i}.png`, layer))

// ── 挂载条件（DrawableTaikoRuleset.cs:55-66）──────────────────────────────────────────────────────

test('39j 卷轴挂载：非 Overlay 层里不同贴图路径 9 个挂、10 个不挂', () => {
  assert.equal(countStoryboardSpritePaths(board({ Background: distinct(9) })), 9)
  assert.equal(scrollerShouldMount(countStoryboardSpritePaths(board({ Background: distinct(9) }))), true)
  assert.equal(scrollerShouldMount(countStoryboardSpritePaths(board({ Background: distinct(10) }))), false)
})

test('39j 卷轴挂载：重复路径只算一个（跨层也去重）；动画元素计入；Overlay 层不计入；采样与视频不计入', () => {
  const dup = board({ Background: [sprite('a.png'), sprite('a.png'), sprite('b.png')], Foreground: [sprite('a.png', 'Foreground')] })
  assert.equal(countStoryboardSpritePaths(dup), 2)
  const withAnimation = board({ Background: [...distinct(9), sprite('anim', 'Background', 'animation')] })
  assert.equal(countStoryboardSpritePaths(withAnimation), 10, '9 个精灵 + 1 个动画 = 10')
  assert.equal(scrollerShouldMount(10), false)
  const overlay = board({ Background: distinct(9), Overlay: distinct(40).map((e, i) => ({ ...e, path: `over${i}.png` }) as StoryboardElement) })
  assert.equal(countStoryboardSpritePaths(overlay), 9, 'Overlay 层的元素不计')
  const nonSprite = board({ Background: [...distinct(9), { kind: 'sample', layer: 'Background', time: 0, path: 's.wav', volume: 100 } as StoryboardElement, { kind: 'video', startTime: 0, path: 'v.mp4', commands: {}, loops: [] } as unknown as StoryboardElement] })
  assert.equal(countStoryboardSpritePaths(nonSprite), 9)
})

test('39j 卷轴挂载：没有故事板按 0 个算、照挂', () => {
  assert.equal(countStoryboardSpritePaths(null), 0)
  assert.equal(scrollerShouldMount(0), true)
})

// ── 铺满与滚动（LegacyTaikoScroller.cs:55-90、DrawableTaikoRuleset.UpdateAfterChildren）──────────

test('39j 卷轴带高：游玩区顶边到播放场顶边再往下 1/20 播放场高', () => {
  assert.equal(scrollerBandHeight(135, 200), 135 + 10)
  assert.equal(scrollerBandHeight(0, 400), 20)
})

test('39j 卷轴铺满：瓦片总宽 ≥ 带宽的两倍（至少 2 块）', () => {
  assert.equal(scrollerTileCount(300, 1000), 7) // ceil(2000 / 300) = 7，7 × 300 = 2100 ≥ 2000
  assert.equal(scrollerTileCount(500, 1000), 4)
  assert.equal(scrollerTileCount(5000, 1000), 2, '比带宽还宽的瓦片也要 2 块，免得左缘进到带里露出缝')
  assert.equal(scrollerTileCount(0, 1000), 0)
})

test('39j 卷轴滚动：帧时间 dt 后偏移 = −dt × 0.1；暂停（dt = 0）不动；dt 为负时反向；倍速 1.5 时同样真实时间走 1.5 倍', () => {
  const W = 1000 // 瓦片宽，大到不触发换位
  assert.ok(near(advanceScrollerOffset(-300, 100, W), -310))
  assert.ok(near(advanceScrollerOffset(-300, 0, W), -300))
  assert.ok(near(advanceScrollerOffset(-300, -100, W), -290), '回退：反向滚动')
  // 倍速：游玩时钟的帧时间是真实时间 × 倍速（16 ms 真实时间 × 1.5 = 24 ms 游玩时间）
  const normal = advanceScrollerOffset(-300, 16 * 1, W) - -300
  const fast = advanceScrollerOffset(-300, 16 * 1.5, W) - -300
  assert.ok(near(fast, normal * 1.5), `${fast} 应为 ${normal} × 1.5`)
})

test('39j 卷轴滚动：滚出一端时整串平移补位，前后无缝——偏移始终在 (−瓦片宽, 0]，[偏移, 偏移 + 块数 × 瓦片宽] 始终盖住 [0, 带宽]', () => {
  const tile = 300
  const band = 1000
  const n = scrollerTileCount(tile, band)
  let offset = 0
  for (let i = 0; i < 400; i++) {
    offset = advanceScrollerOffset(offset, (i % 7) * 13 - 20, tile) // 正负帧时间交替
    assert.ok(offset > -tile - 1e-9 && offset <= 1e-9, `偏移 ${offset}`)
    assert.ok(offset <= 0 && offset + n * tile >= band, `第 ${i} 帧有缝：覆盖 [${offset}, ${offset + n * tile}]`)
  }
  // 平移补位前后：偏移相差正好一块宽（−299.9 − 0.2 → −300.1 → 归一为 −0.1，视觉上同一图案）
  const before = advanceScrollerOffset(-299.9, 0, tile)
  const after = advanceScrollerOffset(-299.9, 2, tile) // 再往左 0.2 → −300.1
  assert.ok(near(after, -0.1, 1e-9) && near(before, -299.9, 1e-9), `${before} → ${after}`)
})

test('39j 卷轴滚动：大步长（seek 一次跳很远）也归一，不留缝', () => {
  const o = advanceScrollerOffset(0, 123456, 300)
  assert.ok(o > -300 && o <= 0)
})

// ── 通过 / 失败（LegacyTaikoScroller.cs:36-50、:113-127）──────────────────────────────────────────

test('39j 卷轴通过 / 失败：还没有判定、命中画通过；未命中画失败；再命中一次切回通过；tick 类不影响连击的判定不参与（调用方不放进序列）', () => {
  assert.equal(scrollerPassingAt([], 1000), true)
  const seq = [{ timeMs: 1000, isHit: true }, { timeMs: 2000, isHit: false }, { timeMs: 3000, isHit: true }]
  assert.equal(scrollerPassingAt(seq, 1500), true)
  assert.equal(scrollerPassingAt(seq, 2500), false, 'Miss 之后切到失败')
  assert.equal(scrollerPassingAt(seq, 3500), true, '再命中一次切回通过')
  assert.equal(scrollerPassingAt(seq, 500), true, '回退到第一次判定之前：回到「还没有判定」')
  // 影响连击的判定之外的东西（鼓卷 tick 的命中 / 漏判）不在序列里，状态就不变
  assert.equal(scrollerPassingAt([{ timeMs: 2000, isHit: false }], 2600), false)
})

test('39j 卷轴通过 / 失败淡入淡出 200 ms：通过 → 失败时失败图线性淡入、通过图延迟 200 ms 消失；失败 → 通过时通过图立即显示、失败图线性淡出', () => {
  const s = new ScrollerPassState()
  assert.deepEqual({ ...s.update(true, 0) }, { passAlpha: 1, failAlpha: 0 })
  // 1000 ms 处通过 → 失败
  const a0 = s.update(false, 1000)
  assert.ok(near(a0.failAlpha, 0) && a0.passAlpha === 1)
  const a100 = s.update(false, 1100)
  assert.ok(near(a100.failAlpha, 0.5) && a100.passAlpha === 1, `${JSON.stringify(a100)}：失败图淡入一半，通过图仍在`)
  const a199 = s.update(false, 1199)
  assert.ok(a199.passAlpha === 1)
  const a200 = s.update(false, 1200)
  assert.ok(near(a200.failAlpha, 1) && a200.passAlpha === 0, `${JSON.stringify(a200)}：200 ms 后通过图消失`)
  // 3000 ms 处失败 → 通过
  const b0 = s.update(true, 3000)
  assert.ok(b0.passAlpha === 1 && near(b0.failAlpha, 1), `${JSON.stringify(b0)}：通过图立即显示，失败图从 1 起`)
  const b100 = s.update(true, 3100)
  assert.ok(b100.passAlpha === 1 && near(b100.failAlpha, 0.5))
  const b200 = s.update(true, 3200)
  assert.ok(b200.passAlpha === 1 && near(b200.failAlpha, 0))
})

test('39j 卷轴通过 / 失败淡入淡出：淡入进行到一半又切回通过，失败图从当时的透明度起淡出', () => {
  const s = new ScrollerPassState()
  s.update(true, 0)
  s.update(false, 1000)
  const mid = s.update(false, 1100) // fail 0.5
  assert.ok(near(mid.failAlpha, 0.5))
  const back = s.update(true, 1100)
  assert.ok(back.passAlpha === 1 && near(back.failAlpha, 0.5))
  assert.ok(near(s.update(true, 1200).failAlpha, 0.25), '200 ms 内 0.5 → 0，100 ms 处 0.25')
})
