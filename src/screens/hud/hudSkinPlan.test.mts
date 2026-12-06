// 39i：HUD 每个可换肤部件用哪一族的外观（旧版皮肤位图 / 内置），由皮肤链此刻能提供什么决定。
//
// 官方的链（`SkinManager.cs:329-345`）：当前皮肤 → classic 默认皮肤 → Triangles；旧版皮肤的 HUD 容器（`LegacySkin.cs:375-471`）总是由旧版皮肤给出，
// 缺的贴图沿链落到 classic 的位图。classic 的贴图不是 MIT、本仓不能带，所以本仓的「下一层」是内置外观：缺素材的部件逐个回落（故事 284、524），
// 不是整套 HUD 二选一。已知偏离写在 `.scratch/rebuild/lane-reports-2026-10-01/39i-evidence/rules-table.md`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SkinLayoutInfo, SerialisedDrawable } from '../../skin/layout/skinLayoutInfo.ts'
import type { LegacyFontKind } from '../../skin/legacyFont.ts'
import { defaultKeyCounterKind, planHudSkin, type HudSkinPlanLayer, type HudSkinPlanSource } from './hudSkinPlan.ts'

function drawable(type: string, extra: Partial<SerialisedDrawable> = {}): SerialisedDrawable {
  return { type, position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, width: null, height: null, anchor: 9, origin: 9, usesFixedAnchor: false, settings: {}, children: [], ...extra }
}

function layout(lists: Record<string, SerialisedDrawable[]>): SkinLayoutInfo {
  return { version: 1, drawableInfo: new Map(Object.entries(lists)) }
}

function layer(textures: readonly string[], hud: SkinLayoutInfo | null = null): HudSkinPlanLayer {
  const set = new Set(textures)
  return {
    getTextureUrl: (name) => (set.has(name) ? `url:${name}` : null),
    getAnimationFrameUrls: (name) => (set.has(`${name}-0`) ? [`url:${name}-0`] : []),
    getLayout: (container) => (container === 'MainHUDComponents' ? hud : null),
  }
}

function source(opts: { layers: HudSkinPlanLayer[]; user?: boolean; fonts?: LegacyFontKind[] }): HudSkinPlanSource {
  return {
    legacyLayers: () => opts.layers,
    hasUserSkin: () => opts.user ?? opts.layers.length > 0,
    providesLegacyFont: (kind) => (opts.fonts ?? []).includes(kind),
  }
}

const HEALTH = ['scorebar-bg', 'scorebar-colour']
const KEYS = ['inputoverlay-key', 'inputoverlay-background']

test('没有任何皮肤层：五件全是内置、全部可见，Argon 的底板与血条线保留', () => {
  const plan = planHudSkin(source({ layers: [] }), 'osu')
  for (const role of ['health', 'score', 'accuracy', 'combo', 'keyCounter'] as const) {
    assert.deepEqual({ family: plan[role].family, visible: plan[role].visible, placement: plan[role].placement }, { family: 'builtin', visible: true, placement: null }, role)
  }
  assert.equal(plan.argonDecor, true)
  assert.equal(plan.healthLayer, null)
})

test('只提供血条的极简皮肤：血条换成皮肤位图，其余四件回落内置；底板与血条线随之收起（逐元素回落）', () => {
  const user = layer(HEALTH)
  const plan = planHudSkin(source({ layers: [user] }), 'osu')
  assert.equal(plan.health.family, 'legacy')
  assert.equal(plan.healthLayer, user)
  for (const role of ['score', 'accuracy', 'combo', 'keyCounter'] as const) assert.equal(plan[role].family, 'builtin', role)
  assert.ok(plan.combo.visible && plan.keyCounter.visible)
  assert.equal(plan.argonDecor, false)
})

test('血条只有背景没有填充条：回落内置（官方会画出没有填充的空条，本仓没有 classic 的位图可补）', () => {
  const plan = planHudSkin(source({ layers: [layer(['scorebar-bg'])] }), 'osu')
  assert.equal(plan.health.family, 'builtin')
})

