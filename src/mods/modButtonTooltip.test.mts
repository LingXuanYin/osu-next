// 308：mod 卡悬停提示的时序与位置（`modButtonTooltip.ts`）。
// 期望值从官方 pinned-b11b274d 的算法手算得到，不从产品实现抄：
//   · 220 ms 延迟、20 单位半径（`TooltipContainer.cs:38`、`:44`）；
//   · 停留判定与采样（`:279-325`）：每 220/10 ms 记一个采样，采样窗口内的点都要落在窗口里最早那一点的半径之内；
//   · 提示已经在淡入 / 淡出时，延迟按 (1 - alpha) 缩短两次（`OsuTooltipContainer.cs:27` 的覆写 × `:306` 的窗口）；
//   · 淡入淡出各 200 ms OutQuint（`ModButtonTooltip.cs:51-52`）；
//   · 位置：光标东南方向、离圆周 boundingRadius，右边界留 5 单位，下溢翻到上方（`:106-143`）。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AppearIntent, ModButtonTooltipState, mouseTooltipPlacement, APPEAR_DELAY_MS, FADE_MS } from './modButtonTooltip.ts'

const FRAME_MS = 16
const VIEWPORT = { w: 1000, h: 800 }
const SIZE = { w: 200, h: 40 }

/** 在固定坐标上每帧跑一次状态机，返回第一次显示的时刻（没显示返回 null）。 */
function firstShowTime(state: ModButtonTooltipState, acronym: string, at: { x: number; y: number }, fromMs: number, toMs: number): number | null {
  state.enter(acronym)
  for (let now = fromMs; now <= toMs; now += FRAME_MS) {
    const { displayed } = state.frame(now, at, 14)
    if (displayed === acronym) return now
  }
  return null
}

test('停在卡上 220 ms 才弹：不足 220 ms 不弹，满了就弹（采样粒度内）', () => {
  const state = new ModButtonTooltipState()
  const shownAt = firstShowTime(state, 'EZ', { x: 300, y: 300 }, 0, 600)
  assert.ok(shownAt !== null, '停了很久以后应该弹')
  assert.ok(shownAt >= APPEAR_DELAY_MS - 20, `不该早于 220 ms 弹，实际 ${shownAt} ms`)
  assert.ok(shownAt <= APPEAR_DELAY_MS + 40, `满 220 ms 之后应当马上弹，实际 ${shownAt} ms`)
})

test('光标在 220 ms 内移出 20 单位的半径：计时重置，之后要再停满 220 ms', () => {
  const state = new ModButtonTooltipState()
  state.enter('EZ')
  let shownAt: number | null = null
  for (let now = 0; now <= 800; now += FRAME_MS) {
    // 0–150 ms 停在 (300, 300)；150 ms 起移到 (330, 300)，离开原点 30 px，半径取 20 px，所以计时重置。
    const pointer = now < 150 ? { x: 300, y: 300 } : { x: 330, y: 300 }
    const { displayed } = state.frame(now, pointer, 20)
    if (displayed === 'EZ' && shownAt === null) shownAt = now
  }
  assert.ok(shownAt !== null)
  assert.ok(shownAt >= 150 + APPEAR_DELAY_MS - 20, `移出后应从头计时，实际 ${shownAt} ms 就弹了`)
})

test('换到下一张卡：提示已经完全显示（透明度 1）时，直接滑到下一张就立即换成新卡，不再等 220 ms', () => {
  const state = new ModButtonTooltipState()
  const shown = firstShowTime(state, 'EZ', { x: 300, y: 300 }, 0, 600)
  assert.ok(shown !== null)
  // 淡入 200 ms 走完之后（alpha = 1，延迟 = 0）才滑到 HR：没有空档，HR 在下一帧就是显示的那张。
  for (let now = shown + FRAME_MS; now <= shown + FADE_MS + FRAME_MS; now += FRAME_MS) state.frame(now, { x: 300, y: 300 }, 14)
  const switchAt = shown + FADE_MS + 2 * FRAME_MS
  state.leave('EZ')
  state.enter('HR')
  const { displayed, alpha } = state.frame(switchAt, { x: 300, y: 300 }, 14)
  assert.equal(alpha, 1)
  assert.equal(displayed, 'HR')
})

