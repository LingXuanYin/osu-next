// 32c 第一阶段：设置搜索（故事 315）。32d 2a：分区与小节照官方重排，小节也参与过滤（裁定 2，D345）。
// 期望值由夹具（`SETTINGS_SECTIONS` / `SETTINGS_SUBSECTIONS` / `SETTINGS_ITEMS`）算出；少数地方写字面量（见各测试）。
// 规则出处见 `settingsSearch.ts` 文件头（framework `SearchContainer.cs` 逐行）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SETTINGS_ITEMS,
  TOUCH_ONLY_SETTINGS_ITEMS,
  settingsItemsForDevice,
  SETTINGS_SECTIONS,
  SETTINGS_SUBSECTIONS,
  matchesFilterTerms,
  searchSettings,
  settingsItemLabel,
  settingsSectionTitle,
  settingsSubsectionTitle,
  splitSearchTerms,
  type SettingsItemDef,
  type SettingsSectionDef,
  type SettingsSectionId,
  type SettingsSubsectionDef,
  type SettingsSubsectionId,
} from './settingsSearch.ts'
import { SETTINGS_SCHEMA } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'

const itemIds = (visible: Readonly<Record<string, boolean>>): string[] => SETTINGS_ITEMS.filter((it) => visible[it.id]).map((it) => it.id)
const sectionIds = (visible: Readonly<Record<SettingsSectionId, boolean>>): SettingsSectionId[] =>
  SETTINGS_SECTIONS.filter((s) => visible[s.id]).map((s) => s.id)
const subsectionIds = (visible: Readonly<Record<SettingsSubsectionId, boolean>>): SettingsSubsectionId[] =>
  SETTINGS_SUBSECTIONS.filter((s) => visible[s.id]).map((s) => s.id)

const lower = (s: string): string => s.toLowerCase()
/** 一组文字里是否有一条包含这个词（大小写不敏感的子串，与 `SearchContainer.cs:183` 的规则相同）。 */
const hasTerm = (layer: readonly string[], term: string): boolean => layer.some((s) => lower(s).includes(lower(term)))

const sectionOfSubsection = (sub: SettingsSubsectionDef): SettingsSectionDef => SETTINGS_SECTIONS.find((s) => s.id === sub.section)!
const subsectionOfItem = (item: SettingsItemDef): SettingsSubsectionDef | undefined => SETTINGS_SUBSECTIONS.find((s) => s.id === item.subsection)
/** 条目所在的分区：挂在小节下的取小节的分区；直接挂在分区下的（官方 `SkinSection` 的控件）取它自己的 `section`。 */
const sectionOfItem = (item: SettingsItemDef): SettingsSectionDef => {
  const sub = subsectionOfItem(item)
  return sub ? sectionOfSubsection(sub) : SETTINGS_SECTIONS.find((s) => s.id === item.section)!
}

/**
 * 与实现独立的参照：官方逐层吃词，吃掉的词不再往下传，所以等价于「每个词都要被它所在链上的某一层命中」。
 * 实现走的是递归；这里走的是逐词判断，两条路径写法不同。
 */
function referenceItemVisible(item: SettingsItemDef, terms: readonly string[]): boolean {
  const sub = subsectionOfItem(item)
  const sec = sectionOfItem(item)
  const layers = [[sec.title, ...sec.keywords], ...(sub ? [[sub.title, ...sub.keywords]] : []), [item.label, ...item.keywords]]
  return terms.every((t) => layers.some((layer) => hasTerm(layer, t)))
}
function referenceSubsectionVisible(sub: SettingsSubsectionDef, terms: readonly string[]): boolean {
  const sec = sectionOfSubsection(sub)
  const coveredBySectionAndSub = terms.every((t) => hasTerm([sec.title, ...sec.keywords], t) || hasTerm([sub.title, ...sub.keywords], t))
  return coveredBySectionAndSub || SETTINGS_ITEMS.some((it) => it.subsection === sub.id && referenceItemVisible(it, terms))
}
function referenceSectionVisible(sec: SettingsSectionDef, terms: readonly string[]): boolean {
  const coveredBySection = terms.every((t) => hasTerm([sec.title, ...sec.keywords], t))
  return (
    coveredBySection ||
    SETTINGS_SUBSECTIONS.some((sub) => sub.section === sec.id && referenceSubsectionVisible(sub, terms)) ||
    SETTINGS_ITEMS.some((it) => it.section === sec.id && referenceItemVisible(it, terms))
  )
}

test('分区、小节的顺序照官方（SettingsOverlay.cs:37-47；Gameplay 的 General 排在第一位（05c 起有星幕喷泉条目，GameplaySection.cs:24-25）；17c 起 Input 有条目，排在 HUD 之后、模组之前，GameplaySection.cs:24-30；osu! 排在规则集的最前，RulesetSection.cs:29-32）', () => {
  assert.deepEqual(
    SETTINGS_SECTIONS.map((s) => s.id),
    // 33 段 A：官方 General 分区排在第一位（`SettingsOverlay.cs:37`），里面是 Language 小节（`GeneralSection.cs:25-26`）。
    // #10 A19（官方 38b9aa5，`RulesetSection.cs:11-27`）：不再有「Rulesets」父分区，每个规则集各占一个顶层分区，排在游玩之后、音频之前。
    ['general', 'skin', 'input', 'interface', 'gameplay', 'osu', 'taiko', 'mania', 'audio', 'graphics', 'maintenance'],
  )
  assert.deepEqual(
    SETTINGS_SUBSECTIONS.map((s) => s.id),
    [
      // 41：官方 `GeneralSection.cs:24` 先加 `QuickActionSettings`，再加 `LanguageSettings`（`:25`）。
      'general-quick-actions',
      'general-language',
      'input-binding',
      'input-mouse',
      'interface-general',
      'interface-main-menu',
      'interface-song-select',
      'gameplay-general',
      'gameplay-audio',
      // #10 A19（38b9aa5，`GameplaySection.cs:25-27`）：背景排在谱面之前。
      'gameplay-background',
      'gameplay-beatmap',
      'gameplay-hud',
      'gameplay-input',
      'gameplay-mods',
      'ruleset-osu',
      'ruleset-taiko',
      'ruleset-mania',
      'audio-volume',
      'audio-offset',
      'graphics-renderer',
      // 300：官方 `MaintenanceSection.cs:22-33` 的小节顺序（Beatmaps、Skins、Scores、Mod Presets）；General 与 Collections 不做（票面「不做」）。
      'maintenance-beatmaps',
      'maintenance-skins',
      'maintenance-scores',
      'maintenance-mod-presets',
    ],
  )
})

