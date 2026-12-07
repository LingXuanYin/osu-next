<script lang="ts">
  // #192 手机浮层的顶栏：左边返回（可选）、中间标题、右边关闭 ×。手机上没有 Esc，每个浮层、抽屉、面板都靠它屏内可见的关闭钮收起。
  // 组件本身不判断设备：只在调用方需要时渲染（手机竖屏的全屏面板、`BottomSheet.svelte` 的头部）。
  //
  // - 热区：两颗按钮都是 44 × 44 CSS px（不随 `--s1` / `--u` 缩放，触屏热区按 CSS px 算）；整条至少 48 px 高。
  // - 外观照本仓的斜切几何（`--shear-skew`，同 `RoamDrawer.svelte` 的标题色条、`ScreenBackButton.svelte` 的石墨变体）：
  //   按钮的底是一块斜切的石墨面，字形在面外、保持直立；按下时面提亮一档，键盘焦点的环画在斜切面上。不画圆角，不加渐变与描边。
  // - `safeTop`：贴着视口顶边用时让开刘海（`--safe-top`），缺省开；嵌在不贴顶的容器里（Bottom Sheet）时关掉。
  // - 标题的 `id` 由调用方给（`titleId`），对话框用 `aria-labelledby` 指向它。
  // - 关闭钮的无障碍名缺省是 `CommonStrings.close`，调用方可以换成自己区域的一条（`closeLabel`）。
  import type { Snippet } from 'svelte'
  import Icon from '../Icon.svelte'
  import { hoverClickSounds } from '../../audio/ui/uiSoundActions.ts'
  import { t } from '../../i18n/index.ts'
  import { CommonStrings } from '../../i18n/strings/common.ts'

  interface Props {
    title: string
    /** 关闭钮的无障碍名（按钮只画 ×），缺省 `CommonStrings.close`。 */
    closeLabel?: string
    onclose: () => void
    /** 给了才画返回钮。 */
    onback?: () => void
    /** 返回钮的无障碍名，缺省 `CommonStrings.back`。 */
    backLabel?: string
    /** 标题元素的 `id`，供对话框的 `aria-labelledby`。 */
    titleId?: string
    /** 关闭钮左边的附加动作（「恢复默认」这类）。里面的可点元素自己保证 44 px 热区。 */
    extra?: Snippet
    /** 顶部让开安全区，缺省 true。 */
    safeTop?: boolean
    /** `data-testid` 前缀：根是 `{testid}-header`，按钮是 `{testid}-close`、`{testid}-back`。 */
    testid?: string
  }
  let { title, closeLabel, onclose, onback, backLabel, titleId, extra, safeTop = true, testid = 'overlay' }: Props = $props()
</script>

<header class="oh" class:has-back={onback !== undefined} class:is-safe-top={safeTop} data-testid="{testid}-header">
  {#if onback}
    <button type="button" class="oh-btn" aria-label={backLabel ?? t(CommonStrings.back)} data-testid="{testid}-back" onclick={onback} use:hoverClickSounds={{ tag: `${testid}-back` }}>
      <span class="oh-face" aria-hidden="true"></span>
      <span class="oh-glyph" aria-hidden="true"><Icon name="chevron-left" /></span>
    </button>
  {/if}
  <div class="oh-title-row">
    <span class="oh-bar" aria-hidden="true"></span>
    <h2 class="oh-title" id={titleId}>{title}</h2>
  </div>
  {#if extra}
    <div class="oh-extra">{@render extra()}</div>
  {/if}
  <button type="button" class="oh-btn" aria-label={closeLabel ?? t(CommonStrings.close)} data-testid="{testid}-close" onclick={onclose} use:hoverClickSounds={{ tag: `${testid}-close` }}>
    <span class="oh-face" aria-hidden="true"></span>
    <span class="oh-glyph" aria-hidden="true"><Icon name="times" /></span>
  </button>
</header>

<style>
  .oh {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2xs);
    box-sizing: border-box;
    min-height: 48px;
    padding: 2px var(--space-xs) 2px var(--space-md);
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-primary);
  }

  .oh.has-back {
    padding-left: var(--space-xs);
  }

  .oh.is-safe-top {
    padding-top: calc(2px + var(--safe-top));
  }

  .oh-title-row {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-xs);
  }

  /* 标题前的斜切色条：同漫游抽屉的标题色条（`RoamDrawer.svelte` 的 `.rs-drawer-bar`），这里按 CSS px 给。 */
  .oh-bar {
    flex: none;
    width: 4px;
    height: 18px;
    background: var(--accent);
    transform: var(--shear-skew);
  }

  .oh-title {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: var(--font-size-heading2);
    font-weight: var(--font-weight-bold);
    line-height: var(--line-height-tight);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .oh-extra {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2xs);
  }

  .oh-btn {
    flex: none;
    position: relative;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    cursor: pointer;
  }

  /* 焦点环画在斜切面上（下面 `.oh-face`），按钮本身的方框环关掉。 */
  .oh-btn:focus-visible {
    outline: none;
  }

  /* 斜切的石墨面：比按钮热区内收，静止时是低一档的面，看得出这是一颗按钮；按下提亮一档且不过渡（手指松开前就要看到）。 */
  .oh-face {
    position: absolute;
    inset: 7px 5px;
    background: var(--surface-4);
    transform: var(--shear-skew);
    transition: background-color var(--duration-fast) var(--ease-out-quint);
  }

  .oh-glyph {
    position: relative;
    font-size: 1.125rem;
    line-height: 1;
  }

  @media (hover: hover) {
    .oh-btn:hover {
      color: var(--text-primary);
    }

    .oh-btn:hover .oh-face {
      background: var(--surface-5);
    }
  }

  .oh-btn:active {
    color: var(--text-primary);
  }

  .oh-btn:active .oh-face {
    background: var(--surface-6);
    transition-duration: 0s;
  }

  .oh-btn:focus-visible .oh-face {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
</style>
