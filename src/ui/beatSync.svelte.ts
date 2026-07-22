// 全站节拍同步层 —— 让界面"跟着音乐活起来"。
//
// 存在理由：节奏游戏的界面不该是静态的。osu! 最具辨识度的特征之一，就是主菜单 logo、面板边缘、
// 强调色都跟着当前播放曲目的节拍脉动，kiai 段还会额外增强。此前本项目的界面完全静止，即使
// 音乐在放，UI 也毫无反应 —— 这是"看起来像网页后台而不像游戏"的主要原因之一。
//
// 数据来源是 previewPlayer（浏览时的点唱机播放器）已经在放的那首曲子：它的 beatmap 自带
// timingPoints，用 currentTime 对照 uninherited timing point 就能算出当前处于一拍中的哪个相位，
// 无需任何额外的音频分析（不做 FFT/onset detection —— 谱面已经把权威节拍信息写在文件里了，
// 再去信号分析既浪费算力又不如原始数据准）。
//
// 用法（组件里）：
//   import { beatSync } from './beatSync.svelte.ts'
//   $effect(() => beatSync.attach())          // 组件挂载期间保持 rAF 循环
//   <div style="--pulse: {beatSync.pulse}">   // 0..1，每拍冲到 1 再衰减
//
// `.svelte.ts` 后缀：模块级 runes（全站共享唯一一份节拍状态）需要这个扩展名。与 previewPlayer
// 同样实现为单例 class —— Svelte 不允许导出会被重新赋值的模块级 $state（svelte.dev/e/
// state_invalid_export），class 实例是 const、只有其私有字段变动，绕开了这个限制。

import { previewPlayer } from '../audio/previewPlayer.svelte'
import type { TimingPoint } from '../beatmap/types'

/** 找出 `timeMs` 所处的那个 uninherited（红线）timing point —— 它决定当前的 BPM。
 *  继承点（绿线）只影响 SV，不改变节拍，所以这里直接跳过。 */
function activeUninherited(points: TimingPoint[], timeMs: number): TimingPoint | null {
  let found: TimingPoint | null = null
  for (const p of points) {
    if (!p.uninherited) continue
    if (p.time > timeMs) break // timingPoints 由解析器保证按时间升序
    found = p
  }
  // 曲子开头可能早于第一个 timing point（AudioLeadIn 之类），此时退回用第一个红线的 BPM，
  // 好过完全不脉动。
  return found ?? points.find((p) => p.uninherited) ?? null
}

/** kiai 由最近的 timing point（红线或绿线都算）决定，与 BPM 的查找规则不同，所以单独找一次。 */
function kiaiAt(points: TimingPoint[], timeMs: number): boolean {
  let active = false
  for (const p of points) {
    if (p.time > timeMs) break
    active = p.kiai
  }
  return active
}

class BeatSyncStore {
  // --- 对外的响应式状态 ---
  /** 当前拍内相位，0..1（0 = 刚踩到拍点）。 */
  #phase = $state(0)
  /** 每拍从 1 衰减到 0 的脉冲量 —— 直接绑到 scale/opacity/glow 上就是"心跳"。
   *  用衰减而不是 phase 本身：视觉上需要"打击感"（瞬间到峰值再回落），而不是匀速锯齿波。 */
  #pulse = $state(0)
  /** 自曲目开始的拍序号，用于做每 N 拍才触发一次的效果（比如小节强调）。 */
  #beat = $state(0)
  /** 当前是否处于 kiai 高潮段 —— 界面可以在这段时间加强发光/幅度。 */
  #kiai = $state(false)
  /** 当前 BPM（拍/分钟），0 表示没有可用的节拍信息。 */
  #bpm = $state(0)
  /** 是否真的有音乐在驱动。为 false 时消费方应回退到"静息呼吸"动画而不是完全不动。 */
  #active = $state(false)

