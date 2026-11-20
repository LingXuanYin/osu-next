// 123（E-01、E-03、F-03）：设置抽屉的进出场。官方 `SettingsPanel.PopIn` / `PopOut`（`SettingsPanel.cs:175-209`，`pinned-b11b274d`）：
// 每次都从**当前位置**出发：内容 `MoveToX(目标, 600, OutQuint)`、整体 `FadeTo(目标, 300, OutQuint)`，中途反向也不跳变、不重播。
//
// 旧做法是 Svelte 的 `in:` / `out:` 过渡挂在 `{#if}` 上：它们是两条互不相识的动画，在出场中途重开会复用同一个节点并从 0 重播入场；入场中途关会先跳到终点再起出场。
// 现在抽屉常驻，显隐只是一个布尔值；动画用 Web Animations API 现起：读出此刻（含正在播的动画）的位移与透明度，作为新动画的起点，时长与缓动照官方给满。
// CSS `transition` 做不到这一点：反向时 Chromium 会按「反转缩短」折算时长。
//
// 缓动 OutQuint = `1 − (1 − t)^5`（`osu-framework` `DefaultEasingFunction.cs`），写成 CSS `linear()` 采样（`SAMPLES` 个点，最大误差见单测），
// 与全站其它处用的 `svelte/easing` 的 `quintOut` 是同一条公式。

import { quintOut } from 'svelte/easing'
import { animateNow } from '../design/animateNow.ts'
import { SETTINGS_DRAWER_FADE_MS, SETTINGS_DRAWER_SLIDE_MS } from './settingsDrawerMotion.ts'

const SAMPLES = 64

/** OutQuint 的 CSS `linear()` 采样表达式。 */
export function quintOutLinearEasing(samples: number = SAMPLES): string {
  const stops: string[] = []
  for (let i = 0; i <= samples; i++) stops.push(String(Math.round(quintOut(i / samples) * 10000) / 10000))
  return `linear(${stops.join(', ')})`
}

/** 抽屉处于「收起」时的位移（CSS，`--s1` 是外层单位）：整整一个抽屉宽，滑到视口左缘之外。 */
export const DRAWER_HIDDEN_TRANSFORM = 'translateX(calc(var(--s1) * -570))'

const running = new WeakMap<HTMLElement, Animation[]>()

function currentTranslateX(el: HTMLElement): number {
  const transform = getComputedStyle(el).transform
  if (transform === '' || transform === 'none') return 0
  return new DOMMatrixReadOnly(transform).m41
}

/**
 * 把抽屉动画到 `shown` 的终态：先读出此刻的位移与透明度（有动画在播时是动画当前值，没有就是上一个终态），撤掉在播的动画，再把终态写到 `data-shown`（终态的基础样式在 `App.svelte` 里按它写），
 * 然后从读到的起点起两条动画。读与写在同一个同步段里，中间不会插进一帧。
 */
