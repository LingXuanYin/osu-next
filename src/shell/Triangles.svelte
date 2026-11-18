<script lang="ts">
  // 三角纹原语（票 43n 第 7 条，D195 / D227 / D297）：官方 `Triangles`（v1，填充）与 `TrianglesV2`（v2，描边）的 DOM 实现，
  // 供难度面板、跳过按钮、暂停层与失败层的按钮、评级小牌共用。官方出处与常量见 `triangles.ts`；布局是那里的纯函数，这里只负责画。
  //
  // 一份还是两份：一份，`variant` 区分。两者共用整条链路（纯函数布局 → 每个三角形一个行内 SVG → CSS 关键帧循环上升 → 层裁剪），
  // 官方两个类的 `Update`、`Reset`、`getClampedQuad` 也是同一份代码复制；差别只在数据：
  //   v1 = 实心、每个三角形自己的 scale（尺寸与速度随之变）、颜色在 colourDark / colourLight 之间随机；
  //   v2 = 描边（环宽 `thickness`）、全体同尺寸 `scaleAdjust`、速度乘数随机、颜色由外部竖直渐变 top → bottom 决定。
  // 拆成两份组件只会复制同一套 DOM 与动画。
  //
  // 动效：每个三角形一条 `transform: translateY()` 的 CSS 动画（线性、无限循环，百分比取自身高），负 delay 给起始相位，在合成线程上跑，
  // 没有逐帧脚本。选歌页同时挂着几十个面板，难度面板也用它，所以不能有逐帧的 JS 写 DOM。
  // 系统「减少动效」偏好不改变这里的动效：所有者裁定（决策地图 Q8 裁定 (3)，`.out-of-scope/reduced-motion.md`、tests/46j-reduced-motion.spec.ts）。
  //
  // 单位与尺寸：官方按「单位」排版（三角形宽 100 单位），`width` / `height` 是**本层的实际尺寸，以单位计**；`unit` 是一个单位的 CSS 长度（缺省 `1px`）。
  // 调用方保证 层的实际高 = height × unit（循环的起点按它算）；宽度只影响数量，x 用百分比，层宽变了也不错位。
  // 层铺满父元素（`position: absolute; inset: 0`，父元素要是定位元素），超出层边界的部分被裁掉（官方 `ClampAxes`，缺省 Both）。
  // 宽度要靠测量的调用方自己测（`bind:clientWidth`），本组件不挂 ResizeObserver。
  //
  // 素材：没有位图，也没有 SVG 文件。每个三角形是一个行内 `<svg>`（`triangles.ts` 的 `fillPath` / `ringPath`，v2 是外三角与内三角两条子路径、evenodd 掏空），
  // `fill` 取 CSS 颜色（v2 `--tri-colour`，v1 每个三角形自己的 color-mix），颜色不进 SVG 字面量，被 tint 时照样是 CSS 乘出来的。
  // 不用 `clip-path`（234）：每个三角形带 transform 动画、各自成合成层，`clip-path` 会让每层多一份蒙版、合成时多一个 render pass，
  // 共享 logo 露面时 24 份蒙版随长大逐级重光栅，全落在 GPU 进程主线程（231 c-logotrace）。SVG 是层自己的内容，不产生蒙版层。
  // 官方 `TrianglesV2` 也是一个 drawable 一次画完全部三角形（`OsuLogo.cs:193-202`）。不并成一张 SVG：SVG 内部元素的 transform 动画不走合成器，会逐帧重光栅整张图。
  //
  // 竖直渐变（v2 的 `Colour = ColourInfo.GradientVertical(top, bottom)`）：官方按三角形在层里的位置取渐变，三角形动、渐变不动。
  // 这里用两个平面叠出来：下平面铺满 `bottom` 色，上平面是 `top` 色，并带一个 1 → 0 的竖直蒙版（`mask-image`，作用在整个平面上，三角形在蒙版里穿行）。
  // 结果 = bottom × (1 − m) + top × m，m 从层顶的 1 线性降到层底的 0。`bottom` 不透明（跳过按钮：明色 → 底色）或 `transparent`
  // （难度面板：同色相 0.25 → 0，只剩上平面）时与官方逐点等价；其余带不透明度的 bottom 只是近似。`bottom` 缺省则不做渐变，只画 `top`。
  //
  // 与官方的有意偏离：见 `triangles.ts` 头注释（槽位循环保持 x 与速度）与 `ringPolygon` 的注释（Thickness 的度量是推定）；
  // 官方 v1 在父级带不透明度时按 alpha³ 压三角形（`HideAlphaDiscrepancies`），这里不做，父级淡入淡出时三角纹随整体线性淡。
  import { fillPath, layoutTriangles, ringPath, type TriangleSpec } from './triangles.ts'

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
    /** v2：`Thickness`（环宽 ÷ 三角形高，见 `ringPolygon`），缺省 0.02（官方缺省）。 */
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
  const shape = $derived(variant === 'v1' ? fillPath() : ringPath(thickness))
  /** 上平面是否带 1 → 0 的蒙版：只有 v2 且给了 `bottom`。 */
  const ramp = $derived(variant === 'v2' && bottom !== undefined)
  /** 下平面（铺满 `bottom` 色）：`bottom` 给了，且不是 `transparent`。 */
  const underlay = $derived(ramp && bottom !== 'transparent')

  /** 三角形元素的行内样式。位置、尺寸、动画都是自定义属性，样式表里只有一份规则。 */
  function shapeStyle(t: TriangleSpec): string {
    const parts = [
      `--tri-x:${t.x.toFixed(4)}`,
      `--tri-w:${t.width.toFixed(3)}`,
      `--tri-h:${t.height.toFixed(3)}`,
      // 起点在层的底边（顶边 y = 层高）：自身高的百分比 = 层高 ÷ 三角形高。终点是整个三角形越过顶边：−100%。
      `--tri-from:${((height / t.height) * 100).toFixed(3)}%`,
      `--tri-d:${t.period.toFixed(3)}s`,
      `--tri-p:${(-t.phase).toFixed(3)}s`,
      `--tri-z:${t.z}`,
    ]
    if (variant === 'v1') parts.push(`fill:color-mix(in srgb, var(--tri-light) ${(t.shade * 100).toFixed(2)}%, var(--tri-dark))`)
    return parts.join(';')
  }
