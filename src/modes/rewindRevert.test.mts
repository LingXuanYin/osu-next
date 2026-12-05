// #121：漫游实况局的 Backspace 回退 10 秒（失败演出中、失败层上也行）靠 `ruleset.seekTo(落点)` 把血量与失败闩锁退回去，不另设血量下限。
// 这里在四个模式上核对这条接缝：零输入的谱面逐帧打到失败，再像失败演出那样继续推进 2.5 秒，然后 `seekTo` 到失败之前：
//   · 失败闩锁撤销（`hasFailed` 为假、`failTimeMs` 为 null）；
//   · 血量就是那一刻真实的血量（与另起一个实例逐帧只打到落点逐位相同），没有人为的下限；
//   · `tagJudgement` 收下的判定数减去 `seekTo` 的返回值（撤销的条目数）= 只打到落点的实例收下的判定数（电台的手打段统计据此截掉撤销的判定）；
//   · 接着逐帧前进，同一次判定在同一个时刻重新失败。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { ModeRuleset } from './types.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { CatchRuleset } from './catch/CatchRuleset.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'

const COUNT = 80
const FIRST_MS = 1000
const SPACING_MS = 250
const STEP_MS = 1000 / 60
/** 失败演出的时长（`FAIL_ANIMATION_DURATION_MS`）：演出期间帧循环照常推进 ruleset。 */
const FAILING_MS = 2500

/** 全 Miss 的谱面（零输入）。catch 放左边缘（接盘停在中间接不到），mania 放第 0 列。HP 4：osu!、catch、mania 要好几下 Miss 才失败，血量有一段下降过程可比。 */
function beatmapFor(mode: 0 | 1 | 2 | 3) {
  const x = mode === 3 ? 64 : mode === 2 ? 0 : 256
  const lines: string[] = []
  for (let i = 0; i < COUNT; i++) lines.push(`${x},192,${FIRST_MS + i * SPACING_MS},1,0,0:0:0:0:`)
  return parseBeatmap(
    `osu file format v14

[General]
Mode: ${mode}

[Difficulty]
HPDrainRate:4
CircleSize:${mode === 3 ? 4 : 5}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${lines.join('\n')}
`,
    { onWarning: () => {} },
  )
}

const MODES: ReadonlyArray<{ name: string; mode: 0 | 1 | 2 | 3; create: () => ModeRuleset }> = [
  { name: 'osu!', mode: 0, create: () => new OsuRuleset() },
  { name: 'taiko', mode: 1, create: () => new TaikoRuleset() },
  { name: 'catch', mode: 2, create: () => new CatchRuleset() },
  { name: 'mania', mode: 3, create: () => new ManiaRuleset() },
]

interface Run {
  readonly rs: ModeRuleset
  readonly tagged: unknown[]
}

function load(create: () => ModeRuleset, mode: 0 | 1 | 2 | 3): Run {
  const rs = create()
  const tagged: unknown[] = []
  rs.loadBeatmap(beatmapFor(mode), { tagJudgement: (r) => tagged.push(r) })
  return { rs, tagged }
}

/** 第 k 个网格点（整数步序号乘步长，不做浮点累加）。 */
const grid = (k: number): number => k * STEP_MS

for (const { name, mode, create } of MODES) {
  test(`${name}：失败、演出中继续推进之后 seekTo 到失败之前：闩锁撤销，血量是那一刻的真实值，判定数对得上，再前进同一时刻重新失败`, () => {
    const live = load(create, mode)
    let k = 0
    while (!live.rs.getScoreState().hasFailed) {
      k++
      live.rs.advance(grid(k))
      assert.ok(grid(k) < FIRST_MS + COUNT * SPACING_MS + 3000, '零输入的谱面必须失败，否则下面什么都没测到')
    }
    const failTimeMs = live.rs.getScoreState().failTimeMs
    assert.notEqual(failTimeMs, null)
    // 失败演出的 2.5 秒里帧循环照常推进（判定继续、带着失败闩锁）。
    const failingFrames = Math.ceil(FAILING_MS / STEP_MS)
    for (let i = 1; i <= failingFrames; i++) live.rs.advance(grid(k + i))
    assert.equal(live.rs.getScoreState().hasFailed, true)

    // 落点：失败之前的某个网格点（taiko 只在最后一个物件判定时失败，其余在中途）。取失败时刻往前 3 秒，至少是第一个物件之后。
    const targetK = Math.max(Math.ceil((FIRST_MS + SPACING_MS) / STEP_MS), Math.floor(((failTimeMs ?? 0) - 3000) / STEP_MS))
    const target = grid(targetK)
    assert.ok(target < (failTimeMs ?? 0), `落点 ${target} 要早于失败时刻 ${failTimeMs}`)

    const reference = load(create, mode)
    for (let i = 1; i <= targetK; i++) reference.rs.advance(grid(i))
    const ref = reference.rs.getScoreState()

    const popped = live.rs.seekTo(target)
    const back = live.rs.getScoreState()
    assert.equal(back.hasFailed, false, '失败闩锁撤销')
    assert.equal(back.failTimeMs, null, '失败时刻撤销')
    assert.equal(back.health, ref.health, `血量是落点那一刻的真实值（${back.health} vs 参照 ${ref.health}）`)
    // taiko 的血量从 0 累积（`AccumulatingHealthProcessor`），零输入一直是 0，最后一个物件时才查失败；其余三个模式是掉血，落点在失败之前血量不为零。
    if (mode !== 1) assert.ok(back.health > 0, '落点在失败之前，血量不为零')
    assert.equal(back.judgedCount, ref.judgedCount)
    assert.equal(live.tagged.length - popped, reference.tagged.length, '收下的判定减去撤销的条目 = 只打到落点收下的判定')

    // 再逐帧前进：同一次判定、同一个时刻重新失败。
    let j = targetK
    while (!live.rs.getScoreState().hasFailed) {
      j++
      live.rs.advance(grid(j))
      assert.ok(j <= k + 1, '倒回之后应当在原来的那一帧重新失败')
    }
    assert.equal(live.rs.getScoreState().failTimeMs, failTimeMs)
  })
}