export function slideDrawer(el: HTMLElement, shown: boolean): void {
  cancelDrawerGhost(el) // 253：预编副本还在走时，先把它撤干净，免得起点读到副本的位移与透明度
  const fromX = currentTranslateX(el)
  const fromOpacity = Number(getComputedStyle(el).opacity)
  for (const animation of running.get(el) ?? []) animation.cancel()
  el.dataset.shown = shown ? 'true' : 'false'
  // 206：收起后才把抽屉「摘出」（`content-visibility: hidden`，样式在 `App.svelte`）。滑出的那段时间 `data-leaving` 让它照常画；展开（或再次收起）立即清掉旧的标记。
  // 不用 CSS 过渡做这个延迟：`content-visibility` 的离散过渡在 Chromium 里没有让滑出期间保持可见（实测收起 250 ms 时抽屉已整个消失）。
  if (shown) delete el.dataset.leaving
  else el.dataset.leaving = 'true'
  const easing = quintOutLinearEasing()
  // 终点位移取基础样式（收起态是 `DRAWER_HIDDEN_TRANSFORM`，显示态是 `none`）。起点读数是像素，终点用同一种写法的 CSS 值。
  const endTransform = shown ? 'translateX(0px)' : DRAWER_HIDDEN_TRANSFORM
  const animations = [
    animateNow(el, [{ transform: `translateX(${fromX}px)` }, { transform: endTransform }], { duration: SETTINGS_DRAWER_SLIDE_MS, easing }),
    animateNow(el, [{ opacity: fromOpacity }, { opacity: shown ? 1 : 0 }], { duration: SETTINGS_DRAWER_FADE_MS, easing }),
  ]
  running.set(el, animations)
  if (!shown) {
    // 位移动画（600 ms）比透明度动画（300 ms）长，它播完就是两条都播完；中途被新的 `slideDrawer` 顶掉时旧动画被 cancel，不会触发 `finish`。
    // 只看位移这一条、用 `finish` 事件，不用 `Promise.all` 等两条的 `finished`：透明度那条若被暂停并拨到终点（开发者工具、测试里定格 `currentTime`），它不再出现在 `getAnimations()` 里，
    // 逐条 `play()` 放行不到它，它的 Promise 永远不结算，抽屉就卡在 `data-leaving`（实测，见 c-drawer.md）。
    animations[0].addEventListener('finish', () => {
      if (running.get(el) === animations && el.dataset.shown === 'false') delete el.dataset.leaving
    })
  }
}

/**
 * 230：把抽屉首次展开要付的样式与布局提前到空闲期付掉。收起的抽屉是 `content-visibility: hidden`（206），约 1100 个元素从来没布过局，
 * 玩家第一次点「设置」时这笔账（含 `handleOpened()` 里聚焦搜索框的强制布局）落在点击任务里：远端冷启动 89-167 ms，暖态 26-39 ms。官方 `SettingsOverlay` 常驻且已布局（`SettingsPanel.cs:181-185`）。
 *
 * 做法：同步地把 `data-leaving` 打上（样式表里它让 `content-visibility` 回到 visible），读一次布局，再立刻摘掉。读与摘在同一个同步段里，中间不会插进一帧，
 * 抽屉本来就在视口左缘之外且透明（收起态的 transform / opacity），所以既不会画出来也不会进焦点 / 命中 / 读屏。重新 hidden 之后子树保留布局结果，下一次展开不必从头布。
 * 抽屉展开中、滑出中（已有 `data-leaving`）或已被打开过的不管：这些状态下布局本来就是热的或正在被用。返回是否真的预热了。
 */
export function prewarmDrawerLayout(el: HTMLElement): boolean {
  if (el.dataset.shown !== undefined || el.dataset.leaving !== undefined) return false
  el.dataset.leaving = 'true'
  void el.offsetHeight
  delete el.dataset.leaving
  return true
}

/**
 * 230：整份分区挂齐之后的那一次预热：与 `prewarmDrawerLayout` 一样打上 `data-leaving`，但不在同一个同步段里摘掉，而是撑过一整个渲染帧（两层 rAF：第二层回调在第一帧的样式 / 布局 / 绘制都做完之后）再摘。
 * 远端 trace 里，同步解锁再锁回的那种预热没有留住布局结果：空闲 2.5 s 之后第一次解锁仍读到 18.8 ms，冷启动点击里也没有 `.drawer-shield` 的「Removed from layout」（它从来没进过布局树）；
 * 暖态（第一次打开、关闭、再打开）是因为解锁跨过了完整的渲染更新，第二次打开的布局只有 1 ms。抽屉这一帧仍在视口左缘之外、透明，用户看不见；展开 / 滑出（`data-shown` 已写）中途不摘，免得与 `slideDrawer` 抢标记。
 */
export function prewarmDrawerFrame(el: HTMLElement): boolean {
  if (el.dataset.shown !== undefined || el.dataset.leaving !== undefined) return false
  el.dataset.leaving = 'true'
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (el.dataset.shown === undefined && el.dataset.leaving === 'true') delete el.dataset.leaving
    }),
  )
  return true
}

