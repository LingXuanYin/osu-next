<script lang="ts">
  // 05b 号票：logo 的外观（官方 `osu.Game/Screens/Menu/OsuLogo.cs` 的结构等价物，像素自绘）。
  // 05e 号票：全站只有一个 logo，由 `../sharedLogo/SharedLogo.svelte` 挂在 `App.svelte` 的屏幕舞台上，位置、直径、透明度每帧由它按
  // 交接计划算出再传进来；本组件只负责把这些值画出来，不知道自己在哪一屏。闪光、Impact 的逐帧值同样由 SharedLogo
  // 写成 CSS 自定义属性（`--logo-flash-alpha`、`--logo-impact-*`、`--logo-ripple-*`），各写在读它的那一层自己身上（`varHost()`）。
  //
  // 117（A-02、A-08、A-09、A-14）：层次照官方 `OsuLogo` 的容器树（`OsuLogo.cs:117-248`）：
  //   悬停 / 按下 / 拖动（logoHoverContainer、logoBounceContainer）→ ripple（遮罩外，在最下）、振幅层 → 节拍层 →
  //   频谱环、球（logoContainer，唯一被圆形遮罩的一层：渐变底 + 三角纹 + 闪光）、logo 字样、Impact 环（遮罩外）。
  // 这几层的变换由 SharedLogo 每帧算好（`logoMotion.ts`），经 `setMotion()` 直接写在三处：球与字样与 Impact 所在的 `.menu-logo-visual`、
  // 频谱环的 `<svg>`、ripple。不写在包裹层上：包裹层一旦有 `transform` 就成了隔离组，频谱环的 `plus-lighter` 只能在组内相加
  // （`tests/43j-logo-fade-additive.spec.ts`、`05b-r11-blend-additive.spec.ts` 守这条）；`transform` 写在用 `plus-lighter` 的元素自己身上不影响它对页面相加。
  // 223：`diameter` 是 SharedLogo 的布局基准，只在停稳时变；交接途中的位移与缩放经 `setPlacement()` 写在按钮、`<svg>`、ripple 圆盘三处自己身上，
  // 随直径变的量（外发光、字号、Impact 环宽、三角纹缩放、频谱条几何）都与直径成正比，按基准排版再整体缩放，与按实际直径排版相同；
  // 写死 px 的两处（球的内高光、字样投影）在交接途中跟着缩放，停稳后回到原 px——官方整张 logo 是一张纹理随 `ScaleTo` 缩放，本来就是这样。
  //
  // **Playwright 点击稳定性护栏**（`src/shell/Toolbar.svelte` 已经踩过这个坑）：逐帧在变的缩放绝不能加在可点击元素自身的盒子上——
  // Playwright 要求连续两帧几何稳定才判定「可点」。所以 `<button class="menu-logo">` 只是一块几何恒定（没有交接时）的圆形热区，
  // 逐帧的缩放与位移都在它里面的 `.menu-logo-visual` 上（`transform` 不改按钮自己的盒子）。
  // 134：命中区与官方一致，是被缩放、被拖动的那个圆（`OsuLogo.cs:89`）：按钮不接收指针，命中区 `.menu-logo-hit` 在变换层里，按钮盒子仍恒定。
  import LogoVisualiser from './LogoVisualiser.svelte'
  import Triangles from '../../shell/Triangles.svelte'
  import { RIPPLE_INSET_PERCENT, rimExtentPx, rimGeometry } from './logoRim.ts'

  /** 官方 logo 贴图的边长（本地单位），本仓沿用的代用值（`logoVisualiser.ts` 的 `LOGO_REFERENCE_SIZE` 同一个数，来历见那里）。球径 = 它 × 0.94。 */
  const LOGO_LOCAL_SIZE = 460
  /** OsuLogo.cs:42：球（logoContainer）= 贴图 × 0.94。 */
  const SCALE_ADJUST = 0.94

  interface Props {
    diameter: number
    /** 这一帧 logo 的 alpha，写在球的 `opacity` 上（不写在包裹层上，理由见 `.menu-logo-wrap` 的注释）。 */
    alpha?: number
    /** 频谱环的最终透明度（基准 0.5 与 kiai 脉冲再乘 logo 的 alpha），原样传给 `LogoVisualiser`。 */
    visualiserAlpha: number
    /** 当前持有者没有可用动作时禁用（选歌页没有选中难度）。 */
    disabled?: boolean
    ariaLabel?: string
    /** 能不能用 Tab 聚焦：只悬停的持有者（过渡屏）不能。 */
    tabbable?: boolean
    /** 点击、Enter、空格都走这里（SharedLogo 在里面做点击门，并同步起播点击闪光）。 */
    onPress: () => void
    /** 117：指针进入 / 离开球（官方 `OnHover` / `OnHoverLost`）。 */
    onHoverChange?: (inside: boolean) => void
    /** 117：左键按下 / 松开（官方 `OnMouseDown` / `OnMouseUp`，`OsuLogo.cs:385-398`）。 */
    onPressChange?: (down: boolean) => void
    /** 117：拖动（官方 `OnDrag` / `OnDragEnd`，`OsuLogo.cs:438-454`）：从按下点起的屏幕偏移（px）；`ended` 为真是松开。 */
    onDrag?: (dxPx: number, dyPx: number, ended: boolean) => void
    /** 117（A-14）：三角纹的种子（布局随机数）。 */
    trianglesSeed?: number
  }
  let {
    diameter,
    alpha = 1,
    visualiserAlpha,
    disabled = false,
    ariaLabel = 'osu!next logo',
    tabbable = true,
    onPress,
    onHoverChange,
    onPressChange,
    onDrag,
    trianglesSeed = 117,
  }: Props = $props()

  let buttonEl: HTMLButtonElement | null = $state(null)
  let visualEl: HTMLSpanElement | null = null
  let rippleEl: HTMLSpanElement | null = null
  let wrapEl: HTMLDivElement | null = null
  let trianglesEl: HTMLSpanElement | null = null
  let flashEl: HTMLSpanElement | null = null
  let impactEl: HTMLSpanElement | null = null

  /** 一个 logo 本地单位的 px（贴图边长 460 单位 ↔ 球径 / 0.94）。Impact 环宽 10（`OsuLogo.cs:228`）按它换算。 */
  const localUnit = $derived(diameter / (LOGO_LOCAL_SIZE * SCALE_ADJUST))
  /** 外圈（`.menu-logo-rim`）的几何，见 `logoRim.ts`。 */
  const rim = $derived(rimGeometry(diameter))
  /** 05b 关票修复轮 item 1b：外发光半径按直径等比（40/200 = 0.2D、90/200 = 0.45D）。官方 logo 的阴影烘在贴图里（`OsuLogo.cs:39-41`），
   * 贴图阴影随 logo 一起缩放，所以等比才是与官方同构的行为。05f 号票：黑色、透明度 0.35（无官方数值）。 */
  // 134：写成直径的比例（0.2D、0.45D），不再除以 `MAIN_MENU_LOGO_DIAMETER`：那个基准从 200 改成 432.4 之后，同一直径下的发光不能跟着变。
  const ballShadow = $derived(`var(--shadow-inset-highlight), 0 0 ${0.2 * diameter}px hsl(0 0% 0% / 0.35), 0 0 ${0.45 * diameter}px hsl(0 0% 0% / 0.35)`)

  /** 把 DOM 焦点送到球上（主菜单 Esc / 闲置收起后，logo 是唯一恒可交互的焦点落点，理由见 `MainMenu.svelte` 的 `returnFocusToLogo()`）。 */
  export function focus(): void {
    buttonEl?.focus()
  }

  /**
   * SharedLogo 逐帧写的自定义属性（`--logo-flash-*`、`--logo-impact-*`、`--logo-ripple-*`）该写在哪个节点：读它的那一层自己身上。
   * 自定义属性会继承，写在祖先上每次都让整棵子树重算样式：46b 从 `.shared-logo` 挪到按钮，是为了不碰频谱环的子树；
   * 117 起按钮里有了球面三角纹（24 个三角形各自一条动画），写在按钮上同样会让它们逐帧重算（远端 05d：点击后闪光 1500 ms 逐帧写，
   * 主线程样式重算 ~55 ms），所以再往下挪到叶子上。ripple 写在它的外层（圆盘是外层唯一的子节点，外层之外没有别的东西读它们）。
   */
  export function varHost(name: string): HTMLElement | null {
    if (name.startsWith('--logo-flash-')) return flashEl
    if (name.startsWith('--logo-impact-')) return impactEl
    if (name.startsWith('--logo-ripple-')) return rippleEl
    return null
  }

  /** 球是否正被指针悬停（过渡屏用它判就绪，官方 `PlayerLoader.cs:139` 的 `osuLogo.IsHovered`）。 */
  export function isHovered(): boolean {
    return buttonEl?.matches(':hover') === true
  }

  let lastVisual = ''
  let lastRipple = ''
  let lastVelocity = -1
  /** 223：交接中的位移与缩放（相对布局基准），恒等时是空串。 */
  let placement = ''

  /** 频谱环的变换：先居中（盒心在球心），再放到这一帧的位置与大小，最后是悬停 / 节拍那一串。 */
  function writeVisualiserTransform(): void {
    const ring = wrapEl?.querySelector<HTMLElement>('.logo-visualiser')
    if (ring) ring.style.transform = `translate(-50%, -50%) ${placement} ${lastVisual}`
  }

  /** 写成自定义属性、由圆盘自己的 `transform` 读：外层一旦有 `transform` 就成了隔离组，圆盘的 `plus-lighter` 只能在组内相加。 */
  function writeRippleTransform(): void {
    rippleEl?.style.setProperty('--logo-ripple-motion', `${placement} ${lastRipple || 'scale(1)'}`)
  }

  /**
   * 223：logo 这一帧相对布局基准的位移（px，圆心之差）与缩放（直径之比），由 SharedLogo 每帧给。写在三个叶子自己身上：按钮（球、字样、Impact、命中区都在里面）、
   * 频谱环的 `<svg>`、ripple 圆盘——不写在包裹层上，理由同 `setMotion()`。三者的变换原点都是包裹层的中心（按钮与圆盘 `inset: 0`、`<svg>` 居中），
   * 所以同一串 `translate() scale()` 对三者是同一个几何。没变就不写。
   */
  export function setPlacement(dx: number, dy: number, scale: number): void {
    const x = dx.toFixed(2)
    const y = dy.toFixed(2)
    const s = scale.toFixed(5)
    const next = x === '0.00' && y === '0.00' && s === '1.00000' ? '' : `translate(${x}px, ${y}px) scale(${s})`
    if (next === placement) return
    placement = next
    if (buttonEl) buttonEl.style.transform = placement
    writeVisualiserTransform()
    writeRippleTransform()
  }

  /**
   * 117：每帧的容器变换。`visual` 是球、字样、Impact 与频谱环共用的那一串（悬停 × 按下 × 振幅 × 节拍，加拖动位移）；
   * `ripple` 是 ripple 的（只到按下那一层，加拖动位移，缩放另由 `--logo-ripple-scale` 给）。没变就不写。
   * `trianglesVelocity`：三角纹的速度（1 = 基准），改的是三角纹时钟动画的 `playbackRate`（285 起是画布上的一条空关键帧动画，`trianglesPainter.ts`），当前进度不跳。
   */
  export function setMotion(visual: string, ripple: string, trianglesVelocity: number): void {
    if (visual !== lastVisual) {
      lastVisual = visual
      if (visualEl) visualEl.style.transform = visual
      writeVisualiserTransform()
    }
    if (ripple !== lastRipple) {
      lastRipple = ripple
      writeRippleTransform()
    }
    if (Math.abs(trianglesVelocity - lastVelocity) > 1e-3 && trianglesEl) {
      lastVelocity = trianglesVelocity
      for (const a of trianglesEl.getAnimations({ subtree: true })) a.playbackRate = trianglesVelocity
    }
  }

  function handleKeydown(e: KeyboardEvent): void {
    // 点击、Enter、空格都走 `onPress`；Enter/空格自己处理（不等浏览器合成 click）：浮层打开时 `Toolbar.svelte` 的捕获阶段 click
    // 拦截拦不住键盘直达路径，所以 `MainMenu.svelte` 的 `handleActivateLogo()` 自己再判一次 `overlayOpen`。
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onPress()
    }
  }

  /** 框架开始拖动的门槛（屏幕 px，`MouseButtonEventManager.ClickDragDistance = 10`）。 */
  const DRAG_START_PX = 10

  /**
   * 117（A-02）：左键按下 → 缩到 0.9；松开 → 弹回；按住移动超过 10 px 开始拖动（橡皮筋位移），松开弹回原处。
   * 移动与松开挂在 `window` 上（指针离开球之后照样跟），不用指针捕获：捕获会把松开之后的 `click` 也送到球上，官方在球外松开不算点击。
   */
  function handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return
    onPressChange?.(true)
    const x0 = e.clientX
    const y0 = e.clientY
    let dragging = false
    const move = (ev: PointerEvent): void => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      if (!dragging && Math.hypot(dx, dy) > DRAG_START_PX) dragging = true
      if (dragging) onDrag?.(dx, dy, false)
    }
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      onPressChange?.(false)
      if (dragging) onDrag?.(ev.clientX - x0, ev.clientY - y0, true)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
