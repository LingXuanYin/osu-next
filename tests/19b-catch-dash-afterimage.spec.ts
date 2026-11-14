// 19b 号票：catch 冲刺/hyperdash 残影——端到端验收。前三条测试覆盖票面验收条 1（`src/modes/catch/
// CatchPlayfieldRenderer.ts` 头注释「19b 号票」相关段落）：
//   1. 生成时机（16ms 间隔、Dashing/HyperDashing 门控）+ 800ms 淡出剪除。
//   2. hyperdash 自动触发一枚 afterimage + 周期性 hyperdashing 残影，默认色（无导入皮肤）跟随官方
//      默认红 `Catcher.DEFAULT_HYPER_DASH_COLOUR`。
//   3. 导入声明 `[CatchTheBeat] HyperDashAfterImage` 的皮肤后，afterimage 颜色独立跟随（不是恒等于
//      HyperDash 那份颜色）。
// 19b 修复轮 2（`.tmp/19b-verify-r1.md` M5/M6/M7 缺口）新增三条：
//   4. dashing 残影像素级精确 α（向右移动，direction=1 不镜像）——按官方公式逐条预测，不是只看
//      单调性；覆盖 M6（缓动换错）/M7（α 恒 0）。
//   5. dashing 残影像素级精确 α + 朝向冻结守护（向左移动，direction=-1 镜像）——覆盖 M5（朝向
//      不冻结）。两条都是单方向移动到底，不掉头，残影不会在空间上互相重叠。
//   6. D19 层序：暂停帧里果实与接盘重叠处显示接盘颜色（果实层固定排在接盘层之下）。
// hyperdashing 专属的 α 精确测试为什么没有单独一条——见下方 D19 测试前的说明注释。
//
// 断言纪律：残影条目的存在/数量/种类/间隔走 `window.__owCatchTrails()`（生产测试钩子，见
// `CatchPlayfieldRenderer.ts` 构造函数头注释）——这是结构化状态，比像素采样更精确、也更不依赖
// GPU 渲染细节；颜色断言走 `page.screenshot()` 真实解码像素（CLAUDE.md 硬规则：贴图/颜色断言不能
// 读 DOM/CSS）。落点坐标复用渲染器自己导出的 `computeTransform`/`toCanvas`，不在测试里重新拼一遍
// 换算公式。
//
// 第一条测试全程不使用 `page.keyboard.press('Escape')` 暂停——catch 的 `ResumeGate` 是 `'countdown'`
// （真实耗时，见 `tests/39c-catch-gameplay.spec.ts` `pauseGameplay` 头注释「一局只暂停一次」的教训），
// 只同步读取 `window.__owCatchTrails()`/`window.__owGameplayRuleset()`，不需要冻结画面。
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

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitUntilTrackTime, waitForNextRenderFrame, seekToTrackTime } from './helpers/gameplayReady'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import {
  buildFixtureCatch19bDashOsz,
  buildFixtureCatch19bHyperOsz,
  buildFixtureCatch19bHyperOsk,
  buildFixtureCatch19bNarrowCatcherOsk,
  buildFixtureCatch19bSingleFruitOsz,
  buildFixtureCatch19bGreenComboOsk,
  buildFixtureCatch19bHyperWarmupOsz,
  buildFixtureCatch19bAfterImageHeightOsz,
  buildFixtureCatch19bGrayCatcherOsk,
} from './helpers/catch19b-fixtures'
import { computeTransform, toCanvas, CATCHER_LINE_Y, kindRadius, afterImageAlpha, afterImageOffsetY, afterImageScaleMultiplier } from '../src/modes/catch/CatchPlayfieldRenderer.ts'
import { CATCHER_NATIVE_SCALE, catcherScale, ALLOWED_CATCH_RANGE } from '../src/modes/catch/geometry.ts'
import { glowCentreOf, maxGlowOverPixel, type GlowEntryInput } from './helpers/catch19e-glow-footprint'

interface CatchTrailEntrySnapshot {
  spawnTimeMs: number
  x: number
  direction: 1 | -1
  state: string
  animation: 'dashing' | 'hyperdashing' | 'afterimage'
}

/** hyperdashing 精确 α 用例要求的「互不重叠、也不与接盘/fruit1 重叠」的残影条数下限。02g：原值 3 来自云端 60 Hz（暂停在约 3150，实测
 *  `checked=6`）。本机一帧约 31ms：暂停目标按 `FRUIT2_JUDGE_MS − 2 帧` 推（≈3118）之后，按键到暂停之间只来得及生成 3–5 条 hyperdashing 残影，
 *  其中第 1 条叠在 fruit1 的覆盖区里、最新一条与接盘同位，干净的是「条数 − 2」。
 *  读数（02g 第二阶段，`--repeat-each 40`，目标 3117.4–3117.6，暂停落点 3117.7–3148.6，没有一次落在判定之后）：
 *  `hyperdashingEntries` 为 3/4/5 各 1/28/11 次，`checked` 为 1/2/3 各 1/31/8 次。旧目标 3150 的那 40 次里 `checked` 是 3–4，
 *  但同一批有 5 次暂停落在判定之后（D102 第一种模式）。「离判定够远」与「3 条干净残影」在本机 31ms 帧下不能同时满足：
 *  要 3 条得暂停到约 3137 之后，离判定只剩约 43ms，而暂停落点比目标晚 0–31ms。
 *  下限取 1，与同一用例里 `hyperdashingEntries > 2`（≥3 条 ⇒ 干净 ≥ 1）是同一个条件。一条干净残影足够判别：OutQuint 换成线性时
 *  e=31ms 处线性的 α 是 0.385（官方曲线 0.328），与预测差约 0.06，远大于 0.03；颜色改黑（M10）让 aRed 趋近 0。
 *  （02g 第三阶段：此前这里还写了「再加本机读数的固定偏置约 +0.02」——那个偏置是背景基线取错，已在读数方式里消除，见 `screenshotWithAndWithoutTrails`。） */
const MIN_CHECKED_HYPER = 1

/** `buildFixtureCatch19bHyperWarmupOsz` 的 fruit2 判定时刻（`tests/helpers/catch19b-fixtures.ts`，x=505）——判定后 `isHyperDashing` 复位、物件全部判完进结算。 */
const FRUIT2_JUDGE_MS = 3180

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

async function readTrails(page: Page): Promise<CatchTrailEntrySnapshot[]> {
  return page.evaluate(() => (window as unknown as { __owCatchTrails?: () => CatchTrailEntrySnapshot[] }).__owCatchTrails?.() ?? [])
}

async function readTrailsAndTrackTime(page: Page): Promise<{ trails: CatchTrailEntrySnapshot[]; trackTimeMs: number | null }> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __owCatchTrails?: () => CatchTrailEntrySnapshot[]
      __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null
    }
    return { trails: w.__owCatchTrails?.() ?? [], trackTimeMs: w.__owGameplayRuleset?.()?.currentTrackTimeMs ?? null }
  })
}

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

/** 等到玩法核心的 `currentTrackTimeMs` ≥ `target`（rAF 轮询，与 `:612` 同一写法）。返回的是「看到这一帧 ≥ 目标」的那一刻之后；按 Escape 之前的前置条件检查
 *  （`evaluateFramePrecondition`）就在这一刻做，所以 Escape 之前就能判本次作废，不必先暂停。 */
