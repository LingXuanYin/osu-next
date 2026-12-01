<script lang="ts">
  // 21 号票 → 21b-1：暂停菜单是 `GameplayMenu` 的暂停配置：继续 / 重试 / 退出，外加信息文字（官方 `PauseOverlay`，
  // 与失败层共用 `GameplayMenuOverlay`，latest-20261126）。按钮的键盘与返回键在 `Gameplay.svelte`，见 `gameplayMenu.ts`。
  //
  // 本组件是 `Gameplay.svelte` 的**兄弟节点**，不是 `.stage` 的子节点——这是刻意的 DOM 结构：
  // `InputCapture` 只在 `stageEl`（`.stage` 内部）这一棵子树上挂了捕获阶段的 pointerdown 监听，
  // 只要本组件的按钮不在那棵子树里，点击「继续」这类动作产生的 pointerdown 就永远不会被
  // InputCapture 误判成一次判定输入——不需要像官方 `OsuResumeOverlayInputBlocker` 那样另开一个
  // "吃掉下一次按键"的补丁组件。

  import GameplayMenu from './GameplayMenu.svelte'
  import { t } from '../i18n/index.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'
  import { menuButtonsFor, type MenuButtonId } from './gameplayMenu.ts'

  interface Props {
    selectedIndex: number | null
    retryCount: number
    songProgressPercent: number
    accuracyText: string
    onSelect: (index: number | null) => void
    onActivate: (id: MenuButtonId) => void
  }
  let { selectedIndex, retryCount, songProgressPercent, accuracyText, onSelect, onActivate }: Props = $props()
</script>

<GameplayMenu
  rootTestId="pause-menu"
  infoTestPrefix="pause"
  title={t(GameplayStrings.menuPaused)}
  buttons={menuButtonsFor('pause')}
  {selectedIndex}
  {retryCount}
  {songProgressPercent}
  {accuracyText}
  {onSelect}
  {onActivate}
/>
