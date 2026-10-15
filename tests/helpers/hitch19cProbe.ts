import type { Page } from '@playwright/test'

// 19c 号票：「本局第一次判定发声时的帧停顿」测量探针。只读：不改任何产品行为，只在页面脚本之前把几个 Web Audio
// 入口包一层记时，并在页面里记 rAF 间隔。全部时刻都用同一个时基 `performance.now()`。
//
// 记录的五路（对应第一阶段设计的测量方案）：
//   1. `BaseAudioContext.prototype.decodeAudioData`：调用时刻、同步返回时刻、完成时刻、输入字节数、WAV 头里的采样率、
//      输出缓冲的采样率/时长/长度、调用时的 `ctx.sampleRate`/`ctx.state`、调用时已经在飞的解码数；
//   2. `AudioBufferSourceNode.prototype.start`：前后时刻、缓冲时长/采样率、是否循环；
//   3. 节点创建（`createGain`/`createStereoPanner`/`createBufferSource`）：只记同步耗时 ≥ 0.5ms 的；
//   4. `longtask` 条目；
//   5. 独立的 rAF 采样器：每帧一条（rAF 回调进入时的 `performance.now()`）。
// 另外拦住 `window.__owHitSoundLog` 的赋值，记下「第一次带采样的判定/按键事件」进入 `handleRulesetSound` 的时刻
// （`Gameplay.svelte`）——这就是本局第一次要发打击音的时刻 tJudge。
//
// 必须在 `page.goto` 之前、`installTrackTimeCapture(page)` 之后调用（链式包装 `AudioBufferSourceNode.prototype.start`，
// 不顶掉它）。init 脚本用函数形式交给 Playwright，不是模板字符串。

export interface HitchDecodeRecord {
  id: number
  tCall: number
  tReturn: number | null
  tDone: number | null
  bytes: number
  /** WAV 头（RIFF/WAVE）里的采样率；不是 WAV 为 null。 */
  srcRate: number | null
  outRate: number | null
  outDur: number | null
  outLen: number | null
  ctxRate: number
  ctxState: string
  /** 发起这次解码时还没完成的解码数（不含自己）。 */
  inFlightAtCall: number
  failed: string | null
}

export interface HitchStartRecord {
  t0: number
  t1: number | null
  dur: number
  rate: number
  loop: boolean
  when: number | null
}

export interface HitchNodeRecord {
  kind: string
  t: number
  ms: number
}

export interface HitchLongTask {
  start: number
  dur: number
}

export interface HitchProbeData {
  decodes: HitchDecodeRecord[]
  starts: HitchStartRecord[]
  nodes: HitchNodeRecord[]
  longtasks: HitchLongTask[]
  /** rAF 回调进入时刻（performance.now()），按帧顺序。 */
  raf: number[]
  /** 第一次带采样名的 `__owHitSoundLog` 事件进入时刻；没有为 null。 */
  tJudge: number | null
  /** 同一事件的 kind。 */
  judgeKind: string | null
  /** 每个带采样名的 `__owHitSoundLog` 事件：时刻、kind、采样名（本局第一次/后续判定的对照用）。 */
  hitSoundEvents: Array<{ t: number; kind: string; names: string[] }>
  /** `__owHitSoundLog` 的全部事件，含不发声的（miss 的 `judgement` 事件采样为空）。 */
  allEvents: Array<{ t: number; kind: string; names: string[] }>
  ctx: { sampleRate: number; baseLatency: number; outputLatency: number | null; state: string } | null
}

export interface HitchProbeOptions {
  /** 只装 rAF 采样器与判定时刻钩子，不包 decodeAudioData/start/节点创建/longtask——控制「探针本身会不会改变现象」。 */
  rafOnly?: boolean
  /** 把输入字节数 <= `delayMaxBytes` 的 `decodeAudioData` 结果拖慢 `delayMs` 再交给调用方（只拖打击音与断连音，主音轨的 WAV 远大于它）。 */
  delayMs?: number
  delayMaxBytes?: number
  /** 输入字节数 <= `failMaxBytes` 的 `decodeAudioData` 一律异步 reject（注入「采样解码失败」）。主音轨不受影响。 */
  failMaxBytes?: number
}

