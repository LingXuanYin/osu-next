// 342：判定误差条的线改成每侧一张画布，每帧在 JS 里画完（官方 `BarHitErrorMeter.cs:52,60` 的 `DrawablePool<JudgementLine>(50)`，`:437-484` 的加法混合、时长与曲线）。
// 四条守的行为：
//   A. 游玩中判定线不产生每条一个的 DOM 元素：`data-testid="hit-error-line"` 的数量为 0，而误差条的模型里有线。改前红。
//   B. 一条线的宽度、透明度与形状：rAF 逐帧读画布上真画出来的像素（DPR 2），与官方曲线（`BarHitErrorMeter.cs:472-483`，见 officialOracle）
//      和官方形状（`Circle`，圆角半径 = min(宽, 高) / 2，见 lineArea）逐点比：中心行墨迹、透明度（α 峰值）、宽度（中心行墨迹 / α 峰值）、
//      整条线墨迹（所有行的 α 总和对官方面积），以及整条线墨迹更接近官方形状而不是横向缩放形状（差分判据，见 SHAPE_MIN_GAP）。
//   C1. 稀疏谱（每 300 ms 一个）在三个时刻的元件级 DPR 2 截图：刚出现、中段、即将消失。稀疏，线才走得完 5.1 s 的寿命。
//   C2. 密集谱（20/s，两列交替）的堆叠时刻：屏上攒满 51 条（完整线的上限）。密集时超过上限的线会被提前快淡掉，所以「即将消失」只在 C1 里取。
//   C1、C2 是普通游玩，按键有意偏离音符 ±40 ms：线落在误差条的上下两侧，不被平均标记盖住（AT 的判定永远在 0 ms，线全压在中线上，截图里看不见）。
// 截图写进 OW_ARTIFACT_DIR，附每条线的读数。谱面都是合成的：A 走 AT（autoplay）入口；B、C 是普通游玩。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { readHitErrorLines } from './helpers/hitErrorLines'
import { startAutoplay } from './helpers/autoplay327'
import { denseFixture, evenTimes } from './helpers/watch27'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, trace: 'off' })

const OUT = process.env.OW_ARTIFACT_DIR ?? join('.tmp', 'c-meter342-art')
/** 透明度（computed opacity / α 峰值）与 scaleX（α ≥ 0.2 的点）的容差。 */
const CURVE_TOL = 0.01
/**
 * 墨迹的容差（α × 设备像素）。采样读的是整行（`getImageData(0, row, canvas.width, 1)`），画布宽是 ceil(设备宽) = 40 个像素（设备宽 39.375 时）。
 * 画布的 α 按 8 位取整，每个像素单侧最多差 1/255，40 个合计最多约 0.157；两端的圆角在那一行合计少约 0.04；合计约 0.2，取 0.2。
 * 实测（s ≈ 1、α > 0.05 的 77 点）：墨迹偏差均值 −0.046，负号 63 点、正号 14 点，最大 −0.12，在界内；α 读回的偏差均值 0，在 ±1/255 之内。
 * 342 B 宽度偏差诊断（2026-11-25）的逐点读回（那一行的 α 字节）：机理与上面的估计不同。行内像素的 α 是同一个取整值，误差同号，合计最多 设备宽 × 0.5/255 ≈ 0.077；
 * 两端像素的抗锯齿缺口随线中心的亚像素相位变（同一次运行里不变），16 次运行里实测在 −0.008 到 0.181 个像素之间，乘 α（≤ 0.6）最多约 0.11；两项合计实测最大约 0.18（不是上界：相位 0.28–0.39、0.70–0.94 两段没采到）。
 * 这个容差仍能分出线形：线形（改前的线性实现）与官方曲线的墨迹偏差是 16.5，远大于 0.2。
 * 宽度断言读的正是「墨迹 / α 峰值」（见 STRONG_ALPHA 下的说明），只取期望 α ≥ 0.2 的点，因为量具的分辨率跟着峰值的级数走：
 * 行内像素都等于峰值，除出来正好是整数个像素，没有误差；误差只来自两端那两个部分覆盖的像素，各自按 8 位取整差最多半级，换成宽度是 0.5 / 峰值字节 个像素。
 * α ≥ 0.2 时峰值至少 51 级，两端合计最多约 0.02 个像素，占满宽（39.4 像素）的 0.05%，比宽度容差 0.01 小一个数量级以上。
 * 末段 α 只剩几级（峰值字节是个位数）时，同样的半级是 0.05–0.25 个像素，再叠上两端抗锯齿的级数取整，读回的宽度只准到约一个像素，所以末段不比宽度。
 * 中心行墨迹之外，整条线所有行之和另有断言（INK2_TOL、SHAPE_MIN_GAP）。
 * 现值（2026-11-25 改，原值 0.2 → 新值 0.25）：这条断言的用途是分出曲线形态，不是精测宽度（宽度、透明度、整条线形状各有自己的断言）。
 *   - 取整项（从机理推）：画布改成按位图与显示盒的实际比例画之后，满宽的那一行是 40 个像素，行内同号取整最多 40 × 0.5/255 ≈ 0.078。
 *   - 端部抗锯齿项（实测，不是上界）：填满位图后中心行墨迹最大读到 0.196，减去取整项约 0.12。
 *   - 合计约 0.2，取 0.25。它与曲线形态的偏差（线性实现读 16.5）仍差 60 倍以上。
 *   - 这是因位图比例修正（满宽的线宽 +0.6 个像素）而调，不是红之后放宽。
 */
