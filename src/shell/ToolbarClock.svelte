<script lang="ts">
  // 118 A-15：工具栏时钟（官方 `ToolbarClock.cs`，在右侧按钮组里排在音乐按钮之后、通知按钮之前，`Toolbar.cs:172-179`；用户按钮本仓没有账号，不做）。
  // 结构照官方：外层内边距 3（`ToolbarButton.PADDING`）里是圆角 6 的悬停层与闪光层，再里面内边距 10、间距 5 的一行「表盘 | 数字时间（下挂运行时长）」（`:45-101`）。
  // 显示模式四档、点一下循环、存设置（`:104-130`、`:148-168`）；12 / 24 小时制跟 `prefer24HourTime`（`:120`）。规则与格式在 `toolbarClock.ts`。
  // 动效：悬停层 200 ms 淡入淡出（`:132-144`，不带缓动）；点击闪光 `FadeOutFromOne(800, OutQuint)`（`:125`）；指针每秒 320 ms OutElastic 转到位（`AnalogClockDisplay.cs:67-87`）。
  // 色值本仓自选（`docs/SPEC.md` §0）：官方秒针与运行时长是 PinkLight，这里用强调色的浅档。
  import { onMount, untrack } from 'svelte'
  import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { animateProp, setProp, tweenTo } from './overlayMotion.ts'
  import { linearEase, outElastic, outQuint } from '../design/officialEasing.ts'
  import { CLOCK_HAND_ROTATE_MS, clockHandAngles, clockModeParts, formatClockTime, formatRuntime, nextClockMode, nextHandRotation, type ToolbarClockMode } from './toolbarClock.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'

  let mode = $state<ToolbarClockMode>(getSetting(SETTINGS_SCHEMA.toolbarClockDisplayMode))
  let use24Hour = $state(getSetting(SETTINGS_SCHEMA.prefer24HourTime))
  let now = $state(new Date())
  const parts = $derived(clockModeParts(mode))
  const timeText = $derived(formatClockTime(now, use24Hour))
  /** 官方 `Clock.CurrentTime`：游戏时钟从启动起走的毫秒数，本仓等价于页面的 `performance.now()`。 */
  let runtimeText = $state(formatRuntime(performance.now()))

  let hoverEl: HTMLSpanElement | null = null
  let flashEl: HTMLSpanElement | null = null
  let hourEl: HTMLSpanElement | null = null
  let minuteEl: HTMLSpanElement | null = null
  let secondEl: HTMLSpanElement | null = null
  const handRotation = new Map<HTMLElement, number>()

  /** 指针转到目标角：跨整圈时先朝前转、再瞬间落回（`nextHandRotation`）。第一次（挂载时）直接落位（官方 `LoadComplete` 里 `FinishTransforms`，`ClockDisplay.cs:13-19`）。 */
  function rotateHand(el: HTMLElement | null, target: number, instant: boolean): void {
    if (!el) return
    const current = handRotation.get(el)
    if (instant || current === undefined) {
      setProp(el, 'rotate', `${target}deg`)
      handRotation.set(el, target)
      return
    }
    const step = nextHandRotation(current, target)
    handRotation.set(el, step.settleTo ?? step.animateTo)
    void tweenTo(el, 'rotate', `${step.animateTo}deg`, CLOCK_HAND_ROTATE_MS, outElastic).then((done) => {
      if (done && step.settleTo !== null) setProp(el, 'rotate', `${step.settleTo}deg`)
    })
  }

  function updateHands(at: Date, instant: boolean): void {
    const a = clockHandAngles(at)
    rotateHand(hourEl, a.hour, instant)
    rotateHand(minuteEl, a.minute, instant)
    rotateHand(secondEl, a.second, instant)
  }

  /** 工具栏此刻是不是在场（没收起）。官方 `Toolbar` 收起时 `FadeOut(500, InQuint)`（`Toolbar.cs:297-298`），Alpha 落到 0 之后 `IsPresent` 为假，
   *  `CompositeDrawable.UpdateSubTree` 不再更新子树（`CompositeDrawable.cs:918`）——时钟的 `Update()`（`ClockDisplay.cs:21-32`）跟着停；再出现的第一次 `Update` 补上落下的秒。
   *  本仓工具栏常驻挂载（169），收起时子树还在，不收住这个定时器就会在隐藏、游玩期间每 100 ms 唤醒一次、每秒转一次指针。 */
  let { active = true }: { active?: boolean } = $props()
  /** 收起的淡出时长（`Toolbar.cs:298`）：Alpha 要等它走完才落到 0，定时器多留这么久再停。 */
  const HIDE_FADE_MS = 500

  // 211：有意只取挂载时 `now` 的秒数（与首次落位的指针同一刻）；之后 `tick()` 自己更新它，不随 `now` 重算。
  let lastSecond = untrack(() => now.getSeconds())
  /** 官方每帧看一次秒数变了没有（`ClockDisplay.cs:21-32`）。这里每 100 ms 看一次：整秒跳变最多晚 100 ms，换来不必每帧唤醒主线程。 */
  function tick(): void {
    const at = new Date()
    if (at.getSeconds() === lastSecond) return
    lastSecond = at.getSeconds()
    now = at
    runtimeText = formatRuntime(performance.now())
    updateHands(at, false)
  }

  onMount(() => {
    updateHands(now, true)
    const unsubMode = subscribeSetting(SETTINGS_SCHEMA.toolbarClockDisplayMode, (v) => (mode = v))
    const unsub24 = subscribeSetting(SETTINGS_SCHEMA.prefer24HourTime, (v) => (use24Hour = v))
    return () => {
      unsubMode()
      unsub24()
    }
  })

  $effect(() => {
    if (!active) return
    tick() // 再出现的第一次 `Update`：补上收起期间落下的秒
    // 191：每 100 ms 的检查在定时器任务里只排一个 rAF，整秒跳变的文字与指针写入落在那一帧的 rAF 回调里。
    // 在定时器任务里直接写，DOM 在两帧之间变脏，下一帧一开头处理悬停就得先把脏布局算掉（`HitTest` 前面一遍 `Layout`，没有脚本栈），
    // 那一帧的 rAF 写入之后帧末再算一遍：整秒落在点 logo 展开的 650 ms 窗口里的那几次，窗口里多一遍布局。
    let tickFrame = 0
    const timer = setInterval(() => {
      if (tickFrame !== 0) return
      tickFrame = requestAnimationFrame(() => {
        tickFrame = 0
        tick()
      })
    }, 100)
    return () => {
      // 淡出期间还在更新；过了淡出时长再停（期间若又出现，旧定时器与新的共用 `lastSecond`，同一秒只落一次）。
      setTimeout(() => clearInterval(timer), HIDE_FADE_MS)
    }
  })

  function handleClick(): void {
    if (flashEl) void animateProp(flashEl, 'opacity', [{ from: '1', to: '0', durationMs: 800, easing: outQuint }])
    setSetting(SETTINGS_SCHEMA.toolbarClockDisplayMode, nextClockMode(mode))
  }

  function hover(on: boolean): void {
    if (hoverEl) void tweenTo(hoverEl, 'opacity', on ? '1' : '0', 200, linearEase)
  }
