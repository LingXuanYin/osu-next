// #87：电台自动在游玩屏这一侧的判断——哪些局能开、F8 按中没有（含改键之后）、F8 过改键校验且同作用域不冲突、追帧（一次 30 秒全由自动判定、期间静音）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isWindowBlur, playScopeFor, radioAutoOnStart, radioAutoAtStart, radioAutoAvailability, radioAutoKeyHit, radioCatchUp, radioCatchingUp, radioWatchKeyAction, rewindFloorMs, rewindKeyAction, rewindTargetMs } from './radioAuto.ts'
import { parseBeatmap } from '../beatmap/parser.ts'
import { HitResult } from '../scoring/hitResult.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { generateOsuAutoplayFrames } from '../replay/autoplay/osu.ts'
import { attachRadioArbiter } from '../replay/radioArbiter.ts'
import { chord, findConflict, globalOverrideKey, resolveGlobalBindings, resolveRulesetBindings, rulesetOverrideKey, validateBinding, type RulesetKeyBindingOverrides } from '../settings/keybinds.ts'

test('不是漫游台开的一局：none（一切照旧）', () => {
  assert.equal(radioAutoAvailability({ roam: false, watching: false, mods: [] }), 'none')
  assert.equal(radioAutoAvailability({ roam: false, watching: true, mods: ['CN'] }), 'none')
})

test('漫游的实况局可以开；RX / AP / AS / CN 或观看局不可用', () => {
  assert.equal(radioAutoAvailability({ roam: true, watching: false, mods: ['HD', 'DT'] }), 'available')
  for (const mod of ['RX', 'AP', 'AS', 'CN']) assert.equal(radioAutoAvailability({ roam: true, watching: false, mods: [mod] }), 'blocked', mod)
  assert.equal(radioAutoAvailability({ roam: true, watching: true, mods: [] }), 'blocked')
})