export async function installHitchProbe(page: Page, opts: HitchProbeOptions = {}): Promise<void> {
  await page.addInitScript((cfg: HitchProbeOptions) => {
    const P = {
      decodes: [] as HitchDecodeRecord[],
      starts: [] as HitchStartRecord[],
      nodes: [] as HitchNodeRecord[],
      longtasks: [] as HitchLongTask[],
      rafBuf: new Float64Array(40000),
      rafN: 0,
      tJudge: null as number | null,
      judgeKind: null as string | null,
      hitSoundEvents: [] as Array<{ t: number; kind: string; names: string[] }>,
      allEvents: [] as Array<{ t: number; kind: string; names: string[] }>,
    }
    ;(window as unknown as { __ow19cProbe: unknown }).__ow19cProbe = P

    if (!cfg.rafOnly) {
      // ---- 1. decodeAudioData ----
      const BAC = window.BaseAudioContext.prototype
      const nativeDecode = BAC.decodeAudioData
      let inFlight = 0
      BAC.decodeAudioData = function (this: BaseAudioContext, buf: ArrayBuffer) {
        const rec: HitchDecodeRecord = {
          id: P.decodes.length,
          tCall: performance.now(),
          tReturn: null,
          tDone: null,
          bytes: buf ? buf.byteLength : -1,
          srcRate: null,
          outRate: null,
          outDur: null,
          outLen: null,
          ctxRate: this.sampleRate,
          ctxState: this.state,
          inFlightAtCall: inFlight,
          failed: null,
        }
        try {
          const dv = new DataView(buf)
          // 'RIFF' = 0x52494646，'WAVE' = 0x57415645（大端读）；采样率在字节 24..27（小端）。
          if (dv.getUint32(0, false) === 0x52494646 && dv.getUint32(8, false) === 0x57415645) rec.srcRate = dv.getUint32(24, true)
        } catch {
          // 不是 WAV 或已经被 detach：srcRate 保持 null。
        }
        P.decodes.push(rec)
        inFlight++
        const injectedFail = (cfg.failMaxBytes ?? 0) > 0 && rec.bytes >= 0 && rec.bytes <= (cfg.failMaxBytes ?? 0)
        let p: Promise<AudioBuffer>
        if (injectedFail) {
          p = Promise.reject(new Error('19c injected decode failure'))
        } else {
          // eslint-disable-next-line prefer-rest-params
          p = (nativeDecode as (...a: unknown[]) => Promise<AudioBuffer>).apply(this, arguments as unknown as unknown[])
          const delayMs = cfg.delayMs ?? 0
          if (delayMs > 0 && rec.bytes >= 0 && rec.bytes <= (cfg.delayMaxBytes ?? 0)) {
            p = p.then((v) => new Promise<AudioBuffer>((resolve) => setTimeout(() => resolve(v), delayMs)))
          }
        }
        rec.tReturn = performance.now()
        p.then(
          (v) => {
            rec.tDone = performance.now()
            rec.outRate = v.sampleRate
            rec.outDur = v.duration
            rec.outLen = v.length
            inFlight--
          },
          (e) => {
            rec.tDone = performance.now()
            rec.failed = String(e)
            inFlight--
          },
        )
        return p
      } as typeof BAC.decodeAudioData

      // ---- 2. AudioBufferSourceNode.start ----
      const ABS = window.AudioBufferSourceNode.prototype
      const nativeStart = ABS.start
      ABS.start = function (this: AudioBufferSourceNode, when?: number, offset?: number, duration?: number) {
        const rec: HitchStartRecord = {
          t0: performance.now(),
          t1: null,
          dur: this.buffer ? this.buffer.duration : 0,
          rate: this.buffer ? this.buffer.sampleRate : 0,
          loop: this.loop,
          when: typeof when === 'number' ? when : null,
        }
        P.starts.push(rec)
        const r = nativeStart.call(this, when as number, offset as number, duration as number)
        rec.t1 = performance.now()
        return r
      }

      // ---- 3. 节点创建 ----
      for (const kind of ['createGain', 'createStereoPanner', 'createBufferSource'] as const) {
        const native = BAC[kind] as (...a: unknown[]) => unknown
        ;(BAC as unknown as Record<string, unknown>)[kind] = function (this: BaseAudioContext) {
          const t = performance.now()
          // eslint-disable-next-line prefer-rest-params
          const r = native.apply(this, arguments as unknown as unknown[])
          const ms = performance.now() - t
          if (ms >= 0.5 && P.nodes.length < 300) P.nodes.push({ kind, t, ms })
          return r
        }
      }

      // ---- 4. longtask ----
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) P.longtasks.push({ start: e.startTime, dur: e.duration })
        }).observe({ type: 'longtask', buffered: true })
      } catch {
        // 不支持 longtask：留空，报告里写明。
      }

    }

    // ---- 5. rAF 采样器 ----
    const tick = (): void => {
      if (P.rafN < P.rafBuf.length) P.rafBuf[P.rafN++] = performance.now()
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)

    // ---- 判定时刻：拦 window.__owHitSoundLog 的赋值（Gameplay.svelte 无条件赋 []，卸载时 delete）----
    let log: unknown
    Object.defineProperty(window, '__owHitSoundLog', {
      configurable: true,
      enumerable: true,
      get: () => log,
      set: (v: unknown) => {
        log = v
        if (!Array.isArray(v)) return
        const nativePush = v.push
        v.push = function (this: unknown[], ...items: Array<{ kind?: string; sampleNames?: string[] }>) {
          const t = performance.now()
          for (const e of items) {
            if (e && Array.isArray(e.sampleNames)) P.allEvents.push({ t, kind: String(e.kind), names: [...e.sampleNames] })
            if (e && Array.isArray(e.sampleNames) && e.sampleNames.length > 0) {
              P.hitSoundEvents.push({ t, kind: String(e.kind), names: [...e.sampleNames] })
              if (P.tJudge === null) {
                P.tJudge = t
                P.judgeKind = String(e.kind)
              }
            }
          }
          return nativePush.apply(this, items)
        }
      },
    })
  }, opts)
}

