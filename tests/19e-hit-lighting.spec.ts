// 19e 号票：catch 打击发光收敛到官方 Argon（`ArgonHitExplosion.cs`）——端到端像素验收。
//
// 被测规则（官方出处见 `src/modes/catch/CatchPlayfieldRenderer.ts` 打击发光段头注释的规则表）：
//   - 两层 EdgeEffect Glow：tall（2×20 盒、R15 Ro15、颜色 = accent）与 largeFaint（20×20 盒、R50、
//     颜色 = ValueAt(0.2, accent, White)），加法混合；
//   - 包络 FadeOutFromOne(400)，**无淡入**；
//   - 非 Droplet：tall 先 ScaleTo((1.1, 20·clamp(combo/200, .35, 1.125)), 200, OutQuint) 再
//     ScaleTo((1.1, 1), 600, In)；Droplet/TinyDroplet 无竖条；
//   - 本地单位 → 像素：S·2S·transform.scale（爆炸自身 Scale=S × 接盘 Scale=2S），盒心在接盘线上方 10·S·2S。
//
// 断言纪律（leader 2026-10-05 补充裁定）：
//   1. **期望值全部由仪器自己的常量与公式算出**（`tests/helpers/catch19e-analysis.ts` 的 `glowFactor` 是
//      `sh_Masking.h` 的独立复刻，与写于任何发光代码之前的 `/<agent-pool>/shared/osu-web-evidence/19e-predictions/glow.mjs`
//      同式），不 import 渲染器里的 `edgeGlowFactor`/`hitLightingGeometry`。钩子 `render` 字段只用来**对照**。
//   2. 像素量 = 「有发光帧 − 同一时刻、隐藏打击发光层的基线帧」的差分（19f-b 起；此前基线是 S+450 的无发光帧）；零差对照见订正 g；饱和守卫：基线 + 预测 < 250。
//   3. 颜色从钩子的 `comboColourTint`（物件 AccentColour 的本仓来源）推，不写死。
//   4. 全部在 deviceScaleFactor=2 下量（`PixiApp.ts` 按 devicePixelRatio 渲染，分辨率真的翻倍）。
//   5. 每条测试**先**把全部测量值与每一帧 PNG 写成文件（`testInfo.outputPath`，通过的测试也留证）并以 path
//      附加，**再**用 `expect.soft` 逐条断言。
//
// r1 校准轮（2026-10-05，槽位 19e:42190，证据 `/<agent-pool>/shared/osu-web-evidence/19e-r1/`）之后的仪器订正
// （leader 2026-10-05 批准；阈值未放宽、产品代码未因此改动）：
//   a. **（36c 之前）隐藏 DOM 背衬层 ⇒ bg=0；36c 起不再隐藏、改为前提断言。** 当时游玩画布透明（`backgroundAlpha: 0`），
//      叠在 DOM 背衬上时合成是 final = C + (1−A)·bg，`add` 混合相对背衬不再是纯加法（DEBTS **D64**）；r1 实测 faint 单层斜率
//      0.944–0.950，与 1−bg/C 同向，仪器当时在侧面把 bg 消掉。36c 把背景画进同一个不透明 Pixi 帧缓冲（`bg + ΔC`，
//      见 `.scratch/rebuild/issues/36c-additive-blend-over-transparent-canvas.md`），隐藏 DOM 层的代码已删除；
//      现在每帧实测画布空白处的背景值 `backdropMin`（`TOL.backdropMin`）当**前提**：背景必须真的在画、不是纯黑，
//      这样「校准斜率 ≈ 1」是在**非零背景**上量到的，而不是靠隐掉背景才成立。
//      同一处的另一个前提：背景的 dim 从起播起按 800 ms OutQuint 走到 0.7（墙钟，暂停也照走）。第一张发光帧赶在它走完之前拍，
//      发光帧与基线帧的背景就不同，差分里混进常数项（CS6 第一次实跑：首帧背景 10、之后 8，斜率 0.946、截距 +2.5）。
//      所以 `pauseOnceAndHideOverlays` 暂停后先等 `__owBackdropState().dim` 到 0.7——这是「差分与背景无关」成立的前提，不是放宽。
//   b. **（19f-a 起已撤销）t<200 帧不再需要回避**：本条原为「t<200 帧只用竖条列（盒心上方 ≥62 本地单位）」——被接住的果实当时会在原位留一份全尺寸
//      副本、200 ms 内淡出（`CatchPlayfieldRenderer.ts` 旧的 `FADE_OUT_MS`），r1 的 t=0/50 帧里那颗大球污染了差分（校准斜率 2.0–2.3）。
//      官方命中是**瞬时** `FadeOut()`（`DrawableCatchHitObject.cs:82-83`，DEBTS **D65**），19f-a 已照官方改成「命中判定瞬间从下落层消失」，
//      那份大球副本不存在了，于是 t=0 / t=16 / t=50 的差分与 t=200 / t=300 一样干净：**校准与 ① 回到 t=0 起的全部采样帧上量**（下面 `CALIB_TIMES`）。
//      竖条搜索仍从盒心上方 62 本地单位起（与污染无关的稳定性选择）。无淡入仍量 t=16 时的竖条亮度、并以 t=0 的钩子 α 作结构判据。
//   c. **横向剖面行移到 v=−8.5 本地单位**（仍在 faint 平台区内）：盒心那一行在 CS5/CS6 时落进白色接盘条
//      （约 573–591 CSS px），饱和后找不到穿越。
//   d. **② 改用 0.15 等值点**（下等值点离接盘条 ≥6px）；饱和守卫在没有穿越时也报。
//   e. 每帧记录画布身份 / 尺寸 / 层序 / rAF 计数，并断言接盘条可见（r1 #4：B 局 S+450 基线截到空画布）；
//      基线帧连拍两张对照。
//
//   g. **（19f-b 起）基线帧改成「同一时刻、用 `__owCatchLayerVisible('catch-hitExplosion', false)` 隐藏发光层」**。原基线取 S+450 的无发光帧，前提是
//      「盘上果实在 S+0 … S+450 之间不变」；19f-b 的 Argon 果实由三层 blob 组成、各层按谱面时间旋转（官方 `ArgonFruitPiece.Update`），盘上果实
//      每一帧都在变，S+450 的基线与 S+t 的发光帧在盘上果实处差几十个 LSB（A 局零差对照 184、全区残差 137）。同一时刻的基线里盘上果实与发光帧
//      完全相同，差分仍然只剩发光本身。隐藏的只有 `hitExplosionLayer`（发光层），盘上层、接盘、残影都留着；阈值一个没动。
//      零差对照改成：S+600（发光已结束）时「显示发光层」与「隐藏发光层」两帧逐像素一致（证明隐藏开关本身不改别的）；基线连拍 = 同一时刻隐藏态连拍两张。
//   h. **（19f-b 起）每一帧（发光帧与基线帧）都用 `__owCatchLayerVisible('catch-plateStack', false)` 隐藏盘上层**。订正 g 之后 A 局与 B 局 CS5 / CS6 / 比值轮仍红：
//      盘上的 Argon 果实是加法叠合的亮 blob（最亮处接近 255），发光帧的横向剖面行（v = −8.5 本地单位）正好穿过它，
//      基线 + 发光超过 255 被钳住（`saturatedAtCrossing` / `rimAtCrossing` 为 true，A 局 w25 实测 28.2 对预测 34.1、横向中心 634.0 对 640）。
//      旧的盘上果实是亮度低得多的 Graphics 圆盘，没撞上饱和。发光是独立的一层、用加法混合叠在下面所有层之上，
//      它的几何 / α / 颜色与盘上有没有果实无关，所以两帧都不画盘上层，被测的量（发光）一个字节不变；阈值一个没动。
// 采样时刻钉死：开局后立即暂停一次（一局只暂停一次），之后全部是暂停态 seek（`AudioClock.seek()` 暂停分支 ⇒
// 精确定格，见 `tests/19d-catch-plate-stack.spec.ts` `pauseGameplay` 头注释）。判定时刻：暂停态 seek 按
// 1000/60ms 分步 `advance()`，`judgedAtMs` 是检测到它的那一步——所以先 seek 到 M+20 让它判定，再从钩子读
// 这条发光的 `startTimeMs`（记为 S），之后所有采样都是 S+Δ。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { DEFAULT_DIM_LEVEL } from '../src/screens/background/backgroundVisuals.ts'
import { installTrackTimeCapture } from './helpers/trackTime'
import { disableBreakLighten } from './helpers/catch19f-page'
import { hideHudForPixels, hidePauseMenuForPixels } from './helpers/pauseMenu'
import { GAMEPLAY_CANVAS } from './helpers/gameplayCanvas'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import {
  buildFixtureCatch19eComboSweepOsz,
  buildFixtureCatch19eCsOsz,
  buildFixtureCatch19eBananaDropletOsz,
  COMBO_SWEEP_MEASURED,
  CS_MEASURED,
  BANANA_TIME_MS,
  BANANA_EXPECTED_COMBO,
  DROPLET_SLIDER_START_MS,
  type MeasuredFruit,
} from './helpers/catch19e-fixtures'
import {
  DPR,
  TOL,
  PILLAR_LEVELS,
  argmax,
  at,
  buildModel,
  clipAround,
  colCentreCss,
  crossingOk,
  crossingTolPx,
  centreTolPx,
  refinedCrossing,
  quantTolPx,
  decodePng,
  devCol,
  devRow,
  faintHorizontal,
  faintVertical,
  hookVsModel,
  meanRatio,
  pillarUp,
  predictAt,
  residuals,
  rimCapPx,
  tallScale,
  zeroDiff,
  type Clip,
  type GlowModel,
  type HitLightingSnapshot,
  type Image,
} from './helpers/catch19e-analysis'

