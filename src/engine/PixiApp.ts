import { Application, Container, UPDATE_PRIORITY } from 'pixi.js'

export interface PlayfieldApp {
  app: Application
  destroy(): void
}

/** osu!'s logical playfield is 512x384; we letterbox that into whatever canvas size we get. */
export const PLAYFIELD_WIDTH = 512
export const PLAYFIELD_HEIGHT = 384

/**
 * Fraction of the canvas height reserved as blank margin at the top AND at the bottom when
 * letterboxing the playfield (see `letterboxTransform`). 0.12 each side, i.e. the play box is the
 * middle 76% of the canvas height.
 *
 * This used to be CSS on `.stage-host` (`top: 12%; bottom: 12%`), which made the *canvas itself*
 * only 76% of the screen tall. That was a real visual defect, not just an implementation detail:
 * a canvas is a hard clip boundary, so everything osu! draws which legitimately overflows the
 * 512x384 box — most obviously approach circles, which start at 4x the object radius and so reach
 * ~250px beyond an object sitting near the playfield edge, plus hit lighting and slider body
 * glow — was guillotined along a dead-straight horizontal line at 12%/88% of the window height.
 * Measured on a real storyboarded beatmap (2478873 Imperial Circus, AT, 1600x900): a step of
 * +9.05 mean luminance from row 107 to row 108 spanning ~450px of width, sitting on top of the
 * storyboard art — the same "hard axis-aligned seam over the background" complaint the kiai wash
 * already had to be rewritten (drawKiaiWash, modes/osu/renderer.ts) to get rid of.
 *
 * Official osu! never does this: the playfield adjustment containers scale/position content, they
 * do not mask it, so overflow just draws over the rest of the screen. So the canvas is now
 * full-bleed (`.stage-host { inset: 0 }`) and the inset moved *into the letterbox maths* here —
 * which keeps the play box at exactly the same on-screen size and position as before while giving
 * that overflow somewhere to go.
 */
export const GAMEPLAY_LETTERBOX_INSET_Y = 0.12

export interface LetterboxTransform {
  scale: number
  x: number
  y: number
}

/**
 * The one source of truth for "where does playfield coordinate (0,0) land on this canvas, and how
 * big is a playfield pixel". `insetY` is the per-side fraction of `canvasHeight` excluded from the
 * fit (see GAMEPLAY_LETTERBOX_INSET_Y); the resulting box stays centred in the *full* canvas, so
 * with a symmetric inset the centring maths is unchanged.
 *
 * Anything that needs to convert between playfield px and canvas px — `createPlayfieldApp`'s own
 * resize below, `.stage-host`'s consumers in GameplayScreen.svelte, and the synthetic-pointer
 * judgement tests — must go through this rather than re-deriving `min(w/512, h/384)`, which is now
 * only correct when `insetY` is 0.
 */
export function letterboxTransform(
  canvasWidth: number,
  canvasHeight: number,
  insetY = 0,
): LetterboxTransform {
  const fitHeight = canvasHeight * (1 - 2 * insetY)
  const scale = Math.min(canvasWidth / PLAYFIELD_WIDTH, fitHeight / PLAYFIELD_HEIGHT)
  return {
    scale,
    x: (canvasWidth - PLAYFIELD_WIDTH * scale) / 2,
    y: (canvasHeight - PLAYFIELD_HEIGHT * scale) / 2,
  }
}

// --- taiko 专属横条变换 ------------------------------------------------------------------------
//
// 上面那套 512x384 letterbox 是给 osu!/mania/catch 用的：resize()（下面）把 app.stage 整体按
// min(w/512, h/384) 缩放、居中摆成一个 4:3 小盒子。taiko 官方根本不是这个形状——ppy/osu
// TaikoPlayfield.cs 的承载容器是 RelativeSizeAxes.X（横向铺满真实窗口宽度），高度钳定在
// BASE_HEIGHT=200 的一条横带贴顶（TaikoPlayfieldAdjustmentContainer 按宽高比在 5:4~16:9 之间微调，
// 且钳到不超过整屏高度的 1/3）——跟任何比例的居中小盒子都不是一回事。
//
// 这里不改 resize()/PLAYFIELD_WIDTH/HEIGHT 本身（osu!/mania/catch 的 letterbox 必须原样保留）——
// 而是给 taiko 自己的 root 容器（app.stage 的子节点）叠加一个**抵消**父级 letterbox scale/position
// 的局部变换：resize() 已经把它的每个子节点摆到 `screenX = stage.position + stage.scale * localX`；
// 只要让这一个子节点的 `scale = 1/stage.scale`、`position = -stage.position/stage.scale`，代入就得到
// `screenX = localX` —— taiko root 的本地坐标系因此精确等于真实 canvas 的 CSS 像素坐标（原点在左上
// 角），且这个抵消只作用在这一个子节点上：stage 本身的 scale/position 完全不动，osu!/mania/catch
// 挂在同一个 stage 下的其它子节点（这几个模式各自的 root）不会受到任何影响。
const stageApps = new WeakMap<Container, { app: Application; insetY: number }>()