test('离开卡片：提示淡出 200 ms OutQuint，之后不再显示', () => {
  const state = new ModButtonTooltipState()
  const shown = firstShowTime(state, 'EZ', { x: 300, y: 300 }, 0, 600)
  assert.ok(shown !== null)
  state.leave('EZ')
  const start = shown + FRAME_MS
  const first = state.frame(start, { x: 900, y: 700 }, 14)
  assert.equal(first.displayed, null, '离开的那一帧就不再是当前提示')
  const mid = state.frame(start + 100, { x: 900, y: 700 }, 14)
  assert.ok(mid.alpha > 0 && mid.alpha < 1, `淡出中途，实际 ${mid.alpha}`)
  const end = state.frame(start + FADE_MS + FRAME_MS, { x: 900, y: 700 }, 14)
  assert.equal(end.alpha, 0)
})

test('采样窗口：没有候选时不记采样，候选变了就从头计', () => {
  const intent = new AppearIntent()
  assert.equal(intent.update(0, null, { x: 1, y: 1 }, 0, 14), false)
  assert.equal(intent.update(100, 'EZ', { x: 1, y: 1 }, 0, 14), false, '刚开始停，不满 220 ms')
})

test('位置：光标东南方向离圆周 boundingRadius，不越界时不夹不翻', () => {
  const p = mouseTooltipPlacement({ cursor: { x: 100, y: 100 }, boundingRadiusPx: 10, size: SIZE, viewport: VIEWPORT, marginPx: 5 })
  const d = 10 / Math.SQRT2
  assert.ok(Math.abs(p.x - (100 + d)) < 1e-9)
  assert.ok(Math.abs(p.y - (100 + d)) < 1e-9)
})

test('位置：靠右边缘时夹到右边界留 5 单位，纵向在圆周上取点', () => {
  const p = mouseTooltipPlacement({ cursor: { x: 990, y: 100 }, boundingRadiusPx: 10, size: SIZE, viewport: VIEWPORT, marginPx: 5 })
  assert.equal(p.x, VIEWPORT.w - SIZE.w - 5)
  // dX = max(0, 795 - 990) = 0，dY = r：提示顶边落在光标正下方 r 处。
  assert.equal(p.y, 100 + 10)
})

test('位置：靠下边缘时翻到光标上方', () => {
  const p = mouseTooltipPlacement({ cursor: { x: 100, y: 790 }, boundingRadiusPx: 10, size: SIZE, viewport: VIEWPORT, marginPx: 5 })
  const d = 10 / Math.SQRT2
  // 东南点的 y = 797.07 > 800 - 40 - 5 = 755 ⇒ 翻到上方：y = cy - dY - h，dX = d ⇒ dY = d。
  assert.ok(Math.abs(p.y - (790 - d - SIZE.h)) < 1e-9)
})

test('卸载重置：提示在显示中被卸载（键盘关面板、指针还停在卡上）后，下一次挂载不沿用上一次的内容与透明度', () => {
  const state = new ModButtonTooltipState()
  const at = { x: 300, y: 300 }
  const shownAt = firstShowTime(state, 'EZ', at, 0, 600)
  assert.ok(shownAt !== null, '前提：先让 EZ 显示出来')
  assert.equal(state.contentAt(), 'EZ')
  // 卸载：卡还在指针下，但组件已经没了（官方里 TooltipContainer 随浮层卸载而清空目标）
  state.reset()
  // 重新挂载后，指针不在任何卡上：不能再露出 EZ（之前的状态是 alpha ≈ 1，会从 1 淡出）
  const after = state.frame(shownAt! + FRAME_MS, at, 14)
  assert.equal(after.displayed, null)
  assert.equal(after.alpha, 0)
  assert.equal(state.contentAt(), null)
})
