// #87：电台自动在游玩屏这一侧的判断——哪些局能开、F8 按中没有（含改键之后）、F8 过改键校验且同作用域不冲突、追帧（一次 30 秒全由自动判定、期间静音）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { radioAutoAvailability, radioAutoKeyHit, radioCatchUp, radioCatchingUp } from './radioAuto.ts'
import { parseBeatmap } from '../beatmap/parser.ts'
import { HitResult } from '../scoring/hitResult.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { generateOsuAutoplayFrames } from '../replay/autoplay/osu.ts'
import { attachRadioArbiter } from '../replay/radioArbiter.ts'
import { chord, findConflict, globalOverrideKey, resolveGlobalBindings, validateBinding } from '../settings/keybinds.ts'

test('不是漫游台开的一局：none（一切照旧）', () => {
  assert.equal(radioAutoAvailability({ roam: false, watching: false, mods: [] }), 'none')
  assert.equal(radioAutoAvailability({ roam: false, watching: true, mods: ['CN'] }), 'none')
})

test('漫游的实况局可以开；RX / AP / AS / CN 或观看局不可用', () => {
  assert.equal(radioAutoAvailability({ roam: true, watching: false, mods: ['HD', 'DT'] }), 'available')
  for (const mod of ['RX', 'AP', 'AS', 'CN']) assert.equal(radioAutoAvailability({ roam: true, watching: false, mods: [mod] }), 'blocked', mod)
  assert.equal(radioAutoAvailability({ roam: true, watching: true, mods: [] }), 'blocked')
})

test('缺省 F8 按中；带修饰键不算；改键之后按新键', () => {
  assert.equal(radioAutoKeyHit('f8', new Set(['f8']), {}), true)
  assert.equal(radioAutoKeyHit('f8', new Set(['control', 'f8']), {}), false)
  assert.equal(radioAutoKeyHit('f7', new Set(['f7']), {}), false)
  const overrides = { [globalOverrideKey('inGame', 'toggleRadioAutoplay')]: [chord('f7')] }
  assert.equal(radioAutoKeyHit('f7', new Set(['f7']), overrides), true)
  assert.equal(radioAutoKeyHit('f8', new Set(['f8']), overrides), false)
})

test('F8 是 inGame 里的改键行：过改键校验，与同作用域的其他动作不冲突', () => {
  const inGame = resolveGlobalBindings('inGame', {})
  assert.deepEqual(inGame.get('toggleRadioAutoplay'), [chord('f8')])
  assert.equal(validateBinding('global', chord('f8')).ok, true)
  assert.equal(findConflict(inGame, chord('f8'), 'toggleRadioAutoplay', 0), null)
  // 反过来：把别的 inGame 动作改成 F8，会撞上它。
  assert.deepEqual(findConflict(inGame, chord('f8'), 'saveReplay', 0), { action: 'toggleRadioAutoplay', slotIndex: 0 })
})

// ---- 追帧（隐藏标签页回来、帧循环落后）：一次 30 秒，物件全由自动按各自的时刻判定，期间打击音全部静音 ----

function circlesEvery500ms(untilMs: number): string {
  const lines: string[] = []
  for (let t = 1000; t <= untilMs; t += 500) lines.push(`${t % 1000 === 0 ? 120 : 390},192,${t},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:8
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

test('追帧判据：隐藏或落后超过 200 ms 才静音', () => {
  assert.equal(radioCatchingUp(false, 16), false)
  assert.equal(radioCatchingUp(false, 200), false)
  assert.equal(radioCatchingUp(false, 201), true)
  assert.equal(radioCatchingUp(true, 0), true)
})

test('追帧：自动在手、一次追 30 秒——物件全部判定（没有 Miss、偏移全是 0），每一声判定音都发生在静音期间', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(circlesEvery500ms(30_000), { onWarning: () => {} }))
  const arbiter = attachRadioArbiter(ruleset, { mode: 'osu', frames: generateOsuAutoplayFrames(ruleset) })
  let suppressed = false
  const sounds: boolean[] = []
  ruleset.setSoundListener((e) => {
    if (e.kind === 'judgement') sounds.push(suppressed)
  })
  const samplePlayer = { setSuppressed: (s: boolean) => (suppressed = s) }
  arbiter.engage(0)
  const r = radioCatchUp(arbiter, { fromMs: 0, targetMs: 31_000, hidden: true, budgetMs: Infinity, samplePlayer, now: () => 0 })
  assert.equal(r.reachedMs, 31_000)
  assert.equal(r.suppressed, true)
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(s.totalCount, 59)
  assert.equal(s.scoreResultCounts.get(HitResult.Miss) ?? 0, 0)
  assert.ok(s.hitEvents.every((e) => e.timeOffsetMs === 0), '每个物件都在它自己的时刻被自动按下')
  assert.ok(sounds.length >= 59, `判定音确实发了（${sounds.length}）——否则「全静音」什么也没测到`)
  assert.ok(sounds.every((muted) => muted), '追帧中的判定音全部落在静音期间')
})

test('追帧有预算：前台一帧最多追 10 ms 的墙钟，没追上就停在半路（下一帧接着追），不静音的小落后照常出声', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(circlesEvery500ms(5000), { onWarning: () => {} }))
  const arbiter = attachRadioArbiter(ruleset, { mode: 'osu', frames: generateOsuAutoplayFrames(ruleset) })
  arbiter.engage(0)
  let clock = 0
  const calls: boolean[] = []
  const samplePlayer = { setSuppressed: (s: boolean) => calls.push(s) }
  const r = radioCatchUp(arbiter, { fromMs: 0, targetMs: 5000, hidden: false, budgetMs: 10, samplePlayer, now: () => (clock += 4) })
  assert.ok(r.reachedMs < 5000, `预算用完停在半路（${r.reachedMs}）`)
  assert.deepEqual(calls, [true])
  const small = radioCatchUp(arbiter, { fromMs: r.reachedMs, targetMs: r.reachedMs + 16, hidden: false, budgetMs: 10, samplePlayer, now: () => 0 })
  assert.equal(small.suppressed, false)
  assert.deepEqual(calls, [true], '落后 16 ms 不碰静音')
})
