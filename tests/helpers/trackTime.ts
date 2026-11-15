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
//
// D352（09b，门禁修复 09b 补到本文件）：`totalOffsetMs` 是真实毫秒，时钟读数是「buffer 位置 − totalOffsetMs × 此刻速率」
// （`src/engine/AudioClock.ts` 文件头；官方 `OffsetCorrectionClock.cs:39-43` 的 `Offset * Rate`）。所以下面的延迟项要乘速率，
// 见 `trackTimeMsFromCapture`；rate = 1 时与 D352 之前逐字相同。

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
   * （见下方公式注释里的推导）。非延迟起播（`trackTimeMs` + `totalOffsetMs` × 速率 >= 0）时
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
 *   trackTimeMs = rawTrackTimeMs_target + (now - nowSec) * 1000 * rate - totalOffsetMs * rate
 * （D352：偏移项乘速率，见文件头；这一节写于 D352 之前，下面的化简在 rate = 1 时成立，与这一项无关）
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
 * ── 门禁修复 09b（2026-11-11）：延迟项乘速率（D352）──
 *
 * 上面减的是常数 `latencyMs`，那是 D352 之前时钟的口径。D352 之后时钟读数 = buffer 位置 − totalOffsetMs × 此刻速率，
 * 常数口径在 rate ≠ 1 时差 `latencyMs × (rate − 1)`（DT、延迟 64 ms 时 32 ms；门禁 S17a 上 16c 的 DT 用例因此红）。
 * 速率取 `offsetRateFromAnchors`：此刻所在那一段的速率；暂停追加的 `rate: 0` 段取它之前最后一个非 0 速率（时钟暂停时
 * 定格的是暂停那一刻的读数，偏移项按那时的速率算，不是 0）。
 *
 * 仍然只在一个前提下与 `AudioClock.getCurrentTimeMs()` 数学等价（未解除，未核实是否需要）：
 *   userOffsetMs === 0（没有校准 UI 参与）
 * 前提「rate === 1」与「trackOffsetMs 是否非负」都已经在这两次修正里解除，不再需要。
 * 拦不到的速率变化（失败演出的 `linearRampToValueAtTime` 斜坡）期间仍按斜坡前的速率外推，这一条与 D352 无关、照旧。
 */
export function trackTimeMsFromCapture(capture: TrackTimeCapture, currentContextTimeSec: number): number {
  const latencyMs = (capture.outputLatencySec ?? capture.baseLatencySec) * 1000
  return rawTrackTimeMsFromAnchors(capture.rateAnchors, currentContextTimeSec) - latencyMs * offsetRateFromAnchors(capture.rateAnchors, currentContextTimeSec)
}

/**
 * 时钟此刻换算偏移用的速率（D352）：与 `rawTrackTimeMsFromAnchors` 找同一段锚点（早于第一个锚点时用第一个），取该段的 `rate`；
 * 该段是暂停追加的 `rate: 0` 段时，往前取最后一个非 0 速率。
 */
