// 16b S2：「加载已暂停…」层的透明度曲线（官方 BeatmapMetadataDisplay.cs:52-79）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockedLayerAlphaAt, blockedLayerFadeOutAlpha, BLOCKED_DELAY_MS, BLOCKED_FADE_IN_MS, BLOCKED_PULSE_MS, BLOCKED_PULSE_LOW } from './loaderBlocked.ts'
import { applyEasing } from '../../storyboard/easing.ts'

const near = (actual: number, expected: number, message: string): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}：${actual} ≠ ${expected}`)

test('没被挡住（sinceMs < 0、非有限数）与 500 ms 内：不可见', () => {
  assert.equal(blockedLayerAlphaAt(-1), 0)
  assert.equal(blockedLayerAlphaAt(Number.NaN), 0)
  assert.equal(blockedLayerAlphaAt(0), 0)
  assert.equal(blockedLayerAlphaAt(BLOCKED_DELAY_MS), 0)
})

test('第一圈淡入：500 ms 之后 300 ms 从 0 到 1（Easing.Out），中点按曲线取值', () => {
  near(blockedLayerAlphaAt(BLOCKED_DELAY_MS + BLOCKED_FADE_IN_MS / 2), applyEasing(1, 0.5), '淡入中点')
  near(blockedLayerAlphaAt(BLOCKED_DELAY_MS + BLOCKED_FADE_IN_MS), 1, '淡入终点')
})

test('脉动：1000 ms 内 1 → 0.6（Easing.In），中点按曲线取值，终点是 0.6', () => {
  const start = BLOCKED_DELAY_MS + BLOCKED_FADE_IN_MS
  near(blockedLayerAlphaAt(start + BLOCKED_PULSE_MS / 2), 1 + (BLOCKED_PULSE_LOW - 1) * applyEasing(2, 0.5), '脉动中点')
  near(blockedLayerAlphaAt(start + BLOCKED_PULSE_MS - 1e-6), BLOCKED_PULSE_LOW, '脉动终点（极限）')
})

test('第二圈：淡入的起点是 0.6，不是 0（循环里层不会再消失）', () => {
  const cycleStart = BLOCKED_DELAY_MS + BLOCKED_FADE_IN_MS + BLOCKED_PULSE_MS
  near(blockedLayerAlphaAt(cycleStart), BLOCKED_PULSE_LOW, '第二圈起点')
  near(blockedLayerAlphaAt(cycleStart + BLOCKED_FADE_IN_MS / 2), BLOCKED_PULSE_LOW + (1 - BLOCKED_PULSE_LOW) * applyEasing(1, 0.5), '第二圈淡入中点')
  // 很多圈之后仍然落在 [0.6, 1]
  for (let k = 0; k < 40; k++) {
    const value = blockedLayerAlphaAt(cycleStart + k * 137)
    assert.ok(value >= BLOCKED_PULSE_LOW - 1e-9 && value <= 1 + 1e-9, `第 ${k} 个采样 ${value} 超出 [0.6, 1]`)
  }
})

// 121（C-09）：不再被挡住时 `blockingLoadLayer.FadeOut(500, Easing.OutQuint)`（BeatmapMetadataDisplay.cs:76-77），从撤掉那一刻的透明度淡到 0。
test('撤掉：从当时的透明度起 500 ms OutQuint 淡到 0，不是一帧消失', () => {
  near(blockedLayerFadeOutAlpha(0.8, 0), 0.8, '撤掉那一刻')
  near(blockedLayerFadeOutAlpha(0.8, 250), 0.8 * 0.03125, '中点 1 − OutQuint(0.5)')
  near(blockedLayerFadeOutAlpha(0.8, 100), 0.8 * Math.pow(0.8, 5), '100 ms：(1 − 0.2)^5')
  near(blockedLayerFadeOutAlpha(0.8, 500), 0, '终点')
  near(blockedLayerFadeOutAlpha(0.8, 9000), 0, '之后保持 0')
  near(blockedLayerFadeOutAlpha(0, 100), 0, '本来就不可见')
})