/** The blank-margin-excluded band of the canvas that the playfield is fitted into — see
 *  GAMEPLAY_LETTERBOX_INSET_Y. In canvas CSS px, i.e. exactly the coordinate space taiko's root
 *  lives in once attachTaikoStageTransform has cancelled the parent letterbox. */
export interface PlayfieldSafeArea {
  x: number
  y: number
  width: number
  height: number
}

/**
 * taiko 专属 stage 变换（见上）。`root` 必须是 `stage`（loadBeatmap 收到的那个 Container，也就是
 * `app.stage` 本身）的直接子节点。挂上的当下立即同步跑一次 `onResize`；此后每次真实 canvas 尺寸变化
 * （`app.renderer` 的 `resize` 事件——resize() 自己也监听的同一个事件，且由于 resize() 在
 * createPlayfieldApp 里更早注册，回调按注册顺序先跑完 resize() 更新 stage.scale/position，这里才读到
 * 新值，顺序天然正确）都会重新触发一次——taiko 那条通栏横条的宽度/高度依赖真实 canvas 尺寸，调用方用
 * 这个回调重新摆放/重画随尺寸变化的静态元素（车道背景、判定线、鼓面位置等）。
 *
 * 返回 dispose()：调用方（TaikoRuleset.loadBeatmap）每次重建/dispose() 时必须调用它解除监听，否则旧
 * root 会残留一个指向已销毁 Container 的 resize 监听。
 *
 * `onResize` 收到的是 **safe area**（见 GAMEPLAY_LETTERBOX_INSET_Y），不是裸的 canvas 尺寸：canvas
 * 现在是整屏全出血的（`.stage-host { inset: 0 }`），上下 12% 的留白已经从 CSS 挪进 letterbox 数学里，
 * 所以"给 HUD 留边的那块区域"必须由这里显式交出去，否则 taiko 的横条会按整屏高度重新算高度、并贴到
 * 屏幕最顶上盖住左上角 HUD（TOP_HUD_CLEARANCE 的注释里描述的正是那个已修过的问题）。taiko root 的
 * 本地坐标系仍然精确等于 canvas CSS 像素，safe area 只是这套坐标里的一个矩形。
 */
export function attachTaikoStageTransform(
  stage: Container,
  root: Container,
  onResize: (area: PlayfieldSafeArea) => void,
): () => void {
  const entry = stageApps.get(stage)
  if (!entry) return () => {} // 理论上不会发生：createPlayfieldApp 总是先注册好 stage 才把它交出去
  const { app, insetY } = entry
  const apply = (): void => {
    const s = app.stage.scale.x || 1
    root.scale.set(1 / s)
    root.position.set(-app.stage.position.x / s, -app.stage.position.y / s)
    const marginY = app.screen.height * insetY
    onResize({
      x: 0,
      y: marginY,
      width: app.screen.width,
      height: app.screen.height - marginY * 2,
    })
  }
  app.renderer.on('resize', apply)
  apply()
  return () => app.renderer.off('resize', apply)
}

