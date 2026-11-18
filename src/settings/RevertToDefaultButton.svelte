<script lang="ts">
  // 32f：设置条目的单条「恢复默认」按钮。设置页、过渡屏右栏（回放面板共用）、改键行都是这一个组件，样式参数选官方两套按钮之一
  // （票面裁定 1：判定与点击只有一份，几何与禁用表现按样式分开；判定、过渡曲线、时长全在 `revertToDefault.ts`，状态机在 `revertMotion.ts`，这里只画）：
  //   settings —— 官方 `SettingsRevertToDefaultButton`（`SettingsItemV2.cs:55-60`）：叠在条目控件右上角、宽 28，不等于缺省且没禁用才显示；显示时从控件右缘后面
  //               滑出（X 到 WIDTH − 10，200 ms OutElasticQuarter），隐藏时 120 ms OutExpo 缩回再消失；悬停只换色（300 ms OutQuint）。
  //   player   —— 官方 `RevertToDefaultButton`（`SettingsItem.cs:197-200`）：条目左侧 20 px 槽里的 14 px 圆；等于缺省淡到 0、禁用淡到 0.2、其余淡到 1，
  //               显示时图标从 150° / 0.7 转回、放大回来；悬停放大 1.2、图标转 −40°。
  // 定位由父元素给：父元素要 `position: relative`；设置页样式的按钮挂在父元素右缘外（`left: 100%` 起的 22 单位裁剪窗里，按钮在窗里从 −28 起算：
  // 官方控件是不透明的、按钮的 10 单位藏在它后面，本仓的行没有底色，所以用裁剪窗代替遮挡）；右栏样式挂在父元素左上角的 20 单位槽里。
  // 尺寸单位（49y）：settings 样式只用在设置抽屉里（官方设置面板在外层缩放里，`OsuGame.cs:1147`、`:1227`），几何与位移一律乘 `--s1`；
  // player 样式乘 `--loader-u`（过渡屏），没有它的地方回落 1 px。
  //
  // 运动：模型在 `revertMotion.ts`，这里在状态变化的那一刻把它按 4 ms 取样成 Web Animations 关键帧（线性插值）写进 DOM，只动 transform 与 opacity。
  // 这样曲线只有一份出处（`revertToDefault.ts`），打断时从当前值接着走（模型保证），端到端测试也能把动画定格到任意时刻读样。
  // 悬停换色用两层叠放：静止色在下，悬停色在上、不透明度 = 换色进度。
  //
  // 默认值外的偏离：原生 `<button>`，可以 Tab 到、回车与空格能点（官方 Clickable 不进 Tab 序）。
  // 声音（44 段 E，D382）：官方 `SettingsRevertToDefaultButton : OsuClickableContainer`，悬停加点击、缺省样本集（`SettingsRevertToDefaultButton.cs:16`）；player 样式禁用时悬停不响、点击响禁用样本。
  // 设置页的委托 action（`settingSounds.ts`）见 `data-ui-sounds="own"` 就跳过，所以这里自己挂，设置页与右栏两处共用。
  import { onDestroy, untrack } from 'svelte'
  import { animateNow } from '../design/animateNow.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { t } from '../i18n/index.ts'
  import { SettingsScreenStrings } from '../i18n/strings/settingsScreen.ts'
  import { revertButtonState } from './revertToDefault.ts'
  import {
    initialPlayerMotion,
    initialSettingsHover,
    initialSettingsMotion,
    playerMotionAt,
    playerSync,
    retargetSettings,
    retargetSettingsHover,
    sampleFrames,
    settingsHoverAt,
    settingsMotionAt,
    type PlayerMotion,
    type SettingsHover,
    type SettingsMotion,
  } from './revertMotion.ts'

  interface Props {
    variant: 'settings' | 'player'
    /** 值等于缺省（数值已按精度判过）。 */
    atDefault: boolean
    /** 条目被禁用（官方 `Current.Disabled`）：settings 样式隐藏，player 样式淡到 0.2 且点不动。 */
    disabled?: boolean
    onRevert: () => void
    label?: string
    testid?: string
    /** 槽的高度（CSS 长度）。settings 缺省随父元素；player 缺省随父元素，右栏滑条传标签行的高度（官方槽高 = 标签高，`SettingsItem.cs:240-243`）。 */
    slotHeight?: string
  }
  let { variant, atDefault, disabled = false, onRevert, label: labelOverride, testid = 'revert-to-default', slotHeight }: Props = $props()
  /** 缺省文字是官方 `CommonStrings.RevertToDefault`，随界面语言走。 */
  const label = $derived(labelOverride ?? t(SettingsScreenStrings.revertToDefault))

  const target = $derived(revertButtonState(variant, atDefault, disabled))

  let buttonEl: HTMLButtonElement | undefined = $state()
  let iconEl: HTMLSpanElement | undefined = $state()
  let hoverBgEl: HTMLSpanElement | undefined = $state()
  let hoverIconEl: HTMLSpanElement | undefined = $state()

  // 模型是时间线，不是界面状态：读写都在事件里，不进 Svelte 的响应式。
  let settingsMotion: SettingsMotion | undefined
  let settingsHover: SettingsHover = initialSettingsHover()
  let playerMotion: PlayerMotion | undefined
  let hovered = false
  const animations = new Map<string, Animation>()

  const SETTINGS_MOTION_MS = 200
  const SETTINGS_HOVER_MS = 300
  /** 右栏里最长的一段是悬停的旋转 500 ms（`RevertToDefaultButton.cs:145`）。 */
  const PLAYER_MOTION_MS = 500

  function play(key: string, el: HTMLElement | undefined, durationMs: number, frameAt: (elapsedMs: number) => Keyframe): void {
    if (!el) return
    animations.get(key)?.cancel()
    const keyframes = sampleFrames(durationMs, frameAt).map(({ offset, frame }) => ({ ...frame, offset }))
    // 216：创建即起步（`animateNow`，补成向前也填充）：官方变换在调度那次 `Update` 起步；起点之前没有填充时，这几帧露出的是上面先写好的「走完之后的静止值」，
    // 按钮会先以终态闪一帧再从起点走。
    animations.set(key, animateNow(el, keyframes, { duration: durationMs, easing: 'linear', fill: 'forwards' }))
  }

  // ---- 把模型的读数写进 DOM（先写走完之后的静止值，再起动画；动画被取消时元素停在静止值上） ----

  function settingsStyle(x: number, opacity: number): Keyframe {
    return { transform: `translateX(calc(var(--s1) * ${x}))`, opacity }
  }

  function paintSettings(): void {
    if (!buttonEl || !hoverBgEl || !hoverIconEl || !settingsMotion) return
    const rest = settingsMotionAt(settingsMotion, Infinity)
    buttonEl.style.transform = `translateX(calc(var(--s1) * ${rest.x}))`
    buttonEl.style.opacity = String(rest.opacity)
    const progress = settingsHoverAt(settingsHover, Infinity)
    hoverBgEl.style.opacity = String(progress)
    hoverIconEl.style.opacity = String(progress)
  }

  function playSettings(m: SettingsMotion, nowMs: number): void {
    play('motion', buttonEl, SETTINGS_MOTION_MS, (e) => {
      const f = settingsMotionAt(m, nowMs + e)
      return settingsStyle(f.x, f.opacity)
    })
  }

  function playSettingsHover(h: SettingsHover, nowMs: number): void {
    for (const [key, el] of [['hover-bg', hoverBgEl], ['hover-icon', hoverIconEl]] as const) {
      play(key, el, SETTINGS_HOVER_MS, (e) => ({ opacity: settingsHoverAt(h, nowMs + e) }))
    }
  }

  function paintPlayer(): void {
    if (!buttonEl || !iconEl || !hoverBgEl || !hoverIconEl || !playerMotion) return
    const rest = playerMotionAt(playerMotion, Infinity)
    buttonEl.style.transform = `scale(${rest.buttonScale})`
    buttonEl.style.opacity = String(rest.alpha)
    iconEl.style.transform = `rotate(${rest.iconRotation}deg) scale(${rest.iconScale})`
    hoverBgEl.style.opacity = String(rest.hoverProgress)
    hoverIconEl.style.opacity = String(rest.hoverProgress)
  }

  function playPlayer(m: PlayerMotion, nowMs: number): void {
    play('motion', buttonEl, PLAYER_MOTION_MS, (e) => {
      const f = playerMotionAt(m, nowMs + e)
      return { transform: `scale(${f.buttonScale})`, opacity: f.alpha }
    })
    play('icon', iconEl, PLAYER_MOTION_MS, (e) => {
      const f = playerMotionAt(m, nowMs + e)
      return { transform: `rotate(${f.iconRotation}deg) scale(${f.iconScale})` }
    })
    for (const [key, el] of [['hover-bg', hoverBgEl], ['hover-icon', hoverIconEl]] as const) {
      play(key, el, PLAYER_MOTION_MS, (e) => ({ opacity: playerMotionAt(m, nowMs + e).hoverProgress }))
    }
  }

  // ---- 外部状态变了 / 指针进出 ----

  function sync(): void {
    const now = performance.now()
    // 看不见的按钮收不到位置输入（官方 alpha 为 0 时 IsPresent 为假）：悬停就此结束。
    if (!target.shown) hovered = false
    if (variant === 'settings') {
      if (!settingsMotion) {
        settingsMotion = initialSettingsMotion(target.shown)
        paintSettings()
        return
      }
      const next = retargetSettings(settingsMotion, target.shown, now)
      const nextHover = retargetSettingsHover(settingsHover, hovered, now)
      if (next !== settingsMotion) {
        settingsMotion = next
        paintSettings()
        playSettings(next, now)
      }
      if (nextHover !== settingsHover) {
        settingsHover = nextHover
        paintSettings()
        playSettingsHover(nextHover, now)
      }
      return
    }
    const input = { atDefault, disabled, hovered }
    if (!playerMotion) {
      playerMotion = initialPlayerMotion(input)
      paintPlayer()
      return
    }
    const next = playerSync(playerMotion, input, now)
    if (next === playerMotion) return
    playerMotion = next
    paintPlayer()
    playPlayer(next, now)
  }

  $effect(() => {
    // 依赖：显示状态相关的三个输入。`sync` 本身读的 DOM 与模型不是响应式依赖。
    void [atDefault, disabled, variant]
    untrack(sync)
  })

  function setHovered(value: boolean): void {
    hovered = value
    sync()
  }

  function click(): void {
    if (target.clickable) onRevert()
  }

  onDestroy(() => {
    for (const animation of animations.values()) animation.cancel()
  })
