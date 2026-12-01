// 19b 号票：catch 冲刺/hyperdash 残影——端到端验收。本文件覆盖票面验收条 1（`src/modes/catch/
// CatchPlayfieldRenderer.ts` 头注释「19b 号票」相关段落）的两条用例：
//   2. hyperdash 自动触发一枚 afterimage + 周期性 hyperdashing 残影，默认色（无导入皮肤）跟随官方
//      默认红 `Catcher.DEFAULT_HYPER_DASH_COLOUR`。
// 19b 修复轮 2（`.tmp/19b-verify-r1.md` M5/M6/M7 缺口）新增一条：
//   4. dashing 残影像素级精确 α（向右移动，direction=1 不镜像）——按官方公式逐条预测，不是只看
//      单调性；覆盖 M6（缓动换错）/M7（α 恒 0）。
//
// 断言纪律：残影条目的存在/数量/种类/间隔走 `window.__owCatchTrails()`（生产测试钩子，见
// `CatchPlayfieldRenderer.ts` 构造函数头注释）——这是结构化状态，比像素采样更精确、也更不依赖
// GPU 渲染细节；颜色断言走 `page.screenshot()` 真实解码像素（CLAUDE.md 硬规则：贴图/颜色断言不能
// 读 DOM/CSS）。落点坐标复用渲染器自己导出的 `computeTransform`/`toCanvas`，不在测试里重新拼一遍
// 换算公式。
//
// 其余测试需要"读残影快照"与"截图"对应同一个精确谱面时刻，才能按 elapsed 预测像素强度——这类精确对应
// 只有暂停（冻结 trackTimeMs）才能保证，所以它们各自暂停恰好一次（不恢复，一局只暂停一次，不会撞上
// `PAUSE_COOLDOWN_MS`），暂停之后不再需要继续游玩。
// 02g 第三阶段：第 2、3 条（hyper 颜色）原先不暂停、直接截图——本机一帧约 31ms，`page.screenshot()` 调用期间谱面时间前进 30–95ms，
// 调用返回时已经过了 fruit1 的复位点（3150），抓到的是哪一帧没有保证。现在也走暂停，见 `pauseTargetBefore`、`pauseNow`。
// 02g 第三阶段第二段：这两条与 `:612` 共用一个起点前置条件（`evaluateFramePrecondition` / `establishFramePreconditionRun`）：判定前后出现约 150ms 的帧间隔时，
// 判本次运行作废、整段重来（至多 3 次，每次一条 annotation），断言一个字不放宽；应用主线程卡顿（有长任务/长动画帧重叠）不重试。
//
// 像素读数的统一做法（02g 第三阶段，D102 第二种模式）：同一个暂停帧截两张——残影层可见、残影层隐藏（`__owCatchLayerVisible('catch-trails', false)`）。
// 残影层是 `visibleArea` 里最上一层、加法混合，所以两张之差就是残影层自己的贡献；接盘、盘上果实、打击发光、渐变背景在两张里一样，被减掉。
// 旧写法拿画面角落 (5,5) 当背景，而兜底渐变背景（`src/engine/backdrop/fallbackTexture.ts`，径向、圆心在 (0.5W, 0.4H)）在接盘线那一行比角落亮 3–4 LSB，
// 这就是逐条 α 的常数偏置（dashing +0.0146、hyperdashing +0.0226）的来源，定量推导见 `screenshotWithAndWithoutTrails` 的头注释。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import { importSkinViaSettings } from './helpers/skinImport'
import { buildFixtureCatch19bDashOsz, buildFixtureCatch19bHyperOsz, buildFixtureCatch19bHyperOsk, buildFixtureCatch19bNarrowCatcherOsk } from './helpers/catch19b-fixtures'
import { computeTransform, toCanvas, CATCHER_LINE_Y } from '../src/modes/catch/CatchPlayfieldRenderer.ts'
import { CATCHER_NATIVE_SCALE, catcherScale } from '../src/modes/catch/geometry.ts'
import { glowCentreOf, maxGlowOverPixel, type GlowEntryInput } from './helpers/catch19e-glow-footprint'

interface CatchTrailEntrySnapshot {
  spawnTimeMs: number
  x: number
  direction: 1 | -1
  state: string
  animation: 'dashing' | 'hyperdashing' | 'afterimage'
}

/** `buildFixtureCatch19bHyperOsz` 的 fruit2 判定时刻（x=505，无 hyperDashTarget）：判定那一帧 `isHyperDashing` 复位，接盘开始 180ms 的红→白渐变。 */
const HYPER_COLOUR_RESET_MS = 3150

/** `buildFixtureCatch19bHyperOsz` / `buildFixtureCatch19bHyperWarmupOsz` 的 fruit1 判定时刻（x=256，自动接住并挂 hyperDashTarget，`isHyperDashing` 在这一帧置真）。 */
const FRUIT1_JUDGE_MS = 3000

/** 02g 第三阶段第二段：起点前置条件（`evaluateFramePrecondition`）的两个常数。
 *  - `PRECONDITION_GAP_FRAMES`：判定前后允许的最大 rAF 间隔 / 判定后第一条残影的最大滞后，单位是本次运行实测帧长；
 *  - `PRECONDITION_MAX_ATTEMPTS`：不满足时整段重来的次数上限，连续这么多次都不满足才红。
 *  依据：第二阶段 126 次运行里 125 次的判定后第一帧在 0.2–30.9ms（≤ 1 帧），1 次是 149.1ms 的帧间隔（b-final-x40，D102 之外的 1/40）；2 帧（本机约 62ms）
 *  是「正常抖动」与「一次丢帧」之间的线，3 次连续作废的概率按 1/126 估是 1e-6 量级。预测式与 0.03 都不因此改动。 */
const PRECONDITION_GAP_FRAMES = 2
const PRECONDITION_MAX_ATTEMPTS = 3

/** 官方 `CatcherTrail.cs:55`：`FadeTo(0.4).FadeOut(800, OutQuint)` 的闭式（`(1 - e/800)^5` 是 OutQuint 的补）。独立写出，不 import 渲染器里的同名函数。 */
function dashTrailAlpha(elapsedMs: number): number {
  return elapsedMs >= 800 ? 0 : 0.4 * Math.pow(1 - Math.max(0, elapsedMs) / 800, 5)
}

/** 官方 `CatcherTrail.cs:61`：`FadeOut(1200)`（线性，起点 α=1）。 */
function afterimageTrailAlpha(elapsedMs: number): number {
  return Math.min(1, Math.max(0, 1 - elapsedMs / 1200))
}

/** Argon 接盘的长线（`ArgonCatcher.cs:42-52`、`:63-73`）是 α0.25 的白色 `Box`，向左右各延伸 20 倍 body 宽；残影用同一个节点、加法混合，
 *  所以接盘线那一行上、离接盘够远的点，只有长线的贡献：`255 × 0.25 × 容器 α × tint 通道`。 */
const ARGON_LINE_ALPHA = 0.25

/** 加法混合的增量是 `贴图通道满值 × α`，不是 `(255 − 背景) × α`——dashing 的窄贴图左右两半分别是纯红/纯蓝（255），除它即可还原 α。 */
const TEXTURE_CHANNEL_FULL = 255

/** 19b 修复轮 3（云端第 1 次实测暴露：`.tmp/cloud-19b-r3a` 的"向右移动"用例 elapsed=0.0 那条读到
 *  纯饱和色 `[255,0,0]`，说明它其实读到的是接盘本体，没有被重叠过滤挡住）——根因是逐条精确 α
 *  断言之前把"读残影快照"（`readTrailsAndTrackTime`）与"读接盘当前位置"拆成两次独立的
 *  `page.evaluate()` 往返。即使此刻游戏已经暂停，两次独立求值仍然给"两次读到的状态出现哪怕一丝
 *  不一致"留了理论空间——核实方探针 `v19b-probe.spec.ts` 从一开始就是在**同一次** `evaluate()`
 *  里同步读 `trails`/`t`/`catcherX` 三个值（`:92-96`），本函数改成照抄这个手法，不再拆成两次。 */
/** 19e：同一次 `evaluate()` 里顺带读出存活的打击发光条目（`__owCatchPlate().hitLighting`）——
 *  hyperdashing 精确 α 用例要按发光足迹排除采样点（见该用例里的 19e 注释），条目与接盘 X 必须是同一时刻的。 */
async function readTrailsTrackTimeAndCatcherX(page: Page): Promise<{ trails: CatchTrailEntrySnapshot[]; trackTimeMs: number | null; renderTrackTimeMs: number | null; catcherX: number | null; hitLighting: HitLightingHookEntry[] }> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __owCatchTrails?: () => CatchTrailEntrySnapshot[]
      __owGameplayRuleset?: () => { currentTrackTimeMs: number | null; catcherX: number } | null
      __owCatchPlate?: () => { hitLighting: HitLightingHookEntry[] }
      __owCatchObjects?: () => { trackTimeMs: number }
    }
    const r = w.__owGameplayRuleset?.()
    // 02g（D102 第二种模式取证）：`renderTrackTimeMs` = 渲染器最近一帧 `render()` 收到的谱面时刻（`lastCatchRenderTrackTimeMs`），
    // 与 `trackTimeMs`（玩法核心的 `currentTrackTimeMs`）同一次同步读出。只记成 annotation，不参与任何判定。
    return { trails: w.__owCatchTrails?.() ?? [], trackTimeMs: r?.currentTrackTimeMs ?? null, renderTrackTimeMs: w.__owCatchObjects?.().trackTimeMs ?? null, catcherX: r?.catcherX ?? null, hitLighting: w.__owCatchPlate?.().hitLighting ?? [] }
  })
}