export function offsetRateFromAnchors(anchors: readonly RateAnchor[], currentContextTimeSec: number): number {
  let rate = anchors[0]!.rate
  for (const candidate of anchors) {
    if (candidate.anchorContextTimeSec > currentContextTimeSec) break
    if (candidate.rate !== 0) rate = candidate.rate
  }
  return rate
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
 * `AudioBufferSourceNode.prototype.start`/`stop` 记下起播/停播信息，再暴露
 * `window.__owCurrentTrackTimeMs()` 供判定类测试直接调用。
 *
 * ── 02b 收口（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）：捕获只认「主音轨」这个
 *    buffer 对象，不是「第一次」这个时间点 ──
 *
 * 上一版闩锁记的是「第一次」`start()`：一旦锁定，同一条主音轨后续任何 `start()`（seek / 恢复 /
 * 变速重锚都会经 `AudioClock.play()` 重建一个新 source 并再调一次 `start()`）都只计数、不更新
 * 锚点——诊断实测这会让"回退 seek 之后残留陈旧未来判定"这类现象看起来像产品缺陷，其实是这里
 * 读到了错误时间：`__owResetTrackTimeCapture()` 在 seek **之后**调用会解除闩锁，下一次
 * `start()`（可能是自动 Miss 触发的断连音，与主音轨是完全不同的 `AudioBuffer`）被误当成新主
 * 音轨捕获，此后读数按"断连音起播过了多久"外推，与真实谱面时间可以相差整整一秒量级。
 *
 * 新语义：记住主音轨这个 **buffer 对象**（`mainTrackBuffer`），只要某次 `start()` 的
 * `this.buffer === mainTrackBuffer`，无论是第几次调用都重新起锚（seek / 恢复 / 变速重锚建的
 * 新 source 天然落进这一支）；`this.buffer` 不是主音轨（打击音/节拍器/断连音等一次性采样）一律
 * 忽略，不影响捕获。**游玩过程中不再需要调用 `__owResetTrackTimeCapture()`**——它只用于换局
 * （选歌页重新开一局）这种真正的跨局边界。
 *
 * ── 第 2 次终态核实（opus，2026-09-23）推翻三处、修正后重做 ──
 *
 * 1. **黑名单防线的假阳性/假阴性**：原实现用"已经确认不是主音轨"的 buffer 黑名单来拦"误重置后
 *    把打击音当成新主音轨"这类误用——但核实方证伪两点：(a) 假阳性——`playCirclesPreciselyUntilTimedIn`
 *    整局重开时，新一局自己真正的主音轨（`loadTrack` 每局重新 decode，是全新对象）会先被
 *    "还没 reset 就抢先 start()"误收进黑名单，下一次 seek 撞上防线抛错（`.tmp/v-02bf2/constructs/
 *    mP1.log`/`mP2.log`，已在 `gameplayReady.ts` 修正调用顺序：reset 必须在点 `start-difficulty`
 *    **之前**）；(b) 假阴性——`diag-s2` 的原始场景本身（游玩中误调 reset、下一次响的是本页**第一次**
 *    出现的断连音）黑名单从未见过这个 buffer，拦不住，静默给错值（差 -1239.4ms）。黑名单换成
 *    **时长判据**：本仓所有一次性采样（打击音/节拍器/断连音）时长都 ≤ 0.3s（`SamplePlayer.ts`
 *    断连音 260ms 最长），测试夹具的主音轨恒 ≥ 4s——认定新主音轨那一刻，`this.buffer.duration`
 *    低于 1 秒就判定"这是一次性采样不是主音轨"，不看这个 buffer 是否被见过。
 *    （门禁修复 2026-11-11：判定为一次性采样时原先显式抛错，现在改为忽略——不认定、不起锚、不抛错，闩锁保持未认定。
 *    起因：点开始之前页面里可能响一声别的采样（主菜单喷泉发射音首次解码晚于离开主菜单，0.7 s），抛错把它变成与用例无关的 pageerror。
 *    未认定时读数是 NaN、`__owTrackTimeCaptureIsStale()` 为真，误调 reset 的老场景仍然不会读到错数；它的显式报错由 gameplayReady 的 stale 守卫承担。）
 * 2. **暂停期间继续外推**：`AudioClock.pause()` 只调用 `source.stop()`，不冻结/暂停
 *    `AudioContext` 本身（`ctx.currentTime` 继续走）——旧实现只拦 `start()`，`stop()` 之后
 *    `rawTrackTimeMsFromAnchors` 仍按暂停前的速率线性外推，读数持续偏离已经冻结的真实谱面时间
 *    （核实方实测 K2：暂停期间差值 29→438→847ms，`stale` 恒为 false）。现在同时 patch
 *    `AudioBufferSourceNode.prototype.stop`：如果被停的正是当前捕获绑定的那个 source，往
 *    `rateAnchors` 追加一个 `rate: 0` 的锚点，把外推速率钉死为 0——读数从停播那一刻起保持不变，
 *    直到下一次 `start()`（`resume()`）重新起锚。
 * 3. **延迟常量跨局漂移**：`AudioClock` 每局都会 `new` 一个新实例（`Gameplay.svelte:1199`），
 *    其 `outputLatencyMs` 在**这次构造**时读一次并冻结（`src/engine/AudioClock.ts:96`）——不是
 *    整个页面生命周期只读一次。旧实现反过来，把延迟冻结在 `AudioContext` 构造（页面加载）那一刻，
 *    后续每一局都沿用这个页面刚加载时的旧值，与真实 `AudioClock` 这一局实际读到的新值脱节
 *    （核实方实测 K1b：正确调用 reset 的跨局场景差值仍恒为 +32ms）。改成每次 `armMainTrackCapture`
 *    （每次 `start()` 重新起锚）都**当场**读 `ctx.outputLatency`/`ctx.baseLatency`，不再依赖
 *    `AudioContext` 构造时冻结的旧值——这样每一局的读数用的是与这一局的 `AudioClock` 实例同一时刻
 *    采到的延迟，`CapturingAudioContext` 构造函数里原来的冻结逻辑已删除。
 *
 * 仍然假设"页面生命周期里第一次给某个新 buffer 建立捕获时，这个 buffer 就是要测的主音轨"——
 * 未解除（`armMainTrackCapture` 调用点），时长判据只挡"这个 buffer 明显太短、不可能是主音轨"这
 * 一类误用，挡不住"页面第一个响的、恰好时长够长的东西被误认成主音轨"这种更巧合的场景。
 */
function initScriptSource(): string {
  return `(function () {
    var rawTrackTimeMsFromAnchors = ${rawTrackTimeMsFromAnchors.toString()};
    window.__owRawTrackTimeMsFromAnchors = rawTrackTimeMsFromAnchors;
    var offsetRateFromAnchors = ${offsetRateFromAnchors.toString()};
    var trackTimeMsFromCapture = ${trackTimeMsFromCapture.toString()};
    window.__owTrackTimeMsFromCapture = trackTimeMsFromCapture;

    var NativeAudioContext = window.AudioContext;
    class CapturingAudioContext extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        // 只记实例本身——延迟常量不再在这里冻结,见 initScriptSource 头注释「第 2 次终态核实」
        // 第 3 条:延迟改成每次 armMainTrackCapture 当场读,跟着每一局自己的 AudioClock 实例走。
        window.__owAudioContext = this;
      }
    }
    window.AudioContext = CapturingAudioContext;

    // 一次性采样（打击音/节拍器/断连音）时长上限——见 initScriptSource 头注释第 1 条。
    // SamplePlayer.ts 里最长的一次性采样是 260ms 的断连音，这里留出超过 3 倍的安全边际；
    // 测试夹具的主音轨全部 ≥ 4000ms，两者之间有巨大的空当，不会误伤真实主音轨。
    var MIN_MAIN_TRACK_DURATION_SEC = 1;

    // mainTrackBuffer：主音轨这个 AudioBuffer 对象本身（不是"第几次调用"）。null 表示"还没认定
    // 哪个 buffer 是主音轨"（页面刚起步，或刚经历过一次跨局 __owResetTrackTimeCapture()）。
    var mainTrackBuffer = null;
    // activeMainSource / activeCaptureObj：当前捕获绑定的那个 source 节点与它的捕获对象——
    // 供下面的 stop() 拦截判断"被停的是不是正在被追踪的那一个"，见头注释第 2 条（暂停冻结）。
    var activeMainSource = null;
    var activeCaptureObj = null;
    // mainSourceStopped：当前追踪的主音轨 source 是否已经被 stop() 过——第 3 次终态核实
    // （opus，2026-09-23）K1 发现的缺口：只有"误重置"（时长判据挡住）与"暂停"（stop 补丁冻结）
    // 两种情形被覆盖，"跨局忘记调用 __owResetTrackTimeCapture()"这一半完全没有防线——第二局
    // 真正的新主音轨因为 buffer 对象不等于 mainTrackBuffer 而被当成"别的 buffer"静默忽略，
    // 读数停留在第一局退出时的旧值不动，不抛错也不置过期。这里补上：真正的跨局边界必然先经过
    // 一次 stop()（quit/pause-quit 时 AudioClock.pause() 会 stopSource()，或组件卸载），
    // 用这个标记识别"当前主音轨已经不再播放"，下面 start() 分支据此判断。
    var mainSourceStopped = false;

    function armMainTrackCapture(source, when, offset) {
      var ctx = source.context;
      var contextTimeAtStartSec = ctx.currentTime;
      // 当场读，不使用页面加载时冻结的旧值——见 initScriptSource 头注释第 3 条。
      var latency = {
        outputLatencySec: typeof ctx.outputLatency === 'number' ? ctx.outputLatency : null,
        baseLatencySec: ctx.baseLatency || 0,
      };
      // when 未显式传入时 Web Audio 规范按 0 处理（等价"立即播放"）；本仓库的 AudioClock 调用点
      // 总是显式传 when，这里的回退只是防守规范默认值这条边界。
      var whenSec = typeof when === 'number' ? Math.max(when, contextTimeAtStartSec) : contextTimeAtStartSec;
      // 23c：变速不变调时 AudioClock 播的是按 tempo 时间伸缩过的音轨（伸缩后位置乘 tempo 才是原始位置），起播偏移与
      // playbackRate 都已除过 tempo；伸缩音轨上带着 __owTimeStretchTempo（src/engine/AudioClock.ts useTimeStretchedTrack），
      // 这里乘回去，还原的仍是判定读的那个参照系。没有这个标记就是原音轨，乘 1。
      var timeScale = source.buffer && typeof source.buffer.__owTimeStretchTempo === 'number' ? source.buffer.__owTimeStretchTempo : 1;
      var trackOffsetMs = (offset || 0) * 1000 * timeScale;
      // source.playbackRate.value 是 AudioClock.play() 在调用 start() 之前同步设好的初始速率
      // （见 src/engine/AudioClock.ts play()：source.playbackRate.value = rate 先于
      // source.start(...)）——每次重新起锚都读它，不假设恒为 1。
      // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号。
      var initialRate = (typeof source.playbackRate.value === 'number' ? source.playbackRate.value : 1) * timeScale;
      var captureObj = {
        contextTimeAtStartSec: contextTimeAtStartSec,
        whenSec: whenSec,
        trackOffsetMs: trackOffsetMs,
        outputLatencySec: latency.outputLatencySec,
        baseLatencySec: latency.baseLatencySec,
        rateAnchors: [{ anchorContextTimeSec: whenSec, anchorRawTrackTimeMs: trackOffsetMs, rate: initialRate }],
      };
      window.__owTrackTimeCapture = captureObj;
      activeMainSource = source;
      activeCaptureObj = captureObj;
      mainSourceStopped = false;

      // 拦截这条 source 自己的 playbackRate.setValueAtTime——AudioClock.setRate() 播放中途
      // 重锚变速走的正是这个调用（见 src/engine/AudioClock.ts setRate()），据此追加一个新的
      // 分段速率锚点。每次重新起锚都是一条全新的 source（Web Audio 的 source 一次性、不可复用），
      // 所以这里总是挂在这条新 source 自己的 playbackRate 上，不会与上一条 source 的拦截重叠。
      //
      // 不拦 linearRampToValueAtTime 本身，但要注意 rampFrequencyTo()（fail 演出专用的可听
      // 效果衰减）在排它的斜坡之前会先调用一次 param.setValueAtTime(param.value, now)——这一句
      // 会被这里拦到、多推入一个锚点，但推入的 rate 就是"此刻仍然生效的那个速率"（rate 不变，
      // 只是把同一个值重新钉了一次时间戳），不会改变 rawTrackTimeMsFromAnchors 算出的值，
      // 后续真正改变可听速率的 linearRampToValueAtTime 才不会被拦到、也确实不该被拦到——
      // AudioClock 明确要求可听效果的斜坡不得影响判定时钟速率，见 rampFrequencyTo() 头注释。
      var nativeSetValueAtTime = source.playbackRate.setValueAtTime.bind(source.playbackRate);
      source.playbackRate.setValueAtTime = function (value, time) {
        var rawAtTime = rawTrackTimeMsFromAnchors(captureObj.rateAnchors, time);
        captureObj.rateAnchors.push({ anchorContextTimeSec: time, anchorRawTrackTimeMs: rawAtTime, rate: value * timeScale });
        return nativeSetValueAtTime(value, time);
      };
    }

    // 第 4 次终态核实（opus，2026-09-23）建议：K1/时长判据的抛错发生在产品起播的同步代码里——
    // 这一局因此根本没能真正起播，调用方（gameplayReady.ts 的 waitForGameplayPlaying()）
    // 看到的只是 data-play-state 迟迟不变成 'playing' 而超时，Playwright 的报错信息里看不到
    // 这里写的说明文字（39c 道曾把这类超时误读成"卡在 loading"，见该道 importOszAndStart 修复轮
    // 5 注释）。抛错前先把说明写进这个字段，waitForGameplayPlaying() 超时时读出来拼进自己的
    // 错误信息，不需要另外挖 trace。
    // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号。
    function throwCaptureError(message) {
      window.__owTrackTimeCaptureLastError = message;
      throw new Error(message);
    }

    var nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset) {
      // 44 段 D：界面音效层（src/audio/ui）的样本最长 2.2 s（结算掌声）、暂停菜单的循环 2 s，超过下面的时长判据，所以光看时长会把它们当成新一局的主音轨
      // （结算掌声在主音轨 stop 之后响，直接抛 pageerror；暂停循环同理）。主音轨只有 AudioClock 起播（start(when, offset)，恒带两个参数），界面音与其它一次性采样
      // 都是 start() 或 start(when)。只有带 offset 的 start() 才可能是主音轨，其余一律放行、不认定。
      if (arguments.length < 2) return nativeStart.apply(this, arguments);
      if (mainTrackBuffer === null) {
        // 还没认定主音轨——正常情况下这是页面/这一局的第一次 start()。时长判据只用来认主音轨：
        // 够长的 buffer 才认定；比主音轨短得多的一次性采样（打击音/节拍器/断连音、喷泉发射音等）
        // 一律忽略——不认定、不起锚、不抛错，闩锁保持未认定（读数 NaN、__owTrackTimeCaptureIsStale()
        // 为真），等真正的主音轨 start()。不按"这个 buffer 是否曾经见过"判断（那是被推翻的旧设计，
        // 见 initScriptSource 头注释第 1 条）。
        // 门禁修复（2026-11-11）：这里原先是抛错。但「重置之后、点开始之前」页面里本来就可能响一声别的采样——
        // 主菜单喷泉的发射音（0.7 s，starFountainSoundOutput.ts，首次使用要先异步解码）在离开主菜单之后才解码完、
        // 才 start()——抛错会把它变成与用例无关的 pageerror（39j :214 本机 4 次红 3 次）。忽略它不会给出错的读数
        // （短采样从不被认定），游玩中途误调 reset 的老场景同样安全：此后读数是 NaN，且 gameplayReady 的
        // waitUntilTrackTime 在 stale 时显式报错，下一次主音轨 start()（seek / 恢复）会重新认定。
        // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号。
        var durationSec = this.buffer ? this.buffer.duration : 0;
        if (durationSec >= MIN_MAIN_TRACK_DURATION_SEC) {
          mainTrackBuffer = this.buffer;
          armMainTrackCapture(this, when, offset);
        }
      } else if (this.buffer === mainTrackBuffer) {
        // 同一条主音轨的 source 被重新 start()（seek / 恢复 / 变速重锚都会走到这里）——
        // 重新起锚而不是只计数：这就是本轮收口要解决的问题本身，见 initScriptSource 头注释。
        // 49f：同一游玩会话里重开复用解码后的 buffer（src/audio/playTrackCache.ts），重开后的新一局起播的就是这同一个 buffer——
        // 带重开标记的过渡屏在这里就算兑现了，不留到之后的跨局边界上把「忘记重置」放过去。
        // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号。
        restartBoundaryPending = false;
        armMainTrackCapture(this, when, offset);
      } else if (mainSourceStopped) {
        // 第 3 次终态核实（opus，2026-09-23）K1：当前追踪的主音轨已经被 stop() 过（真正的跨局
        // 边界的标志——quit/pause 时 AudioClock.pause()/卸载都会先 stopSource()），此刻又冒出
        // 一个不同 buffer 的 start()，且时长像主音轨（≥ MIN_MAIN_TRACK_DURATION_SEC，不是打击音/
        // 节拍器这类一次性采样）——这看起来就是新一局自己真正的主音轨，但调用方大概率忘记在这个
        // 跨局边界调用 __owResetTrackTimeCapture()，闩锁还认着上一局的 buffer。旧行为是静默忽略、
        // 读数停留在上一局退出时的旧值不动，__owTrackTimeCaptureIsStale() 还报"不过期"——比时长
        // 判据要挡的"误重置"更隐蔽，因为这里连报错的机会都没有。改成显式抛错，不静默给错数。
        // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号。
        var newDurationSec = this.buffer ? this.buffer.duration : 0;
        if (newDurationSec >= MIN_MAIN_TRACK_DURATION_SEC && restartBoundaryPending) {
          // 16d：产品自己经过渡屏重开了一局——这就是新一局的主音轨。
          restartBoundaryPending = false;
          window.__owTrackTimeCaptureLastError = undefined;
          mainTrackBuffer = this.buffer;
          armMainTrackCapture(this, when, offset);
        } else if (newDurationSec >= MIN_MAIN_TRACK_DURATION_SEC) {
          throwCaptureError(
            '当前追踪的主音轨已经 stop() 过，现在又有一个不同的 buffer（时长 ' + newDurationSec.toFixed(3) +
              's，≥ ' + MIN_MAIN_TRACK_DURATION_SEC + 's 判据）开始 start()——这看起来是新一局真正的' +
              '主音轨，但捕获仍然认定上一局的 buffer 是主音轨。多半是跨局边界（回选歌页重开一局）' +
              '忘记调用 __owResetTrackTimeCapture()。',
          );
        }
        // 时长不够主音轨判据（真正的一次性采样，例如暂停菜单音效）——忽略，不影响捕获。
      }
      // else：主音轨已经认定、当前主音轨仍在播放，这次 start() 是别的 buffer（打击音/节拍器/
      // 断连音等）——忽略，不影响捕获。
      return nativeStart.apply(this, arguments);
    };

    // 见 initScriptSource 头注释第 2 条：AudioClock.pause() 只调用 source.stop()，不冻结
    // AudioContext.currentTime 本身——不拦这个就会在暂停期间继续按暂停前的速率线性外推。
    // 只在被停的正是当前捕获绑定的那个 source 时才追加冻结锚点；打击音/节拍器等一次性采样自然
    // 播完时也会触发 stop 路径（或干脆没有显式调用），跟 activeMainSource 不相等，不受影响。
    var nativeStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function () {
      if (this === activeMainSource && activeCaptureObj) {
        var ctx = this.context;
        var frozenRawMs = rawTrackTimeMsFromAnchors(activeCaptureObj.rateAnchors, ctx.currentTime);
        activeCaptureObj.rateAnchors.push({ anchorContextTimeSec: ctx.currentTime, anchorRawTrackTimeMs: frozenRawMs, rate: 0 });
        // 第 3 次终态核实 K1：记下"当前追踪的主音轨已经被停过"，供上面 start() 的新分支判断
        // 跨局漏 reset。
        mainSourceStopped = true;
      }
      return nativeStop.apply(this, arguments);
    };

    // 只在真正的跨局边界调用（回选歌页重新开一局）：一局游玩内的 seek / 恢复 / 变速重锚都由
    // 上面的 armMainTrackCapture 自动处理，不需要、也不应该在游玩过程中调用本函数——见
    // initScriptSource 头注释。第二局如果不调用这个函数，闩锁会继续认定第一局的 buffer 对象
    // 是"主音轨"，第二局真正的新 buffer 因为不匹配 mainTrackBuffer 而被当成"别的 buffer"
    // 忽略，读数停留在第一局最后一次外推的位置——这是本函数存在的原因。
    // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号，也不得出现美元符加花括号的插值写法。
    window.__owResetTrackTimeCapture = function () {
      mainTrackBuffer = null;
      window.__owTrackTimeCapture = undefined;
      activeMainSource = null;
      activeCaptureObj = null;
      mainSourceStopped = false;
      restartBoundaryPending = false;
      window.__owTrackTimeCaptureLastError = undefined;
    };

    // 16d：重开经过过渡屏、每次新建一局（新的解码、新的主音轨 buffer），所以重开也是一道跨局边界。重开由产品自己触发（暂停菜单的重试、失败即重开、按住快速重开键），
    // 测试没有机会在新一局起播之前手动调用上面那个函数；而过渡屏一出现重开音效就响（一次性短采样），此刻重置闩锁会让那声短采样被当成主音轨而抛错。
    // 所以不在这里重置，只记下「带重开标记的过渡屏出现过」（旧一局此刻已经停声）：之后 start() 里「已 stop() 过的主音轨、又冒出时长够格的另一个 buffer」那一支
    // 看到这个标记就把它认作新一局的主音轨，不再当成漏了重置；短采样仍由那一支照旧忽略。
    // 首次进场的过渡屏（重开标记为 none）不动：那时点唱机还在响，选歌页的试听音也是长 buffer，归测试在点开始之前自己重置。
    // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号，也不得出现美元符加花括号的插值写法。
    var restartBoundaryPending = false;
    var lastRestartLoader = null;
    var watchRestartBoundary = function () {
      if (!document.documentElement) return false;
      new MutationObserver(function () {
        var el = document.querySelector('[data-testid="player-loader"]');
        if (!el) { lastRestartLoader = null; return; }
        var kind = el.getAttribute('data-loader-restart');
        if (kind && kind !== 'none' && el !== lastRestartLoader) {
          lastRestartLoader = el;
          restartBoundaryPending = true;
        }
      }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-loader-restart'] });
      return true;
    };
    if (!watchRestartBoundary()) document.addEventListener('DOMContentLoaded', watchRestartBoundary, { once: true });

    // 02b 号票：哨兵值复查（见 rebuild/issues/02b-flaky-clock-gate.md）——起播捕获还没装好
    // 时，旧版本返回 -Infinity。这是个陷阱：-Infinity < X 对任何有限 X 恒为真，会让
    // toBeLessThan(X) 这类「越小越安全」的守卫在音轨根本没起步时也静默通过（36b 号票
    // 吃过一次这个亏，见 36b-storyboard-gameplay.spec.ts 修复轮 2 的头注释）。改成
    // NaN——NaN 与任何数字的关系运算符（小于/小于等于/大于/大于等于/全等）结果恒为 false，既保留了
    // -Infinity 原有的「不会让 >= t 提前判真」这条安全性质（全仓所有 waitUntilTrackTime 系的
    // rAF/waitForFunction 轮询都是 >= t 形式，继续安全收敛，不受影响），又同时堵死了
    // < X / <= X / toBeCloseTo 这类「读到就当真」的直接读取路径——不会有任何比较让它意外通过。
    // 调用方如果真的需要区分「未起步」与「数值」，应显式 Number.isFinite() 判断（36b 已经这样做）。
    // 注意：本段处在 initScriptSource() 的模板字符串里，注释内不得出现反引号，此处已遵守。
    window.__owCurrentTrackTimeMs = function () {
      var capture = window.__owTrackTimeCapture;
      var ctx = window.__owAudioContext;
      if (!capture || !ctx) return NaN;
      return trackTimeMsFromCapture(capture, ctx.currentTime);
    };

    // 02b 收口重做（原实现按 start() 总调用次数 > 1 判定"过期"——seek/恢复/变速重锚都会让
    // 同一条主音轨的 start() 调用次数越过 1，那本是正常的重新起锚，不该被当成过期）：新语义下
    // armMainTrackCapture 每次都会正确重新起锚，唯一还谈得上"过期"（没有一个可信读数）的情形
    // 就是压根还没认定过主音轨——mainTrackBuffer 仍是 null。调用方（tests/helpers/
    // gameplayReady.ts 的 waitUntilTrackTime()/playCirclesPreciselyUntilTimedIn()）据此决定
    // 要不要在读 __owCurrentTrackTimeMs() 之前先判定这次读数不可信。
    window.__owTrackTimeCaptureIsStale = function () {
      return mainTrackBuffer === null;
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