// =================================================================================================
// 帧率控制
// =================================================================================================
//
// 下面这几条是**从 pixi.js v8 源码和 Web 规范确定的机制**，不是跑分推断出来的：
//
//  1. `Application` 把自己的 render 作为 listener 挂在 `app.ticker` 上（TickerPlugin.init，优先级
//     UPDATE_PRIORITY.LOW），所以 `ticker.maxFPS` 直接决定"每秒真的画几次"。
//  2. Ticker 的泵是 requestAnimationFrame（Ticker._requestIfNeeded），`maxFPS` 的实现是"距上一帧
//     不足 1000/maxFPS 就直接 return"（Ticker.update）。即 maxFPS 只能**丢帧**，不可能造出比 rAF
//     更多的帧；rAF 的节奏由浏览器合成器的 vsync 决定。
//  3. `maxFPS = 0` → 内部 `_minElapsedMS = 0` → 不做任何跳帧判断，每个 rAF 都渲染。这就是"不限制"。
//
// 由 2 推出一个对玩家有实际意义、UI 里必须讲明白的点：**上限是靠跳过 rAF 实现的**。这件事的实际
// 后果不能靠推演，得真的跑 —— 下表是把**真实的 pixi.js Ticker 实例**拿来手动喂等间隔时间戳
// （模拟 60/120/144/240Hz 的 rAF）、数它真正 emit 了多少帧得到的（每档 3 秒，不依赖显卡）：
//
//     显示器\上限   不限制      60     120     144     240
//     60Hz          60.0    59.3    60.0    60.0    60.0
//     120Hz        120.0    59.3    92.3   120.0   120.0
//     144Hz        144.0    59.0   112.0   142.7   144.0
//     240Hz        240.0    59.3   117.3   137.0   188.0
//
// 三条读法，第三条是反直觉的、也是最重要的：
//   ① 上限**高于**刷新率 → 完全没有效果（144Hz 屏上选 240 仍是 144.0）。
//   ② 上限**不是**刷新率的整数分之一 → 落在一个中间值（144Hz 屏上选 120，实际只有 112.0）。
//   ③ ⚠ 上限**恰好等于**刷新率 → 反而会掉帧：120Hz 选 120 只剩 92.3（−23%），240Hz 选 240 只剩
//      188.0（−22%）。原因在 Ticker.update 里：`const delta = currentTime - this._lastFrame | 0`
//      把帧间隔**向下取整**（120Hz 的 8.333ms 截成 8），再和 `_minElapsedMS = 1000/maxFPS`
//      （8.333）比较，8 < 8.333 就被判定为"来得太早"而跳过。想跑满刷新率必须选「不限制」，
//      选一个等于刷新率的数字是有害的。UI 因此会在档位 == 实测 rAF 频率时直接给出警告。
//
// 注：⚠ 这张表此前是**推演**出来的，数字与真实 Ticker 不符（推演版把 120Hz/120 写成 119.6、
// 240Hz/240 写成 239.0，正好漏掉了上面第 ③ 条这个唯一会坑到玩家的行为）。已按实测改正。
//
// -------------------------------------------------------------------------------------------------
// 关于「无限帧率」—— 这一段是**实测结论**（tools 之外的一次性探针脚本，数字如下）
// -------------------------------------------------------------------------------------------------
// 用 Playwright 起 Chromium、各跑 3 秒 rAF 采样，得到：
//
//     环境 / 手段                                       实测帧率      帧间隔 p50
//     headed（真实合成器）rAF                             32.00 fps     31.20 ms
//     headless（模拟固定 60Hz）rAF                        60.00 fps     16.70 ms
//     headed + --disable-gpu-vsync --disable-frame-rate-limit  1329 fps      0.70 ms
//     headed  MessageChannel 自建循环（非 rAF）          90193 fps      0.00 ms
//
// 第一行是关键证据：本机显示适配器（Microsoft Remote Display Adapter）报告刷新率 32 Hz，rAF 就
// **恰好**给出 32.00 fps —— rAF 的节奏就是显示链路的垂直同步，一点不多一点不少。
// 第三行证明这个天花板并非 rAF 本身的限制，而是合成器 vsync；但解除它要靠**浏览器进程的启动参数**，
// 网页 JS 无权设置 —— 所以在我们的运行环境里它不可达。
// 第四行证明"跑得更快"技术上做得到（MessageChannel 泵可以每秒渲染 9 万次），但合成器仍然只在 vsync
// 时把画面推给显示器：多出来的 99.9% 帧一帧都不会被玩家看到，只是把 CPU/GPU 烧满、抬高发热，还会和
// 负责判定的 rAF 循环抢时间片、恶化帧间隔稳定性。**因此本文件刻意不提供这种模式** —— 它对玩家纯粹
// 有害，实现它只是为了满足字面上的"无限帧率"四个字。
//
// 结论：网页上"不限制"的准确含义就是"不额外丢帧、跑满显示链路能给的 rAF"，这也是默认档位。
//
// ⚠ 上述结论只覆盖**帧节奏（vsync）**这一层，它与 GPU 无关（rAF 由合成器驱动）。至于"这台机器能不能
// 把一帧画完在 6.9ms 内"属于光栅化性能，本开发机是 SwiftShader 纯 CPU 软件渲染，测不出有意义的数字，
// 本文件不对此下任何结论。那一层的验收手段是下面的实时 FPS 读数：用户在自己有 GPU 的机器上打开它、
// 切档位，自己就能看到 —— 判断权在用户手里，不在这段注释里。
//
// 另：判定完全不读这个循环的 delta（SPEC.md #3 —— 只读 AudioClock 时间），限帧只影响画面更新率，
// 不影响判定精度。
// =================================================================================================