export async function readHitchProbe(page: Page): Promise<HitchProbeData> {
  const out = await page.evaluate(() => {
    const P = (window as unknown as { __ow19cProbe?: Record<string, unknown> & { rafBuf: Float64Array; rafN: number } }).__ow19cProbe
    if (!P) return null
    const ctx = (window as unknown as { __owAudioContext?: AudioContext }).__owAudioContext
    return {
      decodes: P.decodes,
      starts: P.starts,
      nodes: P.nodes,
      longtasks: P.longtasks,
      raf: Array.from(P.rafBuf.subarray(0, P.rafN)),
      tJudge: P.tJudge,
      judgeKind: P.judgeKind,
      hitSoundEvents: P.hitSoundEvents,
      allEvents: P.allEvents,
      ctx: ctx
        ? {
            sampleRate: ctx.sampleRate,
            baseLatency: ctx.baseLatency,
            outputLatency: typeof ctx.outputLatency === 'number' ? ctx.outputLatency : null,
            state: ctx.state,
          }
        : null,
    }
  })
  if (!out) throw new Error('readHitchProbe：页面里没有 __ow19cProbe——installHitchProbe 没有在导航前调用？')
  return out as unknown as HitchProbeData
}

// ---------------------------------------------------------------------------------------------
// 分析（纯函数，Node 侧）
// ---------------------------------------------------------------------------------------------

/** 主音轨起播时刻：第一个 `buffer.duration >= 1` 的 `start()`（一次性打击音最长 260ms）。 */
export function mainTrackStart(d: HitchProbeData): HitchStartRecord | null {
  return d.starts.find((s) => s.dur >= 1 && !s.loop) ?? null
}