test.use({ deviceScaleFactor: DPR })

// ---------------------------------------------------------------------------
// 页面/钩子 helper（各票各自复制一份，见 19d spec 头注释）
// ---------------------------------------------------------------------------

async function importOszAndStart(page: Page, osz: Buffer, fixtureName: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await disableBreakLighten(page) // 下面等 dim 到 0.7：首个物件晚的夹具在开场之前算间奏（0.4），见 `disableBreakLighten` 的说明
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fixtureName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 开局立刻暂停（全局只此一次）；暂停后隐藏暂停菜单遮罩（`hidePauseMenuForPixels`；36c 起背景不再有 DOM 层，不再隐藏背衬）；装一个 rAF 计数器（订正 e）。 */
async function pauseOnceAndHideOverlays(page: Page): Promise<void> {
  // 19h-b：底部居中的 HUD 文字在截图里有、画布读回里没有，盖住的像素上加法发光量不到（19h-b 回归首跑：最大残差点全在 (638–642, 683–686)）。07b 起那里是歌曲进度（时间行 + 条），
  //   两侧还有判定误差条：整块 HUD 读像素前不画（`hideHudForPixels`），取代原先只隐藏 `hud-progress` / `hud-song-progress` 这几个 testid 的做法。
  await hideHudForPixels(page)
  await page.evaluate(() => {
    const w = window as unknown as { __ow19eRaf?: number }
    if (w.__ow19eRaf !== undefined) return
    w.__ow19eRaf = 0
    const tick = (): void => {
      w.__ow19eRaf = (w.__ow19eRaf ?? 0) + 1
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  // 36c：背景现在画进同一个帧缓冲，它的 dim 从起播起按 800 ms OutQuint 走到默认 0.7（用墙钟，暂停也照走）。第一张发光帧若赶在它
  // 走完之前拍，发光帧与基线帧的背景值就不同，差分里会混进一个常数项（CS6 的第一次实跑里斜率 0.946、截距 +2.5 正是这个：
  // 首帧背景 10、之后 8）。所以先等背景到位——这是「差分与背景无关」成立的前提，不是放宽。
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __owBackdropState?: () => { dim: number } }).__owBackdropState?.().dim ?? Number.NaN), {
      timeout: 10000,
      message: '背景的 dim 应过渡到默认 0.7（36c：缺 __owBackdropState 钩子时读到 NaN）',
    })
    .toBe(DEFAULT_DIM_LEVEL)
}

async function seekPaused(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
}

async function readHitLighting(page: Page): Promise<{ entries: HitLightingSnapshot[]; trackTimeMs: number | null; catcherX: number | null }> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __owCatchPlate?: () => { hitLighting: HitLightingSnapshot[] }
      __owGameplayRuleset?: () => { currentTrackTimeMs: number | null; catcherX: number } | null
    }
    const r = w.__owGameplayRuleset?.()
    return { entries: w.__owCatchPlate?.().hitLighting ?? [], trackTimeMs: r?.currentTrackTimeMs ?? null, catcherX: r?.catcherX ?? null }
  })
}

interface FrameDiag {
  rafCount: number | null
  nowMs: number
  canvases: { id: number; w: number; h: number; connected: boolean }[]
  layers: readonly string[] | null
  playState: string | null
}

/** 订正 e：每一帧的画布身份（WeakMap 编号——画布被重建时编号会变）/ 尺寸 / 本渲染器层序 / rAF 计数。 */
async function frameDiag(page: Page): Promise<FrameDiag> {
  return page.evaluate(() => {
    const w = window as unknown as { __ow19eRaf?: number; __ow19eIds?: WeakMap<Element, number>; __ow19eNext?: number; __owCatchLayers?: () => readonly string[] }
    w.__ow19eIds ??= new WeakMap()
    w.__ow19eNext ??= 1
    const canvases = [...document.querySelectorAll('canvas')].map((c) => {
      if (!w.__ow19eIds!.has(c)) w.__ow19eIds!.set(c, w.__ow19eNext!++)
      return { id: w.__ow19eIds!.get(c)!, w: c.width, h: c.height, connected: c.isConnected }
    })
    return {
      rafCount: w.__ow19eRaf ?? null,
      nowMs: performance.now(),
      canvases,
      layers: w.__owCatchLayers?.() ?? null,
      playState: document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
    }
  })
}

async function getStageBox(page: Page): Promise<{ width: number; height: number; left: number; top: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

// ---------------------------------------------------------------------------
// 一次采样：seek → 读钩子 → 截 clip → 落盘
// ---------------------------------------------------------------------------

interface Frame {
  tag: string
  t: number
  img: Image
  entries: HitLightingSnapshot[]
  trackTimeMs: number | null
  diagBefore: FrameDiag
  diagAfter: FrameDiag
  /** #4 前置：截图与页内读回的一致性（见 `captureConsistency`）。 */
  capture: CaptureRecord
}

interface CapturePoint {
  css: [number, number]
  shot: number[]
  readback: number[] | null
}

/** 一次不一致的截图（被拒、触发重拍）。分类（leader 2026-10-06 要求两类分开计数）：
 *  - 缺普通混合 = 接盘条探针（纯普通混合：白条，离发光盒心 ≥60 本地单位 ⇒ faint 为 0）的截图值低于读回 > TOL.zeroDiff；
 *  - 缺加法混合 = 第 4 探针的缺口（读回 − 截图）逐通道与模型预测的发光贡献相符（≤ GLOW_DEFICIT_TOL_LSB）。
 *    不能只看"第 4 探针偏低"：t ≤ 50 时第 4 探针压在被接果实的淡出副本（普通混合）上，缺普通混合也会让它偏低，
 *    那时缺口 ≈ 副本的值、不 ≈ 发光预测。
 *  两者都成立记 `both`，都不成立记 `other`（含"读回比截图更不完整"的情形）。`points` 含截图与页内读回在 4 个探针处的
 *  原始值，供 DEBTS D68 / 19g 定性用——本 spec 不对成因下结论。 */
interface CaptureAttempt {
  kind: 'missing-normal' | 'missing-additive' | 'both' | 'other'
  points: CapturePoint[]
}

interface CaptureRecord {
  retries: number
  consistent: boolean
  points: CapturePoint[]
  rejected: CaptureAttempt[]
  /** 第 4 探针处的独立模型预测加法贡献（LSB，逐通道）与页内读回下界判据：发光若画了，读回 ≥ 预测 − 2 LSB
   *  （加法只增不减；Pixi α 截断 ≤1 LSB + 量化 1 LSB），以预测的一半为界（预测 ≥ GLOW_PROBE_MIN_LSB 时才判）。
   *  `readbackHasGlow === false` = 页内读回也没有发光（「两边都缺」）——只记录并加注，不重拍、不另设断言，
   *  由 ③ 判红（leader 2026-10-06：出现即停、上报）。这是**单侧**判据：t ≥ 200 时第 4 探针底下是 0（r3 实测），
   *  判据完整；t ≤ 50 时底下有淡出副本（r3 实测 94–207 LSB），缺发光也可能仍 ≥ 预测/2，那几帧只能靠 ③ 与事后
   *  逐帧对照（`.tmp/19e-e2e/probe4.tmp.ts`）。 */
  glowProbe: { predicted: number[]; readbackHasGlow: boolean | null }
}

async function savePng(testInfo: TestInfo, name: string, png: Buffer): Promise<void> {
  const file = testInfo.outputPath(name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, png)
  await testInfo.attach(name, { path: file, contentType: 'image/png' })
}

async function saveJson(testInfo: TestInfo, name: string, value: unknown): Promise<void> {
  const file = testInfo.outputPath(name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v), 2))
  await testInfo.attach(name, { path: file, contentType: 'application/json' })
}