const INK_TOL = 0.25
/**
 * 整条线的墨迹（342，2026-11-25 加）：线中心上下各（线粗 / 2 + 1）个设备像素内所有行的 α 总和，对官方形状的面积。
 * 官方形状：`Circle`（`BarHitErrorMeter.cs:454-457`），宽度由 `ResizeWidthTo`（`:480`、`:483`）改 DrawSize，
 * `CircularContainer.cs:17` 每帧设圆角半径 = min(宽, 高) / 2：宽 = s × 满宽、高 = 线粗、圆角半径 = min(宽, 高) / 2 的圆角矩形（见 lineArea）。
 * 读数 = (α 总和 − 读回峰值 α × 官方面积) / H0，H0 = 满宽时的面积 / 设备宽 ≈ 10.56 像素（行等效，和中心行墨迹同单位）。α 本身由 dO 单独比，所以这里按读回峰值归一。
 * 误差界（产品正确时）：
 *   - 取整项（从机理推）：行内像素都等于峰值，不带误差；每个边界像素差最多 1/255（自身的半级，加峰值的半级乘覆盖率）。
 *     边界像素数 ≤ 上下两条部分覆盖的行 2 × (⌈宽⌉ + 1) + 中间各行两端 2 × (⌈线粗⌉ + 1) + 两端圆弧的横向行程 4 × 半径 ≈ 82 + 26 + 22.5 ≈ 131，
 *     所以 ≤ 131 / 255 / 10.56 ≈ 0.049（实测边界像素最多 97 个）。
 *   - 抗锯齿项（实测，推不出机理界）：光栅化后的面积与几何面积之差，s = 1 时最大（满宽、α = 0.6）。
 *     s = 1 时产品改形状前后画的是同一个形状；12 次运行里这一差值只取了 0.89、1.31、2.22–2.55、3.32 像素²几档（随线中心的亚像素相位），
 *     最大 3.32 像素²，换成读数 3.32 × 0.6 / 10.56 ≈ 0.189（实测读数最大 0.196，含取整项）。这是实测最大，不是上界。
 *   - 合计 0.049 + 0.189 ≈ 0.24，取 0.24。先红那次提交暂定的 0.2 用的是改形状之前 5 次的实测（最大 0.146），
 *     之后同一个 s = 1 的形状读到 0.189 和 0.196，所以按同一规则重算。官方形状偏差在淡入头两帧读 0.27–0.36，仍在容差之上。
 */
const INK2_TOL = 0.24
/**
 * 形状的差分判据（342 审查后加）：INK2_TOL 只在淡入头一两帧抓得到横向缩放的形状（那里两者差 0.27–0.36，其余时候差不到 0.24）。
 * 所以另比「更接近哪一个」：每个采样点算整条线墨迹到官方面积的距离 |α 总和 − 峰值 α × 官方面积| / H0 和到横向缩放面积的距离（两端是压扁的半椭圆，
 * 面积 = s·(W·h − (4 − π)·(h/2)²)），只取两种面积之差（乘峰值 α / H0）≥ 0.05 的点（大于取整项的界 0.049，见 INK2_TOL），断言到官方的距离之和更小。
 * 两个距离用的是同一组像素，抗锯齿项与取整项相同，相减时消掉，留下的只有形状本身。淡出段 s 在 0.3–0.9 之间时两种面积差约 3–19 位图像素²，这些点都参与。
 */
