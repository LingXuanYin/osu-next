// 48h：长条头、尾在这一帧的滚动位置（纯函数）。期望值按官方规则手算写死，不 import 被测模块的公式。
//
// 官方（pinned-b11b274d）：`DrawableHoldNote.Update()`（`osu.Game.Rulesets.Mania/Objects/Drawables/DrawableHoldNote.cs:255-271`）——
// 开始时刻之前 sizingContainer 高 1（头在自己的滚动位置，提前命中的也一样）；开始之后，`Head.IsHit && !Result.DroppedHoldAfter(StartTime)`
// 时 `Height = 1 − yOffset / DrawHeight`（头钉在判定线、身子从判定线起截短）；条件不成立时 Height 保持上一次的值：头没命中就一直是 1
// （整条一起滚过判定线），松过手就冻结在松手那一刻（`DrawableHoldNoteHead.cs:60` 注释：命中时停在判定线，松手后滚过判定线）。
//
// 定位器取恒速：相对位置 = (物件时刻 − 当前时刻) / 1000（> 0 = 还没到判定线）。长条 2000 → 3000，长度 1.0。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { holdNoteSpan } from './holdNoteSpan.ts'

const RANGE = 1000
const positionAt = (timeMs: number, atMs: number): number => (timeMs - atMs) / RANGE
const HOLD = { positioner: { positionAt }, headTimeMs: 2000, tailTimeMs: 3000 } as const

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: got ${actual}, want ${expected}`)
}

test('还没到开始时刻：头、尾都在自己的滚动位置；提前命中的头也不停（到开始时刻才停）', () => {
  const notHit = holdNoteSpan({ ...HOLD, nowMs: 1500, headHit: false, droppedAtMs: null })
  near(notHit.head, 0.5, '头 (2000 − 1500) / 1000')
  near(notHit.tail, 1.5, '尾 (3000 − 1500) / 1000')
  const earlyHit = holdNoteSpan({ ...HOLD, nowMs: 1950, headHit: true, droppedAtMs: null })
  near(earlyHit.head, 0.05, '提前命中：头仍在 (2000 − 1950) / 1000')
  near(earlyHit.tail, 1.05, '尾')
})

test('头已命中、开始后没松过手：头停在判定线（0），身子从判定线起截短，尾照常滚', () => {
  const at = holdNoteSpan({ ...HOLD, nowMs: 2400, headHit: true, droppedAtMs: null })
  near(at.head, 0, '头在判定线')
  near(at.tail, 0.6, '尾 (3000 − 2400) / 1000')
  const later = holdNoteSpan({ ...HOLD, nowMs: 2900, headHit: true, droppedAtMs: null })
  near(later.head, 0, '仍在判定线')
  near(later.tail, 0.1, '身子随时间变短')
})

test('头没命中（漏判或还没按）：头、身、尾一起越过判定线继续滚，身子长度不变', () => {
  for (const nowMs of [2200, 2400, 2800]) {
    const span = holdNoteSpan({ ...HOLD, nowMs, headHit: false, droppedAtMs: null })
    near(span.head, (2000 - nowMs) / RANGE, `t=${nowMs} 头在按头时刻算的滚动位置（判定线之下）`)
    near(span.tail, (3000 - nowMs) / RANGE, `t=${nowMs} 尾`)
    near(span.tail - span.head, 1, `t=${nowMs} 身长不缩`)
  }
})

test('开始后松手：截短量冻结在松手那一刻；松手后头的位移 = 从松手时刻起按滚动速度走过的距离，已截掉的部分不再出现', () => {
  // 2300 松手：那一刻头在判定线、尾在 0.7。之后头 = −(t − 2300) / 1000，尾照常，身长固定 0.7。
  const atDrop = holdNoteSpan({ ...HOLD, nowMs: 2300, headHit: true, droppedAtMs: 2300 })
  near(atDrop.head, 0, '松手那一刻头仍在判定线')
  near(atDrop.tail, 0.7, '尾')
  for (const nowMs of [2350, 2500, 2900]) {
    const span = holdNoteSpan({ ...HOLD, nowMs, headHit: true, droppedAtMs: 2300 })
    near(span.head, -(nowMs - 2300) / RANGE, `t=${nowMs} 头从判定线走过 (t − 2300) / 1000`)
    near(span.tail, (3000 - nowMs) / RANGE, `t=${nowMs} 尾`)
    near(span.tail - span.head, 0.7, `t=${nowMs} 剩下的身长不变`)
  }
})

test('松手时刻晚于当前时刻（还没发生）：按没松过手算，头仍在判定线', () => {
  const span = holdNoteSpan({ ...HOLD, nowMs: 2400, headHit: true, droppedAtMs: 2500 })
  near(span.head, 0, '头在判定线')
})

test('尾已越过判定线：尾不画到头的另一侧（钉住时尾停在头上，松手冻结后身长为 0 时尾跟着头）', () => {
  const pinned = holdNoteSpan({ ...HOLD, nowMs: 3100, headHit: true, droppedAtMs: null })
  near(pinned.head, 0, '头在判定线')
  near(pinned.tail, 0, '尾停在头上')
  // 尾之后才结束按住（3100）：那一刻截掉的超过整条，之后尾与头重合。
  const late = holdNoteSpan({ ...HOLD, nowMs: 3200, headHit: true, droppedAtMs: 3100 })
  near(late.head, -0.1, '头从判定线走过 0.1')
  near(late.tail, -0.1, '尾与头重合')
})
