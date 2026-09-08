// 全站唯一的音频基座（09 号票的第 4 条约束）。
//
// 存在理由：`AudioClock`（`src/engine/AudioClock.ts`）需要把播放接到一条服从全局音量的总线上，
// 而不是各自 `new AudioContext()`——浏览器对同时存活的 `AudioContext` 数量有硬上限，且各自独立的
// 上下文时钟无法互相对齐，会连带毁掉延迟校准（判定基准建在 `AudioContext.currentTime` 上）。
//
// 官方（`osu.Framework/Audio/AudioManager.cs`）也不是「框架自动单例」，而是 Game 基类显式 new 一份
// 再注入 DI 容器，全游戏共享；这里是同一个角色的 Web Audio 版：
//
//     AudioContext（全局唯一）
//       └── masterGain          ← Master 音量
//            ├── musicGain      ← Music 音量  → AudioClock（游玩曲目）/ 点唱机
//            └── effectGain     ← Effect 音量 → 打击音 / UI 音效 / 校准节拍器
//
// 官方用 `AggregateBindable<double>` 把父子组件的音量以**乘法**聚合。Web Audio 里 GainNode
// 串联天然等价于相乘，这里不复刻那套 Bindable 机制——一条 `sourceGain → musicGain → masterGain
// → destination` 的链路，数学上就是 `sourceVolume × music × master`，与官方语义一致。
//
// 音量一律是**线性振幅** 0..1（对齐官方 BASS 语义，不做感知曲线映射：那会让「设置里显示 50%」与
// 「判定/录像里听到的响度」对不上，也与官方数值不可比）。

/** 三个物理音量通道，对应官方 `AudioManager` 的 `Volume` / `VolumeTrack` / `VolumeSample`。 */
export interface AudioVolumes {
  /** 总音量，乘在所有声音上。 */
  master: number
  /** 音乐总线：`AudioClock` 的游玩曲目 + 浏览时的预览点唱机。 */
  music: number
  /** 音效总线：打击音、UI 音效、校准节拍器。 */
  effect: number
}

/**
 * 出厂默认三总线音量：**照官方的 0.6**。
 *
 * 已核实的出处：`git show pinned-b11b274d:osu.Game/OsuGame.cs` 第 1051 行起的
 * `GetFrameworkConfigDefaults()`，`VolumeUniversal` / `VolumeMusic` / `VolumeEffect` 三者均为 `0.6`。
 *
 * **这个数值此前不在任何一次逐题作答的范围内**（`drafts/11-audio-hitsounds-offset.md` 第 5 节缺口 1
 * 点明了这一点）：归档取 0.8，理由是「留一档余量，防止打击音叠在满音量音乐上削顶」，
 * 但那个理由从未被任何裁定确认或否决。**由 leader 于 2026-09-08 裁定跟官方走**，
 * 依据是 Q8 已确立的设计阶段默认立场「官方有的先做到，官方没有的不做」——
 * 归档那条工程理由若真的成立，应当作为一次**显式的、带证据的**偏离重新提出，而不是默认继承。
 */
export const DEFAULT_VOLUMES: Readonly<AudioVolumes> = Object.freeze({
  master: 0.6,
  music: 0.6,
  effect: 0.6,
})

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

/** 音量变更的平滑时间常数（秒）。直接赋 `gain.value` 会在采样点上产生阶跃 → 可闻的「咔」声；
 *  `setTargetAtTime` 是指数趋近，10ms 的时间常数听感上是瞬时的。与 `AudioClock` 用同一个值。 */
const VOLUME_RAMP_TAU = 0.01

/** 触发 autoplay 解锁的手势事件。捕获阶段 + 内部自行摘除，只负责 `resume()`，不吞掉事件本身。 */
const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchend'] as const

/**
 * 类本身也导出（而不是只导出下面的单例）：全站生产代码只应该用 `audioManager` 这一个实例，
 * 但导出类让 `AudioManager.test.mts` 可以在每条用例里各自 `new` 一份，注入一个假
 * `AudioContext` 全局并断言内部行为，不必共享/重置同一个进程级单例的状态。
 */
export class AudioManager {
  #context: AudioContext | null = null
  #masterGain: GainNode | null = null
  #musicGain: GainNode | null = null
  #effectGain: GainNode | null = null

  #volumes: AudioVolumes = { ...DEFAULT_VOLUMES }
  #listeners = new Set<(v: AudioVolumes) => void>()

  #gestureHooked = false

  /**
   * 全局唯一的 `AudioContext`，首次访问时创建。此后任何调用都返回同一个实例——**禁止**在本文件
   * 之外的任何地方 `new AudioContext()`：浏览器有并发上限，且各上下文时钟不可对齐，会连带毁掉
   * 建在 `AudioContext.currentTime` 上的延迟校准。
   *
   * 调用点注意：浏览器的 autoplay policy 要求 context 在**用户手势内**被 resume 才会真正跑起来。
   * 这里的处理是「创建时若是 suspended，就挂一组一次性手势监听自动 resume」（见 `#hookGesture`），
   * 业务代码不需要各自记得这件事；确实需要在手势里立刻出声的路径再显式 `await resume()`。
   *
   * 这个 context **绝不能被 `close()`**——关闭后无法恢复，会让整页音频报废。本类不提供任何
   * 关闭/销毁自身的公开方法，正是为了不给出「看起来可以关闭全局 context」的入口；各处释放资源
   * 只应断开自己接进总线的节点（`AudioClock.dispose()` 就是这么做的）。
   */
  get context(): AudioContext {
    return this.#ensure().context
  }