const SHAPE_MIN_GAP = 0.05
/** 参与 scaleX 比较的点：参照的透明度至少这么大（量具精度所限，见 INK_TOL）。 */
const STRONG_ALPHA = 0.2
/*
 * 宽度怎么读（342 B 宽度偏差诊断，2026-11-25 改）：读回宽度 = 墨迹 / (读回的 α 峰值 × 设备宽)，即那一行被覆盖的像素数 / 满宽。
 * 原来除的是期望 α（官方曲线的 o）。两者的关系是恒等式 dSRef = s·(o − ref.o)/ref.o + dSPeak·o/ref.o：
 * 前一项是画布 α 的 8 位取整（|o − ref.o| ≤ 0.5/255，读回实测到 0.00196）被 1/ref.o 放大，ref.o 接近 0.2 时可到 s × 0.0098 ≈ 0.0083，与宽度无关；
 * 它和行内两端的抗锯齿缺口（随线中心的亚像素相位，换成宽度在 +0.0002 到 −0.0046 之间，见 dSPeak）同号叠加时就超过 0.01。透明度本身仍由 dO 单独比。
 * 改后的读数只剩端部缺口；注入已知的宽度偏差（scaleX × 0.985）能读回，见本票车道报告「342 B 宽度偏差的诊断」一节。
 */
/** 按键的按住时长（ms）：比相邻两次同一个键的间隔短，不叠住。 */
const HOLD_MS = 15

interface Sample {
  /** 这条线的年龄（ms）：画布上次画的那一帧的 `drawnAtMs` 减去线的 `startMs`。 */
  readonly age: number
  /** 透明度：线中心那一行的 α 峰值。 */
  readonly o: number
  /** 墨迹：线中心那一行的 α 总和（α × 位图像素）。 */
  readonly ink: number
  /** 线满宽时的位图像素宽（列的 CSS 宽 × kx，即画布位图宽）。 */
  readonly wDev: number
  /** 位图像素 / CSS 像素（横、纵：画布位图宽 / CSS 宽、位图高 / CSS 高；位图按 ceil(CSS × dpr) 建）与列的 CSS 宽。 */
  readonly kx: number
  readonly ky: number
  readonly cssW: number
  /** 诊断（342 B 宽度偏差，2026-11-25）：画布的设备像素宽、读的那一行、线中心的设备纵坐标、线在列里的位置（0–1）、那一行每个像素的 α 字节。 */
  readonly cw: number
  readonly row: number
  readonly cyDev: number
  readonly y: number
  readonly a: readonly number[]
  /** 整条线：线中心上下各 (线粗 / 2 + 1) 个设备像素内所有行的 α 总和（α × 设备像素²）、这些行里的 α 峰值、行号范围、每行的 α 字节和。 */
  readonly ink2: number
  readonly peak2: number
  /** 这些行里 0 < α < 峰值 的像素数（边界像素）与 α > 0 的像素数。 */
  readonly nB: number
  readonly nT: number
  readonly top: number
  readonly rowSums: readonly number[]
}

/**
 * 量画面上的一条线（左侧误差条里最早的那条）：先逐帧等它出现，等画布画过它之后逐帧记，直到它从模型里被拿掉（约 5.1 s）。
 * 读的是画布上真画出来的像素：线中心那一行（设备像素），α 总和就是墨迹，α 峰值就是透明度。
 * 年龄取画布上次画的那一帧（钩子的 `drawnAtMs`）减去线的 `startMs`；读像素和读这个时刻在同一段同步代码里，两者指的是同一次绘制。
 */
