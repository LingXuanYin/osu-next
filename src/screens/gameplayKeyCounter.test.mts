// 25e：ruleset 的输入通知（`RulesetInputEvent`）→ 按键计数器的动作 id（`KeyCounter.svelte` 的行 id，列表见 `Gameplay.svelte` 的 `keyCounterActionIds`）。
// 预期值是 `keyCounterActionIds` 列出的行 id 字面值（osu `leftButton`/`rightButton`、taiko 四个动作、catch 三个动作、mania `key0`…），不 import 被测函数里的映射表。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keyCounterActionIdFor } from './gameplayKeyCounter.ts'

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