/** 02g：本次运行实测的 rAF 间隔中位数（ms）——暂停窗口的余量要按它推，不能写死 60 Hz 的 16.7 ms。页内连续采 `n` 个间隔（采样写法同
 *  `tests/helpers/hitch19cProbe.ts` 的 rAF 采样器），取中位数；墙钟超过 `maxWallMs` 就提前收（帧长大到采不满时不拖过后面的谱面时刻），
 *  至少采 4 个间隔。 */
async function sampleFrameMs(page: Page, n = 30, maxWallMs = 1000): Promise<number> {
  return page.evaluate(
    ({ count, wall }) =>
      new Promise<number>((resolve) => {
        const ts: number[] = []
        const t0 = performance.now()
        const step = (t: number): void => {
          ts.push(t)
          const intervals = ts.length - 1
          if (intervals < count && !(intervals >= 4 && performance.now() - t0 > wall)) {
            requestAnimationFrame(step)
            return
          }
          const d = ts.slice(1).map((v, i) => v - ts[i]!).sort((a, b) => a - b)
          resolve(d[Math.floor(d.length / 2)]!)
        }
        requestAnimationFrame(step)
      }),
    { count: n, wall: maxWallMs },
  )
}

interface HitLightingHookEntry extends GlowEntryInput {
  kind: string
  render: { centreX: number; centreY: number; pxPerUnit: number }
}

/** 02g 第三阶段：暂停目标，落在 `limitMs`（fruit2 的判定/复位时刻）之前的一帧。
 *  目标 = `limitMs − max(30, 2 × 本次运行实测帧长)`，与 `:612` 那条同一个式子（第二阶段 D102 第一种模式的修法）：`waitForFunction`（raf 轮询）看到
 *  『这一帧 ≥ 目标』到 Escape 真正被消费之间，时钟至少再走一帧，所以离判定点留两帧；帧长 ≤ 15ms 时 `max(30, …)` 取 30，与旧的固定余量一致。
 *  Escape 在判定之后落地会被当成退出（`resultsPending` 状态，D102 第一种模式），这条留的余量正是为了不碰它。
 *  帧长由调用方先 `sampleFrameMs`（约 1s 墙钟，谱面时刻远在 fruit1 的 3000 之前）。 */
function pauseTargetBefore(limitMs: number, frameMs: number): number {
  return limitMs - Math.max(30, 2 * frameMs)
}

/** 等 `data-play-state` 变成 paused，藏掉暂停菜单并等光标淡完、渲染循环又走了一帧。Escape 已经由调用方派发（`pauseNow` 里是真实键盘，`reachTrackTimeAndPause` 里是页内事件）。 */
async function awaitPausedAndHideMenu(page: Page): Promise<void> {
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
}

interface TrailShots {
  /** 全部图层可见。 */
  withTrails: Buffer
  /** 同一个暂停帧，只把 `catch-trails` 层隐藏。 */
  withoutTrails: Buffer
}

/** 02g 第三阶段（D102 第二种模式）：同一个暂停帧截两张，残影层可见 / 隐藏。
 *  残影层（`catch-trails`）是 `visibleArea` 里最上一层，三种残影都是加法混合（官方 `CatcherTrail.cs:23`），所以两张之差 = 残影层自己的贡献，
 *  接盘、盘上果实、打击发光、渐变背景在两张里完全一样，被减掉。这取代了旧的「背景取画面角落 (5,5)」：兜底渐变背景
 *  （`src/engine/backdrop/fallbackTexture.ts`：径向，圆心 (0.5W, 0.4H)，两端 hsl(245 9% 16%) → hsl(245 10% 6%)，再乘 dim 0.7 的灰阶 tint 77/255）
 *  在接盘线那一行（1280×720 的 y=618，样本 x 离画面中心 71–300px）比角落亮 3–4 LSB（角落 (5,5,6)，那一行约 (8,8,10)），逐条 α 因此整体偏高
 *  `(局部背景 − 角落) / 归一化分母`：dashing（分母 ≈250）+0.0113~0.0134，hyperdashing（灰贴图 128）+0.0234；再加上 Pixi 把 alpha 打进顶点色时取 8 位
 *  （`node_modules/pixi.js/lib/scene/container/utils/updateRenderGroupTransforms.mjs`：`(groupAlpha * 255 | 0) << 24`，截断）使有效 α 平均少 0.5/255
 *  （这一条是推断，由下面的像素模型拟合度支持：不计截断时 hyperdashing 的像素误差 rmse 0.28 LSB、dashing 0.88，计入后 0.07 与 0.35），
 *  以及旧 dashing 公式的分母 `255 − bg`（加法混合的增量是 `255 × α`，不是 `(255 − bg) × α`）多出的 α×bg/(255−bg)≈2%。
 *  模型按 `pixel = round(局部背景 + M × floor(α×255)/255)` 逐像素复现了第二阶段的全部读数（hyperdashing 217 个样本 216 个像素值完全相等，
 *  dashing 1198 个里 1058 个相等、137 个差 −1、其余 3 个差 +1/−2），不是拟合常数。
 *  改后：局部背景由同帧的第二张图给出；归一化分母改为贴图通道满值（dashing 窄贴图 255、hyperdashing 灰贴图 128）。预测公式 `0.4·(1−e/800)^5` 与 0.03 阈值都不动。
 *  `alsoHide`：只用于「在可见图与参考图里都应当消失」的层。**当前没有用到**（颜色用例不藏任何其它层）——参考图是把某一层从画面里拿掉，
 *  拿掉的层如果本身与残影加法叠在同一像素上，它的贡献就不再被减掉、会原样留在差值里。剩下那层与残影同位的（`catch-hitExplosion` 的打击发光）
 *  必须靠「采样点离它足够远」排除，见颜色用例里 `maxGlowOverPixel ≤ 1` 那条断言。 */
async function screenshotWithAndWithoutTrails(page: Page, alsoHide: readonly string[] = []): Promise<TrailShots> {
  const withTrails = await page.screenshot()
  const hidden = await page.evaluate((labels) => {
    let ok = true
    for (const label of labels) ok = (window as unknown as { __owCatchLayerVisible?: (label: string, visible: boolean) => boolean }).__owCatchLayerVisible?.(label, false) === true && ok
    return ok
  }, ['catch-trails', ...alsoHide])
  expect(hidden, '钩子 __owCatchLayerVisible 应存在并能隐藏残影层 catch-trails').toBe(true)
  await waitForNextRenderFrame(page)
  const withoutTrails = await page.screenshot()
  return { withTrails, withoutTrails }
}

/** 残影层在 (x, y) 处的逐通道加法贡献 = 可见截图 − 隐藏截图。 */
async function trailContributionAt(shots: TrailShots, x: number, y: number): Promise<[number, number, number]> {
  const a = await decodeAndSample(shots.withTrails, x, y)
  const b = await decodeAndSample(shots.withoutTrails, x, y)
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/** 帧前置条件取证与判定（02g 第三阶段：`:612` 那条的 1/40；第二段起不只取证，也判定本次运行能不能用）。页内记：每个 rAF 回调的时间戳与谱面时刻、长任务（`longtask`）、
 *  长动画帧（`long-animation-frame`）、`keydown` 到达页面的时刻；Node 端另记各步的墙钟（只有 `:612` 有按键）。把『应用/合成器卡了一帧』（页内帧间隔大）
 *  和『CDP 往返慢』（按键到达页面晚于 Node 发出）分开。页内墙钟 = `performance.timeOrigin + performance.now()`，与 Node 的 `Date.now()` 同一个系统时钟。 */
interface FrameProbeData {
  originEpochMs: number
  frames: Array<[number, number | null]>
  longTasks: Array<[number, number]>
  loaf: Array<[number, number, number, string]>
  keys: Array<[string, number, number | null]>
  loafSupported: boolean
  longTaskSupported: boolean
}

async function installFrameProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __ow02gFrameProbe?: unknown
      __ow02gFrameProbeFlush?: () => void
      __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null
    }
    const supported = PerformanceObserver.supportedEntryTypes
    const probe = {
      originEpochMs: performance.timeOrigin,
      frames: [] as Array<[number, number | null]>,
      longTasks: [] as Array<[number, number]>,
      loaf: [] as Array<[number, number, number, string]>,
      keys: [] as Array<[string, number, number | null]>,
      loafSupported: supported.includes('long-animation-frame'),
      longTaskSupported: supported.includes('longtask'),
    }
    const track = (): number | null => w.__owGameplayRuleset?.()?.currentTrackTimeMs ?? null
    const step = (ts: number): void => {
      probe.frames.push([ts, track()])
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
    const pushLongTask = (e: PerformanceEntry): void => {
      probe.longTasks.push([e.startTime, e.duration])
    }
    const pushLoaf = (e: PerformanceEntry): void => {
      const loaf = e as unknown as { blockingDuration: number; scripts?: Array<{ sourceFunctionName?: string; invoker?: string; duration: number }> }
      const scripts = (loaf.scripts ?? []).map((s) => `${s.sourceFunctionName || s.invoker || '?'}:${s.duration.toFixed(0)}`).join(',')
      probe.loaf.push([e.startTime, e.duration, loaf.blockingDuration, scripts])
    }
    const observers: Array<{ obs: PerformanceObserver; push: (e: PerformanceEntry) => void }> = []
    if (probe.longTaskSupported) {
      const obs = new PerformanceObserver((list) => list.getEntries().forEach(pushLongTask))
      obs.observe({ entryTypes: ['longtask'] })
      observers.push({ obs, push: pushLongTask })
    }
    if (probe.loafSupported) {
      const obs = new PerformanceObserver((list) => list.getEntries().forEach(pushLoaf))
      obs.observe({ type: 'long-animation-frame', buffered: true })
      observers.push({ obs, push: pushLoaf })
    }
    // `PerformanceObserver` 的回调是异步派发的：读检查点时刚结束的那次卡顿，条目可能还在观察者的队列里。`takeRecords()` 把它们同步取出来。
    w.__ow02gFrameProbeFlush = () => {
      for (const { obs, push } of observers) obs.takeRecords().forEach(push)
    }
    window.addEventListener('keydown', (e) => probe.keys.push([e.key, performance.now(), track()]), true)
    w.__ow02gFrameProbe = probe
  })
}

