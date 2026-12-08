// #17 PR-3：结算页的上下文——评级阶梯、同谱面的本地成绩、个人最佳（纯函数）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../../scoring/rank.ts'
import { BASE_ACCURACY_CUTOFFS, CATCH_ACCURACY_CUTOFFS } from '../../scoring/scoreProcessor.ts'
import type { StoredScoreRecord } from '../../scores/types.ts'
import { HISTORY_HEAD_HEIGHT, HISTORY_MORE_HEIGHT, HISTORY_ROW_PITCH, LADDER_HEIGHT, buildScoreContext, carouselCards, historyRowsFit, rankLadder } from './resultsContext.ts'

const letters = (r: ReturnType<typeof rankLadder>): string => r.steps.map((s) => s.letter).join('')
const lit = (r: ReturnType<typeof rankLadder>): string => r.steps.filter((s) => s.reached).map((s) => s.letter).join('')

test('阶梯六级 D C B A S SS；够到的亮、更高的暗，当前这一级标出来', () => {
  const r = rankLadder(ScoreRank.B, 0.85, BASE_ACCURACY_CUTOFFS)
  assert.equal(letters(r), 'DCBASSS')
  assert.equal(lit(r), 'DCB')
  assert.deepEqual(r.steps.filter((s) => s.current).map((s) => s.letter), ['B'])
})

test('下一级还差的准确率用本模式自己的截断：基类 B→A 是 0.90，catch 的 B→A 是 0.94', () => {
  const base = rankLadder(ScoreRank.B, 0.85, BASE_ACCURACY_CUTOFFS)
  assert.equal(base.next?.letter, 'A')
  assert.equal(base.next?.reason, 'accuracy')
  assert.ok(Math.abs((base.next?.needPercent ?? 0) - 5) < 1e-9)
  const catchLadder = rankLadder(ScoreRank.B, 0.91, CATCH_ACCURACY_CUTOFFS)
  assert.ok(Math.abs((catchLadder.next?.needPercent ?? 0) - 3) < 1e-9)
})

test('还差的百分点向上取整到 0.01，永远不会写成 0.00', () => {
  // 0.8999 离 0.90 差 0.01 个百分点；0.89999 实际差 0.001 个百分点，向上取整后仍是 0.01。
  const r = rankLadder(ScoreRank.B, 0.89999, BASE_ACCURACY_CUTOFFS)
  assert.equal(r.next?.needPercent, 0.01)
  assert.equal(rankLadder(ScoreRank.A, 0.9499999, BASE_ACCURACY_CUTOFFS).next?.needPercent, 0.01)
})

test('S 到 SS：差的是 1 − 准确率', () => {
  const r = rankLadder(ScoreRank.S, 0.9812, BASE_ACCURACY_CUTOFFS)
  assert.equal(r.next?.letter, 'SS')
  assert.equal(r.next?.reason, 'accuracy')
  assert.ok(Math.abs((r.next?.needPercent ?? 0) - 1.88) < 1e-9)
})

test('准确率够 S 评级却是 A（只因 miss）：差的不是百分比，是失误', () => {
  const r = rankLadder(ScoreRank.A, 0.972, BASE_ACCURACY_CUTOFFS)
  assert.equal(r.next?.letter, 'S')
  assert.equal(r.next?.reason, 'misses')
  assert.equal(r.next?.needPercent, undefined)
  assert.equal(lit(r), 'DCBA')
})

test('X / XH 已经是顶：全亮，没有下一级', () => {
  for (const rank of [ScoreRank.X, ScoreRank.XH]) {
    const r = rankLadder(rank, 1, BASE_ACCURACY_CUTOFFS)
    assert.equal(lit(r), 'DCBASSS')
    assert.equal(r.next, null)
    assert.deepEqual(r.steps.filter((s) => s.current).map((s) => s.letter), ['SS'])
  }
})

test('银色评级落在它的基础字母上（SH 在 S、XH 在 SS）', () => {
  const sh = rankLadder(ScoreRank.SH, 0.97, BASE_ACCURACY_CUTOFFS)
  assert.deepEqual(sh.steps.filter((s) => s.current).map((s) => s.letter), ['S'])
  assert.equal(sh.next?.letter, 'SS')
})

test('F（失败）：一级都不亮，没有下一级', () => {
  const r = rankLadder(ScoreRank.F, 0.4, BASE_ACCURACY_CUTOFFS)
  assert.equal(lit(r), '')
  assert.equal(r.steps.filter((s) => s.current).length, 0)
  assert.equal(r.next, null)
})

test('D 的下一级是 C，差到截断为止', () => {
  const r = rankLadder(ScoreRank.D, 0.62, BASE_ACCURACY_CUTOFFS)
  assert.equal(r.next?.letter, 'C')
  assert.ok(Math.abs((r.next?.needPercent ?? 0) - 8) < 1e-9)
})

