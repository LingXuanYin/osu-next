import type { Page } from '@playwright/test'

// 24f 号票：往页面里注入主线程停顿（忙等）——两种用途，都不改任何产品代码。
//
//   1. `installLoopStallProbe`：在游玩主循环（`Gameplay.svelte` 的 `loop()`）**内部**、`advanceMutedMetronome()`
//      之后的位置忙等一次。这是开局第一帧渲染慢的真实形状：节拍器那一拍是在 `loop()` 前半段排定的，
//      紧跟着的渲染把主线程占住。注入点是 `renderer.render(ruleset, ...)` 读 `ruleset.circleStates` 的那一次
//      读取——`OsuRuleset.circleStates` 是原型上的 getter，这里在 ruleset **实例**上盖一个同名 getter
//      （`window.__owGameplayRuleset()` 是已有的测试钩子，24d 同样用它读 `lastDeliveryKeyMs`）。
//      忙等发生在 `loop()` 返回之前，所以 `playMetronomeClick` 里任何走 promise 续体的 `start()` 都被它
//      挡在后面——这正是要区分的东西。
//   2. `installStallLoadFromEnv`：24d `:139` 的稳定性复跑用。环境变量 `OW_24F_STALL_LOAD` 没设时什么也不做
//      （24d 的行为与改动前完全一致）；设了就在游玩期间按固定种子的伪随机间隔、用 `setTimeout` 任务忙等，
//      造"单槽内注入停顿的负载"（票面 2026-10-07 对账：取代 ≥4 道并发）。
//
// init 脚本是模板字符串：除了注入配置用的 `JSON.stringify` 插值之外，里面不得出现反引号、美元符加花括号、
// 反斜杠（和 `trackTime.ts` 的 init 脚本同一条规矩）。

export interface LoopStallProbeConfig {
  /** `start`：第一个被记录的主循环帧之后立刻忙等；`mid`：稳态里，下一个拍点落在目标距离带之内的那一帧之后忙等。
   *  距离带有两种写法（二选一）：固定的 [aheadLoMs, aheadHiMs]；或相对窗口的写法（见 `hiFloorMs`）。 */
  mode: 'start' | 'mid'
  /** 忙等时长（ms）。 */
  stallMs: number
  /** `mid` 模式：拍长与时序点偏移，用来算"下一个拍点还有多远"。 */
  beatLengthMs?: number
  timingOffsetMs?: number
  /** `mid` 模式：至少记录过这么多帧、谱面时间不早于这个值才允许触发（避开开局瞬态）。 */
  minFrames?: number
  minTrackMs?: number
  aheadLoMs?: number
  aheadHiMs?: number
  /** `mid` 模式的相对窗口写法（给了它就忽略 aheadLoMs/aheadHiMs）。设 L = 产品此刻真正用的输出延迟（ms）——
   *  `window.__owGameplayClockOutputLatencyMs()` 读到的 `clock.outputLatencyMs`（构造/`play()`/确认过的 statechange 时锁存），
   *  不是 `AudioContext.outputLatency` 的实时读数（浏览器里实时读数会在 40~72ms 之间跳，用它算窗口会让探针停在产品
   *  根本不会排的距离上：24f 复跑的那条红）；钩子读不到时才退回实时读数，并在记录里把 `latchedOutputLatencyMs` 留成 null（spec 会因此失败）。
   *  `oldWindow` = 2 × 最近 3 个主循环步长的最大值 + L × rate（24f 之前的前瞻窗口，24d 的 `LOOKAHEAD_FRAME_MULTIPLIER`），
   *  新窗口 = `hiFloorMs` + L × rate（24f 的下限窗口，`hiFloorMs` 传 `lookaheadFloorMs(rate)`）。只在
   *  `oldWindow + loMarginMs < ahead <= hiFloorMs + L × rate - hiMarginMs` 时触发——即「旧窗口接不住、新窗口接得住」那一段，
   *  且旧窗口取的是这一帧自己看到的值（偶发的大步长会把它抬高，那时就不触发），所以触发时旧代码必然排不上。
   *  L 乘 rate：两个窗口都在谱面 ms 的时间轴上，L 是真实 ms（D352；产品阈值 `lookahead + outputLatencyMs × rate`，`src/mods/metronome.ts` `outputLatencyWindowMs`）。 */
  hiFloorMs?: number
  loMarginMs?: number
  hiMarginMs?: number
  /** 这一局的播放速率（谱面 ms / 真实 ms），只用来把 L 换成谱面 ms；缺省 1。 */
  rate?: number
}

