// #10 A7：彩色方块误差条（官方 `ColourHitErrorMeter.cs`，`2026.1204.0-tachyon`）的模型。期望值从官方常量手算：
//   - 每块 8 × 8（`drawable_judgement_size`，`:25`）；竖排，新的在最上（`FlowingChildren` 反序，`:81`）；高 = 块数 × (8 + 间距) − 间距（`:126`）；
//   - 只收计分、非 bonus 的判定（`IsScorable() && !IsBonus()`，`:64`），含失误与 tick；颜色照 `OsuColour.ForHitResult`；
//   - 超出块数：最早的一块标成移除、200 ms OutQuint 淡出后摘掉（`:116-122`、`:195-201`）；seek 清空（`Clear`，`:70-77`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { COLOUR_METER, ColourMeterFeed, colourMeterHeight, colourMeterSlotY, isColourMeterJudgement } from './colourHitErrorMeterModel.ts'

const ev = (result: HitResult, hasHitWindows = false) => ({ result, timeOffsetMs: 0, hasHitWindows })

test('常数：块 8、动画 200 ms；官方缺省 20 块、间距 2、圆形，范围 1–50 / 0–10', () => {
  assert.deepEqual(COLOUR_METER, { size: 8, animationMs: 200, defaults: { count: 20, spacing: 2, shape: 'circle' }, countRange: [1, 50], spacingRange: [0, 10] })
})

test('高度与位置：28 块、间距 1.25 → 28 × 9.25 − 1.25 = 257.75；第 i 块（新的为 0）在 i × 9.25', () => {
  assert.equal(colourMeterHeight(28, 1.25), 257.75)
  assert.equal(colourMeterHeight(20, 2), 198)
  assert.equal(colourMeterSlotY(0, 1.25), 0)
  assert.equal(colourMeterSlotY(3, 1.25), 27.75)
})

test('收哪些判定：计分且不是 bonus（含失误、tick；catch 的水果、水滴、小水滴都收，香蕉不收）', () => {
  for (const r of [HitResult.Great, HitResult.Miss, HitResult.LargeTickHit, HitResult.LargeTickMiss, HitResult.SmallTickHit, HitResult.SmallTickMiss, HitResult.Meh, HitResult.Perfect]) {
    assert.equal(isColourMeterJudgement(r), true, String(r))
  }
  for (const r of [HitResult.SmallBonus, HitResult.LargeBonus, HitResult.IgnoreHit, HitResult.IgnoreMiss, HitResult.None]) {
    assert.equal(isColourMeterJudgement(r), false, String(r))
  }
})

test('数据流：新的排最前；超出块数时最早的一块标成移除（还在列表末尾淡出），200 ms 后摘掉', () => {
  const feed = new ColourMeterFeed(3)
  assert.equal(feed.feed([ev(HitResult.Great), ev(HitResult.Miss), ev(HitResult.SmallBonus)], 1000), true)
  assert.deepEqual(
    feed.entries.map((e) => [e.result, e.addedMs, e.removedMs]),
    [
      [HitResult.Miss, 1000, undefined],
      [HitResult.Great, 1000, undefined],
    ],
  )
  const events = [ev(HitResult.Great), ev(HitResult.Miss), ev(HitResult.SmallBonus), ev(HitResult.LargeTickHit), ev(HitResult.SmallTickMiss)]
  feed.feed(events, 1100)
  assert.deepEqual(
    feed.entries.map((e) => [e.result, e.removedMs]),
    [
      [HitResult.SmallTickMiss, undefined],
      [HitResult.LargeTickHit, undefined],
      [HitResult.Miss, undefined],
      [HitResult.Great, 1100],
    ],
  )
  feed.feed(events, 1299)
  assert.equal(feed.entries.length, 4, '淡出还没走完')
  assert.equal(feed.feed(events, 1300), true)
  assert.deepEqual(
    feed.entries.map((e) => e.result),
    [HitResult.SmallTickMiss, HitResult.LargeTickHit, HitResult.Miss],
  )
})

test('数据流：块数改小立即把多出来的标成移除；clear（seek）与倒带清空全部', () => {
  const feed = new ColourMeterFeed(5)
  const events = [ev(HitResult.Great), ev(HitResult.Ok), ev(HitResult.Meh)]
  feed.feed(events, 0)
  feed.setCount(1, 50)
  assert.deepEqual(
    feed.entries.map((e) => e.removedMs),
    [undefined, 50, 50],
  )
  feed.clear()
  assert.equal(feed.entries.length, 0)
  feed.feed([...events, ev(HitResult.Great)], 100)
  assert.equal(feed.entries.length, 1, 'clear 之后只收新的判定')
  assert.equal(feed.feed(events.slice(0, 1), 200), true)
  assert.equal(feed.entries.length, 0, '倒带（判定列表变短）清空')
})

test('数据流：startAt 之前的判定不补画（游玩中途换皮肤才建的这一份）', () => {
  const feed = new ColourMeterFeed(28, 2)
  feed.feed([ev(HitResult.Great), ev(HitResult.Ok), ev(HitResult.Meh)], 0)
  assert.deepEqual(
    feed.entries.map((e) => e.result),
    [HitResult.Meh],
  )
})
