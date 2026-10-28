import type { TrackTimeCapture } from './trackTime.ts'

// 节拍器起播观测（从 tests/24d-clock-interpolation.spec.ts 原样抽出，24f 号票起两份 spec 共用）。
//
// 观测方法只有一种：补丁 `AudioBufferSourceNode.prototype.start`/`stop`，按 buffer 时长 ≈ 60ms 认出节拍器
// 点击（`SamplePlayer.ts` 的 `metronomeClickSpec()`），记下每一次 `start(when)` 的 `when`、调用当时的
// `ctx.currentTime`（`ctxAtCall`）与独立测试时钟读数（`helper`）。24f 的 spec 用同一份记录判断
// "第一拍是否在 Web Audio 里准点排定"，不另造第二种数拍的办法。
//
// 抽出时只做了剪切与加 `export`（`wasCancelledBeforeSounding`/`beatCensus` 是 24f 之后新增的，见各自文档），函数体、模板字符串里的 init 脚本、文档注释一个字符都没有改——
// 注释里的"上方用例头注释"指的是 24d spec 里对应用例的头注释。
//
// 依赖顺序（同 24d）：必须在 `page.goto` 之前调用，且排在 `installTrackTimeCapture(page)` 之后。

export interface MetronomeStartRecord {
  id: number
  whenSec: number
  ctxAtCall: number
  helper: number | null
}
export interface MetronomeStopRecord {
  id: number
  ctxAtCall: number
}

/** 把 `rawMs` 对齐到绝对相位 0、间距 `gridMs` 的最近网格点——纯 raw 坐标系操作，不牵涉
 *  outputLatency，见上方用例头注释「绝对相位 0」一节。 */
export function nearestGridRawMs(rawMs: number, gridMs: number): number {
  return gridMs * Math.round(rawMs / gridMs)
}

/** `rawTrackTimeMsFromAnchors` 的代数逆——给定目标 raw 位置，求它在哪个 AudioContext 时刻出现。
 *  夹具全程 1x 不变速/不 seek，`rateAnchors` 恒只有一段，不需要"落在哪一段"的搜索。 */
export function contextTimeAtRawTrackTime(capture: TrackTimeCapture, rawTrackTimeMs: number): number {
  const anchor = capture.rateAnchors[0]!
  const elapsedSec = (rawTrackTimeMs - anchor.anchorRawTrackTimeMs) / (1000 * anchor.rate)
  return anchor.anchorContextTimeSec + elapsedSec
}

/** 一次 `start()` 是否「在自己响之前就被 `stop()` 取消了」（暂停/seek/重开取消排定）。已经起播之后才被停的不算取消
 *  （放完不截断，见 `groupStartsByBeat`/`countTruncatedMetronomeClicks` 同一套判据：有效起播时刻 =
 *  `max(whenSec, ctxAtCall)`——`start(when<=now)` 等价立即播放）。 */
export function wasCancelledBeforeSounding(start: MetronomeStartRecord, stops: readonly MetronomeStopRecord[]): boolean {
  const stop = stops.find((x) => x.id === start.id)
  return !!stop && stop.ctxAtCall <= Math.max(start.whenSec, start.ctxAtCall)
}

export interface BeatCensus {
  /** 拍点（谱面 ms）→ 命中这一拍的、未被取消的 `start()` 条数。 */
  counts: Map<number, number>
  /** 一条也没有的拍。 */
  missing: number[]
  /** 多于一条的拍。 */
  doubled: number[]
}

/**
 * 逐拍普查（24f 号票）：对 `beatMsList` 里的每一拍数「`when` 落在这一拍的音频时刻 ±`toleranceSec` 内、且没有在自己响之前被
 * `stop()` 取消」的 `start()` 条数。契约是每一拍恰好一条。直接数每一拍，不经过两个观测点之间的计数差——后者读的是
 * 「排定」的累计数（`SamplePlayer.getMetronomeClickCount`），前瞻窗口里已排未响的下一拍会被算进读得晚的那一端
 * （24f 第 2 阶段在注入停顿负载下取证：计数差出现过 −1 与 +1，+1 不可能来自漏拍）。
 * 夹具全程 1x、不 seek，`rateAnchors` 恒只有一段（`contextTimeAtRawTrackTime` 的前提）。
 */