/** `reshoot`：不 seek，在当前时刻再截一张（基线连拍对照）。 */
// ---------------------------------------------------------------------------
// #4 测量前提：截图与页内读回一致才采用。**成因未定性，见 DEBTS D68 / 19g**（leader 2026-10-06 撤回此前的定性）。
// 现象（r1b 起偶发）：取到的帧里整批内容缺失——或是普通混合的 Graphics（接盘条、盘上果实、淡出副本）整批缺、
// 加法发光完好，或是反过来加法发光整层缺、普通混合完好。多数时候是截图缺、页内读回完整；但 r3b 出现过截图完整、
// 页内读回缺普通混合的一次，E1 变异轮出现过同一状态连续 4 张截图都缺普通混合。原始清单见 19e 终报 / D68。
// 前置断言：截图与页内读回在 4 个探针点上逐通道 |Δ| ≤ TOL.zeroDiff；不一致就重拍（最多 CAPTURE_RETRIES 次），
// 重拍次数如实记进 measurements.json；仍不一致 ⇒ 该帧判无效（红）。
// r3（2026-10-06）出现**反向**缺帧：A 连击 300 t=16 的截图里普通混合完好、加法发光整层缺失，而原先 3 个探针
// 对 t=16 的发光全都不敏感（接盘条 255、盘上果实饱和、竖条探针在 t=16 的竖条之上 ⇒ 两边都是 0），于是被当成
// 一致帧放行、③ 穿越全为 null。leader 2026-10-06 批准加第 4 探针：faint 光晕里的 (cx + 40k, cy − 8.5k)
// ——faint 因子 (1 − 30/50)² = 0.16、tall 为 0（|u|/1.1 − 1 = 35.4 > R15）；离盘上果实中心 40.5/31/23.4 px
// （CS4/5/6，半径 27.3/24/20.5）、在接盘条之上。截图与读回在这里不一致 ⇒ 重拍；两边都缺 ⇒ 前置放行、③ 判红。
// 页内读回 = 下一帧 rAF 回调里对 WebGL 默认帧缓冲 `readPixels`（不改产品代码）：游戏自己的 rAF 回调在上一帧就已
// 登记、排在前面，本回调与它同属一次"更新渲染"任务、在合成之前执行，意图读该帧刚画完的内容——但如上所述，读回
// 本身也出现过不完整，它不是"产品画对了"的证明，只是第二个独立观测；两者一致才采用。
// ---------------------------------------------------------------------------

const CAPTURE_RETRIES = 3

async function readbackPoints(page: Page, pts: readonly [number, number][]): Promise<(number[] | null)[]> {
  return page.evaluate(
    ({ pts, sel }) =>
      new Promise<(number[] | null)[]>((resolve) => {
        requestAnimationFrame(() => {
          // 游玩画布（与 `gameplayCanvas` 同一个选择器）；页上没有它时读回为 null，不回退到页上别的 canvas。
          const c = document.querySelector(sel) as HTMLCanvasElement | null
          const gl = (c?.getContext('webgl2') ?? c?.getContext('webgl')) as WebGL2RenderingContext | null
          if (!c || !gl) return resolve(pts.map(() => null))
          const rect = c.getBoundingClientRect()
          const W = gl.drawingBufferWidth
          const H = gl.drawingBufferHeight
          const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING)
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          const out = pts.map(([x, y]) => {
            const px = new Uint8Array(4)
            const dx = Math.floor(((x - rect.left) * W) / rect.width)
            const dy = Math.floor(((y - rect.top) * H) / rect.height)
            gl.readPixels(dx, H - dy - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
            return [px[0]!, px[1]!, px[2]!]
          })
          gl.bindFramebuffer(gl.FRAMEBUFFER, prev)
          resolve(out)
        })
      }),
    { pts: pts as [number, number][], sel: GAMEPLAY_CANVAS },
  )
}

/** 设备像素中心（clip.x/clip.y 是整数 ⇒ 截图与读回取同一个设备像素）。 */
const snapCss = (v: number): number => (Math.floor(v * DPR) + 0.5) / DPR

const PROBE_BAR = 0
const PROBE_GLOW = 3
/** 第 4 探针预测贡献低于此值时不判「读回有无发光」：发光若画了，读回 ≥ 预测 − 2 LSB（Pixi 组 α 截断 ≤1 LSB +
 *  8 位量化 1 LSB），判据是"≥ 预测/2"，预测 ≥ 6 ⇒ 预测 − 2 ≥ 预测/2 + 1，留 1 LSB 余量。 */
const GLOW_PROBE_MIN_LSB = 6
/** 「缺口与发光预测相符」的逐通道容差：截断 ≤1 LSB + 量化 1 LSB（同上）。 */
const GLOW_DEFICIT_TOL_LSB = 2

/** 探针点：接盘条（700, 接盘线）、盘上果实（clip 中线, 接盘线 − 8）、竖条（clip 中线, 接盘线 − 182）、faint 光晕
 *  （cx + 40k, cy − 8.5k，由模型给出）——A/B/C 的 clip 都覆盖这四点。
 *  19h-b：原来写死 582 / 574 / 400（接盘线页面 y = 72 + 340·1.5 = 582）；垂直锚点 76.8 → 115.2 以后接盘线在 618，写死的点落到背景上，「接盘条探针」就不再落在白条上。
 *  改成相对 `m.lineY`（16:9 下旧值 582、新值 618），三个偏移 0 / 8 / 182 与原来的 582 / 574 / 400 逐个相同。 */
function capturePointsFor(clip: Clip, m: GlowModel): [number, number][] {
  const cx = clip.x + 80
  return [
    [700, m.lineY],
    [cx, m.lineY - 8],
    [cx, m.lineY - 182],
    [snapCss(m.cx + 40 * m.k), snapCss(m.cy - 8.5 * m.k)],
  ]
}

/** 第 4 探针处的独立模型预测（`predictAt` 在该设备像素中心求值）。 */
function glowProbePrediction(clip: Clip, m: GlowModel, t: number): number[] {
  const [x, y] = capturePointsFor(clip, m)[PROBE_GLOW]!
  return predictAt(m, clip, devCol(clip, x), devRow(clip, y), t)
}

function attemptKind(points: CapturePoint[], predicted: readonly number[]): CaptureAttempt['kind'] {
  const bar = points[PROBE_BAR]!
  const n = bar.readback !== null && bar.shot.some((v, c) => bar.readback![c]! - v > TOL.zeroDiff)
  const g = points[PROBE_GLOW]!
  const a =
    g.readback !== null &&
    Math.max(...predicted) >= GLOW_PROBE_MIN_LSB &&
    g.shot.every((v, c) => Math.abs(g.readback![c]! - v - predicted[c]!) <= GLOW_DEFICIT_TOL_LSB)
  return n && a ? 'both' : n ? 'missing-normal' : a ? 'missing-additive' : 'other'
}