test('结构不变量：每个条目恰好挂在一个存在的小节或分区下，每个小节的分区存在，每个条目 id 唯一，每个分区至少有一个小节或条目', () => {
  const ids = new Set(SETTINGS_ITEMS.map((it) => it.id))
  assert.equal(ids.size, SETTINGS_ITEMS.length, '条目 id 不能重复')
  for (const it of SETTINGS_ITEMS) {
    assert.equal(Number(it.subsection !== undefined) + Number(it.section !== undefined), 1, `${it.id} 只能挂在小节或分区其中之一`)
    if (it.subsection !== undefined) assert.ok(SETTINGS_SUBSECTIONS.some((s) => s.id === it.subsection), it.id)
    if (it.section !== undefined) assert.ok(SETTINGS_SECTIONS.some((s) => s.id === it.section), it.id)
  }
  for (const sub of SETTINGS_SUBSECTIONS) assert.ok(SETTINGS_SECTIONS.some((s) => s.id === sub.section), sub.id)
  for (const sec of SETTINGS_SECTIONS) {
    assert.ok(SETTINGS_SUBSECTIONS.some((s) => s.section === sec.id) || SETTINGS_ITEMS.some((it) => it.section === sec.id), sec.id)
  }
  assert.equal(
    SETTINGS_ITEMS.length,
    74,
    '#198 的皮肤「旧版皮肤对齐 lazer / stable」+1；#159 的规则集 > osu!taiko「纵向下落轨道」+1；#159 的图形 > 渲染「触屏设备流畅优先」「全屏」两项（只在触屏设备上出现）+2；#10 A4 的规则集 > osu!「打击动画」+1；#87 的维护 > 谱面「漫游缓存上限」+1；A3 的音频 > 音量「打击音音量」+1；50h 的用户界面 > 通用「视差」+1；51 R2 P2-44：界面 > 歌曲选择新增「模组选择快捷键方式」「模组选择文本搜索默认激活」两项 +2；41 的通用 > 快捷操作三项（运行设置向导、了解更多、反馈问题）+3；33 段 A 的通用 > 语言三项 +3；32d 2a 之后：15 个原有条目 + 5 个新条目；43q 交来的「背景模糊」+1；18b 的太鼓命中动画两行 +2；20b 的 mania 三项（规则集 > osu!mania）+3；27 的回放设置浮层 +1；39l 的「当前皮肤」+1；16d 的按住确认激活时间 +1；40 的游玩排行榜 +1；17c 的游玩 > 输入三项 +3、规则集 > osu! 五项 +5；37b 的故事板与视频 +1、游玩 > 背景四项 +4；17e 的用户界面 > 通用的旋转与大小两项 +2；09b 的音频 > 偏移调整三项（音频偏移滑条、应用建议偏移、偏移向导）+3；05c 的游玩 > 通用「星幕喷泉」+1；69 的游玩 > 通用「命中光效」+1；13hm 的游玩 > HUD「必须按住键才能暂停游玩」「始终显示按住以暂停按钮」+2；#158 的游玩 > HUD「按键计数器样式」+1',
  )
})

test('游玩 > 谱面的条目顺序照官方（BeatmapSettings.cs:26-62）：谱面皮肤、谱面连击色、谱面打击音、故事板与视频、连击色归一化', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'gameplay-beatmap').map((it) => it.id),
    ['beatmap-skins', 'beatmap-colours', 'beatmap-hitsounds', 'storyboard-video', 'combo-colour-normalisation'],
  )
})

test('游玩 > 背景（BackgroundSettings.cs:21-49）：背景压暗、背景模糊、间奏减弱、血量低时淡出 playfield，排在音频之后、谱面之前（#10 A19，38b9aa5 起 `GameplaySection.cs:25-27` 背景先于谱面）', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'gameplay-background').map((it) => it.id),
    ['background-dim', 'background-blur', 'lighten-during-breaks', 'fade-playfield-when-health-low'],
  )
  const ids = SETTINGS_SUBSECTIONS.map((s) => s.id)
  assert.equal(ids.indexOf('gameplay-beatmap'), ids.indexOf('gameplay-background') + 1)
  assert.equal(ids.indexOf('gameplay-hud'), ids.indexOf('gameplay-beatmap') + 1)
})

test('「故事板与视频」可以按 storyboard / video / 故事板 搜到；「间奏减弱」带官方 Keywords「dim」「level」（BackgroundSettings.cs:44）', () => {
  for (const term of ['storyboard', 'video', '故事板']) assert.ok(itemIds(searchSettings(term).itemVisible).includes('storyboard-video'), term)
  for (const term of ['dim', 'level']) assert.ok(itemIds(searchSettings(term).itemVisible).includes('lighten-during-breaks'), term)
})

test('游玩 > HUD 的条目顺序照官方（HUDSettings.cs:23-58）：HUD 可见性、显示回放设置浮层、按键计数器（#158 起后面跟本仓的按键计数器样式）、游玩排行榜、必须按住才暂停、始终显示按住按钮', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'gameplay-hud').map((it) => it.id),
    ['hud-visibility', 'replay-settings-overlay', 'key-counter', 'key-counter-style', 'gameplay-leaderboard', 'require-hold-for-pause', 'show-hold-for-menu-button'],
  )
})

test('#158「按键计数器样式」紧跟按键计数器那一项，按 flow / 样式 / 按键 搜得到（官方没有这一项，本仓代替皮肤编辑器的入口）', () => {
  assert.equal(settingsItemLabel('key-counter-style'), '按键计数器样式')
  for (const term of ['flow', '样式', '按键']) assert.ok(itemIds(searchSettings(term).itemVisible).includes('key-counter-style'), term)
})

test('「游玩排行榜」可以按排行榜 / leaderboard 搜到（HUDSettings.cs:45-48 `AlwaysShowGameplayLeaderboard`）', () => {
  assert.equal(settingsItemLabel('gameplay-leaderboard'), '始终显示游玩排行榜')
  assert.ok(itemIds(searchSettings('leaderboard').itemVisible).includes('gameplay-leaderboard'))
  assert.ok(itemIds(searchSettings('排行榜').itemVisible).includes('gameplay-leaderboard'))
})