// ---- 280：焦点环的预编不靠真实焦点 ----
// 搜索框聚焦时的环（全站 `:focus-visible`，`app.css`）是玩家第一次点开设置就会碰到的首次样式与首次光栅。原先 230 / 253 想靠真聚焦搜索框来预编，被 `App.svelte` 的 190 守卫当场 blur
// （官方 `SettingsPanel.cs:190-191`：收起后抽屉里的东西拿不到焦点），环从没被画过；放行守卫、让副本真持有焦点两帧又会把玩家在主菜单上按的键吞进看不见的输入框（leader 裁定退回）。
// Skia 程序取决于画出来的东西（outline 的形状、颜色、偏移），与 `:focus-visible` 这个伪类无关：给搜索框套 `.warm-focus-ring`，它与 `:focus-visible` 写在 `app.css` 的同一条规则里
// （选择器 `:focus-visible, .warm-focus-ring`，改环的样式两边不会漂移），画出来是同一个程序，全程不碰 `document.activeElement`，也不需要 190 守卫为预编开任何口子。
/** 环类名：只给预编用，样式与 `:focus-visible` 同一条规则（`app.css`）。 */
export const WARM_FOCUS_RING_CLASS = 'warm-focus-ring'

function warmSearchOf(el: HTMLElement): HTMLInputElement | null {
  return el.querySelector<HTMLInputElement>('input[data-testid="settings-search"]')
}

/**
 * 230：把焦点环的首次样式计算摊到空闲期。给搜索框套环类、同步读一次 `outline-style`（强制按带环的样式重算）、摘掉。要在 `data-leaving` 已打上（内容参与渲染）时调。
 * 不碰焦点：同一个同步段，什么输入都不会落进搜索框。280 之前这里是「聚焦再失焦」，被 190 守卫吞掉、环样式从没算过；
 * 它顺带摊掉的「文本输入客户端首次初始化」（冷启动点击里 `focus()` 18.3 ms，暖态 2.2 ms，见 230 的读数）不再在这里付：那一项需要真聚焦，与「不能真聚焦」冲突，由 `tests/230` 的冷 / 暖判据盯着。
 */
export function prewarmDrawerFocus(el: HTMLElement): boolean {
  const search = warmSearchOf(el)
  if (!search) return false
  search.classList.add(WARM_FOCUS_RING_CLASS)
  void getComputedStyle(search).outlineStyle
  search.classList.remove(WARM_FOCUS_RING_CLASS)
  return true
}

// ---- 253：首次渲染的着色器预编（E-N2、E-N5、E-02、F-03） ----
// 复查读数（远端 RTX 4090 D，冷浏览器，`tests/253-diag.spec.ts` 同款 trace）：打开设置、第一次跳「音频」「皮肤」、第一次开改键子面板、第一次返回与关闭，
// 每一步的点击之后都有一帧 67–150 ms，没有脚本、耗在渲染阶段。GPU 进程主线程上这一帧对应 2–5 个 `shader_compile`（`GrGLProgramBuilder::finalize` → `cache_miss` → `driver_link_program`，
// 每个 25–38 ms），同一步第二次做就没有。这是 Skia 程序的首次编译（与 142 / 231 / 243 同类），不是光栅。官方没有这笔账（程序随素材在启动时就编过）。
// 修法同 243：在空闲期把抽屉以近乎不可见的方式真画一遍，让这些程序在玩家点之前就编好。

/** 正在跑的预编副本：撤销函数（把临时写的行内样式与标记全部还原）。 */
const ghosts = new WeakMap<HTMLElement, () => void>()
const rasterWarmed = new WeakSet<HTMLElement>()

/** 撤掉预编副本（没有就什么也不做）。`slideDrawer` 开头调它：打开抽屉的起点必须读到收起态的位移与透明度。 */
export function cancelDrawerGhost(el: HTMLElement): void {
  ghosts.get(el)?.()
}

/** 278：预编副本等 230 预热帧让出 `data-leaving` 的最多轮数（每轮至少三帧；预热帧只在分区挂齐与字体就绪各一次，正常一两轮就过）。 */
const RASTER_ENTRY_ATTEMPTS = 8
/**
 * 278：预编副本不早于主菜单挂上之后多久开始（ms）。260 的 F-N4（主菜单第一次画，1.5 s 内新编的程序数）单独记账，副本的编译不该落进去；
 * 另留 500 ms 余量给挂载与计时的误差。
 */