async function captureConsistency(page: Page, img: Image, clip: Clip, m: GlowModel): Promise<{ consistent: boolean; points: CapturePoint[] }> {
  const pts = capturePointsFor(clip, m)
  const rb = await readbackPoints(page, pts)
  const points: CapturePoint[] = pts.map(([x, y], q) => ({ css: [x, y], shot: [0, 1, 2].map((c) => at(img, devCol(clip, x), devRow(clip, y), c)), readback: rb[q] ?? null }))
  const consistent = points.every((p) => p.readback !== null && p.shot.every((v, c) => Math.abs(v - p.readback![c]!) <= TOL.zeroDiff))
  return { consistent, points }
}

/** 19f-b：隐藏 / 恢复一个 catch 层（`__owCatchLayerVisible`）。 */
async function setCatchLayerVisible(page: Page, label: string, visible: boolean): Promise<void> {
  const ok = await page.evaluate(([l, v]) => (window as unknown as { __owCatchLayerVisible?: (label: string, visible: boolean) => boolean }).__owCatchLayerVisible?.(l as string, v as boolean) ?? false, [label, visible] as const)
  expect(ok, `钩子 __owCatchLayerVisible 应存在且认得 ${label}`).toBe(true)
  await waitForNextRenderFrame(page)
}

/** 每一帧（含发光帧）都隐藏盘上层（订正 h）；`hideGlow`：同一时刻再隐藏打击发光层，得到基线帧；预测探针按「发光已结束」（t=450）算。 */
async function shoot(page: Page, testInfo: TestInfo, tag: string, S: number, t: number, clip: Clip, m: GlowModel, reshoot = false, hideGlow = false): Promise<Frame> {
  if (reshoot) await waitForNextRenderFrame(page)
  else await seekPaused(page, S + t)
  await setCatchLayerVisible(page, 'catch-plateStack', false)
  if (hideGlow) await setCatchLayerVisible(page, 'catch-hitExplosion', false)
  try {
    return await shootCurrent(page, testInfo, tag, hideGlow ? 450 : t, clip, m)
  } finally {
    if (hideGlow) await setCatchLayerVisible(page, 'catch-hitExplosion', true)
    await setCatchLayerVisible(page, 'catch-plateStack', true)
  }
}
async function shootCurrent(page: Page, testInfo: TestInfo, tag: string, t: number, clip: Clip, m: GlowModel): Promise<Frame> {
  const { entries, trackTimeMs } = await readHitLighting(page)
  const diagBefore = await frameDiag(page)
  let png = await page.screenshot({ clip })
  let img = await decodePng(png)
  let check = await captureConsistency(page, img, clip, m)
  const predicted = glowProbePrediction(clip, m, t)
  const rejected: CaptureAttempt[] = []
  while (!check.consistent && rejected.length < CAPTURE_RETRIES) {
    rejected.push({ kind: attemptKind(check.points, predicted), points: check.points })
    await savePng(testInfo, `${tag}-capture-reject-${rejected.length}.png`, png)
    png = await page.screenshot({ clip })
    img = await decodePng(png)
    check = await captureConsistency(page, img, clip, m)
  }
  const diagAfter = await frameDiag(page)
  await savePng(testInfo, `${tag}.png`, png)
  const c = argmax(predicted)
  const rb = check.points[PROBE_GLOW]!.readback
  const readbackHasGlow = predicted[c]! < GLOW_PROBE_MIN_LSB || rb === null ? null : rb[c]! >= predicted[c]! / 2
  if (readbackHasGlow === false) {
    testInfo.annotations.push({ type: '19e-explicit-report', description: `${tag}：页内读回第 4 探针无发光（读回 ${JSON.stringify(rb)}，预测 ${JSON.stringify(predicted.map((v) => +v.toFixed(2)))}）——两边都缺（成因未定性，见 DEBTS D68 / 19g）` })
  }
  return {
    tag,
    t,
    img,
    entries,
    trackTimeMs,
    diagBefore,
    diagAfter,
    capture: { retries: rejected.length, consistent: check.consistent, points: check.points, rejected, glowProbe: { predicted, readbackHasGlow } },
  }
}

/** seek 到 M+20 让它判定，从钩子取出它那条发光（盘上空 ⇒ 只有它一条）。 */
async function judgeMeasured(page: Page, timeMs: number): Promise<HitLightingSnapshot> {
  await seekPaused(page, timeMs + 20)
  const { entries, catcherX } = await readHitLighting(page)
  // 仪器的绝对模型假设接盘静止在 x=256（夹具不发任何移动输入）。
  expect.soft(catcherX, '夹具前提：接盘静止在 x=256').toBe(256)
  const e = entries.find((x) => x.startTimeMs >= timeMs && x.startTimeMs <= timeMs + 20)
  expect(e, `M@${timeMs} 应已判定并产生一条打击发光，钩子实际：${JSON.stringify(entries)}`).toBeTruthy()
  return e!
}

/** 接盘条（白色回落图形，以接盘线为中心）区域的最大通道值——订正 e 的"画布不空"前提。 */
function catcherBarMax(img: Image, clip: Clip, m: GlowModel): number {
  let mx = 0
  for (let j = devRow(clip, m.lineY - 3); j <= devRow(clip, m.lineY + 3); j++) {
    for (let i = devCol(clip, 600); i <= devCol(clip, 680); i++) {
      if (i < 0 || j < 0 || i >= img.width || j >= img.height) continue
      for (let c = 0; c < 3; c++) mx = Math.max(mx, at(img, i, j, c))
    }
  }
  return mx
}

/** 订正 a（36c 起）：clip 四角 8×8 设备像素（离发光 ≥80 CSS px 横向，或在接盘条以下）的背景值，逐通道 min——
 *  前提断言用：背景必须真的画出来（非纯黑），斜率校准才是在非零背景上量到的。 */
function backdropMin(img: Image): number {
  let mn = 255
  const corners: [number, number][] = [
    [0, 0],
    [img.width - 8, 0],
    [0, img.height - 8],
    [img.width - 8, img.height - 8],
  ]
  for (const [i0, j0] of corners) for (let j = j0; j < j0 + 8; j++) for (let i = i0; i < i0 + 8; i++) for (let c = 0; c < 3; c++) mn = Math.min(mn, at(img, i, j, c))
  return mn
}

function frameSummary(f: Frame, clip: Clip, m: GlowModel): Record<string, unknown> {
  return { tag: f.tag, t: f.t, trackTimeMs: f.trackTimeMs, catcherBarMax: catcherBarMax(f.img, clip, m), backdropMin: backdropMin(f.img), capture: f.capture, diagBefore: f.diagBefore, diagAfter: f.diagAfter }
}

// ===========================================================================
// A. CS4 连击扫描局：校准 + ①②③ + 无淡入 + 缓动 + 连击判别轴
// ===========================================================================

const A_GLOW_TIMES = [0, 16, 50, 200, 300] as const

/** 校准（斜率/截距/残差）与 ① 横向剖面的采样时刻：19f-a 起用**全部**发光帧（含 t=0），见文件头订正 b。 */
const CALIB_TIMES = [0, 16, 50, 200, 300] as const