export function beatCensus(
  starts: readonly MetronomeStartRecord[],
  stops: readonly MetronomeStopRecord[],
  capture: TrackTimeCapture,
  beatMsList: readonly number[],
  toleranceSec = 0.0015,
): BeatCensus {
  const counts = new Map<number, number>()
  const expectedWhen = beatMsList.map((ms) => ({ ms, whenSec: contextTimeAtRawTrackTime(capture, ms) }))
  for (const s of starts) {
    if (wasCancelledBeforeSounding(s, stops)) continue
    for (const e of expectedWhen) {
      if (Math.abs(s.whenSec - e.whenSec) < toleranceSec) counts.set(e.ms, (counts.get(e.ms) ?? 0) + 1)
    }
  }
  const missing: number[] = []
  const doubled: number[] = []
  for (const ms of beatMsList) {
    const c = counts.get(ms) ?? 0
    if (c === 0) missing.push(ms)
    else if (c > 1) doubled.push(ms)
  }
  return { counts, missing, doubled }
}

/** 装上"这次 start() 是不是节拍器那一声"的识别补丁——见上方用例头注释的识别方法。必须在导航前
 *  调用（`page.addInitScript` 的要求），且应该排在 `installTrackTimeCapture(page)` 之后：这样
 *  这里拦到的 `AudioBufferSourceNode.prototype.start` 已经是 trackTime.ts patch 过的版本，两层
 *  拦截通过 `.apply()` 链式调用，互不影响。
 *
 *  24d 号票修复轮 2（核实方缺陷 3，P-double 手法移植）：同时拦截 `.stop()`，用自增 id 把
 *  同一个 source 的 start/stop 配对——不需要任何新的生产钩子（`SamplePlayer.ts` 的
 *  `getMetronomeSkippedReplayCount()` 没有接到 `window`，接一个新钩子要碰
 *  `Gameplay.svelte` 未授权的行），直接从"这个 source 是否在自己已经开始发声之后又被
 *  `.stop()` 过"这个可观测的音频行为本身判断有没有发生截断重播——与生产是否暴露计数无关。
 *
 *  24d 号票修复轮 3（核实方 P-fast/P-rate 手法移植）：每条记录额外带上调用那一刻的独立测试时钟
 *  `helper`（`__owCurrentTrackTimeMs()`）——供按拍归组统计"每一拍真正发声几次"（见
 *  `groupStartsByBeat`），不需要额外的生产钩子。 */
