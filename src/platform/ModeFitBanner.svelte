<script lang="ts">
  // #159 第 2 节：当前设备 / 方向与所选模式不合时的提示条（例如竖屏手机选到 osu! 时「请横屏游玩」，触屏上选到 catch 时「需要键盘」）。
  // 官方没有对应物（官方客户端不在手机浏览器里）。判定是 `modeFit.ts` 的纯函数，只对触屏设备提示，桌面上从不出现。
  //
  // - 不挡操作：只有提示条本身接指针（关闭钮），条外的点击照常落到下面的屏幕上；不抢焦点、不吃键盘。
  // - 方向转对之后自动消失（提示为空）；关闭钮关掉的是「这一次」：同一模式、同一组提示不再出现，直到提示变了或消失过一次再出现。
  // - 挂在哪：`App.svelte` 在选歌页、漫游台与开局前的过渡屏时给 `active`，主菜单上从不出现（不碰许可证归属块）。
  // - 宿主（`hostBridge.ts`）在场时，把模式偏好的方向作为提示交给宿主；没有宿主时是空操作。
  // - #160: reads `playMode` (arcade modes included, names via `playModeLabel`). On desktop the only advice is `desktop-framed`
  //   (modes made for portrait touch screens, `desktop: 'framed'` in `modeFit.ts`): one gentle line with the keys, never blocking.
  // - 占的高：提示条在场时把「条高 + 上下各 0.5rem 的间隔」实测写在根元素的 `MODE_FIT_BANNER_HEIGHT_VAR` 上（`ResizeObserver` 跟着换行、改字号重写），
  //   收起或关掉时移除（读方缺省 0）。竖屏的选歌页与漫游台按它把顶部内容排到提示条之下（`shell/phoneLayout.ts`）。
  import { deviceProfile } from './deviceProfile.ts'
  import { adviceKey, modeAdvice, modeFitOf, preferredOrientation, type ModeAdvice } from './modeFit.ts'
  import { hostBridge } from './hostBridge.ts'
  import { playMode } from '../arcade/shell/playModeStore.ts'
  import { playModeLabel } from '../arcade/shell/playModeLabel.ts'
  import { arcadeKeyHint } from '../arcade/shell/gameplayArcade.ts'
  import { t } from '../i18n/index.ts'
  import { PlatformStrings as P } from '../i18n/strings/platform.ts'
  import { MODE_FIT_BANNER_HEIGHT_VAR } from '../shell/phoneLayout.ts'

  interface Props {
    /** 当前屏幕要不要看这类提示（选歌页、漫游台、过渡屏）。 */
    active: boolean
  }
  let { active }: Props = $props()

  const mode = $derived($playMode)
  const fit = $derived(modeFitOf(mode))
  const advice = $derived(modeAdvice(fit, $deviceProfile))
  const key = $derived(advice.length > 0 ? adviceKey(mode, advice) : null)
  /** 关掉的那一组提示；提示变了（含转对之后变空）就作废，下一次不合时再出现。 */
  let dismissedKey = $state<string | null>(null)
  $effect(() => {
    if (dismissedKey !== null && key !== dismissedKey) dismissedKey = null
  })
  const shown = $derived(active && key !== null && key !== dismissedKey)

  $effect(() => {
    if (!active || $deviceProfile.input !== 'touch') return
    void hostBridge.orientationHint(preferredOrientation(fit) ?? 'any')
  })

  /** 提示条在场期间把它占的高写到根上；元素摘掉（收起、关掉、离开这几个屏幕）时移除。 */
  function reportHeight(el: HTMLElement): { destroy(): void } {
    const root = document.documentElement
    const write = (): void => root.style.setProperty(MODE_FIT_BANNER_HEIGHT_VAR, `calc(${el.offsetHeight}px + 1rem)`)
    write()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(write) : null
    ro?.observe(el)
    return {
      destroy() {
        ro?.disconnect()
        root.style.removeProperty(MODE_FIT_BANNER_HEIGHT_VAR)
      },
    }
  }

  function line(a: ModeAdvice): string {
    const name = playModeLabel(mode)
    if (a.kind === 'needs-keyboard') return t(P.modeFitNeedsKeyboard, { mode: name })
    if (a.kind === 'desktop-framed') return t(P.modeFitDesktopFramed, { mode: name, keys: arcadeKeyHint(mode) })
    if (a.to === 'landscape') return t(a.required ? P.modeFitLandscapeOnly : P.modeFitRotateLandscape, { mode: name })
    return t(a.required ? P.modeFitPortraitOnly : P.modeFitRotatePortrait, { mode: name })
  }
</script>