test('A：CS4 连击 10/200/300——校准、largeFaint 半宽①、盒心到接盘线②、竖条③、无淡入、OutQuint、连击判别轴', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19eComboSweepOsz(-19501), 'fixture-catch19e-combo-sweep')
  await pauseOnceAndHideOverlays(page)
  const stage = await getStageBox(page)

  const perM: Record<number, {
    S: number
    model: GlowModel
    frames: Record<string, unknown>[]
    hookDev: Record<number, number>
    hookAlphaAt0: number | null
    zeroDiff: number
    zeroDiffBaseReshoot: number
    calib: Record<number, ReturnType<typeof residuals>>
    faintH: Record<number, ReturnType<typeof faintHorizontal>>
    faintV: ReturnType<typeof faintVertical>
    pillar: Record<number, ReturnType<typeof pillarUp>>
    lineToCentreMeas: number | null
  }> = {}

  for (const M of COMBO_SWEEP_MEASURED as readonly MeasuredFruit[]) {
    const entry = await judgeMeasured(page, M.timeMs)
    const S = entry.startTimeMs
    const model = buildModel(stage, 4, entry.localOffsetX, entry.comboColourTint, entry.comboAtJudgement, entry.tallAnimated)
    const clip = clipAround(model.cx, model.cy, 520, 75, 80)
    const tag = (t: number | string): string => `A-combo${M.expectedComboAtJudgement}-t${t}`
    const frames: Record<number, Frame> = {}
    const bases: Record<number, Frame> = {}
    for (const t of A_GLOW_TIMES) {
      frames[t] = await shoot(page, testInfo, tag(t), S, t, clip, model)
      bases[t] = await shoot(page, testInfo, tag(`${t}-base`), S, t, clip, model, false, true)
    }
    // 基线连拍：同一时刻（t=300）隐藏态再拍一张；零差对照：发光已结束的 S+600，显示 / 隐藏发光层两帧一致。
    const baseReshoot = await shoot(page, testInfo, tag('300-base-reshoot'), S, 300, clip, model, true, true)
    const control = await shoot(page, testInfo, tag(600), S, 600, clip, model)
    const controlBase = await shoot(page, testInfo, tag('600-base'), S, 600, clip, model, false, true)
    // 整屏图（视觉循环用），在 +200 那一刻。
    await seekPaused(page, S + 200)
    await savePng(testInfo, `${tag(200)}-full.png`, await page.screenshot())

    const hookDev: Record<number, number> = {}
    for (const t of A_GLOW_TIMES) {
      const e = frames[t]!.entries.find((x) => x.startTimeMs === S)
      hookDev[t] = e ? hookVsModel(e.render, model, stage, t) : Number.POSITIVE_INFINITY
    }
    const calib: Record<number, ReturnType<typeof residuals>> = {}
    const faintH: Record<number, ReturnType<typeof faintHorizontal>> = {}
    for (const t of CALIB_TIMES) {
      calib[t] = residuals(frames[t]!.img, bases[t]!.img, model, clip, t)
      faintH[t] = faintHorizontal(frames[t]!.img, bases[t]!.img, model, clip, t, model.cy - 8.5 * model.k)
    }
    const faintV = faintVertical(frames[200]!.img, bases[200]!.img, model, clip, 200)
    const pillar: Record<number, ReturnType<typeof pillarUp>> = {}
    for (const t of [16, 50, 200, 300]) pillar[t] = pillarUp(frames[t]!.img, bases[t]!.img, model, clip, t, 62 * model.k)

    perM[M.expectedComboAtJudgement] = {
      S,
      model,
      frames: [...A_GLOW_TIMES.map((t) => frameSummary(frames[t]!, clip, model)), ...A_GLOW_TIMES.map((t) => frameSummary(bases[t]!, clip, model)), frameSummary(baseReshoot, clip, model), frameSummary(control, clip, model), frameSummary(controlBase, clip, model)],
      hookDev,
      hookAlphaAt0: frames[0]!.entries.find((x) => x.startTimeMs === S)?.render.alpha ?? null,
      zeroDiff: zeroDiff(controlBase.img, control.img),
      zeroDiffBaseReshoot: zeroDiff(bases[300]!.img, baseReshoot.img),
      calib,
      faintH,
      faintV,
      pillar,
      lineToCentreMeas: faintV.centreYMeas === null ? null : model.lineY - faintV.centreYMeas,
    }
    expect.soft(entry.comboAtJudgement, `夹具前提：M@${M.timeMs} 的 ComboAtJudgement`).toBe(M.expectedComboAtJudgement)
    expect.soft(entry.localOffsetX, '夹具前提：盘上为空 ⇒ 不抖动 ⇒ localOffsetX=0').toBe(0)
    expect.soft(entry.kind).toBe('fruit')
  }

  const m10 = perM[10]!
  const m200 = perM[200]!
  const m300 = perM[300]!
  const derived = {
    combo200over10: meanRatio(m200.pillar[200]!.meas, m10.pillar[200]!.meas),
    combo300over10: meanRatio(m300.pillar[200]!.meas, m10.pillar[200]!.meas),
    combo300over200: meanRatio(m300.pillar[200]!.meas, m200.pillar[200]!.meas),
    easing50over200: meanRatio(m200.pillar[50]!.meas, m200.pillar[200]!.meas),
    easing300over200: meanRatio(m200.pillar[300]!.meas, m200.pillar[200]!.meas),
    easing50over200Pred: meanRatio(m200.pillar[50]!.pred, m200.pillar[200]!.pred),
    easing300over200Pred: meanRatio(m200.pillar[300]!.pred, m200.pillar[200]!.pred),
  }
  await saveJson(testInfo, 'measurements.json', { stage, dpr: DPR, tol: TOL, perM, derived })

  // ---- 断言（全部 soft，一次报全）----
  for (const [combo, r] of Object.entries(perM)) {
    for (const f of r.frames) {
      expect.soft(f.catcherBarMax as number, `连击 ${combo} ${f.tag as string}：接盘条应可见（画布不空，r1 #4）`).toBeGreaterThanOrEqual(TOL.catcherBarMin)
      expect.soft((f.capture as { consistent: boolean }).consistent, `连击 ${combo} ${f.tag as string}：截图与页内读回一致（#4 前置；重拍 ${(f.capture as { retries: number }).retries} 次）`).toBe(true)
      expect.soft(f.backdropMin as number, `连击 ${combo} ${f.tag as string}：背景应真的画在画布里、不是纯黑（订正 a，前提）`).toBeGreaterThanOrEqual(TOL.backdropMin)
    }
    expect.soft(r.zeroDiff, `连击 ${combo}：零差对照（S+600 显示 / 隐藏发光层）max|Δ|`).toBeLessThanOrEqual(TOL.zeroDiff)
    expect.soft(r.zeroDiffBaseReshoot, `连击 ${combo}：基线连拍 max|Δ|`).toBeLessThanOrEqual(TOL.zeroDiff)
    for (const t of A_GLOW_TIMES) expect.soft(r.hookDev[t]!, `连击 ${combo} t=${t}：钩子 render 几何 vs 仪器绝对预测`).toBeLessThanOrEqual(TOL.hookGeometry)
    for (const t of CALIB_TIMES) {
      const c = r.calib[t]!
      expect.soft(Math.abs(c.faintOnly.slope - 1), `连击 ${combo} t=${t}：校准斜率 ${c.faintOnly.slope}（n=${c.faintOnly.n}）`).toBeLessThanOrEqual(TOL.calibrationSlope)
      expect.soft(Math.abs(c.faintOnly.intercept), `连击 ${combo} t=${t}：校准截距 ${c.faintOnly.intercept}`).toBeLessThanOrEqual(TOL.calibrationIntercept)
      expect.soft(c.maxAbs, `连击 ${combo} t=${t}：全区残差 max（top: ${JSON.stringify(c.top.slice(0, 3))}）`).toBeLessThanOrEqual(TOL.residualMax)
      // MSAA 饱和边沿（`residuals` 头注释）：rim 通道不进 max，但必须落在逐样本钳位允许的物理区间里。
      expect.soft(c.rim.violations, `连击 ${combo} t=${t}：MSAA 饱和边沿越界 ${c.rim.violations}/${c.rim.channels}（rim top: ${JSON.stringify(c.rim.top.slice(0, 3))}）`).toBe(0)
      // leader 条件 2：真正用到 rim 豁免的像素数 ≤ 预登记几何上限（rim 全体 ${c.rim.pixels} 个与包络一并报告）。
      expect.soft(c.rim.absorbedPixels, `连击 ${combo} t=${t}：rim 豁免像素 ${c.rim.absorbedPixels}（包络 ${JSON.stringify(c.rim.absorbedEnvelope)}；rim 全体 ${c.rim.pixels} 包络 ${JSON.stringify(c.rim.envelope)}）≤ 上限 ${rimCapPx(4)}`).toBeLessThanOrEqual(rimCapPx(4))
      const h = r.faintH[t]!
      expect.soft(h.saturatedAtCrossing, `连击 ${combo} t=${t}：① 等值点处不得饱和`).toBe(false)
      expect.soft(h.rimAtCrossing, `连击 ${combo} t=${t}：① 等值点不得落在 MSAA 饱和边沿（leader 条件 3）`).toBe(false)
      expect.soft(crossingOk(h.w25Meas, 35 * r.model.k, h.noiseTolPx), `连击 ${combo} t=${t}：① w25 实测 ${h.w25Meas} vs 绝对 35k=${35 * r.model.k}（像素序列预测 ${h.w25Pred}；容差 ${crossingTolPx(35 * r.model.k, h.noiseTolPx)}）`).toBe(true)
      expect.soft(h.centreXMeas !== null && Math.abs(h.centreXMeas - r.model.cx) <= centreTolPx(h.noiseTolPx), `连击 ${combo} t=${t}：横向中心 ${h.centreXMeas} vs ${r.model.cx}（容差 ${centreTolPx(h.noiseTolPx)}）`).toBe(true)
    }
    expect.soft(r.faintV.saturatedAtCrossing, `连击 ${combo}：② 等值点处不得饱和`).toBe(false)
    expect.soft(r.faintV.rimAtCrossing, `连击 ${combo}：② 等值点不得落在 MSAA 饱和边沿（leader 条件 3）`).toBe(false)
    expect.soft(r.lineToCentreMeas !== null && Math.abs(r.lineToCentreMeas - 10 * r.model.k) <= centreTolPx(r.faintV.noiseTolPx), `连击 ${combo}：② 盒心到接盘线 实测 ${r.lineToCentreMeas} vs 绝对 10k=${10 * r.model.k}（容差 ${centreTolPx(r.faintV.noiseTolPx)}）`).toBe(true)
    expect.soft(crossingOk(r.faintV.halfSpanMeas, r.faintV.halfSpanPred, r.faintV.noiseTolPx), `连击 ${combo}：faint 竖直 0.15 半跨度 实测 ${r.faintV.halfSpanMeas} vs 序列预测 ${r.faintV.halfSpanPred}`).toBe(true)
    // ③ 竖条等值点；t=16 即无淡入判据（50ms 淡入模型下 α(16)≈0.32 而非 0.96，归一化后等值点大幅下移或消失）。
    for (const t of [16, 50, 200, 300]) {
      const p = r.pillar[t]!
      const levels = PILLAR_LEVELS.filter((L) => p.pred[L] !== null)
      if (t === 16 && Number(combo) < 200) continue // 连击 10 在 t=16 时竖条还没长出盒心上方 60px，无可量档位
      expect.soft(p.saturated, `连击 ${combo} t=${t}：③ 竖条等值点处不得饱和`).toBe(false)
      expect.soft(p.rim, `连击 ${combo} t=${t}：③ 竖条等值点不得落在 MSAA 饱和边沿（leader 条件 3）`).toBe(false)
      expect.soft(levels.length, `连击 ${combo} t=${t}：可断言的竖条等值档位数`).toBeGreaterThanOrEqual(2)
      for (const L of levels) {
        expect.soft(crossingOk(p.meas[L]!, p.pred[L]!, p.noiseTol[L]), `连击 ${combo} t=${t} level ${L}：③ 竖条等值高度 实测 ${p.meas[L]} vs 预测 ${p.pred[L]}（容差 ${crossingTolPx(p.pred[L]!, p.noiseTol[L])}）`).toBe(true)
      }
    }
  }
  expect.soft(m200.hookAlphaAt0, '无淡入（结构）：t=0 时 α=1').toBe(1)
  const near = (x: number | null, y: number): boolean => x !== null && Math.abs(x / y - 1) <= TOL.ratioRel
  expect.soft(near(derived.combo200over10, 20 / 7), `连击判别轴 200/10 = ${derived.combo200over10}（预测 ${20 / 7}）`).toBe(true)
  expect.soft(near(derived.combo300over10, 22.5 / 7), `连击判别轴 300/10 = ${derived.combo300over10}（预测 ${22.5 / 7}）`).toBe(true)
  expect.soft(near(derived.combo300over200, 1.125), `连击判别轴 300/200 = ${derived.combo300over200}（预测 1.125）`).toBe(true)
  // 缓动：t=50/t=200（OutQuint 0.775；Linear 0.29、OutCubic 0.60、OutQuart 0.70）。
  expect.soft(derived.easing50over200Pred !== null && near(derived.easing50over200, derived.easing50over200Pred), `OutQuint：t=50/t=200 = ${derived.easing50over200}（预测 ${derived.easing50over200Pred}）`).toBe(true)
  // t=300/t=200（Quad 0.974；Linear 0.842；InCubic 0.996）。In 段 Quad 与更高次在可见窗内差约 2%，不宣称可判别，只钉 Quad 包络。
  expect.soft(derived.easing300over200Pred !== null && near(derived.easing300over200, derived.easing300over200Pred), `In 段：t=300/t=200 = ${derived.easing300over200}（预测 ${derived.easing300over200Pred}）`).toBe(true)
  // 竖条顶端不贴画布上沿（官方无遮罩；本仓 stage 亦无遮罩）：连击 300、t=200 时可见顶端（21.533·sy·k）仍在画布内。
  const topVisible = m300.model.cy - 21.533 * tallScale(200, 300, true).sy * m300.model.k
  expect.soft(topVisible, `竖条可见顶端 y=${topVisible} 应在画布内（> stage.top=${stage.top}）`).toBeGreaterThan(stage.top)
  expect.soft(errors, '页面不应有报错').toEqual([])
})