</script>

<div
  class="menu-logo-wrap"
  bind:this={wrapEl}
  style:width="{diameter}px"
  style:height="{diameter}px"
>
  <!-- ripple：官方是整张 logo 贴图的一份加法拷贝，在振幅层之下、遮罩之外（`OsuLogo.cs:133-148`、`:325-329`），露出来的是球边外的一圈。 -->
  <span class="menu-logo-ripple" bind:this={rippleEl} aria-hidden="true" style:--logo-ripple-layer-alpha={alpha}>
    <span class="menu-logo-ripple-disc" style:inset="{RIPPLE_INSET_PERCENT}%"></span>
  </span>

  <LogoVisualiser {diameter} alpha={visualiserAlpha} />

  <button
    type="button"
    class="menu-logo"
    bind:this={buttonEl}
    onclick={onPress}
    onkeydown={handleKeydown}
    onpointerenter={() => onHoverChange?.(true)}
    onpointerleave={() => onHoverChange?.(false)}
    onpointerdown={handlePointerDown}
    aria-label={ariaLabel}
    {disabled}
    tabindex={tabbable ? 0 : -1}
    style:opacity={alpha}
    style:outline-offset="{rimExtentPx(diameter) + 2}px"
    data-testid="menu-logo"
  >
    <span class="menu-logo-visual" bind:this={visualEl} data-testid="menu-logo-visual" aria-hidden="true">
      <!-- 134：命中区。官方 `OsuLogo.ReceivePositionalInputAt` 交给 logoContainer（`OsuLogo.cs:89`），它在悬停、按下、拖动、振幅、节拍几层容器里面，
           所以命中区就是此刻画出来的那个圆，跟着这几层一起缩放、位移。这里是与球同大的圆（`border-radius` 也裁命中测试），在 `setMotion()` 写变换的这一层里；
           按钮自己不接收指针，指针事件从这里冒泡到按钮（`:hover`、`pointerenter` 同样落在按钮上）。 -->
      <span class="menu-logo-hit" data-testid="menu-logo-hit"></span>
      <span class="menu-logo-ball" data-testid="menu-logo-ball" style:box-shadow={ballShadow}>
        <!-- A-14：官方 TrianglesV2（`OsuLogo.cs:193-202`）：Thickness 0.009、ScaleAdjust 3、SpawnRatio 1.4、竖向渐变 #ff66ab → #b6346f；
             层是 logoContainer 的本地尺寸（贴图边长 460 × 460 单位），一个单位 = 球径 / 460。速度由 `setMotion()` 改 `playbackRate`。
             三角层固定按 1 单位 = 1px 排（460 × 460 px），再整体 `scale(球径 / 460)`：球径在交接 / 展开 / 收起时逐帧变，若把它传进 `unit`，
             三角纹的画布每帧换尺寸（重新分配、清空；285 起三角纹是一个画布，`Triangles.svelte`）；改成外层缩放，逐帧只动一个 transform。
             球径相关的值都直接写成本层 / 叶子的普通属性（缩放、阴影、字号），不经继承的自定义属性：祖先上的自定义属性一变，整棵子树重算样式。 -->
        <span class="menu-logo-triangles" bind:this={trianglesEl} style:transform="scale({diameter / LOGO_LOCAL_SIZE})">
          <Triangles
            variant="v2"
            width={LOGO_LOCAL_SIZE}
            height={LOGO_LOCAL_SIZE}
            unit="1px"
            seed={trianglesSeed}
            thickness={0.009}
            scaleAdjust={3}
            spawnRatio={1.4}
            top="#ff66ab"
            bottom="#b6346f"
          />
        </span>
        <span class="menu-logo-flash" bind:this={flashEl}></span>
      </span>
      <!-- 外圈：自绘的实心环，盖住频谱条的根部。官方的 `logo` Sprite（`OsuLogo.cs:214`，贴图属 osu-resources、不在参照树里、不可抄）与盒子同大，球是它的 0.94（`:42`、`:177`），
           条根落在 0.47 倍盒边上（`:165` 的 `visualizer.Size`），推测官方是靠贴图那一圈把条根最里面一带盖住（贴图那一圈是否不透明无从核对，没有核实）。本仓没有那张贴图，条根一带的几十根短条
           （官方死区 `LogoVisualisation.cs:211` 只滤掉短于 1 个单位的）裸在球边外，是一圈锯齿状的灰边：这条环就是替它们收边，条的几何与死区一概不动。 -->
      <span class="menu-logo-rim" data-testid="menu-logo-rim" style:inset="{rim.insetPercent}%" style:border-width="{rim.borderWidthPx}px"></span>
      <span class="menu-logo-face" style:font-size="{diameter * 0.112}px">osu!next</span>
      <span class="menu-logo-impact" bind:this={impactEl} style:border-width="{10 * localUnit}px"></span>
    </span>
  </button>
