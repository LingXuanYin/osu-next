// `loaderSettingsRules.ts` 单测（16e）：过渡屏右栏的规则表与取值。期望值都是字面量，出处是官方 `pinned-b11b274d`（行号写在每条上）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backgroundBrightnessAt } from './loaderTimeline.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import {
  GROUP_ITEM_SPACING,
  GROUP_SPACING,
  LOADER_SETTINGS_GROUPS,
  SIDE_COLUMN_WIDTH,
  brightnessAt,
  groupTargets,
  initialBrightness,
  pointOnVerticalScrollbar,
  previewPlan,
  retargetBrightness,
} from './loaderSettingsRules.ts'

// ---- 预览（`PlayerLoader.cs:514-537`）-------------------------------------------------------------------

test('悬停视觉组：压暗取用户值、模糊 = 用户等级 × 25、撤掉 0.8 压暗（`PlayerLoader.cs:516-525`，`BackgroundScreenBeatmap.cs:25`、`:168-170`）', () => {
  assert.deepEqual(previewPlan({ visualHovered: true, quickRestart: false, leaving: false, userDim: 0.7, userBlur: 0 }), {
    previewing: true,
    dim: 0.7,
    blurPx: 0,
    brightness: 1,
  })
  assert.deepEqual(previewPlan({ visualHovered: true, quickRestart: false, leaving: false, userDim: 0.3, userBlur: 0.4 }), {
    previewing: true,
    dim: 0.3,
    blurPx: 10,
    brightness: 1,
  })
  const edge = previewPlan({ visualHovered: true, quickRestart: false, leaving: false, userDim: 1, userBlur: 1 })
  assert.equal(edge.dim, 1)
  assert.equal(edge.blurPx, 25)
})

test('不预览：加载页自己的值——压暗 0、模糊 15、亮度 0.8（`PlayerLoader.cs:53`、`:132`、`:529-536`，`UserDimContainer.cs:50`）', () => {
  assert.deepEqual(previewPlan({ visualHovered: false, quickRestart: false, leaving: false, userDim: 0.3, userBlur: 0.4 }), {
    previewing: false,
    dim: 0,
    blurPx: 15,
    brightness: 0.8,
  })
})

test('快速重开：没悬停也预览（`PlayerLoader.cs:516` 的 `|| QuickRestart`）', () => {
  assert.deepEqual(previewPlan({ visualHovered: false, quickRestart: true, leaving: false, userDim: 0.3, userBlur: 0.4 }), {
    previewing: true,
    dim: 0.3,
    blurPx: 10,
    brightness: 1,
  })
})

test('放行或 Esc 之后亮度回到 1（`PlayerLoader.cs:418`、`:442` 把 BackgroundBrightnessReduction 设回 false），压暗与模糊不动', () => {
  assert.deepEqual(previewPlan({ visualHovered: false, quickRestart: false, leaving: true, userDim: 0.3, userBlur: 0.4 }), {
    previewing: false,
    dim: 0,
    blurPx: 15,
    brightness: 1,
  })
})

test('用户值越界或不是数：夹到 0–1（与 `computeBackgroundVisual` 同一口径）', () => {
  const high = previewPlan({ visualHovered: true, quickRestart: false, leaving: false, userDim: 1.5, userBlur: -0.2 })
  assert.equal(high.dim, 1)
  assert.equal(high.blurPx, 0)
  assert.equal(previewPlan({ visualHovered: true, quickRestart: false, leaving: false, userDim: Number.NaN, userBlur: Number.NaN }).dim, 0)
})

// ---- 组头与折叠（`SettingsToolboxGroup.cs:162-203`）------------------------------------------------------

test('组的目标：展开时内容恒开；指针在组内背景与按钮淡到 1，组外 0.1 与 0（`:182`、`:201-202`）', () => {
  assert.deepEqual(groupTargets({ expanded: true, mouseInBounds: false, draggingChild: false }), {
    contentOpen: true,
    titleGray: 1,
    backgroundAlpha: 0.1,
    buttonAlpha: 0,
  })
  assert.deepEqual(groupTargets({ expanded: true, mouseInBounds: true, draggingChild: false }), {
    contentOpen: true,
    titleGray: 1,
    backgroundAlpha: 1,
    buttonAlpha: 1,
  })
})