/** 帧率上限档位（fps），0 = 不限制。落到 Application.ticker.maxFPS。 */
export const FRAME_LIMIT_OPTIONS: readonly number[] = [0, 60, 120, 144, 240]

/** 档位在 UI 上的短标签。0 档同时是"不限制"和"跟随显示器"——在浏览器里这两者是同一件事（见上）。 */
export function frameLimitLabel(fps: number): string {
  return fps > 0 ? String(fps) : '不限制'
}

export interface RenderPrefs {
  /** 渲染帧率上限，0 = 不限制。落到 Application.ticker.maxFPS。 */
  maxFps: number
  /** 游玩/编辑画面右下角的实时帧率读数。 */
  showFpsMeter: boolean
}

// showFpsMeter 默认 true：帧率问题是这个项目当前最需要真机数据才能继续排查的一类 bug（开发机没有
// 独显，测不出真实帧率），读数默认可见能让用户不必先摸清 Ctrl+Shift+F/设置页开关在哪，一进游戏就能
// 报出真实数字。
const DEFAULT_RENDER_PREFS: RenderPrefs = { maxFps: 0, showFpsMeter: true }

let renderPrefs: RenderPrefs = { ...DEFAULT_RENDER_PREFS }

/** 当前生效的渲染偏好（App.svelte 启动时从 settings KV 里灌进来）。 */
export function getRenderPrefs(): RenderPrefs {
  return renderPrefs
}

/** 存活 playfield 的"重新应用偏好"回调集合。 */
const livePlayfields = new Set<(prefs: RenderPrefs) => void>()
/** 偏好变化的订阅者：App.svelte 用来持久化，Settings.svelte 用来跟随游玩中的快捷键切换刷新 UI。 */
const prefsListeners = new Set<(prefs: RenderPrefs) => void>()

/**
 * 更新渲染偏好并**立刻**作用到所有存活的 playfield（游玩中改设置/按快捷键也会当场生效，
 * 不需要重进一局）。持久化不在这里做 —— 引擎层不该依赖 storage/db.ts，由订阅者负责写回。
 */
export function setRenderPrefs(next: Partial<RenderPrefs>): void {
  const merged = { ...renderPrefs, ...next }
  if (merged.maxFps === renderPrefs.maxFps && merged.showFpsMeter === renderPrefs.showFpsMeter) return
  renderPrefs = merged
  for (const apply of livePlayfields) apply(renderPrefs)
  for (const listener of prefsListeners) listener(renderPrefs)
}

export function subscribeRenderPrefs(listener: (prefs: RenderPrefs) => void): () => void {
  prefsListeners.add(listener)
  return () => prefsListeners.delete(listener)
}

/**
 * 测量当前显示链路实际能给出的 rAF 频率：采样帧间隔取中位数。因为 Pixi 的渲染泵就是 rAF，这个值
 * 就是渲染帧率的天花板（正常情况下等于显示器刷新率）。取中位数而不是均值，避免首帧/掉帧拉偏结果。
 *
 * 注意这是**测量**不是断言：在没有 GPU 的机器、被遮挡/后台的标签页、远程桌面虚拟显示器上，
 * 浏览器给出的 rAF 频率都可能远低于显示器的标称刷新率。UI 里据此措辞为"当前 rAF 频率"而不是
 * "你的显示器刷新率"。
 */
export function measureRefreshRateHz(sampleMs = 500): Promise<number> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      resolve(0)
      return
    }
    const stamps: number[] = []
    const start = performance.now()
    const step = (t: number): void => {
      stamps.push(t)
      if (performance.now() - start < sampleMs) requestAnimationFrame(step)
      else {
        const deltas: number[] = []
        for (let i = 1; i < stamps.length; i++) deltas.push(stamps[i] - stamps[i - 1])
        if (deltas.length === 0) {
          resolve(0)
          return
        }
        deltas.sort((a, b) => a - b)
        const median = deltas[deltas.length >> 1]
        resolve(median > 0 ? Math.round(1000 / median) : 0)
      }
    }
    requestAnimationFrame(step)
  })
}

