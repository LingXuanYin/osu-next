// 05c：星幕喷泉发射音的逻辑（官方 `StarFountainSounds`，`osu.Game/Screens/Menu/StarFountainSounds.cs`）。游玩内与主菜单两处喷泉共用同一份。
// 时钟注入（游玩内是谱面时钟、主菜单是页面真实时间），输出（发射音、循环音的启停与音量）注入成一个记录用的假输出。期望值是官方源码里的字面量：
//   `:15` shoot_retrigger_delay = 500；`:16` loop_fade_duration = 500；
//   `:44` 距上一次 Play 超过 500（严格大于）或从未播过 → `loopSample.Stop()`、`shootSample.Play()`、return；
//   `:52-56` 否则：循环音还没在播（`!RequestedPlaying`）才把音量设 1 并 `Play()`，已在播不重启；
//   `:59-63` 排一次 500 ms 后的淡出：音量用 500 ms 线性到 0（`TransformBindableTo(volume, 0, 500)`），再 500 ms 后 `Stop()`；
//   `:38-39` 每次 Play 先取消尚未执行的淡出与停止；`:65-67` 无论走哪条分支，最后都把「上一次 Play 的时刻」记成现在。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StarFountainSounds, playMenuFountainSound, type StarFountainSoundOutput } from './starFountainSounds.ts'

function harness() {
  let now = 0
  const log: string[] = []
  let disposals = 0
  const output: StarFountainSoundOutput = {
    playShoot: () => log.push('shoot'),
    startLoop: () => log.push('loop+'),
    stopLoop: () => log.push('loop-'),
    setLoopVolume: (v) => log.push(`vol=${v}`),
    setLoopPaused: (p) => log.push(p ? 'pause' : 'resume'),
    dispose: () => {
      disposals += 1
    },
  }
  const sounds = new StarFountainSounds(() => now, output)
  return {
    sounds,
    log,
    /** 输出端被通知释放的次数（49v）。 */
    disposals: () => disposals,
    at(ms: number) {
      now = ms
    },
    /** 取走并清空日志。 */
    take(): string[] {
      return log.splice(0)
    },
  }
}

test('首次发射：播发射音，不起循环音（官方 lastPlayback 为空）', () => {
  const h = harness()
  h.at(1000)
  h.sounds.play()
  // 官方第一条分支先 `loopSample.Stop()` 再 `shootSample.Play()`。
  assert.deepEqual(h.take(), ['loop-', 'shoot'])
})

test('距上一次发射超过 500 ms：停循环音、重播发射音（501 ms 是；恰好 500 ms 不是，官方是严格大于）', () => {
  const h = harness()
  h.at(0)
  h.sounds.play()
  h.take()
  h.at(501)
  h.sounds.play()
  assert.deepEqual(h.take(), ['loop-', 'shoot'])
  // 恰好 500：不到「超过」，走连续发射分支。
  h.at(1001)
  h.sounds.play()
  assert.deepEqual(h.take(), ['vol=1', 'loop+'])
})

test('500 ms 内连续发射：改播循环音（音量先回到 1），已在播的不重启；每次发射都顺延淡出', () => {
  const h = harness()
  h.at(0)
  h.sounds.play() // 发射音
  h.take()
  h.at(300)
  h.sounds.play() // 300 ms 后：连续 → 起循环音
  assert.deepEqual(h.take(), ['vol=1', 'loop+'])
  h.at(600)
  h.sounds.play() // 又 300 ms 后：连续，循环音已在播 → 不重启、不再设音量
  assert.deepEqual(h.take(), [])
  h.at(899)
  h.sounds.play()
  assert.deepEqual(h.take(), [])
})

test('最后一次发射 500 ms 后，循环音 500 ms 内线性淡到 0 并停止；淡出开始之前音量不动', () => {
  const h = harness()
  h.at(0)
  h.sounds.play()
  h.at(300)
  h.sounds.play() // 起循环音；最后一次发射在 300
  h.take()
  // 淡出在 300 + 500 = 800 开始，到 1300 结束。起点那一刻进度为 0，音量仍是 1，没有新的音量值。
  for (const t of [301, 500, 799, 800]) {
    h.at(t)
    h.sounds.update()
  }
  assert.deepEqual(h.take(), [])
  h.at(1050) // 进度 250/500
  h.sounds.update()
  assert.deepEqual(h.take(), ['vol=0.5'])
  h.at(1175) // 进度 375/500
  h.sounds.update()
  assert.deepEqual(h.take(), ['vol=0.25'])
  h.at(1300) // 进度 1：淡完，停止
  h.sounds.update()
  assert.deepEqual(h.take(), ['vol=0', 'loop-'])
  // 停了之后再 update 不再有任何输出。
  h.at(2000)
  h.sounds.update()
  assert.deepEqual(h.take(), [])
})

