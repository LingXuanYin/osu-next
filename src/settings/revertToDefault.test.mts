// 32f 段 A：恢复默认按钮的纯函数（`revertToDefault.ts`）的单测。测试只写在导出的函数上（seam）。
// 期望值按官方公式现算，公式与行号写在用例注释里；这里不调 `easing.ts`，而是按 osu-framework 的
// `DefaultEasingFunction.cs` 各写一遍，所以它同时核对 `easing.ts` 的序号映射（13 / 19 / 27）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, type Slot } from './keybinds.ts'
import { SETTINGS_SCHEMA, type HudVisibilityMode } from './schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting, subscribeSetting } from './store.ts'
import {
  atDefaultOf,
  categoryResetEnabled,
  hoverColourProgress,
  isAtDefault,
  planRowRestore,
  playerHoverTransform,
  playerRevertAlpha,
  playerRevertIcon,
  revertButtonState,
  revertSetting,
  settingsRevertFrame,
  slotsAtDefault,
} from './revertToDefault.ts'

// OutQuint：DefaultEasingFunction.cs:85，`--time * time * time * time * time + 1`，即 (t−1)^5 + 1。
function outQuint(t: number): number {
  return (t - 1) ** 5 + 1
}

// OutExpo：:105，`-Math.Pow(2, -10 * time) + 1 + expo_offset * time`，expo_offset = 2^-10（:22）。
function outExpo(t: number): number {
  return -(2 ** (-10 * t)) + 1 + 2 ** -10 * t
}

// OutElasticQuarter：:133，`Math.Pow(2, -10 * time) * Math.Sin((.25 * time - c2) * c1) + 1 - offset * time`。
// c1 = 2π / 0.3（:13），c2 = 0.3 / 4（:14），offset = 2^-10 · sin((0.25 − c2) · c1)（:25）。
const C1 = (2 * Math.PI) / 0.3
const C2 = 0.3 / 4
const ELASTIC_QUARTER_OFFSET = 2 ** -10 * Math.sin((0.25 - C2) * C1)
function outElasticQuarter(t: number): number {
  return 2 ** (-10 * t) * Math.sin((0.25 * t - C2) * C1) + 1 - ELASTIC_QUARTER_OFFSET * t
}

// 官方 MoveToX / RotateTo / ScaleTo 的插值：从 from 走到 to，进度 p 已经过缓动。
function lerp(from: number, to: number, p: number): number {
  return from + (to - from) * p
}

function near(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `期望 ${expected}，实际 ${actual}`)
}

// --- 1. 等于缺省（数值用精度，其它严格相等） ---

// 官方 BindableNumber.IsDefault（BindableNumber.cs:191-195）：AlmostEquals(Value, Default, Precision / 2)，
// AlmostEquals 是 `<=`（Precision.cs:86），闭区间：|v − d| <= P / 2。
// 例：缺省 0.25、精度 0.01（OsuConfigManager.cs:103，VolumeInactive），半精度 0.005。
test('数值：缺省 ± 半精度之内算缺省，之外不算（精度作参数传入）', () => {
  assert.equal(isAtDefault(0.25, 0.25, 0.01), true)
  assert.equal(isAtDefault(0.2549, 0.25, 0.01), true) // |Δ| = 0.0049 <= 0.005
  assert.equal(isAtDefault(0.2451, 0.25, 0.01), true) // |Δ| = 0.0049
  assert.equal(isAtDefault(0.2551, 0.25, 0.01), false) // |Δ| = 0.0051 > 0.005
  assert.equal(isAtDefault(0.2449, 0.25, 0.01), false) // |Δ| = 0.0051
  assert.equal(isAtDefault(0.26, 0.25, 0.01), false)
  assert.equal(isAtDefault(0.24, 0.25, 0.01), false)
})