  /** Master 总线。一般不要直接往这里接东西——音乐接 `musicGain`，音效接 `effectGain`。
   *  留出来是给「必须绕过分类音量」的场景（目前没有）。 */
  get masterGain(): GainNode {
    return this.#ensure().masterGain
  }

  /** 音乐总线：`AudioClock`（游玩曲目）与点唱机的目标节点。 */
  get musicGain(): GainNode {
    return this.#ensure().musicGain
  }

  /** 音效总线：打击音与校准节拍器的目标节点。 */
  get effectGain(): GainNode {
    return this.#ensure().effectGain
  }

  /** 当前三档音量的快照（拷贝，外部改不动内部状态）。 */
  get volumes(): AudioVolumes {
    return { ...this.#volumes }
  }

  /** context 是否已经真的在跑（autoplay 已解锁）。还没创建时为 false。 */
  get isRunning(): boolean {
    return this.#context?.state === 'running'
  }

  /** context 是否已经被创建过。用于「不要为了读状态而把 context 建出来」的场景。 */
  get isInitialized(): boolean {
    return this.#context !== null
  }

  /**
   * 部分更新音量并立即作用到实时音频图上（不需要重启任何播放——纯增益变更，不触碰任何播放位置，
   * 因此不会影响 `AudioClock.getCurrentTimeMs()`）。只传变化的那一档即可，未传的保持原值。
   */
  setVolumes(patch: Partial<AudioVolumes>): void {
    let changed = false
    for (const key of ['master', 'music', 'effect'] as const) {
      const raw = patch[key]
      if (raw === undefined) continue
      const next = clamp01(raw)
      if (next !== this.#volumes[key]) {
        this.#volumes[key] = next
        changed = true
      }
    }
    if (!changed) return
    this.#applyVolumes()
    const snapshot = this.volumes
    for (const listener of this.#listeners) listener(snapshot)
  }

  /**
   * 订阅音量变更。返回退订函数。
   *
   * 用途与 `engine/PixiApp.ts` 的 `subscribeRenderPrefs` 对称：一处订阅写回持久化存储，
   * 一处订阅让设置页 UI 跟随任何来源的改动。订阅时**不会**立刻回调一次，需要初值就读 `volumes`。
   */
  subscribe(listener: (v: AudioVolumes) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * 尝试解除 autoplay 挂起。在用户手势的调用栈里 await 它，之后 context 一定是 running
   * （除非浏览器拒绝，此时 state 保持 suspended，调用方应把「没出声」当作正常降级处理）。
   */
  async resume(): Promise<void> {
    const ctx = this.context
    if (ctx.state === 'running') return
    try {
      await ctx.resume()
    } catch {
      // 不在手势窗口内时浏览器会拒绝；#hookGesture 已经挂好了下一次手势的兜底。
    }
  }

  #ensure(): { context: AudioContext; masterGain: GainNode; musicGain: GainNode; effectGain: GainNode } {
    const existing = this.#context
    if (existing && this.#masterGain && this.#musicGain && this.#effectGain) {
      return { context: existing, masterGain: this.#masterGain, musicGain: this.#musicGain, effectGain: this.#effectGain }
    }

    const context = new AudioContext()

    const masterGain = context.createGain()
    masterGain.connect(context.destination)
    const musicGain = context.createGain()
    musicGain.connect(masterGain)
    const effectGain = context.createGain()
    effectGain.connect(masterGain)

    this.#context = context
    this.#masterGain = masterGain
    this.#musicGain = musicGain
    this.#effectGain = effectGain
    this.#applyVolumes()

    if (context.state !== 'running') this.#hookGesture()
    return { context, masterGain, musicGain, effectGain }
  }

  #applyVolumes(): void {
    const ctx = this.#context
    if (!ctx) return
    const now = ctx.currentTime
    const pairs: Array<[GainNode | null, number]> = [
      [this.#masterGain, this.#volumes.master],
      [this.#musicGain, this.#volumes.music],
      [this.#effectGain, this.#volumes.effect],
    ]
    for (const [node, value] of pairs) {
      if (!node) continue
      // 精确到 0 必须用 setValueAtTime——setTargetAtTime 是渐近曲线，永远到不了 0，会留下可闻残噪。
      if (value === 0) node.gain.setValueAtTime(0, now)
      else node.gain.setTargetAtTime(value, now, VOLUME_RAMP_TAU)
    }
  }

  /** 首次创建时若 context 处于 suspended（页面还没有过用户手势），挂一组一次性手势监听。
   *  收在这一处，业务代码就不必各自复制一份 autoplay 解锁逻辑。 */
  #hookGesture(): void {
    if (this.#gestureHooked || typeof window === 'undefined') return
    this.#gestureHooked = true
    const unlock = (): void => {
      void this.#context?.resume().catch(() => {})
      if (this.#context?.state === 'running') detach()
    }
    const detach = (): void => {
      for (const type of GESTURE_EVENTS) window.removeEventListener(type, unlock, true)
    }
    for (const type of GESTURE_EVENTS) window.addEventListener(type, unlock, true)
  }
}

/** 全 app 唯一的音频基座实例。 */
export const audioManager = new AudioManager()