test('血条填充条是逐帧的（scorebar-colour-0）也算有（官方 GetAnimation 先找帧，LegacyHealthDisplay.cs:165-175）', () => {
  const plan = planHudSkin(source({ layers: [layer(['scorebar-bg', 'scorebar-colour-0'])] }), 'osu')
  assert.equal(plan.health.family, 'legacy')
})

test('完整的 osu 皮肤：血条、分数、准确率、连击、按键计数器都取皮肤位图', () => {
  const plan = planHudSkin(source({ layers: [layer([...HEALTH, ...KEYS])], fonts: ['score', 'combo'] }), 'osu')
  for (const role of ['health', 'score', 'accuracy', 'combo', 'keyCounter'] as const) assert.equal(plan[role].family, 'legacy', role)
  assert.equal(plan.argonDecor, false)
})

test('分数与准确率共用 score 字体（LegacyScoreCounter.cs:27、LegacyAccuracyCounter.cs:24），连击用 combo 字体（LegacyDefaultComboCounter.cs:66）：只有 combo 字体时分数不换', () => {
  const plan = planHudSkin(source({ layers: [layer([])], fonts: ['combo'] }), 'osu')
  assert.equal(plan.score.family, 'builtin')
  assert.equal(plan.accuracy.family, 'builtin')
  assert.equal(plan.combo.family, 'legacy')
  assert.equal(plan.argonDecor, true)
})

test('按键计数器：osu / catch 有（OsuLegacySkinTransformer.cs:114、CatchLegacySkinTransformer.cs:82），taiko / mania 的旧版容器里没有，沿用内置', () => {
  const skin = source({ layers: [layer(KEYS)], fonts: ['combo'] })
  assert.equal(planHudSkin(skin, 'osu').keyCounter.family, 'legacy')
  assert.equal(planHudSkin(skin, 'catch').keyCounter.family, 'legacy')
  assert.equal(planHudSkin(skin, 'taiko').keyCounter.family, 'builtin')
  assert.equal(planHudSkin(skin, 'mania').keyCounter.family, 'builtin')
  assert.ok(planHudSkin(skin, 'taiko').keyCounter.visible)
})

test('只有按键贴图之一（inputoverlay-key 或 inputoverlay-background）也换：官方的缺图是单个精灵空着，本仓回落的是整件', () => {
  assert.equal(planHudSkin(source({ layers: [layer(['hitcircle', 'inputoverlay-key'])] }), 'osu').keyCounter.family, 'legacy')
  assert.equal(planHudSkin(source({ layers: [layer(['hitcircle', 'inputoverlay-background'])] }), 'osu').keyCounter.family, 'legacy')
})

test('旧版按键计数器所在的玩法容器要先被提供：osu 要有 combo 字体或 hitcircle，catch 要有 combo 字体或 fruit-pear（IsProvidingLegacyResources，LegacySkinTransformer.cs:19、OsuLegacySkinTransformer.cs:19、CatchLegacySkinTransformer.cs:16、:18）', () => {
  // 只有按键贴图：容器不给，按键计数器仍是内置的
  assert.equal(planHudSkin(source({ layers: [layer(KEYS)] }), 'osu').keyCounter.family, 'builtin')
  assert.equal(planHudSkin(source({ layers: [layer(KEYS)] }), 'catch').keyCounter.family, 'builtin')
  // 各自玩法的标志贴图
  assert.equal(planHudSkin(source({ layers: [layer([...KEYS, 'hitcircle'])] }), 'osu').keyCounter.family, 'legacy')
  assert.equal(planHudSkin(source({ layers: [layer([...KEYS, 'fruit-pear'])] }), 'catch').keyCounter.family, 'legacy')
  // 别的玩法的标志贴图不算
  assert.equal(planHudSkin(source({ layers: [layer([...KEYS, 'fruit-pear'])] }), 'osu').keyCounter.family, 'builtin')
  assert.equal(planHudSkin(source({ layers: [layer([...KEYS, 'hitcircle'])] }), 'catch').keyCounter.family, 'builtin')
  // combo 字体对所有玩法都算（基类的判据）
  assert.equal(planHudSkin(source({ layers: [layer(KEYS)], fonts: ['combo'] }), 'osu').keyCounter.family, 'legacy')
})