export async function installMetronomeStartCapture(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(`(function () {
    window.__owMetronomeStartCalls = [];
    window.__owMetronomeStopCalls = [];
    // 24d 号票修复轮 4（核实第 3 轮缺陷 1，P-resume 手法移植）：门槛默认关闭（enabled=false），
    // 用来在"第一次出现真正排到未来的节拍器 start() 调用"那一刻自动触发暂停——见
    // enableResumePauseTrigger()/P-resume 回归用例文档。
    window.__ow24ResumeGuard = { enabled: false, armed: false, triggered: false, pendingId: null, pauseCtxTime: null };
    // 24d 号票修复轮 6（核实第 5 轮缺陷 D-A spec 覆盖洞）：round 5 用 setTimeout(when-ctxAtCall+
    // offsetMs) 算一个固定延迟去触发，问题是 ctx.currentTime 在这台 headless Chromium 上以约
    // 20ms 为步长量化——固定延迟算好之后，真正触发时读到的 ctx.currentTime 可能已经因为量化多走
    // 了一截，offset 定得再小也可能已经落进"这一拍早已自然放完"的区间，round 5b 选的 25/45ms
    // 两档因此都落进了"已听到"这一档，只验出"不截断"这个代理性质、验不出"不补声"这个真正要测的
    // 性质（核实第 5 轮 M-DA-refire 变异——放完不截断但删墓碑——整份 14/14 绿，没被任何用例抓到）。
    // 改用轮询：不预先算延迟，每隔 1ms 直接读一次活的 ctx.currentTime，一旦发现它已经
    // >=这一拍的 when 就立刻触发——这样触发时刻天然紧贴 when（最多晚一个量化步长，不会像固定延迟
    // 那样"越等越可能已经错过"），配合调用方在 armDAPauseUntilInWindow() 里做的前提断言
    // （whenSec <= pauseCtxTime < whenSec + outputLatencyMs）与有界重试，才能可靠踩进"已经起播、
    // 还没被听到"这个 D-A 真正要测的窗口。armed/triggered/pendingId/pauseCtxTime 可以被
    // 调用方重置以便在同一局里对下一拍重试（见 armDAPauseUntilInWindow() 文档"有界重试"一节）。
    window.__ow24DAGuard = { enabled: false, armed: false, triggered: false, pendingId: null, pauseCtxTime: null, whenSec: null };
    // 24d 号票修复轮 5（核实第 4 轮缺陷 D-A 修法的反面验证，M-DA-hard 精确复现）：与
    // __ow24DAGuard 同一套"按 offsetMs 精确定时"手法，但触发动作是 seek（window.__owRequestSeek），
    // 不是暂停——只有精确落在"这次点击已经起播、还没自然放完"这个窗口内 seek，才能真正区分
    // "seek 完整清空"与"暂停那种放完不截断"这两种行为（起播前/已放完这两种情形下两条路径表现
    // 完全一样，见 enableSeekTrigger() 文档，第一版反面验证用例就是没注意到这点，构造出的窗口
    // 落在"早已放完"，看不出 M-DA-hard 变异)。
    window.__ow24SeekGuard = { enabled: false, armed: false, triggered: false, offsetMs: 0, seekToMs: 0, pendingId: null, seekCtxTime: null };
    var nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset) {
      var ctxTimeAtCall = this.context.currentTime;
      var duration = this.buffer ? this.buffer.duration : null;
      if (duration !== null && Math.abs(duration - 0.06) < 0.001) {
        var id = window.__owMetronomeStartCalls.length;
        this.__ow24id = id;
        var helper = window.__owCurrentTrackTimeMs ? window.__owCurrentTrackTimeMs() : null;
        window.__owMetronomeStartCalls.push({ id: id, whenSec: typeof when === 'number' ? when : ctxTimeAtCall, ctxAtCall: ctxTimeAtCall, helper: helper });
        var G = window.__ow24ResumeGuard;
        if (G.enabled && !G.armed && typeof when === 'number' && when > ctxTimeAtCall) {
          G.armed = true;
          G.pendingId = id;
          setTimeout(function () {
            var ctx = window.__owAudioContext;
            G.pauseCtxTime = ctx ? ctx.currentTime : null;
            G.triggered = true;
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
          }, 0);
        }
        var D = window.__ow24DAGuard;
        if (D.enabled && !D.armed && typeof when === 'number' && when > ctxTimeAtCall) {
          D.armed = true;
          D.pendingId = id;
          D.whenSec = when;
          var pollD = setInterval(function () {
            var ctx = window.__owAudioContext;
            var nowCtx = ctx ? ctx.currentTime : 0;
            if (nowCtx >= when) {
              clearInterval(pollD);
              D.pauseCtxTime = nowCtx;
              D.triggered = true;
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
            }
          }, 1);
        }
        var S = window.__ow24SeekGuard;
        if (S.enabled && !S.armed && typeof when === 'number' && when > ctxTimeAtCall) {
          S.armed = true;
          S.pendingId = id;
          var seekDelayMs = Math.max(0, (when - ctxTimeAtCall) * 1000 + S.offsetMs);
          setTimeout(function () {
            // 24d 号票修复轮 5（云端复测坐实，与 pauseCtxTime 同一个道理）：seekCtxTime 必须在
            // 派发 seek 的同一个同步回调里读，不能靠调用方后续再发一次 page.evaluate() 去读——
            // 那次读取要经过 IPC 往返，读到的时刻会晚于 seek 真正生效的时刻，把"seek 之后的合法
            // 重排"误判成"seek 之前的调用"（用 ctxAtCall > 这个晚读的基准来过滤，会把真正发生在
            // seek 之后、但早于这次晚读的重排错误地滤掉）。
            var ctx = window.__owAudioContext;
            S.seekCtxTime = ctx ? ctx.currentTime : null;
            S.triggered = true;
            window.__owRequestSeek(S.seekToMs);
          }, seekDelayMs);
        }
      }
      return nativeStart.apply(this, arguments);
    };
    var nativeStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function () {
      if (this.__ow24id !== undefined) {
        window.__owMetronomeStopCalls.push({ id: this.__ow24id, ctxAtCall: this.context.currentTime });
      }
      return nativeStop.apply(this, arguments);
    };
  })();`)
}