</script>

<button
  type="button"
  class="toolbar-clock"
  data-testid="toolbar-clock"
  data-mode={mode}
  aria-label={t(ShellStrings.toolbarClockLabel)}
  onclick={handleClick}
  onpointerenter={() => hover(true)}
  onpointerleave={() => hover(false)}
  use:hoverClickSounds={{ tag: 'toolbar-clock' }}
>
  <span class="clock-bg" aria-hidden="true">
    <span class="clock-hover" bind:this={hoverEl}></span>
    <span class="clock-flash" bind:this={flashEl}></span>
  </span>
  <span class="clock-flow">
    <span class="analog" class:is-hidden={!parts.analog} data-testid="toolbar-clock-analog" aria-hidden="true">
      <span class="hand hand-hour" bind:this={hourEl}></span>
      <span class="hand hand-minute" bind:this={minuteEl}></span>
      <span class="hand hand-second" bind:this={secondEl}></span>
      <span class="centre"></span>
    </span>
    <span class="digital" class:is-hidden={!parts.digital}>
      <span class="real-time" data-testid="toolbar-clock-time">{timeText}</span>
      <span class="runtime" class:is-hidden={!parts.runtime} data-testid="toolbar-clock-runtime">
        <span>{t(ShellStrings.toolbarClockRunning)}</span>
        <span class="runtime-value">{runtimeText}</span>
      </span>
    </span>
  </span>
