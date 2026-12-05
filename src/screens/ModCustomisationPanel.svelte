<script lang="ts">
  // 22i：Mods 浮层的定制区，照官方 `osu.Game/Overlays/Mods/ModCustomisationPanel.cs`、`ModCustomisationHeader.cs`、`ModCustomisationSection.cs`（`pinned-b11b274d`）。
  //
  // 结构：
  //   · 头部（`ModCustomisationHeader`，高 42、圆角 10，文字 "Customise" 20 号半粗、左边距 20，右边 16 的 chevron、右边距 20）。
  //     有可定制的已选 mod 时可用；不可用时整块变暗到 0.6（`ModCustomisationPanel.cs:120-123`，300ms OutQuint），提示文字是官方
  //     `CustomisationPanelDisabledReason` 的中文改写（同 Ranked 盒的做法，放在 `title` 里）。
  //   · 展开：鼠标移到头部上（`ModCustomisationHeader.cs:131-140`）；本仓另加点击 / 键盘激活（浏览器里键盘到不了悬停）。
  //     收起：Esc（`ModCustomisationPanel.cs:139-148`，在 `SongSelect.svelte` 的 Esc 处理里先于关闭浮层）；点内容区以外（`:126-130`）——
//     展开时它挡住浮层里的其余位置（`:46-51`），所以点在 Mods 面板区（`boundary`）里的这一下只收起、不落到卡片上；面板区外（标题行的关闭钮、
//     Ranked 盒，官方在页脚）照常；
  //     鼠标离开内容区外扩 40 超过 180ms 且没在拖动（`:223-247`）；选中的 mod 变了（`:170-173`）。
  //   · 内容区（`:69-109`）：圆角 10、描边 2、阴影 (0, 5) 半径 20 黑 0.25；头部压在它上面；列表从头部下方开始，上下留白 20 / 25，组间距 40；
  //     展开时高度 400ms OutQuint、淡入 120ms OutQuint，收起时高度回到头部 400ms OutQuint、淡出 400ms OutSine（`:155-168`）。
  //   · 每组（`ModCustomisationSection.cs:34-65`）：左内边距 7；标题行左 20、右 27、下 4，mod 名 20 号半粗，右端缩写小开关（官方 `ModSwitchTiny`，0.5 倍）；
  //     组内间距 8。
  //   · 控件（`SettingSourceAttribute.cs:137-206`）：数字 → 滑块（键盘步长 = 精度），布尔 → 复选框，枚举 → 下拉。数值文字官方在滑块的提示里，
  //     本仓常显在标签右边（浏览器拖动时没有提示）。
  //   · 22f：DA 的项是 `DifficultyBindable`（空 = 沿用谱面，控件显示谱面自己的值，动一下才写入；右边的「重置」把它放回空，官方每个设置项的
  //     `RevertToDefaultButton`），RD 的 Seed 是只收数字的框（`SettingsNumberBox`，失焦或回车提交）。用户在卡上点选 DA 时定制区自动展开成「由 mod 展开」
  //     （`ModPanel.cs:79-83`、`ModSelectOverlay.cs:380-405` 的 `ExpandedByMod`），这种展开不因指针离开而收起（`ModCustomisationPanel.cs:222-239` 只对 `Expanded` 计时）；
  //     应用预设带入的 DA 不展开（49c，预设走 `ModPresetPanel.cs:91-101`，不置待配置）。
  // 分组、顺序、文字规则在 `src/mods/modCustomisation.ts`；颜色用本仓的令牌，不取官方色值。
  import { untrack } from 'svelte'
  import Dropdown from '../shell/Dropdown.svelte'
  import { t } from '../i18n/index.ts'
  import { ModsStrings } from '../i18n/strings/mods.ts'
  import { quintOut, sineOut } from 'svelte/easing'
  import type { RulesetId } from '../beatmap/types.ts'
  import {
    addedModsRequiringConfiguration,
    customisationSections,
    enumOptionLabel,
    formatSettingValue,
    parseSeedText,
    shownDifficultyValue,
    type PanelBeatmapDifficulty,
    type PanelModInfo,
  } from '../mods/modCustomisation.ts'
  import { difficultySettingBounds, numberSettingBounds, settingsOfSelected, type ModSettingValue, type SelectedModSettings } from '../mods/modSettings.ts'
  // 44 段 C：界面音效。头部 = `ModCustomisationHeader : OsuClickableContainer`（缺省 `HoverClickSounds`，`Enabled` 绑头部的可用态）；复选框 = `OsuCheckbox`（`HoverSounds`，
  // 用户改值响开 / 关音，`OsuCheckbox.cs:63,110-121`）；滑条 = `RoundedSliderBar`（悬停 + 点击，刻度音）；重置钮 = `RevertToDefaultButton : OsuClickableContainer`（只在不等于缺省时在场）。
  // 文本框（种子）的打字反馈（官方 `OsuTextBox`）用段 E 的 `textInputSounds`。
  import { hoverClickSounds, hoverSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverClickSoundsWhen, modSliderSounds } from './modSoundActions.ts'
  import { textInputSounds } from '../audio/ui/textInputSounds.ts'

  interface Props {
    mode: RulesetId
    /** 选中的 mod，按选中集合的顺序（官方 `SelectedMods`）。 */
    selected: readonly string[]
    settings: SelectedModSettings
    /** 当前模式的面板目录（名字、类型）。 */
    panelMods: readonly PanelModInfo[]
    expanded: boolean
    onExpandedChange: (expanded: boolean) => void
    onChange: (acronym: string, key: string, value: ModSettingValue) => void
    /** 内容区往下最多能伸到这个元素的底边（Mods 浮层的面板区）。 */
    boundary?: HTMLElement | null
    /** 选中的谱面自己的难度值（未施加 mod）；DA 的项设置为空时控件显示它。没有选中谱面时为空。 */
    beatmapDifficulty?: PanelBeatmapDifficulty | null
  }

  let { mode, selected, settings, panelMods, expanded, onExpandedChange: reportExpanded, onChange, boundary = null, beatmapDifficulty = null }: Props = $props()

  /** 本次展开是不是「由 mod 展开」（官方 `ExpandedByMod`）：指针离开不收起，其余收起规则不变。收起时复位。 */
  let expandedByMod = $state(false)
  function onExpandedChange(next: boolean): void {
    if (!next) expandedByMod = false
    reportExpanded(next)
  }

  const sections = $derived(customisationSections(mode, selected, panelMods))
  const enabled = $derived(sections.length > 0)

  let root = $state<HTMLElement | null>(null)
  let header = $state<HTMLElement | null>(null)
  let content = $state<HTMLElement | null>(null)
  /** 内容区的最大高度（px）；展开时按 `boundary` 的底边量一次。 */
  let maxHeight = $state<number | null>(null)
  /** 头部从不可用变成可用时闪一下（`ModCustomisationHeader.cs:112-116`）。 */
  let flashKey = $state(0)
  let wasEnabled = untrack(() => enabled)

  $effect(() => {
    const now = enabled
    untrack(() => {
      if (now && !wasEnabled) flashKey += 1
      wasEnabled = now
    })
  })

  /**
   * 用户点选过的 mod，等下一次选中集合变化时用掉（官方 `ModState.PendingConfiguration`，`ModPanel.Select()` 置位、`Deselect()` 清位：`ModPanel.cs:79-90`）。
   * 点卡 / 热键时由选歌页登记；预设、清空、换模式等别的来源改选中集合不登记，所以应用带 DA 的预设不展开（`ModPresetPanel.cs:91-101`）。
   * 普通变量，不进响应式：它只在下面的选中集合 effect 里读。
   */
  const pickedMods = new Set<string>()
  export function notePickedMod(acronym: string): void {
    pickedMods.add(acronym)
  }

  // 选中的 mod 一变就收起（`ModCustomisationPanel.cs:170-173`）；用户点选了要配置的 mod（DA）再展开成「由 mod 展开」——官方先收起（`updateMods`）、后展开
  // （`ModSelectOverlay.updateCustomisation`），顺序同这里。
  let previousSelected = untrack(() => selected)
  $effect(() => {
    const now = selected
    untrack(() => {
      if (expanded) onExpandedChange(false)
      const pending = addedModsRequiringConfiguration(previousSelected, now, pickedMods)
      previousSelected = now
      pickedMods.clear()
      if (pending && sections.length > 0) {
        measure()
        expandedByMod = true
        onExpandedChange(true)
      }
    })
  })

  function expand(): void {
    if (!enabled || expanded) return
    measure()
    onExpandedChange(true)
  }

  function measure(): void {
    if (!root || !boundary) {
      maxHeight = null
      return
    }
    const gap = header ? header.getBoundingClientRect().height / 42 * 7 : 0
    maxHeight = Math.max(0, boundary.getBoundingClientRect().bottom - root.getBoundingClientRect().top - gap)
  }

  /**
   * 点在本面板某个下拉的菜单里（46i：菜单挂在 `body` 下，不在 `root` 的 DOM 子树里）。官方里菜单是下拉的子节点，点选项由子节点接住，
   * 不落到面板的 `OnClick` 上（`ModCustomisationPanel.cs:136-140` 只收没人接的点击），所以这一下不收起。
   * 归属用 ARIA 的约定认：菜单里的 listbox 的 id 就是它的触发器的 `aria-controls`。
   */
  function inOwnMenu(target: Node): boolean {
    const listbox = target instanceof Element ? target.closest('[role="listbox"]') : null
    return listbox !== null && listbox.id !== '' && root?.querySelector(`[aria-controls="${CSS.escape(listbox.id)}"]`) != null
  }

  // 收起的三条指针规则只在展开时挂。
  $effect(() => {
    if (!expanded) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const clear = (): void => {
      if (timer !== null) clearTimeout(timer)
      timer = null
    }
    const onMove = (event: PointerEvent): void => {
      if (!content || !header || expandedByMod) return
      // 外扩 40 个单位（`collapse_grace_position`）；单位从头部高度（42 单位）量出来。
      const grace = (header.getBoundingClientRect().height / 42) * 40
      const r = content.getBoundingClientRect()
      const inside = event.clientX >= r.left - grace && event.clientX <= r.right + grace && event.clientY >= r.top - grace && event.clientY <= r.bottom + grace
      if (inside || event.buttons !== 0) {
        clear()
        return
      }
      if (timer === null) timer = setTimeout(() => onExpandedChange(false), 180)
    }
    const onClick = (event: MouseEvent): void => {
      if (!(event.target instanceof Node)) return
      if (root && root.contains(event.target)) return
      if (inOwnMenu(event.target)) return
      if (boundary && boundary.contains(event.target)) {
        event.preventDefault()
        event.stopPropagation()
      }
      onExpandedChange(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('click', onClick, true)
    window.addEventListener('resize', measure)
    return () => {
      clear()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('resize', measure)
    }
  })

  function headerHeight(): number {
    return header?.getBoundingClientRect().height ?? 0
  }

  /** 展开：高度从头部长到全高 400ms OutQuint，同时 120ms OutQuint 淡入。 */
  function grow(node: HTMLElement): { duration: number; css: (t: number) => string } {
    const full = node.offsetHeight
    const from = headerHeight()
    return {
      duration: 400,
      css: (progress) => `height: ${from + (full - from) * quintOut(progress)}px; opacity: ${quintOut(Math.min(1, (progress * 400) / 120))}; overflow: hidden;`,
    }
  }

  /** 收起：高度回到头部 400ms OutQuint，同时 400ms OutSine 淡出。 */
  function shrink(node: HTMLElement): { duration: number; css: (t: number) => string } {
    const full = node.offsetHeight
    const to = headerHeight()
    return {
      duration: 400,
      css: (progress) => {
        const elapsed = 1 - progress
        return `height: ${full - (full - to) * quintOut(elapsed)}px; opacity: ${1 - sineOut(elapsed)}; overflow: hidden;`
      },
    }
  }

  function numberOf(value: ModSettingValue): number {
    if (typeof value !== 'number') throw new Error(`Not a number: ${String(value)}`)
    return value
  }

  /** 种子框：输入时只留数字（`CanAddCharacter`）；失焦或回车提交，溢出时恢复原值（官方 `NotifyInputError` 后重发 `Current`）。 */
  function seedTextOf(value: ModSettingValue): string {
    return value === null ? '' : String(value)
  }
  function keepDigits(event: Event): void {
    const input = event.currentTarget as HTMLInputElement
    const digits = input.value.replace(/[^0-9]/g, '')
    if (digits !== input.value) input.value = digits
  }
  function commitSeed(event: Event, acronym: string, key: string, previous: ModSettingValue): void {
    const input = event.currentTarget as HTMLInputElement
    const parsed = parseSeedText(input.value)
    if (parsed === undefined) {
      input.value = seedTextOf(previous)
      return
    }
    onChange(acronym, key, parsed)
  }
</script>

<div
  class="ss-customise"
  class:is-enabled={enabled}
  class:is-expanded={expanded}
  data-testid="mod-customisation"
  data-expanded={expanded ? 'true' : 'false'}
  bind:this={root}
>
  <button
    type="button"
    class="ss-customise-header"
    data-testid="mod-customisation-header"
    aria-disabled={enabled ? undefined : 'true'}
    aria-expanded={expanded}
    aria-controls={expanded ? 'mod-customisation-content' : undefined}
    title={enabled ? undefined : t(ModsStrings.customiseDisabled)}
    bind:this={header}
    onpointerenter={expand}
    onclick={expand}
    use:hoverClickSounds={{ enabled, tag: 'mod-customisation-header' }}
  >
    {#key flashKey}<span class="ss-customise-flash" class:is-on={flashKey > 0} aria-hidden="true"></span>{/key}
    <span class="ss-customise-title">{t(ModsStrings.customise)}</span>
    <svg class="ss-customise-chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M2.5 5.5 8 11l5.5-5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>

  {#if expanded}
    <div
      class="ss-customise-content"
      id="mod-customisation-content"
      data-testid="mod-customisation-content"
      style:max-height={maxHeight === null ? undefined : `${maxHeight}px`}
      bind:this={content}
      in:grow
      out:shrink
    >
      <div class="ss-customise-scroll">
        {#each sections as section (section.acronym)}
          {@const values = settingsOfSelected(mode, settings, section.acronym)}
          {@const lower = section.acronym.toLowerCase()}
          <section class="ss-customise-section" data-testid={`mod-customisation-section-${lower}`} aria-label={section.name}>
            <div class="ss-customise-section-head">
              <h3>{section.name}</h3>
              <span class="ss-customise-switch" data-type={section.type} aria-hidden="true">{section.acronym}</span>
            </div>
            {#each section.settings as rule (rule.key)}
              {@const id = `mod-setting-${lower}-${rule.key}`}
              {@const value = values[rule.key] ?? rule.default}
              {#if rule.kind === 'bool'}
                <label class="ss-customise-item ss-customise-check" use:hoverSounds={{ tag: id }}>
                  <span>{rule.label}</span>
                  <input
                    type="checkbox"
                    data-testid={id}
                    checked={value === true}
                    onchange={(e) => {
                      const checked = (e.currentTarget as HTMLInputElement).checked
                      uiSounds.play({ sample: checked ? 'checkOn' : 'checkOff', tag: id })
                      onChange(section.acronym, rule.key, checked)
                    }}
                  />
                </label>
              {:else if rule.kind === 'enum'}
                <div class="ss-customise-item ss-customise-select">
                  <span id={`${id}-label`}>{rule.label}</span>
                  <Dropdown
                    variant="osu"
                    testid={id}
                    labelledby={`${id}-label`}
                    unit="var(--ss-cz-u)"
                    maxHeight={200}
                    value={String(value)}
                    options={rule.members.map((member) => ({ value: String(member.value), label: enumOptionLabel(member.value) }))}
                    onchange={(next) => onChange(section.acronym, rule.key, next)}
                  />
                </div>
              {:else if rule.kind === 'difficulty'}
                {@const bounds = difficultySettingBounds(rule, values)}
                {@const own = typeof value === 'number' ? value : null}
                {@const shown = shownDifficultyValue(rule, own, beatmapDifficulty)}
                {@const fill = bounds.max > bounds.min ? Math.min(1, Math.max(0, (shown - bounds.min) / (bounds.max - bounds.min))) : 0}
                <label class="ss-customise-item ss-customise-slider" class:is-following={own === null} style:--ss-cz-fill={fill}>
                  <span class="ss-customise-slider-head">
                    <span>{rule.label}</span>
                    <span class="ss-customise-value-group">
                      <span class="ss-customise-value" data-testid={`${id}-value`}>{formatSettingValue(section.acronym, rule, shown)}</span>
                      <button
                        type="button"
                        class="ss-customise-reset"
                        data-testid={`${id}-reset`}
                        title={t(ModsStrings.followBeatmap)}
                        aria-label={t(ModsStrings.followBeatmapFor, { label: rule.label })}
                        disabled={own === null}
                        use:hoverClickSoundsWhen={{ when: own !== null, tag: `${id}-reset` }}
                        onclick={(e) => {
                          e.preventDefault()
                          onChange(section.acronym, rule.key, null)
                        }}
                      >{t(ModsStrings.reset)}</button>
                    </span>
                  </span>
                  <input
                    type="range"
                    data-testid={id}
                    min={bounds.min}
                    max={bounds.max}
                    step={rule.precision}
                    value={shown}
                    use:modSliderSounds={{ tag: id }}
                    oninput={(e) => onChange(section.acronym, rule.key, Number((e.currentTarget as HTMLInputElement).value))}
                  />
                </label>
              {:else if rule.kind === 'seed'}
                <label class="ss-customise-item ss-customise-text">
                  <span>{rule.label}</span>
                  <input
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder={t(ModsStrings.seedRandom)}
                    data-testid={id}
                    value={seedTextOf(value)}
                    oninput={keepDigits}
                    onchange={(e) => commitSeed(e, section.acronym, rule.key, value)}
                    use:textInputSounds
                  />
                </label>
              {:else}
                {@const bounds = numberSettingBounds(section.acronym, rule, values)}
                {@const fill = bounds.max > bounds.min ? Math.min(1, Math.max(0, (numberOf(value) - bounds.min) / (bounds.max - bounds.min))) : 0}
                <label class="ss-customise-item ss-customise-slider" style:--ss-cz-fill={fill}>
                  <span class="ss-customise-slider-head">
                    <span>{rule.label}</span>
                    <span class="ss-customise-value" data-testid={`${id}-value`}>{formatSettingValue(section.acronym, rule, numberOf(value))}</span>
                  </span>
                  <input
                    type="range"
                    data-testid={id}
                    min={bounds.min}
                    max={bounds.max}
                    step={rule.precision}
                    value={numberOf(value)}
                    use:modSliderSounds={{ tag: id }}
                    oninput={(e) => onChange(section.acronym, rule.key, Number((e.currentTarget as HTMLInputElement).value))}
                  />
                </label>
              {/if}
            {/each}
          </section>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  /* 单位：父级 `.ss-footer-panel` 的 `--ss-mod-u`（同 Mods 浮层的其余部分）。 */
  .ss-customise {
    --ss-cz-u: var(--ss-mod-u, 1px);
    --ss-cz-header-h: calc(var(--ss-cz-u) * 42);    /* ModCustomisationPanel.cs:29 */
    --ss-cz-radius: calc(var(--ss-cz-u) * 10);      /* ModCustomisationPanel.cs:74、ModCustomisationHeader.cs:45 */
    --ss-cz-border: calc(var(--ss-cz-u) * 2);       /* ModCustomisationPanel.cs:31 */
    position: relative;
    z-index: 3;
    flex: 0 0 min(calc(var(--ss-cz-u) * 400), 100%);  /* ModSelectOverlay.cs:198 Width = 400 */
    margin-left: auto;
    height: var(--ss-cz-header-h);
    filter: brightness(0.6);
    transition: filter 300ms var(--ease-out-quint, ease-out);
  }

  .ss-customise.is-enabled { filter: none; }

  .ss-customise-header {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    box-sizing: border-box;
    width: 100%;
    height: var(--ss-cz-header-h);
    margin: 0;
    padding: 0 calc(var(--ss-cz-u) * 20);           /* ModCustomisationHeader.cs:76,87 */
    overflow: hidden;
    border: 0;
    border-radius: var(--ss-cz-radius);
    background: var(--surface-4);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
    transition: background-color 500ms var(--ease-out-quint, ease-out);  /* ModCustomisationHeader.cs:123-134 */
  }

  .ss-customise-header[aria-disabled='true'] { cursor: default; }

  .ss-customise.is-expanded .ss-customise-header { background: var(--accent-strong); }

  /* 悬停：叠一层亮色（官方 Gray(50) 加色混合到 0.4，200ms OutQuint，`ModCustomisationHeader.cs:51-56,136-145`）。 */
  .ss-customise-header::after {
    content: '';
    position: absolute;
    inset: 0;
    background: rgb(255 255 255 / 0.08);
    opacity: 0;
    transition: opacity 200ms var(--ease-out-quint, ease-out);
    pointer-events: none;
  }

  .ss-customise.is-enabled .ss-customise-header:hover::after { opacity: 1; }

  .ss-customise-header:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .ss-customise-title {
    position: relative;
    font-size: calc(var(--ss-cz-u) * 17);           /* 官方 20（ModCustomisationHeader.cs:75）；本站字阶：区标题 17 / 600，行高 1.3（行高 1 会裁 Manrope / Noto Sans SC 的伸笔画） */
    font-weight: 600;
    line-height: 1.3;
  }

  .ss-customise-chevron {
    position: relative;
    flex: none;
    width: calc(var(--ss-cz-u) * 16);               /* ModCustomisationHeader.cs:83 */
    height: calc(var(--ss-cz-u) * 16);
    transition: transform 300ms var(--ease-out-quint, ease-out);  /* ModCustomisationHeader.cs:120 */
  }

  .ss-customise.is-expanded .ss-customise-chevron { transform: scaleY(-1); }

  /* 可用时闪一下：白 0.4 加色，150ms OutQuad 淡入、350ms OutQuad 淡出（`ModCustomisationHeader.cs:58-63,114-115`）。 */
  .ss-customise-flash {
    position: absolute;
    inset: 0;
    background: #fff;
    opacity: 0;
    pointer-events: none;
  }

  .ss-customise-flash.is-on { animation: ss-customise-flash 500ms both; }

  @keyframes ss-customise-flash {
    0% { opacity: 0; animation-timing-function: var(--ease-out-quad, ease-out); }
    30% { opacity: 0.4; animation-timing-function: var(--ease-out-quad, ease-out); }
    100% { opacity: 0; }
  }

  .ss-customise-content {
    position: absolute;
    z-index: 1;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    padding-top: calc(var(--ss-cz-header-h) + var(--ss-cz-border));  /* ModCustomisationPanel.cs:92-96 */
    border: var(--ss-cz-border) solid var(--surface-4);
    border-radius: var(--ss-cz-radius);
    background: var(--surface-1);
    box-shadow: 0 calc(var(--ss-cz-u) * 5) calc(var(--ss-cz-u) * 20) rgb(0 0 0 / 0.25);  /* ModCustomisationPanel.cs:76-83 */
  }

  .ss-customise-scroll {
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: calc(var(--ss-cz-u) * 20) 0 calc(var(--ss-cz-u) * 25);  /* ModCustomisationPanel.cs:103-107 */
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
  }

  .ss-customise-section {
    display: flex;
    flex-direction: column;
    gap: calc(var(--ss-cz-u) * 8);                  /* ModCustomisationSection.cs:42 */
    padding-left: calc(var(--ss-cz-u) * 7);         /* :43 */
  }

  .ss-customise-section + .ss-customise-section { margin-top: calc(var(--ss-cz-u) * 40); }  /* ModCustomisationPanel.cs:101 */

  .ss-customise-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--ss-cz-u) * 8);
    margin-bottom: calc(var(--ss-cz-u) * 4);        /* ModCustomisationSection.cs:51 */
    padding: 0 calc(var(--ss-cz-u) * 27) 0 calc(var(--ss-cz-u) * 20);  /* :50 */
  }

  .ss-customise-section-head h3 {
    margin: 0;
    font-size: calc(var(--ss-cz-u) * 17);           /* 官方 20（:57），同头部取 17 */
    font-weight: 600;
    line-height: 1.3;
    color: var(--text-primary);
  }

  /* 缩写小开关（官方 `ModSwitchTiny` 0.5 倍）：选中态，底色是 mod 类型色（同面板卡片的类型色）。 */
  .ss-customise-switch {
    --ss-cz-type: var(--accent);
    flex: none;
    padding: calc(var(--ss-cz-u) * 2) calc(var(--ss-cz-u) * 8);
    border-radius: 999px;
    background: var(--ss-cz-type);
    color: var(--surface-1);
    font-size: calc(var(--ss-cz-u) * 12);
    font-weight: 700;
    line-height: 1.3;
  }

  .ss-customise-switch[data-type='DifficultyReduction'] { --ss-cz-type: var(--mod-type-reduction); }
  .ss-customise-switch[data-type='DifficultyIncrease'] { --ss-cz-type: var(--mod-type-increase); }
  .ss-customise-switch[data-type='Automation'] { --ss-cz-type: var(--mod-type-automation); }
  .ss-customise-switch[data-type='Conversion'] { --ss-cz-type: var(--mod-type-conversion); }
  .ss-customise-switch[data-type='Fun'] { --ss-cz-type: var(--mod-type-fun); }
  .ss-customise-switch[data-type='System'] { --ss-cz-type: var(--mod-type-system); }

  .ss-customise-item {
    display: flex;
    box-sizing: border-box;
    padding: 0 calc(var(--ss-cz-u) * 27) 0 calc(var(--ss-cz-u) * 20);
    font-size: calc(var(--ss-cz-u) * 14.5);
    line-height: 1.3;
    color: var(--text-secondary);
  }

  .ss-customise-slider {
    flex-direction: column;
    gap: calc(var(--ss-cz-u) * 6);
  }

  .ss-customise-slider-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: calc(var(--ss-cz-u) * 12);
  }

  .ss-customise-value {
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* RoundedSliderBar.cs:64-128：条高 5、圆角 5，左段强调色、右段暗底；Nub 50x15 实心（Current = true），
     RangePadding = 50/2，原生 range 的 thumb 行程恰好也是两端各让出半个 thumb。 */
  .ss-customise-slider input {
    --ss-cz-stop: calc(var(--ss-cz-u) * 25 + (100% - var(--ss-cz-u) * 50) * var(--ss-cz-fill, 0));
    appearance: none;
    width: 100%;
    height: calc(var(--ss-cz-u) * 15);
    margin: 0;
    background: transparent;
    cursor: pointer;
  }

  .ss-customise-slider input::-webkit-slider-runnable-track {
    height: calc(var(--ss-cz-u) * 5);
    border-radius: calc(var(--ss-cz-u) * 5);
    background: linear-gradient(to right, var(--accent) var(--ss-cz-stop), var(--surface-4) var(--ss-cz-stop));
  }

  .ss-customise-slider input::-moz-range-track {
    height: calc(var(--ss-cz-u) * 5);
    border-radius: calc(var(--ss-cz-u) * 5);
    background: linear-gradient(to right, var(--accent) var(--ss-cz-stop), var(--surface-4) var(--ss-cz-stop));
  }

  .ss-customise-slider input::-webkit-slider-thumb {
    appearance: none;
    width: calc(var(--ss-cz-u) * 50);
    height: calc(var(--ss-cz-u) * 15);
    margin-top: calc(var(--ss-cz-u) * -5);
    border: none;
    border-radius: calc(var(--ss-cz-u) * 7.5);
    background: var(--accent);
    transition: background-color 800ms var(--ease-out-quint, ease-out), box-shadow 800ms var(--ease-out-quint, ease-out);  /* Nub.cs:95-102 */
  }

  .ss-customise-slider input::-moz-range-thumb {
    width: calc(var(--ss-cz-u) * 50);
    height: calc(var(--ss-cz-u) * 15);
    border: none;
    border-radius: calc(var(--ss-cz-u) * 7.5);
    background: var(--accent);
    transition: background-color 800ms var(--ease-out-quint, ease-out), box-shadow 800ms var(--ease-out-quint, ease-out);
  }

  /* Nub.Glowing：悬停或拖动时外发光（RoundedSliderBar.cs:190-193）。 */
  /* 发光时 Nub 本体也提亮（GlowingAccentColour = Highlight1.Lighten(0.2)，Nub.cs:61, 91-93）。 */
  .ss-customise-slider input:hover::-webkit-slider-thumb,
  .ss-customise-slider input:active::-webkit-slider-thumb {
    background: color-mix(in oklab, var(--accent) 75%, white);
    box-shadow: 0 0 calc(var(--ss-cz-u) * 8) var(--accent);
  }

  .ss-customise-slider input:hover::-moz-range-thumb,
  .ss-customise-slider input:active::-moz-range-thumb {
    background: color-mix(in oklab, var(--accent) 75%, white);
    box-shadow: 0 0 calc(var(--ss-cz-u) * 8) var(--accent);
  }

  .ss-customise-slider input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: calc(var(--ss-cz-u) * 3);
    border-radius: calc(var(--ss-cz-u) * 7.5);
  }

  /* OsuCheckbox.cs：文字在左，Nub 开关在右。 */
  .ss-customise-check {
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--ss-cz-u) * 12);
    cursor: pointer;
  }

  /* Nub.cs:21-25, 164-176：50x15；开 = 实心、全宽；关 = 3 粗描边空心、宽 0.75（居中收窄）。 */
  .ss-customise-check input {
    appearance: none;
    flex: none;
    box-sizing: border-box;
    width: calc(var(--ss-cz-u) * 37.5);
    height: calc(var(--ss-cz-u) * 15);
    margin: 0 calc(var(--ss-cz-u) * 6.25);
    border: calc(var(--ss-cz-u) * 3) solid var(--accent);
    border-radius: calc(var(--ss-cz-u) * 7.5);
    background: transparent;
    transition:
      background-color 200ms var(--ease-out-quint, ease-out),
      width 200ms var(--ease-out-quint, ease-out),
      margin 200ms var(--ease-out-quint, ease-out);
    cursor: pointer;
  }

  .ss-customise-check input:checked {
    width: calc(var(--ss-cz-u) * 50);
    margin: 0;
    background: var(--accent);
  }

  .ss-customise-check input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* SettingsItem.cs:206-210：标签在上、下拉占满宽，纵向间距 5。 */
  .ss-customise-select {
    flex-direction: column;
    gap: calc(var(--ss-cz-u) * 5);
  }

  /* 种子框（`SettingsNumberBox`）：同下拉的外观，标签在上、框占满宽。 */
  .ss-customise-text {
    flex-direction: column;
    gap: calc(var(--ss-cz-u) * 5);
  }

  .ss-customise-text input {
    width: 100%;
    min-width: 0;
    height: calc(var(--ss-cz-u) * 30);
    padding: 0 calc(var(--ss-cz-u) * 8);
    box-sizing: border-box;
    border: 1px solid var(--border-default);
    border-radius: calc(var(--ss-cz-u) * 7);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--ss-cz-u) * 14.5);
    font-variant-numeric: tabular-nums;
  }

  .ss-customise-text input::placeholder { color: var(--text-placeholder); }

  /* DA 的项：值右边的「重置」，设置为空（沿用谱面）时不可用；空时数值与滑块调暗，表示显示的是谱面自己的值。 */
  .ss-customise-value-group {
    display: inline-flex;
    align-items: baseline;
    gap: calc(var(--ss-cz-u) * 10);
  }

  .ss-customise-slider.is-following .ss-customise-value { color: var(--text-secondary); }

  .ss-customise-slider.is-following input { opacity: 0.6; }

  .ss-customise-reset {
    margin: 0;
    padding: calc(var(--ss-cz-u) * 1) calc(var(--ss-cz-u) * 8);
    border: 1px solid var(--border-default);
    border-radius: 999px;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: calc(var(--ss-cz-u) * 12.5);
    line-height: 1.3;
    cursor: pointer;
    transition: background-color 200ms var(--ease-out-quint, ease-out), opacity 200ms var(--ease-out-quint, ease-out);
  }

  .ss-customise-reset:hover:not(:disabled) { background: var(--surface-4); }

  .ss-customise-reset:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .ss-customise-reset:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .ss-customise-item input:focus-visible,
  .ss-customise-text input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