export const DRAWER_RASTER_QUIET_MS = 2000

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

// ---- 314：副本给玩家的输入让路 ----
// 副本在跑时抽屉（约 1900 个布局对象）在布局树里，它每一步都在改抽屉：拨滚动位置（`SettingsScreen` 的分区跟踪随之读分区矩形、导航指示条走过渡）、开合子面板。
// 这些改动让同一帧里排在后面的几何读取（主菜单的读取段、按钮的悬停判定）先把整份文档的布局算一遍，帧末再算一遍。
// 278 起副本在主菜单挂上 2 s 后开跑，玩家这时点 logo，展开按钮行的 650 ms 里有一半的帧算两三遍布局（`tests/182` 远端平均每帧 1.6–1.8 遍，`close-2026-11-14/c-mlayout314.md`）。
// 副本是空闲期的活（官方没有对应物，程序随素材在启动时就编过），所以玩家一有输入就停在原地（抽屉照旧透明、不接指针），输入停下这么久之后再往下走。
// 1 s 盖住点 logo 之后的按钮行展开（150 + 500 ms）与工具栏滑入（展开后 200 ms 起，500 ms）。
/** 最近一次输入之后，副本至少等这么久才起步或往下走一步（ms）。 */
export const DRAWER_RASTER_INPUT_QUIET_MS = 1000
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const
let lastInputAt = Number.NEGATIVE_INFINITY
let inputWatched = false
function watchInput(): void {
  if (inputWatched || typeof window === 'undefined') return
  inputWatched = true
  const mark = (): void => {
    lastInputAt = performance.now()
  }
  for (const type of INPUT_EVENTS) window.addEventListener(type, mark, { capture: true, passive: true })
}

/** 等到离最近一次输入满 `DRAWER_RASTER_INPUT_QUIET_MS`。 */
async function inputQuiet(): Promise<void> {
  for (;;) {
    const left = lastInputAt + DRAWER_RASTER_INPUT_QUIET_MS - performance.now()
    if (left <= 0) return
    await sleep(left)
  }
}

/** 副本的「下一帧」：输入静下来之后的下一帧；等帧的这段里来了输入（事件派发在 rAF 之前），就再等。 */
async function quietFrame(): Promise<void> {
  for (;;) {
    await inputQuiet()
    await nextFrame()
    if (performance.now() - lastInputAt >= DRAWER_RASTER_INPUT_QUIET_MS) return
  }
}

/** 283：撤副本时停用设置屏里随子面板开合的过渡（`SettingsScreen.svelte` 按 `data-raster-still` 写 `transition: none`）。每次打标记记一个序号，晚摘时只摘自己打的那一次。 */
const stillToken = new WeakMap<HTMLElement, number>()

function holdStill(screen: HTMLElement): void {
  stillToken.set(screen, (stillToken.get(screen) ?? 0) + 1)
  screen.dataset.rasterStill = 'true'
}

/**
 * 283：等一整帧（两层 rAF：第二层回调排在第一帧的样式计算之后）再恢复过渡。撤副本时 `subpanel-open` 刚摘掉，
 * 这一帧按停用过渡的样式算，子面板直接落到收起态；之后才恢复过渡，玩家再打开子面板时照常滑入。
 */
function releaseStillAfterFrame(screen: HTMLElement): void {
  const token = stillToken.get(screen)
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (stillToken.get(screen) === token) delete screen.dataset.rasterStill
    }),
  )
}