// 官方没给精度时 Precision 取 double.Epsilon（BindableNumber.cs:99-110），半精度舍入后为 0，
// 所以只认严格相等（这一步是推断：double.Epsilon / 2 在 IEEE double 里舍入为 0）。
test('数值但未给精度：严格相等', () => {
  assert.equal(isAtDefault(0.25, 0.25), true)
  assert.equal(isAtDefault(0.25, 0.2500000001), false)
})

// 布尔、枚举、字符串：官方 Bindable.IsDefault（Bindable.cs:78）严格相等，精度不参与。
test('布尔与枚举字符串：严格相等，传了精度也不影响', () => {
  assert.equal(isAtDefault(true, true), true)
  assert.equal(isAtDefault(true, false), false)
  assert.equal(isAtDefault('always', 'always'), true)
  assert.equal(isAtDefault('always', 'hideDuringGameplay'), false)
  assert.equal(isAtDefault('always', 'never', 0.01), false)
})

// --- 2. 两种样式的显示真值表 ---

// 设置页（官方 SettingsItemV2.cs:92）：showRevertButton = !controlDefault && controlEnabled。
// 禁用即隐藏（不淡到 0.2）；显示时可点，隐藏时不可点。
test('设置页样式真值表：不等于缺省且没禁用才显示，禁用即隐藏', () => {
  assert.deepEqual(revertButtonState('settings', false, false), { shown: true, opacity: 1, clickable: true })
  assert.deepEqual(revertButtonState('settings', true, false), { shown: false, opacity: 0, clickable: false })
  assert.deepEqual(revertButtonState('settings', false, true), { shown: false, opacity: 0, clickable: false })
  assert.deepEqual(revertButtonState('settings', true, true), { shown: false, opacity: 0, clickable: false })
})

// 右栏样式（官方 RevertToDefaultButton.cs:120-131，点击 :82-83）：等于缺省淡到 0，禁用淡到 0.2，其余 1。
// 可点 = 显示且没禁用（官方 Action 只在 !Disabled 时 SetDefault；等于缺省时 IsPresent 为假，收不到点击）。
test('右栏样式真值表：等于缺省 0、禁用 0.2、其余 1；可点 = 显示且没禁用', () => {
  assert.deepEqual(revertButtonState('player', false, false), { shown: true, opacity: 1, clickable: true })
  assert.deepEqual(revertButtonState('player', true, false), { shown: false, opacity: 0, clickable: false })
  assert.deepEqual(revertButtonState('player', false, true), { shown: true, opacity: 0.2, clickable: false })
  assert.deepEqual(revertButtonState('player', true, true), { shown: false, opacity: 0, clickable: false })
})

// --- 3. 过渡：状态、经过的时间与起点 → 数值 ---

// 设置页显示（SettingsRevertToDefaultButton.cs:84）：FadeIn()（缺省 0 ms，TransformableExtensions.cs:291）
// + MoveToX(WIDTH − 10, 200, OutElasticQuarter)。WIDTH = 28（:18），所以终点 18。
// x = fromX + (18 − fromX) · OutElasticQuarter(min(elapsed / 200, 1))；静止时 fromX = 0。
test('设置页显示位移：X 从 0 到 18（200 ms，OutElasticQuarter），0、100、200 ms 处；超时钳在终点', () => {
  const at0 = settingsRevertFrame('shown', 0, 0)
  near(at0.x, 0)
  assert.equal(at0.opacity, 1)
  near(settingsRevertFrame('shown', 100, 0).x, 18 * outElasticQuarter(0.5))
  near(settingsRevertFrame('shown', 200, 0).x, 18)
  near(settingsRevertFrame('shown', 400, 0).x, 18)
})

