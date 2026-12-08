/**
 * `AudioManager.ts` 的机制正确性测试：全局唯一 context、三总线拓扑、音量语义（线性 0..1、
 * 精确 0 用瞬时赋值、非零用渐近补间）。
 *
 * Node 没有 `AudioContext`，这里用一个假实现挂到 `globalThis.AudioContext`——`AudioManager`
 * 内部只在 `#ensure()` 里 `new AudioContext()`，构造 `AudioManager` 本身不触发（懒加载），
 * 所以每条用例可以先装好假 context 再 `new AudioManager()`，互不干扰。
 *
 * 类型检查由 `tsconfig.unit.json` 覆盖（`npm run check` 的一步，2026-10-18 起，02j）；`node --test` 运行时只做类型擦除。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioManager } from './AudioManager.ts'

class FakeAudioParam {
  value: number
  calls: Array<{ method: string; args: number[] }> = []

  constructor(initial: number) {
    this.value = initial
  }

  setValueAtTime(value: number, time: number): void {
    this.value = value
    this.calls.push({ method: 'setValueAtTime', args: [value, time] })
  }

  setTargetAtTime(value: number, time: number, tau: number): void {
    this.value = value
    this.calls.push({ method: 'setTargetAtTime', args: [value, time, tau] })
  }
}

class FakeGainNode {
  gain = new FakeAudioParam(1)
  connectedTo: unknown[] = []
  connect(dest: unknown): void {
    this.connectedTo.push(dest)
  }
  disconnect(): void {}
}

class FakeAudioContext {
  currentTime = 0
  state: 'suspended' | 'running' | 'closed' = 'running'
  destination = { marker: 'destination' }
  instanceId: number

  static instanceCount = 0

  constructor() {
    FakeAudioContext.instanceCount += 1
    this.instanceId = FakeAudioContext.instanceCount
  }

  createGain(): FakeGainNode {
    return new FakeGainNode()
  }

  resume(): Promise<void> {
    this.state = 'running'
    return Promise.resolve()
  }
}

/** 每条用例独立安装一份假 `AudioContext`，避免用例之间通过 `globalThis` 互相影响。 */
function installFakeAudioContext(): void {
  FakeAudioContext.instanceCount = 0
  ;(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
}

test('context 全局唯一：多次访问只创建一次 AudioContext', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  assert.equal(manager.isInitialized, false)

  const ctx1 = manager.context as unknown as FakeAudioContext
  manager.masterGain // 触发另一条访问路径，同样必须走缓存而不是重新 #ensure()
  const ctx2 = manager.context as unknown as FakeAudioContext

  assert.equal(ctx1, ctx2)
  assert.equal(FakeAudioContext.instanceCount, 1, '禁止创建第二个 AudioContext')
  assert.equal(manager.isInitialized, true)
})

test('254 F-N2：initialize() 在启动期把 context 建好，之后的访问与再次 initialize() 都不再新建', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  manager.initialize()
  assert.equal(manager.isInitialized, true)
  assert.equal(FakeAudioContext.instanceCount, 1)
  const ctx = manager.context as unknown as FakeAudioContext
  manager.initialize()
  assert.equal(manager.context as unknown as FakeAudioContext, ctx)
  assert.equal(FakeAudioContext.instanceCount, 1, '禁止创建第二个 AudioContext')
})

test('三总线拓扑：music 经出口接进 master，effect 直接接进 master，master 接到 destination', () => {
  installFakeAudioContext()
  const manager = new AudioManager()

  const master = manager.masterGain as unknown as FakeGainNode
  const music = manager.musicGain as unknown as FakeGainNode
  const busOut = manager.musicBusOut as unknown as FakeGainNode
  const effect = manager.effectGain as unknown as FakeGainNode
  const ctx = manager.context as unknown as FakeAudioContext

  assert.deepEqual(master.connectedTo, [ctx.destination])
  // 音乐总线的出口：musicGain → musicBusOut → masterGain，没有 musicGain → masterGain 的直连（扫频链与 duck 串在中间）。
  assert.deepEqual(music.connectedTo, [busOut])
  assert.deepEqual(busOut.connectedTo, [master])
  assert.deepEqual(effect.connectedTo, [master])
})