test('「显示回放设置浮层」可以用官方关键词 hide 搜到（HUDSettings.cs:35，字面量）', () => {
  assert.equal(settingsItemLabel('replay-settings-overlay'), '显示回放设置浮层')
  assert.ok(itemIds(searchSettings('hide').itemVisible).includes('replay-settings-overlay'))
  assert.deepEqual(itemIds(searchSettings('浮层').itemVisible), ['replay-settings-overlay'])
})

test('splitSearchTerms 只按空格切，丢掉空串（SearchContainer.cs:123）', () => {
  assert.deepEqual(splitSearchTerms('  音量   主 '), ['音量', '主'])
  assert.deepEqual(splitSearchTerms(''), [])
  assert.deepEqual(splitSearchTerms('   '), [])
})

test('没有搜索词：全部分区、小节与条目可见，不是搜索态，也没有空状态', () => {
  const r = searchSettings('')
  assert.equal(r.active, false)
  assert.equal(r.anyVisible, true)
  assert.deepEqual(sectionIds(r.sectionVisible), SETTINGS_SECTIONS.map((s) => s.id))
  assert.deepEqual(subsectionIds(r.subsectionVisible), SETTINGS_SUBSECTIONS.map((s) => s.id))
  assert.deepEqual(itemIds(r.itemVisible), SETTINGS_ITEMS.map((it) => it.id))
})

test('只属于某个非首分区条目的关键词：只剩那一项，它的小节与分区是唯一可见的', () => {
  // 夹具推导：在某个条目的文字或关键词里出现、且只有这一个条目含有它、也不出现在任何分区或小节的标题与关键词里的词。
  const firstSection = SETTINGS_SECTIONS[0]!.id
  const headerTerms = [...SETTINGS_SECTIONS, ...SETTINGS_SUBSECTIONS].flatMap((h) => [h.title, ...h.keywords])
  // 33 段 A 起首分区是 General，皮肤分区的条目不再被「首分区」排除；这条断言的是「条目挂在小节下」的情形，所以只取有小节的条目（皮肤分区没有小节，另有专测）。
  const candidate = SETTINGS_ITEMS.filter((it) => it.subsection !== undefined && sectionOfItem(it).id !== firstSection)
    .flatMap((it) => it.keywords.map((kw) => ({ kw, item: it })))
    .find(({ kw, item }) => {
      const hits = SETTINGS_ITEMS.filter((other) => hasTerm([other.label, ...other.keywords], kw))
      return hits.length === 1 && hits[0]!.id === item.id && !hasTerm(headerTerms, kw)
    })
  assert.ok(candidate, '夹具里应当存在一个只属于某个非首分区条目的关键词')

  const r = searchSettings(candidate.kw)
  assert.deepEqual(itemIds(r.itemVisible), [candidate.item.id])
  assert.deepEqual(subsectionIds(r.subsectionVisible), [subsectionOfItem(candidate.item)!.id])
  assert.deepEqual(sectionIds(r.sectionVisible), [sectionOfItem(candidate.item).id])
  assert.equal(r.anyVisible, true)
})

test('大小写不敏感（SearchContainer.cs:183）：大写与小写的结果逐项相同；hitsound 命中三个条目（字面量）', () => {
  const lowerR = searchSettings('hitsound')
  const upperR = searchSettings('HITSOUND')
  assert.deepEqual(upperR, lowerR)
  // 新条目「声像强度」的关键词里有 hitsound（来自官方 Caption「Hitsound stereo separation」）。
  // 音频 > 音量的「打击音音量」（latest 新增，`VolumeSettings.cs:54-60`）的标签与关键词也含 hitsound。
  assert.deepEqual(itemIds(lowerR.itemVisible), ['hitsound-positional-level', 'beatmap-hitsounds', 'volume-hitsound'])
  assert.deepEqual(sectionIds(lowerR.sectionVisible), ['gameplay', 'audio'])
})

