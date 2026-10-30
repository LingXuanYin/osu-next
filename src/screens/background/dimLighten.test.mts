import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BREAK_LIGHTEN_AMOUNT, effectiveDim } from './dimLighten.ts'

// 官方出处（pinned-b11b274d，osu.Game/Graphics/Containers/UserDimContainer.cs）：
//   :22  BREAK_LIGHTEN_AMOUNT = 0.3f
//   :56  breakLightening = LightenDuringBreaks && IsBreakTime ? 0.3 : 0
//   :58  DimLevel = Math.Max(!IgnoreUserSettings ? (UserDim - breakLightening) : DimWhenUserSettingsIgnored, 0)
// 注意 :58 的 Math.Max 包着整个三元式：两个分支都夹到 0。

const EPS = 1e-9
const base = { userDim: 0.7, isBreak: false, lightenDuringBreaks: true, ignoreUserSettings: false, dimWhenIgnored: 0 }

test('BREAK_LIGHTEN_AMOUNT 等于官方 0.3（UserDimContainer.cs:22）', () => {
  assert.equal(BREAK_LIGHTEN_AMOUNT, 0.3)
})

test('effectiveDim：不在间奏时等于用户压暗（UserDimContainer.cs:58）', () => {
  assert.equal(effectiveDim(base), 0.7)
})

test('effectiveDim：间奏且开启减弱时压暗减 0.3（UserDimContainer.cs:56、:58）', () => {
  assert.ok(Math.abs(effectiveDim({ ...base, isBreak: true }) - 0.4) < EPS)
})

test('effectiveDim：间奏但关闭减弱时不减（UserDimContainer.cs:56 的 LightenDuringBreaks 条件）', () => {
  assert.equal(effectiveDim({ ...base, isBreak: true, lightenDuringBreaks: false }), 0.7)
})

test('effectiveDim：减的是压暗量，压暗为 1 时间奏后为 0.7（UserDimContainer.cs:58）', () => {
  assert.ok(Math.abs(effectiveDim({ ...base, userDim: 1, isBreak: true }) - 0.7) < EPS)
})

test('effectiveDim：用户压暗不足 0.3 时夹到 0，不出现负值（UserDimContainer.cs:58 的 Math.Max）', () => {
  assert.equal(effectiveDim({ ...base, userDim: 0.2, isBreak: true }), 0)
  assert.equal(effectiveDim({ ...base, userDim: 0, isBreak: true }), 0)
})

test('effectiveDim：忽略用户设置时取 dimWhenIgnored，不看用户压暗与间奏（UserDimContainer.cs:58 的三元式）', () => {
  assert.equal(effectiveDim({ ...base, ignoreUserSettings: true, dimWhenIgnored: 0.5, userDim: 0.1, isBreak: true }), 0.5)
})

test('effectiveDim：dimWhenIgnored 为负时也夹到 0（Math.Max 包着整个三元式，两个分支都夹）', () => {
  assert.equal(effectiveDim({ ...base, ignoreUserSettings: true, dimWhenIgnored: -0.2 }), 0)
})
