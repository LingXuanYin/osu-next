<script lang="ts">
  // 17e：应用级菜单光标（官方 `MenuCursorContainer`，osu `pinned-b11b274d` 的 `osu.Game/Graphics/Cursor/MenuCursorContainer.cs`）。
  //
  // 系统指针在全站隐藏（`app.css` 的 `cursor: none !important`；官方 `OsuGame.SetHost` 启动时 `CursorState |= Hidden`，`OsuGame.cs:369`），
  // 由本组件画的光标代替。显不显示、按下与拖动旋转怎么动，逻辑都在 `cursorDisplay.ts` / `menuCursorMotion.ts`（纯函数，有单测）；
  // 本组件只把 DOM 事件翻译成那边的输入、每帧取姿态写进节点。
  //
  // 外观：本体（白色圆角箭头，一圈 0.7 px 的浅石墨细边，很轻的投影）加一层加色叠层（粉色、模糊，按下时淡入，很淡）；素材自绘（官方贴图 `Cursor/menu-cursor`、`Cursor/menu-cursor-additive` 属于
  // `ppy.osu.Game.Resources`，不可抄）。官方菜单光标是一张贴图箭头，不是 Argon 的圆环（圆环 `ArgonCursor` 只在 osu! 游玩区里，见 `osuCursorLayer.ts`）。
  // 箭头尖在节点左上角 (0, 0)：缩放与旋转都绕它转，和官方一样绕光标原点（`Cursor` 没有设 Origin，默认左上）。
  // 箭头的几何在 `menuCursorShape.ts`：静止时左缘竖直、轴线（尖到尾的中线）朝下偏右 24.3°，所以旋转角里要加官方的固定偏移 24.3°（`MenuCursorContainer.cs:160`）——拖动时箭头的轴线指向拖动方向。
  // 大小 = 基准尺寸 × 设置 `menuCursorSize`（官方是贴图 × 0.15 × 设置值，`:254`、`:275`；贴图不可抄，基准尺寸自选）。
  //
  // 事件监听在 window 的捕获阶段：页面里的组件常对事件 `stopPropagation`，捕获阶段挡不住，才不会漏掉按下与松开。
  import { onMount } from 'svelte'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { getSetting } from '../settings/store.ts'
  import { cursorDisplay } from './menuCursorService.ts'
  import { startHoverWatch } from './hoverWatch.ts'
  import { MENU_CURSOR_BOX, MENU_CURSOR_JOIN_RADIUS, menuCursorPath } from './menuCursorShape.ts'

  const ARROW_PATH = menuCursorPath()
  /** 圆头描边的线宽（= 2 × 圆角半径）：同色描边把每个拐角磨圆。 */
  const ARROW_JOIN_WIDTH = MENU_CURSOR_JOIN_RADIUS * 2
  /** 描边比白色箭头多出的宽度（单位是盒子的 1/100）：每侧 2.5 单位 = 28 px 盒子里的 0.7 px，是一圈细线不是贴纸边。画在 SVG 里，所以随 `menuCursorSize` 一起缩放。 */
  const ARROW_EDGE_WIDTH = ARROW_JOIN_WIDTH + 5

  /** 光标盒子在设置值 1.0 时的边长（CSS px）。箭头画在这个盒子里，尖在左上角；箭头本身约 17 x 26 px（原先 40 太大）。 */
  const BASE_SIZE_PX = 28
  /** 按下时粉色叠层的最大不透明度：官方叠层是 1（`MenuCursorContainer.cs:268-278` 的加色精灵），这里压到 0.85，箭头外留一圈约 1.5 px 的粉边（4 倍放大下看得清），不做霓虹光晕（design-system「反 AI 味」）。读数钩子里的 `additiveAlpha` 仍是模型值。 */
  const ADDITIVE_GAIN = 0.85

  let cursorEl: HTMLDivElement
  let bodyEl: HTMLDivElement
  let additiveEl: HTMLDivElement

  /** 测试钩子 `window.__owMenuCursor()` 读到的：这一帧真正写进节点的值。 */
  interface MenuCursorReading {
    /** 这一帧用的时钟读数（`performance.now()`，毫秒）：端到端用它把读数对到按下、松开的时刻上。 */
    readonly timeMs: number
    readonly hasPointer: boolean
    readonly x: number
    readonly y: number
    readonly alpha: number
    readonly scale: number
    readonly rotation: number
    readonly additiveAlpha: number
    /** 光标盒子的布局边长（CSS px，不含缩放与旋转）。 */
    readonly sizePx: number
  }
  type HookWindow = { __owMenuCursor?: () => MenuCursorReading }

  onMount(() => {
    const now = (): number => performance.now()
    // 窗口聚焦状态（官方 `game.IsActive`）：按事件的含义更新，起始值读一次 `document.hasFocus()`。
    cursorDisplay.windowActive(document.hasFocus(), now())
    const onWindowFocus = (): void => cursorDisplay.windowActive(true, now())
    const onWindowBlur = (): void => cursorDisplay.windowActive(false, now())
    const onVisibilityChange = (): void => cursorDisplay.windowActive(!document.hidden && document.hasFocus(), now())

    const onPointerMove = (e: PointerEvent): void => cursorDisplay.pointerMove(e.clientX, e.clientY, e.buttons, now())
    const onPointerDown = (e: PointerEvent): void => cursorDisplay.pointerDown(e.clientX, e.clientY, now(), getSetting(SETTINGS_SCHEMA.cursorRotation))
    const onPointerUp = (e: PointerEvent): void => cursorDisplay.pointerUp(e.clientX, e.clientY, e.buttons, now())
    const onKeyDown = (e: KeyboardEvent): void => cursorDisplay.keyDown(e.repeat, now())
    const onKeyUp = (): void => cursorDisplay.keyUp(now())
    // 44 E12 点击音：每个鼠标键各响一次（官方每个键各一次 `OnMouseDown`），所以用 `mousedown` / `mouseup`，不用只在第一个键上触发的 `pointerdown`；
    // `pointerdown` 先于 `mousedown` 到，光标位置（声像）已更新。
    const onMouseDown = (): void => cursorDisplay.buttonDown()
    const onMouseUp = (e: MouseEvent): void => cursorDisplay.buttonUp(e.buttons)
    // 47o：页面里任何内容（图片、链接、选中的文字）上的原生拖拽一开始，浏览器就对这次按下发 `pointercancel`，此后收不到移动与松开，拖动旋转停在 0°。
    // 官方没有原生拖拽（`MenuCursorContainer.cs:145-212` 只看按下、移动、松开），所以一律取消；从操作系统把 `.osz` / `.osk` 拖进窗口走的是 `drop`，不经 `dragstart`。
    const onDragStart = (e: DragEvent): void => e.preventDefault()
    window.addEventListener('dragstart', onDragStart, true)
    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('mouseup', onMouseUp, true)
    window.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('focus', onWindowFocus)
    window.addEventListener('blur', onWindowBlur)
    document.addEventListener('visibilitychange', onVisibilityChange)

    // 每帧写进节点的值（只在变了的时候写样式，省得每帧都让浏览器重算）。
    let sizePx = BASE_SIZE_PX
    let writtenSize = -1
    let writtenTransform = ''
    let writtenOpacity = -1
    let writtenAdditive = -1
    let reading: MenuCursorReading = { timeMs: 0, hasPointer: false, x: 0, y: 0, alpha: 0, scale: 0.6, rotation: 0, additiveAlpha: 0, sizePx }

    // 274：命中检测只在指针动了、提供者变了、布局变了时重做；「布局变了」的信号由这个观察者给（`hoverWatch.ts`），每帧在 `frame` 之前取一次动画状态。
    const hoverWatch = startHoverWatch(cursorDisplay)

    let raf = 0
    const frame = (): void => {
      const frameMs = now()
      hoverWatch.tick()
      const f = cursorDisplay.frame(frameMs)
      sizePx = BASE_SIZE_PX * getSetting(SETTINGS_SCHEMA.menuCursorSize)
      if (sizePx !== writtenSize) {
        bodyEl.style.width = `${sizePx}px`
        bodyEl.style.height = `${sizePx}px`
        // 阴影与模糊的尺寸（CSS 长度）跟着光标大小走：`--mc-k` = 当前边长 / 基准边长（设置 `menuCursorSize`，0.5–2）。
        bodyEl.style.setProperty('--mc-k', String(sizePx / BASE_SIZE_PX))
        writtenSize = sizePx
      }
      const alpha = f.hasPointer ? f.pose.alpha : 0
      const transform = `translate(${f.x}px, ${f.y}px) rotate(${f.pose.rotation}deg) scale(${f.pose.scale})`
      if (transform !== writtenTransform) {
        cursorEl.style.transform = transform
        writtenTransform = transform
      }
      if (alpha !== writtenOpacity) {
        cursorEl.style.opacity = String(alpha)
        writtenOpacity = alpha
      }
      if (f.pose.additiveAlpha !== writtenAdditive) {
        additiveEl.style.opacity = String(f.pose.additiveAlpha * ADDITIVE_GAIN)
        writtenAdditive = f.pose.additiveAlpha
      }
      reading = { timeMs: frameMs, hasPointer: f.hasPointer, x: f.x, y: f.y, alpha, scale: f.pose.scale, rotation: f.pose.rotation, additiveAlpha: f.pose.additiveAlpha, sizePx }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)

    const read = (): MenuCursorReading => reading
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as HookWindow).__owMenuCursor = read
    }

    return () => {
      cancelAnimationFrame(raf)
      hoverWatch.dispose()
      window.removeEventListener('dragstart', onDragStart, true)
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('mouseup', onMouseUp, true)
      window.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('focus', onWindowFocus)
      window.removeEventListener('blur', onWindowBlur)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      const w = window as unknown as HookWindow
      if (__OW_TEST_HOOKS__ && w.__owMenuCursor === read) delete w.__owMenuCursor
    }
  })