test('多词：分区或小节标题可以吃掉一个词，另一个词由条目命中（字面量）', () => {
  // 「音量」命中「音量」小节，剩下的「主」只有「主音量」含有。
  const r = searchSettings('音量 主')
  assert.deepEqual(itemIds(r.itemVisible), ['volume-master'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['audio-volume'])
  assert.deepEqual(sectionIds(r.sectionVisible), ['audio'])
})

test('多词：词不能分摊到两个不同的条目上（一条条目要全部命中剩余的词，字面量）', () => {
  // 「音量」只能由音量相关的条目吃掉；「按键」在它们之中没有任何一条含有，于是整体没有结果。
  const r = searchSettings('音量 按键')
  assert.deepEqual(itemIds(r.itemVisible), [])
  assert.deepEqual(subsectionIds(r.subsectionVisible), [])
  assert.deepEqual(sectionIds(r.sectionVisible), [])
  assert.equal(r.active, true)
  assert.equal(r.anyVisible, false)
})

test('分区标题命中全部词：该分区所有条目都留着（SearchContainer.cs:147，「输入」）', () => {
  // 原值 → 新值：17c 之前只有输入分区叫「输入」；17c 加了游玩 > 输入小节（官方 `GameplaySettingsStrings.InputHeader`），
  // 「输入」同时是分区名与小节名，与下面「音频」的情形相同：两处都留着，游玩分区里只剩这个小节。
  const r = searchSettings('输入')
  assert.deepEqual(sectionIds(r.sectionVisible), ['input', 'gameplay'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['input-binding', 'input-mouse', 'gameplay-input'])
  assert.deepEqual(
    itemIds(r.itemVisible),
    [
      ...SETTINGS_ITEMS.filter((it) => sectionOfItem(it).id === 'input').map((it) => it.id),
      'gameplay-cursor-size',
      'auto-cursor-size',
      'cursor-during-touch',
    ],
  )
})

test('小节标题命中全部词：该小节所有条目都留着，同分区的其它小节隐藏（字面量）', () => {
  const r = searchSettings('鼠标')
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['input-mouse'])
  assert.deepEqual(sectionIds(r.sectionVisible), ['input'])
  assert.deepEqual(itemIds(r.itemVisible), ['scroll-locks-volume', 'mouse-buttons'])
})

test('标题同时命中的两层：「音频」既是分区名（音频）也是游玩里的小节名，两处都要留着（字面量）', () => {
  const r = searchSettings('音频')
  assert.deepEqual(sectionIds(r.sectionVisible), ['gameplay', 'audio'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['gameplay-audio', 'audio-volume', 'audio-offset'])
  assert.deepEqual(itemIds(r.itemVisible), [
    'hitsound-positional-level',
    'always-first-combo-break',
    'volume-master',
    'volume-inactive',
    'volume-effect',
    'volume-music',
    'volume-hitsound',
    'audio-offset',
    'audio-offset-apply',
    'audio-offset-wizard',
  ])
})

test('分区 / 小节标题与条目关键词同时命中（「皮肤」）：皮肤分区的条目（当前皮肤、导入）与谱面皮肤条目都留着；皮肤分区没有小节（字面量）', () => {
  const r = searchSettings('皮肤')
  // 300：维护分区的「皮肤」小节（删除全部皮肤）也命中「皮肤」，与游玩的谱面皮肤条目并列。
  assert.deepEqual(sectionIds(r.sectionVisible), ['skin', 'gameplay', 'maintenance'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['gameplay-beatmap', 'maintenance-skins'])
  // #198：「导入皮肤的表现」一项的中文标签含「皮肤」，同样留着。
  assert.deepEqual(itemIds(r.itemVisible), ['skin-current', 'skin-legacy-fidelity', 'skin-import', 'beatmap-skins', 'maintenance-delete-skins'])
})

test('39l：搜「改名」「rename」「删除」命中皮肤分区的「当前皮肤」一项（下拉、改名、删除在同一块里），不命中导入项', () => {
  for (const q of ['改名', 'rename', '删除', '切换']) {
    const r = searchSettings(q)
    assert.ok(itemIds(r.itemVisible).includes('skin-current'), q)
    assert.equal(itemIds(r.itemVisible).includes('skin-import'), false, q)
  }
})

test('300：搜「delete」命中维护分区的四个删除动作（英文原文永远算进 FilterTerms）；搜「restore」命中「恢复全部隐藏难度」；搜「maintenance」命中整个维护分区', () => {
  const del = itemIds(searchSettings('delete').itemVisible)
  for (const id of ['maintenance-delete-beatmaps', 'maintenance-delete-skins', 'maintenance-delete-scores', 'maintenance-delete-mod-presets']) {
    assert.ok(del.includes(id), id)
  }
  assert.ok(itemIds(searchSettings('restore').itemVisible).includes('maintenance-restore-hidden'))
  assert.equal(searchSettings('maintenance').sectionVisible.maintenance, true)
})

test('空小节整块隐藏：没有任何条目命中时，小节与分区都不可见（「声像」只剩声像强度所在的小节）', () => {
  const r = searchSettings('声像')
  assert.deepEqual(itemIds(r.itemVisible), ['hitsound-positional-level'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['gameplay-audio'])
  assert.deepEqual(sectionIds(r.sectionVisible), ['gameplay'])
  for (const sub of SETTINGS_SUBSECTIONS.filter((x) => x.id !== 'gameplay-audio')) assert.equal(r.subsectionVisible[sub.id], false, sub.id)
})

test('空分区整块隐藏：「osk」只命中皮肤分区里的导入项（它直接挂在分区下，没有小节）', () => {
  const r = searchSettings('osk')
  assert.deepEqual(sectionIds(r.sectionVisible), ['skin'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), [])
  assert.deepEqual(itemIds(r.itemVisible), ['skin-import'])
  for (const s of SETTINGS_SECTIONS.filter((x) => x.id !== 'skin')) assert.equal(r.sectionVisible[s.id], false, s.id)
})

test('没有匹配：有搜索词、没有任何分区可见，触发空状态', () => {
  const r = searchSettings('这个词一定搜不到')
  assert.equal(r.active, true)
  assert.equal(r.anyVisible, false)
  assert.deepEqual(sectionIds(r.sectionVisible), [])
  assert.deepEqual(subsectionIds(r.subsectionVisible), [])
  assert.deepEqual(itemIds(r.itemVisible), [])
})

test('帧率：「帧率上限」只命中新条目（字面量）；「帧率」与「fps」还会命中 FPS 表（官方 FilterTerms 含标签，见文件头）', () => {
  assert.deepEqual(itemIds(searchSettings('帧率上限').itemVisible), ['frame-limit'])
  // #159：全表里还有触屏专用的流畅优先档（关键词含「帧率」「fps」）；桌面上它不参与搜索（`settingsItemsForDevice`），结果就是前两项。
  assert.deepEqual(itemIds(searchSettings('帧率').itemVisible), ['frame-limit', 'fps-meter', 'touch-performance'])
  assert.deepEqual(itemIds(searchSettings('fps').itemVisible), ['frame-limit', 'fps-meter', 'touch-performance'])
  assert.deepEqual(itemIds(searchSettings('fps', undefined, undefined, settingsItemsForDevice(false, true)).itemVisible), ['frame-limit', 'fps-meter'])
})

test('新条目可以被搜到（字面量）：声像、首次断连、连击色归一化、首个物件增强可见', () => {
  assert.deepEqual(itemIds(searchSettings('声像').itemVisible), ['hitsound-positional-level'])
  assert.deepEqual(itemIds(searchSettings('首次断连').itemVisible), ['always-first-combo-break'])
  assert.deepEqual(itemIds(searchSettings('归一化').itemVisible), ['combo-colour-normalisation'])
  assert.deepEqual(itemIds(searchSettings('首个物件').itemVisible), ['first-object-visibility'])
})

test('与参照实现逐项一致：条目、小节、分区；夹具里每个条目的文字片段、关键词、以及两两组合', () => {
  const probes: string[] = []
  for (const it of SETTINGS_ITEMS) {
    for (const s of [it.label, ...it.keywords]) {
      const piece = s.slice(0, Math.min(3, s.length))
      probes.push(piece, piece.toUpperCase())
    }
  }
  for (let i = 0; i + 1 < probes.length; i += 7) probes.push(`${probes[i]} ${probes[i + 1]}`)
  for (const q of probes) {
    const terms = splitSearchTerms(q)
    const r = searchSettings(q)
    for (const it of SETTINGS_ITEMS) {
      assert.equal(r.itemVisible[it.id], referenceItemVisible(it, terms), `query=${JSON.stringify(q)} item=${it.id}`)
    }
    for (const sub of SETTINGS_SUBSECTIONS) {
      assert.equal(r.subsectionVisible[sub.id], referenceSubsectionVisible(sub, terms), `query=${JSON.stringify(q)} subsection=${sub.id}`)
    }
    for (const sec of SETTINGS_SECTIONS) {
      assert.equal(r.sectionVisible[sec.id], referenceSectionVisible(sec, terms), `query=${JSON.stringify(q)} section=${sec.id}`)
    }
  }
})

test('matchesFilterTerms：与条目的判定是同一条规则（字面量）', () => {
  assert.equal(matchesFilterTerms('改键', ['改键', 'X']), true)
  assert.equal(matchesFilterTerms('KEY', ['key']), true, '大小写不敏感')
  assert.equal(matchesFilterTerms('改键 X', ['改键']), false, '两个词必须都被这一组命中')
  assert.equal(matchesFilterTerms('改键 X', ['改键', 'X']), true)
  assert.equal(matchesFilterTerms('', ['改键']), true, '没有搜索词时全部通过')
  assert.equal(matchesFilterTerms('   ', ['改键']), true)
})

test('settingsItemLabel：标记里取的文字就是索引里的可见文字；settingsSubsectionTitle 同理', () => {
  for (const it of SETTINGS_ITEMS) assert.equal(settingsItemLabel(it.id), it.label)
  assert.throws(() => settingsItemLabel('no-such-item'))
  assert.equal(settingsSubsectionTitle('input-mouse'), '鼠标')
  assert.throws(() => settingsSubsectionTitle('no-such-subsection' as SettingsSubsectionId))
})

test('皮肤分区没有小节（官方 SkinSection.cs 的控件直接放在分区下，32d 2a 审查裁定 1）：导入项直接挂在分区上', () => {
  assert.equal(SETTINGS_SUBSECTIONS.filter((s) => s.section === 'skin').length, 0)
  const skinImport = SETTINGS_ITEMS.find((it) => it.id === 'skin-import')!
  assert.equal(skinImport.section, 'skin')
  assert.equal(skinImport.subsection, undefined)
  // 分区标题吃掉全部词时，直接挂在它下面的条目全部可见（SearchContainer.cs:147）。
  assert.equal(searchSettings('皮肤').itemVisible['skin-import'], true)
  // 分区标题没吃掉的词，由条目自己吃：「皮肤 导入」两个词，分区吃「皮肤」，条目的关键词吃「导入」。
  assert.equal(searchSettings('皮肤 导入').itemVisible['skin-import'], true)
  assert.equal(searchSettings('皮肤 声像').itemVisible['skin-import'], false)
})

test('改键入口：主面板里是一个「配置」按钮条目，不是一行行键位（官方 BindingSettings.cs:18-28、:16 的 FilterTerms）', () => {
  assert.equal(settingsItemLabel('keybinds-configure'), '配置')
  const ids = SETTINGS_ITEMS.map((it) => it.id)
  assert.equal(ids.includes('keybinds-panel'), false, '旧的「改键面板」条目已改名为「配置」按钮')
  // 官方子面板的搜索词（keybindings、controls、keyboard、keys、buttons）与中文别名都能找到它。
  for (const q of ['配置', '键位', '改键', '快捷键', 'keyboard', 'configure']) {
    assert.equal(searchSettings(q).itemVisible['keybinds-configure'], true, q)
  }
  assert.equal(SETTINGS_ITEMS.find((it) => it.id === 'keybinds-configure')?.subsection, 'input-binding')
})

test('选歌小节（官方 SongSelectSettings.cs，UserInterfaceSection.cs:28 排在主菜单之后）：「背景模糊」开关挂在界面分区的选歌小节下（43q 交 32d 接线）', () => {
  const subs = SETTINGS_SUBSECTIONS.filter((s) => s.section === 'interface').map((s) => s.id)
  // 原值 → 新值：17e 之前界面分区只有主菜单与选歌；17e 加了排在最前的通用小节（`UserInterfaceSection.cs:22-27`），主菜单、选歌的相对顺序不变。
  assert.deepEqual(subs, ['interface-general', 'interface-main-menu', 'interface-song-select'])
  assert.equal(settingsSubsectionTitle('interface-song-select'), '选歌')
  assert.equal(settingsItemLabel('song-select-background-blur'), '背景模糊')
  assert.equal(SETTINGS_ITEMS.find((it) => it.id === 'song-select-background-blur')?.subsection, 'interface-song-select')
  // 官方标题 Song Select、Caption Background blur 与中文别名都能找到它；找它时主菜单提示不跟着出来。
  for (const q of ['选歌', '背景模糊', 'blur', 'song select', '模糊']) {
    const r = searchSettings(q)
    assert.equal(r.itemVisible['song-select-background-blur'], true, q)
    assert.equal(r.subsectionVisible['interface-song-select'], true, q)
  }
  assert.equal(searchSettings('blur').itemVisible['menu-tips'], false)
  assert.equal(searchSettings('blur').subsectionVisible['interface-main-menu'], false)
})

test('16d：「按住确认的激活时间」在界面分区的通用小节（官方 GeneralSettings.cs:40-48，UserInterfaceSection.cs:24 排在主菜单之前），官方关键词 delay 与中文别名都能搜到', () => {
  const subs = SETTINGS_SUBSECTIONS.filter((s) => s.section === 'interface').map((s) => s.id)
  assert.equal(subs[0], 'interface-general', '通用小节在界面分区里排第一')
  assert.equal(settingsSubsectionTitle('interface-general'), '通用')
  assert.equal(settingsItemLabel('hold-to-confirm-delay'), '按住确认的激活时间')
  assert.equal(SETTINGS_ITEMS.find((it) => it.id === 'hold-to-confirm-delay')?.subsection, 'interface-general')
  for (const q of ['按住确认', '激活时间', 'delay', 'hold-to-confirm', '通用']) {
    const r = searchSettings(q)
    assert.equal(r.itemVisible['hold-to-confirm-delay'], true, q)
    assert.equal(r.subsectionVisible['interface-general'], true, q)
  }
  assert.equal(searchSettings('delay').itemVisible['menu-tips'], false)
})

test('20b：mania 三项在顶层分区「osu!mania」，顺序是方向、速度、时值染色（ManiaSettingsSubsection.cs:34-53），都能搜到（字面量）', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'ruleset-mania').map((it) => it.id),
    ['mania-scroll-direction', 'mania-scroll-speed', 'mania-timing-colouring'],
  )
  // 小节标题是空的（官方 `RulesetSettingsSubsection.cs` 的 `Header => string.Empty`、`CreateHeader => Empty()`）：分区标题就是规则集名。
  assert.equal(settingsSubsectionTitle('ruleset-mania'), '')
  assert.equal(settingsSectionTitle('mania'), 'osu!mania')
  assert.deepEqual(itemIds(searchSettings('滚动速度').itemVisible), ['mania-scroll-speed'])
  assert.deepEqual(itemIds(searchSettings('scrolling direction').itemVisible), ['mania-scroll-direction'])
  // 官方时值染色带 Keywords = "color"（ManiaSettingsSubsection.cs:52）。
  assert.ok(itemIds(searchSettings('color').itemVisible).includes('mania-timing-colouring'))
  // 搜「mania」：小节标题吃掉全部词，三项都留着。
  assert.deepEqual(itemIds(searchSettings('mania').itemVisible), ['mania-scroll-direction', 'mania-scroll-speed', 'mania-timing-colouring'])
  // 官方不再有「规则集」说法（38b9aa5「Drop the ruleset terminology」）：搜它什么都不剩。
  assert.deepEqual(sectionIds(searchSettings('规则集').sectionVisible), [])
})

test('17c：游玩 > 输入三项（InputSettings.cs:24-42）与规则集 > osu! 六项（OsuSettingsSubsection.cs:30-55，含 e643ee3 加的「打击动画」）的顺序、标题与搜索（字面量）', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'gameplay-input').map((it) => it.id),
    ['gameplay-cursor-size', 'auto-cursor-size', 'cursor-during-touch'],
  )
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'ruleset-osu').map((it) => it.id),
    ['osu-snaking-in', 'osu-snaking-out', 'osu-hit-animations', 'osu-cursor-trail', 'osu-cursor-ripples', 'osu-playfield-border-style'],
  )
  assert.equal(settingsSubsectionTitle('gameplay-input'), '输入')
  assert.equal(settingsSectionTitle('osu'), 'osu!')
  // 触屏那一行带官方的 Keywords = "touchscreen"（InputSettings.cs:41）。
  assert.deepEqual(itemIds(searchSettings('touchscreen').itemVisible), ['cursor-during-touch'])
  // 官方英文 Caption：Cursor ripples / Snaking out sliders / Playfield border style（RulesetSettingsStrings.cs）。
  assert.deepEqual(itemIds(searchSettings('cursor ripples').itemVisible), ['osu-cursor-ripples'])
  assert.deepEqual(itemIds(searchSettings('snaking out').itemVisible), ['osu-snaking-out'])
  assert.deepEqual(itemIds(searchSettings('playfield border style').itemVisible), ['osu-playfield-border-style'])
  // 打击动画（e643ee3 `RulesetSettingsStrings.HitAnimations`）：osu! 小节里这一项；taiko 小节还有一项同名的，搜「hit animations」两个都出现。
  assert.deepEqual(itemIds(searchSettings('hit animations').itemVisible).filter((id) => id.endsWith('hit-animations')), ['osu-hit-animations', 'taiko-hit-animations'])
  // 小节标题「osu!」吃掉词时六项都留着；「规则集」分区下 osu! 小节可见。
  assert.deepEqual(itemIds(searchSettings('osu!').itemVisible).filter((id) => id.startsWith('osu-')), [
    'osu-snaking-in',
    'osu-snaking-out',
    'osu-hit-animations',
    'osu-cursor-trail',
    'osu-cursor-ripples',
    'osu-playfield-border-style',
  ])
  assert.ok(subsectionIds(searchSettings('拖尾').subsectionVisible).includes('ruleset-osu'))
})

