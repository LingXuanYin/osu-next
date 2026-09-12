import type { Page } from '@playwright/test'

// 音轨时基的唯一收口点（.scratch/rebuild/issues/02-test-time-base.md）。
//
// 背景：归档留下 7 份各自独立的「墙钟时间戳 → 音轨时间」还原拷贝，且全都是错的——它们还原的是
// AudioBufferSourceNode.start() 收到的**未修正 buffer 位置**，而判定实际读的时钟返回值已经减去了
// `totalOffsetMs`（= baseLatencyMs + userOffsetMs），两者恒差一个 offset（headless 环境实测
// outputLatency 量级 64ms）。后果是 93 个 mania 判定被算成「全部偏早、均值 -41.9ms」，长期被
// 误诊成判定逻辑的 bug。这个模块只做一件事：把这条还原算清楚，且只算这一处。
//
// ⚠️ 时序说明：真正的 `AudioClock`（09 号票）此刻还不存在于 src/ 里，所以这里只能是纯测试侧的
// 还原逻辑，不依赖任何生产代码。它用 `outputLatency`（更精确，若浏览器不暴露则退化到
// `baseLatency`）来近似 `totalOffsetMs`——这里叠了两层未核实的假设，09 号票落地后必须重新核对：
//   1. 测试场景里 `userOffsetMs === 0`（没有校准 UI 参与、用的是默认设置），
//      这样 `totalOffsetMs` 才约等于纯硬件延迟；
//   2. ~~`AudioClock` 实际读的硬件延迟字段是 `outputLatency` 还是 `baseLatency`~~
//      **已核实（主会话，2026-09-08），本 helper 的选择正确**：归档时钟
//      `git show archive/2026-09-06/restart-baseline:src/engine/AudioClock.ts` 第 46 行读的正是
//      `outputLatency ?? baseLatency ?? 0`，与本 helper 一致。
//      **但那里埋着一个命名陷阱**：它把这个值存进了一个**名叫 `baseLatencyMs` 的字段**，
//      于是 CLAUDE.md 记的不变量「totalOffsetMs = baseLatencyMs + userOffsetMs」字面为真、
//      却会让人以为读的是 `AudioContext.baseLatency`。两者量级差几十毫秒——正是本文件要修的
//      那个 bug 的量级。09 号票重建时机器人要么给这个字段起个诚实的名字，要么把回退关系写在
//      字段旁边（已记入 09 号票）。
// 09 号票落地后，大概率要把这里换成直接读时钟自己暴露的测试访问器（如果它提供的话），而不是
// 像现在这样在测试侧重新逼近 totalOffsetMs。

/**
 * 分段速率锚点——23 号票《追加》一节授权的修正：`AudioClock` 支持播放中途 `setRate()` 重锚
 * （Wind Up/Down、Adaptive Speed 用），每次重锚都会把「此刻」重新钉成一个新锚点、此后按新速率
 * 线性外推。旧的单一 `{contextTimeAtStartSec/whenSec, trackOffsetMs}` 只能表达「从头到尾恒定
 * 速率」，开着变速类 mod 时会在第一次 `setRate()` 之后开始与真时钟分叉。
 *
 * 按 `anchorContextTimeSec` 升序排列，数组第一个元素永远对应 `play()`（不是 `setRate()`）建立的
 * 起始段，`rate === 1` 场景下数组长度恒为 1，退化回旧行为。
 */
export interface RateAnchor {
  /** 这一段生效的起点：`AudioContext.currentTime`（秒）。 */
  anchorContextTimeSec: number
  /** 该时刻的**原始 buffer 位置**（未减 `totalOffsetMs`），毫秒——与 `AudioClock` 内部
   *  `anchorRawTrackTimeMs` 是同一个量。 */
  anchorRawTrackTimeMs: number
  /** 从这一刻起、到下一个锚点之前生效的播放速率。 */
  rate: number
}