function sampleLine(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    type Meter = { side: string; drawnAtMs: number; cssWidth: number; cssHeight: number; lines: { id: number; startMs: number; centreYPx: number; y: number }[] }
    const meter = (): Meter | undefined => (window as unknown as { __owHitErrorLines?: () => Meter[] }).__owHitErrorLines?.().find((m) => m.side === 'left')
    type Row = { age: number; o: number; ink: number; wDev: number; kx: number; ky: number; cssW: number; cw: number; row: number; cyDev: number; y: number; a: number[]; ink2: number; peak2: number; nB: number; nT: number; top: number; rowSums: number[] }
    return new Promise<Row[]>((resolve) => {
      const out: Row[] = []
      const started = performance.now()
      let id: number | undefined
      const frame = (): void => {
        const m = meter()
        if (id === undefined) {
          const first = m?.lines[0]
          if (first) id = first.id
          else if (performance.now() - started > 60_000) return resolve(out)
          else return void requestAnimationFrame(frame)
        }
        const line = m?.lines.find((l) => l.id === id)
        const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="hud-hit-error-left-canvas"]')
        const ctx = canvas?.getContext('2d')
        if (!m || !line || !canvas || !ctx) return resolve(out)
        // 线刚出现的那一帧，画布还没画过它（`drawnAtMs` 仍早于 `startMs`）：等到画过再记。
        if (m.drawnAtMs < line.startMs) {
          if (performance.now() - started > 60_000) return resolve(out)
          return void requestAnimationFrame(frame)
        }
        // 位图像素 / CSS 像素：画布按这个比例画（`HitErrorMeter.svelte` 的 draw），读像素也按它换算。
        const kx = canvas.width / m.cssWidth
        const ky = canvas.height / m.cssHeight
        const row = Math.min(canvas.height - 1, Math.max(0, Math.floor(line.centreYPx * ky)))
        const px = ctx.getImageData(0, row, canvas.width, 1).data
        let peak = 0
        let ink = 0
        const bytes: number[] = []
        for (let x = 0; x < canvas.width; x++) {
          bytes.push(px[x * 4 + 3]!)
          const a = px[x * 4 + 3]! / 255
          if (a > peak) peak = a
          ink += a
        }
        // 整条线：线粗 4 单位（`BarHitErrorMeter.cs:31`），列宽 14 单位（`:50`），所以线粗 = 列宽 × 4 / 14；上下各多读一行。
        const cy = line.centreYPx * ky
        const half = ((m.cssWidth * 4) / 14) * ky * 0.5
        const top = Math.max(0, Math.floor(cy - half) - 1)
        const bottom = Math.min(canvas.height, Math.ceil(cy + half) + 1)
        const block = ctx.getImageData(0, top, canvas.width, bottom - top).data
        let peak2 = 0
        for (let k = 3; k < block.length; k += 4) if (block[k]! > peak2) peak2 = block[k]!
        let ink2 = 0
        let nB = 0
        let nT = 0
        const rowSums: number[] = []
        for (let r = 0; r < bottom - top; r++) {
          let sum = 0
          for (let x = 0; x < canvas.width; x++) {
            const b = block[(r * canvas.width + x) * 4 + 3]!
            sum += b
            if (b > 0) nT++
            if (b > 0 && b < peak2) nB++
          }
          rowSums.push(sum)
          ink2 += sum / 255
        }
        // 放大图（只为人眼看两端的形状）：在几个年龄上把这一块像素按 α / 峰值画成灰度、每像素放大 16 倍，叠上官方形状（红线：宽 = s × 满宽、高 = 线粗、圆角半径 = min(宽, 高) / 2）。
        const ageNow = m.drawnAtMs - line.startMs
        const zooms = ((window as unknown as { __c342Zoom?: Record<string, string> }).__c342Zoom ??= {})
        for (const at of [60, 3000, 4800, 4950]) {
          if (zooms[at] !== undefined || ageNow < at || peak2 === 0) continue
          const Z = 16
          const rowsN = bottom - top
          const zc = document.createElement('canvas')
          zc.width = canvas.width * Z
          zc.height = rowsN * Z
          const z = zc.getContext('2d')!
          z.fillStyle = '#000'
          z.fillRect(0, 0, zc.width, zc.height)
          for (let r = 0; r < rowsN; r++)
            for (let x = 0; x < canvas.width; x++) {
              const g = Math.round((255 * block[(r * canvas.width + x) * 4 + 3]!) / peak2)
              z.fillStyle = `rgb(${g},${g},${g})`
              z.fillRect(x * Z, r * Z, Z, Z)
            }
          const q = (ageNow - 100) / 5000
          const sNow = ageNow < 100 ? 1 - (1 - ageNow / 100) ** 5 : 1 - q ** 5
          const wNow = sNow * m.cssWidth * kx
          const rhoCss = Math.min(sNow * m.cssWidth, (m.cssWidth * 4) / 14) / 2
          z.strokeStyle = '#ff3030'
          z.lineWidth = 2
          z.beginPath()
          z.roundRect(((m.cssWidth * kx) / 2 - wNow / 2) * Z, (cy - half - top) * Z, wNow * Z, 2 * half * Z, { x: rhoCss * kx * Z, y: rhoCss * ky * Z })
          z.stroke()
          zooms[at] = `${ageNow.toFixed(1)}|${peak2}|${zc.toDataURL('image/png')}`
        }
        const age = m.drawnAtMs - line.startMs
        out.push({ age, o: peak, ink, wDev: m.cssWidth * kx, kx, ky, cssW: m.cssWidth, cw: canvas.width, row, cyDev: cy, y: line.y, a: bytes, ink2, peak2, nB, nT, top, rowSums })
        if (age > 5300 || out.length > 2000) return resolve(out)
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
  })
}

/**
 * 官方的曲线（`BarHitErrorMeter.cs:472-483`，b11b274），在给定的年龄上（ms，从线出现算起）：
 * - 淡入 100 ms：透明度 `FadeTo(0.6, 100, OutQuint)`（:479），宽度 `ResizeWidthTo(1, 100, OutQuint)`（:480）：0.6·outQuint(t) 与 outQuint(t)；
 * - 淡出 5000 ms：透明度 `FadeOut(5000)`（:482）未给缓动，框架默认 `Easing.None`，即线性：0.6·(1 − p)；宽度 `ResizeWidthTo(0, 5000, InQuint)`（:483）：1 − p⁵；
 * - 寿命 = 100 + 5000 ms（`.Expire()` 在序列之后，:484）。
 * outQuint(t) = 1 − (1 − t)⁵，inQuint(t) = t⁵（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs:81-85`）。
 * 写在测试里、不从 src/ 引，免得 oracle 和实现用同一份代码。
 */
