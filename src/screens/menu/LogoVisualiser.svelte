<script lang="ts">
  // 05b 号票：logo 频谱环——挂在 logo 组件本身（`MenuLogo.svelte` 内嵌），MainMenu 与 SongSelect
  // 各自实例化本组件，数据源都是 `jukebox.getAnalyser()`（同一条点唱机播放链路），实现"两屏共用
  // 同一份分析逻辑"（票面故事 391 / draft `12-shell-navigation.md` §2.2）而不需要调用方各自接线。
  //
  // 常量逐字来自 `osu.Game/Screens/Menu/LogoVisualisation.cs`（`$OW_REF_ROOT/osu` @
  // pinned-b11b274d）：`bars_per_visualiser=200`、`visualiser_rounds=5`、`bar_length=600`——
  // 05 号静态稿（`design/screen-main-menu.html`）只画了 5 轮里的 1 轮，本票要求画满 5 轮
  // （`design/screen-main-menu.tone.md` §7 第一条明确点名）。振幅计算的数值核心在
  // `./logoVisualiser.ts`（已离线单测），本文件只是命令式外壳 + 画布绘制。
  //
  // 285：绘制面是一个 `<canvas>`，每帧（振幅变了才）清掉重画 5 轮 × 200 根条（官方 `LogoVisualisation.cs` 是一个 drawable，每帧只更新顶点）。
  // 此前是 5 条 SVG `<path>`，每帧改写 `d`，浏览器跟着重算样式、重排、重绘整张 SVG：主菜单 2 s 里占主线程约 300 ms（远端，`close-2026-11-14/c-tri.md` 285 节）。
  // 几何与 46b 的路径逐角相同（`traceVisualiserRound`，单测对拍）；加法照旧两层：5 轮之间在画布里 `lighter`（预乘相加，同 `plus-lighter`），
  // 画布对页面 `mix-blend-mode: plus-lighter`。
  import {
    attachLogoVisualiser,
    createVisualiserRoundPath,
    traceVisualiserRound,
    visualiserBarWidth,
    spectrumAmplitudes,
    BARS_PER_VISUALISER,
    VISUALISER_ROUNDS,
    LOGO_BAR_RATIO,
    LOGO_CANVAS_EXTENT,
    type LogoVisualiserHandle,
  } from './logoVisualiser.ts'
  import { jukebox } from '../../shell/jukebox.ts'

  interface Props {
    /** logo 的渲染直径（px）。
     *
     *  修复轮 7 item 1（核实第 6 轮 leader 裁定，逐行核对 `VisualisationDrawNode.Draw()`
     *  更正此前的换算 bug）：官方 `size = Source.DrawSize.X`（visualiser 自身的直径），
     *  `barPosition = (cosθ/2+0.5, sinθ/2+0.5) * size`——这是圆心在 `(size/2,size/2)`、半径
     *  `size/2` 的圆（`DrawSize` 的内切圆），条形从这个半径处起步；`barSize.Y = bar_length *
     *  audioData[i]` 往外延伸，`bar_length=600` 与 `size`（直径）是同一坐标尺度下的独立长度，
     *  不是半径的百分比。上一版实现把 `bar_length` 换算成 `innerRadius * BAR_RATIO`
     *  （`innerRadius = diameter/2`，即半径）——比正确换算（应该用 `diameter` 本身）少了整整
     *  一半，已在修复轮 7 改正。
     *
     *  修复轮 10 item 4（核实第 7 轮一处口径 🟡，leader 裁定）：`BAR_RATIO` 的分母此前直接用
     *  `IntroSequence.logo_size=460`，但 `bar_length=600` 在官方代码里是相对 `size =
     *  Source.DrawSize.X`（`OsuLogo.cs` 里 `visualizer.Size = SCALE_ADJUST`（`0.94f`）算出来的
     *  已缩放尺寸）而不是相对缩放前的原始尺寸。`OsuLogo.cs:159-177`：`logoContainer`（彩球）与
     *  `visualizer`（频谱环）各自独立套了一层 `SCALE_ADJUST=0.94` 的缩放/尺寸系数，两者最终都
     *  落在同一个 `0.94×S` 上（`S` 是缩放前、`logoBeatContainer` 自动撑开的原始尺寸）——彩球
     *  的实际直径就是 `size`，本文件的 `diameter` 参数取的正是彩球直径，这一点已经对齐（根部
     *  精确落在球边缘）；但 `bar_length=600` 要换算成"对 `diameter` 的比例"时，分母也应该是
     *  `size`（= `0.94×S`）本身，不是缩放前的 `S`。此前直接用 `S`（`IntroSequence.logo_size`
     *  代理值）当分母，比正确换算少除了一次 `0.94`，条长比偏小约 6%（`1.3043` vs 正确的
     *  `1.3876`），条形因此比官方偏短约 2–6%。改法：分母乘回 `0.94`，`BAR_RATIO =
     *  600/(0.94×460)≈1.3876`。`460`（`IntroSequence.logo_size`）本身仍然是借来的代理值，
     *  不是 `OsuLogo` 原生贴图尺寸的验证值——`S` 取决于官方"Menu/logo"贴图的原生像素尺寸
     *  （不可访问的版权资源），`460` 是能找到的、语义最接近的一个 logo 尺寸常量（`IntroSequence`
     *  自己的品牌开场动画用的圆环尺寸，其官方注释自称"todo: this should probably be 480"）。
     *  如实记录：这个比例常数里"分子/分母都对应哪个官方量"这一步推导本轮才理清、经过核实方
     *  独立核对，但 `S=460` 这个具体数值本身依然是无法验证的代理值，不确定度直接来自
     *  `IntroSequence` 自己的官方注释——若 `S` 实际是 480，`BAR_RATIO` 应为
     *  `600/(0.94×480)≈1.3298`，与目前用的 `1.3876` 相差约 4%。
     *
     *  修复轮 8 item 1（核实第 6 轮二·1/三·1，🔴 生产缺陷更正）：上一版只改对了"条长该用
     *  `diameter` 不是 `innerRadius`"这一步换算，但 `<svg>` 的 `viewBox` 半宽用的是
     *  `innerRadius + maxBarLength`（≈1.804×`diameter`），CSS 盒子却固定是 `200%`（=
     *  `2×diameter` px）——两者不一致，SVG 把整张图统一缩到 `(2×diameter) / (2×1.804×diameter)
     *  ≈ 0.554` 倍：条形根部从球边缘（用户单位 `innerRadius`）被这层缩放拖进球心方向，缩进到
     *  只有球半径的 55.4% 处，直接被球体自身盖住；条长也只剩设计值的 55%。改法：`viewBox`
     *  的半宽改用 `diameter` 本身（不是 `innerRadius+maxBarLength`）——CSS 盒子仍是
     *  `200%`=`2×diameter` px，与 `viewBox` 的 `2×diameter` 用户单位总宽严格 1:1，SVG 用户
     *  单位从此等于 CSS 像素。条形根部（半径 `innerRadius`）现在精确落在球的实际边缘；条形
     *  能超出 `viewBox` 标称范围（`innerRadius+maxBarLength` 通常 > `diameter`）继续可见，
     *  靠的是已有的 `overflow: visible`（SVG 默认按 `viewBox` 裁切，`overflow:visible` 关掉
     *  这层裁切，只是不再改变坐标缩放）。
     *
     *  285：画布没有 `overflow: visible`，所以盒子直接取到条尖：半宽 = 球半径 + 条长 = `diameter × EXTENT`。
     *  305：条长取「最大绘制振幅」（`LOGO_MAX_DRAW_AMPLITUDE` = 1.3），`EXTENT = LOGO_CANVAS_EXTENT`（见 `logoVisualiser.ts`）：
     *  官方振幅各来源相加、不钳制，超过 1 的条尖原先被画布边裁平；现在超过 1.3 才裁，这是相对官方的已知偏离。
     *  画布坐标原点在盒心、1 单位 = 1 CSS px，条根照旧落在球边。 */
    diameter: number
    /** 修复轮 5 item 5（核实第 4 轮一·5/五·2）：官方 `visualizer.Alpha` 不是恒定的
     *  `visualizer_default_alpha=0.5`——kiai 拍上会做一次脉冲（`OsuLogo.OnNewBeat()`，见
     *  `menuKiai.ts` 的 `logoVisualiserAlphaPulse` 头注释）。调用方（`MenuLogo.svelte` →
     *  `MainMenu.svelte` 的 kiaiTick）逐帧算出当前值传进来；`SongSelect.svelte` 的小 logo 没有
     *  kiai 演出循环，不传时退回官方的静息基准值。 */
    alpha?: number
  }
  let { diameter, alpha = 0.5 }: Props = $props()

  /** 修复轮 10 item 4 更正为 `600/(0.94×460)`，推导见上面 `diameter` prop 的头注释——
   *  `design/screen-main-menu.html` 的 `--mm-bar-ratio` 是更早的静态设计稿，仍是旧值
   *  `1.3043`，本轮未同步（那份稿子本身就还停留在 round 7 之前的 `innerRadius*ratio` 换算，
   *  不是本票的验收对象，如实记录不作为遗漏）。 */
  const BAR_RATIO = LOGO_BAR_RATIO // = 600 / (0.94 * 460)；常量移到 `logoVisualiser.ts` 导出（05b 关票修复轮，选歌页让位要用同一个数）。

  /** 修复轮 9（leader 2026-09-26 裁定，读源码核实修复轮 8 范围外观察成立）：官方条形宽度
   *  `LogoVisualisation.cs:220`（`$OW_REF_ROOT/osu` @ pinned-b11b274d）——
   *  `barSize.X = size * sqrt(2 * (1 - cos(360°/bars_per_visualiser))) / 2`，`size` 与
   *  `barPosition`/`bar_length` 同一个 `Source.DrawSize.X` 坐标系（即本文件的 `diameter`）。
   *  这是"半角弦长"公式：`bars_per_visualiser=200` 个条形等角分布一圈，相邻两个条形中心的
   *  夹角是 `360/200=1.8°`，`sqrt(2(1-cosθ))` 正是半径为 1 的圆上夹角 θ 的两点间弦长
   *  （余弦定理 `c²=a²+b²-2ab·cosθ`，`a=b=1` 时 `c=sqrt(2-2cosθ)`）——用相邻条形中心的弦长
   *  当条宽，让 200 根条形正好首尾相接铺满一圈，不留缝隙也不重叠。代入
   *  `bars_per_visualiser=200`：`factor = sqrt(2*(1-cos(1.8°)))/2 ≈ 0.0157073`，与 `diameter`
   *  同尺度相乘，两个 logo 尺寸（主菜单 D=200、选歌页 D=48）用同一个公式，不是写死的常量。
   *  此前的实现把条宽写死成 `5`（SVG 用户单位，本轮 8 之后=CSS px）——D=200 时官方公式给出
   *  ≈3.14px，固定 5px 偏粗；D=48 时官方公式给出 ≈0.75px（不到 1px，符合小 logo 上条形应该
   *  纤细的观感），固定 5px 相对偏粗了近 7 倍，是明显可见的 parity 缺陷。
   *  46b：系数（`LOGO_BAR_WIDTH_FACTOR`）与条形几何移到 `logoVisualiser.ts` 的 `createVisualiserRoundPath`。 */

  // 修复轮 7 item 1：bar_length 与官方 size（直径）同尺度，不是半径的百分比——用 diameter，
  // 不是 innerRadius（此前的版本在这里用了半径，少算了整整一半，见上面 Props 头注释）。
  const maxBarLength = $derived(diameter * BAR_RATIO)
  /** 285 / 305：画布半宽 ÷ 球径 = 球半径 + 最大绘制振幅的条长（见 `diameter` 的头注释与 `logoVisualiser.ts`）。 */
  const EXTENT = LOGO_CANVAS_EXTENT

  /** 此刻的 200 个振幅（引擎每帧给快照；探针直接写）。 */
  let amplitudes: readonly number[] = new Array(BARS_PER_VISUALISER).fill(0)
  /** 46b：一轮 200 根条的 SVG 路径串。285 起只给测试读数用（`__owVisualiserRound`），画布用 `traceVisualiserRound` 直接画同一几何。 */
  const roundPath = createVisualiserRoundPath()
  // 修复轮 7 item 2（核实第 6 轮 leader 裁定）：改用 `getFloatTimeDomainData()`（原始时域采样，
  // 长度 = `fftSize`）自己做 Hann 窗 FFT（`spectrumAmplitudes()`），不再依赖浏览器内置 FFT 的
  // `getFloatFrequencyData()`（窗函数/dB 归一化黑盒，此前两轮分别在这条路径上留下过量级错误，
  // 见 `logoVisualiser.ts` 头注释）。缓冲区长度是 `analyser.fftSize`，不是
  // `frequencyBinCount`（后者是 `fftSize/2`，是给频域方法用的，时域方法要的是完整窗长）。
  let analyserBuffer: Float32Array<ArrayBuffer> | null = null

  /** 见下面 `__owVisualiserFreeze` 测试钩子的头注释——`false` 时与修复前逐字等价。 */
  let frozen = false

  let canvasEl: HTMLCanvasElement | undefined = $state()
  let ctx: CanvasRenderingContext2D | null = null
  /** 上一次画的振幅、直径、画布像素边长：都没变就不重画（静音衰减到 0 之后不再每帧画）。 */
  let drawnAmplitudes: readonly number[] | null = null
  let drawnDiameter = 0

  function sameAmplitudes(a: readonly number[], b: readonly number[] | null): boolean {
    if (!b || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  // 官方 `j * 360 / visualiser_rounds`（LogoVisualisation.cs 的 `VisualisationDrawNode.Draw`）：
  // 5 轮各偏移 72°，与内层每根 bar 自己的角度相加，形成互相错开的"5 臂螺旋"叠加观感，不是 5 份
  // 完全重合的复制。每根条已经转到 `i × 1.8°`，外面再套这一层旋转，两角相加，与官方单次相加等价。
  const roundOffsets = Array.from({ length: VISUALISER_ROUNDS }, (_, j) => (j * 360) / VISUALISER_ROUNDS)

  /** 画一帧：清掉，5 轮各转 72° × j，白色不透明度 0.2（官方 `transparent_white`）按 `lighter` 相加。每根条描中线（线宽 = 条宽、平头），见 `traceVisualiserRound`。 */
  function draw(): void {
    if (!canvasEl) return
    ctx ??= canvasEl.getContext('2d')
    if (!ctx) return
    const cssSize = 2 * EXTENT * diameter
    const px = Math.max(1, Math.round(cssSize * (globalThis.devicePixelRatio || 1)))
    let resized = false
    if (canvasEl.width !== px || canvasEl.height !== px) {
      canvasEl.width = px
      canvasEl.height = px
      resized = true
    }
    if (!resized && diameter === drawnDiameter && sameAmplitudes(amplitudes, drawnAmplitudes)) return
    drawnAmplitudes = amplitudes
    drawnDiameter = diameter
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, px, px)
    if (!(cssSize > 0)) return
    // 每根条描它的中线：线宽 = 条宽、平头，轮廓就是那根条的矩形（`traceVisualiserRound`）。
    const path = new Path2D()
    traceVisualiserRound(path, amplitudes, diameter)
    const k = px / cssSize
    ctx.globalCompositeOperation = 'lighter'
    ctx.strokeStyle = 'rgb(255 255 255 / 0.2)'
    ctx.lineWidth = visualiserBarWidth(diameter)
    ctx.lineCap = 'butt'
    for (const deg of roundOffsets) {
      const rad = (deg * Math.PI) / 180
      const c = Math.cos(rad) * k
      const s = Math.sin(rad) * k
      ctx.setTransform(c, s, -s, c, px / 2, px / 2)
      ctx.stroke(path)
    }
  }

  // 直径（布局基准，只在 logo 停稳或变大时换，见 `SharedLogo.svelte`）变了：按新尺寸重画。
  $effect(() => {
    void diameter
    void canvasEl
    draw()
  })

  /** 每次触发一轮 amplitude 更新时才会被调用（`attachLogoVisualiser`/`LogoVisualiserEngine` 的
   *  惰性求值契约），读取 `jukebox.getAnalyser()` 的实时时域采样，自己做 DFT 换算成引擎期望的
   *  线性幅值格式。 */
  function readTemporalAmplitudes(): readonly number[] {
    const analyser = jukebox.getAnalyser()
    if (!analyserBuffer || analyserBuffer.length !== analyser.fftSize) {
      analyserBuffer = new Float32Array(analyser.fftSize)
    }
    analyser.getFloatTimeDomainData(analyserBuffer)
    return spectrumAmplitudes(analyserBuffer)
  }

  $effect(() => {
    const handle: LogoVisualiserHandle = attachLogoVisualiser(
      () => {
        // 冻住期间整条采样链短路（见 `__owVisualiserFreeze` 头注释）：既不读分析器，也不让引擎
        // 推进内部衰减——否则引擎会每帧 decay 掉探测构型。
        if (frozen) return null
        // `beatSyncSource()` 为 null（没有点唱机曲目在播/已暂停）时按官方"无谱面可言"的语义退回
        // null——`attachLogoVisualiser` 会据此喂全零 temporal + kiai=false，环自然衰减到静息。
        const source = jukebox.beatSyncSource()
        if (!source) return null
        const kiai = source.controlPoints.effectPointAt(source.trackTimeMs).kiaiMode
        return { getTemporalAmplitudes: readTemporalAmplitudes, kiai }
      },
      (frame) => {
        // 冻住时绝不回写——画布上现在是 `__owVisualiserProbeBars` 灌的探测构型。
        if (frozen) return
        amplitudes = frame
        draw()
      },
    )
    return () => handle.detach()
  })

  // 测试专用钩子——同本仓一贯惯例（`App.svelte`/`Toolbar.svelte`/`MainMenu.svelte` 的
  // `window.__ow*`，无条件暴露，不加 env 判断）。
  //
  // 05b 修复轮 11 item 2/3 为什么需要它：频谱条的**对外合成**要靠截图量像素增量来判定，而
  // 条形几何每个 rAF 都会被引擎重写成真实音频的振幅——测量方从外部写死几何后，
  // 不冻住这个每帧重写，下一帧就会被覆盖（修复轮 10 踩过：不读回属性无法区分「修法无效」与
  // 「根本没生效」）。285：`__owVisualiserFreeze(false)` 解冻（量「环在动 / 冻住」两组主线程忙时用）。
  //
  // `probeBars(lengthsPx)` 走的是**纯数据路径**（不碰生产渲染）：利用官方的 5 轮几何
  // ——轮 j 的第 i 号条形在屏幕角度 `72j + 1.8i`（均为绕原点旋转，角度相加）。取
  // `(j,i) = (0,160), (1,120), (2,80), (3,40), (4,0)` 时五者都落在**同一条径向线**上
  // （`72j + 1.8i ≡ 288 (mod 360)`，逐对核过）。
  //
  // ⚠️ 修复轮 11 更正（leader 2026-10-02，云端全 360° 直方图实测，`.tmp/05b-fix-r11.md`）：
  // 本注释此前把这个 288 当成了**屏幕方向角**，是错的。条形画在 **−y 方向**（`y` 取负，46b 的路径几何与原 `<rect>` 逐根相同），
  // 而旋转 θ 的矩阵在 y 轴向下的屏幕坐标系里把 −y 基底映到屏幕角 `270° + θ`，
  // 故 θ=288 的真实屏幕方向是 **198°**（`(−0.951, −0.309)`）。实测：198° 处墨量密集、
  // 288° 处为 0（两者点积恰为 0，即原注释的采样方向与条形**垂直**，这解释了早期「恰好 0.00」）。
  //
  // 另一处实测更正：**5 个非零索引并不合成「一条线上的 5 根」**。每轮都画全部 200 个 bar，
  // 每个被灌入的非零索引在 5 轮里各渲染一次 ⇒ 5 个索引 × 5 轮 = 25 根条形，落在**5 条
  // 间隔 72° 的屏幕径向线**上（`270/342/54/126/198`），198° 是其中一条。每条线上仍按
  // 「条长不同 ⇒ 半径 r 处叠 k 根」给出 k=1..5，故 k 的几何结论不变，只是方向与线数要按实测。
  //
  // 只给这 5 个索引赋非零振幅、其余全零 ⇒ 屏幕上沿那 5 条径向线各塔出 5 根不同长度的条形，
  // 每次量**一条线**（例如 198°），条长 40/32/24/16/8px 时在半径 `R+4+i*8` 处正好有
  // `5−i` 根重叠（R = 球半径），于是 k=1..5 的像素增量一次量完。
  // 这条路径完全复用组件的正常渲染，测的就是真代码（不动 transform）。
  $effect(() => {
    if (!__OW_TEST_HOOKS__) return
    const w = window as unknown as {
      __owVisualiserFreeze?: (on?: boolean) => void
      __owVisualiserProbeBars?: (lengthsPx: readonly number[]) => void
    }
    w.__owVisualiserFreeze = (on = true) => {
      frozen = on
    }
    w.__owVisualiserProbeBars = (lengthsPx: readonly number[]) => {
      frozen = true
      const next = new Array(BARS_PER_VISUALISER).fill(0)
      // round j 上落在 288° 的那一号条形索引（j=0..4 依次 160/120/80/40/0）。
      const indices = [160, 120, 80, 40, 0]
      for (let j = 0; j < indices.length; j++) {
        const len = lengthsPx[j] ?? 0
        if (len > 0) next[indices[j]!] = len / maxBarLength
      }
      amplitudes = next
      draw()
    }
    return () => {
      delete w.__owVisualiserFreeze
      delete w.__owVisualiserProbeBars
    }
  })

  // 285：几何读数（端到端把每根条换到屏幕上量，`tests/helpers/visualiserBars46b.ts`）：此刻这一轮的路径串（与画布画的同一几何）与轮数，挂在画布元素上。
  $effect(() => {
    if (!__OW_TEST_HOOKS__) return
    const el = canvasEl as (HTMLCanvasElement & { __owVisualiserRound?: () => unknown }) | undefined
    if (!el) return
    el.__owVisualiserRound = () => ({ d: roundPath(amplitudes, diameter), rounds: roundOffsets, extent: EXTENT * diameter })
    return () => {
      delete el.__owVisualiserRound
    }
  })
</script>

<canvas
  class="logo-visualiser"
  aria-hidden="true"
  data-testid="logo-visualiser"
  bind:this={canvasEl}
  style:width="{200 * EXTENT}%"
  style:height="{200 * EXTENT}%"
  style:opacity={alpha}
></canvas>

<style>
  /* 纯装饰层，不接收指针事件——绝不能成为 logo 点击热区的一部分（logo 自身的点击处理在
   * `MenuLogo.svelte`）。 */
  .logo-visualiser {
    position: absolute;
    left: 50%;
    top: 50%;
    /* 宽高见行内样式：2 × EXTENT × 球径（EXTENT = LOGO_CANVAS_EXTENT，305），盒心在球心（285）。 */
    display: block;
    transform: translate(-50%, -50%);
    /* 223：交接的位移与缩放写在本层的 `transform` 上（`MenuLogo.svelte` 的 `setPlacement()`）；自成合成层、光栅比例固定，交接期间只换变换。
     * 变换在混合元素自己身上（不在祖先上），对页面的加法不受影响。 */
    will-change: transform;
    pointer-events: none;
    /* 修复轮 4（leader 裁定 2026-09-24 item 5）：官方 `OsuLogo.cs` 把整个 visualiser 挂件本身
     * 又整体乘了一层 `visualizer_default_alpha = 0.5f`（`v.Alpha = visualizer_default_alpha`，
     * `OsuLogo.cs:97/164`）——这一层与每轮条形的白色 0.2 不透明度（对应官方
     * 每根 bar 绘制色的 `transparent_white` 不透明度）是两个独立的乘数，缺这一层此前只有单条
     * 不透明度，整环比官方更亮。CSS `opacity` 在父子节点上会连乘，两层叠加即可复现。
     * 修复轮 5 item 5：这个值不再是静态 CSS——kiai 拍上要脉冲，改由 `alpha` prop 经
     * `style:opacity` 驱动（见上方 `<canvas>` 标签），这里不再写死数字，避免两处数字打架。
     * 修复轮 8 item 3（核实第 6 轮二·3/三·3，🟡 更正）：官方 `LogoVisualisation` 构造函数
     * `Blending = BlendingParameters.Additive` 挂在每一根 bar 各自的绘制上——5 轮（`visualiser_
     * rounds`）里同一角度槽上叠的多根 bar 彼此之间也是 additive 叠加，不是先按普通 alpha 合成、
     * 合成完再整体 additive 叠到背景上。两层缺一不可：
     *   1) 轮与轮之间：285 起在画布里按 `globalCompositeOperation = 'lighter'`（预乘相加，与 `plus-lighter` 同一公式）画 5 轮，
     *      白色不透明度 0.2（官方 `transparent_white`），同一角度槽叠 5 根 = 1.0（此前是每轮一条路径各挂 `plus-lighter`）；
     *   2) 环对页面：画布自己带 `opacity` 与 `transform`，自成隔离组，组内求和完之后要靠本层的 `mix-blend-mode: plus-lighter`
     *      再作为一个整体对球与页面做加法。只做 1) 环对外是普通透明合成；只做 2) 组内是 `1-(1-0.2)^5≈0.672` 的饱和叠加。
     *      两层都做，结果对齐官方「5 层线性叠加」（`5×(0.2×0.5)=0.5`）。 */
    mix-blend-mode: plus-lighter;
  }
</style>
