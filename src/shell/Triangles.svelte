<script lang="ts">
  // 三角纹原语（票 43n 第 7 条，D195 / D227 / D297）：官方 `Triangles`（v1，填充）与 `TrianglesV2`（v2，描边）的实现，
  // 供共享 logo 的球面、难度面板、跳过按钮、暂停层与失败层的按钮、评级小牌共用。官方出处与常量见 `triangles.ts`；布局与逐帧位置是那里的纯函数，这里只负责画。
  //
  // 一份还是两份：一份，`variant` 区分。官方两个类的 `Update`、`Reset`、`getClampedQuad` 也是同一份代码复制；差别只在数据：
  //   v1 = 实心、每个三角形自己的 scale（尺寸与速度随之变）、颜色在 colourDark / colourLight 之间随机；
  //   v2 = 描边（环宽 `thickness`）、全体同尺寸 `scaleAdjust`、速度乘数随机、颜色由外部竖直渐变 top → bottom 决定。
  //
  // 285：一个实例一个 `<canvas>`，每帧把全部三角形画一遍（官方 `TrianglesDrawNode` 一个 drawable 批量画，`TrianglesV2.cs`、`OsuLogo.cs:193-202`）。
  // 此前是每个三角形一个行内 SVG、一条 CSS 动画：选歌页难度面板里 37–128 个合成层（263），logo 的 24 条动画每帧在主线程记样式失效（277）。
  // 画法、时钟、颜色的解析与「只画看得见的」在 `trianglesPainter.ts`：时钟是挂在画布上的一条空关键帧 Web Animation，外面暂停子树动画（选歌页挂起）、
  // 改 `playbackRate`（logo 的速度）照旧生效。系统「减少动效」偏好不改变这里的动效：所有者裁定（决策地图 Q8 裁定 (3)，`.out-of-scope/reduced-motion.md`、tests/46j-reduced-motion.spec.ts）。
  //
  // 单位与尺寸：官方按「单位」排版（三角形宽 100 单位），`width` / `height` 是**本层的实际尺寸，以单位计**；`unit` 是一个单位的 CSS 长度（缺省 `1px`）。
  // 调用方保证 层的实际高 = height × unit（一个单位的 px 由画布的实际高 ÷ height 得出）；宽度只影响数量，x 按层宽的比例，层宽变了也不错位。
  // 层铺满父元素（`position: absolute; inset: 0`，父元素要是定位元素），超出层边界的部分被裁掉（官方 `ClampAxes`，缺省 Both）；
  // `clampAxes="y"` 时画布左右各宽出半个最宽的三角形，左右的溢出留给父级的遮罩裁（`DialogButton` 用）。
  // 宽度要靠测量的调用方自己测（`bind:clientWidth`）；画布的像素尺寸由 `trianglesPainter.ts` 的共用 `ResizeObserver` 跟（设备像素，DPR 变了也清晰）。
  //
  // 素材：没有位图，也没有 SVG 文件。三角形是画布路径（v2 外三角与内三角两条子路径、evenodd 掏空，点与 `ringPath` 相同）；颜色取 CSS 颜色（`var()`、`color-mix()`、
  // `rgb(from currentColor …)` 都行），由两个 `display: none` 的探针元素交给浏览器解析，颜色不进任何字面量，被 tint 时照样是 CSS 算出来的。
  //
  // 竖直渐变（v2 的 `Colour = ColourInfo.GradientVertical(top, bottom)`）：官方按三角形在层里的位置取渐变，三角形动、渐变不动。
  // 画布的渐变填充本来就在层坐标里：每个三角形按它此刻所在的高度取色。取色 = top 带 m 倍不透明度盖在 bottom 上（m 从层顶的 1 线性降到层底的 0），
  // 与此前「下平面 bottom + 上平面 top 带 1 → 0 蒙版」逐点相同；`bottom` 不透明（跳过按钮、logo）或 `transparent`（难度面板）时与官方逐点等价。`bottom` 缺省则只画 `top`。
  //
  // 与官方的有意偏离：见 `triangles.ts` 头注释（槽位循环保持 x 与速度）与 `ringPath` 的注释（Thickness 的度量是推定）；
  // 官方 v1 在父级带不透明度时按 alpha³ 压三角形（`HideAlphaDiscrepancies`），这里不做，父级淡入淡出时三角纹随整体线性淡。
  import { layoutTriangles } from './triangles.ts'
  import { attachTrianglesPainter, type TrianglesPaintConfig, type TrianglesPainter } from './trianglesPainter.ts'

  interface Props {
    /** `v1`：官方 `Triangles`（填充）；`v2`：官方 `TrianglesV2`（描边）。 */
    variant: 'v1' | 'v2'
    /** 本层的实际宽、高（单位）。调用方保证 实际高 = height × unit。 */
    width: number
    height: number
    /** 一个单位的 CSS 长度，缺省 `1px`。例：评级小牌按 64×32 排版、高是 `100cqh`，传 `3.125cqh`。 */
    unit?: string
    /** 官方构造参数 `seed`，缺省 0。同种子同布局；同屏有几处时给不同的种子，免得图案一样。 */
    seed?: number
    /** 官方 `SpawnRatio`，缺省 1。 */
    spawnRatio?: number
    /** 官方 `Velocity`，缺省 1。 */
    velocity?: number
    /** 官方 `ClampAxes`：`both` 在层边界裁剪（缺省）；`y` 只在上下裁剪，左右的溢出留给父级的遮罩裁（`DialogButton` 用）。带渐变（v2 且给了 `bottom`）时蒙版会把横向溢出也裁掉。 */
    clampAxes?: 'both' | 'y'

    /** v1：`TriangleScale`，缺省 1。 */
    triangleScale?: number
    /** v1：`ColourDark` / `ColourLight`（任意 CSS 颜色，缺省黑 / 白，同官方）。每个三角形的颜色是两者按 shade 的 sRGB 线性插值。 */
    colourDark?: string
    colourLight?: string

    /** v2：`ScaleAdjust`，缺省 1。 */
    scaleAdjust?: number
    /** v2：`Thickness`（环宽 ÷ 三角形高，见 `ringPath`），缺省 0.02（官方缺省）。 */
    thickness?: number
    /** v2：竖直渐变的上端色（任意 CSS 颜色，可带不透明度），缺省白（官方缺省 `Colour = White`）。 */
    top?: string
    /** v2：竖直渐变的下端色。缺省 = 不渐变（只画 `top`）；`transparent` = 只做 top → 透明的不透明度渐变。 */
    bottom?: string
  }

  let {
    variant,
    width,
    height,
    unit = '1px',
    seed = 0,
    spawnRatio = 1,
    velocity = 1,
    clampAxes = 'both',
    triangleScale = 1,
    colourDark = '#000',
    colourLight = '#fff',
    scaleAdjust = 1,
    thickness = 0.02,
    top = '#fff',
    bottom,
  }: Props = $props()

  const specs = $derived(layoutTriangles({ variant, seed, width, height, triangleScale, scaleAdjust, spawnRatio, velocity }))
  /** 有竖直渐变：只有 v2 且给了 `bottom`。 */
  const ramp = $derived(variant === 'v2' && bottom !== undefined)
  /** `ClampAxes = Y`：画布左右各宽出半个最宽的三角形（单位）。 */
  const padUnits = $derived(clampAxes === 'y' ? specs.reduce((m, t) => Math.max(m, t.width / 2), 0) : 0)
  const config: TrianglesPaintConfig = $derived({ variant, height, specs, thickness, padUnits, ramp })
  /** 两个探针的颜色：v2 = top、bottom；v1 = ColourDark、ColourLight。 */
  const probeA = $derived(variant === 'v1' ? colourDark : top)
  const probeB = $derived(variant === 'v1' ? colourLight : (bottom ?? 'transparent'))

  let rootEl: HTMLElement | undefined = $state()
  let canvasEl: HTMLCanvasElement | undefined = $state()
  let probeAEl: HTMLElement | undefined = $state()
  let probeBEl: HTMLElement | undefined = $state()

  $effect(() => {
    if (!canvasEl || !probeAEl || !probeBEl || !rootEl) return
    const painter: TrianglesPainter = attachTrianglesPainter(canvasEl, [probeAEl, probeBEl], () => config)
    // 测试读数（同本仓 `window.__ow*` 的惯例，挂在层元素上、不进 DOM 属性）：画了没有、画的时刻、解析出来的颜色、布局。
    const host = rootEl as HTMLElement & { __owTriangles?: () => unknown }
    if (__OW_TEST_HOOKS__) {
      host.__owTriangles = () => ({ ...painter.debug(), specs: config.specs, height: config.height, variant: config.variant, ramp: config.ramp })
    }
    return () => {
      if (__OW_TEST_HOOKS__) {
        delete host.__owTriangles
      }
      painter.dispose()
    }
  })