/** `AudioBufferSourceNode.prototype.start` 被拦截时记录下的起播信息。 */
export interface TrackTimeCapture {
  /** 拦截到 `start()` 调用那一刻的 `AudioContext.currentTime`（秒）。仅供调试/未来扩展保留——
   *  还原公式本身不再读这个字段，见下方 `whenSec` 与 2026-09-09 的修正说明。 */
  contextTimeAtStartSec: number
  /** `start(when, offset)` 里的 `when`（真正开始出声的 context 时刻），秒。
   *
   * **这是 2026-09-09 修正新增的字段，也是还原公式实际锚定的时刻**——不是 `contextTimeAtStartSec`
   * （见下方公式注释里的推导）。非延迟起播（`trackTimeMs`+`totalOffsetMs` >= 0）时
   * `whenSec === contextTimeAtStartSec`；负数前奏起播时 `whenSec > contextTimeAtStartSec`
   * （`AudioClock.play()` 把出声推迟到虚拟位置到达 0 buffer 偏移的那一刻）。 */
  whenSec: number
  /** `start(when, offset)` 里的 `offset`（歌曲内起播点），换算成毫秒。负数前奏起播时这个值会被
   *  `AudioClock.play()` 钳到 0（真正的负值编码进了 `whenSec` 里，见上）。 */
  trackOffsetMs: number
  /** `AudioContext.outputLatency`（秒）；部分浏览器/环境不暴露，此时为 null。 */
  outputLatencySec: number | null
  /** `AudioContext.baseLatency`（秒），outputLatency 缺席时的退化近似。 */
  baseLatencySec: number
  /** 分段速率锚点，见 `RateAnchor`。恒非空——`start()` 拦截时至少写入一个（起始段）。 */
  rateAnchors: RateAnchor[]
}

/**
 * 把一次起播捕获 + 「现在的 `AudioContext.currentTime`」还原成判定会读到的音轨时间（毫秒）。
 *
 * 全仓唯一一处这样算的地方——`installTrackTimeCapture` 注入进页面的版本，是把这个函数
 * `.toString()` 原样搬过去的（见下），不是另外手写的等价实现，所以 grep 源码永远只能在本文件
 * 找到一次这条公式。
 *
 * ── 2026-09-09 修正（16 号票《追加》一节授权）：锚点从 `contextTimeAtStartSec` 改成 `whenSec` ──
 *
 * 旧公式锚定「`start()` 被调用的那一刻」，对负数前奏（倒计时）起播是静默错的：`AudioClock.play()`
 * 收到会让 raw buffer 位置为负的 `trackTimeMs` 时，把 `offset` 钳到 0、把真正的延迟编码进
 * `start(when, offset)` 的 `when` 里，`contextTimeAtStartSec`（调用时刻）与 `whenSec`（真正出声
 * 时刻）之间那段间隔从未被旧公式读到过，于是还原值比真实值多出整整一个前奏时长——不抛错，
 * 静默给错值（`tests/helpers/trackTime.spec.ts` 有手推验证：`play(-500ms)` 场景下旧公式给
 * 936，真值是 436）。
 *
 * 推导：`AudioClock.getCurrentTimeMs()` 的真实实现锚定「`play()` 调用时刻」+「该时刻的目标 raw
 * 值（可以是负数，不经钳位）」外推：
 *   trackTimeMs = rawTrackTimeMs_target + (now - nowSec) * 1000 * rate - totalOffsetMs
 * 而 `play()` 内部 `whenSec = nowSec + (-rawTrackTimeMs_target/1000) / rate`（仅当 raw 为负时），
 * 代入消去 `nowSec` 后（rate=1 时）化简得到一个不再需要区分「是否延迟」的统一形式：
 *   trackTimeMs = trackOffsetMs + (currentContextTimeSec - whenSec) * 1000 - latencyMs
 * 非延迟场景 `whenSec === nowSec`，退化回旧公式；延迟场景这里的 `trackOffsetMs` 恰好被钳成 0，
 * `(currentContextTimeSec - whenSec)` 天然把「真正出声之后经过了多久」算对，不需要额外分支。
 *
 * ── 2026-09-12 修正（23 号票《追加》一节授权）：补上速率项，改成读分段锚点 ──
 *
 * 上面这条公式里没有乘速率——`rate === 1` 时才与 `AudioClock.getCurrentTimeMs()` 数学等价，
 * 开着 DT/HT/NC/DC/WU/WD/AS 就会分叉（09 号票的 agent 手算核对过 `rate=1` 场景，但从未验证过
 * `rate≠1`）。`AudioClock` 还支持播放中途 `setRate()` 重锚（Wind Up/Down、Adaptive Speed 需要
 * 速率能在局中平滑变化），所以"速率"不是一局一个常数，还原式必须能表达分段速率——`whenSec`/
 * `trackOffsetMs` 这两个字段现在只用来构造 `rateAnchors` 数组的第一个元素，公式本身改成
 * `rawTrackTimeMsFromAnchors`：找到 `currentContextTimeSec` 落在哪一段锚点区间内，用该段的
 * `anchorRawTrackTimeMs`/`rate` 做线性外推——`rate` 恒为 1 且只有一个锚点时，这条公式退化成
 * 上面推导出的旧形式，字节级等价（`whenSec` 对应锚点的 `anchorContextTimeSec`，`trackOffsetMs`
 * 对应锚点的 `anchorRawTrackTimeMs`，`× 1000 × rate` 的 `rate=1` 时就是原来的 `× 1000`）。
 *
 * 仍然只在一个前提下与 `AudioClock.getCurrentTimeMs()` 数学等价（未解除，未核实是否需要）：
 *   userOffsetMs === 0（没有校准 UI 参与）
 * 前提「rate === 1」与「trackOffsetMs 是否非负」都已经在这两次修正里解除，不再需要。
 */
