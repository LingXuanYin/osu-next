// 36c 共用夹具与驱动：游玩背景与故事板画进同一个 Pixi 帧缓冲之后，新 spec 与 36b 都要用。
//
// 夹具全是脚本生成的（谱面文本、纯色 / 渐变 PNG、合成 WAV），不含任何第三方素材，可提交。
// 像素证据一律读 `page.screenshot()`（Chromium 合成器的真实输出）——不读 CSS 属性，也不读 canvas
// 的 `toDataURL`（`preserveDrawingBuffer` 为假时读到的可能是空白）。

import { errors as playwrightErrors, expect, test, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './navigation'
import { installTrackTimeCapture } from './trackTime'
import { waitForGameplayPlaying, waitForNextRenderFrame } from './gameplayReady'
import { buildPng, decodePng, meanRgb } from './pngTools'
import { planBlur } from '../../src/engine/backdrop/officialBlur.ts'
import { parkPointerOffLoaderColumn } from './loaderPointer'

// ---------------------------------------------------------------------------
// 谱面夹具
// ---------------------------------------------------------------------------

export interface FixtureOptions {
  title: string
  /** `[Events]` 里背景事件之后的行（`Sprite,…` 与缩进的命令行）。 */
  events?: string
  /** 有就写成 `0,0,"bg.png",0,0` 并放进归档。 */
  background?: Buffer | null
  /** 其余素材（文件名 → 字节）。 */
  files?: Record<string, Buffer | Uint8Array>
  /** `[HitObjects]` 的行；默认见 `DEFAULT_CIRCLES`。 */
  hitObjects?: string[]
  widescreen?: boolean
  audioMs?: number
  hpDrain?: number
}

/** 默认两个圆圈：一个开局不久，一个很晚——后者让本局在探针读数的几秒里不会 `isComplete()`（进结算页会卸载游玩屏）。 */
const DEFAULT_CIRCLES = ['256,192,300,5,0,0:0:0:0:', '256,192,600000,5,0,0:0:0:0:']

export function buildFixtureOsz(o: FixtureOptions): Buffer {
  const events = [o.background ? '0,0,"bg.png",0,0' : '', o.events ?? ''].filter((s) => s !== '').join('\n')
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
WidescreenStoryboard: ${o.widescreen ? 1 : 0}

[Metadata]
Title:${o.title}
TitleUnicode:${o.title}
Artist:36c
ArtistUnicode:36c
Creator:36c
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:${o.hpDrain ?? 0}
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${events}

[HitObjects]
${(o.hitObjects ?? DEFAULT_CIRCLES).join('\n')}
`
  const wavDataUri = synthSoundDataUri({ durationMs: o.audioMs ?? 8000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const archive: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    'audio.wav': wavBytes,
  }
  if (o.background) archive['bg.png'] = Uint8Array.from(o.background)
  for (const [name, bytes] of Object.entries(o.files ?? {})) archive[name] = Uint8Array.from(bytes)
  return Buffer.from(zipSync(archive))
}

/** 一个纯灰（r=g=b=`gray`）的小 PNG；放大后仍是均匀灰，不引入插值噪声。 */
export function grayPng(gray: number, size = 8): Buffer {
  return buildPng(size, size, () => [gray, gray, gray, 255])
}

// ---------------------------------------------------------------------------
// 进入游玩
// ---------------------------------------------------------------------------

// `parkPointerOffLoaderColumn` 挪到了 `loaderPointer.ts`（gameplayReady 等更底层的 helper 也要用，放在这里会成环）；这里照旧导出，36c / 46c / 05e 的引用不变。
export { parkPointerOffLoaderColumn }

export async function startFixture(page: Page, osz: Buffer, name: string): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await waitForGameplayPlaying(page)
}

/** 谱面时钟走到 `ms` 之后（真实播放，不 seek）。起播后 ≥1500 ms 墙钟里背景的 dim / 模糊过渡（800 ms）已经结束。 */
export async function waitTrackTime(page: Page, ms: number, timeout = 15000): Promise<void> {
  await page.waitForFunction((t) => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t, ms, { timeout })
}

// ---------------------------------------------------------------------------
// 钩子（36c 新增；HEAD 上没有，读到 null）
// ---------------------------------------------------------------------------

export interface BackdropStateLike {
  mode: 'image' | 'fallback'
  viewport: { width: number; height: number; dpr: number }
  dim: number
  tint: number
  blurSigma: number
  blurTarget: number
  plan: { scale: number; sigmaTexels: number; radius: number; pairs: number } | null
  cacheActive: boolean
  cache: { width: number; height: number; resolution: number } | null
  redrawCount: number
  imageSize: { width: number; height: number } | null
}

export interface StoryboardSpriteLike {
  layer: string
  path: string
  x: number
  y: number
  alpha: number
  additive: boolean
  tint: number
  anchor: [number, number]
  scale: [number, number]
  angle: number
  bounds: { x: number; y: number; width: number; height: number }
}

export interface StoryboardStageLike {
  scope: 'underlay' | 'overlay'
  visible: boolean
  shown: boolean
  canvas: { widthPx: number; heightPx: number; offsetX: number; offsetY: number; scale: number; spriteOffsetX: number } | null
  dim: number
  tint: number
  passing: boolean
  layers: Array<{ name: string; depth: number; visible: boolean; masked: boolean; maskRect: { x: number; y: number; width: number; height: number } | null; entryCount: number; aliveCount: number; poolSize: number; childCount: number; renderGroup: boolean; syncs: { incremental: number; rebuild: number } }>
  sprites: StoryboardSpriteLike[]
  texture: { ready: number; loading: number; missing: number; decodedBytes: number }
  /** 37b：各视频实体的状态（每个已建出的视频元素一项）。 */
  videos: StoryboardVideoStateLike[]
}

export interface StoryboardVideoStateLike {
  path: string
  startMs: number
  started: boolean
  seekCount: number
  currentS: number
  targetS: number
  playbackRate: number
  alpha: number
  readyState: number
  ended: boolean
  errored: boolean
  revoked: boolean
}

export interface ResourceCountsLike {
  scenes: number
  renderTextures: number
  fallbackTextures: number
  imageTextures: number
  stageSprites: number
}

type Hooked = {
  __owBackdropState?: () => BackdropStateLike
  __owSetBackdropVisual?: (o: { dim?: number; blurSigma?: number } | null) => void
  __owStoryboardState?: () => { underlay: StoryboardStageLike | null; overlay: StoryboardStageLike | null }
  __owGameplayResourceCounts?: () => ResourceCountsLike
}

export async function backdropState(page: Page): Promise<BackdropStateLike | null> {
  return page.evaluate(() => (window as unknown as Hooked).__owBackdropState?.() ?? null)
}

export async function storyboardState(page: Page): Promise<{ underlay: StoryboardStageLike | null; overlay: StoryboardStageLike | null } | null> {
  return page.evaluate(() => (window as unknown as Hooked).__owStoryboardState?.() ?? null)
}

// ---------------------------------------------------------------------------
// 75：有限窗口里的读数逐帧取样
// ---------------------------------------------------------------------------
//
// 故事板的读数有的只在一段谱面时刻里成立（两层 dim 恰为平台值、在场精灵恰为 N 个）。Node 侧用 `expect.poll` 读，每次读要跨一次 CDP 往返，
// 退避间隔最长 1000 ms，前面任何一个 poll 通过的时刻又是窗口里的随机一点——读晚了就从窗口之后才开始，读不到、跑满超时，游玩屏早已进结算，
// 钩子返回 null，报出 NaN（75：36b 的 dim 平台）。这里改成在页面里每个 rAF 取一次样，窗口内读到就把**那一帧**的整组读数带回；
// 谱面时刻越过窗口上沿、或钩子已返回 null 就带着那一帧的读数失败，消息里写出谱面时刻、两层 dim 与 tint 和在场路径，不再拿 NaN 当读数。

/** 一帧里的故事板读数（两层各取 dim 与根 tint，加上这一帧的谱面时刻与在场精灵路径）。 */
export interface StoryboardFrame {
  /** `hit`：要等的条件在这一帧成立；`window-passed`：谱面时刻越过了窗口上沿；`hook-null`：`__owStoryboardState` 返回 null（游玩屏已卸载）；
   *  `timeout`：到 `timeoutMs` 还没读到也没越界（谱面时刻读不到有限值等）。 */
  why: 'hit' | 'window-passed' | 'hook-null' | 'timeout'
  hit: boolean
  /** `__owCurrentTrackTimeMs()`，取样那一帧；读不到时是 NaN。 */
  trackTimeMs: number
  /** [underlay, overlay]；那一层不存在时是 NaN。 */
  dim: [number, number]
  tint: [number, number]
  /** 两层在场精灵的 path，排序后。 */
  paths: string[]
}

export interface StoryboardFrameWant {
  /** 两层的 dim 都严格等于它。 */
  dim?: number
  /** 两层在场精灵合计恰为这么多个。 */
  spriteCount?: number
  /** 谱面时刻 ≥ 它仍没读到就失败（窗口上沿）。 */
  untilMs: number
  /** 整个等待的上限（墙钟），默认 15000。 */
  timeoutMs?: number
}

/** 在页面里跑的取样函数（`waitForFunction` 与超时后的补读都用它，所以不得引用外层闭包）：条件成立或已越界给出一帧读数，否则返回 false 继续等下一帧。 */
const sampleStoryboardFrame = (want: StoryboardFrameWant & { final?: boolean }): StoryboardFrame | false => {
  const w = window as unknown as {
    __owStoryboardState?: () => {
      underlay: { dim: number; tint: number; sprites: Array<{ path: string }> } | null
      overlay: { dim: number; tint: number; sprites: Array<{ path: string }> } | null
    } | null
    __owCurrentTrackTimeMs?: () => number
  }
  const sb = w.__owStoryboardState?.() ?? null
  const u = sb?.underlay ?? null
  const o = sb?.overlay ?? null
  const trackTimeMs = w.__owCurrentTrackTimeMs?.() ?? Number.NaN
  const frame: StoryboardFrame = {
    why: 'hit',
    hit: false,
    trackTimeMs,
    dim: [u?.dim ?? Number.NaN, o?.dim ?? Number.NaN],
    tint: [u?.tint ?? Number.NaN, o?.tint ?? Number.NaN],
    paths: [...(u?.sprites ?? []), ...(o?.sprites ?? [])].map((s) => s.path).sort(),
  }
  if (sb === null) {
    frame.why = 'hook-null'
    return frame
  }
  const dimOk = want.dim === undefined || (frame.dim[0] === want.dim && frame.dim[1] === want.dim)
  const countOk = want.spriteCount === undefined || frame.paths.length === want.spriteCount
  if (dimOk && countOk) {
    frame.hit = true
    return frame
  }
  if (trackTimeMs >= want.untilMs) {
    frame.why = 'window-passed'
    return frame
  }
  // `final`：墙钟超时之后补读的最后一帧，不管读到什么都带回（谱面时刻读不到有限值时也不例外）。
  if (want.final === true) {
    frame.why = 'timeout'
    return frame
  }
  return false
}

/** 每个 rAF 取一次样，直到 `want` 在某一帧成立（`hit`）或失败（越界、钩子 null、墙钟超时）；失败也带着那一帧的读数返回，由调用方用 `describeStoryboardFrame` 写进断言消息。 */
export async function waitStoryboardFrame(page: Page, want: StoryboardFrameWant): Promise<StoryboardFrame> {
  const timeout = want.timeoutMs ?? 15000
  try {
    const handle = await page.waitForFunction(sampleStoryboardFrame, want, { polling: 'raf', timeout })
    return (await handle.jsonValue()) as StoryboardFrame
  } catch (err) {
    if (!(err instanceof playwrightErrors.TimeoutError)) throw err
    // 墙钟超时：再读一帧（`final`），让失败消息也带着当时的读数；页面已经没了就抛原来的超时错误。
    const last = await page.evaluate(sampleStoryboardFrame, { ...want, final: true })
    if (last === false) throw err
    return last
  }
}

/** 一帧读数的人读形式：谱面时刻、两层 dim 与 tint、在场路径。失败消息里要带上它。 */
export function describeStoryboardFrame(frame: StoryboardFrame, what: string): string {
  const hex = (n: number) => (Number.isNaN(n) ? 'NaN' : `0x${n.toString(16)}`)
  const reason = { hit: '读到', 'window-passed': '窗口已过仍没读到', 'hook-null': '钩子返回 null（游玩屏已卸载）', timeout: '墙钟超时仍没读到' }[frame.why]
  return (
    `${what}——${reason}：谱面时刻 ${Number.isNaN(frame.trackTimeMs) ? 'NaN' : frame.trackTimeMs.toFixed(0)} ms，` +
    `dim [underlay ${frame.dim[0]}, overlay ${frame.dim[1]}]，tint [${hex(frame.tint[0])}, ${hex(frame.tint[1])}]，` +
    `在场 ${frame.paths.length} 个 ${JSON.stringify(frame.paths)}`
  )
}

export async function resourceCounts(page: Page): Promise<ResourceCountsLike | null> {
  return page.evaluate(() => (window as unknown as Hooked).__owGameplayResourceCounts?.() ?? null)
}

/** 写入型钩子：覆盖 dim / 模糊 σ 的目标（D155：低 dim 在产品里没有入口）。`null` 取消覆盖。 */
export async function setBackdropVisual(page: Page, override: { dim?: number; blurSigma?: number } | null): Promise<void> {
  const ok = await page.evaluate((o) => {
    const fn = (window as unknown as Hooked).__owSetBackdropVisual
    if (!fn) return false
    fn(o)
    return true
  }, override)
  expect(ok, '缺少 __owSetBackdropVisual 钩子').toBe(true)
}

/** 等背景的 dim 与 σ 都走到目标值（800 ms OutQuint 过渡结束）。 */
export async function waitBackdropSettled(page: Page, target: { dim: number; blurSigma: number }): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await backdropState(page)
        return s ? Math.abs(s.dim - target.dim) < 1e-6 && Math.abs(s.blurSigma - target.blurSigma) < 1e-6 : false
      },
      { timeout: 10000, message: `背景 dim / σ 应该走到 ${JSON.stringify(target)}` },
    )
    .toBe(true)
}

// ---------------------------------------------------------------------------
// 像素
// ---------------------------------------------------------------------------

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** `.stage`（Pixi 画布所在的盒子）在页面里的位置，CSS 像素。 */
export async function stageBox(page: Page): Promise<Box> {
  const b = await page.getByTestId('playfield-stage').boundingBox()
  if (!b) throw new Error('playfield-stage 没有盒子')
  return b
}

/** 故事板内层坐标（640×480）→ 页面 CSS 像素。`aspect` 4/3 或 16/9。 */
export function sbToPage(stage: Box, sbX: number, sbY: number, aspect = 4 / 3): { x: number; y: number; scale: number } {
  let heightPx = stage.height
  let widthPx = heightPx * aspect
  if (widthPx > stage.width) {
    widthPx = stage.width
    heightPx = widthPx / aspect
  }
  const scale = heightPx / 480
  const offsetX = (stage.width - widthPx) / 2
  const spriteOffsetX = offsetX + (widthPx - 640 * scale) / 2
  const offsetY = (stage.height - heightPx) / 2
  return { x: stage.x + spriteOffsetX + sbX * scale, y: stage.y + offsetY + sbY * scale, scale }
}

// ---------------------------------------------------------------------------
// 47d：读合成像素 = 截图与 GL 读回在新帧上互相印证（照 19f `shoot`，`catch19f-page.ts`）
// ---------------------------------------------------------------------------
//
// 远端偶发：`page.screenshot({clip})` 的首读是整块纯黑 / 近黑，或是 dim 过渡中的旧帧，而同一刻页内 `gl.readPixels` 读回正常、
// 下一帧再截也正常（c-meas 取证，`c-meas.md` 47d 一节：6 条用例各 ×10，3 次首读近黑，play-state、帧计数、绘制次数都在前进，没丢上下文、没改尺寸，
// 探针点最上层是 canvas）。所以截图通路偶发拿到未合成的帧，产品画面是对的；不能直接重读掩盖，要用画布自己的读回当参照。
//
// 做法：每次读像素 = 一次 GL 读回（rAF 里，Pixi 的 ticker 已先画过这一帧，缓冲区是新的）→ 截图 → 再一次 GL 读回；截图的区域均值在两次读回均值张成的
// 区间 ± `SHOT_VS_GL_TOL` 里才采用（过渡中的画面截图落在两次读回之间；旧帧 / 近黑截图落在区间外）。不一致就等一帧重拍，最多 `MAX_RETAKES` 次，
// 仍不一致就判该读数无效（抛错，红）。重拍不会掩盖产品问题：产品真画出黑帧时，截图与读回一致地黑，照常读到黑、断言照常红。
// 重拍次数写进用例的 annotation `47d-像素读数`。
//
// 读回只在这些条件下做，否则退回只读截图（计入「无法印证」）：画布是 `playfield-stage` 里的那一块、探针区完全在画布内、探针区四角与中心最上层都是这块画布
// （否则截图里有 DOM 盖在上面，与读回不同是正常的）。读回全黑时再等几帧（那一帧可能还没画），仍然全黑就不拿它当参照（计入「读回为黑」）。

/** 截图均值与 GL 读回均值（两次读回张成的区间）逐通道允许的差；健康时两者来自同一块 8 位缓冲，差 ≤ 1。 */
const SHOT_VS_GL_TOL = 3
/** 不一致时最多重拍几次（19f `shoot` 同数）。 */
const MAX_RETAKES = 3

type Rgb = [number, number, number]
type GlRead = { kind: 'ok'; rgb: Rgb; frames: number } | { kind: 'na'; why: string }

/** 页面 CSS px 的 `clip` 区域在画布绘制缓冲里的平均 RGB；在 rAF 里读（全黑就再等几帧，最多 6 帧）。 */
async function glMean(page: Page, clip: Box): Promise<GlRead> {
  return page.evaluate(
    (c) =>
      new Promise<GlRead>((resolve) => {
        let frames = 0
        const step = () => {
          frames++
          const canvas = document.querySelector('[data-testid="playfield-stage"] canvas') as HTMLCanvasElement | null
          if (!canvas) return resolve({ kind: 'na', why: '没有 playfield-stage 里的画布' })
          const rect = canvas.getBoundingClientRect()
          if (c.x < rect.left - 0.5 || c.y < rect.top - 0.5 || c.x + c.width > rect.right + 0.5 || c.y + c.height > rect.bottom + 0.5) {
            return resolve({ kind: 'na', why: '探针区不在画布内' })
          }
          const pts: Array<[number, number]> = [
            [c.x + 0.5, c.y + 0.5],
            [c.x + c.width - 0.5, c.y + 0.5],
            [c.x + 0.5, c.y + c.height - 0.5],
            [c.x + c.width - 0.5, c.y + c.height - 0.5],
            [c.x + c.width / 2, c.y + c.height / 2],
          ]
          for (const [px, py] of pts) {
            if (document.elementsFromPoint(px, py)[0] !== canvas) return resolve({ kind: 'na', why: '探针区最上层不是画布' })
          }
          const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGL2RenderingContext | null
          if (!gl || gl.isContextLost()) return resolve({ kind: 'na', why: '没有可用的 GL 上下文' })
          const W = gl.drawingBufferWidth
          const H = gl.drawingBufferHeight
          const sx = W / rect.width
          const sy = H / rect.height
          const x0 = Math.max(0, Math.round((c.x - rect.left) * sx))
          const x1 = Math.min(W, Math.round((c.x + c.width - rect.left) * sx))
          const y0 = Math.max(0, Math.round((c.y - rect.top) * sy))
          const y1 = Math.min(H, Math.round((c.y + c.height - rect.top) * sy))
          const w = x1 - x0
          const h = y1 - y0
          if (w <= 0 || h <= 0) return resolve({ kind: 'na', why: '探针区换算到绘制缓冲后为空' })
          const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING)
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          const buf = new Uint8Array(w * h * 4)
          gl.readPixels(x0, H - y1, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
          gl.bindFramebuffer(gl.FRAMEBUFFER, prev)
          const sum = [0, 0, 0]
          for (let i = 0; i < buf.length; i += 4) {
            sum[0]! += buf[i]!
            sum[1]! += buf[i + 1]!
            sum[2]! += buf[i + 2]!
          }
          const n = w * h
          const rgb: Rgb = [sum[0]! / n, sum[1]! / n, sum[2]! / n]
          if (rgb.every((v) => v < 0.5) && frames < 6) return requestAnimationFrame(step)
          resolve({ kind: 'ok', rgb, frames })
        }
        requestAnimationFrame(step)
      }),
    clip,
  )
}

interface ReadStats {
  reads: number
  retakes: number
  maxRetakes: number
  unverified: number
  glBlack: number
  notes: string[]
  annotation: { type: string; description: string }
}
const readStatsByRun = new Map<string, ReadStats>()

function recordRead(retakes: number, mode: 'verified' | 'unverified' | 'gl-black', note: string | null): void {
  let info: ReturnType<typeof test.info>
  try {
    info = test.info()
  } catch {
    return
  }
  const key = `${info.testId}#${info.repeatEachIndex}#${info.retry}`
  let s = readStatsByRun.get(key)
  if (!s) {
    s = { reads: 0, retakes: 0, maxRetakes: 0, unverified: 0, glBlack: 0, notes: [], annotation: { type: '47d-像素读数', description: '' } }
    readStatsByRun.set(key, s)
    info.annotations.push(s.annotation)
  }
  s.reads++
  s.retakes += retakes
  s.maxRetakes = Math.max(s.maxRetakes, retakes)
  if (mode === 'unverified') s.unverified++
  if (mode === 'gl-black') s.glBlack++
  if (note && s.notes.length < 6) s.notes.push(note)
  s.annotation.description =
    `读 ${s.reads} 次，重拍 ${s.retakes} 次（单次最多 ${s.maxRetakes}），无法印证 ${s.unverified} 次，读回为黑 ${s.glBlack} 次` +
    (s.notes.length > 0 ? `；${s.notes.join('；')}` : '')
}

const fmtRgb = (v: readonly number[]): string => `(${v.map((x) => x.toFixed(1)).join(',')})`

/** `clip`（页面 CSS px，整数）里的合成像素：截图，与 GL 读回印证，不一致就重拍。返回通过印证（或无法印证）的那张截图。 */
async function readVerified(page: Page, clip: Box, what: string): Promise<ReturnType<typeof decodePng>> {
  const notes: string[] = []
  for (let attempt = 0; ; attempt++) {
    const before = await glMean(page, clip)
    const png = decodePng(await page.screenshot({ clip }))
    const mean = meanRgb(png, 0, 0, png.width, png.height)
    if (before.kind !== 'ok') {
      recordRead(attempt, 'unverified', attempt > 0 ? `${what} 重拍 ${attempt} 次后无法印证：${before.why}` : null)
      return png
    }
    const after = await glMean(page, clip)
    if (after.kind !== 'ok') {
      recordRead(attempt, 'unverified', `${what} 无法印证：${after.why}`)
      return png
    }
    if (before.rgb.every((v) => v < 0.5) && after.rgb.every((v) => v < 0.5)) {
      recordRead(attempt, 'gl-black', `${what} 读回为黑，截图 ${fmtRgb(mean)}`)
      return png
    }
    const consistent = mean.every((v, c) => {
      const lo = Math.min(before.rgb[c]!, after.rgb[c]!) - SHOT_VS_GL_TOL
      const hi = Math.max(before.rgb[c]!, after.rgb[c]!) + SHOT_VS_GL_TOL
      return v >= lo && v <= hi
    })
    if (consistent) {
      recordRead(attempt, 'verified', attempt > 0 ? `${what} 重拍 ${attempt} 次后印证：${notes.join(' → ')}` : null)
      return png
    }
    notes.push(`截图 ${fmtRgb(mean)} 读回 ${fmtRgb(before.rgb)}~${fmtRgb(after.rgb)}`)
    if (attempt >= MAX_RETAKES) {
      recordRead(attempt, 'verified', `${what} 重拍 ${attempt} 次仍不一致`)
      throw new Error(`${what}：截图与 GL 读回持续不一致（重拍 ${MAX_RETAKES} 次），该读数无效（47d）：${notes.join(' → ')}`)
    }
    await waitForNextRenderFrame(page)
  }
}

/** 页面 (cssX, cssY) 为中心、边长 `size` 的方块的平均 RGB（读真实合成后的截图，经 GL 读回印证，见上）。 */
export async function probeRgb(page: Page, cssX: number, cssY: number, size = 8): Promise<[number, number, number]> {
  const clip = { x: Math.round(cssX - size / 2), y: Math.round(cssY - size / 2), width: size, height: size }
  const png = await readVerified(page, clip, `探针 (${cssX.toFixed(0)},${cssY.toFixed(0)})`)
  return meanRgb(png, 0, 0, png.width, png.height)
}

/**
 * 75：读一个精灵中心的合成像素，读到落在 `want ± tol` 里为止，最多 `maxReads` 次，每次之间隔两帧。返回最后一次的读数、读了几次、
 * 以及此前读偏的各次读数（调用方照常对最后一次读数断言，原容差不变；读偏的读数用来留痕）。
 *
 * 为什么有重读：远端（Linux、ANGLE GL）上，Overlay 青精灵的中心点偶发读成 (153,0,0)——正是 Foreground 红精灵压暗后的颜色——而且只有一次读数如此：
 * 同一局里紧接着的几次读数（谱面时刻 1700 / 1900 / 2300 / 2800）都是 (0,153,153)，故事板钩子在读偏的那一刻与读对的时候逐项相同（图层、在场精灵、
 * dim、tint 都一样）。实测远端 3c3644fa 上 36b 的像素段 40 次里读偏 3 次，并入 3446bcaf 后诊断 spec 的 120 次晚读里读偏 1 次（谱面时刻 2320，不在任何精灵的生命期边界上）。
 * 原因没查明，也不在 75 号票（dim 读数踩不中平台）的范围里；这里只让「持续读偏」仍然红（连读 `maxReads` 次都不对就照常断言失败），
 * 单帧的偏差不再让整条用例红，同时把偏差留在 annotation 里，由旁支的分诊去查。
 *
 * 47d 之后 `probeRgb` 自己会把截图与 GL 读回对一遍、不一致就重拍；这里的按期望值重读仍然留着：它覆盖的是「读回也读成了偏色」的情形
 * （47d 取证里读回都正常，但 75 的偏色读数没有读回对照，不能断定它同属截图通路）。
 */
export async function probeRgbSettled(
  page: Page,
  cssX: number,
  cssY: number,
  size: number,
  want: readonly [number, number, number],
  tol: number,
  maxReads = 3,
): Promise<{ rgb: [number, number, number]; reads: number; deviations: Array<[number, number, number]> }> {
  const deviations: Array<[number, number, number]> = []
  let rgb = await probeRgb(page, cssX, cssY, size)
  let reads = 1
  while (reads < maxReads && !rgb.every((v, i) => Math.abs(v - want[i]!) <= tol)) {
    deviations.push(rgb)
    await waitForNextRenderFrame(page)
    rgb = await probeRgb(page, cssX, cssY, size)
    reads++
  }
  return { rgb, reads, deviations }
}

/** 取一块区域的整张截图并解码（模糊剖面等要读一整行时用）；同 `probeRgb`，截图经 GL 读回印证（区域均值），不一致就重拍。 */
export async function shotRegion(page: Page, box: Box) {
  const clip = { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
  return readVerified(page, clip, `区域 (${clip.x},${clip.y} ${clip.width}×${clip.height})`)
}

export function expectNear(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：期望 ${expected.toFixed(1)} ± ${tol}，实测 ${actual.toFixed(1)}`).toBeLessThanOrEqual(tol)
}

// ---------------------------------------------------------------------------
// 加载期：把主音轨的解码拖慢（只改页面里的 `decodeAudioData`，不碰产品代码）
// ---------------------------------------------------------------------------

/** 在 `goto` 之前调用。`window.__ow36cDecodeDelayMs` > 0 时，大于 100 KB 的 `decodeAudioData`（= 主音轨，约 700 KB；
 *  皮肤打击音都在几十 KB 以内）延迟这么久才开始解码，`data-play-state` 因此停在 `'loading'`。默认 0 = 不拖。 */
export async function installSlowTrackDecode(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __ow36cDecodeDelayMs?: number; __ow36cDelayedDecodes?: number }
    const proto = BaseAudioContext.prototype
    const original = proto.decodeAudioData
    proto.decodeAudioData = function (this: BaseAudioContext, data: ArrayBuffer, ...rest: unknown[]) {
      const delay = w.__ow36cDecodeDelayMs ?? 0
      if (delay > 0 && data.byteLength > 100000) {
        w.__ow36cDelayedDecodes = (w.__ow36cDelayedDecodes ?? 0) + 1
        return new Promise<AudioBuffer>((resolve, reject) => {
          setTimeout(() => {
            ;(original as (...a: unknown[]) => Promise<AudioBuffer>).call(this, data, ...rest).then(resolve, reject)
          }, delay)
        })
      }
      return (original as (...a: unknown[]) => Promise<AudioBuffer>).call(this, data, ...rest)
    } as typeof proto.decodeAudioData
  })
}

export async function setSlowDecodeMs(page: Page, ms: number): Promise<void> {
  await page.evaluate((v) => {
    ;(window as unknown as { __ow36cDecodeDelayMs?: number }).__ow36cDecodeDelayMs = v
  }, ms)
}

/** 导入并点「开始」，但**不**等 `playing`：停在加载期，由调用方自己等。 */
export async function startFixtureNoWait(page: Page, osz: Buffer, name: string): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
}

/** Esc 暂停 → 点「退出」，回到选歌页。 */
export async function quitViaPauseMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })
}

// ---------------------------------------------------------------------------
// 模糊的离线参照（官方管线的 1D 仿真，核用产品代码的 `planBlur`；对照 `blur-reference.tmp.mjs` 的 2D 版）
// ---------------------------------------------------------------------------

function clampIndex(i: number, n: number): number {
  return i < 0 ? 0 : i >= n ? n - 1 : i
}

function sampleLinear(sig: Float64Array, f: number): number {
  const i0 = Math.floor(f)
  const t = f - i0
  const a = sig[clampIndex(i0, sig.length)]
  const b = sig[clampIndex(i0 + 1, sig.length)]
  return a * (1 - t) + b * t
}

function resample1D(sig: Float64Array, n: number): Float64Array {
  const out = new Float64Array(n)
  for (let x = 0; x < n; x++) out[x] = sampleLinear(sig, ((x + 0.5) / n) * sig.length - 0.5)
  return out
}

/** 一行信号（屏幕物理像素）经官方背景模糊（σ 以屏幕物理像素计）后的结果：缩到 `scale` 倍 → 横向官方核 → 放大回来。
 *  纵向那一趟对「每列都相同」的竖直阶跃是恒等变换，所以 1D 就够。 */
export function officialBlurRow(signal: Float64Array, sigmaScreen: number): Float64Array {
  const plan = planBlur(sigmaScreen)
  if (!plan) return signal
  const fbN = Math.max(1, Math.round(signal.length * plan.scale))
  const fb = resample1D(signal, fbN)
  const blurred = new Float64Array(fbN)
  for (let x = 0; x < fbN; x++) {
    let sum = sampleLinear(fb, x) * plan.centreWeight
    for (let k = 0; k < plan.offsets.length; k++) {
      const o = plan.offsets[k]
      sum += (sampleLinear(fb, x + o) + sampleLinear(fb, x - o)) * plan.weights[k]
    }
    blurred[x] = sum
  }
  return resample1D(blurred, signal.length)
}

/** 理想高斯（CSS `blur(σpx)` 的模型）作用在一行信号上，σ 以像素计，边缘向边缘复制。 */
export function gaussianRow(signal: Float64Array, sigma: number): Float64Array {
  if (sigma <= 0) return signal
  const R = Math.ceil(5 * sigma)
  const kernel: number[] = []
  let total = 0
  for (let i = -R; i <= R; i++) {
    const v = Math.exp((-0.5 * i * i) / (sigma * sigma))
    kernel.push(v)
    total += v
  }
  const out = new Float64Array(signal.length)
  for (let x = 0; x < signal.length; x++) {
    let sum = 0
    for (let i = -R; i <= R; i++) sum += signal[clampIndex(x + i, signal.length)] * kernel[i + R]
    out[x] = sum / total
  }
  return out
}

export function rmsAndMax(a: ArrayLike<number>, b: ArrayLike<number>): { rms: number; max: number } {
  let s = 0
  let m = 0
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i])
    s += d * d
    if (d > m) m = d
  }
  return { rms: Math.sqrt(s / a.length), max: m }
}

/** 阶跃响应 → 线扩散函数的标准差（像素）：对 `profile` 逐点差分后按 0..255 归一。 */
export function effectiveSigma(profile: ArrayLike<number>): number {
  const n = profile.length
  const lsf: number[] = []
  let total = 0
  for (let i = 1; i < n; i++) {
    const d = Math.max(0, profile[i] - profile[i - 1])
    lsf.push(d)
    total += d
  }
  if (total <= 0) return 0
  let mean = 0
  for (let i = 0; i < lsf.length; i++) mean += (i + 0.5) * lsf[i]
  mean /= total
  let variance = 0
  for (let i = 0; i < lsf.length; i++) variance += (i + 0.5 - mean) ** 2 * lsf[i]
  return Math.sqrt(variance / total)
}
