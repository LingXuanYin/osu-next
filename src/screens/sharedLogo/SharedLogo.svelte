<script lang="ts">
  // 05e 号票：全站唯一的 logo。官方是游戏里同一个 `OsuLogo` 元素，由当前屏幕通过 `LogoArriving`、`LogoSuspending`、`LogoExiting`
  // 接管（`osu.Game/Screens/OsuScreen.cs:270-314`）；它在 `ScreenContainer` 里、画在屏幕栈之上（`OsuGame.cs:1103-1117`）。
  // 本仓的对应：本组件挂在 `App.svelte` 的 `.screen-stage` 里，排在所有屏幕之后；各屏只用 `claimSharedLogo` 登记占位（位置与尺寸），
  // 本组件每帧重读占位、按交接计划算出 logo 的圆心、直径、缩放、透明度（`logoLayer.ts`、`logoHandoff.ts`），再写进 DOM。
  //
  // **层叠约束**：本层与它的祖先不得有 `transform`、`opacity < 1`、`filter`、`isolation`、定位元素上的 `z-index`——频谱环靠
  // `mix-blend-mode: plus-lighter` 对页面做加法，祖先一旦成为层叠上下文，环只能在组内相加（D28 结案的性质，`05b-r11-blend-additive.spec.ts` 守）。
  // 透明度分别写在球与频谱环自己身上（`MenuLogo.svelte`）。
  //
  // **223：位置与缩放是变换，落在叶子图层自己身上。** 官方交接是同一个 `OsuLogo` 上的 `ScaleTo` 与位置跟踪（`SongSelect.cs:768-793`、
  // `MainMenu.cs:278-297`），变换不重建纹理。此前这里每帧把圆心、直径写成 `left / top / width / height`，交接的每一帧球、频谱环、冲击环、
  // 三角纹十几个子层都重排、重画、按新尺寸重光栅（219：结算页回选歌页露面后 50–133 ms 长帧的来源）。现在：
  //   - `.shared-logo` 的 `left / top / width / height` 是「布局基准」，只在 logo 停稳时（连续 `REST_FRAMES` 帧圆心、直径不变）换成静止值；
  //   - 基准与这一帧之差写成 `translate() scale()`，由 `MenuLogo.setPlacement()` 写在三个叶子上（球所在的按钮、频谱环的 `<svg>`、ripple 圆盘），
  //     不写在共同祖先上，所以祖先仍不是层叠上下文，环照旧对页面做加法（混合元素自身带变换不隔离它对父层叠上下文的加法）；
  //   - 变大时（`scale() > 1` 会把已光栅的纹理放大、发虚）先把基准一次换到这段动画的终点直径（持有者的静止直径），之后只缩不放。
  // 一段交接因此只有起止各一次重排与重光栅；画出来的几何与逐帧写布局量逐像素等价（所有子层的尺寸都与直径成正比，见 `MenuLogo.svelte`）。
  //
  // 动画不用 CSS transition 或 WAAPI：目标位置每帧在动（页脚隐藏、按钮行左移），要逐帧重算；时钟用可注入的 `handoffNow()`
  // （`window.__owHandoffClock`，缺省 `performance.now()`），端到端能把任意一帧定格。
  import { onMount } from 'svelte'
  import MenuLogo from '../menu/MenuLogo.svelte'
  import { analyserPeakAmplitude } from '../menu/menuKiai.ts'
  import { jukebox } from '../../shell/jukebox.ts'
  import { handoffNow } from './handoffClock.ts'
  import { createLogoBeat, LOGO_EARLY_ACTIVATION_MS, type LogoNewBeat } from './logoBeat.ts'
  import { createLogoMotion } from './logoMotion.ts'
  import { rippleFrameAt } from './logoPulse.ts'
  import { logoHeartbeat } from './logoHeartbeat.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import { logoLayer, registerSharedLogoFocus } from './logoLayerHost.ts'
  import { frameReads, perFrameReading, type PerFrameReading } from '../../shell/frameReads.ts'
  import type { LogoFrame } from './logoHandoff.ts'
  import type { LogoSlot } from './logoSlot.ts'

  /** 官方 `OsuLogo.cs:383`：Alpha 大于 0.2 才接收指针输入。 */
  const POINTER_MIN_ALPHA = 0.2

  let layerEl: HTMLDivElement | undefined = $state()
  let logoEl: HTMLDivElement | undefined = $state()
  let menuLogo: MenuLogo | undefined = $state()

  // 每帧可能变的量。用 `$state` 只为让 Svelte 写进 DOM；更新前先比较，没变就不写。
  // 223：`left / top / diameter` 是布局基准（层内坐标），只在停稳或变大时换（`place()`）；这一帧的实际位置与直径在 `frameDiameter` 与变换里。
  let left = $state(0)
  let top = $state(0)
  let diameter = $state(200)
  /** 这一帧 logo 的实际直径（拖动的 px 换算用它）。 */
  let frameDiameter = 200
  let alpha = $state(0)
  let visualiserAlpha = $state(0.5)
  let shown = $state(false)
  let pointerOk = $state(false)
  let buttonDisabled = $state(true)
  let ariaLabel = $state('osu!next logo')
  let tabbable = $state(false)
  let ownerName = $state('')
  /** 最近一次有持有者时是不是过渡屏：过渡屏的覆盖层有自己的 `z-index`（`PlayerLoader.svelte` 的 `.player-loader`），logo 要画在它之上，见样式里的 `.over-loader`。 */
  let overLoader = $state(false)

  const beat = createLogoBeat()
  /** 117（A-02、A-09、A-14）：悬停、按下、拖动、振幅、节拍几层容器的变换与三角纹速度（`logoMotion.ts`）。 */
  const motion = createLogoMotion()
  /** 上一帧写进 DOM 的自定义属性值（按写入点分开），没变就不写（每次 `setProperty` 都让写入点重算样式）。 */
  const writtenVars = new WeakMap<HTMLElement, Map<string, string>>()
  let hovered = false
  /** 没有持有者且 logo 已经淡到 0：不再每帧量布局。 */
  let idle = false

  /** 写入点是读它的那一层自己（`MenuLogo` 的 `varHost()`）：自定义属性继承，写在祖先上会让整棵子树（频谱环、球面三角纹）逐帧重算样式。 */
  function setVar(name: string, value: number): void {
    const host = menuLogo?.varHost(name) ?? null
    if (!host) return
    let written = writtenVars.get(host)
    if (!written) {
      written = new Map()
      writtenVars.set(host, written)
    }
    const text = value.toFixed(4)
    if (written.get(name) === text) return
    written.set(name, text)
    host.style.setProperty(name, text)
  }

  /** 把闪光、Impact、ripple 写成 CSS 自定义属性（样式读它们，见 `MenuLogo.svelte`）。 */
  function writePulse(nowMs: number): void {
    const values = beat.values(nowMs)
    setVar('--logo-flash-alpha', values.flashAlpha)
    setVar('--logo-impact-alpha', values.impact.alpha)
    setVar('--logo-impact-scale', values.impact.scale)
    // 官方 ripple 从振幅层当前的缩放起扩（`ripple.ScaleTo(logoAmplitudeContainer.Scale)`，`OsuLogo.cs:326-328`）。
    const ripple = rippleFrameAt(beat.rippleBeat(), nowMs, motion.values(nowMs).amplitudeScale)
    setVar('--logo-ripple-alpha', ripple.alpha)
    setVar('--logo-ripple-scale', ripple.scale)
  }

  /** 官方 logo 贴图边长（本地单位）× 0.94 = 球径：一个 logo 本地单位的 px = 球径 / 432.4（`MenuLogo.svelte` 同一换算）。 */
  const LOCAL_BALL_UNITS = 460 * 0.94

  /** 117：此刻的悬停 × 按下（官方 `SizeForFlow` 含这两层，`OsuLogo.cs:76`），主菜单占位跟着它（D308）。 */
  function flowScale(nowMs: number): number {
    const v = motion.values(nowMs)
    return v.hoverScale * v.bounceScale
  }

  /**
   * 测试钩子 `window.__owLogoMotionHold(true)`：几层容器的变换停在恒等（不随节拍 / 振幅 / 悬停动），三角纹停住。给逐像素量频谱条几何的存量
   * spec 用（05b-r11 两张截图相减、05b 条长比要求 CTM = 1）：官方的频谱环在振幅层与节拍层里（`OsuLogo.cs:149-165`），会随拍缩放，
   * 量几何时必须先让它静止，同 `__owVisualiserFreeze` 的惯例。`false` 时与没有这个钩子逐字等价。
   */
  let motionHeld = false

  /**
   * 117：几层容器的合成变换写进 DOM。拖动位移是 logo 本地单位（在悬停层里，`OsuLogo.cs:447`），换成 px 要乘悬停缩放与本地单位的 px。
   * 球、字样、Impact、频谱环共用 悬停 × 按下 × 振幅 × 节拍；ripple 只到按下那一层（它的缩放另由 `--logo-ripple-scale` 给）。
   */
  function writeMotion(nowMs: number, ballDiameter: number): void {
    if (motionHeld) {
      menuLogo?.setMotion('scale(1)', 'scale(1)', 0)
      return
    }
    const v = motion.values(nowMs)
    const unitPx = ballDiameter / LOCAL_BALL_UNITS
    const dx = v.dragX * v.hoverScale * unitPx
    const dy = v.dragY * v.hoverScale * unitPx
    const outer = v.hoverScale * v.bounceScale
    const move = dx === 0 && dy === 0 ? '' : `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) `
    const visual = `${move}scale(${(outer * v.amplitudeScale * v.beatScale).toFixed(5)})`
    const ripple = `${move}scale(${outer.toFixed(5)})`
    menuLogo?.setMotion(visual, ripple, v.trianglesVelocity)
  }

  /** 悬停是否放大：官方「有 Action 才放大」（`OsuLogo.cs:418`）——片头与只悬停的过渡屏没有 Action。 */
  function hoverEnlarges(slot: LogoSlot | null): boolean {
    return slot !== null && slot.input === 'click' && slot.owner !== 'intro'
  }

  function handleHoverChange(inside: boolean): void {
    motion.hover(handoffNow(), inside, hoverEnlarges(logoLayer.current()))
  }

  function handlePressChange(down: boolean): void {
    const nowMs = handoffNow()
    if (down) motion.press(nowMs)
    else motion.release(nowMs)
  }

  /** 拖动：屏幕 px 换成 OsuLogo 的本地单位（OsuLogo 自身的缩放已在球径里，不含悬停层）。 */
  function handleDrag(dxPx: number, dyPx: number, ended: boolean): void {
    const nowMs = handoffNow()
    if (ended) {
      motion.dragEnd(nowMs)
      return
    }
    const unitPx = frameDiameter / LOCAL_BALL_UNITS
    if (!(unitPx > 0)) return
    motion.drag(nowMs, dxPx / unitPx, dyPx / unitPx)
  }

  let leftBuffer: Float32Array<ArrayBuffer> | null = null
  let rightBuffer: Float32Array<ArrayBuffer> | null = null
  /** 官方 `amplitudes.Maximum`（`OsuLogo.cs:299`）：左右声道时域峰值的较大者；只在新拍上读。 */
  function readMaxAmplitude(): number {
    const l = jukebox.getLeftAnalyser()
    const r = jukebox.getRightAnalyser()
    if (!leftBuffer || leftBuffer.length !== l.fftSize) leftBuffer = new Float32Array(l.fftSize)
    if (!rightBuffer || rightBuffer.length !== r.fftSize) rightBuffer = new Float32Array(r.fftSize)
    l.getFloatTimeDomainData(leftBuffer)
    r.getFloatTimeDomainData(rightBuffer)
    return Math.max(analyserPeakAmplitude(leftBuffer), analyserPeakAmplitude(rightBuffer))
  }

  function changed(a: number, b: number, eps: number): boolean {
    return Math.abs(a - b) > eps
  }

  /** 223：圆心、直径连续这么多帧不变（容差 0.01 px）才算停稳，把布局基准换成静止值。OutQuint 的尾巴每帧挪不到 0.01 px，停稳后不会来回换。 */
  const REST_FRAMES = 3
  /** 上一帧的圆心（层内坐标）与直径；`null` = 还没画过。 */
  let prevPlace: { x: number; y: number; d: number } | null = null
  let stillFrames = 0

  function rebase(x: number, y: number, d: number): void {
    if (changed(left, x - d / 2, 0.01)) left = x - d / 2
    if (changed(top, y - d / 2, 0.01)) top = y - d / 2
    if (changed(diameter, d, 0.01)) diameter = d
  }

  /**
   * 223：这一帧的圆心 `(x, y)`（层内坐标）与直径 `d` 落到 DOM。基准（`left / top / diameter`）只在三种时候换：第一帧；直径比基准大（不放大已光栅的纹理，
   * 一次换到 `targetDiameter`，即持有者的静止直径，之后这段动画只缩不放）；停稳 `REST_FRAMES` 帧（换成静止值，变换回到恒等，焦点环与版式读数都是原尺寸）。
   * 其余时候基准不动，差值写成叶子图层的变换（`MenuLogo.setPlacement()`）。
   */
  function place(x: number, y: number, d: number, targetDiameter: number): void {
    const moved = prevPlace === null || changed(prevPlace.x, x, 0.01) || changed(prevPlace.y, y, 0.01) || changed(prevPlace.d, d, 0.01)
    stillFrames = moved ? 0 : stillFrames + 1
    const first = prevPlace === null
    prevPlace = { x, y, d }
    frameDiameter = d
    const offBase = changed(left + diameter / 2, x, 0.01) || changed(top + diameter / 2, y, 0.01) || changed(diameter, d, 0.01)
    if (first || !(diameter > 0)) rebase(x, y, d)
    else if (d > diameter + 0.01) rebase(x, y, Math.max(d, targetDiameter))
    else if (offBase && stillFrames >= REST_FRAMES) rebase(x, y, d)
    // 与基准差不到 0.01 px（换基准的门槛）就当恒等：否则停稳后会留下 `scale(1.00004)` 这样的残量，按钮一直带着变换。
    const onBase = !(changed(left + diameter / 2, x, 0.01) || changed(top + diameter / 2, y, 0.01) || changed(diameter, d, 0.01))
    if (onBase || !(diameter > 0)) menuLogo?.setPlacement(0, 0, 1)
    else menuLogo?.setPlacement(x - (left + diameter / 2), y - (top + diameter / 2), d / diameter)
  }

  function render(f: LogoFrame, origin: DOMRect, slot: LogoSlot | null, nowMs: number, targetDiameter: number): void {
    place(f.cx - origin.left, f.cy - origin.top, f.diameter, targetDiameter)
    // 透明度不设「变化小于多少就不写」的门槛：OutQuint 的尾巴会停在 1 之下 2.5e-4 处，门槛会把球永远留在 0.99975（环 = 0.5 × 它）。
    // 静止时每帧值相同，`$state` 本身不会重复写 DOM。
    if (alpha !== f.alpha) alpha = f.alpha
    const nextVisible = f.alpha > 0.0005 && f.diameter > 0
    if (shown !== nextVisible) shown = nextVisible
    const vis = beat.values(nowMs).visualiserAlpha * f.alpha
    if (visualiserAlpha !== vis) visualiserAlpha = vis
    const nextPointer = slot !== null && f.alpha > POINTER_MIN_ALPHA
    if (pointerOk !== nextPointer) pointerOk = nextPointer
    const nextDisabled = slot === null || slot.disabled
    if (buttonDisabled !== nextDisabled) buttonDisabled = nextDisabled
    const nextLabel = slot?.ariaLabel ?? 'osu!next logo'
    if (ariaLabel !== nextLabel) ariaLabel = nextLabel
    const nextTabbable = slot !== null && slot.input === 'click' && !slot.disabled
    if (tabbable !== nextTabbable) tabbable = nextTabbable
    const nextOwner = slot?.owner ?? ''
    if (ownerName !== nextOwner) ownerName = nextOwner
    // 没有持有者时（过渡屏放行后的淡出）保持上一个持有者的层级，免得 logo 在淡出的一半沉到过渡屏底下。
    if (nextOwner !== '' && overLoader !== (nextOwner === 'loader')) overLoader = nextOwner === 'loader'
    writePulse(nowMs)
  }

  /**
   * 44 段 C（C11，官方 `OsuLogo.OnNewBeat`，`OsuLogo.cs:303-318`）：悬停在有点击动作的 logo 上时每拍一声（拍号的第一拍是 downbeat，其余 heartbeat，60 ms 后响）。
   * 「有动作」：官方各屏都给 logo 设了 `Action`（选歌页即使不能开始也设，`SongSelect.cs:787`），只有片头（`IntroScreen` 不设）与只悬停的过渡屏没有；
   * 本站对应持有者登记 `input: 'click'` 且不是片头。
   */
  function playHeartbeat(newBeat: LogoNewBeat, slot: LogoSlot | null): void {
    const sound = logoHeartbeat(
      {
        beatIndex: newBeat.beatIndex,
        timeSignature: newBeat.timeSignature,
        hasAction: slot !== null && slot.input === 'click' && slot.owner !== 'intro',
        hovered: menuLogo?.isHovered() === true,
      },
      () => uiSounds.random(),
    )
    if (sound !== null) uiSounds.play({ sample: sound.sample, pitch: sound.pitch, delayMs: sound.delayMs, tag: `logo-beat:${newBeat.beatIndex}` })
  }

  interface FrameInput {
    readonly slot: LogoSlot | null
    readonly nowMs: number
    readonly origin: DOMRect
    readonly frame: LogoFrame | null
    /** 223：持有者此刻的静止直径（变大时基准一次换到它）；没有持有者为 0。 */
    readonly targetDiameter: number
  }

  /**
   * 这一帧的布局输入：层的位置（`origin`）与交接层按持有者占位算出的 logo 帧（占位的 `geometry()` 读 `getBoundingClientRect()`）。
   * 只读不写 DOM。46b：在每帧最先跑的读取段里调（`frameReads`），排在本帧任何写入之前，稳态里不再强制同步重算样式与布局；
   * 原先它在本组件的 rAF 回调里读，排在频谱环、节拍属性的写入之后，每帧都要先把它们写脏的样式与布局算一遍。
   * 读到的值不变：会挪动层与占位的写入（推屏、按钮行位移、视差）原先就排在这里之后。返回 `null` = 这一帧不用画（还没挂上、或已经空闲）。
   */
  function readFrameInput(): FrameInput | null {
    if (!layerEl || !logoEl) return null
    const slot = logoLayer.current()
    if (slot === null && idle) return null
    const nowMs = handoffNow()
    const origin = layerEl.getBoundingClientRect()
    const frame = logoLayer.frame(nowMs, { cx: origin.left + origin.width / 2, cy: origin.top + origin.height / 2 })
    const targetDiameter = slot?.geometry()?.visualDiameterAtRest ?? 0
    return { slot, nowMs, origin, frame, targetDiameter }
  }

  let frameInput: PerFrameReading<FrameInput | null> | null = null

  function tick(): void {
    raf = requestAnimationFrame(tick)
    let input = frameInput ? frameInput.current() : readFrameInput()
    // 读取段之后、本回调之前换了持有者（本帧里认领或释放）：按新持有者当场重读，与原先同帧接手一致。
    if ((input?.slot ?? null) !== logoLayer.current()) input = readFrameInput()
    if (input === null) return
    const { slot, nowMs, origin, frame, targetDiameter } = input
    if (frame === null) {
      if (shown) shown = false
      idle = true
      return
    }
    idle = slot === null && frame.alpha <= 0.0005
    lastFrame = frame
    const source = jukebox.beatSyncSource()
    const newBeat = beat.step(nowMs, source, readMaxAmplitude)
    if (newBeat !== null) {
      playHeartbeat(newBeat, slot)
      motion.beat(nowMs, newBeat.beatLengthMs, newBeat.amplitude, newBeat.kiai)
    }
    // 官方 `Update()`（`OsuLogo.cs:364-381`）：曲目在走时振幅层跟着当前振幅、三角纹速度回落到在走的基准；`IsKiaiTime` 按 early_activation 查。
    motion.update(nowMs, {
      running: source !== null,
      kiai: source !== null && source.controlPoints.effectPointAt(source.trackTimeMs + LOGO_EARLY_ACTIVATION_MS).kiaiMode,
      maxAmplitude: source !== null ? readMaxAmplitude() : 0,
    })
    const impactAt = logoLayer.impactStartMs()
    if (impactAt !== null) beat.scheduleImpact(impactAt)
    render(frame, origin, slot, nowMs, targetDiameter)
    // 拖动位移在 `setPlacement()` 的缩放里面，按布局基准的直径换算（`MenuLogo.svelte` 的各层都按基准排版）。
    writeMotion(nowMs, diameter)
    slot?.onFrame?.(frame, flowScale(nowMs))

    // 只悬停的持有者（过渡屏）：悬停每帧量一次，变了才通知（官方 `PlayerLoader.cs:139` 的 `osuLogo.IsHovered`）。
    const nowHovered = slot !== null && slot.input === 'hover' && menuLogo?.isHovered() === true
    if (nowHovered !== hovered) {
      hovered = nowHovered
      slot?.onHoverChange?.(nowHovered)
    }
  }

  /** 点击、Enter、空格的入口：点击门（交接中、透明度不足、disabled 都不接收），闪光在这一帧同步起播（官方 `OsuLogo.cs:400-404`）。 */
  function press(): void {
    const nowMs = handoffNow()
    const target = logoLayer.clickTarget(nowMs)
    if (target === null) return
    beat.click(nowMs)
    writePulse(nowMs)
    target.onActivate?.()
  }

  let raf = 0
  /** 最近一帧交接层算出的 logo 帧（圆心、直径、缩放、透明度），端到端经 `window.__owLogoFrame` 读它：按可注入时钟定格之后逐帧对照规则表。 */
  let lastFrame: LogoFrame | null = null
  onMount(() => {
    registerSharedLogoFocus(() => menuLogo?.focus())
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owLogoFrame?: () => LogoFrame | null }).__owLogoFrame = () => lastFrame
      // 117：几层容器此刻的变换（悬停、按下、拖动、振幅、节拍、三角纹速度），端到端逐帧采样它对照官方曲线（同 `__owLogoFrame` 的惯例）。
      ;(window as unknown as { __owLogoMotion?: () => unknown }).__owLogoMotion = () => motion.values(handoffNow())
      ;(window as unknown as { __owLogoMotionHold?: (on: boolean) => void }).__owLogoMotionHold = (on) => {
        motionHeld = on
      }
    }
    frameInput = perFrameReading(frameReads, readFrameInput)
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      frameInput?.dispose()
      frameInput = null
      registerSharedLogoFocus(null)
      if (__OW_TEST_HOOKS__) {
        delete (window as unknown as { __owLogoFrame?: unknown }).__owLogoFrame
        delete (window as unknown as { __owLogoMotion?: unknown }).__owLogoMotion
        delete (window as unknown as { __owLogoMotionHold?: unknown }).__owLogoMotionHold
      }
    }
  })