/** 某个时刻之后第一个一次性打击音 `start()`（非循环、时长 < 1s）。 */
export function firstHitSoundStart(d: HitchProbeData, afterMs: number | null = d.tJudge): HitchStartRecord | null {
  if (afterMs === null) return null
  return d.starts.find((s) => s.t0 >= afterMs && s.dur < 1 && !s.loop) ?? null
}

export interface HitchWindow {
  /** 窗口内最大的 rAF 间隔（ms）。 */
  maxGapMs: number
  /** 这个最大间隔的两端时刻。 */
  gapFrom: number
  gapTo: number
  /** 稳态基线：[tPlay+600, tJudge-300] 内 rAF 间隔的中位数（ms）；样本不足为 null。 */
  baselineMedianMs: number | null
  /** 稳态基线内的最大间隔（ms）——判「卡顿」与「平时就有」是否分得开。 */
  baselineMaxMs: number | null
  baselineN: number
}

/** 取 centreMs（缺省 tJudge）前后的 rAF 间隔：间隔 [r(i), r(i+1)] 满足 r(i+1) >= centre - 50 且 r(i) <= centre + 400。 */
export function hitchWindow(d: HitchProbeData, centreMs: number | null = d.tJudge): HitchWindow | null {
  if (centreMs === null) return null
  const start = mainTrackStart(d)
  if (!start) return null
  const r = d.raf
  let maxGap = -1
  let from = 0
  let to = 0
  const base: number[] = []
  for (let i = 0; i + 1 < r.length; i++) {
    const gap = r[i + 1]! - r[i]!
    if (r[i + 1]! >= centreMs - 50 && r[i]! <= centreMs + 400) {
      if (gap > maxGap) {
        maxGap = gap
        from = r[i]!
        to = r[i + 1]!
      }
    } else if (r[i]! >= start.t0 + 600 && r[i + 1]! <= centreMs - 300) {
      base.push(gap)
    }
  }
  if (maxGap < 0) return null
  base.sort((a, b) => a - b)
  return {
    maxGapMs: maxGap,
    gapFrom: from,
    gapTo: to,
    baselineMedianMs: base.length >= 5 ? base[Math.floor(base.length / 2)]! : null,
    baselineMaxMs: base.length >= 5 ? base[base.length - 1]! : null,
    baselineN: base.length,
  }
}

/** 窗口内重叠的探针记录——归因用。窗口 = 最大间隔的两端各外扩 20ms。 */
export function attributeStall(d: HitchProbeData, w: HitchWindow) {
  const lo = w.gapFrom - 20
  const hi = w.gapTo + 20
  const overlap = (a: number, b: number | null) => a <= hi && (b === null ? true : b >= lo)
  return {
    decodesInWindow: d.decodes.filter((x) => overlap(x.tCall, x.tDone)),
    startsInWindow: d.starts.filter((s) => s.t0 <= hi && (s.t1 ?? s.t0) >= lo),
    nodesInWindow: d.nodes.filter((n) => n.t >= lo - 1 && n.t <= hi),
    longtasksInWindow: d.longtasks.filter((l) => l.start <= hi && l.start + l.dur >= lo),
  }
}

/** 本局断连音的 `start()`：起播之后、非循环、时长 0.25~0.27s（`comboBreakFallbackSpec` 是 260ms；打击音最长 220ms）。 */
export function comboBreakStarts(d: HitchProbeData): HitchStartRecord[] {
  const play = mainTrackStart(d)
  if (!play) return []
  return d.starts.filter((st) => st.t0 > play.t0 && !st.loop && st.dur >= 0.25 && st.dur <= 0.27)
}

/** 解码调用发生在主音轨起播之后的次数（起播前预热做到位时应为 0）。 */
export function decodesAfterPlay(d: HitchProbeData): HitchDecodeRecord[] {
  const play = mainTrackStart(d)
  if (!play) return []
  return d.decodes.filter((x) => x.tCall > play.t0)
}

/** 输出时长 < 1s 的解码（打击音/断连音；主音轨 12s）。 */
export function shortDecodes(d: HitchProbeData): HitchDecodeRecord[] {
  return d.decodes.filter((x) => x.outDur === null || x.outDur < 1)
}
