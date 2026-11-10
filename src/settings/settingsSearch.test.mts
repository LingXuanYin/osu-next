// 32c 第一阶段：设置搜索（故事 315）。32d 2a：分区与小节照官方重排，小节也参与过滤（裁定 2，D345）。
// 期望值由夹具（`SETTINGS_SECTIONS` / `SETTINGS_SUBSECTIONS` / `SETTINGS_ITEMS`）算出；少数地方写字面量（见各测试）。
// 规则出处见 `settingsSearch.ts` 文件头（framework `SearchContainer.cs` 逐行）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SETTINGS_ITEMS,
  SETTINGS_SECTIONS,
  SETTINGS_SUBSECTIONS,
  matchesFilterTerms,
  searchSettings,
  settingsItemLabel,
  settingsSubsectionTitle,
  splitSearchTerms,
  type SettingsItemDef,
  type SettingsSectionDef,
  type SettingsSectionId,
  type SettingsSubsectionDef,
  type SettingsSubsectionId,
} from './settingsSearch.ts'

const itemIds = (visible: Readonly<Record<string, boolean>>): string[] => SETTINGS_ITEMS.filter((it) => visible[it.id]).map((it) => it.id)
const sectionIds = (visible: Readonly<Record<SettingsSectionId, boolean>>): SettingsSectionId[] =>
  SETTINGS_SECTIONS.filter((s) => visible[s.id]).map((s) => s.id)
const subsectionIds = (visible: Readonly<Record<SettingsSubsectionId, boolean>>): SettingsSubsectionId[] =>
  SETTINGS_SUBSECTIONS.filter((s) => visible[s.id]).map((s) => s.id)

const lower = (s: string): string => s.toLowerCase()
/** 一组文字里是否有一条包含这个词（大小写不敏感的子串，与 `SearchContainer.cs:183` 的规则相同）。 */
const hasTerm = (layer: readonly string[], term: string): boolean => layer.some((s) => lower(s).includes(lower(term)))

const sectionOfSubsection = (sub: SettingsSubsectionDef): SettingsSectionDef => SETTINGS_SECTIONS.find((s) => s.id === sub.section)!
const subsectionOfItem = (item: SettingsItemDef): SettingsSubsectionDef => SETTINGS_SUBSECTIONS.find((s) => s.id === item.subsection)!

/**
 * 与实现独立的参照：官方逐层吃词，吃掉的词不再往下传，所以等价于「每个词都要被它所在链上的某一层命中」。
 * 实现走的是递归；这里走的是逐词判断，两条路径写法不同。
 */
function referenceItemVisible(item: SettingsItemDef, terms: readonly string[]): boolean {
  const sub = subsectionOfItem(item)
  const layers = [
    [sectionOfSubsection(sub).title, ...sectionOfSubsection(sub).keywords],
    [sub.title, ...sub.keywords],
    [item.label, ...item.keywords],
  ]
  return terms.every((t) => layers.some((layer) => hasTerm(layer, t)))
}
function referenceSubsectionVisible(sub: SettingsSubsectionDef, terms: readonly string[]): boolean {
  const sec = sectionOfSubsection(sub)
  const coveredBySectionAndSub = terms.every((t) => hasTerm([sec.title, ...sec.keywords], t) || hasTerm([sub.title, ...sub.keywords], t))
  return coveredBySectionAndSub || SETTINGS_ITEMS.some((it) => it.subsection === sub.id && referenceItemVisible(it, terms))
}
function referenceSectionVisible(sec: SettingsSectionDef, terms: readonly string[]): boolean {
  const coveredBySection = terms.every((t) => hasTerm([sec.title, ...sec.keywords], t))
  return coveredBySection || SETTINGS_SUBSECTIONS.some((sub) => sub.section === sec.id && referenceSubsectionVisible(sub, terms))
}

