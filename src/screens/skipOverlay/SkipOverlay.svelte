<script lang="ts">
  // 16c 号票 S4b：跳过按钮（官方 `SkipOverlay`，`pinned-b11b274d:osu.Game/Screens/Play/SkipOverlay.cs`）的渲染与 DOM 事件。
  // 纯展示 + 转发：状态机全在 `skipOverlayModel.ts`（S4a），这里不再写一份；跳过的落点由宿主算（`skipIntroTarget.ts`），本组件只在
  // 模型说「触发了」之后调 `onSkip`。
  //
  // ── 帧驱动（票面 16c 裁定 D）──────────────────────────────────────────────────────────────
  // 组件不自带 rAF：宿主（`Gameplay.svelte` 的主循环，暂停中也在跑）每帧调 `step(currentTimeMs, nowMs)`，`currentTimeMs` 是谱面时间（进度与可用期），
  // `nowMs` 是 `performance.now()`（淡入淡出、自动隐藏、阻尼、按钮动效）。设计报告 §3.2 里的 `currentTimeMs` 属性因此改成这个方法：模型每帧要两个数，
  // 属性只带得了一个，而且 `$effect` 是异步冲刷，跟不上主循环的拍子。
  //
  // ── 事件（官方 `SkipOverlay` 的输入面）────────────────────────────────────────────────────
  // · 屏幕上任何位置的指针移动都要喂给模型（root 整屏接收，`:64`、`:198-204`）：窗口级 `pointermove`，只读，不拦。
  // · 悬停每帧重算，不靠 DOM 的 `pointerenter` / `pointerleave`（它们在元素显隐、被别的元素盖住时何时触发取决于浏览器，S4a 报告 ⑧ 留的问号）：
  //   记住最近一次指针位置，每帧 `step` 里用带子的矩形判断在不在里面，变了才调模型的 `pointerEnter` / `pointerLeave`
  //   （官方 `InputManager` 同样每帧按鼠标位置重算悬停，`InputManager.cs:501-504`）。
  // · 点击：官方 `Button` 没有处理 `DragStart`，所以拖动不会取消点击（`MouseButtonEventManager.cs:150-160`：点击发给「按下时在队列、松开时仍在队列且仍命中」的
  //   drawable，没有拖动阈值）。这里同样：带子上按下（模型认为被处理了）、松开时指针仍在带子矩形里就算点击，不看移动了多远。松开在窗口级监听，
  //   这样在带子外松开也能让模型收到 `pointerUp`（官方 `MouseUp` 发给按下队列，不看当前位置）。只转发主键（button 0）；侧键走全局快捷键（宿主）。
  // · 键盘：宿主的全局键盘入口命中 `skipCutscene` 之后调 `requestSkip()`，与点击同一条模型路径（闪白、缩放 1.2；裁定 B）。
  //
  // ── 版式（官方 `:74-102, 314-393`，尺寸走 `--skip-u` = 全局 `--s1`，见样式里的注释）──────────────────────────────
  // 带子：宽 = 视口，高 100，中心 y = 70%。背景黑，alpha 0.2 ↔ 0.4。方块 60×60（`Height = 0.6`）、圆角 15，居中；方块里：底色 Orange3 ↔ 悬停色 ↔ 白（线性 RGB 混合，
  // 见模型头注释的还原公式，用 CSS `color-mix(in srgb-linear, …)` 表达）、三个 chevron（15×15，中心 y = 24，间距 0 ↔ 5）、「SKIP」（12 px Bold，中心 y = 42）。
  // 剩余时间条：高 5 的圆角条，贴带子底边、水平居中，宽 = `barWidth` × 带子宽（不是方块的一部分），颜色 Orange3，不随悬停变色。
  // 整块（背景、方块、时间条）的不透明度 = ButtonContainer 的 `buttonAlpha` × FadeContainer 的 `fadeAlpha`。
  // 三角纹（官方 `:361-365` 的 `TrianglesV2`，D227）由 43n 接上：方块里铺一层 `Triangles`（v2），竖直渐变 上端 = 底色提亮 0.2、下端 = 底色（`--skip-orange-hover` 与
  // `--skip-orange` 正是这一对）；三角纹在方块底色之上、图标与字之下，不随悬停、闪白变色（官方的渐变是 `colourNormal` 算出的定值，只有 `box` 变色）。
  // 点击声（16c 裁定 C 原先不做，D228）由 44 段 D 接上：确认音在 `playConfirm`（官方 `SkipOverlay.cs:428`）；按钮本体 `Button : OsuClickableContainer`
  // （`:314`，铺满整条带子，`RelativeSizeAxes = Both`）按缺省样本集挂着悬停加点击（`OsuClickableContainer.cs:31`、`:59`），所以带子上挂 `hoverClickSounds`：
  // 悬停音、点击音（左键，键盘激活不响）与确认音是三件事，鼠标点击时前两者与确认音一起响。
  // 素材边界：图标是内联 SVG 自画（官方用 FontAwesome 字体，属 osu-resources，不抄）；字体走 `--font-family-base`（官方 Torus 同属 osu-resources）。

  import { onMount, untrack } from 'svelte'
  import { createSkipOverlayModel, type SkipOverlaySnapshot } from './skipOverlayModel.ts'
  import Triangles from '../../shell/Triangles.svelte'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import { hoverClickSounds } from '../../audio/ui/uiSoundActions.ts'
  import { stableSdPx, type StableSkip } from '../stablePlay/stablePlayKit.ts'

  interface Props {
    /** 前奏跳过（`'intro'`）或尾声跳过（`'outro'`，37c）。只影响 `data-kind`。 */
    kind: 'intro' | 'outro'
    /** 官方构造参数 `startTime`：前奏的尽头（前缀用法 = `GameplayStartTime`）。 */
    startTimeMs: number
    /** 官方 `displayTime`：创建那一刻的谱面时间（前缀用法 = 本局 `clock.play` 的起播值，可为负）。 */
    displayTimeMs: number
    /** 宿主要不要显示。前奏与尾声两种用法现在都恒真：尾声按钮（37c）由宿主在「通关且故事板未放完」时才挂载实例，见 `skipOutro.ts`。 */
    shown?: boolean
    /** 官方 `AllowSkipping && AllowGameplayOverlays`；本仓恒真。 */
    enabled?: boolean
    /** 指针被别的层挡住（暂停菜单、恢复确认门）：悬停与移动不喂给模型。键盘不受影响（官方暂停中键盘照样能跳过，裁定 A）。 */
    pointerBlocked?: boolean
    /** 模型说「触发了跳过」之后调用（点击与键盘同一个出口）。 */
    onSkip: () => void
    /**
     * #198「对齐 stable」：玩家导入的 `.osk` 里的 `play-skip`（帧序列 `play-skip-0..N` 或单张，`stablePlayKit.ts`）；缺省 / null = 原生样子。
     * 有图时：图贴画面右下角（wiki「Skinning/Interface」§Playfield：原点 Bottom Right），尺寸 = 显示尺寸 × stable 的 SD 单位（`stableSdPx`），帧按 `AnimationFramerate` 循环（缺省一秒放完所有帧，
     * wiki「Skinning/skin.ini」）；热区是图的矩形（不小于 44 px）。何时出现、淡入淡出、自动隐藏、点击与键盘仍走同一个模型（`skipOverlayModel.ts`），只换外观。
     * wiki 写的混合方式是 Multiplicative，含义没有公开说明，这里按普通混合画（不让皮肤图被游玩画面染色）。
     */
    stableSkip?: StableSkip | null
  }
  let { kind, startTimeMs, displayTimeMs, shown = true, enabled = true, pointerBlocked = false, onSkip, stableSkip = null }: Props = $props()

  /** #198：`step` 在非响应式入口里读帧序列，读快照（理由同 `pointerBlockedNow`）。 */
  let stableSkipNow = untrack(() => stableSkip)
  $effect.pre(() => {
    stableSkipNow = stableSkip
  })
  /** #198：当前显示 `play-skip` 的第几帧（墙钟驱动，暂停中也动，同原生按钮的动效时钟）。 */
  let stableFrame = $state(0)

  // 48k：`pointerBlocked` 在非响应式的入口（宿主主循环每帧调的 `step`、窗口级指针监听）里只读这份快照，不直接读属性。
  // 宿主传的是表达式（`playState === 'paused' || …`），编译成属于宿主模板的 derived。游玩屏离场时（暂停 / 失败层 `transition:fade|global` 淡出 200 ms，
  // 整个游玩屏分支停在 inert），主循环与窗口监听还在调这里，`playState` 已经变了，读属性就是读一个属于 inert effect 的脏 derived：
  // Svelte dev 每帧报一条 derived_inert（失败 → 保存 → 观看那一下 18 条）。快照由 effect 同步，离场期间停在最后一刻的值（那时指针输入已不再有意义）。
  let pointerBlockedNow = untrack(() => pointerBlocked)
  $effect.pre(() => {
    pointerBlockedNow = pointerBlocked
  })

  type MutableSnapshot = { -readonly [K in keyof SkipOverlaySnapshot]: SkipOverlaySnapshot[K] }

  /** 创建时读一次：宿主每局换新实例（`{#key}`），本局的 `startTimeMs` / `displayTimeMs` 不会变。 */
  const model = createSkipOverlayModel(untrack(() => ({ startTimeMs, displayTimeMs, nowMs: performance.now() })))
  /** 模型的快照是同一个被原地改写的对象，不是响应式的；渲染读这份副本，每次模型推进之后 `sync()`。 */
  const view = $state<MutableSnapshot>({ ...model.snapshot() })
  function sync(): void {
    Object.assign(view, model.snapshot())
  }

  const stepInput = { currentTimeMs: 0, nowMs: 0 }

  let bandEl: HTMLDivElement | undefined = $state()
  /** 最近一次指针位置（视口坐标）；指针离开窗口、窗口失焦、触摸抬起后为 null。 */
  let lastPointer: { x: number; y: number } | null = null
  let pointerInBand = false
  /** 带子上被模型接受的那次按下的指针 id；没有进行中的按下时为 null。 */
  let pressPointerId: number | null = null

  function bandContains(x: number, y: number): boolean {
    if (!bandEl) return false
    const r = bandEl.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }

  /** 宿主每帧调一次（暂停中也要）。 */
  export function step(currentTimeMs: number, nowMs: number): void {
    const point = pointerBlockedNow ? null : lastPointer
    const inBand = point !== null && bandContains(point.x, point.y)
    if (inBand !== pointerInBand) {
      pointerInBand = inBand
      if (inBand) model.pointerEnter(nowMs)
      else model.pointerLeave(nowMs)
    }
    stepInput.currentTimeMs = currentTimeMs
    stepInput.nowMs = nowMs
    model.step(stepInput)
    sync()
    const frames = stableSkipNow?.frames.length ?? 0
    if (frames > 1) {
      const next = Math.floor(nowMs / stableSkipNow!.frameMs) % frames
      if (next !== stableFrame) stableFrame = next
    }
  }

  /** 键盘（`skipCutscene`）与测试入口：可用时与点击同一条模型路径，返回是否触发了跳过。 */
  export function requestSkip(): boolean {
    if (!shown || !enabled) return false
    const triggered = model.requestSkip(performance.now())
    sync()
    if (triggered) {
      playConfirm()
      onSkip()
    }
    return triggered
  }

  /** E9：点击确认音（官方 `Button.OnClick` 里的 `sampleConfirm.Play()`，`SkipOverlay.cs:428`）。模型只在按钮可用时才返回「触发了」（`:425-426` 的 `!Enabled` 返回 false，
   *  不播），点击、键盘与自动跳过（`SkipWhenReady` 的 `TriggerClick`，`:176`）都走这一条。 */
  function playConfirm(): void {
    uiSounds.play({ sample: 'skipConfirm', tag: `skip-confirm:${kind}` })
  }

  /** 当前读数的副本（模型的快照会被原地改写，不要留引用）。 */
  export function snapshot(): Readonly<SkipOverlaySnapshot> {
    return { ...model.snapshot() }
  }

  function rememberPointer(e: PointerEvent): void {
    if (lastPointer) {
      lastPointer.x = e.clientX
      lastPointer.y = e.clientY
    } else lastPointer = { x: e.clientX, y: e.clientY }
  }

  function onWindowPointerMove(e: PointerEvent): void {
    rememberPointer(e)
    if (pointerBlockedNow) return
    model.pointerMove(e.buttons !== 0, performance.now())
    sync()
  }

  function onWindowPointerOut(e: PointerEvent): void {
    // `relatedTarget === null`：指针离开了文档（不是在元素之间移动）。
    if (e.relatedTarget === null) lastPointer = null
  }

  function onWindowBlur(): void {
    lastPointer = null
  }

  function removePressListeners(): void {
    window.removeEventListener('pointerup', onPressEnd, true)
    window.removeEventListener('pointercancel', onPressEnd, true)
  }

  function onBandPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || pointerBlockedNow || pressPointerId !== null) return
    rememberPointer(e)
    if (!model.pointerDown(performance.now())) return
    sync()
    pressPointerId = e.pointerId
    window.addEventListener('pointerup', onPressEnd, true)
    window.addEventListener('pointercancel', onPressEnd, true)
  }

  function onPressEnd(e: PointerEvent): void {
    if (e.pointerId !== pressPointerId) return
    pressPointerId = null
    removePressListeners()
    const now = performance.now()
    // 官方 `MouseUp` 发给整条按下队列，不看松开时的位置：先收松开动效。
    model.pointerUp(now)
    // 点击要求松开时按钮仍在输入队列里且指针仍命中（`MouseButtonEventManager.cs:154-156`）。取消（`pointercancel`）不算点击。
    const clicked = e.type === 'pointerup' && bandContains(e.clientX, e.clientY) && model.click(now)
    if (e.pointerType !== 'mouse') lastPointer = null
    sync()
    if (clicked) {
      playConfirm()
      onSkip()
    }
  }

  onMount(() => () => {
    removePressListeners()
  })

  const showButton = $derived(enabled && shown && !view.expired)
  /** 按钮在输入队列里（容器 `State == Visible`，`VisibilityContainer.cs:63`）才接收指针；隐藏之后点不到（官方 `:195` 同一帧 `State = Hidden`）。 */
  const acceptsPointer = $derived(!pointerBlocked && view.buttonState === 'visible')
  const barFraction = $derived(Math.min(1, Math.max(0, view.barWidth)))