// --- 实时 FPS 读数 -------------------------------------------------------------------------------
//
// 这是帧率功能的**验收手段**，不是附属装饰：开发机没有 GPU，档位到底有没有生效只能由用户在自己的
// 机器上看。因此读数必须同时给出四类信息，缺一就得靠猜：
//   渲染 FPS        —— Application 实际画了几帧（受 maxFPS 影响）
//   rAF             —— 浏览器给了几次 rAF，是渲染 FPS 的天花板；有了这一行，"上限设了 240 但屏幕
//                      只有 144"和"设置没生效"才区分得开
//   帧时间 + 条带    —— 节奏游戏怕的是偶发尖峰而不是均值低，均值看不出来，条带和 1% low 看得出来
//   当前档位        —— 切档位时立刻确认"设置有没有被吃进去"
//
// 刻意用纯 DOM（span/div）而不是第二块 <canvas>：tests/ 与 tools/uishot.mjs 用 `.stage-host canvas`
// 定位游玩画布，容器里多出一块 canvas 会让那个 locator 命中两个元素，Playwright 严格模式直接判失败。
// 整块读数 pointer-events:none，不会挡住画布上的点击（osu!/catch 的鼠标输入、判定测试的坐标点击）。

const METER_BARS = 44
/** 帧时间条的满量程，超过这个值的帧一律画满 —— 40ms 已经是肉眼可见的卡顿。 */
const METER_BAR_FULL_MS = 40
/** 读数刷新间隔：每帧刷 DOM 本身就会变成被测对象的开销。 */
const METER_REPAINT_MS = 240

/**
 * 定长环形缓冲：`push` 满了之后覆盖最旧的一格，O(1)——替换掉"push 到定长上限后 `Array.shift()`
 * 腾位置"的写法。那种写法每次 `shift()` 都要把数组剩下的全部元素往前搬一格，是 O(n)；这个读数在
 * 未限帧/高刷新率下每帧都要 push 一次，`shift()` 的 O(n) 就变成了每帧都要付的真实成本——而它本该
 * 是 0，因为这就是一个环形缓冲区该做的事。`toArray()` 只在真正要画/要算统计量的地方（`sample()`
 * 被 METER_REPAINT_MS 节流后的那个分支，`rafProbe` 见下）才调用，不在热路径上。 */
class SampleRing {
  private readonly buf: Float64Array
  private len = 0
  private head = 0 // 最旧样本的下标
  constructor(capacity: number) {
    this.buf = new Float64Array(capacity)
  }
  push(v: number): void {
    const cap = this.buf.length
    this.buf[(this.head + this.len) % cap] = v
    if (this.len < cap) this.len++
    else this.head = (this.head + 1) % cap
  }
  get length(): number {
    return this.len
  }
  /** 按从旧到新的顺序返回一份快照数组——供节流后的统计/绘制代码用，不在每帧路径上调用。 */
  toArray(): number[] {
    const out = new Array<number>(this.len)
    for (let i = 0; i < this.len; i++) out[i] = this.buf[(this.head + i) % this.buf.length]
    return out
  }
  clear(): void {
    this.len = 0
    this.head = 0
  }
}

interface FpsMeter {
  root: HTMLDivElement
  sample(nowMs: number): void
  setLimit(maxFps: number): void
  destroy(): void
}

