// 37b 段 C：游玩里背景与故事板层各自的压暗、模糊、故事板整层显隐（`gameplayVisualTargets`）。
// 官方出处（pinned-b11b274d）：
//   UserDimContainer.cs:56-58、:100-107   有效压暗；灰阶 = 1 - 有效压暗；变化 800 ms OutQuint
//   DimmableStoryboard.cs:91              ShowDimContent = IgnoreUserSettings || (ShowStoryboard && (DimLevel < 1 || mustAlwaysBePresent))
//   BackgroundScreenBeatmap.cs:187-196    背景：(IgnoreUserSettings || ShowStoryboard) && StoryboardReplacesBackground → DimLevel 取 1，只覆写背景
//   BackgroundScreenBeatmap.cs:168-170    模糊 = BlurAmount + 用户模糊 × 25（USER_BLUR_FACTOR）；加载期忽略用户设置
//   Player.cs:1136、:1146                 StoryboardReplacesBackground 在 OnEntering 绑给背景（加载期还没绑）

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameplayVisualTargets } from './gameplayVisual.ts'

const play = {
  phase: 'playing' as const,
  userDim: 0.7,
  userBlur: 0,
  lightenDuringBreaks: true,
  isBreak: false,
  showStoryboard: true,
  replacesBackground: false,
  storyboardMustAlwaysBePresent: false,
}

test('游玩相位按用户设置：压暗 0.7、模糊 0，故事板显示', () => {
  assert.deepEqual(gameplayVisualTargets(play), { backdropDim: 0.7, blurSigma: 0, storyboardDim: 0.7, storyboardShown: true })
})

test('模糊 = 用户等级 × 25', () => {
  assert.equal(gameplayVisualTargets({ ...play, userBlur: 1 }).blurSigma, 25)
  assert.equal(gameplayVisualTargets({ ...play, userBlur: 0.4 }).blurSigma, 10)
})

test('压暗两端：0 与 1（1 时故事板整层不显示）', () => {
  const lo = gameplayVisualTargets({ ...play, userDim: 0 })
  assert.equal(lo.backdropDim, 0)
  assert.equal(lo.storyboardDim, 0)
  assert.equal(lo.storyboardShown, true)
  const hi = gameplayVisualTargets({ ...play, userDim: 1 })
  assert.equal(hi.backdropDim, 1)
  assert.equal(hi.storyboardDim, 1)
  assert.equal(hi.storyboardShown, false)
})

test('压暗到 1 时，有 Overlay 元素或故事板音效则整层不隐藏、只是全黑（DimmableStoryboard.cs:59、:91）', () => {
  const t = gameplayVisualTargets({ ...play, userDim: 1, storyboardMustAlwaysBePresent: true })
  assert.equal(t.storyboardDim, 1)
  assert.equal(t.storyboardShown, true)
})

test('间奏减弱 0.3 同时作用于背景与故事板；关掉减弱不减', () => {
  const on = gameplayVisualTargets({ ...play, isBreak: true })
  assert.ok(Math.abs(on.backdropDim - 0.4) < 1e-9)
  assert.ok(Math.abs(on.storyboardDim - 0.4) < 1e-9)
  const off = gameplayVisualTargets({ ...play, isBreak: true, lightenDuringBreaks: false })
  assert.equal(off.backdropDim, 0.7)
  assert.equal(off.storyboardDim, 0.7)
})

test('同名背景使背景压暗取 1，故事板层不跟着取 1（BackgroundScreenBeatmap.cs:187-196、Player.cs:1146）', () => {
  const t = gameplayVisualTargets({ ...play, replacesBackground: true })
  assert.equal(t.backdropDim, 1)
  assert.equal(t.storyboardDim, 0.7)
  assert.equal(t.storyboardShown, true)
})

test('同名背景取 1 时不叠加间奏减弱（先 return 1）', () => {
  assert.equal(gameplayVisualTargets({ ...play, replacesBackground: true, isBreak: true }).backdropDim, 1)
})

test('总开关关掉：同名背景不生效、故事板整层不显示，压暗与模糊不受影响', () => {
  const t = gameplayVisualTargets({ ...play, replacesBackground: true, showStoryboard: false, userBlur: 0.2 })
  assert.equal(t.backdropDim, 0.7)
  assert.equal(t.storyboardShown, false)
  assert.equal(t.blurSigma, 5)
})

test('加载期忽略用户设置：压暗 0、模糊固定 15，同名背景还没绑上，故事板显示', () => {
  const t = gameplayVisualTargets({ ...play, phase: 'loading', userDim: 0.9, userBlur: 1, replacesBackground: true, isBreak: true })
  assert.deepEqual(t, { backdropDim: 0, blurSigma: 15, storyboardDim: 0, storyboardShown: true })
})

// 47s：Cinema（`ModCinema.cs:45-46`，在 `Player.OnEntering` 里、背景与故事板都绑好之后才设 `IgnoreUserSettings`，`Player.cs:1127-1149`）。
//   背景：DimLevel = DimWhenUserSettingsIgnored——官方选歌页在同一个背景实例上写的 0.1（`SongSelect.cs:846`；进游玩时 `BackgroundScreenStack.Push` 见到同一张谱面的背景就复用旧实例，
//         `BackgroundScreenStack.cs:33-34`、`BackgroundScreenBeatmap.cs:120-125`）；模糊 = BlurAmount（游玩里 0，`Player.cs:1130`），不加用户模糊（`BackgroundScreenBeatmap.cs:166-168`）。
//   故事板：DimWhenUserSettingsIgnored 没人写过，是 0；ShowDimContent 恒真，总开关关着也显示（`UserDimContainer.cs:28-31` 的注释、`DimmableStoryboard.cs:91`）。
test('Cinema：背景与故事板无视用户的压暗、模糊、间奏减弱与故事板总开关', () => {
  const t = gameplayVisualTargets({ ...play, userDim: 1, userBlur: 1, isBreak: true, showStoryboard: false, cinema: true })
  assert.deepEqual(t, { backdropDim: 0.1, blurSigma: 0, storyboardDim: 0, storyboardShown: true })
})

test('Cinema：同名背景照样让背景取 1（`(IgnoreUserSettings || ShowStoryboard) && StoryboardReplacesBackground`），总开关关着也一样；故事板层不跟着', () => {
  const t = gameplayVisualTargets({ ...play, userDim: 0.4, replacesBackground: true, showStoryboard: false, cinema: true })
  assert.equal(t.backdropDim, 1)
  assert.equal(t.storyboardDim, 0)
  assert.equal(t.storyboardShown, true)
})

// 本仓的选择（不照官方 `IgnoreUserSettings ||` 那一支）：总开关关着时，加载期也不显示故事板。官方加载期故事板虽然建出来，但整个 Player 在过渡屏后面不可见；
// 本仓的入场层同样盖住它，但没有入场层的路径（重开）会让视频在加载期闪一下，所以总开关关着一律不显示、不建视频。
test('总开关关着时加载期也不显示故事板', () => {
  assert.equal(gameplayVisualTargets({ ...play, phase: 'loading', showStoryboard: false }).storyboardShown, false)
})