// 设置页隐藏（:89）：MoveToX(0, 120, OutExpo).Then().FadeOut()。
// x = fromX − fromX · OutExpo(min(elapsed / 120, 1))；静止时 fromX = 18。
// 动画走完（120 ms）后 FadeOut（0 ms），之前 opacity 仍为 1。
test('设置页隐藏位移：X 从 18 回到 0（120 ms，OutExpo），60、120 ms 处；120 ms 后透明度 0', () => {
  near(settingsRevertFrame('hidden', 0, 18).x, 18)
  const at60 = settingsRevertFrame('hidden', 60, 18)
  near(at60.x, 18 * (1 - outExpo(0.5)))
  assert.equal(at60.opacity, 1)
  const at120 = settingsRevertFrame('hidden', 120, 18)
  near(at120.x, 0)
  assert.equal(at120.opacity, 0)
})

// 中途反向（设置页）：显示走到 100 ms 时改隐藏。官方从当前 X 起算（framework 新变换激活时读取当前值，
// TargetGroupingTransformTracker.cs:153-157；先排的显示变换在这里被截断并移除，:137、:139-146）。
// 隐藏 60 ms 处：x = x100 − x100 · OutExpo(0.5)，x100 = 18 · OutElasticQuarter(0.5)。
test('设置页中途反向：显示走到 100 ms 时改隐藏，隐藏从那一刻的 X 起算', () => {
  const x100 = settingsRevertFrame('shown', 100, 0).x
  near(x100, 18 * outElasticQuarter(0.5))
  const at60 = settingsRevertFrame('hidden', 60, x100)
  near(at60.x, lerp(x100, 0, outExpo(0.5)))
  assert.equal(at60.opacity, 1)
  const at120 = settingsRevertFrame('hidden', 120, x100)
  near(at120.x, 0)
  assert.equal(at120.opacity, 0)
})

// 中途反向（设置页）：隐藏走到 60 ms 时改显示。显示从那一刻的 X 起算，显示过程中 opacity 恒为 1
// （FadeIn 瞬时；加入时删掉排在后面的未执行隐藏淡出，SettingsRevertToDefaultButton.cs:89 的 Then().FadeOut()，
// TargetGroupingTransformTracker.cs:242-253）。
test('设置页中途反向：隐藏走到 60 ms 时改显示，显示从那一刻的 X 起算，透明度恒为 1', () => {
  const x60 = settingsRevertFrame('hidden', 60, 18).x
  const start = settingsRevertFrame('shown', 0, x60)
  near(start.x, x60)
  assert.equal(start.opacity, 1)
  const at100 = settingsRevertFrame('shown', 100, x60)
  near(at100.x, lerp(x60, 18, outElasticQuarter(0.5)))
  assert.equal(at100.opacity, 1)
})

// 右栏淡入淡出（RevertToDefaultButton.cs:129、:131、:137）：200 ms OutQuint。
// alpha = from + (to − from) · OutQuint(min(elapsed / 200, 1))。
test('右栏淡入淡出：alpha 200 ms OutQuint，0、200、400 ms 处', () => {
  near(playerRevertAlpha(0, 1, 0), 0)
  near(playerRevertAlpha(0, 1, 200), 1)
  near(playerRevertAlpha(0, 1, 400), 1)
  near(playerRevertAlpha(1, 0, 100), 1 - outQuint(0.5)) // 淡出
  near(playerRevertAlpha(1, 0.2, 200), 0.2) // 禁用淡到 0.2
})

// 右栏显示且启用时的图标（RevertToDefaultButton.cs:134-135）：RotateTo(150) 与 ScaleTo(0.7) 瞬时，
// 再 RotateTo(0, 400, OutQuint)、ScaleTo(1, 400, OutQuint)。
// rotation = 150 · (1 − OutQuint(t))；scale = 0.7 + (1 − 0.7) · OutQuint(t)；t = min(elapsed / 400, 1)。
test('右栏图标：旋转 150→0、缩放 0.7→1（400 ms，OutQuint），0、200、400 ms 处', () => {
  const at0 = playerRevertIcon(0)
  near(at0.rotation, 150)
  near(at0.scale, 0.7)
  const at200 = playerRevertIcon(200)
  near(at200.rotation, 150 * (1 - outQuint(0.5)))
  near(at200.scale, 0.7 + (1 - 0.7) * outQuint(0.5))
  const at400 = playerRevertIcon(400)
  near(at400.rotation, 0)
  near(at400.scale, 1)
})