interface FrameCheckpoint {
  probe: FrameProbeData
  /** 存活的 hyperdashing / afterimage 条目的生成时刻（谱面毫秒）。 */
  spawnTimes: number[]
  /** 读检查点那一刻玩法核心的 `currentTrackTimeMs`（与 probe、条目同一次同步读出）。 */
  trackTimeMs: number | null
  /** 读检查点那一刻的页内 `performance.now()`。 */
  readAtPageMs: number
}

/** 页内读检查点：probe（先 `takeRecords()` 冲刷长任务/长动画帧队列）、残影条目的生成时刻、谱面时刻与页内时钟，同一次同步读出。
 *  **必须自包含**（只引用页面全局）：`readFrameCheckpoint` 直接交给 `page.evaluate`，`reachTrackTimeAndPause` 用 `.toString()` 把同一份源码拼进「到点派发 Escape」的同一个页内任务里。 */
const frameCheckpointInPage = (): FrameCheckpoint => {
  const w = window as unknown as {
    __ow02gFrameProbe: FrameProbeData
    __ow02gFrameProbeFlush?: () => void
    __owCatchTrails?: () => CatchTrailEntrySnapshot[]
    __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null
  }
  w.__ow02gFrameProbeFlush?.()
  const spawnTimes = (w.__owCatchTrails?.() ?? []).filter((e) => e.animation === 'hyperdashing' || e.animation === 'afterimage').map((e) => e.spawnTimeMs)
  return { probe: w.__ow02gFrameProbe, spawnTimes, trackTimeMs: w.__owGameplayRuleset?.()?.currentTrackTimeMs ?? null, readAtPageMs: performance.now() }
}

async function readFrameCheckpoint(page: Page): Promise<FrameCheckpoint> {
  return page.evaluate(frameCheckpointInPage)
}

/** 55 号票（a）：等到玩法核心的 `currentTrackTimeMs` ≥ `target`（rAF 轮询），**在看到这一帧的同一个页内任务里**读检查点并派发 Escape（`keydown`，`window` 上，同 `driveSpinner` 的 `pauseAtEnd`），
 *  检查点存在 `window.__ow55Checkpoint`，由 `takeCheckpointAtPause` 取回。此前是 `reachTrackTime`（返回 Node）→ `readFrameCheckpoint`（一次往返）→ `page.keyboard.press('Escape')`（又一次往返）：
 *  两次协议往返在负载下各要几十毫秒，目标只比 fruit2 的判定早 max(30, 2 帧)，本机 16 个忙等进程下三次整段重来全部撞在 C4（检查点已经越过上界），远端则是 Escape 晚到判定之后被当成退出。
 *  到点那一刻就派发，这两段延迟都不在了；剩下的不确定性只有 rAF 轮询本身，由暂停之后的谱面时刻判（`checkHyperTrailColours`）。 */
async function reachTrackTimeAndPause(page: Page, target: number): Promise<void> {
  const body = `(() => {
    const w = window;
    const rs = w.__owGameplayRuleset ? w.__owGameplayRuleset() : null;
    const cur = rs && rs.currentTrackTimeMs !== null && rs.currentTrackTimeMs !== undefined ? rs.currentTrackTimeMs : -1;
    if (cur < ${JSON.stringify(target)}) return false;
    w.__ow55Checkpoint = (${frameCheckpointInPage.toString()})();
    w.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })); /* 55a-dispatch */
    return true;
  })()`
  await page.waitForFunction(body, undefined, { polling: 'raf', timeout: 20000 })
}

async function takeCheckpointAtPause(page: Page): Promise<FrameCheckpoint> {
  return page.evaluate(() => (window as unknown as { __ow55Checkpoint: FrameCheckpoint }).__ow55Checkpoint)
}

/** 本次运行能不能用的判定结果。 */
interface FramePrecondition {
  ok: boolean
  /** 判为作废、且 verdict 是 `app-main-thread-stall`（帧间隔与长任务/长动画帧重叠）：应用主线程卡顿，不重试、不放宽（见 `establishFramePreconditionRun`）。
   *  `app-loop-skipped` 只是 annotation 里的归因标签，照常重试（leader 的规则只把长任务重叠那一类排除在重试之外）。 */
  appStall: boolean
  verdict: 'app-main-thread-stall' | 'app-loop-skipped' | 'frame-gap-no-long-task' | 'cdp-latency' | 'pause-landed-late' | 'none'
  reasons: string[]
  /** 一行 annotation 文本。 */
  text: string
}

/** 02g 第三阶段第二段：起点前置条件。判定 fruit1（`FRUIT1_JUDGE_MS`）前后的帧是不是及时处理的——
 *  `:612`（t0 之后、暂停之前）与两条 hyper 像素用例（Escape 之前）共用同一个检查，读数在 annotation 里。不满足就判本次运行作废（整段重来，见 `establishFramePreconditionRun`），
 *  不放宽任何断言。两条：
 *  - C1 帧间隔：从『第一个谱面时刻 ≥ 3000 的 rAF 回调』的前一个间隔起，到读检查点那一刻止，页内 rAF 回调的最大间隔 ≤ `PRECONDITION_GAP_FRAMES × 实测帧长`。
 *    窗口起点往前多取一个间隔，是因为 probe 在回调里读的谱面时刻可能比应用的渲染循环晚一帧；这个窗口包含 brief 里的 `gapBefore`（越过 `crossTrackMs` 那一帧之前的间隔，
 *    `:612` 是 3010，hyper 像素用例是暂停目标），后者单独写进 annotation 供对照。
 *  - C2 第一条残影：判定后第一个被处理的帧（最早的 hyperdashing / afterimage 的 `spawnTimeMs`）− 3000 ≤ `PRECONDITION_GAP_FRAMES × 实测帧长`。
 *    第二阶段 126 次运行里 125 次是 0.2–30.9ms，红的那次是 149.1ms（`t0` 与第一条残影同为 3149.121：判定之后到 3149 之间没有任何一帧被处理）。
 *    「第一次残影生成时才建节点」（`CatchPlayfieldRenderer.ts:2457-2463`）是另一个可能的卡顿来源，`firstSpawnMinus3000` 与 `maxGap` 的读数可以核它。
 *  - C3 谱面时钟的跳变：同一窗口里，相邻两个 probe 回调读到的 `currentTrackTimeMs` 之差 ≤ 同一个 `limit`。C1 只看页面的帧间隔；应用自己的渲染循环没跑（谱面时钟由它推进）而页面
 *    照常出帧时，C1 看不见——第二段的 R4 拔线（只把应用的 rAF 回调推迟 150ms）下 `:612` 第 1 次运行 C1/C2 都过、`t0` 读到 3203.6，Escape 落在判定之后，红在结算页跳转上。
 *  - C4 检查点离判定的余量：检查点那一刻的谱面时刻 ≤ `latestCheckpointTrackMs`。这是暂停能不能落在判定之前的直接前提，不满足就没必要往下按 Escape。上界由调用方按各自的结构给出：
 *    hyper 像素用例：检查点在 `reachTrackTime`（目标 = 判定 − 2 帧）之后，正常落在 [目标, 目标 + 约 1.15 帧)（rAF 轮询最多晚一帧返回，再加一次求值往返），上界 = 判定 − 0.5 帧；
 *    `:612`：检查点在 `t0` 读完那一刻，正常是 3010–3045，上界 = fruit2 判定（3180）− 1.5 帧——`t0` 越过它，暂停目标 `min(t0 + 140, 判定 − 2 帧)` 就已经在 `t0` 之前，Escape 来不及。
 *  `verdict`（只在作废时决定要不要重试）：`app-main-thread-stall`（`maxGap` > max(3 帧, 80ms) 且有长任务/长动画帧重叠）/ `frame-gap-no-long-task`（同上但没有重叠：
 *  合成器/vsync 没出帧）/ `app-loop-skipped`（C3 触发而 `maxGap` ≤ `limit`：页面照常出帧、应用的渲染循环却没跑；只是 annotation 里的归因标签，照常重试，读数进报告）/
 *  `cdp-latency`（帧间隔正常但按键到达页面的滞后 > 3 帧，只有 `:612` 有按键）/ `none`。 */
