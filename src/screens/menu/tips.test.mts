// 主菜单提示（官方 `MenuTipDisplay.cs` 的 `getRandomTip()`）：池只放本仓有对应功能的官方条目、按官方顺序；均匀随机取一条；
// 带按键的条目把该动作绑定的第一个槽位嵌进句子，没有就是 `(none)`（官方 `InputSettingsStrings.ActionHasNoKeyBinding`）。
// 全部离线可测，不涉及 DOM；「读到的是不是真实键位」靠 `keybinds.ts` 的真实解析结果（这里用真实默认表与覆盖）。

import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { MENU_TIP_POOL, menuTipText, pickTipIndex, tipFrameAt } from './tips.ts'
import { t } from '../../i18n/index.ts'
import { chord, globalOverrideKey, type GlobalShortcutOverrides } from '../../settings/keybinds.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'

// 句子逐字比对官方英文，所以这份测试读英文（单测缺省界面语言是 zh-CN）；各语言的译文由 `i18n/playChain.test.mts` 守。
beforeEach(() => setSetting(SETTINGS_SCHEMA.language, 'en'))
afterEach(() => resetSettingsStoreForTest())

const NO_OVERRIDES: GlobalShortcutOverrides = {}
const byCase = (officialCase: number) => {
  const tip = MENU_TIP_POOL.find((entry) => entry.officialCase === officialCase)
  assert.ok(tip, `池里没有官方 case ${officialCase}`)
  return tip
}

test('池只放本仓有对应功能的官方条目：17 条，case 号按官方顺序递增且不重复', () => {
  const cases = MENU_TIP_POOL.map((tip) => tip.officialCase)
  assert.deepEqual(cases, [0, 1, 2, 3, 7, 11, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28])
  for (const tip of MENU_TIP_POOL) {
    const text = menuTipText(tip, NO_OVERRIDES)
    assert.ok(text.length > 0, `case ${tip.officialCase} 的提示不应为空`)
    assert.ok(!/[{}]/.test(text), `case ${tip.officialCase} 还留着没填的占位符: ${text}`)
  }
})

test('官方有而本仓没有对应功能的 case 不在池里（缩放、osu!direct、多线程、网页内容、维护设置、播放列表、帧率统计、皮肤编辑器、谱面浏览浮层、mod 面板横向滚动）', () => {
  const cases = new Set(MENU_TIP_POOL.map((tip) => tip.officialCase))
  for (const absent of [4, 5, 6, 8, 9, 10, 12, 13, 14, 15, 19, 20, 29]) assert.ok(!cases.has(absent), `case ${absent} 不该在池里`)
})

test('pickTipIndex：均匀取下标，随机源取 0 落在 0，取接近 1 落在 length - 1；随机源恰好是 1 也不越界', () => {
  assert.equal(pickTipIndex(17, () => 0), 0)
  assert.equal(pickTipIndex(17, () => 0.999999), 16)
  assert.equal(pickTipIndex(17, () => 1), 16)
  assert.equal(pickTipIndex(4, () => 0.5), 2)
  assert.equal(pickTipIndex(4, () => 0.25), 1)
  assert.equal(pickTipIndex(1, () => 0.7), 0)
})

test('pickTipIndex：length<=0 时返回 0，不产生 NaN', () => {
  assert.equal(pickTipIndex(0, () => 0.5), 0)
  assert.equal(pickTipIndex(-3, () => 0.5), 0)
})

test('pickTipIndex：默认随机源是 Math.random，取 N 次都在范围内且不只落在一个下标', () => {
  const seen = new Set<number>()
  for (let i = 0; i < 400; i += 1) {
    const index = pickTipIndex(MENU_TIP_POOL.length)
    assert.ok(Number.isInteger(index) && index >= 0 && index < MENU_TIP_POOL.length)
    seen.add(index)
  }
  assert.ok(seen.size > 1)
})

test('带按键的条目：默认表里 case 0 / 1 / 16 / 18 / 24 嵌进该动作绑定的第一个槽位（各自按自己的类别解析）', () => {
  assert.equal(menuTipText(byCase(0), NO_OVERRIDES), 'Press Ctrl-T anywhere in the game to toggle the toolbar!')
  assert.equal(menuTipText(byCase(1), NO_OVERRIDES), 'Press Ctrl-O anywhere in the game to access settings!')
  assert.equal(menuTipText(byCase(16), NO_OVERRIDES), 'You can pause during a replay by pressing Space!')
  assert.equal(menuTipText(byCase(18), NO_OVERRIDES), 'When your gameplay HUD is hidden, you can press and hold Ctrl to view it temporarily!')
  assert.equal(menuTipText(byCase(24), NO_OVERRIDES), 'While watching a replay, press Ctrl-H to toggle replay settings!')
})

test('case 23 一句里嵌三个按键：随机、上一个、下一个皮肤', () => {
  assert.equal(
    menuTipText(byCase(23), NO_OVERRIDES),
    'Press Ctrl-Shift-R to switch to a random skin! You can also use Ctrl-Shift-E and Ctrl-Shift-T to cycle through skins.',
  )
})