test('折叠：指针在组外且没在拖子控件时内容收到 0、标题变灰 0.7（`:182`、`:190-194`）', () => {
  assert.deepEqual(groupTargets({ expanded: false, mouseInBounds: false, draggingChild: false }), {
    contentOpen: false,
    titleGray: 0.7,
    backgroundAlpha: 0.1,
    buttonAlpha: 0,
  })
})

test('折叠状态下指针移入组内、或在拖组内的滑条：内容自动展开，标题仍是灰的（标题只跟折叠状态走，`:194`）', () => {
  const inside = groupTargets({ expanded: false, mouseInBounds: true, draggingChild: false })
  assert.equal(inside.contentOpen, true)
  assert.equal(inside.titleGray, 0.7)
  const dragging = groupTargets({ expanded: false, mouseInBounds: false, draggingChild: true })
  assert.equal(dragging.contentOpen, true)
  assert.equal(dragging.titleGray, 0.7)
  assert.equal(dragging.backgroundAlpha, 0.1)
})

// ---- 三个组与条目（顺序、控件、读写的键）---------------------------------------------------------------------

test('版式常量：右栏宽 320、组间距 20、条目间距 15（`PlayerLoader.cs:244`、`:265`，`SettingsToolboxGroup.cs:26`、`:43`）', () => {
  assert.equal(SIDE_COLUMN_WIDTH, 320)
  assert.equal(GROUP_SPACING, 20)
  assert.equal(GROUP_ITEM_SPACING, 15)
})

test('三个组的顺序与条目（`PlayerLoader.cs:271-276`，`VisualSettings.cs:23-43`，`AudioSettings.cs:21-32`，`InputSettings.cs:14-31`）', () => {
  assert.deepEqual(
    LOADER_SETTINGS_GROUPS.map((g) => [g.id, g.items.map((i) => i.id)]),
    [
      ['visual', ['background-dim', 'background-blur', 'storyboard-video', 'beatmap-skins', 'beatmap-colours', 'combo-colour-normalisation']],
      ['audio', ['beatmap-hitsounds']],
      ['input', ['mouse-buttons-disabled']],
    ],
  )
})

test('条目的控件类型、范围与读写的键：与设置页同一份（`OsuConfigManager.cs:119`、`:128-131`、`:142-143`、`:218`）', () => {
  const [visual, audio, input] = LOADER_SETTINGS_GROUPS
  const [dim, blur, storyboard, skins, colours, normalisation] = visual.items
  for (const slider of [dim, blur, normalisation]) {
    assert.equal(slider.kind, 'slider')
    if (slider.kind === 'slider') {
      assert.deepEqual([slider.min, slider.max, slider.step], [0, 1, 0.01])
    }
  }
  assert.equal(dim.kind === 'slider' && dim.def, SETTINGS_SCHEMA.dimLevel)
  assert.equal(blur.kind === 'slider' && blur.def, SETTINGS_SCHEMA.blurLevel)
  assert.equal(normalisation.kind === 'slider' && normalisation.def, SETTINGS_SCHEMA.comboColourNormalisation)
  assert.deepEqual(storyboard.kind === 'toggle' && storyboard.binding, { type: 'setting', def: SETTINGS_SCHEMA.showStoryboard, invert: false })
  assert.deepEqual(skins.kind === 'toggle' && skins.binding, { type: 'skinSwitch', field: 'beatmapSkins' })
  assert.deepEqual(colours.kind === 'toggle' && colours.binding, { type: 'skinSwitch', field: 'beatmapColours' })
  assert.deepEqual(audio.items[0].kind === 'toggle' && audio.items[0].binding, { type: 'skinSwitch', field: 'beatmapHitsounds' })
  // 勾上 = 禁用（官方 `MouseDisableButtons`），本仓存的是反义的「允许」，所以取反（`InputSettings.cs:24-28`）。
  assert.deepEqual(input.items[0].kind === 'toggle' && input.items[0].binding, { type: 'setting', def: SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, invert: true })
})

