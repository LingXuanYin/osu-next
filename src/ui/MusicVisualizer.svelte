<script lang="ts">
  // 复合音乐可视化 —— 选歌页"节奏密度"展示的继任者（原实现见 SongSelect.svelte 的
  // densityPathFor：一条扁平 SVG 面积图）。
  //
  // 这是第二版构图（"能量脊线" / Energy Ridge）。第一版把频谱与密度分别画在地平线上下两个区域，
  // 复盘下来读起来还是"两张图拼在一起"——分区只解决了"不遮挡"，没解决"融合"。这一版换成真正的
  // 单一几何：只有一条曲线，
  //
  //   y(x) = baseline − density(x)·amp − spectrum(x)·jitterAmp·wobble(x, t)
  //
  //   · 密度决定这条线的宏观轮廓（山脊的走势——哪里堆得高、哪里塌得平，随时间轴/歌曲进度慢慢变化）。
  //   · 实时频谱不再是另一层，而是**贴在这同一条轮廓表面上的高频纹理/抖动**——密度给出"地形"，
  //     频谱给这块地形通电，让它的表面随音乐发光、起伏、崩裂出粒子。x 轴被有意"一稿两用"：对密度
  //     它是歌曲时间进度，对频谱它是频率桶位置——这不是数据可视化仪表盘，是一件随音乐活的雕塑，
  //     两个语义共用同一根轴正是让它们"长成同一个东西"的关键决定，而不是各自一根轴再想办法对齐。
  //   · 用同一条曲线在最近几次频谱采样上的历史（`history` 环形缓冲，语义与第一版相同，只是现在拿
  //     来重算同一条曲线而不是画独立的"排"）叠加若干条渐隐的"回声"，制造涟漪般的时间纵深，而不是
  //     再起一层新的可视化元素。
  //   · baseline 之下是这条主脊线的水面倒影（压缩高度、向下淡出），呼应全站"发光/辉光"的高级感，
  //     也让"这是一整块正在发光的东西"这件事更立体。
  //   · 音量较猛的频段会在该处的脊线上崩出几粒发光的粒子，往上飘散——密度/频谱共同驱动的"活物"感，
  //     而不是纯几何图形。
  //   · progress 光标是一颗沿着这同一条脊线滑行的彗星（不是另起一条穿层的光束——因为已经只有一层
  //     可穿了），自然地把"现在放到哪儿"钉在这条唯一的曲线上。
  //
  // 配色也从"两条数据各一个色相"改成"一套材质、一层高光"：脊线本体沿 x 轴（也就是频率桶方向）从
  // --accent 过渡到 --cyan，是这块"地形"自己的材质色；--violet 只用在粒子/彗星这些"实时能量事件"
  // 上，作统一的高光色——不是又一条数据线，是这块地形被点亮时冒出的火花，全图只有一套色彩语法。
  //
  // 只用 Canvas2D，不开第二个 WebGL 上下文（PixiJS 的游玩渲染已经占了一个，浏览器对同时存活的
  // WebGL 上下文数有硬上限，与 docs/AUDIO.md 里"AudioContext 数量有硬上限"是同一类约束）。
  //
  // 无 analyser（没有实时音频）时优雅退化：频谱纹理平滑衰减到 0（见 updateSpectrum 的 else 分支，
  // 不是硬切), 最终只剩密度轮廓本身 + 一点呼吸动画——不报错、不留黑屏，仍然是"一整条完整的脊线"，
  // 不是"半张图不见了"。
  import { onMount } from 'svelte'

  // --- 常量 ------------------------------------------------------------------------------------
  const BAR_COUNT = 34 // 频谱纹理沿 x 轴的分桶数
  const ECHO_COUNT = 4 // 主脊线之外叠几层渐隐的历史回声
  const HIST_LEN = ECHO_COUNT
  const ROW_CAPTURE_MS = 70 // 每隔多久把当前频谱推进一格回声历史——回声节奏与显示器刷新率解耦
  const RIDGE_POINTS = 140 // 脊线重采样后的点数，决定曲线平滑度
  const MAX_PARTICLES = 36 // 粒子池上限，超过就不再生成新的，防止长时间高能量下无界增长

  type RGB = readonly [number, number, number]
  /** 设计系统取色的兜底值——与 app.css 对应 token 的十六进制值手抄一份。仅在 getComputedStyle
   *  失败（理论上不会，防御性兜底）或首帧（onMount 尚未跑到取色那一步）时使用；正常情况下会被
   *  onMount 里读到的真实 computed style 覆盖，token 改了这里不用跟着改。 */
  const DEFAULT_PALETTE = {
    accent: [61, 157, 255] as RGB, // --accent
    accentBright: [111, 192, 255] as RGB, // --accent-bright
    cyan: [34, 211, 238] as RGB, // --cyan
    violet: [157, 123, 255] as RGB, // --violet
    bgDeep: [7, 10, 18] as RGB, // --bg-deep
  }

  interface Props {
    /** 当前正在播放的音频源的 Web Audio 分析节点。为 null/undefined 表示没有可分析的实时音频
     *  （比如点唱机已暂停）——脊线表面的频谱纹理会平滑衰减到 0，只剩密度轮廓本身，不报错、不留
     *  黑屏。 */
    analyser?: AnalyserNode | null
    /** 节奏密度采样：随时间等距分桶的相对密度值（例如 SongSelect 原本按 60 个时间桶数出的物件
     *  计数）。只看相对大小，组件内部会做 min/max 归一化——调用方不需要预先归一化到 0..1，也不需要
     *  固定长度，任意长度都会被重采样成一条平滑曲线。省略/传空数组时轮廓退化成一条接近拉平的
     *  基线，依然能画，不报错。 */
    density?: number[]
    /** 当前播放进度，0..1，用于在脊线上标出一颗"现在放到哪儿了"的彗星光标。省略、或不在 [0,1]
     *  内时不画这颗光标。 */
    progress?: number
    /** 显式 CSS 像素宽/高。都不传时组件铺满父元素（父元素需要自己有确定尺寸），并通过
     *  ResizeObserver 跟随父容器尺寸变化——两种用法背后走的是同一套尺寸管线（见下方 onMount）。 */
    width?: number
    height?: number
    /** 是否运行 rAF 循环，默认 true。传 false 会让整条渲染循环立即停转（不只是画面定住），供父组件
     *  把这块可视化临时藏进不可见区域时省电用。 */
    active?: boolean
  }
  let { analyser = null, density = [], progress = -1, width, height, active = true }: Props = $props()

  // --- 场景几何：只有一条曲线共用的坐标系 ---------------------------------------------------------
  interface Scene {
    w: number
    h: number
    marginX: number // 左右各留一点边距，脊线不顶到画布边缘，避免生硬裁切
    baseline: number // 脊线的"水位线"：往上是山脊本体，往下是它的倒影
    amp: number // 密度轮廓能把脊线抬多高
    jitterAmp: number // 频谱纹理能在轮廓表面叠加多大的抖动
  }
  function buildScene(w: number, h: number): Scene {
    return {
      w,
      h,
      marginX: w * 0.03,
      baseline: h * 0.58,
      amp: h * 0.32,
      jitterAmp: h * 0.11,
    }
  }

  /** 曲线上第 i/n 个采样点（0..n-1）的 y 坐标。density 决定宏观轮廓，spectrum（某个频段此刻多响）
   *  叠加一层带相位错动的抖动纹理——`phaseShift` 让不同回声层的抖动相位略有错开，读起来像水面
   *  各处涟漪自然不同步，而不是整条线齐刷刷地同步闪烁；`sink` 让回声层整体下沉几像素，叠出"越晚
   *  越往水里沉"的层次。 */
  function ridgeYAt(
    scene: Scene,
    densityPts: Float32Array,
    bars: Float32Array,
    i: number,
    n: number,
    t: number,
    jitterScale: number,
    phaseShift: number,
    sink: number,
  ): number {
    const frac = i / (n - 1)
    const d = densityPts[i]
    const bucket = Math.min(BAR_COUNT - 1, Math.floor(frac * BAR_COUNT))
    const spec = bars[bucket]
    const wobble = 0.6 + 0.4 * Math.sin(t / 130 + i * 0.35 + phaseShift)
    const jitter = spec * wobble * jitterScale
    return scene.baseline - d * scene.amp - jitter * scene.jitterAmp + sink
  }

  interface RidgePoints {
    xs: Float32Array
    ys: Float32Array
  }
  function buildRidge(
    scene: Scene,
    densityPts: Float32Array,
    bars: Float32Array,
    n: number,
    t: number,
    jitterScale: number,
    phaseShift: number,
    sink: number,
  ): RidgePoints {
    const xs = new Float32Array(n)
    const ys = new Float32Array(n)
    const usable = scene.w - scene.marginX * 2
    for (let i = 0; i < n; i++) {
      const frac = i / (n - 1)
      xs[i] = scene.marginX + frac * usable
      ys[i] = ridgeYAt(scene, densityPts, bars, i, n, t, jitterScale, phaseShift, sink)
    }
    return { xs, ys }
  }

  // --- 纯函数：数值与配色 ------------------------------------------------------------------------
  function approach(current: number, target: number, attack: number, release: number): number {
    const k = target > current ? attack : release
    return current + (target - current) * k
  }
  function rgb(c: RGB): string {
    return `rgb(${c[0]},${c[1]},${c[2]})`
  }
  function rgba(c: RGB, a: number): string {
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`
  }
  function hexToRgb(hex: string): RGB | null {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
    if (!m) return null
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }

  /** 把 analyser 频率轴上的 bin 索引压成 BAR_COUNT 个"感知对数"分桶：低频只占几个 bin 却承载大部分
   *  节奏能量（鼓点/低音），要用少而稳的桶；高频有大量 bin 但大多安静，压缩成几个桶就够。用幂函数
   *  近似对数曲线（比真的 Math.log 便宜，视觉上分辨不出差异）。只在 bin 数变化（换 analyser/首次
   *  接入）时重算一次，不进 rAF 热路径。 */
  function bucketBoundaries(binCount: number, bars: number): Uint16Array {
    const bounds = new Uint16Array(bars + 1)
    for (let i = 0; i <= bars; i++) {
      const t = i / bars
      bounds[i] = Math.min(binCount - 1, Math.round(Math.pow(t, 2.1) * (binCount - 1)))
    }
    return bounds
  }

  /** 任意长度、任意量纲的相对密度序列 -> 定长（RIDGE_POINTS）、归一化到 0..1 的平滑曲线。调用方
   *  （SongSelect 之类）不需要预先做这两件事，这里统一兜底。 */
  function resampleDensity(raw: number[] | undefined): Float32Array {
    const out = new Float32Array(RIDGE_POINTS)
    if (!raw || raw.length === 0) return out
    let max = 0
    for (const v of raw) if (v > max) max = v
    if (max <= 0) return out
    if (raw.length === 1) {
      out.fill(Math.min(1, raw[0] / max))
      return out
    }
    for (let i = 0; i < RIDGE_POINTS; i++) {
      const t = (i / (RIDGE_POINTS - 1)) * (raw.length - 1)
      const lo = Math.floor(t)
      const hi = Math.min(raw.length - 1, lo + 1)
      const frac = t - lo
      out[i] = (raw[lo] * (1 - frac) + raw[hi] * frac) / max
    }
    return out
  }

  // --- 组件状态 ----------------------------------------------------------------------------------
  let rootEl = $state<HTMLDivElement | undefined>(undefined)
  let canvasEl = $state<HTMLCanvasElement | undefined>(undefined)
  let cssW = $state(0)
  let cssH = $state(0)
  let palette = { ...DEFAULT_PALETTE }
  let reducedMotion = false

  // 密度曲线只在 `density` prop 真的变了（引用变化）时才重采样一次，rAF 循环里只读这个缓存结果，
  // 不会每帧都重算一遍插值。
  const densityCurve = $derived.by(() => resampleDensity(density))

  // --- rAF 热路径用到的可变缓冲区（组件实例作用域，不放进 $state：纯内部实现细节，从不驱动任何
  // 模板渲染，塞进响应式系统只会换来白白的依赖追踪开销）---
  // 显式钉住 <ArrayBuffer>（而不是让它推成更宽的 <ArrayBufferLike>）：AnalyserNode.
  // getByteFrequencyData 的类型签名只接受 Uint8Array<ArrayBuffer>，裸写 `Uint8Array` 在当前 TS/
  // lib.dom 版本下默认生成的是更宽的 <ArrayBufferLike>（包含 SharedArrayBuffer），传进去会报
  // 型变不兼容——这不是逻辑 bug，纯粹是给类型标注钉一下具体的泛型实参。
  let freqScratch: Uint8Array<ArrayBuffer> | null = null
  let bucketBounds: Uint16Array | null = null
  let lastAnalyser: AnalyserNode | null = null
  const targetBars = new Float32Array(BAR_COUNT)
  const liveBars = new Float32Array(BAR_COUNT)
  const history: Float32Array[] = Array.from({ length: HIST_LEN }, () => new Float32Array(BAR_COUNT))
  let historyHead = 0
  let historyAcc = 0

  function historyAt(agoSteps: number): Float32Array {
    const idx = ((historyHead - agoSteps) % HIST_LEN + HIST_LEN) % HIST_LEN
    return history[idx]
  }

  function aggregateBars(freq: Uint8Array, bounds: Uint16Array): void {
    for (let i = 0; i < BAR_COUNT; i++) {
      const from = bounds[i]
      const to = Math.max(from + 1, bounds[i + 1])
      let sum = 0
      let n = 0
      for (let b = from; b < to && b < freq.length; b++) {
        sum += freq[b]
        n++
      }
      targetBars[i] = n > 0 ? sum / n / 255 : 0
    }
  }

  /** 无论有没有 analyser 都每帧调用一次：有 analyser 时用真实频谱做 target，没有时 target 直接归
   *  零——liveBars 用同一套 approach() 平滑趋近，因此"预览暂停"不是硬切成静态图，而是频谱纹理用
   *  半秒左右自然衰减到 0，回声历史（history）也在同一循环里继续被推进，跟着一起衰减，不会留下一份
   *  永远不褪色的旧频谱残影。 */
  function updateSpectrum(node: AnalyserNode | null, dtMs: number): void {
    if (node) {
      if (node !== lastAnalyser || !freqScratch || freqScratch.length !== node.frequencyBinCount) {
        lastAnalyser = node
        freqScratch = new Uint8Array(node.frequencyBinCount)
        bucketBounds = bucketBoundaries(node.frequencyBinCount, BAR_COUNT)
      }
      node.getByteFrequencyData(freqScratch)
      aggregateBars(freqScratch, bucketBounds!)
    } else {
      targetBars.fill(0)
    }
    for (let i = 0; i < BAR_COUNT; i++) liveBars[i] = approach(liveBars[i], targetBars[i], 0.55, 0.14)

    // 回声推进与帧率解耦：累计经过的真实时间，攒够 ROW_CAPTURE_MS 才推一格，而不是"每帧推一格"
    // （帧率一高涟漪就滚成一团糊）。用减法而不是清零，避免长期误差累积成明显的速度漂移。
    historyAcc += dtMs
    while (historyAcc >= ROW_CAPTURE_MS) {
      historyAcc -= ROW_CAPTURE_MS
      history[historyHead].set(liveBars)
      historyHead = (historyHead + 1) % HIST_LEN
    }
  }

  // --- 粒子：响度较猛的频段会在脊线上崩出几粒发光的火花，往上飘散后淡出——是这块"地形"被点亮时
  // 冒出的高光事件，用统一的 --violet 高光色，而不是又一条独立的数据线。定长对象池写法（复用数组、
  // splice 掉已死粒子），没有 analyser 时没有粒子生成，池会在几百 ms 内自然清空。 ---
  interface Particle { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number }
  const particles: Particle[] = []
  const spawnCooldown = new Float32Array(BAR_COUNT)

  function updateParticles(main: RidgePoints, bars: Float32Array, n: number, dtMs: number): void {
    for (let b = 0; b < BAR_COUNT; b++) spawnCooldown[b] = Math.max(0, spawnCooldown[b] - dtMs)
    for (let b = 0; b < BAR_COUNT; b++) {
      if (particles.length >= MAX_PARTICLES) break
      if (bars[b] < 0.58 || spawnCooldown[b] > 0) continue
      spawnCooldown[b] = 180 + Math.random() * 160
      const frac = (b + 0.5) / BAR_COUNT
      const idx = Math.min(n - 1, Math.round(frac * (n - 1)))
      particles.push({
        x: main.xs[idx],
        y: main.ys[idx],
        vx: (Math.random() - 0.5) * 24,
        vy: -50 - Math.random() * 50,
        age: 0,
        life: 600 + Math.random() * 400,
        size: 1.3 + Math.random() * 1.7,
      })
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]
      p.age += dtMs
      if (p.age >= p.life) {
        particles.splice(i, 1)
        continue
      }
      const dtSec = dtMs / 1000
      p.x += p.vx * dtSec
      p.y += p.vy * dtSec
      p.vy += 46 * dtSec // 一点点"重力"，让飘散轨迹是弧线而不是直线冲出去
    }
  }

  function drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of particles) {
      const k = 1 - p.age / p.life
      ctx.beginPath()
      ctx.fillStyle = rgba(palette.accentBright, 0.85 * k)
      ctx.shadowBlur = 8
      ctx.shadowColor = rgba(palette.violet, 0.8 * k)
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.shadowBlur = 0
  }

  // --- 绘制 --------------------------------------------------------------------------------------
  function drawGlow(ctx: CanvasRenderingContext2D, scene: Scene, t: number, hasSpectrum: boolean): void {
    const breathe = reducedMotion ? 1 : 0.85 + 0.15 * Math.sin(t / 1400)
    const base = hasSpectrum ? 0.15 : 0.08
    const cx = scene.w * 0.5
    const cy = scene.baseline - scene.amp * 0.5
    const r = Math.max(scene.w, scene.h) * 0.5
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    grad.addColorStop(0, rgba(palette.accent, base * breathe))
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, scene.w, scene.h)
  }

  function drawWaterline(ctx: CanvasRenderingContext2D, scene: Scene): void {
    const grad = ctx.createLinearGradient(0, 0, scene.w, 0)
    grad.addColorStop(0, 'rgba(0,0,0,0)')
    grad.addColorStop(0.5, rgba(palette.accentBright, 0.26))
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.strokeStyle = grad
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, scene.baseline)
    ctx.lineTo(scene.w, scene.baseline)
    ctx.stroke()
  }

  /** 主脊线的水面倒影：同一条曲线镜像到 baseline 以下、压缩一点高度（更像水面反光而不是完整镜像
   *  复制）、向下渐渐淡出——加一点"这是一整块正在发光的实体"的分量感，纯装饰，不承载额外信息。 */
  function drawReflection(ctx: CanvasRenderingContext2D, scene: Scene, main: RidgePoints, n: number): void {
    const area = new Path2D()
    area.moveTo(main.xs[0], scene.baseline)
    for (let i = 0; i < n; i++) {
      const ry = scene.baseline + (scene.baseline - main.ys[i]) * 0.6
      area.lineTo(main.xs[i], ry)
    }
    area.lineTo(main.xs[n - 1], scene.baseline)
    area.closePath()
    const grad = ctx.createLinearGradient(0, scene.baseline, 0, scene.baseline + scene.amp * 0.7)
    grad.addColorStop(0, rgba(palette.accent, 0.22))
    grad.addColorStop(1, rgba(palette.accent, 0))
    ctx.fillStyle = grad
    ctx.fill(area)
  }

  /** 历史回声：同一条曲线在最近几次频谱采样上的样子，越旧越淡、越旧越往水里沉一点、抖动相位也
   *  错开一点——制造涟漪般的时间纵深，而不是又画一层新的可视化元素。密度轮廓（宏观形状）在所有
   *  回声之间保持一致，只有"频谱纹理"这一项在跟着历史变。 */
  function drawEchoes(ctx: CanvasRenderingContext2D, scene: Scene, densityPts: Float32Array, n: number, t: number): void {
    for (let k = ECHO_COUNT; k >= 1; k--) {
      const bars = historyAt(k)
      const fade = 1 - k / (ECHO_COUNT + 1)
      const echo = buildRidge(scene, densityPts, bars, n, t, fade, -k * 0.6, k * 2.5)
      ctx.beginPath()
      ctx.moveTo(echo.xs[0], echo.ys[0])
      for (let i = 1; i < n; i++) ctx.lineTo(echo.xs[i], echo.ys[i])
      ctx.strokeStyle = rgba(palette.cyan, 0.11 * fade)
      ctx.lineWidth = 1.4
      ctx.stroke()
    }
  }

  /** 主脊线本体：面积 + 描边辉光。描边沿 x 轴（等价于频段：低频在左、高频在右）从 --accent 过渡到
   *  --cyan——这是"地形"自己的材质色，不是另一条数据线；--violet 留给粒子/彗星这些能量事件专用，
   *  两套颜色分工明确，不会互相抢戏。 */
  function drawMainRidge(ctx: CanvasRenderingContext2D, scene: Scene, main: RidgePoints, n: number): void {
    const area = new Path2D()
    area.moveTo(main.xs[0], scene.baseline)
    for (let i = 0; i < n; i++) area.lineTo(main.xs[i], main.ys[i])
    area.lineTo(main.xs[n - 1], scene.baseline)
    area.closePath()
    const fillGrad = ctx.createLinearGradient(main.xs[0], 0, main.xs[n - 1], 0)
    fillGrad.addColorStop(0, rgba(palette.accent, 0.5))
    fillGrad.addColorStop(1, rgba(palette.cyan, 0.5))
    ctx.fillStyle = fillGrad
    ctx.fill(area)

    ctx.beginPath()
    ctx.moveTo(main.xs[0], main.ys[0])
    for (let i = 1; i < n; i++) ctx.lineTo(main.xs[i], main.ys[i])
    const strokeGrad = ctx.createLinearGradient(main.xs[0], 0, main.xs[n - 1], 0)
    strokeGrad.addColorStop(0, rgb(palette.accentBright))
    strokeGrad.addColorStop(1, rgb(palette.cyan))
    ctx.strokeStyle = strokeGrad
    ctx.lineWidth = 2.2
    ctx.shadowBlur = 16
    ctx.shadowColor = rgba(palette.accentBright, 0.7)
    ctx.stroke()
    ctx.shadowBlur = 0
  }

  /** progress 光标：不是穿两层的光束（已经只剩一层可穿了），而是一颗沿着主脊线本身滑行的彗星，
   *  带一段沿曲线回溯的短拖尾——始终紧贴脊线表面，天然读成"这条正在发光的线上，此刻走到这里了"。 */
  function drawComet(ctx: CanvasRenderingContext2D, main: RidgePoints, n: number, p: number, t: number): void {
    const idx = Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))
    const x = main.xs[idx]
    const y = main.ys[idx]

    const trailStart = Math.max(0, idx - 10)
    if (trailStart < idx) {
      ctx.beginPath()
      ctx.moveTo(main.xs[trailStart], main.ys[trailStart])
      for (let i = trailStart + 1; i <= idx; i++) ctx.lineTo(main.xs[i], main.ys[i])
      const trailGrad = ctx.createLinearGradient(main.xs[trailStart], 0, x, 0)
      trailGrad.addColorStop(0, rgba(palette.violet, 0))
      trailGrad.addColorStop(1, rgba(palette.accentBright, 0.85))
      ctx.strokeStyle = trailGrad
      ctx.lineWidth = 3
      ctx.shadowBlur = 10
      ctx.shadowColor = rgba(palette.violet, 0.7)
      ctx.stroke()
      ctx.shadowBlur = 0
    }

    const pulse = reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(t / 220)
    ctx.beginPath()
    ctx.fillStyle = rgb(palette.accentBright)
    ctx.shadowBlur = 16
    ctx.shadowColor = rgba(palette.violet, 0.85)
    ctx.arc(x, y, 3.6 + pulse * 1.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
  }

  function frame(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, dtMs: number): void {
    if (w <= 0 || h <= 0) return
    const dp = densityCurve
    const n = dp.length
    if (n < 2) return

    const node = analyser
    const hasSpectrum = !!node
    updateSpectrum(node, dtMs)

    // 无音频时脊线本身也带一点极轻的呼吸，避免"卡死"——有音频时这项恒为 1，完全交给真实频谱驱动。
    const idleBreath = hasSpectrum || reducedMotion ? 1 : 0.94 + 0.06 * Math.sin(t / 2200)
    const baseScene = buildScene(w, h)
    const scene: Scene = { ...baseScene, amp: baseScene.amp * idleBreath }

    const main = buildRidge(scene, dp, liveBars, n, t, 1, 0, 0)

    // 半透明"拖尾"叠色而不是硬清空：给运动留一点残影/发光余韵，前提是画布本身已经不透明（见下方
    // 尺寸变化时的一次性 fillRect 兜底）。
    ctx.fillStyle = rgba(palette.bgDeep, hasSpectrum ? 0.3 : 0.16)
    ctx.fillRect(0, 0, w, h)

    drawGlow(ctx, scene, t, hasSpectrum)
    drawReflection(ctx, scene, main, n)
    if (hasSpectrum) drawEchoes(ctx, scene, dp, n, t)
    drawWaterline(ctx, scene)
    drawMainRidge(ctx, scene, main, n)
    if (hasSpectrum) {
      updateParticles(main, liveBars, n, dtMs)
      drawParticles(ctx)
    }
    const p = progress
    if (p >= 0 && p <= 1) drawComet(ctx, main, n, p, t)
  }

  // --- 生命周期 ----------------------------------------------------------------------------------
  onMount(() => {
    if (rootEl) {
      const cs = getComputedStyle(rootEl)
      const read = (name: string, fallback: RGB): RGB => hexToRgb(cs.getPropertyValue(name)) ?? fallback
      palette = {
        accent: read('--accent', DEFAULT_PALETTE.accent),
        accentBright: read('--accent-bright', DEFAULT_PALETTE.accentBright),
        cyan: read('--cyan', DEFAULT_PALETTE.cyan),
        violet: read('--violet', DEFAULT_PALETTE.violet),
        bgDeep: read('--bg-deep', DEFAULT_PALETTE.bgDeep),
      }
    }
    reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  })

  // 尺寸跟随父容器（或显式 width/height prop——它们只影响根 div 的 CSS 尺寸，实际读数始终来自
  // ResizeObserver，两种用法走同一条管线，见模板里的 style:width/height）。
  onMount(() => {
    if (!rootEl) return
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (!box) return
      cssW = Math.max(1, Math.round(box.width))
      cssH = Math.max(1, Math.round(box.height))
    })
    ro.observe(rootEl)
    return () => ro.disconnect()
  })

  // 画布后备存储尺寸：CSS 尺寸变化时才重新分配，顺带用不透明底色铺一次画布——避免尺寸刚变化那一帧
  // 因为画布被重置为透明而露出父元素背景（frame() 里的半透明拖尾叠色是假设画布本来就不透明的）。
  $effect(() => {
    const canvas = canvasEl
    const w = cssW
    const h = cssH
    if (!canvas || w <= 0 || h <= 0) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = rgb(palette.bgDeep)
    ctx.fillRect(0, 0, w, h)
  })

  // rAF 循环：只在 active 为真且画布已就绪时跑，两者任一变为假就立刻停转——见 Props 里 active
  // 的文档注释。循环体内读 analyser/density/progress/cssW/cssH 全部是"读当下的最新值"，不是
  // effect 的响应式依赖，所以这些 prop 变化不会重启循环，只会让下一帧自然用上新值。
  $effect(() => {
    if (!active) return
    const canvas = canvasEl
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let last = 0
    const step = (t: number): void => {
      const dt = last === 0 ? 16.7 : Math.min(64, t - last)
      last = t
      frame(ctx, cssW, cssH, t, dt)
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  })
</script>

<div
  class="visualizer"
  bind:this={rootEl}
  style:width={width != null ? `${width}px` : undefined}
  style:height={height != null ? `${height}px` : undefined}
  aria-hidden="true"
>
  <canvas bind:this={canvasEl}></canvas>
</div>

<style>
  /* 铺满父元素（除非父组件传了显式 width/height，见 style:width/height）——父组件负责决定这块
     画面在版面里占多大，本组件只负责把画面内容画对。 */
  .visualizer {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: var(--r3);
    background: var(--bg-deep);
  }
  .visualizer canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
