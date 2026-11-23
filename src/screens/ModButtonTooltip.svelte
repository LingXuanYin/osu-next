<script module lang="ts">
  import { ModButtonTooltipState } from '../mods/modButtonTooltip.ts'

  // 选歌页的 mod 面板同一时间只有一个：所有卡片共用这一份悬停状态（对应官方 `TooltipContainer` 的 `findTooltipTarget` / `Update`）。
  const hover = new ModButtonTooltipState()

  /**
   * mod 卡的悬停登记。进入、离开、换 acronym、卸载都登记离开：卸载（搜索过滤、面板关闭）时提示不会停在已经不在的卡上。
   * 触摸不弹（官方对触摸另有一套落点，本仓没做）。
   */
  export function modButtonTooltipTarget(node: HTMLElement, acronym: string): { update: (next: string) => void; destroy: () => void } {
    let current = acronym
    const enter = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch') hover.enter(current)
    }
    const leave = (): void => hover.leave(current)
    node.addEventListener('pointerenter', enter)
    node.addEventListener('pointerleave', leave)
    return {
      update(next: string): void {
        hover.leave(current)
        current = next
      },
      destroy(): void {
        hover.leave(current)
        node.removeEventListener('pointerenter', enter)
        node.removeEventListener('pointerleave', leave)
      },
    }
  }
</script>