</script>

<svelte:window onpointermove={onWindowPointerMove} onpointerout={onWindowPointerOut} onblur={onWindowBlur} />

{#if showButton && stableSkip}
  <!-- #198 stable：皮肤的 `play-skip`，见 `stableSkip` 属性的注释。 -->
  {@const frame = stableSkip.frames[stableFrame % stableSkip.frames.length]!}
  <div class="skip-overlay stable" data-testid="skip-overlay" data-kind={kind} data-fade-state={view.fadeState} data-button-state={view.buttonState}>
    <div
      bind:this={bandEl}
      class="stable-skip"
      data-testid="skip-band"
      style:pointer-events={acceptsPointer ? 'auto' : 'none'}
      style:opacity={view.buttonAlpha * view.fadeAlpha}
      use:hoverClickSounds={{ enabled: view.inSkipPeriod, tag: `skip-band:${kind}` }}
      role="presentation"
      onpointerdown={onBandPointerDown}
    >
      <img
        data-testid="skip-button"
        data-stable-frame={stableFrame}
        data-enabled={view.inSkipPeriod}
        src={frame.url}
        alt=""
        draggable="false"
        style:width={stableSdPx(frame.width)}
        style:height={stableSdPx(frame.height)}
      />
    </div>
  </div>
{:else if showButton}
  <div class="skip-overlay" data-testid="skip-overlay" data-kind={kind} data-fade-state={view.fadeState} data-button-state={view.buttonState}>
    <div
      bind:this={bandEl}
      class="band"
      data-testid="skip-band"
      style:pointer-events={acceptsPointer ? 'auto' : 'none'}
      use:hoverClickSounds={{ enabled: view.inSkipPeriod, tag: `skip-band:${kind}` }}
      role="presentation"
      onpointerdown={onBandPointerDown}
    >
      <div class="fade" data-testid="skip-fade" style:opacity={view.buttonAlpha * view.fadeAlpha}>
        <div class="shade" style:background-color={`rgba(0, 0, 0, ${view.backgroundAlpha})`}></div>
        <div
          class="aspect"
          data-testid="skip-button"
          data-enabled={view.inSkipPeriod}
          style:transform={`scale(${view.scale})`}
          style:--skip-hover-mix={view.hoverMix}
          style:--skip-flash-mix={view.flashMix}
        >
          <Triangles variant="v2" width={60} height={60} unit="var(--skip-u)" top="var(--skip-orange-hover)" bottom="var(--skip-orange)" />
          <div class="chevrons" style:gap={`calc(${view.chevronSpacing} * var(--skip-u))`} aria-hidden="true">
            {#each [0, 1, 2] as index (index)}
              <svg viewBox="0 0 15 15" focusable="false"><path d="M4.5 2.25 10.5 7.5 4.5 12.75" /></svg>
            {/each}
          </div>
          <span class="label">SKIP</span>
        </div>
        <div class="remaining" data-testid="skip-remaining" style:width={`${barFraction * 100}%`}></div>
      </div>
    </div>
  </div>
{/if}

<style>
  .skip-overlay {
    /* 一个官方单位的像素（46c）：`SkipOverlay` 在游玩屏的屏幕层里（`Player` 的子节点，`SkipOverlay.cs:77-78` 相对尺寸），
       游玩期间工具栏隐藏（`Player.cs:71` `HideOverlaysOnEnter`），屏幕层扣掉的工具栏偏移为 0（`OsuGame.cs:183`、`:1722`），单位等于外层 s1。 */
    --skip-u: var(--s1);
    --skip-orange: #cca633; /* 官方 `OsuColour.Orange3`（`OsuColour.cs:442`），值写在 osu.Game 的 C# 源码里，可抄 */
    --skip-orange-hover: #f5c73d; /* `Orange3.Lighten(0.2)`：RGB 各乘 1.2 并在 1 处截断（`Color4Extensions.cs:121-131`） */
    position: absolute;
    left: 0;
    right: 0;
    top: 70%;
    height: calc(100 * var(--skip-u));
    transform: translateY(-50%);
    z-index: 8; /* 高于 .hud(5)，低于暂停菜单 / 恢复确认门(20)：官方里 PauseOverlay 在 SkipOverlay 之后加入，盖在它上面 */
    pointer-events: none; /* 带子自己按「按钮在输入队列里」开关；根不接收 */
    font-family: var(--font-family-base, sans-serif);
  }

  .band {
    position: absolute;
    inset: 0;
  }

  /* #198 stable：整屏铺开（根不接指针），图的容器贴右下角，热区至少 44 px。 */
  .skip-overlay.stable {
    top: 0;
    bottom: 0;
    height: auto;
    transform: none;
  }

  .stable-skip {
    position: absolute;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    min-width: 44px;
    min-height: 44px;
    cursor: pointer;
  }

  .stable-skip img {
    display: block;
    max-width: none;
    user-select: none;
    pointer-events: none;
  }

  .fade {
    position: absolute;
    inset: 0;
  }

  .shade {
    position: absolute;
    inset: 0;
  }

  /* 方块：官方 `AspectContainer`，`Height = 0.6` 的带子高 = 60，宽高比 1；`Masking`、`CornerRadius = 15`。`scale` 由模型按时间轴算（OutQuint / OutElastic），CSS 表达不了。 */
  .aspect {
    position: absolute;
    left: 50%;
    top: 50%;
    width: calc(60 * var(--skip-u));
    height: calc(60 * var(--skip-u));
    margin: calc(-30 * var(--skip-u)) 0 0 calc(-30 * var(--skip-u));
    border-radius: calc(15 * var(--skip-u));
    overflow: hidden;
    /* 线性 RGB 里先混悬停色、再混白（模型头注释的还原公式：`((1−h)·常态 + h·悬停)·(1−f) + f·白`）。 */
    background: color-mix(
      in srgb-linear,
      white calc(var(--skip-flash-mix) * 100%),
      color-mix(in srgb-linear, var(--skip-orange-hover) calc(var(--skip-hover-mix) * 100%), var(--skip-orange))
    );
  }

  /* 三个 chevron：中心 y = 0.4 × 60 = 24，水平居中；间距 0 ↔ 5（模型给）。图标 15×15，带阴影 (0, 2)、黑 0.2（框架 `SpriteIcon.cs:73,91`）。 */
  .chevrons {
    position: absolute;
    left: 50%;
    top: calc(24 * var(--skip-u));
    display: flex;
    transform: translate(-50%, -50%);
  }

  .chevrons svg {
    flex: none;
    width: calc(15 * var(--skip-u));
    height: calc(15 * var(--skip-u));
    fill: none;
    stroke: #fff;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-linejoin: round;
    filter: drop-shadow(0 calc(2 * var(--skip-u)) 0 rgba(0, 0, 0, 0.2));
  }

  /* 「SKIP」：12 px Bold，中心 y = 0.7 × 60 = 42；阴影偏移 0.06 × 字号（框架 `SpriteText.cs:194,213`）。 */
  .label {
    position: absolute;
    left: 50%;
    top: calc(42 * var(--skip-u));
    transform: translate(-50%, -50%);
    color: #fff;
    font-size: calc(12 * var(--skip-u));
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    text-shadow: 0 calc(0.72 * var(--skip-u)) 0 rgba(0, 0, 0, 0.2);
  }

  /* 剩余时间条：官方 `Circle`，高 5，`Anchor/Origin = BottomCentre`，`RelativeSizeAxes = X`（`SkipOverlay.cs:95-102`）。颜色是 Orange3，不随悬停变。 */
  .remaining {
    position: absolute;
    left: 50%;
    bottom: 0;
    height: calc(5 * var(--skip-u));
    border-radius: calc(2.5 * var(--skip-u));
    background: var(--skip-orange);
    transform: translateX(-50%);
  }
</style>
