import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRevealMachine, panelStripRect, pickPanelBackgroundDifficulty } from './songSelectBackground.ts'
import type { RevealEffect } from './songSelectBackground.ts'

const DOWN_ON_SCREEN = { eligible: true, isTouch: false, absoluteScrolling: false }

// 进 revealed：主内容宽与缩放到 1.2（600 ms OutQuint）、淡出（200 ms OutQuint）、页脚隐藏、模糊归 0
// （SongSelect.cs:976-986；模糊过渡 800 ms OutQuint 见 BackgroundScreenBeatmap.cs:202）。
const ENTER_REVEAL: RevealEffect[] = [
  { kind: 'content', widthRatio: 1.2, scale: 1.2, durationMs: 600, easing: 'outQuint' },
  { kind: 'contentOpacity', opacity: 0, durationMs: 200, easing: 'outQuint' },
  { kind: 'footer', visible: false },
  { kind: 'blur', revealActive: true, durationMs: 800, easing: 'outQuint' },
]

// 从 revealed 恢复：宽与缩放回 1、淡入（都是 500 ms OutQuint）、页脚显示、模糊回到设置值（SongSelect.cs:1006-1020）。
const RESTORE_REVEAL: RevealEffect[] = [
  { kind: 'content', widthRatio: 1, scale: 1, durationMs: 500, easing: 'outQuint' },
  { kind: 'contentOpacity', opacity: 1, durationMs: 500, easing: 'outQuint' },
  { kind: 'footer', visible: true },
  { kind: 'blur', revealActive: false, durationMs: 800, easing: 'outQuint' },
]

test('按下（屏幕本身、非触屏、非绝对滚动）进 pending，按下时不出视觉效果', () => {
  const m = createRevealMachine()
  assert.equal(m.state, 'idle')
  assert.deepEqual(m.down(DOWN_ON_SCREEN), [])
  assert.equal(m.state, 'pending')
})

test('按在面板等子项上（不 eligible）：不进 pending，之后到点也不揭示', () => {
  const m = createRevealMachine()
  assert.deepEqual(m.down({ ...DOWN_ON_SCREEN, eligible: false }), [])
  assert.equal(m.state, 'idle')
  assert.deepEqual(m.fire({ dragging: false }), [])
  assert.equal(m.state, 'idle')
})

test('触屏按下不进 pending（官方 isTouchInput 直接禁用，SongSelect.cs:964）', () => {
  const m = createRevealMachine()
  assert.deepEqual(m.down({ ...DOWN_ON_SCREEN, isTouch: true }), [])
  assert.equal(m.state, 'idle')
})

test('轮播绝对滚动中按下不进 pending（SongSelect.cs:966）', () => {
  const m = createRevealMachine()
  assert.deepEqual(m.down({ ...DOWN_ON_SCREEN, absoluteScrolling: true }), [])
  assert.equal(m.state, 'idle')
})

test('pending 中第二次按下不重开：状态与效果都不变', () => {
  const m = createRevealMachine()
  m.down(DOWN_ON_SCREEN)
  assert.deepEqual(m.down(DOWN_ON_SCREEN), [])
  assert.equal(m.state, 'pending')
})

test('200 ms 到点且没在拖动：进 revealed，给出揭示效果', () => {
  const m = createRevealMachine()
  m.down(DOWN_ON_SCREEN)
  assert.deepEqual(m.fire({ dragging: false }), ENTER_REVEAL)
  assert.equal(m.state, 'revealed')
})

test('200 ms 到点时正在拖动：回 idle、不揭示；随后松手也不出效果', () => {
  const m = createRevealMachine()
  m.down(DOWN_ON_SCREEN)
  assert.deepEqual(m.fire({ dragging: true }), [])
  assert.equal(m.state, 'idle')
  assert.deepEqual(m.up(), [])
  assert.equal(m.state, 'idle')
})

test('pending 时松手：回 idle、不出视觉效果；之后到点的 fire 不再揭示', () => {
  const m = createRevealMachine()
  m.down(DOWN_ON_SCREEN)
  assert.deepEqual(m.up(), [])
  assert.equal(m.state, 'idle')
  assert.deepEqual(m.fire({ dragging: false }), [])
  assert.equal(m.state, 'idle')
})

test('revealed 时松手：回 idle，给出恢复效果', () => {
  const m = createRevealMachine()
  m.down(DOWN_ON_SCREEN)
  m.fire({ dragging: false })
  assert.deepEqual(m.up(), RESTORE_REVEAL)
  assert.equal(m.state, 'idle')
})