function officialOracle(ages: readonly number[]): { values: { s: number; o: number }[] } {
  const at = (age: number): { s: number; o: number } => {
    if (age <= 0 || age >= 5100) return { s: 0, o: 0 }
    if (age < 100) {
      const q = 1 - (1 - age / 100) ** 5
      return { s: q, o: 0.6 * q }
    }
    const p = (age - 100) / 5000
    return { s: 1 - p ** 5, o: 0.6 * (1 - p) }
  }
  return { values: ages.map(at) }
}

/**
 * 一条线的面积（设备像素²），宽度是满宽的 `s` 倍。线粗 h = 列宽 × 4 / 14（`BarHitErrorMeter.cs:31`、`:50`）。
 * official：官方的线是 `Circle`（`:454-457`），宽度靠 `ResizeWidthTo` 改 DrawSize，圆角半径 = min(宽, 高) / 2
 * （`osu.Framework/Graphics/Containers/CircularContainer.cs:17`），所以两端始终是半圆：面积 = w·h − (4 − π)·ρ²，ρ = min(w, h) / 2。
 * scaled：整条胶囊横向缩放 s 倍（两端是横向压扁的半椭圆）：面积 = s·(W·h − (4 − π)·(h/2)²)。只记录，用来分开几何与抗锯齿。
 */
function lineArea(s: number, x: { cssW: number; kx: number; ky: number }): { h: number; official: number; scaled: number } {
  // 先在 CSS 像素里算，再乘 kx × ky 换成位图像素²（位图横纵比例可能略有不同）。
  const W = x.cssW
  const h = (W * 4) / 14
  const w = s * W
  const rho = Math.min(w, h) / 2
  const k = x.kx * x.ky
  return { h: h * x.ky, official: s <= 0 ? 0 : (w * h - (4 - Math.PI) * rho * rho) * k, scaled: s <= 0 ? 0 : s * (W * h - (4 - Math.PI) * (h / 2) ** 2) * k }
}

/** 合成谱（mania 4K）：`times` 里每个时刻一个音符，`columns` 是对应的列（0 → D 键，1 → F 键）。 */
function mapOf(id: string, times: readonly number[], columns: readonly number[], audioMs: number): { id: string; audioMs: number; text: string; keys: { t: number; col: number }[] } {
  const objects = times.map((t, i) => `${64 + 128 * columns[i]!},192,${Math.round(t)},1,0,0:0:0:0:`).join('\n')
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:synthetic 342
TitleUnicode:synthetic
Artist:synthetic
ArtistUnicode:synthetic
Creator:synthetic
Version:4K
Tags:
BeatmapID:0
BeatmapSetID:342900

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:8
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${objects}
`
  return { id, audioMs, text, keys: times.map((t, i) => ({ t, col: columns[i]! })) }
}

/** 进普通游玩（同 B 的入口），等到游玩在跑。 */
async function startNormalPlay(page: Page, map: { id: string; audioMs: number; text: string }): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${map.id}.osz`, mimeType: 'application/octet-stream', buffer: buildOsz17b(map.text, `${map.id}.osu`, map.audioMs) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 40_000 })
  await waitForGameplayPlaying(page)
}

/** 按谱面时刻发按键（钩子只在帧上更新，帧间按墙钟外推）：每个音符在 `t + offsets[i]` 按下，按住 `HOLD_MS`。 */
async function pressKeysAt(page: Page, presses: readonly { t: number; end: number; code: string }[]): Promise<void> {
  await page.evaluate((list) => {
    const w = window as unknown as { __owGameplayTrackTimeMs?: () => number }
    const ev = (type: string, code: string) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code.slice(3).toLowerCase(), bubbles: true, cancelable: true }))
    let i = 0
    let lastRaw = NaN
    let lastRawAt = 0
    const held: { end: number; code: string }[] = []
    setInterval(() => {
      const raw = w.__owGameplayTrackTimeMs?.()
      if (typeof raw !== 'number') return
      const nowP = performance.now()
      if (raw !== lastRaw) {
        lastRaw = raw
        lastRawAt = nowP
      }
      const T = raw + (nowP - lastRawAt)
      for (let h = held.length - 1; h >= 0; h--)
        if (T >= held[h]!.end) {
          ev('keyup', held[h]!.code)
          held.splice(h, 1)
        }
      while (i < list.length && T >= list[i]!.t - 4) {
        const p = list[i++]!
        ev('keydown', p.code)
        held.push({ end: p.end, code: p.code })
      }
    }, 2)
  }, [...presses])
}

