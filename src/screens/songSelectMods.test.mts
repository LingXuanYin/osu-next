import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyDifficultyMods, type DifficultyStats, modeShowsOverallDifficulty } from './songSelectMods.ts'
import { songSelectDisplayAttributes } from './songSelectDetails.ts'
import { applyModsToDifficulty } from '../mods/applyModsToBeatmap.ts'
import type { RulesetId } from '../beatmap/types.ts'

function approx(actual: number, expected: number, epsilon = 0.01, message?: string): void {
  assert.ok(Math.abs(actual - expected) < epsilon, message ?? `expected ${actual} to be within ${epsilon} of ${expected}`)
}

const BASE: DifficultyStats = { cs: 4, ar: 9, od: 8, hp: 5 }

test('无 mod：原样返回，不受调用影响（引用可以不同，但数值必须一致）', () => {
  const result = applyDifficultyMods('osu', BASE, [])
  assert.deepEqual(result, BASE)
})

test('osu HR：CS*1.3、AR*1.4、OD*1.4、HP*1.4，clockRate=1 时 AR/OD 换算是恒等函数（用不会封顶的值验证倍率本身）', () => {
  const low: DifficultyStats = { cs: 4, ar: 5, od: 5, hp: 5 }
  const result = applyDifficultyMods('osu', low, ['HR'])
  approx(result.cs, 4 * 1.3)
  approx(result.ar, 5 * 1.4)
  approx(result.od, 5 * 1.4)
  approx(result.hp, 5 * 1.4)
})

test('osu HR：超过 10 的分量封顶在 10（CS/AR/OD/HP 四项）', () => {
  const result = applyDifficultyMods('osu', { cs: 8, ar: 9, od: 9, hp: 9 }, ['HR'])
  assert.equal(result.cs, 10)
  assert.equal(result.ar, 10)
  assert.equal(result.od, 10)
  assert.equal(result.hp, 10)
})

test('osu EZ：CS/AR/OD/HP 各自减半，不封顶（EZ 只会让数值更小）', () => {
  const result = applyDifficultyMods('osu', BASE, ['EZ'])
  approx(result.cs, 2)
  approx(result.ar, 4.5)
  approx(result.od, 4)
  approx(result.hp, 2.5)
})

test('osu DT：AR9 换算出约 10.33（社区常见值），HP/CS 不受变速影响', () => {
  const result = applyDifficultyMods('osu', BASE, ['DT'])
  approx(result.ar, 10.33, 0.02)
  assert.equal(result.cs, BASE.cs)
  assert.equal(result.hp, BASE.hp)
})

test('22i：osu DT 速率 1.2 时 AR9 换算为 9.67（preempt 600 ms ÷ 1.2 = 500 ms → AR = 5 + (1200 − 500) / 150）', () => {
  const result = applyDifficultyMods('osu', BASE, ['DT'], { DT: { speed_change: 1.2, adjust_pitch: false } })
  approx(result.ar, 5 + 700 / 150, 0.001)
})

test('osu HT：AR 变小（判定时间变长，等效 AR 下降）', () => {
  const result = applyDifficultyMods('osu', BASE, ['HT'])
  assert.ok(result.ar < BASE.ar)
})

test('osu HR+DT 叠加：先做 HR 标量、再做变速换算（顺序验证——直接对 HR 后的 AR 做变速换算）', () => {
  const hrOnly = applyDifficultyMods('osu', BASE, ['HR'])
  const hrAndDt = applyDifficultyMods('osu', BASE, ['HR', 'DT'])
  const dtOnHrResult = applyDifficultyMods('osu', { ...BASE, ar: hrOnly.ar }, ['DT'])
  approx(hrAndDt.ar, dtOnHrResult.ar, 0.001)
})

test('taiko：HR/EZ 不动 CS/AR（taiko 官方不展示这两项，标量步跳过它们），OD 仍受影响', () => {
  const low: DifficultyStats = { ...BASE, od: 5 }
  const hr = applyDifficultyMods('taiko', low, ['HR'])
  assert.equal(hr.cs, low.cs)
  assert.equal(hr.ar, low.ar)
  approx(hr.od, 5 * 1.4)
})

test('catch：CS/AR 与 osu 同公式，但 **OD 不做变速换算**——catch 根本没有命中窗口', () => {
  // 官方 `CatchHitObject.CreateHitWindows() => HitWindows.Empty`：catch 是纯位置判定。
  // `CatchRuleset.GetAdjustedDisplayDifficulty` 只对 AR 做变速换算、从不碰 OD，
  // `GetBeatmapAttributesForDisplay` 产出的属性也只有 CS / AR / HP，**没有 OD**。
  // ⚠️ 这条断言此前写成「OD 与 osu 相同」，等于把一个官方不存在的数字锁成了"预期行为"。
  const osuResult = applyDifficultyMods('osu', BASE, ['HR', 'DT'])
  const catchResult = applyDifficultyMods('catch', BASE, ['HR', 'DT'])
  approx(catchResult.ar, osuResult.ar, 0.001)
  approx(catchResult.cs, osuResult.cs, 0.001)

  // DT 不改变 catch 的 OD（HR 的标量缩放仍然生效，那是谱面属性不是判定窗）
  const catchHrOnly = applyDifficultyMods('catch', BASE, ['HR'])
  approx(catchResult.od, catchHrOnly.od, 1e-9, 'catch 的 OD 不该被时钟速率改动')
})

test('catch 不展示 OD——官方 GetBeatmapAttributesForDisplay 里没有这一项', () => {
  assert.equal(modeShowsOverallDifficulty('catch'), false)
  assert.equal(modeShowsOverallDifficulty('osu'), true)
  assert.equal(modeShowsOverallDifficulty('taiko'), true)
  assert.equal(modeShowsOverallDifficulty('mania'), true)
})