test('17e：用户界面 > 通用的旋转与大小两项（GeneralSettings.cs:23-37）：光标旋转、菜单光标大小；小节排在主菜单之前（UserInterfaceSection.cs:26-28），官方的 Keywords「spin」', () => {
  // 原值 → 新值：并入 16d 之前通用小节只有这两项（['cursor-rotation', 'menu-cursor-size']）；16d 在同一小节加了「按住确认的激活时间」，官方顺序排在这两项之后（GeneralSettings.cs:43）。
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'interface-general').map((it) => it.id),
    // 50h：视差复选排在光标大小之后、按住确认时间之前（GeneralSettings.cs:38-42）。
    ['cursor-rotation', 'menu-cursor-size', 'menu-parallax', 'hold-to-confirm-delay'],
  )
  assert.equal(settingsSubsectionTitle('interface-general'), '通用')
  // 小节排在界面分区的最前，早于主菜单与选歌。
  const interfaceSubs = SETTINGS_SUBSECTIONS.filter((s) => s.section === 'interface').map((s) => s.id)
  assert.deepEqual(interfaceSubs, ['interface-general', 'interface-main-menu', 'interface-song-select'])
  // 官方的 Keywords = "spin"（GeneralSettings.cs:30）与英文 Caption（UserInterfaceStrings.cs:20、:25）。
  assert.deepEqual(itemIds(searchSettings('spin').itemVisible), ['cursor-rotation'])
  assert.deepEqual(itemIds(searchSettings('rotate cursor when dragging').itemVisible), ['cursor-rotation'])
  assert.deepEqual(itemIds(searchSettings('menu cursor size').itemVisible), ['menu-cursor-size'])
  assert.deepEqual(itemIds(searchSettings('菜单光标').itemVisible), ['menu-cursor-size'])
  assert.deepEqual(itemIds(searchSettings('旋转').itemVisible), ['cursor-rotation'])
  // 小节标题「通用」吃掉词时小节里的项都留着（原值只有旋转与大小两项，见上）。
  // 05c 起「游玩」分区里也有一个「通用」小节（GameplaySection.cs:24-25，里面是命中光效（69）与星幕喷泉），官方两个分区各有一个 General，所以这个词两边的项都留着。
  // 33 段 A 起顶层还有官方的 General 分区（`GeneralSection.cs:15`，Header = CommonStrings.General），标题同样是「通用」，里面的语言三项也留着。
  // 41 起 General 分区里还有「快捷操作」小节，分区标题吃掉「通用」，它的三项同样留着（排在语言之前，`GeneralSection.cs:24-25`）。
  assert.deepEqual(itemIds(searchSettings('通用').itemVisible), [
    'run-setup-wizard',
    'learn-more',
    'report-issue',
    'language-select',
    'prefer-original-metadata',
    'prefer-24-hour-time',
    'cursor-rotation',
    'menu-cursor-size',
    'menu-parallax',
    'hold-to-confirm-delay',
    'hit-lighting', // 69：游玩 > 通用的第一项（官方 `GeneralSettings.cs:33-37`，排在星幕喷泉之前）
    'star-fountains',
  ])
})

