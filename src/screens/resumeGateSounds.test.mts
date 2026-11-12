// 44 段 D（C12）：继续倒数的提示音。官方 `DelayedResumeOverlay.cs:184-190`：倒数每变一档响一声 `resume-countdown`，数到 0 那一声音高 0.5，其余 1。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resumeCountdownPitch } from './resumeGateSounds.ts'

test('音高：数到 0 是 0.5，3 / 2 / 1 都是 1（DelayedResumeOverlay.cs:188 `newCount == 0 ? 0.5f : 1`）', () => {
  assert.equal(resumeCountdownPitch(3), 1)
  assert.equal(resumeCountdownPitch(2), 1)
  assert.equal(resumeCountdownPitch(1), 1)
  assert.equal(resumeCountdownPitch(0), 0.5)
})