export interface LoopStallProbeFrame {
  /** `performance.now()`。 */
  perf: number
  /** 这一次主循环 `advance()` 用的谱面时间 = `ruleset.lastDeliveryKeyMs`，与 `advanceMetronome` 的 `timeMs` 同源。 */
  track: number
  /** `AudioContext.currentTime`（秒）。 */
  ctx: number | null
}

export interface LoopStallProbeData {
  cfg: LoopStallProbeConfig
  armed: boolean
  hooked: boolean
  hookError: string | null
  fired: boolean
  /** 主音轨 `start()` 那一刻的 `performance.now()`。 */
  playPerf: number | null
  frames: LoopStallProbeFrame[]
  stall: {
    frameIndex: number
    trackMs: number
    aheadMs: number | null
    perfStart: number
    perfEnd: number
    ctxStart: number | null
    ctxEnd: number | null
    /** 产品用的（锁存的）输出延迟 ms，`window.__owGameplayClockOutputLatencyMs()`；钩子不存在时 null。几何判据与窗口都用它。 */
    latchedOutputLatencyMs: number | null
    /** 同一帧读到的 `AudioContext.outputLatency * 1000`，只用于记录两者之差。 */
    liveOutputLatencyMs: number | null
    oldWindowMs: number | null
    newWindowMs: number | null
  } | null
}

/** 必须在 `page.goto` 之前、`installTrackTimeCapture(page)` 之后调用（要用它装的 `window.__owAudioContext`）。 */
export async function installLoopStallProbe(page: Page, cfg: LoopStallProbeConfig): Promise<void> {
  await page.addInitScript(`(function () {
    var CFG = ${JSON.stringify(cfg)};
    var P = { cfg: CFG, armed: false, hooked: false, hookError: null, fired: false, playPerf: null, frames: [], stall: null };
    window.__ow24fProbe = P;
    function busyWait(ms) {
      var end = performance.now() + ms;
      while (performance.now() < end) {}
    }
    function nextBoundaryAfter(t) {
      var bl = CFG.beatLengthMs;
      var off = CFG.timingOffsetMs || 0;
      return off + (Math.floor((t - off) / bl) + 1) * bl;
    }
    function onRender(rs) {
      var t = rs.lastDeliveryKeyMs;
      if (typeof t !== 'number') return;
      var frames = P.frames;
      var last = frames.length ? frames[frames.length - 1] : null;
      if (last && last.track === t) return;
      var ctx = window.__owAudioContext;
      frames.push({ perf: performance.now(), track: t, ctx: ctx ? ctx.currentTime : null });
      if (P.fired) return;
      var doStall = false;
      var ahead = null;
      var oldWindow = null;
      var newWindow = null;
      var liveLatencyMs = ctx && typeof ctx.outputLatency === 'number' ? ctx.outputLatency * 1000 : null;
      var latchedLatencyMs = typeof window.__owGameplayClockOutputLatencyMs === 'function' ? window.__owGameplayClockOutputLatencyMs() : null;
      if (typeof latchedLatencyMs !== 'number') latchedLatencyMs = null;
      var latencyMs = latchedLatencyMs !== null ? latchedLatencyMs : (liveLatencyMs !== null ? liveLatencyMs : 0);
      if (CFG.mode === 'start') {
        doStall = frames.length === 1;
      } else if (frames.length > (CFG.minFrames || 0) && t >= (CFG.minTrackMs || 0)) {
        ahead = nextBoundaryAfter(t) - t;
        if (typeof CFG.hiFloorMs === 'number') {
          if (frames.length >= 4) {
            var maxStep = 0;
            for (var k = frames.length - 3; k < frames.length; k++) {
              var step = frames[k].track - frames[k - 1].track;
              if (step > maxStep) maxStep = step;
            }
            var latencyWindowMs = latencyMs * (CFG.rate || 1);
            oldWindow = 2 * maxStep + latencyWindowMs;
            newWindow = CFG.hiFloorMs + latencyWindowMs;
            doStall = ahead > oldWindow + (CFG.loMarginMs || 0) && ahead <= newWindow - (CFG.hiMarginMs || 0);
          }
        } else {
          doStall = ahead >= CFG.aheadLoMs && ahead <= CFG.aheadHiMs;
        }
      }
      if (!doStall) return;
      P.fired = true;
      var perfStart = performance.now();
      var ctxStart = ctx ? ctx.currentTime : null;
      busyWait(CFG.stallMs);
      P.stall = {
        frameIndex: frames.length - 1,
        trackMs: t,
        aheadMs: ahead,
        perfStart: perfStart,
        perfEnd: performance.now(),
        ctxStart: ctxStart,
        ctxEnd: ctx ? ctx.currentTime : null,
        latchedOutputLatencyMs: latchedLatencyMs,
        liveOutputLatencyMs: liveLatencyMs,
        oldWindowMs: oldWindow,
        newWindowMs: newWindow,
      };
    }
    function hook(rs) {
      var proto = Object.getPrototypeOf(rs);
      var desc = null;
      while (proto && !desc) {
        desc = Object.getOwnPropertyDescriptor(proto, 'circleStates');
        proto = Object.getPrototypeOf(proto);
      }
      if (!desc || !desc.get) {
        P.hookError = 'circleStates getter not found on the ruleset prototype chain';
        return;
      }
      Object.defineProperty(rs, 'circleStates', {
        configurable: true,
        get: function () {
          onRender(rs);
          return desc.get.call(rs);
        },
      });
      P.hooked = true;
    }
    var nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function () {
      if (!P.armed && this.buffer && this.buffer.duration >= 1) {
        var rs = typeof window.__owGameplayRuleset === 'function' ? window.__owGameplayRuleset() : null;
        if (rs) {
          P.armed = true;
          P.playPerf = performance.now();
          hook(rs);
        }
      }
      return nativeStart.apply(this, arguments);
    };
  })();`)
}

