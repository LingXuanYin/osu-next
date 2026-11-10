// 32c 第一阶段：设置搜索（故事 315）。期望值全部由夹具（`SETTINGS_SECTIONS` / `SETTINGS_ITEMS`）算出，不手抄结果；
// 规则出处见 `settingsSearch.ts` 文件头（framework `SearchContainer.cs` 逐行）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SETTINGS_ITEMS,
  SETTINGS_SECTIONS,
  searchSettings,
  settingsItemLabel,
  splitSearchTerms,
  type SettingsItemDef,
  type SettingsSectionId,
} from './settingsSearch.ts'

const itemIds = (visible: Readonly<Record<string, boolean>>): string[] =>
  SETTINGS_ITEMS.filter((it) => visible[it.id]).map((it) => it.id)
const sectionIds = (visible: Readonly<Record<SettingsSectionId, boolean>>): SettingsSectionId[] =>
  SETTINGS_SECTIONS.filter((s) => visible[s.id]).map((s) => s.id)

/** 与实现独立的参照：分区标题吃掉的词不再要求条目命中；其余词必须全部被条目的可见文字或关键词命中。 */
function referenceItemVisible(item: SettingsItemDef, terms: readonly string[]): boolean {
  const section = SETTINGS_SECTIONS.find((s) => s.id === item.section)!
  const lower = (s: string): string => s.toLowerCase()
  const rest = terms.filter((t) => !lower(section.title).includes(lower(t)))
  return rest.every((t) => [item.label, ...item.keywords].some((s) => lower(s).includes(lower(t))))
}

test('splitSearchTerms 只按空格切，丢掉空串（SearchContainer.cs:123）', () => {
  assert.deepEqual(splitSearchTerms('  音量   主 '), ['音量', '主'])
  assert.deepEqual(splitSearchTerms(''), [])
  assert.deepEqual(splitSearchTerms('   '), [])
})

test('没有搜索词：全部分区与条目可见，不是搜索态，也没有空状态', () => {
  const r = searchSettings('')
  assert.equal(r.active, false)
  assert.equal(r.anyVisible, true)
  assert.deepEqual(sectionIds(r.sectionVisible), SETTINGS_SECTIONS.map((s) => s.id))
  assert.deepEqual(itemIds(r.itemVisible), SETTINGS_ITEMS.map((it) => it.id))
})

test('只在某个非首分区出现的关键词：只剩那一项，所在分区是唯一可见的分区', () => {
  // 夹具推导：在非首分区的某个条目里出现、且不出现在任何其它条目的文字或关键词、也不出现在任何分区标题里的词。
  const firstSection = SETTINGS_SECTIONS[0]!.id
  const candidate = SETTINGS_ITEMS.filter((it) => it.section !== firstSection).flatMap((it) =>
    it.keywords.map((kw) => ({ kw, item: it })),
  ).find(({ kw, item }) => {
    const needle = kw.toLowerCase()
    const hits = SETTINGS_ITEMS.filter((other) => [other.label, ...other.keywords].some((s) => s.toLowerCase().includes(needle)))
    const titleHits = SETTINGS_SECTIONS.some((s) => s.title.toLowerCase().includes(needle))
    return hits.length === 1 && hits[0]!.id === item.id && !titleHits
  })
  assert.ok(candidate, '夹具里应当存在一个只属于某个非首分区条目的关键词')

  const r = searchSettings(candidate.kw)
  assert.deepEqual(itemIds(r.itemVisible), [candidate.item.id])
  assert.deepEqual(sectionIds(r.sectionVisible), [candidate.item.section])
  assert.equal(r.anyVisible, true)
})

test('大小写不敏感（SearchContainer.cs:183）：大写与小写的结果逐项相同', () => {
  const lower = searchSettings('hitsound')
  const upper = searchSettings('HITSOUND')
  assert.deepEqual(upper, lower)
  assert.deepEqual(itemIds(lower.itemVisible), ['beatmap-hitsounds'])
})

test('多词：分区标题可以吃掉一个词，另一个词由条目命中', () => {
  // 「音量」命中分区标题，剩下的「主」只有「主音量」含有。
  const r = searchSettings('音量 主')
  assert.deepEqual(itemIds(r.itemVisible), ['volume-master'])
  assert.deepEqual(sectionIds(r.sectionVisible), ['volume'])
})

test('多词：词不能分摊到两个不同的条目上（一条条目要全部命中剩余的词）', () => {
  // 「音量」只能由「音量」分区吃掉；「按键」在该分区没有任何条目含有，于是整体没有结果。
  const r = searchSettings('音量 按键')
  assert.deepEqual(itemIds(r.itemVisible), [])
  assert.deepEqual(sectionIds(r.sectionVisible), [])
  assert.equal(r.active, true)
  assert.equal(r.anyVisible, false)
})

test('分区标题命中全部词：该分区所有条目都留着（SearchContainer.cs:147）', () => {
  const r = searchSettings('皮肤')
  assert.deepEqual(sectionIds(r.sectionVisible), ['skin'])
  assert.deepEqual(
    itemIds(r.itemVisible),
    SETTINGS_ITEMS.filter((it) => it.section === 'skin').map((it) => it.id),
  )
})

test('空分区整块隐藏：没有任何条目命中时，分区不可见', () => {
  const r = searchSettings('osk')
  assert.deepEqual(sectionIds(r.sectionVisible), ['skin'])
  assert.deepEqual(itemIds(r.itemVisible), ['skin-import'])
  for (const s of SETTINGS_SECTIONS.filter((x) => x.id !== 'skin')) assert.equal(r.sectionVisible[s.id], false, s.id)
})

test('没有匹配：有搜索词、没有任何分区可见，触发空状态', () => {
  const r = searchSettings('这个词一定搜不到')
  assert.equal(r.active, true)
  assert.equal(r.anyVisible, false)
  assert.deepEqual(sectionIds(r.sectionVisible), [])
  assert.deepEqual(itemIds(r.itemVisible), [])
})

test('与参照实现逐项一致：夹具里每个条目的文字片段、关键词、以及两两组合', () => {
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
  }
})

test('settingsItemLabel：标记里取的文字就是索引里的可见文字', () => {
  for (const it of SETTINGS_ITEMS) assert.equal(settingsItemLabel(it.id), it.label)
  assert.throws(() => settingsItemLabel('no-such-item'))
})

test('18b：taiko 命中动画两行在「游玩体验」分区里，按「taiko」两行都搜得到，按「倍速」只剩随倍速那一行', () => {
  const both = searchSettings('taiko')
  assert.deepEqual(itemIds(both.itemVisible), ['taiko-hit-animations', 'taiko-rate-adjusted-hit-animation'])
  assert.deepEqual(sectionIds(both.sectionVisible), ['gameplay'])
  const rate = searchSettings('倍速')
  assert.deepEqual(itemIds(rate.itemVisible), ['taiko-rate-adjusted-hit-animation'])
})
