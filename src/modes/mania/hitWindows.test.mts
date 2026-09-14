import { test } from 'node:test'
import assert from 'node:assert/strict'
import { odToManiaHitWindows, resultForMania, canBeHitMania } from './hitWindows.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { maniaHitWindowDifficultyMultiplierForMods } from '../../mods/applyModsToBeatmap.ts'
import { applyDifficultyMods } from '../../screens/songSelectMods.ts'

test('odToManiaHitWindows OD=5（DifficultyRange 中点）核对官方六档 mid 常量', () => {
  const w = odToManiaHitWindows(5)
  assert.equal(w.perfect, 19.5) // floor(19.4)+0.5
  assert.equal(w.great, 49.5) // floor(49)+0.5
  assert.equal(w.good, 82.5)
  assert.equal(w.ok, 112.5)
  assert.equal(w.meh, 136.5)
  assert.equal(w.miss, 173.5)
})

test('odToManiaHitWindows OD=0/10 核对 DifficultyRange 两端常量', () => {
  const w0 = odToManiaHitWindows(0)
  assert.equal(w0.perfect, 22.5) // floor(22.4)+0.5
  assert.equal(w0.miss, 188.5)

  const w10 = odToManiaHitWindows(10)
  assert.equal(w10.perfect, 13.5) // floor(13.9)+0.5
  assert.equal(w10.miss, 158.5)
})

test('resultForMania 六档由紧到松，且比 osu! 的四档多两档', () => {
  const w = odToManiaHitWindows(5)
  assert.equal(resultForMania(0, w), HitResult.Perfect)
  assert.equal(resultForMania(w.perfect + 1, w), HitResult.Great)
  assert.equal(resultForMania(w.great + 1, w), HitResult.Good)
  assert.equal(resultForMania(w.good + 1, w), HitResult.Ok)
  assert.equal(resultForMania(w.ok + 1, w), HitResult.Meh)
  assert.equal(resultForMania(w.meh + 1, w), HitResult.Miss)
  assert.equal(resultForMania(w.miss + 1, w), HitResult.None)
  // 对称：负偏移（提前按下）走同一套窗口。
  assert.equal(resultForMania(-(w.perfect - 1), w), HitResult.Perfect)
})

// 22b 号票验收条件 2：HR/EZ 按官方 `ManiaModHardRock/ManiaModEasy.HIT_WINDOW_DIFFICULTY_MULTIPLIER`
// 乘判定窗（`ManiaHitWindows.cs:58` `totalMultiplier = speedMultiplier / difficultyMultiplier`），
// 数值取绝对值——OD=5 时 nomod 六档窗口都已知（上面第一条用例），乘 1/1.4（HR）与 1.4（EZ）后
// 逐档核对绝对毫秒边界。
test('mania HR：判定窗按官方 1/1.4 收紧（HIT_WINDOW_DIFFICULTY_MULTIPLIER=1.4）', () => {
  const multiplier = maniaHitWindowDifficultyMultiplierForMods(['HR'])
  assert.equal(multiplier, 1.4)
  const w = odToManiaHitWindows(5, multiplier)
  // nomod OD=5：perfect=19.5 great=49.5 good=82.5 ok=112.5 meh=136.5 miss=173.5（floor(x)+0.5,
  // totalMultiplier=1/1.4 时 floor(x*(1/1.4))+0.5，逐档手算取整）。
  assert.equal(w.perfect, Math.floor(19.4 * (1 / 1.4)) + 0.5)
  assert.equal(w.great, Math.floor(49 * (1 / 1.4)) + 0.5)
  assert.equal(w.good, Math.floor(82 * (1 / 1.4)) + 0.5)
  assert.equal(w.ok, Math.floor(112 * (1 / 1.4)) + 0.5)
  assert.equal(w.meh, Math.floor(136 * (1 / 1.4)) + 0.5)
  assert.equal(w.miss, Math.floor(173 * (1 / 1.4)) + 0.5)
  // 绝对值核对（防止上面手算公式本身抄错）：19.4/1.4≈13.857 49/1.4=35.0 82/1.4≈58.571
  // 112/1.4=80.0 136/1.4≈97.143 173/1.4≈123.571，各自 floor 后 +0.5。
  assert.equal(w.perfect, 13.5)
  assert.equal(w.great, 35.5)
  assert.equal(w.good, 58.5)
  assert.equal(w.ok, 80.5)
  assert.equal(w.meh, 97.5)
  assert.equal(w.miss, 123.5)
})

test('mania EZ：判定窗按官方 1.4 放宽（HIT_WINDOW_DIFFICULTY_MULTIPLIER=1/1.4）', () => {
  const multiplier = maniaHitWindowDifficultyMultiplierForMods(['EZ'])
  assert.equal(multiplier, 1 / 1.4)
  const w = odToManiaHitWindows(5, multiplier)
  assert.equal(w.perfect, Math.floor(19.4 * 1.4) + 0.5)
  assert.equal(w.great, Math.floor(49 * 1.4) + 0.5)
  assert.equal(w.good, Math.floor(82 * 1.4) + 0.5)
  assert.equal(w.ok, Math.floor(112 * 1.4) + 0.5)
  assert.equal(w.meh, Math.floor(136 * 1.4) + 0.5)
  assert.equal(w.miss, Math.floor(173 * 1.4) + 0.5)
  assert.equal(w.perfect, 27.5)
  assert.equal(w.great, 68.5)
  assert.equal(w.good, 114.5)
  assert.equal(w.ok, 156.5)
  assert.equal(w.meh, 190.5)
  assert.equal(w.miss, 242.5)
})

test('nomod（不传 difficultyMultiplier）行为不变——向后兼容默认参数', () => {
  assert.deepEqual(odToManiaHitWindows(5), odToManiaHitWindows(5, 1))
})

test('mania HR/EZ 的判定窗缩放与选歌页显示的 OD 同源：两条路径都用官方 1.4/(1/1.4) 缩放 perfect 窗口时长', () => {
  // 选歌页（`songSelectMods.applyDifficultyMods`）不直接暴露判定窗，而是把"缩放后的窗口时长"
  // 反解回一个"等效 OD"用于显示（`applyManiaOd`）——两条路径的共同不变量是：拿这个等效 OD 重新
  // 算一次 nomod 判定窗（difficultyMultiplier=1），应该与"用原始 OD + 真实 difficultyMultiplier"
  // 算出的判定窗一致（同一个 perfect 窗口时长，只是换了一种参数化）。
  for (const mods of [['HR'], ['EZ']] as const) {
    const rawOd = 5
    const displayedOd = applyDifficultyMods('mania', { cs: 4, ar: 5, od: rawOd, hp: 5 }, mods).od
    const viaDisplayedOd = odToManiaHitWindows(displayedOd, 1)
    const viaRealMultiplier = odToManiaHitWindows(rawOd, maniaHitWindowDifficultyMultiplierForMods(mods))
    assert.equal(
      viaDisplayedOd.perfect,
      viaRealMultiplier.perfect,
      `mods=${mods.join('+')}：选歌页显示 OD=${displayedOd} 算出的 perfect 窗口应与判定核心真实使用的一致`,
    )
  }
})

test('canBeHitMania 用 meh 窗口做自动判 Miss 的截止点，不是更松的 miss 窗口', () => {
  const w = odToManiaHitWindows(5)
  assert.equal(canBeHitMania(w.meh, w), true)
  assert.equal(canBeHitMania(w.meh + 0.001, w), false)
  // meh 与 miss 窗口不相等（否则这条断言测不出"用错窗口"这类回归）。
  assert.notEqual(w.meh, w.miss)
})
