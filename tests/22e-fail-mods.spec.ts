// 22e-3：失败条件类 mod（NF / SD / PF）与 EZ 额外命的端到端，从真实入口进：首页 → 选歌 → 面板点芯片 → 游玩。
//
// 契约（票面「验收条件」「勘误」「第一段审查」裁定 2、「22e-2a 审查」裁定 5、「22e-2b 审查」裁定 1、2、4）：
//   - SD：`ModSuddenDeath.cs:26-28`，单次 miss 即失败；默认 Restart 关（`ModFailCondition.cs:16-17`），失败演出照常。
//
// 读数全是真实状态：`__owGameplayRuleset().getScoreState()`、`__owLiveFailProbe()`、`data-play-state`、`__owReplayFailState()`、面板芯片的 `.active`、底栏摘要。
// 夹具与读数在 `tests/helpers/failMods22e.ts`。判定窗（官方）：osu! OD 0 ⇒ GREAT 80 / OK 140 / MEH 200 ms；mania OD 0 ⇒ PERFECT 22.4 / GREAT 64 / GOOD 97 ms。
//
// 每条用例末尾的「拔线」注释写明：去掉哪一处接线，哪条断言会红。这是按代码推出的预期，没有另建变异副本实跑
// （CLAUDE.md「计划与流程」：拔线即红由 /tdd 的先红后绿满足）；本 spec 写在 22e-2a、2b 的实现之后，第一次整份跑就是全绿，没有观察到先红。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { HitResult } from '../src/scoring/hitResult.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { beginPlay, clickAt, installRunSampler, liveFailProbe, osuMap, playState, readRuleset, readRunSamples, stopRunSampler } from './helpers/failMods22e'

/** 第一个与第二个圆之间的点击偏差上限：Great 窗 80 ms 内留足余量；OK 窗 [80, 140] 里取 110，上下各留 30，所以 15 ms 的落点误差不会改判。 */
const ON_TIME_MS = 15

/** E2、E4 共用：HP 5、OD 0，五个圆间隔 1 s。第一个点 Great（不触发任何失败条件），第二个按用例决定。 */
const HIT_CIRCLES = [
  { x: 100, y: 100, timeMs: 2000 },
  { x: 400, y: 300, timeMs: 3000 },
  { x: 250, y: 200, timeMs: 4000 },
  { x: 100, y: 300, timeMs: 5000 },
  { x: 400, y: 100, timeMs: 6000 },
] as const

const hitMap = (setId: number, title: string) => osuMap({ setId, title, hp: 5, od: 0, circles: HIT_CIRCLES, audioMs: 9000 })

test.describe('22e-3 失败条件类 mod（端到端）', () => {
  test.setTimeout(120_000)

  test('E2 SD（Restart 关）：打出一个 miss 立即失败，失败音效与失败演出照常', { tag: '@gpu' }, async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = hitMap(-22502, '22e E2 SD')
    await beginPlay(page, m.osz, m.name, ['sd'], false)
    await installRunSampler(page)

    // 第一个圆点 Great：SD 只看 miss，不因别的判定失败。
    await clickAt(page, HIT_CIRCLES[0], HIT_CIRCLES[0].timeMs, ON_TIME_MS)
    await expect.poll(() => readRuleset(page).then((r) => r.judgedCount)).toBe(1)
    const afterHit = await readRuleset(page)
    expect(afterHit.hits.map((h) => h.result), '第一个圆应是 Great').toEqual([HitResult.Great])
    expect(afterHit.hasFailed).toBe(false)
    expect(await playState(page)).toBe('playing')

    // 第二个圆不点：它自动 miss，SD 立即失败，进失败演出。
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 30_000 })
    const probe = await liveFailProbe(page)
    const r = await readRuleset(page)
    test.info().annotations.push({ type: '22e-e2-fail', description: `health=${r.health} judged=${r.judgedCount} failTimeMs=${r.failTimeMs} soundStarts=${probe.soundStarts}` })
    expect(r.hasFailed).toBe(true)
    expect(r.hits.map((h) => h.result), 'Great 之后只有这一个 miss').toEqual([HitResult.Great, HitResult.Miss])
    expect(r.health, '血量没归零：失败的原因是 miss，不是血量').toBeGreaterThan(0)
    // SD 默认 Restart 关：失败演出照常——失败音效起播 1 次、演出开始时刻有值。
    expect(probe.soundStarts).toBe(1)
    expect(probe.sequenceStartedAtMs).not.toBeNull()
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
    await stopRunSampler(page)
    const log = await readRunSamples(page)
    expect(Math.max(...log.map((s) => s.run ?? 0)), '没有重开').toBe(1)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`attachFailMods` 不为 SD 挂 `suddenDeathCondition` ⇒ 第二个圆 miss 后不失败、状态不进 failing，`toHaveAttribute('failing')` 超时，这里红。
  })
})