export async function readLoopStallProbe(page: Page): Promise<LoopStallProbeData> {
  const data = await page.evaluate(() => (window as unknown as { __ow24fProbe?: LoopStallProbeData }).__ow24fProbe ?? null)
  if (!data) throw new Error('readLoopStallProbe：页面里没有 __ow24fProbe——installLoopStallProbe 没有在导航前调用？')
  return data
}

// -------------------------------------------------------------------------------------------

export interface StallLoadConfig {
  minMs: number
  maxMs: number
  periodMinMs: number
  periodMaxMs: number
  seed: number
}

/** `OW_24F_STALL_LOAD` = `minMs,maxMs,periodMinMs,periodMaxMs,seed`，例如 `30,90,250,700,1`。未设返回 null。 */
export function stallLoadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StallLoadConfig | null {
  const raw = env.OW_24F_STALL_LOAD
  if (!raw) return null
  const parts = raw.split(',').map((x) => Number(x.trim()))
  if (parts.length !== 5 || parts.some((x) => !Number.isFinite(x))) {
    throw new Error(`OW_24F_STALL_LOAD 要是 minMs,maxMs,periodMinMs,periodMaxMs,seed 五个数字，收到：${raw}`)
  }
  const [minMs, maxMs, periodMinMs, periodMaxMs, seed] = parts as [number, number, number, number, number]
  if (minMs < 0 || maxMs < minMs || periodMinMs <= 0 || periodMaxMs < periodMinMs) {
    throw new Error(`OW_24F_STALL_LOAD 取值不合法：${raw}`)
  }
  return { minMs, maxMs, periodMinMs, periodMaxMs, seed }
}

/**
 * 环境变量 `OW_24F_STALL_LOAD` 没设时是 no-op（返回 false）。设了就装一个只在游玩期间（`__owGameplayRuleset()`
 * 非 null）运转的停顿源：每隔 [periodMin, periodMax] 的伪随机间隔，用 `setTimeout` 任务忙等 [min, max] ms。
 * 种子固定，同一个种子在同一台机器上给出同一串停顿长度（间隔里的真实调度抖动除外）。
 * 必须在 `page.goto` 之前调用。
 */
export async function installStallLoadFromEnv(page: Page): Promise<boolean> {
  const cfg = stallLoadConfigFromEnv()
  if (!cfg) return false
  await page.addInitScript(`(function () {
    var C = ${JSON.stringify(cfg)};
    var seed = C.seed >>> 0;
    function rnd() {
      seed = (seed + 0x6D2B79F5) >>> 0;
      var t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    var S = { cfg: C, count: 0, totalMs: 0, maxMs: 0, lengths: [] };
    window.__ow24fLoad = S;
    function inGameplay() {
      return typeof window.__owGameplayRuleset === 'function' && !!window.__owGameplayRuleset();
    }
    function busyWait(ms) {
      var end = performance.now() + ms;
      while (performance.now() < end) {}
    }
    function schedule() {
      var wait = C.periodMinMs + rnd() * (C.periodMaxMs - C.periodMinMs);
      setTimeout(function () {
        if (inGameplay()) {
          var ms = C.minMs + rnd() * (C.maxMs - C.minMs);
          var t0 = performance.now();
          busyWait(ms);
          var spent = performance.now() - t0;
          S.count++;
          S.totalMs += spent;
          if (spent > S.maxMs) S.maxMs = spent;
          if (S.lengths.length < 200) S.lengths.push(Math.round(spent));
        }
        schedule();
      }, wait);
    }
    schedule();
  })();`)
  return true
}