/** 把谱面的每个音符变成一次按键：按在 `t + offsets[i % offsets.length]`，按住 `HOLD_MS`；列 0 → D，列 1 → F。 */
function pressesFor(map: { keys: { t: number; col: number }[] }, offsets: readonly number[]): { t: number; end: number; code: string }[] {
  return map.keys.map((k, i) => {
    const t = k.t + offsets[i % offsets.length]!
    return { t, end: t + HOLD_MS, code: k.col === 0 ? 'KeyD' : 'KeyF' }
  })
}

/** B 的谱：两个物件在第 0 列，2000 ms 的被采样；9000 ms 的让局面撑过采样的 7.3 s（否则结束后画面换成结算，线被清掉）。 */
const SINGLE_NOTE = mapOf('single342', [2000, 9000], [0, 0], 12_000)
/** C1 的谱：每 300 ms 一个，列 0；按键偏离 ±50 ms（见文件头）。 */
const SPARSE_MAP = mapOf('sparse342', evenTimes(1000, 300, 60), new Array(60).fill(0), 20_000)
const SPARSE_OFFSETS = [-50, 35, -25, 50, -35, 25]
/** C2 的谱：20 个/s，两列交替（同一个键的间隔 100 ms）；按键偏离 −40..+40 ms。 */
const DENSE_MAP = mapOf('dense342', evenTimes(1000, 50, 200), Array.from({ length: 200 }, (_, i) => i % 2), 14_000)
const DENSE_OFFSETS = [-40, -20, 0, 20, 40, 20, 0, -20]

/** A 的谱（AT 入口）：同 C 的密度，只为让误差条有线。 */
const DENSE = denseFixture('osu', 342201, evenTimes(1000, 50, 1800))

test('A. 游玩中判定线不产生每条一个的 DOM 元素，线在模型里照常有', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await startAutoplay(page, DENSE)
  await expect.poll(async () => (await readHitErrorLines(page, 'left')).length, { timeout: 30_000 }).toBeGreaterThan(0)
  const counts = await page.evaluate(() => ({
    domLines: document.querySelectorAll('[data-testid="hit-error-line"]').length,
    modelLines: Number(document.querySelector('[data-testid="hud-hit-error-left"]')?.getAttribute('data-line-count') ?? 0),
  }))
  expect(counts.modelLines, '误差条的模型里应有线（否则下一条是空真）').toBeGreaterThan(0)
  expect(counts.domLines, '游玩中判定线不应每条一个 DOM 元素（线画在画布上）').toBe(0)
  expect(errors).toEqual([])
})