test('淡出尚未开始时又有新发射：旧的淡出被取消，从新发射重新计时', () => {
  const h = harness()
  h.at(0)
  h.sounds.play()
  h.at(300)
  h.sounds.play() // 旧淡出本应从 800 开始
  h.take()
  h.at(700)
  h.sounds.play() // 400 ms 后又一次连续发射：淡出改成从 1200 开始
  h.take()
  for (const t of [800, 1000, 1199]) {
    h.at(t)
    h.sounds.update()
  }
  assert.deepEqual(h.take(), [], '旧的淡出点 800 已经过了，但被取消，音量没动')
  h.at(1450) // 新淡出进度 250/500
  h.sounds.update()
  assert.deepEqual(h.take(), ['vol=0.5'])
})

test('淡出进行中又有新发射（距上一次已超过 500 ms）：走「重播发射音」分支，停循环音并取消淡出，之后不再有残留的音量调整或重复的停止', () => {
  const h = harness()
  h.at(0)
  h.sounds.play()
  h.at(300)
  h.sounds.play()
  h.at(1050)
  h.sounds.update() // 淡出到一半
  h.take()
  h.at(1100) // 距上一次发射 800 ms
  h.sounds.play()
  assert.deepEqual(h.take(), ['loop-', 'shoot'])
  for (const t of [1200, 1500, 2000, 3000]) {
    h.at(t)
    h.sounds.update()
  }
  assert.deepEqual(h.take(), [])
  // 此后又一次连续发射：循环音是「停着」的，重新起（音量先回 1）。
  h.at(5100) // 与上一次（1100）相隔很久：先走发射音分支
  h.sounds.play()
  h.take()
  h.at(5400)
  h.sounds.play()
  assert.deepEqual(h.take(), ['vol=1', 'loop+'])
})

test('暂停：setPaused 转给输出（循环音暂停 / 继续）；时钟不走淡出就不推进，恢复后接着走', () => {
  const h = harness()
  h.at(0)
  h.sounds.play()
  h.at(300)
  h.sounds.play() // 起循环音；淡出从 800 开始
  h.take()
  h.at(900) // 淡出进度 100/500
  h.sounds.update()
  assert.deepEqual(h.take(), ['vol=0.8'])
  h.sounds.setPaused(true)
  assert.deepEqual(h.take(), ['pause'])
  // 暂停：时钟定格在 900，每帧照常 update：音量不变，也不停。
  for (let i = 0; i < 10; i++) h.sounds.update()
  assert.deepEqual(h.take(), [], '暂停期间没有新的音量值，也没有停止')
  h.sounds.setPaused(false)
  assert.deepEqual(h.take(), ['resume'])
  h.at(1050) // 恢复后时钟接着走：进度 250/500
  h.sounds.update()
  assert.deepEqual(h.take(), ['vol=0.5'])
})

test('setPaused 与当前状态相同时不重复通知输出', () => {
  const h = harness()
  h.sounds.setPaused(false)
  assert.deepEqual(h.take(), [])
  h.sounds.setPaused(true)
  h.sounds.setPaused(true)
  assert.deepEqual(h.take(), ['pause'])
})

test('dispose：停掉循环音，之后 update / play 无输出', () => {
  const h = harness()
  h.at(0)
  h.sounds.play()
  h.at(300)
  h.sounds.play()
  h.take()
  h.sounds.dispose()
  assert.deepEqual(h.take(), ['loop-'])
  h.at(5000)
  h.sounds.update()
  h.sounds.play()
  assert.deepEqual(h.take(), [])
})

test('49v dispose 通知输出端释放（让还在解码的发射音不再起）：只通知一次，重复 dispose 不再通知', () => {
  const h = harness()
  assert.equal(h.disposals(), 0)
  h.sounds.dispose()
  h.sounds.dispose()
  assert.equal(h.disposals(), 1)
})

// 主菜单（官方 `KiaiMenuFountains.Shoot`，`:84-86`）：`if (host.IsActive.Value) sounds.Play()`——游戏在后台时不放发射音，所以「上一次发射」的时刻也不更新。
test('主菜单：页面不在前台时的发射不触发发射音逻辑，也不记入「上一次发射」；回到前台后的第一次发射按「从未发射过」算', () => {
  const h = harness()
  let active = false
  h.at(1000)
  playMenuFountainSound(h.sounds, () => active) // 后台：什么都不发生
  assert.deepEqual(h.take(), [])
  active = true
  h.at(1300) // 距「后台那次」才 300 ms：若后台那次记入了上一次发射，这里会走连续发射（循环音）
  playMenuFountainSound(h.sounds, () => active)
  assert.deepEqual(h.take(), ['loop-', 'shoot'], '前台第一次发射：播发射音')
  h.at(1600) // 前台连续发射：循环音
  playMenuFountainSound(h.sounds, () => active)
  assert.deepEqual(h.take(), ['vol=1', 'loop+'])
  active = false
  h.at(1700)
  playMenuFountainSound(h.sounds, () => active) // 再次进后台：不取消已排定的淡出，也不重新计时
  h.at(2100) // 最后一次前台发射是 1600，淡出 2100 开始
  h.sounds.update()
  h.at(2350)
  h.sounds.update()
  assert.deepEqual(h.take(), ['vol=0.5'])
})