// 官方 `DrawableRuleset.cs:201-202`（latest-20261126）把 `gameplayMixer.Volume` 绑到 HitsoundVolume；物件打击音（`HitSampleInfo.IsHitsound` 恒为 true）取自
// `applyGlobalAdjustments: false` 的样本库（`Skin.cs:181`、`:94`），osu-framework `AudioManager.cs:323-330` 只给 true 的库挂 `VolumeSample`：
// 打击音有效响度 = hitsound × master，Effect 不参与。所以 hitsound 与 effect 并列、都直接接 master。
test('打击音总线：hitsoundGain 与 effectGain 并列、各自直接接 master（打击音不乘 effect）', () => {
  installFakeAudioContext()
  const manager = new AudioManager()

  const master = manager.masterGain as unknown as FakeGainNode
  const effect = manager.effectGain as unknown as FakeGainNode
  const hitsound = manager.hitsoundGain as unknown as FakeGainNode

  const mixerEffect = manager.mixerEffectGain as unknown as FakeGainNode

  assert.deepEqual(hitsound.connectedTo, [master])
  assert.deepEqual(effect.connectedTo, [master])
  assert.deepEqual(mixerEffect.connectedTo, [], 'mixerEffectGain 的出边由 SamplePlayer 接线，AudioManager 自己不接')
})

test('mixerEffectGain 的值跟 Effect 音量（mixer 里非打击音样本的 effect 乘数）', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  const mixerEffect = manager.mixerEffectGain as unknown as FakeGainNode
  assert.equal(mixerEffect.gain.value, 0.6)
  manager.setVolumes({ effect: 0.3 })
  assert.equal(mixerEffect.gain.value, 0.3)
  manager.setVolumes({ hitsound: 0.9 })
  assert.equal(mixerEffect.gain.value, 0.3, '改打击音音量不动它')
})

test('打击音音量：出厂默认 0.6（官方 OsuConfigManager.cs:106），setVolumes 作用到 hitsoundGain 而不是 effectGain', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  assert.equal(manager.volumes.hitsound, 0.6)

  const hitsound = manager.hitsoundGain as unknown as FakeGainNode
  const effect = manager.effectGain as unknown as FakeGainNode
  assert.equal(effect.gain.value, 0.6)

  manager.setVolumes({ hitsound: 0.25 })
  assert.equal(manager.volumes.hitsound, 0.25)
  assert.equal(hitsound.gain.calls.at(-1)?.args[0], 0.25)
  assert.equal(effect.gain.value, 0.6, '改打击音音量不动 effect 总线')
  assert.equal(manager.volumes.effect, 0.6)

  manager.setVolumes({ hitsound: 0 })
  assert.equal(hitsound.gain.calls.at(-1)?.method, 'setValueAtTime', '精确静音必须是瞬时赋值')
  assert.equal(manager.volumes.hitsound, 0)
})

test('默认音量在 [0,1] 范围内，四档一致', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  const v = manager.volumes
  for (const key of ['master', 'music', 'effect', 'hitsound'] as const) {
    assert.ok(v[key] >= 0 && v[key] <= 1, `${key} 音量必须落在 0..1`)
  }
})

test('setVolumes 精确到 0 用 setValueAtTime，非零用 setTargetAtTime(tau=0.01)', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  const music = manager.musicGain as unknown as FakeGainNode

  manager.setVolumes({ music: 0.42 })
  let last = music.gain.calls.at(-1)
  assert.equal(last?.method, 'setTargetAtTime')
  assert.equal(last?.args[0], 0.42, '音量是线性振幅，原样传入，不做 dB 曲线映射')
  assert.equal(last?.args[2], 0.01)

  manager.setVolumes({ music: 0 })
  last = music.gain.calls.at(-1)
  assert.equal(last?.method, 'setValueAtTime', '精确静音必须是瞬时赋值，不能是渐近补间')
  assert.equal(last?.args[0], 0)
})

test('setVolumes 会 clamp 到 [0,1]', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  manager.setVolumes({ master: 5 })
  assert.equal(manager.volumes.master, 1)
  manager.setVolumes({ master: -3 })
  assert.equal(manager.volumes.master, 0)
})

test('setVolumes 只改传入的那几档，未传的保持原值', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  manager.setVolumes({ master: 0.5, music: 0.5, effect: 0.5 })
  manager.setVolumes({ music: 0.9 })
  const v = manager.volumes
  assert.equal(v.master, 0.5)
  assert.equal(v.music, 0.9)
  assert.equal(v.effect, 0.5)
})

