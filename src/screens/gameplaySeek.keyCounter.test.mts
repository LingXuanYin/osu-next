// 48l：观看回放时 seek 之后，按键计数器的数字等于从头连续播到落点时的数字（官方 `InputTrigger.cs:52-68`：正向播放按下 +1，反向播放松开 −1，
// 帧稳定时钟倒着经过这些帧，所以落点之后的按下全部撤回；方向取时钟速率，`KeyCounterActionTrigger.cs:26`、`:35`）。
// 接缝：`performSeek`（seek 编排）+ 真实的 `ReplayPlayer`（回放帧游标）+ 真实的 `KeyCounterStore` + `feedKeyCounter`（通知 → 计数器，`Gameplay.svelte` 同一条）。
// 假 ruleset 只做 taiko 的那一件事：每个按下 / 松开帧施加之后发一次通知（`TaikoRuleset.applyInput`，`:548`、`:567`）。预期值从帧表手数，不调被测函数算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { performSeek } from './gameplaySeek.ts'
import { feedKeyCounter } from './gameplayKeyCounter.ts'
import { KeyCounterStore } from '../settings/keyCounterStore.ts'
import { ReplayPlayer } from '../replay/player.ts'
import type { ModeRuleset, RulesetInputEvent } from '../modes/types.ts'
import type { AudioClock } from '../engine/AudioClock.ts'

type TaikoFrameAction = { type: 'press' | 'release'; action: string; timeMs: number }
const f = (timeMs: number, type: 'press' | 'release', action: string) => ({ timeMs, action: { type, action, timeMs } satisfies TaikoFrameAction })

/** centreLeft 按在 1000、2000、3000；rimRight 按在 1500、2200。2000 与 2200 的两下一直按到 2600 / 2650。 */
const FRAMES = [
  f(1000, 'press', 'centreLeft'),
  f(1050, 'release', 'centreLeft'),
  f(1500, 'press', 'rimRight'),
  f(1550, 'release', 'rimRight'),
  f(2000, 'press', 'centreLeft'),
  f(2200, 'press', 'rimRight'),
  f(2600, 'release', 'centreLeft'),
  f(2650, 'release', 'rimRight'),
  f(3000, 'press', 'centreLeft'),
  f(3050, 'release', 'centreLeft'),
]

function rig() {
  const store = new KeyCounterStore()
  const listen = (e: RulesetInputEvent) => feedKeyCounter(store, 'taiko', e, true)
  const ruleset = {
    advance() {},
    seekTo() {
      return 0
    },
    getGameplayRate: () => 1,
    getScoreState: () => ({}),
  } as unknown as ModeRuleset
  const player = new ReplayPlayer(FRAMES, (a) => listen(a as TaikoFrameAction))
  const clock = { seek() {} } as unknown as AudioClock
  const samplePlayer = { setSuppressed() {} }
  let playfieldMs = 0
  return {
    store,
    playTo(t: number) {
      player.advanceTo(ruleset, t)
      playfieldMs = t
    },
    seek(t: number, opts: { replay?: boolean } = {}) {
      const r = performSeek({ clock, ruleset, replayPlayer: opts.replay === false ? null : player, samplePlayer, currentPlayfieldTimeMs: playfieldMs, keyCounter: store }, t)
      playfieldMs = r!.playfieldTimeMs
    },
    read: () => ({ centreLeft: store.getCount('centreLeft'), rimRight: store.getCount('rimRight'), held: [...store.getHeld()].sort() }),
  }
}

test('从 4000 往回 seek 到 2300：计数 = 帧里时刻 ≤ 2300 的按下次数，按住集合 = 2300 那一刻按着的', () => {
  const r = rig()
  r.playTo(4000)
  assert.deepEqual(r.read(), { centreLeft: 3, rimRight: 2, held: [] })
  r.seek(2300)
  assert.deepEqual(r.read(), { centreLeft: 2, rimRight: 2, held: ['centreLeft', 'rimRight'] })
})

test('往回 seek 之后再播回原处：计数与 seek 之前相同，没有重复累加', () => {
  const r = rig()
  r.playTo(4000)
  const before = r.read()
  r.seek(1200)
  assert.deepEqual(r.read(), { centreLeft: 1, rimRight: 0, held: [] })
  r.playTo(4000)
  assert.deepEqual(r.read(), before)
})

test('往前 seek（挂着回放，追帧）：seek 本身不动计数；追帧逐帧喂真实帧，追到之后等于从头连续播到落点', () => {
  const r = rig()
  r.playTo(1200)
  r.seek(3500)
  assert.deepEqual(r.read(), { centreLeft: 1, rimRight: 0, held: [] }, 'seek 那一刻 playfield 还在 1200')
  r.playTo(3500) // 帧循环的追帧（`catchUp` 一步步 advanceTo）
  const continuous = rig()
  continuous.playTo(3500)
  assert.deepEqual(r.read(), continuous.read())
  assert.deepEqual(r.read(), { centreLeft: 3, rimRight: 2, held: [] })
})

test('没有挂回放的 seek（实况，只有跳过前奏这一种前跳；测试钩子的倒退也算）：计数器不动', () => {
  const r = rig()
  r.playTo(4000)
  r.seek(1200, { replay: false })
  assert.deepEqual(r.read(), { centreLeft: 3, rimRight: 2, held: [] })
})