// ---- 同谱面的本地成绩与个人最佳 ----

const md5 = 'abc'
function rec(id: string, totalScore: number, playedAt: number, extra: Partial<StoredScoreRecord> = {}): StoredScoreRecord {
  return { id, beatmapMd5: md5, mode: 'osu', title: 't', artist: 'a', version: 'v', totalScore, accuracy: 0.9, highestCombo: 10, rank: ScoreRank.A, mods: [], playedAt, ...extra }
}
const target = { beatmapMd5: md5, mode: 'osu' as const }

test('只列同一难度（md5）与同一模式的成绩，别的谱面与别的模式不进来', () => {
  const all = [rec('a', 500, 1), rec('b', 400, 2, { beatmapMd5: 'other' }), rec('c', 300, 3, { mode: 'taiko' })]
  const ctx = buildScoreContext(all, target, { totalScore: 900, playedAt: 10, hasFailed: false })
  assert.deepEqual(ctx.rows.map((r) => r.id), ['a'])
  assert.equal(ctx.total, 1)
})

test('本局自己（playedAt 对得上，总分差一点也算：详情页重新模拟的总分可能与存档略有出入）不在列表里：落库先到后到结果相同', () => {
  const others = [rec('a', 500, 1), rec('b', 300, 2)]
  const withSelf = buildScoreContext([...others, rec('me', 900, 10)], target, { totalScore: 900, playedAt: 10, hasFailed: false })
  const withoutSelf = buildScoreContext(others, target, { totalScore: 900, playedAt: 10, hasFailed: false })
  assert.deepEqual(withSelf, withoutSelf)
  assert.deepEqual(withSelf.rows.map((r) => r.id), ['a', 'b'])
  const resimulated = buildScoreContext([...others, rec('me', 899, 10)], target, { totalScore: 900, playedAt: 10, hasFailed: false })
  assert.deepEqual(resimulated.rows.map((r) => r.id), ['a', 'b'])
})

test('按总分从高到低；同分老的在前；最多列 limit 条，total 是全部其余成绩数；差值 = 那条 − 本局', () => {
  const all = [rec('a', 500, 5), rec('b', 800, 4), rec('c', 500, 2), rec('d', 100, 1)]
  const ctx = buildScoreContext(all, target, { totalScore: 600, playedAt: 9, hasFailed: false }, 3)
  assert.deepEqual(ctx.rows.map((r) => r.id), ['b', 'c', 'a'])
  assert.deepEqual(ctx.rows.map((r) => r.delta), [200, -100, -100])
  assert.equal(ctx.total, 4)
})

test('个人最佳：比其余成绩都高才是（官方 isScorePersonalBest：最高分、同分取最早）', () => {
  const all = [rec('a', 500, 1), rec('b', 800, 2)]
  assert.equal(buildScoreContext(all, target, { totalScore: 900, playedAt: 10, hasFailed: false }).personalBest, true)
  assert.equal(buildScoreContext(all, target, { totalScore: 700, playedAt: 10, hasFailed: false }).personalBest, false)
  // 同分：老的那条是最佳，本局（更晚）不是；本局若比同分的更早则是。
  assert.equal(buildScoreContext(all, target, { totalScore: 800, playedAt: 10, hasFailed: false }).personalBest, false)
  assert.equal(buildScoreContext(all, target, { totalScore: 800, playedAt: 1, hasFailed: false }).personalBest, true)
})

test('第一次打这张谱面也是个人最佳（官方只有一条成绩时同样亮）', () => {
  assert.equal(buildScoreContext([], target, { totalScore: 10, playedAt: 10, hasFailed: false }).personalBest, true)
})

test('没有落库的局（autoplay：没有 playedAt）与失败的局不亮个人最佳', () => {
  const all = [rec('a', 500, 1)]
  assert.equal(buildScoreContext(all, target, { totalScore: 900, hasFailed: false }).personalBest, false)
  assert.equal(buildScoreContext(all, target, { totalScore: 900, playedAt: 10, hasFailed: true }).personalBest, false)
})

test('历史成绩的评级按它自己的 mods 做银色升级（HD 的 S 显示 SH）', () => {
  const ctx = buildScoreContext([rec('a', 500, 1, { rank: ScoreRank.S, mods: ['HD'] }), rec('b', 400, 2, { rank: ScoreRank.S })], target, { totalScore: 900, playedAt: 10, hasFailed: false })
  assert.deepEqual(ctx.rows.map((r) => r.rank), [ScoreRank.SH, ScoreRank.S])
  assert.deepEqual(ctx.rows.map((r) => r.cssVar), ['--rank-sh', '--rank-s'])
  assert.deepEqual(ctx.rows.map((r) => r.letter), ['S', 'S'])
})