function evaluateFramePrecondition(
  probe: FrameProbeData,
  marks: Record<string, number>,
  input: {
    frameMs: number
    crossTrackMs: number
    readAtPageMs: number
    firstSpawnMs: number | null
    t0?: number
    /** 检查点那一刻玩法核心的 `currentTrackTimeMs`（`readFrameCheckpoint` 同一次同步读出）。 */
    checkpointTrackMs: number | null
    /** C4 的上界，由调用方按各自的暂停目标给出。 */
    latestCheckpointTrackMs: number
  },
): FramePrecondition {
  const { frameMs, crossTrackMs, readAtPageMs, firstSpawnMs, t0, checkpointTrackMs, latestCheckpointTrackMs } = input
  const epoch = (pageMs: number): number => probe.originEpochMs + pageMs
  const fmt = (v: number | null | undefined): string => (v === null || v === undefined ? 'n/a' : v.toFixed(1))
  const limit = PRECONDITION_GAP_FRAMES * frameMs
  const judgeIdx = probe.frames.findIndex(([, t]) => t !== null && t >= FRUIT1_JUDGE_MS)
  const crossIdx = probe.frames.findIndex(([, t]) => t !== null && t >= crossTrackMs)
  const head = `frameMs=${frameMs.toFixed(1)} limit=${limit.toFixed(1)} crossTrack=${crossTrackMs.toFixed(1)} t0=${fmt(t0)} frames=${probe.frames.length}`
  if (judgeIdx < 2 || crossIdx < 1) {
    const reasons = [`probe 里找不到越过 ${FRUIT1_JUDGE_MS} 或越过 ${crossTrackMs.toFixed(1)} 的帧（judgeIdx=${judgeIdx} crossIdx=${crossIdx}）`]
    return { ok: false, appStall: false, verdict: 'none', reasons, text: `${head} | ok=false reasons=[${reasons.join('; ')}]` }
  }
  const [crossTs, crossTrack] = probe.frames[crossIdx]!
  const gapBefore = crossTs - probe.frames[crossIdx - 1]![0]
  let lastIdx = judgeIdx
  for (let i = judgeIdx; i < probe.frames.length; i++) {
    if (probe.frames[i]![0] > readAtPageMs) break
    lastIdx = i
  }
  let maxGap = 0
  let maxGapFrom: number | null = null
  let maxGapTo: number | null = null
  for (let i = judgeIdx - 1; i <= lastIdx; i++) {
    const gap = probe.frames[i]![0] - probe.frames[i - 1]![0]
    if (gap > maxGap) {
      maxGap = gap
      maxGapFrom = probe.frames[i - 1]![1]
      maxGapTo = probe.frames[i]![1]
    }
  }
  // C3：同一窗口里相邻两个 probe 回调读到的谱面时刻之差的最大值（谱面时钟由应用的渲染循环推进，循环没跑时 probe 读到的是停住的旧值，下一次跳一大截）。
  let maxTrackJump = 0
  let maxTrackJumpFrom: number | null = null
  let maxTrackJumpTo: number | null = null
  for (let i = judgeIdx - 1; i <= lastIdx; i++) {
    const a = probe.frames[i - 1]![1]
    const b = probe.frames[i]![1]
    if (a === null || b === null) continue
    if (b - a > maxTrackJump) {
      maxTrackJump = b - a
      maxTrackJumpFrom = a
      maxTrackJumpTo = b
    }
  }
  const windowStartTs = probe.frames[judgeIdx - 2]![0]
  const windowEndTs = probe.frames[lastIdx]![0]
  const overlaps = (start: number, dur: number): boolean => start + dur >= windowStartTs && start <= windowEndTs
  const longTasks = probe.longTasks.filter(([s, d]) => overlaps(s, d)).map(([s, d]) => `${(s - windowStartTs).toFixed(0)}+${d.toFixed(0)}ms`)
  const loaf = probe.loaf.filter(([s, d]) => overlaps(s, d)).map(([s, d, b, sc]) => `${(s - windowStartTs).toFixed(0)}+${d.toFixed(0)}ms(blocking ${b.toFixed(0)}${sc ? ` ${sc}` : ''})`)
  const keyArrival = (name: string): number | null => {
    const k = probe.keys.find(([key]) => key === name)
    return k ? epoch(k[1]) : null
  }
  const lag = (arrival: number | null, sentAt: number | undefined): number | null => (arrival === null || sentAt === undefined ? null : arrival - sentAt)
  const shiftLag = lag(keyArrival('Shift'), marks.shiftSent)
  const arrowLag = lag(keyArrival('ArrowRight'), marks.arrowSent)
  const stall = maxGap > Math.max(3 * frameMs, 80)
  const cdpSlow = Math.max(shiftLag ?? 0, arrowLag ?? 0) > 3 * frameMs
  const loopSkipped = maxTrackJump > limit && maxGap <= limit
  const verdict = stall
    ? longTasks.length > 0 || loaf.length > 0
      ? 'app-main-thread-stall'
      : 'frame-gap-no-long-task'
    : loopSkipped
      ? 'app-loop-skipped'
      : cdpSlow
        ? 'cdp-latency'
        : 'none'

  const firstSpawnLate = firstSpawnMs === null ? null : firstSpawnMs - FRUIT1_JUDGE_MS
  const reasons: string[] = []
  if (maxGap > limit) reasons.push(`C1 帧间隔 ${maxGap.toFixed(1)}ms > ${limit.toFixed(1)}ms（谱面时刻 ${fmt(maxGapFrom)}→${fmt(maxGapTo)}）`)
  if (maxTrackJump > limit) reasons.push(`C3 谱面时钟一次跳 ${maxTrackJump.toFixed(1)}ms > ${limit.toFixed(1)}ms（${fmt(maxTrackJumpFrom)}→${fmt(maxTrackJumpTo)}）`)
  if (checkpointTrackMs === null) reasons.push('C4 读不到检查点的谱面时刻')
  else if (checkpointTrackMs > latestCheckpointTrackMs) reasons.push(`C4 检查点谱面时刻 ${checkpointTrackMs.toFixed(1)} > 上界 ${latestCheckpointTrackMs.toFixed(1)}（暂停已经来不及落在判定之前）`)
  if (firstSpawnLate === null) reasons.push('C2 没有读到任何 hyperdashing/afterimage 条目')
  else if (firstSpawnLate > limit) reasons.push(`C2 判定后第一条残影晚了 ${firstSpawnLate.toFixed(1)}ms > ${limit.toFixed(1)}ms`)
  const ok = reasons.length === 0
  const text =
    `${head} | ok=${ok} reasons=[${reasons.join('; ')}] | cross: track=${crossTrack === null ? 'n/a' : crossTrack.toFixed(1)} gapBefore=${gapBefore.toFixed(1)} | ` +
    `maxGap=${maxGap.toFixed(1)} track[${fmt(maxGapFrom)}→${fmt(maxGapTo)}] maxTrackJump=${maxTrackJump.toFixed(1)}[${fmt(maxTrackJumpFrom)}→${fmt(maxTrackJumpTo)}] checkpointTrack=${fmt(checkpointTrackMs)}/${latestCheckpointTrackMs.toFixed(1)} firstSpawnMinus3000=${fmt(firstSpawnLate)} | ` +
    `longTasks=[${longTasks.join(' ')}]${probe.longTaskSupported ? '' : '(unsupported)'} loaf=[${loaf.join(' ')}]${probe.loafSupported ? '' : '(unsupported)'} | ` +
    `cdp: waitResolvedAfterCross=${fmt(marks.waitResolved === undefined ? null : marks.waitResolved - epoch(crossTs))} waitToShiftSent=${fmt(marks.waitResolved === undefined || marks.shiftSent === undefined ? null : marks.shiftSent - marks.waitResolved)} ` +
    `shiftLag=${fmt(shiftLag)} arrowLag=${fmt(arrowLag)} t0RoundTrip=${fmt(marks.t0Done === undefined || marks.t0Sent === undefined ? null : marks.t0Done - marks.t0Sent)} | verdict=${verdict}`
  return { ok, appStall: !ok && verdict === 'app-main-thread-stall', verdict, reasons, text }
}

/** 02g 第三阶段第二段：按前置条件整段重来。`attemptFn(attempt)` 做完一次运行的准备（第 1 次 `gotoSongSelect`，之后 `reloadToSongSelect` 再重做导入与起播）、
 *  走到检查点，返回 `evaluateFramePrecondition` 的结果与 `abandon`（作废时释放这一次按下的键等）。
 *  - 满足：返回这一次的现场，调用方接着往下做（暂停、读数、断言）。
 *  - 不满足且 verdict 是 `app-main-thread-stall`：**不重试、直接红**——应用主线程卡了，那是产品问题，重试会盖过去。消息里带全部读数，由 leader 看。
 *  - 不满足（合成器/vsync 没出帧、CDP 慢、探针找不到帧）：作废，重来，至多 `PRECONDITION_MAX_ATTEMPTS` 次；连续这么多次都作废才红。
 *  每一次都写 annotation（含 UTC 时刻，与别的会话的运行时刻对照用），断言本身一个字不放宽。 */
