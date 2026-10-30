<script lang="ts">
  // 21b-1 号票：失败层是 `GameplayMenu` 的失败配置：重试 / 退出，外加信息文字（官方 `FailOverlay`，`GameplayMenuOverlay` 的子类，
  // pinned-b11b274d `FailOverlay.cs:19`）。底部的保存成绩横栏是 21b-2 的事，这里不放。
  // 与 `PauseMenu.svelte` 一样是 `Gameplay.svelte` 的兄弟节点（理由见那边的注释）。

  import GameplayMenu from './GameplayMenu.svelte'
  import { menuButtonsFor, type MenuButtonId } from './gameplayMenu.ts'

  interface Props {
    selectedIndex: number | null
    retryCount: number
    songProgressPercent: number
    accuracyText: string
    onSelect: (index: number) => void
    onActivate: (id: MenuButtonId) => void
  }
  let { selectedIndex, retryCount, songProgressPercent, accuracyText, onSelect, onActivate }: Props = $props()
</script>

<GameplayMenu
  rootTestId="fail-menu"
  infoTestPrefix="fail"
  title="失败"
  buttons={menuButtonsFor('fail')}
  {selectedIndex}
  {retryCount}
  {songProgressPercent}
  {accuracyText}
  {onSelect}
  {onActivate}
/>