test('50h：用户界面 > 通用的「视差」（官方 GeneralSettings.cs:38-42，Caption UserInterfaceStrings.Parallax = 「Parallax」，没有 Keywords）：英文原文与译名都搜得到', () => {
  assert.equal(settingsItemLabel('menu-parallax'), '视差')
  assert.equal(SETTINGS_ITEMS.find((it) => it.id === 'menu-parallax')?.subsection, 'interface-general')
  assert.deepEqual(itemIds(searchSettings('parallax').itemVisible), ['menu-parallax'])
  assert.deepEqual(itemIds(searchSettings('视差').itemVisible), ['menu-parallax'])
})

test('69：游玩 > 通用的「命中光效」（官方 GeneralSettings.cs:33-37）：按英文原文「Hit lighting」与译名搜得到，排在星幕喷泉之前', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'gameplay-general').map((it) => it.id),
    ['hit-lighting', 'star-fountains'],
  )
  assert.deepEqual(itemIds(searchSettings('hit lighting').itemVisible), ['hit-lighting'])
  assert.deepEqual(itemIds(searchSettings('命中光效').itemVisible), ['hit-lighting'])
  assert.deepEqual(itemIds(searchSettings('光效').itemVisible), ['hit-lighting'])
})

test('18b：taiko 命中动画两行在「规则集 > osu!taiko」小节里（官方 TaikoSettingsSubsection.cs，RulesetSection.cs），按「taiko」两行都搜得到，按「倍速」只剩随倍速那一行', () => {
  // 原值 → 新值：18b 写这条时设置页还是旧布局，两行挂在「游玩体验」分区（`gameplay`）；32d 2b 并入后分区与小节照官方重排，
  // 官方把它们放在规则集分区的 osu!taiko 小节（`RulesetSection.cs:29-32`、`TaikoSettingsSubsection.cs:17`），所以改成 `ruleset`。
  // #159：同一小节新增「纵向下落轨道」，按「taiko」也搜得到它（原值 → 新值：两行 → 三行）。
  const both = searchSettings('taiko')
  assert.deepEqual(itemIds(both.itemVisible), ['taiko-hit-animations', 'taiko-rate-adjusted-hit-animation', 'taiko-vertical-track'])
  assert.deepEqual(sectionIds(both.sectionVisible), ['taiko'])
  assert.deepEqual(subsectionIds(both.subsectionVisible), ['ruleset-taiko'])
  const rate = searchSettings('倍速')
  assert.deepEqual(itemIds(rate.itemVisible), ['taiko-rate-adjusted-hit-animation'])
})

