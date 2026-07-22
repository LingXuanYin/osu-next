// 全局音频基座（docs/AUDIO.md 第三部分「阶段 A」）。
//
// 存在理由：在这之前全仓库有 **5 处各自 `new AudioContext()`**（App.svelte×2、EditorScreen、
// DebugHarness、OffsetWizard），且没有任何音量控制 —— hitsound 与音乐两条链路各自直连
// `context.destination`，`SamplePlayer.setMasterVolume()` 从未被调用过，预览音量硬编码 0.5。
// 浏览器对同时存活的 AudioContext 数量有硬上限，各自独立的时钟也无法互相对齐。
//
// 官方（osu.Framework/Audio/AudioManager.cs）也不是"框架自动单例"，而是 Game 基类显式 new 一份
// 再注入 DI 容器，全游戏共享。本文件是同一个角色的 Web Audio 版：
//
//     AudioContext（全局唯一）
//       └── masterGain          ← Master 音量
//            ├── musicGain      ← Music 音量  → 游玩音乐 / 预览点唱机
//            └── effectGain     ← Effect 音量 → hitsound / UI 音效 / 校准节拍器
//
// 官方用 `AggregateBindable<double>` 把父子组件的 Volume 以**乘法**聚合起来（Sample 场景深达
// 6 层，见 docs/AUDIO.md §1.2）。Web Audio 里 **GainNode 串联天然等价于相乘**，所以这里不复刻
// 那套 Bindable 机制 —— 一条 `sourceGain → musicGain → masterGain → destination` 的链路，
// 数学上就是 `sourceVolume × music × master`，与官方语义一致。
//
// 音量取值一律是**线性振幅** 0..1，与官方一致（BASS 的 volume 也是线性振幅，官方没有做感知
// 曲线映射）。不要在这里偷偷加 dB 曲线：那会让"设置里显示 50%"与"判定/录像里听到的响度"
// 对不上，也与官方数值不可比。

/** 三个物理音量通道。官方的 `AudioManager` 也正好只有这三个
 *  （`Volume` / `VolumeTrack` / `VolumeSample`，见 docs/AUDIO.md §1.2）。 */
export interface AudioVolumes {
  /** 总音量，乘在所有声音上。 */
  master: number
  /** 音乐总线：游玩曲目 + 浏览时的预览点唱机。 */
  music: number
  /** 音效总线：hitsound、UI 音效、校准节拍器。 */
  effect: number
}

/** 出厂默认。不是官方数值的照搬（官方三个 bindable 的默认值都是 1，那在本项目里会让
 *  hitsound 叠在满音量音乐上直接削顶）—— 留一档余量，玩家可自行调满。 */
export const DEFAULT_VOLUMES: Readonly<AudioVolumes> = Object.freeze({
  master: 0.8,
  music: 0.8,
  effect: 0.8,
})

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

/** 音量变更的平滑时间常数（秒）。直接赋 `gain.value` 会在采样点上产生阶跃 → 可闻的"咔"声，
 *  拖动滑块时尤其明显。`setTargetAtTime` 是指数趋近，10ms 的时间常数听感上是瞬时的。 */
const RAMP_TAU = 0.01

/** 触发 autoplay 解锁的手势事件。捕获阶段 + `once` 语义（内部自行摘除），
 *  只负责 `resume()`，不吞掉事件本身。 */
const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchend'] as const

class AudioManager {
  #context: AudioContext | null = null
  #masterGain: GainNode | null = null
  #musicGain: GainNode | null = null
  #effectGain: GainNode | null = null

  #volumes: AudioVolumes = { ...DEFAULT_VOLUMES }
  #listeners = new Set<(v: AudioVolumes) => void>()

  #gestureHooked = false
  #closeShimWarned = false