test.describe('曲线（DPR 2）', () => {
  test.use({ deviceScaleFactor: 2 })

  test('B. 一条线的宽度与透明度：rAF 逐帧采样，与官方 BarHitErrorMeter.cs:472-483 的曲线一致（淡入 OutQuint、淡出透明度线性、收宽 InQuint）', async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await startNormalPlay(page, SINGLE_NOTE)
    // 先开始逐帧记，再按键：线一出现、画布画过它之后就在记，年龄从 0 起（淡入的 100 ms 也量到）。
    const sampling = sampleLine(page)
    await pressKeysAt(page, pressesFor(SINGLE_NOTE, [0]))
    const samples = await sampling
    const zooms = await page.evaluate(() => (window as unknown as { __c342Zoom?: Record<string, string> }).__c342Zoom ?? {})
    expect(samples.length, `采样点太少（${samples.length}）`).toBeGreaterThan(100)
    expect(samples[0]!.age, `第一个采样应在线刚出现时（${samples[0]!.age} ms）`).toBeLessThan(100)
    expect(samples[samples.length - 1]!.age, `采样应覆盖整条线的寿命（5.1 s），实际到 ${samples[samples.length - 1]!.age} ms`).toBeGreaterThan(5000)
    const oracle = officialOracle(samples.map((s) => s.age))
    const ref = (i: number): { s: number; o: number } => oracle.values[i]!
    const dInk = Math.max(...samples.map((x, i) => Math.abs(x.ink - ref(i).s * ref(i).o * x.wDev)))
    const dO = Math.max(...samples.map((x, i) => Math.abs(x.o - ref(i).o)))
    const strong = samples.map((x, i) => ({ x, i })).filter(({ i }) => ref(i).o >= STRONG_ALPHA)
    // 宽度：墨迹除以读回的 α 峰值（见 STRONG_ALPHA 下的说明）；除以期望 α 的旧读法只记录、不断言。
    const dS = Math.max(...strong.map(({ x, i }) => Math.abs(x.ink / (x.o * x.wDev) - ref(i).s)))
    const dSRefMax = Math.max(...strong.map(({ x, i }) => Math.abs(x.ink / (ref(i).o * x.wDev) - ref(i).s)))
    // 逐点写下两种宽度估计：sRef = 墨迹 / (期望 α × 设备宽)（旧读法）；sPeak = 墨迹 / (读回的 α 峰值 × 设备宽)（断言用的）。
    const points = samples.map((x, i) => {
      const r = ref(i)
      const g = lineArea(r.s, x)
      const sRef = r.o > 0 ? x.ink / (r.o * x.wDev) : null
      const sPeak = x.o > 0 ? x.ink / (x.o * x.wDev) : null
      return {
        age: x.age,
        sRef,
        sPeak,
        sExp: r.s,
        dSRef: sRef === null ? null : sRef - r.s,
        dSPeak: sPeak === null ? null : sPeak - r.s,
        o: x.o,
        oExp: r.o,
        dO: x.o - r.o,
        ink: x.ink,
        inkExp: r.s * r.o * x.wDev,
        dInk: x.ink - r.s * r.o * x.wDev,
        strong: r.o >= STRONG_ALPHA,
        wDev: x.wDev,
        cw: x.cw,
        row: x.row,
        cyDev: x.cyDev,
        y: x.y,
        a: x.a,
        hDev: g.h,
        areaOff: g.official,
        areaProd: g.scaled,
        ink2: x.ink2,
        peak2: x.peak2,
        nB: x.nB,
        nT: x.nT,
        top: x.top,
        rowSums: x.rowSums,
        areaMeas: x.peak2 > 0 ? (x.ink2 * 255) / x.peak2 : 0,
      }
    })
    const h0 = lineArea(1, samples[0]!).official / samples[0]!.wDev
    const dInk2 = samples
      .map((x, i) => ({ age: x.age, v: Math.abs(x.ink2 - (x.peak2 / 255) * lineArea(ref(i).s, x).official) / h0 }))
      .filter((d) => d.age > 0 && d.age < 5100)
      .reduce((a, d) => (d.v > a.v ? d : a), { age: 0, v: 0 })
    // 形状的差分判据（见 SHAPE_MIN_GAP）：两种形状的读数在同一组像素上算，抗锯齿与取整项相同，只差形状本身。
    const shape = samples
      .map((x, i) => {
        const g = lineArea(ref(i).s, x)
        const oq = x.peak2 / 255
        return { age: x.age, gap: (oq * Math.abs(g.official - g.scaled)) / h0, off: Math.abs(x.ink2 - oq * g.official) / h0, sc: Math.abs(x.ink2 - oq * g.scaled) / h0 }
      })
      .filter((d) => d.age > 0 && d.age < 5100 && d.gap >= SHAPE_MIN_GAP)
    const shapeOff = shape.reduce((a, d) => a + d.off, 0)
    const shapeScaled = shape.reduce((a, d) => a + d.sc, 0)
    const earliest = Math.min(...samples.map((x) => x.age))
    mkdirSync(OUT, { recursive: true })
    for (const [at, val] of Object.entries(zooms)) {
      const [ageStr, peakStr, url] = val.split('|')
      writeFileSync(join(OUT, `zoom-age${at}-r${testInfo.repeatEachIndex}-actual${ageStr}-peak${peakStr}.png`), Buffer.from(url!.split(',')[1]!, 'base64'))
    }
    writeFileSync(
      join(OUT, `motion-curve-r${testInfo.repeatEachIndex}.json`),
      JSON.stringify({ tol: CURVE_TOL, inkTol: INK_TOL, strongAlpha: STRONG_ALPHA, maxInkDiff: dInk, maxAlphaDiff: dO, maxScaleDiffStrong: dS, maxScaleDiffStrongByRefAlpha: dSRefMax, maxInk2Official: dInk2.v, maxInk2OfficialAge: dInk2.age, shapeCount: shape.length, shapeSumOfficial: shapeOff, shapeSumScaled: shapeScaled, earliestAge: earliest, strongCount: strong.length, samples, oracle: oracle.values, oracleSource: 'BarHitErrorMeter.cs:472-483 (b11b274)' }),
    )
    writeFileSync(join(OUT, `motion-points-r${testInfo.repeatEachIndex}.json`), JSON.stringify(points))
    expect(dInk, `墨迹（α × scaleX × 设备宽）与官方曲线的最大偏差 ${dInk}（容差 ${INK_TOL}，8 位取整）`).toBeLessThan(INK_TOL)
    expect(dO, `透明度与官方曲线的最大偏差 ${dO}（容差 ${CURVE_TOL}）`).toBeLessThan(CURVE_TOL)
    expect(strong.length, 'α ≥ 0.2 的点应有足够多').toBeGreaterThan(50)
    expect(dS, `宽度（scaleX = 墨迹 / (α 峰值 × 设备宽)，α ≥ ${STRONG_ALPHA} 的点）的最大偏差 ${dS}（容差 ${CURVE_TOL}；旧读法除以期望 α 为 ${dSRefMax}）`).toBeLessThan(CURVE_TOL)
    expect(earliest, `前提：要有年龄 ≤ 40 ms 的采样点（淡入头两帧，横向缩放与官方形状的差在这里最大），实际最早 ${earliest} ms`).toBeLessThanOrEqual(40)
    expect(shape.length, `形状判据的采样点（两种形状差 ≥ ${SHAPE_MIN_GAP}）应有足够多，实际 ${shape.length}`).toBeGreaterThan(20)
    expect(shapeOff, `整条线墨迹到官方形状的距离之和 ${shapeOff.toFixed(3)} 应小于到横向缩放形状的 ${shapeScaled.toFixed(3)}（${shape.length} 点）`).toBeLessThan(shapeScaled)
    expect(dInk2.v, `整条线墨迹对官方形状（圆角半径 = min(宽, 高) / 2）的最大偏差 ${dInk2.v}（年龄 ${dInk2.age} ms，容差 ${INK2_TOL}）`).toBeLessThan(INK2_TOL)
    expect(errors).toEqual([])
  })
})

