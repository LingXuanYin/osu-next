// 43v：「仅看这一集」（官方 `ScopeToBeatmapSet` / `UnscopeBeatmapSet`）的纯规则。期望值是官方字面：
//   · 筛选 `BeatmapCarouselFilterMatching.cs:58-62`：`SelectedBeatmapSet != null` ⇒ 只检查「是这个集合」与规则集兼容 / 转谱，其余条件（搜索、星级……）一律不看；已隐藏的难度在前面 `:41-42` 就被丢掉。
//   · 进入 `SongSelect.cs:1265-1270`：先记下 `carousel.CurrentGroupedBeatmap`，再设集合；退出 `:1272-1282`：没处于该状态就什么也不做；有记下的选中项就排队恢复，再清集合与记录。
//   · 入口的可点条件：集合面板 `PanelBeatmapSet.SpreadDisplay.cs:212-215`：`Expanded && !Disabled && scopedBeatmapSet.Value == null`；
//     单独难度面板 `PanelBeatmapStandalone.SpreadDisplay.cs:260-263`：`Selected && !Disabled`，且已处于该状态时整个色块淡出（`:150-155`）。
// 本站没有规则集切换与转谱（spec Q39），「规则集兼容」恒真，所以限定集合后就是该集合里全部未隐藏的难度。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesCriteria, parseSearchQuery, type SongSelectRow } from './songSelectFilter.ts'
import { enterScope, exitScope, setSpreadEnabled, standaloneSpreadEnabled } from './songSelectScope.ts'
import type { StoredDifficultyMeta } from '../storage/library.ts'

function rowOf(setId: string, overrides: Partial<StoredDifficultyMeta> = {}): SongSelectRow {
  const diff: StoredDifficultyMeta = {
    difficultyFilename: `${setId}.osu`,
    title: 'Title',
    titleUnicode: 'Title',
    artist: 'Artist',
    artistUnicode: 'Artist',
    creator: 'Creator',
    version: 'Normal',
    tags: [],
    mode: 'osu',
    cs: 4,
    ar: 9,
    od: 8,
    hp: 5,
    bpmMin: 180,
    bpmMax: 180,
    lengthMs: 120_000,
    starRating: 5,
    hasStoryboard: false,
    hasVideo: false,
    audioFilename: 'audio.mp3',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: -1,
    beatmapSetId: -1,
    beatmapMd5: 'hash',
    ...overrides,
  }
  return { set: { id: setId, addedAt: 0, filename: `${setId}.osz`, contentHash: setId, sets: [diff] }, diff }
}

test('限定了集合：该集合的难度不管搜索词、星级、mode 条件都通过（官方 :58-62 只看集合与规则集）', () => {
  const criteria = parseSearchQuery('zzz-no-such-word star>9 mode:taiko')
  criteria.scopedSetId = 'A'
  assert.equal(matchesCriteria(rowOf('A', { title: 'Alpha', starRating: 1 }), criteria), true)
})

test('限定了集合：别的集合的难度即使完全符合搜索词也不通过', () => {
  const criteria = parseSearchQuery('Alpha')
  criteria.scopedSetId = 'A'
  assert.equal(matchesCriteria(rowOf('B', { title: 'Alpha' }), criteria), false)
})

test('没限定集合时筛选照旧：对照，免得上面两条因为「恒真 / 恒假」而过', () => {
  const criteria = parseSearchQuery('zzz-no-such-word')
  assert.equal(matchesCriteria(rowOf('A', { title: 'Alpha' }), criteria), false)
  assert.equal(matchesCriteria(rowOf('A', { title: 'zzz-no-such-word' }), criteria), true)
})

test('进入：记下进入前的选中项；已经处于该状态时再进入无效（保留第一次记下的）', () => {
  const first = enterScope(null, 'A', 'sel-1')
  assert.deepEqual(first, { setId: 'A', before: 'sel-1' })
  assert.equal(enterScope(first, 'B', 'sel-2'), first, '再点无效：返回原状态，不换集合、不覆盖记下的选中项')
})

test('进入时没有选中项也合法：before 为 null，退出时没有东西可恢复', () => {
  const state = enterScope(null, 'A', null)
  assert.deepEqual(state, { setId: 'A', before: null })
  assert.deepEqual(exitScope(state), { next: null, restore: null })
})

test('退出：清掉限定，并交回进入前的选中项去恢复', () => {
  assert.deepEqual(exitScope({ setId: 'A', before: 'sel-1' }), { next: null, restore: 'sel-1' })
})

test('没处于该状态时退出什么也不做（官方 :1274-1275 直接 return，不恢复任何东西）', () => {
  assert.deepEqual(exitScope(null), { next: null, restore: null })
})

test('集合面板的色块条只在「已展开且当前没有处于该状态」时可点（PanelBeatmapSet.SpreadDisplay.cs:214）', () => {
  assert.equal(setSpreadEnabled({ expanded: true, scoped: false }), true)
  assert.equal(setSpreadEnabled({ expanded: false, scoped: false }), false, '没展开')
  assert.equal(setSpreadEnabled({ expanded: true, scoped: true }), false, '已处于该状态')
  assert.equal(setSpreadEnabled({ expanded: false, scoped: true }), false)
})

test('单独难度面板的色块只在该面板是选中项、且当前没有处于该状态时可点（PanelBeatmapStandalone.SpreadDisplay.cs:262，:152 处于该状态时整个淡出）', () => {
  assert.equal(standaloneSpreadEnabled({ selected: true, scoped: false }), true)
  assert.equal(standaloneSpreadEnabled({ selected: false, scoped: false }), false, '没选中')
  assert.equal(standaloneSpreadEnabled({ selected: true, scoped: true }), false, '已处于该状态')
})
