// 39f 段 C：皮肤的 `SpinnerFrequencyModulate` 接到 osu ruleset 的转盘音变调开关（`OsuRuleset.spinnerFrequencyModulate`）。
// 官方 `DrawableSpinner.ApplySkin`（`DrawableSpinner.cs:223-227`）：`skin.GetConfig<bool>(SpinnerFrequencyModulate)?.Value ?? true`——没声明就开。
// 频率本身（0.5 + 完成度 / 关时 1）由 `OsuRuleset.sound.test.mts` 读 ruleset 发出的循环音事件验证。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { applySkinToRuleset } from './registry.ts'

const declares = (value: unknown) => ({ getConfig: <T,>(key: string): T | undefined => (key === 'SpinnerFrequencyModulate' ? (value as T) : undefined) })

test('applySkinToRuleset：皮肤声明 SpinnerFrequencyModulate 为假 ⇒ ruleset 关变调；为真或没声明 ⇒ 开', () => {
  const ruleset = new OsuRuleset()
  applySkinToRuleset('osu', ruleset, declares(false))
  assert.equal(ruleset.spinnerFrequencyModulate, false)
  applySkinToRuleset('osu', ruleset, declares(true))
  assert.equal(ruleset.spinnerFrequencyModulate, true)
  applySkinToRuleset('osu', ruleset, declares(false))
  applySkinToRuleset('osu', ruleset, declares(undefined))
  assert.equal(ruleset.spinnerFrequencyModulate, true, '没声明 ⇒ 缺省开（`?? true`），而不是保持上一次的值')
})

test('applySkinToRuleset：其余模式什么也不做', () => {
  const ruleset = new TaikoRuleset()
  assert.doesNotThrow(() => applySkinToRuleset('taiko', ruleset, declares(false)))
})
