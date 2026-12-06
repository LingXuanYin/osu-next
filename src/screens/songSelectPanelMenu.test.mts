// 43v：轮播面板右键菜单的内容规则（`songSelectPanelMenu.ts`）。期望值是官方字面结构（`pinned-b11b274d`，行号见该文件头的规则表），
// 去掉本站没有对应的项（编辑、详情、复制链接、收藏集 / 管理）之后保持相对顺序：
//   · 集合面板 `PanelBeatmapSet.cs:228-284`：未展开 ⇒ 「展开」（Highlighted）+ 分隔线；展开着 ⇒ 官方是「编辑」+ 分隔线，本站没有，整对去掉；
//     集合里有被隐藏的难度 ⇒ 「恢复所有隐藏」（Standard，`:271-272`）；「删除」恒在（Destructive，`:274`）。
//   · 难度面板 `SoloSongSelect.cs:63-95`（`GetForwardActions`）：「开始游玩」（Highlighted）+ 分隔线；收藏集子菜单的位置（`:80`）放收藏开关
//     （没收藏 ⇒ 「收藏」，已收藏 ⇒ 「取消收藏」，Standard，293）；没有游玩记录 ⇒ 「标记为已游玩」，有 ⇒ 「标记为未游玩」；
//     「清空本地成绩」恒在；「隐藏」（Destructive）只在 `beatmaps.CanHide(beatmap)` 时。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { difficultyPanelMenuEntries, groupPanelMenuEntries, setPanelMenuEntries } from './songSelectPanelMenu.ts'

const item = (id: string, label: string, tone: 'standard' | 'highlighted' | 'destructive') => ({ kind: 'item', id, label, tone }) as const
const spacer = { kind: 'spacer' } as const

test('集合面板·未展开·没有隐藏难度：展开 / 分隔线 / 删除', () => {
  assert.deepEqual(setPanelMenuEntries({ expanded: false, hasHidden: false }), [item('expand', '展开', 'highlighted'), spacer, item('delete', '删除', 'destructive')])
})

test('集合面板·未展开·有隐藏难度：展开 / 分隔线 / 恢复所有隐藏 / 删除', () => {
  assert.deepEqual(setPanelMenuEntries({ expanded: false, hasHidden: true }), [
    item('expand', '展开', 'highlighted'),
    spacer,
    item('restore-all-hidden', '恢复所有隐藏', 'standard'),
    item('delete', '删除', 'destructive'),
  ])
})

test('集合面板·已展开：没有「展开」，也没有悬空的分隔线（官方那一对是「编辑」+ 分隔线，本站没有编辑器）', () => {
  assert.deepEqual(setPanelMenuEntries({ expanded: true, hasHidden: false }), [item('delete', '删除', 'destructive')])
  assert.deepEqual(setPanelMenuEntries({ expanded: true, hasHidden: true }), [item('restore-all-hidden', '恢复所有隐藏', 'standard'), item('delete', '删除', 'destructive')])
})

test('难度面板·没收藏·没玩过·可隐藏：开始游玩 / 分隔线 / 收藏 / 标记为已游玩 / 清空本地成绩 / 隐藏', () => {
  assert.deepEqual(difficultyPanelMenuEntries({ favourited: false, played: false, canHide: true }), [
    item('play', '开始游玩', 'highlighted'),
    spacer,
    item('favourite', '收藏', 'standard'),
    item('mark-played', '标记为已游玩', 'standard'),
    item('clear-scores', '清空本地成绩', 'destructive'),
    item('hide', '隐藏', 'standard'),
  ])
})

test('难度面板·已游玩：二选一的那一项换成「标记为未游玩」（id 也换，调用方据此分流）', () => {
  const ids = difficultyPanelMenuEntries({ favourited: false, played: true, canHide: true }).map((entry) => (entry.kind === 'item' ? entry.id : '—'))
  assert.deepEqual(ids, ['play', '—', 'favourite', 'mark-not-played', 'clear-scores', 'hide'])
  const label = difficultyPanelMenuEntries({ favourited: false, played: true, canHide: true }).find((entry) => entry.kind === 'item' && entry.id === 'mark-not-played')
  assert.equal(label?.kind === 'item' ? label.label : null, '标记为未游玩')
})

test('难度面板·不可隐藏（隐藏后集合里一个可见难度都不剩）：没有「隐藏」，「清空本地成绩」仍在', () => {
  const ids = difficultyPanelMenuEntries({ favourited: false, played: false, canHide: false }).map((entry) => (entry.kind === 'item' ? entry.id : '—'))
  assert.deepEqual(ids, ['play', '—', 'favourite', 'mark-played', 'clear-scores'])
})

test('难度面板·已收藏：收藏开关换成「取消收藏」（id 也换，调用方据此分流），位置与语气不变', () => {
  const entries = difficultyPanelMenuEntries({ favourited: true, played: false, canHide: true })
  assert.deepEqual(
    entries.map((entry) => (entry.kind === 'item' ? entry.id : '—')),
    ['play', '—', 'unfavourite', 'mark-played', 'clear-scores', 'hide'],
  )
  assert.deepEqual(entries[2], item('unfavourite', '取消收藏', 'standard'))
})

// 49n：分组标题 `PanelGroup.cs:164-175`——只有一项，展开时「Collapse」、收起时「Expand」（`WebCommonStrings.ButtonsCollapse / ButtonsExpand`，`ToSentence()`），Highlighted，动作 `TriggerClick()`。
test('分组标题·收起：只有「展开」一项，突出样式，没有分隔线', () => {
  assert.deepEqual(groupPanelMenuEntries({ expanded: false }), [item('expand', '展开', 'highlighted')])
})

test('分组标题·展开：只有「收起」一项（id 也换，调用方据此分流），突出样式', () => {
  assert.deepEqual(groupPanelMenuEntries({ expanded: true }), [item('collapse', '收起', 'highlighted')])
})