test('#10 A19（官方 89c81fa）：按提示文字搜索——提示文字（悬停时显示的那句）与标签一起进 FilterTerms（`FormCheckBox.cs`、`FormDropdown.cs`、`FormTextBox.cs` 的 `FilterTerms => [Caption, HintText]`）', () => {
  // taiko 命中动画的提示：「开启时命中的音符会飞出屏幕；关闭时命中的音符立即消失」，倍速那条：「倍速改变时，命中的音符飞出得更快或更慢」。
  assert.deepEqual(itemIds(searchSettings('飞出屏幕').itemVisible), ['taiko-hit-animations'])
  assert.deepEqual(itemIds(searchSettings('飞出得更快').itemVisible), ['taiko-rate-adjusted-hit-animation'])
  // 「配置」按钮的提示：「更改全局快捷键与游玩键位」；了解更多、报告问题、运行设置向导各有一句提示。
  assert.deepEqual(itemIds(searchSettings('全局快捷键').itemVisible), ['keybinds-configure'])
  assert.deepEqual(itemIds(searchSettings('project page').itemVisible), ['learn-more'])
  assert.deepEqual(itemIds(searchSettings('problem with the site').itemVisible), ['report-issue'])
  assert.deepEqual(itemIds(searchSettings('suit you').itemVisible), ['run-setup-wizard'])
  // 提示与标签同属一个条目：两个词分别落在提示和标签上也算命中（词能被同一条目的不同 FilterTerms 分摊，`SearchContainer.cs:169-171`）。
  assert.deepEqual(itemIds(searchSettings('project 了解更多').itemVisible), ['learn-more'])
  // 没有提示文字的条目不受影响。
  assert.equal(searchSettings('飞出屏幕').itemVisible['menu-tips'], false)
})

test('音频 > 偏移调整（09b；官方 `OffsetSettings.cs:17-19`）：排在音量之后，三个条目顺序是滑条、应用建议、向导；官方 FilterTerms 的 universal / uo / timing / delay / latency / wizard 都能搜到这一节', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'audio-offset').map((it) => it.id),
    ['audio-offset', 'audio-offset-apply', 'audio-offset-wizard'],
  )
  const ids = SETTINGS_SUBSECTIONS.map((s) => s.id)
  assert.equal(ids.indexOf('audio-offset'), ids.indexOf('audio-volume') + 1)
  // 官方的六个搜索词：整节可见（小节 FilterTerms 吃掉全部词，`SearchContainer.cs:147`），三个条目都留着；有些词别的小节也带（timing、delay），所以只断言「包含」。
  for (const term of ['universal', 'uo', 'timing', 'delay', 'latency', 'wizard', 'offset adjustment', '偏移', '延迟', '校准', '向导']) {
    const r = searchSettings(term)
    assert.ok(subsectionIds(r.subsectionVisible).includes('audio-offset'), term)
    for (const id of ['audio-offset', 'audio-offset-apply', 'audio-offset-wizard']) assert.ok(itemIds(r.itemVisible).includes(id), `${term} → ${id}`)
  }
  // 这几个词只有这一节带：结果恰好是这一节。
  for (const term of ['universal', 'latency', '校准']) {
    assert.deepEqual(subsectionIds(searchSettings(term).subsectionVisible), ['audio-offset'], term)
  }
  // 41：「wizard」官方也有两处——偏移调整小节的 FilterTerms 带它（`OffsetSettings.cs:19`），「Run setup wizard」按钮的标签里也有它（`SettingsItem.FilterTerms` 含标签，`QuickActionSettings.cs:30`）。
  assert.deepEqual(subsectionIds(searchSettings('wizard').subsectionVisible), ['general-quick-actions', 'audio-offset'])
})

