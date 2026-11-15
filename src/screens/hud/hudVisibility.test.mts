// 48j：整份 HUD 的显隐与「切换游戏内界面」的轮换。官方 `osu.Game/Screens/Play/HUDOverlay.cs`（pinned-b11b274d）：
//   :333-359 `updateVisibility()`：`ShowHud.Disabled` 时不动（:335，Cinema 置 Disabled，`ModCinema.cs:37-38`）；按住显示 HUD 时恒显示（:338-342），三种模式一样；
//            否则 Never 隐藏、HideDuringGameplay 在游玩判定中隐藏（`replayLoaded || !IsPlaying`，:350-352）、Always 显示；
//   :400-416 `ToggleInGameInterface`：Never → HideDuringGameplay → Always → Never。
// 期望值是照上面几行手写的真值表，不从实现推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hudShown, nextHudVisibilityMode } from './hudVisibility.ts'

test('不按住：三种模式各自决定（游玩判定中 / 休息 / 不在游玩）', () => {
  const at = (mode: 'never' | 'hideDuringGameplay' | 'always', playingState: 'playing' | 'break' | 'notPlaying'): boolean =>
    hudShown({ disabled: false, holdingForHud: false, mode, playingState })
  assert.deepEqual([at('never', 'playing'), at('never', 'break'), at('never', 'notPlaying')], [false, false, false])
  assert.deepEqual([at('hideDuringGameplay', 'playing'), at('hideDuringGameplay', 'break'), at('hideDuringGameplay', 'notPlaying')], [false, true, true])
  assert.deepEqual([at('always', 'playing'), at('always', 'break'), at('always', 'notPlaying')], [true, true, true])
})

test('按住显示 HUD：三种模式、任何游玩状态下都显示', () => {
  for (const mode of ['never', 'hideDuringGameplay', 'always'] as const) {
    for (const playingState of ['playing', 'break', 'notPlaying'] as const) {
      assert.equal(hudShown({ disabled: false, holdingForHud: true, mode, playingState }), true, `${mode} / ${playingState}`)
    }
  }
})

test('锁定（Cinema）：按住也不显示，「总是显示」也不显示', () => {
  assert.equal(hudShown({ disabled: true, holdingForHud: true, mode: 'always', playingState: 'notPlaying' }), false)
  assert.equal(hudShown({ disabled: true, holdingForHud: false, mode: 'always', playingState: 'break' }), false)
})

test('切换游戏内界面：从不显示 → 游玩中隐藏 → 总是显示 → 从不显示', () => {
  assert.equal(nextHudVisibilityMode('never'), 'hideDuringGameplay')
  assert.equal(nextHudVisibilityMode('hideDuringGameplay'), 'always')
  assert.equal(nextHudVisibilityMode('always'), 'never')
})