</div>

<style>
  /* 包裹层不设 `opacity`、`transform`、`filter`：频谱环靠 `mix-blend-mode: plus-lighter` 对**页面**做加法，包裹层一旦成为层叠上下文
   * 就成了隔离组，环只能在组内相加（`tests/43j-logo-fade-additive.spec.ts`、`05b-r11-blend-additive.spec.ts` 守这条）。
   * 透明度因此分别写在球（`.menu-logo` 的 `opacity`）、ripple 与频谱环（`LogoVisualiser` 的 `opacity`）自己身上。 */
  .menu-logo-wrap {
    position: relative;
    flex: none;
  }

  /* 134：按钮的盒子几何恒定（Playwright 点击稳定、焦点环、键盘入口），但它自己不接收指针：命中区是 `.menu-logo-visual` 里的 `.menu-logo-hit`，
   * 随悬停、按下、拖动、振幅、节拍一起变（官方 `OsuLogo.cs:89`）。此前按钮就是热区，悬停放大到 1.1 后外圈 10% 不响应。
   * 不设 `overflow: hidden`——官方被圆形遮罩的只有球本身（logoContainer，`OsuLogo.cs:172-179`），Impact 环与 ripple 都在遮罩之外，要向外扩（A-08）。 */
  button.menu-logo { pointer-events: none; }

  .menu-logo-hit {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    pointer-events: auto;
  }

  .menu-logo {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: none;
    padding: 0;
    background: none;
    cursor: pointer;
    /* 不让浏览器把按住拖动当成文字选择或触屏平移。 */
    touch-action: none;
  }

  .menu-logo:disabled {
    cursor: default;
  }

  /* 键盘焦点环（全站 `:focus-visible` 的 2px、偏移 2px，`app.css`）画在外圈外面：按钮盒子是球径，环若贴着球边会被外圈盖住，键盘焦点就看不见了。
   * 偏移写在模板的 `style:outline-offset`（外圈伸出球边的宽 + 2）；不用继承的自定义属性：按钮里的球面三角纹每个都有一条动画，祖先上多一个自定义属性，
   * 本地实测 `tests/117-main-menu-ux.spec.ts` 的 A-09（拍上三角提速）就红了。 */

  /* 悬停、按下、振幅、节拍、拖动的合成变换写在这一层（`setMotion()`），支点是球心。
   * 223：`will-change: transform` 让这一层（球、字样、Impact）自成合成层，光栅比例固定：节拍与振幅逐帧改它的缩放、交接逐帧改按钮的位移与缩放（`setPlacement()`），
   * 合成器只换变换，不重画、不按新比例重光栅（官方是同一张纹理随 `ScaleTo` 缩放）。它在按钮里面、不在频谱环的祖先链上，不影响环对页面的加法。 */
  .menu-logo-visual {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
    will-change: transform;
  }

  /* 球：官方 logoContainer（CircularContainer，Masking，`OsuLogo.cs:172-213`）。 */
  .menu-logo-ball {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    overflow: hidden;
    isolation: isolate;
    /* D402：官方的球是一块竖向渐变（`OsuLogo.cs:187-192`：`ColourInfo.GradientVertical(ff66ab, cc5289)`，值写在 osu.Game 的 C# 里，可抄），
     * 明暗烘在渐变里：上亮下暗。此前是 `--accent-h` 的三段紫色径向渐变，被渲染态检测器判为 `ai-color-palette`。 */
    background: linear-gradient(180deg, #ff66ab, #cc5289);
    /* 外发光按直径等比，写在模板的 `style:box-shadow`（`ballShadow`）。 */
  }

  .menu-logo-triangles {
    position: absolute;
    left: 0;
    top: 0;
    width: 460px;
    height: 460px;
    transform-origin: 0 0;
  }

  /* ripple 只在拍上发（官方 `OsuLogo.cs:325-329`）：一份球的加法拷贝（`Blending.Additive`，`:142`），alpha 与缩放是 SharedLogo 每帧按
   * `logoPulse.ts` 写进来的自定义属性；画在频谱环与球之下，看得见的是球边外扩出来的那一圈。
   * 外层只传自定义属性、自己不设 `transform` / `opacity`（否则成了隔离组，圆盘的 `plus-lighter` 只在组内相加、对页面退化成 alpha 合成）：
   * 悬停 / 按下 / 拖动（`--logo-ripple-motion`，`setMotion()`）、交接透明度（`--logo-ripple-layer-alpha`）都乘在圆盘自己身上。两层同盒、同支点，结果相同。 */
  .menu-logo-ripple {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  /* 盒子是贴图大小（球的 1 / 0.94，`OsuLogo.cs:133-148`），`inset` 写在模板的 `style:inset`（`logoRim.ts` 的 `RIPPLE_INSET_PERCENT`）：
   * 球大小的圆盘一拍最多放大到 1.04 倍，整条压在外圈底下看不见。 */
  .menu-logo-ripple-disc {
    position: absolute;
    border-radius: 50%;
    background: linear-gradient(180deg, #ff66ab, #cc5289);
    mix-blend-mode: plus-lighter;
    opacity: calc(var(--logo-ripple-alpha, 0) * var(--logo-ripple-layer-alpha, 1));
    transform: var(--logo-ripple-motion, scale(1)) scale(var(--logo-ripple-scale, 1));
    /* 223：同 `.menu-logo-visual`，交接与 ripple 的缩放只换变换、不重光栅；变换在混合元素自己身上，仍对页面做加法。 */
    will-change: transform;
  }

  .menu-logo-rim {
    position: absolute;
    border-radius: 50%;
    border-style: solid;
    border-color: var(--text-primary);
    pointer-events: none;
  }

  .menu-logo-face {
    position: relative;
    z-index: 1;
    font-family: var(--font-family-base);
    font-weight: var(--font-weight-extrabold);
    line-height: 1;
    /* 修复轮 3（leader 裁定 2026-09-23 item 11）：字号按 `diameter` 等比缩放，写在模板的 `style:font-size`。系数随字样变：`osu!` 时 0.128；313 起 `suwebo` 时 0.072（字样宽约占球径 28%）；347 起 `su!webo` 字宽多约 9.5%（实测 124.2 对 113.4 px），系数改 0.0657 让字样宽与改名前相同。 osu!next 改名后字样是 8 个字符、系数仍是模板里的 0.112，字宽约占球径 46%（桌面实测 186.5 对 405.4 px），没有溢出球面，系数不用动。 */
    color: hsl(0 0% 100% / 0.92);
    letter-spacing: -0.035em;
    user-select: none;
    pointer-events: none;
    text-shadow: 0 0.04em 0.12em hsl(340 60% 22% / 0.5);
  }

  /* 官方 `OsuLogo` 的 flashLayer：白色加法层，在球的遮罩里。点击（同帧置 0.4，再 1500 ms OutExpo）与 kiai 拍（0.2·amp）共用，逐帧 alpha 由 SharedLogo 写进来。 */
  .menu-logo-flash {
    position: absolute;
    inset: 0;
    background: white;
    mix-blend-mode: plus-lighter;
    opacity: var(--logo-flash-alpha, 0);
    pointer-events: none;
  }

  /* 官方 `OsuLogo.Impact()`（`:221-239`、`:429-434`）：圆环的盒子是贴图大小（球径 / 0.94），不在球的遮罩里；
   * 从 0.94（外缘正好是球边）线性扩到 1.12，同时 FadeOutFromOne(250, In)，逐帧值由 SharedLogo 按 `logoPulse.ts` 写进来。
   * 环宽 `BorderThickness = 10` 是 logo 本地单位（随 logo 缩放），换算写在模板的 `border-width` 上。 */
  .menu-logo-impact {
    position: absolute;
    inset: calc(-50% * (1 / 0.94 - 1));
    border-radius: 50%;
    border-style: solid;
    border-color: white;
    pointer-events: none;
    opacity: var(--logo-impact-alpha, 0);
    transform: scale(var(--logo-impact-scale, 1));
  }
</style>
