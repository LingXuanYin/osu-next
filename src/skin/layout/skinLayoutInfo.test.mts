// 39i：皮肤布局（官方 `SkinLayoutInfo`，`pinned-b11b274d`）的解析层——每个可换肤容器一个同名 JSON 文件（`Skin.cs:120-143`），
// 读入成 `SkinLayoutInfo`（`Skin.cs:232-281`）。期望值取自官方 JSON 的真实形状（ppy 自己的测试皮肤 `classic-layout-version-0.osk` 里的 `MainHUDComponents.json`，
// 截成三个部件）与源码里的规则，不是从实现倒推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anchorFractions, hitErrorMeterKind, hudComponentOfType, layoutDrawables, layoutFileName, parseSkinLayoutInfo, SKINNABLE_CONTAINERS } from './skinLayoutInfo.ts'

const RULESETS = ['osu', 'taiko', 'fruits', 'mania'] as const

function drawable(type: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    Type: `${type}, osu.Game, Version=2024.625.2.0, Culture=neutral, PublicKeyToken=null`,
    Position: { x: 0.0, y: 0.0 },
    Rotation: 0.0,
    Scale: { x: 1.0, y: 1.0 },
    Width: null,
    Height: null,
    Anchor: 9,
    Origin: 9,
    UsesFixedAnchor: false,
    Settings: {},
    Children: [],
    ...extra,
  }
}

const REAL_SHAPE = JSON.stringify({
  DrawableInfo: {
    global: [
      drawable('osu.Game.Skinning.LegacyComboCounter', { Position: { x: 1.2921143, y: -143.42458 }, Scale: { x: 1.28, y: 1.28 }, Anchor: 12, Origin: 12 }),
      drawable('osu.Game.Skinning.LegacyScoreCounter', { Scale: { x: 0.96, y: 0.96 }, Anchor: 33, Origin: 33 }),
      drawable('osu.Game.Skinning.LegacyHealthDisplay'),
    ],
    osu: [],
  },
})

test('三个容器的文件名是枚举值加 .json（Skin.cs:122、GlobalSkinnableContainers.cs:11-21）', () => {
  assert.deepEqual([...SKINNABLE_CONTAINERS], ['MainHUDComponents', 'SongSelect', 'Playfield'])
  assert.equal(layoutFileName('MainHUDComponents'), 'MainHUDComponents.json')
  assert.equal(layoutFileName('SongSelect'), 'SongSelect.json')
  assert.equal(layoutFileName('Playfield'), 'Playfield.json')
})

test('Anchor 是 framework 的位标志：y0=1 y1=2 y2=4 x0=8 x1=16 x2=32（Drawable.cs:2715-2762）', () => {
  assert.deepEqual(anchorFractions(9), { x: 0, y: 0 }) // TopLeft
  assert.deepEqual(anchorFractions(33), { x: 1, y: 0 }) // TopRight
  assert.deepEqual(anchorFractions(12), { x: 0, y: 1 }) // BottomLeft
  assert.deepEqual(anchorFractions(20), { x: 0.5, y: 1 }) // BottomCentre
  assert.deepEqual(anchorFractions(34), { x: 1, y: 0.5 }) // CentreRight
  assert.deepEqual(anchorFractions(18), { x: 0.5, y: 0.5 }) // Centre
})

test('官方真实形状：缺 Version 时按最新版（1）读，不迁移；类型名取最后一段、去掉程序集', () => {
  const layout = parseSkinLayoutInfo(REAL_SHAPE, 'MainHUDComponents', RULESETS)
  assert.ok(layout)
  assert.equal(layout.version, 1)
  const global = layoutDrawables(layout, null)
  assert.ok(global)
  // `LegacyComboCounter` 是旧名，经命名空间迁移改成 `LegacyDefaultComboCounter`（Skin.cs:238-239）
  assert.deepEqual(
    global.map((d) => d.type),
    ['LegacyDefaultComboCounter', 'LegacyScoreCounter', 'LegacyHealthDisplay'],
  )
  const score = global[1]!
  assert.deepEqual(score.scale, { x: 0.96, y: 0.96 })
  assert.deepEqual(anchorFractions(score.anchor), { x: 1, y: 0 })
  assert.deepEqual(anchorFractions(score.origin), { x: 1, y: 0 })
  assert.deepEqual(global[0]!.position, { x: 1.2921143, y: -143.42458 })
  assert.deepEqual(layoutDrawables(layout, 'osu'), [])
  assert.equal(layoutDrawables(layout, 'mania'), undefined)
})

test('Version 0：连击数从全局挪到每个玩法（Skin.cs:297-328）——全局只剩非连击件，四个玩法各得一份连击', () => {
  const text = JSON.stringify({
    Version: 0,
    DrawableInfo: {
      global: [drawable('osu.Game.Skinning.LegacyDefaultComboCounter'), drawable('osu.Game.Skinning.LegacyScoreCounter')],
      mania: [drawable('osu.Game.Skinning.LegacyKeyCounterDisplay')],
    },
  })
  const layout = parseSkinLayoutInfo(text, 'MainHUDComponents', RULESETS)!
  assert.equal(layout.version, 1)
  assert.deepEqual(
    layoutDrawables(layout, null)!.map((d) => d.type),
    ['LegacyScoreCounter'],
  )
  for (const r of ['osu', 'taiko', 'fruits']) assert.deepEqual(layoutDrawables(layout, r)!.map((d) => d.type), ['LegacyDefaultComboCounter'])
  // 原来就有条目的玩法：连击接在后面（`rulesetHUDComponents.Concat(comboCounters)`，:321-323）
  assert.deepEqual(layoutDrawables(layout, 'mania')!.map((d) => d.type), ['LegacyKeyCounterDisplay', 'LegacyDefaultComboCounter'])
})