// 右栏悬停（RevertToDefaultButton.cs:141-159）：悬停且启用时 icon RotateTo(−40, 500)（:145）、
// 按钮 ScaleTo(1.2, 300)（:149）；否则 icon RotateTo(0, 100)（:153）、按钮 ScaleTo(1, 100)（:157）。
// 进入：rotation = from + (−40 − from) · OutQuint(min(elapsed / 500, 1))，scale = from + (1.2 − from) · OutQuint(min(elapsed / 300, 1))。
test('右栏悬停进入：旋转 0→−40（500 ms），按钮缩放 1→1.2（300 ms），OutQuint；0、300、500 ms 处', () => {
  const from = { rotation: 0, scale: 1 }
  const at0 = playerHoverTransform(from, true, false, 0)
  near(at0.rotation, 0)
  near(at0.scale, 1)
  const at300 = playerHoverTransform(from, true, false, 300)
  near(at300.rotation, lerp(0, -40, outQuint(300 / 500)))
  near(at300.scale, 1.2)
  const at500 = playerHoverTransform(from, true, false, 500)
  near(at500.rotation, -40)
  near(at500.scale, 1.2)
})

// 右栏悬停离开（或禁用）：旋转回 0、缩放回 1，100 ms OutQuint。右栏悬停只在没禁用时生效（:143，IsHovered && Enabled），
// 所以禁用时即使 hovered 也走离开分支。
test('右栏悬停离开：旋转回 0、缩放回 1，100 ms OutQuint；禁用时悬停也按离开算', () => {
  const from = { rotation: -40, scale: 1.2 }
  const at50 = playerHoverTransform(from, false, false, 50)
  near(at50.rotation, lerp(-40, 0, outQuint(0.5)))
  near(at50.scale, lerp(1.2, 1, outQuint(0.5)))
  const disabledHovered = playerHoverTransform(from, true, true, 50)
  near(disabledHovered.rotation, lerp(-40, 0, outQuint(0.5)))
  near(disabledHovered.scale, lerp(1.2, 1, outQuint(0.5)))
  const at100 = playerHoverTransform(from, false, false, 100)
  near(at100.rotation, 0)
  near(at100.scale, 1)
})

// 中途反向（右栏悬停）：进入走到 200 ms 时离开。离开的起点取那一刻的 rotation 与 scale（同一原则，见上）。
// 进入 200 ms：rotation = 0 + (−40 − 0) · OutQuint(200/500)，scale = 1 + (1.2 − 1) · OutQuint(200/300)。
// 离开 50 ms：rotation = r200 + (0 − r200) · OutQuint(50/100)，scale = s200 + (1 − s200) · OutQuint(0.5)。
test('右栏悬停中途改向：离开从进入 200 ms 时的旋转与缩放起算', () => {
  const enter200 = playerHoverTransform({ rotation: 0, scale: 1 }, true, false, 200)
  near(enter200.rotation, lerp(0, -40, outQuint(200 / 500)))
  near(enter200.scale, lerp(1, 1.2, outQuint(200 / 300)))
  const leave50 = playerHoverTransform(enter200, false, false, 50)
  near(leave50.rotation, lerp(enter200.rotation, 0, outQuint(0.5)))
  near(leave50.scale, lerp(enter200.scale, 1, outQuint(0.5)))
  const leave100 = playerHoverTransform(enter200, false, false, 100)
  near(leave100.rotation, 0)
  near(leave100.scale, 1)
})