test('mania：HR 让有效 OD 变大（命中窗口按 1.4 除，更严格），EZ 让有效 OD 变小', () => {
  const nomod = applyDifficultyMods('mania', BASE, [])
  const hr = applyDifficultyMods('mania', BASE, ['HR'])
  const ez = applyDifficultyMods('mania', BASE, ['EZ'])
  assert.ok(hr.od > nomod.od, `HR 后 OD (${hr.od}) 应该大于无 mod (${nomod.od})`)
  assert.ok(ez.od < nomod.od, `EZ 后 OD (${ez.od}) 应该小于无 mod (${nomod.od})`)
})

test('mania：不随变速 mod 缩放判定窗（官方 ManiaHitWindows.SpeedMultiplier 固定），DT 不改变 OD', () => {
  const nomod = applyDifficultyMods('mania', BASE, [])
  const dt = applyDifficultyMods('mania', BASE, ['DT'])
  assert.equal(dt.od, nomod.od)
})

test('mania：HR 不改 CS；EZ 走官方基类 ModEasy 把 CS（连同 AR）减半——但显示层读的是**原谱** CS', () => {
  // 43i（D119）：此前这条写的是「CS 永远不被 HR/EZ 改动」，那是本模块独立移植 HR/EZ 时的口径。
  // 改成调用 `applyModsToDifficulty` 后（官方 `ModEasy.cs:23-27` 对四个 ruleset 都改 CS/AR，D118），
  // 返回的 `cs` 在 EZ 下确实减半——**但这项不是玩家看到的键数**：`songSelectDisplayAttributes`
  // 的 KC 取自 `totalColumnsFromCircleSize(raw.cs)`（官方 `ManiaBeatmapConverter.GetColumnCount`
  // 也取原谱），所以显示值不变。下面连同显示层一起钉住。
  const hr = applyDifficultyMods('mania', BASE, ['HR'])
  const ez = applyDifficultyMods('mania', BASE, ['EZ'])
  assert.equal(hr.cs, BASE.cs)
  assert.equal(ez.cs, BASE.cs * 0.5, '官方基类 ModEasy 对 mania 的 CS 也减半')
  assert.equal(songSelectDisplayAttributes('mania', BASE, ez, ['EZ']).find((field) => field.label === 'KC')?.value, 4)
})

test('HR 与 EZ 同时出现（不应发生，但不能崩）：HR 优先', () => {
  const both = applyDifficultyMods('osu', BASE, ['HR', 'EZ'])
  const hrOnly = applyDifficultyMods('osu', BASE, ['HR'])
  assert.deepEqual(both, hrOnly)
})

// ── 43i（DEBTS D119）：单一出处 ──────────────────────────────────────────────────────────
// 22d 关票后 `applyModsToDifficulty` 与官方逐项一致，所以"选歌页自己另移植一份 HR/EZ 公式"在**取整成两位
// 小数的显示值**上已经看不出差别（e2e 的 `0.##` 读数会把它们都吃掉）。这条用**逐位相等**把"显示值就是
// 单一出处算出来的"钉住：官方 `float` 字段在 `applyModsToDifficulty` 里走 `Math.fround`，一份纯 double 的
// 独立移植（比如 `Math.min(cs * 1.3, 10)` = 5.2）与它在最后几位上必然不同（`fround(4) * 1.3` 再
// `fround` = 5.199999809…）。CS / HP 在四个 ruleset 的显示层都不再被换算，所以必须逐位相同；
// taiko / mania 的 AR 同理（显示层不碰它）；其余过了一次"线性映射→反解"的值只允许 1e-9 的往返误差。

test('D119：HR / EZ 下显示值逐位等于 applyModsToDifficulty（CS / HP 全部 ruleset；taiko、mania 的 AR），其余在 1e-9 内', () => {
  const grid = [
    { cs: 3.7, ar: 8.3, od: 6.9, hp: 4.1 },
    { cs: 4, ar: 7.77, od: 7, hp: 5 },
    { cs: 5.3, ar: 9.4, od: 8.2, hp: 3.3 },
    { cs: 2.2, ar: 3.1, od: 2.6, hp: 1.9 },
  ]
  let compared = 0
  for (const mode of ['osu', 'catch', 'taiko', 'mania'] as const satisfies readonly RulesetId[]) {
    for (const mods of [['HR'], ['EZ']] as const) {
      for (const stats of grid) {
        const shared = applyModsToDifficulty(mode, { circleSize: stats.cs, approachRate: stats.ar, overallDifficulty: stats.od, hpDrainRate: stats.hp, sliderMultiplier: 0, sliderTickRate: 0 }, mods)
        const shown = applyDifficultyMods(mode, stats, mods)
        const where = `${mode} ${mods.join('+')} ${JSON.stringify(stats)}`
        assert.equal(shown.cs, shared.circleSize, `CS 必须逐位相等：${where}`)
        assert.equal(shown.hp, shared.hpDrainRate, `HP 必须逐位相等：${where}`)
        if (mode === 'taiko' || mode === 'mania') assert.equal(shown.ar, shared.approachRate, `AR 必须逐位相等：${where}`)
        else approx(shown.ar, shared.approachRate, 1e-9)
        if (mode === 'osu' || mode === 'taiko') approx(shown.od, shared.overallDifficulty, 1e-9)
        compared += 1
      }
    }
  }
  assert.equal(compared, 4 * 2 * grid.length, '四个 ruleset × HR/EZ × 网格都比过了')
})