test('Argon 与 Triangles 的连击件同样迁移（:310-313）；别的容器不迁移（:305）', () => {
  const body = { Version: 0, DrawableInfo: { global: [drawable('osu.Game.Screens.Play.HUD.ArgonComboCounter'), drawable('osu.Game.Screens.Play.HUD.DefaultComboCounter')] } }
  const hud = parseSkinLayoutInfo(JSON.stringify(body), 'MainHUDComponents', RULESETS)!
  assert.deepEqual(layoutDrawables(hud, null), [])
  assert.deepEqual(layoutDrawables(hud, 'taiko')!.map((d) => d.type), ['ArgonComboCounter', 'DefaultComboCounter'])
  const songSelect = parseSkinLayoutInfo(JSON.stringify(body), 'SongSelect', RULESETS)!
  assert.equal(layoutDrawables(songSelect, null)!.length, 2)
  assert.equal(layoutDrawables(songSelect, 'taiko'), undefined)
})

test('旧格式（裸列表）按 Version 0 读进全局，再走迁移（Skin.cs:254-264）', () => {
  const naked = JSON.stringify([drawable('osu.Game.Skinning.LegacyHealthDisplay'), drawable('osu.Game.Skinning.LegacyDefaultComboCounter')])
  const layout = parseSkinLayoutInfo(naked, 'MainHUDComponents', RULESETS)!
  assert.deepEqual(layoutDrawables(layout, null)!.map((d) => d.type), ['LegacyHealthDisplay'])
  assert.deepEqual(layoutDrawables(layout, 'osu')!.map((d) => d.type), ['LegacyDefaultComboCounter'])
})

test('命名空间迁移：SongProgress、PerformancePointsCounter、UnstableRateCounter（Skin.cs:237-240）', () => {
  const text = JSON.stringify({
    DrawableInfo: {
      global: [drawable('osu.Game.Screens.Play.SongProgress'), drawable('osu.Game.Screens.Play.HUD.PerformancePointsCounter'), drawable('osu.Game.Screens.Play.HUD.UnstableRateCounter')],
    },
  })
  const layout = parseSkinLayoutInfo(text, 'MainHUDComponents', RULESETS)!
  assert.deepEqual(layoutDrawables(layout, null)!.map((d) => d.type), ['DefaultSongProgress', 'TrianglesPerformancePointsCounter', 'TrianglesUnstableRateCounter'])
})

test('文件不是合法 JSON、或是 null：当作这个容器没有布局（官方捕获异常后跳过，Skin.cs:129-142）', () => {
  assert.equal(parseSkinLayoutInfo('{ not json', 'MainHUDComponents', RULESETS), null)
  assert.equal(parseSkinLayoutInfo('null', 'MainHUDComponents', RULESETS), null)
  assert.equal(parseSkinLayoutInfo('', 'MainHUDComponents', RULESETS), null)
})

test('缺 DrawableInfo 的对象：读成空布局（字段有初值，SkinLayoutInfo.cs:37）', () => {
  const layout = parseSkinLayoutInfo('{"Version":1}', 'MainHUDComponents', RULESETS)!
  assert.equal(layoutDrawables(layout, null), undefined)
})

test('类型名到 HUD 部件：旧版 / 内置各一族；不是这五件的返回 null', () => {
  assert.deepEqual(hudComponentOfType('LegacyHealthDisplay'), { role: 'health', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('ArgonHealthDisplay'), { role: 'health', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('DefaultHealthDisplay'), { role: 'health', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('LegacyScoreCounter'), { role: 'score', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('ArgonScoreCounter'), { role: 'score', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('LegacyAccuracyCounter'), { role: 'accuracy', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('DefaultAccuracyCounter'), { role: 'accuracy', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('LegacyDefaultComboCounter'), { role: 'combo', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('LegacyManiaComboCounter'), { role: 'combo', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('ArgonComboCounter'), { role: 'combo', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('LegacyKeyCounterDisplay'), { role: 'keyCounter', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('ArgonKeyCounterDisplay'), { role: 'keyCounter', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('DefaultKeyCounterDisplay'), { role: 'keyCounter', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('BarHitErrorMeter'), { role: 'hitError', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('LegacySongProgress'), { role: 'songProgress', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('ArgonSongProgress'), { role: 'songProgress', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('DefaultSongProgress'), { role: 'songProgress', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('ColourHitErrorMeter'), { role: 'hitError', family: 'builtin' })
  assert.deepEqual(hudComponentOfType('LegacyBarHitErrorMeter'), { role: 'hitError', family: 'legacy' })
  assert.deepEqual(hudComponentOfType('FlowKeyCounterDisplay'), { role: 'flowKeyCounter', family: 'builtin' })
  assert.equal(hitErrorMeterKind('BarHitErrorMeter'), 'bar')
  assert.equal(hitErrorMeterKind('ColourHitErrorMeter'), 'colour')
  assert.equal(hitErrorMeterKind('LegacyBarHitErrorMeter'), 'legacyBar')
  assert.equal(hitErrorMeterKind('ArgonKeyCounterDisplay'), null)
  assert.equal(hudComponentOfType('ArgonWedgePiece'), null)
})