{#if shown && key !== null}
  <div class="mode-fit-layer" class:is-desktop={advice[0]?.kind === 'desktop-framed'}>
    <div class="mode-fit-banner" use:reportHeight role="status" aria-label={t(P.modeFitRegion)} data-testid="mode-fit-banner" data-advice={key}>
      <span class="mode-fit-icon" aria-hidden="true">
        {#if advice[0]?.kind === 'desktop-framed'}
          <!-- #160: a monitor with a tall frame inside (the playfield is framed on desktop) -->
          <svg viewBox="0 0 24 24"><rect x="2.5" y="3.5" width="19" height="13" rx="1.5" /><rect x="9.5" y="5.5" width="5" height="9" rx="0.75" /><path d="M8.5 20.5h7M12 16.5v4" /></svg>
        {:else if advice[0]?.kind === 'needs-keyboard'}
          <svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h1M11 10h1M15 10h1M8 14h8" /></svg>
        {:else if advice[0]?.kind === 'rotate' && advice[0].to === 'portrait'}
          <!-- 竖着的手机 + 旁边一道回转箭头 -->
          <svg viewBox="0 0 24 24"><rect x="11" y="3" width="10" height="18" rx="2" /><path d="M5.5 17A6 6 0 0 1 5.5 7" /><path d="M2.5 7h3v3" /></svg>
        {:else}
          <!-- 横着的手机 + 上方一道回转箭头 -->
          <svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="10" rx="2" /><path d="M7 5.5A6 6 0 0 1 17 5.5" /><path d="M17 2.5v3h-3" /></svg>
        {/if}
      </span>
      <div class="mode-fit-text">
        {#each advice as a (a.kind)}
          <p>{line(a)}</p>
        {/each}
      </div>
      <button type="button" class="mode-fit-dismiss" aria-label={t(P.modeFitDismiss)} title={t(P.modeFitDismiss)} onclick={() => (dismissedKey = key)} data-testid="mode-fit-banner-dismiss">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  </div>
{/if}

<style>
  /* 整层不接指针，只有提示条本身接（关闭钮）；条外的点击照常落到下面的屏幕。
   * z-index 44：在屏幕之上、全站压暗层（45）之下，设置抽屉、点唱机等浮层打开时它被一起压暗、盖住。顶部让开安全区与工具栏。 */
  .mode-fit-layer {
    position: fixed;
    top: calc(var(--safe-top) + var(--toolbar-height) + 0.5rem);
    left: calc(var(--safe-left) + 0.75rem);
    right: calc(var(--safe-right) + 0.75rem);
    z-index: 44;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  /* 横屏时靠左、最宽半屏：选歌页右上是筛选与搜索（官方版式），提示条不压在上面。 */
  /* 触屏下工具栏按钮的点击热区往下伸到 44 px（`shell/Toolbar.svelte`）：提示条排在热区之下，不盖住它。 */
  :global(:root[data-input='touch']) .mode-fit-layer {
    top: calc(var(--safe-top) + max(var(--toolbar-height), 44px) + 0.5rem);
  }

  :global(:root[data-orientation='landscape']) .mode-fit-layer {
    justify-content: flex-start;
  }

  :global(:root[data-orientation='landscape']) .mode-fit-banner {
    max-width: min(34rem, calc(50vw - 1.5rem));
  }

  /* #160: the desktop hint sits bottom-left, above the song select footer (about 4 rem tall): the top-left is the details
   * wedge title, and on desktop there is no portrait layout reading the reported height. */
  .mode-fit-layer.is-desktop {
    top: auto;
    bottom: calc(var(--safe-bottom) + 5rem);
    justify-content: flex-start;
  }

  .mode-fit-banner {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: 34rem;
    padding: 0.5rem 0.25rem 0.5rem 0.875rem;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md);
    background: var(--surface-2);
    box-shadow: var(--shadow-lg);
    color: var(--text-primary);
    font-size: var(--font-size-caption1);
    line-height: 1.4;
    pointer-events: auto;
    animation: mode-fit-in 400ms var(--ease-out-quint) both;
  }

  .mode-fit-icon {
    flex: none;
    width: 1.5rem;
    height: 1.5rem;
    color: var(--accent);
  }

  .mode-fit-icon svg,
  .mode-fit-dismiss svg {
    width: 100%;
    height: 100%;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .mode-fit-text {
    flex: 1;
    min-width: 0;
  }

  .mode-fit-text p {
    margin: 0;
  }

  .mode-fit-text p + p {
    margin-top: 0.25rem;
    color: var(--text-secondary);
  }

  /* 关闭钮：手指的最小点按目标 44 px，图标 18 px。 */
  .mode-fit-dismiss {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 13px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .mode-fit-dismiss:hover,
  .mode-fit-dismiss:focus-visible {
    color: var(--text-primary);
    background: rgb(255 255 255 / 0.08);
  }

  @keyframes mode-fit-in {
    from {
      opacity: 0;
      transform: translateY(-0.5rem);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .mode-fit-banner {
      animation: none;
    }
  }
</style>