async function reachTrackTime(page: Page, target: number): Promise<void> {
  await page.waitForFunction(
    (t) => ((window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1) >= t,
    target,
    { polling: 'raf', timeout: 20000 },
  )
}

/** 按 Escape 暂停，等到 `data-play-state` 变成 paused，藏掉暂停菜单并等光标淡完、渲染循环又走了一帧（`hidePauseMenuForPixels`）。Escape 在 fruit2 判定之后落地会被当成退出（`resultsPending`，D102 第一种模式），
 *  所以调用前的目标要按 `pauseTargetBefore` 留足两帧。 */
async function pauseNow(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await awaitPausedAndHideMenu(page)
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

async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-19b-catch.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function getStageBox(page: Page): Promise<{ width: number; height: number; left: number; top: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

test('catch 冲刺残影：不按键/只走不冲刺时零残影，冲刺时按 16ms 间隔生成、800ms 后全部淡出剪除', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19bDashOsz())

  const initialTrails = await readTrails(page)
  expect(initialTrails, `刚起步、完全没按键，不应该有任何残影：${JSON.stringify(initialTrails)}`).toEqual([])

  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(300)
  await page.keyboard.up('ArrowRight')
  const walkOnlyTrails = await readTrails(page)
  expect(walkOnlyTrails, `只走不冲刺（未按 Shift）不应该生成残影：${JSON.stringify(walkOnlyTrails)}`).toEqual([])

  await page.waitForTimeout(100)

  await page.keyboard.down('Shift')
  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(300)
  const { trails: dashTrails } = await readTrailsAndTrackTime(page)
  await page.keyboard.up('ArrowRight')
  await page.keyboard.up('Shift')

  // advisor 复核点 1（2026-09-25）：`page.keyboard.up()` 松开的物理键必须真的匹配 `input.ts` 在
  // `down` 时记录的那把——`HeldActionTracker`（`SimultaneousBindingMode.Unique` 语义）要求绑定给
  // 一个动作的全部物理键都松开才算松开。这里显式核实 `ruleset.dashing` 确实回到了 false，
  // 不然下面 950ms 之后的"应该全部淡出"断言，红了也分不清是淡出/剪除逻辑的锅还是键盘事件没配对的锅。
  const dashingAfterRelease = await page.evaluate(
    () => (window as unknown as { __owGameplayRuleset?: () => { dashing: boolean } | null }).__owGameplayRuleset?.()?.dashing,
  )
  expect(dashingAfterRelease, 'keyboard.up 之后 ruleset.dashing 应该回到 false——如果仍是 true，说明松开事件没有匹配上按下时记录的物理键，不是残影淡出逻辑的问题').toBe(false)

  test.info().annotations.push({ type: 'dash-trails', description: `count=${dashTrails.length} entries=${JSON.stringify(dashTrails)}` })

  // 02g：条数按本次运行的帧长定——残影每帧至多生成一条（官方 `CatcherArea.cs:115` 的 16ms 生成门）。本机 `--gpu` 实测一帧约
  // 31ms，300ms 里约 10 条（02g 第二阶段 ×10 读到的就是 count=10）；云端 60 Hz 时代是约 18 条。下限 5 是"确实在按帧持续生成"
  // 的存在性门槛，不再写成某个帧率下的精确条数。
  expect(dashTrails.length, `按住冲刺+方向键 300ms，应该生成多条残影（本机一帧约 31ms ⇒ 约 10 条），实际 ${dashTrails.length}`).toBeGreaterThan(5)
  for (const e of dashTrails) {
    expect(e.animation, `冲刺时生成的种类应该恒是 dashing（没有触发 hyperdash），实际 ${e.animation}`).toBe('dashing')
  }
  const sorted = [...dashTrails].sort((a, b) => a.spawnTimeMs - b.spawnTimeMs)
  for (let i = 1; i < sorted.length; i++) {
    const delta = sorted[i]!.spawnTimeMs - sorted[i - 1]!.spawnTimeMs
    expect(delta, `相邻残影生成间隔应该 >=16ms（CatcherArea.cs:115），实际第${i}对 delta=${delta}`).toBeGreaterThanOrEqual(15.9)
  }

  // 松开按键之后不再新生成，继续真实经过 950ms（> 800ms 淡出时长 + 余量），全部应该被剪掉。
  await page.waitForTimeout(950)
  const decayedTrails = await readTrails(page)
  expect(decayedTrails, `松开冲刺键后经过 950ms（>800ms 淡出时长），全部残影应该已经淡出剪除：${JSON.stringify(decayedTrails)}`).toEqual([])

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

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

test('catch hyperdash：接住带 hyperDashTarget 的水果后自动触发一枚 afterimage + 周期性 hyperdashing 残影，无导入皮肤时颜色跟随官方默认红', async ({ page }) => {
  await checkHyperTrailColours(page, { caseName: 'hyper-default', importSkin: false, oszId: -19002, afterimageChannel: 0, hyperdashChannel: 0 })
})

test('catch hyperdash：导入声明 [CatchTheBeat] HyperDashAfterImage 的皮肤后，afterimage 颜色独立跟随（不等同于 HyperDash 颜色）', async ({ page }) => {
  await checkHyperTrailColours(page, { caseName: 'hyper-skin', importSkin: true, oszId: -19003, afterimageChannel: 2, hyperdashChannel: 0 })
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

test('19b 修复轮 3：dashing 残影像素级精确 α（向右移动，direction=1 不镜像：左红右蓝）', async ({ page }) => {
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

test('19b 修复轮 3：dashing 残影像素级精确 α + 朝向冻结守护（向左移动，direction=-1 镜像：左蓝右红）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatch19bNarrowCatcherOsk())
  await importOszAndStart(page, buildFixtureCatch19bDashOsz())

  await runDashingAlphaPrecisionCheck(page, 'left')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 19b 修复轮 3：修复轮 2 曾经在这里删掉一条"hyperdashing 残影像素级精确 α"测试，理由是"颜色已经由
// 前两条 hyperdash 测试覆盖，dashing 的两条精确 α 测试已经验过 trailAlpha() 这条共用曲线"——
// **这个理由被核实方的 M10 变异证伪**：把 hyperdashing 残影颜色改成纯黑，`:149` 那条默认色测试
// 仍然绿（采样点被接盘自身的红满足，接盘颜色不是残影颜色）、`:208` 那条皮肤色测试的 B 通道来自
// afterimage 不是 hyperdashing——两条既有测试都测不出"hyperdashing 这个动画种类自己的颜色被改错"。
// dashing 的两条精确 α 测试只验证了 α 曲线本身（`trailAlpha()`），从未检查过 hyperdashing 分支的
// 颜色选择（`updateTrailVisual` 里 `entry.animation==='hyperdashing'?hyperColours.catcher:...`）。
//
// 本轮第一版（默认皮肤回落矩形 + 只按 `ArrowRight` 不按 `Shift`）云端实测（槽位 19b-r3b 首跑）红在
// `pixel=[255,96,32] bg=[255,59,59]`——诊断出两处问题，照抄 `runDashingAlphaPrecisionCheck` 的
// 断言"形式"并不够，物理前提也必须一致：
//   ① 只按 `ArrowRight` 不按 `Shift`：`speed=(dashPressed?BASE_DASH_SPEED:BASE_WALK_SPEED)*
//      hyperDashModifier`（`CatchRuleset.ts:487/623`），不按 `Shift` 时 `dashPressed=false`，
//      实际时速只有 `BASE_WALK_SPEED*hyperDashModifier`；回落矩形半宽（CS4 下
//      `catchWidthHalfForRender/ALLOWED_CATCH_RANGE≈61osu!px`）远大于不冲刺时的生成间距，条目
//      全部互相视觉重叠，`add` 加法混合下同一像素叠加了多条残影的 α，读数远超单条残影自己的曲线。
//   ② 重叠判据/背景采样两处数字（`<14`、`+20`）是从窄贴图测试原样抄的，没有按这条用例实际的贴图
//      宽度/生成间距重新推导，即使①修好也验不出干净信号。
// 本轮改成与 `runDashingAlphaPrecisionCheck` 真正同构（不只是断言"形似"）：换成窄贴图
// （`buildFixtureCatch19bNarrowCatcherOsk()`，未声明 `HyperDash`，`resolveHyperDashColours().
// catcher` 落到官方默认 `DEFAULT_HYPER_DASH_TINT=0xff0000`）+ 按住 `Shift+ArrowRight`（真正的
// dash 速度 `BASE_DASH_SPEED*hyperDashModifier`——`hyperDashModifier=velocity/BASE_DASH_SPEED`，
// `velocity=positionDifference/Math.max(1.0,timeDifference-1000/60)`（官方 `Catcher.
// OnNewResult` 分母减一帧，`CatchRuleset.ts:520/:742` 逐字镜像了这一行——这是"已经在冲刺"时的
// 速度公式，不是"要不要触发 hyperdash"的判据，那条判据在 `convert.ts` 的
// `computeHyperDashTargets`，用的是另一套 `1000/60/4` 常量，见 `catch19b-fixtures.ts` 头注释
// 四次订正踩过的坑）。fruit2=3150 那版公式预测 `249/(150-16.67)≈1.867`，云端实测（HYPER_DEBUG
// 调试日志）移动期条目间距折算约 1.87osu!px/ms——公式与实测吻合，不是估算。当前夹具（fruit2=
// 3180）公式预测 `249/(180-16.67)≈1.525`；16ms 生成间隔预测≈24 osu!px，远大于 16px 窄贴图半宽，
// 条目彼此不重叠，方向成立。
//
// 收尾轮订正——皮肤从窄贴图（左红右蓝）换成均匀灰（`buildFixtureCatch19bGrayCatcherOsk()`）：
// 核实报告指出裁定要求"G/B 都要≈背景"，但左红右蓝贴图的两个颜色**原色的 G 分量恒为 0**
// （`(255,0,0)`/`(0,0,255)`），乘任何 tint 时 `0×tintG/255` 恒为 0——不管往两半加多少条 G 断言，
// tint 从红 `(255,0,0)` 错改成黄 `(255,255,0)` 时左半结果 `(255×255/255,0×255/255,0×0/255)=
// (255,0,0)` 与右半结果 `(0×255/255,0×255/255,255×0/255)=(0,0,0)` 都跟原来一模一样——这不是"漏
// 加了一条断言"能补上的口径缺口，是这份贴图对 tint 的绿色分量结构性瞎，加多少条 G 断言都测不出来
// （逐项验算过，不是猜测）。改成原色三通道相等的灰 `(128,128,128)`：乘红 tint 得
// `(128,0,0)`，乘黄 tint `(255,255,0)` 得 `(128,128,0)`——绿色分量会跟红色分量按同一条 α 曲线一起
// 冒出来，G 断言才是真的在测。不再需要按左右两色分别取样（贴图统一），改成单点采样接盘中心；
// 朝向镜像（M5-render）由两条 dashing 测试独立覆盖，本测试从未验证过镜像，换贴图不损失覆盖。
test('19b 收尾轮：hyperdashing 残影像素级精确 α（灰贴图，R 通道逐条量，G/B≈背景，另见「tint 改黄」变异守护）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  const currentTrackTimeMs = async (): Promise<number> =>
    page.evaluate(() => (window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1)
  // 02g 第三阶段第二段（`:612` 起点迟到 1/40）：到 `t0` 读完为止的这一段，整个包进 `establishFramePreconditionRun`——`t0` 读完、暂停之前检查起点前置条件
  // （`evaluateFramePrecondition`：判定前后的 rAF 间隔 ≤ 2 帧、判定后第一条残影 − 3000 ≤ 2 帧），不满足判本次作废、`reloadToSongSelect` 之后整段重来，至多 3 次，
  // 连续 3 次才红；verdict 是 `app-main-thread-stall`（有长任务/长动画帧重叠）时不重试、直接红（产品卡顿不能用重试盖过去）。
  // 第二阶段那次红（b-final-x40）的现场：`t0 = 3149.1` 且整局第一条 hyperdashing / afterimage 的 `spawnTimeMs` 也是 3149.121——判定 fruit1（3000）之后
  // 没有任何一帧被处理过，直到 3149，所以是一次约 150ms 的帧间隔，不是 `keyboard.down` 的往返（往返慢的话，帧照跑，早该有 3012、3043… 的条目）。
  // 其余 125 次（`.tmp/02g-p2/` 全部带 `02g-frame-target` 的运行，共 126 次）：判定后第一帧 − 3000 为 0.2–30.9ms（p50 25.1）；`t0` − 该帧为 0（114 次）或约一帧（11 次，最大 31.2）。
  // 页内有长任务 / 长动画帧 ⇒ 应用主线程；没有而 rAF 间隔大 ⇒ 合成器 / vsync（第二阶段的 about:blank 探针在无头里 150 帧里就有一次 125ms）。
  const run = await establishFramePreconditionRun('hyper-alpha', async (attempt) => {
    if (attempt === 1) await gotoSongSelect(page)
    else await reloadToSongSelect(page)
    await importSkinViaSettings(page, buildFixtureCatch19bGrayCatcherOsk())
    // 预热果实（t=1500）——核实报告第 8 节记录的"接住第一个果实后约 115-120ms 的 rAF 停顿"（与
    // 19b 无关的既有缺陷，NOTRAIL 对照实验证实过）只在**第一次**接果实时出现；先接一个不带
    // hyperDashTarget 的预热果实，把这个停顿消耗掉，后面真正触发 hyperdash 的那次接果实就不会再
    // 撞上它，采样窗口不再脆弱。
    await importOszAndStart(page, buildFixtureCatch19bHyperWarmupOsz(-19701))
    // 02g 第三阶段：16c S2 把起播时刻改成官方 `findEarliestStartTime`（`src/modes/shared/gameplayStartTime.ts`）：`min(0, 第一个物件 − 2000, …)`。
    // 本夹具第一个物件在 1500（预热果实）⇒ 起播 −500ms（旧规则 `min(0, 第一个物件 − preempt)`，AR9 的 preempt=600 ⇒ 0）；19b 其余夹具的第一个物件 ≥ 3000，起播仍是 0。
    // 本用例的所有等待都按谱面时刻写（1520 / 3010 / 暂停目标），起播提前只让『起播→1520』的墙钟多 0.5s，不改任何判定；这里记下钩子读数，门禁日志里能对上。
    const startTimeMs = await page.evaluate(() => (window as unknown as { __owGameplayStartTimeMs?: number }).__owGameplayStartTimeMs ?? null)
    test.info().annotations.push({ type: '02g-start-time', description: `attempt=${attempt} __owGameplayStartTimeMs=${startTimeMs === null ? 'n/a(钩子不存在：16c S2 之前的构建)' : startTimeMs}` })
    await waitUntilTrackTime(page, 1520)
    // 02g：本次运行的帧间隔——在按键之前采（≤1s 墙钟，谱面时刻停在 ≈2.5s 之前），暂停目标在下面用它推。
    const frameMs = await sampleFrameMs(page)
    // 页内记帧 + Node 端记各步墙钟，`evaluateFramePrecondition` 把『应用/合成器卡了一帧』与『CDP 往返慢』分开。
    await installFrameProbe(page)
    const marks: Record<string, number> = {}
    // fruit1（x=256,t=3000）自动接住触发 hyperdash；立刻按住 `Shift+ArrowRight` 真冲刺（不是只按
    // 方向键——见上面头注释①）。必须在 fruit2（3180ms，无 hyperDashTarget）判定重置 hyperdash
    // 之前完成。
    await page.waitForFunction(
      () => ((window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1) >= 3010,
      undefined,
      { polling: 'raf', timeout: 20000 },
    )
    marks.waitResolved = Date.now()
    marks.shiftSent = Date.now()
    await page.keyboard.down('Shift')
    marks.arrowSent = Date.now()
    await page.keyboard.down('ArrowRight')
    marks.t0Sent = Date.now()
    const t0 = await currentTrackTimeMs()
    marks.t0Done = Date.now()
    const checkpoint = await readFrameCheckpoint(page)
    const pre = evaluateFramePrecondition(checkpoint.probe, marks, {
      frameMs,
      crossTrackMs: 3010,
      readAtPageMs: checkpoint.readAtPageMs,
      firstSpawnMs: checkpoint.spawnTimes.length > 0 ? Math.min(...checkpoint.spawnTimes) : null,
      t0,
      checkpointTrackMs: checkpoint.trackTimeMs,
      latestCheckpointTrackMs: FRUIT2_JUDGE_MS - 1.5 * frameMs,
    })
    const abandon = async (): Promise<void> => {
      await page.keyboard.up('ArrowRight')
      await page.keyboard.up('Shift')
    }
    return { frameMs, t0, marks, pre, abandon }
  })
  const { frameMs, t0, marks } = run
  // 暂停窗口经过三次订正（云端 19b-r3b 各轮实测，工作文件 `.tmp/19b-fix-r3.md` 逐条记录）：
  // 1. 原先 `Math.min(t0+100,3140)` 只给 fruit2 判定留 10ms 余量，直接被 `RESULTS_DISPLAY_
  //    DELAY_MS`（1000ms，`gameplayPlayState.ts:61`）之后的结算跳转打断（`getByTestId('gameplay')`
  //    读不到）；改成固定目标 3080（核实报告第 6 节实测数字）解决。
  // 2. 3080 这个目标没有结算页问题，但暴露了另一件事——新生成的残影 x 恒等于生成那一刻的接盘
  //    位置（`spawned.push({x, ...})` 用当前 `x`），"最新一条"必然被 `tooCloseToCatcher` 过滤；
  //    70ms 窗口刨掉这条、外加判定前静止期彼此重叠的条目后只剩 2 条，不够 `checked>=3`。
  // 3. fruit2 从 3150 挪到 3180（`buildFixtureCatch19bHyperWarmupOsz` 头注释已说明时序仍触发
  //    hyperdash），目标窗口放宽到 `Math.min(t0+140,3150)`（到 3180 判定点留 30ms 余量）：
  //    云端两次实测都干净（`checked=6 worst≈0.0026`）。
  // 4. 试过把 fruit2 再挪到 3200 换取更宽的"暂停 vs 判定"余量（50ms），但云端实测
  //    `hyperdashingEntries.length===0`——`convert.ts` 的 `computeHyperDashTargets`（不是这里的
  //    运行时速度公式）用另一套 `1000/60/4` 常量决定"要不要给 fruit1 挂 hyperDashTarget"，
  //    fruit2=3200 时这个判据算出来是正的（不触发），临界点在约 3192.3ms（`catch19b-fixtures.ts`
  //    头注释四次订正有完整推导）——已经撤回到 3180，`checked`/`worst` 的实测余量本来就很充分
  //    （6 条、0.0026），22-30ms 的暂停余量两次云端实测都没有复发过结算页问题，不必为了这条没
  //    实际触发过的风险去换一个会直接打掉 hyperdash 触发的配置。
  // 02g（D102 第一种模式，票面「裁定（2026-10-18）」第 4 条）：上面第 3 条的余量论证建立在云端 60 Hz
  // （一帧 16.7ms）上——30ms 的"暂停 vs 判定"余量在那时接近两帧。本机 `--gpu`（D3D11 / RTX 4060，RDP
  // 会话）实测一帧约 31ms，30ms 还不到一帧：`waitForFunction` 的『看到这一帧 ≥ 目标』到 Escape 真正被
  // 消费之间，时钟至少再走一帧，于是有一批运行落在 3180 之后（判定已发生、`resultsPending` 把按键暂停
  // 当退出，直接跳结算页，`getByTestId('gameplay')` 找不到）。⇒ 目标改成从**本次运行**实测的帧间隔推出：
  // 离判定点留两帧（`waitForFunction` 自身一帧超调 + 按键投递一帧），但名义上仍不少于 30ms（帧间隔 ≤ 15ms 时
  // `3180 − 30 = 3150`，与旧值完全一致）；再与 `t0 + 140` 取小，窗口太窄会让 `hyperdashingEntries`/`checked` 掉到判据之下，所以不再多留。`frameMs` 是本次运行页内采样的 rAF 间隔中位数（`sampleFrameMs`，30 帧，见上）。
  const target = Math.min(t0 + 140, FRUIT2_JUDGE_MS - Math.max(30, 2 * frameMs))
  test.info().annotations.push({ type: '02g-frame-target', description: `frameMs=${frameMs.toFixed(2)} t0=${t0.toFixed(1)} target=${target.toFixed(1)} nominalMargin=${(FRUIT2_JUDGE_MS - target).toFixed(1)} fruit2=${FRUIT2_JUDGE_MS}` })
  await reachTrackTime(page, target)
  // 先松开 Shift 再按 Escape，理由同 runDashingAlphaPrecisionCheck（Modifiers 匹配，按住 Shift 时暂停不发生，时钟会走到结算页）。
  await page.keyboard.up('Shift')
  await pauseNow(page)
  await page.keyboard.up('ArrowRight')

  // 19b 修复轮 3：trails/trackTimeMs/catcherX 必须同一次 evaluate() 原子读出——见
  // `readTrailsTrackTimeAndCatcherX` 头注释，云端第 1 次实测吃过拆成两次读的亏。
  const snapshot = await readTrailsTrackTimeAndCatcherX(page)
  test.info().annotations.push({ type: 'hyper-alpha-precision-trails', description: `trackTimeMs=${snapshot.trackTimeMs} catcherX=${snapshot.catcherX} count=${snapshot.trails.length} entries=${JSON.stringify(snapshot.trails)}` })

  expect(snapshot.trackTimeMs, '暂停后应该能读到有效的 trackTimeMs').not.toBeNull()
  expect(snapshot.catcherX, '暂停后应该能读到有效的 catcherX').not.toBeNull()
  const trackTimeMs = snapshot.trackTimeMs!
  const catcherX = snapshot.catcherX!
  const renderTrackTimeMs = snapshot.renderTrackTimeMs
  // 收尾轮删掉这里原有的 `expect(trackTimeMs).toBeLessThan(3180)` 硬门——核实报告第 2 节指出它
  // 只是时序前置条件、不参与判别：残影的 `animation` 种类在生成那一刻就固定写死，fruit2 判定只
  // 重置 `isHyperDashing`（影响之后新生成的条目），不会追溯改写已经存在的 `hyperdashing` 条目，
  // 后者仍然只按自己的 `trailDurationMs`（800ms）淡出剪除；核实方 21 次实测暂停落点在
  // 3152.5-3179.5，其中一次（M6 变异 + 39c 回归并发）落在 3179.48，离 3180 只差 0.52ms，全量
  // 门禁负载下有假红概率，删掉这条门比放宽数字更彻底——下面 `hyperdashingEntries.length>2`/
  // `checked>=3`/`worst<=0.03` 这几条真正的判据不依赖这个时序假设，暂停稍晚不影响它们的正确性。

  // 02g 第三阶段：`firstHyperSpawn − 3000` = 判定 fruit1 之后第一个被处理的帧离判定点多远（起点前置条件 C2 用的就是它；这里按暂停后的完整快照再记一次，核「第一次残影生成时才建节点」的假设）。
  // 只记账：从判定前后到暂停之间的帧间隔窗口（与起点前置条件同一个函数、窗口终点换成暂停之后）。万一暂停落点或条数异常，能区分「暂停前又卡了一下」与别的原因。
  // C4 的上界取 `FRUIT2_JUDGE_MS`（02g D259 那一段改，只动这条 annotation，判定不动）：这里的检查点在暂停之后，暂停目标本来就在 `判定 − max(30, 2 帧)`，
  // 暂停后的谱面时刻正常落在目标之后一帧多一点，会越过起点检查用的 `判定 − 1.5 帧`——此前它因此在全绿的运行里照样写出 `ok=false`
  // 和「暂停已经来不及落在判定之前」（×40 最终轮 20 次、全文件 ×10 里 5 次）。暂停要落在判定之前，上界就是判定时刻本身。
  const postPause = await readFrameCheckpoint(page)
  test.info().annotations.push({
    type: '02g-window-to-pause',
    description: evaluateFramePrecondition(postPause.probe, marks, {
      frameMs,
      crossTrackMs: 3010,
      readAtPageMs: postPause.readAtPageMs,
      firstSpawnMs: postPause.spawnTimes.length > 0 ? Math.min(...postPause.spawnTimes) : null,
      t0,
      checkpointTrackMs: postPause.trackTimeMs,
      latestCheckpointTrackMs: FRUIT2_JUDGE_MS,
    }).text,
  })
  const spawnTimes = snapshot.trails.filter((e) => e.animation === 'hyperdashing' || e.animation === 'afterimage').map((e) => e.spawnTimeMs)
  test.info().annotations.push({
    type: '02g-first-hyper-spawn',
    description: `firstSpawn=${spawnTimes.length > 0 ? Math.min(...spawnTimes).toFixed(1) : 'n/a'} firstSpawnMinus3000=${spawnTimes.length > 0 ? (Math.min(...spawnTimes) - 3000).toFixed(1) : 'n/a'} t0MinusFirstSpawn=${spawnTimes.length > 0 ? (t0 - Math.min(...spawnTimes)).toFixed(1) : 'n/a'}`,
  })

  const hyperdashingEntries = snapshot.trails.filter((e) => e.animation === 'hyperdashing')
  expect(hyperdashingEntries.length, `应该有存活的 hyperdashing 残影，实际 ${JSON.stringify(snapshot.trails)}`).toBeGreaterThan(2)

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const displayScale = CATCHER_NATIVE_SCALE * catcherScale(4) * transform.scale
  const textureWidthPx = 16 * displayScale
  const half = textureWidthPx / 2

  // 02g 第三阶段：同一个暂停帧截两张（残影层可见 / 隐藏），背景取同一像素位置上参考图的值，见 `screenshotWithAndWithoutTrails`。
  const shots = await screenshotWithAndWithoutTrails(page)
  const png = shots.withTrails
  test.info().attach('hyper-alpha-precision.png', { body: png, contentType: 'image/png' })
  test.info().attach('hyper-alpha-precision-no-trails.png', { body: shots.withoutTrails, contentType: 'image/png' })

  // 19b 修复轮 3 三次订正（advisor 会诊 + 三条 grep 核实：`OBJECT_RADIUS=64`、`FADE_OUT_MS=200`、
  // fruit 判定后走 `container.alpha=1-fadeProgress` 原地淡出，不是立刻消失）：fruit1（x=256）判定
  // 后要经过 `FADE_OUT_MS=200ms` 才完全淡出，`disappearAt=3000+200=3200`——暂停窗口（≤3150）全程
  // fruit1 的淡出中身影都还在画面上，覆盖半径 `kindRadius('fruit',4)`（云端 19b-r3b run4 实测
  // 命中：`e=32.5` 那条 `L=[83,113,1] R=[1,113,1] bg=[9,8,10]`，G/B 分量不可能来自红 tint 的
  // 残影或纯背景，且该条目 x=286.75 恰好落在 fruit1 半径覆盖区 [219.5,292.5] 内）——落在这个区间
  // 内的残影一并跳过，不管重叠源头具体是 fruit1 本体还是它的判定光效，都不是本测试要验的
  // hyperdashing 残影自己的颜色/α。
  const fruitRadiusPx = kindRadius('fruit', 4) * transform.scale
  const fruit1Centre = toCanvas(transform, 256, CATCHER_LINE_Y)
  const fruit1CanvasX = stageBox.left + fruit1Centre.x

  // 灰贴图原色三通道相等（128,128,128）——红 tint（255,0,0）下只有 R 通道乘出非零结果
  // （128×255/255=128），G/B 应该恒等于背景；加法混合的增量就是 `128 × α`，除以 128 直接还原到 α 曲线的 0–0.4 量级。
  const GRAY_VALUE = 128
  // 19e（leader 2026-10-06 授权改本用例的**采样口径**，阈值不动）：19e 把打击发光换成官方 Argon 两层 Glow
  // （`ArgonHitExplosion.cs`）之后，fruit1（3000 判定）的发光在暂停时刻（≈3150，α = 1 − 150/400 ≈ 0.63）仍亮着，
  // 且它**随接盘移动**（`Catcher.cs:147/:161`：`HitExplosionContainer` 是 `Catcher` 的子节点）——足迹中心在
  // 当前接盘 X（≈463），不在 fruit1 的落点 256，所以 `tooCloseToFruit1` 挡不住它；largeFaint 在 CS4 横向
  // 伸到盒心外约 ±58 CSS px，`tooCloseToCatcher` 的 `half + 6 ≈ 10.8px` 远不够。19e 回归 r2 实测本用例
  // 红在 G 差 20（`pixel=[55,25,10] bg=[5,5,6]`，组合色绿的 faint 光晕加在残影上）；把渲染器发光 α 置 0 的
  // 对照跑 8/8 绿——红的来源是发光，不是残影。
  // ⇒ 用 19e 的**独立发光模型**（`tests/helpers/catch19e-glow-footprint.ts`，与 19e 像素验收同一份复刻）
  // 逐条算采样像素上的预测加法贡献，> 1 LSB 的条目跳过（不参与 R α 与 G/B 两条断言），≤ 1 LSB 的照旧量。
  // 02g 第三阶段：背景改取同帧参考图（残影层隐藏）后，发光在两张图里一样、差值里已经没有它；这条排除保留的理由是另一个——
  // 发光贴近饱和时（R 通道 255）可见图与参考图都被夹在 255，差值会少算，跳过它们比解释它们便宜。G/B < 20、R α ≤ 0.03、checked ≥ MIN_CHECKED_HYPER 阈值不变。
  const GLOW_MAX_LSB = 1
  for (const h of snapshot.hitLighting) {
    // 模型盒心 vs 钩子 `render`（渲染段实际用的几何）——两者都以同一时刻的接盘 X 为准；不一致说明
    // "发光随接盘"这条前提或接盘 X 读数有误，排除口径就不可信。
    const m = glowCentreOf(h, catcherX, 4, stageBox)
    expect(Math.abs(m.cx - (stageBox.left + h.render.centreX)) + Math.abs(m.cy - (stageBox.top + h.render.centreY)) + Math.abs(m.k - h.render.pxPerUnit), `发光模型盒心 vs 钩子 render：model=${JSON.stringify(m)} hook=${JSON.stringify(h.render)}`).toBeLessThanOrEqual(1e-6)
  }
  const glowSkipped: string[] = []
  const rows: string[] = []
  const clockRows: ClockRow[] = []
  let checked = 0
  let worst = 0
  let worstLegacy = 0
  const corner = await decodeAndSample(png, 5, 5)
  for (const entry of hyperdashingEntries) {
    // 与接盘、或与任何其它条目（含 3000-3010ms 静止窗口里可能已经生成、彼此同位的条目）视觉重叠的
    // 都跳过——只有互相不重叠才能读到单条残影自己干净的 α（核实报告第 4/6 节同一条结论：官方
    // `HyperDashing` 状态一旦为真就按 16ms 间隔持续生成，不需要玩家按键，静止窗口里可能已经在同一
    // 位置叠了不止一条）。
    const tooCloseToCatcher = Math.abs(entry.x - catcherX) * transform.scale < half + 6
    const tooCloseToOther = snapshot.trails.some((other) => other !== entry && Math.abs(other.x - entry.x) * transform.scale < half + 6)
    const centreXForFruitCheck = stageBox.left + toCanvas(transform, entry.x, CATCHER_LINE_Y).x
    const tooCloseToFruit1 = Math.abs(centreXForFruitCheck - fruit1CanvasX) < fruitRadiusPx + half + 6
    if (tooCloseToCatcher || tooCloseToOther || tooCloseToFruit1) continue
    const elapsed = trackTimeMs - entry.spawnTimeMs
    if (elapsed < 0 || elapsed >= 800) continue
    const predicted = 0.4 * Math.pow(1 - elapsed / 800, 5)
    const centre = toCanvas(transform, entry.x, CATCHER_LINE_Y)
    const canvasCentreX = Math.round(stageBox.left + centre.x)
    const canvasCentreY = Math.round(stageBox.top + centre.y)
    const glowAtSample = maxGlowOverPixel(snapshot.hitLighting, catcherX, 4, stageBox, trackTimeMs, canvasCentreX, canvasCentreY)
    if (glowAtSample > GLOW_MAX_LSB) {
      glowSkipped.push(`x=${entry.x.toFixed(1)} glow=${glowAtSample.toFixed(2)}`)
      continue
    }
    const pixel = await decodeAndSample(png, canvasCentreX, canvasCentreY)
    // 背景 = 同帧、残影层隐藏、同一像素位置（D39 当年「背景点不能落进发光圆盘」的约束因此自动满足：参考图在同一个点上，发光在两张里一样）。
    // 旧写法取画面角落 (5,5)，兜底渐变背景在这一行比角落亮约 3 LSB，÷128 = +0.0226 的常数偏置（`screenshotWithAndWithoutTrails` 头注释）。
    const ref = await decodeAndSample(shots.withoutTrails, canvasCentreX, canvasCentreY)
    const aRed = (pixel[0] - ref[0]) / GRAY_VALUE
    worst = Math.max(worst, Math.abs(aRed - predicted))
    // 旧口径（角落背景）算出来的同一批数，只记账，用来在同一次运行里对照改前改后。
    worstLegacy = Math.max(worstLegacy, Math.abs((pixel[0] - corner[0]) / GRAY_VALUE - predicted))
    clockRows.push({ spawnTimeMs: entry.spawnTimeMs, elapsedMs: elapsed, measured: [aRed], predicted })
    // G/B 都要≈背景（裁定要求的口径）——正确实现下红 tint 的 G/B 分量恒为 0，灰贴图能让这两条
    // 断言真的测到东西：M10（颜色改黑）与"tint 改黄"变异分别会让 R 趋近背景、G 冒出背景。
    expect(Math.abs(pixel[1] - ref[1]), `hyperdashing 不应该冒出绿色分量：pixel=${JSON.stringify(pixel)} ref=${JSON.stringify(ref)}`).toBeLessThan(20)
    expect(Math.abs(pixel[2] - ref[2]), `hyperdashing 不应该冒出蓝色分量：pixel=${JSON.stringify(pixel)} ref=${JSON.stringify(ref)}`).toBeLessThan(20)
    rows.push(`e=${elapsed.toFixed(1)} x=${entry.x.toFixed(1)} glow=${glowAtSample.toFixed(2)} aRed=${aRed.toFixed(3)} pred=${predicted.toFixed(3)} pixel=${JSON.stringify(pixel)} ref=${JSON.stringify(ref)} corner=${JSON.stringify(corner)}`)
    checked++
  }
  test.info().annotations.push({ type: 'hyper-alpha-precision-rows', description: `checked=${checked} worst=${worst.toFixed(4)} worstLegacy=${worstLegacy.toFixed(4)} ${rows.join(' | ')}` })
  test.info().annotations.push({ type: '02g-alpha-clock-hyper', description: describeAlphaClocks(trackTimeMs, renderTrackTimeMs, clockRows) })
  test.info().annotations.push({
    type: 'hyper-alpha-precision-glow-footprint',
    description: `catcherX=${catcherX} hitLighting=${JSON.stringify(snapshot.hitLighting.map((h) => ({ startTimeMs: h.startTimeMs, tint: h.comboColourTint, localOffsetX: h.localOffsetX, combo: h.comboAtJudgement })))} skippedByGlow=${glowSkipped.length} [${glowSkipped.join(' | ')}]`,
  })

  expect(checked, `至少 ${MIN_CHECKED_HYPER} 条不与接盘/彼此重叠的 hyperdashing 残影：${rows.join('\n')}`).toBeGreaterThanOrEqual(MIN_CHECKED_HYPER)
  expect(worst, `逐条 R 通道 α 与 0.4*(1-e/800)^5 的最大偏差应该 <=0.03：\n${rows.join('\n')}`).toBeLessThanOrEqual(0.03)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('19b 修复轮 2（D19 层序）：暂停帧里果实与接盘重叠处显示接盘颜色（不是果实颜色）——果实层固定排在接盘层之下', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatch19bGreenComboOsk())
  await importOszAndStart(page, buildFixtureCatch19bSingleFruitOsz(-19504))

  // 果实在 3000ms 判定，接盘全程不移动（默认在 x=256，与果实同一 X）。seek 到判定前 1ms——此刻
  // fallPositionY 算出的果实纵坐标已经极度接近判定线，与接盘重叠，且果实尚未判定
  // （judged=false），仍走"下落中"的渲染路径，不受 FADE_OUT_MS 影响。
  await seekToTrackTime(page, 2999)
  await waitForNextRenderFrame(page)

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const centre = toCanvas(transform, 256, CATCHER_LINE_Y)
  const sampleX = Math.round(stageBox.left + centre.x)
  const sampleY = Math.round(stageBox.top + centre.y)

  const png = await page.screenshot()
  test.info().attach('d19-fruit-catcher-overlap.png', { body: png, contentType: 'image/png' })
  const sample = await decodeAndSample(png, sampleX, sampleY)
  test.info().annotations.push({ type: 'd19-overlap-sample', description: `sample=(${sampleX},${sampleY}) rgb=${JSON.stringify(sample)}` })

  // 接盘未 hyperdash 时恒白（0xffffff）；果实（导入皮肤纯绿连击色 0,255,0）如果画在接盘之上，
  // 采样点会是绿色（G 远高于 R/B）。断言采样点是"白色系"（三通道都高、彼此接近），不是"绿色系"。
  expect(sample[0], `重叠点应该显示接盘白色，不是果实绿色：${JSON.stringify(sample)}`).toBeGreaterThan(200)
  expect(sample[2], `重叠点应该显示接盘白色，不是果实绿色：${JSON.stringify(sample)}`).toBeGreaterThan(200)
  expect(Math.abs(sample[0] - sample[1]), `白色应该三通道接近，不应该 G 通道明显偏高（果实绿色的特征）：${JSON.stringify(sample)}`).toBeLessThan(40)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 收尾轮第 2 条：守住 M12（回落矩形 afterimage 高度不跟 `scaleMultiplier` 一起缩放）。核实报告
// 第 1 节指出这个变异整份精确用例全绿——它们全部导入了窄贴图皮肤，走的是 `updateTrailVisual` 的
// 贴图 `Sprite` 分支（`visual.sprite.height=...*scaleMultiplier`，量的是这个分支），M12 只改了
// `else` 分支（没有导入贴图、`Graphics` 回落矩形）的高度项，够不到。本用例故意**不导入任何皮肤**，
// 逼渲染器走回落矩形分支。
//
// 官方 `CatcherTrail.cs:60` `ScaleTo(Scale*0.95f).ScaleTo(Scale*1.2f,1200,Easing.In)` 是对整个
// Drawable 的统一缩放，矩形的宽**和高**都要跟着变——`visual.body.rect(-plateHalfWidth,-6,
// plateHalfWidth*2,12)` 局部高度恒为 12，缩放前渲染高度 = `12*transform.scale`（M12 变异后停在
// 这个值，不随时间变化）；正确实现应该是 `12*transform.scale*afterImageScaleMultiplier(elapsed)`。
// 19b 修复轮 2 round5 视觉验证（`.tmp/19b-fix-r2.md`）第一次尝试因为夹具只有 2 个物件、fruit2
// 判定后 `isComplete()` 提前变真导致 `trackTimeMs` 停止前进，测到 elapsed 只有 150ms（缩放几乎
// 还没发生）——本用例的夹具专门加了一个 9000ms 垫场物件解决这个问题（见
// `buildFixtureCatch19bAfterImageHeightOsz` 头注释）。
//
// **测法**：round5 视觉验证只是肉眼数像素、量出粗糙的整数"20px"，核实报告用"覆盖率加权"的手法
// 重新逐行量出精确的 19.25px（19 行满覆盖 + 1 行抗锯齿边缘按颜色混合比例记 0.25）——本用例照搬
// 这个手法自动化：沿残影中心列纵向逐行采样，每行按 `add` 混合的反解公式
// `(pixel[R]-bg[R])/(alpha*255)` 算出这一行被矩形覆盖的比例（0-1，抗锯齿边缘行天然落在中间值），
// 累加所有行的覆盖比例就是"等效高度"，比单纯数"变了颜色的整数行数"精确得多，能把 M12 的 18px
// 与正确实现的 19px 量级稳定分开（核实报告的 19.25 vs 18.0 差距约 1.25px，远超抗锯齿噪声）。
test('19b 收尾轮：回落矩形 afterimage 高度随 scaleMultiplier 整体缩放（覆盖率加权高度守 M12）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  // 故意不导入任何皮肤——默认皮肤没有果实/接盘贴图，残影走 `Graphics` 回落矩形分支。
  await importOszAndStart(page, buildFixtureCatch19bAfterImageHeightOsz(-19801))

  // fruit1（x=256,t=3000）自动接住触发 hyperdash 并生成一枚 afterimage（固定记在 x=256，一次性
  // 条目，之后不会跟着接盘移动）。
  const currentTrackTimeMs = async (): Promise<number> =>
    page.evaluate(() => (window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1)
  await page.waitForFunction(
    () => ((window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1) >= 3010,
    undefined,
    { polling: 'raf', timeout: 20000 },
  )
  // 云端首跑实测踩过的坑：接盘如果全程停在 x=256 不动，测量列（同一个 x=256）纵向扫描时会同时扫到
  // 接盘自己的回落矩形（`renderCatcher` 同一条 `Graphics` 路径，高度差不多、就在附近几像素）——
  // afterimage 这一刻的纵向偏移 `afterImageOffsetY` 还很小（elapsed=933 时约 -6px），接盘矩形跟
  // afterimage 矩形几乎贴在一起，`±20` 的扫描窗口必然把接盘也扫进去，量出来的"覆盖高度"偏大了近
  // 9px（28.01 vs 预测 19.25）。fruit2 判定（3150ms）之前按住 `Shift+ArrowRight` 冲刺一小段把
  // 接盘挪开（afterimage 是生成时就固定的一次性条目，不会跟着接盘一起移动），之后再等到
  // spawnTime+933ms 暂停测量，测量列上就只剩 afterimage 自己。
  await page.keyboard.down('Shift')
  await page.keyboard.down('ArrowRight')
  const moveStart = await currentTrackTimeMs()
  await page.waitForFunction(
    (target) => ((window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1) >= target,
    moveStart + 100,
    { polling: 'raf', timeout: 20000 },
  )
  await page.keyboard.up('ArrowRight')
  await page.keyboard.up('Shift')

  // 等到约 spawnTime+933ms（`0.95+(1.14-0.95)*(933/1200)^2≈1.065` 的缩放倍数，与 round5 视觉验证
  // 用过的同一量级，alpha 约 22%，仍然可测）。
  await page.waitForFunction(
    () => ((window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }).__owGameplayRuleset?.()?.currentTrackTimeMs ?? -1) >= 3933,
    undefined,
    { polling: 'raf', timeout: 20000 },
  )
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)

  const snapshot = await readTrailsTrackTimeAndCatcherX(page)
  test.info().annotations.push({ type: 'afterimage-height-trails', description: `trackTimeMs=${snapshot.trackTimeMs} entries=${JSON.stringify(snapshot.trails)}` })

  expect(snapshot.trackTimeMs, '暂停后应该能读到有效的 trackTimeMs').not.toBeNull()
  const trackTimeMs = snapshot.trackTimeMs!
  const afterImageEntry = snapshot.trails.find((e) => e.animation === 'afterimage')
  expect(afterImageEntry, `应该存在一枚存活的 afterimage，实际 ${JSON.stringify(snapshot.trails)}`).toBeDefined()
  const elapsed = trackTimeMs - afterImageEntry!.spawnTimeMs
  // 留够窗口——太早缩放倍数太接近 1（M12 有无缩放差异太小），太晚 alpha 淡到测不出颜色。
  expect(elapsed, `elapsed 应该落在缩放已经明显发生、alpha 仍然可测的窗口内，实际 ${elapsed}`).toBeGreaterThan(700)
  expect(elapsed, `elapsed 应该落在缩放已经明显发生、alpha 仍然可测的窗口内，实际 ${elapsed}`).toBeLessThan(1150)

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const predictedScaleMultiplier = afterImageScaleMultiplier(elapsed)
  const predictedAlpha = afterImageAlpha(elapsed)
  // 19f-a：没有导入皮肤时残影画的是 Argon 接盘（`ArgonCatcher.cs`：板条高 10 本地单位，1 本地单位 = catcherScale(CS) × transform.scale 页面 px，
  // CS4 的 catcherScale = 1 − 0.7·(4 − 5)/5 = 1.14——这里独立写出，不 import 渲染器的换算）。此前是回落矩形，高度 12·transform.scale（与 CS 无关）。
  const argonUnitPx = (1 - (0.7 * (4 - 5)) / 5) * transform.scale
  const predictedHeightPx = 10 * argonUnitPx * predictedScaleMultiplier
  const baselineHeightPx = 10 * argonUnitPx // M12 变异后应该测到的高度（恒不随 scaleMultiplier 变化）

  const offsetY = afterImageOffsetY(elapsed)
  const centre = toCanvas(transform, afterImageEntry!.x, CATCHER_LINE_Y + offsetY)
  const centreCanvasX = Math.round(stageBox.left + centre.x)
  const centreCanvasY = stageBox.top + centre.y

  // 首次实测踩过的坑：background 原来固定取 `centreCanvasX+40`——CS4 下回落矩形半宽
  // `catchWidthHalfForRender/ALLOWED_CATCH_RANGE≈61osu!px`，乘 `transform.scale*scaleMultiplier`
  // 后画布半宽约 90-100px，`+40` 还在矩形内部，取到的"背景"其实是矩形自己的颜色，`pixel-bg≈0`，
  // 覆盖率算出来恒为 0。改成用真实盘宽算出安全间隙。
  const catchWidthHalfForRender = await page.evaluate(
    () => (window as unknown as { __owGameplayRuleset?: () => { catchWidthHalfForRender: number } | null }).__owGameplayRuleset?.()?.catchWidthHalfForRender,
  )
  const plateHalfWidthPx = (catchWidthHalfForRender! / ALLOWED_CATCH_RANGE) * transform.scale * predictedScaleMultiplier
  const bgOffsetPx = Math.ceil(plateHalfWidthPx) + 20

  // 19f-a：Argon 接盘自带两条 α0.25 的长线（`ArgonCatcher.cs` 的 `Box`，宽 20 倍 body、向左右一直延伸），接盘线附近的几行因此被接盘本体的长线染亮
  // （实测第一版红：同一列 dy=+7..+10 行的 G/B 被抬高约 61，覆盖高度 20.07 vs 预测 18.23）。接盘本体不是被测对象，用 19f-a 新增的写入型钩子
  // `__owCatchLayerVisible` 把接盘层藏起来再截图（残影在另一层 `catch-trails`，不受影响）。
  const catcherHidden = await page.evaluate(() => (window as unknown as { __owCatchLayerVisible?: (label: string, visible: boolean) => boolean }).__owCatchLayerVisible?.('catch-catcher', false) ?? false)
  expect(catcherHidden, '钩子 __owCatchLayerVisible 应存在并能隐藏接盘层').toBe(true)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  test.info().attach('afterimage-height.png', { body: png, contentType: 'image/png' })
  // 19f-a：Argon 接盘在接盘线上下 ±0.9 本地单位处还有两条 α0.25 的长线（`ArgonCatcher.cs` 的 `Box`，向外一直延伸），背景取样点若落在中心行上
  // 会把长线的加法贡献记成「背景」，使每行覆盖率少 0.25。所以背景改取板条上沿之外 3 px 的那一行（长线只有 ±0.9·k 厚，板条半高 5·k，上沿以外无任何残影部件）。
  const bgRowOffsetPx = Math.ceil(5 * argonUnitPx * predictedScaleMultiplier) + 3
  const bgPixel = await decodeAndSample(png, centreCanvasX + bgOffsetPx, Math.round(centreCanvasY) - bgRowOffsetPx)

  const maxHalfSpan = 20
  let totalCoverage = 0
  const rowDump: string[] = []
  for (let dy = -maxHalfSpan; dy <= maxHalfSpan; dy++) {
    const y = Math.round(centreCanvasY) + dy
    const pixel = await decodeAndSample(png, centreCanvasX, y)
    const denom = predictedAlpha * 255
    const coverage = Math.min(1, Math.max(0, (pixel[0] - bgPixel[0]) / denom))
    totalCoverage += coverage
    if (coverage > 0.02) rowDump.push(`dy=${dy} coverage=${coverage.toFixed(3)} pixel=${JSON.stringify(pixel)}`)
  }
  test.info().annotations.push({
    type: 'afterimage-height-coverage',
    description: `elapsed=${elapsed.toFixed(1)} predictedHeight=${predictedHeightPx.toFixed(2)} baselineHeight=${baselineHeightPx.toFixed(2)} measuredCoverage=${totalCoverage.toFixed(2)} bg=${JSON.stringify(bgPixel)} rows=${rowDump.join(' | ')}`,
  })

  const midpoint = (baselineHeightPx + predictedHeightPx) / 2
  expect(
    totalCoverage,
    `覆盖率加权高度应该明显高于 M12 变异后的不缩放基准 ${baselineHeightPx.toFixed(2)}px（应该接近正确实现的预测值 ${predictedHeightPx.toFixed(2)}px），实测 ${totalCoverage.toFixed(2)}px`,
  ).toBeGreaterThan(midpoint)
  expect(Math.abs(totalCoverage - predictedHeightPx), `覆盖率加权高度应该接近预测值 ${predictedHeightPx.toFixed(2)}px，实测 ${totalCoverage.toFixed(2)}px`).toBeLessThan(1.5)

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