function createFpsMeter(initialMaxFps: number): FpsMeter {
  const root = document.createElement('div')
  root.className = 'pf-fps-meter'
  root.setAttribute('aria-hidden', 'true')
  // 定位：容器（游玩是 .stage-host，编辑器是画布容器）的**右下角**。
  // 右上角是踩过的坑，已由截图证实：.stage-host 自己在 top:12%，读数落到视口下方约 116px 处，
  // 而 GameplayScreen 的 .corner-top-right（SCORE 3.1rem + ACCURACY 堆叠，约 100-130px 高）贴的是
  // 同一条右边缘 —— 实测「0.00%」直接压在读数上。右下角在任何视口高度下都是空的：右侧中部是
  // .judge-rail（top:50% + translateY(-50%)，始终居中约 170px），进度条在 .stage-host 之外的更下方。
  root.style.cssText = [
    'position:absolute',
    'bottom:8px',
    'right:10px',
    'z-index:6',
    'pointer-events:none',
    'display:flex',
    'flex-direction:column',
    'gap:3px',
    'padding:7px 10px 8px',
    'min-width:150px',
    'border-radius:var(--r2, 6px)',
    'border:1px solid rgba(122,178,240,0.20)',
    'background:rgba(7,10,18,0.62)',
    'backdrop-filter:blur(4px)',
    'font-family:var(--font-num, ui-monospace, monospace)',
    'font-variant-numeric:tabular-nums',
    'line-height:1',
    'user-select:none',
  ].join(';')

  const headRow = document.createElement('div')
  headRow.style.cssText = 'display:flex;align-items:baseline;gap:4px'
  const fpsNum = document.createElement('span')
  fpsNum.style.cssText = 'font-size:1.5rem;font-weight:800;color:var(--accent-bright, #7ab2f0)'
  fpsNum.textContent = '—'
  const fpsUnit = document.createElement('span')
  fpsUnit.style.cssText =
    'font-size:0.54rem;font-weight:800;letter-spacing:0.16em;color:var(--faint, #6b7a90)'
  fpsUnit.textContent = 'FPS'
  const msText = document.createElement('span')
  msText.style.cssText =
    'margin-left:auto;font-size:0.62rem;font-weight:700;color:var(--dim, #9aa8bd)'
  msText.textContent = '—'
  headRow.append(fpsNum, fpsUnit, msText)

  const strip = document.createElement('div')
  strip.style.cssText = 'display:flex;align-items:flex-end;gap:1px;height:18px'
  const bars: HTMLSpanElement[] = []
  for (let i = 0; i < METER_BARS; i++) {
    const bar = document.createElement('span')
    bar.style.cssText = 'flex:1;height:1px;border-radius:1px;background:rgba(122,178,240,0.35)'
    strip.appendChild(bar)
    bars.push(bar)
  }

  const lowText = document.createElement('span')
  lowText.style.cssText =
    'font-size:0.56rem;font-weight:700;letter-spacing:0.04em;color:var(--faint, #6b7a90)'
  lowText.textContent = '1% low —'

  // 「上限 / rAF」这一行是切档位时的确认凭据：左边是设置里选的档位，右边是浏览器实际给出的 rAF
  // 频率。两个数一起看才能判断"没变快"到底是设置没生效，还是已经顶到显示链路的天花板了。
  const limitRow = document.createElement('span')
  limitRow.style.cssText =
    'font-size:0.56rem;font-weight:700;letter-spacing:0.04em;color:var(--faint, #6b7a90)'
  root.append(headRow, strip, lowText, limitRow)

  // 环形缓冲：只存最近 N 帧的帧时间。SampleRing 见其自身文档——push 是 O(1)，不是每满一次就
  // Array.shift() 一次数组。
  const frames = new SampleRing(240)
  let lastStamp = 0
  let lastPaint = 0
  let limitFps = initialMaxFps

  // rAF 天花板要独立于 Pixi ticker 测量 —— 限帧生效时 ticker 本身就被跳过了，拿它测不出浏览器
  // 真正给了多少次 rAF。这个循环只在读数可见时运行。
  //
  // PERF（真机反馈：帧率上限设成 144 时实测只有 141 左右，且哪怕谱面不复杂也这样）：下面这个
  // rafProbe 本身就是一个不受 maxFPS 影响、每个原生 rAF 都跑一次的独立循环（这正是它存在的理由——
  // 要测的就是不经限帧的原始 rAF 频率）。但计算中位数这部分不需要跟着每帧算：这一行只在
  // paintLimitRow() 被调用时才会被读到，而 paintLimitRow() 本身已经被下面 sample() 的
  // METER_REPAINT_MS 节流了。之前的写法是每帧都新建一个 delta 数组、排序一遍再取中位数——用来
  // "测帧率"的代码自己在每个原生帧上都摊上一次数组分配+排序，这本身就会拖慢它正在测量的东西
  // （尤其在用户真的打开读数去核对"上限 144 为什么只有 141"的这一刻，读数自己就是干扰源之一）。
  // 现在这份排序只在够一个 METER_REPAINT_MS 周期之后才重算一次，push 采样点本身仍然每帧都做
  // （很便宜，见 SampleRing）。
  let rafFps = 0
  let lastRafComputeMs = 0
  const rafStamps = new SampleRing(90)
  let rafId = requestAnimationFrame(function rafProbe(t: number): void {
    rafStamps.push(t)
    if (rafStamps.length >= 8 && t - lastRafComputeMs >= METER_REPAINT_MS) {
      lastRafComputeMs = t
      const stamps = rafStamps.toArray()
      const d: number[] = new Array(stamps.length - 1)
      for (let i = 1; i < stamps.length; i++) d[i - 1] = stamps[i] - stamps[i - 1]
      d.sort((a, b) => a - b)
      const median = d[d.length >> 1]
      rafFps = median > 0 ? 1000 / median : 0
    }
    rafId = requestAnimationFrame(rafProbe)
  })

  function paintLimitRow(): void {
    const left = limitFps > 0 ? `上限 ${limitFps}` : '上限 无'
    limitRow.textContent = rafFps > 0 ? `${left} · rAF ${Math.round(rafFps)}` : left
  }
  paintLimitRow()

  function sample(nowMs: number): void {
    if (lastStamp > 0) frames.push(nowMs - lastStamp)
    lastStamp = nowMs
    if (nowMs - lastPaint < METER_REPAINT_MS || frames.length < 2) return
    lastPaint = nowMs

    // Chronological snapshot, taken once: `tail` (bar strip, must read left-to-right in time
    // order) is sliced from this copy BEFORE the second copy below gets sorted destructively by
    // duration for the mean/1%-low stats -- two separate arrays, one `toArray()` call.
    const snapshot = frames.toArray()
    const tail = snapshot.slice(-METER_BARS)
    let sum = 0
    for (const d of snapshot) sum += d
    const mean = sum / snapshot.length
    const sorted = snapshot.sort((a, b) => a - b) // in-place sort of the local copy only
    // 1% low：最慢 1% 帧的帧时间换算成 fps —— "平均 240 但偶发 40ms 卡顿"在均值上完全看不出来，
    // 这一行才看得出来。节奏游戏里后者才是真正影响手感的东西。
    const worst = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]
    fpsNum.textContent = mean > 0 ? String(Math.round(1000 / mean)) : '—'
    msText.textContent = `${mean.toFixed(1)} ms`
    lowText.textContent = worst > 0 ? `1% low ${Math.round(1000 / worst)}` : '1% low —'
    paintLimitRow()

    const pad = METER_BARS - tail.length
    for (let i = 0; i < METER_BARS; i++) {
      const bar = bars[i]
      const d = i < pad ? 0 : tail[i - pad]
      if (d <= 0) {
        bar.style.height = '1px'
        bar.style.background = 'rgba(122,178,240,0.18)'
        continue
      }
      const frac = Math.min(1, d / METER_BAR_FULL_MS)
      bar.style.height = `${Math.max(1, Math.round(frac * 16))}px`
      // 超过两倍中位帧时间的帧标红，一眼能看出掉帧位置。
      bar.style.background = d > mean * 2 ? 'rgba(255,110,140,0.92)' : 'rgba(122,178,240,0.55)'
    }
  }

  return {
    root,
    sample,
    setLimit(maxFps: number): void {
      limitFps = maxFps
      // 换档后旧样本的帧时间已经无意义，清掉才能立刻读到新档位的真实值。
      frames.clear()
      lastStamp = 0
      paintLimitRow()
    },
    destroy() {
      cancelAnimationFrame(rafId)
      rafStamps.clear()
      root.remove()
    },
  }
}