// ===========================================================================
// B. CS 比值轮（CS4 / CS5 / CS6，dpr 2）
// ===========================================================================

// 各 CS 的读数写进 project 输出目录下的 JSON（不是模块级变量）：Playwright 在测试失败后会重启 worker，
// 模块状态随之丢失。比值那条测试按文件顺序最后跑（workers=1、fullyParallel=false），读这三个文件。
interface CsResult {
  w25: number | null
  /** ① 是否可测（B CS6 的几何不可测分支见 B 测试内注释）。 */
  w25Valid: boolean
  k: number
  lineToCentre: number | null
}
const csResultPath = (dir: string, cs: number): string => path.join(dir, `19e-cs${cs}-result.json`)

test.describe('B：CS 比值轮（largeFaint 0.25 等值半宽与盒心高度，随 S·2S 缩放）', () => {
  for (const cs of [4, 5, 6]) {
    test(`B：CS${cs}`, async ({ page }, testInfo) => {
      test.setTimeout(120_000)
      const errors = collectPageErrors(page)
      await installTrackTimeCapture(page)
      await gotoSongSelect(page)
      await importOszAndStart(page, buildFixtureCatch19eCsOsz(-19510 - cs, cs), `fixture-catch19e-cs${cs}`)
      await pauseOnceAndHideOverlays(page)
      const stage = await getStageBox(page)
      const entry = await judgeMeasured(page, CS_MEASURED.timeMs)
      const S = entry.startTimeMs
      const model = buildModel(stage, cs, entry.localOffsetX, entry.comboColourTint, entry.comboAtJudgement, entry.tallAnimated)
      const clip = clipAround(model.cx, model.cy, 200, 75, 80)
      const f200 = await shoot(page, testInfo, `B-cs${cs}-t200`, S, 200, clip, model)
      // 19f-b 订正 g：基线 = 同一时刻、隐藏发光层（f450 / f450b 沿用旧变量名，现在是 S+200 的隐藏态基线与它的连拍）。
      const f450 = await shoot(page, testInfo, `B-cs${cs}-t200-base`, S, 200, clip, model, false, true)
      const f450b = await shoot(page, testInfo, `B-cs${cs}-t200-base-reshoot`, S, 200, clip, model, true, true)
      const f600 = await shoot(page, testInfo, `B-cs${cs}-t600`, S, 600, clip, model)
      const f600base = await shoot(page, testInfo, `B-cs${cs}-t600-base`, S, 600, clip, model, false, true)
      const fv = faintVertical(f200.img, f450.img, model, clip, 200)
      const fh = faintHorizontal(f200.img, f450.img, model, clip, 200, model.cy - 8.5 * model.k)
      const zd = zeroDiff(f600base.img, f600.img)
      const zdReshoot = zeroDiff(f450.img, f450b.img)
      const resid = residuals(f200.img, f450.img, model, clip, 200)
      const e200 = f200.entries.find((x) => x.startTimeMs === S)
      const hookDev = e200 ? hookVsModel(e200.render, model, stage, 200) : Number.POSITIVE_INFINITY
      const lineToCentre = fv.centreYMeas === null ? null : model.lineY - fv.centreYMeas
      // B CS6 ① 几何不可测（leader 条件 3 的「显式报告」分支；r1b 之后的 diag4a 实测发现，r2 前预登记）：发光中心
      // 就是盘上果实的位置，CS6 的盘上果实（Graphics 圆，半径 ≈20.5 CSS px，钩子包围盒 619–661）在 |v| ≤ 10 的所有行上
      // 左右边缘离 0.25 等值线（35k = 19.4 px）都 ≤ ~1px，穿越必然落进饱和/rim 守卫。此时 ① 不断言、显式报告；CS 比值
      // 改用 ②（10k，同样 ∝ S·2S）。只对 CS6 开这个分支——CS4/CS5 的 ① 照旧，被标记即红。
      const w25Unmeasurable = cs === 6 && (fh.saturatedAtCrossing || fh.rimAtCrossing)
      if (w25Unmeasurable) testInfo.annotations.push({ type: '19e-explicit-report', description: `B CS6 ① w25 不可测：穿越处 sat=${fh.saturatedAtCrossing} rim=${fh.rimAtCrossing}，读数 ${fh.w25Meas}（35k=${35 * model.k}）仅报告不断言` })
      const result: CsResult = { w25: fh.w25Meas, w25Valid: !(fh.saturatedAtCrossing || fh.rimAtCrossing), k: model.k, lineToCentre }
      fs.mkdirSync(testInfo.project.outputDir, { recursive: true })
      fs.writeFileSync(csResultPath(testInfo.project.outputDir, cs), JSON.stringify(result))
      const frames = [f200, f450, f450b, f600, f600base].map((f) => frameSummary(f, clip, model))
      await saveJson(testInfo, 'measurements.json', { cs, S, model, fh, fv, zd, zdReshoot, resid, hookDev, lineToCentre, frames, tol: TOL })

      for (const f of frames) {
        expect.soft(f.catcherBarMax as number, `${f.tag as string}：接盘条应可见（画布不空，r1 #4）`).toBeGreaterThanOrEqual(TOL.catcherBarMin)
        expect.soft((f.capture as { consistent: boolean }).consistent, `${f.tag as string}：截图与页内读回一致（#4 前置；重拍 ${(f.capture as { retries: number }).retries} 次）`).toBe(true)
        expect.soft(f.backdropMin as number, `${f.tag as string}：背景应真的画在画布里、不是纯黑（订正 a，前提）`).toBeGreaterThanOrEqual(TOL.backdropMin)
      }
      expect.soft(zd, '零差对照').toBeLessThanOrEqual(TOL.zeroDiff)
      expect.soft(zdReshoot, '基线连拍').toBeLessThanOrEqual(TOL.zeroDiff)
      expect.soft(hookDev, '钩子几何 vs 绝对预测').toBeLessThanOrEqual(TOL.hookGeometry)
      expect.soft(Math.abs(resid.faintOnly.slope - 1), `校准斜率 ${resid.faintOnly.slope}`).toBeLessThanOrEqual(TOL.calibrationSlope)
      expect.soft(resid.maxAbs, `全区残差 max（top: ${JSON.stringify(resid.top.slice(0, 3))}）`).toBeLessThanOrEqual(TOL.residualMax)
      expect.soft(resid.rim.violations, `MSAA 饱和边沿越界 ${resid.rim.violations}/${resid.rim.channels}（rim top: ${JSON.stringify(resid.rim.top.slice(0, 3))}）`).toBe(0)
      expect.soft(resid.rim.absorbedPixels, `rim 豁免像素 ${resid.rim.absorbedPixels}（包络 ${JSON.stringify(resid.rim.absorbedEnvelope)}；rim 全体 ${resid.rim.pixels} 包络 ${JSON.stringify(resid.rim.envelope)}）≤ 上限 ${rimCapPx(cs)}`).toBeLessThanOrEqual(rimCapPx(cs))
      expect.soft(fv.saturatedAtCrossing, '② 等值点处不得饱和').toBe(false)
      expect.soft(fv.rimAtCrossing, '② 等值点不得落在 MSAA 饱和边沿（leader 条件 3）').toBe(false)
      if (!w25Unmeasurable) {
        expect.soft(fh.saturatedAtCrossing, '① 等值点处不得饱和').toBe(false)
        expect.soft(fh.rimAtCrossing, '① 等值点不得落在 MSAA 饱和边沿（leader 条件 3）').toBe(false)
        expect.soft(crossingOk(fh.w25Meas, 35 * model.k, fh.noiseTolPx), `① w25 实测 ${fh.w25Meas} vs 35k=${35 * model.k}（容差 ${crossingTolPx(35 * model.k, fh.noiseTolPx)}）`).toBe(true)
      }
      expect.soft(lineToCentre !== null && Math.abs(lineToCentre - 10 * model.k) <= centreTolPx(fv.noiseTolPx), `② 盒心到接盘线 实测 ${lineToCentre} vs 10k=${10 * model.k}（容差 ${centreTolPx(fv.noiseTolPx)}）`).toBe(true)
      expect.soft(errors, '页面不应有报错').toEqual([])
    })
  }

  test('B：CS 比值（S² 模型 1.757 / 1.300 / 1.352；旧 S 模型 1.326 / 1.140 / 1.163）', async ({ page: _page }, testInfo) => {
    const csResults: Record<number, CsResult | undefined> = {}
    for (const cs of [4, 5, 6]) {
      const f = csResultPath(testInfo.project.outputDir, cs)
      csResults[cs] = fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf-8')) as CsResult) : undefined
    }
    // 比值主判据 = ②（盒心到接盘线 10k，三个 CS 都可测）；① 比值只在两端都可测时断言，否则显式报告（B CS6 分支）。
    const r = (a: number, b: number, key: 'w25' | 'lineToCentre'): { meas: number | null; pred: number; valid: boolean } => {
      const x = csResults[a]?.[key]
      const y = csResults[b]?.[key]
      // 只有 CS6 那一端的 ① 不可测才允许"仅报告"（leader 批准的几何分支）；CS4/CS5 的 ① 比值必须断言。
      const valid = key === 'lineToCentre' || !((a === 6 || b === 6) && csResults[6]?.w25Valid !== true)
      return { meas: x != null && y != null ? x / y : null, pred: (csResults[a]?.k ?? NaN) / (csResults[b]?.k ?? NaN), valid }
    }
    const pairs = { cs4over6: [4, 6], cs4over5: [4, 5], cs5over6: [5, 6] } as const
    const ratios: Record<string, ReturnType<typeof r>> = {}
    for (const [name, [a, b]] of Object.entries(pairs)) {
      ratios[`${name}:line`] = r(a, b, 'lineToCentre')
      ratios[`${name}:w25`] = r(a, b, 'w25')
    }
    await saveJson(testInfo, 'measurements.json', { ratios, csResults })
    for (const [name, v] of Object.entries(ratios)) {
      if (!v.valid) {
        testInfo.annotations.push({ type: '19e-explicit-report', description: `${name}：一端 ① 不可测，仅报告（实测 ${v.meas} vs 预测 ${v.pred}）` })
        continue
      }
      expect.soft(v.meas !== null && Math.abs(v.meas / v.pred - 1) <= TOL.ratioRel, `${name}：实测 ${v.meas} vs 预测 ${v.pred}`).toBe(true)
    }
  })
})