  get phase(): number { return this.#phase }
  get pulse(): number { return this.#pulse }
  get beat(): number { return this.#beat }
  get kiai(): boolean { return this.#kiai }
  get bpm(): number { return this.#bpm }
  get active(): boolean { return this.#active }

  /** 便捷派生：可直接用作 transform:scale() 的乘数。静息时给一个极轻微的呼吸，
   *  避免"没放音乐时界面彻底死掉"。`strength` 控制幅度（默认 0.06 = 最大放大 6%）。 */
  scale(strength = 0.06): number {
    if (!this.#active) return 1
    return 1 + this.#pulse * strength * (this.#kiai ? 1.6 : 1)
  }

  // --- rAF 循环 ---
  #raf = 0
  #consumers = 0
  #lastBeatIndex = -1

  // --- 时间外推的基准点 ---
  // `previewPlayer.currentTime` 背后是 HTMLAudioElement 的 'timeupdate' 事件，浏览器只按约 4Hz
  // 触发它。直接拿它算相位，同一个值会连续保持 5-6 帧（约 250ms）再突变，脉动就成了"阶梯状"而不是
  // 平滑衰减 —— 这一点有实测数据佐证（120BPM 下每 40ms 采样 --pulse，出现
  // `0.72 0.72 0.72 0.72 0.72 0.72 0.08` 这种连续同值）。
  // 解法：把每次 `currentTime` 真正变化的时刻记为锚点，两次更新之间用 `performance.now()` 的实际
  // 流逝量把播放位置推进下去，从而每帧都得到不同的、连续的时间值。
  #anchorAudioMs = -1   // 锚点处的音轨位置
  #anchorPerfMs = 0     // 锚点建立时的 performance.now()
  #lastSeenAudioMs = -1 // 上一帧读到的原始 currentTime，用来检测"它是否真的变了"

  /** 把 4Hz 的 `currentTime` 平滑成每帧连续的音轨时间。 */
  #extrapolatedTrackMs(): number {
    const rawMs = previewPlayer.currentTime * 1000
    const perfNow = performance.now()

    if (rawMs !== this.#lastSeenAudioMs) {
      // 拿到一个新的权威读数（正常前进、或用户 seek 造成的跳变）：重设锚点。
      // seek 天然被这一支覆盖，不需要额外处理。
      this.#lastSeenAudioMs = rawMs
      this.#anchorAudioMs = rawMs
      this.#anchorPerfMs = perfNow
      return rawMs
    }

    if (this.#anchorAudioMs < 0) return rawMs

    // 外推量设上限：万一 timeupdate 长时间不来（标签页被节流、音频卡顿），宁可让相位停住，
    // 也不要一路推到与真实播放位置严重脱节的地方。250ms 约等于两个 timeupdate 周期。
    const elapsed = Math.min(perfNow - this.#anchorPerfMs, 250)
    return this.#anchorAudioMs + elapsed
  }

  #resetExtrapolation(): void {
    this.#anchorAudioMs = -1
    this.#anchorPerfMs = 0
    this.#lastSeenAudioMs = -1
  }

  #tick = (): void => {
    const track = previewPlayer.current
    const points = track?.beatmap?.timingPoints
    if (track && points && points.length > 0 && previewPlayer.isPlaying) {
      const nowMs = this.#extrapolatedTrackMs()
      const tp = activeUninherited(points, nowMs)
      if (tp && tp.beatLength > 0) {
        const beatMs = tp.beatLength
        const sinceStart = nowMs - tp.time
        const beatIndex = Math.floor(sinceStart / beatMs)
        const phase = ((sinceStart % beatMs) + beatMs) % beatMs / beatMs

        this.#bpm = 60000 / beatMs
        this.#phase = phase
        this.#beat = beatIndex
        this.#kiai = kiaiAt(points, nowMs)
        this.#active = true

        // 踩到新的一拍就把 pulse 打满，其余时间按拍长衰减。指数衰减比线性更像"敲击"。
        if (beatIndex !== this.#lastBeatIndex) {
          this.#lastBeatIndex = beatIndex
          this.#pulse = 1
        } else {
          this.#pulse = Math.max(0, Math.exp(-4.2 * phase))
        }
      }
    } else if (this.#active) {
      // 音乐停了（暂停/切歌/停止）：立刻作废外推锚点。否则恢复播放时会拿一个陈旧的
      // performance.now() 基准去算流逝量，直接顶到 250ms 上限，造成一次可见的相位跳跃。
      this.#resetExtrapolation()
      // 让脉动平滑归零，而不是突然定格在半路。
      this.#pulse *= 0.88
      if (this.#pulse < 0.01) {
        this.#pulse = 0
        this.#active = false
        this.#kiai = false
        this.#bpm = 0
        this.#lastBeatIndex = -1
      }
    }

    this.#raf = requestAnimationFrame(this.#tick)
  }

  /** 在组件的 $effect 里调用，返回清理函数。用引用计数管理 rAF：只要还有任何一个屏在消费
   *  节拍，循环就继续；全都卸载了就停掉，不让隐藏的界面白白烧 CPU。 */
  attach(): () => void {
    this.#consumers++
    if (this.#consumers === 1) this.#raf = requestAnimationFrame(this.#tick)
    return () => {
      this.#consumers--
      if (this.#consumers === 0) {
        cancelAnimationFrame(this.#raf)
        this.#raf = 0
      }
    }
  }
}

/** 全站唯一的节拍同步实例。 */
export const beatSync = new BeatSyncStore()