export function trackTimeMsFromCapture(capture: TrackTimeCapture, currentContextTimeSec: number): number {
  const latencyMs = (capture.outputLatencySec ?? capture.baseLatencySec) * 1000
  return rawTrackTimeMsFromAnchors(capture.rateAnchors, currentContextTimeSec) - latencyMs
}

/**
 * 给定按时间升序排列的分段速率锚点，找到 `currentContextTimeSec` 落在哪一段区间内
 * （最后一个 `anchorContextTimeSec <= currentContextTimeSec` 的锚点），按该段的
 * `anchorRawTrackTimeMs`/`rate` 做线性外推——直接对应 `AudioClock.getCurrentTimeMs()` 的
 * `anchorRawTrackTimeMs + elapsedSec * 1000 * rate` 这一步（外面再减 `totalOffsetMs`）。
 *
 * 若 `currentContextTimeSec` 早于第一个锚点（理论上不应发生：还没 `start()` 就去读时间），
 * 退回用第一个锚点线性外推（会算出负的 elapsed，也就是「还没到」的一个负值，不抛错——
 * 这与 `trackTimeMsFromCapture` 对负数谱面时间/前奏场景的既有容错策略一致）。
 */
export function rawTrackTimeMsFromAnchors(anchors: readonly RateAnchor[], currentContextTimeSec: number): number {
  let anchor = anchors[0]!
  for (const candidate of anchors) {
    if (candidate.anchorContextTimeSec <= currentContextTimeSec) anchor = candidate
    else break
  }
  const elapsedSec = currentContextTimeSec - anchor.anchorContextTimeSec
  return anchor.anchorRawTrackTimeMs + elapsedSec * 1000 * anchor.rate
}

