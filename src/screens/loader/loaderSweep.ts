// 16b S2：过渡屏的进场 / 退场扫频（Web Audio 滤镜）在产品里的接线。曲线与拓扑管理是 S1 的 `trackFilters.ts`，
// 本模块只回答「插在哪、什么时候排」。
//
// 落点（票面要求）：`audioManager.musicGain → musicBusOut` 这条边——点唱机与游玩曲目都先过 `musicGain`，
// 所以等价于官方的 `audioManager.TrackMixer`（`PlayerLoader.cs:634-635`）。`musicBusOut` 是 AudioManager 给的稳定出口，
// 它之后才是 duck 与 `masterGain`（见 AudioManager.ts 头注释）；扫频链与 duck 因此串联共存，任一方挂上、摘下都不动另一方的边。
// 只读公开 getter：`musicBusOut` 是为串联共存在 `AudioManager.ts` 里新增的，本模块只读它。
//
// 句柄放模块级、不随加载页组件卸载消失：Esc 之后加载页就卸载了，而滤镜还要 300 ms 才回到不生效；
// 放行（`OnSuspending`）时 App 也要在加载页之外摘掉它。
//
// 时间一律用 `AudioContext.currentTime` 排程（不用主线程计时器），所以装配 Gameplay 把主线程占满时扫频也不卡。
// `detachSettled` 靠定期调用，加载页每帧调一次（`tick`）；加载页卸载之后用一个短计时器把退场收尾（只管「摘」，不影响声音）。
// 63 号票：低通写进参数的扫频值夹到 0.45 × sampleRate，走完的滤镜停到恒等截止（低通 sampleRate / 2、高通 0）、留在链上，
// 两个都停了整条链才离开链路（都在 `trackFilters.ts` 里，本模块的调用不变）。

import { audioManager } from '../../audio/AudioManager.ts'
import { createFilterChain, FILTER_EXIT_MS, type FilterChain } from '../../audio/trackFilters.ts'

let chain: FilterChain | null = null
let settleTimer: ReturnType<typeof setInterval> | null = null
/**
 * 测试钩子读的那一条：最近一次挂接、还没有报告摘掉的链。`chain` 在放行时立刻清空，但滤镜要等 `detachNow` 之后才真的摘掉，
 * 钩子得在这之间继续看见它（拔掉 `detachNow` 的变异只能靠这个钩子抓住）。所以它单独持有，直到 `isAttached` 为假才放手。
 */
let hookChain: FilterChain | null = null

interface SweepWindow {
  __owLoaderFilterAttached?: () => boolean
}

function ensureHook(): void {
  // 只读测试钩子：滤镜此刻是否还接在 `musicGain → musicBusOut` 之间（直连恢复 = false）。
  ;(globalThis as unknown as SweepWindow).__owLoaderFilterAttached = () => {
    if (hookChain === null) return false
    if (hookChain.isAttached) return true
    hookChain = null
    return false
  }
}

function clearSettleTimer(): void {
  if (settleTimer !== null) {
    clearInterval(settleTimer)
    settleTimer = null
  }
}

/** 加载页进场：挂上两个滤镜并排进场扫频。已经有一条在跑（上一次没收尾）就先放行它。 */
export function beginLoaderSweep(): void {
  releaseLoaderSweep()
  const next = createFilterChain()
  const context = audioManager.context
  next.attach(context, audioManager.musicGain, audioManager.musicBusOut)
  // 挂接时两个滤镜在直通值上；进场扫频从「现在」起算。
  next.scheduleEntry(context.currentTime)
  chain = next
  hookChain = next
  if (__OW_TEST_HOOKS__) {
    ensureHook()
  }
}

/** 每帧（或每 100 ms）调一次：摘掉已经走完、已经直通的滤镜。没有链时什么也不做。 */
export function tickLoaderSweep(): void {
  chain?.detachSettled()
}

/** 放行（官方 `OnSuspending`）：立即摘掉两个滤镜，恢复直连。 */
export function releaseLoaderSweep(): void {
  clearSettleTimer()
  chain?.detachNow()
  chain = null
}

/**
 * Esc 退出（官方 `OnExiting` → `ContentOut`，`PlayerLoader.cs:429-448,668-669`）：滤镜 300 ms 回到不生效，**不停轨**。
 * 回到不生效之后摘掉（官方在 `Update` 里 `Cutoff` 跨过阈值的那一帧摘；这里每 50 ms 查一次：截止先停到恒等值，两个都停了整条链离开链路，晚一点摘声音不变）。
 */
export function exitLoaderSweep(): void {
  const active = chain
  if (active === null) return
  try {
    active.scheduleExit(audioManager.context.currentTime)
  } finally {
    // 排程抛错（DEBTS D278：Chromium 的 NotSupportedError）时，收尾计时器也要照样设上，否则两个滤镜会一直挂在音乐通路上。
    // 异常照常往外抛，不在这里吞掉。
    clearSettleTimer()
    const started = Date.now()
    settleTimer = setInterval(() => {
      active.detachSettled()
      // 正常路径：`detachSettled` 已经把两个滤镜停到恒等值、整条链离开了链路，`detachNow` 只把链标成放行（拓扑不变，不碰任何边）。
      // 墙钟兜底：退场走完（再留一点余量）无论如何摘掉。这时低通在扫频上限（0.45 × sampleRate）附近、高通在 0 附近，摘掉听不出来。
      if (!active.isAttached || Date.now() - started > FILTER_EXIT_MS + 400) {
        clearSettleTimer()
        active.detachNow()
        if (chain === active) chain = null
      }
    }, 50)
  }
}
