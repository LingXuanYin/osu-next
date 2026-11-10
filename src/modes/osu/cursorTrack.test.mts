import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CursorTrack } from './cursorTrack.ts'

test('positionAt：已知采样点之间线性插值', () => {
  const t = new CursorTrack()
  t.recordMove(0, 0, 100)
  t.recordMove(100, 200, 200)
  const mid = t.positionAt(150)
  assert.ok(mid, 'positionAt(150) 应当有插值结果')
  assert.equal(mid.x, 50)
  assert.equal(mid.y, 100)
})

test('positionAt：超出已知范围夹到最近端点，不外推', () => {
  const t = new CursorTrack()
  t.recordMove(10, 20, 100)
  t.recordMove(30, 40, 200)
  assert.deepEqual(t.positionAt(0), { x: 10, y: 20 })
  assert.deepEqual(t.positionAt(9999), { x: 30, y: 40 })
})

test('positionAt：没有任何采样时返回 null', () => {
  const t = new CursorTrack()
  assert.equal(t.positionAt(100), null)
})

test('positionAtInto（17c：光标层每帧读位置、不分配对象）：写进调用方给的对象，与 positionAt 同值；没有采样时返回 false 且不动 out', () => {
  const t = new CursorTrack()
  const out = { x: -1, y: -2 }
  assert.equal(t.positionAtInto(100, out), false)
  assert.deepEqual(out, { x: -1, y: -2 }, '没有采样：out 原样不动')
  t.recordMove(0, 0, 100)
  t.recordMove(100, 200, 200)
  for (const [at, want] of [
    [0, { x: 0, y: 0 }],
    [150, { x: 50, y: 100 }],
    [9999, { x: 100, y: 200 }],
  ] as const) {
    assert.equal(t.positionAtInto(at, out), true)
    assert.deepEqual(out, want, `t=${at}`)
    assert.deepEqual(t.positionAt(at), want, `positionAt 与 positionAtInto 同值，t=${at}`)
  }
})

test('isDownAt：按下区间内为真，区间外为假；未闭合的按下区间视为一直按到"现在"', () => {
  const t = new CursorTrack()
  t.recordDown(0, 0, 100)
  t.recordUp(0, 0, 200)
  t.recordDown(0, 0, 300)
  assert.equal(t.isDownAt(50), false)
  assert.equal(t.isDownAt(150), true)
  assert.equal(t.isDownAt(200), true) // 闭区间端点
  assert.equal(t.isDownAt(250), false)
  assert.equal(t.isDownAt(300), true)
  assert.equal(t.isDownAt(10_000), true) // 仍未 up，任意未来时刻都算按下
})

test('samplesAfterSeq：只返回游标之后、且不晚于上界的采样', () => {
  const t = new CursorTrack()
  t.recordMove(1, 1, 100)
  t.recordMove(2, 2, 200)
  t.recordMove(3, 3, 300)
  const got = t.samplesAfterSeq(0, 0, 200)
  assert.equal(got.length, 1)
  assert.equal(got[0]!.timeMs, 200)
  assert.equal(got[0]!.seq, 1)
})

// 回归：这条是 2026-09-12 那个"转盘回放恒 0 度"的最小复现。
// 原实现按时间开闭区间取样（`samplesBetween(processedUntilMs, upTo)`），于是"积分已经推进到 t
// 之后才落地的、时刻恰为 t 的采样"永远落在下一个窗口的下界之外，被静默吞掉。回放通路每一帧都是
// 这个形状（`ReplayPlayer` 先 `advance(t)` 再 `applyInput(t)`，而 `recorder.ts` 的 frame.timeMs
// 就是 action.timeMs），所以整局转盘一度都转不出来。
test('回归：积分推进到 t 之后才落地的、时刻恰为 t 的采样，仍然要能被下一次取样收回', () => {
  const t = new CursorTrack()
  t.recordMove(1, 1, 100)

  // 第一次积分：消费掉 t=100 的采样，游标停在 seq 0，时间上已经推进到 100。
  const first = t.samplesAfterSeq(-1, 0, 100)
  assert.equal(first.length, 1)
  const consumed = first[first.length - 1]!.seq

  // 随后才到达一个同样标着 t=100 的采样（回放里这是常态，活体里是时戳撞毫秒）。
  t.recordMove(2, 2, 100)

  const second = t.samplesAfterSeq(consumed, 0, 100)
  assert.equal(second.length, 1, '时刻落在上一次积分上界上的采样被吞掉了——这正是转盘回放恒 0 度的根因')
  assert.equal(second[0]!.x, 2)
})

test('trim：丢弃早于阈值的历史采样与已闭合的按下区间，但保留至少一个锚点供 positionAt 继续工作', () => {
  const t = new CursorTrack()
  t.recordMove(1, 1, 100)
  t.recordMove(2, 2, 200)
  t.recordMove(3, 3, 300)
  t.recordDown(0, 0, 100)
  t.recordUp(0, 0, 150)
  t.trim(250)
  assert.equal(t.isDownAt(120), false) // 已闭合的旧按下区间被裁掉
  // 仍然能对裁剪点之后的时刻求值（没有整体报废）。
  const p = t.positionAt(300)
  assert.deepEqual(p, { x: 3, y: 3 })
})

test('recordMove：时间戳变小的样本被丢弃，不破坏有序前提', () => {
  const t = new CursorTrack()
  t.recordMove(0, 0, 100)
  t.recordMove(999, 999, 50) // 乱序，丢弃
  t.recordMove(10, 10, 200)
  assert.deepEqual(t.positionAt(150), { x: 5, y: 5 })
})

