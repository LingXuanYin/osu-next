// 22h-2 单测：`visibilityWiring.ts`——`GameplayStartTime` 与 `visibilityConfigFor`。
// 官方（`pinned-b11b274d`）：osu! `DrawableOsuRuleset.cs:82-90`，`first.StartTime − max(2000, first.TimePreempt)`；
// 其余模式 `DrawableRuleset.cs:64`，`first.StartTime − 2000`；没有物件时都是 0。期望值手算。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import { NO_VISIBILITY, gameplayStartTimeMsFor, visibilityConfigFor } from './visibilityWiring.ts'

test('osu!：提前量取 max(2000, preempt)——preempt 小于 2000 时是 2000，大于时是 preempt', () => {
  assert.equal(gameplayStartTimeMsFor('osu', 5000, 1200), 3000) // max(2000,1200)=2000
  assert.equal(gameplayStartTimeMsFor('osu', 5000, 600), 3000)
  assert.equal(gameplayStartTimeMsFor('osu', 5000, 2000), 3000)
  assert.equal(gameplayStartTimeMsFor('osu', 5000, 2400), 2600) // max(2000,2400)=2400
})

test('taiko / catch / mania：固定提前 2000，不读 preempt', () => {
  for (const mode of ['taiko', 'catch', 'mania'] as const) {
    assert.equal(gameplayStartTimeMsFor(mode, 5000, 2400), 3000, mode)
    assert.equal(gameplayStartTimeMsFor(mode, 1000, 450), -1000, mode)
  }
})

test('没有物件时回落 0（四个模式一致）', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) assert.equal(gameplayStartTimeMsFor(mode, null, 1200), 0, mode)
})

function map(hitTimes: number[], approachRate: number, breaks: { startTime: number; endTime: number }[]): Pick<Beatmap, 'hitObjects' | 'breaks' | 'difficulty'> {
  return {
    hitObjects: hitTimes.map((time) => ({ time })),
    breaks,
    difficulty: { approachRate },
  } as unknown as Pick<Beatmap, 'hitObjects' | 'breaks' | 'difficulty'>
}

test('visibilityConfigFor：补上 breaks 与 gameplayStartTimeMs，其余字段来自 buildVisibilityConfig', () => {
  const breaks = [{ startTime: 20_000, endTime: 25_000 }]
  const cfg = visibilityConfigFor('osu', ['HD', 'FL'], map([5000, 6000], 9, breaks))
  assert.equal(cfg.hidden, true)
  assert.notEqual(cfg.flashlight, null)
  assert.deepEqual(cfg.breaks, breaks)
  assert.equal(cfg.gameplayStartTimeMs, 3000) // AR9 → preempt 600 → max(2000,600)=2000
})

test('visibilityConfigFor：osu! 的 preempt 读烤过 mods 的 AR（AR −5 → 2400 → 5000−2400）', () => {
  const cfg = visibilityConfigFor('osu', ['HD'], map([5000], -5, []))
  assert.equal(cfg.gameplayStartTimeMs, 2600)
})

test('visibilityConfigFor：taiko 不读 AR；空谱面为 0', () => {
  assert.equal(visibilityConfigFor('taiko', ['HD'], map([5000], -5, [])).gameplayStartTimeMs, 3000)
  assert.equal(visibilityConfigFor('mania', ['FI'], map([], 5, [])).gameplayStartTimeMs, 0)
})

test('32d 2a：首个物件增强可见从设置传入——传 false 时配置里是 false；传 true 与不传都是 true（官方默认，OsuConfigManager.cs:162）', () => {
  const off = visibilityConfigFor('osu', ['HD'], map([5000], 9, []), { increaseFirstObjectVisibility: false })
  assert.equal(off.increaseFirstObjectVisibility, false)
  const on = visibilityConfigFor('osu', ['HD'], map([5000], 9, []), { increaseFirstObjectVisibility: true })
  assert.equal(on.increaseFirstObjectVisibility, true)
  assert.equal(visibilityConfigFor('osu', ['HD'], map([5000], 9, [])).increaseFirstObjectVisibility, true)
})

test('NO_VISIBILITY：四类 mod 全关，没有休息段、没有游玩开始时刻', () => {
  assert.equal(NO_VISIBILITY.hidden, false)
  assert.equal(NO_VISIBILITY.flashlight, null)
  assert.equal(NO_VISIBILITY.cover, null)
  assert.equal(NO_VISIBILITY.fadeIn, false)
  assert.deepEqual(NO_VISIBILITY.breaks, [])
  assert.equal(NO_VISIBILITY.gameplayStartTimeMs, null)
})