</script>

<!-- 整个视口的一层，盖在所有东西之上（官方菜单光标 `Depth = float.MinValue`，`CursorContainer.cs:23`），不接收任何指针事件。 -->
<div class="menu-cursor-layer" aria-hidden="true" data-testid="menu-cursor-layer">
  <div class="menu-cursor" data-testid="menu-cursor" bind:this={cursorEl}>
    <div class="menu-cursor-body" data-testid="menu-cursor-body" bind:this={bodyEl}>
      <!-- 同一个箭头画两遍：下面是本体，上面是加色叠层（官方 `menu-cursor` 与 `menu-cursor-additive`，`MenuCursorContainer.cs:268-278`）。
           坐标单位是盒子边长的 1/100；几何见 `menuCursorShape.ts`。 -->
      <svg class="arrow-body" viewBox="0 0 {MENU_CURSOR_BOX} {MENU_CURSOR_BOX}" aria-hidden="true">
        <path class="arrow-edge" d={ARROW_PATH} stroke-width={ARROW_EDGE_WIDTH} />
        <path class="arrow-fill" d={ARROW_PATH} stroke-width={ARROW_JOIN_WIDTH} />
      </svg>
      <div class="additive" data-testid="menu-cursor-additive" bind:this={additiveEl}>
        <svg viewBox="0 0 {MENU_CURSOR_BOX} {MENU_CURSOR_BOX}" aria-hidden="true">
          <path d={ARROW_PATH} stroke-width={ARROW_JOIN_WIDTH + 9} />
        </svg>
      </div>
    </div>
  </div>