/**
 * 生成注入页面的初始化脚本源码：包一层 `AudioContext` 记住实例，patch
 * `AudioBufferSourceNode.prototype.start` 记下第一次起播的信息，再暴露
 * `window.__owCurrentTrackTimeMs()` 供判定类测试直接调用。
 *
 * 只记「第一次」起播（`captured` 闩锁）：一局游玩只会有一条主音轨，重复调用 `start()`
 * （比如失败动画、重开前的收尾）不应该覆盖掉已经在用的起播基准。**这个闩锁假设页面里第一次
 * `AudioBufferSourceNode.start()` 调用就是要测的那条游玩音轨**——未核实：如果将来主菜单音乐、
 * 选歌页预览、或某个预加载采样先于游玩音轨调用 `start()`，这个闩锁会锁死在错误的那次调用上。
 * 写第一条真正的判定 spec 时要确认调用页面时序满足这个假设，不满足就要把闩锁改成「按某种
 * 标识挑对的那次调用」而不是「第一次」。
 */
function initScriptSource(): string {
  return `(function () {
    var rawTrackTimeMsFromAnchors = ${rawTrackTimeMsFromAnchors.toString()};
    window.__owRawTrackTimeMsFromAnchors = rawTrackTimeMsFromAnchors;
    var trackTimeMsFromCapture = ${trackTimeMsFromCapture.toString()};
    window.__owTrackTimeMsFromCapture = trackTimeMsFromCapture;

    var NativeAudioContext = window.AudioContext;
    class CapturingAudioContext extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        window.__owAudioContext = this;
        // 延迟必须在 context 刚创建这一刻冻结——这是本文件 2026-09-09 的第二处修正：
        // AudioClock 自己的 outputLatencyMs 是在构造函数里读一次并冻结的（见
        // src/engine/AudioClock.ts），而 AudioClock 的构造紧跟在 audioManager.context
        // 创建之后（同一次同步调用链），中间只隔着极短的时间。实测 Chromium 的
        // AudioContext.outputLatency 在 context 刚创建时接近 0，随后随着音频管线真正开始跑、
        // 在几百毫秒内爬升到一个更大的稳定值（headless 环境观察到能到约 70-80ms 量级）——
        // 如果本文件在晚于这个爬升过程的某个时刻才读它（例如像旧版本那样在
        // AudioBufferSourceNode.start() 被调用、即 loadTrack() 的异步解码已经跑完之后才读），
        // 读到的会是那个更大的稳定值，而不是 AudioClock 实际冻结住的早期小值，两边算出的
        // "现在几点"就会恒定相差这个差值——不抛错，静默给一个偏晚的错值（症状与"when 锚点"那处
        // 修正一样：本文件的护栏原则是"越界就抛"，但两次独立读取之间没有类型层面的越界可查，
        // 只能靠"读取时机对齐"这一条约定来保证，这里把约定写清楚）。在 context 构造函数这里读，
        // 是本文件能拿到的、时间上最接近 AudioClock 构造时刻的读取点。
        window.__owContextLatency = {
          outputLatencySec: typeof this.outputLatency === 'number' ? this.outputLatency : null,
          baseLatencySec: this.baseLatency || 0,
        };
      }
    }
    window.AudioContext = CapturingAudioContext;

    var captured = false;
    var nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset) {
      if (!captured) {
        captured = true;
        var ctx = this.context;
        var contextTimeAtStartSec = ctx.currentTime;
        var latency = window.__owContextLatency || {
          outputLatencySec: typeof ctx.outputLatency === 'number' ? ctx.outputLatency : null,
          baseLatencySec: ctx.baseLatency || 0,
        };
        // when 未显式传入时 Web Audio 规范按 0 处理（等价"立即播放"）；本仓库的 AudioClock 调用点
        // 总是显式传 when，这里的回退只是防守规范默认值这条边界。
        var whenSec = typeof when === 'number' ? Math.max(when, contextTimeAtStartSec) : contextTimeAtStartSec;
        var trackOffsetMs = (offset || 0) * 1000;
        // source.playbackRate.value 是 AudioClock.play() 在调用 start() 之前同步设好的初始速率
        // （见 src/engine/AudioClock.ts play()：source.playbackRate.value = rate 先于
        // source.start(...)）——第一个锚点的 rate 就读它，不假设恒为 1。
        // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号。
        var initialRate = typeof this.playbackRate.value === 'number' ? this.playbackRate.value : 1;
        var captureObj = {
          contextTimeAtStartSec: contextTimeAtStartSec,
          whenSec: whenSec,
          trackOffsetMs: trackOffsetMs,
          outputLatencySec: latency.outputLatencySec,
          baseLatencySec: latency.baseLatencySec,
          rateAnchors: [{ anchorContextTimeSec: whenSec, anchorRawTrackTimeMs: trackOffsetMs, rate: initialRate }],
        };
        window.__owTrackTimeCapture = captureObj;

        // 拦截这条 source 自己的 playbackRate.setValueAtTime——AudioClock.setRate() 播放中途
        // 重锚变速走的正是这个调用（见 src/engine/AudioClock.ts setRate()），据此追加一个新的
        // 分段速率锚点。
        //
        // 不拦 linearRampToValueAtTime 本身，但要注意 rampFrequencyTo()（fail 演出专用的可听
        // 效果衰减）在排它的斜坡之前会先调用一次 param.setValueAtTime(param.value, now)——这一句
        // 会被这里拦到、多推入一个锚点，但推入的 rate 就是"此刻仍然生效的那个速率"（rate 不变，
        // 只是把同一个值重新钉了一次时间戳），不会改变 rawTrackTimeMsFromAnchors 算出的值，
        // 后续真正改变可听速率的 linearRampToValueAtTime 才不会被拦到、也确实不该被拦到——
        // AudioClock 明确要求可听效果的斜坡不得影响判定时钟速率，见 rampFrequencyTo() 头注释。
        var nativeSetValueAtTime = this.playbackRate.setValueAtTime.bind(this.playbackRate);
        this.playbackRate.setValueAtTime = function (value, time) {
          var rawAtTime = rawTrackTimeMsFromAnchors(captureObj.rateAnchors, time);
          captureObj.rateAnchors.push({ anchorContextTimeSec: time, anchorRawTrackTimeMs: rawAtTime, rate: value });
          return nativeSetValueAtTime(value, time);
        };
      }
      return nativeStart.apply(this, arguments);
    };

    // 重新武装闩锁：多局测试必须在每局开始前调用。
    // 闩锁只记第一次 start()，这对单局是对的（失败动画/收尾的重复 start 不该覆盖基准），
    // 但第二局会因此继续用第一局的起播基准 —— 读出来的 trackTime 早已越过整张谱，
    // 于是"等到 t=800ms 再点"会立刻返回、点击全部落在第二局的 t 约等于 0、物件还不可命中，
    // 表现为"第二局一下都没打中"。本文件原注释预言过这个场景并指出了这个修法。
    // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号，也不得出现美元符加花括号的插值写法。
    window.__owResetTrackTimeCapture = function () {
      captured = false;
      window.__owTrackTimeCapture = undefined;
    };

    window.__owCurrentTrackTimeMs = function () {
      var capture = window.__owTrackTimeCapture;
      var ctx = window.__owAudioContext;
      if (!capture || !ctx) return -Infinity;
      return trackTimeMsFromCapture(capture, ctx.currentTime);
    };
  })();`
}

/**
 * 在页面导航之前调用（`page.addInitScript` 的要求：装好之后必须再有一次 `page.goto`/导航才会生效）。
 * 装好之后，页面里任何后续脚本都能同步调用 `window.__owCurrentTrackTimeMs()` 拿到判定视角的音轨
 * 时间——判定类测试可以在自己的原子 `page.evaluate`（rAF 轮询 + 同步派发按键，全程不跨 Node<->浏览器
 * 往返）里直接引用这个全局函数，不需要再抄一份公式。
 */
export async function installTrackTimeCapture(page: Page): Promise<void> {
  await page.addInitScript(initScriptSource())
}