test('分区、小节的顺序照官方（SettingsOverlay.cs:37-47；Gameplay 的 General/Background/Input 无条目，不建）', () => {
  assert.deepEqual(
    SETTINGS_SECTIONS.map((s) => s.id),
    ['skin', 'input', 'interface', 'gameplay', 'ruleset', 'audio', 'graphics'],
  )
  assert.deepEqual(
    SETTINGS_SUBSECTIONS.map((s) => s.id),
    [
      'skin-pack',
      'input-binding',
      'input-mouse',
      'interface-main-menu',
      'gameplay-audio',
      'gameplay-beatmap',
      'gameplay-hud',
      'gameplay-mods',
      'ruleset-taiko',
      'ruleset-mania',
      'audio-volume',
      'graphics-renderer',
    ],
  )
})

test('结构不变量：每个条目的小节存在，每个小节的分区存在，每个条目 id 唯一，每个分区至少有一个小节', () => {
  const ids = new Set(SETTINGS_ITEMS.map((it) => it.id))
  assert.equal(ids.size, SETTINGS_ITEMS.length, '条目 id 不能重复')
  for (const it of SETTINGS_ITEMS) assert.ok(SETTINGS_SUBSECTIONS.some((s) => s.id === it.subsection), it.id)
  for (const sub of SETTINGS_SUBSECTIONS) assert.ok(SETTINGS_SECTIONS.some((s) => s.id === sub.section), sub.id)
  for (const sec of SETTINGS_SECTIONS) assert.ok(SETTINGS_SUBSECTIONS.some((s) => s.section === sec.id), sec.id)
  assert.equal(SETTINGS_ITEMS.length, 25, '32d 2a 之后 20 个；20b 加 mania 三项（规则集 → osu!mania）；18b 的 taiko 两行（规则集 → osu!taiko）')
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
  const candidate = SETTINGS_ITEMS.filter((it) => sectionOfSubsection(subsectionOfItem(it)).id !== firstSection)
    .flatMap((it) => it.keywords.map((kw) => ({ kw, item: it })))
    .find(({ kw, item }) => {
      const hits = SETTINGS_ITEMS.filter((other) => hasTerm([other.label, ...other.keywords], kw))
      return hits.length === 1 && hits[0]!.id === item.id && !hasTerm(headerTerms, kw)
    })
  assert.ok(candidate, '夹具里应当存在一个只属于某个非首分区条目的关键词')

  const r = searchSettings(candidate.kw)
  assert.deepEqual(itemIds(r.itemVisible), [candidate.item.id])
  assert.deepEqual(subsectionIds(r.subsectionVisible), [subsectionOfItem(candidate.item).id])
  assert.deepEqual(sectionIds(r.sectionVisible), [sectionOfSubsection(subsectionOfItem(candidate.item)).id])
  assert.equal(r.anyVisible, true)
})

test('大小写不敏感（SearchContainer.cs:183）：大写与小写的结果逐项相同；hitsound 命中两个条目（字面量）', () => {
  const lowerR = searchSettings('hitsound')
  const upperR = searchSettings('HITSOUND')
  assert.deepEqual(upperR, lowerR)
  // 新条目「声像强度」的关键词里有 hitsound（来自官方 Caption「Hitsound stereo separation」）。
  assert.deepEqual(itemIds(lowerR.itemVisible), ['hitsound-positional-level', 'beatmap-hitsounds'])
  assert.deepEqual(sectionIds(lowerR.sectionVisible), ['gameplay'])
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
  const r = searchSettings('输入')
  assert.deepEqual(sectionIds(r.sectionVisible), ['input'])
  assert.deepEqual(
    itemIds(r.itemVisible),
    SETTINGS_ITEMS.filter((it) => subsectionOfItem(it).section === 'input').map((it) => it.id),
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
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['gameplay-audio', 'audio-volume'])
  assert.deepEqual(itemIds(r.itemVisible), ['hitsound-positional-level', 'always-first-combo-break', 'volume-master', 'volume-inactive', 'volume-effect', 'volume-music'])
})