<script lang="ts">
  import type { RulesetId } from '../beatmap/types.ts'
  import { t } from '../i18n/index.ts'
  import { ModsStrings } from '../i18n/strings/mods.ts'
  import { APPEAR_RADIUS_UNITS, EDGE_MARGIN_UNITS, mouseTooltipPlacement } from '../mods/modButtonTooltip.ts'
  import { modDescriptionMessage } from '../mods/modDescriptions.ts'
  import { incompatibleModsOf } from '../mods/modIncompatible.ts'
  import { cursorDisplay } from '../shell/menuCursorService.ts'

  interface Props {
    /** 面板的模式：选中难度的模式；没选时为 `osu`（与 `SongSelect.svelte` 的 `panelMode ?? 'osu'` 一致）。 */
    mode: RulesetId
    /** 外层单位 s1（CSS px 的倍数，`screenUnits().s1`）：官方的 20 / 5 / 10 / 16 都在外层 `ScalingContainer(Everything)` 里，都乘它。 */
    s1: number
  }
  let { mode, s1 }: Props = $props()

  let tipEl = $state<HTMLDivElement | null>(null)
  /** 最后一次显示的 mod；淡出中保留，内容不跳。 */
  let shown = $state<string | null>(null)

  const description = $derived.by(() => {
    if (shown === null) return ''
    const message = modDescriptionMessage(mode, shown)
    return message === null ? '' : t(message)
  })
  const partners = $derived(shown === null ? [] : incompatibleModsOf(mode, shown))

  /** 菜单光标的盒子半对角线（官方 `ActiveCursor.DrawRectangle` 到中心的距离，`TooltipContainer.cs:120-126`）。读 DOM，不碰光标自己的动画时钟。 */
  function cursorBoundingRadiusPx(): number {
    const cursor = document.querySelector<HTMLElement>('[data-testid="menu-cursor"]')
    const body = document.querySelector<HTMLElement>('[data-testid="menu-cursor-body"]')
    if (cursor === null || body === null) return 0
    // 缩放量是变换矩阵的 (a, b) 长度，平移与旋转不影响它；`none` 解析为单位矩阵。
    const { a, b } = new DOMMatrixReadOnly(getComputedStyle(cursor).transform)
    return body.offsetWidth * Math.hypot(a, b) * Math.SQRT1_2
  }

  // 每帧：推进悬停状态机，把位置、透明度、内容写进 DOM。只在挂载期间跑（面板关闭就卸载）。
  $effect(() => {
    let raf = 0
    let lastContent: string | null = null
    const loop = (): void => {
      const pointer = cursorDisplay.pointerPosition() ?? { x: 0, y: 0 }
      const { alpha } = hover.frame(performance.now(), pointer, APPEAR_RADIUS_UNITS * s1)
      const content = hover.contentAt()
      if (content !== lastContent) {
        lastContent = content
        shown = content
      }
      const el = tipEl
      if (el !== null) {
        if (alpha > 0) {
          const place = mouseTooltipPlacement({
            cursor: pointer,
            boundingRadiusPx: cursorBoundingRadiusPx(),
            size: { w: el.offsetWidth, h: el.offsetHeight },
            viewport: { w: window.innerWidth, h: window.innerHeight },
            marginPx: EDGE_MARGIN_UNITS * s1,
          })
          el.style.transform = `translate(${place.x}px, ${place.y}px)`
        }
        el.style.opacity = String(alpha)
        el.style.visibility = alpha > 0 ? 'visible' : 'hidden'
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    // 卸载（面板关了）：状态是模块级的，不清的话下一次挂载会沿用这次的内容与透明度（键盘关面板时指针可能还停在卡上）。
    return () => {
      cancelAnimationFrame(raf)
      hover.reset()
    }
  })

  /**
   * 挂到 body 上：面板的滚动容器会裁掉它；卸载时一起拿走。
   * `--ov-*` 的色相按元素自己的 `data-theme` 代入（app.css 的 `[data-theme]` 规则）：挂出去要把屏幕的 data-theme 带过去，
   * 否则落在 :root 的主菜单色相（268）上，而不是选歌页的 176（官方的提示取自面板所在屏的 colour provider）。
   */
  function toBody(node: HTMLElement): { destroy: () => void } {
    const theme = node.parentElement?.closest<HTMLElement>('[data-theme]')?.dataset.theme
    if (theme !== undefined) node.dataset.theme = theme
    document.body.append(node)
    return { destroy: () => node.remove() }
  }
</script>

<div class="mt-tip" role="tooltip" data-testid="mod-button-tooltip" style:--mt-s1="{s1}px" bind:this={tipEl} use:toBody>
  <p class="mt-desc" data-testid="mod-button-tooltip-description">{description}</p>
  <p class="mt-label" data-testid="mod-button-tooltip-label">{partners.length > 0 ? t(ModsStrings.incompatibleWith) : t(ModsStrings.compatibleWithAll)}</p>
  {#if partners.length > 0}
    <div class="mt-partners" data-testid="mod-button-tooltip-partners">
      {#each partners as acronym (acronym)}
        <span class="mt-partner" data-testid="mod-button-tooltip-partner">{acronym}</span>
      {/each}
    </div>
  {/if}
</div>

<style>
  /* 官方 `ModButtonTooltip`（`ModButtonTooltip.cs:21-48`）：圆角 5、底 Background6（`:32`）、内距左右 10、上下 5，`AutoSize`（不换行）；
     描述文字 Content1（`:43`）。互斥行的字色 Content2（`IncompatibilityDisplayingTooltip.cs:35`），上边距 5（同文件 `:34`）；互斥图标缩放 0.7、间距 5（`ModDisplay.cs:131`）。
     尺寸与偏移全部是外层单位 s1（`--mt-s1`）。 */
  .mt-tip {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 76;
    box-sizing: border-box;
    width: max-content;
    padding: calc(var(--mt-s1) * 5) calc(var(--mt-s1) * 10);
    border-radius: calc(var(--mt-s1) * 5);
    background: var(--ov-background6);
    color: var(--ov-content1);
    white-space: nowrap;
    pointer-events: none;
    visibility: hidden;
    opacity: 0;
  }

  .mt-desc,
  .mt-label {
    margin: 0;
    font-size: calc(var(--mt-s1) * 16);
    line-height: 1.25;
  }

  .mt-label {
    margin-top: calc(var(--mt-s1) * 5);
    color: var(--ov-content2);
  }

  .mt-partners {
    display: flex;
    gap: calc(var(--mt-s1) * 3.5);
    margin-top: calc(var(--mt-s1) * 3.5);
  }

  .mt-partner {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: calc(var(--mt-s1) * 20);
    min-width: calc(var(--mt-s1) * 20);
    padding: 0 calc(var(--mt-s1) * 4);
    box-sizing: border-box;
    border-radius: calc(var(--mt-s1) * 4);
    background: var(--surface-0);
    color: var(--text-primary);
    font-size: calc(var(--mt-s1) * 11);
    font-weight: 600;
  }
</style>