test('放得下几条：先扣阶梯与标题，一条一条数；放不下一条就一条都不放；总数多时给「另有 N 条」留一行', () => {
  const head = LADDER_HEIGHT + HISTORY_HEAD_HEIGHT
  assert.equal(historyRowsFit(head - 1, 5), 0, '连一条都放不下')
  assert.equal(historyRowsFit(head + HISTORY_ROW_PITCH - 4, 1), 1, '刚好一条（最后一条没有条距）')
  assert.equal(historyRowsFit(10_000, 5), 3, '不超过 limit')
  assert.equal(historyRowsFit(10_000, 2), 2, '不超过总数')
  // 刚好放三条、但还有更多要写「另有」：少放一条，把那一行留出来。
  const exactlyThree = head + 3 * HISTORY_ROW_PITCH - 4
  assert.equal(historyRowsFit(exactlyThree, 3), 3, '总数就是三条，不用写「另有」')
  assert.equal(historyRowsFit(exactlyThree, 4), 2, '总数更多：留一行给「另有」')
  assert.equal(historyRowsFit(exactlyThree + HISTORY_MORE_HEIGHT, 4), 3)
})

// ---- #17 PR-B：右上角的本地成绩卡 ----

const cardsOf = (cards: ReturnType<typeof carouselCards>): string[] => cards.map((c) => (c.kind === 'current' ? `me#${c.position}` : `${c.row.id}#${c.position}`))

test('名次：本局在其余 + 本局里排第几（同分老的在前）；失败、没落库的局不排名', () => {
  const all = [rec('a', 500, 1), rec('b', 800, 2), rec('c', 300, 3)]
  assert.equal(buildScoreContext(all, target, { totalScore: 900, playedAt: 10, hasFailed: false }).standing, 1)
  assert.equal(buildScoreContext(all, target, { totalScore: 600, playedAt: 10, hasFailed: false }).standing, 2)
  assert.equal(buildScoreContext(all, target, { totalScore: 500, playedAt: 10, hasFailed: false }).standing, 3, '同分的 a 更早，排在前面')
  assert.equal(buildScoreContext(all, target, { totalScore: 100, playedAt: 10, hasFailed: false }).standing, 4)
  assert.equal(buildScoreContext(all, target, { totalScore: 900, playedAt: 10, hasFailed: true }).standing, null)
  assert.equal(buildScoreContext(all, target, { totalScore: 900, hasFailed: false }).standing, null)
  assert.equal(buildScoreContext([], target, { totalScore: 1, playedAt: 10, hasFailed: false }).standing, 1)
})

test('成绩卡：本局进前三就插在名次上，没进就放前两名 + 本局；第一次打只有本局一张', () => {
  const all = [rec('a', 500, 1), rec('b', 800, 2), rec('c', 300, 3), rec('d', 200, 4)]
  const at = (score: number, hasFailed = false): string[] => cardsOf(carouselCards(buildScoreContext(all, target, { totalScore: score, playedAt: 10, hasFailed })))
  assert.deepEqual(at(900), ['me#1', 'b#2', 'a#3'])
  assert.deepEqual(at(600), ['b#1', 'me#2', 'a#3'])
  assert.deepEqual(at(400), ['b#1', 'a#2', 'me#3'])
  assert.deepEqual(at(250), ['b#1', 'a#2', 'me#4'])
  assert.deepEqual(at(900, true), ['b#1', 'a#2', 'me#null'], '失败的局不排名，垫在最后')
  assert.deepEqual(cardsOf(carouselCards(buildScoreContext([], target, { totalScore: 1, playedAt: 10, hasFailed: false }))), ['me#1'])
  assert.deepEqual(cardsOf(carouselCards(buildScoreContext([rec('a', 500, 1)], target, { totalScore: 900, playedAt: 10, hasFailed: false }))), ['me#1', 'a#2'])
})

test('成绩卡上的一条带着它的最大连击与 mods', () => {
  const ctx = buildScoreContext([rec('a', 500, 1, { highestCombo: 321, mods: ['HD', 'DT'] })], target, { totalScore: 900, playedAt: 10, hasFailed: false })
  assert.equal(ctx.rows[0]!.highestCombo, 321)
  assert.deepEqual(ctx.rows[0]!.mods, ['HD', 'DT'])
})

test('#160: an arcade run lists only the arcade records of the same difficulty and the same arcade mode', () => {
  const all = [rec('t1', 500, 1, { arcade: 'trace' }), rec('t2', 400, 2, { arcade: 'trace', beatmapMd5: 'other' }), rec('d1', 300, 3, { arcade: 'dash' }), rec('o1', 200, 4)]
  const ctx = buildScoreContext(all, { beatmapMd5: target.beatmapMd5, mode: 'trace' }, { totalScore: 900, playedAt: 10, hasFailed: false })
  assert.deepEqual(ctx.rows.map((r) => r.id), ['t1'])
})