async function establishFramePreconditionRun<T extends { pre: FramePrecondition; abandon: () => Promise<void> }>(label: string, attemptFn: (attempt: number) => Promise<T>): Promise<T> {
  // 一次运行约 13–14s（本机，含导入与起播），默认 30s 的用例超时只够一次；最多重来 `PRECONDITION_MAX_ATTEMPTS` 次，超时按次数放大（第二段 R1 拔线实测：
  // 不放大时，作废一次之后第二次就撞上 30s 超时，红的原因是超时而不是前置条件）。
  test.setTimeout(PRECONDITION_MAX_ATTEMPTS * 30_000)
  const voided: string[] = []
  for (let attempt = 1; attempt <= PRECONDITION_MAX_ATTEMPTS; attempt++) {
    const run = await attemptFn(attempt)
    const line = `attempt=${attempt}/${PRECONDITION_MAX_ATTEMPTS} utc=${new Date().toISOString()} ${run.pre.text}`
    test.info().annotations.push({ type: `02g-precondition-${label}`, description: line })
    if (run.pre.ok) return run
    if (run.pre.appStall) {
      throw new Error(`${label}：第 ${attempt} 次运行的起点前置条件不满足，且 verdict 是 app-main-thread-stall（帧间隔与长任务/长动画帧重叠）——应用主线程卡顿，不重试、不放宽：\n${line}`)
    }
    voided.push(line)
    await run.abandon()
  }
  throw new Error(`${label}：连续 ${PRECONDITION_MAX_ATTEMPTS} 次运行的起点前置条件都不满足（帧间隔 / 判定后第一条残影），判红：\n${voided.join('\n')}`)
}

/** 02g（D102 第二种模式取证）：逐条 α 的一行记录——`measured` 是像素反解出来的 α（dashing 用例左右各一个，hyperdashing 一个），
 *  `predicted` 是用玩法核心的 `currentTrackTimeMs` 算出的官方曲线值（断言用的就是它）。 */
interface ClockRow {
  spawnTimeMs: number
  elapsedMs: number
  measured: number[]
  predicted: number
}

/** 02g：把「断言用的谱面时刻」与「渲染器最近一帧实际收到的谱面时刻」并排写成 annotation 文本。
 *  `signed` = 实测 α − 预测 α（正 = 画出来的残影比公式算的更不透明 = 更年轻）；`signedRender` 是改用渲染帧时刻重算预测值之后的同一个量。
 *  只取证，不参与任何判定。 */