/** 把页面里 `__ow24fLoad` 的统计打到测试输出，供稳定性复跑留证据。没装停顿源时什么也不做。 */
export async function reportStallLoad(page: Page, label: string): Promise<void> {
  if (!stallLoadConfigFromEnv()) return
  const stats = await page.evaluate(() => (window as unknown as { __ow24fLoad?: unknown }).__ow24fLoad ?? null)
  console.log(`[24F-STALL-LOAD] ${label} ${JSON.stringify(stats)}`)
}

// -------------------------------------------------------------------------------------------

export interface SlowMetronomeDecodeData {
  /** 当前生效的延迟（ms）；0 = 不延迟。测试在点「开始」之前设，避免影响选歌页自己的音效解码。 */
  delayMs: number
  /** 被延迟的节拍器点击音解码次数。 */
  delayed: number
  /** 最近一次被延迟的解码「交还给调用方」那一刻的 `performance.now()`。 */
  resolvedPerf: number | null
  /** `failClick`：节拍器点击音的解码被注入失败的次数。 */
  failed: number
}

/**
 * 24f：让节拍器点击音（解码出来时长 60ms 的那一份，`SamplePlayer.ts` 的 `metronomeClickSpec()`）的
 * `decodeAudioData` 变慢（`delayMs`）或失败（`failClick`），用来在真实浏览器里确定性地走到「起播要不要等预热」
 * 这个竞态的两侧：
 *   - 变慢：解码在起播时还没回来。要等预热的实现（`await metronomeWarm`）会把起播推迟到解码交还之后；
 *     不等的实现起播时 buffer 仍是空，第 1 拍走异步路径、迟到。
 *   - 失败：`decodeAudioData` 对这份点击音拒绝。开局不得被卡住，原因与谱面要写进 `console.warn`。
 * 必须在 `page.goto` 之前调用；延迟/失败由 `window.__ow24fSlowDecode` 上的字段在运行期开关。
 * 识别节拍器点击音：失败模式在 `decodeAudioData` 调用时只能看到字节数，用「小于 20000 字节」识别（同 24d 的
 * `installDecodeInFlightPauseTrigger`）；变慢模式在解码完成后用 `duration` ≈ 0.06 识别。
 */
export async function installSlowMetronomeDecode(page: Page): Promise<void> {
  await page.addInitScript(`(function () {
    var D = { delayMs: 0, failClick: false, delayed: 0, resolvedPerf: null, failed: 0 };
    window.__ow24fSlowDecode = D;
    var nativeDecode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (buf) {
      var len = buf ? buf.byteLength : 0;
      if (D.failClick && len > 0 && len < 20000) {
        D.failed++;
        return Promise.reject(new Error('24f injected decodeAudioData failure'));
      }
      var p = nativeDecode.apply(this, arguments);
      return p.then(function (value) {
        if (D.delayMs > 0 && value && Math.abs(value.duration - 0.06) < 0.001) {
          D.delayed++;
          return new Promise(function (resolve) {
            setTimeout(function () {
              D.resolvedPerf = performance.now();
              resolve(value);
            }, D.delayMs);
          });
        }
        return value;
      });
    };
  })();`)
}

export async function setSlowMetronomeDecode(page: Page, patch: { delayMs?: number; failClick?: boolean }): Promise<void> {
  await page.evaluate((p) => {
    const D = (window as unknown as { __ow24fSlowDecode: { delayMs: number; failClick: boolean } }).__ow24fSlowDecode
    if (p.delayMs !== undefined) D.delayMs = p.delayMs
    if (p.failClick !== undefined) D.failClick = p.failClick
  }, patch)
}

export async function readSlowMetronomeDecode(page: Page): Promise<SlowMetronomeDecodeData> {
  const data = await page.evaluate(() => (window as unknown as { __ow24fSlowDecode?: SlowMetronomeDecodeData }).__ow24fSlowDecode ?? null)
  if (!data) throw new Error('readSlowMetronomeDecode：页面里没有 __ow24fSlowDecode——installSlowMetronomeDecode 没有在导航前调用？')
  return data
}
