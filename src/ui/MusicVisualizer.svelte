<script lang="ts">
  // 复合音乐可视化 —— 选歌页"节奏密度"展示的继任者，也用作选歌→游玩过渡界面的动态背景。
  //
  // 这是第三版构图（"能量绽放" / Radial Bloom）。前两版（上下分区、单条能量脊线）都被实机判定为
  // "展示到一起、但没融合"——症结在于它们本质仍是"一个形状 + 贴在它表面的另一层纹理"，密度和频谱
  // 在视觉上可以被拆开看。这一版从根上换掉这个结构：
  //
  //   一个从画布中心向外绽放的发光体，它的轮廓半径 r(θ) 在每一个角度上都是**密度与频谱之和**：
  //     r(θ) = baseR + density(θ)·densityAmp + spectrum(θ)·specAmp·wobble
  //   · 密度决定这个绽放体的**宏观外形**（谱面密集的段落把某些方向鼓得更胖，稀疏的地方瘪下去）。
  //   · 实时频谱在**同一条轮廓的同一个半径上**继续叠加——它不是另一层，而是让这团外形随音乐一起
  //     胀缩、脉动。因为两者加在同一个 r 上，观者看到的是**一个不可拆分的、正在呼吸的整体轮廓**，
  //     而不是"形状 + 纹理"。这才是真正意义上的融合。
  //   · 频谱按角度做上下镜像映射，使绽放体左右对称，读起来像一个有机体/声波光环，而不是一张图表。
  //   · 时间纵深靠"回声环"：同一条轮廓在最近几次频谱采样上的样子，略微放大、渐隐地套在外面，像
  //     声波一圈圈往外扩散的余韵。
  //   · 中心一团随总能量呼吸的辉光；能量猛的方向会从轮廓边缘朝外崩出发光粒子。
  //   · progress 是一颗沿着这条绽放轮廓公转的彗星（带回溯拖尾），把"现在放到哪儿"钉在唯一的这条
  //     轮廓上。
  //
  // 配色：绽放体本体是一块**纯色**（--accent 半透明色块），不用任何渐变堆立体感——体积感全部交给
  // 「描边 + 内嵌细边高光 + shadow 发光(glow)」这三样扁平手法（与 osu!lazer Argon 的界面语言一致）；
  // --violet 只留给粒子/彗星这些"实时能量事件"作高光——全图一套色彩语法。
  //
  // 只用 Canvas2D，不开第二个 WebGL 上下文（PixiJS 游玩渲染已占一个，浏览器对同时存活的 WebGL
  // 上下文有硬上限）。无 analyser（没有实时音频）时优雅退化：频谱项平滑衰减到 0，只剩密度外形本身 +
  // 一点呼吸动画，不报错、不留黑屏、仍是"一整团完整的绽放体"。
  import { onMount } from 'svelte'

  // --- 常量 ------------------------------------------------------------------------------------
  const TAU = Math.PI * 2
  const BAR_COUNT = 34 // 频谱分桶数
  const ECHO_COUNT = 4 // 主轮廓之外套几层渐隐的历史回声环
  const HIST_LEN = ECHO_COUNT
  const ROW_CAPTURE_MS = 70 // 每隔多久把当前频谱推进一格回声历史——与显示器刷新率解耦
  const BLOOM_POINTS = 180 // 绽放轮廓的采样点数，决定曲线平滑度
  const MAX_PARTICLES = 40 // 粒子池上限，防止长时间高能量下无界增长

  type RGB = readonly [number, number, number]
  const DEFAULT_PALETTE = {
    accent: [61, 157, 255] as RGB,
    accentBright: [111, 192, 255] as RGB,
    cyan: [34, 211, 238] as RGB,
    violet: [157, 123, 255] as RGB,
    bgDeep: [7, 10, 18] as RGB,
  }

  interface Props {
    /** 当前正在播放的音频源的 Web Audio 分析节点。null/undefined = 没有可分析的实时音频（例如点唱机
     *  暂停）——频谱项平滑衰减到 0，只剩密度外形，不报错、不留黑屏。 */
    analyser?: AnalyserNode | null
    /** 节奏密度采样：随时间等距分桶的相对密度值。只看相对大小，内部做 min/max 归一化 + 任意长度
     *  重采样，调用方不需要预处理。省略/空数组时外形退化成接近正圆，仍能画。 */
    density?: number[]
    /** 当前播放进度 0..1，用于沿轮廓画一颗公转彗星。省略或不在 [0,1] 内则不画。 */
    progress?: number
    /** 显式 CSS 像素宽/高。都不传时铺满父元素（父需自带确定尺寸），并用 ResizeObserver 跟随。 */
    width?: number
    height?: number
    /** 是否运行 rAF 循环，默认 true。false 立即停转整条渲染循环（不只是画面定住）。 */
    active?: boolean
  }
  let { analyser = null, density = [], progress = -1, width, height, active = true }: Props = $props()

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

  /** analyser 频率 bin -> BAR_COUNT 个"感知对数"分桶（低频少桶承载鼓点低音、高频压缩）。用幂函数
   *  近似对数曲线（比 Math.log 便宜）。只在 bin 数变化时重算，不进 rAF 热路径。 */
  function bucketBoundaries(binCount: number, bars: number): Uint16Array {
    const bounds = new Uint16Array(bars + 1)
    for (let i = 0; i <= bars; i++) {
      const t = i / bars
      bounds[i] = Math.min(binCount - 1, Math.round(Math.pow(t, 2.1) * (binCount - 1)))
    }
    return bounds
  }

  /** 任意长度/量纲的相对密度序列 -> 定长（BLOOM_POINTS）、归一化到 0..1 的平滑曲线。 */
  function resampleDensity(raw: number[] | undefined): Float32Array {
    const out = new Float32Array(BLOOM_POINTS)
    if (!raw || raw.length === 0) return out
    let max = 0
    for (const v of raw) if (v > max) max = v
    if (max <= 0) return out
    if (raw.length === 1) {
      out.fill(Math.min(1, raw[0] / max))
      return out
    }
    for (let i = 0; i < BLOOM_POINTS; i++) {
      const t = (i / (BLOOM_POINTS - 1)) * (raw.length - 1)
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

  const densityCurve = $derived.by(() => resampleDensity(density))

  // --- rAF 热路径缓冲区（实例作用域，不进 $state：纯内部实现，不驱动模板渲染） ---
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

  /** 每帧调用一次：有 analyser 用真实频谱做 target，没有时 target 归零——liveBars 用 approach() 平滑
   *  趋近，因此暂停不是硬切而是自然衰减；回声历史同一循环推进，一起衰减。 */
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

    historyAcc += dtMs
    while (historyAcc >= ROW_CAPTURE_MS) {
      historyAcc -= ROW_CAPTURE_MS
      history[historyHead].set(liveBars)
      historyHead = (historyHead + 1) % HIST_LEN
    }
  }

  function avgEnergy(): number {
    let e = 0
    for (let i = 0; i < BAR_COUNT; i++) e += liveBars[i]
    return e / BAR_COUNT
  }

  // --- 绽放体几何：一条轮廓，半径 = 密度 + 频谱（融合进同一个 r） -----------------------------------
  interface Scene {
    w: number
    h: number
    cx: number
    cy: number
    baseR: number // 静息半径
    densityAmp: number // 密度能把半径鼓多大
    specAmp: number // 频谱能在半径上叠加多大脉动
  }
  function buildScene(w: number, h: number): Scene {
    const m = Math.min(w, h)
    return { w, h, cx: w * 0.5, cy: h * 0.5, baseR: m * 0.17, densityAmp: m * 0.135, specAmp: m * 0.125 }
  }

  /** 轮廓上第 i 个点（0..N）的半径：密度（宏观外形）与频谱（实时脉动）**加在同一个 r 上**。频谱按
   *  角度做上下镜像映射，使绽放体左右对称。`specScale` 供回声环整体放大用。 */
  function bloomRadius(
    scene: Scene,
    densityPts: Float32Array,
    bars: Float32Array,
    i: number,
    n: number,
    t: number,
    specScale: number,
  ): number {
    const frac = i / n
    const d = densityPts[Math.min(densityPts.length - 1, Math.floor(frac * densityPts.length))]
    // 上下镜像：frac 0.5(正上/正下方向) -> 低频桶，frac 0/1 -> 高频桶，左右两半对称
    const sFrac = Math.abs(frac * 2 - 1)
    const spec = bars[Math.min(BAR_COUNT - 1, Math.floor(sFrac * BAR_COUNT))]
    const wob = 0.78 + 0.22 * Math.sin(t / 260 + i * 0.55)
    return scene.baseR + d * scene.densityAmp + spec * specScale * wob * scene.specAmp
  }

  /** 绽放轮廓的闭合 Path2D。`rot` 让整团光缓慢自转，`startAng` 从正上方起笔。 */
  function bloomPath(
    scene: Scene,
    densityPts: Float32Array,
    bars: Float32Array,
    n: number,
    t: number,
    specScale: number,
    rot: number,
  ): Path2D {
    const path = new Path2D()
    for (let i = 0; i <= n; i++) {
      const idx = i % n
      const r = bloomRadius(scene, densityPts, bars, idx, n, t, specScale)
      const ang = (idx / n) * TAU + rot - Math.PI / 2
      const x = scene.cx + Math.cos(ang) * r
      const y = scene.cy + Math.sin(ang) * r
      if (i === 0) path.moveTo(x, y)
      else path.lineTo(x, y)
    }
    path.closePath()
    return path
  }

  // --- 粒子：能量猛的方向从轮廓边缘朝外崩出发光火花，用 --violet 高光；定长对象池 ---
  interface Particle { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number }
  const particles: Particle[] = []
  const spawnCooldown = new Float32Array(BAR_COUNT)

  function updateParticles(scene: Scene, densityPts: Float32Array, bars: Float32Array, t: number, dtMs: number, rot: number): void {
    for (let b = 0; b < BAR_COUNT; b++) spawnCooldown[b] = Math.max(0, spawnCooldown[b] - dtMs)
    for (let b = 0; b < BAR_COUNT; b++) {
      if (particles.length >= MAX_PARTICLES) break
      if (bars[b] < 0.6 || spawnCooldown[b] > 0) continue
      spawnCooldown[b] = 200 + Math.random() * 180
      // 该频段对应镜像映射后的两个对称方向，随机取一个
      const sFrac = (b + 0.5) / BAR_COUNT
      const frac = 0.5 + (Math.random() < 0.5 ? -1 : 1) * sFrac * 0.5
      const idx = Math.floor(frac * BLOOM_POINTS)
      const r = bloomRadius(scene, densityPts, bars, idx, BLOOM_POINTS, t, 1)
      const ang = frac * TAU + rot - Math.PI / 2
      const dx = Math.cos(ang)
      const dy = Math.sin(ang)
      particles.push({
        x: scene.cx + dx * r,
        y: scene.cy + dy * r,
        vx: dx * (44 + Math.random() * 46),
        vy: dy * (44 + Math.random() * 46),
        age: 0,
        life: 600 + Math.random() * 400,
        size: 1.2 + Math.random() * 1.6,
      })
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]
      p.age += dtMs
      if (p.age >= p.life) {
        particles.splice(i, 1)
        continue
      }
      const s = dtMs / 1000
      p.x += p.vx * s
      p.y += p.vy * s
      p.vx *= 0.98
      p.vy *= 0.98
    }
  }

  function drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of particles) {
      const k = 1 - p.age / p.life
      ctx.beginPath()
      ctx.fillStyle = rgba(palette.accentBright, 0.85 * k)
      ctx.shadowBlur = 8
      ctx.shadowColor = rgba(palette.violet, 0.8 * k)
      ctx.arc(p.x, p.y, p.size, 0, TAU)
      ctx.fill()
    }
    ctx.shadowBlur = 0
  }

  // --- 绘制 --------------------------------------------------------------------------------------
  /** 中心随总能量呼吸的核心。扁平版：一块纯色圆盘 + 一圈 1px 细边高光环，外扩的光由 shadowBlur
   *  负责（等价于 CSS box-shadow glow，不是渐变填充）。原来这里是"中心亮→外围透明"的径向渐变
   *  光晕，那种气泡/喷枪质感正是要去掉的东西。 */
  function drawCentralGlow(ctx: CanvasRenderingContext2D, scene: Scene, t: number, energy: number): void {
    const breathe = 0.45 + energy * 0.9 + (reducedMotion ? 0 : 0.05 * Math.sin(t / 1400))
    const coreR = scene.baseR * (0.34 + energy * 0.18)

    // glow 半径不跟画布线性放大（否则大画布上那圈软光又会糊成渐变），钳到一个"永远只是一层薄发光"的量。
    ctx.save()
    ctx.shadowBlur = Math.min(26, scene.baseR * 0.45) + energy * 16
    ctx.shadowColor = rgba(palette.accent, Math.min(0.6, 0.4 * breathe))
    ctx.fillStyle = rgba(palette.accent, Math.min(0.4, 0.26 * breathe))
    ctx.beginPath()
    ctx.arc(scene.cx, scene.cy, coreR, 0, TAU)
    ctx.fill()
    ctx.restore()

    // 细边高光：把核心的边界钉死成一条硬边，代替渐变承担"这里是中心"的层次交代。永远保持发丝级。
    ctx.beginPath()
    ctx.arc(scene.cx, scene.cy, coreR, 0, TAU)
    ctx.strokeStyle = rgba(palette.accentBright, Math.min(0.7, 0.5 * breathe))
    ctx.lineWidth = Math.max(1, Math.min(2, scene.baseR * 0.02))
    ctx.stroke()
  }

  /** 回声环：同一条轮廓在最近几次频谱采样上的样子，略微放大、渐隐地套在外面，像声波往外扩散的余韵。
   *  密度外形在所有回声间一致，只有频谱脉动这一项跟着历史变。 */
  function drawEchoes(ctx: CanvasRenderingContext2D, scene: Scene, densityPts: Float32Array, t: number, rot: number): void {
    for (let k = ECHO_COUNT; k >= 1; k--) {
      const bars = historyAt(k)
      const fade = 1 - k / (ECHO_COUNT + 1)
      const path = bloomPath(scene, densityPts, bars, BLOOM_POINTS, t, 1 + k * 0.07, rot)
      ctx.strokeStyle = rgba(palette.cyan, 0.10 * fade)
      ctx.lineWidth = 1.2
      ctx.stroke(path)
    }
  }

  /** 主绽放体（扁平）：一块纯色填充 + 内嵌细边高光 + 外描边辉光。原来是中心→边缘的径向渐变，
   *  读起来像喷枪画的气泡；现在整团是一个均匀色块，边界感全部由两条描边给出——
   *  内侧一条低亮度宽边（clip 进轮廓内画，等价于 CSS inset highlight），外侧一条 2px 亮边 + glow。 */
  function drawBloom(ctx: CanvasRenderingContext2D, scene: Scene, path: Path2D): void {
    ctx.fillStyle = rgba(palette.accent, 0.22)
    ctx.fill(path)

    // 内嵌高光带的宽度跟着绽放体尺寸走，这样小挂件和全屏过渡上"扁平色块 + 内边"的比例读起来一致。
    ctx.save()
    ctx.clip(path)
    ctx.strokeStyle = rgba(palette.accentBright, 0.22)
    ctx.lineWidth = Math.max(6, scene.baseR * 0.34)
    ctx.stroke(path)
    ctx.restore()

    ctx.strokeStyle = rgb(palette.accentBright)
    ctx.lineWidth = 2
    ctx.shadowBlur = 18
    ctx.shadowColor = rgba(palette.cyan, 0.8)
    ctx.stroke(path)
    ctx.shadowBlur = 0
  }

  /** progress 彗星：沿绽放轮廓公转，带一段沿轮廓回溯的短拖尾。 */
  function drawComet(ctx: CanvasRenderingContext2D, scene: Scene, densityPts: Float32Array, bars: Float32Array, p: number, t: number, rot: number): void {
    const pointAt = (frac: number): [number, number] => {
      const idx = Math.min(BLOOM_POINTS - 1, Math.max(0, Math.floor(frac * BLOOM_POINTS)))
      const r = bloomRadius(scene, densityPts, bars, idx, BLOOM_POINTS, t, 1)
      const ang = frac * TAU + rot - Math.PI / 2
      return [scene.cx + Math.cos(ang) * r, scene.cy + Math.sin(ang) * r]
    }
    ctx.beginPath()
    for (let j = 10; j >= 0; j--) {
      const [x, y] = pointAt(Math.max(0, p - j * 0.012))
      if (j === 10) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = rgba(palette.violet, 0.5)
    ctx.lineWidth = 3
    ctx.shadowBlur = 10
    ctx.shadowColor = rgba(palette.violet, 0.7)
    ctx.stroke()
    ctx.shadowBlur = 0

    const [hx, hy] = pointAt(p)
    const pulse = reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(t / 220)
    ctx.beginPath()
    ctx.fillStyle = rgb(palette.accentBright)
    ctx.shadowBlur = 16
    ctx.shadowColor = rgba(palette.violet, 0.9)
    ctx.arc(hx, hy, 3.6 + pulse * 1.2, 0, TAU)
    ctx.fill()
    ctx.shadowBlur = 0
  }

  function frame(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, dtMs: number): void {
    if (w <= 0 || h <= 0) return
    const dp = densityCurve
    if (dp.length < 2) return

    const node = analyser
    const hasSpectrum = !!node
    updateSpectrum(node, dtMs)
    const energy = avgEnergy()

    const scene = buildScene(w, h)
    const rot = reducedMotion ? 0 : t / 9000 // 缓慢自转

    // 半透明拖尾叠色（画布本身不透明，见尺寸变化时的一次性 fillRect）——给运动留发光余韵。
    ctx.fillStyle = rgba(palette.bgDeep, hasSpectrum ? 0.3 : 0.16)
    ctx.fillRect(0, 0, w, h)

    drawCentralGlow(ctx, scene, t, energy)
    if (hasSpectrum) drawEchoes(ctx, scene, dp, t, rot)
    const main = bloomPath(scene, dp, liveBars, BLOOM_POINTS, t, 1, rot)
    drawBloom(ctx, scene, main)
    if (hasSpectrum) {
      updateParticles(scene, dp, liveBars, t, dtMs, rot)
      drawParticles(ctx)
    }
    const p = progress
    if (p >= 0 && p <= 1) drawComet(ctx, scene, dp, liveBars, p, t, rot)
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
