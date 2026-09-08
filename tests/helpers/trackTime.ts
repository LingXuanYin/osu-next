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

/** `AudioBufferSourceNode.prototype.start` 被拦截时记录下的起播信息。 */
export interface TrackTimeCapture {
  /** 拦截到 `start()` 调用那一刻的 `AudioContext.currentTime`（秒）。 */
  contextTimeAtStartSec: number
  /** `start(when, offset)` 里的 `offset`（歌曲内起播点），换算成毫秒。 */
  trackOffsetMs: number
  /** `AudioContext.outputLatency`（秒）；部分浏览器/环境不暴露，此时为 null。 */
  outputLatencySec: number | null
  /** `AudioContext.baseLatency`（秒），outputLatency 缺席时的退化近似。 */
  baseLatencySec: number
}

/**
 * 把一次起播捕获 + 「现在的 `AudioContext.currentTime`」还原成判定会读到的音轨时间（毫秒）。
 *
 * 全仓唯一一处这样算的地方——`installTrackTimeCapture` 注入进页面的版本，是把这个函数
 * `.toString()` 原样搬过去的（见下），不是另外手写的等价实现，所以 grep 源码永远只能在本文件
 * 找到一次这条公式。
 */
export function trackTimeMsFromCapture(capture: TrackTimeCapture, currentContextTimeSec: number): number {
  // ── 适用范围的运行期护栏（2026-09-08 加，由 09 号票的 AudioClock 落地时发现）──────────────
  //
  // 这条公式**只在三个前提下**与 `AudioClock.getCurrentTimeMs()` 数学等价：
  //   (1) userOffsetMs === 0（没有校准 UI 参与）
  //   (2) rate === 1        —— 公式里没有乘速率项
  //   (3) trackOffsetMs >= 0 —— 公式锚定在 `start()` 的**调用时刻**，而时钟支持负数谱面时间
  //       （前奏/倒计时：谱面时间还没到 0 时真正出声会被推迟到虚拟位置到达 0，
  //       此时 `offset` 被钳到 0 而 `when` 被推后，公式没用到 `when`，差值等于整个前奏时长）。
  //
  // 前提之外**不是「误差略大」，是会静默错开一整个量级**——正好是本文件当初要修的那类错误。
  // 所以越界就抛，不返回一个看起来合理的错值：这个仓库的规矩是**任何东西都不许被静默忽略**。
  //
  // 要解除限制而不是绕过它：(2) 给公式补上速率项；(3) 改成锚定 `start()` 的 `when` 参数
  // （`Math.max(when ?? 0, ctx.currentTime)`）。两者都要连同一条会红的测试一起加。
  if (capture.trackOffsetMs < 0) {
    throw new Error(
      `trackTimeMsFromCapture: 收到负数 trackOffsetMs (${capture.trackOffsetMs})。` +
        '该公式锚定 start() 的调用时刻，而负数谱面时间（前奏/倒计时）会把真正出声推迟到 when，' +
        '两者会差出整个前奏时长。先给公式补上 when 锚定再用。',
    )
  }

  const latencyMs = (capture.outputLatencySec ?? capture.baseLatencySec) * 1000
  return capture.trackOffsetMs + (currentContextTimeSec - capture.contextTimeAtStartSec) * 1000 - latencyMs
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
    var trackTimeMsFromCapture = ${trackTimeMsFromCapture.toString()};
    window.__owTrackTimeMsFromCapture = trackTimeMsFromCapture;

    var NativeAudioContext = window.AudioContext;
    class CapturingAudioContext extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        window.__owAudioContext = this;
      }
    }
    window.AudioContext = CapturingAudioContext;

    var captured = false;
    var nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset) {
      if (!captured) {
        captured = true;
        var ctx = this.context;
        window.__owTrackTimeCapture = {
          contextTimeAtStartSec: ctx.currentTime,
          trackOffsetMs: (offset || 0) * 1000,
          outputLatencySec: typeof ctx.outputLatency === 'number' ? ctx.outputLatency : null,
          baseLatencySec: ctx.baseLatency || 0,
        };
      }
      return nativeStart.apply(this, arguments);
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