</button>

<style>
  .toolbar-clock {
    position: relative;
    height: 100%;
    padding: calc(var(--s1) * 3);
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-family-base);
    cursor: pointer;
  }

  .clock-bg {
    position: absolute;
    inset: calc(var(--s1) * 3);
    border-radius: calc(var(--s1) * 6);
    overflow: hidden;
    pointer-events: none;
  }

  .clock-hover,
  .clock-flash {
    position: absolute;
    inset: 0;
    opacity: 0;
  }

  .clock-hover {
    background: var(--surface-4);
  }

  /* 官方闪光层是 100/255 的白、相加混合（`ToolbarClock.cs:69-75`）：层本身从 1 淡到 0，颜色的那份透明度画在伪元素上。 */
  .clock-flash::before {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--text-primary);
    opacity: 0.39;
    mix-blend-mode: plus-lighter;
  }

  .clock-flow {
    position: relative;
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 5);
    height: 100%;
    padding: 0 calc(var(--s1) * 10);
  }

  .is-hidden {
    display: none !important;
  }

  /* 表盘 22、边框 2（`AnalogClockDisplay.cs:28-44`）。 */
  .analog {
    position: relative;
    flex: none;
    width: calc(var(--s1) * 22);
    height: calc(var(--s1) * 22);
    border: calc(var(--s1) * 2) solid var(--text-primary);
    border-radius: 50%;
    box-sizing: border-box;
  }

  /* 指针：以表盘中心为转轴，0° 指向 3 点钟（官方 `rotation = fraction × 360 − 90`）。时针长 0.34、分针 0.48、粗 2.4，转轴偏移半个粗细（`:139-169`）；
   * 秒针长 0.66、粗 2.4 × 0.7，转轴在它自身 2 倍粗细处（`:114-137`）。长度按表盘外径算（官方 `RelativeSizeAxes.X` 相对 22 的表盘）。 */
  .hand {
    position: absolute;
    left: 50%;
    top: 50%;
    border-radius: 999px;
    background: var(--text-primary);
  }

  .hand-hour,
  .hand-minute {
    height: calc(var(--s1) * 2.4);
    margin: calc(var(--s1) * -1.2) 0 0 calc(var(--s1) * -1.2);
    transform-origin: calc(var(--s1) * 1.2) 50%;
    box-shadow: 0 0 0 calc(var(--s1) * 0.35) var(--surface-2);
  }

  .hand-hour {
    width: calc(var(--s1) * 22 * 0.34);
  }

  .hand-minute {
    width: calc(var(--s1) * 22 * 0.48);
  }

  .hand-second {
    width: calc(var(--s1) * 22 * 0.66);
    height: calc(var(--s1) * 1.68);
    margin: calc(var(--s1) * -0.84) 0 0 calc(var(--s1) * -3.36);
    transform-origin: calc(var(--s1) * 3.36) 50%;
    background: var(--accent-subtle);
  }

  .centre {
    position: absolute;
    left: 50%;
    top: 50%;
    width: calc(var(--s1) * 2.4);
    height: calc(var(--s1) * 2.4);
    margin: calc(var(--s1) * -1.2) 0 0 calc(var(--s1) * -1.2);
    border-radius: 50%;
    background: var(--accent-subtle);
    box-shadow: 0 0 0 calc(var(--s1) * 0.36) var(--text-primary);
  }

  /* 数字时间：缺省字号 16、等宽数字、字距 −1.5；运行时长在它下面 14 单位处，字号 10、半粗、字距 2（`DigitalClockDisplay.cs:62-90`）。 */
  .digital {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    line-height: 1;
  }

  .real-time {
    font-size: calc(var(--s1) * 16);
    font-variant-numeric: tabular-nums;
    letter-spacing: calc(var(--s1) * -0.5);
    white-space: nowrap;
  }

  .runtime {
    display: flex;
    gap: calc(var(--s1) * 2);
    margin-top: calc(var(--s1) * 0);
    font-size: calc(var(--s1) * 10);
    font-weight: 600;
    color: var(--accent-subtle);
    white-space: nowrap;
  }

  .runtime-value {
    font-variant-numeric: tabular-nums;
  }
</style>