test('subscribe 收到变更后的快照；退订后不再收到', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  const seen: number[] = []
  const unsubscribe = manager.subscribe((v) => seen.push(v.master))

  manager.setVolumes({ master: 0.3 })
  assert.deepEqual(seen, [0.3])

  unsubscribe()
  manager.setVolumes({ master: 0.7 })
  assert.deepEqual(seen, [0.3], '退订后不应该再收到回调')
})

test('setVolumes 无实际变化时不触发监听器（值 clamp 后相同也算无变化）', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  manager.setVolumes({ master: 0.5 })
  let calls = 0
  manager.subscribe(() => {
    calls++
  })
  manager.setVolumes({ master: 0.5 })
  assert.equal(calls, 0)
})

test('volumes 快照是拷贝，外部修改不影响内部状态', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  const snapshot = manager.volumes
  snapshot.master = 0
  assert.notEqual(manager.volumes.master, 0)
})

// ---- 16d：按住确认的音量压低（官方 `HoldToConfirmOverlay.cs:54-61`：同一个 `1 − progress × finalFillAlpha` 乘在 Tracks 与 Samples 的音量上） ----

test('setHoldDim：从没压低过就不改拓扑（master 仍只接 destination）；第一次压低才在 master 与 destination 之间串一个增益节点', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  const master = manager.masterGain as unknown as FakeGainNode
  const ctx = manager.context as unknown as FakeAudioContext

  manager.setHoldDim(1)
  assert.deepEqual(master.connectedTo, [ctx.destination], '1 = 没有压低，不建节点')

  manager.setHoldDim(0.25)
  assert.equal(master.connectedTo.length, 2, 'master 现在多接了压低节点')
  const dim = master.connectedTo[1] as unknown as FakeGainNode
  assert.notEqual(master.connectedTo[1], ctx.destination)
  assert.deepEqual(dim.connectedTo, [ctx.destination], '压低节点的出口接 destination')
  assert.equal(dim.gain.value, 0.25)
})

// #158：官方 17d1a105（ppy/osu #39279，tag 2026.1204.0-tachyon `HoldToConfirmOverlay.cs:65`）把同一个乘数也加到 `DrawableRuleset.Audio`（游玩层的混音器，打击音从这里出）上，
// 修的是快速重试 / 快速退出按住时打击音不跟着变小。本仓的打击音总线 `hitsoundGain` 接在 `masterGain` 上游，压低节点在 `masterGain` 之后，所以打击音天然被压住；这条钉住这个拓扑。
test('setHoldDim：打击音总线也被压低——hitsoundGain → masterGain → 压低节点 → destination（#158，官方 17d1a105）', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  const hitsound = manager.hitsoundGain as unknown as FakeGainNode
  const master = manager.masterGain as unknown as FakeGainNode
  const ctx = manager.context as unknown as FakeAudioContext
  manager.setHoldDim(0.3)
  assert.deepEqual(hitsound.connectedTo, [master], '打击音只接 master，不绕过压低节点')
  const dim = master.connectedTo[1] as unknown as FakeGainNode
  assert.deepEqual(dim.connectedTo, [ctx.destination])
  assert.equal(dim.gain.value, 0.3)
})

test('setHoldDim：乘数逐次更新（精确值，不渐近），夹在 [0,1]；撤掉（1）时节点回到单位增益；不碰 master 的音量', () => {
  installFakeAudioContext()
  const manager = new AudioManager()
  manager.setVolumes({ master: 0.4 })
  const master = manager.masterGain as unknown as FakeGainNode
  manager.setHoldDim(0.5)
  const dim = master.connectedTo[1] as FakeGainNode
  manager.setHoldDim(0.1)
  assert.equal(dim.gain.value, 0.1)
  assert.equal(dim.gain.calls[dim.gain.calls.length - 1]!.method, 'setValueAtTime', '逐帧更新用瞬时赋值，不用渐近补间')
  manager.setHoldDim(-3)
  assert.equal(dim.gain.value, 0)
  manager.setHoldDim(7)
  assert.equal(dim.gain.value, 1)
  manager.setHoldDim(1)
  assert.equal(dim.gain.value, 1)
  assert.equal(master.gain.value, 0.4, '压低只动自己的节点，master 音量不变')
  assert.equal(manager.volumes.master, 0.4)
  assert.equal(master.connectedTo.length, 2, '第二次以后不再建新节点')
})
