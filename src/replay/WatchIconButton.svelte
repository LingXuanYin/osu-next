<script lang="ts">
  // 27-3b：回放面板里的图标按钮（官方 `IconButton` ← `OsuAnimatedButton`；`pinned-b11b274d`）。
  //
  // - 尺寸 30、图标 18（`IconButton.cs:14`、`:57-62`），都是官方单位，乘 HUD 单位 `--hud-u`（50a，回放浮层里由 `Gameplay.svelte` 的 `.watch-overlay` 定义；没有时回落 1 px）；`scale` 与 `iconScale` 照官方的 `Scale` / `IconScale`（暂停钮各 1.4，`PlaybackSettings.cs:96-97`）。
  // - 悬停：白 0.1 的叠层淡入淡出 500 ms OutQuint；点击：叠层闪白 0.3、800 ms OutQuint（`OsuAnimatedButton.cs:25-27`、`:110-128`）。
  // - 按下缩到 0.75（2000 ms OutQuint），松开回到 1（1000 ms OutElastic，`:130-140`）。OutElastic 用 CSS `linear()` 按官方公式取样
  //   （`storyboard/easing.ts` 的 25 号缓动），不拿三次贝塞尔冒充（`app.css` 缓动一节的约定）。
  // - `repeating`：官方 `SeekButton` 挂 `RepeatingButtonBehaviour`（`PlaybackSettings.cs:179-183`）。它吃掉按下，所以这类按钮没有按下缩放；
  //   按下的瞬间点一次，按住期间按 `holdRepeat.ts` 连发，只在悬停时点，松开即停；松开本身不再点（框架只把抬起交给吃掉按下的那一层）。
  //   每次连发点击出一声提示音（`onRepeatTick`）。
  // - 悬停 / 点击音（44 段 D，C14）：`IconButton` ← `OsuAnimatedButton`，`Button` 样本集，悬停加点击（`OsuAnimatedButton.cs:51`、`OsuClickableContainer.cs:31`）。`use:hoverClickSounds` 在
  //   DOM 的 `click` 上认点击音：普通按钮点击发生在松开时；连发按钮（`repeating`）官方的点击音也在松开时响（框架只把抬起交给吃掉按下的 `RepeatingButtonBehaviour` 和排在它前面的
  //   `HoverClickSounds`，后者在松开时收到 `ClickEvent`，`MouseButtonEventManager.cs:150-160`），与每次连发点击出的刻度音（`onRepeatTick`，已有）是两件事；键盘（`detail === 0`）不响。
  // - 鼠标按下不抢焦点：Space 是回放的暂停键，焦点留在按钮上会让 Space 去点按钮。键盘（Tab + Enter）照常能点。
  import { onDestroy } from 'svelte'
  import Icon from '../shell/Icon.svelte'
  import type { IconName } from '../shell/icons.ts'
  import { createHoldRepeat } from './holdRepeat.ts'
  import { Easing, applyEasing } from '../storyboard/easing.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { animateNow } from '../design/animateNow.ts'

  interface Props {
    icon: IconName
    label: string
    testid: string
    scale?: number
    iconScale?: number
    repeating?: boolean
    /** 有值时写 `aria-expanded`（齿轮：钉住状态）。 */
    expanded?: boolean
    onAction: () => void
    onRepeatTick?: (pitch: number) => void
  }
  let { icon, label, testid, scale = 1, iconScale = 1, repeating = false, expanded = undefined, onAction, onRepeatTick }: Props = $props()

  const BUTTON_SIZE_PX = 30
  const ICON_SIZE_PX = 18
  const OUT_ELASTIC_LINEAR = `linear(${Array.from({ length: 61 }, (_, i) => applyEasing(Easing.OutElastic, i / 60).toFixed(4)).join(', ')})`
  /** 松开回弹（OutElastic，1000 ms）。按下时由 `.content.pressed` 的 CSS 过渡接管，所以只在没按着时写内联。 */
  const RELEASE_TRANSITION = `transform var(--duration-release-bounce) ${OUT_ELASTIC_LINEAR}`

  let layerEl: HTMLSpanElement | undefined = $state()
  let hovered = $state(false)
  let pressed = $state(false)

  function flash(): void {
    if (layerEl) animateNow(layerEl, [{ backgroundColor: 'rgb(255 255 255 / 0.3)' }, { backgroundColor: 'rgb(255 255 255 / 0.1)' }], { duration: 800, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
  }

  function click(): void {
    flash()
    onAction()
  }

  const hold = createHoldRepeat({
    schedule: (fn, delayMs) => {
      const handle = window.setTimeout(fn, delayMs)
      return () => window.clearTimeout(handle)
    },
    onClick: click,
    isHovered: () => hovered,
    onTick: (pitch) => onRepeatTick?.(pitch),
  })

  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return
    if (repeating) {
      hold.press()
      window.addEventListener('pointerup', endHold, { once: true })
      window.addEventListener('pointercancel', endHold, { once: true })
    } else {
      pressed = true
    }
  }

  function endHold(): void {
    window.removeEventListener('pointerup', endHold)
    window.removeEventListener('pointercancel', endHold)
    hold.release()
  }

  function onClick(e: MouseEvent): void {
    // 连发按钮的鼠标点击已经在按下时发生过；这里只接键盘触发的点击（`detail === 0`）。
    if (repeating && e.detail !== 0) return
    click()
  }

  onDestroy(endHold)
</script>

<button
  type="button"
  class="icon-button"
  data-testid={testid}
  aria-label={label}
  aria-expanded={expanded}
  title={label}
  style:width={`calc(var(--hud-u, 1px) * ${BUTTON_SIZE_PX * scale})`}
  style:height={`calc(var(--hud-u, 1px) * ${BUTTON_SIZE_PX * scale})`}
  use:hoverClickSounds={{ set: 'button', tag: `watch-button:${testid}` }}
  onmousedown={(e) => e.preventDefault()}
  onpointerdown={onPointerDown}
  onpointerup={() => (pressed = false)}
  onpointerenter={() => (hovered = true)}
  onpointerleave={() => {
    hovered = false
    pressed = false
  }}
  onclick={onClick}
>
  <span class="content" class:pressed style:transition={pressed ? undefined : RELEASE_TRANSITION}>
    <span class="layer" class:hovered bind:this={layerEl}></span>
    <span class="glyph" style:font-size={`calc(var(--hud-u, 1px) * ${ICON_SIZE_PX * iconScale * scale})`}><Icon name={icon} /></span>
  </span>
</button>

<style>
  .icon-button {
    display: inline-flex;
    flex-shrink: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    cursor: pointer;
  }

  .icon-button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
    border-radius: calc(var(--hud-u, 1px) * 10);
  }

  .content {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    border-radius: calc(var(--hud-u, 1px) * 10);
  }

  .content.pressed {
    transform: scale(0.75);
    transition: transform 2000ms var(--ease-out-quint);
  }

  .layer {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: rgb(255 255 255 / 0.1);
    opacity: 0;
    transition: opacity var(--duration-hover) var(--ease-out-quint);
  }

  .layer.hovered {
    opacity: 1;
  }

  .glyph {
    position: relative;
    display: inline-flex;
    line-height: 1;
  }
</style>
