// #199 漫游台封面的渐进加载：底层小图、大图隐藏加载后淡入、换卡丢弃旧结果、回退链走到头停在小图上。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INITIAL_STAGE_COVER,
  coverExhausted,
  isCurrentFull,
  stageCoverBase,
  stageCoverBaseFailed,
  stageCoverDecoded,
  stageCoverRevealed,
  stageCoverView,
  syncStageCover,
  type StageCoverInputs,
  type StageCoverState,
} from './roamCover.ts'

const CARD_A = 'https://assets.ppy.sh/beatmaps/1/covers/card.jpg?1'
const FULL_A = 'https://assets.ppy.sh/beatmaps/1/covers/fullsize.jpg?1'
const WIDE_A = 'https://assets.ppy.sh/beatmaps/1/covers/cover@2x.jpg?1'
const CARD_B = 'https://assets.ppy.sh/beatmaps/2/covers/card.jpg?1'
const FULL_B = 'https://assets.ppy.sh/beatmaps/2/covers/fullsize.jpg?1'

const inputs = (key: string | null, base: string | null, full: string | null, localPending = false): StageCoverInputs => ({ key, base, full, localPending })
const onCard = (key: string, base: string | null, full: string | null): StageCoverState => syncStageCover(INITIAL_STAGE_COVER, inputs(key, base, full))

test('上台：底层立即是卡片小图，大图在加载、不可见', () => {
  const s = onCard('1:10', CARD_A, FULL_A)
  assert.equal(s.phase, 'loading')
  assert.deepEqual(stageCoverView(s), { base: CARD_A, full: FULL_A, fullVisible: false })
})

test('大图 load + decode 完成才可见；淡入走完撤掉底层', () => {
  const s0 = onCard('1:10', CARD_A, FULL_A)
  const s1 = stageCoverDecoded(s0, s0.token, FULL_A)
  assert.equal(s1.phase, 'revealing')
  assert.deepEqual(stageCoverView(s1), { base: CARD_A, full: FULL_A, fullVisible: true })
  const s2 = stageCoverRevealed(s1, s1.token, FULL_A)
  assert.equal(s2.phase, 'shown')
  assert.deepEqual(stageCoverView(s2), { base: null, full: FULL_A, fullVisible: true })
})

test('淡入没开始就报「走完」不算数', () => {
  const s0 = onCard('1:10', CARD_A, FULL_A)
  assert.equal(stageCoverRevealed(s0, s0.token, FULL_A), s0)
})

test('换卡：旧卡还在路上的大图（旧 token、旧地址）解码完也不显示到新卡上', () => {
  const a = onCard('1:10', CARD_A, FULL_A)
  const b = syncStageCover(a, inputs('2:20', CARD_B, FULL_B))
  assert.notEqual(b.token, a.token)
  assert.deepEqual(stageCoverView(b), { base: CARD_B, full: FULL_B, fullVisible: false })
  assert.equal(stageCoverDecoded(b, a.token, FULL_A), b)
  assert.equal(stageCoverDecoded(b, a.token, FULL_B), b, 'token 不对，即使地址碰巧相同')
  assert.equal(stageCoverRevealed(b, a.token, FULL_A), b)
  assert.equal(isCurrentFull(b, a.token, FULL_A), false, '旧卡的失败不记进回退链')
  assert.equal(isCurrentFull(b, b.token, FULL_B), true)
})

test('换卡后又换回同一张：新一轮，旧一轮的 token 不再作数', () => {
  const a = onCard('1:10', CARD_A, FULL_A)
  const b = syncStageCover(a, inputs('2:20', CARD_B, FULL_B))
  const a2 = syncStageCover(b, inputs('1:10', CARD_A, FULL_A))
  assert.equal(a2.phase, 'loading')
  assert.equal(stageCoverDecoded(a2, a.token, FULL_A), a2)
  assert.equal(stageCoverDecoded(a2, a2.token, FULL_A).phase, 'revealing')
})