</div>

<style>
  .menu-cursor-layer {
    position: fixed;
    inset: 0;
    /* 最大的 z-index：高于对话框、通知、工具栏、FPS 表与全屏闪光（300）。 */
    z-index: 2147483647;
    pointer-events: none;
    overflow: hidden;
  }

  /* 位置、旋转、缩放、透明度都写在这个节点上（`transform-origin` 取左上角 = 箭头尖）。 */
  .menu-cursor {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
    opacity: 0;
    will-change: transform, opacity;
  }

  .menu-cursor-body {
    position: relative;
    --mc-k: 1;
    width: 28px;
    height: 28px;
  }

  .menu-cursor-body svg {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    display: block;
  }

  /* 本体：白色圆角箭头（填充与描边同色，描边只用来磨圆拐角）。底下垫一圈约 0.7 px 的浅石墨细边（--gray-950 的 45%），浅色背景（白面板、选歌卡片的白条）上也分得出，又不是黑框贴纸；
     投影只留一点点下沉。投影的尺寸乘 `--mc-k`（光标大小设置的倍数），细边画在 SVG 里自己会缩放。 */
  .arrow-body {
    filter: drop-shadow(0 calc(1px * var(--mc-k)) calc(1.5px * var(--mc-k)) rgba(0, 0, 0, 0.28));
  }

  .arrow-edge {
    fill: rgb(13 14 19 / 0.38);
    stroke: rgb(13 14 19 / 0.38);
    stroke-linejoin: round;
  }

  .arrow-fill {
    fill: #fff;
    stroke: #fff;
    stroke-linejoin: round;
  }

  /* 加色叠层：官方叠层精灵的颜色（`OsuColour.Pink`，令牌 `--menu-cursor-additive`），按下时从 0 淡入到 1；加法混合，模糊成箭头外一圈柔和的粉光。 */
  .additive {
    position: absolute;
    inset: 0;
    opacity: 0;
    mix-blend-mode: plus-lighter;
    filter: blur(calc(0.8px * var(--mc-k)));
  }

  .additive path {
    fill: var(--menu-cursor-additive);
    stroke: var(--menu-cursor-additive);
    stroke-linejoin: round;
  }
</style>