test('05c：游玩 > 通用 里的「星幕喷泉」可被搜到（官方 GeneralSettings.cs:38-42），中英文关键词都行', () => {
  for (const q of ['星幕喷泉', '喷泉', 'fountain', 'star fountains', 'kiai']) {
    const r = searchSettings(q)
    assert.ok(itemIds(r.itemVisible).includes('star-fountains'), q)
    assert.equal(r.subsectionVisible['gameplay-general'], true, q)
    assert.equal(r.sectionVisible.gameplay, true, q)
  }
  // 一个无关的词不命中它。
  assert.equal(searchSettings('声像').itemVisible['star-fountains'], false)
})

test('33 段 A：通用 > 语言（官方 GeneralSection.cs:25-26、LanguageSettings.cs:24-40）：三项顺序是语言下拉、优先原始语言元数据、24 小时制；分区与小节排在最前', () => {
  assert.equal(SETTINGS_SECTIONS[0]!.id, 'general')
  // 41：快捷操作排在语言之前（`GeneralSection.cs:24-25`），所以语言是第二个小节。
  assert.equal(SETTINGS_SUBSECTIONS[0]!.id, 'general-quick-actions')
  assert.equal(SETTINGS_SUBSECTIONS[1]!.id, 'general-language')
  assert.equal(SETTINGS_SUBSECTIONS[1]!.section, 'general')
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'general-language').map((it) => it.id),
    ['language-select', 'prefer-original-metadata', 'prefer-24-hour-time'],
  )
  // 中文文案（zh 表逐字，单测预载把界面语言钉在 zh-CN）。
  assert.equal(settingsSectionTitle('general'), '通用')
  assert.equal(settingsSubsectionTitle('general-language'), '语言')
  assert.equal(settingsItemLabel('language-select'), '语言')
  assert.equal(settingsItemLabel('prefer-original-metadata'), '优先显示原始语言元数据')
  assert.equal(settingsItemLabel('prefer-24-hour-time'), '优先使用 24 小时制显示')
})

test('33 段 A：语言三项的文案跟着界面语言走，搜索按当前语言的文案与英文关键词都能命中', () => {
  try {
    setSetting(SETTINGS_SCHEMA.language, 'en')
    assert.equal(settingsSectionTitle('general'), 'General')
    assert.equal(settingsSubsectionTitle('general-language'), 'Language')
    assert.equal(settingsItemLabel('prefer-original-metadata'), 'Prefer metadata in original language')
    assert.equal(settingsItemLabel('prefer-24-hour-time'), 'Prefer 24-hour time display')
    // 英文界面下按官方 Caption 里的词搜。
    assert.deepEqual(itemIds(searchSettings('original language').itemVisible), ['prefer-original-metadata'])
    assert.deepEqual(itemIds(searchSettings('24-hour').itemVisible), ['prefer-24-hour-time'])
    setSetting(SETTINGS_SCHEMA.language, 'zh')
    // 中文界面下英文关键词与中文都能搜到同一项。
    for (const q of ['metadata', 'unicode', '元数据', '原始语言']) {
      assert.deepEqual(itemIds(searchSettings(q).itemVisible), ['prefer-original-metadata'], q)
    }
    for (const q of ['24-hour', '24 小时', '24h']) {
      assert.deepEqual(itemIds(searchSettings(q).itemVisible), ['prefer-24-hour-time'], q)
    }
    assert.ok(itemIds(searchSettings('Language').itemVisible).includes('language-select'))
    assert.ok(itemIds(searchSettings('语言').itemVisible).includes('language-select'))
    assert.equal(searchSettings('语言').subsectionVisible['general-language'], true)
    assert.equal(searchSettings('语言').sectionVisible.general, true)
  } finally {
    resetSettingsStoreForTest()
  }
})

test('#87：维护 > 谱面的「漫游缓存上限」排在删除全部谱面之后，按「漫游」「cache」搜得到', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'maintenance-beatmaps').map((it) => it.id),
    ['maintenance-restore-hidden', 'maintenance-delete-beatmaps', 'roam-cache-limit'],
  )
  assert.equal(settingsItemLabel('roam-cache-limit'), '漫游缓存上限')
  assert.ok(itemIds(searchSettings('漫游').itemVisible).includes('roam-cache-limit'))
  assert.ok(itemIds(searchSettings('cache').itemVisible).includes('roam-cache-limit'))
})

test('#159：触屏专用的两项只在触屏设备上参与搜索；全屏另要浏览器有全屏 API', () => {
  const ids = (items: readonly { id: string }[]): string[] => items.map((it) => it.id)
  const desktop = ids(settingsItemsForDevice(false, true))
  assert.deepEqual(desktop, ids(SETTINGS_ITEMS).filter((id) => !TOUCH_ONLY_SETTINGS_ITEMS.has(id)))
  assert.equal(desktop.length, SETTINGS_ITEMS.length - 2)
  assert.deepEqual(ids(settingsItemsForDevice(true, true)), ids(SETTINGS_ITEMS))
  assert.deepEqual(ids(settingsItemsForDevice(true, false)), ids(SETTINGS_ITEMS).filter((id) => id !== 'fullscreen'))
  // 桌面上搜触屏专用项的词，结果与没有这两项时一样（小节不因它们出现）。
  const r = searchSettings('fullscreen', undefined, undefined, settingsItemsForDevice(false, true))
  assert.equal(r.itemVisible.fullscreen, undefined)
  assert.equal(r.subsectionVisible['graphics-renderer'], false)
})