/**
 * 游玩中直接验收帧率设置的快捷键。选带 Ctrl+Shift 的组合是因为四个模式的默认键位
 * （osu! 的 Z/X、taiko 的 Z/X/,/.、mania 的字母行、catch 的方向键）都不带修饰键，绝无冲突：
 *   Ctrl+Shift+F —— 开关实时 FPS 读数
 *   Ctrl+Shift+G —— 循环切换帧率上限档位
 * 存在的理由是验收成本：用户要在另一台有 GPU 的机器上逐档确认，不该每换一档就退出去改设置。
 */
function handleMeterHotkeys(e: KeyboardEvent): void {
  if (!e.ctrlKey || !e.shiftKey || e.altKey) return
  if (e.code === 'KeyF') {
    e.preventDefault()
    setRenderPrefs({ showFpsMeter: !renderPrefs.showFpsMeter })
  } else if (e.code === 'KeyG') {
    e.preventDefault()
    const i = FRAME_LIMIT_OPTIONS.indexOf(renderPrefs.maxFps)
    const next = FRAME_LIMIT_OPTIONS[(i + 1) % FRAME_LIMIT_OPTIONS.length]
    // 换档的同时把读数打开，否则按了没有任何反馈。
    setRenderPrefs({ maxFps: next, showFpsMeter: true })
  }
}

export interface PlayfieldAppOptions {
  /** Per-side fraction of the canvas height kept clear of the letterboxed play box — see
   *  GAMEPLAY_LETTERBOX_INSET_Y. Defaults to 0 (fit the whole canvas), which is what the editor
   *  wants: its canvas host is already sized to exactly the area the playfield should occupy. */
  insetY?: number
}

