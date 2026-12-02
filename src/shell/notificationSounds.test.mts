// 44 段 E：E10 通知的声音规则。期望值取官方出处（`pinned-b11b274d`）：
//   弹出样本按种类：默认 `Notification.cs:64`、错误 `SimpleErrorNotification.cs:10`、完成 `ProgressCompletionNotification.cs:13`；
//   关闭样本 `Notification.cs:65`，进度卡只在取消态响（`ProgressNotification.cs:37`），进行中的进度卡关不掉（`:266-281` 是请求取消）；
//   取消音 `ProgressNotification.cs:137,255`，直接播、不经节流；
//   弹出与关闭共用一个时间戳、严格 `>` 20 ms（`NotificationOverlay.cs:173,186,256,259-269`）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from '../audio/ui/uiSoundHub.ts'
import { NotificationSounds, popInSampleFor } from './notificationSounds.ts'

class FakeOutput implements UiSoundOutput {
  canPlay(): boolean {
    return true
  }
  play(_req: ResolvedUiSound): void {}
  startLoop(): UiLoopVoice {
    return { setVolume: () => undefined, stop: () => undefined }
  }
}

function make() {
  const clock = { now: 1000 }
  const hub = new UiSoundHub(new FakeOutput(), () => clock.now, () => 0.5)
  return { hub, clock, sounds: new NotificationSounds(hub) }
}

const samples = (hub: UiSoundHub): string[] => hub.events().map((e) => e.sample)

test('弹出样本按种类：info 与刚发出的进度卡用默认、error 用错误、完成通知用完成（Notification.cs:64、SimpleErrorNotification.cs:10、ProgressCompletionNotification.cs:13）', () => {
  assert.equal(popInSampleFor('info'), 'notificationDefault')
  assert.equal(popInSampleFor('progress'), 'notificationDefault')
  assert.equal(popInSampleFor('error'), 'notificationError')
  assert.equal(popInSampleFor('done'), 'notificationDone')
})

test('三种弹出各触发各自的样本', () => {
  for (const [kind, sample] of [['info', 'notificationDefault'], ['error', 'notificationError'], ['done', 'notificationDone'], ['progress', 'notificationDefault']] as const) {
    const { hub, sounds } = make()
    sounds.popIn(kind)
    assert.deepEqual(samples(hub), [sample], kind)
  }
})

test('关闭音：非进度卡与完成态的卡、取消态的进度卡响 overlay 收起样本；进行中的进度卡关不掉，不响（ProgressNotification.cs:37）', () => {
  const closed = [
    { kind: 'error' as const },
    { kind: 'info' as const },
    { kind: 'progress' as const, done: true },
    { kind: 'progress' as const, cancelled: true },
    { kind: 'progress' as const, done: true, cancelled: true },
  ]
  for (const item of closed) {
    const { hub, sounds } = make()
    sounds.popOut(item)
    assert.deepEqual(samples(hub), ['overlayPopOut'], JSON.stringify(item))
  }
  const { hub, sounds } = make()
  sounds.popOut({ kind: 'progress' })
  assert.deepEqual(samples(hub), [])
})

test('弹出与关闭共用一个严格 > 20 ms 的时间戳（NotificationOverlay.cs:173,264）：20 ms 整不响，21 ms 响', () => {
  const { hub, clock, sounds } = make()
  sounds.popIn('error')
  clock.now += 20
  sounds.popOut({ kind: 'info' })
  assert.deepEqual(samples(hub), ['notificationError'], '关闭音距弹出音恰好 20 ms：被吞')
  clock.now += 21
  sounds.popOut({ kind: 'info' })
  assert.deepEqual(samples(hub), ['notificationError', 'overlayPopOut'], '距上次真正播放 41 ms：响')
  clock.now += 20
  sounds.popIn('info')
  assert.equal(hub.events().length, 2, '距关闭音 20 ms：被吞')
  clock.now += 1
  sounds.popIn('info')
  assert.equal(hub.events().length, 3, '21 ms：响')
})

test('被吞的那一声不更新时间戳（官方在 if 里面才记时刻，NotificationOverlay.cs:264-267）', () => {
  const { hub, clock, sounds } = make()
  sounds.popIn('info')
  clock.now += 15
  sounds.popIn('info')
  clock.now += 10
  sounds.popIn('info')
  assert.equal(hub.events().length, 2, '第三声距第一声 25 ms：响（第二声被吞，没有把时间戳顺延）')
})

test('取消音直接播、不经 20 ms 节流（ProgressNotification.cs:137 `cancelSample?.Play()`），也不占用弹出 / 关闭的时间戳', () => {
  const { hub, clock, sounds } = make()
  sounds.popIn('progress')
  sounds.cancel()
  assert.deepEqual(samples(hub), ['notificationDefault', 'notificationCancel'])
  clock.now += 21
  sounds.popOut({ kind: 'progress', cancelled: true })
  assert.deepEqual(samples(hub), ['notificationDefault', 'notificationCancel', 'overlayPopOut'])
  sounds.cancel()
  assert.equal(hub.events().length, 4, '取消音不受时间戳限制')
})

test('托盘开合（工具栏通知按钮，对应 NotificationOverlay 浮层的弹出 / 收起）：overlay 弹出 / 收起样本，声像 +0.6（NotificationOverlay.cs:36 `PopInOutSampleBalance = SFX_STEREO_STRENGTH`），不经 20 ms 节流', () => {
  const { hub, sounds } = make()
  sounds.panelToggled(false)
  sounds.panelToggled(true)
  assert.deepEqual(hub.events().map((e) => [e.sample, e.pan]), [['overlayPopOut', 0.6], ['overlayPopIn', 0.6]])
})

test('通知声音（弹出 / 关闭 / 取消）都不带声像（样本直接 Play，没设 Balance）', () => {
  const { hub, sounds } = make()
  sounds.popIn('error')
  sounds.cancel()
  for (const e of hub.events()) assert.equal(e.pan, 0)
})