  /**
   * 全局唯一的 AudioContext，首次访问时创建。
   *
   * 调用点注意：浏览器的 autoplay policy 要求 context 在**用户手势内**被 resume 才会真正跑起来。
   * 这里的处理是"创建时若是 suspended，就挂一组一次性手势监听自动 resume"（见 #hookGesture），
   * 所以业务代码不需要各自记得这件事；确实需要在手势里立刻出声的路径再显式 `await resume()`。
   */
  get context(): AudioContext {
    return this.#ensure().context
  }

  /** Master 总线。一般不要直接往这里接东西 —— 音乐接 musicGain，音效接 effectGain。
   *  留出来是给"必须绕过分类音量"的场景（目前没有）。 */
  get masterGain(): GainNode {
    return this.#ensure().masterGain
  }

  /** 音乐总线：AudioClock（游玩曲目）与 previewPlayer（点唱机）的目标节点。 */
  get musicGain(): GainNode {
    return this.#ensure().musicGain
  }

  /** 音效总线：SamplePlayer（hitsound）与 OffsetWizard（校准节拍器）的目标节点。 */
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

  /** context 是否已经被创建过。用于"不要为了读状态而把 context 建出来"的场景。 */
  get isInitialized(): boolean {
    return this.#context !== null
  }

  /**
   * 部分更新音量并立即作用到实时音频图上（不需要重启任何播放）。
   * 只传变化的那一档即可；未传的保持原值。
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
   * 用途与 engine/PixiApp.ts 的 `subscribeRenderPrefs` 完全对称：
   *   · App.svelte 订阅 → 写回 IndexedDB（唯一的持久化落点）
   *   · Settings.svelte 订阅 → 让滑块跟随任何来源的改动（而不是各自维护一份真相）
   * 订阅时**不会**立刻回调一次，需要初值就读 `volumes`。
   */
  subscribe(listener: (v: AudioVolumes) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * 尝试解除 autoplay 挂起。在用户手势的调用栈里 await 它，之后 context 一定是 running
   * （除非浏览器拒绝，此时 state 保持 suspended，调用方应把"没出声"当作正常降级处理）。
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
    this.#neutralizeClose(context)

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
    const pairs: [GainNode | null, number][] = [
      [this.#masterGain, this.#volumes.master],
      [this.#musicGain, this.#volumes.music],
      [this.#effectGain, this.#volumes.effect],
    ]
    for (const [node, value] of pairs) {
      if (!node) continue
      // setTargetAtTime 永远逼近而不真正到达 0，所以 0 单独用 setValueAtTime 打到底 ——
      // 否则"静音"会留下一条听得见的残余底噪。
      if (value === 0) node.gain.setValueAtTime(0, now)
      else node.gain.setTargetAtTime(value, now, RAMP_TAU)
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

  /**
   * 把共享 context 的 `close()` 变成 no-op。
   *
   * **这是一层防御性补丁，不是设计意图。** 原因：`src/ui/GameplayScreen.svelte` 的 teardown()
   * 里有一句 `void audioContext.close()` —— 在"每局游玩各自 new 一个 context"的旧模型下那是对的，
   * 但对共享 context 而言，它会在第一局结束时把全 app 的音频（点唱机、编辑器、音效）一起打死，
   * 且不可恢复（closed 的 context 无法 resume）。GameplayScreen.svelte 不在本次改动的文件所有权
   * 范围内，所以这里先兜住；那一行被移除后，本方法即可删掉。
   */
  #neutralizeClose(context: AudioContext): void {
    const self = this
    Object.defineProperty(context, 'close', {
      configurable: true,
      writable: true,
      value: function close(): Promise<void> {
        if (!self.#closeShimWarned) {
          self.#closeShimWarned = true
          console.warn(
            '[AudioManager] 有调用点试图 close() 全局共享的 AudioContext —— 已忽略。' +
            '共享 context 的生命周期与页面一致，单个界面不应关闭它（见 AudioManager.#neutralizeClose）。',
          )
        }
        return Promise.resolve()
      },
    })
  }
}

/** 全 app 唯一的音频基座实例。 */
export const audioManager = new AudioManager()