</script>

<span
  class="tri"
  aria-hidden="true"
  bind:this={rootEl}
  data-triangles={variant}
  data-surface="canvas"
  data-count={specs.length}
  data-seed={seed}
  data-velocity={velocity}
  data-spawn-ratio={spawnRatio}
  data-clamp={clampAxes}
  data-triangle-scale={variant === 'v1' ? triangleScale : undefined}
  data-scale-adjust={variant === 'v2' ? scaleAdjust : undefined}
  data-thickness={variant === 'v2' ? thickness : undefined}
  style:--tri-u={unit}
  style:--tri-pad={padUnits}
>
  <canvas class="surface" bind:this={canvasEl}></canvas>
  <span class="probe" bind:this={probeAEl} style:color={probeA}></span>
  <span class="probe" bind:this={probeBEl} style:color={probeB}></span>
</span>

<style>
  /* 全是 span / canvas（嵌进 `<button>` 也合法）：绝对定位已经让它们成为块级盒。 */
  .tri {
    position: absolute;
    inset: 0;
    overflow: clip;
    pointer-events: none;
  }

  /* 官方 `ClampAxes = Axes.Y`：只在上下裁剪，画布左右宽出 `--tri-pad` 个单位。 */
  .tri[data-clamp='y'] {
    overflow-x: visible;
    overflow-y: clip;
  }

  .surface {
    position: absolute;
    top: 0;
    left: calc(var(--tri-pad) * var(--tri-u) * -1);
    width: calc(100% + 2 * var(--tri-pad) * var(--tri-u));
    height: 100%;
    display: block;
  }

  /* 颜色探针：浏览器替画布解析 CSS 颜色（`var()`、`color-mix()`、`currentColor`），不参与排版与绘制。 */
  .probe {
    display: none;
  }
</style>