test('catch：旧版皮肤提供旧版容器时，HUD 里没有连击数（CatchLegacySkinTransformer.cs:80-85，连击在接盘区，39e）；没有 combo 字体就还是内置的', () => {
  const withFont = planHudSkin(source({ layers: [layer([])], fonts: ['combo'] }), 'catch')
  assert.deepEqual({ family: withFont.combo.family, visible: withFont.combo.visible }, { family: 'legacy', visible: false })
  const without = planHudSkin(source({ layers: [layer([])] }), 'catch')
  assert.deepEqual({ family: without.combo.family, visible: without.combo.visible }, { family: 'builtin', visible: true })
})

test('osu / taiko / mania 的旧版连击数在 HUD 里（Osu…cs:113、Taiko…cs:87、ManiaLegacySkinTransformer.cs:130）', () => {
  for (const mode of ['osu', 'taiko', 'mania'] as const) {
    const plan = planHudSkin(source({ layers: [layer([])], fonts: ['combo'] }), mode)
    assert.deepEqual({ family: plan.combo.family, visible: plan.combo.visible }, { family: 'legacy', visible: true }, mode)
  }
})

test('只有谱面层、没有玩家皮肤：谱面层没有 score 字体就不提供全局 HUD 容器（LegacyBeatmapSkin.cs:54-65），血条也不换', () => {
  const beatmap = layer(HEALTH)
  const without = planHudSkin(source({ layers: [beatmap], user: false }), 'osu')
  assert.equal(without.health.family, 'builtin')
  const withFont = planHudSkin(source({ layers: [beatmap], user: false, fonts: ['score'] }), 'osu')
  assert.equal(withFont.health.family, 'legacy')
  assert.equal(withFont.score.family, 'legacy')
})

test('谱面层先于玩家层（皮肤链顺序）：血条取最先有 scorebar-bg 的那一层，整件的贴图都从它取', () => {
  const beatmap = layer(HEALTH)
  const user = layer(HEALTH)
  assert.equal(planHudSkin(source({ layers: [beatmap, user], fonts: ['score'] }), 'osu').healthLayer, beatmap)
  // 谱面层缺填充条：官方的 FindProvider 只看 bg，找到谱面层就用它（缺的填充条画不出来）；本仓这一层不完整，整件回落内置
  const partial = layer(['scorebar-bg'])
  const plan = planHudSkin(source({ layers: [partial, user] }), 'osu')
  assert.equal(plan.health.family, 'builtin')
})

test('布局 JSON：列出的部件用 JSON 里的锚点、原点、位置、缩放（ApplySerialisedInfo，SerialisableDrawableExtensions.cs:19-27）', () => {
  const hud = layout({ global: [drawable('LegacyScoreCounter', { anchor: 9, origin: 9, position: { x: 12, y: 30 }, scale: { x: 1.5, y: 1.5 } })] })
  const plan = planHudSkin(source({ layers: [layer([], hud)], fonts: ['score'] }), 'osu')
  assert.equal(plan.score.family, 'legacy')
  assert.deepEqual(plan.score.placement, { anchor: { x: 0, y: 0 }, origin: { x: 0, y: 0 }, position: { x: 12, y: 30 }, scale: { x: 1.5, y: 1.5 } })
  // 没列出的件仍走默认规则（票面：未配置逐元素回落）
  assert.equal(plan.accuracy.placement, null)
  assert.equal(plan.accuracy.family, 'legacy')
})

test('布局 JSON 写的是内置那一族（ArgonScoreCounter）：即使皮肤有位图数字也用内置，位置照 JSON', () => {
  const hud = layout({ global: [drawable('ArgonScoreCounter', { anchor: 33, origin: 33, position: { x: -5, y: 7 } })] })
  const plan = planHudSkin(source({ layers: [layer([], hud)], fonts: ['score'] }), 'osu')
  assert.equal(plan.score.family, 'builtin')
  assert.deepEqual(plan.score.placement?.anchor, { x: 1, y: 0 })
  assert.deepEqual(plan.score.placement?.position, { x: -5, y: 7 })
})