test('revealed 时再按下：不进 pending、不出效果，仍在揭示中，直到松手', () => {
  const m = createRevealMachine()
  m.down(DOWN_ON_SCREEN)
  m.fire({ dragging: false })
  assert.deepEqual(m.down(DOWN_ON_SCREEN), [])
  assert.equal(m.state, 'revealed')
  assert.deepEqual(m.up(), RESTORE_REVEAL)
})

test('idle 时松手、idle 时到点：没有效果，状态不变', () => {
  const m = createRevealMachine()
  assert.deepEqual(m.up(), [])
  assert.deepEqual(m.fire({ dragging: false }), [])
  assert.equal(m.state, 'idle')
})

test('完整的一次按住之后可以再按住揭示一次', () => {
  const m = createRevealMachine()
  m.down(DOWN_ON_SCREEN)
  m.fire({ dragging: false })
  m.up()
  m.down(DOWN_ON_SCREEN)
  assert.deepEqual(m.fire({ dragging: false }), ENTER_REVEAL)
})

test('宽图：居中条带，宽不变，高 = ceil(W × 80 / 512)（1024×1024 → 高 160，y = (1024−160)/2 = 432）', () => {
  assert.deepEqual(panelStripRect(1024, 1024), { x: 0, y: 432, width: 1024, height: 160 })
})

test('高图：条带高 80/512 × W，居中（512×1000 → 高 80，y = (1000−80)/2 = 460）', () => {
  assert.deepEqual(panelStripRect(512, 1000), { x: 0, y: 460, width: 512, height: 80 })
})

test('刚好 512:80（高 = W × 80 / 512）：条带等于整张图高，y = 0', () => {
  assert.deepEqual(panelStripRect(512, 80), { x: 0, y: 0, width: 512, height: 80 })
})

test('图高不够（小于条带高）：条带取整张图高，y = 0', () => {
  assert.deepEqual(panelStripRect(1280, 100), { x: 0, y: 0, width: 1280, height: 100 })
})

test('条带高向上取整（513 宽 → 80.156，取 81），而不是四舍五入或向下取整', () => {
  assert.deepEqual(panelStripRect(513, 1000), { x: 0, y: 459, width: 513, height: 81 })
})

test('图高与条带高之差为奇数时 y 向下取整（C# 整数除法）：512×83 → 高 80，y = 1', () => {
  assert.deepEqual(panelStripRect(512, 83), { x: 0, y: 1, width: 512, height: 80 })
})

test('取 beatmapId 最小的那个难度', () => {
  const ds = [
    { beatmapId: 300, name: 'a' },
    { beatmapId: 100, name: 'b' },
    { beatmapId: 200, name: 'c' },
  ]
  assert.equal(pickPanelBackgroundDifficulty(ds), ds[1])
})

test('本地谱面（beatmapId -1，即官方 OnlineID 的 -1）排在所有正 id 之前', () => {
  const local = { beatmapId: -1, name: 'local' }
  assert.equal(pickPanelBackgroundDifficulty([{ beatmapId: 5, name: 'a' }, local]), local)
})

test('缺 id（字段不存在）按 -1 算：排在正 id 之前，与 -1 并列时取顺序里的第一个', () => {
  const missing = { name: 'missing' } as unknown as { beatmapId: number; name: string }
  const local = { beatmapId: -1, name: 'local' }
  assert.equal(pickPanelBackgroundDifficulty([{ beatmapId: 5, name: 'a' }, missing]), missing)
  assert.equal(pickPanelBackgroundDifficulty([missing, local]), missing)
  assert.equal(pickPanelBackgroundDifficulty([local, missing]), local)
})

test('id 并列时取顺序里的第一个（LINQ MinBy 语义，PanelBeatmapSet.cs:202）', () => {
  const a = { beatmapId: 7, name: 'a' }
  const b = { beatmapId: 7, name: 'b' }
  const c = { beatmapId: 9, name: 'c' }
  assert.equal(pickPanelBackgroundDifficulty([a, b, c]), a)
  assert.equal(pickPanelBackgroundDifficulty([c, b, a]), b)
})

test('空数组返回 null；只有一个难度时返回它本身', () => {
  assert.equal(pickPanelBackgroundDifficulty([]), null)
  const only = { beatmapId: 42 }
  assert.equal(pickPanelBackgroundDifficulty([only]), only)
})
