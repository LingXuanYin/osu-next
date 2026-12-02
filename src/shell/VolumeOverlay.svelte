<script lang="ts">
  // 38f：音量浮层（官方 `osu.Game/Overlays/VolumeOverlay.cs` + `Volume/VolumeMeter.cs` + `Volume/MasterVolumeMeter.cs`，
  // `$OW_REF_ROOT/osu` @ `pinned-b11b274d`；条的顺序、数量与尺寸取 `latest-20261126`，见下）。逻辑（显示、选中、自动收起、加速、静音）全在 `volumeControl.ts` 的控制器里，
  // 本组件只画它的状态、把鼠标交互交回控制器。结构照官方，像素自绘：
  //   · 左侧竖排、垂直居中（`VolumeOverlay.cs:44-67`）：整条高度的横向渐变底（左黑 0.75 → 右透明，宽 300，:38-43），
  //     四条音量条自上而下 Master → Music → Effect → Hitsound（latest `VolumeOverlay.cs:77-80`；pinned 是 Effect → Master → Music，:70-83），条间距 10、左边距 10（:53-58）。
  //   · 一条音量条（`VolumeMeter.cs:79-241`）：圆环式——圆盘 + 270° 的进度弧（`progress_start_radius = 0.75`，弧从正下方起顺时针到正右方，
  //     `volumeCircle.Rotation = 180`、`Progress = volume × 0.75`，:129-158、:278-279），圆心是数值（字号 = 0.16 × 圆盘直径，:226；
  //     ≥ 0.995 显示 "MAX"，:267-269）；圆盘右侧 10 处是名字标签（高 20、圆角 10、最小宽 120，:196-224）。圆盘直径：Master 140，其余三条 100（latest `:77-80`；pinned 是 Master 150、其余 125）。
  //   · 选中态（:408-425）：放大 1.04、发光，500 ms OutExpo；悬停到哪条就选中哪条（:394-404）。
  //   · Master 条的静音按钮（`MasterVolumeMeter.cs:40-48`，`MuteButton.cs:85-86`）：圆盘中心水平居中、垂直偏下 0.23 × 直径；静音时 12、否则 16 的图标。
  //   · 数值与进度弧的变化 400 ms OutQuint（`VolumeMeter.cs:246`）。
  //   · 出现 / 收起各淡 100 ms（`VolumeOverlay.cs:156-167`）；1000 ms 后自动收起，悬停在条上时不收（:188-198）。
  // 交互：条上滚轮调这一条（:388-392）；条上拖动调这一条（:339-355）。
  //
  // 缩放（64）：官方浮层在外层 `ScalingContainer(ScalingMode.Everything)` 里（`OsuGame.cs:1141-1149` 的 `leftFloatingOverlayContent`、:1195），
  // 所以上面写的每个长度都是「官方单位数 × `--s1`」（`calc(var(--s1) * N)`，`--s1` = min(W/1024, H/768)，`design/screenUnits.ts` 写在 `:root`，
  // 与设置抽屉同一个单位），拖动位移也按外层单位算（屏上 CSS 像素 ÷ s1；满量程 200 单位，`VolumeMeter.cs:345-355`）。
  // 已知偏离：静音钮的键盘焦点环保持 CSS 像素（无障碍用，官方没有这个元素）。
  //
  // 声音（44 段 E，规则与官方出处在 `volumeSounds.ts`）：刻度音在补间每帧显示整数变化时试响（30 ms 严格节流、音高随音量、0 与 100 再降 0.5）；
  // 悬停音在条变成选中时播（button 集的悬停样本）。
  // 输入的穿透：根元素 `pointer-events: none`，只有四条音量条接收鼠标——官方浮层的渐变底不处理点击（只有 `OnHover` 返回 true 吃掉悬停），
  // 本仓让渐变底完全穿透，不挡住下面的屏幕。
  import { onMount } from 'svelte'
  import { quintOut } from 'svelte/easing'
  import { screenUnits } from '../design/screenUnits.ts'
  import Icon from './Icon.svelte'
  import { VOLUME_METER_ORDER, displayText, wheelScrollDelta, type VolumeController, type VolumeMeterId } from './volumeControl.ts'
  import { VolumeMeterSounds, shouldPlayVolumeHover } from './volumeSounds.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import type { Message } from '../i18n/core.ts'
  import { t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'

  let { controller }: { controller: VolumeController } = $props()

  /** `name` 是文案条目、不是已翻译的字符串：模块加载时语言可能还没定，渲染时再 `t()`。`size` 是圆盘直径，单位是外层单位（`calc(var(--s1) * size)`，不是 px）。 */
  const METERS: Readonly<Record<VolumeMeterId, { name: Message; size: number }>> = {
    master: { name: ShellStrings.volumeMaster, size: 140 },
    music: { name: ShellStrings.volumeMusic, size: 100 },
    effect: { name: ShellStrings.volumeEffect, size: 100 },
    hitsound: { name: ShellStrings.volumeHitsound, size: 100 },
  }

  /** 进度弧占整圈的比例（`progress_start_radius = 0.75`：`Progress = volume × 0.75`）。 */
  const ARC_FRACTION = 0.75
  /** 圆环的几何（viewBox 100 的单位）：内圈半径 37.5（= 0.75 / 2 × 100），环宽 3（= `progress_size` 0.03 × 100）。 */
  const RING_RADIUS = 39
  const RING_WIDTH = 3
  const RING_LENGTH = 2 * Math.PI * RING_RADIUS
  /** 数值与进度弧的补间时长（`VolumeMeter.cs:246`）。 */
  const TWEEN_MS = 400

  function read() {
    return {
      overlay: controller.overlay(),
      muted: controller.muted(),
      volume: {
        master: controller.volumeOf('master'),
        music: controller.volumeOf('music'),
        effect: controller.volumeOf('effect'),
        hitsound: controller.volumeOf('hitsound'),
      } as Record<VolumeMeterId, number>,
    }
  }

  let snapshot = $state(read())
  /** 补间中显示的值（0..1）；`snapshot.volume` 是目标值。 */
  let shown = $state<Record<VolumeMeterId, number>>({ ...read().volume })

  const tweens: Partial<Record<VolumeMeterId, { from: number; to: number; start: number }>> = {}
  let tweenFrame = 0

  // 44 段 E：每条各自的刻度音状态（官方每个 `VolumeMeter` 各有自己的时间戳）；上一次被选中的条（`null` = 还没有条被选中过，官方初始全是未选中）。
  const meterSounds: Record<VolumeMeterId, VolumeMeterSounds> = {
    master: new VolumeMeterSounds(uiSounds, shown.master),
    music: new VolumeMeterSounds(uiSounds, shown.music),
    effect: new VolumeMeterSounds(uiSounds, shown.effect),
    hitsound: new VolumeMeterSounds(uiSounds, shown.hitsound),
  }
  let lastSelected: VolumeMeterId | null = null

  function stepTweens(now: number): void {
    let active = false
    for (const id of VOLUME_METER_ORDER) {
      const tween = tweens[id]
      if (!tween) continue
      const t = Math.min(1, (now - tween.start) / TWEEN_MS)
      shown[id] = tween.from + (tween.to - tween.from) * quintOut(t)
      meterSounds[id].onDisplay(shown[id])
      if (t < 1) active = true
      else delete tweens[id]
    }
    tweenFrame = active ? requestAnimationFrame(stepTweens) : 0
  }

  function retarget(): void {
    const now = performance.now()
    for (const id of VOLUME_METER_ORDER) {
      const target = snapshot.volume[id]
      const current = tweens[id]?.to ?? shown[id]
      if (target === current) continue
      tweens[id] = { from: shown[id], to: target, start: now }
    }
    if (tweenFrame === 0 && Object.keys(tweens).length > 0) tweenFrame = requestAnimationFrame(stepTweens)
  }

  onMount(() => {
    const unsubscribe = controller.subscribe(() => {
      snapshot = read()
      retarget()
      // 官方 `VolumeMeter.State` 变成 Selected 才响（鼠标悬停、键盘切换、浮层出现时选中主音量都算）；隐藏期间选中状态保持，不重复响。
      if (snapshot.overlay.visible && shouldPlayVolumeHover(lastSelected, snapshot.overlay.selected)) {
        lastSelected = snapshot.overlay.selected
        meterSounds[lastSelected].hover()
      }
    })
    return () => {
      unsubscribe()
      cancelAnimationFrame(tweenFrame)
    }
  })

  // 自动收起：按控制器给的 `hideAtMs` 定时，到点交回 `tick`（官方 `Delay(1000)` 的回调，悬停中不收由控制器判断）。
  $effect(() => {
    if (snapshot.overlay.hideAtMs === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = (): void => {
      const hideAtMs = controller.overlay().hideAtMs
      if (hideAtMs === null) return
      timer = setTimeout(() => {
        controller.tick(performance.now())
        arm() // 定时器偶尔早到一点点：`tick` 没动作、计划还在，就再等。
      }, Math.max(0, hideAtMs - performance.now()) + 4)
    }
    arm()
    return () => clearTimeout(timer)
  })

  const visible = $derived(snapshot.overlay.visible)

  // ---- 鼠标：悬停选中、条上滚轮、条上拖动 ----
  function onMeterEnter(id: VolumeMeterId): void {
    controller.selectMeter(id)
  }

  function onMeterWheel(e: WheelEvent, id: VolumeMeterId): void {
    const { scrollDeltaY, isPrecise } = wheelScrollDelta(e.deltaY, e.deltaMode)
    if (scrollDeltaY === 0) return
    e.preventDefault()
    e.stopPropagation() // 官方 `VolumeMeter.OnScroll` 返回 true：不再往外冒（App 的全局滚轮不重复处理）。
    controller.adjustMeterFromWheel(id, scrollDeltaY, isPrecise, performance.now())
  }

  let dragging: { id: VolumeMeterId; pointerId: number; lastY: number } | null = null

  function onMeterPointerDown(e: PointerEvent, id: VolumeMeterId): void {
    if (e.button !== 0) return
    if ((e.target as Element | null)?.closest('.vm-mute')) return // 静音按钮自己的点击
    dragging = { id, pointerId: e.pointerId, lastY: e.clientY }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    controller.dragStart(id)
    e.preventDefault()
  }

  function onMeterPointerMove(e: PointerEvent, id: VolumeMeterId): void {
    controller.mouseMoved(performance.now())
    if (!dragging || dragging.id !== id || dragging.pointerId !== e.pointerId) return
    // 官方的拖动位移在浮层的本地坐标里（外层单位，`VolumeMeter.cs:345-355`）；屏上的 CSS 像素除以 s1（同一份 `screenUnits`，输入与全局写入方相同）才是单位。
    const dy = (e.clientY - dragging.lastY) / screenUnits(window.innerWidth, window.innerHeight).s1
    dragging.lastY = e.clientY
    controller.dragBy(id, dy, performance.now())
  }

  function onMeterPointerUp(e: PointerEvent): void {
    if (dragging?.pointerId === e.pointerId) dragging = null
  }

  function toggleMute(): void {
    controller.handleAction('toggleMute', false, performance.now())
  }

  function arcOf(volume: number): string {
    return `${(ARC_FRACTION * RING_LENGTH * Math.min(1, Math.max(0, volume))).toFixed(3)} ${RING_LENGTH.toFixed(3)}`
  }
  const TRACK_ARC = `${(ARC_FRACTION * RING_LENGTH).toFixed(3)} ${RING_LENGTH.toFixed(3)}`
</script>

<div
  class="volume-overlay"
  data-testid="volume-overlay"
  data-visible={visible ? 'true' : 'false'}
  data-selected={snapshot.overlay.selected}
  data-muted={snapshot.muted ? 'true' : 'false'}
  role="group"
  aria-label={t(ShellStrings.volumeTitle)}
  inert={!visible}
>
  <div class="vo-backdrop" data-testid="volume-backdrop" aria-hidden="true"></div>
  <!-- 悬停只用来暂停自动收起（官方 `VolumeOverlay.cs` 的 `OnHover` / `OnHoverLost`），本身不是控件，没有语义。 -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="vo-flow" data-testid="volume-flow" onpointerenter={() => controller.hoverEnter(performance.now())} onpointerleave={() => controller.hoverLeave(performance.now())}>
    {#each VOLUME_METER_ORDER as id (id)}
      {@const meter = METERS[id]}
      {@const volume = snapshot.volume[id]}
      {@const isMax = displayText(volume) === 'MAX'}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="vm"
        class:vm-master={id === 'master'}
        class:vm-selected={snapshot.overlay.selected === id}
        style="--vm-size: calc(var(--s1) * {meter.size});"
        data-testid="volume-meter-{id}"
        data-selected={snapshot.overlay.selected === id ? 'true' : 'false'}
        data-value={displayText(volume)}
        role="meter"
        aria-label={t(meter.name)}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={Math.round(volume * 100)}
        onpointerenter={() => onMeterEnter(id)}
        onwheel={(e) => onMeterWheel(e, id)}
        onpointerdown={(e) => onMeterPointerDown(e, id)}
        onpointermove={(e) => onMeterPointerMove(e, id)}
        onpointerup={onMeterPointerUp}
        onpointercancel={onMeterPointerUp}
      >
        <div class="vm-dial" data-testid="volume-meter-dial-{id}">
          <svg class="vm-ring" viewBox="0 0 100 100" aria-hidden="true">
            <circle class="vm-track" cx="50" cy="50" r={RING_RADIUS} stroke-width={RING_WIDTH} stroke-dasharray={TRACK_ARC} />
            <circle class="vm-fill" class:vm-fill-max={isMax} cx="50" cy="50" r={RING_RADIUS} stroke-width={RING_WIDTH} stroke-dasharray={arcOf(shown[id])} />
          </svg>
          <span class="vm-value" class:vm-value-max={isMax} data-testid="volume-meter-value-{id}">{displayText(shown[id])}</span>
          {#if id === 'master'}
            <button
              type="button"
              class="vm-mute"
              class:vm-mute-on={snapshot.muted}
              aria-label={t(ShellStrings.volumeMute)}
              aria-pressed={snapshot.muted}
              data-testid="volume-mute-toggle"
              onclick={toggleMute}
            >
              <Icon name={snapshot.muted ? 'volume-mute' : 'volume-up'} />
            </button>
          {/if}
        </div>
        <div class="vm-label" data-testid="volume-meter-label-{id}">{t(meter.name)}</div>
      </div>
    {/each}
  </div>
</div>

<style>
  /* 根：贴左、占满高度（`VolumeOverlay.cs:36-37` `RelativeSizeAxes = Y`）。z-index 64：在通知托盘（60）之上、FPS 表（70）之下
   * （官方它们都在最上层的浮层容器里，音量浮层与提示条比通知更靠上）。 */
  .volume-overlay {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 64;
    display: flex;
    align-items: center;
    pointer-events: none;
    opacity: 1;
    /* 出现、收起各 100 ms（`VolumeOverlay.cs:156-167`）。收起后 `visibility` 在淡出结束时才变 hidden，让键盘与读屏拿不到看不见的静音按钮。 */
    transition:
      opacity 100ms linear,
      visibility 0s linear 0s;
  }
  .volume-overlay[data-visible='false'] {
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 100ms linear,
      visibility 0s linear 100ms;
  }

  /* 渐变底：宽 300，左黑 0.75 → 右透明（`VolumeOverlay.cs:47-52`）。装饰，不接收输入。 */
  .vo-backdrop {
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(var(--s1) * 300);
    background: linear-gradient(to right, hsl(0 0% 0% / 0.75), hsl(0 0% 0% / 0));
  }

  .vo-flow {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 10);
    margin-left: calc(var(--s1) * 10);
    pointer-events: auto;
  }

  /* 一条音量条。圆盘在左，名字标签在右（圆盘右侧 10，垂直居中，`VolumeMeter.cs:196-224`）。 */
  .vm {
    --vm-colour: var(--volume-meter-colour);
    --vm-size: calc(var(--s1) * 100);
    position: relative;
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 10);
    width: fit-content;
    user-select: none;
    touch-action: none;
    cursor: ns-resize;
    transform-origin: left center;
    /* 选中态的放大 500 ms OutExpo（`VolumeMeter.cs:408-425`）。 */
    transition: transform 500ms var(--ease-out-expo, cubic-bezier(0.19, 1, 0.22, 1));
  }
  .vm-master {
    --vm-colour: var(--volume-meter-master-colour);
  }
  .vm-selected {
    transform: scale(1.04);
  }

  .vm-dial {
    position: relative;
    flex: none;
    width: var(--vm-size);
    height: var(--vm-size);
    border-radius: 50%;
    background: var(--gray-800);
    transition: box-shadow 500ms var(--ease-out-expo, cubic-bezier(0.19, 1, 0.22, 1));
  }
  /* 选中的发光：`meterColour` 0.1 不透明度、半径 10（`VolumeMeter.cs:164-176`）。 */
  .vm-selected .vm-dial {
    box-shadow: 0 0 calc(var(--s1) * 10) calc(var(--s1) * 2) color-mix(in srgb, var(--vm-colour) 22%, transparent);
  }

  .vm-ring {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    fill: none;
  }
  /* SVG 的描边默认从 3 点钟顺时针；官方弧从 6 点钟顺时针（`Rotation = 180`），所以整体转 90°。 */
  .vm-track,
  .vm-fill {
    transform: rotate(90deg);
    transform-origin: 50px 50px;
    stroke-linecap: butt;
  }
  /* 环轨压在 `--gray-800` 的表盘上，取 `--gray-500`（3.75:1）；旧的 `--gray-700` 只有 1.10:1，轨道几乎看不见（`graySeparation.test.mts` 钉住）。 */
  .vm-track {
    stroke: var(--gray-500);
  }
  .vm-fill {
    stroke: var(--vm-colour);
  }
  .vm-fill-max {
    filter: drop-shadow(0 0 calc(var(--s1) * 4) var(--vm-colour));
  }

  /* 圆心的数值：字号 0.16 × 直径（`VolumeMeter.cs:226`）；MAX 时发光（:267-272）。 */
  .vm-value {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: calc(var(--vm-size) * 0.16);
    font-weight: var(--font-weight-semibold, 600);
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
    pointer-events: none;
  }
  .vm-value-max {
    color: var(--vm-colour);
    text-shadow: 0 0 calc(var(--s1) * 8) var(--vm-colour);
  }

  /* 名字标签：高 20、圆角 10、最小宽 120，左右各 32 的内边距，字号 16 粗体（`VolumeMeter.cs:39`、:215-240；默认字号 `OsuFont.cs:16`）。 */
  .vm-label {
    box-sizing: border-box;
    min-width: calc(var(--s1) * 120);
    height: calc(var(--s1) * 20);
    padding: 0 calc(var(--s1) * 32);
    border-radius: calc(var(--s1) * 10);
    display: grid;
    place-items: center;
    white-space: nowrap;
    font-size: calc(var(--s1) * 16);
    font-weight: var(--font-weight-bold, 700);
    line-height: 1;
    color: var(--text-primary);
    background: var(--gray-800);
  }

  /* 静音按钮：圆盘中心水平居中、垂直偏下 0.23 × 直径（`MasterVolumeMeter.cs:44-45`）。30 × 30 的深色圆（`MuteButton.cs:35-36`、:56 `BackgroundColour = Gray1`），
   * 3 px 描边平时与底同色、悬停 500 ms OutQuint 变成浅粉（`:58-59`、:86-95）；图标 16、静音时换成「静音」图标并缩到 12、右留 2（`:86-92`），不变色。 */
  .vm-mute {
    --vm-mute-bg: var(--surface-2);
    position: absolute;
    left: 50%;
    top: calc(50% + var(--vm-size) * 0.23);
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: calc(var(--s1) * 30);
    height: calc(var(--s1) * 30);
    padding: 0;
    border: calc(var(--s1) * 3) solid var(--vm-mute-bg);
    border-radius: 50%;
    background: var(--vm-mute-bg);
    color: var(--text-primary);
    font-size: calc(var(--s1) * 16);
    cursor: pointer;
    transition: border-color 500ms var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1));
  }
  .vm-mute-on {
    padding-right: calc(var(--s1) * 2);
    font-size: calc(var(--s1) * 12);
  }
  .vm-mute:hover {
    border-color: color-mix(in srgb, var(--vm-colour) 55%, white);
  }
  .vm-mute:focus-visible {
    outline: 2px solid var(--focus-ring, currentColor);
    outline-offset: 1px;
  }
</style>