test('布局 JSON 写旧版那一族但皮肤没有对应位图：回落内置，位置仍照 JSON', () => {
  const hud = layout({ global: [drawable('LegacyHealthDisplay', { position: { x: 3, y: 4 } })] })
  const plan = planHudSkin(source({ layers: [layer([], hud)] }), 'osu')
  assert.equal(plan.health.family, 'builtin')
  assert.deepEqual(plan.health.placement?.position, { x: 3, y: 4 })
})

test('同一件既在玩法条目又在全局条目里：玩法条目优先（连击迁移后住在玩法条目里，Skin.cs:319-324）', () => {
  const hud = layout({
    global: [drawable('LegacyDefaultComboCounter', { position: { x: 1, y: 1 } })],
    osu: [drawable('LegacyDefaultComboCounter', { position: { x: 9, y: 9 } })],
  })
  const plan = planHudSkin(source({ layers: [layer([], hud)], fonts: ['combo'] }), 'osu')
  assert.deepEqual(plan.combo.placement?.position, { x: 9, y: 9 })
  // 别的玩法读不到 osu 的条目，只读全局的
  const taiko = planHudSkin(source({ layers: [layer([], hud)], fonts: ['combo'] }), 'taiko')
  assert.deepEqual(taiko.combo.placement?.position, { x: 1, y: 1 })
})

test('布局里的玩法短名：catch 是 fruits', () => {
  const hud = layout({ fruits: [drawable('LegacyKeyCounterDisplay', { position: { x: 2, y: 3 } })] })
  const plan = planHudSkin(source({ layers: [layer(KEYS, hud)] }), 'catch')
  assert.deepEqual(plan.keyCounter.placement?.position, { x: 2, y: 3 })
  assert.equal(planHudSkin(source({ layers: [layer(KEYS, hud)] }), 'osu').keyCounter.placement, null)
})

test('布局里的类型不是这五件（误差条、歌曲进度、底板……）：不影响这五件的计划', () => {
  const hud = layout({ global: [drawable('BarHitErrorMeter'), drawable('LegacySongProgress'), drawable('ArgonWedgePiece')] })
  const plan = planHudSkin(source({ layers: [layer([], hud)] }), 'osu')
  for (const role of ['health', 'score', 'accuracy', 'combo', 'keyCounter'] as const) assert.equal(plan[role].placement, null, role)
})

test('没有旧版件：不是旧版整套布局（Argon 进度条与左右两份误差条）；有任一旧版件（含只有按键计数器）：整套换成旧版布局', () => {
  assert.equal(planHudSkin(source({ layers: [] }), 'osu').legacyLayout, false)
  assert.equal(planHudSkin(source({ layers: [layer([])] }), 'osu').legacyLayout, false, '有玩家皮肤但没有任何 HUD 位图：没有旧版件，不换')
  for (const [textures, fonts, mode] of [
    [HEALTH, [], 'osu'],
    [[], ['score'], 'osu'],
    [[], ['combo'], 'taiko'],
    [['hitcircle', ...KEYS], [], 'osu'],
  ] as const) {
    assert.equal(planHudSkin(source({ layers: [layer(textures)], fonts: [...fonts] }), mode).legacyLayout, true, `${mode} ${textures.join(',')} ${fonts.join(',')}`)
  }
})

test('歌曲进度：没有布局时跟着整套布局（旧版圆圈 / Argon 条）；布局写了哪个类型就用哪个，位置照布局', () => {
  assert.equal(planHudSkin(source({ layers: [] }), 'osu').songProgress.family, 'builtin')
  assert.equal(planHudSkin(source({ layers: [layer(HEALTH)] }), 'osu').songProgress.family, 'legacy')
  assert.equal(planHudSkin(source({ layers: [layer(HEALTH)] }), 'osu').songProgress.placement, null)
  const legacyEntry = layout({ global: [drawable('LegacySongProgress', { position: { x: 7, y: 8 }, anchor: 33, origin: 34 })] })
  const forced = planHudSkin(source({ layers: [layer([], legacyEntry)] }), 'osu').songProgress
  assert.equal(forced.family, 'legacy', '布局写了旧版圆圈：没有任何旧版件也画圆圈（它不用位图）')
  assert.deepEqual(forced.placement?.position, { x: 7, y: 8 })
  const argonEntry = layout({ global: [drawable('ArgonSongProgress')] })
  assert.equal(planHudSkin(source({ layers: [layer(HEALTH, argonEntry)] }), 'osu').songProgress.family, 'builtin', '布局写了 Argon 条：旧版皮肤下也用 Argon 条')
})