</script>

<span
  class="tri"
  aria-hidden="true"
  data-triangles={variant}
  data-count={specs.length}
  data-seed={seed}
  data-velocity={velocity}
  data-spawn-ratio={spawnRatio}
  data-clamp={clampAxes}
  data-triangle-scale={variant === 'v1' ? triangleScale : undefined}
  data-scale-adjust={variant === 'v2' ? scaleAdjust : undefined}
  data-thickness={variant === 'v2' ? thickness : undefined}
  style:--tri-u={unit}
  style:--tri-dark={colourDark}
  style:--tri-light={colourLight}
>
  {#if underlay}
    <span class="plane" data-plane="bottom" style:--tri-colour={bottom}>
      {#each specs as t (t.index)}
        <svg class="shape" viewBox="0 0 100 100" preserveAspectRatio="none" style={shapeStyle(t)}><path d={shape} /></svg>
      {/each}
    </span>
  {/if}
  <span class="plane" class:ramp data-plane="top" style:--tri-colour={top}>
    {#each specs as t (t.index)}
      <svg class="shape" viewBox="0 0 100 100" preserveAspectRatio="none" style={shapeStyle(t)}><path d={shape} /></svg>
    {/each}
  </span>
</span>

<style>
  /* 全是 span / 行内 svg（嵌进 `<button>` 也合法）：绝对定位已经让它们成为块级盒。`isolation` 把三角形的 z-index 关在层里，不与宿主的层序相争。 */
  .tri {
    position: absolute;
    inset: 0;
    overflow: clip;
    isolation: isolate;
    pointer-events: none;
  }

  /* 官方 `ClampAxes = Axes.Y`：只在上下裁剪。 */
  .tri[data-clamp='y'] {
    overflow-x: visible;
    overflow-y: clip;
  }

  .plane {
    position: absolute;
    inset: 0;
  }

  /* 竖直渐变的上平面：蒙版不透明度 1 → 0，作用在整个平面上，三角形在蒙版里穿行。 */
  .plane.ramp {
    mask-image: linear-gradient(to bottom, #000, transparent);
  }

  /* 三角形：顶点的 x 在层宽的 `--tri-x` 处，水平居中；从层的底边（`--tri-from`）上升到完全越过顶边（−100%），循环。 */
  .shape {
    position: absolute;
    top: 0;
    left: calc(var(--tri-x) * 100%);
    width: calc(var(--tri-w) * var(--tri-u));
    height: calc(var(--tri-h) * var(--tri-u));
    margin-left: calc(var(--tri-w) * var(--tri-u) / -2);
    z-index: var(--tri-z);
    /* 颜色：v2 取平面的 `--tri-colour`；v1 由行内 `fill` 覆盖。evenodd 只对 v2 的两条子路径起作用（v1 只有一条）。 */
    fill: var(--tri-colour);
    fill-rule: evenodd;
    animation: tri-rise var(--tri-d) linear var(--tri-p) infinite;
  }

  @keyframes tri-rise {
    from {
      transform: translateY(var(--tri-from));
    }
    to {
      transform: translateY(-100%);
    }
  }
</style>