test('samplesAfterSeq：fromInclusive 是固定下界，早于它的采样一概不返回（哪怕从没被消费过）', () => {
  const t = new CursorTrack()
  t.recordMove(1, 1, 100)
  t.recordMove(2, 2, 200)
  t.recordMove(3, 3, 300)

  const got = t.samplesAfterSeq(-1, 200, 300)
  assert.deepEqual(got.map((s) => s.timeMs), [200, 300])
  assert.equal(got[0]!.timeMs, 200, '下界是闭区间，恰在下界上的采样要算进去')
})

// ---------------------------------------------------------------------------------------------
// 24e 号票：按键分别记区间——与上面合并的 downIntervals/isDownAt 完全并行，只喂给"滑条头限定键"
// 判定（OsuRuleset.isValidTrackingKeyAt）。
// ---------------------------------------------------------------------------------------------

test('isActionDownAt：按键分别记，互不影响；不碰合并的 isDownAt', () => {
  const t = new CursorTrack()
  t.recordActionDown('primary', 100)
  t.recordActionDown('secondary', 150)
  assert.equal(t.isActionDownAt('primary', 120), true)
  assert.equal(t.isActionDownAt('secondary', 120), false, 'secondary 在 150 才按下')
  assert.equal(t.isActionDownAt('secondary', 150), true)
  // 合并区间完全没被这两次 recordActionDown 影响——因为 24e 的接线里 recordActionDown 总是与
  // recordDown 成对调用，但这里单独测 CursorTrack 本身，就是要证明两条路径互不依赖。
  assert.equal(t.isDownAt(120), false)
})

test('recordActionUp：只关自己那一路，另一个动作的区间不受影响', () => {
  const t = new CursorTrack()
  t.recordActionDown('primary', 100)
  t.recordActionDown('secondary', 100)
  t.recordActionUp('primary', 200)
  assert.equal(t.isActionDownAt('primary', 250), false)
  assert.equal(t.isActionDownAt('secondary', 250), true, 'secondary 没被关闭')
})

test('closeAllActionsAt：合并 up 到达时的兜底——强制关闭仍开着的两路按键分别记区间', () => {
  const t = new CursorTrack()
  t.recordActionDown('primary', 100)
  t.recordActionDown('secondary', 120)
  t.recordActionUp('primary', 150) // primary 已经正常关闭
  t.closeAllActionsAt(300) // 模拟 forceReleaseAll：只知道"现在全松开了"，不知道具体是哪个键
  assert.equal(t.isActionDownAt('primary', 400), false)
  assert.equal(t.isActionDownAt('secondary', 400), false, 'secondary 靠兜底关闭，不是本来就关的')
  // 已经关闭的 primary 区间不受影响（closeInterval 对已关闭区间是无操作）。
  assert.equal(t.isActionDownAt('primary', 160), false)
  assert.equal(t.isActionDownAt('secondary', 130), true, '兜底关闭之前，130 那一刻 secondary 确实按着')
})

test('earliestReleaseAt：sinceMs 那一刻本来就没按住 → 立即解锁（返回 sinceMs 本身）', () => {
  const t = new CursorTrack()
  t.recordActionDown('secondary', 500) // 500 之后才按，300 那一刻显然没按
  assert.equal(t.earliestReleaseAt('secondary', 300), 300)
})

test('earliestReleaseAt：sinceMs 被覆盖、区间已关闭 → 返回关闭时刻', () => {
  const t = new CursorTrack()
  t.recordActionDown('secondary', 100)
  t.recordActionUp('secondary', 700)
  assert.equal(t.earliestReleaseAt('secondary', 300), 700)
})

test('earliestReleaseAt：sinceMs 被覆盖、区间从未关闭（一直按到现在）→ 返回 null（仍限定）', () => {
  const t = new CursorTrack()
  t.recordActionDown('secondary', 100)
  assert.equal(t.earliestReleaseAt('secondary', 300), null)
})

test('earliestReleaseAt：解锁之后重新按下不影响解锁时刻——只看覆盖 sinceMs 的那一段何时结束', () => {
  const t = new CursorTrack()
  t.recordActionDown('secondary', 100)
  t.recordActionUp('secondary', 700)
  t.recordActionDown('secondary', 900) // 解锁之后重新按下，不应该让 earliestReleaseAt 的答案变化
  assert.equal(t.earliestReleaseAt('secondary', 300), 700)
})

test('trim/truncateAfter：按键分别记区间跟合并区间一样被处理，不会无界增长也不会被 seek 弄错', () => {
  const t = new CursorTrack()
  t.recordActionDown('primary', 100)
  t.recordActionUp('primary', 150)
  t.recordActionDown('secondary', 200)
  t.trim(180)
  assert.equal(t.isActionDownAt('primary', 120), false, 'trim 之后已闭合的旧区间被裁掉')
  assert.equal(t.isActionDownAt('secondary', 220), true, 'trim 不影响仍然有效的区间')

  const t2 = new CursorTrack()
  t2.recordActionDown('secondary', 100)
  t2.recordActionUp('secondary', 900)
  t2.truncateAfter(500) // seek 回退到 500：900 那次松开落在未来，必须被撤销成"仍未闭合"
  assert.equal(t2.isActionDownAt('secondary', 700), true, 'truncateAfter 之后，落在未来的松开被撤销，700 那一刻应重新读到按住')
})