// 悬停换色的缓动进度 p（1 = 悬停色，0 = 静止色）。设置页（SettingsRevertToDefaultButton.cs:94-95）进入与离开都 300 ms；
// 右栏（RevertToDefaultButton.cs:147-148 进入 300 ms；:155-156 离开 100 ms）。p 从 fromProgress 起算。
test('悬停换色进度：设置页进入离开都 300 ms；右栏进入 300 ms、离开 100 ms（OutQuint）；右栏禁用时悬停不生效', () => {
  near(hoverColourProgress('settings', true, false, 0, 150), outQuint(0.5))
  near(hoverColourProgress('settings', false, false, 1, 300), 0)
  near(hoverColourProgress('player', true, false, 0, 150), outQuint(0.5))
  near(hoverColourProgress('player', true, false, 0, 300), 1)
  near(hoverColourProgress('player', false, false, 1, 50), lerp(1, 0, outQuint(0.5)))
  near(hoverColourProgress('player', false, false, 1, 100), 0)
  near(hoverColourProgress('player', true, true, 1, 50), lerp(1, 0, outQuint(0.5))) // 禁用时悬停按离开的 100 ms 算
})

// 中途反向（颜色）：进入走到 150 ms 时离开，离开从那一刻的进度起算。
test('悬停颜色中途改向：离开从进入 150 ms 时的进度起算', () => {
  const p150 = hoverColourProgress('player', true, false, 0, 150)
  near(p150, outQuint(0.5))
  near(hoverColourProgress('player', false, false, p150, 50), lerp(p150, 0, outQuint(0.5)))
})

// --- 4. 改键（段 D 用，先做纯函数） ---

// 一行的槽位是否都等于缺省：官方 KeyBindingRow.cs:593-596 的 SequenceEqual，有序比较（:595）。
// 槽位内键序无关（KeyCombination 构造时排序，FW KeyCombination.cs:57、:355），本仓 chordEquals 同语义。
test('改键行：槽位逐个相等才算缺省（有序，槽位内键序无关）', () => {
  const defaults: Slot[] = [chord('z'), null]
  assert.equal(slotsAtDefault([chord('z'), null], defaults), true)
  assert.equal(slotsAtDefault([chord('control', 'f4'), null], [chord('f4', 'control'), null]), true)
  assert.equal(slotsAtDefault([chord('x'), null], defaults), false) // 改了一个槽位
  assert.equal(slotsAtDefault([null, chord('z')], defaults), false) // 同一组键，顺序不同
  assert.equal(slotsAtDefault([chord('z')], defaults), false) // 长度不同
})

// 分类「全部恢复」可点：官方 KeyBindingsSubsection.cs:84，Enabled = !All(r => r.IsDefault)。
// 空分类：All 对空集为真，所以 Enabled = false（不可点）。
test('分类「全部恢复」：不是所有行都等于缺省才可点（空分类不可点）', () => {
  const d: Slot[] = [chord('z')]
  const row = (resolved: Slot[]) => ({ resolved, defaults: d })
  assert.equal(categoryResetEnabled([row([chord('z')]), row([chord('z')])]), false) // 分类里全缺省
  assert.equal(categoryResetEnabled([row([chord('z')]), row([chord('x')])]), true) // 有一行改过
  assert.equal(categoryResetEnabled([]), false) // 空分类
})

// 单行恢复（官方 KeyBindingRow.RestoreDefaults，KeyBindingRow.cs:264-277）：逐个槽位按缺省写回，走与手动改键同一条冲突检查
// （tryPersistKeyBinding(restoringDefaults: true)，:561-580）。restoringDefaults 时同一动作内的重复忽略（:552-555，调换顺序的情形）。
test('单行恢复：没有冲突时每个槽位回到缺省', () => {
  const bindings = new Map<string, Slot[]>([
    ['left', [chord('x'), chord('c')]],
    ['right', [chord('v'), null]],
  ])
  const plan = planRowRestore(bindings, 'left', [chord('z'), chord('x')])
  assert.deepEqual(plan.slots, [chord('z'), chord('x')]) // 槽位 1 的缺省 x 原本在槽位 0：同一动作，不算冲突
  assert.equal(plan.conflict, null)
})