test.describe('截图（元件级，DPR 2）', () => {
  test.use({ deviceScaleFactor: 2 })

  /** 等到左侧误差条里有一条线的年龄落在 `[lo, hi]`（ms）；截左右两份，附读数（截图前后各读一次）。 */
  async function shootMoment(page: Page, record: Record<string, unknown>[], name: string, lo: number, hi: number, fixtureLabel: string): Promise<void> {
    if (hi > 0) {
      await page.waitForFunction(
        ({ lo, hi }) => {
          const meters = (window as unknown as { __owHitErrorLines?: () => { side: string; lines: { startMs: number }[] }[] }).__owHitErrorLines?.() ?? []
          const now = performance.now()
          return (meters.find((x) => x.side === 'left')?.lines ?? []).some((l) => now - l.startMs >= lo && now - l.startMs <= hi)
        },
        { lo, hi },
        { timeout: 30_000 },
      )
    }
    const readLines = (): Promise<{ ageMs: number; y: number; result: number; quick: boolean }[]> =>
      page.evaluate(() => {
        const now = performance.now()
        const meters = (window as unknown as { __owHitErrorLines?: () => { side: string; lines: { startMs: number; y: number; result: number; quick: boolean }[] }[] }).__owHitErrorLines?.() ?? []
        return (meters.find((m) => m.side === 'left')?.lines ?? []).map((l) => ({ ageMs: +(now - l.startMs).toFixed(1), y: l.y, result: l.result, quick: l.quick }))
      })
    const before = await readLines()
    for (const side of ['left', 'right']) {
      const box = await page.getByTestId(`hud-hit-error-${side}`).boundingBox()
      expect(box, `${side} 误差条的盒子`).not.toBeNull()
      await page.screenshot({ path: join(OUT, `shot-${fixtureLabel}-${name}-${side}.png`), clip: { x: box!.x - 6, y: box!.y - 6, width: box!.width + 12, height: box!.height + 12 } })
    }
    record.push({ fixture: fixtureLabel, moment: name, before, after: await readLines() })
  }

  test('C1. 稀疏谱：刚出现、中段、即将消失', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await startNormalPlay(page, SPARSE_MAP)
    await pressKeysAt(page, pressesFor(SPARSE_MAP, SPARSE_OFFSETS))
    mkdirSync(OUT, { recursive: true })
    const record: Record<string, unknown>[] = []
    await shootMoment(page, record, 'fresh', 60, 120, 'sparse')
    await shootMoment(page, record, 'mid', 2400, 2600, 'sparse')
    await shootMoment(page, record, 'ending', 4800, 4950, 'sparse')
    writeFileSync(join(OUT, 'moments-sparse.json'), JSON.stringify(record, null, 1))
    expect(record.length, '三个时刻都应截到').toBe(3)
    expect(errors).toEqual([])
  })

  test('C2. 密集谱：堆叠时刻（屏上攒满 51 条）', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await startNormalPlay(page, DENSE_MAP)
    await pressKeysAt(page, pressesFor(DENSE_MAP, DENSE_OFFSETS))
    mkdirSync(OUT, { recursive: true })
    await page.waitForFunction(
      () => ((window as unknown as { __owHitErrorLines?: () => { side: string; lines: unknown[] }[] }).__owHitErrorLines?.() ?? []).some((m) => m.side === 'left' && m.lines.length >= 45),
      undefined,
      { timeout: 60_000 },
    )
    const record: Record<string, unknown>[] = []
    await shootMoment(page, record, 'stacked', 0, 0, 'dense')
    writeFileSync(join(OUT, 'moments-dense.json'), JSON.stringify(record, null, 1))
    expect(record.length, '堆叠时刻应截到').toBe(1)
    expect(errors).toEqual([])
  })
})
