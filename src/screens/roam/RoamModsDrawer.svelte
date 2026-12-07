<script lang="ts">
  // #87 PR-C 漫游台的 Mods 抽屉（页脚 Mods 按钮）：改的是全站同一份选中 mod（`mods/activeMods.ts`，官方全局 `SelectedMods`），
  // 互斥、面板次序、模式转换都走选歌页 Mods 浮层用的同一套函数（`toggleModWithGroups`、`panelModsForRuleset`、`syncActiveModsToRuleset`），所以两边选出来的永远是同一组。
  // 有意偏离官方，见 #87：官方的 `ModSelectOverlay` 是选歌页的浮层；本仓那份浮层（含自定义参数、预设列、搜索）长在 `SongSelect.svelte` 里，
  // 抽出来是一次大重构，这里先给一份只做开关的精简版，自定义参数与预设仍在选歌页里调（抽屉底部说明）。
  import { t } from '../../i18n/index.ts'
  import { RoamStrings } from '../../i18n/strings/roam.ts'
  import { SongSelectStrings } from '../../i18n/strings/songSelect.ts'
  import { hoverClickSounds } from '../../audio/ui/uiSoundActions.ts'
  import type { RulesetId } from '../../beatmap/types.ts'
  import { EXCLUSION_GROUPS, type ModType } from '../../mods/catalogue.ts'
  import { challengeExclusionGroupsForRuleset, toggleModWithGroups } from '../../mods/challengeCatalogue.ts'
  import { modDescriptionMessage } from '../../mods/modDescriptions.ts'
  import { isModDimmedBySelection } from '../../mods/modIncompatible.ts'
  import { activeModsStore, setActiveMods } from '../../mods/activeMods.ts'
  import RoamDrawer from './RoamDrawer.svelte'
  import type { PlayModeId } from '../../modes/playMode.ts'
  import { roamModsPanel } from '../../arcade/shell/roamArcade.ts'

  interface Props {
    /** 漫游台的频道（谱面的源模式）。 */
    mode: RulesetId
    /** #160 S3：工具栏的游玩模式；街机模式下面板是街机白名单、宿主 osu!（同选歌页，`roamModsPanel`）。缺省 = 频道本身。 */
    playMode?: PlayModeId
    onClose: () => void
    /** #192 U2：竖屏底部抽屉开没开（宿主关上之后还留着它一会儿，收起动画走完），见 `RoamDrawer.svelte`。缺省开。 */
    open?: boolean
  }
  let { mode, playMode, onClose, open = true }: Props = $props()

  const panel = $derived(roamModsPanel(playMode ?? mode, mode))
  /** mod 目录的宿主：官方模式下就是频道，街机模式下是 osu!。 */
  const host = $derived(panel.ruleset)
  const mods = $derived(panel.mods)
  const order = $derived(mods.map((m) => m.acronym))
  const groups = $derived([...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(host)])
  const active = $derived($activeModsStore.acronyms)

  const TYPE_ORDER: readonly ModType[] = ['DifficultyReduction', 'DifficultyIncrease', 'Automation', 'Conversion', 'Fun', 'System']
  const TYPE_VAR: Record<ModType, string> = {
    DifficultyReduction: 'var(--mod-type-reduction)',
    DifficultyIncrease: 'var(--mod-type-increase)',
    Automation: 'var(--mod-type-automation)',
    Conversion: 'var(--mod-type-conversion)',
    Fun: 'var(--mod-type-fun)',
    System: 'var(--mod-type-system)',
  }
  const byType = $derived(TYPE_ORDER.map((type) => ({ type, mods: mods.filter((m) => m.type === type) })).filter((g) => g.mods.length > 0))

  function toggle(acronym: string): void {
    setActiveMods(toggleModWithGroups(active, acronym, groups, order))
  }
  const describe = (acronym: string): string => {
    const m = modDescriptionMessage(host, acronym)
    return m === null ? '' : t(m)
  }
</script>

<RoamDrawer title={t(RoamStrings.modsTitle)} testid="roam-mods" {onClose} {open}>
  {#snippet actions()}
    <button type="button" onclick={() => setActiveMods([])} disabled={active.length === 0} data-testid="roam-mods-clear" use:hoverClickSounds={{ tag: 'roam-mods-clear', enabled: active.length > 0 }}>{t(SongSelectStrings.modsDeselectAll)}</button>
  {/snippet}

  {#each byType as g (g.type)}
    <div class="rm-group" style:border-left-color={TYPE_VAR[g.type]}>
      {#each g.mods as mod (mod.acronym)}
        <button
          type="button"
          class="rm-mod"
          class:is-on={active.includes(mod.acronym)}
          class:is-dim={isModDimmedBySelection(host, mod.acronym, active)}
          aria-pressed={active.includes(mod.acronym)}
          title={describe(mod.acronym)}
          data-testid="roam-mod-{mod.acronym.toLowerCase()}"
          onclick={() => toggle(mod.acronym)}
        >
          <span class="rm-acronym" style:background={active.includes(mod.acronym) ? TYPE_VAR[g.type] : undefined}>{mod.acronym}</span>
          <span class="rm-name">{mod.name}</span>
        </button>
      {/each}
    </div>
  {/each}

  {#snippet footer()}
    <p class="rm-note">{t(RoamStrings.modsNote)}</p>
  {/snippet}
</RoamDrawer>

<style>
  .rm-group {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: calc(var(--ss-u) * 3);
    margin: calc(var(--ss-u) * 6) 0;
    padding-left: calc(var(--ss-u) * 4);
    border-left: calc(var(--ss-u) * 3) solid transparent;
  }

  .rm-mod {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 5);
    min-width: 0;
    padding: calc(var(--ss-u) * 3);
    border: 0;
    background: var(--surface-3);
    color: var(--text-secondary);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .rm-mod:hover {
    background: var(--surface-4);
    color: var(--text-primary);
  }

  .rm-mod.is-on {
    background: var(--surface-5);
    color: var(--text-primary);
  }

  .rm-mod.is-dim:not(.is-on) {
    opacity: 0.45;
  }

  .rm-acronym {
    position: relative;
    flex: none;
    width: calc(var(--ss-u) * 24);
    padding: calc(var(--ss-u) * 2) 0;
    background: var(--surface-5);
    color: var(--text-primary);
    font-size: calc(var(--ss-u) * 11.5);
    font-weight: var(--font-weight-extrabold);
    text-align: center;
  }

  .rm-mod.is-on .rm-acronym {
    color: var(--surface-1);
  }

  .rm-name {
    overflow: hidden;
    font-size: calc(var(--ss-u) * 11.5);
    font-weight: var(--font-weight-semibold);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rm-note {
    margin: 0;
  }

  /* #192 U2：竖屏底部抽屉（`RoamDrawer.svelte` 的 `.rs-sheet`）里每个 Mod 一行高 44（手指的点按目标）。 */
  :global(.rs-sheet) .rm-mod {
    min-height: 44px;
  }
</style>