export async function createPlayfieldApp(
  container: HTMLElement,
  options: PlayfieldAppOptions = {},
): Promise<PlayfieldApp> {
  const insetY = options.insetY ?? 0
  const app = new Application()
  await app.init({
    resizeTo: container,
    antialias: true,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    backgroundAlpha: 0,
    // 帧率上限来自用户设置（renderPrefs），下面 applyPrefs() 负责落到 ticker.maxFPS 并支持热更新。
    // SPEC.md #3: judgement never reads this loop's delta — only AudioClock time.
    sharedTicker: false,
    // ==========================================================================================
    // ⛔ 不要在这里加 `powerPreference: 'high-performance'`（本轮已经被加进来两次，两次都必须回滚）
    // ==========================================================================================
    // 它看起来是"双显卡笔记本上别落到核显"的免费收益，实际会**让渲染进程直接崩溃**：
    // 在无独显的 headless Chromium（SwiftShader 软件 WebGL）上请求高性能适配器，游玩约 40 秒后必现
    //     [console.error] The AudioContext encountered an error from the audio device or the WebAudio renderer.
    //     → Page crashed
    // 外部表现是**四个模式的判定测试全部卡在"永远到不了结算页"**（等 .rank-letter 超时），
    // 看上去像判定/时序坏了，跟渲染毫无关联，极难往这里查。
    //
    // 单变量验证过两轮：同一次构建、同一条 demo 谱、其余代码一字未改 —— 加上必崩，去掉即恢复
    // （去掉后同一条谱能正常跑到 0:48 并进入结算页）。
    //
    // 真要做显卡偏好，前置条件是：① 能在有独显的机器上跑一遍验收；② 给软件渲染留一条退路
    // （例如先探测 WebGL renderer 字符串，命中 SwiftShader/llvmpipe 就不传这个参数）。
    // 在满足这两条之前，这一行不许出现。
  })
  // 供 attachTaikoStageTransform 反查真正的 Application——loadBeatmap() 那层共享接口(modes/shared/
  // Ruleset.ts) 只交出裸的 `stage: Container`，这是它找回真实 canvas 尺寸/renderer resize 事件的唯一
  // 途径，而不必为了 taiko 一家去加宽那个所有模式共用的接口。WeakMap 键是 Container 本身，stage 被
  // destroy() 后随它一起被回收，不需要手动清理。
  stageApps.set(app.stage, { app, insetY })
  container.appendChild(app.canvas)

  // FPS 读数是 position:absolute，需要容器本身是定位上下文。.stage-host 已经是 absolute；
  // 编辑器的画布容器是 static，这里补一个 relative（不产生任何布局位移），destroy 时还原。
  const originalPosition = container.style.position
  let patchedPosition = false

  let meter: FpsMeter | null = null

  function ensureMeter(prefs: RenderPrefs): void {
    if (prefs.showFpsMeter && !meter) {
      if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative'
        patchedPosition = true
      }
      meter = createFpsMeter(prefs.maxFps)
      container.appendChild(meter.root)
    } else if (!prefs.showFpsMeter && meter) {
      meter.destroy()
      meter = null
    } else {
      meter?.setLimit(prefs.maxFps)
    }
  }

  function applyPrefs(prefs: RenderPrefs): void {
    // maxFPS = 0 → Pixi 关闭限帧（_minElapsedMS = 0），每个 rAF 都渲染。
    app.ticker.maxFPS = prefs.maxFps > 0 ? prefs.maxFps : 0
    ensureMeter(prefs)
  }

  // UPDATE_PRIORITY.UTILITY(-50) 低于 Application.render 所在的 LOW(-25)，ticker 按优先级降序
  // 执行，所以这个采样点一定跑在"这一帧已经画完"之后 —— 量到的是真实渲染帧率，不是 rAF 频率。
  const measure = (): void => meter?.sample(performance.now())
  app.ticker.add(measure, undefined, UPDATE_PRIORITY.UTILITY)

  applyPrefs(renderPrefs)
  livePlayfields.add(applyPrefs)
  window.addEventListener('keydown', handleMeterHotkeys)

  const resize = () => {
    const t = letterboxTransform(app.screen.width, app.screen.height, insetY)
    app.stage.scale.set(t.scale)
    app.stage.position.set(t.x, t.y)
  }
  app.renderer.on('resize', resize)
  resize()

  return {
    app,
    destroy() {
      window.removeEventListener('keydown', handleMeterHotkeys)
      livePlayfields.delete(applyPrefs)
      app.ticker.remove(measure)
      meter?.destroy()
      meter = null
      if (patchedPosition) container.style.position = originalPosition
      app.renderer.off('resize', resize)
      app.destroy(true, { children: true, texture: true })
    },
  }
}
