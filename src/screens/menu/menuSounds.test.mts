// 44 段 A：主菜单的声音规则（E6 与同屏的普查补行）。期望值取自官方 `MainMenuButton.cs`、`ButtonSystem.cs`、`OsuLogo.cs`、`MainMenu.cs`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { logoSelectSample, menuButtonTriggerSample, MainMenuEntry, stageChangeSamples } from './menuSounds.ts'

test('E6 点击样本：设置按钮没有专属样本名，用通用的按钮点击样本（MainMenuButton.cs:249、ButtonSystem.cs:112）；开始游玩按钮有专属样本（ButtonSystem.cs:178）', () => {
  assert.equal(menuButtonTriggerSample('settings'), 'select:button')
  assert.equal(menuButtonTriggerSample('play'), 'menuButtonPlay')
})

test('logo 点击音：只在 Initial → TopLevel 那一次响（OsuLogo.cs:406 要求 Action 返回真，ButtonSystem.onOsuLogo 只有 Initial 返回真，:397-399）', () => {
  assert.equal(logoSelectSample('initial'), 'menuLogoSelect')
  assert.equal(logoSelectSample('topLevel'), null)
})

test('收起（TopLevel → Initial）：任何原因都响 logo 滑回的 swoosh（ButtonSystem.cs:477-478）；用户按返回时再加「回到 logo」的音（:364-366，闲置收起不加）', () => {
  assert.deepEqual(stageChangeSamples({ from: 'topLevel', to: 'initial', byUserBack: true }), ['menuLogoSwoosh', 'menuBackToLogo'])
  assert.deepEqual(stageChangeSamples({ from: 'topLevel', to: 'initial', byUserBack: false }), ['menuLogoSwoosh'])
})

test('展开（Initial → TopLevel）与没有变化：不出 swoosh（ButtonSystem.cs:481-506 的 TopLevel 分支没有样本）', () => {
  assert.deepEqual(stageChangeSamples({ from: 'initial', to: 'topLevel', byUserBack: false }), [])
  assert.deepEqual(stageChangeSamples({ from: 'initial', to: 'initial', byUserBack: true }), [])
  assert.deepEqual(stageChangeSamples({ from: 'topLevel', to: 'topLevel', byUserBack: true }), [])
})

test('主菜单重现音（MainMenu.OnResuming，MainMenu.cs:382-388）：第一次进入是 OnEntering 不响，之后每次从别的屏回来响', () => {
  const entry = new MainMenuEntry()
  assert.equal(entry.arrive(), false)
  assert.equal(entry.arrive(), true)
  assert.equal(entry.arrive(), true)
})

test('#87 Play 子菜单的触发音：Solo / Roam 是 default-select，返回是 back-to-top；play 态闲置回 Initial 只有 swoosh', () => {
  assert.equal(menuButtonTriggerSample('solo'), 'menuButtonDefault')
  assert.equal(menuButtonTriggerSample('roam'), 'menuButtonDefault')
  assert.equal(menuButtonTriggerSample('back'), 'menuBackToTop')
  assert.equal(menuButtonTriggerSample('play'), 'menuButtonPlay')
  assert.equal(menuButtonTriggerSample('settings'), 'select:button')
  assert.deepEqual(stageChangeSamples({ from: 'play', to: 'initial', byUserBack: false }), ['menuLogoSwoosh'])
  assert.deepEqual(stageChangeSamples({ from: 'play', to: 'topLevel', byUserBack: true }), [])
})