// #10 A7、A15：误差条的种类与位置都由计划给出（官方 12df2e4 之后误差条住在各玩法的 HUD 容器里）：
//   - 内置（Argon；官方 Triangles 同位置）：osu / taiko / mania 两份 `BarHitErrorMeter`，左中线一份、右中线一份并镜像（`ArgonSkin.cs:139-151`、
//     `TaikoArgonSkinTransformer.cs:57-69`、`ManiaArgonSkinTransformer.cs:62-74`）；catch 两份 `ColourHitErrorMeter`，28 块、间距 1.25、方形，同样左右各一（`CatchArgonSkinTransformer.cs:51-69`）；
//   - 旧版整套布局：osu / taiko / mania 一份 `LegacyBarHitErrorMeter`，底部居中（`LegacySkin.cs:425-429`、`OsuLegacySkinTransformer.cs:109-113`…）；
//     catch 一份 `ColourHitErrorMeter`，BottomCentre / CentreLeft、旋转 −90°、缩放 1.7（`CatchLegacySkinTransformer.cs:78-87`）。
const CATCH_COLOUR = { count: 28, spacing: 1.25, shape: 'square' }

test('误差条（内置）：osu / taiko / mania 左右两份 Bar（右边镜像）；catch 左右两份彩色方块条（28 块、间距 1.25、方形，右边镜像）', () => {
  for (const mode of ['osu', 'taiko', 'mania'] as const) {
    const meters = planHudSkin(source({ layers: [] }), mode).hitErrors
    assert.deepEqual(
      meters.map((m) => [m.kind, m.placement.anchor, m.placement.origin, m.placement.scale]),
      [
        ['bar', { x: 0, y: 0.5 }, { x: 0, y: 0.5 }, { x: 1, y: 1 }],
        ['bar', { x: 1, y: 0.5 }, { x: 0, y: 0.5 }, { x: -1, y: 1 }],
      ],
      mode,
    )
  }
  const catchMeters = planHudSkin(source({ layers: [] }), 'catch').hitErrors
  assert.deepEqual(
    catchMeters.map((m) => [m.kind, m.placement.anchor, m.placement.origin, m.placement.scale, m.colour]),
    [
      ['colour', { x: 0, y: 0.5 }, { x: 0, y: 0.5 }, { x: 1, y: 1 }, CATCH_COLOUR],
      ['colour', { x: 1, y: 0.5 }, { x: 0, y: 0.5 }, { x: -1, y: 1 }, CATCH_COLOUR],
    ],
  )
})

test('误差条（旧版整套布局）：osu / taiko / mania 一份旧版横条，底部居中；catch 一份彩色方块条，BottomCentre / CentreLeft、−90°、× 1.7', () => {
  for (const mode of ['osu', 'taiko', 'mania'] as const) {
    const meters = planHudSkin(source({ layers: [layer(HEALTH)] }), mode).hitErrors
    assert.equal(meters.length, 1, mode)
    assert.equal(meters[0]!.kind, 'legacyBar', mode)
    assert.deepEqual(meters[0]!.placement, { anchor: { x: 0.5, y: 1 }, origin: { x: 0.5, y: 1 }, position: { x: 0, y: 0 }, scale: { x: 1, y: 1 } }, mode)
  }
  const catchMeters = planHudSkin(source({ layers: [layer(HEALTH)] }), 'catch').hitErrors
  assert.equal(catchMeters.length, 1)
  assert.equal(catchMeters[0]!.kind, 'colour')
  assert.deepEqual(catchMeters[0]!.colour, CATCH_COLOUR)
  assert.deepEqual(catchMeters[0]!.placement, { anchor: { x: 0.5, y: 1 }, origin: { x: 0, y: 0.5 }, position: { x: 0, y: 0 }, scale: { x: 1.7, y: 1.7 }, rotation: -90 })
})

