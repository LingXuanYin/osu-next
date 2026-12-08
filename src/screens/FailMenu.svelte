<script lang="ts">
  // 21b-1 号票：失败层是 `GameplayMenu` 的失败配置：重试 / 退出，外加信息文字（官方 `FailOverlay`，`GameplayMenuOverlay` 的子类，
  // `FailOverlay.cs:19`）。
  // 21b-2 号票：底部的保存成绩横栏（官方 `FailOverlay.cs:29-60`；#10 A1 起放进基类的页脚行 `FooterContent`，不再是盖在遮罩上的绝对定位层）与那颗按钮（`SaveFailedScoreButton.cs`）。
  // 与 `PauseMenu.svelte` 一样是 `Gameplay.svelte` 的兄弟节点（理由见那边的注释）。
  //
  // 横栏与按钮（值都写在 `osu.Game/*.cs` 里，可抄）：
  //   - 横栏全宽贴底，高 50（`TwoLayerButton.SIZE_EXTENDED.Y`），`#333`（`FailOverlay.cs:31-41`，高 `:34`，色 `:40`）；
  //   - 正中一个水平流，间距 5、内边距 10，里面只有保存钮，宽 300（`:42-58`，间距 `:48`、内边距 `:49`、按钮宽 `:55`），所以按钮高 30；
  //   - 按钮是 `DownloadButton`（`GrayButton` ← `OsuAnimatedButton`）：圆角 10、阴影黑 0.04 半径 5，悬停叠一层白 0.1 的加法光（500 ms OutQuint），
  //     点击闪一下白 0.3（800 ms），按下缩到 0.75（2000 ms OutQuint），禁用时整体乘 `#999`（200 ms）；
  //   - 状态色（`DownloadButton.cs:46-70`，500 ms InOutExpo 渐变）：未保存 `Gray4` #444，导入中 `Yellow` #ffcc22，已保存 `Green` #88b300；
  //     图标是下载（13，居中）；已保存时下载图标左移 8、右边现出一个对勾（缩放到 13）。
  //   - 按钮上没有文字，官方只有 tooltip（`SaveFailedScoreButton.cs:83-107`）。本仓文案自写，放在 `title` 与 `aria-label` 里（四态不同）。
  // 已保存色相对官方调暗：白色图标压在 #88b300 上静止只有 2.47:1、悬停只有 1.87:1，非文字对比度（WCAG 1.4.11）要 3:1，令牌 `--fail-save-saved` 取 #5e7d00（静止 4.76:1、悬停 3.39:1）。
  // 导入中与不可用的按钮是禁用的，WCAG 对禁用控件不要求对比度，照官方的黄与乘 #999。

  import GameplayMenu from './GameplayMenu.svelte'
  import { t } from '../i18n/index.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'
  import Icon from '../shell/Icon.svelte'
  import { menuButtonsFor, type MenuButtonId } from './gameplayMenu.ts'
  import { saveButtonView, type SaveButtonState } from './saveReplay.ts'
  import type { StableMenuSkin } from './stablePlay/stableMenu.ts'

  interface Props {
    selectedIndex: number | null
    retryCount: number
    songProgressPercent: number
    accuracyText: string
    /** 保存成绩钮的状态（`saveReplay.ts`）。 */
    saveState: SaveButtonState
    onSelect: (index: number | null) => void
    onActivate: (id: MenuButtonId) => void
    /** 点击保存成绩钮：未保存是保存，已保存是观看（动作由 `saveReplay.ts` 的 `saveButtonClickAction` 决定，`Gameplay.svelte` 执行）。 */
    onSave: () => void
    /** 保存钮得到焦点（Tab）：选中与焦点只有一个值（21b-1 裁定 g），键盘选中的按钮此时让出，`Gameplay.svelte` 清空选中。 */
    onSaveFocus: () => void
    /** #198「对齐 stable」：皮肤的 `fail-background` 与按钮图，原样交给 `GameplayMenu`。 */
    stableSkin?: StableMenuSkin
  }
  let { selectedIndex, retryCount, songProgressPercent, accuracyText, saveState, onSelect, onActivate, onSave, onSaveFocus, stableSkin }: Props = $props()

  const view = $derived(saveButtonView(saveState))
</script>

<GameplayMenu
  rootTestId="fail-menu"
  infoTestPrefix="fail"
  title={t(GameplayStrings.menuFailed)}
  buttons={menuButtonsFor('fail')}
  {selectedIndex}
  {retryCount}
  {songProgressPercent}
  {accuracyText}
  {onSelect}
  {onActivate}
  {stableSkin}
