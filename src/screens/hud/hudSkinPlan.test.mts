// 39i：HUD 每个可换肤部件用哪一族的外观（旧版皮肤位图 / 内置），由皮肤链此刻能提供什么决定。
//
// 官方的链（`SkinManager.cs:329-345`）：当前皮肤 → classic 默认皮肤 → Triangles；旧版皮肤的 HUD 容器（`LegacySkin.cs:375-471`）总是由旧版皮肤给出，
// 缺的贴图沿链落到 classic 的位图。classic 的贴图不是 MIT、本仓不能带，所以本仓的「下一层」是内置外观：缺素材的部件逐个回落（故事 284、524），
// 不是整套 HUD 二选一。已知偏离写在 `.scratch/rebuild/lane-reports-2026-10-01/39i-evidence/rules-table.md`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SkinLayoutInfo, SerialisedDrawable } from '../../skin/layout/skinLayoutInfo.ts'
import type { LegacyFontKind } from '../../skin/legacyFont.ts'
import { planHudSkin, type HudSkinPlanLayer, type HudSkinPlanSource } from './hudSkinPlan.ts'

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

test('误差条：没有布局为 null（用这一套布局的默认）；布局里每个 BarHitErrorMeter 一份，含旋转', () => {
  assert.equal(planHudSkin(source({ layers: [layer(HEALTH)] }), 'osu').hitErrors, null)
  const hud = layout({ global: [drawable('BarHitErrorMeter', { rotation: -90, anchor: 20, origin: 10 }), drawable('BarHitErrorMeter', { position: { x: 5, y: 6 } })] })
  const plan = planHudSkin(source({ layers: [layer([], hud)] }), 'osu')
  assert.equal(plan.hitErrors?.length, 2)
  assert.equal(plan.hitErrors?.[0]?.rotation, -90)
  assert.deepEqual(plan.hitErrors?.[0]?.anchor, { x: 0.5, y: 1 })
  assert.equal(plan.hitErrors?.[1]?.rotation, undefined)
  assert.deepEqual(plan.hitErrors?.[1]?.position, { x: 5, y: 6 })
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
