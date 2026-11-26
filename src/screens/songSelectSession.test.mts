/**
 * 43y（DEBTS D347）：从游玩、结算回到选歌页时，搜索与筛选照官方保留（`songSelectSession.ts`）。
 *
 * 官方游玩时选歌页只是被盖住，回来时同一个实例恢复（`SongSelect.cs:671-690` `OnResuming`），从主菜单进来每次都是新实例（`MainMenu.cs:486`）。
 * 这里钉的是两种到达方式各拿到什么：`'resume'` 拿到离开前记下的，`'enter'` 拿到初值。期望值都写成字面量。
 *
 * 顺序有意义：模块级的记忆只活在本进程里（`node --test` 一个文件一个进程），第一条用例必须在任何一次 `rememberSongSelectSession` 之前跑。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadSongSelectSession, rememberSongSelectSession, type SongSelectSession } from './songSelectSession.ts'

const INITIAL: SongSelectSession = {
  searchQuery: '',
  sortReversed: false,
  detailsTab: 'details',
  scoreSortMode: 'score',
  noResultsPlaceholderShown: false,
}

const LEFT_WITH: SongSelectSession = {
  searchQuery: 'artist=foo star>4',
  sortReversed: true,
  detailsTab: 'ranking',
  scoreSortMode: 'date',
  noResultsPlaceholderShown: true,
}

test('还没有任何一次离开：回来（resume）拿到初值，不是 undefined', () => {
  assert.deepEqual(loadSongSelectSession('resume'), INITIAL)
})

test('从游玩、结算回来（resume）：拿到离开前记下的每一项', () => {
  rememberSongSelectSession(LEFT_WITH)
  assert.deepEqual(loadSongSelectSession('resume'), LEFT_WITH)
})

test('从主菜单进来（enter）：是新实例，不拿记下的，拿初值（搜索文字从空开始）', () => {
  rememberSongSelectSession(LEFT_WITH)
  assert.deepEqual(loadSongSelectSession('enter'), INITIAL)
})

test('enter 不清掉记下的：同一次离开之后，resume 仍然拿得到（只有下一次离开才会改写）', () => {
  rememberSongSelectSession(LEFT_WITH)
  loadSongSelectSession('enter')
  assert.deepEqual(loadSongSelectSession('resume'), LEFT_WITH)
})

test('后一次离开覆盖前一次：resume 拿到最近那次', () => {
  rememberSongSelectSession(LEFT_WITH)
  rememberSongSelectSession({ ...INITIAL, searchQuery: 'second' })
  assert.deepEqual(loadSongSelectSession('resume'), { ...INITIAL, searchQuery: 'second' })
})

test('拿到的是副本：调用方改它不会改记下的', () => {
  rememberSongSelectSession(LEFT_WITH)
  const got = loadSongSelectSession('resume')
  got.searchQuery = 'mutated'
  assert.equal(loadSongSelectSession('resume').searchQuery, 'artist=foo star>4')
})
