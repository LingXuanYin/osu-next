// 132：点唱机浮层进度条的判据（官方 `NowPlayingOverlay.cs:227-248` onSeek / onCommit、`ProgressBar.cs`、`SliderBar.cs` 的键盘与指针语义）。
// 纯函数与小状态机，不碰 DOM；浮层的接线与动效在 `tests/132-jukebox-progress-playlist.spec.ts`。

import test from 'node:test'
import assert from 'node:assert/strict'
import { DRAG_START_DISTANCE, SEEK_DEBOUNCE_MS, SeekGate, classifyDragStart, keyboardSeekStep, progressFill, seekProportion } from './jukeboxProgress.ts'

test('seekProportion：指针在条内的位置占宽度的比例，越界夹到 0..1（SliderBar.handleMouseInput + SetProportional）', () => {
  assert.equal(seekProportion(100, 400), 0.25)
  assert.equal(seekProportion(-30, 400), 0)
  assert.equal(seekProportion(999, 400), 1)
  assert.equal(seekProportion(10, 0), 0)
})

test('progressFill：当前位置占总长的比例；没有真轨道（官方 IsDummyDevice）时空条；总长为 0 或位置越界也夹住', () => {
  assert.equal(progressFill(30_000, 120_000, true), 0.25)
  assert.equal(progressFill(30_000, 120_000, false), 0)
  assert.equal(progressFill(5, 0, true), 0)
  assert.equal(progressFill(200_000, 120_000, true), 1)
  assert.equal(progressFill(-5, 120_000, true), 0)
})

test('keyboardSeekStep：键盘步长 = 总长 / 20（SliderBar.OnKeyDown：(max - min) / 20，连续量不取整）', () => {
  assert.equal(keyboardSeekStep(120_000), 6_000)
  assert.equal(keyboardSeekStep(0), 0)
})

test('classifyDragStart：位移不到阈值是 pending；够了但竖向位移更大放弃（SliderBar.OnDragStart:157-160）；横向为主才开始拖', () => {
  assert.equal(DRAG_START_DISTANCE, 10)
  assert.equal(classifyDragStart(3, 2), 'pending')
  assert.equal(classifyDragStart(9, 0), 'pending')
  assert.equal(classifyDragStart(12, 4), 'drag')
  assert.equal(classifyDragStart(-12, 11), 'drag')
  assert.equal(classifyDragStart(4, 14), 'abandon')
  // 横竖相等不算竖向更大（`Math.Abs(x) < Math.Abs(y)` 才放弃）。
  assert.equal(classifyDragStart(10, 10), 'drag')
})

test('SeekGate.onSeek：不在播放，或这次拖动里还没 seek 过，或距上次 seek 超过 40 ms 才 seek；40 ms 内的被节流（NowPlayingOverlay.cs:230-238）', () => {
  assert.equal(SEEK_DEBOUNCE_MS, 40)
  const gate = new SeekGate()
  assert.equal(gate.onSeek(1000, 0, true), true, '首次 seek')
  assert.equal(gate.onSeek(2000, 30, true), false, '30 ms 内被节流')
  assert.equal(gate.onSeek(2000, 40, true), false, '恰好 40 ms 仍被节流（官方是 > 40）')
  assert.equal(gate.onSeek(3000, 41, true), true, '超过 40 ms 放行')
  assert.equal(gate.onSeek(4000, 50, false), true, '不在播放时每次都 seek（暂停着拖动要立刻看到位置）')
})

test('SeekGate.onCommit：提交值与最后一次 seek 目标相同就不再 seek；不同才补一次；之后清空记录（NowPlayingOverlay.cs:240-248）', () => {
  const gate = new SeekGate()
  gate.onSeek(1000, 0, true)
  assert.equal(gate.onCommit(1000), false, '同一目标：不重复 seek（键盘导航的 OnSeek 后接 OnCommit）')

  // 提交值与最后一次 seek 目标不同：节流吞掉了最后几次，提交要补上。
  gate.onSeek(1000, 100, true)
  gate.onSeek(2000, 120, true) // 被节流
  assert.equal(gate.onCommit(2000), true)

  // 提交清空了记录：下一次拖动的第一次 onSeek 一定放行，即使离上次只隔 1 ms。
  assert.equal(gate.onSeek(500, 121, true), true)
})

test('SeekGate.onCommit：没有任何 seek 记录时（只提交）也要 seek 一次', () => {
  const gate = new SeekGate()
  assert.equal(gate.onCommit(7000), true)
})
