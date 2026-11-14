// 25e：ruleset 的输入通知（`RulesetInputEvent`）→ 按键计数器的动作 id（`KeyCounter.svelte` 的行 id，列表见 `Gameplay.svelte` 的 `keyCounterActionIds`）。
// 预期值是 `keyCounterActionIds` 列出的行 id 字面值（osu `leftButton`/`rightButton`、taiko 四个动作、catch 三个动作、mania `key0`…），不 import 被测函数里的映射表。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { feedKeyCounter, keyCounterActionIdFor } from './gameplayKeyCounter.ts'
import { KeyCounterStore } from '../settings/keyCounterStore.ts'

test('osu：primary / secondary 对应左右键；没有指明动作的按下（自动挡旧帧、合并松开）不记', () => {
  assert.equal(keyCounterActionIdFor('osu', 'primary'), 'leftButton')
  assert.equal(keyCounterActionIdFor('osu', 'secondary'), 'rightButton')
  assert.equal(keyCounterActionIdFor('osu', undefined), null)
})

test('taiko：四个动作原样就是行 id', () => {
  for (const action of ['centreLeft', 'centreRight', 'rimLeft', 'rimRight']) assert.equal(keyCounterActionIdFor('taiko', action), action)
})

test('catch：moveLeft / moveRight / dash 原样就是行 id', () => {
  for (const action of ['moveLeft', 'moveRight', 'dash']) assert.equal(keyCounterActionIdFor('catch', action), action)
})

test('mania：列号 n 对应 key{n}', () => {
  assert.equal(keyCounterActionIdFor('mania', 0), 'key0')
  assert.equal(keyCounterActionIdFor('mania', 7), 'key7')
})

// 48l：通知喂进计数器（`Gameplay.svelte` 的 `handleRulesetInput` 只是转调它）。
test('feedKeyCounter：按下带谱面时刻记一次，松开去掉按住；osu 的合并松开（不指明动作，= 左右键都已松开）把两个键都松开', () => {
  const store = new KeyCounterStore()
  feedKeyCounter(store, 'osu', { type: 'press', action: 'primary', timeMs: 1000 }, true)
  feedKeyCounter(store, 'osu', { type: 'press', action: 'secondary', timeMs: 1100 }, true)
  assert.deepEqual([...store.getHeld()].sort(), ['leftButton', 'rightButton'])
  feedKeyCounter(store, 'osu', { type: 'release', action: undefined, timeMs: 1200 }, true)
  assert.equal(store.getHeld().size, 0, '自动挡与合并松开之后不再卡在按下态')
  assert.equal(store.getCount('leftButton'), 1)
  assert.equal(store.getCount('rightButton'), 1)
  // 时刻随按下记进去：退回 1050 只剩左键那一下、且按着。
  store.rewindTo(1050)
  assert.equal(store.getCount('rightButton'), 0)
  assert.deepEqual([...store.getHeld()], ['leftButton'])
})

test('feedKeyCounter：countPress 为假时按下不计（实况的暂停门），松开照常', () => {
  const store = new KeyCounterStore()
  feedKeyCounter(store, 'taiko', { type: 'press', action: 'rimLeft', timeMs: 100 }, true)
  feedKeyCounter(store, 'taiko', { type: 'press', action: 'centreLeft', timeMs: 120 }, false)
  feedKeyCounter(store, 'taiko', { type: 'release', action: 'rimLeft', timeMs: 150 }, false)
  assert.equal(store.getCount('rimLeft'), 1)
  assert.equal(store.getCount('centreLeft'), 0)
  assert.equal(store.getHeld().size, 0)
})