test('误差条（布局 JSON）：每个误差条条目一份，种类照类型名、位置照条目（含旋转）；彩色方块条的设置读条目的 Settings，缺的取官方缺省（20 块、间距 2、圆形）', () => {
  const hud = layout({
    global: [
      drawable('BarHitErrorMeter', { rotation: -90, anchor: 20, origin: 10 }),
      drawable('ColourHitErrorMeter', { position: { x: 5, y: 6 }, settings: { judgement_count: 12, judgement_spacing: 3.5, judgement_shape: 1 } }),
      drawable('ColourHitErrorMeter'),
      drawable('LegacyBarHitErrorMeter', { anchor: 20, origin: 20 }),
    ],
  })
  const plan = planHudSkin(source({ layers: [layer([], hud)] }), 'osu')
  assert.deepEqual(
    plan.hitErrors.map((m) => m.kind),
    ['bar', 'colour', 'colour', 'legacyBar'],
  )
  assert.equal(plan.hitErrors[0]!.placement.rotation, -90)
  assert.deepEqual(plan.hitErrors[0]!.placement.anchor, { x: 0.5, y: 1 })
  assert.deepEqual(plan.hitErrors[1]!.placement.position, { x: 5, y: 6 })
  assert.deepEqual(plan.hitErrors[1]!.colour, { count: 12, spacing: 3.5, shape: 'square' })
  assert.deepEqual(plan.hitErrors[2]!.colour, { count: 20, spacing: 2, shape: 'circle' })
  assert.equal(plan.hitErrors[0]!.colour, undefined)
  // 官方 `BindableNumber` 的范围：块数 1–50、间距 0–10（`ColourHitErrorMeter.cs:27-39`）
  const clamped = planHudSkin(source({ layers: [layer([], layout({ global: [drawable('ColourHitErrorMeter', { settings: { judgement_count: 99, judgement_spacing: -1 } })] }))] }), 'catch')
  assert.deepEqual(clamped.hitErrors[0]!.colour, { count: 50, spacing: 0, shape: 'circle' })
})

// #158（官方 b1419e36，ppy/osu #38760）：Flow 按键计数器（`FlowKeyCounterDisplay`）与现有按键计数器并存。官方没有把它放进任何默认布局，
// 玩家在皮肤编辑器里把它加进 HUD，存进皮肤的布局 JSON；本仓没有皮肤编辑器，导入的皮肤布局里写了它就画（与官方存下来的布局同一份数据）。
test('Flow 按键计数器：默认布局里没有；布局里每个 FlowKeyCounterDisplay 一份，位置照条目，设置读 Settings（缺省：显示键名、500 ms、白）；不占用原有按键计数器的位置', () => {
  assert.deepEqual(planHudSkin(source({ layers: [] }), 'osu').flowKeyCounters, [])
  const hud = layout({
    global: [
      drawable('ArgonKeyCounterDisplay', { position: { x: -36, y: -66 }, anchor: 36, origin: 36 }),
      drawable('FlowKeyCounterDisplay', { position: { x: -37, y: -123 }, anchor: 36, origin: 36, settings: { show_trigger_name: false, flow_duration: 1200, accent_colour: '#FF8000' } }),
      drawable('FlowKeyCounterDisplay'),
    ],
  })
  const plan = planHudSkin(source({ layers: [layer([], hud)] }), 'osu')
  assert.deepEqual(plan.keyCounter.placement?.position, { x: -36, y: -66 }, '原有按键计数器照它自己的条目')
  assert.equal(plan.flowKeyCounters.length, 2)
  assert.deepEqual(plan.flowKeyCounters[0]!.placement.position, { x: -37, y: -123 })
  assert.deepEqual(plan.flowKeyCounters[0]!.placement.anchor, { x: 1, y: 1 })
  assert.deepEqual(plan.flowKeyCounters[0]!.settings, { showTriggerName: false, flowDurationMs: 1200, accent: { r: 255, g: 128, b: 0, a: 1 } })
  assert.deepEqual(plan.flowKeyCounters[1]!.settings, { showTriggerName: true, flowDurationMs: 500, accent: { r: 255, g: 255, b: 255, a: 1 } })
})