function describeAlphaClocks(rulesetTrackTimeMs: number, renderTrackTimeMs: number | null, rows: readonly ClockRow[]): string {
  const alphaAt = (elapsed: number): number => (elapsed >= 0 && elapsed < 800 ? 0.4 * Math.pow(1 - elapsed / 800, 5) : Number.NaN)
  const parts = rows.map((r) => {
    const signed = r.measured.map((m) => m - r.predicted)
    const pr = renderTrackTimeMs === null ? Number.NaN : alphaAt(renderTrackTimeMs - r.spawnTimeMs)
    const signedRender = r.measured.map((m) => m - pr)
    return `spawn=${r.spawnTimeMs.toFixed(1)} e=${r.elapsedMs.toFixed(1)} signed=[${signed.map((v) => v.toFixed(4)).join(',')}] signedRender=[${signedRender.map((v) => v.toFixed(4)).join(',')}]`
  })
  const worstOf = (pick: (r: ClockRow) => number[]): number => Math.max(0, ...rows.flatMap((r) => pick(r).filter((v) => Number.isFinite(v)).map(Math.abs)))
  const worstRuleset = worstOf((r) => r.measured.map((m) => m - r.predicted))
  const worstRender = worstOf((r) => r.measured.map((m) => m - (renderTrackTimeMs === null ? Number.NaN : alphaAt(renderTrackTimeMs - r.spawnTimeMs))))
  const lag = renderTrackTimeMs === null ? 'n/a' : (rulesetTrackTimeMs - renderTrackTimeMs).toFixed(2)
  return `rulesetTrackTimeMs=${rulesetTrackTimeMs.toFixed(2)} renderTrackTimeMs=${renderTrackTimeMs === null ? 'n/a' : renderTrackTimeMs.toFixed(2)} lagMs=${lag} worstVsRuleset=${worstRuleset.toFixed(4)} worstVsRender=${worstRender.toFixed(4)} | ${parts.join(' | ')}`
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-19b-catch.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

async function getStageBox(page: Page): Promise<{ width: number; height: number; left: number; top: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

// 02g 第三阶段：第 2、3 条共用的主体（hyperdash 触发、残影条数与颜色）。两条的差别只有「导入了什么皮肤」与「afterimage 应该是什么颜色」。
//
// 为什么暂停：本机一帧约 31ms，不暂停时 `page.screenshot()` 调用期间谱面时间前进 30–95ms，返回时已经过了 fruit2（3150）的复位点——抓到哪一帧没有保证，
// 「红阶段」与「复位后渐白」在这张图上分不开（02g 第二阶段读数，票面「不采纳」第 1 条）。暂停在 3150 之前的一帧之后，整条调用链的谱面时刻是冻结的。
//
// 为什么采样点取接盘线那一行、离接盘 192 osu!px（1280×720 下 ×1.5 = 288 CSS px）处：本用例的皮肤只声明颜色、不提供贴图，接盘与残影都走 Argon 几何——板条 +
// 左右各 20 倍 body 宽、α0.25 的白色长线（`ArgonCatcher.cs:42-52`、`:63-73`）。长线在接盘线那一行上一直延伸，所以离接盘远的地方也能读到「残影的线」：
//   - 288 CSS px 远大于 fruit1 判定时打击发光的足迹（`catch19e-glow-footprint` 头注释：faint 盒半宽 10 本地单位、R50，贡献降到 ≤ 1 LSB 需要离发光中心
//     ≈55.5 CSS px ≈ 37 osu!px），所以发光不会污染差值；下面再用 `maxGlowOverPixel ≤ 1` 把这个前提写成断言；
//   - 盘上果实在接盘附近（CS4 的 `kindRadius('fruit', 4)` 约 36.5 osu!px），192 也在它之外；
//   - 接盘自己的长线（hyperdash 期间被 `hyperDashCatcherTint` 染红）在参考图里同样画着，被差值减掉，脏不到 afterimage 的蓝色。
// 采样 y = 接盘线所在的行（1280×720 下是 618：长线覆盖 616.46–619.54，像素行 [618,619) 整行落在里面；与 `19b 收尾轮` 那条同一条线）。
//
// 残影的贡献（加法混合，形状覆盖率 0.25）：afterimage `255×0.25×afterimageTrailAlpha(e)`，hyperdashing `255×0.25×Σ dashTrailAlpha(e)`，按各自 tint 的通道。
// 期望值按暂停时读到的快照逐条算，断言用「不低于期望的一半」「不应该出现的通道 ≤ 8 LSB」——比旧写法「整体偏红 > 30」强的地方：
// 旧写法在暂停帧里会被接盘自己的红（`hyperDashCatcherTint` 的 OutQuint：e≈150ms 时已到 255×0.97）满足，M4（afterimage 颜色不跟随皮肤）也照样通过。
async function checkHyperTrailColours(
  page: Page,
  options: {
    readonly caseName: string
    readonly importSkin: boolean
    readonly oszId: number
    /** afterimage 应该有的通道：默认红是 R(0)，皮肤蓝是 B(2)。 */
    readonly afterimageChannel: 0 | 2
    /** hyperdashing 残影应该有的通道：默认红（`DEFAULT_HYPER_DASH_TINT`）与皮肤 `HyperDash: 255,0,0` 都是 R(0)。 */
    readonly hyperdashChannel: 0 | 2
  },
): Promise<void> {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)

  // fruit1（x=256=接盘默认位置，不需要任何按键）在 3000ms 被自动接住并携带 hyperDashTarget，`judge()` 在同一次 `advance()` 里把 `isHyperDashing`
  // 置真；fruit2（x=505，t=3150）没有自己的 hyperDashTarget，它在 3150 判定（接盘全程不移动，必然漏接）时把 `isHyperDashing` 复位，
  // 同时接盘开始一次 180ms 的红→白渐变。所以暂停必须落在 (3000, 3150) 里，见 `pauseTargetBefore` 的余量式子。
  //
  // 起点前置条件（02g 第三阶段第二段）：这两条与 `:612` 一样依赖「判定前后的帧是及时处理的」——约 150ms 的一次帧间隔落在 3000 附近（第二阶段 1/126 的概率），
  // 暂停会在 3150 之后落地，或第一条残影晚到。到达暂停目标那一刻（Escape 之前）检查 `evaluateFramePrecondition`，不满足就整段重来，至多 3 次；断言不放宽。
  const run = await establishFramePreconditionRun(`hyper-colour-${options.caseName}`, async (attempt) => {
    if (attempt === 1) await gotoSongSelect(page)
    else await reloadToSongSelect(page)
    if (options.importSkin) await importSkinViaSettings(page, buildFixtureCatch19bHyperOsk())
    await importOszAndStart(page, buildFixtureCatch19bHyperOsz(options.oszId))
    const frameMs = await sampleFrameMs(page)
    const target = pauseTargetBefore(HYPER_COLOUR_RESET_MS, frameMs)
    await installFrameProbe(page)
    await reachTrackTimeAndPause(page, target) // 到点的同一个页内任务里读检查点并派发 Escape
    const checkpoint = await takeCheckpointAtPause(page)
    const pre = evaluateFramePrecondition(
      checkpoint.probe,
      {},
      {
        frameMs,
        crossTrackMs: target,
        readAtPageMs: checkpoint.readAtPageMs,
        firstSpawnMs: checkpoint.spawnTimes.length > 0 ? Math.min(...checkpoint.spawnTimes) : null,
        checkpointTrackMs: checkpoint.trackTimeMs,
        latestCheckpointTrackMs: HYPER_COLOUR_RESET_MS - 0.5 * frameMs,
      },
    )
    if (!pre.ok) return { frameMs, target, pre, abandon: async () => {} }
    // 55 号票（a）：暂停是否真的落在 (fruit1, fruit2) 之间，要在暂停**之后**判。Escape 在到点的那一刻已经由页内派发，到它真正被消费之间还隔着渲染循环的调度，负载下可以任意长；
    // 此前只在 Escape 之前判了「离判定还有 max(30, 2 帧)」，Escape 晚到 fruit2 之后就被当成退出（夹具里 fruit2 是最后一个物件，`resultsPending`），页面离开游玩屏，
    // 红在「找不到 gameplay」。夹具现在在 fruit2 之后很久（5000，同一 x）还有一个物件，晚到的 Escape 照常暂停，这里读暂停时的谱面时刻：
    // 不在 (3000, 3150) 里就判本次运行作废，走既有的整段重来（`reloadToSongSelect`），断言一个字不放宽。
    await awaitPausedAndHideMenu(page)
    const paused = await readTrailsTrackTimeAndCatcherX(page)
    if (paused.trackTimeMs === null || paused.trackTimeMs >= HYPER_COLOUR_RESET_MS) {
      const reason = `P1 暂停落在 fruit2 判定（${HYPER_COLOUR_RESET_MS}）之后：暂停时谱面时刻 ${paused.trackTimeMs === null ? 'n/a' : paused.trackTimeMs.toFixed(1)}（目标 ${target.toFixed(1)}，检查点 ${pre.text.match(/checkpointTrack=[^ ]+/)?.[0] ?? 'n/a'}）`
      return {
        frameMs,
        target,
        pre: { ok: false, appStall: false, verdict: 'pause-landed-late' as const, reasons: [reason], text: `${pre.text} | ok=false reasons=[${reason}] | verdict=pause-landed-late` },
        abandon: async () => {},
      }
    }
    return { frameMs, target, pre, abandon: async () => {} }
  })
  const { frameMs, target } = run
  // 只记账：从判定前后到暂停之间的帧间隔窗口（`:612` 同款），万一暂停落点异常，能区分「暂停前卡了一下」与别的原因。
  const postPause = await readFrameCheckpoint(page)
  test.info().annotations.push({
    type: `02g-window-to-pause-${options.caseName}`,
    description: evaluateFramePrecondition(
      postPause.probe,
      {},
      {
        frameMs,
        crossTrackMs: target,
        readAtPageMs: postPause.readAtPageMs,
        firstSpawnMs: postPause.spawnTimes.length > 0 ? Math.min(...postPause.spawnTimes) : null,
        checkpointTrackMs: postPause.trackTimeMs,
        latestCheckpointTrackMs: HYPER_COLOUR_RESET_MS - 0.5 * frameMs,
      },
    ).text,
  })

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const samplePos = toCanvas(transform, 256 - 192, CATCHER_LINE_Y)
  const sampleX = Math.round(stageBox.left + samplePos.x)
  const sampleY = Math.round(stageBox.top + samplePos.y)

  const snapshot = await readTrailsTrackTimeAndCatcherX(page)
  expect(snapshot.trackTimeMs, '暂停后应该能读到有效的 trackTimeMs').not.toBeNull()
  expect(snapshot.catcherX, '暂停后应该能读到有效的 catcherX').not.toBeNull()
  const trackTimeMs = snapshot.trackTimeMs!
  expect(trackTimeMs, `暂停应该落在 fruit1 判定（3000）之后、fruit2 复位（${HYPER_COLOUR_RESET_MS}）之前，实际 ${trackTimeMs.toFixed(1)}`).toBeLessThan(HYPER_COLOUR_RESET_MS)
  test.info().annotations.push({
    type: '02g-hyper-colour-clock',
    description: `case=${options.caseName} frameMs=${frameMs.toFixed(2)} target=${target.toFixed(1)} trackTimeMs=${trackTimeMs.toFixed(2)} renderTrackTimeMs=${snapshot.renderTrackTimeMs === null ? 'n/a' : snapshot.renderTrackTimeMs.toFixed(2)} marginTo${HYPER_COLOUR_RESET_MS}=${(HYPER_COLOUR_RESET_MS - trackTimeMs).toFixed(1)}`,
  })

  const trails = snapshot.trails
  test.info().annotations.push({ type: `hyper-trails-${options.caseName}`, description: `count=${trails.length} entries=${JSON.stringify(trails)}` })

  const afterimages = trails.filter((e) => e.animation === 'afterimage')
  const hyperdashings = trails.filter((e) => e.animation === 'hyperdashing')
  const dashings = trails.filter((e) => e.animation === 'dashing')
  expect(afterimages.length, `hyperdash 触发瞬间应该恰好边缘触发一枚 afterimage，实际 ${afterimages.length}：${JSON.stringify(trails)}`).toBe(1)
  expect(hyperdashings.length, `hyperdash 持续期间应该按 16ms 间隔生成 hyperdashing 残影（窗口约 100ms，至少 1 条），实际 ${hyperdashings.length}`).toBeGreaterThanOrEqual(1)
  expect(dashings.length, `从未按过 Shift + 方向键，不应该出现 dashing 种类，实际 ${dashings.length}`).toBe(0)

  // 发光模型只用来记账（差值法已经把它排除了），顺手核对它与钩子几何一致，防止「排除口径」在某次几何改动后悄悄失效。
  // ⚠️ 不把 `catch-hitExplosion` 藏进参考图：藏掉的是「参考图里少画一层」，而它在可见图里仍然画着——它的贡献会被算进差值当作残影的。
  // 唯一的排除手段是采样点离发光足迹足够远，下面这条断言就是那个前提。 */
  for (const h of snapshot.hitLighting) {
    const m = glowCentreOf(h, snapshot.catcherX!, 4, stageBox)
    expect(
      Math.abs(m.cx - (stageBox.left + h.render.centreX)) + Math.abs(m.cy - (stageBox.top + h.render.centreY)) + Math.abs(m.k - h.render.pxPerUnit),
      `发光模型盒心 vs 钩子 render：model=${JSON.stringify(m)} hook=${JSON.stringify(h.render)}`,
    ).toBeLessThanOrEqual(1e-6)
  }
  const glowAtSample = maxGlowOverPixel(snapshot.hitLighting, snapshot.catcherX!, 4, stageBox, trackTimeMs, sampleX, sampleY)
  expect(glowAtSample, `采样点上的预测发光贡献应 ≤ 1 LSB（差值法本身也把它排除了）：${glowAtSample.toFixed(3)}`).toBeLessThanOrEqual(1)

  const shots = await screenshotWithAndWithoutTrails(page, ['catch-hitExplosion'])
  test.info().attach(`hyper-colour-${options.caseName}.png`, { body: shots.withTrails, contentType: 'image/png' })
  test.info().attach(`hyper-colour-${options.caseName}-no-trails.png`, { body: shots.withoutTrails, contentType: 'image/png' })
  // 两张截图抓的就是读快照的那一帧：暂停之后谱面时刻冻结，截图前后读到的值必须逐位相同。余量写进 annotation，核「截图那一帧离 3150 还有多远」。
  const afterShots = await readTrailsTrackTimeAndCatcherX(page)
  test.info().annotations.push({
    type: `02g-hyper-colour-clock-after-shots-${options.caseName}`,
    description: `trackTimeMs=${trackTimeMs.toFixed(3)} afterShots=${afterShots.trackTimeMs === null ? 'n/a' : afterShots.trackTimeMs.toFixed(3)} marginTo${HYPER_COLOUR_RESET_MS}=${afterShots.trackTimeMs === null ? 'n/a' : (HYPER_COLOUR_RESET_MS - afterShots.trackTimeMs).toFixed(1)}`,
  })
  expect(afterShots.trackTimeMs, `暂停后两张截图期间谱面时刻不应前进（截图抓的必须是读快照的那一帧）：${trackTimeMs} → ${afterShots.trackTimeMs}`).toBe(trackTimeMs)

  const contribution = await trailContributionAt(shots, sampleX, sampleY)
  const corner = await decodeAndSample(shots.withTrails, 5, 5)
  const refAtSample = await decodeAndSample(shots.withoutTrails, sampleX, sampleY)

  const afterimageElapsed = trackTimeMs - afterimages[0]!.spawnTimeMs
  const expectedAfterimage = 255 * ARGON_LINE_ALPHA * afterimageTrailAlpha(afterimageElapsed)
  const expectedHyper = hyperdashings.reduce((sum, e) => sum + 255 * ARGON_LINE_ALPHA * dashTrailAlpha(trackTimeMs - e.spawnTimeMs), 0)
  test.info().annotations.push({
    type: `hyper-colour-contribution-${options.caseName}`,
    description:
      `sample=(${sampleX},${sampleY}) contribution=${JSON.stringify(contribution)} refAtSample=${JSON.stringify(refAtSample)} corner=${JSON.stringify(corner)} ` +
      `expectedAfterimageLSB=${expectedAfterimage.toFixed(1)} expectedHyperdashLSB=${expectedHyper.toFixed(1)} afterimageElapsed=${afterimageElapsed.toFixed(1)} ` +
      `hyperdashElapsed=[${hyperdashings.map((e) => (trackTimeMs - e.spawnTimeMs).toFixed(1)).join(',')}] ` +
      `旧写法偏置来源(refAtSample−corner)=${JSON.stringify([refAtSample[0] - corner[0], refAtSample[1] - corner[1], refAtSample[2] - corner[2]])}`,
  })

  // 按通道汇总期望：afterimage 与 hyperdashing 落在同一通道时（默认红：都是 R）两份相加；其余通道期望 0。
  const channelName = ['R', 'G', 'B'] as const
  const expected: [number, number, number] = [0, 0, 0]
  expected[options.afterimageChannel] += expectedAfterimage
  expected[options.hyperdashChannel] += expectedHyper
  for (const c of [0, 1, 2] as const) {
    if (expected[c] > 0) {
      expect(
        contribution[c],
        `${options.caseName}：残影层在 ${channelName[c]} 通道上的贡献应约为 ${expected[c].toFixed(0)} LSB（afterimage ${expectedAfterimage.toFixed(0)} + hyperdashing ${expectedHyper.toFixed(0)} 按各自通道归并；不低于一半），实际 ${JSON.stringify(contribution)}`,
      ).toBeGreaterThanOrEqual(expected[c] * 0.5)
    } else {
      expect(
        Math.abs(contribution[c]),
        `${options.caseName}：残影层不应该在 ${channelName[c]} 通道上有贡献（afterimage ${options.afterimageChannel === 0 ? '红' : '蓝'}、hyperdashing 红），实际 ${JSON.stringify(contribution)}`,
      ).toBeLessThanOrEqual(8)
    }
  }

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
}

test('catch hyperdash：接住带 hyperDashTarget 的水果后自动触发一枚 afterimage + 周期性 hyperdashing 残影，无导入皮肤时颜色跟随官方默认红', { tag: '@gpu' }, async ({ page }) => {
  await checkHyperTrailColours(page, { caseName: 'hyper-default', importSkin: false, oszId: -19002, afterimageChannel: 0, hyperdashChannel: 0 })
})

// 19b 修复轮 3（`.tmp/19b-verify-r2.md` 第 4/6 节证伪修复轮 2 的归因，全文重写）：
//
// 修复轮 2 把云端实测到的像素偏差归因成"WebGL 加法混合 α 通道 + 透明画布合成到 DOM 的非线性传递
// 函数"——**这个归因是错的，已被核实方用同一冻结帧的对照实验推翻**：
//   ① 暂停菜单 `[data-testid="pause-menu"]` 是全屏 `rgba(0,0,0,0.65)` 遮罩，修复轮 2 的测试从未
//      隐藏它——遮罩把整帧亮度乘了 0.35，核实方同一帧下隐藏菜单前后实测 `(89,0,0)→(255,0,0)`，
//      修复轮 2 日志里的 `young=87` 正是 `89 − 遮罩下背景(2)`，不是渲染链路的非线性。
//   ② 冲刺 550ms 会在约 256ms 时撞上 x=512 的边界墙，之后约 300ms 的残影全部叠在墙边同一位置；
//      "elapsed 最小的条目"这个选择规则因此经常选到一条**与不透明接盘同位**的残影——读到的其实是
//      接盘本体（同一张窄贴图），不是残影自己干净的信号。
// 隐藏菜单 + 冲刺时间收短到不会撞墙 + 跳过与接盘当前位置重叠的条目后，逐条 `α` 与官方闭式公式
// `0.4*(1-e/800)^5` 的最大偏差只有 0.005（核实方 P2 与修复轮 1 的独立探针一致）——像素→字节链路
// 本身没有问题，之前"改成比值判据、不依赖传递函数形状"的整套设计前提不成立，一并删除，改回**逐条
// 精确值断言**（核实方探针 `.tmp/v-19b-r2-work/v19b-probe.spec.ts` 已经验证过这套手法本身能让
// M5/M5-render/M6/M7/M10 五个变异点各自精确红，本函数照搬它的技术手法，不是重新发明）：
//   - 暂停之后用 `hidePauseMenuForPixels`（`tests/helpers/pauseMenu.ts`）把暂停菜单设成 `opacity:0`——画面/游戏状态不受影响，只是不再叠这层黑色半透明壳；
//     不用 `visibility:hidden`：它让叠层退出命中测试，17e 之后光标不淡出（原因见该函数头注释）。
//   - 等 `currentTrackTimeMs>=400` 再开始按键（跳过起播瞬间的抖动窗口），冲刺只保持**谱面时间**
//     200ms（用 `waitForFunction` 追 `currentTrackTimeMs>=t0+200`，不是墙钟 `waitForTimeout`）——
//     `BASE_DASH_SPEED=1.0 osu!px/ms` 时最多移动 200px，从 x=256 起步不会碰到任何一侧的边界。
//   - 跳过 `|entry.x - catcherX|*transform.scale < 14` 的条目——这类条目在画面上与当前接盘位置
//     几乎重叠，测到的信号混杂了接盘本体，不是残影自己的干净读数。
//   - 颜色通道按**测试预期的方向**（`expectedDirection`）映射，不是 `entry.direction`——本函数只
//     统计"全程只朝一个方向移动"场景里应该冻结成同一个方向的条目（同官方 `CatcherArea.cs:129-132`
//     "只在真的发生位移时才更新朝向"，开局前 1 条粘滞默认值的条目已经被下面的结构检查单独处理、
//     不进入这条逐条像素断言）。
//   - 背景取"同一行、残影右侧 6px 间隙处"的像素（不是画面角落的固定点）——与被测像素在同一帧同一
//     Y 坐标，避免画面其它区域（渐晕/其它元素）带来的背景色差异。
async function runDashingAlphaPrecisionCheck(page: Page, direction: 'right' | 'left'): Promise<void> {
  const key = direction === 'right' ? 'ArrowRight' : 'ArrowLeft'
  const expectedDirection = direction === 'right' ? 1 : -1

  const currentTrackTimeMs = async (): Promise<number> =>
    page.evaluate(() => (window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1)

  // 跳过起播瞬间的抖动窗口——核实方探针同款做法。
  await page.waitForFunction(
    () => ((window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1) >= 400,
    undefined,
    { polling: 'raf', timeout: 20000 },
  )

  // 02g：本次运行的帧间隔——下面「至少 N 条」的 N 按它推（残影每帧至多一条，200ms 窗口里的条数取决于帧长）。按键之前采，≤1s 墙钟，
  // 谱面时刻停在 ≈1.5s，这个夹具的唯一物件在 9000ms，不受影响。
  const frameMs = await sampleFrameMs(page)
  await page.keyboard.down('Shift')
  await page.keyboard.down(key)
  const t0 = await currentTrackTimeMs()
  // 追**谱面时间**推进 200ms，不是墙钟——200px 的最大位移不会撞到任何一侧边界（核实报告第 4 节
  // 证伪的"撞墙后残影全叠一起"就是修复轮 2 用墙钟 `waitForTimeout(550)` 撑出来的缺陷）。
  await page.waitForFunction(
    (target) => ((window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1) >= target,
    t0 + 200,
    { polling: 'raf', timeout: 20000 },
  )
  // 先松开 Shift 再按 Escape：官方 GlobalActionContainer 是 Modifiers 匹配（pinned-framework `KeyCombination.cs:144-152`），
  // 按住 Shift 时裸 Escape 不算返回键，暂停不会发生。松开后冲刺停止，200ms 窗口里已生成的残影仍在（寿命 800ms）。
  await page.keyboard.up('Shift')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await page.keyboard.up(key)

  const snapshot = await readTrailsTrackTimeAndCatcherX(page)
  test.info().annotations.push({ type: `alpha-precision-trails-${direction}`, description: `trackTimeMs=${snapshot.trackTimeMs} catcherX=${snapshot.catcherX} count=${snapshot.trails.length} entries=${JSON.stringify(snapshot.trails)}` })

  expect(snapshot.trackTimeMs, '暂停后应该能读到有效的 trackTimeMs').not.toBeNull()
  expect(snapshot.catcherX, '暂停后应该能读到有效的 catcherX').not.toBeNull()
  const trackTimeMs = snapshot.trackTimeMs!
  const catcherX = snapshot.catcherX!
  const renderTrackTimeMs = snapshot.renderTrackTimeMs
  const allDashingEntries = snapshot.trails.filter((e) => e.animation === 'dashing')
  expect(allDashingEntries.length, `应该有存活的 dashing 残影，实际 ${JSON.stringify(snapshot.trails)}`).toBeGreaterThan(4)

  const strayDirectionEntries = allDashingEntries.filter((e) => e.direction !== expectedDirection)
  expect(
    strayDirectionEntries.length,
    `全程只朝 ${direction} 移动，最多允许 1 条"按键第一帧之前的粘滞朝向"残留，实际 ${JSON.stringify(allDashingEntries.map((e) => e.direction))}`,
  ).toBeLessThanOrEqual(1)

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const displayScale = CATCHER_NATIVE_SCALE * catcherScale(4) * transform.scale
  const textureWidthPx = 16 * displayScale
  const half = textureWidthPx / 2

  // 02g 第三阶段：同一个暂停帧截两张（残影层可见 / 隐藏），背景取同一像素位置上参考图的值，见 `screenshotWithAndWithoutTrails`。
  const shots = await screenshotWithAndWithoutTrails(page)
  const png = shots.withTrails
  test.info().attach(`alpha-precision-${direction}.png`, { body: png, contentType: 'image/png' })
  test.info().attach(`alpha-precision-${direction}-no-trails.png`, { body: shots.withoutTrails, contentType: 'image/png' })

  const leftCh = expectedDirection === 1 ? 0 : 2
  const rightCh = expectedDirection === 1 ? 2 : 0

  const rows: string[] = []
  const clockRows: ClockRow[] = []
  const baselineProbes: string[] = []
  let checked = 0
  let worst = 0
  let worstLegacy = 0
  const corner = await decodeAndSample(png, 5, 5)
  for (const entry of allDashingEntries) {
    if (entry.direction !== expectedDirection) continue
    if (Math.abs(entry.x - catcherX) * transform.scale < 14) continue // 与当前接盘位置重叠，跳过
    const elapsed = trackTimeMs - entry.spawnTimeMs
    if (elapsed < 0 || elapsed >= 800) continue
    const predicted = 0.4 * Math.pow(1 - elapsed / 800, 5)
    const centre = toCanvas(transform, entry.x, CATCHER_LINE_Y)
    const canvasCentreX = stageBox.left + centre.x
    const canvasCentreY = Math.round(stageBox.top + centre.y)
    const leftX = Math.round(canvasCentreX - half / 2)
    const rightX = Math.round(canvasCentreX + half / 2)
    const leftPixel = await decodeAndSample(png, leftX, canvasCentreY)
    const rightPixel = await decodeAndSample(png, rightX, canvasCentreY)
    // 背景 = 同帧、残影层隐藏、同一像素位置。旧写法取画面角落 (5,5)：兜底渐变背景在接盘线那一行比角落亮 3–4 LSB，是 +0.0146 常数偏置的来源
    // （`screenshotWithAndWithoutTrails` 头注释）；旧分母 `255 − bg` 也不是加法混合的增量（`255 × α`），改成贴图通道满值 255（窄贴图左红右蓝，均为 255）。
    // 判别式：本 helper 里没有打击发光（`buildFixtureCatch19bDashOsz` 只有 `t=9000` 一个物件，采样时刻没有任何物件被接住），所以 `worst ≤ 0.03`
    // 若变红，要去残影自己的曲线 / 朝向 / 贴图上找原因，不是发光污染。
    // ⚠️ **按断言的唯一消息文本定位，不要按行号**：
    //   - 本 helper（dashing）：`至少 ${minChecked} 条不与接盘重叠的 dashing 残影`（checked）、`逐条 α 与 0.4*(1-e/800)^5 的最大偏差应该 <=0.03`（worst）
    //   - hyperdashing：`至少 ${MIN_CHECKED_HYPER} 条不与接盘/彼此重叠的 hyperdashing 残影`（checked）、`逐条 R 通道 α 与 0.4*(1-e/800)^5 的最大偏差应该 <=0.03`（worst）
    // 另注：本 helper 的跳过阈值 `< 14` 是**画布像素**（不是单位），与 hyperdashing 的 `tooCloseToCatcher`（`< half + 6`，≈10.79px）是两个不同的守卫，勿混。
    const refLeft = await decodeAndSample(shots.withoutTrails, leftX, canvasCentreY)
    const refRight = await decodeAndSample(shots.withoutTrails, rightX, canvasCentreY)
    if (baselineProbes.length < 3) baselineProbes.push(`row=${canvasCentreY} corner=${JSON.stringify(corner)} refLeft=${JSON.stringify(refLeft)} refRight=${JSON.stringify(refRight)}`)
    const aLeft = (leftPixel[leftCh] - refLeft[leftCh]) / TEXTURE_CHANNEL_FULL
    const aRight = (rightPixel[rightCh] - refRight[rightCh]) / TEXTURE_CHANNEL_FULL
    worst = Math.max(worst, Math.abs(aLeft - predicted), Math.abs(aRight - predicted))
    // 旧口径（角落背景、分母 255 − bg）算出来的同一批数，只记账，用来在同一次运行里对照改前改后。
    const legacyLeft = (leftPixel[leftCh] - corner[leftCh]) / (255 - corner[leftCh])
    const legacyRight = (rightPixel[rightCh] - corner[rightCh]) / (255 - corner[rightCh])
    worstLegacy = Math.max(worstLegacy, Math.abs(legacyLeft - predicted), Math.abs(legacyRight - predicted))
    clockRows.push({ spawnTimeMs: entry.spawnTimeMs, elapsedMs: elapsed, measured: [aLeft, aRight], predicted })
    rows.push(`e=${elapsed.toFixed(1)} aL=${aLeft.toFixed(3)} aR=${aRight.toFixed(3)} pred=${predicted.toFixed(3)} L=${JSON.stringify(leftPixel)} R=${JSON.stringify(rightPixel)} refL=${JSON.stringify(refLeft)} refR=${JSON.stringify(refRight)}`)
    checked++
  }
  test.info().annotations.push({ type: `alpha-precision-rows-${direction}`, description: `checked=${checked} worst=${worst.toFixed(4)} worstLegacy=${worstLegacy.toFixed(4)} ${rows.join(' | ')}` })
  test.info().annotations.push({ type: `02g-alpha-clock-${direction}`, description: describeAlphaClocks(trackTimeMs, renderTrackTimeMs, clockRows) })
  test.info().annotations.push({ type: `02g-baseline-${direction}`, description: baselineProbes.join(' | ') })

  // M7（dashing α 恒 0）与 M5-render（sprite.scale.x 不乘 entry.direction）：前者会让每一条的
  // 实测 α 都趋近 0（与预测偏差巨大）；后者会让镜像方向（向左测试）的颜色通道整体读反，两者都会
  // 让 worst 远超 0.03；`checked>=6` 兜底"条目数量本身够不够多"（M5：生成时方向恒为 1，会让"向左"
  // 这条测试几乎找不到 direction=-1 的条目）。
  // 02g：「6」是云端 60 Hz 的数（200ms 窗口约 12 条残影、跳过与接盘重叠的最新一条后仍有 11 条，6 是个宽松的存在性下限）。本机一帧约 31ms：
  // 200ms 约 6.4 帧，残影每帧至多一条 ⇒ 6–7 条，减去与接盘同位的最新一条，干净的只有 5–6 条。02g 第二阶段 ×97 的读数：96 次 `checked` ≥ 6，
  // 1 次 = 5（向左那条，`count=6`），所以固定的 6 在本机压在一帧的随机性上。改成按本次运行的帧长推：窗口帧数 − 2（一条与接盘同位，再容忍一帧掉帧，
  // 与 19c 的阈值同一约定），上限仍是原来的 6，所以 60 Hz 下与旧值完全一致；下限取 2，防止帧长异常大时断言失去意义。
  const minChecked = Math.min(6, Math.max(2, Math.floor(200 / frameMs) - 2))
  test.info().annotations.push({ type: `02g-dash-floor-${direction}`, description: `frameMs=${frameMs.toFixed(2)} minChecked=${minChecked} checked=${checked} entries=${allDashingEntries.length}` })
  expect(checked, `至少 ${minChecked} 条不与接盘重叠的 dashing 残影（本次运行帧长 ${frameMs.toFixed(1)}ms）：${rows.join('\n')}`).toBeGreaterThanOrEqual(minChecked)
  // M6（OutQuint 换成线性）：官方 OutQuint 闭式公式与线性在这个 elapsed 范围内差异明显（核实方
  // P2 干净对照实测最大偏差只有 0.0051，本函数用 0.03 留出充分余量，換成线性会让 worst 远超它）。
  expect(worst, `逐条 α 与 0.4*(1-e/800)^5 的最大偏差应该 <=0.03：\n${rows.join('\n')}`).toBeLessThanOrEqual(0.03)
}

test('19b 修复轮 3：dashing 残影像素级精确 α（向右移动，direction=1 不镜像：左红右蓝）', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  // 核实报告第 4 节证伪修复轮 2 的归因——真正原因之一是这层暂停菜单遮罩还盖在画面上（0.65 全屏黑，
  // 把整帧亮度乘了 0.35）。暂停之后由 `runDashingAlphaPrecisionCheck` 里的 `hidePauseMenuForPixels` 藏掉。
  await importSkinViaSettings(page, buildFixtureCatch19bNarrowCatcherOsk())
  await importOszAndStart(page, buildFixtureCatch19bDashOsz())

  await runDashingAlphaPrecisionCheck(page, 'right')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------
// PNG 解码（与 tests/helpers/skin39c-catch.ts 的 decodePng 同一套手写反滤镜算法，逐字复制，
// 不 import 那份文件——见本文件头注释与 tests/helpers/catch19b-fixtures.ts 头注释同一条理由）。
// ---------------------------------------------------------------------

async function decodeAndSample(png: Buffer, x: number, y: number): Promise<[number, number, number, number]> {
  const { inflateSync } = await import('node:zlib')
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idatChunks: Buffer[] = []
  while (offset < png.length) {
    const len = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const data = png.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prevRow = Buffer.alloc(stride)
  let rawOffset = 0
  for (let yy = 0; yy < height; yy++) {
    const filterType = raw[rawOffset]!
    rawOffset += 1
    const row = Buffer.from(raw.subarray(rawOffset, rawOffset + stride))
    rawOffset += stride
    for (let xx = 0; xx < stride; xx++) {
      const a = xx >= channels ? row[xx - channels]! : 0
      const b = prevRow[xx]!
      const c = xx >= channels ? prevRow[xx - channels]! : 0
      let pred = 0
      if (filterType === 1) pred = a
      else if (filterType === 2) pred = b
      else if (filterType === 3) pred = Math.floor((a + b) / 2)
      else if (filterType === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[xx] = (row[xx]! + pred) & 0xff
    }
    row.copy(pixels, yy * stride)
    prevRow = row
  }
  const i = y * stride + x * channels
  return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, channels === 4 ? pixels[i + 3]! : 255]
}