test('单行恢复：缺省被别的动作占着 → 该槽位不动，把冲突交给调用方（弹对话框），其余槽位照常恢复', () => {
  const bindings = new Map<string, Slot[]>([
    ['left', [chord('q'), chord('w')]],
    ['right', [chord('z'), null]], // 占着 left 槽位 0 的缺省 z
  ])
  const plan = planRowRestore(bindings, 'left', [chord('z'), chord('x')])
  assert.deepEqual(plan.slots, [chord('q'), chord('x')])
  assert.deepEqual(plan.conflict, { slotIndex: 0, newSlot: chord('z'), conflict: { action: 'right', slotIndex: 0 } })
})

test('单行恢复：同一动作内调换了顺序，恢复时不报冲突', () => {
  const bindings = new Map<string, Slot[]>([['left', [chord('x'), chord('z')]]])
  const plan = planRowRestore(bindings, 'left', [chord('z'), chord('x')])
  assert.deepEqual(plan.slots, [chord('z'), chord('x')])
  assert.equal(plan.conflict, null)
})

test('单行恢复：缺省槽位为空时直接清空，不做冲突检查', () => {
  const bindings = new Map<string, Slot[]>([['left', [chord('z'), chord('c')]]])
  const plan = planRowRestore(bindings, 'left', [chord('z'), null])
  assert.deepEqual(plan.slots, [chord('z'), null])
  assert.equal(plan.conflict, null)
})

// --- 5. 接设置定义（32f 段 B：精度读设置定义，恢复写回存储） ---

// 判定读 `def.precision`（schema 里声明一处）。期望值手算：volumeMaster 缺省 0.6、精度 0.01（FW FrameworkConfigManager.cs:36）⇒ 半精度 0.005；
// maniaScrollSpeed 缺省 8、精度 0.1（ManiaRulesetConfigManager.cs:24）⇒ 半精度 0.05；布尔与枚举严格相等。
test('atDefaultOf：数值读定义里的精度，布尔与枚举严格相等', () => {
  assert.equal(atDefaultOf(0.6, SETTINGS_SCHEMA.volumeMaster), true)
  assert.equal(atDefaultOf(0.604, SETTINGS_SCHEMA.volumeMaster), true) // |Δ| = 0.004 <= 0.005
  assert.equal(atDefaultOf(0.61, SETTINGS_SCHEMA.volumeMaster), false) // |Δ| = 0.01
  assert.equal(atDefaultOf(8.04, SETTINGS_SCHEMA.maniaScrollSpeed), true) // |Δ| = 0.04 <= 0.05
  assert.equal(atDefaultOf(8.1, SETTINGS_SCHEMA.maniaScrollSpeed), false)
  assert.equal(atDefaultOf(true, SETTINGS_SCHEMA.menuTips), true)
  assert.equal(atDefaultOf(false, SETTINGS_SCHEMA.menuTips), false)
  assert.equal(atDefaultOf('always' as HudVisibilityMode, SETTINGS_SCHEMA.hudVisibilityMode), true)
  assert.equal(atDefaultOf('never' as HudVisibilityMode, SETTINGS_SCHEMA.hudVisibilityMode), false)
})

// 恢复：把缺省值写回存储（订阅者收到缺省值，右栏靠它刷新），并把缺省值交还给调用方（设置页拿它改本地镜像）。
test('revertSetting：写回缺省、通知订阅者、返回缺省值', () => {
  resetSettingsStoreForTest()
  const seen: number[] = []
  const off = subscribeSetting(SETTINGS_SCHEMA.dimLevel, (v) => seen.push(v))
  setSetting(SETTINGS_SCHEMA.dimLevel, 0.3)
  assert.equal(revertSetting(SETTINGS_SCHEMA.dimLevel), 0.7)
  assert.equal(getSetting(SETTINGS_SCHEMA.dimLevel), 0.7)
  assert.deepEqual(seen, [0.3, 0.7])
  off()
  resetSettingsStoreForTest()
})