test('#134 开局输入归电台自动：漫游、可用、开局就交给自动三者都成立才算', () => {
  assert.equal(radioAutoAtStart({ roam: true, watching: false, mods: ['HD'], initialAuto: true }), true)
  assert.equal(radioAutoAtStart({ roam: true, watching: false, mods: ['HD'], initialAuto: false }), false)
  assert.equal(radioAutoAtStart({ roam: false, watching: false, mods: [], initialAuto: true }), false)
  assert.equal(radioAutoAtStart({ roam: true, watching: true, mods: [], initialAuto: true }), false)
  for (const mod of ['RX', 'AP', 'AS', 'CN']) assert.equal(radioAutoAtStart({ roam: true, watching: false, mods: [mod], initialAuto: true }), false, mod)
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

// ---- #121：电台自动在手时的 seek 键（照观看局的回放键，缺省 ← / →），以及 Backspace 回退 10 秒 ----

const playKeysOf = (mode: 'osu' | 'taiko' | 'catch' | 'mania', columns = 4, overrides: RulesetKeyBindingOverrides = {}) => resolveRulesetBindings(playScopeFor(mode, { perStageColumns: columns, stageCount: 1 }), overrides)

test('#121 seek 键：缺省 ← / → 在 osu!、taiko、mania 是 seek；catch 的 ← / → 是移动键，留给游玩（接手），不 seek', () => {
  for (const [mode, columns] of [
    ['osu', 0],
    ['taiko', 0],
    ['mania', 4],
    ['mania', 7],
  ] as const) {
    const playKeys = playKeysOf(mode, columns)
    assert.equal(radioWatchKeyAction('arrowleft', new Set(['arrowleft']), {}, playKeys), 'seekReplayBackward', `${mode} ${columns}`)
    assert.equal(radioWatchKeyAction('arrowright', new Set(['arrowright']), {}, playKeys), 'seekReplayForward', `${mode} ${columns}`)
  }
  const catchKeys = playKeysOf('catch')
  assert.equal(radioWatchKeyAction('arrowleft', new Set(['arrowleft']), {}, catchKeys), null)
  assert.equal(radioWatchKeyAction('arrowright', new Set(['arrowright']), {}, catchKeys), null)
  // 别的回放键（暂停、逐帧）在实况里不接。
  assert.equal(radioWatchKeyAction('space', new Set(['space']), {}, playKeysOf('osu')), null)
  assert.equal(radioWatchKeyAction('comma', new Set(['comma']), {}, playKeysOf('osu')), null)
})

test('#170 Shift 快进：电台自动在手时照观看局的回放键（缺省 Shift）；Shift 是这局的游玩键（catch 的冲刺）时留给游玩', () => {
  for (const [mode, columns] of [
    ['osu', 0],
    ['taiko', 0],
    ['mania', 4],
  ] as const) {
    assert.equal(radioWatchKeyAction('shift', new Set(['shift']), {}, playKeysOf(mode, columns)), 'fastForwardReplay', `${mode} ${columns}`)
  }
  assert.equal(radioWatchKeyAction('shift', new Set(['shift']), {}, playKeysOf('catch')), null)
  const ffOverrides = { [globalOverrideKey('replay', 'fastForwardReplay')]: [chord('f')] }
  assert.equal(radioWatchKeyAction('f', new Set(['f']), ffOverrides, playKeysOf('osu')), 'fastForwardReplay')
})

test('#121 seek 键按实际键位判：osu! 把左键改成 ←，← 就是游玩键；catch 把移动改成 A / D，← / → 回到 seek；seek 键自己改了也照新键', () => {
  const osuOverrides = { [rulesetOverrideKey({ ruleset: 'osu', variant: 1 }, 'leftButton')]: [chord('arrowleft'), chord('mouseleft')] }
  assert.equal(radioWatchKeyAction('arrowleft', new Set(['arrowleft']), {}, playKeysOf('osu', 0, osuOverrides)), null)
  assert.equal(radioWatchKeyAction('arrowright', new Set(['arrowright']), {}, playKeysOf('osu', 0, osuOverrides)), 'seekReplayForward')
  const catchOverrides = {
    // 槽位数照缺省（2 个）：少了会从缺省表补齐（`reconcileSlots`），← / → 又回来了。
    [rulesetOverrideKey({ ruleset: 'catch', variant: 1 }, 'moveLeft')]: [chord('z'), chord('a')],
    [rulesetOverrideKey({ ruleset: 'catch', variant: 1 }, 'moveRight')]: [chord('x'), chord('d')],
  }
  assert.equal(radioWatchKeyAction('arrowleft', new Set(['arrowleft']), {}, playKeysOf('catch', 0, catchOverrides)), 'seekReplayBackward')
  const seekOverrides = { [globalOverrideKey('replay', 'seekReplayForward')]: [chord('l')] }
  assert.equal(radioWatchKeyAction('l', new Set(['l']), seekOverrides, playKeysOf('osu')), 'seekReplayForward')
  assert.equal(radioWatchKeyAction('arrowright', new Set(['arrowright']), seekOverrides, playKeysOf('osu')), null)
})

test('#121 回退落点：max(第一个物件前的跳过落点, 此刻 − 10 秒)，不为负，不往前跳；没得退时为 null', () => {
  assert.equal(rewindFloorMs(-500), 0, '跳过落点（GameplayStartTime − 1000）为负时取 0')
  assert.equal(rewindFloorMs(4000), 3000)
  assert.equal(rewindTargetMs(25_000, 0), 15_000)
  assert.equal(rewindTargetMs(6_000, 0), 0)
  assert.equal(rewindTargetMs(6_000, 3000), 3000)
  assert.equal(rewindTargetMs(3000, 3000), null, '已经在落点上')
  assert.equal(rewindTargetMs(-200, 0), null, '前奏里（落点在此刻之后）不回退')
})

test('#121 Backspace：游玩中、失败演出中、失败层上回退；暂停中、恢复门、文字框有焦点、带修饰键、没得退、不可用时不响应；Backspace 是这局的游玩键时游玩中留给游玩', () => {
  const base = { trigger: 'backspace', pressed: new Set(['backspace']), available: true, playState: 'playing', textInputFocused: false, playKeys: playKeysOf('mania', 4), targetMs: 1000 } as const
  for (const playState of ['playing', 'failing', 'failed'] as const) assert.equal(rewindKeyAction({ ...base, playState }), true, playState)
  for (const playState of ['paused', 'resumeGate', 'loading', 'resultsPending', 'finished', 'restarting'] as const) assert.equal(rewindKeyAction({ ...base, playState }), false, playState)
  assert.equal(rewindKeyAction({ ...base, textInputFocused: true }), false)
  assert.equal(rewindKeyAction({ ...base, pressed: new Set(['control', 'backspace']) }), false)
  assert.equal(rewindKeyAction({ ...base, pressed: new Set(['shift', 'backspace']) }), false)
  assert.equal(rewindKeyAction({ ...base, pressed: new Set(['d', 'backspace']) }), true, '手上按着游玩键照样回退')
  assert.equal(rewindKeyAction({ ...base, trigger: 'delete', pressed: new Set(['delete']) }), false)
  assert.equal(rewindKeyAction({ ...base, targetMs: null }), false)
  assert.equal(rewindKeyAction({ ...base, available: false }), false)
  // 缺省键位里没有任何游玩键是 Backspace（四模式、mania 1–10 键）。
  for (const mode of ['osu', 'taiko', 'catch'] as const) assert.equal(rewindKeyAction({ ...base, playKeys: playKeysOf(mode) }), true, mode)
  for (let k = 1; k <= 10; k++) assert.equal(rewindKeyAction({ ...base, playKeys: playKeysOf('mania', k) }), true, `mania ${k}K`)
  // 玩家把 mania 4K 第 1 列改成 Backspace：游玩中它是游玩键，失败之后（不收游玩输入）照常回退。
  const rebound = playKeysOf('mania', 4, { [rulesetOverrideKey({ ruleset: 'mania', variant: 4 }, 'key0')]: [chord('backspace')] })
  assert.equal(rewindKeyAction({ ...base, playKeys: rebound }), false)
  assert.equal(rewindKeyAction({ ...base, playKeys: rebound, playState: 'failed' }), true)
})

test('失焦判据：只有窗口本身的 blur 算失焦；页面内元素失焦（捕获阶段在 window 上也收得到）不算', () => {
  const win = new EventTarget()
  const button = new EventTarget()
  assert.equal(isWindowBlur(win, win), true)
  assert.equal(isWindowBlur(button, win), false)
  assert.equal(isWindowBlur(null, win), false)
})

test('#139 开局交不交给电台自动：漫游里选了 AT 照旧交；开局时窗口已经没有焦点等同一次失焦，也交；有焦点的手打局保持真人；不是电台局（none / blocked）一律不交', () => {
  assert.equal(radioAutoOnStart({ availability: 'available', initialAuto: true, windowFocused: true }), true)
  assert.equal(radioAutoOnStart({ availability: 'available', initialAuto: false, windowFocused: false }), true)
  assert.equal(radioAutoOnStart({ availability: 'available', initialAuto: false, windowFocused: true }), false)
  for (const availability of ['none', 'blocked'] as const) {
    assert.equal(radioAutoOnStart({ availability, initialAuto: false, windowFocused: false }), false)
    assert.equal(radioAutoOnStart({ availability, initialAuto: true, windowFocused: true }), false)
  }
})