</script>

<!-- 层（`.shared-logo-layer`）盖满 `.screen-stage`、不接收指针（球自己要）、`overflow: clip` 裁掉伸出视口的 logo 与频谱环（`clip` 不建层叠上下文，
     也不产生滚动容器，与 `hidden` 不同）。`.shared-logo` 只有位置与尺寸（布局量），见文件头的层叠约束。 -->
<div class="shared-logo-layer" bind:this={layerEl}>
  <div
    class="shared-logo"
    class:is-hidden={!shown}
    class:no-pointer={!pointerOk}
    class:over-loader={overLoader}
    data-testid="shared-logo"
    data-logo-owner={ownerName}
    bind:this={logoEl}
    style:left="{left}px"
    style:top="{top}px"
    style:width="{diameter}px"
    style:height="{diameter}px"
  >
    <MenuLogo
      bind:this={menuLogo}
      {diameter}
      {alpha}
      {visualiserAlpha}
      disabled={buttonDisabled}
      {ariaLabel}
      {tabbable}
      onPress={press}
      onHoverChange={handleHoverChange}
      onPressChange={handlePressChange}
      onDrag={handleDrag}
    />
  </div>
</div>

<style>
  .shared-logo-layer {
    position: absolute;
    inset: 0;
    overflow: clip;
    pointer-events: none;
  }

  .shared-logo {
    position: absolute;
  }
  /* 49w：持有焦点（键盘用户停在 logo 按钮上）时不隐藏。`visibility: hidden` 会让浏览器在下一次渲染更新里把已聚焦、变得不可聚焦的元素失焦（焦点落到 body、不回来）；
   * select→menu 交接在 120 ms 处 alpha 到 0（`logoHandoff.ts` 的 SELECT_EXIT_MS），隐藏阈值（`render()` 里的 0.0005）会让那一两帧被隐藏。
   * 球自己的 `opacity` 写的就是 alpha（`MenuLogo.svelte`，焦点环也跟着淡出），所以保持可见不改变任何画面，交接的时序、透明度、缩放、位置都不变；
   * 焦点一离开（Tab 走、点别处）`:focus-within` 不再匹配，照常隐藏。 */
  .shared-logo.is-hidden:not(:focus-within) {
    visibility: hidden;
  }
  /* 过渡屏期间（官方 logo 在整个屏幕栈之上，`OsuGame.cs:1103-1117`）：过渡屏覆盖层是 `z-index: 20`，logo 要比它高、比设置浮层（40）低。
   * 代价（已知偏离）：`z-index` 让 `.shared-logo` 成为层叠上下文，这段时间里频谱环的 `plus-lighter` 只对球的那一组做加法，对页面退成普通透明合成；
   * 过渡屏的底是暗的，环的观感差别很小。选歌页与主菜单上的环仍然是对页面做加法（该类只在持有者是过渡屏时加）。 */
  .shared-logo.over-loader {
    z-index: 21;
  }
  /* 透明度不足（官方 `OsuLogo.cs:383`）或没有持有者时，球不接收指针，点击穿过去落在它底下的屏幕上。 */
  .shared-logo.no-pointer :global(.menu-logo-hit) {
    pointer-events: none;
  }
</style>
