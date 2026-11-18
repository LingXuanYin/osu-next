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

/**
 * 230：把「第一次聚焦设置搜索框」的一次性成本摊到空闲期。远端按 API 计时（冷 / 暖同一页）：冷启动点击任务里 `focus()` 18.3 ms，暖态 2.2 ms，其余 API 冷暖无差；
 * 探针 22 在页面上先聚焦再失焦一个临时输入框，冷 `focus()` 降到 3.4 ms。首次聚焦输入框要付样式（`:focus` / `:focus-visible`）与文本输入客户端的初始化。要在 `data-leaving` 已打上（内容参与渲染）时调。
 * 只在页面没有任何焦点（`activeElement` 是 body）时做，免得抢走别处正在输入的焦点；聚焦后立刻失焦。
 */
export function prewarmDrawerFocus(el: HTMLElement): boolean {
  const active = document.activeElement
  if (active !== null && active !== document.body && active !== document.documentElement) return false
  const search = el.querySelector<HTMLInputElement>('input[data-testid="settings-search"]')
  if (!search) return false
  search.focus({ preventScroll: true })
  if (document.activeElement === search) search.blur()
  return true
}
