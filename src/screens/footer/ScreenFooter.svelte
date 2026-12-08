<script lang="ts">
  // #199 共享底栏：官方 `osu.Game/Screens/Footer/ScreenFooter.cs`（`ScreenBackButton.cs`、`ScreenFooterButton.cs` 的度量）。选歌页与漫游台用的是这同一个组件，
  // 两屏的底栏高度、顶边、返回钮、按钮槽的起点与间距因此只在这里有一份。
  //
  // 度量全部读宿主写在祖先上的 `--ss-*`（`songSelectLayout.ts` 的 `songSelectCssVars`，官方两层缩放链换算成 px），组件自己不定义它们：
  //   - 高 `--ss-footer-h` = `ScreenFooter.HEIGHT` 50（`ScreenFooter.cs:39`），全宽、贴底（`:69-72`）；整条不透明底（`:85-89`，色值本仓自选，宿主可经 `--ss-footer-bg` 换色相）。
  //   - 返回钮：`ScreenBackButton`（左下，`:122-128`；宽 240、`ScreenBackButton.cs:20`），组件是 `src/shell/ScreenBackButton.svelte`。
  //   - 按钮槽：左内边距 = `SCREEN_EDGE_MARGIN` 12 + `ScreenBackButton.BUTTON_WIDTH` 240 + `padding` 60 = 312（`:93`，`--ss-slot-x0`），按钮流左下锚、横向间距 7（`:103-111`）、
  //     按钮高 75 其中 10 压在屏外（`Y = CORNER_RADIUS`，`:108`；`ScreenFooterButton.cs:29-32`），这里只给可见的 65（`--ss-slot-h`）。
  //   - 右下 logo：`LogoTrackingContainer` 的 facade，`Anchor = BottomRight`、中心在 (−76, −36)（`:138-146`，`--ss-logo-right` / `--ss-logo-bottom` / `--ss-logo-d`）。
  //
  // 插槽：`buttons` 进按钮流（流式排布的按钮照官方间距横排；绝对定位的按钮以槽起点为原点）；`children` 挂在底栏本身上（按钮上方的摘要条、浮层的页脚内容这类）；
  // `end` 是右端的手机 CTA（竖屏没有 logo 的位置时由宿主放「开始游玩」）。
  //
  // ⚠️ 根节点不加 `z-index` / `transform` / `opacity` / `isolation`：选歌页的页脚内容与摘要条靠 `z-index` 压过浮层（`SongSelect.svelte` 的 `.ss-footer-content`），
  // 底栏一旦成为层叠上下文，它们就被关在底栏里了。底栏的进场与揭示位移由宿主写在自己的包裹层上。
  import type { Snippet } from 'svelte'
  import ScreenBackButton from '../../shell/ScreenBackButton.svelte'
  import { phoneLayout } from '../../shell/phoneLayout.ts'

  interface Props {
    /** 返回钮的 `data-testid`（选歌页 `footer-back`，漫游台 `roam-back`）。 */
    backTestid: string
    onBack: () => void
    /** 底栏根节点的 `data-testid`（选歌页的测试读它外面的包裹层，不传）。 */
    testid?: string
    /** `flow`：底栏在宿主的纵向排布里占一行（选歌页，列在它上方结束）；`overlay`：贴在宿主底边上、盖在全屏内容之上（漫游台）。 */
    placement?: 'flow' | 'overlay'
    /** 右下 logo 的占位（`LogoFacade`）。不传就不画（选歌页的 facade 由选歌页自己摆，见 `SongSelect.svelte`）。 */
    logoTestid?: string | null
    /** 占位元素（宿主据它的包围盒认领共享 logo）。 */
    logoEl?: HTMLDivElement | null
    buttons?: Snippet
    children?: Snippet
    end?: Snippet
  }

  let { backTestid, onBack, testid, placement = 'flow', logoTestid = null, logoEl = $bindable(null), buttons, children, end }: Props = $props()
</script>

<footer class="screen-footer" class:is-overlay={placement === 'overlay'} data-screen-footer data-testid={testid} data-phone-layout={$phoneLayout ?? undefined}>
  <ScreenBackButton testid={backTestid} onclick={onBack} />
  <div class="screen-footer-buttons" data-screen-footer-buttons>
    {@render buttons?.()}
  </div>
  <!-- 树序 = Tab 顺序：返回 → 按钮流 → 右端 CTA → 挂在底栏上的其余内容。 -->
  {@render end?.()}
  {@render children?.()}
  {#if logoTestid !== null}
    <div class="screen-footer-logo" data-testid={logoTestid} bind:this={logoEl} aria-hidden="true"></div>
  {/if}
</footer>

<style>
  .screen-footer {
    position: relative;
    height: var(--ss-footer-h);
    background: var(--ss-footer-bg, var(--surface-2));
    /* 页脚换色相（官方 `ScreenFooter.updateColourScheme` 的 `FadeColour(Background5, 150, OutQuint)`，`ScreenFooter.cs:331-338`）。 */
    transition: background-color 150ms var(--ease-out-quint);
  }

  .screen-footer.is-overlay {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
  }

  /* 按钮流：起点 312 单位、左下锚、横向间距 7（`ScreenFooter.cs:93,103-111`）；高 = 按钮可见的 65 单位。 */
  .screen-footer-buttons {
    position: absolute;
    left: var(--ss-slot-x0);
    bottom: 0;
    display: flex;
    align-items: flex-end;
    gap: calc(var(--ss-u) * 7);
    height: var(--ss-slot-h);
  }

  .screen-footer-logo {
    position: absolute;
    right: var(--ss-logo-right);
    bottom: var(--ss-logo-bottom);
    width: var(--ss-logo-d);
    height: var(--ss-logo-d);
    pointer-events: none;
  }

  /* #159 点按目标：手机上返回钮不矮于 44 CSS px（贴底定位，加高往上长）。 */
  .screen-footer[data-phone-layout] :global(.screen-back-button) {
    height: max(var(--ss-footer-h), 44px);
  }

  /* #192 竖屏：返回钮收窄，给右边的页脚按钮（选歌页）让位；两屏同宽。竖屏不画 logo（放不下整颗，只会露出半个裁出屏的圆）。 */
  .screen-footer[data-phone-layout='portrait'] :global(.screen-back-button) {
    width: calc(var(--ss-u) * 84);
    padding-left: calc(var(--ss-u) * 6);
  }

  .screen-footer[data-phone-layout='portrait'] .screen-footer-logo {
    display: none;
  }
</style>