test('同一张卡上回退链换到下一个地址：大图重新加载（新 token），底层不动', () => {
  const s0 = onCard('1:10', CARD_A, FULL_A)
  const s1 = syncStageCover(s0, inputs('1:10', CARD_A, WIDE_A))
  assert.notEqual(s1.token, s0.token)
  assert.deepEqual(stageCoverView(s1), { base: CARD_A, full: WIDE_A, fullVisible: false })
  assert.equal(stageCoverDecoded(s1, s0.token, FULL_A), s1, '失败的那张迟到的解码结果丢弃')
})

test('输入没变：原样返回同一个对象（宿主据此不触发更新）', () => {
  const s0 = onCard('1:10', CARD_A, FULL_A)
  assert.equal(syncStageCover(s0, inputs('1:10', CARD_A, FULL_A)), s0)
  const shown = stageCoverRevealed(stageCoverDecoded(s0, s0.token, FULL_A), s0.token, FULL_A)
  assert.equal(syncStageCover(shown, inputs('1:10', CARD_A, FULL_A)), shown)
})

test('回退链走到头：停在模糊的小图上，只报一次', () => {
  const s0 = onCard('1:10', CARD_A, FULL_A)
  const s1 = syncStageCover(s0, inputs('1:10', CARD_A, null))
  assert.equal(s1.phase, 'exhausted')
  assert.deepEqual(stageCoverView(s1), { base: CARD_A, full: null, fullVisible: false })
  assert.equal(coverExhausted(s0, s1), true)
  assert.equal(coverExhausted(s1, syncStageCover(s1, inputs('1:10', CARD_A, null))), false)
  // 下一张卡上台就是新的一轮；那张卡也全失败时再报一次。
  const b = syncStageCover(s1, inputs('2:20', CARD_B, null))
  assert.equal(coverExhausted(s1, b), true)
})

test('本地背景还在库里取：不算失败，不铺底层；取到之后直接加载本地图', () => {
  const pending = syncStageCover(INITIAL_STAGE_COVER, inputs('1:10', stageCoverBase({ coverUrl: CARD_A }, 'pending'), null, true))
  assert.equal(pending.phase, 'loading')
  assert.deepEqual(stageCoverView(pending), { base: null, full: null, fullVisible: false })
  assert.equal(coverExhausted(INITIAL_STAGE_COVER, pending), false)
  const local = syncStageCover(pending, inputs('1:10', stageCoverBase({ coverUrl: CARD_A }, 'blob:x'), 'blob:x'))
  assert.deepEqual(stageCoverView(local), { base: null, full: 'blob:x', fullVisible: false })
  // 库里其实没有背景：回到网络回退链，底层改铺小图。
  const none = syncStageCover(pending, inputs('1:10', stageCoverBase({ coverUrl: CARD_A }, null), FULL_A))
  assert.deepEqual(stageCoverView(none), { base: CARD_A, full: FULL_A, fullVisible: false })
})

test('底层地址：空串当没有；本地图在场或还在取时不铺', () => {
  assert.equal(stageCoverBase({ coverUrl: CARD_A }, null), CARD_A)
  assert.equal(stageCoverBase({ coverUrl: '' }, null), null)
  assert.equal(stageCoverBase({ coverUrl: CARD_A }, 'pending'), null)
  assert.equal(stageCoverBase({ coverUrl: CARD_A }, 'blob:x'), null)
})

test('本地曲库来的卡（set.local）：底层不铺网络小图，地址非空也不铺', () => {
  assert.equal(stageCoverBase({ coverUrl: CARD_A, local: true }, null), null)
  assert.equal(stageCoverBase({ coverUrl: '', local: true }, null), null)
})

test('底层小图失败：不再画底层；别的地址的失败不算', () => {
  const s0 = onCard('1:10', CARD_A, FULL_A)
  assert.equal(stageCoverBaseFailed(s0, CARD_B), s0)
  const s1 = stageCoverBaseFailed(s0, CARD_A)
  assert.deepEqual(stageCoverView(s1), { base: null, full: FULL_A, fullVisible: false })
})

test('台上没有卡：清空', () => {
  const s0 = onCard('1:10', CARD_A, FULL_A)
  const empty = syncStageCover(s0, inputs(null, null, null))
  assert.deepEqual(stageCoverView(empty), { base: null, full: null, fullVisible: false })
  assert.equal(coverExhausted(s0, empty), false)
})