/**
 * 253：把抽屉从头到尾真画一遍，编好玩家第一次用它时才会碰到的 Skia 程序。副本的做法：
 *   · 抽屉挪到视口里（`transform: none`）、透明度 `0.001`、`pointer-events: none`：透明度恰为 0 的层浏览器不光栅，GPU 程序就编不到；0.001 在 8 位输出里舍入为 0，看不见（243 同款，`c-start.md`）；
 *   · `data-leaving` 让 `content-visibility` 回到 visible（同 230 的布局预热）；
 *   · 逐个分区把滚动位置拨到它的顶边、各等两帧（每个分区首次进入视野才光栅，各有自己的程序：音量滑条的渐变轨、下拉、皮肤分区的描边按钮……）；
 *   · 改键子面板（`SettingsScreen` 已预挂）同样挪进视口，等几帧；
 *   · 收尾：把写过的行内样式、标记、滚动位置全部还原。
 * 抽屉在这期间被打开（`slideDrawer` 调 `cancelDrawerGhost`）、或 `data-shown` 已写，立即撤干净。每一步各等两个渲染帧，期间所有指针事件穿透。
 * 只在抽屉从没展开过（`data-shown` 未写）时做；做完一整套就不再做。返回是否做完了整套。
 */
export async function prewarmDrawerRaster(el: HTMLElement, quietUntil: number = 0, signal?: AbortSignal): Promise<boolean> {
  // 280：做完一整套就不再做；离开又回到所在屏时 App 会再调一次，这里直接返回。`signal` 是 App 在离开主菜单 / 选歌页时拉的：每个等待之后都看一眼，副本本身由 `cancelDrawerGhost` 撤。
  if (rasterWarmed.has(el)) return false
  const stopped = (): boolean => signal?.aborted === true
  // 278：入口只在分区挂齐那一次被调用，早退就再没有机会，所以「别人占着 `data-leaving`」不能当早退理由：
  // 230 的预热帧（`prewarmDrawerFrame`，两层 rAF）在字体就绪后会再来一次，打上 `data-leaving` 撑两帧，原先的检查恰好落进去的概率接近 1（远端 ×5 每次如此，`tests/278`）。
  // 这里 `shown` 还没写、也不是自己的副本时，`data-leaving` 只可能是预热帧打的，它自己会摘：等它摘掉再往下走。
  // 每一轮：等到静默期过（`quietUntil`，`performance.now()` 时标；App 传主菜单挂上后 `DRAWER_RASTER_QUIET_MS`，避开 260 的 F-N4 读数窗）→ 让预热帧走完（三个 rAF）→ 等字体就绪（字体晚到会把文字的布局与光栅再弄脏一遍）→ 让出一个空闲回调。
  // 检查落在又一次预热帧里就再来一轮；抽屉已被打开、已有副本、已做完则放弃。
  // 314：玩家最近有输入就先等它静下来（见 `DRAWER_RASTER_INPUT_QUIET_MS`）；起步之后的每一帧同样让路（`quietFrame`）。
  watchInput()
  for (let attempt = 0; attempt < RASTER_ENTRY_ATTEMPTS; attempt++) {
    const quietLeft = quietUntil - performance.now()
    if (quietLeft > 0) await new Promise<void>((resolve) => setTimeout(resolve, quietLeft))
    if (stopped()) return false
    await nextFrame()
    await nextFrame()
    await nextFrame()
    if (stopped()) return false
    if (document.fonts && document.fonts.status === 'loading') await document.fonts.ready
    await new Promise<void>((resolve) => {
      const idle = (window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
      if (idle) idle(() => resolve(), { timeout: 1000 })
      else setTimeout(resolve, 100)
    })
    await inputQuiet()
    if (stopped() || el.dataset.shown !== undefined || ghosts.has(el) || rasterWarmed.has(el)) return false
    if (el.dataset.leaving === undefined) break
    if (attempt === RASTER_ENTRY_ATTEMPTS - 1) return false
  }
  const body = el.querySelector<HTMLElement>('[data-testid="settings-body"]')
  const sub = el.querySelector<HTMLElement>('[data-testid="settings-keybinds-subpanel"]')
  if (!body) return false
  const undo: Array<() => void> = []
  const pin = (target: HTMLElement, props: Record<string, string>): void => {
    for (const [name, value] of Object.entries(props)) {
      const previous = target.style.getPropertyValue(name)
      target.style.setProperty(name, value)
      undo.push(() => (previous === '' ? target.style.removeProperty(name) : target.style.setProperty(name, previous)))
    }
  }
  let cancelled = false
  const cancel = (): void => {
    if (ghosts.get(el) !== cancel) return
    cancelled = true
    ghosts.delete(el)
    for (const fn of undo.splice(0).reverse()) fn()
    delete el.dataset.leaving
  }
  ghosts.set(el, cancel)
  el.dataset.leaving = 'true'
  pin(el, { transform: 'none', opacity: '0.001', 'pointer-events': 'none' })
  const scrollBefore = body.scrollTop
  // 314：各分区的顶边在这里一次读完（上一行的读取已经把布局算好）。原先在逐帧的 rAF 里读，排在别的回调的写入之后，每拨一次滚动就多算一遍整份文档的布局。
  const sectionTops = Array.from(el.querySelectorAll<HTMLElement>('section[data-section]'), (section) => section.offsetTop)
  undo.push(() => {
    body.scrollTop = scrollBefore
  })
  const aborted = (): boolean => cancelled || stopped() || el.dataset.shown !== undefined
  await quietFrame()
  await quietFrame()
  // 280：搜索框的焦点环也是首次光栅。不靠真聚焦（会吞掉玩家在主菜单上按的键），给搜索框套环类（样式与 `:focus-visible` 同一条规则），画两帧再摘；撤副本时 undo 里摘。
  const search = warmSearchOf(el)
  if (!aborted() && search) {
    search.classList.add(WARM_FOCUS_RING_CLASS)
    undo.push(() => search.classList.remove(WARM_FOCUS_RING_CLASS))
    await quietFrame()
    await quietFrame()
    search.classList.remove(WARM_FOCUS_RING_CLASS)
  }
  for (const top of sectionTops) {
    if (aborted()) break
    body.scrollTop = top
    await quietFrame()
    await quietFrame()
  }
  // 子面板：走真实的开合状态（`subpanel-open`：侧栏收窄、主内容左移淡出、子面板滑入），各等它的过渡走完；比单把子面板摆进视口多出侧栏与主内容那几层的首次光栅，
  // 途中半透明、滑动中的帧也要编程序（283 实测：开合一步到位时，玩家第一次开子面板多编 2–3 个、返回多编 1–2 个）。两个标记的样式在 `SettingsScreen.svelte`：
  //   · `data-raster-ghost`：侧栏收窄的宽度、内边距、字号一步到位（原先约 1.6 s 里每帧重排侧栏与主内容，远端每帧样式 + 布局约 8 ms）；滑动、淡入淡出、压暗照常走过渡；
  //   · 撤副本（玩家打开设置、离开所在屏、或走完）时先打 `data-raster-still` 停掉过渡，再摘 `subpanel-open`：子面板直接落到收起态。
  //     原先摘掉之后子面板 600 ms 的滑出留在真实抽屉里播，玩家这时打开设置，看见子面板滑走、侧栏展开、主内容淡回（43m TR20 远端稳定红）。
  //     `data-raster-still` 晚一帧才摘：摘 `subpanel-open` 与恢复过渡若落进同一次样式计算，过渡照样会起（起点是上一次算出的开态）。
  // undo 倒序执行，所以登记顺序与执行顺序相反。
  const screen = el.querySelector<HTMLElement>('[data-testid="settings-screen"]')
  if (!aborted() && sub && screen) {
    screen.dataset.rasterGhost = 'true'
    undo.push(() => releaseStillAfterFrame(screen))
    undo.push(() => delete screen.dataset.rasterGhost)
    undo.push(() => screen.classList.remove('subpanel-open'))
    undo.push(() => holdStill(screen))
    screen.classList.add('subpanel-open')
    await new Promise<void>((resolve) => setTimeout(resolve, 800))
    await quietFrame()
    if (!aborted()) {
      screen.classList.remove('subpanel-open')
      await new Promise<void>((resolve) => setTimeout(resolve, 800))
      await quietFrame()
    }
  }
  const complete = !aborted()
  cancel()
  if (complete) {
    rasterWarmed.add(el)
    el.dataset.rasterWarm = 'done' // 253 的 e2e 等这个标记，再开始读「玩家的第一次」
  }
  return complete
}