</script>

{#snippet glyph()}
  <svg class="rtd-glyph" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <path class="rtd-arc" d="M2.09 3.12 A3.8 3.8 0 1 1 3.02 8.41" />
    <path class="rtd-head" d="M0.7 2.14 L3.48 4.1 L0.83 4.92 Z" />
  </svg>
{/snippet}

<span class="rtd-slot rtd-slot-{variant}" style:height={slotHeight} inert={!target.shown}>
  <button
    type="button"
    class="rtd rtd-{variant}"
    bind:this={buttonEl}
    disabled={variant === 'player' && disabled}
    aria-label={label}
    title={label}
    data-testid={testid}
    data-ui-sounds="own"
    data-state={target.shown ? (disabled ? 'disabled' : 'shown') : 'hidden'}
    use:hoverClickSounds={{ set: 'default', enabled: !(variant === 'player' && disabled), tag: `revert:${testid}` }}
    onpointerenter={() => setHovered(true)}
    onpointerleave={() => setHovered(false)}
    onclick={click}
  >
    <span class="rtd-bg"></span>
    <span class="rtd-bg rtd-bg-hover" bind:this={hoverBgEl}></span>
    <span class="rtd-icon" bind:this={iconEl}>
      <span class="rtd-icon-layer rtd-icon-rest">{@render glyph()}</span>
      <span class="rtd-icon-layer rtd-icon-hover" bind:this={hoverIconEl}>{@render glyph()}</span>
    </span>
  </button>
</span>

<style>
  .rtd-slot {
    position: absolute;
    top: 0;
  }

  /* settings：裁剪窗从父元素右缘起，宽 = 内容列右内边距，官方 `CONTENT_PADDING.Right = 22`（`SettingsPanel.cs:35`，注释写明就是给这个按钮留的地方）。
     49y：窗与按钮一起按 s1 缩放，不封顶。按钮最远到 X = 18 加弹性过冲（OutElasticQuarter 峰值 1.0322 ⇒ 18.58 单位）< 22，过冲不被裁；
     窗也不越出内容列，不撑出横向滚动条。（46c 时按钮不缩、窗封顶在 min(24 px, 22·s1)，s1 < 0.845 时窗比 18.58 px 窄、裁掉过冲。） */
  .rtd-slot-settings {
    bottom: 0;
    left: 100%;
    width: calc(var(--s1) * 22);
    overflow: hidden;
  }

  /* player：父元素左上角的 20 单位槽，按钮居中（`SettingsItem.cs:197-200`、`:230-231`）。槽不吃指针，按钮自己吃。
     尺寸单位（门禁修复 46c）：槽、圆、图标都是官方单位（`SettingsItem.cs:199` 槽宽 = `CONTENT_MARGINS` 20；`RevertToDefaultButton.cs:61` 圆 14、`:76` 图标 8），
     过渡屏右栏在屏幕层的缩放链里（46c），条目的左内边距与组内边距已乘 `--loader-u`，所以槽与圆也乘，按钮才在槽里居中。
     没有 `--loader-u` 的地方（选歌页的模组定制面板、回放设置面板）回落 1 px，读数与原来逐位相同。 */
  .rtd-slot-player {
    left: 0;
    width: calc(var(--loader-u, 1px) * 20);
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .rtd {
    position: relative;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    pointer-events: auto;
  }

  .rtd:disabled {
    cursor: default;
  }

  /* 官方宽 28、圆角 5、指数 2.5（`SettingsRevertToDefaultButton.cs:18`、`:40-41`）；窗里的坐标 0 = 父元素右缘，X = 0 时按钮整个在右缘左侧（被控件挡住），所以静止起点是 −28。 */
  .rtd-settings {
    position: absolute;
    top: 0;
    left: calc(var(--s1) * -28);
    width: calc(var(--s1) * 28);
    height: 100%;
    border-radius: calc(var(--s1) * 5);
    overflow: hidden;
  }

  /* 官方圆 14、图标 8（`RevertToDefaultButton.cs:61`、`:65-77`）。 */
  .rtd-player {
    width: calc(var(--loader-u, 1px) * 14);
    height: calc(var(--loader-u, 1px) * 14);
    border-radius: 50%;
  }

  /* 焦点环画在 ::after 上：按钮里的绝对定位层（底色、图标）会盖住按钮自己的内嵌 outline（`app.css` 的全站焦点环注释记过同一件事，成绩卡也是这样改的）。
     settings 样式被裁剪窗裁着，外环会被切掉，环画在按钮里面；player 样式是 14 单位的小圆，环画在圆外一圈（槽 20 单位，放得下）。
     环宽 2 px 不随单位缩放（焦点环与 1 px 描边一样不缩，窄视口下仍看得清）。 */
  .rtd:focus-visible {
    outline: none;
  }

  .rtd:focus-visible::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 2px var(--focus-ring);
    pointer-events: none;
  }

  .rtd-player:focus-visible::after {
    inset: -2px;
  }

  .rtd-bg {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: var(--surface-3);
  }

  /* 官方悬停换成更亮的一档（`SettingsRevertToDefaultButton.cs:117`、`RevertToDefaultButton.cs:140-141`）；本仓 surface-3 → 4 只差一档，肉眼看不出，取 5。 */
  .rtd-bg-hover {
    background: var(--surface-5);
    opacity: 0;
  }

  .rtd-icon {
    position: absolute;
  }

  /* settings：图标 10，左边距 12、右边距 5（`SettingsRevertToDefaultButton.cs:50-58`）⇒ 在 28 宽里占 12.5–22.5，垂直居中。 */
  .rtd-settings .rtd-icon {
    top: 50%;
    left: calc(var(--s1) * 12.5);
    width: calc(var(--s1) * 10);
    height: calc(var(--s1) * 10);
    margin-top: calc(var(--s1) * -5);
  }

  .rtd-player .rtd-icon {
    top: calc(var(--loader-u, 1px) * 3);
    left: calc(var(--loader-u, 1px) * 3);
    width: calc(var(--loader-u, 1px) * 8);
    height: calc(var(--loader-u, 1px) * 8);
  }

  .rtd-icon-layer {
    position: absolute;
    inset: 0;
  }

  .rtd-settings .rtd-icon-rest {
    color: var(--accent-text);
  }

  .rtd-settings .rtd-icon-hover {
    color: var(--text-primary);
    opacity: 0;
  }

  .rtd-player .rtd-icon-rest {
    color: var(--warning);
  }

  /* 官方悬停时图标换成更亮的黄（`RevertToDefaultButton.cs:139`，YellowLight）。 */
  .rtd-player .rtd-icon-hover {
    color: color-mix(in srgb, var(--warning) 55%, white);
    opacity: 0;
  }

  .rtd-glyph {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  .rtd-arc {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }

  .rtd-head {
    fill: currentColor;
    stroke: currentColor;
    stroke-width: 0.5;
    stroke-linejoin: round;
  }
</style>
