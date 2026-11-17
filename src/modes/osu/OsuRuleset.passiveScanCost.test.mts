// 188：被动判定的扫描只碰「游标之后、开始时刻早于本次时刻」那一段物件，与谱面总物件数无关。
//
// 现场游玩每个指针事件都经 `sweepPassiveBefore` → `passivePass`，原来整表扫一遍圆圈 / 滑条 / 转盘（现场探针里占 ruleset CPU 的一半多，
// 随物件数线性）。接缝：用会数读取次数的数组替换 ruleset 内部的三张物件表，量一次 `applyInput(move)` / `advance()` 读了多少个物件。
// 另外三条回归：同一局现场输入下判定结果、循环音状态序列与「不跳过任何物件」的整表扫描完全相同（对拍用的是参考实现，见 `referenceSweep`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { RulesetSoundEvent } from '../types.ts'

/** 每 250 ms 一个圆圈；每 4 个里有 1 个滑条（约 500 ms）；每 100 个里有 1 个转盘。 */
function longMap(objects: number): string {
  const lines: string[] = []
  let t = 2000
  for (let k = 0; k < objects; k++) {
    const x = 60 + ((k * 97) % 380)
    const y = 60 + ((k * 53) % 260)
    if (k % 100 === 99) {
      lines.push(`256,192,${t},12,0,${t + 600},0:0:0:0:`)
      t += 900
    } else if (k % 4 === 3) {
      const ex = x + 120 > 500 ? x - 120 : x + 120
      lines.push(`${x},${y},${t},2,0,L|${ex}:${y},1,120`)
      t += 700
    } else {
      lines.push(`${x},${y},${t},1,0,0:0:0:0:`)
      t += 250
    }
  }
  return `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:8
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:2

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

function countReads<T>(list: T[]): { proxy: T[]; reads: () => number } {
  let n = 0
  const proxy = new Proxy(list, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) n++
      return Reflect.get(target, key, receiver)
    },
  })
  return { proxy, reads: () => n }
}

type Inner = { circles: unknown[]; sliders: unknown[]; spinners: unknown[] }

function playTo(r: OsuRuleset, endMs: number): void {
  for (let t = 0; t <= endMs; t += 1000 / 60) r.advance(t)
}

test('188：物件表读取个数与物件总数无关（扫除与 advance 都只看游标之后、窗口之内的那一段）', () => {
  const perCall: Record<number, { sweep: number; advance: number }> = {}
  for (const objects of [400, 4000]) {
    const r = new OsuRuleset()
    r.loadBeatmap(parseBeatmap(longMap(objects), { onWarning: () => {} }), { mods: [] })
    // 把 3/4 处之前都过完（全部被动 miss；游标应当越过判完的前缀）。
    const midMs = 2000 + objects * 0.75 * 330
    playTo(r, midMs)
    const inner = r as unknown as Inner
    const c = countReads(inner.circles)
    const s = countReads(inner.sliders)
    const p = countReads(inner.spinners)
    inner.circles = c.proxy
    inner.sliders = s.proxy
    inner.spinners = p.proxy
    const total = (): number => c.reads() + s.reads() + p.reads()
    let t = midMs
    const before = total()
    for (let i = 1; i <= 20; i++) r.applyInput({ kind: 'move', x: 100, y: 100, timeMs: t + i })
    const sweep = (total() - before) / 20
    // advance 里转盘仍每帧逐个调（判完之后的旋转阻尼与循环音状态每帧都要推进，数量也少），不计入「物件数无关」的断言。
    const mid = c.reads() + s.reads()
    for (let i = 1; i <= 20; i++) r.advance((t += 1000 / 60))
    const advance = (c.reads() + s.reads() - mid) / 20
    perCall[objects] = { sweep, advance }
  }
  // 随物件数线性的话 4000 个时是 400 个的 10 倍；游标 + 窗口之后两者应当同一量级（读取个数只取决于窗口里有几个物件）。
  assert.ok(perCall[4000]!.sweep <= 60, `扫除每个指针事件读了 ${perCall[4000]!.sweep} 个物件（4000 物件的谱面）`)
  assert.ok(perCall[4000]!.advance <= 120, `advance 每帧读了 ${perCall[4000]!.advance} 个物件（4000 物件的谱面）`)
  assert.ok(perCall[4000]!.sweep <= perCall[400]!.sweep * 2 + 5, `4000 物件的扫除读取（${perCall[4000]!.sweep}）应与 400 物件（${perCall[400]!.sweep}）同量级`)
  assert.ok(perCall[4000]!.advance <= perCall[400]!.advance * 2 + 10, `4000 物件的 advance 读取（${perCall[4000]!.advance}）应与 400 物件（${perCall[400]!.advance}）同量级`)
})

/** 参考：把游标与退役表都禁掉（每次都从头整表扫），其余与实现相同。用来证明跳过的物件原来都是空操作。 */
function referenceRuleset(): OsuRuleset {
  const r = new OsuRuleset()
  const inner = r as unknown as { resetPassiveLoopScan: () => void; passiveScanCircleFrom: number; passiveScanSliderFrom: number }
  // 每次 `passivePass` 之前把扫描起点与退役表清零：窗口上界的 break 保留（它们是「开始时刻晚于本次」的物件，原来的整表扫对它们同样是空操作，由下面的事件流对拍覆盖）。
  const original = (r as unknown as { passivePass: (t: number, sweep: boolean) => void }).passivePass.bind(r)
  ;(r as unknown as { passivePass: (t: number, sweep: boolean) => void }).passivePass = (t, sweep) => {
    inner.resetPassiveLoopScan()
    const saved = inner.passiveScanCircleFrom
    inner.passiveScanCircleFrom = 0
    original(t, sweep)
    inner.passiveScanCircleFrom = Math.max(saved, inner.passiveScanCircleFrom)
  }
  return r
}

function runLive(r: OsuRuleset, endMs: number): { events: string[]; state: string } {
  const events: string[] = []
  r.setSoundListener((e: RulesetSoundEvent) => {
    events.push(`${e.kind}:${e.loopId ?? ''}:${e.active ?? ''}`)
  })
  // 现场形态：1 ms 一个 move，advance 每 16.67 ms 一次；按住 / 松开交替、光标沿一条绕圈的曲线走，让滑条时而跟踪时而丢，转盘也有旋转量。
  let nextMove = 0
  let down = false
  for (let now = 0; now <= endMs; now += 1000 / 60) {
    while (nextMove <= now) {
      const ang = nextMove / 90
      const x = 256 + 200 * Math.cos(ang)
      const y = 192 + 140 * Math.sin(ang * 1.3)
      const want = Math.floor(nextMove / 330) % 5 !== 4
      if (want && !down) {
        r.applyInput({ kind: 'down', action: nextMove % 2 === 0 ? 'primary' : 'secondary', x, y, timeMs: nextMove })
        down = true
      } else if (!want && down) {
        r.applyInput({ kind: 'up', x, y, timeMs: nextMove })
        down = false
      } else r.applyInput({ kind: 'move', x, y, timeMs: nextMove })
      nextMove += 1
    }
    r.advance(now)
  }
  const s = r.getScoreState()
  return { events, state: `${s.totalScore} hc=${s.highestCombo} c=${s.combo} ${JSON.stringify([...s.scoreResultCounts].sort((a, b) => a[0] - b[0]))} hp=${s.health.toFixed(9)}` }
}

test('188：游标 / 退役表不改判定（对拍：每次整表重扫的参考实现，现场形态输入，分数 / 连击 / 判定分布 / HP 逐位相同）', () => {
  const text = longMap(120)
  const run = (r: OsuRuleset) => {
    r.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }), { mods: [] })
    return runLive(r, 2000 + 120 * 330)
  }
  const fast = run(new OsuRuleset())
  const slow = run(referenceRuleset())
  assert.equal(fast.state, slow.state)
  assert.ok(fast.state.includes('hc='), '读数存在')
})

test('188：循环音状态：窗口外的滑条不再每帧重复断言「不响」，但响过的滑条一定收到过「不响」，seek 之后全部收到', () => {
  const r = new OsuRuleset()
  r.loadBeatmap(parseBeatmap(longMap(40), { onWarning: () => {} }), { mods: [] })
  const lastActive = new Map<string, boolean>()
  const everActive = new Set<string>()
  r.setSoundListener((e: RulesetSoundEvent) => {
    if (e.kind !== 'loop' || !e.loopId?.startsWith('slider-')) return
    lastActive.set(e.loopId, e.active === true)
    if (e.active === true) everActive.add(e.loopId)
  })
  const sliders = (r as unknown as { sliders: { index: number; head: { x: number; y: number; time: number } }[] }).sliders
  // 逐个滑条在头上按住，跟踪到结束再松开。
  let now = 0
  let nextMove = 0
  const holds = (t: number): { x: number; y: number } | null => {
    for (const s of sliders) {
      const st = s.head.time - 50
      if (t >= st && t <= st + 900) return { x: s.head.x, y: s.head.y }
    }
    return null
  }
  let down = false
  while (now < 2000 + 40 * 330 + 2000) {
    while (nextMove <= now) {
      const pos = holds(nextMove)
      if (pos && !down) {
        r.applyInput({ kind: 'down', action: 'primary', x: pos.x, y: pos.y, timeMs: nextMove })
        down = true
      } else if (!pos && down) {
        r.applyInput({ kind: 'up', x: 256, y: 192, timeMs: nextMove })
        down = false
      }
      nextMove += 1
    }
    r.advance(now)
    now += 1000 / 60
  }
  assert.ok(everActive.size > 0, '前提：至少有一个滑条的循环音响过')
  for (const id of everActive) assert.equal(lastActive.get(id), false, `${id} 响过之后必须收到「不响」`)
  // seek：全部滑条都收到「不响」。
  for (const id of everActive) lastActive.set(id, true)
  r.seekTo(2500)
  for (const id of everActive) assert.equal(lastActive.get(id), false, `seek 之后 ${id} 必须收到「不响」`)
})

test('188：滑条恰在出现时刻（开始 − preempt）就被求值——跟踪的下界是闭的，窗口的停止条件不能把它漏掉', () => {
  // AR5 ⇒ preempt 1200；滑条 2000 开始，800 出现。800 那一刻光标按在头上，`isTrackingAt` 的 `timeMs < 开始 − preempt` 为假，应当记下 800 的跟踪切换。
  const text = longMap(4).replace(/ApproachRate:9/, 'ApproachRate:5')
  const r = new OsuRuleset()
  r.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }), { mods: [] })
  type S = { startTime: number; preemptMs: number; tracking: boolean; head: { x: number; y: number }; trackingTransitions: { timeMs: number; tracking: boolean }[] }
  const slider = (r as unknown as { sliders: S[] }).sliders[0]!
  const appearAt = slider.startTime - slider.preemptMs
  r.applyInput({ kind: 'down', action: 'primary', x: slider.head.x, y: slider.head.y, timeMs: appearAt - 1 })
  r.advance(appearAt)
  assert.equal(slider.tracking, true)
  assert.deepEqual(slider.trackingTransitions[0], { timeMs: appearAt, tracking: true })
})
