<script lang="ts">
  // 17e：应用级菜单光标（官方 `MenuCursorContainer`，osu `pinned-b11b274d` 的 `osu.Game/Graphics/Cursor/MenuCursorContainer.cs`）。
  //
  // 系统指针在全站隐藏（`app.css` 的 `cursor: none !important`；官方 `OsuGame.SetHost` 启动时 `CursorState |= Hidden`，`OsuGame.cs:369`），
  // 由本组件画的光标代替。显不显示、按下与拖动旋转怎么动，逻辑都在 `cursorDisplay.ts` / `menuCursorMotion.ts`（纯函数，有单测）；
  // 本组件只把 DOM 事件翻译成那边的输入、每帧取姿态写进节点。
  //
  // 外观：本体（纯白的无尾飞镖：左缘竖直、底边朝尖内凹的圆弧，三个角磨圆；一圈约 0.7 px 的冷石墨细边，很轻的投影）加一层按下时淡入的细光边（官方加色叠层的粉色，细描边，不模糊）；
  // 素材自绘（官方贴图 `Cursor/menu-cursor`、`Cursor/menu-cursor-additive` 属于 `ppy.osu.Game.Resources`，不可抄）。
  // 官方菜单光标是一张贴图箭头，不是 Argon 的圆环（圆环 `ArgonCursor` 只在 osu! 游玩区里，见 `osuCursorLayer.ts`）。
  // 尖在节点左上角 (0, 0)：缩放与旋转都绕它转，和官方一样绕光标原点（`Cursor` 没有设 Origin，默认左上）。
  // 几何在 `menuCursorShape.ts`：静止时左缘竖直、轴线（尖到底边中点的中线）朝下偏右 24.3°，所以旋转角里要加官方的固定偏移 24.3°（`MenuCursorContainer.cs:160`）——拖动时轴线指向拖动方向。
  // 大小 = 基准尺寸 × 设置 `menuCursorSize`（官方是贴图 × 0.15 × 设置值，`:254`、`:275`；贴图不可抄，基准尺寸自选）。
  //
  // 事件监听在 window 的捕获阶段：页面里的组件常对事件 `stopPropagation`，捕获阶段挡不住，才不会漏掉按下与松开。
  //
  // #198「对齐 stable」：导入的 `.osk` 且设置为 stable（`stableLegacyActive`）、皮肤里有 `cursor` 时，本体换成皮肤的 `cursor` / `cursormiddle`，
  // 拖尾画在一层 canvas 上；放大、转动、拖尾的规则与尺寸在 `menuLegacyCursor.ts`。显不显示（触屏收起、窗口失焦）仍由 `cursorDisplay` 决定，
  // 只取它的透明度；lazer 菜单光标特有的拖动旋转与弹入缩放不用。皮肤没有 `cursor`、图解不出来时保持本仓原生的光标。
  import { onMount } from 'svelte'
  import { onSkinChanged } from '../skin/currentSkin.ts'
  import { activeStableLegacyLayer, stableLegacyActive } from '../skin/legacyFidelity.ts'
  import type { LegacySkinLayer } from '../skin/import/LegacySkinLayer.ts'
  import { screenUnits } from '../design/screenUnits.ts'
  import { MenuLegacyCursorMotion, MenuLegacyTrail, menuLegacyCursorParts, menuLegacyDisplayPx, type MenuLegacyCursorParts, type MenuLegacyImage } from './menuLegacyCursor.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { getSetting } from '../settings/store.ts'
  import { cursorDisplay } from './menuCursorService.ts'
  import { startHoverWatch } from './hoverWatch.ts'
  import { MENU_CURSOR_BOX, MENU_CURSOR_JOIN_RADIUS, menuCursorPath } from './menuCursorShape.ts'

  const ARROW_PATH = menuCursorPath()
  /** 圆头描边的线宽（= 2 × 圆角半径）：同色描边把三个角磨圆。 */
  const ARROW_JOIN_WIDTH = MENU_CURSOR_JOIN_RADIUS * 2
  /** 石墨细边比白色本体多出的宽度（单位是盒子的 1/100）：每侧 2.5 单位 = 28 px 盒子里的 0.7 px，是一圈细线不是贴纸边。画在 SVG 里，所以随 `menuCursorSize` 一起缩放。 */
  const ARROW_EDGE_WIDTH = ARROW_JOIN_WIDTH + 5
  /** 按下时的光边比白色本体多出的宽度：每侧 3.5 单位 ≈ 1 px，盖住石墨细边，是一道细线，不是光晕。 */
  const ARROW_RIM_WIDTH = ARROW_JOIN_WIDTH + 7

  /** 光标盒子在设置值 1.0 时的边长（CSS px）。飞镖画在这个盒子里，尖在左上角，本身约 19 x 25 px（68 x 88 单位）。 */
  const BASE_SIZE_PX = 28
  /** 按下时光边的最大不透明度：官方叠层是 1（`MenuCursorContainer.cs:268-278` 的加色精灵）；这里是一道实线，0.9 已经足够醒目。读数钩子里的 `additiveAlpha` 仍是模型值。 */
  const ADDITIVE_GAIN = 0.9

  let cursorEl: HTMLDivElement
  let bodyEl: HTMLDivElement
  let additiveEl: HTMLDivElement

  /** #198：解好的皮肤光标（图都已 `decode()`，宽高可读）。 */
  interface LoadedLegacyCursor {
    readonly parts: MenuLegacyCursorParts
    readonly cursor: HTMLImageElement
    readonly middle: HTMLImageElement | null
    readonly trail: HTMLImageElement | null
    readonly motion: MenuLegacyCursorMotion
  }
  let legacy = $state<LoadedLegacyCursor | null>(null)
  let legacyEl: HTMLDivElement | undefined = $state()
  let legacyCursorEl: HTMLImageElement | undefined = $state()
  let legacyMiddleEl: HTMLImageElement | undefined = $state()
  let trailCanvas: HTMLCanvasElement | undefined = $state()

  /** 解一张皮肤图；解不出来时带上下文报错并返回 `null`（调用方回退）。 */
  async function decodeSkinImage(image: MenuLegacyImage, name: string): Promise<HTMLImageElement | null> {
    const el = new Image()
    el.src = image.url
    try {
      await el.decode()
      return el
    } catch (err) {
      console.error(`Skin menu cursor image "${name}" could not be decoded; ${name === 'cursor' ? 'the built-in menu cursor is used instead' : 'it is left out'}.`, err)
      return null
    }
  }

  async function loadLegacyCursor(layer: LegacySkinLayer): Promise<LoadedLegacyCursor | null> {
    const parts = menuLegacyCursorParts(layer)
    if (parts === null) return null
    const [cursor, middle, trail] = await Promise.all([
      decodeSkinImage(parts.cursor, 'cursor'),
      parts.middle === null ? null : decodeSkinImage(parts.middle, 'cursormiddle'),
      parts.trail === null ? null : decodeSkinImage(parts.trail, 'cursortrail'),
    ])
    if (cursor === null) return null
    return { parts, cursor, middle, trail, motion: new MenuLegacyCursorMotion(parts, performance.now()) }
  }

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
    /** #198：皮肤光标（`null` = 本仓原生光标）。`widthPx` 是 `cursor` 的布局宽（不含放大），`trailParts` 是这一帧画了几片拖尾。 */
    readonly legacy: { readonly cursorUrl: string; readonly widthPx: number; readonly scale: number; readonly rotationDeg: number; readonly trailParts: number } | null
  }
  type HookWindow = { __owMenuCursor?: () => MenuCursorReading }

  onMount(() => {
    const now = (): number => performance.now()

    // #198：当前生效的 stable 皮肤层换了（换皮肤、切开关）就重新取部件；序号挡掉迟到的旧结果。
    let legacyLayer: LegacySkinLayer | null = null
    let legacySeq = 0
    const refreshLegacy = (): void => {
      const layer = activeStableLegacyLayer()
      if (layer === legacyLayer) return
      legacyLayer = layer
      const seq = ++legacySeq
      if (layer === null) {
        legacy = null
        return
      }
      void loadLegacyCursor(layer).then((loaded) => {
        if (seq === legacySeq) legacy = loaded
      })
    }
    const offFidelity = stableLegacyActive.subscribe(refreshLegacy)
    const offSkin = onSkinChanged(refreshLegacy)
    let unitPx = screenUnits(window.innerWidth, window.innerHeight).s1
    const onResize = (): void => {
      unitPx = screenUnits(window.innerWidth, window.innerHeight).s1
    }
    window.addEventListener('resize', onResize)
    // 窗口聚焦状态（官方 `game.IsActive`）：按事件的含义更新，起始值读一次 `document.hasFocus()`。
    cursorDisplay.windowActive(document.hasFocus(), now())
    const onWindowFocus = (): void => cursorDisplay.windowActive(true, now())
    const onWindowBlur = (): void => cursorDisplay.windowActive(false, now())
    const onVisibilityChange = (): void => cursorDisplay.windowActive(!document.hidden && document.hasFocus(), now())

    // #159：每次指针事件先报来源（触屏来源时菜单光标收起，`cursorDisplay.ts` 头注）。
    const onPointerMove = (e: PointerEvent): void => {
      cursorDisplay.pointerSource(e.pointerType)
      cursorDisplay.pointerMove(e.clientX, e.clientY, e.buttons, now())
    }
    const onPointerDown = (e: PointerEvent): void => {
      cursorDisplay.pointerSource(e.pointerType)
      cursorDisplay.pointerDown(e.clientX, e.clientY, now(), getSetting(SETTINGS_SCHEMA.cursorRotation))
      legacy?.motion.press(now())
    }
    const onPointerUp = (e: PointerEvent): void => {
      cursorDisplay.pointerSource(e.pointerType)
      cursorDisplay.pointerUp(e.clientX, e.clientY, e.buttons, now())
      if (e.buttons === 0) legacy?.motion.release(now())
    }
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
    let reading: MenuCursorReading = { timeMs: 0, hasPointer: false, x: 0, y: 0, alpha: 0, scale: 0.6, rotation: 0, additiveAlpha: 0, sizePx, legacy: null }

    // #198：皮肤光标这一帧的写入（同样只在变了时写样式）。拖尾按 `cursortrail` 的显示宽建，宽变了（视口、大小设置）就重建。
    let drawnLegacy: LoadedLegacyCursor | null = null
    let legacyTrail: MenuLegacyTrail | null = null
    let legacyTrailWidth = -1
    let trailDrawn = false
    let writtenLegacyTransform = ''
    let writtenLegacyOpacity = -1
    let writtenLegacyWidth = -1
    const frameLegacy = (l: LoadedLegacyCursor, frameMs: number, x: number, y: number, alpha: number, size: number): MenuCursorReading['legacy'] => {
      if (drawnLegacy !== l) {
        drawnLegacy = l
        legacyTrail = null
        legacyTrailWidth = -1
        writtenLegacyTransform = ''
        writtenLegacyOpacity = -1
        writtenLegacyWidth = -1
      }
      const { parts } = l
      const w = menuLegacyDisplayPx(l.cursor.naturalWidth, parts.cursor.scale, unitPx, size)
      const h = menuLegacyDisplayPx(l.cursor.naturalHeight, parts.cursor.scale, unitPx, size)
      const scale = l.motion.scale(frameMs)
      const rotationDeg = l.motion.rotationDeg(frameMs)
      if (legacyEl !== undefined && legacyCursorEl !== undefined) {
        if (w !== writtenLegacyWidth) {
          writtenLegacyWidth = w
          legacyCursorEl.style.width = `${w}px`
          legacyCursorEl.style.height = `${h}px`
          if (l.middle !== null && parts.middle !== null && legacyMiddleEl !== undefined) {
            legacyMiddleEl.style.width = `${menuLegacyDisplayPx(l.middle.naturalWidth, parts.middle.scale, unitPx, size)}px`
            legacyMiddleEl.style.height = `${menuLegacyDisplayPx(l.middle.naturalHeight, parts.middle.scale, unitPx, size)}px`
          }
        }
        const container = `translate(${x}px, ${y}px)`
        if (container !== writtenLegacyTransform) {
          legacyEl.style.transform = container
          writtenLegacyTransform = container
        }
        legacyCursorEl.style.transform = `${parts.centre ? 'translate(-50%, -50%) ' : ''}rotate(${rotationDeg}deg) scale(${scale})`
        if (alpha !== writtenLegacyOpacity) {
          legacyEl.style.opacity = String(alpha)
          writtenLegacyOpacity = alpha
        }
      }
      let trailParts = 0
      if (l.trail !== null && parts.trail !== null && trailCanvas !== undefined) {
        const tw = menuLegacyDisplayPx(l.trail.naturalWidth, parts.trail.scale, unitPx, size)
        const th = menuLegacyDisplayPx(l.trail.naturalHeight, parts.trail.scale, unitPx, size)
        if (tw !== legacyTrailWidth) {
          legacyTrailWidth = tw
          legacyTrail = new MenuLegacyTrail({ disjoint: parts.disjointTrail, displayWidthPx: tw })
        }
        legacyTrail!.update(frameMs, x, y, alpha > 0, scale, size)
        const dpr = window.devicePixelRatio || 1
        const cw = Math.round(window.innerWidth * dpr)
        const ch = Math.round(window.innerHeight * dpr)
        if (trailCanvas.width !== cw || trailCanvas.height !== ch) {
          trailCanvas.width = cw
          trailCanvas.height = ch
        }
        const ctx = trailCanvas.getContext('2d')
        if (ctx !== null) {
          if (trailDrawn) ctx.clearRect(0, 0, cw, ch)
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          // 沿路径插片的拖尾加色、原点居中；分离拖尾不加色、原点按 `CursorCentre`（`LegacyCursorTrail.cs:47-53`）。
          ctx.globalCompositeOperation = parts.disjointTrail ? 'source-over' : 'lighter'
          const anchor = parts.disjointTrail && !parts.centre ? 0 : 0.5
          const partRotation = parts.trailRotate ? (rotationDeg * Math.PI) / 180 : 0
          const image = l.trail
          legacyTrail!.forEachPart(frameMs, (px, py, partAlpha, partScale) => {
            trailParts++
            ctx.globalAlpha = partAlpha
            const pw = tw * partScale
            const ph = th * partScale
            if (partRotation === 0) {
              ctx.drawImage(image, px - pw * anchor, py - ph * anchor, pw, ph)
            } else {
              ctx.save()
              ctx.translate(px, py)
              ctx.rotate(partRotation)
              ctx.drawImage(image, -pw * anchor, -ph * anchor, pw, ph)
              ctx.restore()
            }
          })
          ctx.globalAlpha = 1
          trailDrawn = trailParts > 0
        }
      }
      return { cursorUrl: parts.cursor.url, widthPx: w, scale, rotationDeg, trailParts }
    }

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
      // #198：皮肤光标在用时，原生光标透明（节点留着，读数钩子照旧）。
      const l = legacy
      const legacyReading = l === null ? null : frameLegacy(l, frameMs, f.x, f.y, alpha, getSetting(SETTINGS_SCHEMA.menuCursorSize))
      const nativeAlpha = l === null ? alpha : 0
      const transform = `translate(${f.x}px, ${f.y}px) rotate(${f.pose.rotation}deg) scale(${f.pose.scale})`
      if (transform !== writtenTransform) {
        cursorEl.style.transform = transform
        writtenTransform = transform
      }
      if (nativeAlpha !== writtenOpacity) {
        cursorEl.style.opacity = String(nativeAlpha)
        writtenOpacity = nativeAlpha
      }
      if (f.pose.additiveAlpha !== writtenAdditive) {
        additiveEl.style.opacity = String(f.pose.additiveAlpha * ADDITIVE_GAIN)
        writtenAdditive = f.pose.additiveAlpha
      }
      reading = { timeMs: frameMs, hasPointer: f.hasPointer, x: f.x, y: f.y, alpha, scale: f.pose.scale, rotation: f.pose.rotation, additiveAlpha: f.pose.additiveAlpha, sizePx, legacy: legacyReading }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)

    const read = (): MenuCursorReading => reading
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as HookWindow).__owMenuCursor = read
    }

    return () => {
      cancelAnimationFrame(raf)
      offFidelity()
      offSkin()
      legacySeq++
      window.removeEventListener('resize', onResize)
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
  {#if legacy !== null}
    <!-- #198：皮肤光标。拖尾在下、光标在上；`cursormiddle` 盖在 `cursor` 上，不放大不转（`LegacyCursor.cs:39-50`）。 -->
    <canvas class="legacy-trail" data-testid="menu-cursor-legacy-trail" bind:this={trailCanvas}></canvas>
    <div class="legacy-cursor" data-testid="menu-cursor-legacy" bind:this={legacyEl}>
      <img class="legacy-cursor-main" class:centre={legacy.parts.centre} src={legacy.parts.cursor.url} alt="" draggable="false" bind:this={legacyCursorEl} />
      {#if legacy.middle !== null && legacy.parts.middle !== null}
        <img class="legacy-cursor-middle" class:centre={legacy.parts.centre} src={legacy.parts.middle.url} alt="" draggable="false" bind:this={legacyMiddleEl} />
      {/if}
    </div>
  {/if}
  <div class="menu-cursor" data-testid="menu-cursor" bind:this={cursorEl}>
    <div class="menu-cursor-body" data-testid="menu-cursor-body" bind:this={bodyEl}>
      <!-- 本体在下，按下时的光边在上（官方 `menu-cursor` 与 `menu-cursor-additive`，`MenuCursorContainer.cs:268-278`）。
           光边层自己再画一遍白色本体盖住内侧，只露出外面一道细边。坐标单位是盒子边长的 1/100；几何见 `menuCursorShape.ts`。 -->
      <svg class="arrow-body" viewBox="0 0 {MENU_CURSOR_BOX} {MENU_CURSOR_BOX}" aria-hidden="true">
        <path class="arrow-edge" d={ARROW_PATH} stroke-width={ARROW_EDGE_WIDTH} />
        <path class="arrow-fill" d={ARROW_PATH} stroke-width={ARROW_JOIN_WIDTH} />
      </svg>
      <div class="additive" data-testid="menu-cursor-additive" bind:this={additiveEl}>
        <svg viewBox="0 0 {MENU_CURSOR_BOX} {MENU_CURSOR_BOX}" aria-hidden="true">
          <path class="arrow-rim" d={ARROW_PATH} stroke-width={ARROW_RIM_WIDTH} />
          <path class="arrow-fill" d={ARROW_PATH} stroke-width={ARROW_JOIN_WIDTH} />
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

  /* #198：皮肤光标。容器只管位置与透明度；`cursor` 的放大与转动绕它的原点（`CursorCentre` 开是中心，关是左上角 = 指针处）。 */
  .legacy-trail {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .legacy-cursor {
    position: absolute;
    left: 0;
    top: 0;
    opacity: 0;
    will-change: transform, opacity;
  }

  .legacy-cursor-main,
  .legacy-cursor-middle {
    position: absolute;
    left: 0;
    top: 0;
    max-width: none;
    transform-origin: 0 0;
    user-select: none;
  }

  .legacy-cursor-main.centre {
    transform-origin: 50% 50%;
  }

  .legacy-cursor-middle.centre {
    transform: translate(-50%, -50%);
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

  /* 本体：纯白飞镖（填充与描边同色，描边只用来磨圆拐角）。底下垫一圈约 0.7 px 的冷石墨细边，浅色背景（白面板、选歌卡片的白条）上也分得出，又不是黑框贴纸；
     投影只留一点点下沉（尺寸乘 `--mc-k`，即光标大小设置的倍数；`--shadow-*` 是给面板的定长阴影，不随光标缩放，所以这里单写）。细边画在 SVG 里自己会缩放。 */
  .arrow-body {
    filter: drop-shadow(0 calc(1px * var(--mc-k)) calc(1.5px * var(--mc-k)) hsl(0 0% 0% / 0.28));
  }

  .arrow-edge {
    fill: var(--menu-cursor-edge);
    stroke: var(--menu-cursor-edge);
    stroke-linejoin: round;
  }

  .arrow-fill {
    fill: var(--menu-cursor-fill);
    stroke: var(--menu-cursor-fill);
    stroke-linejoin: round;
  }

  /* 按下时的光边：官方叠层精灵的颜色（`OsuColour.Pink`，令牌 `--menu-cursor-additive`），按下时从 0 淡入到 1。只是一道约 1 px 的实色细边，不模糊、不发光（design-system「反 AI 味」）。 */
  .additive {
    position: absolute;
    inset: 0;
    opacity: 0;
  }

  .arrow-rim {
    fill: var(--menu-cursor-additive);
    stroke: var(--menu-cursor-additive);
    stroke-linejoin: round;
  }
</style>
