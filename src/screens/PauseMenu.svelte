<script lang="ts">
  // 21 号票 → 21b-1：暂停菜单是 `GameplayMenu` 的暂停配置：继续 / 重试 / 退出，外加信息文字（官方 `PauseOverlay`，
  // 与失败层共用 `GameplayMenuOverlay`，latest-20261126）。按钮的键盘与返回键在 `Gameplay.svelte`，见 `gameplayMenu.ts`。
  //
  // 本组件是 `Gameplay.svelte` 的**兄弟节点**，不是 `.stage` 的子节点——这是刻意的 DOM 结构：
  // `InputCapture` 只在 `stageEl`（`.stage` 内部）这一棵子树上挂了捕获阶段的 pointerdown 监听，
  // 只要本组件的按钮不在那棵子树里，点击「继续」这类动作产生的 pointerdown 就永远不会被
  // InputCapture 误判成一次判定输入——不需要像官方 `OsuResumeOverlayInputBlocker` 那样另开一个
  // "吃掉下一次按键"的补丁组件。
  //
  // #87：漫游缓存里的那一集，页脚行（`GameplayMenu` 的 `footer`，失败层的保存成绩横栏同一个位置）多一颗「结算后保存」：导入等游玩闸门，
  // 点了只是排上，按钮改写「将在结算后保存」。官方没有漫游，有意偏离官方，见 #87。
  // 同一行还有「电台自动：开 / 关」（漫游的一局才有）：显示此刻的状态，点它切换；RX / AP / AS / CN 下不可用，写「当前 mod 不支持电台自动」。

  import GameplayMenu from './GameplayMenu.svelte'
  import { t } from '../i18n/index.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'
  import { RoamStrings } from '../i18n/strings/roam.ts'
  import { menuButtonsFor, type MenuButtonId } from './gameplayMenu.ts'
  import type { RoamSaveState } from './roam/roamStageModel.ts'
  import type { StableMenuSkin } from './stablePlay/stableMenu.ts'

  interface Props {
    selectedIndex: number | null
    retryCount: number
    songProgressPercent: number
    accuracyText: string
    onSelect: (index: number | null) => void
    onActivate: (id: MenuButtonId) => void
    roamSave?: RoamSaveState
    onRoamSave?: () => void
    /** #87：电台自动开关。缺省 = 不是漫游的一局，没有这颗钮。 */
    radioAuto?: 'on' | 'off' | 'blocked'
    onRadioAuto?: () => void
    /** #198「对齐 stable」：皮肤的 `pause-overlay` 与按钮图，原样交给 `GameplayMenu`。 */
    stableSkin?: StableMenuSkin
  }
  let { selectedIndex, retryCount, songProgressPercent, accuracyText, onSelect, onActivate, roamSave, onRoamSave, radioAuto, onRadioAuto, stableSkin }: Props = $props()

  const roamSaveLabel = $derived(roamSave === 'already' ? t(RoamStrings.inLibrary) : roamSave === 'saving' ? t(RoamStrings.saveQueued) : t(RoamStrings.saveAfterResults))
  const roamSaveShown = $derived(roamSave !== undefined && roamSave !== 'none')
  const radioAutoLabel = $derived(radioAuto === 'on' ? t(RoamStrings.radioAutoOn) : radioAuto === 'off' ? t(RoamStrings.radioAutoOff) : t(RoamStrings.radioAutoBlocked))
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
  {stableSkin}
  footer={roamSaveShown || radioAuto !== undefined ? roamFooter : undefined}
/>

{#snippet roamFooter()}
  <div class="roam-save-bar" data-testid="pause-roam-save-bar">
    {#if radioAuto !== undefined}
      <button
        type="button"
        class="roam-save radio-auto"
        data-testid="pause-radio-auto"
        data-state={radioAuto}
        aria-pressed={radioAuto === 'blocked' ? undefined : radioAuto === 'on'}
        disabled={radioAuto === 'blocked'}
        onfocus={() => onSelect(null)}
        onclick={() => onRadioAuto?.()}
      >
        {radioAutoLabel}
      </button>
    {/if}
    {#if roamSaveShown}
      <button
        type="button"
        class="roam-save"
        data-testid="pause-roam-save"
        data-state={roamSave}
        disabled={roamSave !== 'save'}
        onfocus={() => onSelect(null)}
        onclick={() => onRoamSave?.()}
      >
        {roamSaveLabel}
      </button>
    {/if}
  </div>
{/snippet}

<style>
  /* 页脚行：同失败层的保存成绩横栏（高 50、全宽、内边距 10，`FailMenu.svelte`），底取外壳表面 `--surface-2`；按钮是安静的斜切石墨钮（左缘灰色条），不和上面三颗菜单钮抢。
     尺寸单位同失败层：游玩期间屏幕层单位等于外层单位 `--s1`。 */
  .roam-save-bar {
    height: calc(var(--s1) * 50);
    box-sizing: border-box;
    padding: calc(var(--s1) * 10);
    display: flex;
    justify-content: center;
    gap: calc(var(--s1) * 16);
    background: var(--surface-2);
  }

  .roam-save {
    position: relative;
    isolation: isolate;
    width: calc(var(--s1) * 300);
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--s1) * 15);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .roam-save::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--radius-xs);
    background: var(--surface-4);
    box-shadow: inset calc(var(--s1) * 4) 0 0 var(--text-tertiary);
    transform: var(--shear-skew);
    transition: background-color 150ms var(--ease-out-quint);
  }

  .roam-save:hover:not(:disabled)::before {
    background: var(--surface-5);
  }

  .roam-save:disabled {
    color: var(--text-secondary);
    cursor: default;
  }

  /* 电台自动开着时左缘色条换强调色（同设置开关「开着时填强调色」）；不可用时文字退到次级、色条不变。 */
  .radio-auto[data-state='on']::before {
    box-shadow: inset calc(var(--s1) * 4) 0 0 var(--accent);
  }
</style>