// ===========================================================================
// C. 香蕉有竖条（像素）；droplet / tinyDroplet 无竖条（结构）
// ===========================================================================

test('C：香蕉判定发光带竖条（连击 200 ⇒ 0.25 等值点在盒心上方约 246px）；droplet/tinyDroplet 的发光无竖条', async ({ page }, testInfo) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19eBananaDropletOsz(-19520), 'fixture-catch19e-banana-droplet')
  await pauseOnceAndHideOverlays(page)
  const stage = await getStageBox(page)

  // ---- 香蕉（像素） ----
  const entry = await judgeMeasured(page, BANANA_TIME_MS)
  expect.soft(entry.kind, '夹具前提：11000 判定的是香蕉').toBe('banana')
  expect.soft(entry.comboAtJudgement, '夹具前提：香蕉判定前连击 200').toBe(BANANA_EXPECTED_COMBO)
  expect.soft(entry.tallAnimated, '香蕉不是 Droplet ⇒ 有竖条').toBe(true)
  const S = entry.startTimeMs
  const model = buildModel(stage, 4, entry.localOffsetX, entry.comboColourTint, entry.comboAtJudgement, true)
  const clip = clipAround(model.cx, model.cy, 520, 75, 80)
  const f200 = await shoot(page, testInfo, 'C-banana-t200', S, 200, clip, model)
  const f450 = await shoot(page, testInfo, 'C-banana-t450', S, 450, clip, model)
  const f600 = await shoot(page, testInfo, 'C-banana-t600', S, 600, clip, model)
  await seekPaused(page, S + 200)
  await savePng(testInfo, 'C-banana-t200-full.png', await page.screenshot())
  // 只看盒心上方 ≥180px 的那一段：第 1 根香蕉在 11100 被清盘炸开，炸开动画够不到那里（夹具头注释）。
  const highRowTo = devRow(clip, model.cy - 180)
  const zd = zeroDiff(f450.img, f600.img, 0, highRowTo)
  const pillar = pillarUp(f200.img, f450.img, model, clip, 200, 180)
  // 横向中心（X = 接盘 X + localOffsetX·2S，香蕉 localOffsetX≈17.15 时才可判别 ×2S 与 ×1/×0.5）：
  // 取盒心上方 200px 那一行（3 行平均），左右半高点的中点。
  const ch = argmax(model.tall)
  const j0 = devRow(clip, model.cy - 200)
  const rowVals: number[] = []
  const rowPos: number[] = []
  for (let i = 0; i < f200.img.width; i++) {
    let d = 0
    for (const j of [j0 - 1, j0, j0 + 1]) d += at(f200.img, i, j, ch) - at(f450.img, i, j, ch)
    rowVals.push(d / 3)
    rowPos.push(colCentreCss(clip, i))
  }
  const peakIdx = rowVals.indexOf(Math.max(...rowVals))
  const half = rowVals[peakIdx]! / 2
  // r1b #1：与其它穿越统一用去量化穿越（rowVals 是原始 LSB ⇒ lsb = 1）。量化噪声项由实测行剖面自身的斜率估计
  // （该行没有现成的逐像素预测序列；用实测斜率只影响容差的量化项，不影响读数）。
  const revPos = [...rowPos].reverse()
  const revVals = [...rowVals].reverse()
  const rightX = refinedCrossing(rowPos, rowVals, half, peakIdx, 1)
  const leftX = refinedCrossing(revPos, revVals, half, rowVals.length - 1 - peakIdx, 1)
  const centreXMeas = rightX !== null && leftX !== null ? (rightX + leftX) / 2 : null
  const qR = quantTolPx(rowPos, rowVals, half, peakIdx, 1)
  const qL = quantTolPx(revPos, revVals, half, rowVals.length - 1 - peakIdx, 1)
  const centreNoiseTolPx = qR !== null && qL !== null ? Math.max(qR, qL) : null
  const e200 = f200.entries.find((x) => x.startTimeMs === S)
  const hookDev = e200 ? hookVsModel(e200.render, model, stage, 200) : Number.POSITIVE_INFINITY

  // ---- droplet / tinyDroplet（结构：钩子逐条 kind ↔ tallAnimated ↔ render.tallScaleY） ----
  // 像素证据做不到（同一列上一直有下落物，凑不出干净基线），如实登记为"只有结构证据"（leader 2026-10-05 接受）。
  const structural: { t: number; entries: { kind: string; tallAnimated: boolean; sy: number; elapsed: number }[] }[] = []
  for (const t of [DROPLET_SLIDER_START_MS + 200, DROPLET_SLIDER_START_MS + 1200, DROPLET_SLIDER_START_MS + 2100]) {
    await seekPaused(page, t)
    const { entries, trackTimeMs } = await readHitLighting(page)
    structural.push({ t, entries: entries.map((e) => ({ kind: e.kind, tallAnimated: e.tallAnimated, sy: e.render.tallScaleY, elapsed: (trackTimeMs ?? t) - e.startTimeMs })) })
  }
  await seekPaused(page, DROPLET_SLIDER_START_MS + 200)
  await savePng(testInfo, 'C-droplets-t14200-full.png', await page.screenshot())

  const frames = [f200, f450, f600].map((f) => frameSummary(f, clip, model))
  await saveJson(testInfo, 'measurements.json', { S, model, localOffsetX: entry.localOffsetX, comboColourTint: entry.comboColourTint, zd, pillar, centreXMeas, centreNoiseTolPx, hookDev, structural, frames, tol: TOL })

  for (const f of frames) {
    expect.soft(f.catcherBarMax as number, `${f.tag as string}：接盘条应可见（画布不空）`).toBeGreaterThanOrEqual(TOL.catcherBarMin)
    expect.soft((f.capture as { consistent: boolean }).consistent, `${f.tag as string}：截图与页内读回一致（#4 前置；重拍 ${(f.capture as { retries: number }).retries} 次）`).toBe(true)
    expect.soft(f.backdropMin as number, `${f.tag as string}：背景应真的画在画布里、不是纯黑（前提）`).toBeGreaterThanOrEqual(TOL.backdropMin)
  }
  expect.soft(zd, '零差对照（高处）').toBeLessThanOrEqual(TOL.zeroDiff)
  expect.soft(hookDev, '钩子几何 vs 绝对预测').toBeLessThanOrEqual(TOL.hookGeometry)
  expect.soft(pillar.saturated, '竖条等值点处不得饱和').toBe(false)
  expect.soft(pillar.rim, '竖条等值点不得落在 MSAA 饱和边沿（leader 条件 3）').toBe(false)
  for (const L of [0.25, 0.15] as const) {
    expect.soft(pillar.pred[L], `香蕉竖条 level ${L} 的预测等值点应在盒心上方 180px 以上`).not.toBeNull()
    expect.soft(crossingOk(pillar.meas[L]!, pillar.pred[L]!, pillar.noiseTol[L]), `香蕉竖条 level ${L}：实测 ${pillar.meas[L]} vs 预测 ${pillar.pred[L]}（容差 ${crossingTolPx(pillar.pred[L]!, pillar.noiseTol[L])}）`).toBe(true)
  }
  expect.soft(centreXMeas !== null && Math.abs(centreXMeas - model.cx) <= centreTolPx(centreNoiseTolPx), `香蕉发光横向中心 实测 ${centreXMeas} vs 接盘X+localOffsetX·2S=${model.cx}（容差 ${centreTolPx(centreNoiseTolPx)}）`).toBe(true)

  const kinds = new Set(structural.flatMap((s) => s.entries.map((e) => e.kind)))
  expect.soft(kinds.has('droplet'), `结构断言需要观察到 droplet 发光：${JSON.stringify(structural)}`).toBe(true)
  expect.soft(kinds.has('tinyDroplet'), '结构断言需要观察到 tinyDroplet 发光').toBe(true)
  expect.soft(kinds.has('fruit'), '结构断言需要观察到 fruit（滑条头）发光作对照').toBe(true)
  for (const s of structural) {
    for (const e of s.entries) {
      const isDroplet = e.kind === 'droplet' || e.kind === 'tinyDroplet'
      expect.soft(e.tallAnimated, `t=${s.t} ${e.kind}：tallAnimated`).toBe(!isDroplet)
      if (isDroplet) expect.soft(e.sy, `t=${s.t} ${e.kind}：竖条不缩放`).toBe(1)
      else if (e.elapsed > 0) expect.soft(e.sy, `t=${s.t} ${e.kind}：竖条在长`).toBeGreaterThan(1)
    }
  }
  expect.soft(errors, '页面不应有报错').toEqual([])
})