>
  {#snippet footer()}
    <div class="save-bar" data-testid="fail-save-bar">
      <button
        type="button"
        class="save-button"
        data-testid="fail-save-button"
        data-state={saveState}
        aria-label={view.label}
        title={view.label}
        disabled={view.disabled}
        onfocus={onSaveFocus}
        onclick={onSave}
      >
        <span class="save-content">
          <span class="save-icon download"><Icon name="download" /></span>
          <span class="save-icon check"><Icon name="check" /></span>
        </span>
      </button>
    </div>
  {/snippet}
</GameplayMenu>

<style>
  /* 横栏：菜单网格的最后一行（`FooterContent`，#10 A1），在流里贴着遮罩的底边，全宽，高 50，`#333`（令牌 `--fail-save-bar`）。内边距 10 把按钮挤到 30 高；按钮宽 300，水平居中。
     尺寸单位（46c）：失败层在游玩屏的屏幕层里，游玩期间工具栏隐藏，屏幕层单位等于外层单位 s1（理由见 `GameplayMenu.svelte` 样式头注释），一律 `calc(var(--s1) * 官方单位数)`。 */
  .save-bar {
    height: calc(var(--s1) * 50);
    box-sizing: border-box;
    padding: calc(var(--s1) * 10);
    display: flex;
    align-items: stretch;
    justify-content: center;
    gap: calc(var(--s1) * 5);
    background: var(--fail-save-bar);
  }

  .save-button {
    position: relative;
    isolation: isolate;
    flex: 0 0 calc(var(--s1) * 300);
    width: calc(var(--s1) * 300);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: calc(var(--s1) * 10);
    background-color: var(--fail-save-idle);
    color: #fff;
    font: inherit;
    cursor: pointer;
    box-shadow: 0 0 calc(var(--s1) * 5) rgba(0, 0, 0, 0.04);
    transform: scale(1);
    /* 状态色 500 ms InOutExpo（`DownloadButton.cs:46-70`）；禁用时的乘 #999 200 ms OutQuint（`OsuAnimatedButton.cs:73`）；
       松开时回弹 1000 ms（官方 OutElastic，无法用三次贝塞尔表达，见 app.css 缓动注释，这里取 OutQuint 的同一条曲线）。 */
    transition:
      background-color 500ms cubic-bezier(0.87, 0, 0.13, 1),
      filter 200ms cubic-bezier(0.22, 1, 0.36, 1),
      transform 1000ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .save-button[data-state='importing'] {
    background-color: var(--fail-save-importing);
  }

  .save-button[data-state='saved'] {
    background-color: var(--fail-save-saved);
  }

  /* 禁用：整体乘 #999（`OsuAnimatedButton.cs:73` 的 `DimColour`，`Gray9`）。乘法对 sRGB 通道逐一相乘，等价于亮度乘 0.6。 */
  .save-button:disabled {
    filter: brightness(0.6);
    cursor: default;
  }

  /* 悬停：叠一层白 0.1 的加法光，500 ms OutQuint 淡入淡出（`OsuAnimatedButton.cs:24、:84-95`）。 */
  .save-button::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: rgba(255, 255, 255, 0.1);
    mix-blend-mode: plus-lighter;
    opacity: 0;
    pointer-events: none;
    transition: opacity 500ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .save-button:not(:disabled):hover::before {
    opacity: 1;
  }

  /* 按下缩到 0.75，2000 ms OutQuint（`OsuAnimatedButton.cs:21、:111-115`）。 */
  .save-button:not(:disabled):active {
    transform: scale(0.75);
    transition-duration: 500ms, 200ms, 2000ms;
  }

  /* 焦点环：全局 `:focus-visible` 向外画 2 px（46a 约定，app.css），横栏的上下内边距是 10，容得下，不用内嵌。 */

  .save-content {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: calc(var(--s1) * 13); /* 图标高 = 1em：官方 `Size = new Vector2(13)`（`GrayButton.cs:44`） */
  }

  .save-icon {
    display: inline-flex;
    transition:
      transform 500ms cubic-bezier(0.87, 0, 0.13, 1),
      opacity 500ms cubic-bezier(0.87, 0, 0.13, 1);
  }

  /* 对勾叠在中心，已保存时缩放到位并让位给下载图标：下载左移 8，对勾放在右侧 8（`DownloadButton.cs:57-69` 的 `X = 8`、`MoveToX(-8)`）。 */
  .save-icon.check {
    position: absolute;
    transform: translateX(calc(var(--s1) * 8)) scale(0);
    opacity: 0;
  }

  .save-button[data-state='saved'] .save-icon.download {
    transform: translateX(calc(var(--s1) * -8));
  }

  .save-button[data-state='saved'] .save-icon.check {
    transform: translateX(calc(var(--s1) * 8)) scale(1);
    opacity: 1;
  }
</style>