test('分区 / 小节标题与条目关键词同时命中（「皮肤」）：皮肤分区的条目与谱面皮肤条目都留着（字面量）', () => {
  const r = searchSettings('皮肤')
  assert.deepEqual(sectionIds(r.sectionVisible), ['skin', 'gameplay'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['skin-pack', 'gameplay-beatmap'])
  assert.deepEqual(itemIds(r.itemVisible), ['skin-import', 'beatmap-skins'])
})

test('空小节整块隐藏：没有任何条目命中时，小节与分区都不可见（「声像」只剩声像强度所在的小节）', () => {
  const r = searchSettings('声像')
  assert.deepEqual(itemIds(r.itemVisible), ['hitsound-positional-level'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['gameplay-audio'])
  assert.deepEqual(sectionIds(r.sectionVisible), ['gameplay'])
  for (const sub of SETTINGS_SUBSECTIONS.filter((x) => x.id !== 'gameplay-audio')) assert.equal(r.subsectionVisible[sub.id], false, sub.id)
})

test('空分区整块隐藏：「osk」只命中皮肤包里的导入项', () => {
  const r = searchSettings('osk')
  assert.deepEqual(sectionIds(r.sectionVisible), ['skin'])
  assert.deepEqual(subsectionIds(r.subsectionVisible), ['skin-pack'])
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
  assert.deepEqual(itemIds(searchSettings('帧率').itemVisible), ['frame-limit', 'fps-meter'])
  assert.deepEqual(itemIds(searchSettings('fps').itemVisible), ['frame-limit', 'fps-meter'])
})

test('新条目可以被搜到（字面量）：声像、首次断连、连击色归一化、首个物件增强可见', () => {
  assert.deepEqual(itemIds(searchSettings('声像').itemVisible), ['hitsound-positional-level'])
  assert.deepEqual(itemIds(searchSettings('首次断连').itemVisible), ['always-first-combo-break'])
  assert.deepEqual(itemIds(searchSettings('归一化').itemVisible), ['combo-colour-normalisation'])
  assert.deepEqual(itemIds(searchSettings('首个物件').itemVisible), ['first-object-visibility'])
})

test('20b：mania 三项在「规则集 → osu!mania」，顺序是方向、速度、时值染色（ManiaSettingsSubsection.cs:34-53），都能搜到（字面量）', () => {
  assert.deepEqual(
    SETTINGS_ITEMS.filter((it) => it.subsection === 'ruleset-mania').map((it) => it.id),
    ['mania-scroll-direction', 'mania-scroll-speed', 'mania-timing-colouring'],
  )
  assert.equal(settingsSubsectionTitle('ruleset-mania'), 'osu!mania')
  assert.deepEqual(itemIds(searchSettings('滚动速度').itemVisible), ['mania-scroll-speed'])
  assert.deepEqual(itemIds(searchSettings('scrolling direction').itemVisible), ['mania-scroll-direction'])
  // 官方时值染色带 Keywords = "color"（ManiaSettingsSubsection.cs:52）。
  assert.ok(itemIds(searchSettings('color').itemVisible).includes('mania-timing-colouring'))
  // 搜「mania」：小节标题吃掉全部词，三项都留着。
  assert.deepEqual(itemIds(searchSettings('mania').itemVisible), ['mania-scroll-direction', 'mania-scroll-speed', 'mania-timing-colouring'])
  assert.deepEqual(sectionIds(searchSettings('规则集').sectionVisible), ['ruleset'])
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

test('18b：taiko 命中动画两行在「规则集 → osu!taiko」，按「taiko」两行都搜得到，按「倍速」只剩随倍速那一行', () => {
  const both = searchSettings('taiko')
  assert.deepEqual(itemIds(both.itemVisible), ['taiko-hit-animations', 'taiko-rate-adjusted-hit-animation'])
  assert.deepEqual(sectionIds(both.sectionVisible), ['ruleset'])
  assert.deepEqual(SETTINGS_ITEMS.filter((it) => it.subsection === 'ruleset-taiko').map((it) => it.id), ['taiko-hit-animations', 'taiko-rate-adjusted-hit-animation'])
  const rate = searchSettings('倍速')
  assert.deepEqual(itemIds(rate.itemVisible), ['taiko-rate-adjusted-hit-animation'])
})