// #158 应用内入口（本仓的偏离：官方经皮肤编辑器加 Flow 计数器，本仓用设置「按键计数器样式」代替）：默认位置上的那一份画哪种。
// 设置缺省「经典」；选「Flow」时默认 HUD 的按键计数器换成 Flow 版；导入皮肤的布局 JSON 写明了计数器（经典或 Flow 的条目）时以皮肤为准，设置不起作用。
test('默认位置的按键计数器：没有布局条目时照设置（缺省经典）；布局写了经典或 Flow 计数器时以皮肤为准', () => {
  const none = planHudSkin(source({ layers: [] }), 'osu')
  assert.equal(defaultKeyCounterKind(none, 'classic'), 'classic')
  assert.equal(defaultKeyCounterKind(none, 'flow'), 'flow')
  const legacyKeys = planHudSkin(source({ layers: [layer(['inputoverlay-key', 'hitcircle'])] }), 'osu')
  assert.equal(legacyKeys.keyCounter.family, 'legacy')
  assert.equal(defaultKeyCounterKind(legacyKeys, 'flow'), 'flow', '没有布局 JSON 的旧版皮肤不算写明了计数器类型')
  const classicHud = layout({ global: [drawable('ArgonKeyCounterDisplay', { position: { x: -36, y: -66 }, anchor: 36, origin: 36 })] })
  assert.equal(defaultKeyCounterKind(planHudSkin(source({ layers: [layer([], classicHud)] }), 'osu'), 'flow'), 'classic')
  const flowHud = layout({ global: [drawable('FlowKeyCounterDisplay', { anchor: 36, origin: 36 })] })
  assert.equal(defaultKeyCounterKind(planHudSkin(source({ layers: [layer([], flowHud)] }), 'osu'), 'flow'), 'classic', 'Flow 由皮肤条目画，默认位置不再多画一份 Flow')
  const otherHud = layout({ global: [drawable('ArgonScoreCounter', { position: { x: 1, y: 1 } })] })
  assert.equal(defaultKeyCounterKind(planHudSkin(source({ layers: [layer([], otherHud)] }), 'osu'), 'flow'), 'flow', '布局里没提计数器：照设置')
})

test('玩法的旧版容器是否被提供（排行榜位置的前提）：combo 字体，或该玩法的标志贴图（taiko 是 taikohitcircle / taiko-bar-left）', () => {
  assert.equal(planHudSkin(source({ layers: [layer(HEALTH)] }), 'osu').rulesetProvided, false)
  assert.equal(planHudSkin(source({ layers: [layer(['hitcircle'])] }), 'osu').rulesetProvided, true)
  assert.equal(planHudSkin(source({ layers: [layer(['hitcircle'])] }), 'taiko').rulesetProvided, false)
  assert.equal(planHudSkin(source({ layers: [layer(['taikohitcircle'])] }), 'taiko').rulesetProvided, true)
  assert.equal(planHudSkin(source({ layers: [layer(['taiko-bar-left'])] }), 'taiko').rulesetProvided, true)
  assert.equal(planHudSkin(source({ layers: [layer([])], fonts: ['combo'] }), 'mania').rulesetProvided, true)
  assert.equal(planHudSkin(source({ layers: [layer(['mania-key1'])] }), 'mania').rulesetProvided, true)
  assert.equal(planHudSkin(source({ layers: [layer(['mania-key1'])] }), 'osu').rulesetProvided, false)
})

test('谱面层的布局先于玩家层的（皮肤链顺序，SkinnableContainer.Reload 问整条链）', () => {
  const beatmapHud = layout({ global: [drawable('ArgonScoreCounter', { position: { x: 1, y: 1 } })] })
  const userHud = layout({ global: [drawable('ArgonScoreCounter', { position: { x: 2, y: 2 } })] })
  const plan = planHudSkin(source({ layers: [layer([], beatmapHud), layer([], userHud)] }), 'osu')
  assert.deepEqual(plan.score.placement?.position, { x: 1, y: 1 })
})