test('条目与组的文案', () => {
  assert.deepEqual(
    LOADER_SETTINGS_GROUPS.map((g) => [g.title, g.items.map((i) => i.label)]),
    [
      ['视觉设置', ['背景压暗', '背景模糊', '故事板与视频', '谱面皮肤（谱面自带素材覆盖玩家皮肤）', '谱面连击色', '连击色归一化']],
      ['音频设置', ['谱面打击音']],
      ['输入设置', ['游玩中禁用鼠标按键']],
    ],
  )
})

// ---- 滚动条（`OsuScrollContainer.cs:138-141` 的 `OsuScrollbar.OnHover` 返回 true，滚动条在上就算悬停在窗格上）--------------------------

test('指针在滚动条上：容器右缘向左一个滚动条宽的竖条；没有滚动条（宽 0）或在条外都不算', () => {
  const rect = { left: 100, right: 420, top: 40, bottom: 600 }
  assert.equal(pointOnVerticalScrollbar(rect, 15, 410, 300), true)
  assert.equal(pointOnVerticalScrollbar(rect, 15, 420, 40), true)
  assert.equal(pointOnVerticalScrollbar(rect, 15, 404, 300), false, '条的左边一格')
  assert.equal(pointOnVerticalScrollbar(rect, 15, 410, 39), false, '容器上方')
  assert.equal(pointOnVerticalScrollbar(rect, 15, 421, 300), false, '容器右侧')
  assert.equal(pointOnVerticalScrollbar(rect, 0, 419, 300), false, '内容没溢出时没有滚动条')
})

// ---- 亮度跟随（`BackgroundBrightnessReduction` 的 `FadeColour(Gray(…), 200)`，缺省线性，`PlayerLoader.cs:132`）--------------------------

test('亮度：目标一变就从当前值起 200 ms 线性走到新目标；目标没变不重新计时', () => {
  let f = initialBrightness()
  assert.equal(brightnessAt(f, 0), 1)
  f = retargetBrightness(f, 0.8, 0)
  assert.equal(brightnessAt(f, 0), 1)
  assert.ok(Math.abs(brightnessAt(f, 100) - 0.9) < 1e-12)
  assert.equal(brightnessAt(f, 200), 0.8)
  assert.equal(brightnessAt(f, 5000), 0.8)
  // 同一个目标再来一次：不重新计时。
  const same = retargetBrightness(f, 0.8, 1000)
  assert.equal(same, f)
  // 走到一半（t=50 时是 0.95）改向 1：从 0.95 起、再 200 ms 线性回 1（t=150 时 0.975）。
  const half = retargetBrightness(retargetBrightness(initialBrightness(), 0.8, 0), 1, 50)
  assert.ok(Math.abs(brightnessAt(half, 50) - 0.95) < 1e-12)
  assert.ok(Math.abs(brightnessAt(half, 150) - 0.975) < 1e-12)
  assert.equal(brightnessAt(half, 250), 1)
})

test('亮度：没有悬停时，跟随目标得到的曲线与 `loaderTimeline` 的进场压下、放行回升逐点相同', () => {
  const releaseAt = 500
  const entered = retargetBrightness(initialBrightness(), 0.8, 0)
  const released = retargetBrightness(entered, 1, releaseAt)
  for (const t of [0, 50, 100, 199, 200, 300, 499, 500, 550, 600, 699, 700, 900]) {
    const f = t < releaseAt ? entered : released
    assert.ok(Math.abs(brightnessAt(f, t) - backgroundBrightnessAt(t, releaseAt)) < 1e-12, `t=${t}`)
  }
  // 进场 100 ms 时放行（压到一半）：从 0.9 起回升，不是从 0.8。
  assert.ok(Math.abs(brightnessAt(retargetBrightness(entered, 1, 100), 200) - backgroundBrightnessAt(200, 100)) < 1e-12)
})