test('玩家改键后提示跟着变；覆盖写在哪个类别就改哪一条（case 0 在 general，case 1 在 overlays）', () => {
  const overrides = {
    [globalOverrideKey('general', 'toggleToolbar')]: [chord('alt', 'h')],
    [globalOverrideKey('overlays', 'toggleSettings')]: [chord('f9')],
  } as GlobalShortcutOverrides
  assert.equal(menuTipText(byCase(0), overrides), 'Press Alt-H anywhere in the game to toggle the toolbar!')
  assert.equal(menuTipText(byCase(1), overrides), 'Press F9 anywhere in the game to access settings!')
  assert.equal(menuTipText(byCase(16), overrides), 'You can pause during a replay by pressing Space!')
})

test('该动作没有任何绑定时嵌 `(none)`（官方 `ActionHasNoKeyBinding`），不留空洞、不出现 null；只绑了第二个槽位时取它', () => {
  const unbound = { [globalOverrideKey('general', 'toggleToolbar')]: [null] } as GlobalShortcutOverrides
  assert.equal(menuTipText(byCase(0), unbound), 'Press (none) anywhere in the game to toggle the toolbar!')
  const secondOnly = { [globalOverrideKey('replay', 'togglePauseReplay')]: [null, chord('p')] } as GlobalShortcutOverrides
  assert.equal(menuTipText(byCase(16), secondOnly), 'You can pause during a replay by pressing P!')
  const skinsUnbound = {
    [globalOverrideKey('general', 'randomSkin')]: [null],
    [globalOverrideKey('general', 'previousSkin')]: [null],
    [globalOverrideKey('general', 'nextSkin')]: [null],
  } as GlobalShortcutOverrides
  assert.equal(
    menuTipText(byCase(23), skinsUnbound),
    'Press (none) to switch to a random skin! You can also use (none) and (none) to cycle through skins.',
  )
})

test('没有按键的条目文字与按键设置无关', () => {
  const overrides = { [globalOverrideKey('general', 'toggleToolbar')]: [chord('alt', 'h')] } as GlobalShortcutOverrides
  assert.equal(menuTipText(byCase(27), overrides), menuTipText(byCase(27), NO_OVERRIDES))
  assert.equal(menuTipText(byCase(27), NO_OVERRIDES), t(byCase(27).message))
})

// 117（A-19）：每条提示的进出场（官方 `MenuTipDisplay.cs:110-118`）：FadeOut().ScaleTo(0.9) 瞬时；Delay(600) 之后
// FadeInFromZero(800, OutQuint) 与 ScaleTo(1, 800, OutElasticHalf)；再 Delay(1000 + 80 × 字数).Then() FadeOutFromOne(2000, OutQuint)。
// Delay 从序列起点累加、Then 取 max(当前偏移, 已有变换结束) ⇒ 淡出从 1600 + 80 × 字数 开始。
// 期望值是闭式（framework DefaultEasingFunction.cs：OutQuint = 1 − (1 − p)⁵；OutElasticHalf = 2^(−10p)·sin((0.5p − 0.075)·2π/0.3) + 1 − 2^(−10)·sin(0.425·2π/0.3)·p）。
test('tipFrameAt：600 ms 前不可见且缩到 0.9；800 ms OutQuint 淡入 + OutElasticHalf 放大；停 1000 + 80 × 字数 后 2000 ms OutQuint 淡出', () => {
  const outQuint = (p: number): number => 1 - (1 - p) ** 5
  const K = (2 * Math.PI) / 0.3
  const outElasticHalf = (p: number): number => 2 ** (-10 * p) * Math.sin((0.5 * p - 0.075) * K) + 1 - 2 ** -10 * Math.sin(0.425 * K) * p
  const near = (a: number, b: number, label: string): void => assert.ok(Math.abs(a - b) < 1e-9, `${label}：应为 ${b}，实际 ${a}`)
  const len = 20 // 淡出起点 1600 + 1600 = 3200
  near(tipFrameAt(0, len).alpha, 0, 't=0 alpha')
  near(tipFrameAt(0, len).scale, 0.9, 't=0 scale')
  near(tipFrameAt(599, len).alpha, 0, 't=599 alpha')
  near(tipFrameAt(800, len).alpha, outQuint(0.25), 't=800 alpha')
  near(tipFrameAt(800, len).scale, 0.9 + 0.1 * outElasticHalf(0.25), 't=800 scale')
  near(tipFrameAt(1400, len).alpha, 1, 't=1400 alpha')
  near(tipFrameAt(3199, len).alpha, 1, 't=3199 仍是 1')
  near(tipFrameAt(3700, len).alpha, 1 - outQuint(0.25), 't=3700 淡出 1/4')
  near(tipFrameAt(3700, len).scale, 1, 't=3700 scale')
  near(tipFrameAt(5200, len).alpha, 0, 't=5200 淡完')
  near(tipFrameAt(3200 + 800, 30).alpha, 1, '字数 30：淡出起点 4000，此时仍是 1')
})
